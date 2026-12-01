import { CONFIG } from '../config.js';

// Персонаж = Container (тень, тело, дымка дальнего ряда, слой fx под оружие/ауру).
// Контейнер стоит в точке опоры (ноги), масштаб = ряд, зеркало по facing.
// Анимации пока простые твины; набор из anim.js — сессия 2.
export class Unit {
  constructor(scene, id, def, side, place) {
    this.scene = scene;
    this.id = id;
    this.def = def;
    this.side = side; // 'hero' | 'enemy'
    this.sp = CONFIG.sprites[def.texture];
    this.maxHp = def.hp;
    this.hp = def.hp;
    this.alive = true;
    this.attackTimer = Phaser.Math.Between(0, def.attackMs * 0.6);
    this.stunUntil = 0;
    this.moving = false;
    this.anim = { ox: 0, oy: 0, sx: 1, sy: 1 };
    this.baseTint = def.tint ?? null;

    this.root = scene.add.container(place.x, place.y);
    this.body = scene.add.image(0, 0, def.texture);
    this.haze = scene.add.image(0, 0, def.texture).setTintFill(CONFIG.colors.haze);
    if (this.baseTint) this.body.setTint(this.baseTint);
    const w = this.body.width * this.sp.scale * (side === 'enemy' ? 0.9 : 0.7);
    this.shadow = scene.add.ellipse(0, 0, w, w * 0.24, CONFIG.colors.shadow, 0.38);
    this.fx = scene.add.container(0, 0); // место под оружие, ауру, свечение
    this.root.add([this.shadow, this.body, this.haze, this.fx]);
    this.hpBar = scene.add.graphics();
    this.barW = side === 'enemy' ? 64 : 86;

    this.applySprite();
    this.setPlace(place);
    this.idleTween = null;
    this.startIdle();
    this.sync();
  }

  // Пересчитать нормализацию спрайта (вызывается и из ?lab).
  applySprite() {
    this.sp = CONFIG.sprites[this.def.texture];
    for (const im of [this.body, this.haze]) im.setOrigin(this.sp.footX, this.sp.footY);
  }

  // place: { x, y, row } — row из groundFor().rows
  setPlace(place) {
    this.x = place.x;
    this.y = place.y;
    this.row = place.row;
    this.haze.setAlpha(this.row.haze);
  }

  get facingDir() { return this.side === 'hero' ? 1 : -1; } // куда должен смотреть в мире
  get rowScale() { return this.row.scale; }
  // Видимая высота в мире (от ног до макушки)
  get height() { return this.body.height * this.sp.footY * this.sp.scale * this.rowScale; }
  get hpRatio() { return this.hp / this.maxHp; }
  get sprite() { return this.root; }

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
    this.body.setTint(CONFIG.fx.hitTint);
    this.scene.time.delayedCall(CONFIG.fx.hitTintMs, () => {
      if (!this.body.active || !this.alive) return;
      if (this.baseTint) this.body.setTint(this.baseTint); else this.body.clearTint();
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
      this.scene.tweens.add({ targets: this.anim, sy: 0.25, sx: 1.35, oy: 0, duration: 260, ease: 'Quad.In' });
      this.scene.tweens.add({
        targets: this.root, alpha: 0, duration: 320, delay: 120, onComplete: () => this.destroy(),
      });
    } else {
      this.body.setTint(0x8a8070);
      this.scene.tweens.add({ targets: [this.body, this.haze], alpha: { getEnd: (t) => (t === this.body ? 0.45 : 0) }, duration: 400 });
      this.scene.tweens.add({ targets: this.anim, sy: 0.92, sx: 1.04, duration: 300 });
    }
  }

  destroy() {
    this.root.destroy();
    this.hpBar.destroy();
  }

  sync() {
    if (!this.root.active) return;
    const a = this.anim;
    const mirror = this.facingDir * this.sp.facing;
    this.root.setPosition(this.x + a.ox, this.y);
    this.root.setScale(this.rowScale * mirror, this.rowScale);
    this.root.setDepth(this.y);
    for (const im of [this.body, this.haze]) {
      im.setPosition(0, a.oy);
      im.setScale(this.sp.scale * a.sx, this.sp.scale * a.sy);
    }
    // Тень меньше и бледнее, когда юнит в воздухе
    const lift = Math.min(1, -a.oy / 30);
    this.shadow.setScale(1 - lift * 0.25).setAlpha(1 - lift * 0.4);
    this.drawHp();
  }

  drawHp() {
    const g = this.hpBar;
    g.clear();
    if (!this.alive) return;
    const w = this.barW * this.rowScale, h = 10;
    const x = this.x - w / 2;
    const y = this.y - this.height * this.anim.sy + this.anim.oy * this.rowScale - 18;
    g.setDepth(this.y + 2000);
    g.fillStyle(CONFIG.colors.hpBack, 0.85).fillRoundedRect(x - 2, y - 2, w + 4, h + 4, 6);
    const fill = this.side === 'hero' ? CONFIG.colors.heroHp : CONFIG.colors.enemyHp;
    if (this.hp > 0) g.fillStyle(fill, 1).fillRoundedRect(x, y, Math.max(h, w * this.hpRatio), h, 5);
  }
}
