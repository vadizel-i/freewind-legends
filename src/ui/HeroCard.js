import { CONFIG } from '../config.js';
import * as sfx from '../audio/sfx.js';
import { css } from '../battle/textures.js';
import { STATE } from '../state.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';
let cardUid = 0;

// Карточки боя v2 (docs/battle_cards_concept.png, card_states_concept.png). Лежат прямо на сцене, без панели.
// Числа — config.ui.card. Статичное (портрет, фон, плашка, рамки, пилюля) запекается в текстуры:
// Graphics в WebGL перестраивается каждый кадр. Золото (honey) = «можно жать»: рамка, значок, пилюля READY, свечение, пульс.

// Запекание Graphics в текстуру: draw(g) рисует с центром (0, 0)
function bake(scene, key, w, h, draw) {
  const g = scene.make.graphics({ x: 0, y: 0 }, false);
  g.translateCanvas(w / 2, h / 2);
  draw(g);
  if (scene.textures.exists(key)) scene.textures.remove(key);
  g.generateTexture(key, Math.ceil(w), Math.ceil(h));
  g.destroy();
  return scene.add.image(0, 0, key);
}

// Канвас-текстура карточки: тень, скруглённый прямоугольник с заливкой draw(ctx, w, h, k) (w, h уже × k)
function bakeCanvas(scene, key, w, h, draw) {
  const C = CONFIG.ui.card, k = C.bake, pad = 10;
  const W = Math.ceil((w + pad * 2) * k), H = Math.ceil((h + pad * 2) * k);
  if (scene.textures.exists(key)) scene.textures.remove(key);
  const tex = scene.textures.createCanvas(key, W, H);
  const ctx = tex.getContext();
  const rr = () => { ctx.beginPath(); ctx.roundRect(pad * k, pad * k, w * k, h * k, C.r * (w / C.w) * k); };
  ctx.fillStyle = css(CONFIG.colors.ink); ctx.globalAlpha = 0.45;
  ctx.save(); ctx.translate(2 * k, 5 * k); rr(); ctx.fill(); ctx.restore();
  ctx.globalAlpha = 1;
  ctx.save(); rr(); ctx.clip(); ctx.translate(pad * k, pad * k);
  draw(ctx, w * k, h * k, k);
  ctx.restore();
  tex.refresh();
  return scene.add.image(0, 0, key).setDisplaySize(W / k, H / k);
}

// Общая основа карточки: геометрия строится от rect = { x, y (центр), w, h }
class CardBase {
  constructor(scene) {
    this.scene = scene;
    this.root = scene.add.container(0, 0).setDepth(9000);
    this.zone = scene.add.zone(0, 0, 10, 10).setInteractive().setDepth(9001);
    this.zone.on('pointerdown', () => this.press());
    this.pulse = null;
    this.uid = cardUid++;
  }

  get fam() { return CONFIG.colors.fam[this.famName]; }

