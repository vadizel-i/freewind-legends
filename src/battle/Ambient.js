import { CONFIG } from '../config.js';

// Живые эффекты на слое фона (config.stage.ambient[bgId]): дым, мерцание огней, бабочки, светлячки, пыльца.
// Координаты — доли текстуры фона (u по ширине, v по высоте). Эффект привязан к копии фона (BgStrip.imgs[k]):
// едет вместе с ней на марше, на зеркальной копии зеркалится. Состояния нет — всё считается от времени,
// поэтому нет накопления ошибок и на паузе ничего не «улетает». Изображения живут в пуле слотов по номеру копии.
const ADD = Phaser.BlendModes.ADD;
const cl = (v, a, b) => Math.min(b, Math.max(a, v));
const sm = (x) => x * x * (3 - 2 * x);
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

export class Ambient {
  constructor(scene, strip) {
    this.scene = scene;
    this.strip = strip;
    this.cfg = CONFIG.stage.ambient;
    this.def = this.cfg?.enabled ? this.cfg[strip.bgId] : null;
    if (this.def && this.def.enabled === false) this.def = null;
    this.slots = new Map();   // idx копии → слот
    this.free = [];
  }

  makeSlot() {
    const s = this.scene, D = this.def, d = this.strip.depth + 0.5;
    const img = (key, add) => { const o = s.add.image(0, 0, key).setDepth(d).setVisible(false); if (add) o.setBlendMode(ADD); return o; };
    const slot = { all: [], smoke: [], pulses: [], flies: [], wings: [], pollen: [], sway: null };
    const add = (list, o) => { list.push(o); slot.all.push(o); return o; };
    if (D.smoke) for (let i = 0; i < D.smoke.count; i++) add(slot.smoke, img('fx_glow', false)).setTint(D.smoke.color);
    for (const p of D.pulses || []) add(slot.pulses, img('fx_glow', true)).setTint(p.color);
    if (D.fireflies) for (let i = 0; i < D.fireflies.count; i++) add(slot.flies, img('fx_glow', true)).setTint(D.fireflies.color);
    if (D.pollen) for (let i = 0; i < D.pollen.count; i++) add(slot.pollen, img('fx_glow', true)).setTint(D.pollen.color);
    if (D.butterflies) {
      for (let i = 0; i < D.butterflies.count; i++) {
        const L = add([], img('fx_wing', false)).setOrigin(1, 0.5).setTint(D.butterflies.color);
        const R = add([], img('fx_wing', false)).setOrigin(0, 0.5).setTint(D.butterflies.color);
        const B = add([], img('fx_glow', false)).setTint(D.butterflies.bodyColor);
        slot.wings.push({ L, R, B });
      }
    }
    if (D.sway) slot.sway = add([], img('fx_glow', true)).setTint(D.sway.color);
    return slot;
  }

  setDepth(depth) {
    const d = depth + 0.5;
    for (const sl of this.slots.values()) sl.all.forEach((o) => o.setDepth(d));
    for (const sl of this.free) sl.all.forEach((o) => o.setDepth(d));
  }

  update() {
    const D = this.def, st = this.strip;
    if (!D || !st.band) return;
    const seen = new Set();
    for (let k = 0; k < st.imgs.length; k++) {
      const im = st.imgs[k];
      if (!im.visible) continue;
      const idx = st.idxs[k];
      seen.add(idx);
      let sl = this.slots.get(idx);
      if (!sl) {
        sl = this.free.pop() || this.makeSlot();
        sl.all.forEach((o) => o.setDepth(st.depth + 0.5));
        this.slots.set(idx, sl);
      }
      this.draw(sl, im.x, st.y0, im.flipX, idx);
    }
    for (const [idx, sl] of this.slots) {
      if (seen.has(idx)) continue;
      sl.all.forEach((o) => o.setVisible(false));
      this.slots.delete(idx);
      this.free.push(sl);
    }
  }

