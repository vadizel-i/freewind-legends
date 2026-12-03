import { CONFIG } from '../config.js';
import { css } from '../battle/textures.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';

// Общий элемент «каменная ниша» (TASK_ui п.1). Числа — config.ui.niche.
// Ниша = проём, обрезанный аркой (прямоугольник + полукруг сверху по ширине проёма) → фон радиальный light → mid
// семьи → бюст героя (или своё содержимое) → плашка имени; поверх — рамка ui_niche (лидер и ульта — ui_niche_ult).
// Статичное запекается в текстуры (как карточки 02.12): Graphics в WebGL перестраивается каждый кадр.
// Координаты — от центра рамки; dh — высота рамки на экране.

// Запекание Graphics в текстуру: draw(g) рисует с центром (0, 0), как в HeroCard раньше.
export function bake(scene, key, w, h, draw) {
  const g = scene.make.graphics({ x: 0, y: 0 }, false);
  g.translateCanvas(w / 2, h / 2);
  draw(g);
  if (scene.textures.exists(key)) scene.textures.remove(key);
  g.generateTexture(key, Math.ceil(w), Math.ceil(h));
  g.destroy();
  return scene.add.image(0, 0, key);
}

// Геометрия ниши: рамка dw × dh, проём (ox0..ox1, oy0..oy1), дуга арки: центр (0, ay), радиус r.
export function nicheGeom(kind, dh) {
  const N = CONFIG.ui.niche, S = N[kind];
  const dw = dh * S.w / S.h, o = S.open;
  const ox0 = -dw / 2 + o.x0 * dw, ox1 = -dw / 2 + o.x1 * dw;
  const oy0 = -dh / 2 + o.y0 * dh, oy1 = -dh / 2 + o.y1 * dh;
  const ow = ox1 - ox0, oh = oy1 - oy0, r = ow / 2;
  return { key: S.key, dw, dh, ox0, ox1, oy0, oy1, ow, oh, r, ay: oy0 + r, cx: 0, cy: (oy0 + oy1) / 2 };
}

// Контур арки (для маски канваса, координаты — в пикселях канваса от левого верхнего угла проёма)
function archPath(ctx, ow, oh, k) {
  const r = ow / 2;
  ctx.beginPath();
  ctx.moveTo(0, oh * k);
  ctx.lineTo(0, r * k);
  ctx.arc(r * k, r * k, r * k, Math.PI, 0, false);
  ctx.lineTo(ow * k, oh * k);
  ctx.closePath();
}

// Фон + бюст (если есть tex) одной канвас-текстурой на весь проём. Возвращает Image с центром в центре проёма.
export function bakeBackdrop(scene, key, g, fam, bust) {
  const N = CONFIG.ui.niche, k = N.bake;
  const W = Math.ceil(g.ow * k), H = Math.ceil(g.oh * k);
  if (scene.textures.exists(key)) scene.textures.remove(key);
  const tex = scene.textures.createCanvas(key, W, H);
  const ctx = tex.getContext();
  ctx.save();
  archPath(ctx, g.ow, g.oh, k);
  ctx.clip();
  const gr = ctx.createRadialGradient(W * 0.42, H * 0.3, W * 0.05, W / 2, H * 0.45, W * 0.8);
  gr.addColorStop(0, css(fam.l)); gr.addColorStop(1, css(fam.m));
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, W, H);
  if (bust) {
    const src = scene.textures.get(bust.tex).getSourceImage();
    const { cx, cy, half } = bust.portrait;
    const s = N.faceW * g.ow / (2 * half) * k;   // экранных px на пиксель арта (с запасом качества k)
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, W / 2 - cx * s, N.faceY * H - cy * s, src.width * s, src.height * s);
  }
  ctx.restore();
  tex.refresh();
  return scene.add.image(g.ox0 + g.ow / 2, g.oy0 + g.oh / 2, key).setDisplaySize(g.ow, g.oh);
}

