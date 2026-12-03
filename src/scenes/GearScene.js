import { CONFIG } from '../config.js';
import * as sfx from '../audio/sfx.js';
import { track } from '../analytics.js';
import { Unit } from '../battle/Unit.js';
import * as formation from '../battle/formation.js';
import { computeLayout } from '../battle/layout.js';
import { ensureTextures, ensurePlaque, PLAQUE_PAD, css } from '../battle/textures.js';
import { makeButton } from '../ui/Button.js';
import { Hints } from '../ui/Hint.js';
import { scriptFor } from '../script.js';
import { STATE, loadout, owns, equip, markGearSeen } from '../state.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';
const SLOTS = ['weapon', 'necklace', 'costume'];   // порядок как в макете
const D = 1000;                                       // слой интерфейса выше героя (глубина героя = его y)

// Рамка ячейки: обычная — светлое дерево, редкая — pistachio, легендарная — rosewood (config.rarities); пустая — пунктир cream 20%
function cellTexture(scene, rarity, size) {
  const key = `gear_cell_${rarity ?? 'empty'}_${size}`;
  if (scene.textures.exists(key)) return key;
  const P = PLAQUE_PAD, col = CONFIG.colors, r = 22;
  const t = scene.textures.createCanvas(key, size + P * 2, size + P * 2);
  const ctx = t.getContext();
  const rr = (x, y, w, h, rad) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, rad); };
  if (rarity) { ctx.fillStyle = 'rgba(59,42,46,0.45)'; rr(P + 2, P + 5, size, size, r); ctx.fill(); }
  if (rarity) {
    const g = ctx.createLinearGradient(0, P, 0, P + size);
    g.addColorStop(0, '#5a4338'); g.addColorStop(1, '#3f2f2f');
    ctx.fillStyle = g; rr(P, P, size, size, r); ctx.fill();
  }
  const edge = rarity === 'legendary' ? css(col.fam.rosewood.m) : rarity === 'rare' ? css(col.fam.pistachio.m) : rarity === 'common' ? '#b08d68' : 'rgba(255,243,214,0.2)';
  ctx.lineWidth = rarity ? 6 : 3; ctx.strokeStyle = edge;
  if (!rarity) ctx.setLineDash([10, 8]);
  rr(P + 3, P + 3, size - 6, size - 6, r - 3); ctx.stroke();
  ctx.setLineDash([]);
  if (rarity) { ctx.lineWidth = 3; ctx.strokeStyle = css(col.ink); rr(P, P, size, size, r); ctx.stroke(); }
  t.refresh();
  return key;
}

