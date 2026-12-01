// Весь баланс и контент боя. Логика читает только отсюда.
// Метки: [ПРЕДЛОЖЕНИЕ] — значение/решение по умолчанию от Claude, автор может поменять.

export const CONFIG = {
  view: { width: 720, height: 1280 },

  layout: {
    fieldBottom: 1000,     // поле боя: 0..fieldBottom, ниже панель карточек
    panelTop: 1000,
  },

  colors: {
    grass: 0xb1a944, grassAlt: 0xa9a444, grassDark: 0x8b773a,
    shadow: 0x5e563c,
    wood: 0x7a5b45, woodDark: 0x6e5944,
    gold: 0xe4c16b, goldLight: 0xfff1c4,
    heroHp: 0x9cc25a, enemyHp: 0xd9744a, hpBack: 0x5e563c,
    text: '#fff6dc', textStroke: '#5e563c',
  },

  text: {
    wave: 'Wave',
    victory: 'Victory',
    defeat: 'Defeat',
    retry: 'Tap to play again',
    perfect: 'Perfect',
    good: 'Good',
    miss: 'Miss',
  },

  // Отряд слева, порядок = кто ближе к врагу (воин идёт первым).
  party: ['haldor', 'aren', 'naia'],

  heroes: {
    haldor: {
      name: 'Haldor', texture: 'haldor', height: 200, x: 330, y: 610,
      hp: 220, atk: 8, attackMs: 1300, range: 220, ranged: false,
      portrait: { cx: 200, cy: 120, half: 108 },
      // [ПРЕДЛОЖЕНИЕ] удар щитом: урон и отброс передних врагов
      ability: { type: 'bash', icon: 'shield', damage: 26, knockback: 90, radius: 140, cooldownMs: 7000 },
    },
    aren: {
      name: 'Aren', texture: 'aren', height: 180, x: 205, y: 700,
      hp: 130, atk: 10, attackMs: 1100, range: 340, ranged: false,
      portrait: { cx: 152, cy: 136, half: 94 },
      // [ПРЕДЛОЖЕНИЕ] без шмоток у лидера базовое лечение самого раненого (иконка «лист»)
      ability: { type: 'heal', icon: 'leaf', amount: 40, cooldownMs: 6000 },
    },
    naia: {
      name: 'Naia', texture: 'naia', height: 185, x: 105, y: 560,
      hp: 95, atk: 13, attackMs: 1500, range: 9999, ranged: true, projectileColor: 0x8fd0e8,
      portrait: { cx: 186, cy: 116, half: 106 },
      // [ПРЕДЛОЖЕНИЕ] водный всплеск по самой плотной группе
      ability: { type: 'splash', icon: 'water', damage: 22, radius: 150, cooldownMs: 8000 },
    },
  },

  enemies: {
    slime: {
      texture: 'slime', height: 92, hp: 40, atk: 4, attackMs: 1400,
      speed: 60,                 // px/с
      standOff: 105,             // на каком расстоянии от цели останавливается
      tint: null,                // слайм уже бирюзовый и читается на траве; можно задать оттенок
      laneY: [560, 720],         // диапазон линий появления (ноги)
    },
  },

  // Поход 1: 3 волны. spawnGapMs — пауза между появлением врагов внутри волны.
  waves: [
    { spawns: [{ type: 'slime', count: 3 }], spawnGapMs: 800 },
    { spawns: [{ type: 'slime', count: 4 }], spawnGapMs: 650 },
    { spawns: [{ type: 'slime', count: 6 }], spawnGapMs: 500 },
  ],
  wavePauseMs: 1400,
  abilityStartCharge: 0.5,   // карточки стартуют наполовину заряженными
  spawnX: 790,

  sparks: {
    lifeMs: 1400,           // сколько живёт искра
    closeMs: 1000,          // в этот момент кольцо совпадает с ядром
    perfectWindowMs: 110,   // |тап - closeMs| <= окна => Perfect
    goodWindowMs: 280,      // |тап - closeMs| <= окна => Good, иначе Miss
    coreRadius: 30,
    glowRadius: 46,         // видимый размер искры (ядро + ореол)
    ringStartRadius: 96,
    hitScale: 1.5,          // зона касания = 1.5 × glowRadius
    firstDelayMs: 2200,
    spawnEveryMs: 3000,     // ~один момент в 3 секунды
    maxActive: 2,
    minDistance: 190,
    // Только нижняя половина поля, отступы от краёв и от панели.
    zone: { xMin: 90, xMax: 630, yMinFrac: 0.5, yMaxPad: 70 },
    perfect: { damage: 30, heal: 8, score: 3 },
    good: { damage: 14, heal: 0, score: 1 },
    comboStep: 0.25,        // множитель растёт на шаг за каждое попадание подряд
    comboMax: 2,
  },

  fx: {
    hitTint: 0xffe2c4, hitTintMs: 110,
    shakeMs: 90, shakeIntensity: 0.0025,
  },
};
