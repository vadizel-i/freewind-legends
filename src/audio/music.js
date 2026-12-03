import { CONFIG } from '../config.js';

// Музыка: три зацикленных трека (config.music.tracks), плавный переход между ними.
// Состояние живёт в модуле, поэтому трек не обрывается при перезапуске сцены.
// Звук глобальный (scene.sound), твины — на сцене, которая просит смену трека.

let current = null;   // { id, sound }
let wanted = null;    // трек, который попросили, пока аудио заблокировано браузером

export function preloadMusic(scene) {
  for (const t of Object.values(CONFIG.music.tracks)) scene.load.audio(t.key, t.files);
}

// Сменить трек с кроссфейдом. Тот же трек — ничего не делает.
export function playMusic(scene, id) {
  const M = CONFIG.music;
  const t = M.tracks[id];
  if (!t || !scene.cache.audio.exists(t.key)) return;
  musicScene = scene;
  // Тот же трек: только довести громкость (твин мог оборваться вместе с прошлой сценой)
  if (current?.id === id) { fadeTo(scene, current.sound, M.volume * (t.volume ?? 1)); return; }
  // До первого касания браузер не даёт звук — стартуем после разблокировки
  if (scene.sound.locked) {
    const first = wanted === null;
    wanted = id;
    if (first) scene.sound.once('unlocked', () => { const w = wanted; wanted = null; playMusic(scene, w); });
    return;
  }
  if (current) fading.add(current.sound);
  const snd = scene.sound.add(t.key, { loop: true, volume: 0 });
  snd.play();
  current = { id, sound: snd };
  fadeTo(scene, snd, M.volume * (t.volume ?? 1));
  // Все уходящие треки (и недоигравшие затухание прошлой сцены) — в ноль и удалить
  for (const s of fading) {
    fadeTo(scene, s, 0, () => { fading.delete(s); s.stop(); s.destroy(); });
  }
}

// Треки, которые затухают. Твины живут на сцене, поэтому при её перезапуске затухание
// может оборваться — следующий playMusic подхватывает их отсюда.
const fading = new Set();

// Мягкое приглушение музыки (аккорд ульты, сундук, победа): вниз на config.sfx.duck.amount за fadeMs,
// держится holdMs, обратно. Во время кроссфейда трека не трогает громкость.
let musicScene = null;
const duck = { k: 1 };
let duckTween = null;
export function duckMusic(holdMs) {
  const s = musicScene, snd = current?.sound;
  if (!snd || !s?.sys?.isActive()) return;
  const D = CONFIG.sfx.duck, t = CONFIG.music.tracks[current.id];
  const base = CONFIG.music.volume * (t.volume ?? 1);
  const apply = () => { if (current?.sound === snd && !s.tweens.isTweening(snd)) snd.volume = base * duck.k; };
  duckTween?.stop();
  duckTween = s.tweens.add({
    targets: duck, k: 1 - D.amount, duration: D.fadeMs, ease: 'Sine.InOut', onUpdate: apply,
    onComplete: () => {
      duckTween = s.tweens.add({ targets: duck, k: 1, delay: Math.max(0, holdMs - D.fadeMs), duration: D.fadeMs * 2, ease: 'Sine.InOut', onUpdate: apply });
    },
  });
}

function fadeTo(scene, snd, volume, onComplete) {
  scene.tweens.killTweensOf(snd);
  scene.tweens.add({ targets: snd, volume, duration: CONFIG.music.fadeMs, ease: 'Sine.InOut', onComplete });
}
