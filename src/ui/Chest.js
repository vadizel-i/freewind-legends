import { CONFIG } from '../config.js';
import * as sfx from '../audio/sfx.js';
import { opaqueBox } from '../battle/formation.js';
import * as fx from '../battle/fx.js';

// Сундук (config.chests, числа анимации — config.anim.chestOpen).
// Закрытый и открытый — разные кадры с разной обрезкой: каждый выравнивается по центру нижнего края
// непрозрачной части, открытый масштабируется на openScale. Открытие: тряска → присед → вспышка света,
// под вспышкой подмена закрытый → открытый, луч и искры, оседание. Нет закрытого кадра — сундук
// появляется сразу открытым под вспышкой.
export class Chest {
  // x, y — точка опоры (низ сундука) в мире; height — высота закрытого кадра, px
  constructor(scene, rarity, x, y, height, depth = 8000) {
    this.scene = scene;
    this.rarity = rarity;
    this.def = CONFIG.chests[rarity];
    this.height = height;
    this.depth = depth;
    this.pose = { oy: 0, sx: 1, sy: 1, rot: 0 };
    this.root = scene.add.container(x, y).setDepth(depth);
    this.shadow = scene.add.ellipse(0, 0, 10, 10, CONFIG.colors.shadow, 0.4);
    this.img = scene.add.image(0, 0, this.def.open);
    this.root.add([this.shadow, this.img]);
    this.setFrame(this.hasClosed ? 'closed' : 'open');
    if (!this.hasClosed) this.root.setAlpha(0);   // покажется под вспышкой в open()
    scene.events.on('update', this.sync, this);
    this.sync();
  }

  get hasClosed() { return !!(this.def.closed && this.scene.textures.exists(this.def.closed)); }
  get x() { return this.root.x; }
  get y() { return this.root.y; }

  // Кадр closed | open: опора — центр нижнего края непрозрачной части
  setFrame(which) {
    const key = which === 'closed' ? this.def.closed : this.def.open;
    const box = opaqueBox(this.scene, key);
    this.frame = which;
    this.img.setTexture(key).setOrigin((box.x0 + box.x1) / 2 / box.texW, box.y1 / box.texH);
    // Базовый масштаб — от высоты текстуры (все кадры ~512 px), открытый дополнительно × openScale
    this.frameScale = (this.height / box.texH) * (which === 'open' ? this.def.openScale : 1);
    this.shadowW = box.w * this.frameScale * 0.85;
  }

  sync() {
    if (!this.root.active) return;
    const p = this.pose;
    if (this.frame === 'open') this.setFrame('open');   // openScale могут крутить ползунком в ?lab
    this.img.setPosition(0, p.oy).setScale(this.frameScale * p.sx, this.frameScale * p.sy).setRotation(p.rot);
    const lift = Phaser.Math.Clamp(-p.oy / 80, 0, 1);
    this.shadow.setSize(this.shadowW, this.shadowW * 0.22).setScale(1 - lift * 0.4).setAlpha(0.4 * (1 - lift * 0.6));
  }

  tw(cfg) {
    return new Promise((res) => this.scene.tweens.add({ targets: this.pose, ease: 'Sine.InOut', ...cfg, onComplete: res, onStop: res }));
  }

  // Падение сверху с приземлением (закрытый кадр)
  async appear() {
    const c = CONFIG.anim.chestOpen;
    if (!this.hasClosed) return;
    this.pose.oy = -c.dropHeight;
    this.root.setAlpha(0);
    this.scene.tweens.add({ targets: this.root, alpha: 1, duration: c.dropMs * 0.5 });
    await this.tw({ oy: 0, duration: c.dropMs, ease: 'Quad.In' });
    sfx.play('chest_drop');
    await this.tw({ sy: 1 - c.land, sx: 1 + c.land * 0.8, duration: 70, ease: 'Quad.Out' });
    await this.tw({ sy: 1, sx: 1, duration: c.settleMs, ease: 'Back.Out' });
  }

