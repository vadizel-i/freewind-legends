import { CONFIG } from '../config.js';
import * as sfx from '../audio/sfx.js';
import { css } from '../battle/textures.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';
let cardUid = 0;

// Статичную векторную графику «запекаем» в текстуру: Graphics в WebGL перестраивается каждый кадр,
// и на телефоне фон трёх карточек с тоном семьи съедал заметную часть кадра.
// draw(g) рисует в координатах с центром (0, 0); w, h — габарит с запасом.
function bake(scene, key, w, h, draw) {
  const g = scene.make.graphics({ x: 0, y: 0 }, false);
  g.translateCanvas(w / 2, h / 2);
  draw(g);
  if (scene.textures.exists(key)) scene.textures.remove(key);
  g.generateTexture(key, Math.ceil(w), Math.ceil(h));
  g.destroy();
  return scene.add.image(0, 0, key);
}

// Общая основа карточки нижней панели: геометрия строится от прямоугольника раскладки.
// Цвет карточки — семья героя (config.colors.fam): тон дерева, рамка, кольцо, плашка имени.
// Золото (honey) = «можно жать»: когда готово, кольцо и рамка становятся мёдом, мягкое свечение, READY сверху.
class CardBase {
  constructor(scene) {
    this.scene = scene;
    this.root = scene.add.container(0, 0).setDepth(9000);
    this.zone = scene.add.zone(0, 0, 10, 10).setInteractive().setDepth(9001);
    this.zone.on('pointerdown', () => this.press());
    this.pulse = null;
    this.uid = cardUid++;
  }

  get fam() { return CONFIG.colors.fam[this.famName]; }

  // rect: { x, y (центр), w, h }
  place(rect) {
    this.rect = rect;
    this.baseX = rect.x;
    this.scene.tweens.killTweensOf(this.root);
    this.pulse = null;
    this.root.removeAll(true);
    this.root.setPosition(rect.x, rect.y).setScale(1);
    this.zone.setPosition(rect.x, rect.y).setSize(rect.w, rect.h);
    this.zone.input.hitArea.setSize(rect.w, rect.h);
    const { w, h } = rect;
    const col = CONFIG.colors, f = this.fam;
    this.ringR = Math.min(w * 0.36, h * 0.3);
    this.cy = -h * 0.09; // центр портрета
    this.corner = Math.min(22, w * 0.12);
    const pad = 12, bw = w + pad * 2, bh = h + pad * 2;
    const bg = bake(this.scene, `card_bg_${this.uid}`, bw, bh, (g) => {
      g.fillStyle(col.ink, 0.45).fillRoundedRect(-w / 2 + 3, -h / 2 + 6, w, h, this.corner);
      g.fillStyle(col.woodDark, 1).fillRoundedRect(-w / 2, -h / 2, w, h, this.corner);
      // Лёгкий тон семьи: радиальный mid от портрета (~33% в центре, к краю в ноль)
      const R = Math.min(w / 2, h / 2 - Math.abs(this.cy)) - 3, steps = 14;
      for (let i = 0; i < steps; i++) g.fillStyle(f.m, 0.33 / steps).fillCircle(0, this.cy, R * (1 - i / steps));
    });
    // Рамка: две запечённые версии (цвет семьи / мёд «готово»), переключаются видимостью
    const frame = (ready) => (g) => g.lineStyle(ready ? 4 : 3, ready ? col.fam.honey.m : f.d, 1)
      .strokeRoundedRect(-w / 2, -h / 2, w, h, this.corner);
    this.frameIdle = bake(this.scene, `card_frame_${this.uid}`, bw, bh, frame(false));
    this.frameReady = bake(this.scene, `card_frameR_${this.uid}`, bw, bh, frame(true));
    this.ringKey = null;
    this.glow = this.scene.add.image(0, this.cy, 'fx_glow').setTint(col.fam.honey.m).setAlpha(0);
    this.glow.setDisplaySize(this.ringR * 3.2, this.ringR * 3.2);
    this.ring = this.scene.add.graphics();
    const rs = Math.round(Math.min(22, w * 0.1));
    this.readyText = this.scene.add.text(0, -h / 2 + rs * 1.05, CONFIG.text.ready, {
      fontFamily: FONT, fontStyle: 'bold', fontSize: `${rs}px`, color: css(col.fam.honey.l),
      stroke: css(col.ink), strokeThickness: 4, resolution: 2,
    }).setOrigin(0.5).setVisible(false);
    this.root.add([bg, this.glow, this.frameIdle, this.frameReady, this.ring, this.readyText]);
    this.build();
    this.readyShown = null;
    this.drawFrame(false);
  }

