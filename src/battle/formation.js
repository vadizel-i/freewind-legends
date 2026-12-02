import { CONFIG } from '../config.js';

// Расстановка: у каждого персонажа своя глубина t на полосе тропы (0 — дальний край, 1 — ближний).
// Масштаб и дымка плавно зависят от t. Все числа — config.formation.

const L = (a, b, t) => a + (b - a) * t;

// Место на глубине t: y на тропе, масштаб контейнера, дымка.
export function depthOf(ground, t) {
  const D = CONFIG.formation.depth;
  const tt = Phaser.Math.Clamp(t, D.min, D.max);
  return {
    t: tt,
    y: L(ground.top, ground.bottom, tt),
    scale: L(D.farScale, D.nearScale, tt),
    haze: L(D.farHaze, D.nearHaze, tt),
  };
}

// Непрозрачная рамка текстуры в px (считается один раз на текстуру).
const cache = new Map();
export function opaqueBox(scene, key) {
  if (cache.has(key)) return cache.get(key);
  const src = scene.textures.get(key).getSourceImage();
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0;
  for (let y = 0; y < c.height; y += 2) {
    for (let x = 0; x < c.width; x += 2) {
      if (d[(y * c.width + x) * 4 + 3] > 40) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  const box = { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, texW: c.width, texH: c.height };
  cache.set(key, box);
  return box;
}

export const bodyKey = (def) => CONFIG.sprites[def.texture].bodyTexture ?? def.texture;

// Масштаб текстуры тела. Герой с sprites.height — из роста (п.3), иначе sprite.scale × unitScale.
export function bodyScaleFor(scene, layout, def) {
  const sp = CONFIG.sprites[def.texture];
  const F = CONFIG.formation;
  if (sp.height && F.heroHeight) {
    const box = opaqueBox(scene, bodyKey(def));
    const opaqueH = sp.footY * box.texH - box.y0;          // от макушки до точки опоры
    return (F.heroHeight * layout.scene.h * sp.height) / opaqueH;
  }
  return sp.scale * (F.unitScale ?? 1);
}

// Полуширина силуэта тела (без оружия) на глубине t, px мира.
export function halfWidth(scene, layout, def, t) {
  const box = opaqueBox(scene, bodyKey(def));
  return (box.w * bodyScaleFor(scene, layout, def) * depthOf({ top: 0, bottom: 1 }, t).scale) / 2;
}

// Отряд «лесенкой»: первый (воин) на frontX, каждый следующий — левее на
// (полуширина предыдущего + полуширина следующего) × overlap; средний выдвинут на arc; плюс jitter.
export function squadPlaces(scene, layout, ground) {
  const F = CONFIG.formation;
  const out = {};
  let prev = null;
  CONFIG.party.forEach((id, i) => {
    const f = F.heroes[id];
    const def = CONFIG.heroes[id];
    const d = depthOf(ground, f.depth);
    const half = halfWidth(scene, layout, def, d.t);
    let x;
    if (!prev) x = F.frontX * layout.W;
    else x = prev.x - (prev.half + half) * F.overlap;
    const mid = i === 1 && CONFIG.party.length >= 3;
    out[id] = { x: x + (mid ? F.arc : 0) + (f.jitter ?? 0), y: d.y, row: d, bodyScale: bodyScaleFor(scene, layout, def) };
    prev = { x, half };
  });
  return out;
}

// Враги зеркально: передний на enemyFrontX, остальные лесенкой назад и вправо;
// глубины равномерно в [min, max] под размер волны; шаг сжимается, если не влезает до правого края.
export function enemyLadder(scene, layout, ground, type, n) {
  const F = CONFIG.formation, D = F.depth;
  const def = CONFIG.enemies[type];
  const depths = n <= 1 ? [D.max] : Array.from({ length: n }, (_, i) => L(D.max, D.min, i / (n - 1)));
  const halves = depths.map((t) => halfWidth(scene, layout, def, t));
  const x0 = F.enemyFrontX * layout.W;
  const steps = depths.map((_, i) => (i === 0 ? 0 : (halves[i - 1] + halves[i]) * F.overlap));
  const total = steps.reduce((a, b) => a + b, 0);
  const room = layout.W - F.edgeMargin - halves[n - 1] - x0;
  const k = total > room && total > 0 ? Math.max(0, room / total) : 1;
  let x = x0;
  return depths.map((t, i) => {
    x += steps[i] * k;
    return { x, t, bodyScale: bodyScaleFor(scene, layout, def) };
  });
}
