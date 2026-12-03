// Инструменты плейтеста (docs/PLAN.md п.8б): режим auto/manual, журнал событий в localStorage, сводка, Copy stats.
// Не зависит от state.js и analytics.js, чтобы не плодить циклы импорта.
import { CONFIG } from './config.js';

const K_MODE = 'freewind_mode', K_PLAYER = 'freewind_player', K_EVENTS = 'freewind_events';
export const DEBUG = new URLSearchParams(location.search).has('debug');
const P = () => CONFIG.playtest;

const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* без хранилища — только память */ } };
const rid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);

// Режим: ?mode=auto|manual запоминается; без параметра — прошлый выбор, по умолчанию manual
function resolveMode() {
  const q = new URLSearchParams(location.search).get('mode');
  if (q === 'auto' || q === 'manual') { lsSet(K_MODE, q); return q; }
  return lsGet(K_MODE) === 'auto' ? 'auto' : 'manual';
}
export const MODE = resolveMode();
export const AUTO = MODE === 'auto';

export const PLAYER_ID = lsGet(K_PLAYER) || (() => { const id = 'p_' + rid(); lsSet(K_PLAYER, id); return id; })();
export const SESSION_ID = 's_' + rid();   // новый запуск игры = новая сессия

// ---------- журнал ----------
let events = [];
try { const a = JSON.parse(lsGet(K_EVENTS) || '[]'); if (Array.isArray(a)) events = a; } catch { events = []; }
// Запись в localStorage — JSON всего журнала (до maxEvents), синхронно. В бою (run_start → run_end) не пишем,
// чтобы не ронять кадр на тапе; сброс на run_end, pagehide и уходе вкладки в фон. Вне боя — с задержкой.
let flushTimer = 0, inRun = false;
function flush() {
  clearTimeout(flushTimer);
  flushTimer = 0;
  if (events.length > P().maxEvents) events = events.slice(-P().maxEvents);
  lsSet(K_EVENTS, JSON.stringify(events));
}
addEventListener('pagehide', flush);
addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

export function record(name, data, look) {
  const e = { s: SESSION_ID, m: MODE, l: look ?? null, t: Date.now(), n: name, d: data };
  events.push(e);
  if (events.length > P().maxEvents * 1.2) events = events.slice(-P().maxEvents);
  if (name === 'run_start') inRun = true;
  if (name === 'run_end') { inRun = false; sendRunEnd(e); }
  if (!inRun && !flushTimer) flushTimer = setTimeout(flush, 600);
}

// ---------- Google Sheet через Apps Script (config.playtest.sheetUrl) ----------
function sendRunEnd(e) {
  const url = P().sheetUrl;
  if (!url) return;
  try {
    // text/plain + no-cors: без предзапроса CORS; ответ не читаем; без сети — тихо
    fetch(url, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ player: PLAYER_ID, session: e.s, mode: e.m, look: e.l, t: e.t, ...e.d }) }).catch(() => {});
  } catch { /* ничего */ }
}

