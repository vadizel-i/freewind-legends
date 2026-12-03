import { CONFIG } from '../config.js';
import * as sfx from '../audio/sfx.js';
import { track, debugFrame } from '../analytics.js';
import { Unit } from '../battle/Unit.js';
import { SparkSystem } from '../battle/Sparks.js';
import { AUTO } from '../playtest.js';
import { HeroCard, UltCard } from '../ui/HeroCard.js';
import { Hud } from '../ui/Hud.js';
import { computeLayout } from '../battle/layout.js';
import { Stage } from '../battle/Stage.js';
import * as anim from '../battle/anim.js';
import * as fx from '../battle/fx.js';
import * as formation from '../battle/formation.js';
import { playMusic } from '../audio/music.js';
import { STATE, loadout, levelMul, unlockUlt } from '../state.js';
import { Hints } from '../ui/Hint.js';
import { scriptFor, routeFor } from '../script.js';
import { computeLuck } from './ResultScene.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';

export class BattleScene extends Phaser.Scene {
  constructor() { super('Battle'); }

  // data.type — тип похода из лагеря (config.expedition.types): задаёт бонус удачи и минимум редкости сундука и
  // маршрут (config.routes). data.jump — отладка (?debug): 'result' — сразу к итогам (jumpChest — редкость сундука),
  // 'boss' — сразу к боссу.
  init(data) {
    this.runType = data?.type ?? 'normal';
    this.jump = data?.jump ?? null;
    this.jumpChest = data?.jumpChest ?? null;
  }

  create() {
    // Поход из сценария (config.script[N]): волны, маршрут по типу похода (config.routes), музыка маршрута
    this.script = scriptFor(STATE.run);
    this.route = routeFor(this.runType);
    this.waves = CONFIG.waveSets[this.script.waves] ?? CONFIG.waves;
    playMusic(this, this.route.music);
    this.state = 'fight';
    this.score = 0;
    this.streak = 0;
    this.stats = { perfect: 0, good: 0, miss: 0 };
    this.waveIndex = -1;
    this.clutch = null;
    this.spawning = false;
    this.enemies = [];
    this.ladder = [];
    this.startedAt = this.time.now;

    // Карточки — по фактическому набору (SPEC §14), поверх сцены (без панели)
    this.noPanel = this.plannedCards() === 0;   // полоса сцены без карточек (поход 1) — до низа; с карточками формация прежняя, карточки лежат поверх низа фона
    this.layout = computeLayout(this);
    this.stage = new Stage(this, this.layout, this.bgForWave(0));
    this.marching = false;
    this.bossActive = false;

    // Отряд, уровни и экипировка — из state (src/state.js)
    this.party = STATE.party.filter((id) => CONFIG.heroes[id]);
    this.loadout = loadout();
    this.runNo = STATE.run;
    this.noLose = this.runNo <= CONFIG.meta.noLoseRuns;
    this.heroes = this.party.map((id) => new Unit(this, id, this.heroDef(id), 'hero', this.heroPlace(id)));
    // Карточки — по фактическому составу (SPEC §14): герой со скиллом (у лидера — скилл надетого посоха; без оружия
    // карточки нет) + ульта, только если открыта (STATE.ultUnlocked)
    this.cards = this.heroes.filter((h) => h.ability).map((h) => new HeroCard(this, h, (u) => this.press('card', this.castAbility(u))));
    this.leader = this.heroes.find((h) => h.def.leader) ?? null;
    this.ultCard = CONFIG.hud.showUlt && STATE.ultUnlocked && this.leader ? new UltCard(this, this.leader, () => this.press('ult', this.castUlt())) : null;
    this.hints = new Hints(this, this.hintTargets());
    this.sparks = new SparkSystem(this, (...a) => this.onSparkResult(...a));
    this.sparks.enabled = !AUTO;   // ?mode=auto: искр нет, их роль играет виртуальный слот (updateAuto)
    this.autoAcc = { slot: 0, perfect: 0, pts: 0, ultAt: 0 };

    this.createHud();
    this.prewarmText();
    this.applyLayout();
    this.input.on('pointerdown', (p) => this.onPointerDown(p));
    this.scale.on('resize', this.onResize, this);
    this.events.once('shutdown', () => this.scale.off('resize', this.onResize, this));

    track('run_start', { run: this.runNo, type: this.runType, waves: this.waves.length, party: this.party.join(',') });
    if (this.jump === 'result') {
      this.score = Math.round(CONFIG.hud.luckMax * 0.6);
      this.time.delayedCall(500, () => this.endRun('win'));
    } else if (this.jump === 'boss') {
      this.time.delayedCall(500, () => this.startBoss());
    } else this.time.delayedCall(700, () => this.startWave(0));
  }

  // Сколько карточек будет в бою (до создания героев): герои отряда со скиллом, лидер — если надет посох, ульта — если открыта
  plannedCards() {
    const heroes = STATE.party.filter((id) => CONFIG.heroes[id]);
    const n = heroes.filter((id) => (CONFIG.heroes[id].leader ? !!STATE.equipped.weapon : !!CONFIG.heroes[id].ability)).length;
    return n + (CONFIG.hud.showUlt && STATE.ultUnlocked && heroes.some((id) => CONFIG.heroes[id].leader) ? 1 : 0);
  }

