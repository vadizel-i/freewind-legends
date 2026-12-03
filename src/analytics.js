// Аналитические события: консоль и панель на экране — только при ?debug; журнал плейтеста (record) — всегда.
// playtest.js первым и без зависимостей: state.js читает DEBUG при загрузке (цикл analytics ↔ state)
import { record, DEBUG } from './playtest.js';
import { STATE } from './state.js';
export { DEBUG };

const lines = [];
let panel = null;
let fpsLine = '';
const render = () => { panel.textContent = (fpsLine ? [fpsLine, ...lines] : lines).join('\n'); };

if (DEBUG) {
  panel = document.createElement('div');
  panel.id = 'debug-panel';
  document.body.appendChild(panel);
}

export function track(name, data = {}) {
  // Лидер в коде всегда id 'aren'; в событиях пишем выбранный облик (aren / mira)
  const look = STATE.look;
  if (look && look !== 'aren') {
    data = { ...data };
    for (const k of ['hero', 'by', 'target']) if (data[k] === 'aren') data[k] = look;
    if (typeof data.party === 'string') data.party = data.party.split(',').map((x) => (x === 'aren' ? look : x)).join(',');
  }
  record(name, data, look);
  if (!panel) return;
  console.log(`[event] ${name}`, data);
  const t = (performance.now() / 1000).toFixed(1);
  const brief = Object.entries(data).map(([k, v]) => `${k}=${v}`).join(' ');
  lines.unshift(`${t}s ${name} ${brief}`);
  lines.length = Math.min(lines.length, 18);
  render();
}

// Строка FPS вверху панели ?debug: среднее и худший кадр за последние ~0.5 с.
let acc = 0, frames = 0, worst = 0;
export function debugFrame(deltaMs) {
  if (!panel) return;
  acc += deltaMs; frames++; worst = Math.max(worst, deltaMs);
  if (acc < 500) return;
  fpsLine = `FPS ${Math.round((frames * 1000) / acc)}  worst ${Math.round(worst)} ms`;
  acc = 0; frames = 0; worst = 0;
  render();
}