// ---------- сводка ----------
export function summary() {
  const ev = events;
  const bySession = new Map();
  for (const e of ev) {
    const s = bySession.get(e.s) ?? { first: e.t, last: e.t };
    s.first = Math.min(s.first, e.t); s.last = Math.max(s.last, e.t);
    bySession.set(e.s, s);
  }
  const sessionSec = [...bySession.values()].map((s) => Math.round((s.last - s.first) / 1000));
  const ends = ev.filter((e) => e.n === 'run_end');
  const sparks = ev.filter((e) => e.n === 'spark_result' && e.m === 'manual');   // включая упущенные по таймауту (Miss)
  const cnt = (r) => sparks.filter((e) => e.d?.result === r).length;
  const pf = cnt('perfect'), gd = cnt('good'), ms = cnt('miss'), tot = pf + gd + ms;
  const share = (v) => (tot ? +(v / tot).toFixed(3) : null);
  // Брошенный поход: последний run_start без run_end после него
  let open = null;
  for (const e of ev) { if (e.n === 'run_start') open = e; else if (e.n === 'run_end') open = null; }
  const last = ev[ev.length - 1];
  const modes = [...new Set(ev.map((e) => e.m))];
  return {
    player: PLAYER_ID,
    mode: MODE,
    modesSeen: modes,
    look: [...ev].reverse().find((e) => e.l)?.l ?? null,
    runsStarted: ev.filter((e) => e.n === 'run_start').length,
    runsFinished: ends.length,
    wins: ends.filter((e) => e.d?.result === 'win').length,
    runsReachedBoss: ev.filter((e) => e.n === 'boss_reached').length,
    reachedBossAtRuns: ev.filter((e) => e.n === 'boss_reached').map((e) => e.d?.run),
    sparkResults: tot ? { perfect: share(pf), good: share(gd), miss: share(ms), sparks: tot } : null,   // только manual
    sessions: bySession.size,
    sessionSeconds: sessionSec,
    totalSeconds: sessionSec.reduce((a, b) => a + b, 0),
    ultUses: ev.filter((e) => e.n === 'ability_cast' && String(e.d?.ability).startsWith('starfall')).length,
    abandonedAtRun: open ? open.d?.run ?? null : null,
    lastEventAt: last ? new Date(last.t).toISOString() : null,
  };
}

export function statsJson() {
  return JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), summary: summary(), events }, null, 1);
}

// ---------- Copy stats ----------
// Буфер → если недоступен, окно с текстом для ручного копирования
export async function copyStats() {
  const text = statsJson();
  try { await navigator.clipboard.writeText(text); return toast('Stats copied'); } catch { /* запасной путь */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.cssText = 'position:fixed;left:-999px;top:0;';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (ok) return toast('Stats copied');
  } catch { /* дальше окно */ }
  showText(text);
}

const BTN = 'font:12px monospace;color:#f3e6c4;background:rgba(40,34,26,0.85);border:1px solid #7a5b45;border-radius:6px;padding:5px 9px;';

function toast(msg) {
  const d = document.createElement('div');
  d.textContent = msg;
  d.style.cssText = 'position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom) + 60px);transform:translateX(-50%);z-index:30;' + BTN;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 1600);
}

function showText(text) {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;inset:0;z-index:40;background:rgba(40,34,26,0.94);display:flex;flex-direction:column;gap:8px;padding:12px;';
  const ta = document.createElement('textarea');
  ta.value = text; ta.readOnly = true;
  ta.style.cssText = 'flex:1;font:11px monospace;background:#2a251d;color:#f3e6c4;border:1px solid #7a5b45;border-radius:6px;';
  const hint = document.createElement('div');
  hint.textContent = 'Copy this text and send it to the author';
  hint.style.cssText = 'font:13px monospace;color:#e4c16b;';
  const close = document.createElement('button');
  close.textContent = 'Close'; close.style.cssText = BTN + 'align-self:flex-end;';
  close.addEventListener('click', () => box.remove());
  box.append(hint, ta, close);
  document.body.appendChild(box);
  ta.focus(); ta.select();
}

// Маленькая кнопка в углу (экран итогов): DOM поверх канваса, тапы не доходят до игры
let corner = null;
export function showCopyButton(on) {
  if (!on) { corner?.remove(); corner = null; return; }
  if (corner) return;
  corner = document.createElement('button');
  corner.textContent = 'Copy stats';
  corner.style.cssText = 'position:fixed;right:8px;bottom:calc(env(safe-area-inset-bottom) + 8px);z-index:20;opacity:0.7;' + BTN;
  corner.addEventListener('click', (ev) => { ev.stopPropagation(); copyStats(); });
  corner.addEventListener('pointerdown', (ev) => ev.stopPropagation());
  document.body.appendChild(corner);
}

record('session_start', { w: innerWidth, h: innerHeight, touch: 'ontouchstart' in window });

if (new URLSearchParams(location.search).has('debug')) window.playtest = { summary, statsJson, copyStats, MODE };