  // Герой с учётом уровня (meta.levelMul): HP и урон автоатаки
  // и надетых шмоток (items.*.partyHpMul — дорожный плащ)
  heroDef(id) {
    const d = CONFIG.heroes[id], k = levelMul(id);
    const hpMul = this.gearItems().reduce((m, it) => m * (it.partyHpMul ?? 1), 1);
    // Лидер без оружия — ближний боец (config.leader.unarmed): те же melee/leash, что у Haldor, удар кулаком
    const bare = d.leader && !this.loadout.weapon ? CONFIG.leader.unarmed : null;
    return { ...d, ...(bare ?? {}), hp: Math.round(d.hp * k * hpMul), atk: (bare?.atk ?? d.atk) * k };
  }

  // Надетые шмотки лидера (config.items); без лидера в отряде пассивки не действуют
  gearItems() {
    if (!this.party.some((id) => CONFIG.heroes[id].leader)) return [];
    return ['weapon', 'necklace', 'costume'].map((s) => CONFIG.items[this.loadout[s]]).filter(Boolean);
  }

  // Пассивки шмоток в бою: реген отряда (items.*.regen), тихо, раз в tickMs
  updateGear(delta) {
    for (const it of this.gearItems()) {
      if (!it.regen) continue;
      this.regenAcc = (this.regenAcc ?? 0) + delta;
      if (this.regenAcc < it.regen.tickMs) continue;
      this.regenAcc -= it.regen.tickMs;
      for (const h of this.aliveHeroes()) h.heal(h.maxHp * it.regen.frac, { quiet: true });
    }
  }

  // Perfect: лечение всему отряду от шмоток (items.*.perfectHeal — ожерелье восстановления)
  gearPerfectHeal() {
    for (const it of this.gearItems()) {
      if (!it.perfectHeal) continue;
      for (const h of this.aliveHeroes()) if (h.hp < h.maxHp) h.heal(h.maxHp * it.perfectHeal);
    }
  }

  // ---------- Ход похода (config.run) ----------
  segmentForWave(i) { return this.route.segments.find((s) => s.waves?.includes(i)); }
  bgForWave(i) { return this.segmentForWave(i)?.bg ?? CONFIG.stage.background; }
  // Сегмент босса играется, только если его враг есть в config.enemies
  get bossSegment() {
    const s = this.route.segments.find((x) => x.boss);
    return s && CONFIG.enemies[s.enemy] ? s : null;
  }

  // Ряды следуют за землёй (при смене фона плавно сдвигаются вместе с ней)
  placeUnits() {
    const sq = formation.squadPlaces(this, this.layout, this.stage.ground);
    // Милишник может выйти из строя вперёд на advance (держит контакт с врагом)
    this.heroes.forEach((h) => h.setPlace({ ...sq[h.id], x: sq[h.id].x + (h.advance ?? 0) }));
    this.enemies.forEach((e) => e.setPlace(this.enemyPlace(e.slot, e.x, e.ladderPos, e.id)));
  }

  // ---------- Раскладка ----------
  heroPlace(id) {
    return formation.squadPlaces(this, this.layout, this.stage.ground)[id];
  }

  // entry — слот сетки, закреплённый за врагом; ждущий за краем стоит на средней дорожке
  // type — свой масштаб тела (в волне бывают разные враги; сетка считается по самому широкому)
  enemyPlace(slotIndex, x, entry = this.ladder[slotIndex], type = null) {
    const p = entry ?? this.ladder[0];
    const d = formation.depthOf(this.stage.ground, p.t);
    const bodyScale = type ? formation.bodyScaleFor(this, this.layout, CONFIG.enemies[type]) : p.bodyScale;
    return { x, y: d.y, row: d, bodyScale };
  }

  // Слоты карточек: ряд по центру у низа экрана (над safe-area), по фактическому составу; не влезает — карточки уже.
  cardRects() {
    const C = CONFIG.ui.card, W = this.layout.W;
    const n = this.cards.length + (this.ultCard ? 1 : 0);
    const k = Math.min(1, (W - C.margin * 2 - C.gap * (n - 1)) / Math.max(1, n * C.w));
    const w = C.w * k, h = C.h * k;
    const y = this.layout.H - this.layout.safeBottom - C.bottom - h / 2;
    const x0 = (W - (n * w + (n - 1) * C.gap)) / 2;
    return Array.from({ length: n }, (_, i) => ({ x: x0 + i * (w + C.gap) + w / 2, y, w, h }));
  }

  onResize() {
    this.layout = computeLayout(this);
    this.stage.relayout(this.layout);
    this.applyLayout();
  }

  applyLayout() {
    if (this.ladderSpec) {
      this.setLadder(this.ladderSpec.type, this.ladderSpec.n);
      this.aliveEnemies().forEach((e) => { if (e.slot != null && this.ladder[e.slot]) e.ladderPos = this.ladder[e.slot]; });
    }
    this.placeUnits();
    const rects = this.cardRects();
    this.cards.forEach((c, i) => c.place(rects[i]));
    this.ultCard?.place(rects[rects.length - 1]);
    this.layoutHud();
  }

  // ---------- Подсказки первого раза (src/ui/Hint.js) ----------
  // Цель каждой подсказки задана здесь, в одном месте: { x, y, r } или null, если цели сейчас нет.
  hintTargets() {
    const H = CONFIG.hints;
    const spark = (heal) => () => {
      const s = this.sparks?.list.find((o) => (o.kind === 'heal') === heal);
      return s ? { x: s.x, y: s.y, r: H.spark.r } : null;
    };
    // Цель — центр проёма ниши (card.focus)
    const card = (get, id) => () => {
      const c = get(), f = c?.focus;
      return f ? { x: f.x, y: f.y, r: H[id].r } : null;
    };
    return {
      spark: spark(false),
      heal: spark(true),
      luck: () => ({ ...this.hud.luckTarget(), r: H.luck.r }),
      card: card(() => this.cards.find((c) => c.ready), 'card'),
      ult: card(() => this.ultCard, 'ult'),
    };
  }