  place(rect) {
    const C = CONFIG.ui.card, col = CONFIG.colors, k = rect.w / C.w;
    this.rect = rect;
    this.k = k;
    this.baseX = rect.x;
    this.scene.tweens.killTweensOf(this.root);
    this.pulse = null;
    this.root.removeAll(true);
    this.root.setPosition(rect.x, rect.y).setScale(1);
    // Зона тапа — карточка + полшага соседей по ширине и запас по высоте (вверх не больше 12: выше сцена, там тапы по искрам)
    const zw = rect.w + C.gap, zh = rect.h + 24;
    this.zone.setPosition(rect.x, rect.y + 6).setSize(zw, zh);
    this.zone.input.hitArea.setSize(zw, zh);
    this.focus = { x: rect.x, y: rect.y };   // точка для подсказок
    const { w, h } = rect;
    this.ph = h - C.plate.h * k;             // высота портретной части
    this.glow = this.scene.add.image(0, 0, 'fx_glow').setTint(col.fam.honey.m).setAlpha(0);
    this.glow.setDisplaySize(w * 1.9, h * 1.5);
    this.root.add(this.glow);
    this.build();                            // this.sprites = [обычный, готов] (у героя один)
    // Рамка поверх фона: цвет семьи / мёд «готово» (переключаются видимостью)
    const fr = (ready) => (g) => g.lineStyle(C.frame * k, ready ? col.fam.honey.m : this.fam.d, 1)
      .strokeRoundedRect(-w / 2, -h / 2, w, h, C.r * k);
    this.frameIdle = bake(this.scene, `card_frame_${this.uid}`, w + 12, h + 12, fr(false));
    this.frameReady = bake(this.scene, `card_frameR_${this.uid}`, w + 12, h + 12, fr(true));
    // Затемнение перезарядки: сверху вниз, высота = (1 − заряд) портретной части, светлая линия на границе
    const inset = C.frame * k;
    this.dim = this.scene.add.rectangle(-w / 2 + inset, -h / 2 + inset, w - inset * 2, 1, col.ink, C.dim).setOrigin(0, 0).setVisible(false);
    this.dimLine = this.scene.add.rectangle(-w / 2 + inset, -h / 2 + inset, w - inset * 2, 2, col.cream, 0.8).setOrigin(0, 0).setVisible(false);
    this.dimKey = null;
    this.root.add([this.dim, this.dimLine, this.frameIdle, this.frameReady]);
    this.build2();
    // Пилюля READY на верхнем крае
    const pw = 90 * k, ph = 30 * k;
    const pill = bake(this.scene, `card_pill_${this.uid}`, pw + 8, ph + 8, (g) => {
      g.fillStyle(col.fam.honey.l, 1).fillRoundedRect(-pw / 2, -ph / 2, pw, ph, ph / 2);
      g.lineStyle(3, col.fam.honey.m, 1).strokeRoundedRect(-pw / 2, -ph / 2, pw, ph, ph / 2);
    });
    const txt = this.scene.add.text(0, 0, CONFIG.text.ready, {
      fontFamily: FONT, fontStyle: 'bold', fontSize: `${Math.round(C.ready.font * k)}px`, color: css(col.ink), resolution: 2,
    }).setOrigin(0.5);
    this.readyText = this.scene.add.container(0, -h / 2, [pill, txt]).setVisible(false);
    this.root.add(this.readyText);
    this.readyShown = null;
    this.showReadyVisuals(false);
  }

  // Значок способности справа снизу, на плашке; в READY под ним мёдовый диск
  badgeAt(kind) {
    const C = CONFIG.ui.card, { w, h } = this.rect, r = w * C.badge, k = this.k;
    const x = w / 2 - r - 6 * k, y = h / 2 - r - 5 * k;
    this.badgeDisc = this.scene.add.circle(x, y, r + 3 * k, CONFIG.colors.fam.honey.m, 1).setVisible(false);
    this.badgeImg = this.scene.add.image(x, y, `badge_${kind}`).setDisplaySize(r * 2, r * 2);
    this.root.add([this.badgeDisc, this.badgeImg]);
  }

  // Затемнение перезарядки: доля p заряда (шаг 1/100); active=false — без затемнения
  setDim(p, active) {
    const key = !active || p >= 1 ? -1 : Math.round(p * 100);
    if (key === this.dimKey) return;
    this.dimKey = key;
    const hh = key < 0 ? 0 : (1 - key / 100) * (this.ph - CONFIG.ui.card.frame * this.k);
    this.dim.setSize(this.dim.width, Math.max(1, hh)).setVisible(hh > 0);
    this.dimLine.setVisible(hh > 0).setY(this.dim.y + hh - 1);
  }

  wiggle() {
    sfx.play('ui_deny');
    this.scene.tweens.killTweensOf(this.root);
    this.pulse = null;
    this.readyShown = null;
    this.root.setScale(1);
    this.scene.tweens.add({ targets: this.root, x: { from: this.baseX, to: this.baseX + 6 }, duration: 50, yoyo: true, repeat: 1 });
  }

