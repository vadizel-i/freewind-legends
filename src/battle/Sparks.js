import { CONFIG } from '../config.js';
import * as fx from './fx.js';

// Искры: появляются только внутри полосы сцены (её нижняя половина), кольцо сужается к ядру.
// Perfect/Good определяются отклонением момента тапа от closeMs (окна в config).
export class SparkSystem {
  constructor(scene, onResult) {
    this.scene = scene;
    // Числа искр: config.sparks, поверх них — config.script[N].sparks (щадящие окна в первом походе)
    this.cfg = { ...CONFIG.sparks, ...(scene.script?.sparks ?? {}) };
    this.onResult = onResult;
    this.list = [];
    this.enabled = true;
    // Свои часы искр: идут медленнее, пока висит подсказка spark (config.hints.spark.slow) — искра живёт дольше
    this.clock = 0;
    this.lastReal = scene.time.now;
    this.nextAt = this.cfg.firstDelayMs;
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
    const root = this.scene.add.container(x, y).setDepth(5000);
    // Мягкий ореол (ADD); ядро сплошное — чтобы искра читалась на любом фоне
    const glow = this.scene.add.image(0, 0, 'fx_glow').setTint(tone.m).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.55);
    const gBase = (this.cfg.glowRadius * 2.6) / glow.width;
    glow.setScale(gBase);
    const core = this.scene.add.circle(0, 0, this.cfg.coreRadius, tone.m, 1);
    const heart = this.scene.add.circle(-6, -7, this.cfg.coreRadius * 0.42, tone.l, 0.9);
    const ring = this.scene.add.graphics();
    root.add([glow, core, heart, ring]);
    root.setScale(0);
    this.scene.tweens.add({ targets: root, scale: 1, duration: 170, ease: 'Back.Out' });
    // Ядро мягко «дышит»
    this.scene.tweens.add({ targets: glow, scale: gBase * 1.12, alpha: 0.7, duration: 360, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    const spark = { x, y, born: now, root, ring, glow, kind, target, tone };
    this.list.push(spark);
    this.scene.onSparkSpawn?.(spark);
  }

  drawRing(s, t) {
    const c = this.cfg;
    const k = Math.min(1, t / c.closeMs);
    const r = Phaser.Math.Linear(c.ringStartRadius, c.coreRadius, k);
    const inPerfect = Math.abs(t - c.closeMs) <= c.perfectWindowMs;
    const fade = t > c.closeMs ? 1 - (t - c.closeMs) / (c.lifeMs - c.closeMs) : 1;
    s.ring.clear();
    s.ring.lineStyle(inPerfect ? 6 : 4, inPerfect ? s.tone.l : s.tone.m, 0.9 * fade);
    s.ring.strokeCircle(0, 0, r);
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
    else if (!timeout && Math.abs(dt) <= c.goodWindowMs) result = 'good';

    this.scene.tweens.killTweensOf(s.glow);
    if (result === 'miss') {
      this.scene.tweens.add({ targets: s.root, alpha: 0, scale: 0.6, duration: 220, onComplete: () => s.root.destroy() });
    } else {
      s.ring.clear();
      this.burst(s.x, s.y, result === 'perfect' ? 10 : 6, s.tone.l);
      this.scene.tweens.add({ targets: s.root, alpha: 0, scale: 1.5, duration: 240, ease: 'Quad.Out', onComplete: () => s.root.destroy() });
    }
    this.onResult(result, s.x, s.y, Math.round(dt), timeout, s);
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
