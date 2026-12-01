import { CONFIG } from '../config.js';
import * as anim from './anim.js';

// Персонаж = Container (тень, тело, дымка дальнего ряда, белый тон, слой fx).
// Контейнер стоит в точке опоры (ноги), масштаб = ряд, зеркало по facing.
// Поза = idle (процедурный) + act + react (твины из anim.js), см. sync().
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
    this.busyUntil = 0;
    this.baseTint = def.tint ?? null;

    // Слои позы и служебное состояние анимаций
    this.act = { x: 0, oy: 0, sx: 1, sy: 1, rot: 0 };
    this.react = { x: 0, oy: 0, sx: 1, sy: 1, rot: 0 };
    this.defaultIdle = def.idle ?? CONFIG.anim.defaults[side === 'hero' ? 'hero' : def.texture] ?? 'breath';
    this.idle = { mode: this.defaultIdle, prev: null, blend: 1 };
    this.tw = new Set();
    this.actToken = 0;
    this.hitToken = 0;
    this.freezeMs = 0;
    this.shadowMul = 1;
    this.lastStep = 0;
    // Свой темп и фаза: ничего не синхронно
    const jit = (CONFIG.anim.idle[this.defaultIdle]?.jitter ?? 0.15);
    this.tempo = 1 + Phaser.Math.FloatBetween(-jit, jit);
    this.phase = Math.random() * Math.PI * 2;
    this.idleClock = Math.random() * 1000;

    this.root = scene.add.container(place.x, place.y);
    this.body = scene.add.image(0, 0, def.texture);
    this.haze = scene.add.image(0, 0, def.texture).setTintFill(CONFIG.colors.haze);
    this.white = scene.add.image(0, 0, def.texture).setTintFill(0xffffff).setAlpha(0);
    if (this.baseTint) this.body.setTint(this.baseTint);
    const w = this.body.width * this.sp.scale * (side === 'enemy' ? 0.9 : 0.7);
    this.shadow = scene.add.ellipse(0, 0, w, w * 0.24, CONFIG.colors.shadow, 1);
    this.fx = scene.add.container(0, 0); // место под оружие, ауру, свечение
    this.root.add([this.shadow, this.body, this.haze, this.white, this.fx]);
    this.hpBar = scene.add.graphics();
    this.barW = side === 'enemy' ? 64 : 86;

    this.applySprite();
    this.setPlace(place);
    this.sync(0);
  }

  // Пересчитать нормализацию спрайта (вызывается и из ?lab).
  applySprite() {
    this.sp = CONFIG.sprites[this.def.texture];
    for (const im of this.layers) im.setOrigin(this.sp.footX, this.sp.footY);
  }

  get layers() { return [this.body, this.haze, this.white]; }

  // place: { x, y, row } — row из groundFor().rows
  setPlace(place) {
    this.x = place.x;
    this.y = place.y;
    this.row = place.row;
    if (this.alive) this.haze.setAlpha(this.row.haze);
  }

  get facingDir() { return this.side === 'hero' ? 1 : -1; } // куда должен смотреть в мире
  get rowScale() { return this.row.scale; }
  // Видимая высота в мире (от ног до макушки)
  get height() { return this.body.height * this.sp.footY * this.sp.scale * this.rowScale; }
  get hpRatio() { return this.hp / this.maxHp; }
  get sprite() { return this.root; }
  isBusy(now) { return now < this.busyUntil; }

  damage(amount, { crit = false, from = null } = {}) {
    if (!this.alive) return;
    this.hp = Math.max(0, this.hp - amount);
    this.scene.floatText(this.x, this.y - this.height - 8, `${Math.round(amount)}`,
      crit ? '#ffe9a6' : (this.side === 'hero' ? '#ffd2b8' : '#fff6dc'), crit ? 34 : 24);
    if (this.hp <= 0) { anim.hitStop([this, from], CONFIG.anim.hit.hitStopMs); this.die(); return; }
    anim.hit(this, { from, crit });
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
    this.hpBar.clear();
    if (this.side === 'hero') { anim.knockout(this); return; }
    // Временная смерть врага (частицы и искры удачи — сессия 3)
    this.actToken++;
    anim.setIdle(this, 'none', 120);
    this.scene.tweens.add({ targets: this.act, sy: 0.25, sx: 1.35, oy: 0, duration: 260, ease: 'Quad.In' });
    this.scene.tweens.add({ targets: this.root, alpha: 0, duration: 320, delay: 120, ease: 'Sine.In', onComplete: () => this.destroy() });
  }

  destroy() {
    for (const t of this.tw) t.stop();
    this.root.destroy();
    this.hpBar.destroy();
  }

  sync(dt) {
    if (!this.root.active) return;
    // Часы idle идут со скоростью сцены и стоят во время hit-stop
    const ts = this.scene.tweens.timeScale;
    if (this.freezeMs > 0) this.freezeMs -= dt * ts;
    else this.idleClock += dt * ts;

    const io = anim.idleOffsets(this);
    const a = this.act, r = this.react;
    const oy = io.oy + a.oy + r.oy;
    const sx = io.sx * a.sx * r.sx;
    const sy = io.sy * a.sy * r.sy;
    const rot = io.rot + a.rot + r.rot;
    const mirror = this.facingDir * this.sp.facing;
    const rs = this.rowScale;
    this.root.setPosition(this.x + a.x + r.x, this.y);
    this.root.setScale(rs * mirror, rs);
    this.root.setDepth(this.y);
    for (const im of this.layers) {
      im.setPosition(0, oy / rs);
      im.setScale(this.sp.scale * sx, this.sp.scale * sy);
      im.rotation = rot * this.sp.facing;
    }
    // Тень меньше и бледнее с высотой
    const lift = Phaser.Math.Clamp(-oy / 50, 0, 1);
    this.shadow.setScale(1 - lift * 0.4);
    this.shadow.setAlpha(0.38 * (1 - lift * 0.55) * io.shadow * this.shadowMul);
    this.drawHp(oy, sy);
  }

  drawHp(oy, sy) {
    const g = this.hpBar;
    g.clear();
    if (!this.alive) return;
    const w = this.barW * this.rowScale, h = 10;
    const x = this.x - w / 2;
    const y = this.y - this.height * sy + oy - 18;
    g.setDepth(this.y + 2000);
    g.fillStyle(CONFIG.colors.hpBack, 0.85).fillRoundedRect(x - 2, y - 2, w + 4, h + 4, 6);
    const fill = this.side === 'hero' ? CONFIG.colors.heroHp : CONFIG.colors.enemyHp;
    if (this.hp > 0) g.fillStyle(fill, 1).fillRoundedRect(x, y, Math.max(h, w * this.hpRatio), h, 5);
  }
}