  // Новая искра: первая в игре и лечащая получают подсказку
  onSparkSpawn(spark) {
    if (spark.kind === 'heal') this.hints.offer('heal', () => this.state === 'fight' && this.sparks.list.some((o) => o.kind === 'heal'));
    else this.hints.offer('spark', () => this.state === 'fight');
  }

  // Тап по карточке: если способность сработала — подсказка этой карточки выполнена
  press(id, ok) {
    if (ok) this.hints.done(id);
    return ok;
  }

  // ---------- HUD (src/ui/Hud.js): тропа похода слева, удача справа ----------
  createHud() {
    this.hud = new Hud(this, { waves: this.waves.length, boss: !!this.bossSegment });
  }

  layoutHud() { this.hud.layout(this.layout); }

  updateHud() {
    this.hud.update({
      waveIndex: this.waveIndex, waveCleared: !!this.waveCleared, bossActive: this.bossActive,
      score: this.score, streak: this.streak, mult: this.comboMult(),
    });
  }

  // ---------- Волны ----------
  startWave(i) {
    if (this.state !== 'fight') return;
    this.waveIndex = i;
    this.waveCleared = false;
    this.spawning = true;
    this.waveStartedAt = this.time.now;
    const w = this.waves[i];
    const queue = w.spawns.flatMap((s) => Array(s.count).fill(s.type));
    // Сетка — по самому широкому врагу волны, чтобы крупные не наезжали на соседей
    const widest = [...new Set(queue)].reduce((a, b) =>
      (formation.halfWidth(this, this.layout, CONFIG.enemies[b], 1) > formation.halfWidth(this, this.layout, CONFIG.enemies[a], 1) ? b : a));
    this.setLadder(widest, queue.length);
    this.banner(`${CONFIG.text.wave} ${i + 1}/${this.waves.length}`);
    sfx.play('wave_start');
    this.hud.waveStart(i);
    queue.forEach((type, k) => {
      this.time.delayedCall(k * w.spawnGapMs, () => {
        if (this.state !== 'fight') return;
        this.spawnEnemy(type);
        if (k === queue.length - 1) this.spawning = false;
      });
    });
  }

  // Сетка врагов под размер волны (пересчитывается при смене раскладки)
  setLadder(type, n) {
    this.ladderSpec = { type, n };
    this.ladder = formation.enemyGrid(this, this.layout, this.stage.ground, type, n);
  }

  // Первый свободный слот сетки (порядок: середина → ближняя → дальняя); нет — null
  freeSlot() {
    const busy = new Set(this.aliveEnemies().map((e) => e.slot));
    const i = this.ladder.findIndex((_, k) => !busy.has(k));
    return i < 0 ? null : i;
  }

  claimSlot(e) {
    e.slot = this.freeSlot();
    e.ladderPos = e.slot == null ? null : this.ladder[e.slot];
  }

  spawnEnemy(type) {
    const d = CONFIG.enemies[type];
    // Свободный слот; если поле заполнено (formation.maxOnField) — ждёт за краем, пока слот не освободится
    const slot = this.freeSlot();
    const e = new Unit(this, type, d, 'enemy', this.enemyPlace(slot, CONFIG.formation.spawnX * this.layout.W, undefined, type));
    e.slot = slot;
    e.ladderPos = slot == null ? null : this.ladder[slot];
    this.enemies.push(e);
    return e;
  }

  onWaveCleared() {
    this.waveCleared = true;
    track('wave_complete', { wave: this.waveIndex + 1, ms: Math.round(this.time.now - this.waveStartedAt) });
    const last = this.waveIndex + 1 >= this.waves.length;
    if (this.bossActive || (last && !this.bossSegment)) { this.endRun('win'); return; }
    if (last) { this.startBoss(); return; }
    this.startMarch(this.waveIndex + 1);
  }

  // Марш между волнами: фон разгоняется и тормозит, герои шагают на месте,
  // смена фона по config.run, следующая группа выходит, пока фон тормозит.
  startMarch(next) {
    const R = CONFIG.run;
    this.marching = true;
    if (!R.sparksDuringMarch) this.sparks.paused = true;
    this.aliveHeroes().forEach((h) => anim.step(h));
    const bg = this.bgForWave(next);
    if (bg !== this.stage.bgId) this.time.delayedCall(R.marchMs * R.bgChangeAt, () => this.stage.changeBackground(bg));
    this.hud.advanceTo(next, R.marchMs);
    this.time.delayedCall(CONFIG.wavePauseMs, () => this.startWave(next));
    this.stage.march().then(() => {
      this.marching = false;
      this.sparks.paused = false;
      this.aliveHeroes().forEach((h) => anim.idle(h));
    });
  }