  // Один толчок тряски силой k (0..1+): наклон ±shakeDeg·k с подскоком hop·k; i — чётность наклона
  async shakeOnce(k, i = 0, sound = true) {
    const c = CONFIG.anim.chestOpen;
    if (sound) sfx.play('chest_shake', { volume: Math.min(1, 0.5 + 0.5 * k) });
    await this.tw({ rot: (i % 2 ? -1 : 1) * c.shakeDeg * k * (Math.PI / 180), oy: -c.hop * k, duration: c.shakeMs / 2, ease: 'Sine.Out' });
    await this.tw({ rot: 0, oy: 0, duration: c.shakeMs / 2, ease: 'Sine.In' });
  }

  // shaken — тряску уже сделали тапами (ResultScene), сразу присед и вспышка
  async open({ shaken = false } = {}) {
    const c = CONFIG.anim.chestOpen, s = this.scene, P = this.def.power ?? 1;
    const fam = CONFIG.colors.fam[this.def.fam] ?? CONFIG.colors.fam.honey;
    const cx = this.x, cy = this.y - this.height * 0.45;
    if (this.hasClosed && this.frame === 'closed') {
      // Тряска нарастает: наклоны ±shakeDeg с подскоком
      const n = shaken ? 0 : Math.round(c.shakes * P);
      for (let i = 0; i < n; i++) await this.shakeOnce(0.5 + 0.5 * ((i + 1) / n), i);
      await this.tw({ sy: 1 - c.crouch, sx: 1 + c.crouch * 0.7, duration: c.crouchMs, ease: 'Quad.Out' });
    }
    // Вспышка: мягкий свет (ADD) + непрозрачная подложка того же цвета, под ней подмена кадра
    const size = this.height * c.flashSize * Math.sqrt(P);
    const cover = s.add.image(cx, cy, 'fx_glow').setTint(fam.l).setDepth(this.depth + 1).setAlpha(0);
    const glow = fx.glow(s, cx, cy, { size, tint: fam.l, alpha: 0, depth: this.depth + 2 });
    const gk = glow.scaleX;
    cover.setScale(gk * 0.3);
    glow.setScale(gk * 0.3);
    await new Promise((res) => s.tweens.add({
      targets: [glow, cover], scale: gk, alpha: c.flashAlpha, duration: c.flashMs, ease: 'Quad.Out', onComplete: res,
    }));
    this.setFrame('open');
    this.root.setAlpha(1);
    sfx.play('chest_open');
    Object.assign(this.pose, { rot: 0, oy: 0, sy: 1 + c.stretch, sx: 1 - c.stretch * 0.6 });
    this.sync();
    s.tweens.add({ targets: [glow, cover], alpha: 0, scale: gk * 1.4, duration: c.flashMs * 2.2, ease: 'Sine.Out', onComplete: () => { glow.destroy(); cover.destroy(); } });
    fx.ring(s, cx, cy, { size: size * 1.1, tint: fam.m, ms: c.flashMs * 2, depth: this.depth + 2 });
    fx.stars(s, cx, cy - this.height * 0.1, Math.round(c.sparkles * P), { tint: fam.l, size: 26, dist: [40, 40 + this.height * 0.6], depth: this.depth + 3 });
    this.beam(c, fam, P);
    await this.tw({ sy: 1, sx: 1, duration: c.settleMs, ease: 'Back.Out' });
  }

  // Мягкий луч света из сундука вверх (ADD), сила от редкости
  beam(c, fam, P) {
    const s = this.scene;
    // fx_ray ярче сверху: разворот на 180° вокруг верхнего края — яркий конец у сундука, луч уходит вверх
    const ray = s.add.image(this.x, this.y - this.height * 0.55, 'fx_ray').setOrigin(0.5, 0).setRotation(Math.PI)
      .setTint(fam.l).setBlendMode(Phaser.BlendModes.ADD).setDepth(this.depth - 1).setAlpha(0);
    ray.setScale((this.height * 0.9) / ray.width, (this.height * c.beamLength) / ray.height);
    s.tweens.add({
      targets: ray, alpha: Math.min(1, c.beamAlpha * P), duration: c.flashMs, ease: 'Sine.Out', yoyo: true, hold: c.beamHoldMs * P,
      onComplete: () => ray.destroy(),
    });
  }

  destroy() {
    this.scene.events.off('update', this.sync, this);
    this.scene.tweens.killTweensOf(this.pose);
    this.root.destroy();
  }
}
