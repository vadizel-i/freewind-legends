import { CONFIG } from '../config.js';
import * as fx from './fx.js';

// Анимации персонажей. Каждое действие: подготовка → действие → доводка, без Linear.
// Функции принимают юнита (его Container и слои позы) и параметры, возвращают Promise.
// Урон и реакция цели — в кадр контакта через onImpact.
//
// Поза юнита складывается из трёх слоёв (см. Unit.sync):
//   idle  — процедурный (дыхание, желе, парение, шаг), своя фаза и период у каждого;
//   act   — действие (атака, каст, прыжок), твины;
//   react — реакция на удар, твины.
// Смещения x/oy — в px мира, rot — радианы (плюс = наклон вперёд), sx/sy — множители.

const A = () => CONFIG.anim;
const DEG = Math.PI / 180;

// ---------- Базовые помощники ----------

// Твин юнита: регистрируется в u.tw (для hit-stop), резолвится по окончании или остановке.
export function tw(u, cfg) {
  return new Promise((resolve) => {
    let t = null;
    const done = () => { if (t) u.tw.delete(t); resolve(); };
    t = u.scene.tweens.add({ ease: 'Sine.InOut', ...cfg, onComplete: done, onStop: done });
    u.tw.add(t);
  });
}

export const wait = (u, ms) => tw(u, { targets: { v: 0 }, v: 1, duration: ms });

// Остановить твины слоя (например, react перед новой реакцией).
function stopLayer(u, layer) {
  for (const t of u.scene.tweens.getTweensOf(layer)) t.stop();
}

// onImpact, который срабатывает ровно один раз: если действие прервали до контакта
// (например, способностью), урон всё равно наносится — числа геймплея не теряются.
function once(fn) {
  let done = false;
  return () => { if (!done) { done = true; fn?.(); } };
}

// Прервать текущее действие и плавно вернуть позу (отброс, смена действия).
export function resetAct(u, ms = 160) {
  u.actToken++;
  u.depthBias = 0;
  stopLayer(u, u.act);
  return tw(u, { targets: u.act, x: 0, oy: 0, sx: 1, sy: 1, rot: 0, duration: ms, ease: 'Quad.Out' });
}

// Hit-stop: оба участника замирают (твины на паузе, idle-часы стоят).
export function hitStop(units, ms) {
  const list = units.filter((u) => u && u.root.active);
  if (!list.length || ms <= 0) return;
  const paused = [];
  for (const u of list) {
    u.freezeMs = Math.max(u.freezeMs, ms);
    for (const t of u.tw) if (!t.isPaused()) { t.pause(); paused.push(t); }
  }
  list[0].scene.time.delayedCall(ms, () => paused.forEach((t) => t.isPaused() && t.resume()));
}

// Частицы с общим потолком на сцену (мягкое свечение; add=false — обычный режим, для пыли).
const canSpawn = fx.canSpawn;
function particle(scene, x, y, r, color, alpha, depth, tween, add = true) {
  const size = r * 2.6;
  const base = size / 64;
  const t = typeof tween.scale === 'number' ? { ...tween, scale: base * tween.scale } : tween;
  return fx.puff(scene, 'fx_glow', x, y, { size, tint: color, alpha, depth, add }, t);
}

// Частица любой формы (make создаёт объект), с тем же потолком.
export function particleShape(scene, make, tween) {
  if (!canSpawn(scene)) return null;
  scene.__particles++;
  const p = make();
  scene.tweens.add({
    ease: 'Quad.Out', ...tween, targets: p,
    onComplete: () => { p.destroy(); scene.__particles--; },
  });
  return p;
}

export function dust(u, n = 3) {
  const s = u.scene;
  for (let i = 0; i < n; i++) {
    const back = -u.facingDir * Phaser.Math.Between(4, 22) * u.rowScale;
    particle(s, u.x + back, u.y - 2, Phaser.Math.Between(5, 9) * u.rowScale, 0xd8bf94, 0.6, u.y - 1, {
      x: u.x + back * 2, y: u.y - Phaser.Math.Between(8, 18), scale: 1.8, alpha: 0, duration: Phaser.Math.Between(360, 520),
    }, false);
  }
}

// Точки на теле юнита в мире.
export function handPoint(u) {
  const tip = u.tipWorld;
  if (tip) return tip; // снаряды и свечение — из навершия оружия
  const hand = u.sp.hand; // точка броска в долях текстуры (дух — лапки)
  if (hand) return u.worldOf(u.body, hand.x * u.body.width, hand.y * u.body.height);
  const c = A().cast;
  return { x: u.x + u.act.x + u.facingDir * u.height * c.handX, y: u.y + u.act.oy - u.height * c.handY };
}
export function chestPoint(u) {
  return { x: u.x + u.act.x + u.react.x, y: u.y - u.height * 0.5 };
}

// ---------- Idle-слой (процедурный) ----------

export function setIdle(u, mode, blendMs = 220) {
  if (u.idle.mode === mode) return Promise.resolve();
  u.idle.prev = u.idle.mode;
  u.idle.mode = mode;
  u.idle.blend = 0;
  u.scene.tweens.killTweensOf(u.idle);
  return new Promise((res) => u.scene.tweens.add({
    targets: u.idle, blend: 1, duration: blendMs, ease: 'Sine.InOut', onComplete: res,
  }));
}

export const idle = (u, mode = u.defaultIdle) => setIdle(u, mode);
export const step = (u) => setIdle(u, 'step', 260);

const ZERO = () => ({ oy: 0, sx: 1, sy: 1, rot: 0, shadow: 1 });

function modeOffsets(u, mode) {
  const o = ZERO();
  if (!mode || mode === 'none') return o;
  const c = mode === 'step' ? A().step : A().idle[mode];
  if (!c) return o;
  const ph = (u.idleClock / (c.periodMs * u.tempo)) * Math.PI * 2 + u.phase;
  const s = Math.sin(ph);
  switch (mode) {
    case 'breath': {
      const k = 0.5 + 0.5 * s;
      o.sy = 1 + c.sy * k;
      o.sx = 1 + c.sx * k;
      o.rot = c.leanDeg * DEG * Math.sin(ph * 0.5);
      break;
    }
    case 'jelly':
      o.sx = 1 + c.amp * s;
      o.sy = 1 - c.amp * s;
      break;
    case 'sway':
      o.rot = c.leanDeg * DEG * s;
      o.oy = -c.oy * Math.abs(Math.cos(ph));
      break;
    case 'hover':
      o.oy = -c.base - c.oy * (0.5 + 0.5 * s);
      o.sy = 1 + c.sy * s;
      o.shadow = c.shadowAlpha;
      break;
    case 'step': {
      const a = Math.abs(Math.sin(ph));
      o.oy = -c.lift * a;
      o.rot = c.leanDeg * DEG + c.wobbleDeg * DEG * Math.sin(ph);
      o.sy = 1 - c.squash * (1 - a);
      o.sx = 1 + c.squash * 0.6 * (1 - a);
      // Пыль в момент касания земли (каждые dustEvery шагов)
      const n = Math.floor(ph / Math.PI);
      if (n !== u.lastStep) {
        u.lastStep = n;
        if (n % c.dustEvery === 0) dust(u, 2);
      }
      break;
    }
  }
  return o;
}

export function idleOffsets(u) {
  const cur = modeOffsets(u, u.idle.mode);
  const b = u.idle.blend;
  if (b >= 1 || !u.idle.prev) return cur;
  const p = modeOffsets(u, u.idle.prev);
  const L = Phaser.Math.Linear;
  return { oy: L(p.oy, cur.oy, b), sx: L(p.sx, cur.sx, b), sy: L(p.sy, cur.sy, b), rot: L(p.rot, cur.rot, b), shadow: L(p.shadow, cur.shadow, b) };
}