  draw(sl, x0, y0, flip, idx) {
    const D = this.def, st = this.strip, W = st.w, H = st.texH * st.scale, sc = st.scale, A = st.alpha;
    const t = this.scene.time.now / 1000 + idx * 37.3; // разные копии — разные фазы
    const X = (u) => x0 + (flip ? 1 - u : u) * W;
    const Y = (v) => y0 + v * H;
    const px = (size) => size * st.texH * sc; // доля высоты текстуры → пиксели экрана
    const dir = flip ? -1 : 1;

    // Дым из трубы: клубы по кругу фаз, поднимаются, расширяются, сносятся и гаснут
    const S = D.smoke;
    sl.smoke.forEach((o, i) => {
      const p = ((t / S.lifeS) + i / S.count) % 1;
      const fade = sm(cl(p / 0.18, 0, 1)) * Math.pow(1 - p, 1.4);
      o.setVisible(true)
        .setPosition(X(S.at[0]) + dir * (p * S.drift + Math.sin(t * 0.7 + i * 2) * S.wobble * p) * W, Y(S.at[1] - p * S.rise))
        .setScale(px(Phaser.Math.Linear(S.size[0], S.size[1], p)) / 64)
        .setAlpha(S.alpha * fade * A);
    });

    // Пульсация светящихся мест: медленная синусоида + слабое мерцание (flicker)
    (D.pulses || []).forEach((P, i) => {
      const ph = P.at[0] * 17 + P.at[1] * 31;
      let k = 0.5 + 0.5 * Math.sin((t / P.periodS) * Math.PI * 2 + ph);
      if (P.flicker) k = cl(k + P.flicker * (Math.sin(t * 5.3 + ph) * 0.6 + Math.sin(t * 8.9 + ph * 2) * 0.4), 0, 1);
      sl.pulses[i].setVisible(true).setPosition(X(P.at[0]), Y(P.at[1]))
        .setScale(px(P.r) * 2 / 64).setAlpha(Phaser.Math.Linear(P.alpha[0], P.alpha[1], k) * A);
    });

    // Светлячки: медленный дрейф по эллипсу, мерцание в своей фазе
    const F = D.fireflies;
    sl.flies.forEach((o, i) => {
      const r1 = hash(i + 1), r2 = hash(i + 50), r3 = hash(i + 99);
      const u = (i + 0.5) / F.count + (r1 - 0.5) * 0.05 + Math.sin(t * 0.15 * (0.6 + r2) + r3 * 6) * F.driftU;
      const v = F.y[0] + (F.y[1] - F.y[0]) * r2 + Math.sin(t * 0.2 * (0.6 + r1) + r2 * 6) * F.driftV;
      const tw = Math.pow(0.5 + 0.5 * Math.sin(t * F.twinkle * (0.7 + r3 * 0.6) + r1 * 20), 2);
      o.setVisible(true).setPosition(X(u), Y(cl(v, F.y[0], F.y[1])))
        .setScale(px(F.size * (0.7 + r3 * 0.6)) / 64).setAlpha(F.alpha * (0.15 + 0.85 * tw) * A);
    });

    // Пыльца в лучах: редкая, ползёт вверх и в сторону
    const P = D.pollen;
    sl.pollen.forEach((o, i) => {
      const r1 = hash(i + 7), r2 = hash(i + 70);
      const p = ((t / P.lifeS) * (0.8 + r2 * 0.4) + r1) % 1;
      const u = P.x[0] + (P.x[1] - P.x[0]) * r2 + Math.sin(t * 0.3 + i) * 0.015;
      const v = P.y[1] - (P.y[1] - P.y[0]) * p;
      o.setVisible(true).setPosition(X(u), Y(v))
        .setScale(px(P.size) / 64).setAlpha(P.alpha * Math.sin(Math.PI * p) * A);
    });

    // Бабочки: плавная кривая Лиссажу; время искривлено так, что на минимуме скорости она зависает (пауза)
    const B = D.butterflies;
    sl.wings.forEach((w, i) => {
      const [cu, cv] = B.start[i % B.start.length];
      const r1 = hash(i + 3), r2 = hash(i + 33);
      const th = t * (0.8 + r1 * 0.3) + 1.8 * Math.sin(t * 0.45 * (0.8 + r2 * 0.4) + r1 * 9);
      const u = cu + B.rangeU * Math.sin(th * 0.7 + r2 * 6);
      const v = cl(cv + B.rangeV * Math.sin(th * 1.1 + r1 * 6), B.y[0], B.y[1]);
      const flap = Math.abs(Math.cos(t * B.flapHz * Math.PI * (0.85 + r1 * 0.3) + r2 * 6));
      const sx = 0.22 + 0.78 * flap, s = px(B.size) / 48;
      const X0 = X(u), Y0 = Y(v) + Math.sin(t * 6 + i) * px(B.size) * 0.05;
      w.L.setVisible(true).setPosition(X0, Y0).setScale(s * sx, s).setAlpha(B.alpha * A);
      w.R.setVisible(true).setPosition(X0, Y0).setScale(s * sx, s).setAlpha(B.alpha * A);
      w.B.setVisible(true).setPosition(X0, Y0).setScale(px(B.size) * 0.35 / 64, px(B.size) * 0.9 / 64).setAlpha(0.8 * A);
    });

    // Знамя: бегущий по полотну мягкий отблеск (само нарисованное полотно не гнём)
    if (sl.sway) {
      const Z = D.sway, k = Math.sin(t / Z.periodS * Math.PI * 2);
      sl.sway.setVisible(true).setPosition(X(Z.at[0]) + dir * k * Z.amp * W, Y(Z.at[1]) + Math.sin(t * 0.9) * 0.004 * H)
        .setScale(px(Z.w) / 64, px(Z.h) / 64).setAlpha(Z.alpha * (0.6 + 0.4 * Math.sin(t / Z.periodS * 6.28 * 0.5)) * A);
    }
  }

  destroy() {
    for (const sl of [...this.slots.values(), ...this.free]) sl.all.forEach((o) => o.destroy());
    this.slots.clear();
    this.free.length = 0;
  }
}
