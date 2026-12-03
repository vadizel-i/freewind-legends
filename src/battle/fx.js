import { CONFIG } from '../config.js';

// Эффекты на мягких текстурах (textures.js): свечения, искры, кольца, капли, листья, цифры.
// Свечения/искры/снаряды — режим ADD; пыль и листья — обычный. Общий потолок частиц: config.fx.maxParticles.
// Где рисовать (config.layout.zones): площадь — плоский эллипс на полу под группой (высота × areaFlat),
// снаряды — через коридор engageGap, крупное (ульта, метеор, лучи) — из sky. Ничего крупного перед лицами.

const ADD = () => Phaser.BlendModes.ADD;

export function canSpawn(scene) {
  scene.__particles = scene.__particles ?? 0;
  return scene.__particles < CONFIG.fx.maxParticles;
}

// Одноразовая частица-картинка с твином; size — видимый диаметр в px мира.
export function puff(scene, key, x, y, { size = 16, tint = 0xffffff, alpha = 1, depth = 6000, add = true, rotation = 0 } = {}, tween = {}) {
  if (!canSpawn(scene)) return null;
  scene.__particles++;
  const img = scene.add.image(x, y, key).setDepth(depth).setTint(tint).setAlpha(alpha).setRotation(rotation);
  img.setScale(size / img.width);
  if (add) img.setBlendMode(ADD());
  scene.tweens.add({
    ease: 'Quad.Out', ...tween, targets: img,
    onComplete: (...a) => { tween.onComplete?.(...a); img.destroy(); scene.__particles--; },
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
  const img = scene.add.image(x, y, 'fx_ring').setDepth(depth).setTint(tint).setAlpha(alpha).setBlendMode(ADD());
  const k = size / img.width;
  img.setScale(k * 0.25, k * 0.25 * flat);
  scene.tweens.add({
    targets: img, scaleX: k, scaleY: k * flat, alpha: 0, duration: ms, ease: 'Cubic.Out',
    onComplete: () => { img.destroy(); scene.__particles--; },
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
    const img = scene.add.image(x, y, key).setTint(tint).setDepth(depth);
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
      onComplete: () => { img.destroy(); scene.__particles--; },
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
    const img = scene.add.image(x, y, 'fx_leaf').setTint(tints[i % tints.length]).setDepth(depth);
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
      onComplete: () => { img.destroy(); scene.__particles--; },
    });
  }
}

// Цифры урона: крупные, белые с тёмной обводкой, поп; лечение — зелёные.
export function floatNumber(scene, x, y, text, kind = 'dmg') {
  const N = CONFIG.fx.numbers;
  const size = kind === 'big' ? N.bigSize : kind === 'crit' ? N.critSize : kind === 'heal' ? N.healSize : N.dmgSize;
  const color = kind === 'heal' ? N.healColor : N.dmgColor;
  const t = scene.add.text(x + Phaser.Math.Between(-8, 8), y, text, {
    fontFamily: '"Trebuchet MS", Verdana, sans-serif', fontStyle: 'bold', fontSize: `${size}px`, color,
    stroke: N.stroke, strokeThickness: N.strokeW, resolution: 2,
  }).setOrigin(0.5).setDepth(7000).setScale(0.4);
  scene.tweens.add({
    targets: t, scale: 1, duration: N.popMs, ease: 'Back.Out',
    onComplete: () => scene.tweens.add({
      targets: t, y: y - N.rise, alpha: 0, duration: N.riseMs, ease: 'Sine.Out', onComplete: () => t.destroy(),
    }),
  });
  return t;
}