// ---------- Ближняя атака (воин) ----------

// Длина рывка до контакта: зазор между краями силуэтов + bite (заход внутрь), не больше maxDash.
// Милишник стоит в контакте (BattleScene), поэтому рывок короткий; без цели — maxDash / 2.
function dashLen(u, target, c) {
  if (!target || !u.edgeGapTo) return c.maxDash / 2;
  return Phaser.Math.Clamp(u.edgeGapTo(target) + c.bite, 0, c.maxDash);
}

export async function melee(u, { target, onImpact, power = 1 } = {}) {
  const c = A().melee, a = u.act, d = u.facingDir;
  const token = ++u.actToken;
  const impact = once(onImpact);
  u.depthBias = 1;
  const dash = dashLen(u, target, c);
  // Подготовка: присед и замах назад
  await tw(u, { targets: a, x: -d * c.windupBack, sy: 1 - c.windupSquash, sx: 1 + c.windupSquash * 0.6, rot: -c.leanDeg * DEG * 0.6, duration: c.windupMs, ease: 'Quad.Out' });
  if (token !== u.actToken) return impact();
  // Рывок до контакта с растяжением
  await tw(u, { targets: a, x: d * dash, sx: 1 + c.stretch, sy: 1 - c.stretch * 0.5, rot: c.leanDeg * DEG, duration: c.dashMs, ease: 'Quad.In' });
  if (token !== u.actToken) return impact();
  // Дуга удара до цели, onImpact в кадр контакта
  await slash(u, target, power, impact);
  if (token !== u.actToken) return;
  // Возврат с перелётом и оседанием
  await tw(u, { targets: a, x: -d * c.overshoot, sx: 1, sy: 1, rot: -c.leanDeg * DEG * 0.25, duration: c.returnMs, ease: 'Cubic.Out' });
  if (token === u.actToken) u.depthBias = 0;
  if (token !== u.actToken) return;
  await Promise.all([
    tw(u, { targets: a, x: 0, rot: 0, duration: c.settleMs, ease: 'Sine.Out' }),
    tw(u, { targets: a, sy: 1 - c.settleSquash, duration: c.settleMs / 2, yoyo: true, ease: 'Sine.InOut' }),
  ]);
}

function slash(u, target, power, onImpact) {
  const c = A().melee, s = u.scene, d = u.facingDir;
  const fromX = u.x + u.act.x + d * u.height * 0.18;
  const toX = target ? target.x : fromX + d * 100;
  const cx = (fromX + toX) / 2;
  const cy = u.y - u.height * 0.45;
  const r = Math.max(c.arcRadius, Math.abs(toX - fromX) / 2 + 12) * power;
  // Замах сверху-сзади вниз-вперёд
  const a0 = d > 0 ? -110 * DEG : -70 * DEG;
  const sweep = d > 0 ? 140 * DEG : -140 * DEG;
  const g = s.add.graphics().setDepth(Math.max(u.y, target?.y ?? 0) + 5);
  const st = { p: 0 };
  let hit = false;
  return new Promise((res) => {
    const t = s.tweens.add({
      targets: st, p: 1, duration: c.arcMs, ease: 'Cubic.Out',
      onUpdate: () => {
        g.clear();
        const end = a0 + sweep * st.p;
        const start = a0 + sweep * Math.max(0, st.p - 0.45);
        for (let i = 0; i < 3; i++) {
          g.lineStyle(c.arcWidth * power * (1 - i * 0.3), i === 0 ? 0xfff6dc : CONFIG.colors.gold, 0.85 - i * 0.25);
          g.beginPath();
          g.arc(cx, cy, r - i * 6, start, end, d < 0);
          g.strokePath();
        }
        if (!hit && st.p >= c.impactAt) { hit = true; onImpact?.(); }
      },
      onComplete: () => {
        u.tw.delete(t);
        if (!hit) onImpact?.();
        s.tweens.add({ targets: g, alpha: 0, duration: 140, ease: 'Quad.Out', onComplete: () => g.destroy() });
        res();
      },
    });
    u.tw.add(t);
  });
}

// ---------- Каст (лидер, маг) ----------

export async function cast(u, { target, point, kind = 'water', onImpact, scale = 1 } = {}) {
  const c = A().cast, a = u.act, d = u.facingDir, s = u.scene;
  const token = ++u.actToken;
  const impact = once(onImpact);
  const pr = A().projectiles[kind];
  const hp = handPoint(u);
  const glow = fx.glow(s, hp.x, hp.y - c.rise, { size: c.glowRadius * 3 * scale, tint: pr.color, alpha: 0, depth: u.y + 3 });
  const gBase = glow.scaleX;
  glow.setScale(gBase * 0.3);
  // Подъём и свечение
  await Promise.all([
    tw(u, { targets: a, oy: -c.rise, sy: 1 + c.stretch, sx: 1 - c.stretch * 0.5, rot: -c.leanDeg * DEG, duration: c.riseMs, ease: 'Sine.Out' }),
    tw(u, { targets: glow, alpha: c.glowAlpha, scale: gBase, duration: c.riseMs, ease: 'Sine.Out' }),
  ]);
  if (token !== u.actToken) { glow.destroy(); return impact(); }
  // Снаряд по дуге со шлейфом; отдача в момент выпуска
  const from = handPoint(u);
  const to = target ? chestPoint(target) : point;
  const flight = projectile(s, from, to, kind, { onImpact: impact, scale });
  s.tweens.add({ targets: glow, alpha: 0, scale: gBase * 1.5, duration: c.recoilMs, ease: 'Quad.Out', onComplete: () => glow.destroy() });
  await tw(u, { targets: a, x: -d * c.recoil, oy: 0, sy: 1 - c.stretch * 0.6, sx: 1 + c.stretch * 0.4, rot: c.leanDeg * DEG * 0.4, duration: c.recoilMs, ease: 'Quad.Out' });
  if (token === u.actToken) await tw(u, { targets: a, x: 0, sy: 1, sx: 1, rot: 0, duration: c.settleMs, ease: 'Back.Out' });
  await flight;
}

