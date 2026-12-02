// Аналитические события: консоль всегда, панель на экране при ?debug.
export const DEBUG = new URLSearchParams(location.search).has('debug');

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
  const t = (performance.now() / 1000).toFixed(1);
  console.log(`[event] ${name}`, data);
  if (!panel) return;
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
