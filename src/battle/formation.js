import { CONFIG } from '../config.js';

// Расстановка: у каждого персонажа своя глубина t на полосе пола (0 — дальний край, 1 — ближний).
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

// Текстура персонажа: у лидера — выбранный облик (config.leader.look: Aren или Mira), иначе def.texture
export const texOf = (def) => (def.leader && CONFIG.leader?.look) || def.texture;
export const bodyKey = (def) => CONFIG.sprites[texOf(def)].bodyTexture ?? texOf(def);

// Масштаб текстуры тела. Герой с sprites.height — из роста (п.3), иначе sprite.scale × unitScale.
export function bodyScaleFor(scene, layout, def) {
  const sp = CONFIG.sprites[texOf(def)];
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
  // У рига торс уже цельного спрайта: ширину для расстановки задаёт rig.torso.spacingWidth
  const w = CONFIG.rig?.[texOf(def)]?.torso.spacingWidth ?? box.w;
  return (w * bodyScaleFor(scene, layout, def) * depthOf({ top: 0, bottom: 1 }, t).scale) / 2;
}

// Отряд: первый (воин) на frontX, каждый следующий — левее на
// (полуширина предыдущего + полуширина следующего) × overlap; средний выдвинут на arc; плюс jitter.
export function squadPlaces(scene, layout, ground) {
  const F = CONFIG.formation;
  const out = {};
  let prev = null;
  const party = scene.party ?? CONFIG.party;   // бой берёт отряд из state (BattleScene.party)
  party.forEach((id, i) => {
    const f = F.heroes[id];
    const def = CONFIG.heroes[id];
    const d = depthOf(ground, f.depth);
    const half = halfWidth(scene, layout, def, d.t);
    let x;
    if (!prev) x = F.frontX * layout.W;
    else x = prev.x - (prev.half + half) * F.overlap;
    const mid = i === 1 && party.length >= 3;
    out[id] = { x: x + (mid ? F.arc : 0) + (f.jitter ?? 0), y: d.y, row: d, bodyScale: bodyScaleFor(scene, layout, def) };
    prev = { x, half };
  });
  return out;
}

// Правый край героя в покое (тело + оружие по непрозрачной части), px мира. Герои смотрят вправо.
export function heroRightEdge(scene, id, place) {
  const def = CONFIG.heroes[id], sp = CONFIG.sprites[texOf(def)];
  const box = opaqueBox(scene, bodyKey(def));
  let r = box.x1;
  const w = sp.weapon;
  if (w && scene.textures.exists(w.texture)) {
    const wb = opaqueBox(scene, w.texture);
    r = Math.max(r, w.grip.x + (wb.x1 - w.pivot.x * wb.texW) * w.scale);
  }
  return place.x + (r - sp.footX * box.texW) * place.bodyScale * place.row.scale;
}

// Сколько врагов одновременно стоит на поле (остальные ждут за краем, spawnX).
export function maxOnField() {
  const G = CONFIG.formation.enemyGrid;
  return G.maxOnField ?? G.lanes.length * 3;
}

// Враги сеткой по дорожкам (config.formation.enemyGrid). Слот i: дорожка lanes[i % L], колонка floor(i / L).
// Передний x дорожки — не меньше enemyFrontX и не ближе engageGap к правому краю героя этой дорожки
// (герой с ближайшей глубиной); x = передний + колонка × (ширина врага × colGap), шаг сжимается до правого края.
// Дорожки, кроме средней по глубине, сдвинуты вправо на stagger × полуширины. n — сколько слотов нужно.
export function enemyGrid(scene, layout, ground, type, n) {
  const F = CONFIG.formation, G = F.enemyGrid;
  const def = CONFIG.enemies[type];
  const count = Math.max(1, Math.min(n, maxOnField()));
  const lanes = G.lanes, Ln = lanes.length;
  const mid = [...lanes].sort((a, b) => a - b)[Math.floor(Ln / 2)];
  const squad = squadPlaces(scene, layout, ground);
  const bodyScale = bodyScaleFor(scene, layout, def);
  const laneInfo = lanes.map((t, li) => {
    const d = depthOf(ground, t);
    const half = halfWidth(scene, layout, def, d.t);
    const hero = (scene.party ?? CONFIG.party).reduce((a, b) => (Math.abs(F.heroes[b].depth - t) < Math.abs(F.heroes[a].depth - t) ? b : a));
    const gapX = heroRightEdge(scene, hero, squad[hero]) + G.engageGap + half;
    const front = Math.max(F.enemyFrontX * layout.W, gapX) + (t === mid ? 0 : G.stagger * half);
    const cols = Math.ceil((count - li) / Ln);
    const room = layout.W - F.edgeMargin - half;
    let step = 2 * half * G.colGap;
    if (cols > 1 && front + step * (cols - 1) > room) step = Math.max(0, (room - front) / (cols - 1));
    return { t: d.t, front: Math.min(front, Math.max(room, F.enemyFrontX * layout.W)), step };
  });
  return Array.from({ length: count }, (_, i) => {
    const li = laneInfo[i % Ln], col = Math.floor(i / Ln);
    return { x: li.front + col * li.step, t: li.t, bodyScale };
  });
}
