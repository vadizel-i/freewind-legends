import { CONFIG } from '../config.js';

// Текстуры, нарисованные кодом (canvas). Создаются один раз на игру.
const hex = (c, a = 1) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;

function canvasTex(scene, key, w, h, draw) {
  if (scene.textures.exists(key)) return;
  const t = scene.textures.createCanvas(key, w, h);
  draw(t.getContext(), w, h);
  t.refresh();
  clampEdges(scene, key);
}

// WebGL: текстуре со сторонами-степенями двойки (4×256 и т.п.) Phaser ставит wrap REPEAT. Тогда при растяжении
// линейная фильтрация на краю подмешивает противоположный край: у градиентов (fx_hudtop/cardShade, fx_darken)
// прозрачная кромка получает тёмную полоску в 1–2 px. Наши текстуры не тайлятся — всем CLAMP_TO_EDGE.
// Вызывать после refresh(): CanvasTexture.refresh() снова выставляет REPEAT.
export function clampEdges(scene, key) {
  const r = scene.sys.renderer, gl = r?.gl;
  const w = gl && scene.textures.get(key).source[0]?.glTexture;
  if (!w?.webGLTexture) return;
  w.wrapS = w.wrapT = gl.CLAMP_TO_EDGE;
  const cur = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.bindTexture(gl.TEXTURE_2D, w.webGLTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, cur);
}