// Снаряд по квадратичной кривой со шлейфом, на мягких текстурах (ADD).
// water — капля, вытянутая по полёту, шлейф капель, при попадании кольцо и брызги с гравитацией;
// leaf — листик с вращением и искрами; spark — звезда-искра со свечением.
export function projectile(scene, from, to, kind, { onImpact, scale = 1 } = {}) {
  const p = A().projectiles[kind];
  const r = p.radius * scale;
  const ADD = Phaser.BlendModes.ADD;
  const halo = scene.add.image(from.x, from.y, 'fx_glow').setTint(p.color).setBlendMode(ADD).setDepth(6000).setAlpha(p.haloAlpha ?? 0.75);
  let shine = null;
  halo.setScale((r * 4.5) / 64);
  let body;
  if (kind === 'water') {
    // Тело капли — обычный режим в цвет воды (ADD на светлом лесу выбеливает синий), блик — ADD
    body = scene.add.image(from.x, from.y, 'fx_drop').setTint(p.color).setDepth(6001);
    body.setScale((r * 2 * p.stretch) / 64, (r * 2) / 40);
    shine = scene.add.image(from.x, from.y, 'fx_drop').setTint(p.core).setBlendMode(ADD).setDepth(6002).setAlpha(0.9);
    shine.setScale((r * 1.1 * p.stretch) / 64, (r * 0.9) / 40);
  } else if (kind === 'leaf') {
    body = scene.add.image(from.x, from.y, 'fx_leaf').setTint(p.color).setDepth(6001);
    body.setScale((r * 2.2) / 32);
  } else if (p.texture) {
    // Снаряд-картинка (семечко духа): size — видимый размер по большей стороне
    body = scene.add.image(from.x, from.y, p.texture).setDepth(6001);
    body.setScale((p.size * scale) / Math.max(body.width, body.height));
  } else {
    body = scene.add.image(from.x, from.y, 'fx_star').setTint(p.core).setBlendMode(ADD).setDepth(6001);
    body.setScale((r * 3) / 64);
  }
  const ctrl = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - p.arcHeight };
  const st = { t: 0 };
  let trail = 0, frame = 0;
  return new Promise((res) => scene.tweens.add({
    targets: st, t: 1, duration: p.flightMs, ease: 'Sine.InOut',
    onUpdate: () => {
      const t = st.t, m = 1 - t;
      const x = m * m * from.x + 2 * m * t * ctrl.x + t * t * to.x;
      const y = m * m * from.y + 2 * m * t * ctrl.y + t * t * to.y;
      // Направление полёта (производная кривой)
      const dx = 2 * m * (ctrl.x - from.x) + 2 * t * (to.x - ctrl.x);
      const dy = 2 * m * (ctrl.y - from.y) + 2 * t * (to.y - ctrl.y);
      const ang = Math.atan2(dy, dx);
      halo.setPosition(x, y);
      body.setPosition(x, y);
      if (kind === 'water') { body.setRotation(ang); shine.setPosition(x, y).setRotation(ang); }
      else if (p.spin) body.setRotation(t * Math.PI * 2 * p.spin);
      else body.setRotation(t * 3);
      if (trail < p.trail && (frame++ % 2 === 0)) {
        trail++;
        if (kind === 'water') {
          fx.puff(scene, 'fx_drop', x, y, { size: r * 1.6, tint: p.color, alpha: 0.75, depth: 5999, rotation: ang, add: false }, { scaleX: 0.01, scaleY: 0.01, alpha: 0, duration: 300 });
        } else {
          fx.puff(scene, kind === 'leaf' ? 'fx_star' : 'fx_glow', x, y, { size: r * 1.6, tint: p.core, alpha: 0.8, depth: 5999 }, { scale: 0.01, alpha: 0, duration: 300 });
        }
      }
    },
    onComplete: () => {
      halo.destroy();
      body.destroy();
      shine?.destroy();
      fx.ring(scene, to.x, to.y, { size: p.ringSize * scale, tint: p.color, ms: 320 });
      if (kind === 'water') fx.splash(scene, to.x, to.y, p.splash, { tint: p.color, size: r * 1.4, gravity: p.gravity });
      else if (p.leaves) fx.leafBurst(scene, to.x, to.y, p.leaves, { tints: p.leafColor, size: p.leafSize * scale });
      else fx.stars(scene, to.x, to.y, 3, { tint: p.core, size: r * 2.2 });
      onImpact?.();
      res();
    },
  }));
}

// ---------- Реакция на удар ----------

export async function hit(u, { from = null, crit = false } = {}) {
  const c = A().hit, r = u.react, s = u.scene;
  const token = ++u.hitToken;
  stopLayer(u, r);
  hitStop([u, from], c.hitStopMs);
  // Один белый тон (не мигание)
  const whites = u.whiteParts;
  whites.forEach((w) => s.tweens.killTweensOf(w));
  whites.forEach((w) => w.setAlpha(c.whiteAlpha));
  s.tweens.add({ targets: whites, alpha: 0, duration: c.whiteMs, ease: 'Quad.Out' });
  const dir = from ? (Math.sign(u.x - from.x) || -u.facingDir) : -u.facingDir;
  // Тяжёлый удар (щит): отброс и сплющивание сильнее
  const heavy = from?.heavyHit;
  const k = (crit ? c.critMul : 1) * (heavy?.knockMul ?? 1);
  const q = heavy?.squashMul ?? 1;
  await wait(u, c.hitStopMs);
  if (token !== u.hitToken) return;
  await tw(u, { targets: r, x: dir * c.knockback * k, sx: 1 + c.squash * q * (crit ? c.critMul : 1), sy: 1 - c.squash * q * (crit ? c.critMul : 1), duration: c.outMs, ease: 'Quad.Out' });
  if (token !== u.hitToken) return;
  await tw(u, { targets: r, x: 0, sx: 1, sy: 1, duration: c.backMs, ease: 'Back.Out' });
}

// ---------- Выбывание героя ----------

export async function knockout(u) {
  const c = A().knockout;
  u.actToken++; u.hitToken++;
  stopLayer(u, u.act); stopLayer(u, u.react);
  u.depthBias = 0;
  resetWeapon(u, 300);
  setIdle(u, 'none', 300);
  u.bodyParts.forEach((b) => b.setTint(c.tint));
  await Promise.all([
    tw(u, { targets: u.act, x: 0, oy: 0, sy: c.sy, sx: c.sx, rot: c.leanDeg * DEG, duration: c.ms, ease: 'Cubic.Out' }),
    tw(u, { targets: u.react, x: 0, sx: 1, sy: 1, duration: c.ms * 0.5, ease: 'Sine.Out' }),
    tw(u, { targets: u.bodyParts, alpha: c.alpha, duration: c.ms, ease: 'Sine.Out' }),
    tw(u, { targets: u.hazeParts, alpha: 0, duration: c.ms, ease: 'Sine.Out' }),
    tw(u, { targets: u, shadowMul: c.shadow, duration: c.ms, ease: 'Sine.Out' }),
  ]);
}

// Для ?lab: вернуть героя после выбывания.
export async function revive(u) {
  u.alive = true;
  u.hp = u.maxHp;
  u.bodyParts.forEach((b) => b.clearTint());
  setIdle(u, u.defaultIdle, 400);
  await Promise.all([
    tw(u, { targets: u.act, sy: 1, sx: 1, rot: 0, duration: 360, ease: 'Back.Out' }),
    tw(u, { targets: u.bodyParts, alpha: 1, duration: 300 }),
    tw(u, { targets: u.hazeParts, alpha: u.row.haze, duration: 300 }),
    tw(u, { targets: u, shadowMul: 1, duration: 300 }),
  ]);
}

// ---------- Слайм: прыжок ----------
// присел → вылет с вытягиванием → полёт → приземление со сплющиванием → затухающее колебание.
export async function slimeJump(u, { dx = 0, durationMs = A().slimeJump.labDurationMs } = {}) {
  const c = A().slimeJump, a = u.act;
  const token = ++u.actToken;
  const tc = durationMs * c.crouchFrac;
  const ta = durationMs * c.airFrac;
  const tw0 = Math.max(80, durationMs - tc - ta - c.landMs);
  await tw(u, { targets: a, sy: 1 - c.crouch, sx: 1 + c.crouch * 0.8, duration: tc, ease: 'Quad.Out' });
  if (token !== u.actToken) return;
  // Полёт: x движется плавно, высота — вверх Quad.Out, вниз Quad.In, форма — вытянута на взлёте
  const fly = tw(u, { targets: u, x: u.x + dx, duration: ta, ease: 'Sine.InOut' });
  await tw(u, { targets: a, oy: -c.height, sy: 1 + c.stretch, sx: 1 - c.stretch * 0.7, duration: ta / 2, ease: 'Quad.Out' });
  if (token !== u.actToken) return;
  await tw(u, { targets: a, oy: 0, sy: 1 + c.stretch * 0.4, sx: 1 - c.stretch * 0.3, duration: ta / 2, ease: 'Quad.In' });
  await fly;
  if (token !== u.actToken) return;
  await tw(u, { targets: a, sy: 1 - c.land, sx: 1 + c.land * 0.8, duration: c.landMs, ease: 'Quad.Out' });
  if (token !== u.actToken) return;
  dust(u, 3);
  // Затухающее колебание 2–3 цикла
  const st = { t: 0 };
  await tw(u, {
    targets: st, t: 1, duration: tw0, ease: 'Linear',
    onUpdate: () => {
      const e = Math.exp(-c.wobbleDecay * st.t) * Math.cos(Math.PI * 2 * c.wobbleCycles * st.t);
      a.sy = 1 - c.land * e;
      a.sx = 1 + c.land * 0.8 * e;
    },
  });
  a.sx = 1; a.sy = 1;
}

