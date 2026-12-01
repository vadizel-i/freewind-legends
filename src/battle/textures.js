import { CONFIG } from '../config.js';

// Текстуры, нарисованные кодом (canvas). Создаются один раз на игру.
const hex = (c, a = 1) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;

function canvasTex(scene, key, w, h, draw) {
  if (scene.textures.exists(key)) return;
  const t = scene.textures.createCanvas(key, w, h);
  draw(t.getContext(), w, h);
  t.refresh();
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
}

export function ensureTextures(scene) {
  ensureFxTextures(scene);
  // Мягкое облако тумана
  canvasTex(scene, 'fx_fog', 256, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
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
  // Полоса тумана для смены фона (по горизонтали мягкая)
  canvasTex(scene, 'fx_fogband', 256, 64, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, 'rgba(255,248,232,0)');
    g.addColorStop(0.5, 'rgba(255,248,232,1)');
    g.addColorStop(1, 'rgba(255,248,232,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
  // Виньетка
  canvasTex(scene, 'fx_vignette', 256, 256, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, w * 0.25, w / 2, h / 2, w * 0.72);
    g.addColorStop(0, hex(CONFIG.colors.shadow, 0));
    g.addColorStop(1, hex(CONFIG.colors.shadow, 1));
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
