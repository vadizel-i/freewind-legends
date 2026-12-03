import { CONFIG } from '../config.js';
import { isMuted, setMuted, play as sfx } from '../audio/sfx.js';

// Круглая деревянная кнопка звука для лагеря (рисунок тот же, что в Hud боя): волны — звук есть, крест — выключен.
// Зона нажатия 1.5× от видимого размера (config.hud.mute.size).
export function makeMuteButton(scene, x, y, depth = 100) {
  const Mu = CONFIG.hud.mute, col = CONFIG.colors, r = Mu.size / 2;
  const bg = scene.add.graphics(), icon = scene.add.graphics();
  const c = scene.add.container(x, y, [bg, icon]).setDepth(depth);
  const draw = () => {
    const off = isMuted(), k = r / 22, ic = off ? col.cream : col.gold;
    bg.clear().fillStyle(col.ink, 0.35).fillCircle(0, 3, r + 2).fillStyle(col.woodDark, 1).fillCircle(0, 0, r + 2).fillStyle(col.wood, 1).fillCircle(0, 0, r - 1);
    icon.clear().fillStyle(ic, off ? 0.6 : 1)
      .fillRect(-11 * k, -4.5 * k, 6 * k, 9 * k)
      .fillTriangle(-6 * k, -4.5 * k, 2 * k, -11 * k, 2 * k, 11 * k)
      .fillTriangle(-6 * k, -4.5 * k, 2 * k, 11 * k, -6 * k, 4.5 * k);
    if (off) icon.lineStyle(2.6 * k, ic, 0.8).lineBetween(6 * k, -5 * k, 14 * k, 5 * k).lineBetween(6 * k, 5 * k, 14 * k, -5 * k);
    else icon.lineStyle(2.4 * k, ic, 1).beginPath().arc(2 * k, 0, 7 * k, -0.8, 0.8).strokePath().beginPath().arc(2 * k, 0, 12 * k, -0.85, 0.85).strokePath();
  };
  draw();
  c.setSize(Mu.size * 1.5, Mu.size * 1.5).setInteractive({ useHandCursor: true });
  c.on('pointerdown', () => {
    setMuted(!isMuted());
    if (!isMuted()) sfx('ui_click');
    draw();
    scene.tweens.add({ targets: c, scale: { from: 0.88, to: 1 }, duration: 180, ease: 'Back.Out' });
  });
  return c;
}
