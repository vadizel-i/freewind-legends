import { CONFIG } from '../config.js';
import * as sfx from '../audio/sfx.js';
import { track } from '../analytics.js';
import { css } from '../battle/textures.js';
import { computeLayout } from '../battle/layout.js';
import { STATE, partyPower } from '../state.js';
import { scriptFor } from '../script.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';
const D = 9600;
const PAD = 8;

// Карточка похода (docs/TASK_meta.md п.5): кроп фона локации под скруглением, тип и бонус удачи — три параметра SPEC §2.
// Запекается в текстуру: фон, затемнение снизу, рамка цвета типа (редкость → семья palette), locked — затемнение.
function cardTexture(scene, type, w, h, locked) {
  const key = `exp_card_${type}_${w}x${h}${locked ? '_l' : ''}`;
  if (scene.textures.exists(key)) return key;
  const E = CONFIG.expedition.types[type], bg = CONFIG.backgrounds[E.bg], col = CONFIG.colors;
  const fam = col.fam[CONFIG.rarities[type === 'normal' ? 'common' : type].fam];
  const t = scene.textures.createCanvas(key, w + PAD * 2, h + PAD * 2);
  const ctx = t.getContext();
  const rr = (x, y, ww, hh, r) => { ctx.beginPath(); ctx.roundRect(x, y, ww, hh, r); };
  ctx.fillStyle = 'rgba(59,42,46,0.45)'; rr(PAD + 2, PAD + 6, w, h, 24); ctx.fill();
  ctx.save();
  rr(PAD, PAD, w, h, 24); ctx.clip();
  const img = scene.textures.get(bg.key).getSourceImage();
  const sy = img.height * E.cropY[0], sh = img.height * (E.cropY[1] - E.cropY[0]), sw = Math.min(img.width, sh * (w / h));
  ctx.drawImage(img, (img.width - sw) / 2, sy, sw, sh, PAD, PAD, w, h);
  const g = ctx.createLinearGradient(0, PAD, 0, PAD + h);
  g.addColorStop(0, 'rgba(59,42,46,0.05)'); g.addColorStop(0.5, 'rgba(59,42,46,0.15)'); g.addColorStop(1, 'rgba(59,42,46,0.82)');
  ctx.fillStyle = g; ctx.fillRect(PAD, PAD, w, h);
  if (locked) { ctx.fillStyle = 'rgba(59,42,46,0.6)'; ctx.fillRect(PAD, PAD, w, h); }
  ctx.restore();
  ctx.lineWidth = 6; ctx.strokeStyle = locked ? 'rgba(255,243,214,0.3)' : css(fam.m); rr(PAD + 3, PAD + 3, w - 6, h - 6, 21); ctx.stroke();
  ctx.lineWidth = 3; ctx.strokeStyle = css(col.ink); rr(PAD, PAD, w, h, 24); ctx.stroke();
  t.refresh();
  return key;
}

// Выбор похода — шторка поверх лагеря (CampScene уходит в паузу ввода, пока она открыта).
// Карточки — config.script[N].cards; с похода 4 две и закрытая «Mountains» (тизер); минимальная сила отряда —
// config.expedition.minPower (проверяется после сценария, script.locks).
export class ExpeditionScene extends Phaser.Scene {
  constructor() { super('Expedition'); }

  create() {
    const X = CONFIG.expedition, col = CONFIG.colors, T = CONFIG.text;
    this.W = this.scale.width;
    this.H = this.scale.height;
    const S = scriptFor(STATE.run);   // карточки, замки и тизер — по сценарию (config.script)
    const types = S.cards ?? X.all;
    const power = partyPower();
    const teaser = !!S.teaser;
    this.locks = S.locks !== false;
    const { w, h, gap, titleH, teaserH } = X.card;
    const sh = titleH + types.length * (h + gap) + (teaser ? teaserH + gap : 0) + 36 + computeLayout(this).safeBottom;
    this.top = this.H - sh;
    this.closing = false;

    this.shade = this.add.rectangle(0, 0, this.W, this.H, col.ink, 0).setOrigin(0).setDepth(D).setInteractive();
    this.tweens.add({ targets: this.shade, fillAlpha: 0.6, duration: 220 });
    const openedAt = this.time.now;
    this.shade.on('pointerdown', () => { if (this.time.now - openedAt > 350) this.close(); });

    const body = this.body = this.add.container(0, this.H + 20).setDepth(D + 1);
    body.add(this.add.image(0, 0, 'fx_panel').setOrigin(0).setDisplaySize(this.W, sh + 40));
    body.add(this.add.rectangle(0, 0, this.W, 4, col.ink, 0.8).setOrigin(0));
    body.add(this.add.rectangle(0, 4, this.W, 2, col.cream, 0.18).setOrigin(0));
    body.add(this.add.text(this.W / 2, titleH / 2 + 4, T.chooseRun, { fontFamily: FONT, fontStyle: 'bold', fontSize: '38px', color: CONFIG.colors.text, stroke: CONFIG.colors.textStroke, strokeThickness: 6, resolution: 2 }).setOrigin(0.5));

    let y = titleH + h / 2;
    types.forEach((type) => {
      const need = X.minPower[type] ?? 0, locked = this.locks && power < need;
      body.add(this.card(this.W / 2, y, type, locked, need, power));
      y += h + gap;
    });
    if (teaser) body.add(this.teaserCard(this.W / 2, y - h / 2 + teaserH / 2));

    this.tweens.add({ targets: body, y: this.top, duration: 280, ease: 'Back.Out' });
    track('expedition_open', { run: STATE.run, types: types.join(','), power });
  }

