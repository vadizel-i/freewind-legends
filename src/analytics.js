// Аналитические события: консоль всегда, панель на экране при ?debug.
export const DEBUG = new URLSearchParams(location.search).has('debug');

const lines = [];
let panel = null;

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
  panel.textContent = lines.join('\n');
}
