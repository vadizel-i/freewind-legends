import { CONFIG } from '../config.js';
import * as sfx from '../audio/sfx.js';
import { isMuted, setMuted } from '../audio/sfx.js';
import { playMusic } from '../audio/music.js';
import { track } from '../analytics.js';
import { Unit } from '../battle/Unit.js';
import * as formation from '../battle/formation.js';
import { computeLayout } from '../battle/layout.js';
import { ensureTextures, ensurePlaque, PLAQUE_PAD, css } from '../battle/textures.js';
import { makeButton, popIn } from '../ui/Button.js';
import { Hints } from '../ui/Hint.js';
import * as anim from '../battle/anim.js';
import { scriptFor } from '../script.js';
import { STATE, save, loadout, owns, equip, unequip, spendGold, takeJoins, hasNewGear, markGearSeen } from '../state.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';
const UI = 9000;          // слои интерфейса выше героев (глубина героя = его y)
const SHEET = 9500;
const SLOTS = ['weapon', 'necklace', 'costume'];

// Рамка слота снаряжения: обычная — светлое дерево, редкая — pistachio, легендарная — rosewood (config.rarities)
function slotTexture(scene, rarity, size) {
  const key = `camp_slot_${rarity ?? 'empty'}_${size}`;
  if (scene.textures.exists(key)) return key;
  const P = PLAQUE_PAD, col = CONFIG.colors, r = 22;
  const t = scene.textures.createCanvas(key, size + P * 2, size + P * 2);
  const ctx = t.getContext();
  const rr = (x, y, w, h, rad) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, rad); };
  ctx.fillStyle = 'rgba(59,42,46,0.45)'; rr(P + 2, P + 5, size, size, r); ctx.fill();
  const g = ctx.createLinearGradient(0, P, 0, P + size);
  g.addColorStop(0, '#5a4338'); g.addColorStop(1, '#3f2f2f');
  ctx.fillStyle = g; rr(P, P, size, size, r); ctx.fill();
  const edge = rarity === 'legendary' ? css(col.fam.rosewood.m) : rarity === 'rare' ? css(col.fam.pistachio.m) : rarity === 'common' ? '#b08d68' : 'rgba(255,243,214,0.22)';
  ctx.lineWidth = rarity ? 6 : 3; ctx.strokeStyle = edge;
  if (!rarity) ctx.setLineDash([10, 8]);
  rr(P + 3, P + 3, size - 6, size - 6, r - 3); ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 3; ctx.strokeStyle = css(col.ink); rr(P, P, size, size, r); ctx.stroke();
  t.refresh();
  return key;
}

// Лагерь: герои у костра, снаряжение лидера, апгрейды, кнопка Adventure (docs/TASK_meta.md п.4).
export class CampScene extends Phaser.Scene {
  constructor() { super('Camp'); }

  create() {
    ensureTextures(this);
    playMusic(this, 'camp');
    const C = CONFIG.camp, col = CONFIG.colors;
    this.W = this.scale.width;
    this.H = this.scale.height;
    const { safeTop, safeBottom } = computeLayout(this);
    this.safeTop = safeTop;
    this.loadout = loadout();
    this.enemies = [];
    this.noLose = false;
    this.ui = [];          // пересобираемые объекты (слоты, ряд героев)
    this.sheet = null;
    this.camp = scriptFor(STATE.run).camp ?? {};   // что открыто по сценарию: gear (кнопка снаряжения), upgrade (плашки)
    this.joining = takeJoins().filter((id) => CONFIG.heroes[id]);   // новички после похода: выходят сценкой, пока их нет в сцене и в ряду

    // Всё стоит прямо на картинке лагеря: Adventure у низа, герои по config.camp.stand
    const B = C.button;
    this.btnY = this.H - safeBottom - B.bottom;   // центр Adventure и кнопки снаряжения: общая линия

    this.buildBackdrop();
    this.buildHeroes();
    this.buildTop();
    this.buildHeroRow();
    this.buildGearButton();
    this.adventure = makeButton(this, B.x, this.btnY, { w: B.w, h: B.h, label: CONFIG.text.adventure, size: B.size, depth: UI, onTap: () => this.openExpedition() });
    this.adventure.label.y = B.labelY;
    this.adventure.add(this.add.text(0, B.subY, `${B.sub} ${STATE.run}`, { fontFamily: FONT, fontStyle: 'bold', fontSize: `${B.subSize}px`, color: css(col.fam.honey.d), resolution: 2 }).setOrigin(0.5));
    popIn(this, this.adventure, 120);
    this.tweens.add({ targets: this.adventure, scale: 1.035, duration: 1100, yoyo: true, repeat: -1, ease: 'Sine.InOut', delay: 900 });
    // Ресайз (поворот, смена высоты игры): раскладка считается от H и safe-area — пересобираем сцену.
    // Пока открыта шторка, выбор похода или идёт сценка героя — не трогаем (раскладка обновится при следующем входе)
    this.scale.on('resize', this.onResize, this);
    this.events.once('shutdown', () => { this.scale.off('resize', this.onResize, this); this.heroes.forEach((u) => u.destroy()); });
    this.hints = new Hints(this, this.hintTargets());
    this.cameras.main.fadeIn(420, 59, 42, 46);
    track('camp_enter', { run: STATE.run, gold: STATE.gold });
    if (this.joining.length) this.playJoins();
  }

