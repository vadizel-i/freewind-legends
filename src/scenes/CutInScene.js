import { CONFIG } from '../config.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';
const css = (c, a = 1) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;

// Кат-ин ульты «Звездопад» (docs/TASK_ftue.md п.8.2): поверх паузы боя по диагонали въезжает полоса
// (rosewood → honey) с портретом лидера и надписью, за ней — линии скорости. Сцена своя, чтобы идти, пока
// сцена боя на паузе (anim.cutIn). Числа — config.anim.starfall.cutin. data: { y, portrait, mantle, onDone }.
export class CutInScene extends Phaser.Scene {
  constructor() { super('CutIn'); }

  create({ y, portrait, mantle = false, onDone }) {
    const C = CONFIG.anim.starfall.cutin, col = CONFIG.colors, fam = col.fam;
    const W = this.scale.width, H = this.scale.height;
    const key = mantle ? 'fx_cutin_mantle' : 'fx_cutin';
    this.bandTexture(key, mantle);
    const ang = C.angleDeg * Math.PI / 180;

    // Линии скорости: радиальные клинья из центра полосы, полупрозрачные cream, не мигают — только плавно
    // проявляются и чуть расходятся
    const lines = this.add.graphics({ x: W / 2, y }).setAlpha(0);
    lines.fillStyle(col.cream, C.lineAlpha);
    const R = Math.hypot(W, H);
    for (let i = 0; i < C.lines; i++) {
      const a = (i / C.lines) * Math.PI * 2 + Phaser.Math.FloatBetween(-0.08, 0.08);
      const w = Phaser.Math.FloatBetween(0.008, 0.022), r0 = Phaser.Math.FloatBetween(0.2, 0.32) * W;
      lines.fillTriangle(Math.cos(a) * r0, Math.sin(a) * r0, Math.cos(a - w) * R, Math.sin(a - w) * R, Math.cos(a + w) * R, Math.sin(a + w) * R);
    }
    const total = C.inMs + C.holdMs + C.outMs;
    this.tweens.add({ targets: lines, alpha: 1, duration: C.inMs * 0.7, ease: 'Sine.Out' });
    this.tweens.add({ targets: lines, scale: 1.08, duration: total, ease: 'Sine.Out' });

    // Полоса: градиент, тонкие светлые кромки, портрет слева, надпись справа
    const band = this.add.container(W / 2 - W * 1.4, y).setRotation(ang);
    const bw = W * 1.7, h = C.h;
    const bg = this.add.image(0, 0, key).setDisplaySize(bw, h);
    const edge = mantle ? fam.honey.m : col.cream, ew = mantle ? 9 : 5;
    const top = this.add.rectangle(0, -h / 2, bw, ew, edge, 0.95);
    const bot = this.add.rectangle(0, h / 2, bw, ew, edge, 0.95);
    band.add([bg, top, bot]);
    // Перья в полосе (мантия): плывут против движения
    const feathers = [];
    if (mantle) {
      for (let i = 0; i < C.feathers; i++) {
        const f = this.add.image(-W * 0.5 + (W * 1.05 * (i + Math.random() * 0.6)) / C.feathers, Phaser.Math.FloatBetween(-h * 0.3, h * 0.3), 'fx_feather')
          .setTint(i % 2 ? fam.rosewood.d : fam.honey.d).setAlpha(0.6).setRotation(Phaser.Math.FloatBetween(-1.2, 1.2))
          .setScale(Phaser.Math.FloatBetween(1.1, 1.6));
        feathers.push(f);
        this.tweens.add({ targets: f, x: f.x - Phaser.Math.Between(90, 160), rotation: f.rotation + Phaser.Math.FloatBetween(-1, 1), duration: total, ease: 'Sine.Out' });
      }
      band.add(feathers);
      // Золотой блик пробегает по полосе
      const shine = this.add.image(-W * 0.7, 0, 'fx_beam').setRotation(Math.PI / 2 + 0.35).setScale(h * 1.4 / 128, 1.3)
        .setTint(fam.honey.l).setAlpha(0.55).setBlendMode(Phaser.BlendModes.ADD);
      band.add(shine);
      this.tweens.add({ targets: shine, x: W * 0.7, duration: C.inMs + C.holdMs, delay: C.inMs * 0.5, ease: 'Sine.InOut' });
    }
    const px = -W * 0.24, ps = C.portrait;
    const halo = this.add.image(px, 0, 'fx_glow').setTint(mantle ? fam.rosewood.l : fam.honey.l).setAlpha(0.7)
      .setBlendMode(Phaser.BlendModes.ADD).setScale((ps * 1.7) / 64);
    const ring = this.add.circle(px, 0, ps / 2 + 5, mantle ? fam.honey.l : col.cream);
    const face = this.textures.exists(portrait) ? this.add.image(px, 0, portrait).setDisplaySize(ps, ps) : null;
    const text = this.add.text(W * 0.13, 4, CONFIG.text.ultCutin, {
      fontFamily: FONT, fontStyle: 'bold', fontSize: `${C.font}px`, color: css(mantle ? fam.honey.l : col.cream),
      stroke: css(mantle ? fam.rosewood.d : col.ink), strokeThickness: 12, resolution: 2,
    }).setOrigin(0.5).setAlpha(0).setScale(1.35);
    const head = [halo, ring, face].filter(Boolean);
    head.forEach((o) => { o.x -= 90; });
    band.add([...head, text]);

    // Въезд (полоса тоньше → во всю высоту), держится, выезд вправо
    band.scaleY = 0.35;
    this.tweens.add({ targets: band, x: W / 2, scaleY: 1, duration: C.inMs, ease: 'Back.Out' });
    this.tweens.add({ targets: head, x: '+=90', duration: C.inMs + 80, delay: 30, ease: 'Back.Out' });
    this.tweens.add({ targets: head, x: '+=14', duration: C.holdMs, delay: C.inMs + 80, ease: 'Sine.InOut' });
    this.tweens.add({ targets: text, alpha: 1, scale: 1, duration: C.inMs, delay: 70, ease: 'Back.Out' });
    this.tweens.add({ targets: lines, alpha: 0, duration: C.outMs, delay: C.inMs + C.holdMs, ease: 'Sine.In' });
    this.tweens.add({
      targets: band, x: W / 2 + W * 1.5, scaleY: 0.5, duration: C.outMs, delay: C.inMs + C.holdMs, ease: 'Cubic.In',
      onComplete: () => {
        this.children.removeAll(true);
        onDone?.();
        this.scene.stop();
      },
    });
  }

