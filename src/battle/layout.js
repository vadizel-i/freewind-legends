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
  return {
    W, H, safeTop, safeBottom,
    hud: band(L.hud),
    scene: band(L.scene),
    panel: { ...band(L.panel), fullBottom: H },
  };
}

// Положение фона по вертикали: картинка масштабирована по высоте полосы сцены × zoom,
// точка-якорь (центр тропы) остаётся на своей доле полосы.
export function bgFrame(layout, bgId) {
  const bg = CONFIG.backgrounds[bgId];
  const s = layout.scene;
  const z = CONFIG.stage.zoom ?? 1;
  const anchor = (bg.pathY[0] + bg.pathY[1]) / 2;
  const h = s.h * z;                               // высота картинки на экране
  const top = s.top + anchor * s.h - anchor * h;   // верх картинки (выше полосы — под HUD)
  return { top, h, anchor, zoom: z, yOf: (frac) => top + frac * h };
}

// Земля и ряды формации для данного фона.
export function groundFor(layout, bgId) {
  const bg = CONFIG.backgrounds[bgId];
  const f = bgFrame(layout, bgId);
  const top = f.yOf(bg.pathY[0]);
  const bottom = f.yOf(bg.pathY[1]);
  const k = CONFIG.formation.unitScale ?? 1;
  const rows = {};
  for (const [name, r] of Object.entries(CONFIG.formation.rows)) {
    rows[name] = { ...r, name, scale: r.scale * k, y: Phaser.Math.Linear(top, bottom, r.t) };
  }
  return { top, bottom, rows };
}