// Мягкие белые текстуры эффектов (красятся tint, рисуются в ADD): свечение, искра, кольцо, капля, листик.
function ensureFxTextures(scene) {
  // Радиальное свечение с мягким краем
  canvasTex(scene, 'fx_glow', 64, 64, (ctx, w) => {
    const g = ctx.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.75)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.22)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, w);
  });
  // Звёздочка-искра: 4 луча + ядро
  canvasTex(scene, 'fx_star', 64, 64, (ctx, w) => {
    const c = w / 2;
    ctx.translate(c, c);
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 2);
      const g = ctx.createLinearGradient(0, 0, 0, -c);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(0, -c); ctx.lineTo(4, 0); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 12);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(-12, -12, 24, 24);
  });
  // Луч: ровный по длине, мягкий по толщине (яркая середина), тянется по x
  canvasTex(scene, 'fx_beam', 128, 64, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.28, 'rgba(255,255,255,0.3)');
    g.addColorStop(0.5, 'rgba(255,255,255,1)');
    g.addColorStop(0.72, 'rgba(255,255,255,0.3)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
  // Хвост кометы: яркий справа (у головы), гаснет влево, мягкий по краям; origin (1, 0.5)
  canvasTex(scene, 'fx_tail', 128, 32, (ctx, w, h) => {
    for (let x = 0; x < w; x++) {
      const k = Math.pow(x / (w - 1), 1.6), half = (h / 2) * (0.35 + 0.65 * (x / (w - 1)));
      const g = ctx.createLinearGradient(0, h / 2 - half, 0, h / 2 + half);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, `rgba(255,255,255,${k})`); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(x, h / 2 - half, 1, half * 2);
    }
  });
  // Мягкое кольцо
  canvasTex(scene, 'fx_ring', 128, 128, (ctx, w) => {
    const g = ctx.createRadialGradient(w / 2, w / 2, w * 0.3, w / 2, w / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.9)');
    g.addColorStop(0.75, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, w);
  });
  // Капля, остриём назад (летит вправо, к +x)
  canvasTex(scene, 'fx_drop', 64, 40, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w * 0.68, h / 2, 1, w * 0.68, h / 2, h / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.7, 'rgba(255,255,255,0.8)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(2, h / 2);
    ctx.quadraticCurveTo(w * 0.45, h * 0.12, w * 0.7, h * 0.08);
    ctx.arc(w * 0.68, h / 2, h * 0.42, -Math.PI / 2, Math.PI / 2);
    ctx.quadraticCurveTo(w * 0.45, h * 0.88, 2, h / 2);
    ctx.fill();
  });
  // Камешек: неровный многоугольник с тенью снизу (обычный режим, tint)
  canvasTex(scene, 'fx_pebble', 32, 32, (ctx, w) => {
    const pts = [[0.2, 0.42], [0.42, 0.18], [0.72, 0.22], [0.88, 0.5], [0.7, 0.82], [0.34, 0.86], [0.12, 0.64]];
    const g = ctx.createLinearGradient(0, 0, 0, w);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(170,170,170,1)');
    ctx.fillStyle = g;
    ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * w) : ctx.moveTo(x * w, y * w))); ctx.closePath(); ctx.fill();
  });
  // Водяная сфера: тело с более плотным краем (объём), обычный режим, красится tint
  canvasTex(scene, 'fx_orb', 64, 64, (ctx, w) => {
    const c = w / 2;
    const g = ctx.createRadialGradient(c * 0.85, c * 0.8, 2, c, c, c - 1);
    g.addColorStop(0, 'rgba(255,255,255,0.75)');
    g.addColorStop(0.6, 'rgba(235,240,248,0.85)');
    g.addColorStop(0.9, 'rgba(200,210,225,1)');
    g.addColorStop(1, 'rgba(200,210,225,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c, c, c - 1, 0, Math.PI * 2); ctx.fill();
  });
  // Лужа: плоский диск с мягким краем и чуть светлее кромкой (сплющивается scaleY), обычный режим
  canvasTex(scene, 'fx_puddle', 128, 128, (ctx, w) => {
    const c = w / 2;
    const g = ctx.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, 'rgba(255,255,255,0.7)');
    g.addColorStop(0.72, 'rgba(255,255,255,0.8)');
    g.addColorStop(0.86, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, w);
  });
  // Листик (обычный режим, красится tint)
  canvasTex(scene, 'fx_leaf', 32, 48, (ctx, w, h) => {
    ctx.fillStyle = 'rgba(255,255,255,1)';
    ctx.beginPath();
    ctx.moveTo(w / 2, 2);
    ctx.quadraticCurveTo(w - 1, h * 0.4, w / 2, h - 2);
    ctx.quadraticCurveTo(1, h * 0.4, w / 2, 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(w / 2, 6); ctx.lineTo(w / 2, h - 4); ctx.stroke();
  });
  // Пёрышко (ульта с мантией): мягкое опахало с бородками и стержнем, остриём вверх (обычный режим, tint)
  canvasTex(scene, 'fx_feather', 32, 64, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(1, 'rgba(255,255,255,0.55)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(w / 2, 2);
    ctx.bezierCurveTo(w - 2, h * 0.25, w - 3, h * 0.7, w / 2 + 1, h - 8);
    ctx.bezierCurveTo(3, h * 0.7, 2, h * 0.25, w / 2, 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 5; i++) {
      const y = h * (0.3 + i * 0.1);
      ctx.beginPath(); ctx.moveTo(w - 1, y - 6); ctx.lineTo(w * 0.72, y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(1, y - 2); ctx.lineTo(w * 0.28, y + 4); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'rgba(0,0,0,0.22)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(w / 2, 6); ctx.lineTo(w / 2 + 1, h - 2); ctx.stroke();
  });
}

export function ensureTextures(scene) {
  ensureFxTextures(scene);
  ensureBadges(scene);
  // Мягкое облако тумана
  canvasTex(scene, 'fx_fog', 256, 128, (ctx, w, h) => {
    // Контекст сжат по y в h/w, поэтому центр по y — w/2 (в сжатых координатах), иначе облако обрезается сверху
    const g = ctx.createRadialGradient(w / 2, w / 2, 4, w / 2, w / 2, w / 2);
    g.addColorStop(0, 'rgba(255,248,230,1)');
    g.addColorStop(0.5, 'rgba(255,248,230,0.45)');
    g.addColorStop(1, 'rgba(255,248,230,0)');
    ctx.save(); ctx.scale(1, h / w); ctx.fillStyle = g; ctx.fillRect(0, 0, w, w); ctx.restore();
  });
  // Луч света: мягкие края по ширине, затухание к низу
  canvasTex(scene, 'fx_ray', 64, 512, (ctx, w, h) => {
    const gx = ctx.createLinearGradient(0, 0, w, 0);
    gx.addColorStop(0, 'rgba(255,240,190,0)');
    gx.addColorStop(0.5, 'rgba(255,240,190,1)');
    gx.addColorStop(1, 'rgba(255,240,190,0)');
    ctx.fillStyle = gx; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'destination-in';
    const gy = ctx.createLinearGradient(0, 0, 0, h);
    gy.addColorStop(0, 'rgba(0,0,0,1)'); gy.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gy; ctx.fillRect(0, 0, w, h);
  });
  // Виньетка
  canvasTex(scene, 'fx_vignette', 256, 256, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, w * 0.25, w / 2, h / 2, w * 0.72);
    g.addColorStop(0, hex(CONFIG.colors.shadow, 0));
    g.addColorStop(1, hex(CONFIG.colors.shadow, 1));
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
  // Затемнение низа сцены и тень под HUD: вертикальные градиенты вместо ступенек fillRect
  canvasTex(scene, 'fx_darken', 4, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, hex(CONFIG.colors.shadow, 0));
    g.addColorStop(1, hex(CONFIG.colors.shadow, 1));
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
  // Тень сверху под плашками HUD: ink сверху → прозрачный
  canvasTex(scene, 'fx_hudtop', 4, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, hex(CONFIG.colors.ink, 1));
    g.addColorStop(1, hex(CONFIG.colors.ink, 0));
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
  canvasTex(scene, 'fx_hudshadow', 4, 64, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, hex(CONFIG.colors.shadow, 1));
    g.addColorStop(1, hex(CONFIG.colors.shadow, 0));
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
  // Панель карточек: градиент panelTop → ink одной текстурой (без ступенек)
  canvasTex(scene, 'fx_panel', 4, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, hex(CONFIG.colors.panelTop));
    g.addColorStop(1, hex(CONFIG.colors.ink));
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
  // Передний слой: тёмные размытые кусты и трава (размытие — несколько смещённых проходов,
  // т.к. ctx.filter есть не во всех мобильных браузерах)
  canvasTex(scene, 'fx_bushes', 1024, 160, (ctx, w, h) => {
    const rnd = new Phaser.Math.RandomDataGenerator(['bushes']);
    const blobs = [];
    for (let x = -40; x < w + 40; x += rnd.between(50, 90)) {
      blobs.push({ x, y: h - rnd.between(10, 50), r: rnd.between(40, 80) });
    }
    const passes = [[0, 0, 0.55], [-4, 2, 0.15], [4, 2, 0.15], [0, -4, 0.15], [0, 4, 0.15]];
    for (const [dx, dy, a] of passes) {
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      for (const b of blobs) {
        // Бесшовность: дублируем кусты у краёв
        for (const off of [-w, 0, w]) {
          ctx.beginPath(); ctx.arc(b.x + dx + off, b.y + dy, b.r, 0, Math.PI * 2); ctx.fill();
        }
      }
      // Травинки
      for (let x = 0; x < w; x += 9) {
        const bh = 18 + ((x * 37) % 26);
        ctx.beginPath(); ctx.moveTo(x + dx - 4, h); ctx.lineTo(x + dx + 2, h - bh - 40 + dy); ctx.lineTo(x + dx + 5, h); ctx.fill();
      }
    }
    ctx.fillRect(0, h - 30, w, 30);
  });
}

// Перо для режима blend: левые seamFrac ширины картинки с прозрачностью слева направо.
export function ensureSeamTexture(scene, key) {
  const seamKey = `${key}_seam`;
  if (scene.textures.exists(seamKey)) return seamKey;
  const src = scene.textures.get(key).getSourceImage();
  const sw = Math.round(src.width * CONFIG.stage.seamFrac);
  canvasTex(scene, seamKey, sw, src.height, (ctx, w, h) => {
    ctx.drawImage(src, 0, 0, w, h, 0, 0, w, h);
    ctx.globalCompositeOperation = 'destination-in';
    const g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
  return seamKey;
}

// ---------- Значки способностей и удачи (перенос docs/icons_concept.js) ----------
// badge_<kind> 128×128: круглый диск семьи (config.colors.badgeFam) со знаком. kind: bash, heal, splash, ult, luck, wind, frost.
export const css = (c) => `#${c.toString(16).padStart(6, '0')}`;
const famCss = (name) => {
  const f = CONFIG.colors.fam[name];
  return { d: css(f.d), m: css(f.m), l: css(f.l) };
};
const INK = () => css(CONFIG.colors.ink);
const CREAM = () => css(CONFIG.colors.cream);

const GLYPH = {
  bash: glyphShield, heal: glyphSprout, volley: glyphVolley, splash: glyphWave, ult: glyphFeather, luck: glyphClover, wind: glyphSwirl, frost: glyphFlake,
  // Значки HUD (docs/hud_icons.js)
  sound: glyphSound, mute: glyphMute, boss: glyphCrown,
};

function drawBadge(ctx, size, kind) {
  const f = famCss(CONFIG.colors.badgeFam[kind]), c = size / 2, R = size * 0.44;
  ctx.save();
  // тень
  ctx.fillStyle = hex(CONFIG.colors.ink, 0.35);
  ctx.beginPath(); ctx.arc(c, c + size * 0.03, R + size * 0.02, 0, 7); ctx.fill();
  // контур
  ctx.fillStyle = INK();
  ctx.beginPath(); ctx.arc(c, c, R + size * 0.035, 0, 7); ctx.fill();
  // диск: свет сверху-слева
  const g = ctx.createRadialGradient(c - R * 0.35, c - R * 0.45, R * 0.1, c, c, R * 1.05);
  g.addColorStop(0, f.l); g.addColorStop(0.45, f.m); g.addColorStop(1, f.d);
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(c, c, R, 0, 7); ctx.fill();
  // внутренняя кромка
  ctx.strokeStyle = hex(CONFIG.colors.cream, 0.35); ctx.lineWidth = size * 0.02;
  ctx.beginPath(); ctx.arc(c, c, R * 0.86, 0, 7); ctx.stroke();
  // знак
  ctx.save();
  ctx.translate(c, c); ctx.scale(size / 128, size / 128);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  GLYPH[kind](ctx, f);
  ctx.restore();
  // блик-полумесяц
  ctx.save();
  ctx.beginPath(); ctx.arc(c, c, R * 0.92, 0, 7); ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.beginPath(); ctx.ellipse(c - R * 0.25, c - R * 0.62, R * 0.7, R * 0.32, -0.35, 0, 7); ctx.fill();
  ctx.restore();
  ctx.restore();
}

// Знак рюкзака (кнопка снаряжения в лагере): без диска, медь — корпус mid, клапан dark, пряжка мёдом
function drawBag(ctx, size) {
  const f = famCss('copper'), h = famCss('honey'), k = size / 128;
  ctx.save(); ctx.scale(k, k); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  inked(ctx, () => { ctx.beginPath(); ctx.moveTo(40, 44); ctx.bezierCurveTo(40, 10, 88, 10, 88, 44); }, 'rgba(0,0,0,0)', 7);   // ручка
  inked(ctx, () => { ctx.beginPath(); ctx.moveTo(26, 52); ctx.quadraticCurveTo(26, 40, 40, 40); ctx.lineTo(88, 40); ctx.quadraticCurveTo(102, 40, 102, 52); ctx.lineTo(106, 100); ctx.quadraticCurveTo(106, 114, 92, 114); ctx.lineTo(36, 114); ctx.quadraticCurveTo(22, 114, 22, 100); ctx.closePath(); }, f.m, 6);   // корпус
  inked(ctx, () => { ctx.beginPath(); ctx.moveTo(26, 52); ctx.quadraticCurveTo(26, 40, 40, 40); ctx.lineTo(88, 40); ctx.quadraticCurveTo(102, 40, 102, 52); ctx.lineTo(104, 72); ctx.quadraticCurveTo(64, 88, 24, 72); ctx.closePath(); }, f.d, 6);   // клапан
  inked(ctx, () => { ctx.beginPath(); ctx.roundRect(54, 74, 20, 22, 5); }, h.m, 5);   // пряжка
  ctx.fillStyle = INK(); ctx.beginPath(); ctx.arc(64, 87, 3.2, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(255,243,214,0.28)'; ctx.beginPath(); ctx.ellipse(40, 98, 5, 10, 0, 0, 7); ctx.fill();   // блик на корпусе
  ctx.restore();
}

// Знак золота (docs/coin_concept.png): одна гладкая монета без диска-значка и без тиснения. Ребро снизу (ink + honey dark),
// лицо — радиальный honey light → mid → #b08a3e, кант honey dark на 0.74 радиуса, блик сверху.
function drawCoin(ctx, size) {
  const h = famCss('honey'), k = size / 128, R = 54, cx = 64, cy = 58, edge = 9;
  ctx.save(); ctx.scale(k, k);
  const disc = (y, r, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(cx, y, r, 0, 7); ctx.fill(); };
  disc(cy + edge, R + 4, INK());                       // контур ребра
  disc(cy + edge, R, h.d);                             // ребро
  disc(cy, R + 4, INK());                              // контур лица
  const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.08, cx, cy, R);
  g.addColorStop(0, h.l); g.addColorStop(0.55, h.m); g.addColorStop(1, '#b08a3e');
  disc(cy, R, g);
  ctx.strokeStyle = h.d; ctx.lineWidth = 4.5; ctx.beginPath(); ctx.arc(cx, cy, R * 0.74, 0, 7); ctx.stroke();   // кант
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R * 0.74 - 3, 0, 7); ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.3)'; ctx.beginPath(); ctx.ellipse(cx - R * 0.12, cy - R * 0.5, R * 0.5, R * 0.17, -0.3, 0, 7); ctx.fill();   // блик
  ctx.restore(); ctx.restore();
}

export function ensureBadges(scene) {
  canvasTex(scene, 'badge_coin', 128, 128, (ctx, w) => drawCoin(ctx, w));
  canvasTex(scene, 'badge_bag', 128, 128, (ctx, w) => drawBag(ctx, w));
  for (const kind of Object.keys(GLYPH)) canvasTex(scene, `badge_${kind}`, 128, 128, (ctx, w) => drawBadge(ctx, w, kind));
}

// ---------- Плашка-табличка HUD (docs/hud_icons.js plaque) ----------
// Тот же материал, что у карточек: тень ink 45% со сдвигом (2, 5), дерево #7a5b45 → #5a4338, рамка ink 3 px,
// внутренняя кремовая линия 22%. Запекается в текстуру hud_plaque_<w>x<h>; pad — запас под тень и рамку.
export const PLAQUE_PAD = 8;
export function ensurePlaque(scene, w, h, r = 18) {
  const key = `hud_plaque_${w}x${h}`;
  const P = PLAQUE_PAD;
  canvasTex(scene, key, w + P * 2, h + P * 2, (ctx) => {
    const x = P, y = P;
    const rr = (a, b, c, d, e) => { ctx.beginPath(); ctx.roundRect(a, b, c, d, e); };
    ctx.fillStyle = hex(CONFIG.colors.ink, 0.45); rr(x + 2, y + 5, w, h, r); ctx.fill();
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, '#7a5b45'); g.addColorStop(1, '#5a4338');
    ctx.fillStyle = g; rr(x, y, w, h, r); ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = INK(); rr(x, y, w, h, r); ctx.stroke();
    ctx.lineWidth = 1.5; ctx.strokeStyle = hex(CONFIG.colors.cream, 0.22); rr(x + 4, y + 4, w - 8, h - 8, r - 4); ctx.stroke();
  });
  return key;
}

// Заполнение шкалы удачи: вертикальный градиент #fff1c4 → #e4c16b → #b08a3e с бликом 35% сверху.
// hud_luckfill — полоса w×h со скруглением, hud_luckcap — круглый кончик того же градиента (h×h).
export function ensureLuckFill(scene, w, h) {
  const paint = (ctx, cw) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#fff1c4'); g.addColorStop(0.5, '#e4c16b'); g.addColorStop(1, '#b08a3e');
    ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(0, 0, cw, h, h / 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath(); ctx.roundRect(h * 0.3, h * 0.12, Math.max(0, cw - h * 0.6), h * 0.26, h * 0.13); ctx.fill();
  };
  canvasTex(scene, 'hud_luckfill', w, h, (ctx) => paint(ctx, w));
  canvasTex(scene, 'hud_luckcap', h, h, (ctx) => paint(ctx, h));
}

// Чип комбо: мёд с рамкой ink (w×h)
export function ensureComboChip(scene, w, h) {
  canvasTex(scene, 'hud_combo', w + 6, h + 6, (ctx) => {
    ctx.fillStyle = hex(CONFIG.colors.ink, 0.45); ctx.beginPath(); ctx.roundRect(4, 5, w, h, h / 2); ctx.fill();
    const g = ctx.createLinearGradient(0, 2, 0, h + 2);
    g.addColorStop(0, '#fff1c4'); g.addColorStop(1, '#e4c16b');
    ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(2, 2, w, h, h / 2); ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = INK(); ctx.beginPath(); ctx.roundRect(2, 2, w, h, h / 2); ctx.stroke();
  });
}

// --- знаки в координатах -64..64 ---
function inked(ctx, path, fill, w = 5) {
  ctx.lineWidth = w; ctx.strokeStyle = INK(); path(); ctx.stroke();
  ctx.fillStyle = fill; path(); ctx.fill();
}

function glyphShield(ctx, f) {
  const p = () => {
    ctx.beginPath();
    ctx.moveTo(-26, -28); ctx.quadraticCurveTo(-8, -36, 6, -30);
    ctx.lineTo(18, -26); ctx.quadraticCurveTo(22, 6, -4, 34);
    ctx.quadraticCurveTo(-30, 10, -26, -28); ctx.closePath();
  };
  inked(ctx, p, CREAM(), 6);
  ctx.fillStyle = f.d; ctx.beginPath(); ctx.arc(-5, -3, 7, 0, 7); ctx.fill();
  ctx.strokeStyle = f.m; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-5, -24); ctx.lineTo(-5, 22); ctx.stroke();
  // удар: три дуги справа
  ctx.strokeStyle = CREAM(); ctx.lineWidth = 5;
  [[30, -18, 40, -24], [34, -2, 46, -2], [30, 14, 40, 20]].forEach(([a, b, x, y]) => {
    ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(x, y); ctx.stroke();
  });
}

