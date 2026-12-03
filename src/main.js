import { CONFIG } from './config.js';
import { DEBUG } from './analytics.js';
import { initDebugTools } from './debugTools.js';
import { gameHeightFor } from './battle/layout.js';
import { BootScene } from './scenes/BootScene.js';
import { BattleScene } from './scenes/BattleScene.js';
import { LabScene } from './scenes/LabScene.js';
import { ResultScene } from './scenes/ResultScene.js';
import { LeaderSelectScene } from './scenes/LeaderSelectScene.js';
import { CampScene } from './scenes/CampScene.js';
import { GearScene } from './scenes/GearScene.js';
import { ExpeditionScene } from './scenes/ExpeditionScene.js';
import { CutInScene } from './scenes/CutInScene.js';

export const LAB = new URLSearchParams(location.search).has('lab');

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#3b3428',
  width: CONFIG.view.width,
  height: gameHeightFor(window.innerWidth, window.innerHeight),
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  input: { activePointers: 2 },
  render: { antialias: true, roundPixels: false },
  scene: [BootScene, LeaderSelectScene, CampScene, GearScene, ExpeditionScene, BattleScene, ResultScene, LabScene, CutInScene],
  callbacks: { preBoot: (g) => g.registry.set('lab', LAB) },
});

// Высота игры подстраивается под экран (16:9 … 20:9); сцены пересчитывают раскладку по событию resize.
let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const h = gameHeightFor(window.innerWidth, window.innerHeight);
    if (h !== game.scale.gameSize.height) game.scale.setGameSize(CONFIG.view.width, h);
    else game.scale.refresh();
  }, CONFIG.layout.resizeDebounceMs);
});

if (DEBUG || LAB) window.game = game;
if (DEBUG) initDebugTools(game);
