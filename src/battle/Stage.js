import { CONFIG } from '../config.js';
import { groundFor } from './layout.js';
import { BgStrip } from './BgStrip.js';
import { ensureTextures } from './textures.js';
import { particleShape } from './anim.js';

// Декорации экрана и сцена-диорама:
//   0) дальний слой ×0.3 — туман и лучи света (кодом);
//   1) основной ×1.0 — картинка фона (BgStrip, бесконечный скролл);
//   2) передний ×1.6 — тёмные размытые кусты по низу сцены (кодом).
// Атмосфера: пыльца/светлячки, виньетка, затемнение низа, листья на марше.
// Глубины: фон −20000…−19000, персонажи ≈ y, передний слой 3400–3600, искры 5000, HUD/панель 8000+.
const D = { bg: -20000, far: -19500, darken: -19000, pollen: 3400, front: 3500, vignette: 3600, fog: 3700 };

export class Stage {
  constructor(scene, layout, bgId = CONFIG.stage.background) {
    this.scene = scene;
    ensureTextures(scene);
    this.bgId = bgId;
    this.scrollX = 0;
    this.time = 0;
    this.marching = false;
    this.transition = null; // { from, to, t }

    this.main = new BgStrip(scene, bgId, D.bg);
    this.next = null;
    this.darken = scene.add.graphics().setDepth(D.darken);
    this.vignette = scene.add.image(0, 0, 'fx_vignette').setOrigin(0, 0).setDepth(D.vignette);
    this.hudBand = scene.add.graphics().setDepth(8000);
    this.panel = scene.add.graphics().setDepth(8000);
    this.buildFar();
    this.buildFront();
    this.buildPollen();
    this.leafAcc = 0;
    this.relayout(layout);
  }

  // ---------- Слои ----------
  buildFar() {
    const P = CONFIG.parallax;
    const rnd = new Phaser.Math.RandomDataGenerator(['far']);
    this.fogs = Array.from({ length: P.fog.count }, (_, i) => ({
      img: this.scene.add.image(0, 0, 'fx_fog').setDepth(D.far).setBlendMode(Phaser.BlendModes.SCREEN),
      u: i / P.fog.count + rnd.realInRange(-0.05, 0.05),
      yf: rnd.realInRange(P.fog.yFrac[0], P.fog.yFrac[1]),
      s: rnd.realInRange(P.fog.scale[0], P.fog.scale[1]),
      drift: rnd.realInRange(0.5, 1.5),
    }));
    this.rays = Array.from({ length: P.rays.count }, (_, i) => ({
      img: this.scene.add.image(0, 0, 'fx_ray').setOrigin(0.5, 0).setDepth(D.far + 1).setBlendMode(Phaser.BlendModes.SCREEN),
      u: (i + 0.3) / P.rays.count,
      ph: rnd.realInRange(0, Math.PI * 2),
      w: rnd.realInRange(0.8, 1.6),
    }));
  }

  buildFront() {
    const P = CONFIG.parallax.frontBushes;
    this.bushes = [0, 1, 2].map(() => this.scene.add.image(0, 0, 'fx_bushes').setOrigin(0, 1).setDepth(D.front).setTint(P.color).setAlpha(P.alpha));
  }

  buildPollen() {
    const P = CONFIG.parallax.pollen;
    this.pollen = Array.from({ length: P.count }, () => ({
      dot: this.scene.add.image(0, 0, 'fx_glow').setScale((Phaser.Math.FloatBetween(P.radius[0], P.radius[1]) * 4) / 64)
        .setTint(P.color).setAlpha(0).setDepth(D.pollen).setBlendMode(Phaser.BlendModes.ADD),
      u: Math.random(), v: Math.random(), ph: Math.random() * Math.PI * 2, sp: Phaser.Math.FloatBetween(0.6, 1.4),
    }));
  }

  // ---------- Земля ----------
  get ground() {
    const g = groundFor(this.layout, this.bgId);
    if (!this.transition) return g;
    const a = groundFor(this.layout, this.transition.from), b = groundFor(this.layout, this.transition.to);
    const t = this.transition.t, L = Phaser.Math.Linear;
    return { top: L(a.top, b.top, t), bottom: L(a.bottom, b.bottom, t) };
  }

  get transitioning() { return !!this.transition; }