// ---------- Общий набор врагов: выпад ----------

// heavy (def.heavy, кабан) — числа из anim.lungeHeavy: наклон, пыль, тряска, сильный отброс цели.
export async function lunge(u, { target, onImpact } = {}) {
  const heavy = !!u.def.heavy;
  const c = heavy ? A().lungeHeavy : A().lunge, a = u.act, d = u.facingDir;
  const lean = (c.leanDeg ?? 0) * DEG;
  const token = ++u.actToken;
  const impact = once(onImpact);
  await tw(u, { targets: a, x: -d * c.back, rot: -lean, sy: 1 - c.squash, sx: 1 + c.squash, duration: c.windupMs, ease: heavy ? 'Sine.InOut' : 'Quad.Out' });
  if (token !== u.actToken) return impact();
  await tw(u, { targets: a, x: d * dashLen(u, target, c), oy: -c.hop, rot: lean, sy: 1 + c.squash, sx: 1 - c.squash * 0.7, duration: c.dashMs, ease: 'Quad.In' });
  if (heavy) {
    u.heavyHit = { knockMul: c.knockMul, squashMul: c.squashMul };
    dust(u, c.dust);
    u.scene.cameras.main.shake(c.shakeMs, c.shakeIntensity);
  }
  impact();
  u.heavyHit = null;
  if (token !== u.actToken) return;
  await tw(u, { targets: a, x: 0, oy: 0, rot: 0, sy: 1, sx: 1, duration: c.returnMs, ease: 'Back.Out' });
}

// ---------- Босс: атака с заметной подготовкой ----------

export async function bossAttack(u, { target, onImpact } = {}) {
  const c = A().boss, a = u.act, d = u.facingDir;
  const token = ++u.actToken;
  await tw(u, { targets: a, oy: -c.rise, rot: c.leanDeg * DEG, sx: 1 + c.grow, sy: 1 + c.grow, x: -d * c.dist * 0.3, duration: c.windupMs, ease: 'Sine.InOut' });
  if (token !== u.actToken) return;
  await tw(u, { targets: a, oy: 0, x: d * c.dist, rot: -c.leanDeg * DEG * 0.8, sy: 1 - c.squash, sx: 1 + c.squash, duration: c.strikeMs, ease: 'Quad.In' });
  u.scene.cameras.main.shake(c.shakeMs, c.shakeIntensity);
  dust(u, 5);
  onImpact?.();
  if (token !== u.actToken) return;
  await tw(u, { targets: a, x: 0, rot: 0, sx: 1, sy: 1, duration: c.returnMs, ease: 'Back.Out' });
}

// ---------- Страж: луч энергии из ядра ----------
// Замах: искры стягиваются к ядру, ядро разгорается (u.core.charge), кольцо на земле, тело откидывается и
// приседает. Луч из ядра в цель (три слоя fx_beam), дрожит и искрит, тело отжимает назад; урон при касании.
export async function coreAttack(u, { target, point, onImpact } = {}) {
  const c = A().coreAttack, a = u.act, d = u.facingDir, s = u.scene, fam = CONFIG.colors.fam;
  const ADD = Phaser.BlendModes.ADD;
  const token = ++u.actToken;
  const impact = once(onImpact);
  const core = u.core;
  if (!core) return impact();
  for (let i = 0; i < c.gather; i++) {
    const ang = Math.random() * Math.PI * 2;
    const r = c.gatherRadius * (0.7 + Math.random() * 0.3) * u.rowScale;
    s.time.delayedCall((i * c.windupMs * 0.7) / c.gather, () => {
      const q = u.coreWorld;
      if (!q || token !== u.actToken || !u.root.active) return;
      fx.puff(s, 'fx_star', q.x + Math.cos(ang) * r, q.y + Math.sin(ang) * r, { size: 24, tint: i % 2 ? fam.pistachio.l : fam.honey.l, alpha: 0.9, depth: 6000 },
        { x: q.x, y: q.y, scale: 0.01, alpha: 0.2, duration: c.windupMs * 0.4, ease: 'Quad.In' });
    });
  }
  fx.ring(s, u.x, u.y, { size: c.groundRing * u.rowScale, tint: fam.honey.m, alpha: 0.6, ms: c.windupMs, depth: u.y - 1, flat: CONFIG.layout.zones.areaFlat });
  await Promise.all([
    tw(u, { targets: a, x: -d * c.back, rot: -c.leanDeg * DEG, sy: 1 - c.crouch, sx: 1 + c.crouch * 0.6, duration: c.windupMs, ease: 'Sine.InOut' }),
    tw(u, { targets: core, charge: 1, duration: c.windupMs, ease: 'Sine.In' }),
  ]);
  if (token !== u.actToken || !u.root.active) { tw(u, { targets: core, charge: 0, duration: 200 }); return impact(); }

  const from = u.coreWorld;
  const to = target ? chestPoint(target) : point;
  const len = Phaser.Math.Distance.Between(from.x, from.y, to.x, to.y);
  const ang = Math.atan2(to.y - from.y, to.x - from.x);
  const W = c.beamWidth * u.rowScale;
  const layers = [
    { tint: fam.pistachio.l, w: W * 2.4, alpha: 0.45 },
    { tint: fam.honey.m, w: W, alpha: 0.9 },
    { tint: fam.honey.l, w: W * 0.38, alpha: 1 },
  ].map((L, i) => {
    const im = s.add.image(from.x, from.y, 'fx_beam').setOrigin(0, 0.5).setRotation(ang)
      .setTint(L.tint).setBlendMode(ADD).setDepth(6000 + i).setAlpha(L.alpha);
    im.setScale(0.001, L.w / im.height);
    im.baseY = L.w / im.height;
    return im;
  });
  const lenScale = len / layers[0].width;
  const hitGlow = fx.glow(s, to.x, to.y, { size: c.flashSize, tint: fam.honey.l, alpha: 0, depth: 6004 });
  const hk = hitGlow.scaleX;
  // Выброс: тело подаётся вперёд, потом луч отжимает его назад
  tw(u, { targets: a, x: d * c.thrust, rot: c.leanDeg * 0.4 * DEG, sy: 1 + c.stretch, sx: 1 - c.stretch * 0.5, duration: c.beamGrowMs, ease: 'Quad.Out' });
  await new Promise((res) => s.tweens.add({ targets: layers, scaleX: lenScale, duration: c.beamGrowMs, ease: 'Quad.Out', onComplete: res }));
  // Касание: урон, свечение и кольцо на цели, долгая слабая тряска
  impact();
  s.cameras.main.shake(c.shakeMs, c.shakeIntensity);
  fx.ring(s, to.x, to.y, { size: c.flashSize * 0.9, tint: fam.honey.m, ms: 360 });
  fx.stars(s, to.x, to.y, 5, { tint: fam.honey.l, size: 28 });
  s.tweens.add({ targets: hitGlow, alpha: c.flashAlpha, duration: 120, ease: 'Quad.Out' });
  tw(u, { targets: a, x: -d * c.recoil, rot: -c.leanDeg * 0.3 * DEG, sy: 1, sx: 1, duration: c.beamHoldMs, ease: 'Sine.Out' });
  // Удержание: луч дрожит по толщине, по нему бегут искры, у цели вспыхивают звёздочки
  const st = { t: 0 };
  let nextMote = 0;
  await new Promise((res) => s.tweens.add({
    targets: st, t: 1, duration: c.beamHoldMs, ease: 'Linear', onComplete: res,
    onUpdate: () => {
      const ms = st.t * c.beamHoldMs;
      const f = 1 + c.flicker * Math.sin(ms * 0.06) * Math.sin(ms * 0.023 + 1);
      layers.forEach((im) => im.setScale(lenScale, im.baseY * f));
      hitGlow.setScale(hk * (0.95 + 0.1 * Math.sin(ms * 0.05)));
      if (ms >= nextMote) {
        nextMote += c.beamHoldMs / c.motes;
        const k = Math.random();
        const px = from.x + (to.x - from.x) * k, py = from.y + (to.y - from.y) * k;
        const side = (Math.random() < 0.5 ? -1 : 1) * Phaser.Math.Between(10, 26);
        fx.puff(s, 'fx_star', px, py, { size: 18, tint: k > 0.5 ? fam.honey.l : fam.pistachio.l, alpha: 0.9, depth: 6003 },
          { x: px - Math.sin(ang) * side + Math.cos(ang) * 20, y: py + Math.cos(ang) * side + Math.sin(ang) * 20, scale: 0.01, alpha: 0, duration: 380 });
      }
    },
  }));
  // Затухание: луч сужается, ядро гаснет, тело возвращается
  tw(u, { targets: core, charge: 0, duration: c.beamFadeMs * 1.6, ease: 'Quad.Out' });
  s.tweens.add({ targets: hitGlow, alpha: 0, scale: hk * 1.3, duration: c.beamFadeMs * 1.4, ease: 'Sine.Out', onComplete: () => hitGlow.destroy() });
  s.tweens.add({ targets: layers, scaleY: 0.001, alpha: 0, duration: c.beamFadeMs, ease: 'Quad.In', onComplete: () => layers.forEach((im) => im.destroy()) });
  if (token === u.actToken) await tw(u, { targets: a, x: 0, rot: 0, sx: 1, sy: 1, duration: c.returnMs, ease: 'Back.Out' });
}