  // Вход босса: фон босса, пауза, тяжёлое приземление.
  async startBoss() {
    const seg = this.bossSegment;
    this.waveIndex = this.waves.length;
    this.waveCleared = false;
    this.bossActive = true;
    this.spawning = true;
    this.sparks.paused = true;
    track('boss_reached', { run: this.runNo });
    playMusic(this, 'boss');
    this.hud.bossStart(CONFIG.stage.changeMs + CONFIG.run.bossPauseMs);
    await this.stage.changeBackground(seg.bg);
    await new Promise((r) => this.time.delayedCall(CONFIG.run.bossPauseMs, r));
    if (this.state !== 'fight') return;
    this.setLadder(seg.enemy, 1);
    const e = this.spawnEnemy(seg.enemy);
    e.x = e.ladderPos.x;
    e.busyUntil = this.time.now + 1500;
    this.banner(CONFIG.text.boss);
    await anim.bossEntry(e);
    this.spawning = false;
    this.sparks.paused = false;
  }

  // Смерть врага: искры удачи летят по дуге в шкалу, шкала коротко пульсирует.
  onEnemyDeath(e) {
    anim.luckSparks(this, anim.chestPoint(e), this.hud.luckTarget(), () => this.hud.luckHit());
  }

  // ---------- Цели ----------
  aliveHeroes() { return this.heroes.filter((h) => h.alive); }
  aliveEnemies() { return this.enemies.filter((e) => e.alive); }

  frontHero() {
    const alive = this.aliveHeroes();
    return alive.reduce((a, b) => (b.x > a.x ? b : a), alive[0]);
  }

  frontEnemy() {
    const alive = this.aliveEnemies().filter((e) => e.x < this.layout.W - 20);
    return alive.reduce((a, b) => (b.x < a.x ? b : a), alive[0]);
  }

  // Передний враг каждой дорожки (по ladderPos.t) среди стоящих на экране
  laneFronts() {
    const best = new Map();
    for (const e of this.aliveEnemies()) {
      if (!this.onScreen(e)) continue;
      const key = e.ladderPos ? e.ladderPos.t.toFixed(2) : Math.round(e.y);
      const b = best.get(key);
      if (!b || e.x < b.x) best.set(key, e);
    }
    return [...best.values()];
  }

  mostWounded() {
    const hurt = this.aliveHeroes().filter((h) => h.hp < h.maxHp);
    return hurt.reduce((a, b) => (b.hpRatio < a.hpRatio ? b : a), hurt[0]);
  }

  densestEnemy(radius) {
    let best = null, bestN = -1;
    // Только враги на экране (ждущие за краем не цель)
    for (const e of this.aliveEnemies().filter((o) => o.x < this.layout.W - 20)) {
      const n = this.aliveEnemies().filter((o) => Phaser.Math.Distance.Between(e.x, e.y, o.x, o.y) <= radius).length;
      if (n > bestN) { best = e; bestN = n; }
    }
    return best;
  }

  // ---------- Основной цикл ----------
  update(time, delta) {
    debugFrame(delta);
    this.stage.update(delta);
    this.placeUnits();
    if (this.state === 'fight') {
      this.updateEnemies(time, delta);
      this.updateHeroes(time, delta);
      this.updateGear(delta);
      this.sparks.update(time);
      if (AUTO) this.updateAuto(time, delta);
      this.enemies = this.enemies.filter((e) => e.alive || e.sprite.active);
      if (!this.spawning && !this.waveCleared && this.waveIndex >= 0 && this.aliveEnemies().length === 0) this.onWaveCleared();
      if (this.aliveHeroes().length === 0) this.endRun('lose');
    }
    for (const c of this.cards) c.update();
    if (this.state !== 'end') this.ultCard?.update();   // после run_end карточка гаснет (endRun), update вернул бы ей альфу
    if (this.state !== 'end') {   // после run_end подсказки не предлагаем: под итогами они висели над карточкой
      if (this.cards.some((c) => c.ready)) this.hints.offer('card', () => this.state !== 'end' && this.cards.some((c) => c.ready));
      if (this.ultCard?.ready) this.hints.offer('ult', () => this.state !== 'end' && !!this.ultCard?.ready);
    }
    for (const u of this.heroes) u.sync(delta);
    for (const e of this.enemies) e.sync(delta);
    this.updateHud();
  }

  // ---------- Ближний бой (config.melee) ----------
  onScreen(u) { return u.x < this.layout.W - 20; }

  // Цель врага держится, пока жива; новая — по def.aggro: front — передний герой, nearest — ближайший.
  enemyTarget(e) {
    if (e.target?.alive) return e.target;
    const alive = this.aliveHeroes();
    if (!alive.length) return null;
    e.target = e.def.aggro === 'nearest'
      ? alive.reduce((a, b) => (Phaser.Math.Distance.Between(e.x, e.y, b.x, b.y) < Phaser.Math.Distance.Between(e.x, e.y, a.x, a.y) ? b : a))
      : this.frontHero();
    return e.target;
  }

  // Цель героя-милишника: держится, пока жива и на экране; новая — ближайший враг на экране.
  heroMeleeTarget(h) {
    if (h.target?.alive && this.onScreen(h.target)) return h.target;
    const list = this.aliveEnemies().filter((e) => this.onScreen(e));
    h.target = list.length
      ? list.reduce((a, b) => (Phaser.Math.Distance.Between(h.x, h.y, b.x, b.y) < Phaser.Math.Distance.Between(h.x, h.y, a.x, a.y) ? b : a))
      : null;
    return h.target;
  }

  // Ближайший впереди враг той же дорожки (стоят друг за другом, не насквозь)
  allyAhead(e) {
    let best = null;
    for (const o of this.aliveEnemies()) {
      if (o === e || !o.ladderPos || Math.abs(o.ladderPos.t - e.ladderPos.t) > 0.01 || o.x >= e.x) continue;
      if (!best || o.x > best.x) best = o;
    }
    return best;
  }

