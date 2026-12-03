import { CONFIG } from '../config.js';
import { isMuted, setMuted, play as sfx } from '../audio/sfx.js';
import { ensurePlaque, ensureLuckFill, ensureComboChip, PLAQUE_PAD, css } from '../battle/textures.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';
const D = 9500;

// Верхний HUD боя поверх сцены (docs/TASK_hud.md, макет docs/hud_concept.png). Все числа — config.hud.
// Слева плашка «тропа похода»: локация, Wave N/M, узлы волн на пунктирной тропе, значок босса в конце.
// Справа плашка удачи: крупный клевер, Luck и очки, шкала с градиентом мёда и искорками на кончике, чип комбо.
// Плашки, заполнение шкалы и чип запечены в текстуры; Graphics тропы перерисовывается только при изменении.
export class Hud {
  constructor(scene, { waves, boss }) {
    this.s = scene;
    this.nWaves = waves;
    this.hasBoss = boss;
    const T = CONFIG.hud.trail, L = CONFIG.hud.luck, col = CONFIG.colors, fam = col.fam;
    const ADD = Phaser.BlendModes.ADD;
    ensureLuckFill(scene, L.barW, L.barH);
    ensureComboChip(scene, L.combo.w, L.combo.h);
    const txt = (size, color, ox, stroke = T.stroke) => scene.add.text(0, 0, '', {
      fontFamily: FONT, fontStyle: 'bold', fontSize: `${size}px`, color, stroke: css(col.ink), strokeThickness: stroke, resolution: 2,
    }).setOrigin(ox, 0.5).setDepth(D + 6);

    // --- Тропа похода ---
    this.trailPlaque = scene.add.image(0, 0, ensurePlaque(scene, T.w, T.h)).setOrigin(0, 0).setDepth(D);
    this.locText = txt(T.font, css(fam.pistachio.l), 0).setText(CONFIG.text.location);
    this.waveText = txt(T.font, css(col.cream), 1);
    this.curGlow = scene.add.image(0, 0, 'fx_glow').setTint(fam.honey.m).setBlendMode(ADD).setDepth(D + 1);
    this.trailG = scene.add.graphics().setDepth(D + 2);
    this.bossBadge = boss ? scene.add.image(0, 0, 'badge_boss').setDepth(D + 3) : null;
    if (this.bossBadge) { this.bossBadge.setDisplaySize(T.bossSize, T.bossSize); this.bossScale = this.bossBadge.scaleX; }
    this.pos = 0;          // где стоит текущий узел (индекс волны; nWaves — босс), дробный на марше
    this.pulse = 0;        // пульс текущего узла при начале волны
    this.dirty = true;
    this.state = {};

    // --- Удача ---
    this.luckPlaque = scene.add.image(0, 0, ensurePlaque(scene, L.w, L.h)).setOrigin(0, 0).setDepth(D);
    this.track = scene.add.graphics().setDepth(D + 1);
    this.fill = scene.add.image(0, 0, 'hud_luckfill').setOrigin(0, 0).setDepth(D + 2);
    this.cap = scene.add.image(0, 0, 'hud_luckcap').setOrigin(0, 0).setDepth(D + 2);
    this.ticks = scene.add.graphics().setDepth(D + 3);
    this.tipGlow = scene.add.image(0, 0, 'fx_glow').setTint(fam.honey.l).setBlendMode(ADD).setDepth(D + 4).setAlpha(0);
    this.sparkles = Array.from({ length: L.sparkles }, (_, i) => ({
      img: scene.add.image(0, 0, 'fx_star').setTint(fam.honey.l).setBlendMode(ADD).setDepth(D + 4),
      ph: i * 2.1, dx: [-6, 4, -1][i % 3], dy: [-9, 2, 10][i % 3], sp: 1 + i * 0.37,
    }));
    this.clover = scene.add.image(0, 0, 'badge_luck').setDepth(D + 5);
    this.clover.setDisplaySize(L.icon, L.icon);
    this.cloverScale = this.clover.scaleX;
    this.luckLabel = txt(L.font, css(fam.honey.l), 0).setText(CONFIG.text.luck);
    this.scoreText = txt(L.score, css(col.cream), 1);
    this.shown = 0;        // заполнение шкалы (плавно догоняет очки)
    this.luckPulse = 0;    // пульс клевера при прилёте искры удачи
    this.tipFlash = 0;     // вспышка кончика шкалы

    // --- Чип комбо ---
    const C = L.combo;
    this.combo = scene.add.container(0, 0).setDepth(D + 6).setAlpha(0).setScale(0.6);
    this.comboChip = scene.add.image(0, 0, 'hud_combo').setOrigin(1, 0);
    this.comboText = scene.add.text(-C.w / 2 - 2, C.h / 2 + 2, '', {
      fontFamily: FONT, fontStyle: 'bold', fontSize: `${C.font}px`, color: css(col.ink), resolution: 2,
    }).setOrigin(0.5);
    this.combo.add([this.comboChip, this.comboText]);
    this.comboOn = false;

    // --- Кнопка звука (справа, под плашкой удачи): глушит музыку и SFX, состояние в localStorage ---
    const Mu = CONFIG.hud.mute;
    this.mute = scene.add.container(0, 0).setDepth(D + 6);
    this.muteBg = scene.add.graphics();
    this.muteIcon = scene.add.graphics();
    this.mute.add([this.muteBg, this.muteIcon]);
    const hit = Mu.size * 0.75;   // зона нажатия 1.5× от видимого размера
    this.mute.setInteractive(new Phaser.Geom.Circle(0, 0, hit), Phaser.Geom.Circle.Contains);
    this.mute.on('pointerdown', (p, lx, ly, e) => {
      e?.stopPropagation();
      setMuted(!isMuted());
      if (!isMuted()) sfx('ui_click');
      this.drawMute();
      scene.tweens.add({ targets: this.mute, scale: { from: 0.88, to: 1 }, duration: 180, ease: 'Back.Out' });
    });
    this.drawMute();
  }