// ---------- Походки врагов (def.move) ----------
// Перемещение врага на dx за durationMs своей походкой: stomp — тяжёлые шаги, glide — парение, иначе прыжок слайма.
export function move(u, { dx = 0, durationMs = 600 } = {}) {
  if (u.def.move === 'stomp') return stomp(u, { dx, durationMs });
  if (u.def.move === 'glide') return glide(u, { dx, durationMs });
  return slimeJump(u, { dx, durationMs });
}
// Длина одного захода перемещения, px
export function moveDist(u) {
  const m = u.def.move;
  return (m === 'stomp' || m === 'glide') ? A()[m].dist : A().slimeJump.hopDist;
}

// Тяжёлые шаги: подъём на каждом шаге, переваливание с ноги на ногу, наклон вперёд, присед и пыль при касании
export async function stomp(u, { dx = 0, durationMs = 600 } = {}) {
  const c = A().stomp, a = u.act;
  const token = ++u.actToken;
  const steps = Math.max(1, Math.round(durationMs / c.stepMs));
  const x0 = u.x, st = { t: 0 };
  let last = 0;
  await tw(u, {
    targets: st, t: 1, duration: durationMs, ease: 'Linear',
    onUpdate: () => {
      if (token !== u.actToken) return;
      const ph = st.t * steps * Math.PI;
      const up = Math.abs(Math.sin(ph));
      u.x = x0 + dx * st.t;
      a.oy = -c.lift * up;
      a.rot = c.leanDeg * DEG + c.rockDeg * DEG * Math.sin(ph);
      a.sy = 1 - c.squash * (1 - up);
      a.sx = 1 + c.squash * 0.6 * (1 - up);
      const n = Math.floor(ph / Math.PI + 0.001);
      if (n !== last) { last = n; dust(u, c.dust); }
    },
  });
  if (token === u.actToken) await tw(u, { targets: a, oy: 0, rot: 0, sx: 1, sy: 1, duration: c.settleMs, ease: 'Sine.Out' });
}

// Парение: плывёт с наклоном по ходу, чуть поднимается и растягивается, за собой оставляет пыльцу
export async function glide(u, { dx = 0, durationMs = 600 } = {}) {
  const c = A().glide, a = u.act, s = u.scene;
  const token = ++u.actToken;
  const x0 = u.x, st = { t: 0 };
  const dir = Math.sign(dx) || u.facingDir;
  // Наклон «вперёд» по ходу: если летит назад (от героев), наклон обратный
  const lean = dir === u.facingDir ? 1 : -1;
  let nextTrail = 0;
  await tw(u, {
    targets: st, t: 1, duration: durationMs, ease: 'Linear',
    onUpdate: () => {
      if (token !== u.actToken) return;
      const e = Phaser.Math.Easing.Sine.InOut(st.t);
      const arc = Math.sin(Math.PI * st.t);
      u.x = x0 + dx * e;
      a.rot = lean * c.tiltDeg * DEG * arc;
      a.oy = -c.rise * arc;
      a.sx = 1 + c.stretch * arc;
      a.sy = 1 - c.stretch * 0.6 * arc;
      const ms = st.t * durationMs;
      if (ms >= nextTrail) {
        nextTrail += c.trailEveryMs;
        const p = chestPoint(u);
        const bx = p.x - dir * 14 * u.rowScale, by = p.y + Phaser.Math.Between(-10, 16);
        fx.puff(s, 'fx_glow', bx, by, { size: 16, tint: c.trailColor, alpha: 0.8, depth: u.y - 1 },
          { x: bx - dir * 20, y: by + 14, scale: 0.01, alpha: 0, duration: 520 });
      }
    },
  });
  if (token === u.actToken) await tw(u, { targets: a, oy: 0, rot: 0, sx: 1, sy: 1, duration: c.settleMs, ease: 'Sine.Out' });
}

// ---------- Ульта (заготовка) ----------
// legendary: сильнее, лучи, glow Phaser (если включён в config.fx и есть WebGL).

