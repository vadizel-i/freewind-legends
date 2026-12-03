import { CONFIG } from '../config.js';
import * as sfx from '../audio/sfx.js';
import { duckMusic } from '../audio/music.js';
import { track } from '../analytics.js';
import { ensureTextures, ensurePlaque, css } from '../battle/textures.js';
import * as fx from '../battle/fx.js';
import { Chest } from '../ui/Chest.js';
import { makeButton, popIn } from '../ui/Button.js';
import { Hints } from '../ui/Hint.js';
import { showCopyButton } from '../playtest.js';
import { STATE, save, addGold, addItem, equip, owns, completeRun } from '../state.js';

// Итоги похода поверх боя (docs/TASK_meta.md п.3, числа — config.result).
// Победа: Victory → золото счётчиком → шкала удачи из боя докручивается до итога → сундук по редкости
// падает → 3 тапа тряски → заливка мёдом и открытие → вещь вылетает и крутится в лучах → карточка → Equip / Later.
// Поражение: Defeat и Try again, без наград. Данные: { result, score, type, from: {x,y} — шкала удачи в HUD боя }.
const FONT = '"Trebuchet MS", Verdana, sans-serif';
const RARITY_ORDER = ['common', 'rare', 'legendary'];

// Удача сундука (SPEC §6) и её части; fill — заполнение шкалы боя 0..1
export function computeLuck(score, type = 'normal') {
  const L = CONFIG.result.luck;
  const fill = Phaser.Math.Clamp(score / CONFIG.hud.luckMax, 0, 1);
  const meter = L.meterMax * fill;
  const extra = L.base + (L.typeBonus[type] ?? 0);
  return { fill, meter, total: Math.min(L.cap, meter + extra) };
}

// Сценарный сундук: итог удачи подгоняется под редкость награды (шкала не обгоняет сундук и не отстаёт от него):
// не меньше порога этой редкости и меньше порога следующей
export function fitLuck(total, rarity) {
  const L = CONFIG.result.luck, i = RARITY_ORDER.indexOf(rarity);
  const lo = i > 0 ? L.rarityAt[rarity] : 0, nextR = RARITY_ORDER[i + 1];
  const hi = nextR ? L.rarityAt[nextR] - 1 : L.cap;
  return Phaser.Math.Clamp(total, lo, hi);
}

export function rarityForLuck(luck, type = 'normal') {
  const L = CONFIG.result.luck;
  let r = luck >= L.rarityAt.legendary ? 'legendary' : luck >= L.rarityAt.rare ? 'rare' : 'common';
  const min = L.minRarity[type] ?? 'common';
  if (RARITY_ORDER.indexOf(min) > RARITY_ORDER.indexOf(r)) r = min;
  return r;
}

// Вещь редкости: сначала те, которых нет; все есть — любая (дубль → золото)
export function rollItem(rarity) {
  const pool = Object.keys(CONFIG.items).filter((k) => CONFIG.items[k].rarity === rarity);
  const fresh = pool.filter((k) => !owns(k));
  return Phaser.Utils.Array.GetRandom(fresh.length ? fresh : pool) ?? null;
}

export class ResultScene extends Phaser.Scene {
  constructor() { super('Result'); }

  init(data) { this.res = data ?? {}; }

  create() {
    ensureTextures(this);
    this.W = this.scale.width;
    this.H = this.scale.height;
    this.taps = 0;
    this.tapWaiter = null;
    showCopyButton(true);
    this.events.once('shutdown', () => showCopyButton(false));
    this.input.on('pointerdown', () => { const w = this.tapWaiter; this.tapWaiter = null; w?.(); });
    this.shade = this.add.rectangle(0, 0, this.W, this.H, CONFIG.colors.ink, 0).setOrigin(0).setDepth(0);
    this.tweens.add({ targets: this.shade, fillAlpha: CONFIG.result.shade, duration: 500, ease: 'Sine.Out' });
    if (this.res.result === 'win') this.victory();
    else this.defeat();
  }