  // Градиент полосы (один раз на игру): обычная — rosewood (тёмный) → honey; мантия — светлая розово-золотая
  bandTexture(key, mantle) {
    if (this.textures.exists(key)) return;
    const f = CONFIG.colors.fam, w = 512, h = 128;
    const t = this.textures.createCanvas(key, w, h), ctx = t.getContext();
    const g = ctx.createLinearGradient(0, 0, w, 0);
    if (mantle) {
      g.addColorStop(0, css(f.rosewood.m)); g.addColorStop(0.42, css(f.rosewood.l)); g.addColorStop(0.62, css(f.rosewood.m)); g.addColorStop(1, css(f.honey.m));
    } else {
      g.addColorStop(0, css(f.rosewood.d)); g.addColorStop(0.5, css(f.rosewood.m)); g.addColorStop(1, css(f.honey.m));
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // Мягкий блик сверху и тень снизу — объём ленты
    const v = ctx.createLinearGradient(0, 0, 0, h);
    v.addColorStop(0, 'rgba(255,255,255,0.22)'); v.addColorStop(0.45, 'rgba(255,255,255,0)'); v.addColorStop(1, css(CONFIG.colors.ink, 0.28));
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, w, h);
    // Мантия: россыпь мелких звёздочек-бликов
    if (mantle) {
      ctx.fillStyle = 'rgba(255,250,235,0.7)';
      for (let i = 0; i < 40; i++) { ctx.beginPath(); ctx.arc(Math.random() * w, Math.random() * h, Math.random() * 1.6 + 0.4, 0, Math.PI * 2); ctx.fill(); }
    }
    t.refresh();
  }
}