// Мелкие знаки экрана, запекаются один раз: стрелка «назад», галочка надетой вещи, замок закрытого слота
function ensureGearIcons(scene) {
  const col = CONFIG.colors, ink = css(col.ink), cream = css(col.cream);
  const make = (key, w, h, draw) => {
    if (scene.textures.exists(key)) return;
    const t = scene.textures.createCanvas(key, w, h), ctx = t.getContext();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    draw(ctx, w, h); t.refresh();
  };
  make('gear_arrow', 64, 64, (ctx) => {
    const path = () => { ctx.beginPath(); ctx.moveTo(52, 32); ctx.lineTo(12, 32); ctx.moveTo(30, 14); ctx.lineTo(12, 32); ctx.lineTo(30, 50); };
    ctx.strokeStyle = ink; ctx.lineWidth = 13; path(); ctx.stroke();
    ctx.strokeStyle = cream; ctx.lineWidth = 7; path(); ctx.stroke();
  });
  make('gear_check', 48, 48, (ctx) => {
    ctx.fillStyle = css(col.fam.pistachio.m); ctx.strokeStyle = ink; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(24, 24, 20, 0, 7); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = cream; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(14, 25); ctx.lineTo(21, 32); ctx.lineTo(34, 16); ctx.stroke();
  });
  make('gear_dot', 32, 32, (ctx) => {
    ctx.fillStyle = css(col.fam.rosewood.m); ctx.strokeStyle = ink; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(16, 16, 12, 0, 7); ctx.fill(); ctx.stroke();
  });
  make('gear_lock', 64, 64, (ctx) => {
    ctx.strokeStyle = ink; ctx.lineWidth = 12; ctx.beginPath(); ctx.arc(32, 25, 11, Math.PI, 0); ctx.lineTo(43, 30); ctx.moveTo(21, 25); ctx.lineTo(21, 30); ctx.stroke();
    ctx.strokeStyle = cream; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(32, 25, 11, Math.PI, 0); ctx.lineTo(43, 30); ctx.moveTo(21, 25); ctx.lineTo(21, 30); ctx.stroke();
    ctx.fillStyle = css(col.fam.honey.m); ctx.strokeStyle = ink; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.roundRect(14, 28, 36, 28, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(32, 41, 4, 0, 7); ctx.fill(); ctx.fillRect(30, 42, 4, 8);
  });
  // Размытый лагерь: мини-копия bg_camp, при растяжении линейный фильтр даёт мягкий размыв без затрат в кадре
  if (!scene.textures.exists('gear_bg')) {
    const src = scene.textures.get('bg_camp').getSourceImage(), t = scene.textures.createCanvas('gear_bg', 64, 96), ctx = t.getContext();
    ctx.drawImage(src, 0, 0, src.width, src.height, 0, 0, 64, 96); t.refresh();
  }
}

// Экран снаряжения поверх лагеря (docs/TASK_ui.md п.6, макет docs/gear_concept.png).
export class GearScene extends Phaser.Scene {
  constructor() { super('Gear'); }

  create() {
    this.closing = false;   // сцена переиспользуется: без сброса «назад» работает только при первом открытии
    ensureTextures(this);
    ensureGearIcons(this);
    const G = CONFIG.gear, col = CONFIG.colors;
    this.W = this.scale.width;
    this.H = this.scale.height;
    const { safeTop, safeBottom } = computeLayout(this);
    this.safeTop = safeTop;
    this.open = scriptFor(STATE.run).camp?.slots ?? ['weapon'];   // какие слоты открыты по сценарию
    this.fresh = new Set(STATE.inventory.filter((id) => !STATE.seenGear.includes(id)));   // «новое»: точка, пока вещь не выбрана
    markGearSeen();
    this.filter = null;
    this.ui = [];
    this.loadout = loadout();   // Unit берёт экипировку лидера из scene.loadout

    // Низ раскладки: слоты на 0.45 H, но сетка сумки не уходит ниже экрана (от центра слотов до низа сетки 2 ряда ≈ 721 px)
    const gridH = Math.max(2, Math.ceil(G.minCells / 4)) * (G.cell + G.cellGap) - G.cellGap;
    this.slotsY = Math.min(this.H * 0.45, this.H - safeBottom - 24 - (G.slot / 2 + 24 + 26 + 40 + G.cardH + 30 + 36 + gridH));
    this.leaderFeet = this.slotsY - G.slot / 2 - 40;
    this.leaderH = Math.min(G.leaderH * this.H, this.leaderFeet - (safeTop + 26 + G.back + 24));

    // Фон: размытый лагерь + ink 62%
    const s = Math.max(this.W / 64, this.H / 96);
    this.add.image(this.W / 2, this.H / 2, 'gear_bg').setScale(s).setDepth(-10);
    this.add.rectangle(0, 0, this.W, this.H, col.ink, G.dim).setOrigin(0).setDepth(-9);

    this.buildTop();
    this.buildLeader();
    this.pick = this.firstPick();
    this.buildAll();

    this.hints = new Hints(this, { equip: () => (this.equipBtn ? { x: this.equipBtn.x, y: this.equipBtn.y, r: CONFIG.hints.equip.r } : null) });
    this.hints.offer('equip', () => !!this.equipBtn && !STATE.equipped.weapon && CONFIG.items[this.pick]?.slot === 'weapon');
    this.scale.on('resize', this.onResize, this);
    this.events.once('shutdown', () => { this.scale.off('resize', this.onResize, this); this.leader?.destroy(); });
    this.cameras.main.fadeIn(200, 59, 42, 46);
    track('gear_open', { run: STATE.run });
  }

  onResize() {
    if (this.scale.height === this.H && this.scale.width === this.W) return;
    this.scene.restart();
  }

  // Какая вещь выбрана при открытии: новая (точка «!»), иначе надетое оружие, иначе первая
  firstPick() {
    const owned = Object.keys(CONFIG.items).filter((id) => owns(id) && this.open.includes(CONFIG.items[id].slot));
    return [...this.fresh].find((id) => owned.includes(id)) ?? STATE.equipped.weapon ?? owned[0] ?? null;
  }

  // ---------- верх: назад + заголовок ----------
  buildTop() {
    const G = CONFIG.gear, col = CONFIG.colors, T = CONFIG.camp.top, P = PLAQUE_PAD;
    const y = this.safeTop + T.gold.y + T.gold.h / 2, x = 20 + G.back / 2;
    const back = this.add.container(x, y).setDepth(D + 2).setSize(G.back * 1.5, G.back * 1.5).setInteractive({ useHandCursor: true });
    back.add([this.add.image(0, 0, ensurePlaque(this, G.back, G.back, G.back / 2)), this.add.image(-2, 0, 'gear_arrow').setDisplaySize(50, 50)]);
    back.on('pointerdown', () => { this.tweens.add({ targets: back, scale: 0.92, duration: 70, yoyo: true }); this.close(); });
    this.add.text(this.W / 2, y, CONFIG.text.gear, { fontFamily: FONT, fontStyle: 'bold', fontSize: `${T.title.size}px`, color: css(col.fam.honey.l), stroke: css(col.ink), strokeThickness: T.title.stroke, resolution: 2 }).setOrigin(0.5).setDepth(D + 2);
    this.add.rectangle(this.W / 2, y + T.title.lineY, T.title.lineW, T.title.lineH, col.fam.honey.m).setDepth(D + 2);
  }

  close() {
    if (this.closing) return;
    this.closing = true;
    sfx.play('ui_back');
    this.scene.get('Camp')?.onGearClosed?.();
    this.scene.stop();
  }

  // ---------- лидер крупно: сразу меняет вид при Equip ----------
  buildLeader() {
    const G = CONFIG.gear, fam = CONFIG.colors.fam;
    const id = Object.keys(CONFIG.heroes).find((k) => CONFIG.heroes[k].leader), def = CONFIG.heroes[id];
    const x = this.W / 2, y = this.leaderFeet;
    this.add.image(x, y - this.leaderH * 0.48, 'fx_glow').setTint(fam.pistachio.m).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.5).setScale(G.glow).setDepth(-5);
    this.add.image(x, y, 'fx_glow').setTint(0x000000).setAlpha(0.45).setScale(2.4, 0.5).setDepth(-4);   // тень под ногами
    const fake = { scene: { h: this.leaderH / (CONFIG.formation.heroHeight * CONFIG.sprites[formation.texOf(def)].height) } };
    this.leader = new Unit(this, id, def, 'hero', { x, y, row: { scale: 1, haze: 0, t: 1 }, bodyScale: formation.bodyScaleFor(this, fake, def) });
    this.leader.sync(0);
  }

  applyGear() {
    const lo = loadout();
    this.leader.equipWeapon(lo.weapon);
    this.leader.setGear(lo);
  }

  // ---------- слоты, карточка, сумка: пересобираются целиком (мало объектов) ----------
  buildAll() {
    this.ui.forEach((o) => o.destroy());
    this.ui = [];
    this.equipBtn = null;
    this.buildSlots();
    this.buildCard();
    this.buildBag();
  }

  add_(o) { this.ui.push(o); return o; }

  buildSlots() {
    const G = CONFIG.gear, col = CONFIG.colors, T = CONFIG.text, step = G.slot + G.slotGap, k = G.slot / this.textures.get('ui_socket').getSourceImage().width;
    this.slotPos = {};
    SLOTS.forEach((slot, i) => {
      const x = this.W / 2 + (i - 1) * step, y = this.slotsY, opened = this.open.includes(slot), id = STATE.equipped[slot], it = CONFIG.items[id];
      this.slotPos[slot] = { x, y };
      const c = this.add_(this.add.container(x, y).setDepth(D));
      const sock = this.add.image(0, 0, 'ui_socket').setScale(k).setAlpha(opened ? 1 : 0.55);
      c.add(sock);
      if (opened && it) {
        const ic = this.add.image(0, 0, it.icon); ic.setScale((G.slot * 0.62) / Math.max(ic.width, ic.height)); c.add(ic);
        const edge = it.rarity === 'rare' ? col.fam.pistachio.m : it.rarity === 'legendary' ? col.fam.rosewood.m : null;
        if (edge) c.add(this.add.circle(0, 0, G.slot * 0.355).setStrokeStyle(5, edge));
      }
      if (!opened) c.add(this.add.image(0, 0, 'gear_lock').setDisplaySize(52, 52));
      if (opened && this.filter === slot) c.add(this.add.circle(0, 0, G.slot * 0.52).setStrokeStyle(5, col.cream));
      if (opened) {
        this.add_(this.add.text(x, y + G.slot / 2 + 24, T.slots[slot], { fontFamily: FONT, fontStyle: 'bold', fontSize: '21px', color: css(col.cream), stroke: css(col.ink), strokeThickness: 4, resolution: 2 }).setOrigin(0.5).setDepth(D));
        c.setSize(G.slot * 1.5, G.slot * 1.5).setInteractive({ useHandCursor: true });
        c.on('pointerdown', () => {
          sfx.play('ui_click');
          this.filter = this.filter === slot ? null : slot;
          // Выбранная вещь остаётся в сумке: иначе — надетая в слоте или первая в слоте
          if (this.filter && CONFIG.items[this.pick]?.slot !== this.filter) {
            this.pick = STATE.equipped[slot] ?? Object.keys(CONFIG.items).find((x2) => CONFIG.items[x2].slot === slot && owns(x2)) ?? this.pick;
          }
          this.buildAll();
        });
      }
    });
  }

  // Карточка выбранной вещи: ячейка, имя, чип редкости, «слот · что даёт», Equip / Equipped
  buildCard() {
    const G = CONFIG.gear, col = CONFIG.colors, T = CONFIG.text, id = this.pick, it = CONFIG.items[id];
    const top = this.slotsY + G.slot / 2 + 24 + 26 + 40 - 10, left = (this.W - G.cardW) / 2;
    this.cardTop = top;
    this.add_(this.add.image(this.W / 2, top + G.cardH / 2, ensurePlaque(this, G.cardW, G.cardH, 22)).setDepth(D));
    if (!it) return;
    const rar = CONFIG.rarities[it.rarity], fam = col.fam[rar.fam];
    const cx = left + 20 + G.cardCell / 2, cy = top + 20 + G.cardCell / 2;
    this.add_(this.add.image(cx, cy, cellTexture(this, it.rarity, G.cardCell)).setDepth(D + 1));
    const ic = this.add_(this.add.image(cx, cy, it.icon).setDepth(D + 2));
    ic.setScale((G.cardCell * 0.8) / Math.max(ic.width, ic.height));
    this.cardIcon = { x: cx, y: cy, scale: ic.scale, key: it.icon };
    const tx = cx + G.cardCell / 2 + 22, maxW = left + G.cardW - 20 - tx;
    const name = this.add_(this.add.text(tx, top + 46, it.name, { fontFamily: FONT, fontStyle: 'bold', fontSize: '38px', color: css(fam.l), stroke: css(col.ink), strokeThickness: 6, resolution: 2 }).setOrigin(0, 0.5).setDepth(D + 1));
    if (name.width > maxW) name.setScale(maxW / name.width);
    // Чип редкости
    const chip = this.add_(this.add.text(tx + 14, top + 90, rar.label, { fontFamily: FONT, fontStyle: 'bold', fontSize: '21px', color: css(col.cream), resolution: 2 }).setOrigin(0, 0.5).setDepth(D + 2));
    const cw = chip.width + 28, gfx = this.add_(this.add.graphics().setDepth(D + 1));
    gfx.fillStyle(fam.d, 1).fillRoundedRect(tx, top + 90 - 17, cw, 34, 12).lineStyle(2, fam.m, 0.9).strokeRoundedRect(tx, top + 90 - 17, cw, 34, 12);
    // слот · что даёт (строка переносится, не наезжая на Equip)
    this.add_(this.add.text(tx + cw + 14, top + 90, `${T.slots[it.slot]} · ${it.desc}`, { fontFamily: FONT, fontSize: '21px', color: css(col.cream), resolution: 2, wordWrap: { width: left + G.cardW - 20 - (tx + cw + 14) } }).setOrigin(0, 0.5).setAlpha(0.9).setDepth(D + 1));
    // Equip / Equipped
    const bx = left + G.cardW - 20 - 88, by = top + G.cardH - 20 - 30;
    if (STATE.equipped[it.slot] === id) {
      this.add_(this.add.text(bx, by, T.equipped, { fontFamily: FONT, fontStyle: 'bold', fontSize: '30px', color: css(col.cream), stroke: css(col.ink), strokeThickness: 5, resolution: 2 }).setOrigin(0.5).setDepth(D + 2));
    } else {
      this.equipBtn = this.add_(makeButton(this, bx, by, { w: 176, h: 60, label: T.equip, size: 30, depth: D + 2, onTap: () => this.doEquip(id) }));
    }
  }

  doEquip(id) {
    const it = CONFIG.items[id], from = this.cardIcon, to = this.slotPos[it.slot];
    this.hints.done('equip');
    equip(id);
    sfx.play('equip');
    this.applyGear();
    // Вещь летит из карточки в слот, затем всё пересобирается
    const fly = this.add.image(from.x, from.y, from.key).setScale(from.scale).setDepth(D + 5);
    this.tweens.add({ targets: fly, x: to.x, y: to.y, scale: (CONFIG.gear.slot * 0.62) / Math.max(fly.width, fly.height), duration: 320, ease: 'Sine.InOut', onComplete: () => {
      fly.destroy();
      this.buildAll();
      const sl = this.ui.find((o) => o.type === 'Container' && Math.abs(o.x - to.x) < 1);
      if (sl) this.tweens.add({ targets: sl, scale: { from: 1.15, to: 1 }, duration: 260, ease: 'Back.Out' });
    } });
    this.buildCardEquipped();
  }

  // Пока вещь летит: карточка уже показывает «Equipped»
  buildCardEquipped() {
    this.equipBtn?.destroy(); this.equipBtn = null;
    const G = CONFIG.gear, col = CONFIG.colors, left = (this.W - G.cardW) / 2;
    this.add_(this.add.text(left + G.cardW - 20 - 88, this.cardTop + G.cardH - 50, CONFIG.text.equipped, { fontFamily: FONT, fontStyle: 'bold', fontSize: '30px', color: css(col.cream), stroke: css(col.ink), strokeThickness: 5, resolution: 2 }).setOrigin(0.5).setDepth(D + 2));
  }

  // Сумка: Bag N, сетка 4 колонки; надетые — галочка, выбранная — рамка cream, новые — точка, пустые до minCells — пунктир
  buildBag() {
    const G = CONFIG.gear, col = CONFIG.colors, left = (this.W - G.cardW) / 2, step = G.cell + G.cellGap;
    const all = Object.keys(CONFIG.items).filter((id) => owns(id) && this.open.includes(CONFIG.items[id].slot));
    const list = this.filter ? all.filter((id) => CONFIG.items[id].slot === this.filter) : all;
    const labelY = this.cardTop + G.cardH + 36, gridTop = labelY + 34;
    const bag = this.add_(this.add.text(left + 6, labelY, CONFIG.text.bag, { fontFamily: FONT, fontStyle: 'bold', fontSize: '32px', color: css(col.cream), stroke: css(col.ink), strokeThickness: 5, resolution: 2 }).setOrigin(0, 0.5).setDepth(D));
    this.add_(this.add.text(bag.x + bag.width + 12, labelY + 3, String(all.length), { fontFamily: FONT, fontStyle: 'bold', fontSize: '24px', color: css(col.cream), resolution: 2 }).setOrigin(0, 0.5).setAlpha(0.65).setDepth(D));
    const cells = Math.max(G.minCells, Math.ceil(list.length / 4) * 4);
    for (let i = 0; i < cells; i++) {
      const x = left + (i % 4) * step + G.cell / 2, y = gridTop + Math.floor(i / 4) * step + G.cell / 2, id = list[i], it = CONFIG.items[id];
      if (!it) { this.add_(this.add.image(x, y, cellTexture(this, null, G.cell)).setDepth(D)); continue; }
      if (it.rarity === 'legendary') this.add_(this.add.image(x, y, 'fx_glow').setTint(col.fam.rosewood.m).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.35).setDisplaySize(G.cell * 1.5, G.cell * 1.5).setDepth(D - 1));
      this.add_(this.add.image(x, y, cellTexture(this, it.rarity, G.cell)).setDepth(D));
      const ic = this.add_(this.add.image(x, y, it.icon).setDepth(D + 1));
      ic.setScale((G.cell * 0.76) / Math.max(ic.width, ic.height));
      if (id === this.pick) {
        const g = this.add_(this.add.graphics().setDepth(D + 2));
        g.lineStyle(5, col.cream, 1).strokeRoundedRect(x - G.cell / 2 - 7, y - G.cell / 2 - 7, G.cell + 14, G.cell + 14, 26);
      }
      if (STATE.equipped[it.slot] === id) this.add_(this.add.image(x + G.cell / 2 - 10, y - G.cell / 2 + 10, 'gear_check').setDisplaySize(42, 42).setDepth(D + 3));
      else if (this.fresh.has(id) && id !== this.pick) this.add_(this.add.image(x + G.cell / 2 - 12, y - G.cell / 2 + 12, 'gear_dot').setDisplaySize(30, 30).setDepth(D + 3));
      const hit = this.add_(this.add.zone(x, y, G.cell, G.cell).setDepth(D + 4).setInteractive({ useHandCursor: true }));
      hit.on('pointerdown', () => {
        if (this.pick === id) return;
        sfx.play('ui_click');
        this.pick = id; this.fresh.delete(id);
        this.buildAll();
      });
    }
  }

  update(_t, delta) { this.leader?.sync(delta); }
}