  // Круглая деревянная кнопка с динамиком: волны — звук включён, крест — выключен
  drawMute() {
    const Mu = CONFIG.hud.mute, col = CONFIG.colors, r = Mu.size / 2, off = isMuted();
    this.muteBg.clear()
      .fillStyle(col.ink, 0.35).fillCircle(0, 3, r + 2)
      .fillStyle(col.woodDark, 1).fillCircle(0, 0, r + 2)
      .fillStyle(col.wood, 1).fillCircle(0, 0, r - 1);
    const g = this.muteIcon.clear(), c = off ? col.cream : col.gold, k = r / 22;
    g.fillStyle(c, off ? 0.6 : 1)
      .fillRect(-11 * k, -4.5 * k, 6 * k, 9 * k)
      .fillTriangle(-6 * k, -4.5 * k, 2 * k, -11 * k, 2 * k, 11 * k)
      .fillTriangle(-6 * k, -4.5 * k, 2 * k, 11 * k, -6 * k, 4.5 * k);
    if (off) {
      g.lineStyle(2.6 * k, c, 0.8).lineBetween(6 * k, -5 * k, 14 * k, 5 * k).lineBetween(6 * k, 5 * k, 14 * k, -5 * k);
    } else {
      g.lineStyle(2.4 * k, c, 1).beginPath().arc(2 * k, 0, 7 * k, -0.8, 0.8).strokePath()
        .beginPath().arc(2 * k, 0, 12 * k, -0.85, 0.85).strokePath();
    }
  }

