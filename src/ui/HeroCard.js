import { CONFIG } from '../config.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';

// Общая основа карточки нижней панели: геометрия строится от прямоугольника раскладки.
class CardBase {
  constructor(scene) {
    this.scene = scene;
    this.root = scene.add.container(0, 0).setDepth(9000);
    this.zone = scene.add.zone(0, 0, 10, 10).setInteractive().setDepth(9001);
    this.zone.on('pointerdown', () => this.press());
    this.pulse = null;
  }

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
    this.ringR = Math.min(w * 0.36, h * 0.3);
    this.cy = -h * 0.09; // центр портрета
    const bg = this.scene.add.graphics();
    const col = CONFIG.colors;
    bg.fillStyle(col.shadow, 0.5).fillRoundedRect(-w / 2 + 3, -h / 2 + 6, w, h, 22);
    bg.fillStyle(col.woodDark, 1).fillRoundedRect(-w / 2, -h / 2, w, h, 22);
    bg.lineStyle(3, 0x8a6a50, 1).strokeRoundedRect(-w / 2, -h / 2, w, h, 22);
    this.glow = this.scene.add.circle(0, this.cy, this.ringR + 10, col.gold, 0);
    this.ring = this.scene.add.graphics();
    this.root.add([bg, this.glow, this.ring]);
    this.build();
    this.readyShown = null;
  }

  label(str) {
    const fs = Math.round(Math.min(26, this.rect.w * 0.15));
    return this.scene.add.text(0, this.rect.h / 2 - fs * 1.15, str, {
      fontFamily: FONT, fontSize: `${fs}px`, color: CONFIG.colors.text,
      stroke: CONFIG.colors.textStroke, strokeThickness: 4, resolution: 2,
    }).setOrigin(0.5);
  }

  // Заглушки иконок из SPEC §15: лист = лидер/лечение, щит = Haldor, вода = Naia, огонь = ульта.
  icon(kind, x, y, r = 22) {
    const g = this.scene.add.graphics({ x, y });
    const k = r / 22;
    g.setScale(k);
    g.fillStyle(CONFIG.colors.shadow, 1).fillCircle(0, 0, 22);
    g.fillStyle(0xefe2bf, 1).fillCircle(0, 0, 19);
    if (kind === 'leaf') {
      g.fillStyle(0x7f9a3c, 1).fillEllipse(0, 0, 12, 26);
      g.lineStyle(2, 0x5b6f2a, 1).lineBetween(0, -10, 0, 11);
      g.rotation = 0.6;
    } else if (kind === 'shield') {
      g.fillStyle(0x9a6b45, 1).fillRoundedRect(-11, -12, 22, 18, 4);
      g.fillTriangle(-11, 4, 11, 4, 0, 14);
      g.fillStyle(CONFIG.colors.gold, 1).fillCircle(0, -2, 4);
    } else if (kind === 'water') {
      g.fillStyle(0x5aa6c8, 1).fillCircle(0, 4, 10);
      g.fillTriangle(-9, 0, 9, 0, 0, -14);
    } else if (kind === 'fire') {
      g.fillStyle(0xd9744a, 1).fillCircle(0, 5, 10);
      g.fillTriangle(-10, 4, 10, 4, 2, -15);
      g.fillStyle(CONFIG.colors.gold, 1).fillCircle(0, 6, 5);
    }
    return g;
  }

  drawRing(p, active) {
    const g = this.ring.clear();
    g.lineStyle(9, CONFIG.colors.shadow, 1).strokeCircle(0, this.cy, this.ringR);
    if (active && p > 0) {
      g.lineStyle(9, CONFIG.colors.gold, 1);
      g.beginPath();
      g.arc(0, this.cy, this.ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p, false);
      g.strokePath();
    }
  }

  wiggle() {
    this.scene.tweens.killTweensOf(this.root);
    this.pulse = null;
    this.readyShown = null;
    this.root.setScale(1);
    this.scene.tweens.add({ targets: this.root, x: { from: this.baseX, to: this.baseX + 6 }, duration: 50, yoyo: true, repeat: 1 });
  }

  showReady(r) {
    if (r === this.readyShown) return;
    this.readyShown = r;
    this.pulse?.remove();
    this.pulse = null;
    this.root.setScale(1);
    this.glow.setAlpha(r ? 0.28 : 0);
    if (r) {
      this.pulse = this.scene.tweens.add({
        targets: this.root, scale: 1.04, duration: 520, yoyo: true, repeat: -1, ease: 'Sine.InOut',
      });
    }
  }
}

// Карточка героя: портрет, кольцо перезарядки, иконка способности. Тап = способность.
export class HeroCard extends CardBase {
  constructor(scene, unit, onTap) {
    super(scene);
    this.unit = unit;
    this.ability = unit.def.ability;
    this.onTap = onTap;
    this.cdStart = scene.time.now - this.ability.cooldownMs * CONFIG.abilityStartCharge;
  }

  build() {
    const size = this.ringR * 2 - 22;
    const portrait = this.scene.add.image(0, this.cy, `portrait_${this.unit.def.texture}`).setDisplaySize(size, size);
    this.dim = this.scene.add.circle(0, this.cy, size / 2, 0x2f2a20, 0.35);
    const off = this.ringR * 0.72;
    const badge = this.icon(this.ability.icon, off, this.cy + off, Math.max(16, this.ringR * 0.3));
    this.root.add([portrait, this.dim, badge, this.label(this.unit.def.name)]);
  }

  get progress() {
    return Math.min(1, (this.scene.time.now - this.cdStart) / this.ability.cooldownMs);
  }

  get ready() { return this.unit.alive && this.progress >= 1; }

  press() {
    if (!this.ready || this.scene.state !== 'fight') { this.wiggle(); return; }
    if (!this.onTap(this.unit)) return;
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

// [ПРЕДЛОЖЕНИЕ] Слот ульты: пока только место в раскладке, логики нет (тап = покачивание).
export class UltCard extends CardBase {
  build() {
    const r = this.ringR - 12;
    const disc = this.scene.add.circle(0, this.cy, r, 0x5a4636, 1);
    const fire = this.icon('fire', 0, this.cy, r * 0.6);
    this.root.add([disc, fire, this.label(CONFIG.text.ult)]);
    this.root.setAlpha(0.7);
  }
  press() { this.wiggle(); }
  update() { this.drawRing(0, false); }
}
