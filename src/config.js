// Весь баланс и контент боя. Логика читает только отсюда.
// Метки: [ПРЕДЛОЖЕНИЕ] — значение/решение по умолчанию от Claude, автор может поменять.

export const CONFIG = {
  // Ширина логическая фиксированная, высота подстраивается под экран от 16:9 до 20:9.
  view: { width: 720, minAspect: 16 / 9, maxAspect: 20 / 9 },

  // Раскладка по вертикали: доли высоты между safe-area отступами.
  layout: {
    hud: [0.0, 0.10],      // волны, шкала удачи
    scene: [0.10, 0.68],   // диорама: фон + персонажи + искры
    panel: [0.70, 1.0],    // карточки героев + ульта
    sceneDarken: { from: 0.55, alpha: 0.24 },  // затемнение низа сцены (от доли высоты сцены)
    resizeDebounceMs: 150,
  },

  // Нормализация спрайтов: footX/footY — точка опоры (доли текстуры),
  // scale — масштаб текстуры в мире при ряде 1.0, facing — куда смотрит арт (1 вправо, -1 влево).
  sprites: {
    haldor: { footX: 0.486, footY: 0.986, scale: 0.40, facing: 1 },
    aren:   { footX: 0.467, footY: 0.992, scale: 0.36, facing: 1 },
    naia:   { footX: 0.460, footY: 0.992, scale: 0.37, facing: 1 },
    mira:   { footX: 0.454, footY: 0.992, scale: 0.36, facing: 1 },
    slime:  { footX: 0.491, footY: 0.986, scale: 0.185, facing: 1 },
  },

  // Фоны 1536×1024, масштаб по высоте полосы сцены. pathY — верх и низ тропы (доли высоты картинки).
  // focusX — какая точка картинки по ширине стоит в центре экрана (пока фон статичный).
  backgrounds: {
    forest_1: { key: 'bg_forest_1', file: 'assets/bg_forest_1.jpg', pathY: [0.67, 0.82], focusX: 0.5 },
    forest_2: { key: 'bg_forest_2', file: 'assets/bg_forest_2.jpg', pathY: [0.67, 0.82], focusX: 0.5 },
    forest_3: { key: 'bg_forest_3', file: 'assets/bg_forest_3.jpg', pathY: [0.62, 0.80], focusX: 0.5 },
  },
  stage: {
    background: 'forest_1',  // статичный фон боя (смена фонов по волнам — сессия 3, config.run)
    tileMode: 'mirror',      // mirror | blend — для скролла в сессии 3
  },

  // Формация: ряды считаются от pathY активного фона (t: 0 = верх тропы, 1 = низ).
  // Ближний ряд ниже и крупнее, дальний выше, мельче и бледнее. x — доля ширины.
  formation: {
    rows: {
      near: { t: 0.80, scale: 1.0, haze: 0 },
      far:  { t: 0.20, scale: 0.85, haze: 0.16 },
    },
    heroes: {
      haldor: { row: 'near', x: 0.44 },   // воин: ближний ряд, впереди
      aren:   { row: 'near', x: 0.25 },   // лидер: ближний ряд, позади
      naia:   { row: 'far',  x: 0.17 },   // маг: дальний ряд
    },
    // Слоты врагов по порядку появления. Если передний герой выбыл, слоты сдвигаются к новому переднему.
    enemySlots: [
      { row: 'near', x: 0.62 }, { row: 'far', x: 0.67 }, { row: 'near', x: 0.73 },
      { row: 'far', x: 0.79 }, { row: 'near', x: 0.85 }, { row: 'far', x: 0.91 },
    ],
    spawnX: 1.12,
  },

  // HUD: шкала удачи пока показывает очки за искры. [ПРЕДЛОЖЕНИЕ] luckMax — только для отображения.
  hud: { luckMax: 40 },

  colors: {
    grass: 0xb1a944, grassAlt: 0xa9a444, grassDark: 0x8b773a,
    shadow: 0x5e563c,
    wood: 0x7a5b45, woodDark: 0x6e5944,
    gold: 0xe4c16b, goldLight: 0xfff1c4,
    heroHp: 0x9cc25a, enemyHp: 0xd9744a, hpBack: 0x5e563c,
    text: '#fff6dc', textStroke: '#5e563c',
    haze: 0xf3ead0,        // воздушная перспектива дальнего ряда
    hudBand: 0x4a4230,
  },

  text: {
    wave: 'Wave',
    victory: 'Victory',
    defeat: 'Defeat',
    retry: 'Tap to play again',
    perfect: 'Perfect',
    good: 'Good',
    miss: 'Miss',
    ult: 'Ult',
  },

  // Отряд слева, порядок = кто ближе к врагу (воин идёт первым).
  party: ['haldor', 'aren', 'naia'],

  heroes: {
    haldor: {
      name: 'Haldor', texture: 'haldor',
      hp: 220, atk: 8, attackMs: 1300, range: 220, ranged: false,
      portrait: { cx: 200, cy: 120, half: 108 },
      // [ПРЕДЛОЖЕНИЕ] удар щитом: урон и отброс передних врагов
      ability: { type: 'bash', icon: 'shield', damage: 26, knockback: 90, radius: 140, cooldownMs: 7000 },
    },
    aren: {
      name: 'Aren', texture: 'aren',
      hp: 130, atk: 10, attackMs: 1100, range: 340, ranged: false,
      portrait: { cx: 152, cy: 136, half: 94 },
      // [ПРЕДЛОЖЕНИЕ] без шмоток у лидера базовое лечение самого раненого (иконка «лист»)
      ability: { type: 'heal', icon: 'leaf', amount: 40, cooldownMs: 6000 },
    },
    naia: {
      name: 'Naia', texture: 'naia',
      hp: 95, atk: 13, attackMs: 1500, range: 9999, ranged: true, projectileColor: 0x8fd0e8,
      portrait: { cx: 186, cy: 116, half: 106 },
      // [ПРЕДЛОЖЕНИЕ] водный всплеск по самой плотной группе
      ability: { type: 'splash', icon: 'water', damage: 22, radius: 150, cooldownMs: 8000 },
    },
  },

  enemies: {
    slime: {
      texture: 'slime', hp: 40, atk: 4, attackMs: 1400,
      speed: 60,                 // px/с
      tint: null,                // слайм уже бирюзовый и читается на траве; можно задать оттенок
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
    // Внутри полосы сцены, в её нижней половине; отступы от краёв и от низа сцены.
    zone: { xMin: 90, xMax: 630, yMinFrac: 0.5, yMaxPad: 50 },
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
