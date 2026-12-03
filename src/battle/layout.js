import { CONFIG } from '../config.js';

// Высота игры под текущий экран: ширина фиксирована, аспект зажат в [minAspect, maxAspect].
export function gameHeightFor(cssW, cssH) {
  const { width, minAspect, maxAspect } = CONFIG.view;
  const aspect = Phaser.Math.Clamp(cssH / Math.max(1, cssW), minAspect, maxAspect);
  return Math.round(width * aspect);
}

// safe-area в CSS-пикселях (через пробный элемент с env()).
let probe = null;
function cssSafeInsets() {
  if (!probe) {
    probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;'
      + 'padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);';
    document.body.appendChild(probe);
  }
  const cs = getComputedStyle(probe);
  return { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0 };
}

// Полосы экрана в игровых координатах.
export function computeLayout(scene) {
  const W = CONFIG.view.width;
  const H = scene.scale.gameSize.height;
  const k = scene.scale.displayScale.y || 1; // игровых px на 1 CSS px
  const ins = cssSafeInsets();
  const safeTop = ins.top * k, safeBottom = ins.bottom * k;
  const avail = H - safeTop - safeBottom;
  const band = ([a, b]) => ({ top: safeTop + avail * a, bottom: safeTop + avail * b, get h() { return this.bottom - this.top; } });
  const L = CONFIG.layout;
  // Без карточек (поход 1, SPEC §14) панели нет: сцена до низа экрана (scene.noPanel выставляет BattleScene)
  const noPanel = !!scene.noPanel;
  return {
    W, H, safeTop, safeBottom,
    hud: band(L.hud),
    scene: band(noPanel ? [L.scene[0], 1] : L.scene),
    panel: { ...band(noPanel ? [1, 1] : L.panel), fullBottom: H },
  };
}

// Пол для персонажей (доли высоты картинки): floorY, если задан, иначе тропа pathY.
export const floorOf = (bg) => bg.floorY ?? bg.pathY;

// Положение фона по вертикали: картинка масштабирована по высоте полосы сцены × zoom,
// центр пола (anchor) стоит на доле anchorAt полосы сцены.
export function bgFrame(layout, bgId) {
  const bg = CONFIG.backgrounds[bgId];
  const s = layout.scene;
  const z = CONFIG.stage.zoom ?? 1;
  const fl = floorOf(bg);
  const anchor = (fl[0] + fl[1]) / 2;
  const at = CONFIG.stage.anchorAt ?? anchor;
  const h = s.h * z;                               // высота картинки на экране
  const top = s.top + at * s.h - anchor * h;       // верх картинки (выше полосы — под HUD)
  return { top, h, anchor, zoom: z, yOf: (frac) => top + frac * h };
}

// Зона сцены по имени (config.layout.zones): { top, bottom } в px мира. floor — пол текущего фона.
export function zoneBand(layout, name, bgId) {
  if (name === 'floor') return groundFor(layout, bgId);
  const s = layout.scene, z = CONFIG.layout.zones[name];
  return { top: s.top + z[0] * s.h, bottom: s.top + z[1] * s.h };
}

// Пол (верх и низ) для данного фона; места на нём — formation.depthOf().
export function groundFor(layout, bgId) {
  const fl = floorOf(CONFIG.backgrounds[bgId]);
  const f = bgFrame(layout, bgId);
  return { top: f.yOf(fl[0]), bottom: f.yOf(fl[1]) };
}
