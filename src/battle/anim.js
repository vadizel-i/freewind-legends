import { CONFIG } from '../config.js';
import * as fx from './fx.js';
import { zoneBand } from './layout.js';
import { rigZero, rigAdd, RIG_KEYS } from './rig.js';
import * as sfx from '../audio/sfx.js';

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

// Поза частей рига: покой (все ключи в ноль) и твин слоя позы (rigAct — действие, rigReact — реакция).
const RIG_REST = Object.fromEntries(RIG_KEYS.map((k) => [k, 0]));
const rigTo = (u, pose, ms, ease = 'Sine.InOut', layer = u.rigAct) => tw(u, { targets: layer, ...pose, duration: ms, ease });
// То же с перекрытием: вторичные ключи (anim.rig.overlap: доля длительности) стартуют позже основных и
// догоняют к концу фазы — корпус идёт за ногами, рука и плащ за корпусом (их пружины дают ещё и перелёт).
function rigToOverlap(u, pose, ms, ease = 'Sine.InOut', layer = u.rigAct) {
  if (!pose) return null;
  const O = A().rig.overlap, groups = new Map();
  for (const [k, v] of Object.entries(pose)) {
    const f = O[k.replace(/Y$/, '')] ?? 0;
    if (!groups.has(f)) groups.set(f, {});
    groups.get(f)[k] = v;
  }
  return Promise.all([...groups].map(([f, p]) =>
    tw(u, { targets: layer, ...p, delay: ms * f, duration: Math.max(1, ms * (1 - f)), ease })));
}
const scalePose = (pose, k) => Object.fromEntries(Object.entries(pose).map(([key, v]) => [key, v * k]));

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
  u.rig?.setFront('armFront', false);
  stopLayer(u, u.act);
  stopLayer(u, u.rigAct);
  return Promise.all([
    tw(u, { targets: u.act, x: 0, oy: 0, sx: 1, sy: 1, rot: 0, duration: ms, ease: 'Quad.Out' }),
    u.rig ? rigTo(u, RIG_REST, ms, 'Quad.Out') : null,
    u.jelly ? tw(u, { targets: u.jelly.s, spread: 0, duration: ms, ease: 'Quad.Out' }) : null,
  ]);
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
  if (u.rig) {
    const W = walkCfg(u);
    // Ходьба из полного покоя стартует с нейтральной фазы (ноги вместе, нога A начинает перенос), без рывка;
    // если ходьба ещё не успела затухнуть — фаза продолжается
    if (mode === 'step') {
      if (u.idle.blend >= 1) u.walkClock = (-u.phase / (Math.PI * 2)) * A().step.periodMs * u.tempo;
      blendMs = W.startMs;
    } else if (u.idle.mode === 'step' && mode === u.defaultIdle) blendMs = W.stopMs;
  }
  // Разворот незаконченного перехода (ходьба ↔ покой туда-обратно): продолжаем с той же смеси, без скачка позы
  const b = u.idle.blend;
  const reverse = b < 1 && u.idle.prev === mode;
  u.idle.prev = u.idle.mode;
  u.idle.mode = mode;
  u.idle.blend = reverse ? 1 - b : 0;
  u.scene.tweens.killTweensOf(u.idle);
  return new Promise((res) => u.scene.tweens.add({
    targets: u.idle, blend: 1, duration: reverse ? Math.max(60, blendMs * b) : blendMs,
    ease: reverse ? 'Sine.Out' : 'Sine.InOut', onComplete: res,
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
      if (u.jelly) break;   // колыхание делает сетка (jelly.js)
      o.sx = 1 + c.amp * s;
      o.sy = 1 - c.amp * s;
      break;
    case 'sway':
      // У рига корпус качается вокруг бедра, ноги стоят (rigIdleInto)
      if (u.rig) break;
      o.rot = c.leanDeg * DEG * s;
      o.oy = -c.oy * Math.abs(Math.cos(ph));
      break;
    case 'hover':
      o.oy = -c.base - c.oy * (0.5 + 0.5 * s);
      o.sy = 1 + c.sy * s;
      o.shadow = c.shadowAlpha;
      break;
    case 'step': {
      if (u.rig) { rigWalkGlobal(u, o, c); break; }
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

// ---------- Поза частей рига ----------

// Ходьба и покой рига: общие числа anim.rig.walk/idle + поправки персонажа (config.rig.<юнит>.walk/idle)
const walkCfg = (u) => (u.rigCfg?.walk ? { ...A().rig.walk, ...u.rigCfg.walk } : A().rig.walk);
const idleCfg = (u) => (u.rigCfg?.idle ? { ...A().rig.idle, ...u.rigCfg.idle } : A().rig.idle);
// Поза действия для рига: своя у персонажа (config.rig.<юнит>.poses[name]) или общая
export const rigPoseOf = (u, name, common) => u.rigCfg?.poses?.[name] ?? common;

// Поворот оружия (рад) так, чтобы на экране его наклон был deg (° от покоя, + вперёд): у рига оружие в кулаке
// armFront уже повернулось вместе с рукой на armFollow × armP° (вперёд = против часовой), это вычитаем.
const holdsInArm = (u) => u.rig?.holder?.cfg.role === 'armFront';
const staffRot = (u, deg, armP = 0) => (holdsInArm(u) ? deg + (u.wcfg.armFollow ?? 1) * armP : deg) * DEG;
// Поза каста посохом: у рига с кулаком — фазы из anim.staffCast.rig (или свои rig.<юнит>.poses.staffCast)
const castPose = (u) => (holdsInArm(u) ? rigPoseOf(u, 'staffCast', A().staffCast.rig) : null);

// Вспышка навершия в момент выброса: мягкое ядро и кольцо (без резкого белого)
function tipFlash(u, tint, core) {
  const c = A().staffCast.flash, s = u.scene, p = u.tipWorld;
  if (!p) return;
  fx.puff(s, 'fx_glow', p.x, p.y, { size: c.size * 0.4, tint: core, alpha: c.alpha, depth: 6002 },
    { scale: c.size / 64, alpha: 0, duration: c.ms, ease: 'Quad.Out' });
  fx.ring(s, p.x, p.y, { size: c.ringSize, tint, alpha: c.alpha * 0.8, ms: c.ms + 80 });
}

// Скорость часов ходьбы: в марше привязана к скорости фона (в начале и конце медленнее), иначе 1
export function gaitRate(u) {
  const st = u.scene.stage;
  if (!st?.marching) return 1;
  return Phaser.Math.Linear(A().rig.walk.minRate, 1, st.speedNorm ?? 1);
}

// Итоговая поза частей: idle/ходьба (io.rig) + действие + реакция
export function rigPose(u, io) {
  const P = rigZero(u.rigP);
  if (io.rig) rigAdd(P, io.rig);
  rigAdd(P, u.rigAct);
  rigAdd(P, u.rigReact);
  return P;
}

export function idleOffsets(u) {
  const cur = modeOffsets(u, u.idle.mode);
  const b = u.idle.blend;
  const blend = b < 1 && u.idle.prev;
  const p = blend ? modeOffsets(u, u.idle.prev) : null;
  if (u.rig) {
    // Поза частей: текущий режим в u.rigA, предыдущий в u.rigB, при переходе смешиваются
    rigIdleInto(u, u.idle.mode, u.rigA);
    if (blend) {
      rigIdleInto(u, u.idle.prev, u.rigB);
      for (const k of RIG_KEYS) u.rigA[k] = Phaser.Math.Linear(u.rigB[k], u.rigA[k], b);
    }
    cur.rig = u.rigA;
  }
  if (!blend) return cur;
  const L = Phaser.Math.Linear;
  return { oy: L(p.oy, cur.oy, b), sx: L(p.sx, cur.sx, b), sy: L(p.sy, cur.sy, b), rot: L(p.rot, cur.rot, b), shadow: L(p.shadow, cur.shadow, b), rig: cur.rig };
}

// Фаза ходьбы рига: часы идут со скоростью марша (Unit.walkClock), цикл = step.periodMs
function walkPhase(u) {
  return (u.walkClock / (A().step.periodMs * u.tempo)) * Math.PI * 2 + u.phase;
}

// Фаза ноги с перекосом: перенос вперёд (cos > 0) быстрее, опора медленнее (skew 0 — чистый синус)
const legPhase = (ph, skew) => ph + skew * Math.sin(ph);
// Вес на постановке: острый пик чуть после того, как ступня встала (нога A — sin ψ = 1 на переднем краю)
function plantPulse(ph, W) {
  const f = (x) => Math.pow(Math.max(0, Math.sin(x)), W.squashPow);
  const lag = W.plantLag * Math.PI * 2;
  return f(legPhase(ph - lag, W.skew)) + f(legPhase(ph - lag + Math.PI, W.skew));
}

// Ходьба, общая часть: корпус на ногах не прыгает, только squash в момент постановки (ступня встала —
// ног не видно под телом) и пыль. Подскоки и качание частей — в rigIdleInto.
function rigWalkGlobal(u, o) {
  const W = walkCfg(u);
  const ph = walkPhase(u);
  // Постановки ступней — на крайних точках шага, два за цикл; вес приходит чуть позже касания
  const plant = plantPulse(ph, W);
  o.sy = 1 - W.squash * plant;
  o.sx = 1 + W.squash * 0.6 * plant;
  const n = Math.floor((ph + Math.PI / 2) / Math.PI);
  if (n !== u.lastStep) {
    u.lastStep = n;
    if (n % W.dustEvery === 0) dust(u, 2);
  }
}

// Поза частей в покое и при ходьбе → out (плоский объект ключей рига)
function rigIdleInto(u, mode, out) {
  rigZero(out);
  if (mode === 'step') {
    const W = walkCfg(u), ph = walkPhase(u), TAU = Math.PI * 2;
    // Ноги в противофазе, с перекосом фазы: перенос быстрее опоры. Нога в переносе (cos ψ > 0) приподнята,
    // подъём — плавный горб cos^liftPow (без излома на отрыве и постановке)
    const pa = legPhase(ph, W.skew), pb = legPhase(ph + Math.PI, W.skew);
    out.legA = W.legDeg * Math.sin(pa);
    out.legB = W.legDeg * Math.sin(pb);
    out.legAY = -W.lift * Math.pow(Math.max(0, Math.cos(pa)), W.liftPow);
    out.legBY = -W.lift * Math.pow(Math.max(0, Math.cos(pb)), W.liftPow);
    // Два подскока за цикл: корпус выше всего в момент переноса ноги, ниже всего на постановке. Бёдра опускаются
    // ровно настолько, насколько укорачивает ногу наклон (L·(1−cos θ)) — стоящая ступня остаётся на земле.
    // Подскок корпуса чуть отстаёт от ног (bobLag), качание корпуса — ещё позже (wobbleLag): перекрытие движений.
    const s = Math.sin(pa), sb = Math.sin(legPhase(ph - W.bobLag * TAU, W.skew));
    out.ty = W.legLenPx * (1 - Math.cos(W.legDeg * Math.abs(s) * DEG)) - W.bob * (1 - Math.abs(sb));
    out.tr = W.leanDeg + W.wobbleDeg * Math.sin(ph - W.wobbleLag * TAU);
    out.armBack = W.armDeg * Math.sin(ph - W.armLag * TAU);   // в противофазе ноге B, с запаздыванием
    out.armFront = -W.armFrontDeg * Math.sin(ph - W.armLag * TAU); // рука со щитом — слабее, в противофазе задней
    out.cape = -W.capeBack + W.capeDeg * Math.sin(ph - W.capeLag * TAU);
    // Подол мантии (Naia): качается за шагом, с запаздыванием и пружиной (anim.rig.spring.hem)
    out.hem = -W.hemBack + W.hemDeg * Math.sin(ph - W.hemLag * TAU);
  } else if (mode === 'sway') {
    // Покой кабана: корпус качается вокруг бедра и чуть приседает (ступни на месте: ноги опускаются обратно),
    // руки отстают от корпуса (swayArmLag), задняя — чуть позже передней
    const c = A().idle.sway, I = idleCfg(u);
    const ph = (u.idleClock / (c.periodMs * u.tempo)) * Math.PI * 2 + u.phase;
    out.tr = c.leanDeg * Math.sin(ph);
    out.ty = c.oy * (1 - Math.abs(Math.cos(ph)));
    out.legAY = out.legBY = -out.ty;
    out.armFront = -I.swayArmDeg * Math.sin(ph - I.swayArmLag);
    out.armBack = -I.swayArmDeg * Math.sin(ph - I.swayArmLag - 0.5);
  } else if (mode === 'breath') {
    const I = idleCfg(u), t = u.idleClock / u.tempo;
    out.armBack = I.armDeg * Math.sin((t / I.armMs) * Math.PI * 2 + u.phase);
    out.cape = I.capeDeg * Math.sin((t / I.capeMs) * Math.PI * 2 + u.phase + 1.3);
    out.armFront = I.armFrontDeg * Math.sin((t / I.armMs) * Math.PI * 2 + u.phase + 2.1);
    out.hem = I.hemDeg * Math.sin((t / I.capeMs) * Math.PI * 2 + u.phase + 0.6);
  }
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

// ---------- Удар кулаком (лидер без оружия, SPEC §14, config.anim.punch) ----------
// Замах: присед, корпус назад, кулак (armFront) уходит за корпус, короткая пауза; выпад: задняя нога толкает (пыль),
// корпус разворачивается за кулаком, рука выпрямляется ровно к кадру контакта (без пружины: armSpring = false);
// контакт: hit-stop обоих, кольцо, звёздочки, след кулака, onImpact (враг получает squash и отброс в anim.hit);
// follow-through: корпус и рука доходят дальше, затем отдача и оседание. Позы — config.anim.punch.rig
// (или свои config.rig.<юнит>.poses.punch).
export async function punch(u, { target, onImpact, power = 1 } = {}) {
  const c = A().punch, a = u.act, d = u.facingDir, s = u.scene;
  const token = ++u.actToken;
  const impact = once(onImpact);
  u.depthBias = 1;
  const R = u.rig ? rigPoseOf(u, 'punch', c.rig) : null;
  const rg = (pose, ms, ease) => (R ? rigToOverlap(u, pose, ms, ease) : null);
  const dash = dashLen(u, target, c);
  const done = () => { if (token === u.actToken) u.depthBias = 0; u.rig?.setFront('armFront', false); u.rig?.setSpring('armFront', null); };
  u.rig?.setFront('armFront', true);   // рука-кулак поверх торса, иначе её не видно за грудью
  if (c.armSpring !== undefined) u.rig?.setSpring('armFront', c.armSpring);
  // 1. Замах: присед, корпус и кулак назад, держим holdMs
  await Promise.all([
    tw(u, { targets: a, x: -d * c.back, sy: 1 - c.crouch, sx: 1 + c.crouch * 0.6, rot: -c.windupLeanDeg * DEG, duration: c.windupMs, ease: 'Quad.Out' }),
    rg(R?.windup, c.windupMs, 'Sine.InOut'),
  ]);
  if (token !== u.actToken) { done(); return impact(); }
  await wait(u, c.holdMs);
  if (token !== u.actToken) { done(); return impact(); }
  // 2. Выпад до контакта: задняя нога толкает (пыль у ноги), корпус вперёд, кулак летит
  const from = u.rig?.fistWorld() ?? null;
  dust(u, c.dust);
  await Promise.all([
    tw(u, { targets: a, x: d * dash, sx: 1 + c.stretch, sy: 1 - c.stretch * 0.5, rot: c.leanDeg * DEG, duration: c.thrustMs, ease: 'Quad.In' }),
    rg(R?.thrust, c.thrustMs, 'Quad.Out'),
  ]);
  if (token !== u.actToken) { done(); return impact(); }
  // 3. Контакт: hit-stop обоих, кольцо, звёздочки, след кулака, глухой слой звука
  const p = { x: u.x + a.x + d * u.height * 0.42, y: u.y - u.height * 0.5 };
  hitStop([u, target], c.hitStopMs);
  fx.ring(s, p.x, p.y, { size: c.ringSize * power, tint: 0xfff6dc, ms: c.ringMs });
  fx.stars(s, p.x, p.y, c.stars, { tint: CONFIG.colors.goldLight, size: 22 });
  const to = u.rig?.fistWorld();
  if (from && to) smear(s, from, to, u.y + 6, c);
  if (c.sfx) sfx.play(c.sfx.name, { volume: c.sfx.volume, rate: Phaser.Math.FloatBetween(...c.sfx.rate) });
  if (c.sfxLayer) sfx.play(c.sfxLayer.name, { volume: c.sfxLayer.volume, rate: Phaser.Math.FloatBetween(...c.sfxLayer.rate) });
  impact();
  // 4. Follow-through: корпус и рука идут чуть дальше контакта (после hit-stop)
  await Promise.all([
    tw(u, { targets: a, x: d * (dash + c.follow), rot: (c.leanDeg + c.followLeanDeg) * DEG, sx: 1 + c.stretch * 0.4, sy: 1 - c.stretch * 0.2, duration: c.followMs, ease: 'Quad.Out' }),
    rg(R?.follow, c.followMs, 'Quad.Out'),
  ]);
  if (token !== u.actToken) { done(); return; }
  // 5. Отдача и оседание
  await Promise.all([
    tw(u, { targets: a, x: -d * c.overshoot, sx: 1, sy: 1, rot: 0, duration: c.returnMs, ease: 'Cubic.Out' }),
    rg({ ...RIG_REST, ...R?.back }, c.returnMs, 'Cubic.Out'),
  ]);
  if (token !== u.actToken) return;
  done();
  await Promise.all([
    tw(u, { targets: a, x: 0, duration: c.settleMs, ease: 'Sine.Out' }),
    tw(u, { targets: a, sy: 1 - c.settleSquash, duration: c.settleMs / 2, yoyo: true, ease: 'Sine.InOut' }),
    rg(RIG_REST, c.settleMs, 'Sine.InOut'),
  ]);
}

// Смазанный след кулака [ПРЕДЛОЖЕНИЕ]: два мягких штриха от точки замаха к точке контакта, гаснут за smearMs
function smear(s, from, to, depthY, c) {
  const g = s.add.graphics().setDepth(depthY + 8);
  const ADD = Phaser.BlendModes.ADD;
  g.setBlendMode(ADD);
  const k = c.smearLen, sx = to.x + (from.x - to.x) * k, sy = to.y + (from.y - to.y) * k;
  g.lineStyle(c.smearWidth, 0xfff6dc, c.smearAlpha).lineBetween(sx, sy, to.x, to.y);
  g.lineStyle(c.smearWidth * 0.5, 0xffffff, c.smearAlpha * 0.8).lineBetween(sx, sy - 2, to.x, to.y - 2);
  s.tweens.add({ targets: g, alpha: 0, duration: c.smearMs, ease: 'Quad.Out', onComplete: () => g.destroy() });
}

// ---------- Каст (лидер, маг) ----------

export async function cast(u, { target, point, kind = 'water', onImpact, scale = 1 } = {}) {
  const c = A().cast, a = u.act, d = u.facingDir, s = u.scene;
  const token = ++u.actToken;
  const impact = once(onImpact);
  const pr = A().projectiles[kind];
  sfx.play(kind === 'seed' ? 'spirit_cast' : 'staff_swing');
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
// arcHeight / flightMs — поверх config (веер листьев); gold — золотая окантовка (бонус за искру): ореол мёда
// вокруг снаряда и кольцо мёда при попадании.
export function projectile(scene, from, to, kind, { onImpact, scale = 1, arcHeight, flightMs, gold = false } = {}) {
  const p = A().projectiles[kind];
  const r = p.radius * scale;
  const ADD = Phaser.BlendModes.ADD;
  const honey = CONFIG.colors.fam.honey;
  const rim = gold ? scene.add.image(from.x, from.y, 'fx_glow').setTint(honey.m).setBlendMode(ADD).setDepth(5998).setAlpha(0.55).setScale((r * 7) / 64) : null;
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
  const ctrl = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - (arcHeight ?? p.arcHeight) };
  const st = { t: 0 };
  let trail = 0, frame = 0;
  return new Promise((res) => scene.tweens.add({
    targets: st, t: 1, duration: flightMs ?? p.flightMs, ease: 'Sine.InOut',
    onUpdate: () => {
      const t = st.t, m = 1 - t;
      const x = m * m * from.x + 2 * m * t * ctrl.x + t * t * to.x;
      const y = m * m * from.y + 2 * m * t * ctrl.y + t * t * to.y;
      // Направление полёта (производная кривой)
      const dx = 2 * m * (ctrl.x - from.x) + 2 * t * (to.x - ctrl.x);
      const dy = 2 * m * (ctrl.y - from.y) + 2 * t * (to.y - ctrl.y);
      const ang = Math.atan2(dy, dx);
      halo.setPosition(x, y);
      rim?.setPosition(x, y);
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
      rim?.destroy();
      fx.ring(scene, to.x, to.y, { size: p.ringSize * scale, tint: p.color, ms: 320 });
      if (gold) fx.ring(scene, to.x, to.y, { size: p.ringSize * scale * 1.35, tint: honey.m, alpha: 0.8, ms: 420 });
      if (kind === 'water') fx.splash(scene, to.x, to.y, p.splash, { tint: p.color, size: r * 1.4, gravity: p.gravity });
      else if (p.leaves) fx.leafBurst(scene, to.x, to.y, p.leaves, { tints: p.leafColor, size: p.leafSize * scale });
      else fx.stars(scene, to.x, to.y, 3, { tint: p.core, size: r * 2.2 });
      onImpact?.();
      res();
    },
  }));
}

// ---------- Водяной сгусток (скилл Naia) ----------
// Крупная сфера (anim.waterOrb.size) летит дугой: дрожит (вытягивается по полёту и обратно), внутри переливаются
// блики, сверху светлый блик, за ней хвост капель. При попадании — кольцо, всплеск вверх с гравитацией и лужа
// на полу (floorY) шириной radius × puddle. gold — ореол и кольцо мёда (бонус за искру).
export function waterOrb(s, from, to, { floorY = to.y, radius = 120, gold = false, onImpact } = {}) {
  const c = A().waterOrb, p = A().projectiles.water, dusk = CONFIG.colors.fam.dusk, honey = CONFIG.colors.fam.honey;
  const ADD = Phaser.BlendModes.ADD, R = c.size / 2;
  const rim = gold ? s.add.image(from.x, from.y, 'fx_glow').setTint(honey.m).setBlendMode(ADD).setDepth(5998).setAlpha(0.55).setScale((R * 5) / 64) : null;
  const halo = s.add.image(from.x, from.y, 'fx_glow').setTint(dusk.m).setBlendMode(ADD).setDepth(6000).setAlpha(0.4).setScale((R * 3.6) / 64);
  const body = s.add.image(from.x, from.y, 'fx_orb').setTint(p.color).setDepth(6001);
  const base = c.size / 64;
  const inner = Array.from({ length: c.inner }, (_, i) => s.add.image(from.x, from.y, 'fx_glow')
    .setTint(i % 2 ? dusk.l : p.core).setBlendMode(ADD).setDepth(6002).setAlpha(0.6).setScale((R * 0.9) / 64));
  const shine = s.add.image(from.x, from.y, 'fx_glow').setTint(0xffffff).setBlendMode(ADD).setDepth(6003).setAlpha(0.8).setScale((R * 0.6) / 64);
  const parts = [rim, halo, body, ...inner, shine].filter(Boolean);
  const ctrl = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - c.arcHeight };
  const st = { t: 0 };
  let frame = 0;
  sfx.play('water_orb');
  const T = c.flightMs / 1000;
  return new Promise((res) => s.tweens.add({
    targets: st, t: 1, duration: c.flightMs, ease: 'Sine.InOut',
    onUpdate: () => {
      const t = st.t, m = 1 - t, sec = t * T;
      const x = m * m * from.x + 2 * m * t * ctrl.x + t * t * to.x;
      const y = m * m * from.y + 2 * m * t * ctrl.y + t * t * to.y;
      const ang = Math.atan2(2 * m * (ctrl.y - from.y) + 2 * t * (to.y - ctrl.y), 2 * m * (ctrl.x - from.x) + 2 * t * (to.x - ctrl.x));
      // Дрожь: сфера попеременно вытягивается по полёту и сплющивается
      const wob = c.wobble * Math.sin(sec * c.wobbleHz * Math.PI * 2);
      rim?.setPosition(x, y);
      halo.setPosition(x, y);
      body.setPosition(x, y).setRotation(ang).setScale(base * (1 + wob + 0.06), base * (1 - wob));
      inner.forEach((im, i) => {
        const a = (i / inner.length) * Math.PI * 2 + sec * c.shimmerHz * Math.PI * 2 * (i % 2 ? -1 : 1);
        im.setPosition(x + Math.cos(a) * R * 0.32, y + Math.sin(a) * R * 0.32)
          .setAlpha(0.35 + 0.3 * Math.sin(sec * 9 + i * 2));
      });
      shine.setPosition(x - R * 0.3, y - R * 0.34);
      // Хвост: капли гаснут на месте, каждая третья — падает вниз
      if (frame++ % c.trailEvery === 0 && frame < c.trail * c.trailEvery) {
        fx.puff(s, 'fx_drop', x - Math.cos(ang) * R * 0.7, y - Math.sin(ang) * R * 0.7, { size: R * Phaser.Math.FloatBetween(0.6, 0.9), tint: p.color, alpha: 0.7, depth: 5999, rotation: ang, add: false },
          { scaleX: 0.01, scaleY: 0.01, alpha: 0, duration: 320 });
        if (frame % 3 === 0) fx.splash(s, x, y + R * 0.4, 1, { tint: p.color, size: R * 0.45, speed: [10, 50], gravity: c.gravity * 0.7, ms: 420, depth: 5999, spread: 0.5 });
      }
    },
    onComplete: () => {
      parts.forEach((o) => o.destroy());
      fx.ring(s, to.x, to.y, { size: c.ringSize, tint: p.color, ms: 360 });
      if (gold) fx.ring(s, to.x, to.y, { size: c.ringSize * 1.3, tint: honey.m, alpha: 0.8, ms: 440 });
      fx.splash(s, to.x, to.y, c.splashUp, { tint: p.color, size: R * 0.55, speed: c.splashSpeed, gravity: c.gravity, ms: 720, spread: 0.55 });
      fx.splash(s, to.x, to.y, Math.round(c.splashUp / 3), { tint: p.core, size: R * 0.4, speed: c.splashSpeed, gravity: c.gravity, ms: 640, spread: 0.7, add: true });
      puddle(s, to.x, floorY, radius * c.puddle);
      sfx.play('splash');
      onImpact?.();
      res();
    },
  }));
}

// Лужа-эллипс на полу (ширина w): растекается, держится puddleMs, высыхает за dryMs (бледнеет и сжимается).
function puddle(s, x, y, w) {
  const c = A().waterOrb, p = A().projectiles.water, flat = CONFIG.layout.zones.areaFlat;
  const depth = y - (w * flat) / 2 - 1;
  const k = w / 128;
  const pool = s.add.image(x, y, 'fx_puddle').setTint(p.color).setAlpha(0).setDepth(depth).setScale(k * 0.4, k * flat * 0.4);
  const gloss = s.add.image(x - w * 0.12, y - w * flat * 0.1, 'fx_puddle').setTint(CONFIG.colors.fam.dusk.l).setAlpha(0).setDepth(depth + 0.1).setScale(k * 0.18, k * flat * 0.12);
  s.tweens.add({ targets: pool, alpha: c.puddleAlpha, scaleX: k, scaleY: k * flat, duration: 220, ease: 'Back.Out' });
  s.tweens.add({ targets: gloss, alpha: c.puddleAlpha * 0.6, scaleX: k * 0.45, scaleY: k * flat * 0.3, duration: 260, ease: 'Sine.Out' });
  s.tweens.add({
    targets: [pool, gloss], alpha: 0, scaleX: '*=0.85', scaleY: '*=0.85', delay: c.puddleMs, duration: c.dryMs, ease: 'Sine.In',
    onComplete: () => { pool.destroy(); gloss.destroy(); },
  });
}

// ---------- Реакция на удар ----------

export async function hit(u, { from = null, crit = false } = {}) {
  const c = A().hit, r = u.react, s = u.scene;
  const token = ++u.hitToken;
  stopLayer(u, r);
  stopLayer(u, u.rigReact);
  hitStop([u, from], c.hitStopMs);
  // Один белый тон (не мигание)
  const whites = u.whiteParts;
  whites.forEach((w) => s.tweens.killTweensOf(w));
  whites.forEach((w) => w.setAlpha(c.whiteAlpha));
  s.tweens.add({ targets: whites, alpha: 0, duration: c.whiteMs, ease: 'Quad.Out' });
  const dir = from ? (Math.sign(u.x - from.x) || -u.facingDir) : -u.facingDir;
  // Тяжёлый удар (щит): отброс и сплющивание сильнее
  const heavy = from?.heavyHit;
  // Тяжёлый удар озвучивает атакующий (hit_heavy / shield_bash), тут — обычный
  if (!heavy) sfx.play(u.jelly ? 'slime_hit' : 'hit_light');
  const k = (crit ? c.critMul : 1) * (heavy?.knockMul ?? 1);
  const q = heavy?.squashMul ?? 1;
  await wait(u, c.hitStopMs);
  if (token !== u.hitToken) return;
  // Корпус отклоняется назад, рука и плащ запаздывают (их пружины в rig.js), потом возврат с перелётом
  const rg = u.rig ? rigPoseOf(u, 'hit', c.rig) : null;   // своя отдача — rig.<юнит>.poses.hit
  // Слайм-сетка: вмятина со стороны удара, возврат с перелётом
  const J = u.jelly ? A().jelly.dent : null;
  if (J) {
    u.jelly.side(dir);
    u.scene.tweens.killTweensOf(u.jelly.s);
    tw(u, { targets: u.jelly.s, dent: Math.min(1.6, k), duration: J.inMs, ease: 'Quad.Out' })
      .then(() => token === u.hitToken && tw(u, { targets: u.jelly.s, dent: 0, duration: J.outMs, ease: 'Back.Out' }));
  }
  await Promise.all([
    tw(u, { targets: r, x: dir * c.knockback * k, sx: 1 + c.squash * q * (crit ? c.critMul : 1), sy: 1 - c.squash * q * (crit ? c.critMul : 1), duration: c.outMs, ease: 'Quad.Out' }),
    rg ? rigToOverlap(u, scalePose(rg, k), c.outMs, 'Quad.Out', u.rigReact) : null,
  ]);
  if (token !== u.hitToken) return;
  await Promise.all([
    tw(u, { targets: r, x: 0, sx: 1, sy: 1, duration: c.backMs, ease: 'Back.Out' }),
    rg ? rigToOverlap(u, RIG_REST, c.backMs, 'Sine.Out', u.rigReact) : null,
  ]);
}

// ---------- Выбывание героя ----------

export async function knockout(u) {
  const c = A().knockout;
  sfx.play('hero_ko');
  u.actToken++; u.hitToken++;
  stopLayer(u, u.act); stopLayer(u, u.react); stopLayer(u, u.rigAct); stopLayer(u, u.rigReact);
  u.depthBias = 0;
  resetWeapon(u, 300);
  setIdle(u, 'none', 300);
  u.bodyParts.forEach((b) => b.setTint(c.tint));
  // Риг: падение назад — корпус откидывается вокруг бедра, ноги подгибаются, рука и плащ обвисают
  const rg = u.rig ? c.rig : null;
  await Promise.all([
    tw(u, { targets: u.act, x: 0, oy: 0, sy: rg?.sy ?? c.sy, sx: rg?.sx ?? c.sx, rot: (rg?.leanDeg ?? c.leanDeg) * DEG, duration: c.ms, ease: 'Cubic.Out' }),
    tw(u, { targets: u.react, x: 0, sx: 1, sy: 1, duration: c.ms * 0.5, ease: 'Sine.Out' }),
    rg ? rigToOverlap(u, rg.pose, c.ms, 'Cubic.Out') : null,
    rg ? rigTo(u, RIG_REST, c.ms * 0.5, 'Sine.Out', u.rigReact) : null,
    tw(u, { targets: u.alphaParts, alpha: c.alpha, duration: c.ms, ease: 'Sine.Out' }),
    tw(u, { targets: u.hazeParts, alpha: 0, duration: c.ms, ease: 'Sine.Out' }),
    tw(u, { targets: u, shadowMul: c.shadow, duration: c.ms, ease: 'Sine.Out' }),
  ]);
}

// Для ?lab: вернуть героя после выбывания.
export async function revive(u) {
  u.alive = true;
  u.hp = u.maxHp;
  u.clearTints();
  setIdle(u, u.defaultIdle, 400);
  await Promise.all([
    tw(u, { targets: u.act, sy: 1, sx: 1, rot: 0, duration: 360, ease: 'Back.Out' }),
    u.rig ? rigTo(u, RIG_REST, 360, 'Back.Out') : null,
    tw(u, { targets: u.alphaParts, alpha: 1, duration: 300 }),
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
  // Сетка (jelly.js): низ растекается в приседе, на взлёте собирается; верх и хвост запаздывают сами (пружина lag)
  const J = u.jelly?.s;
  if (u.scene.cameras.main.worldView.contains(u.x, u.y - 10)) sfx.play('slime_jump');
  const spread = (v, ms, ease) => (J ? tw(u, { targets: J, spread: v, duration: ms, ease }) : null);
  await Promise.all([
    tw(u, { targets: a, sy: 1 - c.crouch, sx: 1 + c.crouch * 0.8, duration: tc, ease: 'Quad.Out' }),
    spread(c.crouchSpread, tc, 'Sine.Out'),
  ]);
  if (token !== u.actToken) return;
  spread(-c.crouchSpread * 0.3, ta * 0.3, 'Quad.Out')?.then(() => spread(0, ta * 0.4, 'Sine.InOut'));
  // Полёт: x движется плавно, высота — вверх Quad.Out, вниз Quad.In, форма — вытянута на взлёте
  const fly = tw(u, { targets: u, x: u.x + dx, duration: ta, ease: 'Sine.InOut' });
  await tw(u, { targets: a, oy: -c.height, sy: 1 + c.stretch, sx: 1 - c.stretch * 0.7, duration: ta / 2, ease: 'Quad.Out' });
  if (token !== u.actToken) return;
  await tw(u, { targets: a, oy: 0, sy: 1 + c.stretch * 0.4, sx: 1 - c.stretch * 0.3, duration: ta / 2, ease: 'Quad.In' });
  await fly;
  if (token !== u.actToken) return;
  await Promise.all([
    tw(u, { targets: a, sy: 1 - c.land, sx: 1 + c.land * 0.8, duration: c.landMs, ease: 'Quad.Out' }),
    spread(c.landSpread, c.landMs, 'Quad.Out'),
  ]);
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
      if (J) J.spread = c.landSpread * e;
    },
  });
  a.sx = 1; a.sy = 1;
  if (J) J.spread = 0;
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
    sfx.play('hit_heavy');
  }
  impact();
  u.heavyHit = null;
  if (token !== u.actToken) return;
  await tw(u, { targets: a, x: 0, oy: 0, rot: 0, sy: 1, sx: 1, duration: c.returnMs, ease: 'Back.Out' });
}

// ---------- Кабан: удар дубиной (anim.bruteSmash; риг — позы частей, цельный спрайт — наклон тела) ----------
// Наклон вокруг точки опоры: rot > 0 — вперёд по взгляду (Unit сам учитывает sprites.facing).
export async function bruteSmash(u, { target, onImpact } = {}) {
  const c = A().bruteSmash, a = u.act, d = u.facingDir, s = u.scene;
  const token = ++u.actToken;
  const impact = once(onImpact);
  // Риг: наклоны корпуса — вокруг бедра (позы anim.bruteSmash.rig или rig.<юнит>.poses.bruteSmash), ноги стоят;
  // дубина: замах назад-вверх → удар по дуге вниз-вперёд. Цельный спрайт — наклон всего тела вокруг опоры.
  const R = u.rig ? rigPoseOf(u, 'bruteSmash', c.rig) : null;
  const rk = R ? 0 : 1;
  if (R) stopLayer(u, u.rigAct);
  // Замах: корпус назад, присед, чуть вверх; рык на замахе
  sfx.play('brute_grunt');
  await Promise.all([
    tw(u, { targets: a, x: -d * c.back, oy: -c.rise, rot: -c.backDeg * DEG * rk, sy: 1 - c.squash, sx: 1 + c.squash, duration: c.windupMs, ease: 'Sine.InOut' }),
    R ? rigToOverlap(u, R.windup, c.windupMs) : null,
  ]);
  if (token !== u.actToken) return impact();
  if (c.holdMs > 0) await new Promise((res) => s.time.delayedCall(c.holdMs, res));
  if (token !== u.actToken) return impact();
  // Удар: резкий наклон вперёд с рывком к цели
  const dash = Phaser.Math.Clamp(target && u.edgeGapTo ? u.edgeGapTo(target) + c.bite : c.maxDash / 2, 0, c.maxDash);
  await Promise.all([
    tw(u, { targets: a, x: d * dash, oy: 0, rot: c.fwdDeg * DEG * rk, sy: 1 + c.stretch, sx: 1 - c.stretch * 0.7, duration: c.strikeMs, ease: 'Quad.In' }),
    R ? rigTo(u, R.strike, c.strikeMs, 'Quad.In') : null,
  ]);
  // Пыль у цели (точка удара перед кабаном) и под ногами, мягкая тряска
  const hx = u.x + a.x + d * u.height * c.dustReach, hy = u.y;
  for (let i = 0; i < c.dust; i++) {
    const dx = Phaser.Math.Between(-16, 16) * u.rowScale;
    particle(s, hx + dx, hy - 2, Phaser.Math.Between(6, 10) * u.rowScale, 0xd8bf94, 0.6, hy - 1, {
      x: hx + dx * 2.2, y: hy - Phaser.Math.Between(10, 24) * u.rowScale, scale: 1.9, alpha: 0, duration: Phaser.Math.Between(380, 560),
    }, false);
  }
  dust(u, c.dustFeet);
  s.cameras.main.shake(c.shakeMs, c.shakeIntensity);
  sfx.play('hit_heavy');
  u.heavyHit = { knockMul: c.knockMul, squashMul: c.squashMul };
  impact();
  u.heavyHit = null;
  if (token !== u.actToken) return;
  await tw(u, { targets: a, sy: 1, sx: 1, duration: c.impactHoldMs, ease: 'Sine.Out' });
  if (token !== u.actToken) return;
  await Promise.all([
    tw(u, { targets: a, x: 0, oy: 0, rot: 0, sy: 1, sx: 1, duration: c.returnMs, ease: 'Back.Out' }),
    R ? rigToOverlap(u, RIG_REST, c.returnMs, 'Sine.InOut') : null,
  ]);
}

// ---------- Босс: атака с заметной подготовкой ----------

export async function bossAttack(u, { target, onImpact } = {}) {
  const c = A().boss, a = u.act, d = u.facingDir;
  const token = ++u.actToken;
  await tw(u, { targets: a, oy: -c.rise, rot: c.leanDeg * DEG, sx: 1 + c.grow, sy: 1 + c.grow, x: -d * c.dist * 0.3, duration: c.windupMs, ease: 'Sine.InOut' });
  if (token !== u.actToken) return;
  await tw(u, { targets: a, oy: 0, x: d * c.dist, rot: -c.leanDeg * DEG * 0.8, sy: 1 - c.squash, sx: 1 + c.squash, duration: c.strikeMs, ease: 'Quad.In' });
  u.scene.cameras.main.shake(c.shakeMs, c.shakeIntensity);
  sfx.play('hit_heavy');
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
  // Риг: руки разводятся (windup), на выбросе — шире (beam), отдача (recoil), возврат; наклон — корпусом вокруг бедра
  const R = u.rig ? rigPoseOf(u, 'coreAttack', c.rig) : null;
  const rk = R ? 0 : 1;
  if (R) stopLayer(u, u.rigAct);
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
  sfx.play('boss_charge');
  fx.ring(s, u.x, u.y, { size: c.groundRing * u.rowScale, tint: fam.honey.m, alpha: 0.6, ms: c.windupMs, depth: u.y - 1, flat: CONFIG.layout.zones.areaFlat });
  await Promise.all([
    tw(u, { targets: a, x: -d * c.back, rot: -c.leanDeg * DEG * rk, sy: 1 - c.crouch, sx: 1 + c.crouch * 0.6, duration: c.windupMs, ease: 'Sine.InOut' }),
    tw(u, { targets: core, charge: 1, duration: c.windupMs, ease: 'Sine.In' }),
    R ? rigToOverlap(u, R.windup, c.windupMs) : null,
  ]);
  if (token !== u.actToken || !u.root.active) { tw(u, { targets: core, charge: 0, duration: 200 }); if (R) rigTo(u, RIG_REST, 200, 'Quad.Out'); return impact(); }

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
  sfx.play('boss_beam');
  tw(u, { targets: a, x: d * c.thrust, rot: c.leanDeg * 0.4 * DEG * rk, sy: 1 + c.stretch, sx: 1 - c.stretch * 0.5, duration: c.beamGrowMs, ease: 'Quad.Out' });
  if (R) rigToOverlap(u, R.beam, c.beamGrowMs, 'Quad.Out');
  await new Promise((res) => s.tweens.add({ targets: layers, scaleX: lenScale, duration: c.beamGrowMs, ease: 'Quad.Out', onComplete: res }));
  // Касание: урон, свечение и кольцо на цели, долгая слабая тряска
  impact();
  s.cameras.main.shake(c.shakeMs, c.shakeIntensity);
  fx.ring(s, to.x, to.y, { size: c.flashSize * 0.9, tint: fam.honey.m, ms: 360 });
  fx.stars(s, to.x, to.y, 5, { tint: fam.honey.l, size: 28 });
  s.tweens.add({ targets: hitGlow, alpha: c.flashAlpha, duration: 120, ease: 'Quad.Out' });
  tw(u, { targets: a, x: -d * c.recoil, rot: -c.leanDeg * 0.3 * DEG * rk, sy: 1, sx: 1, duration: c.beamHoldMs, ease: 'Sine.Out' });
  if (R) rigToOverlap(u, R.recoil, c.beamHoldMs, 'Sine.Out');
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
  if (token === u.actToken) {
    await Promise.all([
      tw(u, { targets: a, x: 0, rot: 0, sx: 1, sy: 1, duration: c.returnMs, ease: 'Back.Out' }),
      R ? rigToOverlap(u, RIG_REST, c.returnMs, 'Sine.InOut') : null,
    ]);
  }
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
  // Риг: корпус и ноги отдельно (anim.stomp.rig + config.rig.<юнит>.stomp)
  const R = u.rig ? { ...c.rig, ...u.rigCfg.stomp } : null, P = u.rigAct;
  if (R) stopLayer(u, P);
  let last = 0;
  await tw(u, {
    targets: st, t: 1, duration: durationMs, ease: 'Linear',
    onUpdate: () => {
      if (token !== u.actToken) return;
      const ph = st.t * steps * Math.PI;
      const up = Math.abs(Math.sin(ph));
      u.x = x0 + dx * st.t;
      a.sy = 1 - c.squash * (1 - up);
      a.sx = 1 + c.squash * 0.6 * (1 - up);
      if (R) {
        // Шаг n: чётный — нога A вперёд и вверх, B опорная (стоит на земле, чуть назад); нечётный — наоборот
        const even = Math.floor(ph / Math.PI) % 2 === 0;
        const [sw, pl] = even ? ['legA', 'legB'] : ['legB', 'legA'];
        P.ty = -c.lift * up;
        P.tr = c.leanDeg * Math.min(1, ph / (Math.PI * 0.5)) + c.rockDeg * Math.sin(ph);   // наклон набирается за полшага
        P[sw] = R.legDeg * up; P[`${sw}Y`] = -R.legLift * up;
        P[pl] = -R.plantBack * R.legDeg * up; P[`${pl}Y`] = c.lift * up;
        const sa = Math.sin(ph);                       // цикл из двух шагов: рука вперёд вместе с ногой другой стороны
        P[R.arms[0]] = R.armDeg * sa;
        P[R.arms[1]] = -R.armDeg * sa;
      } else {
        a.oy = -c.lift * up;
        a.rot = c.leanDeg * DEG + c.rockDeg * DEG * Math.sin(ph);
      }
      const n = Math.floor(ph / Math.PI + 0.001);
      if (n !== last) { last = n; dust(u, c.dust); sfx.step(u); }
    },
  });
  if (token === u.actToken) {
    await Promise.all([
      tw(u, { targets: a, oy: 0, rot: 0, sx: 1, sy: 1, duration: c.settleMs, ease: 'Sine.Out' }),
      R ? rigTo(u, RIG_REST, c.settleMs, 'Sine.Out') : null,
    ]);
  }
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

// ---------- Смерть врага ----------
// Сплющивание, исчезновение, всплеск частиц. Искры удачи — luckSparks (летят в HUD).
export async function enemyDeath(u) {
  const c = A().enemyDeath, s = u.scene;
  sfx.play(u.jelly ? 'slime_die' : 'enemy_poof');
  u.actToken++; u.hitToken++;
  stopLayer(u, u.act);
  stopLayer(u, u.rigAct);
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
    // Риг: общая поза падения (anim.knockout.rig.pose; своя — rig.<юнит>.poses.knockout)
    u.rig ? rigTo(u, rigPoseOf(u, 'knockout', A().knockout.rig.pose), c.squashMs, 'Quad.In') : null,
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
        onComplete: () => { dot.destroy(); glow.destroy(); sfx.play('luck_twinkle'); onArrive?.(); },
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
  sfx.play('boss_entry');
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
// orb — водяной сгусток вместо обычного снаряда (скилл Naia): { floorY, radius } для лужи (anim.waterOrb).
export async function staffCast(u, { target, point, kind = 'water', onImpact, scale = 1, gold = false, orb = null } = {}) {
  if (!u.weapon) return cast(u, { target, point, kind, onImpact, scale });
  const c = A().staffCast, a = u.act, w = u.wpn, d = u.facingDir, s = u.scene;
  const token = ++u.actToken;
  const impact = once(onImpact);
  const pr = A().projectiles[kind];
  const tip0 = u.tipWorld;
  sfx.play('staff_swing');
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
  const R = castPose(u);
  const cleanup = () => { glowImg.destroy(); core.destroy(); };
  const abort = () => { cleanup(); resetWeapon(u); if (R) rigTo(u, RIG_REST, 200, 'Quad.Out'); return impact(); };
  // 1. Подготовка: у рига рука с посохом уходит назад-вверх, корпус откидывается
  await Promise.all([
    tw(u, { targets: w, rot: staffRot(u, -c.backDeg, R?.windup.armFront), duration: c.windupMs, ease: 'Quad.Out' }),
    tw(u, { targets: a, sy: 1 - c.crouch, sx: 1 + c.crouch * 0.6, rot: -c.leanDeg * DEG, duration: c.windupMs, ease: 'Quad.Out' }),
    R ? rigToOverlap(u, R.windup, c.windupMs, 'Quad.Out') : null,
    tw(u, { targets: glowImg, scale: gBase, alpha: 0.95, duration: c.windupMs, ease: 'Sine.Out' }),
    tw(u, { targets: core, alpha: 0.9, duration: c.windupMs, ease: 'Sine.Out' }),
  ]);
  if (token !== u.actToken) return abort();
  // 2. Выброс вперёд с перелётом
  await Promise.all([
    tw(u, { targets: w, rot: staffRot(u, c.swingDeg + c.overshootDeg, R?.swing.armFront), duration: c.swingMs, ease: 'Quad.In' }),
    tw(u, { targets: a, sy: 1 + c.stretch, sx: 1 - c.stretch * 0.5, rot: c.leanDeg * DEG, duration: c.swingMs, ease: 'Quad.In' }),
    R ? rigToOverlap(u, R.swing, c.swingMs, 'Quad.In') : null,
  ]);
  if (token !== u.actToken) return abort();
  // 3. Снаряд из навершия, вспышка навершия
  const from = u.tipWorld;
  const to = target ? chestPoint(target) : point;
  const flight = orb
    ? waterOrb(s, from, to, { ...orb, gold, onImpact: impact })
    : projectile(s, from, to, kind, { onImpact: impact, scale, gold });
  tipFlash(u, pr.color, pr.core);
  if (orb) sfx.play('cast_magic');
  s.tweens.add({ targets: glowImg, scale: gBase * 1.6, alpha: 0, duration: c.recoilMs, ease: 'Quad.Out', onComplete: () => glowImg.destroy() });
  s.tweens.add({ targets: core, alpha: 0, duration: c.recoilMs, ease: 'Quad.Out', onComplete: () => core.destroy() });
  // 4. Отдача корпуса
  await Promise.all([
    tw(u, { targets: a, x: -d * c.recoil, sy: 1, sx: 1, rot: 0, duration: c.recoilMs, ease: 'Quad.Out' }),
    tw(u, { targets: w, rot: staffRot(u, c.swingDeg, R?.recoil.armFront), duration: c.recoilMs, ease: 'Sine.Out' }),
    R ? rigToOverlap(u, R.recoil, c.recoilMs, 'Quad.Out') : null,
  ]);
  // 5. Возврат пружиной
  if (token === u.actToken) {
    await Promise.all([
      tw(u, { targets: a, x: 0, duration: c.returnMs, ease: 'Back.Out' }),
      tw(u, { targets: w, rot: 0, duration: c.returnMs, ease: 'Back.Out' }),
      R ? rigToOverlap(u, RIG_REST, c.returnMs, 'Sine.InOut') : null,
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
  // Части рига: ноги в выпад, корпус вперёд, рука назад, плащ отлетает (config.anim.shieldBash.rig)
  const R = u.rig ? c.rig : null;
  const rg = (pose, ms, ease) => (R ? rigToOverlap(u, pose, ms, ease) : null);
  // 1. Щит к груди, присед
  await Promise.all([
    tw(u, { targets: w, x: c.pullX, rot: c.pullDeg * DEG, s: c.pullScale, duration: c.pullMs, ease: 'Quad.Out' }),
    tw(u, { targets: a, x: -d * c.back, sy: 1 - c.crouch, sx: 1 + c.crouch * 0.6, rot: -c.leanDeg * DEG * 0.6, duration: c.pullMs, ease: 'Sine.InOut' }),
    rg(R?.pull, c.pullMs, 'Sine.InOut'),
  ]);
  if (token !== u.actToken) { resetWeapon(u); return impact(); }
  // 2. Рывок до контакта
  await Promise.all([
    tw(u, { targets: a, x: d * dash, sx: 1 + c.stretch, sy: 1 - c.stretch * 0.5, rot: c.leanDeg * DEG, duration: c.dashMs, ease: 'Quad.In' }),
    rg(R?.dash, c.dashMs, 'Sine.In'),
  ]);
  if (token !== u.actToken) { resetWeapon(u); return impact(); }
  // 3. Щит выбрасывается вперёд (рука-держатель распрямляется: подмена картинки)
  const straight = (on) => u.rig?.holder && u.rig.swap(u.rig.holder.cfg.role, on ? c.straightArm : null);
  straight(true);
  await Promise.all([
    tw(u, { targets: w, x: c.thrustX * power, rot: c.thrustDeg * DEG, s: c.thrustScale, duration: c.thrustMs, ease: 'Quad.Out' }),
    rg(R?.thrust, c.thrustMs, 'Quad.Out'),
  ]);
  // 4. Кадр контакта: белый силуэт щита (ADD), кольцо, звёздочки, пыль; враг отлетает дальше
  const p = u.tipWorld;
  const ww = u.wWhite;
  s.tweens.killTweensOf(ww);
  ww.setBlendMode(Phaser.BlendModes.ADD).setAlpha(c.flashAlpha);
  s.tweens.add({ targets: ww, alpha: 0, duration: c.flashMs, ease: 'Quad.Out', onComplete: () => ww.setBlendMode(Phaser.BlendModes.NORMAL) });
  sfx.play('shield_bash');
  fx.ring(s, p.x + d * 14, p.y, { size: c.ringSize * power, tint: 0xfff6dc, ms: c.ringMs });
  fx.stars(s, p.x + d * 18, p.y, c.stars, { tint: CONFIG.colors.goldLight, size: 30 });
  dust(u, c.dust);
  u.heavyHit = { knockMul: c.knockMul * power, squashMul: c.squashMul };
  impact();
  u.heavyHit = null;
  if (token !== u.actToken) { straight(false); resetWeapon(u); return; }
  // 5. Возврат с перелётом
  straight(false);
  await Promise.all([
    tw(u, { targets: w, x: -c.overshoot * 0.5, rot: -3 * DEG, s: 1, duration: c.returnMs, ease: 'Back.Out' }),
    tw(u, { targets: a, x: -d * c.overshoot, sx: 1, sy: 1, rot: 0, duration: c.returnMs, ease: 'Cubic.Out' }),
    rg({ ...RIG_REST, ...R?.back }, c.returnMs, 'Cubic.Out'),
  ]);
  if (token !== u.actToken) return;
  done();
  await Promise.all([
    tw(u, { targets: w, x: 0, rot: 0, duration: c.settleMs, ease: 'Sine.Out' }),
    tw(u, { targets: a, x: 0, duration: c.settleMs, ease: 'Sine.Out' }),
    tw(u, { targets: a, sy: 1 - 0.035, duration: c.settleMs / 2, yoyo: true, ease: 'Sine.InOut' }),
    rg(RIG_REST, c.settleMs, 'Sine.InOut'),
  ]);
}

// ---------- Ударная волна щита (скилл Haldor) ----------
// Размер волны от точки удара (x, y — пол под щитом): вперёд до переднего врага frontX + waveCols ширин колонки colW,
// по высоте — до самой дальней из дорожек lanesY (+ yPad), чтобы волна накрывала все три дорожки.
export function shieldWaveSize({ x, y, frontX, colW, waveCols, lanesY = [] }) {
  const c = A().shieldWave;
  const rx = Math.max(colW, frontX - x + colW * waveCols);
  const ry = Math.max(rx * CONFIG.layout.zones.areaFlat, ...lanesY.map((ly) => Math.abs(ly - y) + c.yPad));
  return { rx, ry };
}

// Полуэллипс на полу вперёд (dir) растёт до rx/ry; по краю пыль и камешки, у щита трещина-вспышка, мягкая тряска.
// targets — юниты; onReach(u) — в момент, когда край волны доходит до юнита. gold — край мёдом (бонус за искру).
export function shieldWave(s, { x, y, rx, ry, dir = 1, gold = false, targets = [], onReach } = {}) {
  const c = A().shieldWave, fam = CONFIG.colors.fam.copper, honey = CONFIG.colors.fam.honey;
  const flat = CONFIG.layout.zones.areaFlat;
  const depth = y - ry - 2;   // под всеми, кто стоит на накрытых дорожках
  const g = s.add.graphics().setDepth(depth);
  // Мягкая заливка внутри (свечение, без жёсткой задней кромки)
  const fill = s.add.image(x + dir * rx * 0.35, y, 'fx_glow').setTint(fam.l).setAlpha(0).setDepth(depth - 0.5);
  const edgePt = (th, k) => ({ x: x + dir * Math.cos(th) * rx * k, y: y + Math.sin(th) * ry * k });
  const SEG = 28, SPAN = Math.PI / 2 + 0.3;
  const arc = (k, lw, color, alpha) => {
    for (let i = 0; i < SEG; i++) {
      const a0 = -SPAN + (2 * SPAN * i) / SEG, a1 = -SPAN + (2 * SPAN * (i + 1)) / SEG;
      // Концы дуги (за спиной) гаснут
      const fade = Math.min(1, (SPAN - Math.abs((a0 + a1) / 2)) / 0.6);
      const p0 = edgePt(a0, k), p1 = edgePt(a1, k);
      g.lineStyle(lw, color, alpha * fade).lineBetween(p0.x, p0.y, p1.x, p1.y);
    }
  };
  const st = { t: 0, a: 1 };
  const draw = () => {
    g.clear();
    const k = Math.max(0.05, st.t), A0 = c.edgeAlpha * st.a * (1 - st.t * 0.35);
    // Тёмная медная тень чуть снаружи (читается на светлой тропе), основная полоса, светлая кромка, отстающее эхо
    arc(k * 1.02, c.lineW * 1.4, fam.d, A0 * c.shadeAlpha);
    arc(k, c.lineW, fam.m, A0);
    arc(k * 0.985, c.lineW * 0.4, fam.l, A0);
    arc(k * c.echo, c.lineW * 0.6, fam.l, A0 * 0.55);
    if (gold) arc(k * 1.06, c.lineW * 0.5, honey.m, A0 * 0.9);
    fill.setScale((rx * 1.5 * k) / 64, (ry * 2 * k) / 64).setAlpha(c.fillAlpha * st.a * 4 * (1 - st.t * 0.5));
  };
  // Трещина-вспышка у щита: плоская звезда из ломаных лучей (ADD) и мягкое свечение
  const cr = s.add.graphics().setDepth(y - 0.5).setBlendMode(Phaser.BlendModes.ADD);
  for (let i = 0; i < c.cracks; i++) {
    const a = -Math.PI * 0.85 + (Math.PI * 1.7 * (i + Math.random() * 0.5)) / c.cracks;
    const len = c.crackLen * Phaser.Math.FloatBetween(0.6, 1.1);
    let px = x, py = y;
    cr.lineStyle(3, fam.l, 0.9).beginPath().moveTo(px, py);
    for (let j = 1; j <= 3; j++) {
      const r = (len * j) / 3, jit = Phaser.Math.FloatBetween(-0.25, 0.25);
      px = x + dir * Math.cos(a + jit) * r; py = y + Math.sin(a + jit) * r * flat;
      cr.lineTo(px, py);
    }
    cr.strokePath();
  }
  const cg = s.add.image(x, y, 'fx_glow').setTint(fam.l).setBlendMode(Phaser.BlendModes.ADD).setDepth(y - 0.4).setAlpha(0.7);
  cg.setScale(c.crackGlow / 64, (c.crackGlow * flat) / 64);
  s.tweens.add({ targets: [cr, cg], alpha: 0, duration: c.cracksMs, ease: 'Quad.Out', onComplete: () => { cr.destroy(); cg.destroy(); } });
  s.cameras.main.shake(c.shakeMs, c.shakeIntensity);
  sfx.play('shield_wave');
  // Пыль и камешки по краю, когда волна проходит доли dustAt
  const marks = [...c.dustAt];
  const pebblesEach = Math.ceil(c.pebbles / Math.max(1, marks.length));
  const kick = (k) => {
    for (let i = 0; i < c.dust; i++) {
      const p = edgePt(Phaser.Math.FloatBetween(-Math.PI / 2, Math.PI / 2), k);
      particle(s, p.x, p.y - 2, Phaser.Math.Between(6, 10), 0xd8bf94, 0.6, p.y + 1, {
        x: p.x + dir * Phaser.Math.Between(6, 18), y: p.y - Phaser.Math.Between(10, 22), scale: 1.9, alpha: 0, duration: Phaser.Math.Between(380, 560),
      }, false);
    }
    for (let i = 0; i < pebblesEach; i++) {
      const p = edgePt(Phaser.Math.FloatBetween(-Math.PI / 2, Math.PI / 2), k);
      fx.splash(s, p.x, p.y, 1, {
        key: 'fx_pebble', tint: i % 2 ? CONFIG.colors.shadow : CONFIG.colors.grassDark, size: c.pebbleSize * Phaser.Math.FloatBetween(0.7, 1.2),
        speed: c.pebbleSpeed, gravity: c.pebbleGravity, ms: 420, depth: p.y + 2, spread: 0.6, spin: Phaser.Math.FloatBetween(-9, 9),
      });
    }
  };
  // Удар по каждому юниту — когда до него доходит край (обратная Cubic.Out к доле радиуса)
  for (const u of targets) {
    const d = Math.min(1, Math.hypot((u.x - x) / rx, (u.y - y) / ry));
    const t = 1 - Math.cbrt(1 - d);
    s.time.delayedCall(t * c.growMs, () => onReach?.(u));
  }
  return new Promise((res) => s.tweens.add({
    targets: st, t: 1, duration: c.growMs, ease: 'Cubic.Out',
    onUpdate: () => { while (marks.length && st.t >= marks[0]) kick(marks.shift()); draw(); },
    onComplete: () => s.tweens.add({
      targets: st, a: 0, duration: c.fadeMs, ease: 'Sine.In', onUpdate: draw,
      onComplete: () => { g.destroy(); fill.destroy(); res(); },
    }),
  }));
}

// ---------- Победа ----------
// Оружие (щит) вверх, корпус распрямляется, свободная рука вскидывается, пара мягких подскоков; поза держится.
// holdMs — вернуть позу через столько мс (для ?lab); без него поза остаётся до конца забега.
export async function victory(u, { holdMs = 0 } = {}) {
  if (!u.alive) return;
  const c = A().victory, a = u.act, w = u.wpn;
  const token = ++u.actToken;
  setIdle(u, u.defaultIdle, 200);
  // У героя с посохом в кулаке — своя поза (rig.<юнит>.poses.victory: pose + staffDeg — наклон посоха на экране)
  const V = u.rig ? rigPoseOf(u, 'victory', holdsInArm(u) ? c.staff : null) : null;
  const R = V ? V.pose : u.rig ? c.rig : null;
  const wrot = V ? staffRot(u, V.staffDeg, V.pose.armFront) : -c.weaponDeg * DEG;
  await Promise.all([
    u.weapon ? tw(u, { targets: w, x: c.weaponX, y: -c.weaponLift, rot: wrot, s: c.weaponScale, duration: c.raiseMs, ease: 'Back.Out' }) : null,
    R ? rigToOverlap(u, R, c.raiseMs, 'Back.Out') : null,
    tw(u, { targets: a, oy: -c.hop, duration: c.raiseMs * 0.5, yoyo: true, repeat: c.hops - 1, ease: 'Sine.Out' }),
  ]);
  if (token !== u.actToken || !holdMs) return;
  await wait(u, holdMs);
  if (token !== u.actToken) return;
  await Promise.all([resetAct(u, 360), resetWeapon(u, 360)]);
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
  sfx.play('heal');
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

// ---------- Скиллы лидера от оружия ----------

// Посох назад с приседом, свет tint стягивается к навершию, взмах вперёд. Возвращает false, если прервали.
async function staffSwing(u, tint, core) {
  const c = A().staffCast, a = u.act, w = u.wpn, s = u.scene;
  const token = u.actToken;
  const tip0 = u.tipWorld ?? handPoint(u);
  const glowImg = fx.glow(s, tip0.x, tip0.y, { size: c.glowSize * 1.2, tint, alpha: 0, depth: 6000 });
  const coreImg = fx.glow(s, tip0.x, tip0.y, { size: c.glowSize * 0.5, tint: core, alpha: 0, depth: 6001 });
  if (u.weapon) { stickToTip(u, glowImg); stickToTip(u, coreImg); }
  sfx.play('staff_swing');
  sfx.play('cast_magic', { delay: c.windupMs });
  for (let i = 0; i < c.gather; i++) {
    const ang = Math.random() * Math.PI * 2, rr = c.gatherRadius * Phaser.Math.FloatBetween(0.7, 1.2);
    fx.puff(s, 'fx_glow', tip0.x + Math.cos(ang) * rr, tip0.y + Math.sin(ang) * rr, { size: 14, tint: core, alpha: 0.9, depth: 6001 },
      { x: tip0.x, y: tip0.y, scale: 0.05, alpha: 0.2, duration: c.windupMs * Phaser.Math.FloatBetween(0.7, 1), delay: i * 12, ease: 'Quad.In' });
  }
  const fade = () => s.tweens.add({ targets: [glowImg, coreImg], alpha: 0, duration: c.recoilMs, ease: 'Quad.Out', onComplete: () => { glowImg.destroy(); coreImg.destroy(); } });
  const R = castPose(u);
  await Promise.all([
    u.weapon ? tw(u, { targets: w, rot: staffRot(u, -c.backDeg, R?.windup.armFront), duration: c.windupMs, ease: 'Quad.Out' }) : null,
    tw(u, { targets: a, sy: 1 - c.crouch, sx: 1 + c.crouch * 0.6, rot: -c.leanDeg * DEG, duration: c.windupMs, ease: 'Quad.Out' }),
    R ? rigToOverlap(u, R.windup, c.windupMs, 'Quad.Out') : null,
    tw(u, { targets: [glowImg, coreImg], alpha: 0.95, duration: c.windupMs, ease: 'Sine.Out' }),
  ]);
  if (token !== u.actToken) { fade(); resetWeapon(u); if (R) rigTo(u, RIG_REST, 200, 'Quad.Out'); return false; }
  await Promise.all([
    u.weapon ? tw(u, { targets: w, rot: staffRot(u, c.swingDeg + c.overshootDeg, R?.swing.armFront), duration: c.swingMs, ease: 'Quad.In' }) : null,
    tw(u, { targets: a, sy: 1 + c.stretch, sx: 1 - c.stretch * 0.5, rot: c.leanDeg * DEG, duration: c.swingMs, ease: 'Quad.In' }),
    R ? rigToOverlap(u, R.swing, c.swingMs, 'Quad.In') : null,
  ]);
  tipFlash(u, tint, core);
  fade();
  return token === u.actToken;
}

// Отдача и возврат пружиной после взмаха
async function staffRecover(u, token) {
  const c = A().staffCast, a = u.act, w = u.wpn, d = u.facingDir;
  const R = castPose(u);
  await Promise.all([
    tw(u, { targets: a, x: -d * c.recoil, sy: 1, sx: 1, rot: 0, duration: c.recoilMs, ease: 'Quad.Out' }),
    u.weapon ? tw(u, { targets: w, rot: staffRot(u, c.swingDeg, R?.recoil.armFront), duration: c.recoilMs, ease: 'Sine.Out' }) : null,
    R ? rigToOverlap(u, R.recoil, c.recoilMs, 'Quad.Out') : null,
  ]);
  if (token !== u.actToken) return;
  await Promise.all([
    tw(u, { targets: a, x: 0, duration: c.returnMs, ease: 'Back.Out' }),
    u.weapon ? tw(u, { targets: w, rot: 0, duration: c.returnMs, ease: 'Back.Out' }) : null,
    R ? rigToOverlap(u, RIG_REST, c.returnMs, 'Sine.InOut') : null,
  ]);
}

// «Залп листьев» (деревянный посох): взмах → points.length листьев веером из навершия с задержкой staggerMs,
// у каждого своя дуга; при попадании — всплеск листиков и эллипс на полу (радиус radius).
// points: [{ x, y, floorY }] — точки попадания (грудь) и пол под ними; onLeaf(i) — урон в кадр попадания.
export async function leafVolley(u, { points = [], onLeaf, radius = 110, staggerMs = 70, gold = false } = {}) {
  const c = A().volley, s = u.scene, fam = CONFIG.colors.fam.pistachio, honey = CONFIG.colors.fam.honey;
  const token = ++u.actToken;
  const hits = points.map((_, i) => once(() => onLeaf?.(i)));
  const ok = await staffSwing(u, fam.m, fam.l);
  if (!ok) { hits.forEach((h) => h()); return; }
  const flat = CONFIG.layout.zones.areaFlat;
  const flights = points.map((pt, i) => new Promise((res) => s.time.delayedCall(i * staggerMs, () => {
    const from = u.tipWorld ?? handPoint(u);
    sfx.play('leaf');
    projectile(s, from, pt, 'leaf', {
      scale: c.leafScale, arcHeight: c.arcs[i % c.arcs.length], flightMs: c.flightMs + i * 25, gold,
      onImpact: () => {
        fx.leafBurst(s, pt.x, pt.y, c.burst, { tints: [0x8fae48, 0xb1a944, fam.m], size: 16 });
        const fy = pt.floorY ?? pt.y + 40;
        fx.ring(s, pt.x, fy, { size: radius * c.floorRing, tint: fam.l, alpha: 0.7, ms: 460, flat, depth: fy - 1 });
        if (gold) fx.ring(s, pt.x, fy, { size: radius * c.floorRing * 1.15, tint: honey.m, alpha: 0.6, ms: 540, flat, depth: fy - 1 });
        hits[i]();
      },
    }).then(res);
  })));
  await staffRecover(u, token);
  await Promise.all(flights);
}

// «Смерч» (посох ветра): взмах, перед отрядом в x0 вырастает смерч и едет до x1 (на полу y).
// onTick(x, halfW) — раз в tickMs, пока едет (урон по врагам в полосе ±halfW). Promise — до исчезновения.
export async function windCast(u, { x0, x1, y, rowScale = 1, durationMs = 2000, tickMs = 400, hitHalfW = 70, onTick, gold = false } = {}) {
  const fam = CONFIG.colors.fam.mint;
  const token = ++u.actToken;
  const ok = await staffSwing(u, fam.m, fam.l);
  const run = tornado(u.scene, { x0, x1, y, rowScale, durationMs, tickMs, hitHalfW, onTick, gold });
  if (ok) await staffRecover(u, token);
  await run;
}

// Смерч на полу: воронка из мятных полос (ярусы крутятся, ось покачивается), листья по кругу, пыль у основания,
// эллипс тени. Глубина — по полу y (ближняя дорожка рисуется поверх, дальняя — под ним).
export function tornado(s, { x0, x1, y, rowScale = 1, durationMs = 2000, tickMs = 400, hitHalfW = 70, onTick, gold = false } = {}) {
  const c = A().tornado, f = CONFIG.colors.fam.mint, honey = CONFIG.colors.fam.honey, ADD = Phaser.BlendModes.ADD;
  const H = CONFIG.formation.heroHeight * s.layout.scene.h * c.height * rowScale;
  const rb = c.rBase * rowScale, rt = c.rTop * rowScale, flat = CONFIG.layout.zones.areaFlat;
  const depth = y + 1;
  const shadow = s.add.ellipse(x0, y, rt * 2.4, rt * 2.4 * flat, CONFIG.colors.shadow, 1).setDepth(y - 2).setAlpha(0);
  const glow = s.add.image(x0, y - H * 0.5, 'fx_glow').setTint(f.l).setBlendMode(ADD).setDepth(depth - 1).setAlpha(0);
  const g = s.add.graphics().setDepth(depth);
  const tints = [0x8fae48, 0xb1a944, CONFIG.colors.fam.pistachio.m];
  const leaves = Array.from({ length: c.leaves }, (_, i) => s.add.image(x0, y, 'fx_leaf').setTint(tints[i % 3]).setScale((15 * rowScale) / 48).setAlpha(0));
  const total = durationMs + c.fadeMs;
  const st = { t: 0 };
  // Звук на всю жизнь смерча, гаснет вместе с ним
  const snd = sfx.play('tornado', { loop: true });
  s.time.delayedCall(durationMs, () => sfx.fadeOut(snd, s, c.fadeMs));
  let nextTick = tickMs * 0.5, nextDust = 0;
  const draw = () => {
    const el = st.t * total, tm = el / 1000;
    const move = Math.min(1, el / durationMs);
    const x = x0 + (x1 - x0) * Phaser.Math.Easing.Sine.InOut(move);
    const grow = Phaser.Math.Easing.Back.Out(Math.min(1, el / c.growMs));
    const alpha = el > durationMs ? Math.max(0, 1 - (el - durationMs) / c.fadeMs) : Math.min(1, el / (c.growMs * 0.6));
    const h = H * grow;
    shadow.setPosition(x, y).setScale(Math.max(0.01, grow)).setAlpha(c.shadowAlpha * alpha);
    glow.setPosition(x, y - h * 0.5).setScale((rt * 3) / 64, Math.max(0.01, (h * 1.3) / 64)).setAlpha(0.25 * alpha);
    g.clear();
    const N = 8, L = c.layers;
    const axis = (q) => x + Math.sin(tm * 5 + q * 3) * c.wobble * q * rowScale;
    const radius = (q) => (rb + (rt - rb) * Math.pow(q, 1.3)) * grow;
    // Тело воронки: полупрозрачный мятный конус (держит форму между полосами)
    const left = [], right = [];
    for (let i = 0; i < L; i++) {
      const q = i / (L - 1), ly = y - q * h;
      left.push({ x: axis(q) - radius(q) * 0.92, y: ly });
      right.unshift({ x: axis(q) + radius(q) * 0.92, y: ly });
    }
    g.fillStyle(f.l, c.bodyAlpha * alpha).fillPoints([...left, ...right], true);
    const ring = (i, rMul, col, a, lw) => {
      const q = i / (L - 1);
      const ly = y - q * h;
      const rx = radius(q) * rMul, ry = rx * 0.3;
      const cx = axis(q);
      for (let j = 0; j < c.strips; j++) {
        const a0 = tm * c.spin * (1 - q * 0.3) + i * 0.9 + (j * Math.PI * 2) / c.strips;
        for (let n = 0; n < N; n++) {
          const aa = a0 + (n / N) * c.strip, ab = a0 + ((n + 1) / N) * c.strip;
          const front = Math.sin((aa + ab) / 2) > 0;
          const taper = Math.sin(((n + 0.5) / N) * Math.PI);
          g.lineStyle(lw * (0.6 + q * 0.6), col ?? (front ? f.l : f.m), a * alpha * taper * (front ? 1 : 0.5));
          g.lineBetween(cx + rx * Math.cos(aa), ly + ry * Math.sin(aa), cx + rx * Math.cos(ab), ly + ry * Math.sin(ab));
        }
      }
    };
    for (let i = 0; i < L; i++) {
      if (gold) ring(i, 1.12, honey.m, 0.55, c.lineW * rowScale * 0.6);
      ring(i, 1, null, 1, c.lineW * rowScale);
    }
    // Листья кружат и поднимаются, у краёв воронки гаснут
    leaves.forEach((lf, i) => {
      const q = (i / leaves.length + tm * 0.35) % 1;
      const ang = tm * c.spin * 0.8 + (i * Math.PI * 2) / leaves.length;
      const rx = radius(q) * 1.15, cx = axis(q);
      const sn = Math.sin(ang);
      lf.setPosition(cx + rx * Math.cos(ang), y - q * h + rx * 0.3 * sn).setRotation(tm * 6 + i)
        .setDepth(depth + (sn > 0 ? 1 : -2)).setAlpha(alpha * Math.sin(q * Math.PI));
    });
    // Пыль у основания
    if (el >= nextDust && el < durationMs) {
      nextDust = el + c.dustEveryMs;
      const side = Math.random() < 0.5 ? -1 : 1;
      fx.puff(s, 'fx_glow', x + side * rb, y - 2, { size: 16 * rowScale, tint: 0xd8bf94, alpha: 0.55, depth: y - 1, add: false },
        { x: x + side * (rb + 34 * rowScale), y: y - Phaser.Math.Between(6, 16), scale: (36 * rowScale) / 64, alpha: 0, duration: 440 });
    }
    // Урон: раз в tickMs, пока едет
    while (el >= nextTick && nextTick <= durationMs) { nextTick += tickMs; try { onTick?.(x, hitHalfW * rowScale); } catch (err) { console.error('[tornado] onTick', err); } }   // исключение в тике (смерть врага) не должно ронять твин и весь кадр
  };
  return new Promise((res) => s.tweens.add({
    targets: st, t: 1, duration: total, ease: 'Linear', onUpdate: draw,
    onComplete: () => { g.destroy(); shadow.destroy(); glow.destroy(); leaves.forEach((l) => l.destroy()); if (snd?.manager) snd.stop(); res(); },
  }));
}

// ---------- Ульта «Звездопад» ----------
// Лидер поднимает посох, сцена темнеет (ink, config.anim.starfall.shade), из зоны sky по диагонали падают золотые
// звёзды с хвостами; каждая бьёт врага мягкой вспышкой, звёздочками и эллипсом на полу. onStar(target) — один раз
// на цель (урон). mantle — «Ветер звёзд»: звёзд больше, перья по спирали, лучи из sky, розово-золотая волна в конце.
// gold — золотая окантовка (бонус за искру).
export async function starfall(u, { targets = [], onStar, mantle = false, gold = false } = {}) {
  const c = A().starfall, M = c.mantle, s = u.scene, a = u.act, w = u.wpn, ADD = Phaser.BlendModes.ADD;
  const honey = CONFIG.colors.fam.honey, rose = CONFIG.colors.fam.rosewood, flat = CONFIG.layout.zones.areaFlat;
  const token = ++u.actToken;
  const hit = new Map(targets.map((t) => [t, once(() => onStar?.(t))]));
  const L = s.layout, band = L.scene, sky = zoneBand(L, 'sky');
  // Лидер остаётся светлым над затемнением
  u.depthBias = 5000;
  const shade = s.add.rectangle(L.W / 2, band.top + band.h / 2, L.W, band.h, CONFIG.colors.ink, 1).setDepth(5000).setAlpha(0);
  s.tweens.add({ targets: shade, alpha: c.shade, duration: c.shadeMs, ease: 'Sine.Out' });
  const tip0 = u.tipWorld ?? handPoint(u);
  const tipGlow = fx.glow(s, tip0.x, tip0.y, { size: 70, tint: honey.m, alpha: 0, depth: 6000 });
  const tipCore = fx.glow(s, tip0.x, tip0.y, { size: 30, tint: honey.l, alpha: 0, depth: 6001 });
  if (u.weapon) { stickToTip(u, tipGlow); stickToTip(u, tipCore); }
  // Замах: магический круг под лидером, искры со всего экрана стягиваются к навершию, звук ult_charge
  sfx.play('ult_charge');
  const circle = magicCircle(u, c.charge, mantle);
  chargeSparks(u, c.charge, band, () => u.tipWorld ?? handPoint(u));
  const kTip = c.charge.tipGrow;
  s.tweens.add({ targets: [tipGlow, tipCore], scaleX: `*=${kTip}`, scaleY: `*=${kTip}`, duration: c.raiseMs + 200, ease: 'Sine.Out' });
  let glowFx = null;
  if (mantle && CONFIG.fx.phaserFx && s.renderer.type === Phaser.WEBGL && u.body.preFX) {
    glowFx = u.body.preFX.addGlow(M.glowColor, 0, 0, false, 0.1, 12);
    s.tweens.add({ targets: glowFx, outerStrength: M.glowStrength, duration: c.raiseMs, ease: 'Sine.Out' });
  }
  // 1. Посох вверх. Риг: посох над головой, обе руки вверх (anim.starfall.rig или rig.<юнит>.poses.starfall),
  // поза держится до возврата
  const wcfg = u.wcfg;
  const U = holdsInArm(u) ? rigPoseOf(u, 'starfall', c.rig) : null;
  const wrot = U ? staffRot(u, U.staffDeg, U.pose.armFront) : -((wcfg?.angle ?? 0) + 8) * DEG;
  await Promise.all([
    u.weapon ? tw(u, { targets: w, rot: wrot, y: -c.lift, duration: c.raiseMs, ease: 'Back.Out' }) : null,
    U ? rigToOverlap(u, U.pose, c.raiseMs, 'Back.Out') : null,
    tw(u, { targets: a, oy: -6, sy: 1.04, sx: 0.98, rot: -3 * DEG, duration: c.raiseMs, ease: 'Sine.Out' }),
    tw(u, { targets: [tipGlow, tipCore], alpha: 0.95, duration: c.raiseMs, ease: 'Sine.Out' }),
  ]);
  // Кат-ин: полоса с портретом и «Starfall!» поверх паузы боя (сцена CutIn)
  const pk = s.textures.exists(`portrait_${u.tex}`) ? `portrait_${u.tex}` : `portrait_${u.def?.texture}`;
  await cutIn(s, { y: band.top + band.h * c.cutin.y, portrait: pk, mantle });
  const slant = c.slantDeg * DEG;
  const groundY = targets.length ? targets.reduce((m, t) => m + t.y, 0) / targets.length : u.y;
  await wait(u, c.holdMs);
  // 2. Портал в sky над группой врагов (по наклону slant, чтобы звёзды падали из него на группу)
  const list = targets.filter((t) => t.alive);
  const xs = list.length ? list.map((t) => t.x) : [L.W * 0.7];
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const P = c.portal, py = sky.top + (sky.bottom - sky.top) * P.y;
  const px = Phaser.Math.Clamp(cx - Math.tan(slant) * (groundY - py), L.W * 0.18, L.W * 0.82);
  const portal = openPortal(s, px, py, P, mantle);
  // Лучи (мантия): мягкий веер из портала на группу врагов
  const rays = [];
  if (mantle) {
    for (let i = 0; i < M.rays; i++) {
      const tx = cx + (i / Math.max(1, M.rays - 1) - 0.5) * L.W * 0.5;
      const ang = Math.atan2(groundY - py, tx - px), len = Math.hypot(tx - px, groundY - py);
      const r = s.add.image(px, py, 'fx_beam').setOrigin(0, 0.5)
        .setTint(i % 2 ? rose.l : honey.l).setBlendMode(ADD).setDepth(5001).setAlpha(0)
        .setRotation(ang).setScale(len / 128, (40 + (i % 3) * 10) / 64);
      rays.push(r);
      s.tweens.add({ targets: r, alpha: M.rayAlpha, duration: 380, delay: i * 50, ease: 'Sine.Out' });
      s.tweens.add({ targets: r, rotation: r.rotation + (i % 2 ? 0.04 : -0.04), duration: 1400, yoyo: true, ease: 'Sine.InOut' });
    }
  }
  await wait(u, P.leadMs);
  // 3. Звёзды волной с ускорением: интервал от gapMs[0] к gapMs[1]; урон — на большой звезде
  const n = Math.round(c.stars * (mantle ? M.starsMul : 1));
  const falls = [];
  let at = 0, last = 0;
  for (let i = 0; i < n; i++) {
    last = at;
    const t = list.length ? list[i % list.length] : null;
    falls.push(new Promise((res) => s.time.delayedCall(at, () => {
      const to = t?.alive ? chestPoint(t) : { x: cx + Phaser.Math.Between(-90, 90), y: groundY - 40 };
      const fy = t ? t.y : groundY;
      to.x += Phaser.Math.Between(-26, 26); to.y += Phaser.Math.Between(-14, 14);
      const from = { x: px + Phaser.Math.Between(-P.size * 0.18, P.size * 0.18), y: py + Phaser.Math.Between(-P.size * 0.08, P.size * 0.08) };
      const size = Phaser.Math.Between(c.size[0], c.size[1]);
      fallingStar(s, from, to, { ...c, size }, { mantle, gold }, () => {
        fx.puff(s, 'fx_glow', to.x, to.y, { size: c.flashSize * 0.3, tint: honey.l, alpha: c.flashAlpha, depth: 6500 },
          { scale: c.flashSize / 64, alpha: 0, duration: 440, ease: 'Sine.Out' });
        fx.stars(s, to.x, to.y, c.sparkles, { tint: honey.l, size: 24 });
        sfx.play('star');
        fx.ring(s, to.x, fy - 2, { size: 130 * (t?.rowScale ?? 1), tint: mantle ? rose.l : honey.m, alpha: 0.75, ms: 480, flat, depth: fy - 1 });
        if (gold) fx.ring(s, to.x, to.y, { size: c.flashSize * 0.9, tint: honey.m, alpha: 0.7, ms: 460 });
        res();
      });
    })));
    at += c.gapMs[0] + (c.gapMs[1] - c.gapMs[0]) * (i / Math.max(1, n - 2));
  }
  // Большая звезда — в центр группы, через delayMs после последней
  const B = c.big, bigTo = { x: cx, y: groundY - 30 };
  const big = new Promise((res) => s.time.delayedCall(last + B.delayMs, () =>
    fallingStar(s, { x: px, y: py }, bigTo, { ...c, size: B.size, fallMs: B.fallMs, trail: B.trail, tail: B.tail }, { mantle, gold, big: true }, res)));
  await big;
  // Удар большой звезды: урон всем целям сразу (крупные числа), затем пауза кадра, зум и тряска
  sfx.play('starfall_chord');
  starImpact(s, bigTo, groundY, c, mantle);
  hit.forEach((h) => h());
  portal.close(P.closeMs);
  const I = c.impact, cam = s.cameras.main;
  cam.zoom = I.zoom;
  await freezeScene(s, I.hitStopMs);
  s.tweens.add({ targets: cam, zoom: 1, duration: I.zoomMs, ease: 'Sine.Out' });
  cam.shake(I.shakeMs, I.shake);
  await Promise.all(falls);
  // 3. Мантия: розово-золотая волна по земле и перья с неё
  if (mantle) {
    fx.ring(s, cx, groundY, { size: L.W * M.waveWidth, tint: rose.l, alpha: 0.8, ms: M.waveMs, flat, depth: groundY - 1 });
    s.time.delayedCall(140, () => fx.ring(s, cx, groundY, { size: L.W * M.waveWidth * 0.9, tint: honey.l, alpha: 0.7, ms: M.waveMs, flat, depth: groundY - 1 }));
    for (let i = 0; i < 8; i++) {
      const x = cx + Phaser.Math.Between(-L.W * 0.35, L.W * 0.35);
      fx.puff(s, 'fx_feather', x, groundY - 4, { size: M.featherSize, tint: i % 2 ? rose.l : honey.l, alpha: 0.95, depth: 6400, add: false, rotation: Phaser.Math.FloatBetween(-0.6, 0.6) },
        { x: x + Phaser.Math.Between(-30, 30), y: groundY - Phaser.Math.Between(90, 160), rotation: `+=${Phaser.Math.FloatBetween(-1.5, 1.5)}`, alpha: 0, duration: Phaser.Math.Between(800, 1100), delay: i * 50, ease: 'Sine.Out' });
    }
  }
  // 4. Возврат
  circle.fade(c.after.fadeMs);
  s.tweens.add({ targets: [tipGlow, tipCore], alpha: 0, duration: 300, onComplete: () => { tipGlow.destroy(); tipCore.destroy(); } });
  s.tweens.add({ targets: shade, alpha: 0, duration: c.after.fadeMs, delay: mantle ? 200 : 0, ease: 'Sine.InOut', onComplete: () => shade.destroy() });
  s.tweens.add({ targets: rays, alpha: 0, duration: 500, ease: 'Sine.In', onComplete: () => rays.forEach((r) => r.destroy()) });
  await Promise.all([
    u.weapon ? tw(u, { targets: w, rot: 0, y: 0, duration: c.returnMs, ease: 'Back.Out' }) : null,
    tw(u, { targets: a, oy: 0, sy: 1, sx: 1, rot: 0, duration: c.returnMs, ease: 'Sine.Out' }),
    U ? rigToOverlap(u, RIG_REST, c.returnMs, 'Sine.InOut') : null,
  ]);
  if (token === u.actToken) u.depthBias = 0;
  // Свечение мантии догорает уже после ульты (не держит лидера)
  if (glowFx) s.tweens.add({ targets: glowFx, outerStrength: 0, duration: 300, ease: 'Sine.In', onComplete: () => u.body.preFX?.remove(glowFx) });
}

// Кат-ин ульты: сцена s (бой или лаборатория) встаёт на паузу целиком — твины, часы, искры, волны, update;
// поверх идёт сцена CutIn, по её окончании s продолжает с того же места (часы Phaser и твины считают delta,
// искры — свои часы с потолком 100 мс на кадр, так что скачка времени после паузы нет).
function cutIn(s, data) {
  const mgr = s.scene;
  if (!mgr.get('CutIn') || mgr.isActive('CutIn')) return Promise.resolve();
  return new Promise((res) => {
    mgr.pause();
    mgr.launch('CutIn', { ...data, onDone: () => { if (s.sys.isPaused()) mgr.resume(); res(); } });
    mgr.bringToTop('CutIn');
  });
}

// Hit-stop всей сцены на ms (по часам игрового цикла: сцена на паузе своих часов не ведёт)
function freezeScene(s, ms) {
  if (ms <= 0 || s.sys.isPaused()) return Promise.resolve();
  const game = s.game, t0 = game.loop.time;
  s.scene.pause();
  return new Promise((res) => {
    const step = (time) => {
      if (time - t0 < ms) return;
      game.events.off('step', step);
      if (s.sys.isPaused()) s.scene.resume();
      res();
    };
    game.events.on('step', step);
  });
}

// Удар большой звезды: тёплая вспышка honey (ADD, низкая альфа), лёгкий тёплый тон всего экрана (не белый),
// две плоские волны по земле, звёздочки. Свои картинки, а не fx.* — не зависят от потолка частиц.
function starImpact(s, at, groundY, c, mantle) {
  const I = c.impact, L = s.layout, ADD = Phaser.BlendModes.ADD, flat = CONFIG.layout.zones.areaFlat;
  const honey = CONFIG.colors.fam.honey, rose = CONFIG.colors.fam.rosewood;
  const fade = (o, cfg) => s.tweens.add({ targets: o, ease: 'Sine.Out', ...cfg, onComplete: () => o.destroy() });
  const flash = s.add.image(at.x, at.y, 'fx_glow').setTint(honey.m).setBlendMode(ADD).setDepth(6500).setAlpha(I.flashAlpha).setScale((I.flashSize * 0.4) / 64);
  fade(flash, { scale: I.flashSize / 64, alpha: 0, duration: 560 });
  const tone = s.add.rectangle(L.W / 2, L.scene.top + L.scene.h / 2, L.W, L.scene.h, honey.m, 1).setBlendMode(ADD).setDepth(6490).setAlpha(I.screenAlpha);
  fade(tone, { alpha: 0, duration: I.screenMs, ease: 'Sine.In' });
  [[mantle ? rose.l : honey.m, 1, 0], [honey.l, 0.78, 110]].forEach(([tint, k, delay]) => {
    const r = s.add.image(at.x, groundY, 'fx_ring').setTint(tint).setBlendMode(ADD).setDepth(5000 + groundY).setAlpha(I.waveAlpha);
    const sc = (L.W * I.wave * k) / r.width;
    r.setScale(sc * 0.15, sc * 0.15 * flat);
    fade(r, { scaleX: sc, scaleY: sc * flat, alpha: 0, duration: I.waveMs, delay, ease: 'Cubic.Out' });
  });
  fx.stars(s, at.x, at.y, c.sparkles * 2, { tint: honey.l, size: 30, dist: [40, 110] });
  stardust(s, at, groundY, c.after, mantle);
}

// Звёздная пыль после удара: взлетает и медленно оседает к земле, покачиваясь, гаснет и уничтожается.
function stardust(s, at, groundY, A, mantle) {
  const ADD = Phaser.BlendModes.ADD, honey = CONFIG.colors.fam.honey, rose = CONFIG.colors.fam.rosewood;
  for (let i = 0; i < A.dust; i++) {
    const x0 = at.x + Phaser.Math.Between(-A.spread / 2, A.spread / 2), y0 = at.y + Phaser.Math.Between(-20, 30);
    const star = i % 3 === 0;
    const o = s.add.image(x0, y0, star ? 'fx_star' : 'fx_glow').setBlendMode(ADD).setDepth(6300)
      .setTint(mantle && i % 2 ? rose.l : honey.l).setAlpha(0.9).setScale((star ? Phaser.Math.Between(12, 18) : Phaser.Math.Between(8, 14)) / 64);
    const top = y0 - Phaser.Math.Between(...A.rise), ms = Phaser.Math.Between(...A.dustMs), sway = Phaser.Math.Between(-24, 24);
    const p = { t: 0 };
    s.tweens.add({
      targets: p, t: 1, duration: ms, ease: 'Linear',
      onUpdate: () => {
        const t = p.t, up = Math.min(1, t / 0.25), ease = 1 - (1 - up) * (1 - up);
        // Вверх за первую четверть, дальше медленное оседание к земле с покачиванием
        const y = t < 0.25 ? y0 + (top - y0) * ease : top + (groundY - 10 - top) * Math.pow((t - 0.25) / 0.75, 1.6) * 0.8;
        o.setPosition(x0 + Math.sin(t * Math.PI * 2) * sway * t, y).setAlpha(0.9 * (1 - Math.pow(t, 2))).setRotation(t * 3);
      },
      onComplete: () => o.destroy(),
    });
  }
}

// Портал в sky: мягкое золотое свечение, кольцо и большая руна-звезда, которая медленно крутится.
// close(ms) — расширяется и гаснет, всё уничтожается.
function openPortal(s, x, y, P, mantle) {
  const ADD = Phaser.BlendModes.ADD, honey = CONFIG.colors.fam.honey, rose = CONFIG.colors.fam.rosewood;
  const make = (key, size, tint, alpha, add = true) => {
    const o = s.add.image(x, y, key).setTint(tint).setDepth(6100).setAlpha(0);
    if (add) o.setBlendMode(ADD);
    const k = size / o.width;
    o.setScale(k * 0.2);
    s.tweens.add({ targets: o, alpha, scale: k, duration: P.openMs, ease: 'Back.Out' });
    return o;
  };
  const parts = [
    // Диск — обычным смешением (тёплый, а не белый на светлом небе), кольца и руна — ADD
    make('fx_glow', P.size * 1.7, mantle ? rose.d : honey.d, P.alpha * 0.55, false),
    make('fx_ring', P.size, honey.m, P.alpha),
    make('fx_ring', P.size * 0.7, mantle ? rose.m : honey.m, P.alpha * 0.8),
    make('fx_star', P.size * 0.95, honey.m, P.alpha * 0.6),
    make('fx_glow', P.size * 0.36, honey.m, P.alpha * 0.8),
  ];
  const spin = s.tweens.add({ targets: parts[3], rotation: Math.PI * 2, duration: P.spinMs, repeat: -1, ease: 'Linear' });
  const pulse = s.tweens.add({ targets: parts[4], alpha: P.alpha * 0.6, duration: 320, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
  return {
    close(ms) {
      pulse.remove();
      s.tweens.add({
        targets: parts, alpha: 0, scale: '*=1.3', duration: ms, ease: 'Sine.In',
        onComplete: () => { spin.remove(); parts.forEach((o) => o.destroy()); },
      });
    },
  };
}

// Магический круг на земле под юнитом (над затемнением, под самим юнитом): мягкий диск, два плоских кольца,
// по внешнему бегут точки, по внутреннему — руны-звёздочки в другую сторону. fade(ms) гасит и уничтожает всё.
function magicCircle(u, C, mantle) {
  const s = u.scene, ADD = Phaser.BlendModes.ADD, flat = CONFIG.layout.zones.areaFlat;
  const honey = CONFIG.colors.fam.honey, rose = CONFIG.colors.fam.rosewood;
  const x = u.x, y = u.y, r = C.r * (u.rowScale ?? 1), depth = 5000 + y - 2;
  const img = (key, size, tint, alpha) => {
    const o = s.add.image(x, y, key).setTint(tint).setBlendMode(ADD).setDepth(depth).setAlpha(0);
    o.setScale(size / o.width, (size / o.width) * flat);
    s.tweens.add({ targets: o, alpha, duration: 260, ease: 'Sine.Out' });
    return o;
  };
  const parts = [
    img('fx_glow', r * 2.6, mantle ? rose.m : honey.m, C.discAlpha),
    img('fx_ring', r * 2, honey.l, C.ringAlpha),
    img('fx_ring', r * 1.3, mantle ? rose.l : honey.m, C.ringAlpha * 0.8),
  ];
  const dot = (key, size, tint) => {
    const o = s.add.image(x, y, key).setTint(tint).setBlendMode(ADD).setDepth(depth + 1).setAlpha(0).setScale(size / 64);
    s.tweens.add({ targets: o, alpha: 0.95, duration: 300, ease: 'Sine.Out' });
    return o;
  };
  const dots = Array.from({ length: C.dots }, () => dot('fx_glow', 14, honey.l));
  const runes = Array.from({ length: C.runes }, (_, i) => dot('fx_star', 20, i % 2 && mantle ? rose.l : honey.l));
  parts.push(...dots, ...runes);
  const ph = { a: 0 };
  const place = () => {
    dots.forEach((o, i) => { const t = ph.a + (i / dots.length) * Math.PI * 2; o.setPosition(x + Math.cos(t) * r, y + Math.sin(t) * r * flat); });
    runes.forEach((o, i) => {
      const t = -ph.a * 1.4 + (i / runes.length) * Math.PI * 2;
      o.setPosition(x + Math.cos(t) * r * 0.65, y + Math.sin(t) * r * 0.65 * flat).setRotation(t);
    });
  };
  place();
  const spin = s.tweens.add({ targets: ph, a: Math.PI * 2, duration: C.spinMs, repeat: -1, ease: 'Linear', onUpdate: place });
  return {
    fade(ms) {
      s.tweens.add({
        targets: parts, alpha: 0, duration: ms, ease: 'Sine.In',
        onComplete: () => { spin.remove(); parts.forEach((o) => o.destroy()); },
      });
    },
  };
}

// Искры со всего поля стягиваются к точке tip() (навершие; читается каждый кадр — посох в это время поднимается).
function chargeSparks(u, C, band, tip) {
  const s = u.scene, honey = CONFIG.colors.fam.honey, W = s.layout.W;
  for (let i = 0; i < C.sparks; i++) {
    const a = (i / C.sparks) * Math.PI * 2 + Math.random() * 0.4;
    const t0 = tip();
    const fx0 = Phaser.Math.Clamp(t0.x + Math.cos(a) * W * 0.6, 10, W - 10);
    const fy0 = Phaser.Math.Clamp(t0.y + Math.sin(a) * band.h * 0.4, band.top + 10, band.bottom - 10);
    const img = fx.puff(s, 'fx_star', fx0, fy0, { size: C.sparkSize * Phaser.Math.FloatBetween(0.7, 1.2), tint: i % 3 ? honey.l : honey.m, alpha: 0, depth: 6002, rotation: a }, {
      alpha: 0.95, rotation: a + 2, duration: Phaser.Math.Between(...C.sparkMs), delay: Phaser.Math.Between(0, 140), ease: 'Cubic.In',
      onUpdate: (tw) => {
        if (!img?.active) return;
        const k = tw.progress * tw.progress, t = tip();
        img.setPosition(fx0 + (t.x - fx0) * k, fy0 + (t.y - fy0) * k).setScale((C.sparkSize * (1 - 0.6 * k)) / 64);
      },
    });
  }
}

// Звезда-искра с хвостом летит по прямой из from в to с ускорением; с мантией вокруг вьются перья по спирали.
function fallingStar(s, from, to, c, { mantle, gold, big = false }, onArrive) {
  const M = c.mantle, ADD = Phaser.BlendModes.ADD, honey = CONFIG.colors.fam.honey, rose = CONFIG.colors.fam.rosewood;
  const glow = s.add.image(from.x, from.y, 'fx_glow').setTint(gold ? honey.l : honey.m).setBlendMode(ADD).setDepth(6200).setAlpha(0).setScale((c.size * 2.4) / 64);
  const star = s.add.image(from.x, from.y, 'fx_star').setTint(honey.l).setBlendMode(ADD).setDepth(6201).setScale(c.size / 64);
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  // Хвост кометы: растёт с разгоном, гаснет к концу (fx_tail, яркий у головы); у большой — второй, розовый с мантией
  const tails = [honey.m, big ? (mantle ? rose.l : honey.l) : null].filter((x) => x != null).map((tint, k) =>
    s.add.image(from.x, from.y, 'fx_tail').setOrigin(1, 0.5).setTint(tint).setBlendMode(ADD).setDepth(6199 - k)
      .setRotation(Math.atan2(uy, ux)).setAlpha(k ? 0.5 : 0.75).setScale(0.01, (c.size * (k ? 0.5 : 0.8)) / 32));
  const feathers = mantle ? Array.from({ length: M.feathers }, (_, k) => s.add.image(from.x, from.y, 'fx_feather')
    .setTint(k % 2 ? rose.l : honey.l).setDepth(6199).setScale(M.featherSize / 64)) : [];
  const st = { t: 0 };
  let frame = 0, trail = 0;
  s.tweens.add({
    targets: st, t: 1, duration: c.fallMs, ease: 'Quad.In',
    onUpdate: () => {
      const t = st.t, x = from.x + dx * t, y = from.y + dy * t;
      // Из портала звезда проявляется (иначе свечения только что вылетевших складываются в белое пятно)
      const k = Math.min(1, t * 5);
      star.setPosition(x, y).setRotation(t * 5).setScale((c.size * (0.4 + 0.6 * k)) / 64);
      glow.setPosition(x, y).setAlpha(0.8 * k);
      const tl = Math.min(len * t, c.size * (c.tail ?? 2) * (0.4 + t));
      tails.forEach((o, k) => o.setPosition(x, y).setScale(tl / 128 * (k ? 0.8 : 1), o.scaleY));
      feathers.forEach((f, k) => {
        const ph = t * M.turns * Math.PI * 2 + k * Math.PI, r = M.radius * (1 - t * 0.4);
        f.setPosition(x - ux * 18 - uy * Math.cos(ph) * r + ux * Math.sin(ph) * r * 0.35, y - uy * 18 + ux * Math.cos(ph) * r + uy * Math.sin(ph) * r * 0.35)
          .setRotation(Math.atan2(uy, ux) + Math.PI / 2 + Math.sin(ph) * 0.6);
      });
      if (trail < c.trail && frame++ % 3 === 0) {
        trail++;
        fx.puff(s, 'fx_glow', x, y, { size: c.size * 0.8, tint: honey.m, alpha: 0.6, depth: 6198 }, { scale: 0.01, alpha: 0, duration: 420 });
        if (trail % 3 === 0) fx.puff(s, 'fx_star', x, y, { size: c.size * 0.4, tint: honey.l, alpha: 0.9, depth: 6198 }, { y: y - 6, scale: 0.01, alpha: 0, duration: 420 });
      }
    },
    onComplete: () => {
      star.destroy(); glow.destroy();
      // Хвост догорает за звездой
      s.tweens.add({ targets: tails, alpha: 0, scaleX: 0.01, duration: 220, ease: 'Sine.In', onComplete: () => tails.forEach((o) => o.destroy()) });
      // Перья после удара разлетаются и плавно опадают
      feathers.forEach((f) => s.tweens.add({
        targets: f, x: f.x + Phaser.Math.Between(-50, 50), y: f.y + Phaser.Math.Between(10, 50), rotation: f.rotation + Phaser.Math.FloatBetween(-2, 2),
        alpha: 0, duration: Phaser.Math.Between(700, 1000), ease: 'Sine.Out', onComplete: () => f.destroy(),
      }));
      onArrive?.();
    },
  });
}
