import { CONFIG } from '../config.js';
import { groundFor } from './layout.js';

// Декорации экрана: полоса HUD, фон сцены с затемнением низа, деревянная панель.
// Фон пока статичный; скролл, параллакс и смена фонов — сессия 3.
export class Stage {
  constructor(scene, layout, bgId = CONFIG.stage.background) {
    this.scene = scene;
    this.bgId = bgId;
    this.bg = scene.add.image(0, 0, CONFIG.backgrounds[bgId].key).setDepth(-20000);
    this.darken = scene.add.graphics().setDepth(-19000);
    this.hudBand = scene.add.graphics().setDepth(8000);
    this.panel = scene.add.graphics().setDepth(8000);
    this.relayout(layout);
  }

  setBackground(bgId) {
    this.bgId = bgId;
    this.bg.setTexture(CONFIG.backgrounds[bgId].key);
    this.relayout(this.layout);
  }

  get ground() { return groundFor(this.layout, this.bgId); }

  relayout(layout) {
    this.layout = layout;
    const { W, H } = layout;
    const s = layout.scene;
    const col = CONFIG.colors;
    const def = CONFIG.backgrounds[this.bgId];

    // Фон: масштаб по высоте полосы сцены, focusX в центре экрана.
    const scale = s.h / this.bg.height;
    this.bg.setScale(scale).setOrigin(def.focusX, 0).setPosition(W / 2, s.top);

    // Затемнение низа сцены полосами (одинаково в Canvas и WebGL).
    const d = CONFIG.layout.sceneDarken;
    const g = this.darken.clear();
    const top = s.top + s.h * d.from, bands = 20;
    for (let i = 0; i < bands; i++) {
      const y = top + ((s.bottom - top) * i) / bands;
      g.fillStyle(col.shadow, (d.alpha * (i + 1)) / bands);
      g.fillRect(0, y, W, (s.bottom - top) / bands + 1);
    }

    // Полоса HUD сверху с мягким переходом в сцену.
    const hb = this.hudBand.clear();
    hb.fillStyle(col.hudBand, 1).fillRect(0, 0, W, s.top);
    for (let i = 0; i < 12; i++) {
      hb.fillStyle(col.hudBand, 0.6 * (1 - i / 12));
      hb.fillRect(0, s.top + i * 3, W, 3);
    }

    // Панель карточек снизу: от низа сцены до низа экрана.
    const p = this.panel.clear();
    p.fillStyle(col.wood, 1).fillRect(0, s.bottom, W, H - s.bottom);
    p.fillStyle(col.shadow, 0.55).fillRect(0, s.bottom, W, 10);
    p.fillStyle(col.gold, 0.55).fillRect(0, s.bottom + 10, W, 2);
  }
}
