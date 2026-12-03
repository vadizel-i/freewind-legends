import { CONFIG } from '../config.js';

// Эффекты на мягких текстурах (textures.js): свечения, искры, кольца, капли, листья, цифры.
// Свечения/искры/снаряды — режим ADD; пыль и листья — обычный. Общий потолок частиц: config.fx.maxParticles.
// Где рисовать (config.layout.zones): площадь — плоский эллипс на полу под группой (высота × areaFlat),
// снаряды — через коридор engageGap, крупное (ульта, метеор, лучи) — из sky. Ничего крупного перед лицами.

const ADD = () => Phaser.BlendModes.ADD;

// ---------- Пулы ----------
// Короткоживущие картинки и цифры не создаются заново на каждый тап: берутся из пула сцены и возвращаются в него.
// Пулы живут до shutdown сцены (объекты при этом уничтожаются вместе со сценой).
function poolOf(scene, name) {
  if (!scene.__pools) {
    scene.__pools = {};
    scene.events.once('shutdown', () => { scene.__pools = null; });
  }
  return (scene.__pools[name] ??= []);
}

// Картинка из пула с чистым состоянием (как после scene.add.image)
export function takeImage(scene, key, x = 0, y = 0) {
  const img = poolOf(scene, 'img').pop();
  if (!img) return scene.add.image(x, y, key);
  return img.setTexture(key).setPosition(x, y).setVisible(true).setActive(true).setAlpha(1).setScale(1).setRotation(0)
    .setOrigin(0.5).clearTint().setBlendMode(Phaser.BlendModes.NORMAL);
}

export function giveBack(scene, obj, name = 'img') {
  if (!obj.scene) return;   // уже уничтожен вместе со сценой
  obj.setVisible(false).setActive(false);
  poolOf(scene, name).push(obj);
}

// Текст, запечённый в текстуру один раз (Perfect / Good / Miss и т.п.): потом — только картинка из пула.
// Разрешение 2: картинку рисовать со scale 0.5.
export function bakeText(scene, str, style) {
  const key = `txt_${style.fontSize}_${style.color}_${style.stroke}_${style.strokeThickness}_${str}`;
  if (!scene.textures.exists(key)) {
    const t = scene.make.text({ x: 0, y: 0, text: str, style: { ...style, resolution: 2 } }, false);
    const c = document.createElement('canvas');
    c.width = t.canvas.width; c.height = t.canvas.height;
    c.getContext('2d').drawImage(t.canvas, 0, 0);
    scene.textures.addCanvas(key, c);
    t.destroy();
  }
  return key;
}

// Цифры урона: глифы «0–9 +» для каждого вида запекаются в bitmap-шрифт (×2), дальше BitmapText из пула —
// смена числа без перерисовки канваса и без новой текстуры.
const NUM_CHARS = '0123456789+';
const numStyle = (kind) => {
  const N = CONFIG.fx.numbers;
  const size = kind === 'big' ? N.bigSize : kind === 'crit' ? N.critSize : kind === 'heal' ? N.healSize : N.dmgSize;
  return { size, color: kind === 'heal' ? N.healColor : N.dmgColor };
};
function numberFont(scene, kind) {
  const key = `fx_num_${kind}`;
  if (scene.cache.bitmapFont.exists(key)) return key;
  const N = CONFIG.fx.numbers, R = 2, { size, color } = numStyle(kind);
  const px = size * R, sw = N.strokeW * R, pad = Math.ceil(sw / 2) + 2;
  const font = `bold ${px}px "Trebuchet MS", Verdana, sans-serif`;
  const c = document.createElement('canvas');
  let ctx = c.getContext('2d');
  ctx.font = font;
  const adv = [...NUM_CHARS].map((ch) => ctx.measureText(ch).width);
  const cellH = Math.ceil(px * 1.3) + pad * 2;
  c.width = adv.reduce((a, w) => a + Math.ceil(w) + pad * 2 + 2, 0); c.height = cellH;
  ctx = c.getContext('2d');
  Object.assign(ctx, { font, textBaseline: 'middle', lineJoin: 'round', lineWidth: sw, strokeStyle: N.stroke, fillStyle: color });
  const chars = {};
  let x = 0;
  [...NUM_CHARS].forEach((ch, i) => {
    const w = Math.ceil(adv[i]) + pad * 2;
    ctx.strokeText(ch, x + pad, cellH / 2);
    ctx.fillText(ch, x + pad, cellH / 2);
    chars[ch.charCodeAt(0)] = {
      x, y: 0, width: w, height: cellH, centerX: Math.floor(w / 2), centerY: Math.floor(cellH / 2),
      xOffset: -pad, yOffset: 0, xAdvance: Math.round(adv[i]), data: {}, kerning: {},
      u0: x / c.width, v0: 0, u1: (x + w) / c.width, v1: 1,
    };
    x += w + 2;
  });
  scene.textures.addCanvas(key, c);
  scene.cache.bitmapFont.add(key, { data: { font: key, size: px, lineHeight: cellH, chars }, texture: key, frame: null });
  return key;
}