  drawFrame(ready) {
    this.frameIdle.setVisible(!ready);
    this.frameReady.setVisible(ready);
  }

  // Плашка имени: скруглённый прямоугольник в dark семьи, текст cream bold
  label(str) {
    const { w, h } = this.rect;
    const fs = Math.round(Math.min(26, w * 0.15));
    const pw = w * 0.82, ph = fs * 1.5, y = h / 2 - ph / 2 - Math.max(8, h * 0.05);
    const plate = bake(this.scene, `card_plate_${this.uid}`, pw + 6, ph + 6, (g) => {
      g.fillStyle(this.fam.d, 1).fillRoundedRect(-pw / 2, -ph / 2, pw, ph, ph / 2);
      g.lineStyle(2, CONFIG.colors.cream, 0.18).strokeRoundedRect(-pw / 2, -ph / 2, pw, ph, ph / 2);
    }).setPosition(0, y);
    const text = this.scene.add.text(0, y, str, {
      fontFamily: FONT, fontStyle: 'bold', fontSize: `${fs}px`, color: css(CONFIG.colors.cream), resolution: 2,
    }).setOrigin(0.5);
    return [plate, text];
  }

  // Значок способности (textures.js, badge_<kind>): радиус r, центр (x, y)
  badge(kind, x, y, r) {
    return this.scene.add.image(x, y, `badge_${kind}`).setDisplaySize(r * 2, r * 2);
  }

  // Кольцо перезарядки: дорожка ink, заполнение mid семьи со скруглённым концом; готово — мёд целиком.
  drawRing(p, active) {
    // Перерисовка только при видимом изменении (шаг 1/400 оборота)
    const key = !active ? -1 : p >= 1 ? 'ready' : Math.round(p * 400);
    if (key === this.ringKey) return;
    this.ringKey = key;
    const g = this.ring.clear(), lw = 9, r = this.ringR, cy = this.cy;
    g.lineStyle(lw, CONFIG.colors.ink, 1).strokeCircle(0, cy, r);
    if (!active || p <= 0) return;
    const fill = p >= 1 ? CONFIG.colors.fam.honey.m : this.fam.m;
    if (p >= 1) { g.lineStyle(lw, fill, 1).strokeCircle(0, cy, r); return; }
    const a0 = -Math.PI / 2, a1 = a0 + Math.PI * 2 * p;
    g.lineStyle(lw, fill, 1).beginPath().arc(0, cy, r, a0, a1, false).strokePath();
    g.fillStyle(fill, 1);
    g.fillCircle(Math.cos(a0) * r, cy + Math.sin(a0) * r, lw / 2);
    g.fillCircle(Math.cos(a1) * r, cy + Math.sin(a1) * r, lw / 2);
  }

  wiggle() {
    sfx.play('ui_deny');
    this.scene.tweens.killTweensOf(this.root);
    this.pulse = null;
    this.readyShown = null;
    this.root.setScale(1);
    this.scene.tweens.add({ targets: this.root, x: { from: this.baseX, to: this.baseX + 6 }, duration: 50, yoyo: true, repeat: 1 });
  }

  showReady(r) {
    if (r === this.readyShown) return;
    // Зарядилась (не при первом показе): card_ready, у ульты — ult_charge
    if (r && this.readyShown === false) sfx.play(this.readySfx ?? 'card_ready');
    this.readyShown = r;
    this.pulse?.remove();
    this.pulse = null;
    this.root.setScale(1);
    this.glow.setAlpha(r ? 0.55 : 0);
    this.readyText.setVisible(r);
    this.drawFrame(r);
    if (r) {
      this.pulse = this.scene.tweens.add({
        targets: this.root, scale: 1.04, duration: 520, yoyo: true, repeat: -1, ease: 'Sine.InOut',
      });
    }
  }
}

// Карточка героя: портрет, кольцо перезарядки, значок способности. Тап = способность.
export class HeroCard extends CardBase {
  constructor(scene, unit, onTap) {
    super(scene);
    this.unit = unit;
    this.famName = unit.def.fam;
    this.onTap = onTap;
    this.cdStart = scene.time.now - this.ability.cooldownMs * CONFIG.abilityStartCharge;
  }

