import { CONFIG } from '../config.js';
import { track, debugFrame } from '../analytics.js';
import { Unit } from '../battle/Unit.js';
import { SparkSystem } from '../battle/Sparks.js';
import { HeroCard, UltCard } from '../ui/HeroCard.js';
import { computeLayout } from '../battle/layout.js';
import { Stage } from '../battle/Stage.js';
import * as anim from '../battle/anim.js';
import * as fx from '../battle/fx.js';
import * as formation from '../battle/formation.js';
import { playMusic } from '../audio/music.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';

export class BattleScene extends Phaser.Scene {
  constructor() { super('Battle'); }

  create() {
    playMusic(this, 'battle');
    this.state = 'fight';
    this.score = 0;
    this.streak = 0;
    this.stats = { perfect: 0, good: 0, miss: 0 };
    this.waveIndex = -1;
    this.spawning = false;
    this.enemies = [];
    this.ladder = [];
    this.startedAt = this.time.now;

    this.layout = computeLayout(this);
    this.stage = new Stage(this, this.layout, this.bgForWave(0));
    this.marching = false;
    this.bossActive = false;
    this.luckPulse = 0;

    this.heroes = CONFIG.party.map((id) => new Unit(this, id, CONFIG.heroes[id], 'hero', this.heroPlace(id)));
    this.cards = this.heroes.map((h) => new HeroCard(this, h, (u) => this.castAbility(u)));
    this.ultCard = CONFIG.hud.showUlt ? new UltCard(this) : null;
    this.sparks = new SparkSystem(this, (...a) => this.onSparkResult(...a));

    this.createHud();
    this.applyLayout();
    this.input.on('pointerdown', (p) => this.onPointerDown(p));
    this.scale.on('resize', this.onResize, this);
    this.events.once('shutdown', () => this.scale.off('resize', this.onResize, this));

    track('run_start', { waves: CONFIG.waves.length, party: CONFIG.party.join(',') });
    this.time.delayedCall(700, () => this.startWave(0));
  }

