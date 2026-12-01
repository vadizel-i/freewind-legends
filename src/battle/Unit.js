import { CONFIG } from '../config.js';

// Герой или враг: спрайт + тень + полоска HP. Вся анимация — твины.
export class Unit {
  constructor(scene, id, def, x, y, side) {
    this.scene = scene;
    this.id = id;
    this.def = def;
    this.side = side; // 'hero' | 'enemy'
    this.x = x;
    this.y = y;
    this.maxHp = def.hp;
    this.hp = def.hp;
    this.alive = true;
    this.attackTimer = Phaser.Math.Between(0, def.attackMs * 0.6);
    this.stunUntil = 0;
    this.moving = false;
    // Смещения и множители масштаба от твинов
    this.anim = { ox: 0, oy: 0, sx: 1, sy: 1 };

    this.sprite = scene.add.image(x, y, def.texture).setOrigin(0.5, 1);
    this.baseScale = def.height / this.sprite.height;
    this.baseTint = def.tint ?? null;
    if (this.baseTint) this.sprite.setTint(this.baseTint);

    const shadowW = this.sprite.width * this.baseScale * (side === 'enemy' ? 0.9 : 0.7);
    this.shadow = scene.add.ellipse(x, y, shadowW, shadowW * 0.24, CONFIG.colors.shadow, 0.38);
    this.hpBar = scene.add.graphics();
    this.barW = side === 'enemy' ? 64 : 86;

    this.idleTween = null;
    this.startIdle();
    this.sync();
  }

  get height() { return this.def.height; }
  get hpRatio() { return this.hp / this.maxHp; }

  startIdle() {
    this.idleTween?.remove();
    this.anim.oy = 0;
    if (this.side === 'hero') {
      this.idleTween = this.scene.tweens.add({
        targets: this.anim, sy: 1.022, sx: 0.988, duration: Phaser.Math.Between(760, 900),
        yoyo: true, repeat: -1, ease: 'Sine.InOut',
      });
    } else {
      this.idleTween = this.scene.tweens.add({
        targets: this.anim, sy: 0.93, sx: 1.05, duration: 520, yoyo: true, repeat: -1, ease: 'Sine.InOut',
      });
    }
  }

  startHop() {
    this.idleTween?.remove();
    this.anim.sx = 1; this.anim.sy = 1;
    // Прыжок слайма: подскок + растяжение в воздухе
    this.idleTween = this.scene.tweens.add({
      targets: this.anim, oy: -16, sy: 1.08, sx: 0.94, duration: 230,
      yoyo: true, repeat: -1, ease: 'Quad.Out',
    });
  }

  setMoving(m) {
    if (m === this.moving || !this.alive) return;
    this.moving = m;
    if (m) this.startHop(); else this.startIdle();
  }

  lunge(dir, dist = 22, ms = 90) {
    this.scene.tweens.add({ targets: this.anim, ox: dir * dist, duration: ms, yoyo: true, ease: 'Quad.Out' });
  }

  flash() {
    this.sprite.setTint(CONFIG.fx.hitTint);
    this.scene.time.delayedCall(CONFIG.fx.hitTintMs, () => {
      if (!this.sprite.active || !this.alive) return;
      if (this.baseTint) this.sprite.setTint(this.baseTint); else this.sprite.clearTint();
    });
  }

  damage(amount, { crit = false } = {}) {
    if (!this.alive) return;
    this.hp = Math.max(0, this.hp - amount);
    this.flash();
    this.scene.floatText(this.x, this.y - this.height - 8, `${Math.round(amount)}`,
      crit ? '#ffe9a6' : (this.side === 'hero' ? '#ffd2b8' : '#fff6dc'), crit ? 34 : 24);
    if (this.hp <= 0) this.die();
  }

  heal(amount) {
    if (!this.alive) return 0;
    const before = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + amount);
    const got = this.hp - before;
    if (got > 0) this.scene.floatText(this.x, this.y - this.height - 8, `+${Math.round(got)}`, '#d8f3a0', 26);
    return got;
  }

  die() {
    this.alive = false;
    this.idleTween?.remove();
    this.hpBar.clear();
    if (this.side === 'enemy') {
      this.scene.tweens.add({
        targets: this.anim, sy: 0.25, sx: 1.35, oy: 0, duration: 260, ease: 'Quad.In',
      });
      this.scene.tweens.add({
        targets: [this.sprite, this.shadow], alpha: 0, duration: 320, delay: 120,
        onComplete: () => this.destroy(),
      });
    } else {
      this.sprite.setTint(0x8a8070);
      this.scene.tweens.add({ targets: this.sprite, alpha: 0.45, duration: 400 });
      this.scene.tweens.add({ targets: this.anim, sy: 0.92, sx: 1.04, duration: 300 });
    }
  }

  destroy() {
    this.sprite.destroy();
    this.shadow.destroy();
    this.hpBar.destroy();
  }

  sync() {
    if (!this.sprite.active) return;
    const a = this.anim;
    this.sprite.setPosition(this.x + a.ox, this.y + a.oy);
    this.sprite.setScale(this.baseScale * a.sx, this.baseScale * a.sy);
    this.sprite.setDepth(this.y);
    // Тень сжимается, когда юнит в воздухе
    const lift = Math.min(1, -a.oy / 30);
    this.shadow.setPosition(this.x + a.ox * 0.5, this.y);
    this.shadow.setScale(1 - lift * 0.25);
    this.shadow.setDepth(this.y - 1000);
    this.drawHp();
  }

  drawHp() {
    const g = this.hpBar;
    g.clear();
    if (!this.alive) return;
    const w = this.barW, h = 10;
    const x = this.x - w / 2;
    const y = this.y - this.height * this.anim.sy + this.anim.oy - 18;
    g.setDepth(this.y + 2000);
    g.fillStyle(CONFIG.colors.hpBack, 0.85).fillRoundedRect(x - 2, y - 2, w + 4, h + 4, 6);
    const fill = this.side === 'hero' ? CONFIG.colors.heroHp : CONFIG.colors.enemyHp;
    if (this.hp > 0) g.fillStyle(fill, 1).fillRoundedRect(x, y, Math.max(h, w * this.hpRatio), h, 5);
  }
}