  // Удар по цели, если готов; урон в кадр контакта
  strike(u, t, time, onHit) {
    if (u.attackTimer < u.def.attackMs || u.isBusy(time)) return;
    u.attackTimer = 0;
    u.busyUntil = time + (u.side === 'hero' ? 800 : 500);
    anim[u.def.attackAnim](u, { target: t, kind: u.def.projectile, onImpact: () => u.alive && t.alive && onHit() });
  }

  hitHero(e, t) {
    const C = this.script.clutch;
    if (C && !this.clutch && e.id === C.enemy) { this.startClutch(e, t, C); return; }
    t.damage(e.def.atk, { from: e });
    if (!t.alive) track('hero_death', { hero: t.id, wave: this.waveIndex + 1 });
  }

  // ---------- Сценарный Clutch (SPEC §3, config.script[N].clutch) ----------
  // Первый удар мини-босса оставляет герою leaveHp × maxHp (ниже 25%; noLoseRuns не даёт упасть ниже 1 HP),
  // сразу появляется лечащая искра; тап в окно Perfect/Good лечит героя и даёт Clutch (очки в шкалу удачи).
  startClutch(e, t, C) {
    this.clutch = { hero: t, left: C.retries };
    const amount = t.hp - t.maxHp * C.leaveHp;
    t.damage(amount > 0 ? amount : e.def.atk, { from: e, crit: true });
    this.softShake();
    track('clutch_setup', { hero: t.id, hp: Math.round(t.hpRatio * 100) + '%' });
    this.time.delayedCall(450, () => this.spawnClutchSpark());
  }

  spawnClutchSpark() {
    const c = this.clutch;
    if (this.state !== 'fight' || !c?.hero.alive) return;
    if (AUTO) { this.onClutchSpark('perfect', c.hero.x, c.hero.y - c.hero.height * 0.5); return; }   // авто: лечение срабатывает само
    this.sparks.spawn(this.time.now, { kind: 'heal', target: c.hero });
  }

  onClutchSpark(result, x, y) {
    const C = this.script.clutch, c = this.clutch, h = c.hero;
    sfx.play(result === 'miss' ? 'spark_miss' : `spark_${result}`);
    if (result === 'miss') {
      // Не попали — искра появляется снова (retries раз): сцена Clutch не должна пропасть
      if (c.left > 0 && h.alive) { c.left--; this.time.delayedCall(700, () => this.spawnClutchSpark()); }
      return;
    }
    if (!AUTO) this.stats[result]++;
    this.hints.done('heal');
    this.streak++;
    const before = Math.round(h.hpRatio * 100);
    h.heal(h.maxHp * C.heal);
    this.score += C.score;
    sfx.play('heal');
    const fam = CONFIG.colors.fam.pistachio;
    fx.ring(this, h.x, h.y - h.height * 0.5, { size: 260, tint: fam.l, ms: 520, depth: 5001 });
    this.floatText(x, y - 56, `${CONFIG.text.clutch} +${C.score}`, '#c6f28a', 44);
    track('clutch', { hero: h.id, result, hpBefore: before + '%', score: this.score });
  }

  updateEnemies(time, delta) {
    if (!this.frontHero()) return;
    const W = this.layout.W, M = CONFIG.melee;
    // Перемещение своей походкой (def.move: stomp | glide | прыжок слайма), заход не длиннее anim.moveDist
    // Мокрый враг (скилл Naia) ходит и бьёт медленнее: e.speedMul
    const hop = (e, dist) => {
      const ms = Math.max(350, (dist / (e.def.speed * e.speedMul)) * 1000);
      e.busyUntil = time + ms;
      anim.move(e, { dx: -dist, durationMs: ms });
    };
    for (const e of this.aliveEnemies()) {
      if (!e.ladderPos) { this.claimSlot(e); if (!e.ladderPos) continue; }
      if (time < e.stunUntil) continue;
      e.attackTimer += delta * e.speedMul;
      const t = this.enemyTarget(e);
      if (!t) continue;
      if (e.def.melee) {
        // Милишник: прыжками прямо к цели и держит контакт; свою дорожку не обгоняет
        const gap = e.edgeGapTo(t);
        let room = gap - e.def.melee.reach;
        const ahead = this.allyAhead(e);
        if (ahead) room = Math.min(room, e.frameRect().x - ahead.frameRect().right - M.queueGap);
        if (room > M.tolerance) { if (!e.isBusy(time)) hop(e, Math.min(anim.moveDist(e), room)); continue; }
        if (gap <= e.def.melee.reach + M.tolerance) this.strike(e, t, time, () => this.hitHero(e, t));
        continue;
      }
      // Дальник: встаёт на свой слот сетки (не дальше правого края) и бьёт оттуда
      const half = (e.body.width * e.bodyScale * e.rowScale) / 2;
      const stopX = Math.min(e.ladderPos.x, W - CONFIG.formation.edgeMargin - half);
      if (e.x > stopX + 2) { if (!e.isBusy(time)) hop(e, Math.min(anim.moveDist(e), e.x - stopX)); continue; }
      this.strike(e, t, time, () => this.hitHero(e, t));
    }
  }

  updateHeroes(time, delta) {
    for (const h of this.aliveHeroes()) {
      h.attackTimer += delta;
      if (h.def.melee) { this.updateMeleeHero(h, time, delta); continue; }
      if (h.attackTimer < h.def.attackMs || h.isBusy(time)) continue;
      const t = this.frontEnemy();
      if (!t || t.x - h.x > h.def.range) { h.attackTimer = h.def.attackMs; continue; }
      this.strike(h, t, time, () => t.damage(h.def.atk, { from: h }));
    }
  }