  // ---------- общие ----------
  wait(ms) { return new Promise((r) => this.time.delayedCall(ms, r)); }
  tween(cfg) { return new Promise((r) => this.tweens.add({ ...cfg, onComplete: r })); }
  nextTap() { return new Promise((r) => { this.tapWaiter = r; }); }

  text(x, y, str, size, color = CONFIG.colors.text, extra = {}) {
    return this.add.text(x, y, str, {
      fontFamily: FONT, fontSize: `${size}px`, color, stroke: CONFIG.colors.textStroke, strokeThickness: Math.max(3, size / 8), resolution: 2, ...extra,
    }).setOrigin(0.5).setDepth(100);
  }

  title(str, color) {
    const t = this.text(this.W / 2, this.H * 0.1, str, 72, color, { strokeThickness: 8 }).setScale(0.7).setAlpha(0);
    this.tweens.add({ targets: t, scale: 1, alpha: 1, duration: 380, ease: 'Back.Out' });
    return t;
  }

  // Переход: затемнение до конца, затем лагерь
  async leave() {
    this.input.removeAllListeners();
    await this.tween({ targets: this.shade, fillAlpha: 1, duration: 380, ease: 'Sine.In' });
    this.scene.stop('Battle');   // бой остаётся под итогами: без этого он рисуется поверх лагеря
    this.scene.start('Camp');
  }

  // ---------- поражение ----------
  async defeat() {
    this.title(CONFIG.text.defeat, CONFIG.colors.text);
    const sub = this.text(this.W / 2, this.H * 0.1 + 70, CONFIG.text.noReward, 26).setAlpha(0);
    this.tweens.add({ targets: sub, alpha: 0.85, duration: 300, delay: 400 });
    await this.wait(700);
    popIn(this, makeButton(this, this.W / 2, this.H * 0.62, { label: CONFIG.text.tryAgain, depth: 100, onTap: () => this.leave() }));
  }

  // ---------- победа ----------
  async victory() {
    const R = CONFIG.result, type = this.res.type ?? 'normal';
    const luck = computeLuck(this.res.score ?? 0, type);
    this.rarity = this.res.chest?.rarity ?? rarityForLuck(luck.total, type);
    if (this.res.chest?.rarity) luck.total = fitLuck(luck.total, this.rarity);
    luck.meter = Math.min(luck.meter, luck.total);
    this.itemId = this.res.chest?.item ?? rollItem(this.rarity);
    this.title(CONFIG.text.victory, '#ffe9a6');
    await this.wait(380);
    await this.gold(luck.fill);
    await this.luckBar(luck);
    if (this.res.ultUnlock) await this.ultScene();
    await this.chestSequence();
  }

  // Золото за поход: meta.gold [min, max] по заполнению шкалы, счётчиком
  async gold(fill) {
    const [g0, g1] = CONFIG.meta.gold;
    const amount = Math.round(g0 + (g1 - g0) * fill);
    const y = this.H * 0.1 + 74;
    const coin = this.add.image(this.W / 2 - 56, y, 'badge_coin').setDepth(100).setScale(0);
    coin.setDisplaySize(48, 48); const k = coin.scaleX; coin.setScale(0);
    const t = this.text(this.W / 2 + 14, y, '+0', 40, css(CONFIG.colors.fam.honey.l));
    this.tweens.add({ targets: coin, scale: k, duration: 260, ease: 'Back.Out' });
    sfx.play('coins');
    const c = { v: 0 };
    await this.tween({ targets: c, v: amount, duration: CONFIG.result.goldCountMs, ease: 'Sine.Out', onUpdate: () => t.setText(`+${Math.round(c.v)}`) });
    this.tweens.add({ targets: [coin, t], scale: '*=1.15', duration: 110, yoyo: true });
    addGold(amount);
    this.goldAmount = amount;
  }

