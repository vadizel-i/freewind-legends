import { CONFIG } from '../config.js';
import * as sfx from '../audio/sfx.js';
import { css } from '../battle/textures.js';
import { STATE } from '../state.js';
import { nicheGeom, bakeBackdrop, archShade, namePlate, lvText, openingPath, strokePath } from './Niche.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';


let cardUid = 0;

// Общая основа карточки нижней панели: каменная ниша (src/ui/Niche.js). rect — { x, y (центр рамки), w (не используется), h }:
// высота рамки; ширина — по аспекту рамки. Цвет — семья героя (config.colors.fam): фон проёма, плашка имени.
// Золото (honey) = «можно жать»: когда готово, кольцо по краю проёма — мёд целиком, свечение за рамкой, READY, пульс.
class CardBase {
  constructor(scene) {
    this.scene = scene;
    this.root = scene.add.container(0, 0).setDepth(9000);
    this.zone = scene.add.zone(0, 0, 10, 10).setInteractive().setDepth(9001);
    this.zone.on('pointerdown', () => this.press());
    this.pulse = null;
    this.uid = cardUid++;
    this.kind = 'std';
  }

  get fam() { return CONFIG.colors.fam[this.famName]; }

  // Ширина рамки при высоте h (для раскладки)
  static width(kind, h) { return h * CONFIG.ui.niche[kind].w / CONFIG.ui.niche[kind].h; }

  // rect: { x, y (центр), h }
  place(rect) {
    const N = CONFIG.ui.niche, col = CONFIG.colors;
    const g = this.g = nicheGeom(this.kind, rect.h);
    this.rect = { ...rect, w: g.dw };
    this.baseX = rect.x;
    this.scene.tweens.killTweensOf(this.root);
    this.pulse = null;
    this.root.removeAll(true);
    this.root.setPosition(rect.x, rect.y).setScale(1);
    // Зона тапа шире рамки (до соседей) и выше/ниже на поля панели, но не в сцену (там тапы по искрам)
    const C = CONFIG.layout.cards, zw = g.dw + C.gap, zh = g.dh + C.bottomPad + C.topPad * 0.5;
    this.zone.setPosition(rect.x, rect.y + (C.bottomPad - C.topPad * 0.5) / 2).setSize(zw, zh);
    this.zone.input.hitArea.setSize(zw, zh);
    this.cy = g.cy;                                // центр проёма (от центра рамки)
    this.focus = { x: rect.x, y: rect.y + g.cy };  // точка для подсказок
    this.ringPath = openingPath(g, N.ring.inset + N.ring.w / 2);
    this.ringKey = null;
    this.glow = this.scene.add.image(0, g.cy, 'fx_glow').setTint(col.fam.honey.m).setAlpha(0);
    this.glow.setDisplaySize(g.dw * 1.7, g.dh * 1.25);
    this.ring = this.scene.add.graphics();
    this.frame = this.scene.add.image(0, 0, g.key).setDisplaySize(g.dw, g.dh);
    this.readyText = this.scene.add.text(0, g.oy0 + g.r * 0.85, CONFIG.text.ready, {
      fontFamily: FONT, fontStyle: 'bold', fontSize: `${N.ready.font}px`, color: css(col.fam.honey.l),
      stroke: css(col.ink), strokeThickness: 4, resolution: 2,
    }).setOrigin(0.5).setVisible(false);
    // Порядок слоёв: свечение, содержимое проёма (build), кольцо, рамка, плашка/Lv (build2), READY
    this.root.add(this.glow);
    this.build();
    this.root.add([this.ring, this.frame]);
    this.build2();
    this.root.add(this.readyText);
    this.readyShown = null;
  }

  drawFrame() {}

  // Значок способности (textures.js, badge_<kind>): радиус r, центр (x, y)
  badge(kind, x, y, r) {
    return this.scene.add.image(x, y, `badge_${kind}`).setDisplaySize(r * 2, r * 2);
  }

  // Кольцо перезарядки: дорожка ink по краю проёма, заполнение mid семьи; готово — мёд целиком.
  drawRing(p, active) {
    // Перерисовка только при видимом изменении (шаг 1/400 оборота)
    const key = !active ? -1 : p >= 1 ? 'ready' : Math.round(p * 400);
    if (key === this.ringKey) return;
    this.ringKey = key;
    const g = this.ring.clear(), lw = CONFIG.ui.niche.ring.w;
    strokePath(g, this.ringPath, 1, lw, CONFIG.colors.ink);
    if (!active || p <= 0) return;
    strokePath(g, this.ringPath, Math.min(1, p), lw, p >= 1 ? CONFIG.colors.fam.honey.m : this.fam.m);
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
    this.glow.setAlpha(r ? CONFIG.ui.niche.ready.glow : 0);
    this.readyText.setVisible(r);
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
    this.kind = unit.def.leader ? 'ult' : 'std';   // лидер — рамка ui_niche_ult
    this.onTap = onTap;
    this.cdStart = scene.time.now - this.ability.cooldownMs * CONFIG.abilityStartCharge;
  }

  // Способность берётся вживую: у лидера — скилл надетого оружия (Unit.ability)
  get ability() { return this.unit.ability; }

  build() {
    const g = this.g, key = `niche_bg_${this.uid}`;
    this.bust = bakeBackdrop(this.scene, key, g, this.fam, { tex: this.unit.tex, portrait: this.unit.def.portrait });
    this.dim = archShade(this.scene, `niche_dim_${this.uid}`, g).setAlpha(CONFIG.ui.niche.dim);
    this.root.add([this.bust, this.dim]);
  }

  build2() {
    const g = this.g;
    // Значок способности справа снизу проёма, над плашкой имени
    const br = g.ow * 0.17, P = CONFIG.ui.niche.plate;
    const badge = this.badge(this.ability.icon, g.ox1 - br * 0.9, g.oy1 - P.bottom - P.h - br * 0.55, br);
    this.root.add([badge, ...namePlate(this.scene, `niche_plate_${this.uid}`, g, this.fam, this.unit.def.name),
      lvText(this.scene, g, STATE.levels?.[this.unit.id] ?? 1)]);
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
    this.kind = 'ult';
    this.readySfx = 'ult_charge';
    this.leader = leader;
    this.onTap = onTap;
    const by = CONFIG.ult.chargeBy;
    this.need = by[STATE.run] ?? by.after;
    this.charge = 0;
    this.used = false;
  }

  build() {
    const g = this.g;
    this.root.add(bakeBackdrop(this.scene, `niche_bg_${this.uid}`, g, this.fam, null));
    const r = g.ow * 0.3, y = g.oy0 + g.oh * CONFIG.ui.niche.faceY;
    this.ultY = y; this.ultR = r;
    this.root.add([this.scene.add.circle(0, y, r, CONFIG.colors.ink, 1), this.badge('ult', 0, y, r * 0.95)]);
    this.dots = this.scene.add.graphics();
    this.root.add(this.dots);
    this.drawDots();
  }

  build2() {
    this.root.add(namePlate(this.scene, `niche_plate_${this.uid}`, this.g, this.fam, CONFIG.text.ult));
  }

  // Точки заряда между значком и плашкой имени: заполненные — light семьи, все полные — мёд
  drawDots() {
    const g = this.dots.clear(), n = this.need, full = this.charge >= n;
    const dr = Math.max(4, this.g.ow * 0.04), gap = dr * (n > 3 ? 2.7 : 3.2);
    const dy = this.ultY + this.ultR + dr * 2.6;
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
