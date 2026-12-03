import { CONFIG } from '../config.js';
import { Unit } from '../battle/Unit.js';
import { Stage } from '../battle/Stage.js';
import { computeLayout } from '../battle/layout.js';
import { LabPanel } from '../lab/LabPanel.js';
import { Chest } from '../ui/Chest.js';
import * as anim from '../battle/anim.js';
import * as fx from '../battle/fx.js';
import * as formation from '../battle/formation.js';
import { debugFrame } from '../analytics.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';

// ?lab — стенд для настройки раскладки и анимаций: та же сцена, что в бою, без логики боя.
export class LabScene extends Phaser.Scene {
  constructor() { super('Lab'); }

  create() {
    this.layout = computeLayout(this);
    this.stage = new Stage(this, this.layout);
    this.units = {};
    for (const id of CONFIG.party) this.units[id] = new Unit(this, id, CONFIG.heroes[id], 'hero', this.placeFor(id));
    // Враг на стенде один: тип из config.enemies (кнопки «Враги»), ключ в units = тип
    this.enemyType = 'slime';
    this.units.slime = this.makeEnemy('slime');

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
      { id: 'own', label: 'своя атака', branch: (u) => this.attackBranch(u), run: (u, t) => this.ownAttack(u, t), title: 'Атака из def.attackAnim выбранного персонажа' },
      { id: 'step', label: 'шаг', branch: (u) => (u.rig ? 'anim.rig.walk' : 'anim.step'), run: (u) => anim.step(u), title: 'Ходьба на месте (у рига — цикл ног, подскоки, плащ); «idle» останавливает' },
      { id: 'attack', label: 'атака', branch: () => 'anim.melee', run: (u, t) => anim.melee(u, { target: t, onImpact: impactOn(t, u) }) },
      { id: 'punch', label: 'удар кулаком', branch: () => 'anim.punch', title: 'Лидер без оружия: кулак (anim.punch). Нужен «без оружия» в блоке «Лидер»',
        run: () => this.runAs(this.leaderId, (h, f) => anim.punch(h, { target: f, onImpact: impactOn(f, h) })) },
      { id: 'cast', label: 'каст', branch: () => 'anim.cast', run: (u, t) => anim.cast(u, { target: t, kind: u.def.projectile ?? 'water', onImpact: impactOn(t, u) }) },
      { id: 'shieldBash', label: 'удар щитом', branch: () => 'anim.shieldBash', run: (u, t) => this.runAs('haldor', (h, f) => anim.shieldBash(h, { target: f, onImpact: impactOn(f, h) })) },
      { id: 'bashWave', label: 'щит: волна', branch: () => 'anim.shieldWave', run: () => this.bashWave(), title: 'Скилл Haldor: удар щитом + ударная волна по трём дорожкам' },
      { id: 'castNaia', label: 'каст Naia', branch: () => 'anim.staffCast', run: () => this.runAs('naia', (h, f) => anim.staffCast(h, { target: f, kind: 'water', onImpact: impactOn(f, h) })) },
      { id: 'orbNaia', label: 'сгусток Naia', branch: () => 'anim.waterOrb', run: () => this.orbNaia(), title: 'Скилл Naia: водяной сгусток, лужа, враг мокрый (heroes.naia.ability.wet)' },
      { id: 'wet', label: 'мокрый', branch: () => 'anim.wet', run: () => this.wetEnemy(), title: 'Враг стенда мокрый (оттенок, капли, пузырьки) без снаряда' },
      { id: 'castAren', label: 'каст Aren', branch: () => 'anim.staffCast', run: () => this.runAs('aren', (h, f) => anim.staffCast(h, { target: f, kind: 'leaf', onImpact: impactOn(f, h) })) },
      { id: 'healAren', label: 'лечение Aren', branch: () => 'anim.heal', run: () => this.healAren() },
      { id: 'water', label: 'снаряды', branch: () => 'anim.projectiles', run: async () => {}, title: 'Ползунки снарядов (вода, лист, искра)' },
      { id: 'hit', label: 'удар', branch: () => 'anim.hit', run: (u, t) => anim.hit(u, { from: t }) },
      { id: 'victory', label: 'победа', branch: () => 'anim.victory', run: (u) => anim.victory(u, { holdMs: 1400 }), title: 'Оружие вверх, поза держится 1.4 с' },
      { id: 'knockout', label: 'выбывание', branch: () => 'anim.knockout', run: (u) => this.knockout(u) },
      { id: 'gait', label: 'походка', branch: (u) => (u.def.move ? `anim.${u.def.move}` : 'anim.slimeJump'), run: () => this.gait(), title: 'Походка врага туда-обратно (def.move)' },
      { id: 'slimeJump', label: 'прыжок слайма', branch: () => 'anim.slimeJump', run: () => this.slimeJump() },
      { id: 'jelly', label: 'желе (сетка)', branch: () => 'anim.jelly', run: () => this.jellyIdle(), title: 'Колыхание слайма сеткой; ползунки anim.jelly' },
      { id: 'dent', label: 'вмятина', branch: () => 'anim.jelly.dent', run: () => this.jellyDent(), title: 'Удар по слайму попеременно слева и справа' },
      { id: 'jellyMesh', label: 'сетка вкл/выкл', branch: () => 'anim.jelly', run: () => this.jellyToggle(), title: 'anim.jelly.mesh: сетка ↔ цельный спрайт с твинами (сравнить, проверить FPS в ?debug)' },
      { id: 'lunge', label: 'выпад', branch: () => 'anim.lunge', run: (u, t) => anim.lunge(u, { target: t, onImpact: impactOn(t, u) }) },
      { id: 'bossAttack', label: 'атака босса', branch: () => 'anim.boss', run: (u, t) => anim.bossAttack(u, { target: t, onImpact: impactOn(t, u) }) },
      { id: 'volley', label: 'залп листьев', branch: () => 'anim.volley', run: () => this.leaderSkill('volley'), title: 'Скилл деревянного посоха (наденет staff_wood)' },
      { id: 'tornado', label: 'смерч', branch: () => 'anim.tornado', run: () => this.leaderSkill('tornado'), title: 'Скилл посоха ветра (наденет staff_wind)' },
      { id: 'starfall', label: 'звездопад', branch: () => 'anim.starfall', run: () => this.starfall(), title: 'Ульта лидера; с мантией (группа «Лидер») — «Ветер звёзд»' },
      { id: 'enemyDeath', label: 'смерть врага', branch: () => 'anim.enemyDeath', run: () => this.enemyDeath() },
      { id: 'chest', label: 'сундук', branch: () => 'anim.chestOpen', run: () => this.openChest(), title: 'Открыть сундук выбранной редкости (группа «Сундуки»)' },
      { id: 'march', label: 'марш', branch: () => 'run', run: () => this.march() },
      { id: 'boss', label: 'вход босса', branch: () => 'anim.bossEntry', run: () => this.bossEntrance(), title: 'Фон босса, пауза, приземление стража' },
      { id: 'weapon', label: 'оружие', branch: (u) => this.weaponBranch(u), run: async () => {}, title: 'Ползунки рига оружия выбранного героя (у Aren с посохом ветра — поправки weapons.staff_wind.rig)' },
      { id: 'hand', label: 'кулак', branch: (u) => (CONFIG.sprites[u.tex]?.weapon?.hand ? `sprites.${u.tex}.weapon.hand` : null), run: async () => {}, title: 'Ползунки кулака (выбери Aren)' },
      { id: 'atmo', label: 'атмосфера', branch: () => 'parallax', run: async () => {}, title: 'Ползунки слоёв параллакса и атмосферы' },
    ];
    this.currentAction = null;
    this.playToken = 0;
    this.bossToken = 0;
    this.chestRarity = 'common';
    this.chest = null;
    this.goldPreview = false;   // золотая окантовка (бонус за искру) на скиллах и ульте

