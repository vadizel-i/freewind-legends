import { CONFIG } from '../config.js';
import { ensureSeamTexture } from './textures.js';
import { bgFrame } from './layout.js';
import { Ambient } from './Ambient.js';

// Полоса фона, которая скроллится бесконечно из копий одной картинки.
// mirror: каждая вторая копия зеркальная (стык непрерывен);
// blend: копии внахлёст на seamFrac ширины, левый край копии — мягкое перо.
// static: картинка стоит на месте (фон 3 — арена).
export class BgStrip {
  constructor(scene, bgId, depth) {
    this.scene = scene;
    this.bgId = bgId;
    this.def = CONFIG.backgrounds[bgId];
    this.depth = depth;
    this.mode = CONFIG.stage.tileMode;
    this.alpha = 1;
    const N = 4;
    this.imgs = Array.from({ length: N }, (_, k) => scene.add.image(0, 0, this.def.key).setOrigin(0, 0).setDepth(depth + k * 0.01));
    this.seams = [];
    if (this.mode === 'blend' && !this.def.static) {
      const seamKey = ensureSeamTexture(scene, this.def.key);
      this.seams = this.imgs.map((_, k) => scene.add.image(0, 0, seamKey).setOrigin(0, 0).setDepth(depth + k * 0.01 + 0.005));
    }
    this.idxs = this.imgs.map((_, k) => k);   // номер копии по ленте (для привязки живых эффектов)
    this.ambient = new Ambient(scene, this);  // живые эффекты слоя: config.stage.ambient[bgId]
  }

  // layoutObj — вся раскладка (нужна для привязки фона к тропе)
  layout(band, W, layoutObj) {
    this.band = band;
    this.W = W;
    const tex = this.imgs[0].frame;
    this.texW = tex.width;
    this.texH = tex.height;
    const fr = bgFrame(layoutObj, this.bgId);
    this.y0 = fr.top;
    this.scale = fr.h / this.texH;
    this.w = this.texW * this.scale;
    this.seamTexW = this.seams.length ? this.scene.textures.get(`${this.def.key}_seam`).getSourceImage().width : 0;
    this.step = this.w - this.seamTexW * this.scale;
  }

  setDepth(depth) {
    this.depth = depth;
    this.imgs.forEach((im, k) => im.setDepth(depth + k * 0.01));
    this.seams.forEach((im, k) => im.setDepth(depth + k * 0.01 + 0.005));
    this.ambient.setDepth(depth);
  }

  setAlpha(a) {
    this.alpha = a;
    for (const im of [...this.imgs, ...this.seams]) im.setAlpha(a);
  }

  update(scrollX) {
    const { band, W } = this;
    if (!band) return;
    // Сдвиг так, чтобы при scroll = 0 кадр совпадал со статичным (focusX в центре)
    const base = (this.def.static ? 0 : scrollX) + this.def.focusX * this.w - W / 2;
    if (this.def.static) {
      this.imgs.forEach((im, k) => im.setVisible(k === 0));
      this.imgs[0].setFlipX(false).setScale(this.scale).setPosition(-base, this.y0);
      this.idxs[0] = 0;
      this.ambient.update();
      return;
    }
    const i0 = Math.floor(base / this.step) - 1;
    this.imgs.forEach((im, k) => {
      const idx = i0 + k;
      this.idxs[k] = idx;
      const x = idx * this.step - base;
      const visible = x < W && x + this.w > 0;
      im.setVisible(visible).setScale(this.scale).setPosition(x, this.y0);
      if (this.mode === 'mirror') {
        im.setFlipX(Math.abs(idx) % 2 === 1);
      } else {
        // blend: основная часть без левого края + перо поверх стыка
        im.setCrop(this.seamTexW, 0, this.texW - this.seamTexW, this.texH);
        this.seams[k]?.setVisible(visible).setScale(this.scale).setPosition(x, this.y0);
      }
    });
    this.ambient.update();
  }

  destroy() {
    this.ambient.destroy();
    for (const im of [...this.imgs, ...this.seams]) im.destroy();
  }
}