// Заранее (в create сцены): шрифты цифр, чтобы первый удар не платил за запекание
export function prewarm(scene) {
  for (const k of ['dmg', 'crit', 'heal', 'big']) numberFont(scene, k);
}

export function canSpawn(scene) {
  scene.__particles = scene.__particles ?? 0;
  return scene.__particles < CONFIG.fx.maxParticles;
}

// Одноразовая частица-картинка с твином; size — видимый диаметр в px мира.
export function puff(scene, key, x, y, { size = 16, tint = 0xffffff, alpha = 1, depth = 6000, add = true, rotation = 0 } = {}, tween = {}) {
  if (!canSpawn(scene)) return null;
  scene.__particles++;
  const img = takeImage(scene, key, x, y).setDepth(depth).setTint(tint).setAlpha(alpha).setRotation(rotation);
  img.setScale(size / img.width);
  if (add) img.setBlendMode(ADD());
  scene.tweens.add({
    ease: 'Quad.Out', ...tween, targets: img,
    onComplete: (...a) => { tween.onComplete?.(...a); giveBack(scene, img); scene.__particles--; },
  });
  return img;
}

// Постоянное свечение (например, на навершии): вне потолка, уничтожает вызывающий.
export function glow(scene, x, y, { size = 40, tint = 0xffffff, alpha = 0.8, depth = 6000 } = {}) {
  const img = scene.add.image(x, y, 'fx_glow').setDepth(depth).setTint(tint).setAlpha(alpha).setBlendMode(ADD());
  img.setScale(size / img.width);
  return img;
}

// Расширяющееся кольцо; flat — сплющенное (кольцо на земле).
export function ring(scene, x, y, { size = 120, tint = 0xffffff, alpha = 0.9, ms = 320, depth = 6000, flat = 1 } = {}) {
  if (!canSpawn(scene)) return;
  scene.__particles++;
  const img = takeImage(scene, 'fx_ring', x, y).setDepth(depth).setTint(tint).setAlpha(alpha).setBlendMode(ADD());
  const k = size / img.width;
  img.setScale(k * 0.25, k * 0.25 * flat);
  scene.tweens.add({
    targets: img, scaleX: k, scaleY: k * flat, alpha: 0, duration: ms, ease: 'Cubic.Out',
    onComplete: () => { giveBack(scene, img); scene.__particles--; },
  });
}

// 3–5 звёздочек разлетаются из точки
export function stars(scene, x, y, n, { tint = 0xfff6dc, size = 26, dist = [24, 52], depth = 6100 } = {}) {
  for (let i = 0; i < n; i++) {
    const a = (Math.PI * 2 * i) / n + Math.random() * 0.6;
    const d = Phaser.Math.Between(dist[0], dist[1]);
    puff(scene, 'fx_star', x, y, { size, tint, depth, rotation: Math.random() }, {
      x: x + Math.cos(a) * d, y: y + Math.sin(a) * d, scale: 0.01, alpha: 0, rotation: '+=1.2', duration: Phaser.Math.Between(320, 460),
    });
  }
}

