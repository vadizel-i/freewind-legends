// Отладочный зонд переходов: пишет каждый кадр боя (уменьшенный) + события, считает яркость.
// Использование: открыть /?debug, подключить скрипт (import('/tools/transition_probe.js')),
// затем window.__probe({ fps: 60, kill: "sparks" }). Бот лечит героев (kill:true — добивает врагов мгновенно, kill:'sparks' — идеальные тапы как в живой игре), ход идёт до конца.
// Результат: window.__rec (кадры {n,time,lum,light,cell,tr,d}), window.__ev (события).
const W = 72, H = 128;

window.__probe = async function probe({ fps = 0, kill = true } = {}) {
  const g = window.game;
  // Эмуляция частоты кадров: пропускаем вызовы game.step, копим delta (логика идёт в реальном времени)
  if (fps) {
    const cb = g.loop.callback; let last = null;
    g.loop.callback = (t) => { if (last === null) last = t - 1000 / fps; if (t - last >= 1000 / fps - 2) { cb(t, t - last); last = t; } };
  }
  const sc = g.scene.getScene('Battle');
  window.__rec = []; window.__ev = [];
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  let n = 0;
  const ev = (e, extra = {}) => window.__ev.push({ e, n, time: Math.round(sc.time.now), ...extra });
  g.events.on('postrender', () => {
    cx.drawImage(g.canvas, 0, 0, W, H);
    const d = cx.getImageData(0, 0, W, H).data;
    let s = 0, light = 0; const cell = new Array(9).fill(0), cnt = new Array(9).fill(0);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      s += l; if (Math.min(d[i], d[i + 1], d[i + 2]) > 190) light++;
      const c = Math.floor(y / (H / 3)) * 3 + Math.floor(x / (W / 3)); cell[c] += l; cnt[c]++;
    }
    window.__rec.push({ n: n++, time: Math.round(sc.time.now), lum: +(s / (W * H)).toFixed(1), light: +(light / (W * H)).toFixed(4),
      cell: cell.map((v, i) => Math.round(v / cnt[i])), tr: sc.stage.transition ? +sc.stage.transition.t.toFixed(2) : null,
      next: !!sc.stage.next, march: sc.marching, wave: sc.waveIndex, d });
  });
  for (const k of ['startMarch', 'startWave']) { const o = sc[k].bind(sc); sc[k] = (x) => { ev(k, { x }); return o(x); }; }
  { const o = sc.startBoss.bind(sc); sc.startBoss = () => { ev('startBoss'); return o(); }; }
  { const o = sc.stage.changeBackground.bind(sc.stage); sc.stage.changeBackground = (b, ...r) => { ev('changeBackground', { b }); return o(b, ...r); }; }
  window.__bot = setInterval(() => {
    sc.heroes.forEach((h) => { if (h.alive) h.hp = h.maxHp; });
    if (kill === true && !sc.marching && !sc.spawning) sc.enemies.filter((e) => e.alive).forEach((e) => e.damage(99999));
  }, 150);
  // kill:'sparks' — как живая игра: идеальные тапы по искрам, настоящие снаряды и смерти врагов
  if (kill === 'sparks') window.__bot2 = setInterval(() => {
    if (sc.state !== 'fight' || sc.marching || !sc.frontEnemy()) return;
    sc.onSparkResult('perfect', sc.layout.W * 0.5, sc.layout.scene.top + sc.layout.scene.h * 0.5, 0, false);
  }, 350);
  return { fps };
};

// Контактный лист кадров: window.__sheet([n1, n2, ...], { sc: масштаб, cols }) рисует оверлей поверх страницы.
window.__sheet = (ns, { sc = 1.4, cols = 7 } = {}) => {
  const R = window.__rec, rows = Math.ceil(ns.length / cols), cw = Math.round(W * sc), ch = Math.round(H * sc);
  document.getElementById('__sheet')?.remove();
  const ov = document.createElement('div'); ov.id = '__sheet'; ov.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#000;padding:2px';
  const c = document.createElement('canvas'); c.width = cols * (cw + 2); c.height = rows * (ch + 12);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.font = '10px monospace';
  ns.forEach((n, k) => {
    const r = R[n]; if (!r) return;
    const t = document.createElement('canvas'); t.width = W; t.height = H;
    t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.d), W, H), 0, 0);
    const x0 = (k % cols) * (cw + 2), y0 = Math.floor(k / cols) * (ch + 12);
    x.drawImage(t, x0, y0 + 11, cw, ch);
    x.fillText(`#${n} ${(r.time / 1000).toFixed(2)}s L${r.lum}$`, x0, y0 + 9);
  });
  ov.appendChild(c); document.body.appendChild(ov); return `${c.width}x${c.height}`;
};