export async function ult(u, { targets = [], onImpact, legendary = false } = {}) {
  const c = A().ult, L = c.legendary, s = u.scene, a = u.act;
  const k = legendary ? L.mul : 1;
  const token = ++u.actToken;
  const cx = u.x, cy = u.y - u.height * 0.55;
  const ring = s.add.image(cx, cy, 'fx_ring').setTint(CONFIG.colors.goldLight).setBlendMode(Phaser.BlendModes.ADD).setDepth(u.y + 4).setAlpha(0);
  const rBase = (c.ringRadius * k * 2) / ring.width;
  ring.setScale(rBase * 0.2);
  let glowFx = null;
  if (legendary && CONFIG.fx.phaserFx && s.renderer.type === Phaser.WEBGL && u.body.preFX) {
    glowFx = u.body.preFX.addGlow(L.glowColor, 0, 0, false, 0.1, 12);
    s.tweens.add({ targets: glowFx, outerStrength: L.glowStrength, duration: c.riseMs, ease: 'Sine.Out' });
  }
  const rays = [];
  if (legendary) {
    for (let i = 0; i < L.rays; i++) {
      const r = s.add.rectangle(cx, cy, 6, c.ringRadius * k * 1.6, L.glowColor, 0).setOrigin(0.5, 1).setDepth(u.y - 2);
      r.rotation = (i / L.rays) * Math.PI * 2;
      rays.push(r);
    }
    s.tweens.add({ targets: rays, alpha: 0.35, duration: c.riseMs, ease: 'Sine.Out' });
    s.tweens.add({ targets: rays, rotation: '+=0.6', duration: c.riseMs + c.holdMs + c.burstMs, ease: 'Sine.InOut' });
  }
  // Уборка, если ульту прервали до выброса
  const abort = () => {
    s.tweens.add({ targets: [ring, ...rays], alpha: 0, duration: 200, onComplete: () => { ring.destroy(); rays.forEach((r) => r.destroy()); } });
    if (glowFx) u.body.preFX?.remove(glowFx);
  };
  // Подъём и накопление
  await Promise.all([
    tw(u, { targets: a, oy: -c.rise * k, sx: 1 + c.grow * k, sy: 1 + c.grow * k, rot: -4 * DEG, duration: c.riseMs, ease: 'Back.Out' }),
    tw(u, { targets: ring, scale: rBase, alpha: 0.9, duration: c.riseMs, ease: 'Back.Out' }),
  ]);
  if (token !== u.actToken) return abort();
  await wait(u, c.holdMs);
  if (token !== u.actToken) return abort();
  // Выброс: волна по целям
  s.cameras.main.shake(120, 0.003 * k);
  s.tweens.add({ targets: ring, scale: rBase * 2.2, alpha: 0, duration: c.burstMs, ease: 'Cubic.Out', onComplete: () => ring.destroy() });
  const points = targets.length ? targets.map(chestPoint) : [{ x: cx + u.facingDir * 220, y: cy }];
  for (const p of points) {
    fx.puff(s, 'fx_glow', p.x, p.y, { size: c.burstRadius * k * 0.3, tint: CONFIG.colors.goldLight, alpha: 0.9, depth: 6500 },
      { scale: (c.burstRadius * k * 1.4) / 64, alpha: 0, duration: c.burstMs, ease: 'Cubic.Out' });
    fx.ring(s, p.x, p.y, { size: c.burstRadius * k * 1.2, tint: CONFIG.colors.goldLight, ms: c.burstMs });
    fx.stars(s, p.x, p.y, 5, { tint: CONFIG.colors.goldLight, size: 30 });
  }
  onImpact?.();
  s.tweens.add({ targets: rays, alpha: 0, duration: c.burstMs, ease: 'Sine.In', onComplete: () => rays.forEach((r) => r.destroy()) });
  await tw(u, { targets: a, oy: 0, sx: 1, sy: 1, rot: 0, duration: c.returnMs, ease: 'Back.Out' });
  if (glowFx) {
    await tw(u, { targets: glowFx, outerStrength: 0, duration: 300, ease: 'Sine.In' });
    u.body.preFX.remove(glowFx);
  }
}

// ---------- Смерть врага ----------
// Сплющивание, исчезновение, всплеск частиц. Искры удачи — luckSparks (летят в HUD).
export async function enemyDeath(u) {
  const c = A().enemyDeath, s = u.scene;
  u.actToken++; u.hitToken++;
  stopLayer(u, u.act);
  setIdle(u, 'none', 100);
  const p = chestPoint(u);
  for (let i = 0; i < c.burst; i++) {
    const a = (Math.PI * 2 * i) / c.burst + Math.random() * 0.5;
    const d = Phaser.Math.Between(30, 70) * u.rowScale;
    particle(s, p.x, p.y, Phaser.Math.Between(4, 8) * u.rowScale, u.def.deathColor ?? c.burstColor, 0.9, u.y + 5, {
      x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d * 0.7, alpha: 0, scale: 0.3, duration: Phaser.Math.Between(320, 480),
    });
  }
  await Promise.all([
    tw(u, { targets: u.act, sy: 0.22, sx: 1.4, oy: 0, duration: c.squashMs, ease: 'Quad.In' }),
    tw(u, { targets: u.root, alpha: 0, duration: c.fadeMs, delay: c.squashMs * 0.5, ease: 'Sine.In' }),
  ]);
}

// 2–4 искры удачи летят по дуге из точки from в точку to; onArrive на каждой.
export function luckSparks(scene, from, to, onArrive) {
  const c = A().enemyDeath;
  const n = Phaser.Math.Between(c.luckSparks[0], c.luckSparks[1]);
  for (let i = 0; i < n; i++) {
    scene.time.delayedCall(i * c.staggerMs, () => {
      const start = { x: from.x + Phaser.Math.Between(-20, 20), y: from.y + Phaser.Math.Between(-16, 10) };
      const ctrl = { x: Phaser.Math.Linear(start.x, to.x, 0.35) + Phaser.Math.Between(-60, 60), y: Math.min(start.y, to.y) - c.arcHeight };
      const dot = scene.add.image(start.x, start.y, 'fx_star').setTint(CONFIG.colors.goldLight).setBlendMode(Phaser.BlendModes.ADD).setDepth(9600).setScale(26 / 64);
      const glow = fx.glow(scene, start.x, start.y, { size: 40, tint: CONFIG.colors.gold, alpha: 0.6, depth: 9599 });
      const st = { t: 0 };
      scene.tweens.add({
        targets: st, t: 1, duration: c.flightMs + i * 40, ease: 'Sine.In',
        onUpdate: () => {
          const t = st.t, m = 1 - t;
          const x = m * m * start.x + 2 * m * t * ctrl.x + t * t * to.x;
          const y = m * m * start.y + 2 * m * t * ctrl.y + t * t * to.y;
          dot.setPosition(x, y); glow.setPosition(x, y);
          dot.setScale((26 / 64) * (1 - t * 0.4)).setRotation(t * 4);
        },
        onComplete: () => { dot.destroy(); glow.destroy(); onArrive?.(); },
      });
    });
  }
}

// ---------- Вход босса ----------
// Падает сверху с вытягиванием, тяжело приземляется: сплющивание, пыль, мягкая тряска,
// камера 1.0 → zoom → 1.0, затухающее оседание.
export async function bossEntry(u) {
  const c = A().bossEntry, a = u.act, s = u.scene, cam = s.cameras.main;
  u.actToken++;
  a.oy = -c.dropHeight; a.sy = 1 + c.stretch; a.sx = 1 - c.stretch * 0.6;
  u.root.setAlpha(1);
  await tw(u, { targets: a, oy: 0, duration: c.fallMs, ease: 'Quad.In' });
  // Удар о землю
  dust(u, c.dust);
  cam.shake(c.shakeMs, c.shakeIntensity);
  s.tweens.add({
    targets: cam, zoom: c.zoom, duration: c.zoomInMs, ease: 'Quad.Out',
    onComplete: () => s.tweens.add({ targets: cam, zoom: 1, duration: c.zoomOutMs, ease: 'Sine.InOut' }),
  });
  await tw(u, { targets: a, sy: 1 - c.land, sx: 1 + c.land * 0.9, duration: c.landMs, ease: 'Quad.Out' });
  const st = { t: 0 };
  await tw(u, {
    targets: st, t: 1, duration: c.settleMs, ease: 'Linear',
    onUpdate: () => {
      const e = Math.exp(-4 * st.t) * Math.cos(Math.PI * 2 * 2 * st.t);
      a.sy = 1 - c.land * e;
      a.sx = 1 + c.land * 0.9 * e;
    },
  });
  a.sx = 1; a.sy = 1;
}

// ---------- Оружие: общие помощники ----------

// Держать картинку на навершии оружия, пока она жива
function stickToTip(u, img) {
  const s = u.scene;
  const fn = () => { const t = u.tipWorld; if (t && img.active) img.setPosition(t.x, t.y); };
  s.events.on('postupdate', fn);
  img.once('destroy', () => s.events.off('postupdate', fn));
  fn();
}