function glyphSprout(ctx, f) {
  ctx.strokeStyle = INK(); ctx.lineWidth = 9;
  ctx.beginPath(); ctx.moveTo(-2, 34); ctx.quadraticCurveTo(-4, 6, 4, -10); ctx.stroke();
  ctx.strokeStyle = CREAM(); ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(-2, 34); ctx.quadraticCurveTo(-4, 6, 4, -10); ctx.stroke();
  const leaf = (rot, s, x, y) => () => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(s, s);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(14, -22, 0, -44); ctx.quadraticCurveTo(-14, -22, 0, 0);
    ctx.closePath(); ctx.restore();
  };
  inked(ctx, leaf(0.9, 0.95, 2, -2), CREAM(), 6);
  inked(ctx, leaf(-0.95, 0.75, -3, 10), f.l, 6);
  ctx.strokeStyle = f.d; ctx.lineWidth = 2.5;
  ctx.save(); ctx.translate(2, -2); ctx.rotate(0.9); ctx.scale(0.95, 0.95);
  ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(0, -38); ctx.stroke(); ctx.restore();
  sparkle(ctx, -26, -24, 9);
}

// Три листа веером из одной точки (залп листьев)
function glyphVolley(ctx, f) {
  ctx.strokeStyle = INK(); ctx.lineWidth = 8;
  ctx.beginPath(); ctx.moveTo(-30, 34); ctx.quadraticCurveTo(-20, 22, -12, 14); ctx.stroke();
  ctx.strokeStyle = CREAM(); ctx.lineWidth = 3.5;
  ctx.beginPath(); ctx.moveTo(-30, 34); ctx.quadraticCurveTo(-20, 22, -12, 14); ctx.stroke();
  const leaf = (rot) => () => {
    ctx.save(); ctx.translate(-12, 14); ctx.rotate(rot);
    ctx.beginPath(); ctx.moveTo(0, -4); ctx.quadraticCurveTo(13, -22, 0, -46); ctx.quadraticCurveTo(-13, -22, 0, -4);
    ctx.closePath(); ctx.restore();
  };
  [[-0.15, f.l], [0.6, CREAM()], [1.35, f.l]].forEach(([rot, fill]) => {
    inked(ctx, leaf(rot), fill, 5);
    ctx.save(); ctx.translate(-12, 14); ctx.rotate(rot);
    ctx.strokeStyle = f.d; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(0, -38); ctx.stroke(); ctx.restore();
  });
  sparkle(ctx, 30, -30, 8);
}

