import { CONFIG } from '../config.js';
import { Unit } from '../battle/Unit.js';
import { Stage } from '../battle/Stage.js';
import { computeLayout } from '../battle/layout.js';
import { LabPanel } from '../lab/LabPanel.js';
import * as anim from '../battle/anim.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';

// ?lab — стенд для настройки раскладки и анимаций: та же сцена, что в бою, без логики боя.
export class LabScene extends Phaser.Scene {
  constructor() { super('Lab'); }

  create() {
    this.layout = computeLayout(this);
    this.stage = new Stage(this, this.layout);
    this.units = {};
    for (const id of CONFIG.party) this.units[id] = new Unit(this, id, CONFIG.heroes[id], 'hero', this.placeFor(id));
    this.units.slime = new Unit(this, 'slime', CONFIG.enemies.slime, 'enemy', this.placeFor('slime'));
    this.units.slime.slot = 0;

    this.selected = CONFIG.party[0];
    this.target = 'slime';
    this.speed = 1;
    this.repeat = false;
    this.showDebug = true;
    this.overlay = this.add.graphics().setDepth(9900);

    // Действия: run(u, t) → Promise; branch — ветка config для ползунков; later — когда появится.
    const impactOn = (t, u) => () => t?.root.active && t.alive && anim.hit(t, { from: u });
    this.actions = [
      { id: 'idle', label: 'idle', branch: (u) => `anim.idle.${u.defaultIdle}`, run: (u) => anim.idle(u) },
      { id: 'sway', label: 'покачивание', branch: () => 'anim.idle.sway', run: (u) => anim.setIdle(u, 'sway') },
      { id: 'hover', label: 'парение (дух)', branch: () => 'anim.idle.hover', run: (u) => anim.setIdle(u, 'hover') },
      { id: 'step', label: 'шаг', branch: () => 'anim.step', run: (u) => anim.step(u) },
      { id: 'attack', label: 'атака', branch: () => 'anim.melee', run: (u, t) => anim.melee(u, { target: t, onImpact: impactOn(t, u) }) },
      { id: 'cast', label: 'каст', branch: () => 'anim.cast', run: (u, t) => anim.cast(u, { target: t, kind: u.def.projectile ?? 'water', onImpact: impactOn(t, u) }) },
      { id: 'hit', label: 'удар', branch: () => 'anim.hit', run: (u, t) => anim.hit(u, { from: t }) },
      { id: 'knockout', label: 'выбывание', branch: () => 'anim.knockout', run: (u) => this.knockout(u) },
      { id: 'slimeJump', label: 'прыжок слайма', branch: () => 'anim.slimeJump', run: () => this.slimeJump() },
      { id: 'lunge', label: 'выпад', branch: () => 'anim.lunge', run: (u, t) => anim.lunge(u, { target: t, onImpact: impactOn(t, u) }) },
      { id: 'bossAttack', label: 'атака босса', branch: () => 'anim.boss', run: (u, t) => anim.bossAttack(u, { target: t, onImpact: impactOn(t, u) }) },
      { id: 'ult', label: 'ульта', branch: () => 'anim.ult', run: (u, t) => anim.ult(u, { targets: this.foes(u), onImpact: () => this.foes(u).forEach((f) => anim.hit(f, { from: u, crit: true })) }) },
      { id: 'ultLegend', label: 'ульта легенд.', branch: () => 'anim.ult', run: (u) => anim.ult(u, { legendary: true, targets: this.foes(u), onImpact: () => this.foes(u).forEach((f) => anim.hit(f, { from: u, crit: true })) }) },
      { id: 'enemyDeath', label: 'смерть врага', run: () => this.enemyDeath(), title: 'Временная; частицы и искры удачи — сессия 3' },
      { id: 'march', label: 'марш', later: 'Сессия 3' },
      { id: 'boss', label: 'вход босса', later: 'Сессия 3' },
    ];
    this.currentAction = null;
    this.playToken = 0;

    this.add.text(CONFIG.view.width / 2, this.layout.hud.top + this.layout.hud.h / 2, 'LAB', {
      fontFamily: FONT, fontSize: '30px', color: CONFIG.colors.text, stroke: CONFIG.colors.textStroke, strokeThickness: 5, resolution: 2,
    }).setOrigin(0.5).setDepth(9500);

    this.panel = new LabPanel(this);
    this.scale.on('resize', this.onResize, this);
    this.events.once('shutdown', () => { this.scale.off('resize', this.onResize, this); this.panel.destroy(); });
  }

  get unitIds() { return Object.keys(this.units); }
  unit(id) { return this.units[id]; }

  placeFor(id) {
    const f = CONFIG.formation.heroes[id] ?? CONFIG.formation.enemySlots[0];
    const row = this.stage.ground.rows[f.row];
    return { x: f.x * this.layout.W, y: row.y, row };
  }

  // Применить изменённый CONFIG (ползунки).
  refresh() {
    this.stage.relayout(this.layout);
    for (const [id, u] of Object.entries(this.units)) {
      u.applySprite();
      u.setPlace(this.placeFor(id));
    }
  }