// Тёмная вуаль в форме арки (затемнение «на перезарядке»)
export function archShade(scene, key, g) {
  return bake(scene, key, g.ow + 4, g.oh + 4, (gr) => {
    gr.fillStyle(0xffffff, 1);
    gr.fillCircle(0, g.oy0 - g.cy + g.r, g.r);
    gr.fillRect(-g.r, g.oy0 - g.cy + g.r, g.ow, g.oh - g.r);
  }).setPosition(g.cx, g.cy).setTint(CONFIG.colors.ink);
}

// Плашка имени внутри проёма у низа + текст. Возвращает [plate, text].
export function namePlate(scene, key, g, fam, str) {
  const P = CONFIG.ui.niche.plate, col = CONFIG.colors;
  const pw = g.ow - P.padX * 2, y = g.oy1 - P.bottom - P.h / 2;
  const plate = bake(scene, key, pw + 8, P.h + 8, (gr) => {
    gr.fillStyle(fam.d, 1).fillRoundedRect(-pw / 2, -P.h / 2, pw, P.h, P.r);
    gr.lineStyle(P.stroke, col.ink, 1).strokeRoundedRect(-pw / 2, -P.h / 2, pw, P.h, P.r);
  }).setPosition(0, y);
  const text = scene.add.text(0, y, str, {
    fontFamily: FONT, fontStyle: 'bold', fontSize: `${P.font}px`, color: css(col.cream), resolution: 2,
  }).setOrigin(0.5);
  if (text.width > pw - 8) text.setScale((pw - 8) / text.width);
  return [plate, text];
}

// Lv N на подоконнике, «вырезан в камне» (не мёдом)
export function lvText(scene, g, n) {
  const L = CONFIG.ui.niche.lv;
  return scene.add.text(0, -g.dh / 2 + L.y * g.dh, `Lv ${n}`, {
    fontFamily: FONT, fontStyle: 'bold', fontSize: `${L.font}px`, color: L.color, resolution: 2,
  }).setOrigin(0.5);
}

// Контур проёма (inset внутрь) как ломаная от верхней точки по часовой стрелке: для дуги перезарядки
export function openingPath(g, inset) {
  const r = g.r - inset, x0 = g.cx - r, x1 = g.cx + r, top = g.ay, bot = g.oy1 - inset;
  const pts = [];
  const arc = (a0, a1) => {
    const n = Math.max(6, Math.round(Math.abs(a1 - a0) * r / 5));
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([g.cx + Math.cos(a) * r, top + Math.sin(a) * r]); }
  };
  const line = (ax, ay, bx, by) => {
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 6));
    for (let i = 1; i <= n; i++) pts.push([ax + (bx - ax) * i / n, ay + (by - ay) * i / n]);
  };
  arc(-Math.PI / 2, 0);                 // верх → правый край арки
  line(x1, top, x1, bot);               // вниз по правой стороне
  line(x1, bot, x0, bot);               // по низу справа налево
  line(x0, bot, x0, top);               // вверх по левой стороне
  const left = pts.length;
  arc(Math.PI, Math.PI * 1.5);          // левый край арки → верх
  pts.splice(left, 1);                  // дубль стыка
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum, total: cum[cum.length - 1] };
}

// Рисует на graphics часть пути длиной p (0..1) со скруглёнными концами
export function strokePath(gr, path, p, lw, color) {
  const { pts, cum, total } = path, L = total * p;
  gr.lineStyle(lw, color, 1).beginPath().moveTo(pts[0][0], pts[0][1]);
  let last = pts[0];
  for (let i = 1; i < pts.length; i++) {
    if (cum[i] <= L) { gr.lineTo(pts[i][0], pts[i][1]); last = pts[i]; continue; }
    const t = (L - cum[i - 1]) / (cum[i] - cum[i - 1]);
    last = [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
    gr.lineTo(last[0], last[1]);
    break;
  }
  gr.strokePath();
  gr.fillStyle(color, 1).fillCircle(pts[0][0], pts[0][1], lw / 2).fillCircle(last[0], last[1], lw / 2);
}