function glyphWave(ctx, f) {
  const p = () => {
    ctx.beginPath();
    ctx.moveTo(-38, 26);
    ctx.bezierCurveTo(-36, -10, -10, -36, 18, -30);
    ctx.bezierCurveTo(36, -26, 38, -6, 24, 0);
    ctx.bezierCurveTo(14, 4, 6, -8, 14, -14);
    ctx.bezierCurveTo(0, -14, -12, 4, -4, 18);
    ctx.lineTo(36, 26); ctx.closePath();
  };
  inked(ctx, p, CREAM(), 6);
  ctx.strokeStyle = f.m; ctx.lineWidth = 3.5;
  ctx.beginPath(); ctx.moveTo(-28, 18); ctx.bezierCurveTo(-26, -6, -8, -22, 10, -22); ctx.stroke();
  drop(ctx, 32, -30, 6); drop(ctx, 40, -12, 4);
}

function glyphFeather(ctx, f) {
  ctx.save(); ctx.rotate(-0.7);
  const p = () => {
    ctx.beginPath(); ctx.moveTo(0, 40);
    ctx.bezierCurveTo(-20, 10, -18, -24, 0, -44);
    ctx.bezierCurveTo(18, -24, 20, 10, 0, 40); ctx.closePath();
  };
  inked(ctx, p, CREAM(), 6);
  ctx.strokeStyle = f.d; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(0, 48); ctx.lineTo(0, -36); ctx.stroke();
  ctx.strokeStyle = f.m; ctx.lineWidth = 2.5;
  for (let i = 0; i < 4; i++) {
    const y = 16 - i * 13;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(-11, y - 8); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, y + 4); ctx.lineTo(11, y - 4); ctx.stroke();
  }
  ctx.restore();
  // ветер
  ctx.strokeStyle = CREAM(); ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(-44, 22); ctx.bezierCurveTo(-24, 30, -6, 26, 6, 16); ctx.stroke();
  ctx.beginPath(); ctx.arc(10, 6, 9, 2.4, -0.3, false); ctx.stroke();
}