// Вернуть оружие в покой (после прерывания или выбывания)
export function resetWeapon(u, ms = 200) {
  stopLayer(u, u.wpn);
  return tw(u, { targets: u.wpn, x: 0, y: 0, rot: 0, s: 1, duration: ms, ease: 'Back.Out' });
}

// ---------- Каст посохом (Naia — вода, Aren — лист) ----------
// посох назад 30–40° с приседом, свет стягивается к навершию → взмах вперёд с перелётом →
// снаряд из tip → отдача → возврат пружиной.
export async function staffCast(u, { target, point, kind = 'water', onImpact, scale = 1 } = {}) {
  if (!u.weapon) return cast(u, { target, point, kind, onImpact, scale });
  const c = A().staffCast, a = u.act, w = u.wpn, d = u.facingDir, s = u.scene;
  const token = ++u.actToken;
  const impact = once(onImpact);
  const pr = A().projectiles[kind];
  const tip0 = u.tipWorld;
  const glowImg = fx.glow(s, tip0.x, tip0.y, { size: c.glowSize * scale, tint: pr.color, alpha: 0, depth: 6000 });
  const gBase = glowImg.scaleX;
  glowImg.setScale(gBase * 0.3);
  stickToTip(u, glowImg);
  const core = fx.glow(s, tip0.x, tip0.y, { size: c.glowSize * 0.45 * scale, tint: pr.core, alpha: 0, depth: 6001 });
  stickToTip(u, core);
  // Частицы света стягиваются к навершию
  for (let i = 0; i < c.gather; i++) {
    const ang = Math.random() * Math.PI * 2, rr = c.gatherRadius * Phaser.Math.FloatBetween(0.7, 1.2);
    const tp = u.tipWorld;
    fx.puff(s, 'fx_glow', tp.x + Math.cos(ang) * rr, tp.y + Math.sin(ang) * rr, { size: 14, tint: pr.core, alpha: 0.9, depth: 6001 },
      { x: tp.x, y: tp.y, scale: 0.05, alpha: 0.2, duration: c.windupMs * Phaser.Math.FloatBetween(0.7, 1), delay: i * 12, ease: 'Quad.In' });
  }
  const cleanup = () => { glowImg.destroy(); core.destroy(); };
  // 1. Подготовка
  await Promise.all([
    tw(u, { targets: w, rot: -c.backDeg * DEG, duration: c.windupMs, ease: 'Quad.Out' }),
    tw(u, { targets: a, sy: 1 - c.crouch, sx: 1 + c.crouch * 0.6, rot: -c.leanDeg * DEG, duration: c.windupMs, ease: 'Quad.Out' }),
    tw(u, { targets: glowImg, scale: gBase, alpha: 0.95, duration: c.windupMs, ease: 'Sine.Out' }),
    tw(u, { targets: core, alpha: 0.9, duration: c.windupMs, ease: 'Sine.Out' }),
  ]);
  if (token !== u.actToken) { cleanup(); resetWeapon(u); return impact(); }
  // 2. Взмах вперёд с перелётом
  await Promise.all([
    tw(u, { targets: w, rot: (c.swingDeg + c.overshootDeg) * DEG, duration: c.swingMs, ease: 'Quad.In' }),
    tw(u, { targets: a, sy: 1 + c.stretch, sx: 1 - c.stretch * 0.5, rot: c.leanDeg * DEG, duration: c.swingMs, ease: 'Quad.In' }),
  ]);
  if (token !== u.actToken) { cleanup(); resetWeapon(u); return impact(); }
  // 3. Снаряд из навершия
  const from = u.tipWorld;
  const to = target ? chestPoint(target) : point;
  const flight = projectile(s, from, to, kind, { onImpact: impact, scale });
  s.tweens.add({ targets: glowImg, scale: gBase * 1.6, alpha: 0, duration: c.recoilMs, ease: 'Quad.Out', onComplete: () => glowImg.destroy() });
  s.tweens.add({ targets: core, alpha: 0, duration: c.recoilMs, ease: 'Quad.Out', onComplete: () => core.destroy() });
  // 4. Отдача
  await Promise.all([
    tw(u, { targets: a, x: -d * c.recoil, sy: 1, sx: 1, rot: 0, duration: c.recoilMs, ease: 'Quad.Out' }),
    tw(u, { targets: w, rot: c.swingDeg * DEG, duration: c.recoilMs, ease: 'Sine.Out' }),
  ]);
  // 5. Возврат пружиной
  if (token === u.actToken) {
    await Promise.all([
      tw(u, { targets: a, x: 0, duration: c.returnMs, ease: 'Back.Out' }),
      tw(u, { targets: w, rot: 0, duration: c.returnMs, ease: 'Back.Out' }),
    ]);
  }
  await flight;
}

// ---------- Удар щитом (Haldor) ----------
export async function shieldBash(u, { target, onImpact, power = 1 } = {}) {
  if (!u.weapon) return melee(u, { target, onImpact, power });
  const c = A().shieldBash, a = u.act, w = u.wpn, d = u.facingDir, s = u.scene;
  const token = ++u.actToken;
  const impact = once(onImpact);
  u.depthBias = 1;
  const done = () => { if (token === u.actToken) u.depthBias = 0; };
  const dash = dashLen(u, target, c);
  // 1. Щит к груди, присед
  await Promise.all([
    tw(u, { targets: w, x: c.pullX, rot: c.pullDeg * DEG, s: c.pullScale, duration: c.pullMs, ease: 'Quad.Out' }),
    tw(u, { targets: a, x: -d * c.back, sy: 1 - c.crouch, sx: 1 + c.crouch * 0.6, rot: -c.leanDeg * DEG * 0.6, duration: c.pullMs, ease: 'Quad.Out' }),
  ]);
  if (token !== u.actToken) { resetWeapon(u); return impact(); }
  // 2. Рывок до контакта
  await tw(u, { targets: a, x: d * dash, sx: 1 + c.stretch, sy: 1 - c.stretch * 0.5, rot: c.leanDeg * DEG, duration: c.dashMs, ease: 'Quad.In' });
  if (token !== u.actToken) { resetWeapon(u); return impact(); }
  // 3. Щит выбрасывается вперёд
  await tw(u, { targets: w, x: c.thrustX * power, rot: c.thrustDeg * DEG, s: c.thrustScale, duration: c.thrustMs, ease: 'Quad.Out' });
  // 4. Кадр контакта: белый силуэт щита (ADD), кольцо, звёздочки, пыль; враг отлетает дальше
  const p = u.tipWorld;
  const ww = u.wWhite;
  s.tweens.killTweensOf(ww);
  ww.setBlendMode(Phaser.BlendModes.ADD).setAlpha(c.flashAlpha);
  s.tweens.add({ targets: ww, alpha: 0, duration: c.flashMs, ease: 'Quad.Out', onComplete: () => ww.setBlendMode(Phaser.BlendModes.NORMAL) });
  fx.ring(s, p.x + d * 14, p.y, { size: c.ringSize * power, tint: 0xfff6dc, ms: c.ringMs });
  fx.stars(s, p.x + d * 18, p.y, c.stars, { tint: CONFIG.colors.goldLight, size: 30 });
  dust(u, c.dust);
  u.heavyHit = { knockMul: c.knockMul * power, squashMul: c.squashMul };
  impact();
  u.heavyHit = null;
  if (token !== u.actToken) { resetWeapon(u); return; }
  // 5. Возврат с перелётом
  await Promise.all([
    tw(u, { targets: w, x: -c.overshoot * 0.5, rot: -3 * DEG, s: 1, duration: c.returnMs, ease: 'Back.Out' }),
    tw(u, { targets: a, x: -d * c.overshoot, sx: 1, sy: 1, rot: 0, duration: c.returnMs, ease: 'Cubic.Out' }),
  ]);
  if (token !== u.actToken) return;
  done();
  await Promise.all([
    tw(u, { targets: w, x: 0, rot: 0, duration: c.settleMs, ease: 'Sine.Out' }),
    tw(u, { targets: a, x: 0, duration: c.settleMs, ease: 'Sine.Out' }),
    tw(u, { targets: a, sy: 1 - 0.035, duration: c.settleMs / 2, yoyo: true, ease: 'Sine.InOut' }),
  ]);
}