  // ---------- Марш: основной слой разгоняется и тормозит ----------
  march(ms = CONFIG.run.marchMs, dist = CONFIG.run.marchDistance) {
    this.marching = true;
    return new Promise((res) => this.scene.tweens.add({
      targets: this, scrollX: this.scrollX + dist, duration: ms, ease: 'Sine.InOut',
      onComplete: () => { this.marching = false; res(); },
    }));
  }

  // ---------- Смена фона: новый поверх старого + полоса тумана через середину ----------
  changeBackground(bgId, ms = CONFIG.stage.changeMs) {
    if (bgId === this.bgId || this.transition) return Promise.resolve();
    const s = this.scene, L = this.layout, band = L.scene;
    this.next = new BgStrip(s, bgId, D.bg + 100);
    this.next.layout(band, L.W, L);
    this.next.setAlpha(0);
    this.next.update(this.scrollX);
    this.transition = { from: this.bgId, to: bgId, t: 0 };

    const F = CONFIG.stage.fogBand;
    const fog = s.add.image(L.W * 1.3, band.top + band.h * 0.5, 'fx_fogband')
      .setDisplaySize(L.W * F.widthFrac, band.h).setDepth(D.fog).setAlpha(0);
    s.tweens.add({ targets: fog, x: -L.W * 0.3, duration: ms * 1.3, ease: 'Sine.InOut', onComplete: () => fog.destroy() });
    s.tweens.add({ targets: fog, alpha: F.alpha, duration: ms * 0.65, yoyo: true, ease: 'Sine.InOut' });

    return new Promise((res) => s.tweens.add({
      targets: this.transition, t: 1, duration: ms, ease: 'Sine.InOut',
      onUpdate: () => this.next.setAlpha(this.transition.t),
      onComplete: () => {
        this.main.destroy();
        this.main = this.next;
        this.next = null;
        this.bgId = bgId;
        this.transition = null;
        res();
      },
    }));
  }

  // Мгновенно (без анимации) — для ?lab и старта.
  setBackground(bgId) {
    if (this.transition) return;
    this.main.destroy();
    this.main = new BgStrip(this.scene, bgId, D.bg);
    this.bgId = bgId;
    this.relayout(this.layout);
  }

  // ---------- Кадр ----------
  update(dt) {
    this.time += dt;
    this.main.update(this.scrollX);
    this.next?.update(this.scrollX);
    this.updateFar();
    this.updateFront();
    this.updatePollen(dt);
    if (this.marching) this.spawnLeaves(dt);
  }

  updateFar() {
    const P = CONFIG.parallax, band = this.layout.scene, W = this.layout.W;
    const far = this.scrollX * P.far;
    const span = W * 1.6;
    for (const f of this.fogs) {
      const x = Phaser.Math.Wrap(f.u * span - far - (this.time / 1000) * P.fog.driftPxS * f.drift, -W * 0.3, span - W * 0.3);
      f.img.setPosition(x, band.top + band.h * f.yf).setScale(f.s).setAlpha(P.fog.alpha);
    }
    for (const r of this.rays) {
      const x = Phaser.Math.Wrap(r.u * span - far, -W * 0.3, span - W * 0.3);
      const pulse = 0.55 + 0.45 * Math.sin((this.time / P.rays.pulseMs) * Math.PI * 2 + r.ph);
      r.img.setPosition(x, band.top - 10).setRotation(-P.rays.angleDeg * Math.PI / 180)
        .setDisplaySize(64 * r.w, band.h * P.rays.lengthFrac).setAlpha(P.rays.alpha * pulse);
    }
  }

  updateFront() {
    const P = CONFIG.parallax, band = this.layout.scene;
    const h = band.h * P.frontBushes.heightFrac;
    const k = h / 160;
    const w = 1024 * k;
    const off = Phaser.Math.Wrap(this.scrollX * P.front, 0, w);
    this.bushes.forEach((b, i) => b.setScale(k).setPosition(i * w - off, band.bottom + band.h * P.frontBushes.offsetFrac));
  }