  // Герой-милишник: идёт к цели (не дальше leash от места в строю) и держит контакт; без врагов — в строй.
  updateMeleeHero(h, time, delta) {
    const D = h.def.melee, M = CONFIG.melee;
    const t = this.heroMeleeTarget(h);
    const step = (D.moveSpeed * delta) / 1000;
    h.advance ??= 0;
    let moving = false;
    if (!t) {
      if (h.advance > 0.5) { h.advance = Math.max(0, h.advance - step); moving = true; }
    } else if (!h.isBusy(time)) {
      const gap = h.edgeGapTo(t);
      const want = Math.min(gap - D.reach, D.leash - h.advance);
      if (gap > D.reach + M.tolerance && want > 0.5) { h.advance += Math.min(step, want); moving = true; }
      else if (gap <= D.reach + M.tolerance) this.strike(h, t, time, () => t.damage(h.def.atk, { from: h }));
    }
    // Шаг во время движения (в марше шаг включает сам марш)
    if (moving !== !!h.walking && !this.marching) moving ? anim.step(h) : anim.idle(h);
    h.walking = moving;
  }

  softShake() {
    this.cameras.main.shake(CONFIG.fx.shakeMs, CONFIG.fx.shakeIntensity);
  }

  // ---------- Способности ----------
  // Бонус за тайминг (config.abilities.sparkBonus): на экране есть искра → сильнее и с золотой окантовкой.
  sparkBonus() {
    return !!CONFIG.abilities.sparkBonus && this.sparks.list.length > 0;
  }

  // Анимация способности перебивает автоатаку (урон автоатаки при этом не теряется).
  castAbility(hero) {
    if (this.state !== 'fight' || !hero.alive) return false;
    const ab = hero.ability;
    const bonus = this.sparkBonus();
    const dmg = (v) => Math.round(v * (bonus ? CONFIG.abilities.sparkBonusMul : 1));
    let targets = 0;
    hero.busyUntil = this.time.now + 700;

    if (ab.type === 'heal') {
      const t = this.mostWounded();
      if (!t) return false;
      targets = 1;
      anim.heal(hero, {
        target: t,
        onImpact: () => {
          const before = t.hp;
          const got = t.heal(ab.amount);
          track('heal_cast', { by: hero.id, target: t.id, amount: Math.round(got), hpBefore: Math.round((before / t.maxHp) * 100) + '%' });
        },
      });
    } else if (ab.type === 'bash') {
      // Передняя колонка: передний враг каждой дорожки; волна — по всем трём дорожкам (anim.shieldWave)
      const hit = this.laneFronts();
      if (!hit.length) return false;
      const front = hit.reduce((a, b) => (b.x < a.x ? b : a), hit[0]);
      if (front.x - hero.x > ab.reach) return false;
      anim.shieldBash(hero, {
        target: front, power: CONFIG.anim.melee.bashPower,
        onImpact: () => {
          const tip = hero.tipWorld ?? anim.chestPoint(front);
          if (bonus) fx.ring(this, tip.x, tip.y, { size: 190, tint: CONFIG.colors.fam.honey.m, alpha: 0.8, ms: 420 });
          const colW = front.frameRect().width * CONFIG.formation.enemyGrid.colGap;
          const lanesY = CONFIG.formation.enemyGrid.lanes.map((t) => formation.depthOf(this.stage.ground, t).y);
          const size = anim.shieldWaveSize({ x: tip.x, y: hero.y, frontX: front.x, colW, waveCols: ab.waveCols, lanesY });
          const heavy = { knockMul: CONFIG.anim.shieldBash.knockMul, squashMul: CONFIG.anim.shieldBash.squashMul };
          anim.shieldWave(this, {
            x: tip.x, y: hero.y, ...size, dir: hero.facingDir, gold: bonus, targets: hit,
            onReach: (e) => {
              if (!e.alive || this.state !== 'fight') return;
              hero.heavyHit = heavy;
              e.damage(dmg(ab.damage), { from: hero });
              hero.heavyHit = null;
              if (!e.alive) return;
              e.stunUntil = this.time.now + ab.stunMs;
              e.busyUntil = 0;
              anim.resetAct(e);
              this.tweens.getTweensOf(e).forEach((t) => t.stop());
              this.tweens.add({ targets: e, x: e.x + ab.knockback, duration: 260, ease: 'Quad.Out' });
            },
          });
        },
      });
      targets = hit.length;
    } else if (ab.type === 'splash') {
      // Водяной сгусток по самой плотной группе: урон по площади, лужа под группой, задетые мокрые (ab.wet)
      const c = this.densestEnemy(ab.radius);
      if (!c) return false;
      const cx = c.x, cy = c.y - c.height * 0.3;
      const hit = this.aliveEnemies().filter((e) => Phaser.Math.Distance.Between(cx, cy, e.x, e.y - e.height * 0.3) <= ab.radius);
      const floorY = hit.reduce((a, e) => a + e.y, 0) / Math.max(1, hit.length);
      anim.staffCast(hero, {
        point: { x: cx, y: cy }, kind: 'water', scale: 1.5, gold: bonus, orb: { floorY, radius: ab.radius },
        onImpact: () => {
          for (const e of hit) {
            if (!e.alive) continue;
            e.damage(dmg(ab.damage), { from: hero });
            if (ab.wet) e.setWet(ab.wet.ms, ab.wet.slow);
          }
        },
      });
      targets = hit.length;
    } else if (ab.type === 'volley') {
      const c = this.densestEnemy(ab.radius);
      if (!c) return false;
      const pts = this.volleyPoints(c, ab);
      hero.busyUntil = this.time.now + 1100;
      anim.leafVolley(hero, {
        points: pts, radius: ab.radius, staggerMs: ab.staggerMs, gold: bonus,
        onLeaf: (i) => {
          const p = pts[i];
          for (const e of this.aliveEnemies()) {
            const q = anim.chestPoint(e);
            if (Phaser.Math.Distance.Between(p.x, p.y, q.x, q.y) <= ab.radius) e.damage(dmg(ab.damage), { from: hero });
          }
        },
      });
      targets = new Set(pts.map((p) => p.unit)).size;
    } else if (ab.type === 'tornado') {
      const onField = this.aliveEnemies().filter((e) => this.onScreen(e));
      const front = this.frontHero();
      if (!onField.length || !front) return false;
      // Смерч едет по средней дорожке (enemyGrid.lanes[0]) от переднего героя до правого края
      const row = formation.depthOf(this.stage.ground, CONFIG.formation.enemyGrid.lanes[0]);
      const x0 = front.frameRect().right + CONFIG.anim.tornado.startGap;
      hero.busyUntil = this.time.now + 900;
      anim.windCast(hero, {
        x0, x1: this.layout.W - 30, y: row.y, rowScale: row.scale,
        durationMs: ab.durationMs, tickMs: ab.tickMs, hitHalfW: ab.hitHalfW, gold: bonus,
        onTick: (x, half) => {
          if (this.state !== 'fight') return;
          for (const e of this.aliveEnemies()) if (Math.abs(e.x - x) <= half) e.damage(dmg(ab.damage), { from: hero });
        },
      });
      targets = onField.length;
    }
    track('ability_cast', { hero: hero.id, ability: ab.type, targets, sparkBonus: bonus });
    return true;
  }