  onResize() {
    if (this.sheet || this.joining.length || this.scene.isActive('Expedition')) return;
    if (this.scale.height === this.H && this.scale.width === this.W) return;
    this.scene.restart();
  }

  // ---------- подсказки первого раза (src/ui/Hint.js) ----------
  // Цель каждой подсказки задана здесь, в одном месте. Кнопка снаряжения и экран Gear переедут в UI2/UI3 —
  // тогда правится только соответствующая строка. Круг r — из config.hints.<id>.r.
  hintTargets() {
    const H = CONFIG.hints;
    const at = (id, x, y) => ({ x, y, r: H[id].r, side: H[id].side, edge: H[id].edge });   // side/edge — где стоит плашка (config.hints)
    return {
      gear: () => (this.gearBtn ? at('gear', this.gearBtn.x, this.gearBtn.y) : null),               // кнопка снаряжения с рюкзаком
      equip: () => (this.sheet && this.equipBtn ? at('equip', this.equipBtn.x, this.sheetBody.body.y + this.equipBtn.y) : null),   // кнопка Equip в шторке
      go: () => at('go', this.adventure.x, this.adventure.y),                                        // кнопка Adventure
      upgrade: () => (this.upBtn ? at('upgrade', this.upBtn.x, this.upBtn.y) : null),             // кнопка апгрейда лидера
    };
  }

  // Какие подсказки сейчас уместны (условия переоцениваются каждый кадр; offer идемпотентна)
  offerHints() {
    const free = this.input.enabled && !this.sheet && !this.adventure.disabled && !this.joining.length;
    const weaponOwned = Object.keys(CONFIG.items).some((k) => CONFIG.items[k].slot === 'weapon' && owns(k));
    this.hints.offer('gear', () => this.input.enabled && !this.sheet && !STATE.equipped.weapon && weaponOwned && !!this.gearBtn);
    this.hints.offer('equip', () => !!this.sheet && this.sheetSlot === 'weapon' && !STATE.equipped.weapon);
    this.hints.offer('go', () => free && !!STATE.equipped.weapon && STATE.run === 2);
    const lead = Object.keys(CONFIG.heroes).find((id) => CONFIG.heroes[id].leader), lv = STATE.levels[lead] ?? 1, U = CONFIG.camp.upgrade;
    this.hints.offer('upgrade', () => free && STATE.run >= 3 && lv < U.maxLevel && STATE.gold >= U.costs[lv - 1]);
  }

  // ---------- фон: костёр, свет, светлячки ----------
  buildBackdrop() {
    const C = CONFIG.camp, fam = CONFIG.colors.fam;
    const s = Math.max(this.W / 1024, this.H / 1536);   // на всю высоту, по центру, бока обрезаются
    this.bgTop = (this.H - 1536 * s) / 2;
    this.bgScale = s;
    this.add.image(this.W / 2, this.bgTop, 'bg_camp').setOrigin(0.5, 0).setScale(s).setDepth(-10);
    this.buildFire();
    // Светлячки: медленно дрейфуют, мерцают
    const F = C.fireflies;
    for (let i = 0; i < F.n; i++) {
      const f = this.add.image(Phaser.Math.Between(40, this.W - 40), Phaser.Math.Between(this.safeTop + 160, this.H * 0.8), 'fx_glow')
        .setTint(fam.honey.l).setBlendMode(Phaser.BlendModes.ADD).setScale(Phaser.Math.FloatBetween(...F.size)).setAlpha(0).setDepth(-4);
      const drift = () => this.tweens.add({
        targets: f, x: Phaser.Math.Clamp(f.x + Phaser.Math.Between(-90, 90), 30, this.W - 30), y: Phaser.Math.Clamp(f.y + Phaser.Math.Between(-70, 70), this.safeTop + 150, this.H * 0.8),
        duration: Phaser.Math.Between(...F.driftMs), ease: 'Sine.InOut', onComplete: drift,
      });
      drift();
      this.tweens.add({ targets: f, alpha: F.alpha, duration: Phaser.Math.Between(900, 2200), yoyo: true, repeat: -1, delay: Phaser.Math.Between(0, 2000), ease: 'Sine.InOut' });
    }
    // Тени: сверху (читаются плашки), снизу (гнёзда и Adventure). Градиент fx_hudtop: ink alpha 1 → 0
    const SH = C.shade;
    this.add.image(0, 0, 'fx_hudtop').setOrigin(0).setDisplaySize(this.W, SH.top.h).setAlpha(SH.top.alpha).setDepth(UI - 4);
    this.add.image(0, this.H, 'fx_hudtop').setOrigin(0, 1).setFlipY(true).setDisplaySize(this.W, SH.bottom.h).setAlpha(SH.bottom.alpha).setDepth(UI - 4);
  }

