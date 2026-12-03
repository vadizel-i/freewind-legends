import { CONFIG } from '../config.js';
import { ensurePlaque, PLAQUE_PAD, css } from '../battle/textures.js';

// Кнопка UI: honey — главная (мёд, рамка ink, тёмный текст), wood — второстепенная (плашка HUD).
// Срабатывает по pointerdown, зона нажатия 1.5× от видимой (CLAUDE.md). Возвращает Container.
const FONT = '"Trebuchet MS", Verdana, sans-serif';

function ensureHoneyButton(scene, w, h) {
  const key = `ui_btn_honey_${w}x${h}`;
  if (scene.textures.exists(key)) return key;
  const P = PLAQUE_PAD, r = h / 2, fam = CONFIG.colors.fam.honey;
  const t = scene.textures.createCanvas(key, w + P * 2, h + P * 2);
  const ctx = t.getContext();
  const rr = (x, y, ww, hh, rad) => { ctx.beginPath(); ctx.roundRect(x, y, ww, hh, rad); };
  ctx.fillStyle = 'rgba(59,42,46,0.45)'; rr(P + 2, P + 5, w, h, r); ctx.fill();
  const g = ctx.createLinearGradient(0, P, 0, P + h);
  g.addColorStop(0, css(fam.l)); g.addColorStop(0.45, css(fam.m)); g.addColorStop(1, '#b08a3e');
  ctx.fillStyle = g; rr(P, P, w, h, r); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.3)'; rr(P + h * 0.35, P + h * 0.1, w - h * 0.7, h * 0.24, h * 0.12); ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = css(CONFIG.colors.ink); rr(P, P, w, h, r); ctx.stroke();
  t.refresh();
  return key;
}

export function makeButton(scene, x, y, { w = 260, h = 76, label = '', style = 'honey', depth = 0, size = 34, onTap } = {}) {
  const key = style === 'honey' ? ensureHoneyButton(scene, w, h) : ensurePlaque(scene, w, h);
  const bg = scene.add.image(0, 0, key);
  const txt = scene.add.text(0, -1, label, {
    fontFamily: FONT, fontSize: `${size}px`, fontStyle: 'bold', resolution: 2,
    color: style === 'honey' ? css(CONFIG.colors.ink) : CONFIG.colors.text,
    ...(style === 'honey' ? {} : { stroke: CONFIG.colors.textStroke, strokeThickness: 4 }),
  }).setOrigin(0.5);
  const c = scene.add.container(x, y, [bg, txt]).setDepth(depth).setSize(w * 1.5, h * 1.5);
  c.setInteractive({ useHandCursor: true });
  c.label = txt;
  c.on('pointerdown', () => {
    if (c.disabled) return;
    scene.tweens.add({ targets: c, scale: 0.92, duration: 70, yoyo: true, ease: 'Quad.Out' });
    onTap?.();
  });
  return c;
}

// Появление кнопки: снизу с лёгким пружинящим масштабом
export function popIn(scene, obj, delay = 0) {
  const y = obj.y;
  obj.setAlpha(0).setScale(0.85).setY(y + 24);
  scene.tweens.add({ targets: obj, alpha: 1, scale: 1, y, duration: 320, delay, ease: 'Back.Out' });
  return obj;
}