    this.add.text(CONFIG.view.width / 2, this.layout.hud.top + this.layout.hud.h / 2, 'LAB', {
      fontFamily: FONT, fontSize: '30px', color: CONFIG.colors.text, stroke: CONFIG.colors.textStroke, strokeThickness: 5, resolution: 2,
    }).setOrigin(0.5).setDepth(9500);

    // Режим «Расстановка»: перетаскивание героев и врага
    this.arrange = false;
    this.dragging = null;
    this.input.on('pointerdown', (p) => this.dragStart(p));
    this.input.on('pointermove', (p) => this.dragMove(p));
    this.input.on('pointerup', () => this.dragEnd());

    this.panel = new LabPanel(this);
    this.scale.on('resize', this.onResize, this);
    this.events.once('shutdown', () => { this.scale.off('resize', this.onResize, this); this.panel.destroy(); this.removeChest(); });
  }

  // --- Расстановка ---
  dragStart(p) {
    if (!this.arrange) return;
    // Из тех, в чью рамку попали, — тот, чей центр ближе к пальцу (рамки соседей перекрываются)
    let best = null;
    for (const [id, u] of Object.entries(this.units)) {
      const b = u.bodyBounds();
      if (!u.root.active || !b.contains(p.worldX, p.worldY)) continue;
      const d = Phaser.Math.Distance.Between(p.worldX, p.worldY, b.centerX, b.centerY);
      if (!best || d < best.d) best = { id, u, d };
    }
    if (!best) return;
    this.dragging = { id: best.id, dx: best.u.x - p.worldX, dy: best.u.y - p.worldY };
    this.selected = best.id;
  }

  dragMove(p) {
    if (!this.dragging || !p.isDown) return;
    const { id, dx, dy } = this.dragging;
    const x = p.worldX + dx, y = p.worldY + dy;
    const F = CONFIG.formation, g = this.stage.ground, W = this.layout.W;
    const r2 = (v) => Math.round(v * 100) / 100, r3 = (v) => Math.round(v * 1000) / 1000;
    if (CONFIG.heroes[id]) {
      const h = F.heroes[id];
      h.depth = r2(Phaser.Math.Clamp((y - g.top) / (g.bottom - g.top), 0, 1));
      if (id === CONFIG.party[0]) F.frontX = r3(Phaser.Math.Clamp(x / W, 0.1, 0.9));
      else {
        const base = formation.squadPlaces(this, this.layout, g)[id].x - (h.jitter ?? 0);
        h.jitter = Math.round(Phaser.Math.Clamp(x - base, -60, 60));
      }
    } else {
      F.enemyFrontX = r3(Phaser.Math.Clamp(x / W, 0.3, 0.95));
      const u = this.units[id];
      if (u) u.x = this.placeFor(id).x;
    }
    this.panel.changed.add('formation');
  }

  dragEnd() {
    if (!this.dragging) return;
    this.dragging = null;
    this.panel.render();
  }

  get unitIds() { return Object.keys(this.units); }
  unit(id) { return this.units[id]; }

  placeFor(id) {
    if (CONFIG.heroes[id]) return formation.squadPlaces(this, this.layout, this.stage.ground)[id];
    const p = formation.enemyGrid(this, this.layout, this.stage.ground, CONFIG.enemies[id] ? id : this.enemyType, 1)[0];
    const d = formation.depthOf(this.stage.ground, p.t);
    return { x: p.x, y: d.y, row: d, bodyScale: p.bodyScale };
  }

  // Применить изменённый CONFIG (ползунки).
  refresh() {
    this.stage.relayout(this.layout);
    for (const [id, u] of Object.entries(this.units)) {
      u.applySprite();
      u.rig?.refreshPivots();
      u.setPlace(this.placeFor(id));
    }
  }

  onResize() {
    this.layout = computeLayout(this);
    this.refresh();
  }

  // Смена фона (кроссфейд) и плавным сдвигом рядов (как в бою)
  setBackground(id) {
    return this.stage.changeBackground(id);
  }

  // Переключить режим стыка фона (mirror | blend) — пересоздаёт полосу фона
  setTileMode(mode) {
    CONFIG.stage.tileMode = mode;
    this.panel.changed.add('stage');
    this.stage.setBackground(this.stage.bgId);
  }

  // Марш: фон разгоняется и тормозит, герои шагают на месте
  async march() {
    const heroes = CONFIG.party.map((id) => this.units[id]).filter((u) => u.alive);
    heroes.forEach((h) => anim.step(h));
    await this.stage.march();
    heroes.forEach((h) => anim.idle(h));
  }

  // Вход босса (как в бою): фон босса, пауза, приземление стража на слот сетки.
  async bossEntrance() {
    const seg = CONFIG.routes.rare.segments.find((x) => x.boss);
    const type = seg?.enemy, bg = seg?.bg ?? 'forest_3';
    if (!CONFIG.enemies[type]) return;
    const token = ++this.bossToken;
    this.enemy?.root.setAlpha(0);
    if (this.stage.bgId === bg) { this.stage.setBackground('forest_1'); await new Promise((r) => this.time.delayedCall(300, r)); }
    await this.stage.changeBackground(bg);
    await new Promise((r) => this.time.delayedCall(CONFIG.run.bossPauseMs, r));
    if (token !== this.bossToken) return;
    const e = this.showEnemy(type);
    this.panel.render();
    e.root.setAlpha(0);
    await anim.bossEntry(e);
  }

  // Сундук выбранной редкости по центру пола: падение, тряска, вспышка, открытый кадр. Остаётся до следующего.
  async openChest(rarity = this.chestRarity) {
    this.chest?.destroy();
    const g = this.stage.ground;
    const c = new Chest(this, rarity, this.layout.W / 2, g.top + (g.bottom - g.top) * 0.8, CONFIG.chests.height * this.layout.scene.h);
    this.chest = c;
    await c.appear();
    await new Promise((r) => this.time.delayedCall(250, r));
    if (this.chest === c) await c.open();
  }

  removeChest() {
    this.chest?.destroy();
    this.chest = null;
  }

  // Смерть врага в лаборатории: искры удачи летят в правый верхний угол (где шкала удачи в бою)
  onEnemyDeath(e) {
    const hud = this.layout.hud;
    anim.luckSparks(this, anim.chestPoint(e), { x: this.layout.W - 200, y: hud.top + hud.h / 2 }, () => {
      fx.ring(this, this.layout.W - 200, hud.top + hud.h / 2, { size: 70, tint: CONFIG.colors.gold, ms: CONFIG.anim.enemyDeath.pulseMs, depth: 9600 });
    });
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

  // --- Лидер: оружие, костюм, скиллы, ульта ---
  setLeaderWeapon(key) {
    CONFIG.leader.weapon = key;
    this.leader?.equipWeapon(key);
  }

  setLeaderCostume(key) { CONFIG.leader.costume = key; this.leader?.setGear(CONFIG.leader); }
  setLeaderNecklace(key) { CONFIG.leader.necklace = key; this.leader?.setGear(CONFIG.leader); }

  get leaderId() { return CONFIG.party.find((id) => CONFIG.heroes[id].leader); }
  get leader() { return this.units[this.leaderId]; }

  // Облик лидера (Aren / Mira): герой пересобирается с другим ригом, экипировка та же
  setLeaderLook(look) {
    if (CONFIG.leader.look === look) return;
    CONFIG.leader.look = look;
    const id = this.leaderId, old = this.units[id];
    if (!id) return;
    old?.destroy();
    this.units[id] = new Unit(this, id, CONFIG.heroes[id], 'hero', this.placeFor(id));
  }

  // Риг оружия: у лидера с поправками надетого оружия — они, иначе sprites.*.weapon
  weaponBranch(u) {
    if (!CONFIG.sprites[u.tex]?.weapon) return null;
    const rig = u.def.leader && u.weaponKey ? CONFIG.weapons[u.weaponKey].rig : null;
    return rig && Object.keys(rig).length ? `weapons.${u.weaponKey}.rig` : `sprites.${u.tex}.weapon`;
  }

  // Скилл лидера type (volley | tornado): надевает нужный посох и играет по врагу стенда
  async leaderSkill(type) {
    const key = Object.keys(CONFIG.weapons).find((k) => CONFIG.weapons[k].skill.type === type);
    if (!key) return;
    if (CONFIG.leader.weapon !== key) { this.setLeaderWeapon(key); this.panel.render(); }
    const a = this.units.aren, e = this.enemy, sk = CONFIG.weapons[key].skill, gold = this.goldPreview;
    if (!a?.alive) return;
    const hitE = () => e?.root.active && e.alive && anim.hit(e, { from: a });
    const g = this.stage.ground;
    if (type === 'volley') {
      const p = e?.alive ? anim.chestPoint(e) : { x: this.layout.W * 0.7, y: (g.top + g.bottom) / 2 - 60 };
      const fy = e?.alive ? e.y : (g.top + g.bottom) / 2;
      const spread = CONFIG.anim.volley.spread * sk.radius * 0.5;
      const pts = Array.from({ length: sk.leaves }, (_, i) => ({ x: p.x + (i === 0 ? 0 : i % 2 ? -spread : spread), y: p.y + Phaser.Math.Between(-8, 8), floorY: fy }));
      return anim.leafVolley(a, { points: pts, radius: sk.radius, staggerMs: sk.staggerMs, gold, onLeaf: hitE });
    }
    const row = formation.depthOf(g, CONFIG.formation.enemyGrid.lanes[0]);
    const x0 = this.units.haldor.frameRect().right + CONFIG.anim.tornado.startGap;
    return anim.windCast(a, {
      x0, x1: this.layout.W - 30, y: row.y, rowScale: row.scale,
      durationMs: sk.durationMs, tickMs: sk.tickMs, hitHalfW: sk.hitHalfW, gold,
      onTick: (x, half) => { if (e?.alive && Math.abs(e.x - x) <= half) hitE(); },
    });
  }

  // Скилл Haldor: удар щитом, волна по полу до врага стенда (+ waveCols колонок), враг получает тяжёлый удар
  bashWave() {
    return this.runAs('haldor', (h, f) => anim.shieldBash(h, {
      target: f, power: CONFIG.anim.melee.bashPower,
      onImpact: () => {
        const ab = CONFIG.heroes.haldor.ability, tip = h.tipWorld ?? anim.chestPoint(h);
        const colW = (f?.frameRect().width ?? 90) * CONFIG.formation.enemyGrid.colGap;
        const lanesY = CONFIG.formation.enemyGrid.lanes.map((t) => formation.depthOf(this.stage.ground, t).y);
        const frontX = f?.alive ? f.x : tip.x + 120;
        const size = anim.shieldWaveSize({ x: tip.x, y: h.y, frontX, colW, waveCols: ab.waveCols, lanesY });
        const sb = CONFIG.anim.shieldBash;
        anim.shieldWave(this, {
          x: tip.x, y: h.y, ...size, dir: h.facingDir, gold: this.goldPreview, targets: f?.alive ? [f] : [],
          onReach: (e) => {
            if (!e.root.active || !e.alive) return;
            h.heavyHit = { knockMul: sb.knockMul, squashMul: sb.squashMul };
            anim.hit(e, { from: h });
            h.heavyHit = null;
          },
        });
      },
    }));
  }

  // Скилл Naia: сгусток во врага стенда (или в точку), лужа под ним, враг мокрый
  orbNaia() {
    const ab = CONFIG.heroes.naia.ability, g = this.stage.ground;
    return this.runAs('naia', (h, f) => anim.staffCast(h, {
      target: f, point: f ? null : { x: this.layout.W * 0.7, y: (g.top + g.bottom) / 2 - 60 }, kind: 'water', scale: 1.5, gold: this.goldPreview,
      orb: { floorY: f?.alive ? f.y : (g.top + g.bottom) / 2, radius: ab.radius },
      onImpact: () => { if (f?.root.active && f.alive) { anim.hit(f, { from: h }); f.setWet(ab.wet.ms, ab.wet.slow); } },
    }));
  }

  async wetEnemy() {
    const e = this.enemy, w = CONFIG.heroes.naia.ability.wet;
    if (!e?.alive) return;
    e.setWet(w.ms, w.slow);
    await new Promise((r) => this.time.delayedCall(w.ms, r));
  }

  starfall() {
    const a = this.units.aren;
    if (!a?.alive) return Promise.resolve();
    return anim.starfall(a, {
      targets: this.foes(a), mantle: CONFIG.leader.costume === 'mantle', gold: this.goldPreview,
      onStar: (t) => {
        if (!t.root.active || !t.alive) return;
        anim.hit(t, { from: a, crit: true });
        fx.floatNumber(this, t.x, t.y - t.height - 10, `${CONFIG.ult.damage}`, 'big');
      },
    });
  }

  // --- Действия-обёртки ---
  // Действие конкретного героя по текущей цели-врагу (или по слайму)
  runAs(heroId, fn) {
    const h = this.units[heroId];
    if (!h?.alive) return Promise.resolve();
    let f = this.units[this.target];
    if (!f || f.side === h.side || !f.alive) f = this.enemy?.alive ? this.enemy : null;
    return fn(h, f);
  }

  // Лечение Aren: цель — выбранный герой (если цель не герой — Haldor); если цель целая, сначала ранить
  async healAren() {
    const a = this.units.aren;
    let t = this.units[this.target];
    if (!t || t.side !== 'hero' || !t.alive) t = this.units.haldor;
    if (t.hp >= t.maxHp) t.hp = Math.round(t.maxHp * 0.55);
    await anim.heal(a, { target: t, onImpact: () => t.heal(40) });
  }

  async knockout(u) {
    if (!u.alive) return;
    if (u.side === 'enemy') return this.enemyDeath();
    u.alive = false;
    u.hpBar.clear();
    await anim.knockout(u);
    await new Promise((r) => this.time.delayedCall(700, r));
    await anim.revive(u);
  }

  // Походка текущего врага туда и обратно: два захода по moveDist
  async gait() {
    const e = this.enemy;
    if (!e?.alive || !e.root.active) return;
    e.gaitDir = -(e.gaitDir ?? -1);
    const dist = anim.moveDist(e) * 1.5;
    await anim.move(e, { dx: e.gaitDir * dist, durationMs: (dist / e.def.speed) * 1000 });
  }

  async slimeJump() {
    const s = this.enemy;
    if (!s?.alive || !s.root.active) return;
    // Туда и обратно, чтобы слайм не уходил со сцены
    s.jumpDir = -(s.jumpDir ?? -1);
    await anim.slimeJump(s, { dx: s.jumpDir * CONFIG.anim.slimeJump.hopDist });
  }

  // --- Слайм-сетка (anim.jelly) ---
  jellyIdle() {
    const s = this.units.slime ?? this.enemy;
    return s ? anim.idle(s) : null;
  }

  async jellyDent() {
    const s = this.units.slime ?? this.enemy;
    if (!s?.alive || !s.root.active) return;
    s.dentDir = -(s.dentDir ?? 1);
    // Фиктивный атакующий слева или справа от слайма
    await anim.hit(s, { from: { x: s.x - s.dentDir * 100, root: { active: false } } });
  }

  jellyToggle() {
    CONFIG.anim.jelly.mesh = !CONFIG.anim.jelly.mesh;
    const type = this.enemyType, old = this.units[type];
    if (old) old.destroy();
    this.units[type] = this.makeEnemy(type);
    this.floatText(CONFIG.view.width / 2, this.layout.hud.top + this.layout.hud.h + 40, CONFIG.anim.jelly.mesh ? 'сетка' : 'твины', CONFIG.colors.text);
  }

  async enemyDeath() {
    const s = this.enemy, type = this.enemyType;
    if (!s?.alive) return;
    s.die();
    await new Promise((r) => this.time.delayedCall(900, r));
    if (this.enemyType === type && this.units[type] === s) this.units[type] = this.makeEnemy(type);
  }

  // --- Враги ---
  get enemy() { return this.units[this.enemyType]; }

  makeEnemy(type) {
    const e = new Unit(this, type, CONFIG.enemies[type], 'enemy', this.placeFor(type));
    e.slot = 0;
    return e;
  }

  // Показать врага другого типа (старый убирается); выбор и цель переходят на него
  showEnemy(type) {
    const old = this.enemyType;
    if (this.units[old]?.root.active) this.units[old].destroy();
    delete this.units[old];
    this.enemyType = type;
    this.units[type] = this.makeEnemy(type);
    if (this.selected === old || !this.units[this.selected]) this.selected = type;
    if (this.target === old || !this.units[this.target]) this.target = type;
    return this.units[type];
  }

  // Кнопки «кабан / страж: шаг / атака / удар по нему / выбывание»: показать моба (если на стенде другой враг) и проиграть действие
  bruteAction(kind, type = 'brute') {
    if (this.enemyType !== type || !this.enemy?.alive) this.showEnemy(type);
    this.enemyAction(kind);
  }

  // Кнопки группы «Враги»: атака по Haldor, попадание по врагу, смерть
  enemyAction(kind) {
    if (!this.enemy) return;
    this.selected = this.enemyType;
    if (kind === 'attack') { if (this.units[this.target]?.side !== 'hero') this.target = CONFIG.party[0]; this.play('own'); }
    else if (kind === 'gait') this.play('gait');
    else if (kind === 'hit') { if (this.units[this.target]?.side !== 'hero') this.target = CONFIG.party[0]; this.play('hit'); }
    else this.play('enemyDeath');
  }

  // Своя атака персонажа: anim[def.attackAnim] по цели (для врага — по герою)
  ownAttack(u, t) {
    const fn = anim[u.def.attackAnim];
    if (!fn || !u.alive) return Promise.resolve();
    if (!t || t.side === u.side || !t.alive) t = u.side === 'enemy' ? this.units[CONFIG.party[0]] : this.enemy;
    return fn(u, { target: t, kind: u.def.projectile, onImpact: () => t?.root.active && t.alive && anim.hit(t, { from: u }) });
  }

  // Ветка чисел для своей атаки: тяжёлый выпад, снаряд каста или anim.<attackAnim>
  attackBranch(u) {
    const a = u.def.attackAnim;
    if (a === 'lunge' && u.def.heavy) return 'anim.lungeHeavy';
    if (a === 'cast' && u.def.projectile) return `anim.projectiles.${u.def.projectile}`;
    return CONFIG.anim[a] ? `anim.${a}` : null;
  }

  floatText(x, y, str, color, size = 26) {
    const t = this.add.text(x, y, str, {
      fontFamily: FONT, fontSize: `${size}px`, color, stroke: CONFIG.colors.textStroke, strokeThickness: 5, resolution: 2,
    }).setOrigin(0.5).setDepth(7000);
    this.tweens.add({ targets: t, y: y - 46, alpha: 0, duration: 760, ease: 'Sine.Out', onComplete: () => t.destroy() });
  }

  update(time, delta) {
    debugFrame(delta);
    const ts = this.tweens.timeScale;
    if (this.autoScroll) this.stage.scrollX += delta * ts * 0.18;
    this.stage.update(delta * ts);
    // Ряды следуют за землёй (x не трогаем — прыжки двигают слайма)
    // Места следуют за землёй и глубиной (x слайма не трогаем — его двигают прыжки)
    for (const [id, u] of Object.entries(this.units)) {
      const p = this.placeFor(id);
      u.setPlace(u.side === 'enemy' ? { ...p, x: u.x } : p);
    }
    for (const u of Object.values(this.units)) u.sync(delta);
    this.syncRef();
    this.drawOverlay();
  }

  // Референс рига (config.rig.*.ref — цельная картинка): полупрозрачно поверх героя или рядом, тот же рост на экране.
  // refMode: off | over | side (кнопка «референс» в группе «Риг»).
  syncRef() {
    this.refImgs ??= {};
    for (const [id, u] of Object.entries(this.units)) {
      const r = u.rigCfg?.ref;
      let im = this.refImgs[id];
      if (!r || !this.refMode || this.refMode === 'off' || !u.root.active) { im?.setVisible(false); continue; }
      if (!im || im.texture.key !== r.texture) { im?.destroy(); im = this.refImgs[id] = this.add.image(0, 0, r.texture); }
      const box = formation.opaqueBox(this, r.texture);
      const h = CONFIG.formation.heroHeight * this.layout.scene.h * (u.sp.height ?? 1) * u.rowScale;
      const k = h / (r.foot.y * box.texH - box.y0);
      const side = this.refMode === 'side';
      im.setVisible(true).setOrigin(r.foot.x, r.foot.y).setScale(k)
        .setPosition(u.x + (side ? -box.w * k * 1.05 : 0), u.y).setAlpha(side ? 1 : 0.45).setDepth(u.y + (side ? 0 : 3000));
    }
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
    // Допустимые глубины [min, max]
    const D = CONFIG.formation.depth;
    for (const t of [D.min, D.max]) { const y = gr.top + (gr.bottom - gr.top) * t; g.lineStyle(1, 0x8fd0e8, 0.6).lineBetween(0, y, W, y); }
    // Зона появления искр (внутри полосы сцены)
    const s = this.layout.scene, z = CONFIG.sparks.zone;
    const zy = s.top + s.h * z.yMinFrac + CONFIG.sparks.glowRadius;
    g.lineStyle(2, 0xe4c16b, 0.35).strokeRect(z.xMin, zy, z.xMax - z.xMin, s.bottom - z.yMaxPad - zy);
    for (const u of Object.values(this.units)) {
      if (!u.root.active) continue;
      const b = u.bodyBounds();
      g.lineStyle(1, 0xffffff, 0.7).strokeRect(b.x, b.y, b.width, b.height);
      // Зона касания героя 1.5× (под щит-угрозу)
      if (u.side === 'hero') g.lineStyle(1, 0xd8f3a0, 0.5).strokeRect(b.centerX - b.width * 0.75, b.centerY - b.height * 0.75, b.width * 1.5, b.height * 1.5);
      g.lineStyle(2, 0xff5a3c, 1).lineBetween(u.x - 8, u.y, u.x + 8, u.y).lineBetween(u.x, u.y - 8, u.x, u.y + 8);
      // Риг оружия: grip (голубой) и tip (розовый)
      const gp = u.gripWorld, tp = u.tipWorld;
      if (gp) g.fillStyle(0x6fd3ff, 1).fillCircle(gp.x, gp.y, 5);
      if (tp) g.fillStyle(0xff6fd8, 1).fillCircle(tp.x, tp.y, 5);
      // Точка броска без оружия (sprites.*.hand) — голубая, ядро стража (sprites.*.core) — медовая
      if (u.sp.hand) { const h = anim.handPoint(u); g.fillStyle(0x6fd3ff, 1).fillCircle(h.x, h.y, 5); }
      const cw = u.coreWorld;
      if (cw) g.fillStyle(0xe4c16b, 1).fillCircle(cw.x, cw.y, 5);
      // Риг из частей: pivot каждой части (жёлтый) и центр наклона корпуса hip (зелёный)
      if (u.rig) {
        const m = u.rig.c.getWorldTransformMatrix();
        for (const p of u.rig.parts) {
          const q = m.transformPoint(p.main.x, p.main.y);
          g.fillStyle(0xffd23c, 1).fillCircle(q.x, q.y, 4);
        }
        const F = u.rig.foot, H = u.rig.cfg.torso.hip;
        const hq = m.transformPoint(H.x - F.x, H.y - F.y);
        g.fillStyle(0x7dff7d, 1).fillCircle(hq.x, hq.y, 4);
      }
    }
  }
}