  // Точки залпа: листья по очереди в ближайших к центру группы врагов (грудь), лишние — со сдвигом рядом.
  volleyPoints(center, ab) {
    const dist = (e) => Phaser.Math.Distance.Between(e.x, e.y, center.x, center.y);
    const near = this.aliveEnemies().filter((e) => this.onScreen(e) && dist(e) <= ab.radius * 1.5).sort((a, b) => dist(a) - dist(b));
    const spread = CONFIG.anim.volley.spread * ab.radius;
    return Array.from({ length: ab.leaves }, (_, i) => {
      const e = near[i % near.length];
      const p = anim.chestPoint(e);
      const side = i < near.length ? 0 : ((i - near.length) % 2 ? 1 : -1);
      return { x: p.x + side * spread * 0.5, y: p.y + Phaser.Math.Between(-8, 8), floorY: e.y, unit: e };
    });
  }

  // Ульта «Звездопад» (config.ult): звёзды по всем врагам на экране; с мантией (leader.costume) — «Ветер звёзд».
  castUlt() {
    const u = this.leader;
    if (this.state !== 'fight' || !u?.alive) return false;
    const targets = this.aliveEnemies().filter((e) => this.onScreen(e));
    if (!targets.length) return false;
    const bonus = this.sparkBonus();
    const mantle = this.loadout.costume === 'mantle';
    const dmg = Math.round(CONFIG.ult.damage * (mantle ? CONFIG.ult.mantleMul : 1) * (bonus ? CONFIG.abilities.sparkBonusMul : 1));
    // Лидер занят до конца ульты (её длина зависит от паузы на кат-ин и hit-stop) — освобождается по окончании
    u.busyUntil = Infinity;
    anim.starfall(u, {
      targets, mantle, gold: bonus,
      onStar: (t) => { if (t.alive) t.damage(dmg, { crit: true, from: u, big: true }); },
    }).finally(() => { u.busyUntil = this.time.now + 150; });
    track('ability_cast', { hero: u.id, ability: mantle ? 'starfall_mantle' : 'starfall', targets: targets.length, sparkBonus: bonus });
    return true;
  }

  // ---------- Авто-режим (?mode=auto, config.playtest.auto) ----------
  // Раз в sparks.spawnEveryMs (пока искры были бы возможны) — виртуальный слот: очки в шкалу удачи как у среднего
  // ручного игрока, perfectRate слотов — «Perfect»: заряд ульты и лечение шмоток. Готовая ульта бьёт сама.
  updateAuto(time, delta) {
    const A = CONFIG.playtest.auto, a = this.autoAcc;
    if (!this.sparks.paused) {
      a.slot += delta / this.sparks.cfg.spawnEveryMs;
      while (a.slot >= 1) {
        a.slot -= 1;
        a.pts += A.scorePerSlot;   // в шкале — целые очки, дробь копится
        const whole = Math.floor(a.pts);
        a.pts -= whole;
        this.score += whole;
        a.perfect += A.perfectRate;
        if (a.perfect >= 1) { a.perfect -= 1; this.ultCard?.addCharge(); this.gearPerfectHeal(); }
      }
    }
    if (this.ultCard?.ready && time >= a.ultAt) {
      a.ultAt = time + A.ultRetryMs;
      this.ultCard.press();   // castUlt сам откажет, если врагов на экране нет
    }
  }