  card(x, y, type, locked, need, power) {
    const X = CONFIG.expedition, { w, h } = X.card, col = CONFIG.colors, T = CONFIG.text, E = X.types[type];
    const rar = type === 'normal' ? 'common' : type, fam = col.fam[CONFIG.rarities[rar].fam];
    const c = this.add.container(x, y);
    c.add(this.add.image(0, 0, cardTexture(this, type, w, h, locked)));
    // Тип (чип цвета редкости), локация, бонус удачи — три параметра карточки
    const chipW = 150, chipH = 42;
    const chip = this.add.graphics();
    chip.fillStyle(fam.m, 1).fillRoundedRect(-w / 2 + 22, -h / 2 + 20, chipW, chipH, 21);
    chip.lineStyle(3, col.ink, 1).strokeRoundedRect(-w / 2 + 22, -h / 2 + 20, chipW, chipH, 21);
    c.add(chip);
    c.add(this.add.text(-w / 2 + 22 + chipW / 2, -h / 2 + 20 + chipH / 2, E.label, { fontFamily: FONT, fontStyle: 'bold', fontSize: '24px', color: css(col.ink), resolution: 2 }).setOrigin(0.5));
    c.add(this.add.text(-w / 2 + 26, h / 2 - 40, T.location, { fontFamily: FONT, fontStyle: 'bold', fontSize: '44px', color: CONFIG.colors.text, stroke: CONFIG.colors.textStroke, strokeThickness: 7, resolution: 2 }).setOrigin(0, 0.5));
    const bonus = CONFIG.result.luck.typeBonus[type] ?? 0;
    const bx = w / 2 - 28;
    const bt = this.add.text(bx, h / 2 - 40, `+${bonus}`, { fontFamily: FONT, fontStyle: 'bold', fontSize: '44px', color: css(col.fam.honey.l), stroke: css(col.ink), strokeThickness: 7, resolution: 2 }).setOrigin(1, 0.5);
    c.add([bt, this.add.image(bx - bt.width - 38, h / 2 - 42, 'badge_luck').setDisplaySize(64, 64)]);
    if (locked) {
      this.lock(c, 0, -6);
      c.add(this.add.text(0, 40, `${T.needPower} ${need}  (${power})`, { fontFamily: FONT, fontStyle: 'bold', fontSize: '26px', color: css(col.cream), stroke: css(col.ink), strokeThickness: 5, resolution: 2 }).setOrigin(0.5));
      return c;
    }
    c.setSize(w * 1.04, h * 1.06).setInteractive({ useHandCursor: true });
    c.on('pointerdown', () => this.go(type, c));
    return c;
  }

  // Закрытая «Mountains» — тизер без действия
  teaserCard(x, y) {
    const X = CONFIG.expedition, { w, teaserH: h } = X.card, col = CONFIG.colors;
    const c = this.add.container(x, y);
    const g = this.add.graphics();
    g.fillStyle(col.ink, 0.45).fillRoundedRect(-w / 2 + 2, -h / 2 + 6, w, h, 24);
    g.fillStyle(col.woodDark, 1).fillRoundedRect(-w / 2, -h / 2, w, h, 24);
    g.lineStyle(3, col.cream, 0.22).strokeRoundedRect(-w / 2 + 4, -h / 2 + 4, w - 8, h - 8, 20);
    g.lineStyle(3, col.ink, 1).strokeRoundedRect(-w / 2, -h / 2, w, h, 24);
    c.add(g);
    this.lock(c, -w / 2 + 70, 0);
    c.add(this.add.text(-w / 2 + 130, -16, X.teaser.name, { fontFamily: FONT, fontStyle: 'bold', fontSize: '40px', color: css(col.cream), stroke: css(col.ink), strokeThickness: 6, resolution: 2 }).setOrigin(0, 0.5));
    c.add(this.add.text(-w / 2 + 130, 28, X.teaser.note, { fontFamily: FONT, fontSize: '24px', color: css(col.cream), resolution: 2 }).setOrigin(0, 0.5).setAlpha(0.7));
    return c;
  }

  // Замок: тело и дужка (статичная графика, один раз)
  lock(c, x, y) {
    const col = CONFIG.colors, g = this.add.graphics();
    g.lineStyle(7, col.cream, 0.85).beginPath().arc(x, y - 10, 15, Math.PI, 0).strokePath();
    g.fillStyle(col.cream, 0.85).fillRoundedRect(x - 22, y - 10, 44, 34, 8);
    g.fillStyle(col.ink, 0.75).fillCircle(x, y + 5, 5).fillRect(x - 2.5, y + 5, 5, 10);
    c.add(g);
  }

  go(type, card) {
    if (this.closing) return;
    this.closing = true;
    sfx.play('ui_confirm');
    track('expedition_pick', { run: STATE.run, type, power: partyPower() });
    this.tweens.add({ targets: card, scale: 0.96, duration: 90, yoyo: true });
    this.cameras.main.fadeOut(380, 59, 42, 46);
    this.cameras.main.once('camerafadeoutcomplete', () => {
      this.scene.stop('Camp');
      this.scene.start('Battle', { type });
    });
  }

  close() {
    if (this.closing) return;
    this.closing = true;
    sfx.play('ui_back');
    this.tweens.add({ targets: this.shade, fillAlpha: 0, duration: 180 });
    this.tweens.add({
      targets: this.body, y: this.H + 20, duration: 220, ease: 'Sine.In',
      onComplete: () => { this.scene.get('Camp').input.enabled = true; this.scene.stop(); },
    });
  }
}