  // Способность берётся вживую: у лидера — скилл надетого оружия (Unit.ability)
  get ability() { return this.unit.ability; }

  build() {
    const size = this.ringR * 2 - 22;
    const pk = this.scene.textures.exists(`portrait_${this.unit.tex}`) ? `portrait_${this.unit.tex}` : `portrait_${this.unit.def.texture}`;
    const portrait = this.scene.add.image(0, this.cy, pk).setDisplaySize(size, size);
    this.dim = this.scene.add.circle(0, this.cy, size / 2, CONFIG.colors.ink, 0.35);
    // Значок на краю кольца справа снизу, радиус 0.42 × ringR
    const off = this.ringR * 0.72;
    const badge = this.badge(this.ability.icon, off, this.cy + off, this.ringR * 0.42);
    this.root.add([portrait, this.dim, badge, ...this.label(this.unit.def.name)]);
  }

  get progress() {
    return Math.min(1, (this.scene.time.now - this.cdStart) / this.ability.cooldownMs);
  }

  get ready() { return this.unit.alive && this.progress >= 1; }

  press() {
    if (!this.ready || this.scene.state !== 'fight') { this.wiggle(); return; }
    if (!this.onTap(this.unit)) return;
    sfx.play('card_tap');
    this.cdStart = this.scene.time.now;
    this.showReady(false);
    this.scene.tweens.add({ targets: this.root, scale: 0.93, duration: 70, yoyo: true, ease: 'Quad.Out' });
  }

  update() {
    const alive = this.unit.alive;
    const p = this.progress;
    this.showReady(alive && p >= 1);
    this.dim.setAlpha(alive ? (p >= 1 ? 0 : 0.35) : 0.7);
    this.root.setAlpha(alive ? 1 : 0.55);
    this.drawRing(p, alive);
  }
}

// Ульта лидера (config.ult): заряд — Perfect-тапы, точки под значком (сколько нужно в этом походе).
// Один раз за поход. Готова — мёд, READY и пульс, как у героев. Тап = scene.castUlt().
export class UltCard extends CardBase {
  constructor(scene, leader, onTap) {
    super(scene);
    this.famName = 'rosewood';
    this.readySfx = 'ult_charge';
    this.leader = leader;
    this.onTap = onTap;
    const need = CONFIG.ult.chargePerfects;
    this.need = need[Math.min(scene.registry.get('runIndex') ?? 0, need.length - 1)];
    this.charge = 0;
    this.used = false;
  }

  build() {
    const r = this.ringR - 8;
    const disc = this.scene.add.circle(0, this.cy, r, CONFIG.colors.ink, 1);
    const icon = this.badge('ult', 0, this.cy, r * 0.95);
    this.dots = this.scene.add.graphics();
    this.root.add([disc, icon, this.dots, ...this.label(CONFIG.text.ult)]);
    this.drawDots();
  }

  // Точки заряда между кольцом и плашкой имени: заполненные — light семьи, все полные — мёд
  drawDots() {
    const g = this.dots.clear(), n = this.need, full = this.charge >= n;
    const dr = Math.max(4, this.ringR * 0.08), gap = dr * (n > 3 ? 2.7 : 3.2);
    const dy = this.cy + this.ringR + Math.max(12, this.ringR * 0.22);
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * gap;
      g.fillStyle(CONFIG.colors.ink, 1).fillCircle(x, dy, dr + 1.5);
      if (i < this.charge) g.fillStyle(full ? CONFIG.colors.fam.honey.m : this.fam.l, 1).fillCircle(x, dy, dr);
    }
  }

  addCharge() {
    if (this.used || this.charge >= this.need) return;
    this.charge++;
    this.drawDots();
  }

  get ready() { return !this.used && this.charge >= this.need && !!this.leader?.alive; }

  press() {
    if (!this.ready || this.scene.state !== 'fight') { this.wiggle(); return; }
    if (!this.onTap()) return;
    this.used = true;
    this.charge = 0;
    this.drawDots();
    this.showReady(false);
    this.scene.tweens.add({ targets: this.root, scale: 0.93, duration: 70, yoyo: true, ease: 'Quad.Out' });
  }

  update() {
    this.showReady(this.ready);
    this.root.setAlpha(this.used || !this.leader?.alive ? 0.55 : 1);
    this.drawRing(this.charge / this.need, !this.used);
  }
}
