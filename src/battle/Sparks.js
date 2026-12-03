import { CONFIG } from '../config.js';
import * as fx from './fx.js';

// Окна Perfect/Good и прощение раннего тапа для похода run типа type (config.sparks.ramp × typeMul, не уже базовых)
export function sparkWindows(run, type) {
  const S = CONFIG.sparks, R = S.ramp;
  const k = Math.min(1, Math.max(0, (run - 1) / Math.max(1, R.runs - 1)));
  const mul = S.typeMul[type] ?? 1;
  const at = (key) => (R.from[key] + (R.to[key] - R.from[key]) * k) * mul;
  return {
    perfectWindowMs: Math.round(Math.max(S.perfectWindowMs, at('perfectWindowMs'))),
    goodWindowMs: Math.round(Math.max(S.goodWindowMs, at('goodWindowMs'))),
    earlyGraceMs: Math.round(at('earlyGraceMs')),
  };
}

// Искры: появляются только внутри полосы сцены (её нижняя половина), кольцо сужается к ядру.
// Perfect/Good определяются отклонением момента тапа от closeMs (окна в config).
export class SparkSystem {
  constructor(scene, onResult) {
    this.scene = scene;
    // Числа искр: config.sparks, поверх них — config.script[N].sparks (щадящие окна в первом походе)
    this.cfg = { ...CONFIG.sparks, ...(scene.script?.sparks ?? {}), ...sparkWindows(scene.runNo ?? 1, scene.runType ?? 'normal') };
    this.onResult = onResult;
    this.list = [];
    this.enabled = true;
    // Свои часы искр: идут медленнее, пока висит подсказка spark (config.hints.spark.slow) — искра живёт дольше
    this.clock = 0;
    this.lastReal = scene.time.now;
    this.nextAt = this.cfg.firstDelayMs;
    this.pool = [];   // отыгравшие искры (скрытые контейнеры) — переиспользуются в spawn
    this.ringFrames = bakeRings(scene, this.cfg);
  }

  get zone() {
    // Внутри полосы сцены (пересчитывается от текущей раскладки)
    const z = this.cfg.zone;
    const s = this.scene.layout.scene;
    return { xMin: z.xMin, xMax: z.xMax, yMin: s.top + s.h * z.yMinFrac + this.cfg.glowRadius, yMax: s.bottom - z.yMaxPad };
  }

  update(real) {
    const c = this.cfg;
    this.clock += Math.min(real - this.lastReal, 100) * (this.scene.hints?.timeScale ?? 1);
    this.lastReal = real;
    const now = this.clock;
    // paused — во время марша новые искры не появляются (config.run.sparksDuringMarch)
    if (this.paused) this.nextAt = Math.max(this.nextAt, now + c.spawnEveryMs * 0.5);
    if (this.enabled && !this.paused && now >= this.nextAt && this.list.length < c.maxActive) {
      this.spawn(now);
      this.nextAt = now + c.spawnEveryMs * Phaser.Math.FloatBetween(0.85, 1.15);
    }
    for (const s of [...this.list]) {
      const t = now - s.born;
      if (t >= c.lifeMs) { this.resolve(s, t, true); continue; }
      this.drawRing(s, t);
    }
  }

  // Насколько кандидат свободен от персонажей: расстояние от края искры до ближайшей
  // непрозрачной рамки (+ avoid.pad), px. ≥ 0 — искра не лежит на герое или враге.
  clearance(x, y, rects) {
    let best = Infinity;
    for (const r of rects) {
      const dx = Math.max(r.x - x, 0, x - r.right), dy = Math.max(r.y - y, 0, y - r.bottom);
      best = Math.min(best, Math.hypot(dx, dy) - this.cfg.glowRadius);
    }
    return best;
  }

