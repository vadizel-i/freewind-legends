import { CONFIG } from '../config.js';
import { duckMusic } from './music.js';

// Звуки (config.sfx, docs/TASK_sfx.md). Файлы assets/sfx/<id>[_N].ogg|mp3, ключ в кэше sfx_<id>[_N].
// play(id, opts): случайный вариант без повтора подряд, разброс высоты ±pitch (кроме noPitch), общая громкость,
// не больше maxSame одинаковых одновременно и не чаще minGapMs; фоновые (low) молчат, если звучит maxTotal. До первого касания (sound.locked) — тишина.
// Звуковой менеджер глобальный (game.sound), поэтому звук не обрывается при перезапуске сцены.

const MUTE_KEY = 'freewind.mute';
let mgr = null;                 // game.sound
const lastAt = new Map();       // id → время последнего старта (performance.now)
const lastVar = new Map();      // id → последний вариант
const playing = new Map();      // id → Set звучащих

const S = () => CONFIG.sfx;
const total = () => { let n = 0; for (const set of playing.values()) n += set.size; return n; };
const fileKey = (id, i) => `sfx_${id}${i ? `_${i}` : ''}`;

export function preloadSfx(scene) {
  for (const [id, def] of Object.entries(S().ids)) {
    const vars = def.n ? Array.from({ length: def.n }, (_, i) => i + 1) : [0];
    for (const i of vars) {
      const name = `assets/sfx/${id}${i ? `_${i}` : ''}`;
      scene.load.audio(fileKey(id, i), [`${name}.ogg`, `${name}.mp3`]);
    }
  }
}

// Вызывается один раз из BootScene.create: менеджер звука и сохранённое состояние «без звука»
export function initSfx(game) {
  mgr = game.sound;
  let muted = false;
  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* нет хранилища */ }
  mgr.mute = muted;
}

export const isMuted = () => !!mgr?.mute;

// Глушит и музыку, и SFX (общий менеджер); состояние в localStorage
export function setMuted(on) {
  if (!mgr) return;
  mgr.mute = on;
  try { localStorage.setItem(MUTE_KEY, on ? '1' : '0'); } catch { /* нет хранилища */ }
}

// opts: volume (множитель), delay (мс), rate (множитель высоты), loop. Возвращает звук или null.
export function play(id, opts = {}) {
  const def = S().ids[id];
  if (!mgr || !def) return null;
  if (opts.delay > 0) {
    const { delay, ...rest } = opts;
    setTimeout(() => play(id, rest), delay);
    return null;
  }
  if (mgr.locked) return null;
  const now = performance.now();
  const set = playing.get(id) ?? new Set();
  playing.set(id, set);
  if (now - (lastAt.get(id) ?? -1e9) < S().minGapMs || set.size >= S().maxSame) return null;
  if (def.low && total() >= S().maxTotal) return null;
  // Вариант: случайный, без повтора прошлого
  let v = 0;
  if (def.n > 1) {
    const prev = lastVar.get(id);
    do v = Phaser.Math.Between(1, def.n); while (v === prev);
  } else if (def.n === 1) v = 1;
  const key = fileKey(id, v);
  if (!mgr.game.cache.audio.exists(key)) return null;
  lastAt.set(id, now);
  lastVar.set(id, v);
  const p = def.noPitch ? 0 : S().pitch;
  const rate = (opts.rate ?? 1) * (1 + Phaser.Math.FloatBetween(-p, p));
  const snd = mgr.add(key, { volume: S().volume * (def.v ?? 1) * (opts.volume ?? 1), rate, loop: !!opts.loop });
  set.add(snd);
  const done = () => { set.delete(snd); if (snd.manager) snd.destroy(); };
  snd.once('complete', done);
  snd.once('stop', done);
  snd.play();
  if (def.duck) duckMusic(snd.duration * 1000);
  return snd;
}

// Плавно погасить звук (зацикленный «смерч»): твин на сцене s, без сцены — сразу стоп
export function fadeOut(snd, s, ms = 300) {
  if (!snd?.manager) return;
  if (!s?.tweens) { snd.stop(); return; }
  s.tweens.add({ targets: snd, volume: 0, duration: ms, ease: 'Sine.In', onComplete: () => snd.manager && snd.stop() });
}

// Тяжёлый шаг юнита: не чаще stepGapMs на юнита, тише (v у step_heavy)
export function step(u) {
  const now = performance.now();
  if (now - (u.sfxStepAt ?? -1e9) < S().stepGapMs) return;
  u.sfxStepAt = now;
  play('step_heavy');
}

export const ids = () => Object.keys(S().ids);