  // Шкала удачи: часть из боя прилетает искрами из HUD, затем докручивается база + бонус сложности
  async luckBar(luck) {
    const L = CONFIG.result.luck, fam = CONFIG.colors.fam;
    const w = L.barW, h = L.barH, x0 = (this.W - w) / 2, y = this.H * 0.25;
    const pl = this.add.image(this.W / 2, y + 4, ensurePlaque(this, w + 60, h + 66)).setDepth(90).setAlpha(0);
    const label = this.text(x0 + 8, y - 26, CONFIG.text.luck, 24, css(fam.honey.l)).setOrigin(0, 0.5).setAlpha(0);
    const clover = this.add.image(x0 - 4, y - 26, 'badge_luck').setDepth(100).setAlpha(0);
    clover.setDisplaySize(34, 34); clover.x -= 18;
    const val = this.text(x0 + w - 8, y - 26, '0', 26, css(fam.honey.l)).setOrigin(1, 0.5).setAlpha(0);
    const g = this.add.graphics().setDepth(95).setAlpha(0);
    // Пороги редкости: метка цвета семьи над шкалой
    const marks = ['rare', 'legendary'].map((r) => {
      const mx = x0 + (w * L.rarityAt[r]) / L.cap, f = fam[CONFIG.rarities[r].fam];
      const m = this.add.graphics({ x: mx, y: y + h / 2 }).setDepth(97).setAlpha(0);
      m.fillStyle(CONFIG.colors.ink, 1).fillCircle(0, 0, 11).fillStyle(f.m, 1).fillCircle(0, 0, 8).fillStyle(f.l, 0.9).fillCircle(-2, -2, 3);
      return { r, x: mx, m, f, hit: false };
    });
    this.tweens.add({ targets: [pl, label, clover, val, g, ...marks.map((k) => k.m)], alpha: 1, duration: 260 });
    const st = { v: 0 };
    const draw = () => {
      const fw = (w * st.v) / L.cap;
      g.clear();
      g.fillStyle(CONFIG.colors.ink, 0.6).fillRoundedRect(x0, y, w, h, h / 2);
      if (fw > 2) {
        g.fillStyle(fam.honey.m, 1).fillRoundedRect(x0, y, Math.max(h, fw), h, h / 2);
        g.fillStyle(fam.honey.l, 0.55).fillRoundedRect(x0 + h * 0.3, y + h * 0.14, Math.max(0, fw - h * 0.6), h * 0.24, h * 0.12);
      }
      val.setText(`${Math.round(st.v)}`);
      for (const k of marks) {
        if (k.hit || st.v < L.rarityAt[k.r]) continue;
        k.hit = true;
        this.tweens.add({ targets: k.m, scale: 1.6, duration: 160, yoyo: true, ease: 'Quad.Out' });
        fx.ring(this, k.x, y + h / 2, { size: 90, tint: k.f.m, ms: 420, depth: 98 });
        sfx.play('spark_perfect', { volume: 0.6 });
      }
    };
    draw();
    // Искры из шкалы HUD боя к началу шкалы итогов
    const from = this.res.from ?? { x: this.W - 120, y: this.H * 0.05 };
    for (let i = 0; i < 5; i++) {
      fx.puff(this, 'fx_glow', from.x, from.y, { size: 34, tint: fam.honey.l, depth: 99 }, {
        x: x0 + 20 + i * 8, y: y + h / 2, scale: 0.2, delay: i * 60, duration: 420, ease: 'Sine.InOut',
      });
    }
    await this.wait(420);
    await this.tween({ targets: st, v: luck.meter, duration: L.meterMs, ease: 'Sine.Out', onUpdate: draw });
    await this.wait(160);
    await this.tween({ targets: st, v: luck.total, duration: L.fillMs, ease: 'Cubic.InOut', onUpdate: draw });
    track('luck_total', { luck: Math.round(luck.total), meter: Math.round(luck.meter), rarity: this.rarity });
    this.luck = luck.total;
    await this.wait(250);
  }