  onResize() {
    this.layout = computeLayout(this);
    this.refresh();
  }

  setBackground(id) {
    this.stage.setBackground(id);
    this.refresh();
  }

  setSpeed(s) {
    this.speed = s;
    this.tweens.timeScale = s;
    this.time.timeScale = s;
  }

  // Живые противники юнита (для ульты).
  foes(u) {
    return Object.values(this.units).filter((o) => o.side !== u.side && o.alive && o.root.active);
  }

  get actionBranch() {
    const a = this.actions.find((x) => x.id === this.currentAction);
    return a?.branch ? a.branch(this.units[this.selected]) : null;
  }

  async play(actionId) {
    const a = this.actions.find((x) => x.id === actionId);
    if (!a?.run) return;
    const token = ++this.playToken;
    if (this.currentAction !== actionId) { this.currentAction = actionId; this.panel.render(); }
    const u = this.units[this.selected];
    let t = this.units[this.target];
    if (t === u) t = Object.values(this.units).find((o) => o !== u && o.alive);
    if (!u?.root.active) return;
    await a.run(u, t);
    // Повтор: после окончания действия и короткой паузы
    if (this.repeat && token === this.playToken) {
      this.time.delayedCall(450, () => token === this.playToken && this.play(actionId));
    }
  }

  // --- Действия-обёртки ---
  async knockout(u) {
    if (!u.alive) return;
    if (u.side === 'enemy') return this.enemyDeath();
    u.alive = false;
    u.hpBar.clear();
    await anim.knockout(u);
    await new Promise((r) => this.time.delayedCall(700, r));
    await anim.revive(u);
  }

  async slimeJump() {
    const s = this.units.slime;
    if (!s?.alive || !s.root.active) return;
    // Туда и обратно, чтобы слайм не уходил со сцены
    s.jumpDir = -(s.jumpDir ?? -1);
    await anim.slimeJump(s, { dx: s.jumpDir * CONFIG.anim.slimeJump.hopDist });
  }

  // Временная смерть врага (частицы и искры удачи — сессия 3)
  async enemyDeath() {
    const s = this.units.slime;
    if (!s?.alive) return;
    s.die();
    await new Promise((r) => this.time.delayedCall(900, r));
    this.units.slime = new Unit(this, 'slime', CONFIG.enemies.slime, 'enemy', this.placeFor('slime'));
    this.units.slime.slot = 0;
  }

  floatText(x, y, str, color, size = 26) {
    const t = this.add.text(x, y, str, {
      fontFamily: FONT, fontSize: `${size}px`, color, stroke: CONFIG.colors.textStroke, strokeThickness: 5, resolution: 2,
    }).setOrigin(0.5).setDepth(7000);
    this.tweens.add({ targets: t, y: y - 46, alpha: 0, duration: 760, ease: 'Sine.Out', onComplete: () => t.destroy() });
  }

  update(time, delta) {
    for (const u of Object.values(this.units)) u.sync(delta);
    this.drawOverlay();
  }

  // Точки опоры, рамки тел, зона касания карточек, полоса тропы, ряды, зона искр.
  drawOverlay() {
    const g = this.overlay.clear();
    const sel = this.units[this.selected], tgt = this.units[this.target];
    for (const [u, c] of [[tgt, 0xd9744a], [sel, 0xe4c16b]]) {
      if (u?.root.active) g.lineStyle(3, c, 0.9).strokeEllipse(u.x, u.y, 90 * u.rowScale, 22 * u.rowScale);
    }
    if (!this.showDebug) return;
    const W = this.layout.W;
    const gr = this.stage.ground;
    g.lineStyle(1, 0xffffff, 0.5).lineBetween(0, gr.top, W, gr.top).lineBetween(0, gr.bottom, W, gr.bottom);
    for (const r of Object.values(gr.rows)) g.lineStyle(1, 0x8fd0e8, 0.6).lineBetween(0, r.y, W, r.y);
    // Зона появления искр (внутри полосы сцены)
    const s = this.layout.scene, z = CONFIG.sparks.zone;
    const zy = s.top + s.h * z.yMinFrac + CONFIG.sparks.glowRadius;
    g.lineStyle(2, 0xe4c16b, 0.35).strokeRect(z.xMin, zy, z.xMax - z.xMin, s.bottom - z.yMaxPad - zy);
    for (const u of Object.values(this.units)) {
      if (!u.root.active) continue;
      const b = u.body.getBounds();
      g.lineStyle(1, 0xffffff, 0.7).strokeRect(b.x, b.y, b.width, b.height);
      // Зона касания героя 1.5× (под щит-угрозу)
      if (u.side === 'hero') g.lineStyle(1, 0xd8f3a0, 0.5).strokeRect(b.centerX - b.width * 0.75, b.centerY - b.height * 0.75, b.width * 1.5, b.height * 1.5);
      g.lineStyle(2, 0xff5a3c, 1).lineBetween(u.x - 8, u.y, u.x + 8, u.y).lineBetween(u.x, u.y - 8, u.x, u.y + 8);
    }
  }
}