  showReadyVisuals(r) {
    if (this.sprites[1]) { this.sprites[0].setVisible(!r); this.sprites[1].setVisible(r); }
    this.frameIdle.setVisible(!r);
    this.frameReady.setVisible(r);
    this.badgeDisc?.setVisible(r);
    this.glow.setAlpha(r ? CONFIG.ui.card.ready.glow : 0);
    this.readyText.setVisible(r);
  }

  showReady(r) {
    if (r === this.readyShown) return;
    // Зарядилась (не при первом показе): card_ready, у ульты — ult_charge
    if (r && this.readyShown === false) sfx.play(this.readySfx ?? 'card_ready');
    this.readyShown = r;
    this.pulse?.remove();
    this.pulse = null;
    this.root.setScale(1);
    this.showReadyVisuals(r);
    if (r) {
      this.pulse = this.scene.tweens.add({
        targets: this.root, scale: 1.04, duration: 520, yoyo: true, repeat: -1, ease: 'Sine.InOut',
      });
    }
  }

  tapAnim() {
    this.scene.tweens.add({ targets: this.root, scale: 0.93, duration: 70, yoyo: true, ease: 'Quad.Out' });
  }
}

// Карточка героя: портрет, плашка имени, значок способности. Тап = способность.
export class HeroCard extends CardBase {
  constructor(scene, unit, onTap) {
    super(scene);
    this.unit = unit;
    this.famName = unit.def.fam;
    this.onTap = onTap;
    this.cdStart = scene.time.now - this.ability.cooldownMs * CONFIG.abilityStartCharge;
  }

  // Способность берётся вживую: у лидера — скилл надетого оружия (Unit.ability)
  get ability() { return this.unit.ability; }

  build() {
    const C = CONFIG.ui.card, { w, h } = this.rect, f = this.fam, k = this.k, name = this.unit.def.name;
    const draw = (ctx, W, H, q) => {
      const ph = H - C.plate.h * k * q;
      const gr = ctx.createRadialGradient(W * 0.42, ph * 0.3, W * 0.05, W / 2, ph * 0.5, W * 0.85);
      gr.addColorStop(0, css(f.l)); gr.addColorStop(1, css(f.m));
      ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H);
      // Бюст: ширина лица = face × ширины карточки, центр лица на faceY высоты портретной части
      const src = this.scene.textures.get(this.unit.tex).getSourceImage();
      const { cx, cy, half } = this.unit.def.portrait, s = C.face * W / (2 * half);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, ph); ctx.clip();
      ctx.drawImage(src, W / 2 - cx * s, C.faceY * ph - cy * s, src.width * s, src.height * s);
      ctx.restore();
      // Плашка имени: dark семьи, имя cream bold слева
      const pH = C.plate.h * k * q;
      ctx.fillStyle = css(f.d); ctx.fillRect(0, H - pH, W, pH);
      ctx.fillStyle = css(CONFIG.colors.cream); ctx.textBaseline = 'middle';
      ctx.font = `bold ${C.plate.font * k * q}px ${FONT}`;
      ctx.fillText(name, C.plate.padX * k * q, H - pH / 2 + q);
    };
    this.sprites = [bakeCanvas(this.scene, `card_bg_${this.uid}`, w, h, draw)];
    this.root.add(this.sprites);
  }

  build2() {
    const { w, h } = this.rect, C = CONFIG.ui.card, col = CONFIG.colors;
    this.badgeAt(this.ability.icon);
    this.koDim = this.scene.add.rectangle(-w / 2 + 4, -h / 2 + 4, w - 8, this.ph - 4, col.ink, C.ko.dim).setOrigin(0, 0).setVisible(false);
    this.koText = this.scene.add.text(0, -h / 2 + this.ph * 0.5, 'KO', {
      fontFamily: FONT, fontStyle: 'bold', fontSize: `${Math.round(C.ko.font * this.k)}px`, color: css(col.cream),
      stroke: css(col.ink), strokeThickness: 6, resolution: 2,
    }).setOrigin(0.5).setVisible(false);
    this.root.add([this.koDim, this.koText]);
    this.koShown = null;
  }

  get progress() {
    return Math.min(1, (this.scene.time.now - this.cdStart) / this.ability.cooldownMs);
  }

  get ready() { return this.unit.alive && this.progress >= 1; }

  press() {
    if (!this.ready || this.scene.state !== 'fight') { this.wiggle(); return; }
    if (!this.onTap(this.unit)) return;
    sfx.play('card_tap');
    this.cdStart = this.scene.time.now;
    this.showReady(false);
    this.tapAnim();
  }

  update() {
    const alive = this.unit.alive;
    const p = this.progress;
    this.showReady(alive && p >= 1);
    this.setDim(p, alive);
    if (alive !== this.koShown) {
      this.koShown = alive;
      this.koDim.setVisible(!alive);
      this.koText.setVisible(!alive);
      this.badgeImg.setAlpha(alive ? 1 : 0.5);
    }
  }
}