  // Раскладка от верхнего края (safe-area + topPad)
  layout(lay) {
    const T = CONFIG.hud.trail, L = CONFIG.hud.luck, col = CONFIG.colors, P = PLAQUE_PAD;
    const top = lay.safeTop + CONFIG.hud.topPad;
    this.top = top;
    this.trailPlaque.setPosition(T.x - P, top - P);
    this.locText.setPosition(T.x + 20, top + T.rowY);
    this.waveText.setPosition(T.x + T.w - 18, top + T.rowY);
    const n = this.nWaves + (this.hasBoss ? 1 : 0);
    const x0 = T.x + T.padL, x1 = T.x + T.w - T.padR;
    this.nodeXs = Array.from({ length: n }, (_, i) => (n > 1 ? x0 + ((x1 - x0) * i) / (n - 1) : x0));
    this.nodeY = top + T.nodeY;
    this.bossBadge?.setPosition(this.nodeXs[this.nWaves], this.nodeY);

    const lx = L.x;
    this.luckPlaque.setPosition(lx - P, top - P);
    this.clover.setPosition(lx + L.iconX, top + L.iconY);
    this.luckLabel.setPosition(lx + L.labelX, top + L.labelY);
    this.scoreText.setPosition(lx + L.w - 22, top + L.labelY);
    const b = { x: lx + L.barX, y: top + L.barY, w: L.barW, h: L.barH };
    this.bar = b;
    // Дорожка ink с тенью внутрь, деления honey light 35% каждые tick
    this.track.clear()
      .fillStyle(col.ink, 1).fillRoundedRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4, (b.h + 4) / 2)
      .fillStyle(0x000000, 0.18).fillRoundedRect(b.x + 3, b.y + 2, b.w - 6, b.h * 0.35, b.h * 0.17);
    this.ticks.clear();
    for (let v = L.tick; v < 0.999; v += L.tick) {
      this.ticks.fillStyle(col.fam.honey.l, 0.35).fillRect(b.x + b.w * v - 1, b.y + 5, 2, b.h - 10);
    }
    this.combo.setPosition(lx + L.w, top + L.h + L.combo.gap);
    const Mu = CONFIG.hud.mute;
    this.mute.setPosition(lx + L.w - Mu.size / 2, top + L.h + L.combo.gap + L.combo.h + Mu.gap + Mu.size / 2);
    this.dirty = true;
  }

  // ---------- События боя ----------
  // Начало волны i: текущий узел на i и пульс (вместо прежнего поп-текста)
  waveStart(i) {
    if (!this.moving) this.pos = i;
    this.pulseNode();
  }

  // Марш: текущий узел плавно переезжает к следующему за ms
  advanceTo(i, ms) {
    this.posTween?.stop();
    this.moving = true;
    this.posTween = this.s.tweens.add({
      targets: this, pos: i, duration: ms, ease: 'Sine.InOut',
      onUpdate: () => { this.dirty = true; },
      onComplete: () => { this.moving = false; this.dirty = true; },
    });
  }

  bossStart(ms) {
    this.advanceTo(this.nWaves, ms);
    this.s.time.delayedCall(ms, () => this.pulseNode());
  }

  pulseNode() {
    this.pulse = 1;
    this.pulseTween?.stop();
    this.pulseTween = this.s.tweens.add({ targets: this, pulse: 0, duration: CONFIG.hud.trail.pulseMs, ease: 'Sine.Out', onUpdate: () => { this.dirty = true; } });
  }

  // Куда лететь искре удачи: кончик заполнения шкалы
  luckTarget() {
    const b = this.bar;
    return { x: b.x + Math.max(b.h, b.w * this.shown) - b.h / 2, y: b.y + b.h / 2 };
  }

  // Искра долетела: пульс клевера и вспышка кончика
  luckHit() {
    this.luckPulse = 1; this.tipFlash = 1;
    this.luckTweens?.forEach((t) => t.stop());
    this.luckTweens = [
      this.s.tweens.add({ targets: this, luckPulse: 0, duration: CONFIG.anim.enemyDeath.pulseMs, ease: 'Sine.Out' }),
      this.s.tweens.add({ targets: this, tipFlash: 0, duration: CONFIG.anim.enemyDeath.pulseMs * 1.4, ease: 'Sine.Out' }),
    ];
  }

  // ---------- Кадр ----------
  // st: { waveIndex, waveCleared, bossActive, score, streak, mult }
  update(st) {
    const prev = this.state;
    if (st.waveIndex !== prev.waveIndex || st.waveCleared !== prev.waveCleared || st.bossActive !== prev.bossActive) this.dirty = true;
    this.state = { ...st };
    const wave = st.bossActive ? CONFIG.text.boss : `${CONFIG.text.wave} ${Math.max(1, st.waveIndex + 1)}/${this.nWaves}`;
    if (this.waveText.text !== wave) this.waveText.setText(wave);
    const score = `${st.score}`;
    if (this.scoreText.text !== score) this.scoreText.setText(score);
    if (this.dirty) { this.drawTrail(); this.dirty = false; }
    this.updateLuck(st);
    this.updateCombo(st);
  }

  drawTrail() {
    const T = CONFIG.hud.trail, col = CONFIG.colors, fam = col.fam, g = this.trailG.clear();
    const xs = this.nodeXs, y = this.nodeY, st = this.state;
    const pos = Phaser.Math.Clamp(this.pos, 0, xs.length - 1);
    const i0 = Math.floor(pos), f = pos - i0;
    const mx = i0 + 1 < xs.length ? Phaser.Math.Linear(xs[i0], xs[i0 + 1], f) : xs[i0];
    // Тропа: пройденное — сплошной мёд, дальше — пунктир cream 55%
    g.lineStyle(T.lineW + 3, col.ink, 0.6).lineBetween(xs[0], y, mx, y);
    g.lineStyle(T.lineW, fam.honey.m, 1).lineBetween(xs[0], y, mx, y);
    for (let x = mx + T.dotGap; x < xs[xs.length - 1]; x += T.dotGap) g.fillStyle(col.cream, 0.55).fillCircle(x, y, T.dotR);
    // Узлы волн
    for (let i = 0; i < this.nWaves; i++) {
      const x = xs[i];
      const passed = i < pos - 0.01 || (i === st.waveIndex && st.waveCleared) || st.bossActive;
      if (passed) {
        g.fillStyle(col.ink, 1).fillCircle(x, y, T.r + 2.5);
        g.fillStyle(fam.honey.m, 1).fillCircle(x, y, T.r);
        // галочка ink
        g.lineStyle(3.5, col.ink, 1).beginPath();
        g.moveTo(x - T.r * 0.45, y + 0.5); g.lineTo(x - T.r * 0.1, y + T.r * 0.4); g.lineTo(x + T.r * 0.5, y - T.r * 0.4);
        g.strokePath();
      } else if (i > pos + 0.01) {
        g.fillStyle(col.ink, 1).fillCircle(x, y, T.r + 2.5);
        g.fillStyle(0x4a3830, 1).fillCircle(x, y, T.r);
        g.lineStyle(2, col.cream, 0.3).strokeCircle(x, y, T.r - 2);
      }
    }
    // Текущий узел: cream с ореолом мёда, едет по тропе на марше. На боссе — свечение за значком.
    const onBoss = this.hasBoss && pos > this.nWaves - 0.01;
    const k = 1 + this.pulse * 0.3;
    if (!onBoss && !(st.waveCleared && !this.moving && !st.bossActive && pos === st.waveIndex)) {
      g.fillStyle(col.ink, 1).fillCircle(mx, y, T.rCur * k + 3);
      g.fillStyle(col.cream, 1).fillCircle(mx, y, T.rCur * k);
    }
    const glowSize = (onBoss ? T.bossSize * 1.5 : T.glow) * (1 + this.pulse * 0.4);
    this.curGlow.setPosition(mx, y).setScale(glowSize / this.curGlow.width).setAlpha(0.55 + 0.35 * this.pulse);
    this.bossBadge?.setScale(this.bossScale * (onBoss ? 1 + this.pulse * 0.2 : 1));
  }

  updateLuck(st) {
    const b = this.bar, L = CONFIG.hud.luck;
    const target = Math.min(1, st.score / CONFIG.hud.luckMax);
    this.shown += (target - this.shown) * 0.12;
    const on = this.shown > 0.01;
    const fw = Math.max(b.h, b.w * this.shown);
    // Полоса до кончика (обрезка) + круглый кончик того же градиента
    this.fill.setVisible(on).setPosition(b.x, b.y).setCrop(0, 0, Math.max(0, fw - b.h / 2), b.h);
    this.cap.setVisible(on).setPosition(b.x + fw - b.h, b.y);
    const tx = b.x + fw - b.h / 2, ty = b.y + b.h / 2;
    const t = this.s.time.now / 1000;
    for (const sp of this.sparkles) {
      const tw = 0.5 + 0.5 * Math.sin(t * 3.2 * sp.sp + sp.ph);
      sp.img.setVisible(on).setPosition(tx + sp.dx, ty + sp.dy).setScale((10 + 8 * tw) / 64 * (1 + this.tipFlash))
        .setAlpha(0.25 + 0.65 * tw).setRotation(t * sp.sp);
    }
    this.tipGlow.setPosition(tx, ty).setScale((b.h * 2.6 * (1 + this.tipFlash * 0.6)) / 64).setAlpha(on ? 0.15 + 0.7 * this.tipFlash : 0);
    this.clover.setScale(this.cloverScale * (1 + this.luckPulse * 0.25));
  }

  updateCombo(st) {
    const C = CONFIG.hud.luck.combo;
    const on = st.streak > 1;
    if (on) {
      const s = `${CONFIG.text.combo} ×${st.mult.toFixed(2).replace(/\.?0+$/, '')}`;
      if (this.comboText.text !== s) {
        this.comboText.setText(s);
        // Поп при появлении и при росте множителя
        this.s.tweens.killTweensOf(this.combo);
        this.s.tweens.add({ targets: this.combo, alpha: 1, scale: { from: this.comboOn ? 1.15 : 0.6, to: 1 }, duration: C.popMs, ease: 'Back.Out' });
      }
    } else if (this.comboOn) {
      this.comboText.setText('');
      this.s.tweens.killTweensOf(this.combo);
      this.s.tweens.add({ targets: this.combo, alpha: 0, scale: 0.8, duration: C.popMs, ease: 'Sine.In' });
    }
    this.comboOn = on;
  }
}