  // До avoid.tries позиций: первая, что не на персонаже и не ближе minDistance к другой искре;
  // если такой нет — самая свободная из подходящих по расстоянию (или вообще самая свободная).
  pickSpot() {
    const z = this.zone, A = this.cfg.avoid;
    const units = [...(this.scene.heroes ?? []), ...(this.scene.enemies ?? [])].filter((u) => u.alive && u.root.active);
    const rects = units.map((u) => u.frameRect(A.pad));
    let best = null;
    for (let i = 0; i < A.tries; i++) {
      const x = Phaser.Math.Between(z.xMin, z.xMax), y = Phaser.Math.Between(z.yMin, z.yMax);
      const far = this.list.every((s) => Phaser.Math.Distance.Between(x, y, s.x, s.y) >= this.cfg.minDistance);
      const c = { x, y, far, free: this.clearance(x, y, rects) };
      if (far && c.free >= 0) return c;
      if (!best || (c.far && !best.far) || (c.far === best.far && c.free > best.free)) best = c;
    }
    return best;
  }

  // kind: 'heal' — лечащая искра (сценарный Clutch, config.script[N].clutch): фисташковая, появляется вне очереди
  spawn(_now, { kind = 'gold', target = null } = {}) {
    const now = this.clock;
    const { x, y } = this.pickSpot();
    const col = CONFIG.colors;
    const heal = kind === 'heal', fam = col.fam.pistachio;
    const tone = heal ? { m: fam.m, l: fam.l } : { m: col.gold, l: col.goldLight };
    // Из пула или новая: контейнер [ореол, ядро, блик, кольцо]
    const v = this.pool.pop() ?? this.makeVisual();
    const { root, glow, core, heart, ring } = v;
    root.setPosition(x, y).setVisible(true).setActive(true).setAlpha(1).setScale(0);
    // Мягкий ореол (ADD); ядро сплошное — чтобы искра читалась на любом фоне
    glow.setTint(tone.m).setAlpha(0.55).setScale(v.gBase);
    core.setFillStyle(tone.m, 1);
    heart.setFillStyle(tone.l, 0.9);
    ring.setVisible(true);
    this.scene.tweens.add({ targets: root, scale: 1, duration: 170, ease: 'Back.Out' });
    // Ядро мягко «дышит»
    this.scene.tweens.add({ targets: glow, scale: v.gBase * 1.12, alpha: 0.7, duration: 360, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    const spark = { x, y, born: now, v, root, ring, glow, kind, target, tone };
    this.list.push(spark);
    this.scene.onSparkSpawn?.(spark);
  }

  makeVisual() {
    const sc = this.scene, c = this.cfg;
    const root = sc.add.container(0, 0).setDepth(5000);
    const glow = sc.add.image(0, 0, 'fx_glow').setBlendMode(Phaser.BlendModes.ADD);
    const core = sc.add.circle(0, 0, c.coreRadius, 0xffffff, 1);
    const heart = sc.add.circle(-6, -7, c.coreRadius * 0.42, 0xffffff, 0.9);
    const ring = sc.add.image(0, 0, this.ringFrames.key, this.ringFrames.w4[0].name);
    root.add([glow, core, heart, ring]);
    return { root, glow, core, heart, ring, gBase: (c.glowRadius * 2.6) / glow.width };
  }

  // Искра отыграла: в пул (не уничтожаем)
  release(s) {
    if (!s.root.scene) return;
    this.scene.tweens.killTweensOf(s.root);
    s.root.setVisible(false).setActive(false);
    this.pool.push(s.v);
  }

  // Кольцо — запечённая окружность (bakeRings): кадр ближайшего радиуса не меньше нужного, слегка уменьшенный
  drawRing(s, t) {
    const c = this.cfg;
    const k = Math.min(1, t / c.closeMs);
    const r = Phaser.Math.Linear(c.ringStartRadius, c.coreRadius, k);
    const inPerfect = Math.abs(t - c.closeMs) <= c.perfectWindowMs;
    const fade = t > c.closeMs ? 1 - (t - c.closeMs) / (c.lifeMs - c.closeMs) : 1;
    const set = inPerfect ? this.ringFrames.w6 : this.ringFrames.w4;
    const f = set.find((q) => q.r >= r - 0.01) ?? set[set.length - 1];
    s.ring.setFrame(f.name).setScale(r / f.r).setTint(inPerfect ? s.tone.l : s.tone.m).setAlpha(0.9 * fade);
  }

  // Возвращает true, если тап попал в искру.
  tryHit(x, y) {
    const now = this.clock;
    const hitR = this.cfg.glowRadius * this.cfg.hitScale;
    let best = null, bestD = Infinity;
    for (const s of this.list) {
      const d = Phaser.Math.Distance.Between(x, y, s.x, s.y);
      if (d <= hitR && d < bestD) { best = s; bestD = d; }
    }
    if (!best) return false;
    this.resolve(best, now - best.born, false);
    return true;
  }

  resolve(s, t, timeout) {
    const c = this.cfg;
    this.list.splice(this.list.indexOf(s), 1);
    const dt = t - c.closeMs;
    let result = 'miss';
    if (!timeout && Math.abs(dt) <= c.perfectWindowMs) result = 'perfect';
    else if (!timeout && (Math.abs(dt) <= c.goodWindowMs || (dt < 0 && dt >= -(c.goodWindowMs + c.earlyGraceMs)))) result = 'good';
    const side = dt < 0 ? 'early' : 'late';

    this.scene.tweens.killTweensOf(s.glow);
    this.scene.tweens.killTweensOf(s.root);   // поп появления мог ещё идти
    if (result === 'miss') {
      this.scene.tweens.add({ targets: s.root, alpha: 0, scale: 0.6, duration: 220, onComplete: () => this.release(s) });
    } else {
      s.ring.setVisible(false);
      this.burst(s.x, s.y, result === 'perfect' ? 10 : 6, s.tone.l);
      this.scene.tweens.add({ targets: s.root, alpha: 0, scale: 1.5, duration: 240, ease: 'Quad.Out', onComplete: () => this.release(s) });
    }
    this.onResult(result, s.x, s.y, Math.round(dt), timeout, s, side);
  }

  burst(x, y, n, tint = CONFIG.colors.goldLight) {
    fx.ring(this.scene, x, y, { size: this.cfg.ringStartRadius * 2.2, tint, ms: 300, depth: 5001 });
    fx.stars(this.scene, x, y, Math.ceil(n / 2), { tint, size: 28, dist: [50, 85], depth: 5001 });
  }

  clear() {
    this.enabled = false;
    for (const s of this.list) s.root.destroy();
    this.list.length = 0;
  }
}

// Окружности кольца искры, запечённые в одну текстуру (кадры w4_* и w6_* — толщина линии 4 и 6 px).
// Радиусы — геометрический ряд от coreRadius до ringStartRadius (шаг ×1.12): кольцо рисуется кадром
// ближайшего большего радиуса с масштабом ≥ 0.89, так что толщина линии почти не меняется.
const RING_KEY = 'fx_spark_ring';
function bakeRings(scene, cfg) {
  const radii = [];
  for (let r = cfg.coreRadius; ; r *= 1.12) { radii.push(Math.ceil(r)); if (r >= cfg.ringStartRadius) break; }
  const key = `${RING_KEY}_${radii.join('_')}`;
  const sizeOf = (r, w) => Math.ceil(2 * r + w + 4);
  if (!scene.textures.exists(key)) {
    const c = document.createElement('canvas');
    c.width = [4, 6].reduce((a, w) => a + radii.reduce((b, r) => b + sizeOf(r, w) + 2, 0), 0);
    c.height = sizeOf(radii[radii.length - 1], 6);
    const ctx = c.getContext('2d');
    ctx.strokeStyle = '#ffffff';
    const frames = [];
    let x = 0;
    for (const w of [4, 6]) for (const r of radii) {
      const d = sizeOf(r, w);
      ctx.lineWidth = w;
      ctx.beginPath(); ctx.arc(x + d / 2, d / 2, r, 0, Math.PI * 2); ctx.stroke();
      frames.push({ name: `w${w}_${r}`, x, d });
      x += d + 2;
    }
    const tex = scene.textures.addCanvas(key, c);
    for (const f of frames) tex.add(f.name, 0, f.x, 0, f.d, f.d);
  }
  // Текстура общая на игру; ключ зависит от радиусов (они могут отличаться по сценарию похода)
  const pick = (w) => radii.map((r) => ({ r, name: `w${w}_${r}` }));
  return { key, w4: pick(4), w6: pick(6) };
}