// Ульта лидера (config.ult): заряд — Perfect-тапы, точки внизу карточки (сколько нужно в этом походе).
// Один раз за поход. Готова — золото, READY и пульс, как у героев. Тап = scene.castUlt().
export class UltCard extends CardBase {
  constructor(scene, leader, onTap) {
    super(scene);
    this.famName = 'rosewood';
    this.readySfx = 'ult_charge';
    this.leader = leader;
    this.onTap = onTap;
    const by = CONFIG.ult.chargeBy;
    this.need = by[STATE.run] ?? by.after;
    this.charge = 0;
    this.used = false;
  }

  build() {
    const { w, h } = this.rect, col = CONFIG.colors;
    // Фон: радиальный light → mid, лучи от звезды (rosewood / мёд при готовности)
    const mk = (fam, key) => bakeCanvas(this.scene, `${key}_${this.uid}`, w, h, (ctx, W, H) => {
      const cx = W / 2, cy = H * 0.42;
      const gr = ctx.createRadialGradient(cx, cy, W * 0.05, cx, cy, W * 0.9);
      gr.addColorStop(0, css(fam.l)); gr.addColorStop(1, css(fam.m));
      ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = css(col.cream); ctx.globalAlpha = 0.13;
      const n = 12, R = H, da = Math.PI / n * 0.5;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        ctx.beginPath(); ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a - da) * R, cy + Math.sin(a - da) * R);
        ctx.lineTo(cx + Math.cos(a + da) * R, cy + Math.sin(a + da) * R);
        ctx.fill();
      }
    });
    this.sprites = [mk(this.fam, 'card_ult'), mk(col.fam.honey, 'card_ultR')];
    this.root.add(this.sprites);
    this.star = this.scene.add.image(0, -h / 2 + h * 0.42, 'badge_ult').setDisplaySize(w * 0.5, w * 0.5);
    this.dots = this.scene.add.graphics();
    this.root.add([this.star, this.dots]);
    this.drawDots();
  }

  build2() {}

  // Точки заряда внизу: заполненные cream, все полные — мёд; пустые тёмные
  drawDots() {
    const D = CONFIG.ui.card.dots, k = this.k, { h } = this.rect;
    const g = this.dots.clear(), n = this.need, full = this.charge >= n, dr = D.r * k, gap = D.gap * k;
    const dy = h / 2 - dr - 12 * k;
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * gap;
      g.fillStyle(CONFIG.colors.ink, 1).fillCircle(x, dy, dr + 2);
      g.fillStyle(i < this.charge ? (full ? CONFIG.colors.fam.honey.l : CONFIG.colors.cream) : CONFIG.colors.fam.rosewood.d, 1).fillCircle(x, dy, dr);
    }
  }

  addCharge() {
    if (this.used || this.charge >= this.need) return;
    this.charge++;
    this.drawDots();
  }

  get ready() { return !this.used && this.charge >= this.need && !!this.leader?.alive; }

  press() {
    if (!this.ready || this.scene.state !== 'fight') { this.wiggle(); return; }
    if (!this.onTap()) return;
    this.used = true;
    this.charge = 0;
    this.drawDots();
    this.showReady(false);
    this.tapAnim();
  }

  update() {
    this.showReady(this.ready);
    this.root.setAlpha(this.used || !this.leader?.alive ? 0.55 : 1);
  }
}
