import { track } from './analytics.js';
import { STATE, equip, debugSetRun } from './state.js';
import { scriptFor } from './script.js';
import { copyStats, summary } from './playtest.js';

// Быстрые переходы ?debug (SPEC §10) — для видео и для рекрутёра. Кнопка «reset save» живёт в state.js.
// chest: итоги похода с сундуком нужной редкости (поход не засчитывается); rare boss: поход 3 сразу на стража;
// give legendary: Мантия надета; run N: «как будто пройдены походы до N» (state.debugSetRun), бой с первой волны.
export function initDebugTools(game) {
  window.STATE = STATE;   // для консоли: STATE.run, STATE.gold ...
  window.GAME = game;     // для консоли: GAME.scene.start('Battle', { type: 'rare' })
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:6px;bottom:calc(env(safe-area-inset-bottom) + 38px);z-index:11;display:flex;flex-direction:column;'
    + 'gap:4px;align-items:flex-start;font:11px monospace;';
  const rows = document.createElement('div');
  rows.style.cssText = 'display:none;flex-direction:column;gap:4px;max-width:68vw;';
  const btnCss = 'font:11px monospace;color:#f3e6c4;background:rgba(40,34,26,0.85);border:1px solid #7a5b45;border-radius:6px;padding:4px 7px;';
  const btn = (label, fn, parent) => {
    const b = document.createElement('button');
    b.textContent = label; b.style.cssText = btnCss; b.dataset.dbg = label;
    b.addEventListener('click', () => { fn(); track('debug_jump', { to: label }); });
    parent.appendChild(b);
    return b;
  };
  const row = (...items) => {
    const r = document.createElement('div');
    r.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap;';
    items.forEach(([label, fn]) => btn(label, fn, r));
    rows.appendChild(r);
  };

  // Остановить все сцены и запустить Battle с данными (сам бой в нужной точке)
  const go = (data) => {
    game.scene.getScenes(true).forEach((s) => game.scene.stop(s.scene.key));
    game.scene.start('Battle', data);
  };
  const runType = (n) => scriptFor(n).cards[0];

  row(...['common', 'rare', 'legendary'].map((r) => [`chest ${r}`, () => go({ type: r === 'common' ? 'normal' : r, jump: 'result', jumpChest: r })]));
  row(
    ['rare boss', () => { debugSetRun(3); go({ type: 'rare', jump: 'boss' }); }],
    ['give legendary', () => {
      equip('mantle');
      const camp = game.scene.getScene('Camp');
      if (camp?.sys.isActive()) camp.scene.restart();
    }],
  );
  row(['Copy stats', () => copyStats()], ['summary→log', () => console.log('[summary]', summary())]);
  row(...[1, 2, 3, 4, 5].map((n) => [`run ${n}`, () => { debugSetRun(n); go({ type: runType(n) }); }]));

  const toggle = document.createElement('button');
  toggle.textContent = 'dbg ▾'; toggle.style.cssText = btnCss;
  toggle.addEventListener('click', () => {
    const open = rows.style.display === 'none';
    rows.style.display = open ? 'flex' : 'none';
    toggle.textContent = open ? 'dbg ▴' : 'dbg ▾';
  });
  box.append(rows, toggle);
  document.body.appendChild(box);
}