function glyphClover(ctx, f) {
  ctx.strokeStyle = INK(); ctx.lineWidth = 9;
  ctx.beginPath(); ctx.moveTo(0, 6); ctx.quadraticCurveTo(6, 26, 18, 38); ctx.stroke();
  ctx.strokeStyle = f.d; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(0, 6); ctx.quadraticCurveTo(6, 26, 18, 38); ctx.stroke();
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4;
    const p = () => {
      ctx.save(); ctx.rotate(a);
      ctx.beginPath(); ctx.moveTo(0, 0);
      ctx.bezierCurveTo(-18, -8, -22, -30, -8, -32);
      ctx.bezierCurveTo(-2, -32, 0, -26, 0, -24);
      ctx.bezierCurveTo(0, -26, 2, -32, 8, -32);
      ctx.bezierCurveTo(22, -30, 18, -8, 0, 0); ctx.closePath(); ctx.restore();
    };
    inked(ctx, p, i % 2 ? CREAM() : f.l, 5);
  }
}

function glyphSwirl(ctx) {
  ctx.lineWidth = 11; ctx.strokeStyle = INK();
  const s = () => {
    ctx.beginPath(); ctx.moveTo(-40, 12); ctx.bezierCurveTo(-10, 14, 26, 8, 26, -10); ctx.bezierCurveTo(26, -26, 4, -28, 2, -14); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-34, 28); ctx.lineTo(18, 28); ctx.stroke();
  };
  s(); ctx.lineWidth = 5; ctx.strokeStyle = CREAM(); s();
}