  // ---------- ульта за стража (SPEC §14): значок вылетает из центра, крутится в лучах rosewood, плашка, тап — дальше ----------
  async ultScene() {
    const U = CONFIG.ult.unlock, fam = CONFIG.colors.fam.rosewood;
    const cx = this.W / 2, cy = this.H * U.y;
    const rays = this.rayCrown(cx, cy, U.rays, U.rayLen, U.rayAlpha, fam.l, 1);
    const glow = fx.glow(this, cx, cy, { size: U.size * 2, tint: fam.l, alpha: 0, depth: 74 });
    this.tweens.add({ targets: glow, alpha: 0.5, duration: U.flyMs });
    const img = this.add.image(cx, this.H * 0.5, 'badge_ult').setDepth(80);
    const k = U.size / img.width;
    img.setScale(k * 0.2);
    const spin = { t: 0, s: 0.2 };
    const upd = () => img.setScale(k * spin.s * Math.cos(spin.t * Math.PI * 2 * U.spins), k * spin.s);
    this.tweens.add({ targets: img, y: cy, duration: U.flyMs, ease: 'Back.Out' });
    this.tweens.add({ targets: spin, s: 1, duration: U.flyMs, ease: 'Back.Out', onUpdate: upd });
    await this.tween({ targets: spin, t: 1, duration: U.spinMs, ease: 'Cubic.Out', onUpdate: upd });
    upd();
    sfx.play('ult_charge');
    fx.ring(this, cx, cy, { size: U.size * 2.2, tint: fam.l, alpha: 0.7, ms: 600, depth: 76 });
    fx.stars(this, cx, cy, 8, { tint: fam.l, size: 28, dist: [U.size * 0.5, U.size * 0.95], depth: 82 });
    this.tweens.add({ targets: img, y: cy - 8, duration: 1400, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    const plate = this.add.container(cx, cy + U.size * 0.85).setDepth(110);
    const bg = this.add.image(0, 0, ensurePlaque(this, 520, 96));
    const t = this.add.text(0, 0, CONFIG.text.ultUnlocked, { fontFamily: FONT, fontSize: '40px', fontStyle: 'bold', color: css(fam.l), stroke: CONFIG.colors.textStroke, strokeThickness: 5, resolution: 2 }).setOrigin(0.5);
    plate.add([bg, t]);
    popIn(this, plate, 150);
    track('ult_unlock', { run: STATE.run });
    await this.wait(900);
    await this.nextTap();
    this.tweens.add({ targets: [img, plate, rays, glow], alpha: 0, duration: 300 });
    await this.wait(320);
    [img, plate, rays, glow].forEach((o) => o.destroy());
  }

  // ---------- сундук ----------
  async chestSequence() {
    const R = CONFIG.result, LG = R.legendary, legend = this.rarity === 'legendary';
    const fam = CONFIG.colors.fam[CONFIG.rarities[this.rarity].fam];
    const cx = this.W / 2, by = this.H * R.chestY, ch = this.H * R.chestH;
    const chest = this.chest = new Chest(this, this.rarity, cx, by, ch, 60);
    const mid = { x: cx, y: by - ch * 0.45 };
    // Свечение за сундуком: у легендарного растёт с каждым тапом
    const aura = fx.glow(this, mid.x, mid.y, { size: ch * 1.6, tint: fam.m, alpha: 0, depth: 55 });
    const auraK = aura.scaleX;
    await chest.appear();
    this.tweens.add({ targets: aura, alpha: legend ? 0.35 : 0.2, duration: 500 });

    // Первый раз — подсказка с кольцами (config.hints.chest); дальше — просто «Tap!» под сундуком
    // Цель подсказки — здесь: центр сундука
    const hints = new Hints(this, { chest: () => ({ x: mid.x, y: mid.y, r: CONFIG.hints.chest.r }) });
    let opened = false;
    hints.offer('chest', () => !opened);
    const hint = STATE.hints.chest ? this.text(cx, by + 52, CONFIG.text.tapChest, 36, css(CONFIG.colors.fam.honey.l)).setAlpha(0) : null;
    let hintPulse = null;
    if (hint) {
      this.tweens.add({ targets: hint, alpha: 1, duration: 260 });
      hintPulse = this.tweens.add({ targets: hint, scale: 1.12, duration: 520, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    }

    for (let i = 0; i < R.taps; i++) {
      await this.nextTap();
      const k = R.shakeMul[i] ?? 1;
      if (i === 0) {
        opened = true;
        hints.done('chest');
        if (hint) { hintPulse.stop(); this.tweens.add({ targets: hint, alpha: 0, duration: 200 }); }
      }
      fx.stars(this, mid.x, mid.y - ch * 0.2, 3 + i * 2, { tint: fam.l, size: 22 + i * 4, dist: [40, 70 + i * 30], depth: 70 });
      if (legend) {
        this.tweens.add({ targets: aura, scale: auraK * LG.tapGlow[i], alpha: 0.4 + i * 0.12, duration: 320, ease: 'Sine.Out' });
      }
      await chest.shakeOnce(k, i);
      if (k > 1.2) await chest.shakeOnce(k * 0.6, i + 1, false);
    }
    hint?.destroy();
    if (legend) await this.legendCharge(chest, mid, aura, auraK, fam);

    // Заливка мёдом вместо белой вспышки; под ней сундук открывается
    const H = R.honey;
    const fill = this.add.rectangle(0, 0, this.W, this.H, CONFIG.colors.fam.honey.m, 0).setOrigin(0).setDepth(200);
    if (legend) duckMusic(2600);
    const opening = chest.open({ shaken: true });
    await this.wait(CONFIG.anim.chestOpen.crouchMs);
    await this.tween({ targets: fill, fillAlpha: H.alpha * (legend ? 1.15 : 1), duration: H.inMs, ease: 'Sine.Out' });
    this.tweens.add({ targets: fill, fillAlpha: 0, duration: H.outMs * (legend ? 1.4 : 1), ease: 'Sine.InOut', onComplete: () => fill.destroy() });
    STATE.chests++;
    save();
    track('chest_open', { rarity: this.rarity, item: this.itemId, luck: Math.round(this.luck ?? 0), chests: STATE.chests });
    await opening;
    this.tweens.add({ targets: aura, alpha: 0, duration: 600, onComplete: () => aura.destroy() });
    await this.revealItem(mid, fam, legend);
  }

  // Легендарный: заряд — сундук дрожит, перья стягиваются по спирали, свет разгорается
  async legendCharge(chest, mid, aura, auraK, fam) {
    const LG = CONFIG.result.legendary, ms = LG.chargeMs;
    duckMusic(ms + 2400);
    this.tweens.add({ targets: aura, scale: auraK * LG.tapGlow[LG.tapGlow.length - 1] * 1.35, alpha: 0.75, duration: ms, ease: 'Sine.In' });
    const tr = this.tweens.add({ targets: chest.pose, rot: { from: -0.03 * LG.tremble, to: 0.03 * LG.tremble }, duration: 55, yoyo: true, repeat: -1 });
    for (let i = 0; i < LG.inFeathers; i++) {
      const a = (Math.PI * 2 * i) / LG.inFeathers, d = 260 + Math.random() * 80;
      fx.puff(this, 'fx_feather', mid.x + Math.cos(a) * d, mid.y + Math.sin(a) * d * 0.8,
        { size: 34, tint: i % 2 ? fam.l : CONFIG.colors.fam.honey.l, depth: 70, add: false, rotation: a, alpha: 0 },
        { x: mid.x, y: mid.y, alpha: { from: 0.95, to: 0 }, rotation: a + 2.2, scale: 0.3, delay: (i * ms * 0.6) / LG.inFeathers, duration: ms * 0.55, ease: 'Sine.In' });
    }
    for (let i = 0; i < 3; i++) this.time.delayedCall((ms * (i + 1)) / 4, () => fx.ring(this, mid.x, mid.y, { size: 240 - i * 40, tint: fam.l, alpha: 0.5, ms: 500, depth: 66 }));
    sfx.play('chest_shake', { volume: 0.8, rate: 1.15 });
    await this.wait(ms);
    tr.stop();
    chest.pose.rot = 0;
  }

  // Вещь вылетает из сундука вверх и крутится; за ней лучи цвета редкости
  async revealItem(mid, fam, legend) {
    const R = CONFIG.result, I = R.item, LG = R.legendary;
    const item = CONFIG.items[this.itemId];
    if (!item) { this.finishButtons(null); return; }
    const dup = owns(this.itemId);
    addItem(this.itemId);
    if (dup) addGold(R.dupGold);
    const tx = this.W / 2, ty = this.H * I.y;

    // Лучи: корона fx_ray (яркий конец у центра), медленно вращается; у легендарной — две встречные
    const rays = [this.rayCrown(tx, ty, I.rays, I.rayLen, I.rayAlpha, fam.l, 1)];
    if (legend) rays.push(this.rayCrown(tx, ty, LG.rays, LG.rayLen, LG.rayAlpha, fam.m, -1));
    const glow = fx.glow(this, tx, ty, { size: I.size * (legend ? 2.6 : 2), tint: fam.l, alpha: 0, depth: 74 });
    this.tweens.add({ targets: glow, alpha: legend ? 0.7 : 0.5, duration: I.riseMs, ease: 'Sine.Out' });

    const img = this.add.image(mid.x, mid.y, item.icon).setDepth(80);
    const k = I.size / Math.max(img.width, img.height);
    img.setScale(k * 0.25);
    const spin = { t: 0, s: 0.25 };
    const upd = () => img.setScale(k * spin.s * Math.cos(spin.t * Math.PI * 2 * I.spins), k * spin.s);
    this.tweens.add({ targets: img, x: tx, y: ty, duration: I.riseMs, ease: 'Back.Out' });
    this.tweens.add({ targets: spin, s: 1, duration: I.riseMs, ease: 'Back.Out', onUpdate: upd });
    this.tweens.add({ targets: this.chest.root, y: this.chest.root.y + 60, alpha: 0, duration: 520, delay: 300, ease: 'Sine.In' });
    await this.tween({ targets: spin, t: 1, duration: I.spinMs, ease: 'Cubic.Out', onUpdate: upd });
    upd();
    sfx.play('item_reveal');
    fx.ring(this, tx, ty, { size: I.size * 2.2, tint: fam.l, alpha: 0.7, ms: 600, depth: 76 });
    fx.stars(this, tx, ty, legend ? 10 : 6, { tint: fam.l, size: 30, dist: [I.size * 0.5, I.size * 0.95], depth: 82 });
    // Мягкое покачивание вещи
    this.tweens.add({ targets: img, y: ty - 8, duration: 1400, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    if (legend) this.legendAmbience(tx, ty, fam);
    this.card(item, fam, dup);
  }

  rayCrown(x, y, n, len, alpha, tint, dir) {
    const c = this.add.container(x, y).setDepth(72).setAlpha(0);
    for (let i = 0; i < n; i++) {
      const r = this.add.image(0, 0, 'fx_ray').setOrigin(0.5, 0).setRotation((Math.PI * 2 * i) / n)
        .setTint(tint).setBlendMode(Phaser.BlendModes.ADD);
      r.setScale((i % 2 ? 0.7 : 1) * 1.1, ((i % 2 ? 0.75 : 1) * len) / r.height);
      c.add(r);
    }
    this.tweens.add({ targets: c, alpha, duration: 600, ease: 'Sine.Out' });
    this.tweens.add({ targets: c, rotation: dir * Math.PI * 2, duration: CONFIG.result.item.raySpinMs * (dir < 0 ? 1.3 : 1), repeat: -1 });
    return c;
  }

  // Легендарная: перья кружат вокруг вещи, звёзды мерцают
  legendAmbience(x, y, fam) {
    const LG = CONFIG.result.legendary, I = CONFIG.result.item;
    for (let i = 0; i < LG.feathers; i++) {
      const a = (Math.PI * 2 * i) / LG.feathers, r = I.size * (0.8 + Math.random() * 0.5);
      const f = this.add.image(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.7, 'fx_feather').setDepth(78)
        .setTint(i % 3 ? fam.l : CONFIG.colors.fam.honey.l).setAlpha(0).setRotation(a);
      f.setScale(28 / f.width);
      const orbit = { a };
      this.tweens.add({ targets: f, alpha: 0.85, duration: 500, delay: i * 40 });
      this.tweens.add({
        targets: orbit, a: a + Math.PI * 2, duration: 7000 + Math.random() * 2500, repeat: -1,
        onUpdate: () => f.setPosition(x + Math.cos(orbit.a) * r, y + Math.sin(orbit.a) * r * 0.7 + Math.sin(orbit.a * 3) * 10).setRotation(orbit.a + 1.2),
      });
    }
    this.time.addEvent({
      delay: LG.starEveryMs, loop: true,
      callback: () => {
        const a = Math.random() * Math.PI * 2, r = I.size * (0.6 + Math.random() * 0.9);
        fx.puff(this, 'fx_star', x + Math.cos(a) * r, y + Math.sin(a) * r * 0.8, { size: 18 + Math.random() * 16, tint: Math.random() < 0.5 ? fam.l : CONFIG.colors.fam.honey.l, depth: 79, alpha: 0 },
          { alpha: { from: 0, to: 0.9 }, scale: '*=1.3', rotation: '+=0.8', duration: 520, yoyo: true, ease: 'Sine.InOut' });
      },
    });
  }

  // Карточка вещи: значок в рамке цвета редкости, редкость, имя, что даёт
  card(item, fam, dup) {
    const W = this.W, cw = 600, chH = 190, y = this.H * CONFIG.result.cardY;
    const rar = CONFIG.rarities[item.rarity];
    const c = this.add.container(W / 2, y).setDepth(110);
    const bg = this.add.image(0, 0, ensurePlaque(this, cw, chH));
    const fx0 = -cw / 2 + 100;
    const frame = this.add.graphics();
    frame.fillStyle(CONFIG.colors.ink, 0.55).fillCircle(fx0, 0, 66);
    frame.lineStyle(6, fam.m, 1).strokeCircle(fx0, 0, 66).lineStyle(2, fam.l, 0.6).strokeCircle(fx0, 0, 58);
    const ic = this.add.image(fx0, 0, item.icon);
    ic.setScale(100 / Math.max(ic.width, ic.height));
    const tx = fx0 + 92;
    const t1 = this.add.text(tx, -52, rar.label.toUpperCase(), { fontFamily: FONT, fontSize: '20px', fontStyle: 'bold', color: css(fam.l), resolution: 2, letterSpacing: 2 }).setOrigin(0, 0.5);
    const t2 = this.add.text(tx, -14, item.name, { fontFamily: FONT, fontSize: '32px', fontStyle: 'bold', color: CONFIG.colors.text, stroke: CONFIG.colors.textStroke, strokeThickness: 4, resolution: 2, wordWrap: { width: cw - 210 } }).setOrigin(0, 0.5);
    const t3 = this.add.text(tx, 34, dup ? `${CONFIG.text.owned} · +${CONFIG.result.dupGold}` : item.desc, { fontFamily: FONT, fontSize: '23px', color: css(CONFIG.colors.cream), resolution: 2, wordWrap: { width: cw - 210 } }).setOrigin(0, 0.5).setAlpha(0.9);
    c.add([bg, frame, ic, t1, t2, t3]);
    popIn(this, c, 150);
    this.cardC = c;
    this.finishButtons(item, dup);
  }

  finishButtons(item, dup = false) {
    const y = this.H * CONFIG.result.buttonsY, W = this.W;
    const done = () => { if (!this.res.debug) completeRun(); this.leave(); };
    if (!item || dup || STATE.equipped[item.slot] === this.itemId) {
      popIn(this, makeButton(this, W / 2, y, { label: CONFIG.text.next, depth: 120, onTap: done }), 400);
      return;
    }
    let used = false;
    const eq = makeButton(this, W / 2 - 150, y, {
      label: CONFIG.text.equip, depth: 120,
      onTap: () => {
        if (used) return; used = true;
        equip(this.itemId);
        sfx.play('equip');
        this.tweens.add({ targets: this.cardC, scale: 1.05, duration: 140, yoyo: true, ease: 'Quad.Out' });
        eq.label.setText(CONFIG.text.equipped);
        this.time.delayedCall(650, done);
      },
    });
    const later = makeButton(this, W / 2 + 150, y, { label: CONFIG.text.later, style: 'wood', w: 220, depth: 120, size: 30, onTap: () => { if (!used) { used = true; done(); } } });
    popIn(this, eq, 400);
    popIn(this, later, 480);
  }
}