  // ---------- Искры ----------
  onPointerDown(p) {
    if (this.state === 'end') return;   // итоги и сундук — ResultScene поверх боя
    if (p.y >= this.layout.scene.bottom) return; // панель карточек обрабатывает сама
    this.sparks.tryHit(p.x, p.y, this.time.now);
  }

  comboMult() {
    const s = CONFIG.sparks;
    return Math.min(s.comboMax, 1 + s.comboStep * Math.max(0, this.streak - 1));
  }

  onSparkResult(result, x, y, dtMs, timeout, spark, side) {
    if (spark?.kind === 'heal') { this.onClutchSpark(result, x, y); return; }
    this.stats[result]++;
    const s = CONFIG.sparks;
    if (!(result === 'miss' && timeout)) sfx.play(`spark_${result}`);
    if (result === 'miss') {
      this.streak = 0;
      if (!timeout) this.floatText(x, y - 56, side === 'early' ? CONFIG.text.early : CONFIG.text.late, '#fff6dc', 32);   // подсказка, в какую сторону промах
    } else {
      const m0 = this.comboMult();
      this.streak++;
      if (this.comboMult() > m0) sfx.play('combo_up', { delay: 90 });
      const r = s[result];
      this.hints.done('spark');
      const gained = Math.round(r.score * this.comboMult());
      this.score += gained;
      const isP = result === 'perfect';
      if (isP) { this.ultCard?.addCharge(); this.gearPerfectHeal(); this.hints.offer('luck'); }
      this.floatText(x, y - 56, isP ? CONFIG.text.perfect : CONFIG.text.good, isP ? '#ffe9a6' : '#fff6dc', isP ? 40 : 32);
      const t = this.frontEnemy();
      if (t) {
        anim.projectile(this, { x, y }, anim.chestPoint(t), 'spark', {
          scale: isP ? 1.2 : 0.9,
          onImpact: () => { if (t.alive) { t.damage(r.damage, { crit: isP }); if (isP) this.softShake(); } },
        });
      }
      if (r.heal > 0) {
        const w = this.mostWounded();
        if (w) w.heal(r.heal);
      }
    }
    track('spark_result', { result, dtMs, side, combo: this.streak, score: this.score, timeout });
  }

  // ---------- Тексты и конец ----------
  // Всплывающая надпись: текст запекается в текстуру один раз (fx.bakeText), дальше — картинка из пула
  floatText(x, y, str, color, size = 26) {
    const key = fx.bakeText(this, str, { fontFamily: FONT, fontSize: `${size}px`, color, stroke: CONFIG.colors.textStroke, strokeThickness: 5 });
    const t = fx.takeImage(this, key, x, y).setDepth(7000).setScale(0.5);
    this.tweens.add({ targets: t, y: y - 46, alpha: 0, duration: 760, ease: 'Sine.Out', onComplete: () => fx.giveBack(this, t) });
  }

  // Заранее: надписи искр и шрифты цифр — первый тап не платит за создание текстур
  prewarmText() {
    const T = CONFIG.text;
    this.floatText(0, -999, T.early, '#fff6dc', 32);
    this.floatText(0, -999, T.late, '#fff6dc', 32);
    this.floatText(0, -999, T.perfect, '#ffe9a6', 40);
    this.floatText(0, -999, T.good, '#fff6dc', 32);
    fx.prewarm(this);
  }

  banner(str) {
    const s = this.layout.scene;
    const y0 = s.top + s.h * CONFIG.hud.bannerAt;
    const t = this.add.text(this.layout.W / 2, y0 + 20, str, {
      fontFamily: FONT, fontSize: '44px', color: CONFIG.colors.text, stroke: CONFIG.colors.textStroke, strokeThickness: 6, resolution: 2,
    }).setOrigin(0.5).setDepth(9600).setAlpha(0);
    this.tweens.add({ targets: t, alpha: 1, y: y0, duration: 260, yoyo: true, hold: 700, ease: 'Sine.Out', onComplete: () => t.destroy() });
  }

  endRun(result) {
    if (this.state === 'end') return;
    this.state = 'end';
    this.endedAt = this.time.now;
    this.sparks.clear();
    this.tweens.add({ targets: [...this.cards, this.ultCard].filter(Boolean).map((c) => c.root), alpha: 0, duration: 350 });   // карточки не висят под итогами
    if (result === 'win') this.aliveHeroes().forEach((h) => anim.victory(h));
    sfx.play(result === 'win' ? 'victory' : 'defeat');
    playMusic(this, 'camp');
    track('run_end', {
      result, score: this.score, perfect: this.stats.perfect, good: this.stats.good, miss: this.stats.miss,
      seconds: ((this.time.now - this.startedAt) / 1000).toFixed(1), run: this.runNo,
      luck: result === 'win' ? Math.round(computeLuck(this.score, this.runType ?? 'normal').total) : 0,
    });
    // Итоги поверх боя (src/scenes/ResultScene.js): герои празднуют на фоне
    const chest = this.jump === 'result' ? { rarity: this.jumpChest } : this.script.chest ?? null;   // гарантированная награда по сценарию
    const ultUnlock = result === 'win' && !!this.script.unlockUlt && this.jump !== 'result' && unlockUlt();   // страж побеждён → ульта открыта
    const data = { ultUnlock, result, score: this.score, type: this.runType ?? 'normal', from: this.hud.luckTarget(), chest, debug: this.jump === 'result' };
    this.time.delayedCall(CONFIG.result.delayMs, () => this.scene.launch('Result', data));
  }
}