// Брызги: капли по дугам вниз с гравитацией
// key — текстура (камешки: fx_pebble, крутятся spin рад/с), spread — разброс угла от вертикали (рад).
export function splash(scene, x, y, n, { tint = 0x8fd0e8, size = 14, speed = [140, 260], gravity = 900, ms = 520, depth = 6100, add = false, key = 'fx_drop', spread = 1.1, spin = 0 } = {}) {
  for (let i = 0; i < n; i++) {
    if (!canSpawn(scene)) return;
    scene.__particles++;
    const a = -Math.PI / 2 + Phaser.Math.FloatBetween(-spread, spread);
    const v = Phaser.Math.Between(speed[0], speed[1]);
    const vx = Math.cos(a) * v, vy = Math.sin(a) * v;
    const img = takeImage(scene, key, x, y).setTint(tint).setDepth(depth);
    if (add) img.setBlendMode(ADD());
    img.setScale(size / img.width);
    const r0 = Math.random() * Math.PI * 2;
    const T = ms / 1000;
    // Время — параметр; движение — парабола (не линейное)
    scene.tweens.add({
      targets: { t: 0 }, t: 1, duration: ms, ease: 'Linear',
      onUpdate: (tw, o) => {
        const t = o.t * T;
        img.setPosition(x + vx * t, y + vy * t + 0.5 * gravity * t * t)
          .setRotation(spin ? r0 + spin * t : Math.atan2(vy + gravity * t, vx)).setAlpha(1 - o.t * o.t);
      },
      onComplete: () => { giveBack(scene, img); scene.__particles--; },
    });
  }
}

// Всплеск листиков: разлетаются вверх-в-стороны, кувыркаются и опадают (обычный режим, не ADD)
export function leafBurst(scene, x, y, n, { tints = [0x8fae48], size = 14, speed = [90, 180], gravity = 520, ms = 640, depth = 6100 } = {}) {
  for (let i = 0; i < n; i++) {
    if (!canSpawn(scene)) return;
    scene.__particles++;
    const a = -Math.PI / 2 + Phaser.Math.FloatBetween(-1.3, 1.3);
    const v = Phaser.Math.Between(speed[0], speed[1]);
    const vx = Math.cos(a) * v, vy = Math.sin(a) * v;
    const spin = Phaser.Math.FloatBetween(-7, 7);
    const img = takeImage(scene, 'fx_leaf', x, y).setTint(tints[i % tints.length]).setDepth(depth);
    img.setScale(size / img.height).setRotation(Math.random() * Math.PI * 2);
    const r0 = img.rotation, T = ms / 1000;
    scene.tweens.add({
      targets: { t: 0 }, t: 1, duration: ms, ease: 'Linear',
      onUpdate: (tw, o) => {
        const t = o.t * T;
        // Сопротивление воздуха: скорость гаснет, лист покачивается при падении
        const k = 1 - Math.exp(-3 * t);
        img.setPosition(x + (vx / 3) * k + Math.sin(t * 9 + i) * 4, y + (vy / 3) * k + 0.5 * gravity * t * t * 0.6)
          .setRotation(r0 + spin * t).setAlpha(1 - o.t * o.t);
      },
      onComplete: () => { giveBack(scene, img); scene.__particles--; },
    });
  }
}

// Цифры урона: крупные, белые с тёмной обводкой, поп; лечение — зелёные. BitmapText из пула (см. numberFont).
export function floatNumber(scene, x, y, text, kind = 'dmg') {
  const N = CONFIG.fx.numbers;
  const font = numberFont(scene, kind), { size } = numStyle(kind);
  let t = poolOf(scene, 'num').pop();
  if (t) t.setFont(font, size).setText(text).setVisible(true).setActive(true).setAlpha(1);
  else t = scene.add.bitmapText(0, 0, font, text, size).setOrigin(0.5).setDepth(7000);
  t.setPosition(x + Phaser.Math.Between(-8, 8), y).setScale(0.4);
  scene.tweens.add({
    targets: t, scale: 1, duration: N.popMs, ease: 'Back.Out',
    onComplete: () => scene.tweens.add({
      targets: t, y: y - N.rise, alpha: 0, duration: N.riseMs, ease: 'Sine.Out', onComplete: () => giveBack(scene, t, 'num'),
    }),
  });
  return t;
}