// ---------- Лечение (Aren) — без летящего снаряда ----------
// Посох вертикально, навершие светится; светлячки по изогнутым траекториям к цели;
// у цели — кольцо на земле, искорки и листья вверх, мягкий пульс подсветки. onImpact — с первым светлячком.
export async function heal(u, { target, onImpact } = {}) {
  const c = A().heal, a = u.act, w = u.wpn, s = u.scene;
  const token = ++u.actToken;
  const impact = once(onImpact);
  const wcfg = u.sp.weapon;
  const tip0 = u.tipWorld ?? handPoint(u);
  const glowImg = fx.glow(s, tip0.x, tip0.y, { size: c.glowSize, tint: c.color, alpha: 0, depth: 6000 });
  const core = fx.glow(s, tip0.x, tip0.y, { size: c.glowSize * 0.45, tint: c.color2, alpha: 0, depth: 6001 });
  if (u.weapon) { stickToTip(u, glowImg); stickToTip(u, core); }
  // 1. Посох поднимается вертикально
  await Promise.all([
    u.weapon ? tw(u, { targets: w, rot: -(wcfg.angle * DEG), y: -c.lift, duration: c.raiseMs, ease: 'Back.Out' }) : null,
    tw(u, { targets: a, oy: -4, sy: 1.03, sx: 0.99, duration: c.raiseMs, ease: 'Sine.Out' }),
    tw(u, { targets: glowImg, alpha: 0.9, duration: c.raiseMs, ease: 'Sine.Out' }),
    tw(u, { targets: core, alpha: 0.9, duration: c.raiseMs, ease: 'Sine.Out' }),
  ]);
  if (token !== u.actToken) { glowImg.destroy(); core.destroy(); resetWeapon(u); return impact(); }
  // 2. Светлячки
  const from = u.tipWorld ?? handPoint(u);
  const arrivals = [];
  let first = true;
  for (let i = 0; i < c.flies; i++) {
    arrivals.push(new Promise((res) => s.time.delayedCall(i * c.flyStaggerMs, () => {
      const to = target ? chestPoint(target) : { x: from.x + 150, y: from.y };
      firefly(s, from, to, c, i % 2 ? c.color : c.color2, () => {
        if (first && target) { first = false; impact(); healTargetFx(target, c); }
        res();
      });
    })));
  }
  await wait(u, c.holdMs + c.flies * c.flyStaggerMs);
  s.tweens.add({ targets: [glowImg, core], alpha: 0, duration: 260, ease: 'Sine.In', onComplete: () => { glowImg.destroy(); core.destroy(); } });
  // 3. Возврат
  await Promise.all([
    u.weapon ? tw(u, { targets: w, rot: 0, y: 0, duration: c.returnMs, ease: 'Back.Out' }) : null,
    tw(u, { targets: a, oy: 0, sy: 1, sx: 1, duration: c.returnMs, ease: 'Sine.Out' }),
  ]);
  await Promise.all(arrivals);
  impact();
}

// Светлячок: мягкое свечение по изогнутой кривой с лёгким дрожанием
function firefly(s, from, to, c, tint, onArrive) {
  const ADD = Phaser.BlendModes.ADD;
  const g = s.add.image(from.x, from.y, 'fx_glow').setTint(tint).setBlendMode(ADD).setDepth(6050).setScale(c.flySize / 64);
  const st = s.add.image(from.x, from.y, 'fx_star').setTint(0xffffff).setBlendMode(ADD).setDepth(6051).setScale((c.flySize * 0.6) / 64);
  const side = Math.random() < 0.5 ? -1 : 1;
  const mx = (from.x + to.x) / 2, my = (from.y + to.y) / 2;
  const nx = -(to.y - from.y), ny = to.x - from.x;
  const nl = Math.hypot(nx, ny) || 1;
  const off = side * c.curve * Phaser.Math.FloatBetween(0.5, 1.2);
  const ctrl = { x: mx + (nx / nl) * off, y: my + (ny / nl) * off - 30 };
  const o = { t: 0 };
  const ph = Math.random() * 6;
  s.tweens.add({
    targets: o, t: 1, duration: Phaser.Math.Between(c.flyMs[0], c.flyMs[1]), ease: 'Sine.InOut',
    onUpdate: () => {
      const t = o.t, m = 1 - t;
      const x = m * m * from.x + 2 * m * t * ctrl.x + t * t * to.x + Math.sin(t * 14 + ph) * 3;
      const y = m * m * from.y + 2 * m * t * ctrl.y + t * t * to.y + Math.cos(t * 12 + ph) * 3;
      g.setPosition(x, y); st.setPosition(x, y).setRotation(t * 5);
    },
    onComplete: () => { g.destroy(); st.destroy(); onArrive?.(); },
  });
}

// Эффект у цели лечения
function healTargetFx(t, c) {
  const s = t.scene;
  // Кольцо света на земле под ногами
  fx.ring(s, t.x, t.y - 2, { size: c.ringSize * t.rowScale, tint: c.color, ms: c.ringMs, flat: 0.32, depth: t.y - 1 });
  // Искорки и листья поднимаются
  for (let i = 0; i < c.sparkles; i++) {
    const x = t.x + Phaser.Math.Between(-40, 40) * t.rowScale;
    const y = t.y - Phaser.Math.Between(0, 30);
    fx.puff(s, 'fx_star', x, y, { size: Phaser.Math.Between(14, 24), tint: i % 2 ? c.color : c.color2, depth: t.y + 3 },
      { y: y - Phaser.Math.Between(c.rise[0], c.rise[1]), scale: 0.02, alpha: 0, rotation: '+=2', duration: Phaser.Math.Between(c.riseMs[0], c.riseMs[1]), ease: 'Sine.Out', delay: i * 25 });
  }
  for (let i = 0; i < c.leaves; i++) {
    const x = t.x + Phaser.Math.Between(-30, 30) * t.rowScale;
    fx.puff(s, 'fx_leaf', x, t.y - 6, { size: 16, tint: 0x8fae48, depth: t.y + 3, add: false, rotation: Math.random() * 3 },
      { x: x + Phaser.Math.Between(-30, 30), y: t.y - Phaser.Math.Between(c.rise[0], c.rise[1]) - 20, rotation: '+=3', alpha: 0, duration: Phaser.Math.Between(c.riseMs[0], c.riseMs[1]), ease: 'Sine.Out', delay: 60 + i * 60 });
  }
  // Мягкий пульс подсветки (белый слой, окрашенный в цвет лечения)
  const whites = t.whiteParts;
  whites.forEach((wi) => { s.tweens.killTweensOf(wi); wi.setTintFill(c.color).setAlpha(0); });
  s.tweens.add({
    targets: whites, alpha: c.pulseAlpha, duration: c.pulseMs / 2, yoyo: true, ease: 'Sine.InOut',
    onComplete: () => whites.forEach((wi) => wi.setTintFill(0xffffff).setAlpha(0)),
  });
}