  // Точка текстуры фона (доли) → экран
  bgPoint(u, v) { return { x: this.W / 2 + (u - 0.5) * 1024 * this.bgScale, y: this.bgTop + v * 1536 * this.bgScale }; }

  // Гладкий нерегулярный шум 0..1 из двух синусов разной частоты
  static noise(t, f, ph = 0) { return 0.5 + 0.25 * Math.sin(t * f[0] + ph) + 0.25 * Math.sin(t * f[1] + ph * 1.7 + 1.3); }

  // ---------- живой огонь (config.camp.fire): без нового арта ----------
  buildFire() {
    const F = CONFIG.camp.fire, fam = CONFIG.colors.fam, ADD = Phaser.BlendModes.ADD, s = this.bgScale;
    // Кроп пламени из самого фона, края растушёваны эллиптической маской (запекается один раз)
    const src = this.textures.get('bg_camp').getSourceImage();
    const cx0 = F.crop.x[0] * src.width, cy0 = F.crop.y[0] * src.height;
    const cw = (F.crop.x[1] - F.crop.x[0]) * src.width, ch = (F.crop.y[1] - F.crop.y[0]) * src.height;
    if (!this.textures.exists('camp_flame')) {
      const t = this.textures.createCanvas('camp_flame', Math.round(cw), Math.round(ch));
      const ctx = t.getContext();
      ctx.drawImage(src, cx0, cy0, cw, ch, 0, 0, cw, ch);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.save(); ctx.translate(cw / 2, ch / 2); ctx.scale(1, ch / cw);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, cw / 2);
      g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.62, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(-cw / 2, -cw / 2, cw, cw);
      ctx.restore();
      t.refresh();
    }
    const base = this.bgPoint(F.center[0], F.base);
    const oy = (F.base - F.crop.y[0]) / (F.crop.y[1] - F.crop.y[0]);
    this.flame = this.add.image(base.x, base.y, 'camp_flame').setOrigin(0.5, oy).setScale(s).setDepth(-7);
    const mid = this.bgPoint(F.center[0], F.center[1]), ground = this.bgPoint(F.center[0], F.ground);
    // Свет: тёплое пятно над костром (золото → оранжевый) и плоский эллипс на земле
    this.fireGlow = this.add.image(mid.x, mid.y, 'fx_glow').setTint(fam.honey.m).setBlendMode(ADD).setScale(F.glow.size).setDepth(-6);
    this.fireGlowIn = this.add.image(mid.x, mid.y + 6, 'fx_glow').setTint(fam.copper.m).setBlendMode(ADD).setScale(F.glow.size * 0.55).setDepth(-6);
    this.fireFloor = this.add.image(ground.x, ground.y, 'fx_glow').setTint(fam.copper.m).setBlendMode(ADD).setScale(F.floor.w, F.floor.h).setDepth(-8);
    // Искры: один эмиттер из основания пламени
    const P = F.sparks;
    this.add.particles(base.x, base.y - 18 * s, 'fx_glow', {
      x: { min: -P.spread * 1024 * s, max: P.spread * 1024 * s }, lifespan: { min: P.life[0], max: P.life[1] },
      speedY: { min: -P.rise[1], max: -P.rise[0] }, speedX: { min: -P.drift, max: P.drift },
      scale: { start: P.size, end: 0 }, alpha: { start: 1, end: 0 }, tint: [fam.honey.l, fam.honey.m, fam.copper.l],
      blendMode: 'ADD', frequency: P.gapMs, quantity: 1,
    }).setDepth(-3);
    // Фонари
    const L = F.lanterns;
    this.lanterns = L.points.map(([u, v], i) => {
      const p = this.bgPoint(u, v);
      return { ph: i * 1.9 + 0.7, img: this.add.image(p.x, p.y, 'fx_glow').setTint(fam.honey.l).setBlendMode(ADD).setScale(L.size).setDepth(-6) };
    });
  }

  // Каждый кадр: дыхание пламени, мерцание света и фонарей (шум без рывков)
  updateFire(time) {
    const F = CONFIG.camp.fire, B = F.breath, n = CampScene.noise(time, B.freq), m = CampScene.noise(time, B.freq, 2.1);
    const k = Phaser.Math.Linear;
    this.flame.setScale(this.bgScale * k(B.scaleX[0], B.scaleX[1], m), this.bgScale * k(B.scaleY[0], B.scaleY[1], n));
    this.flame.setRotation((m - 0.5) * 2 * B.skew);   // в 3.90 у Image нет skew: лёгкий наклон от основания
    this.fireGlow.setAlpha(k(F.glow.alpha[0], F.glow.alpha[1], n));
    this.fireGlowIn.setAlpha(k(F.glow.alpha[0], F.glow.alpha[1], n) * 0.8);
    this.fireFloor.setAlpha(k(F.floor.alpha[0], F.floor.alpha[1], n));
    for (const l of this.lanterns) l.img.setAlpha(k(F.lanterns.alpha[0], F.lanterns.alpha[1], CampScene.noise(time, F.lanterns.freq, l.ph)));
  }

  // ---------- герои у костра ----------
  buildHeroes() {
    const C = CONFIG.camp;
    this.heroes = [];
    for (const id of STATE.party) {
      const def = CONFIG.heroes[id], st = C.stand[id];
      if (!def || !st || this.joining.includes(id)) continue;
      const u = new Unit(this, id, def, 'hero', this.standPlace(id));
      if (st.u > 0.5) Object.defineProperty(u, 'facingDir', { get: () => -1 });   // правый смотрит на костёр
      u.sync(0);
      this.heroes.push(u);
    }
    this.leader = this.heroes.find((u) => u.def.leader) ?? null;
  }

  // Место героя у костра (config.camp.stand)
  standPlace(id) {
    const C = CONFIG.camp, st = C.stand[id], def = CONFIG.heroes[id], p = this.bgPoint(st.u, st.v);
    const fake = { scene: { h: (st.h * this.H) / (CONFIG.formation.heroHeight * CONFIG.sprites[formation.texOf(def)].height) } };   // st.h — реальный рост героя
    return { x: p.x, y: p.y, row: { scale: 1, haze: 0, t: 1 }, bodyScale: formation.bodyScaleFor(this, fake, def) };
  }

  heroUnit(id) { return this.heroes.find((u) => u.id === id); }

  // ---------- сценка присоединения героя (config.camp.join) ----------
  // Выходит из-за палатки (шагает, растёт до своего масштаба), над ним плашка с именем, звук hero_join;
  // затем его карточка появляется в ряду героев. Новички — по очереди; Adventure на время сценки недоступна.
  async playJoins() {
    this.adventure.disabled = true;
    const J = CONFIG.camp.join;
    await this.pause(420 + J.delayMs);
    for (const id of [...this.joining]) {
      await this.playJoin(id);
      this.joining = this.joining.filter((x) => x !== id);
      this.buildHeroRow();
      if (this.lvTexts[id]) this.tweens.add({ targets: this.lvTexts[id], scale: { from: 1.5, to: 1 }, duration: 320, ease: 'Back.Out' });
    }
    this.adventure.disabled = false;
  }

  pause(ms) { return new Promise((r) => this.time.delayedCall(ms, r)); }

  async playJoin(id) {
    const C = CONFIG.camp, J = C.join, def = CONFIG.heroes[id], st = C.stand[id], col = CONFIG.colors, P = PLAQUE_PAD;
    const spot = this.standPlace(id), tent = this.bgPoint(J.from[0], J.from[1]);
    const toward = spot.x >= tent.x ? 1 : -1, rest = st.u > 0.5 ? -1 : 1;
    let face = toward;   // на ходу смотрит по ходу движения, на месте — на костёр
    const u = new Unit(this, id, def, 'hero', { x: tent.x, y: tent.y, row: { scale: J.startScale, haze: 0, t: 1 }, bodyScale: spot.bodyScale });
    Object.defineProperty(u, 'facingDir', { get: () => face });
    u.root.setAlpha(0);
    u.sync(0);
    this.heroes.push(u);
    anim.step(u);
    this.tweens.add({ targets: u.root, alpha: 1, duration: 320 });
    const p = { t: 0 };
    await new Promise((res) => this.tweens.add({
      targets: p, t: 1, duration: J.walkMs, ease: 'Sine.InOut', onComplete: res,
      onUpdate: () => u.setPlace({
        x: Phaser.Math.Linear(tent.x, spot.x, p.t), y: Phaser.Math.Linear(tent.y, spot.y, p.t),
        row: { scale: Phaser.Math.Linear(J.startScale, 1, p.t), haze: 0, t: 1 }, bodyScale: spot.bodyScale,
      }),
    }));
    face = rest;
    anim.idle(u);
    sfx.play('hero_join');
    this.levelBurst(u);
    // Плашка с именем над героем
    const fam = col.fam[def.fam], w = 280, h = 100, y = u.y - u.height - 62;
    const c = this.add.container(u.x, y).setDepth(UI + 4).setAlpha(0);
    c.add(this.add.image(0, 0, ensurePlaque(this, w, h)));
    c.add(this.add.text(0, -16, def.name, { fontFamily: FONT, fontStyle: 'bold', fontSize: '40px', color: css(fam.l), stroke: css(col.ink), strokeThickness: 6, resolution: 2 }).setOrigin(0.5));
    c.add(this.add.text(0, 24, CONFIG.text.joined, { fontFamily: FONT, fontSize: '22px', color: css(col.cream), resolution: 2 }).setOrigin(0.5).setAlpha(0.9));
    this.tweens.add({ targets: c, alpha: 1, y: y - 10, duration: 360, ease: 'Back.Out' });
    track('hero_join', { hero: id, run: STATE.run });
    await this.pause(J.plaqueMs);
    this.tweens.add({ targets: c, alpha: 0, y: y - 26, duration: 320, onComplete: () => c.destroy() });
    await this.pause(260);
  }

  // ---------- верх: золото, Camp, звук (тихая зона TASK_hud, числа — config.camp.top) ----------
  buildTop() {
    const T = CONFIG.camp.top, g = T.gold, P = PLAQUE_PAD, col = CONFIG.colors;
    const y = this.safeTop + g.y + g.h / 2;
    const txt = (x, str, size, color, stroke, ox = 0.5) => this.add.text(x, y, str, {
      fontFamily: FONT, fontStyle: 'bold', fontSize: `${size}px`, color, stroke: css(col.ink), strokeThickness: stroke, resolution: 2,
    }).setOrigin(ox, 0.5).setDepth(UI + 2);
    this.add.image(g.x - P, this.safeTop + g.y - P, ensurePlaque(this, g.w, g.h, 22)).setOrigin(0).setDepth(UI + 1);
    this.coin = this.add.image(g.coinX, y, 'badge_coin').setDisplaySize(g.coin, g.coin).setDepth(UI + 2);
    this.goldText = txt(g.x + g.textX, String(STATE.gold), g.size, css(col.cream), g.stroke, 0);
    txt(this.W / 2, CONFIG.text.camp, T.title.size, css(col.fam.honey.l), T.title.stroke);
    this.add.rectangle(this.W / 2, y + T.title.lineY, T.title.lineW, T.title.lineH, col.fam.honey.m).setDepth(UI + 2);
    // Звук: значок badge_sound / badge_mute справа
    const snd = this.add.image(this.W - T.soundPad - T.sound / 2, y, isMuted() ? 'badge_mute' : 'badge_sound').setDisplaySize(T.sound, T.sound).setDepth(UI + 2);
    const hit = this.add.zone(snd.x, snd.y, T.sound * 1.5, T.sound * 1.5).setDepth(UI + 3).setInteractive({ useHandCursor: true });
    hit.on('pointerdown', () => {
      setMuted(!isMuted());
      if (!isMuted()) sfx.play('ui_click');
      snd.setTexture(isMuted() ? 'badge_mute' : 'badge_sound');
      this.tweens.add({ targets: snd, scale: { from: snd.scale * 0.88, to: snd.scale }, duration: 180, ease: 'Back.Out' });
    });
  }

  // Счётчик золота: докручивается до значения
  refreshGold() {
    const o = { v: Number(this.goldText.text) || 0 };
    this.tweens.add({ targets: o, v: STATE.gold, duration: 350, ease: 'Sine.Out', onUpdate: () => this.goldText.setText(String(Math.round(o.v))) });
    this.tweens.add({ targets: [this.coin, this.goldText], scale: '*=1.12', duration: 100, yoyo: true });
  }

  // Тап по лидеру / кнопке снаряжения: пока шторка выбора вещи (экран Gear — UI3)
  openGear() {
    if (!this.camp.gear || this.sheet || this.joining.length) return;
    markGearSeen();
    this.gearDot?.setVisible(false);
    this.openSheet('weapon');
  }

  // Кнопка снаряжения (после похода 1): гнездо ui_socket слева внизу, внутри рюкзак; новая вещь — точка «!»
  buildGearButton() {
    this.gearBtn = null;
    if (!this.camp.gear) return;
    const Bg = CONFIG.camp.bag, col = CONFIG.colors, y = this.btnY, k = Bg.w / this.textures.get('ui_socket').getSourceImage().width;
    const c = this.add.container(Bg.x, y).setDepth(UI);
    c.add(this.add.image(0, Bg.w * 0.42, 'fx_glow').setTint(col.ink).setAlpha(0.55).setDisplaySize(Bg.w * 1.1, Bg.w * 0.3));   // мягкая тень
    const sock = this.add.image(0, 0, 'ui_socket').setScale(k);
    c.add(sock);
    c.add(this.add.image(0, 2, 'badge_bag').setDisplaySize(Bg.w * Bg.icon * 1.4, Bg.w * Bg.icon * 1.4));
    this.gearDot = this.add.container(Bg.w * 0.36, -sock.displayHeight * 0.36);
    this.gearDot.add([this.add.circle(0, 0, Bg.dot, col.fam.rosewood.m).setStrokeStyle(3, col.ink), this.add.text(0, 0, '!', { fontFamily: FONT, fontStyle: 'bold', fontSize: '22px', color: css(col.cream), resolution: 2 }).setOrigin(0.5)]);
    this.gearDot.setVisible(hasNewGear());
    c.add(this.gearDot);
    c.setSize(Bg.w * 1.5, sock.displayHeight * 1.5).setInteractive({ useHandCursor: true });
    c.on('pointerdown', () => {
      sfx.play('ui_click');
      this.tweens.add({ targets: c, scale: 0.92, duration: 70, yoyo: true });
      this.openGear();
    });
    this.tweens.add({ targets: this.gearDot, scale: 1.18, duration: 650, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    this.gearBtn = c;
  }

  // Применить надетое к лидеру в сцене
  applyGear() {
    this.loadout = loadout();
    if (!this.leader) return;
    this.leader.equipWeapon(this.loadout.weapon);
    this.leader.setGear(this.loadout);
  }

  // ---------- шторка выбора вещи ----------
  openSheet(slot) {
    if (this.sheet) return;
    this.hints.done('gear');
    this.sheetSlot = slot;
    this.equipBtn = null;
    const S = CONFIG.camp.sheet, T = CONFIG.text, col = CONFIG.colors, P = PLAQUE_PAD;
    const items = Object.keys(CONFIG.items).filter((k) => CONFIG.items[k].slot === slot && owns(k));
    const none = slot !== 'weapon';
    const rows = [...items, ...(none ? [null] : [])];
    const bottomPad = computeLayout(this).safeBottom + 18;
    const h = S.topPad + 56 + Math.max(1, rows.length) * (S.rowH + 8) + bottomPad;
    const top = this.H - h;
    const objs = [];
    const add = (o) => { objs.push(o); return o; };
    const shade = add(this.add.rectangle(0, 0, this.W, this.H, col.ink, 0).setOrigin(0).setDepth(SHEET).setInteractive());
    this.tweens.add({ targets: shade, fillAlpha: 0.55, duration: 220 });
    const body = add(this.add.container(0, this.H + 20).setDepth(SHEET + 1));
    body.add(this.add.image(0, 0, 'fx_panel').setOrigin(0).setDisplaySize(this.W, h + 40));
    body.add(this.add.rectangle(0, 0, this.W, 4, col.ink, 0.8).setOrigin(0));
    body.add(this.add.rectangle(0, 4, this.W, 2, col.cream, 0.18).setOrigin(0));
    body.add(this.add.text(this.W / 2, S.topPad + 22, T.slots[slot], { fontFamily: FONT, fontStyle: 'bold', fontSize: '34px', color: CONFIG.colors.text, stroke: CONFIG.colors.textStroke, strokeThickness: 5, resolution: 2 }).setOrigin(0.5));
    const rowW = this.W - 40, rh = S.rowH;
    if (!rows.length) body.add(this.add.text(this.W / 2, S.topPad + 56 + rh / 2, T.emptySlot, { fontFamily: FONT, fontSize: '24px', color: css(col.cream), resolution: 2 }).setOrigin(0.5).setAlpha(0.8));
    const close = () => {
      if (!this.sheet) return;
      const sh = this.sheet; this.sheet = null;
      sfx.play('ui_back');
      this.tweens.add({ targets: shade, fillAlpha: 0, duration: 180 });
      this.tweens.killTweensOf(body);
      this.tweens.add({ targets: body, y: this.H + 20, duration: 220, ease: 'Sine.In', onComplete: () => sh.forEach((o) => o.destroy()) });
    };
    rows.forEach((id, i) => {
      const it = CONFIG.items[id], cy = S.topPad + 56 + i * (rh + 8) + rh / 2, on = id ? STATE.equipped[slot] === id : !STATE.equipped[slot];
      const fam = col.fam[CONFIG.rarities[it?.rarity]?.fam ?? 'honey'];
      body.add(this.add.image(this.W / 2, cy, ensurePlaque(this, rowW, rh)));
      if (it) {
        const ic = this.add.image(50 + 24, cy, it.icon);
        ic.setScale(76 / Math.max(ic.width, ic.height));
        body.add(ic);
        body.add(this.add.text(130, cy - 18, it.name, { fontFamily: FONT, fontStyle: 'bold', fontSize: '26px', color: css(fam.l), stroke: css(col.ink), strokeThickness: 4, resolution: 2 }).setOrigin(0, 0.5));
        body.add(this.add.text(130, cy + 18, `${CONFIG.rarities[it.rarity].label} · ${it.desc}`, { fontFamily: FONT, fontSize: '19px', color: css(col.cream), resolution: 2, wordWrap: { width: rowW - 130 - 190 } }).setOrigin(0, 0.5).setAlpha(0.85));
      } else {
        body.add(this.add.text(50, cy, T.none, { fontFamily: FONT, fontStyle: 'bold', fontSize: '26px', color: css(col.cream), stroke: css(col.ink), strokeThickness: 4, resolution: 2 }).setOrigin(0, 0.5));
      }
      const chipX = this.W - 20 - 80;
      if (on) {
        body.add(this.add.text(chipX, cy, T.equipped, { fontFamily: FONT, fontStyle: 'bold', fontSize: '24px', color: css(col.fam.honey.l), stroke: css(col.ink), strokeThickness: 4, resolution: 2 }).setOrigin(0.5));
      } else {
        const b = makeButton(this, chipX, cy, { w: 150, h: 56, label: T.equip, size: 26, onTap: () => {
          this.hints.done('equip');
          if (id) equip(id); else unequip(slot);
          sfx.play('equip');
          this.applyGear();
          this.time.delayedCall(260, close);
        } });
        body.add(b);
        this.equipBtn ??= b;
      }
    });
    this.sheetBody = { body, top };
    this.sheet = objs;
    this.tweens.add({ targets: body, y: top, duration: 260, ease: 'Back.Out' });
    // Тап, открывший шторку, не должен её закрыть: закрытие по затемнению — после выезда
    const openedAt = this.time.now;
    shade.on('pointerdown', () => { if (this.time.now - openedAt > 350) close(); });
  }

  // ---------- герой = его карточка: плашка имени + Lv и кнопка апгрейда под ногами ----------
  plateTexture(w, fam) {
    const C = CONFIG.camp.plate, P = PLAQUE_PAD, key = `camp_plate_${w}_${C.h}_${fam}`;
    if (this.textures.exists(key)) return key;
    const t = this.textures.createCanvas(key, w + P * 2, C.h + P * 2), ctx = t.getContext(), ink = css(CONFIG.colors.ink);
    const rr = (x, y, ww, hh, r) => { ctx.beginPath(); ctx.roundRect(x, y, ww, hh, r); };
    ctx.fillStyle = 'rgba(59,42,46,0.45)'; rr(P + 2, P + 5, w, C.h, C.r); ctx.fill();
    const g = ctx.createLinearGradient(0, P, 0, P + C.h);
    g.addColorStop(0, css(CONFIG.colors.fam[fam].d)); g.addColorStop(1, ink);
    ctx.fillStyle = g; rr(P, P, w, C.h, C.r); ctx.fill();
    ctx.fillStyle = 'rgba(255,243,214,0.14)'; rr(P + 4, P + 3, w - 8, C.h * 0.28, C.r - 4); ctx.fill();
    ctx.lineWidth = C.stroke; ctx.strokeStyle = ink; rr(P, P, w, C.h, C.r); ctx.stroke();
    t.refresh();
    return key;
  }

  buildHeroRow() {
    const C = CONFIG.camp, PL = C.plate, UB = C.upBtn, U = C.upgrade, col = CONFIG.colors, T = CONFIG.text;
    this.ui.forEach((o) => o.destroy());
    this.ui = [];
    this.lvTexts = {};
    this.upBtn = null;
    for (const u of this.heroes) {
      const id = u.id, def = u.def, lv = STATE.levels[id] ?? 1, fam = col.fam[def.fam];
      if (this.joining.includes(id)) continue;
      const push = (o) => { this.ui.push(o); return o; };
      const x = u.x, py = u.y + PL.gap + PL.h / 2;
      // Тап по герою: лидер — выбор снаряжения, остальные — апгрейд
      const hit = push(this.add.zone(x, u.y - u.height / 2, u.height * 0.7, u.height).setDepth(UI + 3).setInteractive({ useHandCursor: true }));
      hit.on('pointerdown', () => (def.leader ? this.openGear() : this.tapUpgrade(id)));
      if (!this.camp.upgrade) continue;   // плашки и апгрейд открываются после похода 2 (config.script[N].camp)
      const name = this.add.text(0, 0, def.name, { fontFamily: FONT, fontStyle: 'bold', fontSize: `${PL.nameSize}px`, color: css(col.cream), resolution: 2 }).setOrigin(0, 0.5);
      const lvT = this.add.text(0, 0, `Lv ${lv}`, { fontFamily: FONT, fontStyle: 'bold', fontSize: `${PL.lvSize}px`, color: css(fam.l), resolution: 2 }).setOrigin(1, 0.5);
      const w = Math.ceil(Math.max(PL.minW, PL.padX * 2 + name.width + PL.inner + lvT.width));
      const plate = push(this.add.image(x, py, this.plateTexture(w, def.fam)).setDepth(UI));
      name.setPosition(x - w / 2 + PL.padX, py - 1).setDepth(UI + 1);
      lvT.setPosition(x + w / 2 - PL.padX, py).setDepth(UI + 1);
      push(name); this.lvTexts[id] = push(lvT);
      plate.setInteractive({ useHandCursor: true }).on('pointerdown', () => this.tapUpgrade(id));
      const maxed = lv >= U.maxLevel, cost = U.costs[lv - 1];
      const by = u.y + PL.gap + PL.h + UB.gap + UB.h / 2;
      const btn = push(makeButton(this, x, by, { w: UB.w, h: UB.h, size: UB.size, style: maxed ? 'wood' : 'honey', label: maxed ? T.max : String(cost), depth: UI + 2, onTap: () => this.tapUpgrade(id, btn) }));
      btn.id = id;
      if (def.leader) this.upBtn = btn;
      if (maxed) { btn.disabled = true; continue; }
      // ↑ (ink), монета и цена — по центру кнопки
      const arrow = this.add.text(0, 0, '↑', { fontFamily: FONT, fontStyle: 'bold', fontSize: `${UB.arrow}px`, color: css(col.ink), resolution: 2 }).setOrigin(0.5, 0.5);
      const coin = this.add.image(0, -1, 'badge_coin').setDisplaySize(UB.coin, UB.coin);
      const gap = 6, total = arrow.width + gap + UB.coin + gap - 2 + btn.label.width;
      let cx = -total / 2;
      arrow.x = cx + arrow.width / 2; cx += arrow.width + gap;
      coin.x = cx + UB.coin / 2; cx += UB.coin + gap - 2;
      btn.label.x = cx + btn.label.width / 2;
      btn.add([arrow, coin]);
      btn.coinIcon = coin;
    }
  }

  // Тап по герою / плашке / кнопке — один и тот же апгрейд
  tapUpgrade(id, btn) {
    if (this.sheet || this.joining.length) return;
    const U = CONFIG.camp.upgrade;
    if ((STATE.levels[id] ?? 1) >= U.maxLevel) return;
    this.upgrade(id, btn ?? this.ui.find((o) => o.id === id));
  }

  upgrade(id, btn) {
    const U = CONFIG.camp.upgrade, lv = STATE.levels[id] ?? 1, cost = U.costs[lv - 1];
    if (!spendGold(cost)) {
      // Не хватает: кнопка покачивается (не серая)
      sfx.play('ui_deny');
      if (btn) { this.tweens.killTweensOf(btn);
      this.tweens.add({ targets: btn, x: { from: btn.x - 8, to: btn.x }, duration: 260, ease: 'Elastic.Out', easeParams: [1, 0.3] }); }
      this.tweens.add({ targets: this.goldText, scale: 1.18, duration: 120, yoyo: true, repeat: 1 });
      return;
    }
    STATE.levels[id] = lv + 1;
    this.hints.done('upgrade');
    save();
    sfx.play('level_up');
    track('hero_upgrade', { hero: id, level: lv + 1, cost, gold: STATE.gold });
    this.refreshGold();
    const u = this.heroUnit(id);
    if (u) this.levelBurst(u);
    this.buildHeroRow();
    if (this.lvTexts[id]) this.tweens.add({ targets: this.lvTexts[id], scale: { from: 1.5, to: 1 }, duration: 320, ease: 'Back.Out' });
  }

  // Подъём уровня: мягкое кольцо мёда у ног и светящиеся искры вверх (без резких вспышек)
  levelBurst(u) {
    const fam = CONFIG.colors.fam.honey;
    const ring = this.add.image(u.x, u.y - 6, 'fx_ring').setTint(fam.m).setBlendMode(Phaser.BlendModes.ADD).setScale(0.4, 0.16).setAlpha(0.8).setDepth(u.y + 1);
    this.tweens.add({ targets: ring, scaleX: 1.6, scaleY: 0.6, alpha: 0, duration: 700, ease: 'Sine.Out', onComplete: () => ring.destroy() });
    for (let i = 0; i < 9; i++) {
      const s = this.add.image(u.x + Phaser.Math.Between(-50, 50), u.y - Phaser.Math.Between(0, 40), 'fx_star').setTint(fam.l).setBlendMode(Phaser.BlendModes.ADD).setScale(0.2).setAlpha(0).setDepth(u.y + 2);
      this.tweens.add({ targets: s, y: s.y - Phaser.Math.Between(110, 190), alpha: { from: 0.9, to: 0 }, scale: 0.55, duration: Phaser.Math.Between(700, 1100), delay: i * 50, ease: 'Sine.Out', onComplete: () => s.destroy() });
    }
  }

  // ---------- Adventure → выбор похода ----------
  openExpedition() {
    if (this.sheet) return;
    sfx.play('ui_confirm');
    this.hints.done('go');
    this.input.enabled = false;
    this.scene.launch('Expedition');
  }

  update(time, delta) {
    this.offerHints();
    this.updateFire(time);
    for (const u of this.heroes) u.sync(delta);
  }
}