  // ---------- Ход похода (config.run) ----------
  segmentForWave(i) { return CONFIG.run.segments.find((s) => s.waves?.includes(i)); }
  bgForWave(i) { return this.segmentForWave(i)?.bg ?? CONFIG.stage.background; }
  // Сегмент босса играется, только если его враг есть в config.enemies
  get bossSegment() {
    const s = CONFIG.run.segments.find((x) => x.boss);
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

  // Слоты карточек: 3 героя (+ ульта, если hud.showUlt), прижаты к низу панели (над safe-area).
  cardRects() {
    const p = this.layout.panel, C = CONFIG.layout.cards;
    const n = this.cards.length + (this.ultCard ? 1 : 0), gap = C.gap;
    const w = (this.layout.W - gap * (n + 1)) / n;
    const h = Math.min(p.h - C.topPad - C.bottomPad, w * C.maxAspect);
    const y = p.bottom - C.bottomPad - h / 2;
    return Array.from({ length: n }, (_, i) => ({ x: gap + i * (w + gap) + w / 2, y, w, h }));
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

  // ---------- HUD: точки волн (+ значок босса) и шкала удачи ----------
  createHud() {
    const col = CONFIG.colors;
    const P = CONFIG.hud.pips, Lk = CONFIG.hud.luck;
    this.wavePips = CONFIG.waves.map(() => this.add.circle(0, 0, P.radius, col.woodDark, 1).setStrokeStyle(4, col.shadow).setDepth(9500));
    // Значок босса — если в config.run есть играбельный сегмент босса
    this.bossPip = this.bossSegment
      ? this.add.star(0, 0, 5, P.radius * 0.5, P.radius * 1.1, col.enemyHp).setStrokeStyle(3, col.shadow).setDepth(9500) : null;
    // Надпись «Wave N/M» над точками, всплывает при смене волны
    this.waveLabel = this.add.text(0, 0, '', {
      fontFamily: FONT, fontStyle: 'bold', fontSize: `${P.labelSize}px`, color: col.text, stroke: col.textStroke, strokeThickness: 6, resolution: 2,
    }).setOrigin(0, 0.5).setDepth(9500);
    this.luckBar = this.add.graphics().setDepth(9500);
    this.luckIcon = this.makeLuckIcon(Lk.iconSize);
    this.luckShown = 0;
    this.scoreText = this.add.text(0, 0, '0', {
      fontFamily: FONT, fontStyle: 'bold', fontSize: `${Lk.scoreSize}px`, color: col.text, stroke: col.textStroke, strokeThickness: 5, resolution: 2,
    }).setOrigin(1, 0.5).setDepth(9501);
    this.comboText = this.add.text(0, 0, '', {
      fontFamily: FONT, fontSize: '22px', color: '#ffe9a6', stroke: col.textStroke, strokeThickness: 4, resolution: 2,
    }).setOrigin(1, 0.5).setDepth(9500);
  }

  layoutHud() {
    const hud = this.layout.hud;
    const y = hud.top + hud.h * 0.5;
    this.hudY = y;
    const P = CONFIG.hud.pips, Lk = CONFIG.hud.luck;
    const py = y + hud.h * 0.17, ly = y - hud.h * 0.2;
    this.wavePips.forEach((p, i) => p.setPosition(P.left + i * P.gap, py));
    this.bossPip?.setPosition(P.left + this.wavePips.length * P.gap + 4, py);
    this.bossPip?.setFillStyle(this.bossActive ? CONFIG.colors.goldLight : CONFIG.colors.enemyHp);
    this.waveLabel.setPosition(P.left - P.radius, ly);
    this.luckRect = { x: this.layout.W - Lk.right - Lk.w, y: y - Lk.h / 2, w: Lk.w, h: Lk.h };
    this.luckIcon.setPosition(this.luckRect.x - Lk.iconGap - Lk.iconSize / 2, y);
    this.scoreText.setPosition(this.luckRect.x + this.luckRect.w - 14, y);
    this.comboText.setPosition(this.luckRect.x + this.luckRect.w, y + Lk.h / 2 + 18);
  }

  updateHud() {
    this.wavePips.forEach((p, i) => {
      p.setFillStyle(i < this.waveIndex || (i === this.waveIndex && this.waveCleared) ? CONFIG.colors.gold
        : i === this.waveIndex ? CONFIG.colors.goldLight : CONFIG.colors.woodDark);
    });
    this.scoreText.setText(`${this.score}`);
    const m = this.comboMult();
    this.comboText.setText(this.streak > 1 ? `x${m.toFixed(2).replace(/\.?0+$/, '')}` : '');
    // Шкала удачи: плавно догоняет очки
    const target = Math.min(1, this.score / CONFIG.hud.luckMax);
    this.luckShown += (target - this.luckShown) * 0.12;
    const r0 = this.luckRect, g = this.luckBar.clear();
    // Короткий пульс, когда прилетает искра удачи
    const pp = this.luckPulse * 4;
    const r = { x: r0.x - pp, y: r0.y - pp / 2, w: r0.w + pp * 2, h: r0.h + pp };
    const col = CONFIG.colors, honey = col.fam.honey, Lk = CONFIG.hud.luck;
    if (this.luckPulse > 0.01) g.fillStyle(honey.m, 0.35 * this.luckPulse).fillRoundedRect(r.x - 8, r.y - 8, r.w + 16, r.h + 16, (r.h + 16) / 2);
    // Дорожка ink с тонкими делениями мёдом каждые tickEvery очков
    g.fillStyle(col.ink, 0.6).fillRoundedRect(r.x - 4, r.y - 4, r.w + 8, r.h + 8, (r.h + 8) / 2);
    g.fillStyle(col.ink, 1).fillRoundedRect(r.x, r.y, r.w, r.h, r.h / 2);
    for (let v = Lk.tickEvery; v < CONFIG.hud.luckMax; v += Lk.tickEvery) {
      const x = r.x + (r.w * v) / CONFIG.hud.luckMax;
      g.fillStyle(honey.m, 0.45).fillRect(x - 1, r.y + r.h * 0.25, 2, r.h * 0.5);
    }
    // Заполнение: мёд с тёмным низом и бликом сверху
    if (this.luckShown > 0.01) {
      const fw = Math.max(r.h, r.w * this.luckShown);
      g.fillStyle(honey.m, 1).fillRoundedRect(r.x, r.y, fw, r.h, r.h / 2);
      g.fillStyle(honey.d, 0.35).fillRoundedRect(r.x + r.h * 0.15, r.y + r.h * 0.55, Math.max(0, fw - r.h * 0.3), r.h * 0.4, r.h * 0.2);
      g.fillStyle(honey.l, 0.6).fillRoundedRect(r.x + r.h * 0.3, r.y + 4, Math.max(0, fw - r.h * 0.6), r.h * 0.28, r.h * 0.14);
    }
    this.luckIcon.setScale(this.luckIconScale * (1 + this.luckPulse * 0.25));
  }

  // Надпись волны в HUD: появляется с попом
  popWaveLabel(str) {
    const t = this.waveLabel;
    t.setText(str);
    this.tweens.killTweensOf(t);
    t.setScale(0.6).setAlpha(0);
    this.tweens.add({ targets: t, scale: 1, alpha: 1, duration: CONFIG.hud.pips.popMs, ease: 'Back.Out' });
  }

  // Значок удачи — badge_luck (клевер, textures.js)
  makeLuckIcon(size) {
    const img = this.add.image(0, 0, 'badge_luck').setDisplaySize(size, size).setDepth(9501);
    this.luckIconScale = img.scaleX;
    return img;
  }

  // ---------- Волны ----------
  startWave(i) {
    if (this.state !== 'fight') return;
    this.waveIndex = i;
    this.waveCleared = false;
    this.spawning = true;
    this.waveStartedAt = this.time.now;
    const w = CONFIG.waves[i];
    const queue = w.spawns.flatMap((s) => Array(s.count).fill(s.type));
    // Сетка — по самому широкому врагу волны, чтобы крупные не наезжали на соседей
    const widest = [...new Set(queue)].reduce((a, b) =>
      (formation.halfWidth(this, this.layout, CONFIG.enemies[b], 1) > formation.halfWidth(this, this.layout, CONFIG.enemies[a], 1) ? b : a));
    this.setLadder(widest, queue.length);
    this.banner(`${CONFIG.text.wave} ${i + 1}/${CONFIG.waves.length}`);
    this.popWaveLabel(`${CONFIG.text.wave} ${i + 1}/${CONFIG.waves.length}`);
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
    const last = this.waveIndex + 1 >= CONFIG.waves.length;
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
    this.time.delayedCall(CONFIG.wavePauseMs, () => this.startWave(next));
    this.stage.march().then(() => {
      this.marching = false;
      this.sparks.paused = false;
      this.aliveHeroes().forEach((h) => anim.idle(h));
    });
  }

  // Вход босса: фон босса, туман, пауза, тяжёлое приземление.
  async startBoss() {
    const seg = this.bossSegment;
    this.waveIndex = CONFIG.waves.length;
    this.waveCleared = false;
    this.bossActive = true;
    this.spawning = true;
    this.sparks.paused = true;
    playMusic(this, 'boss');
    await this.stage.changeBackground(seg.bg);
    await new Promise((r) => this.time.delayedCall(CONFIG.run.bossPauseMs, r));
    if (this.state !== 'fight') return;
    this.setLadder(seg.enemy, 1);
    const e = this.spawnEnemy(seg.enemy);
    e.x = e.ladderPos.x;
    e.busyUntil = this.time.now + 1500;
    this.banner('Boss');
    this.popWaveLabel('Boss');
    await anim.bossEntry(e);
    this.spawning = false;
    this.sparks.paused = false;
  }

  // Смерть врага: искры удачи летят по дуге в шкалу, шкала коротко пульсирует.
  onEnemyDeath(e) {
    const r = this.luckRect;
    const to = { x: r.x + r.w * Math.max(0.06, this.luckShown), y: r.y + r.h / 2 };
    anim.luckSparks(this, anim.chestPoint(e), to, () => {
      this.luckPulse = 1;
      this.luckTween?.stop();
      this.luckTween = this.tweens.add({ targets: this, luckPulse: 0, duration: CONFIG.anim.enemyDeath.pulseMs, ease: 'Sine.Out' });
    });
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
      this.sparks.update(time);
      this.enemies = this.enemies.filter((e) => e.alive || e.sprite.active);
      if (!this.spawning && !this.waveCleared && this.waveIndex >= 0 && this.aliveEnemies().length === 0) this.onWaveCleared();
      if (this.aliveHeroes().length === 0) this.endRun('lose');
    }
    for (const c of this.cards) c.update();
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
    t.damage(e.def.atk, { from: e });
    if (!t.alive) track('hero_death', { hero: t.id, wave: this.waveIndex + 1 });
  }

  updateEnemies(time, delta) {
    if (!this.frontHero()) return;
    const W = this.layout.W, M = CONFIG.melee;
    // Перемещение своей походкой (def.move: stomp | glide | прыжок слайма), заход не длиннее anim.moveDist
    const hop = (e, dist) => {
      const ms = Math.max(350, (dist / e.def.speed) * 1000);
      e.busyUntil = time + ms;
      anim.move(e, { dx: -dist, durationMs: ms });
    };
    for (const e of this.aliveEnemies()) {
      if (!e.ladderPos) { this.claimSlot(e); if (!e.ladderPos) continue; }
      if (time < e.stunUntil) continue;
      e.attackTimer += delta;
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
  // Анимация способности перебивает автоатаку (урон автоатаки при этом не теряется).
  castAbility(hero) {
    if (this.state !== 'fight' || !hero.alive) return false;
    const ab = hero.def.ability;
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
      const hit = this.aliveEnemies().filter((e) => e.x - hero.x <= ab.radius + 90);
      if (!hit.length) return false;
      const front = hit.reduce((a, b) => (b.x < a.x ? b : a), hit[0]);
      anim.shieldBash(hero, {
        target: front, power: CONFIG.anim.melee.bashPower,
        onImpact: () => {
          for (const e of hit) {
            if (!e.alive) continue;
            e.damage(ab.damage, { from: hero });
            e.stunUntil = this.time.now + 350;
            e.busyUntil = 0;
            anim.resetAct(e);
            this.tweens.getTweensOf(e).forEach((t) => t.stop());
            this.tweens.add({ targets: e, x: e.x + ab.knockback, duration: 260, ease: 'Quad.Out' });
          }
          this.softShake();
        },
      });
      targets = hit.length;
    } else if (ab.type === 'splash') {
      const c = this.densestEnemy(ab.radius);
      if (!c) return false;
      const cx = c.x, cy = c.y - c.height * 0.3;
      const hit = this.aliveEnemies().filter((e) => Phaser.Math.Distance.Between(cx, cy, e.x, e.y - e.height * 0.3) <= ab.radius);
      anim.staffCast(hero, {
        point: { x: cx, y: cy }, kind: 'water', scale: 1.5,
        onImpact: () => {
          this.splashFx(cx, cy, ab.radius);
          hit.forEach((e) => e.alive && e.damage(ab.damage, { from: hero }));
        },
      });
      targets = hit.length;
    }
    track('ability_cast', { hero: hero.id, ability: ab.type, targets });
    return true;
  }

  splashFx(x, y, radius) {
    const p = CONFIG.anim.projectiles.water;
    fx.ring(this, x, y, { size: radius * 2.2, tint: p.color, ms: 460, depth: 5500 });
    fx.ring(this, x, y + 30, { size: radius * 2.4, tint: p.core, ms: 520, depth: 5500, flat: 0.35 });
    fx.splash(this, x, y, p.splash + 4, { tint: p.color, size: 18, gravity: p.gravity });
  }

  // ---------- Искры ----------
  onPointerDown(p) {
    if (this.state === 'end') {
      if (this.time.now - this.endedAt > 700) this.scene.restart();
      return;
    }
    if (p.y >= this.layout.scene.bottom) return; // панель карточек обрабатывает сама
    this.sparks.tryHit(p.x, p.y, this.time.now);
  }

  comboMult() {
    const s = CONFIG.sparks;
    return Math.min(s.comboMax, 1 + s.comboStep * Math.max(0, this.streak - 1));
  }

  onSparkResult(result, x, y, dtMs, timeout) {
    this.stats[result]++;
    const s = CONFIG.sparks;
    if (result === 'miss') {
      this.streak = 0;
      if (!timeout) this.floatText(x, y - 50, CONFIG.text.miss, '#e8dcc0', 26);
    } else {
      this.streak++;
      const r = s[result];
      const gained = Math.round(r.score * this.comboMult());
      this.score += gained;
      const isP = result === 'perfect';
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
    track('spark_result', { result, dtMs, combo: this.streak, score: this.score, timeout });
  }

  // ---------- Тексты и конец ----------
  floatText(x, y, str, color, size = 26) {
    const t = this.add.text(x, y, str, {
      fontFamily: FONT, fontSize: `${size}px`, color, stroke: CONFIG.colors.textStroke, strokeThickness: 5, resolution: 2,
    }).setOrigin(0.5).setDepth(7000);
    this.tweens.add({ targets: t, y: y - 46, alpha: 0, duration: 760, ease: 'Sine.Out', onComplete: () => t.destroy() });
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
    playMusic(this, 'camp');
    track('run_end', {
      result, score: this.score, perfect: this.stats.perfect, good: this.stats.good, miss: this.stats.miss,
      seconds: ((this.time.now - this.startedAt) / 1000).toFixed(1),
    });
    const width = this.layout.W;
    const s = this.layout.scene;
    const shade = this.add.rectangle(width / 2, s.top + s.h / 2, width, s.h, CONFIG.colors.shadow, 0).setDepth(9700);
    this.tweens.add({ targets: shade, fillAlpha: 0.4, duration: 400 });
    const title = this.add.text(width / 2, s.top + s.h * 0.35, result === 'win' ? CONFIG.text.victory : CONFIG.text.defeat, {
      fontFamily: FONT, fontSize: '72px', color: result === 'win' ? '#ffe9a6' : CONFIG.colors.text,
      stroke: CONFIG.colors.textStroke, strokeThickness: 8, resolution: 2,
    }).setOrigin(0.5).setDepth(9800).setScale(0.7).setAlpha(0);
    this.tweens.add({ targets: title, scale: 1, alpha: 1, duration: 360, ease: 'Back.Out' });
    const hint = this.add.text(width / 2, s.top + s.h * 0.35 + 80, CONFIG.text.retry, {
      fontFamily: FONT, fontSize: '28px', color: CONFIG.colors.text, stroke: CONFIG.colors.textStroke, strokeThickness: 4, resolution: 2,
    }).setOrigin(0.5).setDepth(9800).setAlpha(0);
    this.tweens.add({ targets: hint, alpha: 1, duration: 300, delay: 700 });
  }
}
