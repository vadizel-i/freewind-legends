import { CONFIG } from '../config.js';

const W = 200, H = 236, PORTRAIT = 118, RING_R = 70;

// Карточка героя внизу: портрет, кольцо перезарядки, иконка способности. Тап = способность.
export class HeroCard {
  constructor(scene, unit, index, count, onTap) {
    this.scene = scene;
    this.unit = unit;
    this.ability = unit.def.ability;
    this.onTap = onTap;
    this.cdStart = scene.time.now - this.ability.cooldownMs * CONFIG.abilityStartCharge;
    this.ready = false;
    this.pulse = null;

    const panelH = CONFIG.view.height - CONFIG.layout.panelTop;
    const gap = (CONFIG.view.width - count * W) / (count + 1);
    const x = gap + index * (W + gap) + W / 2;
    const y = CONFIG.layout.panelTop + panelH / 2 + 4;
    const col = CONFIG.colors;

    this.baseX = x;
    this.root = scene.add.container(x, y).setDepth(9000);
    const bg = scene.add.graphics();
    bg.fillStyle(col.shadow, 0.5).fillRoundedRect(-W / 2 + 3, -H / 2 + 6, W, H, 22);
    bg.fillStyle(col.woodDark, 1).fillRoundedRect(-W / 2, -H / 2, W, H, 22);
    bg.lineStyle(3, 0x8a6a50, 1).strokeRoundedRect(-W / 2, -H / 2, W, H, 22);

    this.glow = scene.add.circle(0, -20, RING_R + 10, col.gold, 0).setVisible(true);
    this.ring = scene.add.graphics();
    const portrait = scene.add.image(0, -20, `portrait_${unit.def.texture}`).setDisplaySize(PORTRAIT, PORTRAIT);
    this.dim = scene.add.circle(0, -20, PORTRAIT / 2, 0x2f2a20, 0.35);
    const badge = this.makeIcon(this.ability.icon, RING_R * 0.72, -20 + RING_R * 0.72);
    const name = scene.add.text(0, H / 2 - 30, unit.def.name, {
      fontFamily: '"Trebuchet MS", Verdana, sans-serif', fontSize: '26px', color: col.text,
      stroke: col.textStroke, strokeThickness: 4, resolution: 2,
    }).setOrigin(0.5);

    this.root.add([bg, this.glow, this.ring, portrait, this.dim, badge, name]);

    this.zone = scene.add.zone(x, y, W, H).setInteractive().setDepth(9001);
    this.zone.on('pointerdown', () => this.press());
  }

  // Заглушки иконок из SPEC §15: лист = лидер/лечение, щит = Haldor, вода = Naia.
  makeIcon(kind, x, y) {
    const g = this.scene.add.graphics({ x, y });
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
    }
    return g;
  }

  get progress() {
    return Math.min(1, (this.scene.time.now - this.cdStart) / this.ability.cooldownMs);
  }

  press() {
    if (!this.unit.alive || !this.ready || this.scene.state !== 'fight') {
      this.scene.tweens.killTweensOf(this.root);
      this.pulse = null;
      this.ready = false;
      this.root.setScale(1);
      this.scene.tweens.add({ targets: this.root, x: { from: this.baseX, to: this.baseX + 6 }, duration: 50, yoyo: true, repeat: 1 });
      return;
    }
    if (!this.onTap(this.unit)) return;
    this.cdStart = this.scene.time.now;
    this.setReady(false);
    this.root.setScale(1);
    this.scene.tweens.add({ targets: this.root, scale: 0.93, duration: 70, yoyo: true, ease: 'Quad.Out' });
  }

  setReady(r) {
    if (r === this.ready) return;
    this.ready = r;
    this.pulse?.remove();
    this.pulse = null;
    if (r) {
      this.glow.setAlpha(0.28);
      this.pulse = this.scene.tweens.add({
        targets: this.root, scale: 1.04, duration: 520, yoyo: true, repeat: -1, ease: 'Sine.InOut',
      });
    } else {
      this.glow.setAlpha(0);
      this.root.setScale(1);
    }
  }

  update() {
    const alive = this.unit.alive;
    const p = this.progress;
    this.setReady(alive && p >= 1);
    this.dim.setAlpha(alive ? (p >= 1 ? 0 : 0.35) : 0.7);
    this.root.setAlpha(alive ? 1 : 0.55);

    const g = this.ring;
    g.clear();
    g.lineStyle(9, CONFIG.colors.shadow, 1).strokeCircle(0, -20, RING_R);
    if (alive && p > 0) {
      g.lineStyle(9, CONFIG.colors.gold, 1);
      g.beginPath();
      g.arc(0, -20, RING_R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p, false);
      g.strokePath();
    }
  }
}