  updatePollen(dt) {
    const P = CONFIG.parallax.pollen, band = this.layout.scene, W = this.layout.W;
    const t = this.time / 1000;
    for (const p of this.pollen) {
      const x = Phaser.Math.Wrap(p.u * W + Math.sin(t * 0.4 * p.sp + p.ph) * 18 - this.scrollX * CONFIG.parallax.main * 0.8 + t * P.driftPxS * p.sp, -10, W + 10);
      const y = band.top + band.h * (0.12 + 0.72 * p.v) + Math.sin(t * 0.7 * p.sp + p.ph * 2) * 14;
      const tw = 0.5 + 0.5 * Math.sin((this.time / P.twinkleMs) * Math.PI * 2 * p.sp + p.ph);
      p.dot.setPosition(x, y).setAlpha(Phaser.Math.Linear(P.alpha[0], P.alpha[1], tw));
    }
  }

  // Листья с переднего слоя во время марша (сдувает назад)
  spawnLeaves(dt) {
    const P = CONFIG.parallax.leaves, band = this.layout.scene, W = this.layout.W;
    this.leafAcc += (dt / 1000) * P.perSecond;
    while (this.leafAcc >= 1) {
      this.leafAcc -= 1;
      const x = Phaser.Math.Between(W * 0.2, W * 1.05);
      const y = band.bottom - Phaser.Math.Between(10, band.h * 0.12);
      const ms = Phaser.Math.Between(P.flightMs[0], P.flightMs[1]);
      particleShape(this.scene, () => this.scene.add.image(x, y, 'fx_leaf').setScale(20 / 48)
        .setTint(Phaser.Utils.Array.GetRandom(P.colors)).setAlpha(0.95).setDepth(D.front + 1).setRotation(Math.random() * 3), {
        x: x - Phaser.Math.Between(260, 520), y: y - Phaser.Math.Between(80, band.h * 0.45),
        rotation: `+=${Phaser.Math.FloatBetween(4, 9)}`, alpha: 0, duration: ms, ease: 'Sine.Out',
      });
    }
  }

  // ---------- Раскладка ----------
  relayout(layout) {
    this.layout = layout;
    const { W, H } = layout;
    const s = layout.scene;
    const col = CONFIG.colors;
    this.main.layout(s, W, layout);
    this.next?.layout(s, W, layout);
    this.vignette.setPosition(0, s.top).setDisplaySize(W, s.h).setAlpha(CONFIG.parallax.vignette.alpha);

    // Затемнение низа сцены полосами (одинаково в Canvas и WebGL).
    const d = CONFIG.layout.sceneDarken;
    const g = this.darken.clear();
    const top = s.top + s.h * d.from, bands = 20;
    for (let i = 0; i < bands; i++) {
      const y = top + ((s.bottom - top) * i) / bands;
      g.fillStyle(col.shadow, (d.alpha * (i + 1)) / bands);
      g.fillRect(0, y, W, (s.bottom - top) / bands + 1);
    }

    // Полоса HUD сверху: дерево UI, золотая кромка и мягкая тень в сцену (как у нижней панели).
    const hb = this.hudBand.clear();
    hb.fillStyle(col.hudBand, 1).fillRect(0, 0, W, s.top);
    hb.fillStyle(col.woodDark, 1).fillRect(0, s.top - 12, W, 12);
    hb.fillStyle(col.gold, 0.55).fillRect(0, s.top - 2, W, 2);
    for (let i = 0; i < 10; i++) {
      hb.fillStyle(col.shadow, 0.35 * (1 - i / 10));
      hb.fillRect(0, s.top + i * 3, W, 3);
    }

    // Панель карточек снизу: градиент panelTop → ink (темнее HUD — «инфо сверху, действие снизу»),
    // золотая кромка сверху.
    const p = this.panel.clear();
    const ph = H - s.bottom, n = 24;
    const c0 = Phaser.Display.Color.ValueToColor(col.panelTop), c1 = Phaser.Display.Color.ValueToColor(col.ink);
    for (let i = 0; i < n; i++) {
      const c = Phaser.Display.Color.Interpolate.ColorWithColor(c0, c1, n - 1, i);
      p.fillStyle(Phaser.Display.Color.GetColor(c.r, c.g, c.b), 1).fillRect(0, s.bottom + (ph * i) / n, W, ph / n + 1);
    }
    p.fillStyle(col.ink, 0.5).fillRect(0, s.bottom, W, 6);
    p.fillStyle(col.fam.honey.m, 0.85).fillRect(0, s.bottom, W, 3);
    this.update(0);
  }
}