function glyphFlake(ctx, f) {
  for (let i = 0; i < 3; i++) {
    ctx.save(); ctx.rotate(i * Math.PI / 3);
    ctx.lineWidth = 11; ctx.strokeStyle = INK(); ctx.beginPath(); ctx.moveTo(0, -36); ctx.lineTo(0, 36); ctx.stroke();
    ctx.lineWidth = 5; ctx.strokeStyle = CREAM(); ctx.beginPath(); ctx.moveTo(0, -36); ctx.lineTo(0, 36); ctx.stroke();
    ctx.restore();
  }
  ctx.fillStyle = f.d; ctx.beginPath(); ctx.arc(0, 0, 7, 0, 7); ctx.fill();
}

// --- значки HUD (перенос docs/hud_icons.js) ---
function speaker(ctx) {
  inked(ctx, () => { ctx.beginPath(); ctx.moveTo(-30, -10); ctx.lineTo(-16, -10); ctx.lineTo(2, -26); ctx.lineTo(2, 26); ctx.lineTo(-16, 10); ctx.lineTo(-30, 10); ctx.closePath(); }, CREAM(), 6);
}
function glyphSound(ctx) {
  speaker(ctx);
  ctx.lineWidth = 11; ctx.strokeStyle = INK();
  const w = () => { ctx.beginPath(); ctx.arc(6, 0, 16, -0.9, 0.9); ctx.stroke(); ctx.beginPath(); ctx.arc(6, 0, 30, -0.9, 0.9); ctx.stroke(); };
  w(); ctx.lineWidth = 5; ctx.strokeStyle = CREAM(); w();
}
function glyphMute(ctx) {
  speaker(ctx);
  ctx.lineWidth = 11; ctx.strokeStyle = INK();
  const x = () => { ctx.beginPath(); ctx.moveTo(14, -12); ctx.lineTo(38, 12); ctx.moveTo(38, -12); ctx.lineTo(14, 12); ctx.stroke(); };
  x(); ctx.lineWidth = 5; ctx.strokeStyle = CREAM(); x();
}
function glyphCrown(ctx, f) {
  inked(ctx, () => {
    ctx.beginPath(); ctx.moveTo(-34, 22); ctx.lineTo(-38, -16); ctx.lineTo(-18, 0); ctx.lineTo(0, -28);
    ctx.lineTo(18, 0); ctx.lineTo(38, -16); ctx.lineTo(34, 22); ctx.closePath();
  }, CREAM(), 6);
  ctx.fillStyle = f.d; [-18, 0, 18].forEach((x, i) => { ctx.beginPath(); ctx.arc(x, 10, i === 1 ? 6 : 4.5, 0, 7); ctx.fill(); });
  // листья-зубцы — страж леса
  ctx.fillStyle = f.m; ctx.beginPath(); ctx.ellipse(0, -30, 5, 9, 0, 0, 7); ctx.fill();
}

function sparkle(ctx, x, y, r) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = CREAM(); ctx.strokeStyle = INK(); ctx.lineWidth = 3;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    const b = a + Math.PI / 4; ctx.lineTo(Math.cos(b) * r * 0.35, Math.sin(b) * r * 0.35);
  }
  ctx.closePath(); ctx.stroke(); ctx.fill(); ctx.restore();
}

function drop(ctx, x, y, r) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = CREAM(); ctx.strokeStyle = INK(); ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(0, -r * 1.7); ctx.quadraticCurveTo(r * 1.3, 0, 0, r); ctx.quadraticCurveTo(-r * 1.3, 0, 0, -r * 1.7);
  ctx.closePath(); ctx.stroke(); ctx.fill(); ctx.restore();
}
