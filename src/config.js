// Весь баланс и контент боя. Логика читает только отсюда.
// Метки: [ПРЕДЛОЖЕНИЕ] — значение/решение по умолчанию от Claude, автор может поменять.

// [ПРЕДЛОЖЕНИЕ] Фазы героев из pose-арта (Aren, Mira, Naia). Руки в кастах, ульте и победе НЕ поднимаются (решение автора
// 03.12: поднятые руки выглядят плохо) — armFront и armBack = 0 во всех фазах, двигаются только корпус (tr, tx), плащ и подол;
// посох наклоняется кистью (anim.staffCast.backDeg/swingDeg, staffDeg). Чтобы вернуть поднятие рук — задать armFront / armBack
// в нужной фазе (углы от покоя, + вперёд; покой — A-поза, armFront отведена ~40° наружу). Подставляется как
// config.rig.<юнит>.poses (anim.rigPoseOf).
const ARM_POSES = {
  staffCast: {
    windup: { tr: -3, tx: -1, cape: 6, hem: 2 },
    swing:  { tr: 3, tx: 1, cape: -8, hem: -2 },
    recoil: { tr: -2, tx: -1, cape: 6, hem: 2 },
  },
  starfall: { pose: { tr: -4, ty: -2, cape: 12, hem: 3 }, staffDeg: -6 },
  victory: { pose: { tr: -4, cape: 10, hem: 3 }, staffDeg: -8 },
};

export const CONFIG = {
  // Ширина логическая фиксированная, высота подстраивается под экран от 16:9 до 20:9.
  view: { width: 720, minAspect: 16 / 9, maxAspect: 20 / 9 },

  // Раскладка по вертикали: доли высоты между safe-area отступами.
  layout: {
    // HUD больше не отдельная полоса: сцена до верха экрана, плашки HUD рисуются поверх неё (config.hud).
    // hud — только зона плашек для служебных надписей (LAB); числа сцены ниже пересчитаны с полосы 0.70 на 0.80.
    hud: [0.0, 0.10],
    scene: [0.0, 0.80],    // диорама: фон + персонажи + искры
    panel: [0.80, 1.0],    // только LAB; в бою панели нет — карточки лежат на сцене (config.ui.card), сцена до низа экрана
    sceneDarken: { from: 0.606, alpha: 0.24 },  // затемнение низа сцены (от доли высоты сцены)
    // Зоны сцены (доли полосы сцены), см. layout.zoneBand(). sky — магия сверху, ульта, имя босса;
    // floor — пол персонажей (backgrounds.floorY, считается от фона); fore — передняя трава.
    // Правило для эффектов:
    //  - заклинания по площади — плоский эллипс на полу (высота × areaFlat) под группой;
    //  - снаряды летят через коридор formation.enemyGrid.engageGap между героем и врагом;
    //  - крупное (ульта, метеор, лучи) приходит из sky. Ничего крупного не рисовать перед лицами.
    zones: { sky: [0, 0.475], floor: null, fore: [0.93, 1], areaFlat: 0.35 },
    resizeDebounceMs: 150,
  },

  // height — рост героя относительно Haldor (см. formation.heroHeight); scale — запасной вариант без height.
  // Нормализация спрайтов: footX/footY — точка опоры (доли текстуры),
  // scale — масштаб текстуры в мире при ряде 1.0, facing — куда смотрит арт (1 вправо, -1 влево).
  sprites: {
  // bodyTexture — тело без оружия (откат: поставить исходную текстуру и weapon: null).
  // weapon — cutout-слой: grip — точка хвата в пикселях холста героя (туда встаёт pivot),
  // pivot — ось вращения в долях текстуры оружия, tip — навершие в пикселях текстуры оружия
  // (отсюда стартуют снаряды и свечение), angle — градусы (плюс = вперёд), scale — относительно
  // масштаба героя, depth — front | back. follow — запаздывание за телом (пружина) и покачивание.
    haldor: {
      footX: 0.486, footY: 0.986, scale: 0.40, facing: 1, bodyTexture: 'haldor_body', height: 1.0,
      weapon: {
        texture: 'shield', grip: { x: 331, y: 338 }, pivot: { x: 0.514, y: 0.495 }, tip: { x: 73, y: 108 },
        angle: 0, scale: 1, depth: 'front',
        follow: { stiffness: 650, damping: 0.6, maxLagPx: 5, swayDeg: 1.2, swayMs: 2300 },
      },
    },
    // Aren: тело без левой кисти (aren_body.webp, 897×1753) + посох + кулак (aren_hand.webp).
    // Старый aren.png — портрет карточки и откат (bodyTexture: 'aren', без hand, scale 0.36).
    aren: {
      footX: 0.514, footY: 0.993, scale: 0.105, facing: 1, bodyTexture: 'aren_body', height: 0.94,
      // Точка крепления оружия лидера; текстура потом берётся из экипировки (staff_wind и т.д.)
      weapon: {
        texture: 'staff_wood', grip: { x: 163, y: 1157 }, pivot: { x: 0.38, y: 0.373 }, tip: { x: 60, y: 42 },
        // rigid — посох не отходит от руки, только поворачивается вокруг хвата
        angle: -4, scale: 2.13, depth: 'front', rigid: true,
        follow: { stiffness: 600, damping: 0.55, maxLagPx: 0, swayDeg: 2, swayMs: 2000 },
        // Кулак: pivot — центр туннеля хвата в px текстуры кулака (встаёт на ось посоха),
        // scale — px тела на px кулака, follow — доля поворота посоха, которую повторяет кулак,
        // frontCrop — полоса текстуры (px по y), которая рисуется поверх древка (пальцы).
        hand: {
          texture: 'aren_hand', pivot: { x: 573, y: 720 }, scale: 0.25, angle: 0, follow: 0.7,
          frontCrop: { top: 470, bottom: 975 },
        },
      },
    },
    naia: {
      footX: 0.460, footY: 0.992, scale: 0.37, facing: 1, bodyTexture: 'naia_body', height: 0.96,
      weapon: {
        texture: 'naia_staff', grip: { x: 296, y: 273 }, pivot: { x: 0.345, y: 0.477 }, tip: { x: 88, y: 79 },
        angle: 0, scale: 1, depth: 'front',
        follow: { stiffness: 600, damping: 0.55, maxLagPx: 6, swayDeg: 2, swayMs: 2200 },
      },
    },
    // Mira — второй облик лидера (config.leader.look), собрана из частей (config.rig.mira); посох из экипировки
    // в кулаке armFront, как у Aren. Без рига (rig.mira = null) — цельный mira.png без посоха.
    mira: {
      footX: 0.454, footY: 0.992, scale: 0.36, facing: 1, height: 0.94,
      weapon: {
        texture: 'staff_wood', grip: { x: 0, y: 0 }, pivot: { x: 0.38, y: 0.373 }, tip: { x: 60, y: 42 },
        angle: 10, scale: 0.82, depth: 'front', rigid: true, armFollow: 0.3,
        follow: { stiffness: 600, damping: 0.55, maxLagPx: 0, swayDeg: 2, swayMs: 2000 },
      },
    },
    // [ПРЕДЛОЖЕНИЕ] слайм ×1.17 при unitScale 1.35 (было 0.185): иначе 6 слаймов не помещаются без наложений
    // Новый арт 676×512 смотрит влево. Опора — центр нижнего края капли (замер: x 250..377 → 0.464).
    // Высота непрозрачной части 501 px против 500 у старого, значит scale 0.16 даёт прежний рост на экране.
    slime:  { footX: 0.464, footY: 0.988, scale: 0.16, facing: -1 },
    // Новые враги (docs/TASK_art.md п.3): рост height — относительно Haldor, как у героев [ПРЕДЛОЖЕНИЕ].
    // Кабан. Без рига (rig.brute = null) — цельный brute2.png 512×563 (дубина поднята): опора — середина между
    // ступнями (левая 117..217, правая 353..460 → 288 → 0.563), низ ступней y ≈ 552..559 → 0.99.
    // С ригом footX/footY/bodyTexture заменяет rig.brute.sprite. Рост height — как у старого brute.
    brute: { footX: 0.563, footY: 0.99, scale: 0.18, facing: -1, height: 0.92, bodyTexture: 'brute2' },
    // Дух парит (idle hover): опора — под ножками (x 119..288 → 0.41). hand — точка броска, доли текстуры:
    // между лапками (замер в ?lab: левая ≈ 0.11, 0.62, правая ≈ 0.32, 0.67).
    spirit: { footX: 0.41, footY: 0.99, scale: 0.2, facing: -1, height: 0.68, hand: { x: 0.22, y: 0.64 } },
    // Босс — древесный страж (п.4): смотрит на зрителя, не зеркалится (facing -1 у врага = без зеркала).
    // Опора — середина между ступнями (x 95..573 → 0.45). Рост 1.8 Haldor. core — ядро в груди (доли текстуры):
    // отсюда свечение покоя и сгусток атаки (anim.coreAttack).
    guardian: { footX: 0.45, footY: 0.99, scale: 0.3, facing: -1, height: 1.8, core: { x: 0.39, y: 0.51 } },
  },

  // Риг из частей (docs/TASK_anim3.md §0). Ключ — текстура персонажа (def.texture); rig: null (или нет записи) —
  // старый цельный спрайт из sprites.*. Все координаты — px: torso.foot/hip и part.attach — в текстуре торса
  // (начало слева-сверху), part.pivot — в текстуре самой части.
  //   torso: texture, foot — точка опоры (ноги на земле), hip — центр наклона корпуса, depth — слой торса
  //          среди частей (меньше — часть за торсом), shadowWidth — ширина для тени и spacingWidth — для расстановки
  //          отряда (px торса; торс рига уже цельного спрайта, значения взяты с него, чтобы строй не поехал).
  //   sprite: поправки sprites.* для рига (применяются при загрузке, applyRig): footX/footY — доли текстуры
  //          торса (footY > 1 — ноги ниже торса), bodyTexture, weapon.grip/scale (щит в новых координатах).
  //   parts[]: role (legA legB armBack armFront cape wingA wingB armL armR club), texture, pivot, attach,
  //          depth, angle (° в покое, как есть на картинке), scale, mirror (отразить по X), shade (затемнить 0..1),
  //          sign (+1/-1: куда вращается «вперёд», по умолчанию -1 = висит на pivot сверху), inherit (повторять
  //          наклон торса; по умолчанию да, кроме ног), range (° — предел качания от покоя в любой позе, вместе
  //          с пружиной; нет — без предела).
  // Откат Haldor на цельный спрайт: rig.haldor = null.
  rig: {
    haldor: {
      torso: { texture: 'haldor_body2', foot: { x: 116, y: 519 }, hip: { x: 116, y: 380 }, depth: 10, shadowWidth: 405, spacingWidth: 360 },
      // Щит крепится как раньше, но хват в координатах нового торса (было 331,338 в haldor_body.png)
      sprite: { footX: 116 / 234, footY: 519 / 417, bodyTexture: 'haldor_body2', weapon: { grip: { x: 197, y: 319 }, scale: 1 } },
      parts: [
        { role: 'cape',     texture: 'haldor_cape', pivot: { x: 116, y: 13 }, attach: { x: 71, y: 227 },  depth: 0, angle: 16, scale: 0.95 },
        // Задняя рука (haldor_armb2) поверх торса: её наплечник закрывает нарисованный наплечник и обрубок
        // на левом плече торса. Ось — центр наплечника. range — качание не больше ±15° (дальше виден шов).
        { role: 'armBack',  texture: 'haldor_armb2', pivot: { x: 150, y: 115 }, attach: { x: 52, y: 248 }, depth: 11, angle: 0, scale: 0.38, range: 15 },
        { role: 'legA',     texture: 'haldor_lega', pivot: { x: 44, y: 17 },  attach: { x: 90, y: 380 },  depth: 2, angle: 0, scale: 1 },
        { role: 'legB',     texture: 'haldor_legb', pivot: { x: 48, y: 17 },  attach: { x: 141, y: 380 }, depth: 3, angle: 0, scale: 1 },
        // Передняя рука со щитом: hold — центр рукояти в кулаке (щит встаёт хватом сюда); на пике удара
        // щитом подменяется на прямую (alt.straight, anim.shieldBash.straightArm)
        // Передняя рука за торсом (как на haldor.png: наплечник выглядывает из-за шарфа, кулак закрыт щитом)
        { role: 'armFront', texture: 'haldor_armf', pivot: { x: 150, y: 115 }, attach: { x: 222, y: 248 }, depth: 9, angle: 40, scale: 0.28,
          hold: { x: 415, y: 338 },
          alt: { straight: { texture: 'haldor_armf_straight', pivot: { x: 112, y: 120 }, hold: { x: 520, y: 185 }, angle: 35 } } },
      ],
      // [ПРЕДЛОЖЕНИЕ] Победа: щит вверх-вперёд лицом к зрителю, как трофей (armFront — от покоя 40°, подобрано в ?lab:
      // 100 — щит низковат, 140 — закрывает лицо), корпус чуть назад, свободная рука в пределах range. staffDeg — наклон щита.
      poses: { victory: { pose: { tr: -6, armFront: 120, armBack: -25, cape: 10, hem: 3 }, staffDeg: -20 } },
    },
    // Aren, Mira, Naia (arт 03.12, tools/cut_hero.py): все части одного масштаба (Aren 0.44, Mira 0.445, Naia 0.48 от
    // art_in/<имя>_pose.png), scale = 1. Торс — <имя>_noarms до нижнего края подола; руки и ноги из pose, верх продлён
    // на ~18% (под торсом нет щели при повороте). Точки замерены на pose: pivot — плечо/бедро, attach — та же точка в торсе,
    // hold — середина кулака (посох), grip — строки кулака поверх древка (пальцы от верхнего края дырки).
    // armFront — левая на экране рука с кулаком (ближняя к зрителю, держит посох), armBack — правая, открытая; покой —
    // A-поза как на pose (рука отведена от тела), ref — pose того же роста для ?lab «референс».
    // Рост на экране и строй прежние: spacingWidth/shadowWidth пересчитаны со старого торса на рост нового.
    // gear — шмотки лидера (у Mira те же слоты, SPEC §15). poses — свои фазы анимаций вместо общих anim.*.rig
    // (у новой руки покой на ~40° от вертикали, общие числа под руку вдоль тела не подходят, см. ARM_POSES).
    aren: {
      torso: { texture: 'aren3_torso', foot: { x: 151.8, y: 654.7 }, hip: { x: 151.8, y: 435.3 }, depth: 10, shadowWidth: 338, spacingWidth: 314 },
      ref: { texture: 'aren_pose', foot: { x: 0.508, y: 0.9766 } },
      // weapon.armFollow — посох повторяет только долю поворота руки (кисть держит его почти прямо в замахе)
      sprite: { footX: 151.8 / 276, footY: 654.7 / 468, bodyTexture: 'aren3_torso', weapon: { hand: null, scale: 0.8, angle: 4, armFollow: 0.3 } },
      parts: [
        { role: 'armBack',  texture: 'aren3_armb', pivot: { x: 27, y: 24.5 },    attach: { x: 223.3, y: 294.2 }, depth: 9, angle: 0, scale: 1 },
        { role: 'legA',     texture: 'aren3_legr', pivot: { x: 45.1, y: 54.6 }, attach: { x: 200.9, y: 450.6 }, depth: 2, angle: 0, scale: 1, shade: 0.14 },
        { role: 'legB',     texture: 'aren3_legl', pivot: { x: 50.4, y: 28.2 }, attach: { x: 93.5, y: 450.6 },  depth: 3, angle: 0, scale: 1 },
        { role: 'armFront', texture: 'aren3_armf', pivot: { x: 104.4, y: 23.7 }, attach: { x: 74, y: 293.9 }, depth: 8, angle: 0, scale: 1,
          hold: { x: 24.6, y: 139.5 }, grip: { top: 115 },
          // bare — рука без посоха (лидер без оружия): подменяется в Unit.equipWeapon(null); висит чуть наружу, ось — плечо
          alt: { bare: { texture: 'aren3_armf_bare_v3', pivot: { x: 34.5, y: 22 }, angle: 30, scale: 1, front: true } } },
      ],
      poses: {
        ...ARM_POSES,
        // Свой удар: ноги разворачиваются меньше общего (legA/legB 22 вытаскивали верх ноги из-под подола, SPEC-задача punch п.2)
        punch: {
          windup: { tr: -9, tx: -3, legA: -5, legB: 6, armFront: -40, armBack: 10, cape: 10, hem: 2 },
          thrust: { tr: 12, tx: 4, legA: -13, legB: 12, armFront: 108, armBack: -14, cape: -28, hem: -3 },
          follow: { tr: 15, tx: 5, legA: -15, legB: 14, armFront: 112, armBack: -16, cape: -32, hem: -4 },
          back:   { tr: -2, legA: -3, legB: 3, armFront: 10, armBack: 0, cape: 10 },
        },
      },
      gear: {
        costume: {
          cloak:  { texture: 'cape_cloak2', pivot: { x: 266, y: 4 }, attach: { x: 148, y: 262 }, depth: 0, angle: 0, scale: 0.78, range: 8 },
          mantle: { texture: 'cape_mantle2', pivot: { x: 231, y: 4 }, attach: { x: 148, y: 262 }, depth: 0, angle: 0, scale: 0.68, range: 8 },
        },
        necklace: { texture: 'necklace_worn', pivot: { x: 165, y: 40 }, attach: { x: 163, y: 240 }, depth: 10.5, angle: 0, scale: 0.3 },
      },
    },
    // Naia: длинные волосы слева лежат за рукой — часть braid (под рукой, под торсом, держится за торс). Мантия до подола
    // нарисована на торсе; нижняя часть — часть hem из той же текстуры (строки ниже crop.top), торс обрезан чуть ниже среза
    // (crop.bottom — нахлёст прячет шов); подол качается вокруг середины среза. Сапоги (naia3_leg?) выглядывают из-под
    // подола: ось далеко над ступнёй (pivot.y < 0), шаг короче (walk). Посох naia_staff2 — в кулаке armFront.
    // Рост торса 657 px; строй и тень — со старого naia_body (292 и 394 px при росте 502 px).
    naia: {
      torso: { texture: 'naia3_torso', foot: { x: 196.3, y: 660.5 }, hip: { x: 196.3, y: 439.7 }, depth: 10, shadowWidth: 516, spacingWidth: 383,
        crop: { bottom: 499 } },
      ref: { texture: 'naia_pose', foot: { x: 0.467, y: 0.944 } },
      sprite: { footX: 196.3 / 344, footY: 660.5 / 620, bodyTexture: 'naia3_torso',
        weapon: { texture: 'naia_staff2', pivot: { x: 0.35, y: 0.486 }, tip: { x: 75, y: 90 }, scale: 0.8, angle: 4, rigid: true, armFollow: 0.3 } },
      walk: { legDeg: 11, lift: 4, legLenPx: 30, bob: 2, armDeg: 10 },
      parts: [
        { role: 'braid',    texture: 'naia3_braid', pivot: { x: 82.7, y: 2.4 }, attach: { x: 55.4, y: 247.7 }, depth: 7, angle: 0, scale: 1 },
        { role: 'armBack',  texture: 'naia3_armb', pivot: { x: 27, y: 26.3 },    attach: { x: 261.7, y: 309.5 }, depth: 9, angle: 0, scale: 1 },
        { role: 'legA',     texture: 'naia3_legr', pivot: { x: 40.6, y: -39.8 }, attach: { x: 259.4, y: 540.5 }, depth: 2, angle: 0, scale: 1, shade: 0.14 },
        { role: 'legB',     texture: 'naia3_legl', pivot: { x: 36.7, y: -41.3 }, attach: { x: 127.4, y: 536.6 }, depth: 3, angle: 0, scale: 1 },
        { role: 'hem',      texture: 'naia3_torso', pivot: { x: 200, y: 483 }, attach: { x: 200, y: 483 }, depth: 9.5, angle: 0, scale: 1,
          crop: { top: 483 } },
        { role: 'armFront', texture: 'naia3_armf', pivot: { x: 107.5, y: 29.5 }, attach: { x: 140.2, y: 309.3 }, depth: 8, angle: 0, scale: 1,
          hold: { x: 32.6, y: 126.2 }, grip: { top: 100 } },
      ],
      poses: ARM_POSES,
    },
    // Mira: те же роли и слоты шмоток, что у Aren (SPEC §15), числа — по mira_pose. Рост торса 661 px.
    // Коса слева (braid) — часть под рукой: на pose рука закрывает её.
    mira: {
      torso: { texture: 'mira3_torso', foot: { x: 171.3, y: 663.9 }, hip: { x: 171.3, y: 441.8 }, depth: 10, shadowWidth: 343, spacingWidth: 318 },
      ref: { texture: 'mira_pose', foot: { x: 0.5088, y: 0.9766 } },
      sprite: { footX: 171.3 / 304, footY: 663.9 / 505, bodyTexture: 'mira3_torso', weapon: { scale: 0.72, angle: 4, armFollow: 0.3 } },
      parts: [
        { role: 'braid',    texture: 'mira3_braid', pivot: { x: 23.4, y: 2.2 }, attach: { x: 63, y: 303.5 }, depth: 7, angle: 0, scale: 1 },
        { role: 'armBack',  texture: 'mira3_armb', pivot: { x: 27.4, y: 27.7 }, attach: { x: 245.9, y: 307.6 }, depth: 9, angle: 0, scale: 1 },
        { role: 'legA',     texture: 'mira3_legr', pivot: { x: 49.8, y: 55 }, attach: { x: 216.3, y: 464.8 }, depth: 2, angle: 0, scale: 1, shade: 0.12 },
        { role: 'legB',     texture: 'mira3_legl', pivot: { x: 51.8, y: 57.7 }, attach: { x: 111.5, y: 464.8 }, depth: 3, angle: 0, scale: 1 },
        { role: 'armFront', texture: 'mira3_armf', pivot: { x: 108.9, y: 26.8 }, attach: { x: 95.1, y: 306.3 }, depth: 8, angle: 0, scale: 1,
          hold: { x: 26.3, y: 133.9 }, grip: { top: 116 },
          alt: { bare: { texture: 'mira3_armf_bare_v3', pivot: { x: 34.5, y: 20 }, angle: 30, scale: 1, front: true } } },
      ],
      poses: ARM_POSES,
      gear: {
        costume: {
          cloak:  { texture: 'cape_cloak2', pivot: { x: 266, y: 4 }, attach: { x: 170.5, y: 275 }, depth: 0, angle: 0, scale: 0.78, range: 8 },
          mantle: { texture: 'cape_mantle2', pivot: { x: 231, y: 4 }, attach: { x: 170.5, y: 275 }, depth: 0, angle: 0, scale: 0.68, range: 8 },
        },
        necklace: { texture: 'necklace_worn', pivot: { x: 165, y: 40 }, attach: { x: 183, y: 240 }, depth: 10.5, angle: 0, scale: 0.3 },
      },
    },
    // Кабан (арт 03.12, tools/cut_hero.py brute, S = 0.45 от art_in/brute_pose.png, scale = 1). Торс — brute_noarms до
    // низа лиственного пояса; руки и ноги из pose. armFront — левая на экране рука с дубиной (дубина нарисована в кулаке,
    // часть brute3_club), armBack — правая с кулаком; обе под торсом, верх продлён под гриву. legA — правая нога (темнее).
    // Рост и строй как у цельного brute2: spacingWidth/shadowWidth = ширины brute2 (508/512 px) × рост торса / рост brute2
    // (532 / 555). stomp — шаги рига (anim.stomp.rig, поверх), idle — качание рук в покое sway. [ПРЕДЛОЖЕНИЕ] все числа.
    brute: {
      torso: { texture: 'brute3_torso', foot: { x: 148.7, y: 533.2 }, hip: { x: 148.7, y: 380 }, depth: 10, shadowWidth: 490, spacingWidth: 487 },
      ref: { texture: 'brute_pose', foot: { x: 0.5195, y: 0.9601 } },
      sprite: { footX: 148.7 / 336, footY: 533.2 / 447, bodyTexture: 'brute3_torso' },
      parts: [
        { role: 'armBack',  texture: 'brute3_armb', pivot: { x: 59.6, y: 38.8 },  attach: { x: 295.8, y: 235.9 }, depth: 9, angle: 0, scale: 1 },
        { role: 'legA',     texture: 'brute3_legr', pivot: { x: 52, y: 48.3 },    attach: { x: 219.8, y: 389.4 }, depth: 2, angle: 0, scale: 1, shade: 0.12 },
        { role: 'legB',     texture: 'brute3_legl', pivot: { x: 61.9, y: 47.4 },  attach: { x: 76.3, y: 389.4 },  depth: 3, angle: 0, scale: 1 },
        { role: 'armFront', texture: 'brute3_club', pivot: { x: 154.6, y: 63.5 }, attach: { x: 17.8, y: 234.5 }, depth: 8, angle: 0, scale: 1 },
      ],
      idle: { swayArmDeg: 2.5, swayArmLag: 0.7 },
      stomp: { legDeg: 13, legLift: 9, plantBack: 0.35, armDeg: 9 },
    },
    // Страж (арт 03.12, tools/cut_hero.py guardian, S = 0.45 от art_in/guardian_pose.png, scale = 1). Лицом к камере.
    // Торс — noarms до низа лиственной юбки (с ядром и наплечниками), руки и ноги из pose, под торсом. Роли: armFront —
    // левая на экране рука (guardian3_arml), armBack — правая (guardian3_armr): + = вперёд по взгляду (влево на экране),
    // поэтому наружу левая идёт на +, правая на −. legA — правая нога (темнее), legB — левая. Плечо — под наплечником.
    // Рост: sprites.guardian.height 1.8 считается от макушки торса до опоры (как у цельного guardian); spacingWidth /
    // shadowWidth — ширины цельного стража (730 / 741) × рост торса / рост цельного (541 / 757). Ядро — доли текстуры торса.
    // [ПРЕДЛОЖЕНИЕ] все числа поз.
    guardian: {
      torso: { texture: 'guardian3_torso', foot: { x: 210.2, y: 542.7 }, hip: { x: 210.2, y: 389 }, depth: 10, shadowWidth: 530, spacingWidth: 522 },
      ref: { texture: 'guardian_pose', foot: { x: 0.4801, y: 0.9658 } },
      sprite: { footX: 210.2 / 430, footY: 542.7 / 451, bodyTexture: 'guardian3_torso', core: { x: 0.4217, y: 0.6144 } },
      parts: [
        { role: 'armBack',  texture: 'guardian3_armr', pivot: { x: 62.6, y: 67.5 }, attach: { x: 382.5, y: 240.8 }, depth: 9, angle: 0, scale: 1 },
        { role: 'legA',     texture: 'guardian3_legr', pivot: { x: 60.8, y: 31.8 }, attach: { x: 270, y: 389.1 },    depth: 2, angle: 0, scale: 1, shade: 0.12 },
        { role: 'legB',     texture: 'guardian3_legl', pivot: { x: 96.3, y: 20.1 }, attach: { x: 138.6, y: 389.1 }, depth: 3, angle: 0, scale: 1 },
        { role: 'armFront', texture: 'guardian3_arml', pivot: { x: 84.6, y: 72 },   attach: { x: 51.8, y: 240.8 },  depth: 8, angle: 0, scale: 1 },
      ],
      idle: { armDeg: -1.8, armFrontDeg: 1.8 },
      stomp: { legDeg: 9, legLift: 6, plantBack: 0.35, armDeg: 6 },
      // Попадание по стражу: корпус чуть назад, руки отдачей (обе разлетаются наружу, потом пружина возвращает)
      poses: { hit: { tr: -4, tx: -2, armFront: 16, armBack: -16 } },
    },
  },

  // Фоны 1536×1024, масштаб по высоте полосы сцены. pathY — верх и низ тропы (доли высоты картинки).
  // focusX — какая точка картинки по ширине стоит в центре экрана (пока фон статичный).
  // floorY — пол для персонажей (тропа + трава вокруг), от него считаются глубины формации; нет — берётся pathY.
  backgrounds: {
    // Тропа замерена на новых фонах: 0.672–0.812 у всех трёх.
    forest_1: { key: 'bg_forest_1', file: 'assets/bg_forest_1.jpg', pathY: [0.67, 0.81], floorY: [0.635, 0.895], focusX: 0.5 },
    forest_2: { key: 'bg_forest_2', file: 'assets/bg_forest_2.jpg', pathY: [0.67, 0.81], floorY: [0.635, 0.895], focusX: 0.5 },
    forest_3: { key: 'bg_forest_3', file: 'assets/bg_forest_3.jpg', pathY: [0.67, 0.81], floorY: [0.635, 0.895], focusX: 0.5, static: true },
  },
  stage: {
    background: 'forest_1',  // фон в начале боя (дальше по config.run)
    // Повтор фона при скролле: mirror — каждая вторая копия зеркальная;
    // blend — копии внахлёст, мягкая маска на стыке seamFrac ширины.
    tileMode: 'mirror',
    seamFrac: 0.1,
    // Приближение фона с привязкой к центру пола (floorY): верх кроны и низ травы уходят под HUD и панель.
    // anchorAt — на какой доле полосы сцены стоит центр пола. Если фон заметно мылится на телефоне — zoom 1.35.
    zoom: 1.2425,
    anchorAt: 0.72875,
    changeMs: 1000,          // новый фон проявляется поверх старого (0.8–1.2 с)

    // Живые эффекты на слое фона (src/battle/Ambient.js) [ПРЕДЛОЖЕНИЕ]. Координаты — доли текстуры 1536×1024
    // (at: [u, v]); size/r/w/h — доли высоты текстуры; все эффекты в зоне неба/дальнего плана (v < 0.62).
    // enabled — глобальный флаг, у фона тоже можно enabled: false.
    ambient: {
      enabled: true,
      forest_1: {
        // дым из трубы: клубы поднимаются на rise (доли высоты), сносятся вправо на drift (доли ширины), alpha ≤ 0.35
        // дым продолжает нарисованную струйку (она заканчивается у v≈0.39): клубы стартуют на ней и уходят вверх
        smoke: { count: 5, at: [0.503, 0.425], lifeS: 7, rise: 0.09, drift: 0.03, wobble: 0.006, size: [0.014, 0.05], alpha: 0.35, color: 0xf6eedd },
        pulses: [
          { at: [0.475, 0.485], r: 0.022, color: 0xffc46a, alpha: [0.1, 0.3], periodS: 3.2, flicker: 0.25 }, // окно домика
          // нарисованные бабочки: только слабое дыхание свечения поверх (у каждой своя фаза)
          { at: [0.23, 0.554], r: 0.022, color: 0xffe2a0, alpha: [0.1, 0.3], periodS: 2.6 },
          { at: [0.855, 0.43], r: 0.022, color: 0xffe2a0, alpha: [0.1, 0.3], periodS: 3.1 },
          { at: [0.90, 0.53], r: 0.02, color: 0xffe2a0, alpha: [0.1, 0.3], periodS: 2.9 },
        ],
      },
      forest_2: {
        fireflies: { count: 10, y: [0.30, 0.60], driftU: 0.03, driftV: 0.025, twinkle: 1.1, size: 0.03, alpha: 0.85, color: 0xffd98a },
        // пульсация светящихся мест: фонарь, окно в дереве, грибы
        pulses: [
          { at: [0.19, 0.43], r: 0.05, color: 0xffc870, alpha: [0.12, 0.3], periodS: 4.5 },
          { at: [0.72, 0.44], r: 0.04, color: 0xffc870, alpha: [0.12, 0.3], periodS: 5.2 },
          { at: [0.61, 0.50], r: 0.035, color: 0xffb870, alpha: [0.1, 0.26], periodS: 3.8 },
          { at: [0.83, 0.47], r: 0.035, color: 0xffb870, alpha: [0.1, 0.26], periodS: 4.2 },
          { at: [0.76, 0.32], r: 0.03, color: 0xffb870, alpha: [0.1, 0.26], periodS: 3.4 },
        ],
      },
      forest_3: {
        pollen: { count: 6, x: [0.2, 0.8], y: [0.25, 0.58], lifeS: 14, size: 0.018, alpha: 0.6, color: 0xfff0b8 },
        // знамя: нарисованное полотно не гнём, по нему ходит мягкий тёплый отблеск
        sway: { at: [0.885, 0.40], w: 0.05, h: 0.12, amp: 0.004, periodS: 4, alpha: 0.12, color: 0xffd890 },
      },
    },
  },

  // Музыка (src/audio/music.js): треки зациклены, смена — кроссфейд fadeMs. files — ogg первым
  // (бесшовный цикл), mp3 — для браузеров без ogg (старый iOS Safari). volume трека — множитель к общему.
  // [ПРЕДЛОЖЕНИЕ] camp играет и на экране победы/поражения, пока нет сцены лагеря.
  music: {
    volume: 0.5,
    fadeMs: 1200,
    tracks: {
      camp:   { key: 'music_camp',   files: ['assets/music/music_camp.ogg', 'assets/music/music_camp.mp3'] },
      battle: { key: 'music_battle', files: ['assets/music/music_battle.ogg', 'assets/music/music_battle.mp3'] },
      boss:   { key: 'music_boss',   files: ['assets/music/music_boss.ogg', 'assets/music/music_boss.mp3'] },
    },
  },

  // Звуки (src/audio/sfx.js, docs/TASK_sfx.md): assets/sfx/<id>[_N].ogg|mp3. volume — общая (≈0.7 от музыки),
  // у id: n — число вариантов (_1.._n, случайный без повтора подряд), v — множитель громкости, noPitch — без
  // разброса высоты (pitch ±pitch), duck — приглушить музыку на duck.amount на время звука.
  // maxSame — сколько одинаковых id звучат одновременно, minGapMs — минимальный интервал одного id.
  // [ПРЕДЛОЖЕНИЕ] cast_magic — только скиллы посохом (сгусток Naia, залп и смерч Aren), на выбросе; обычный каст — staff_swing.
  // v частых звуков (удары, касты, слаймы, шаги, искры удачи) снижены на 25–35% (03.12, по слуху автора).
  // low — фоновые звуки: не играют, если всего звучит maxTotal и больше (каша в волне).
  sfx: {
    volume: 0.35,
    pitch: 0.04,
    maxSame: 3,
    maxTotal: 10,
    minGapMs: 40,
    stepGapMs: 250,              // step_heavy — не чаще раза в stepGapMs на юнита
    duck: { amount: 0.3, fadeMs: 200 },
    ids: {
      ui_click: { n: 3, noPitch: true }, ui_confirm: { noPitch: true }, ui_back: { noPitch: true }, ui_deny: { noPitch: true },
      card_tap: { n: 3 }, card_ready: { noPitch: true, v: 0.6 },
      spark_perfect: {}, spark_good: {}, spark_miss: { v: 0.8 },
      luck_twinkle: { n: 3, v: 0.5, low: true }, combo_up: { noPitch: true },
      hit_light: { n: 3, v: 0.55, low: true }, hit_heavy: { n: 2, v: 0.85 }, brute_grunt: { v: 0.8 },
      shield_bash: { n: 2, v: 0.65 }, shield_wave: {},
      step_heavy: { n: 2, v: 0.35, low: true },
      staff_swing: { n: 3, v: 0.55 }, cast_magic: { v: 0.7 },
      leaf: { n: 3, v: 0.45, low: true }, tornado: { v: 0.9 }, heal: {},
      spirit_cast: { v: 0.7 }, seed_hit: { v: 0.6 },
      water_orb: { n: 2 }, splash: { n: 2 },
      slime_jump: { n: 3, v: 0.3, low: true }, slime_hit: { n: 2, v: 0.55, low: true }, slime_die: { v: 0.7 }, enemy_poof: { n: 2, v: 0.75 },
      boss_entry: { noPitch: true }, boss_charge: {}, boss_beam: {},
      ult_charge: { noPitch: true }, star: { n: 3, v: 0.7 }, starfall_chord: { noPitch: true, duck: true },
      wave_start: { noPitch: true }, hero_join: { noPitch: true }, hero_ko: {},
      victory: { noPitch: true, duck: true }, defeat: { noPitch: true, duck: true },
      chest_drop: {}, chest_shake: { n: 3 }, chest_open: { noPitch: true, duck: true }, item_reveal: { noPitch: true },
      coins: {}, level_up: { noPitch: true }, equip: {},
    },
    // Мокрый враг (скилл Naia): тихий всплеск в момент, когда враг намок
    wetVolume: 0.45,
  },

  // Ход похода: марш между волнами, босс. Какой фон на каких волнах и какая музыка — config.routes (по типу похода).
  run: {
    marchMs: 2600,           // 2–3 с
    marchDistance: 900,      // px мира, на сколько уезжает основной слой
    sparksDuringMarch: false,
    bgChangeAt: 0.3,         // доля марша, когда начинается смена фона
    bossPauseMs: 500,        // пауза после смены фона перед приземлением босса
  },

  // Слои параллакса и атмосфера (всё кодом).
  parallax: {
    far: 0.3, main: 1.0, front: 1.6,
    fog: { count: 6, alpha: 0.07, yFrac: [0.344, 0.65], scale: [2.2, 3.6], driftPxS: 6 },
    rays: { count: 3, alpha: 0.06, pulseMs: 5200, angleDeg: 24, lengthFrac: 0.656 },
    frontBushes: { heightFrac: 0.131, alpha: 0.9, color: 0x3d3a22, offsetFrac: 0.031 },
    pollen: { count: 20, color: 0xfff1c4, alpha: [0.25, 0.85], radius: [1.6, 3.2], driftPxS: 10, twinkleMs: 2200 },
    vignette: { alpha: 0.28 },
    leaves: { perSecond: 7, colors: [0x8fae48, 0xb1a944, 0xc9a04e], flightMs: [1300, 1900] },
  },

  // Формация: у каждого своя глубина t на полосе пола floorY (0 — дальний край, 1 — ближний).
  // Масштаб и дымка плавно от глубины; t зажимается в [min, max], чтобы ноги и тень были на земле.
  formation: {
    unitScale: 1.35,   // масштаб врагов (и героев без sprites.height)
    // Рост героя с sprites.height = heroHeight × высота полосы сцены × height (на глубине 1).
    // Масштаб тела считается из высоты непрозрачной части текстуры; оружие масштабируется вместе с телом.
    heroHeight: 0.21875,
    depth: { min: 0.12, max: 0.92, farScale: 0.85, nearScale: 1.0, farHaze: 0.16, nearHaze: 0 },
    // Отряд «ромбом»: воин впереди по x и держит линию (середина пола), лидер ближе всех к камере
    // (его шмотки видны лучше всего), маг сзади и выше. Порядок по x: Haldor, Aren, Naia.
    // x первого — frontX (доля ширины); каждый следующий левее на (полуширина пред. + полуширина след.) × overlap
    // (по непрозрачной части тела, без оружия). Средний выдвинут вперёд на arc (px). jitter — фикс. сдвиг (px).
    frontX: 0.36,
    overlap: 0.62,   // больше — Aren и Naia дальше влево
    arc: 12,
    heroes: {
      haldor: { depth: 0.60, jitter: 2 },
      aren:   { depth: 0.92, jitter: -3 },
      naia:   { depth: 0.20, jitter: 4 },
    },
    // Враги сеткой по дорожкам (formation.enemyGrid). lanes — глубины дорожек = глубины героев
    // (враг стоит напротив героя), порядок заполнения: середина → ближняя → дальняя.
    // Слот i: дорожка lanes[i % L], колонка floor(i / L); шаг колонки = ширина врага × colGap
    // (сжимается до правого края, edgeMargin). Ближняя и дальняя сдвинуты на stagger × полуширины.
    // Передний враг дорожки не ближе engageGap (px) к правому краю героя этой дорожки — коридор
    // для снарядов и магии. maxOnField (по умолчанию дорожки × 3): лишние ждут за краем (spawnX).
    enemyFrontX: 0.64,
    enemyGrid: { lanes: [0.60, 0.92, 0.20], colGap: 0.9, stagger: 0.18, engageGap: 70 },
    // [ПРЕДЛОЖЕНИЕ] было 8, стало 20: страж шире справа от точки опоры, при 8 его правый край был на 730 из 720.
    edgeMargin: 20,    // враг не выходит за правый край экрана (px)
    spawnX: 1.12,
  },

  // Ближний бой. Милишник (есть def.melee) сам выбирает цель, идёт к ней и держит контакт: после удара
  // остаётся на месте, в строй/слот не возвращается. Дальники (без melee) стоят и бьют в пределах range.
  // reach — зазор между краями силуэтов (тело + оружие), с которого бьёт; tolerance — запас, чтобы не дёргаться;
  // queueGap — враги одной дорожки встают друг за другом с таким зазором (px).
  // Враги: aggro — кого выбирают целью: front — переднего героя (танка), nearest — ближайшего.
  // Цель держится, пока жива. Сетка formation.enemyGrid даёт милишнику только дорожку (глубину).
  melee: { tolerance: 12, queueGap: 4 },

  // Карточки боя v2 (src/ui/HeroCard.js, макеты docs/battle_cards_concept.png, card_states_concept.png):
  // портрет героя на фоне light → mid семьи, плашка имени снизу, значок способности справа снизу. Лежат прямо на сцене.
  // w, h — размер (логические px), gap — между карточками, bottom — отступ от низа (плюс safe-area); ряд сжимается, если не влезает.
  // face — ширина лица в долях ширины карточки, faceY — центр лица в долях высоты портрета.
  ui: {
    card: {
      w: 154, h: 200, gap: 12, bottom: 34, margin: 20, r: 16, frame: 5, bake: 1.5,
      face: 1.0, faceY: 0.42,
      plate: { h: 42, font: 24, padX: 12 },
      badge: 0.15,            // радиус значка в долях ширины
      dim: 0.4,               // затемнение перезарядки; светлая линия на границе
      ready: { font: 22, glow: 0.6 },
      ko: { font: 46, dim: 0.65 },
      dots: { r: 10, gap: 28 },
      shade: { h: 420, alpha: 0.75 },   // тень ink снизу экрана под карточками
    },
  },

  // HUD: шкала удачи пока показывает очки за искры. [ПРЕДЛОЖЕНИЕ] luckMax — только для отображения.
  hud: {
    luckMax: 40,
    // Плашки поверх сцены: отступ сверху safe-area + topPad; под ними мягкий градиент ink (alpha → 0 на height px)
    topPad: 26,
    topShade: { alpha: 0.55, height: 230 },
    bannerAt: 0.265,   // надпись волны/босса по центру: доля полосы сцены
    showUlt: true,     // 4-я карточка — ульта лидера (config.ult)
    // Полоски HP: тонкие, видны только после урона, потом плавно гаснут
    hpBar: { height: 6, heroW: 86, enemyW: 64, showMs: 1500, fadeMs: 500, offsetY: 14 },
    // Слева: плашка «тропа похода» (src/ui/Hud.js). Верхняя строка — локация и Wave N/M (bold font, обводка
    // ink stroke), нижняя — узлы волн на пунктирной тропе (точки через dotGap), пройденное — сплошной мёд.
    // Узлы: пройденный r, текущий rCur с ореолом мёда (пульс pulseMs при начале волны), будущий r. В конце —
    // значок босса bossSize (если в config.run есть сегмент босса). На марше текущий узел переезжает к следующему.
    trail: {
      x: 20, w: 300, h: 96, font: 22, stroke: 7, rowY: 30, nodeY: 66, padL: 30, padR: 36,
      r: 12, rCur: 15, glow: 70, bossSize: 52, dotGap: 9, dotR: 1.8, lineW: 5, pulseMs: 420,
    },
    // Справа: удача — главный элемент гипотезы. Клевер icon px наполовину вылезает влево и вверх (iconX, iconY —
    // центр от левого верха плашки). Подпись Luck и очки (score px), шкала barW×barH, деления каждые tick доли,
    // 2–3 мерцающие искорки на кончике. Чип комбо под плашкой справа (только при комбо > 1).
    luck: {
      x: 352, w: 348, h: 96, icon: 110, iconX: 26, iconY: 36,
      labelX: 96, labelY: 28, font: 22, score: 24, stroke: 7,
      barX: 92, barY: 50, barW: 240, barH: 30, tick: 0.25, sparkles: 3,
      combo: { w: 128, h: 34, gap: 8, font: 18, popMs: 260 },
    },
    // Кнопка звука: круг size px справа под чипом комбо (gap — отступ от чипа), глушит музыку и SFX
    mute: { size: 44, gap: 10 },
  },

  colors: {
    grass: 0xb1a944, grassAlt: 0xa9a444, grassDark: 0x8b773a,
    shadow: 0x5e563c,
    wood: 0x7a5b45, woodDark: 0x6e5944,
    gold: 0xe4c16b, goldLight: 0xfff1c4,
    heroHp: 0x9cc25a, enemyHp: 0xd9744a, hpBack: 0x5e563c,
    text: '#fff6dc', textStroke: '#5e563c',
    haze: 0xf3ead0,        // воздушная перспектива дальнего ряда
    hudBand: 0x7a5b45,     // дерево UI из палитры спеки (было почти чёрное)
    // Палитра «семей» (docs/icons_concept.js): d — dark, m — mid, l — light. У всех mid одна светлота
    // и приглушённость, тени уходят в общую тёплую ink, а не в чёрный. Новые цвета UI берутся только отсюда.
    ink: 0x3b2a2e, cream: 0xfff3d6,
    panelTop: 0x5a4536,    // верх градиента нижней панели (низ — ink)
    fam: {
      copper:    { d: 0x6e3b26, m: 0xc8784a, l: 0xf6cfa4 },  // Haldor · удар щитом
      pistachio: { d: 0x4c5d2b, m: 0x9db65e, l: 0xe3edb4 },  // Aren · залп листьев
      dusk:      { d: 0x36447a, m: 0x7c95d0, l: 0xd6e0fa },  // Naia · водный всплеск
      rosewood:  { d: 0x66364f, m: 0xc77f9e, l: 0xf6d3df },  // ульта «Вольный ветер»
      honey:     { d: 0x8a6a2c, m: 0xe4c16b, l: 0xfff1c4 },  // удача, «готово» (золото = «можно жать»)
      mint:      { d: 0x2f5e52, m: 0x86c7b4, l: 0xd7f2ea },  // посох ветра · смерч
      lavender:  { d: 0x4e4380, m: 0xa99bd6, l: 0xe6e0f7 },  // резерв: иней
    },
    // Значки badge_<kind> (textures.js): какая семья у какого знака
    badgeFam: {
      bash: 'copper', heal: 'pistachio', volley: 'pistachio', splash: 'dusk', ult: 'rosewood', luck: 'honey', wind: 'mint', frost: 'lavender',
      sound: 'dusk', mute: 'dusk', boss: 'rosewood',   // значки HUD (docs/hud_icons.js)
    },
  },

  text: {
    wave: 'Wave',
    location: 'Forest',     // название локации на плашке тропы похода
    luck: 'Luck',
    combo: 'Combo',
    boss: 'Boss',
    clutch: 'Clutch!',
    joined: 'joined the party',
    victory: 'Victory',
    defeat: 'Defeat',
    retry: 'Tap to play again',
    tapChest: 'Tap!',
    ultUnlocked: 'Starfall unlocked!',   // [ПРЕДЛОЖЕНИЕ] плашка сценки ульты
    ultCutin: 'Starfall!',               // [ПРЕДЛОЖЕНИЕ] надпись в кат-ине ульты (anim.starfall.cutin)
    equip: 'Equip',
    later: 'Later',
    equipped: 'Equipped',
    owned: 'Already owned',
    next: 'Continue',
    camp: 'Camp',
    adventure: 'Adventure',
    chooseRun: 'Choose expedition',
    luckBonus: 'Luck',
    needPower: 'Party power',
    slots: { weapon: 'Weapon', necklace: 'Necklace', costume: 'Costume' },
    gear: 'Gear',
    bag: 'Bag',
    max: 'MAX',
    tryAgain: 'Try again',
    noReward: 'No rewards this time',
    perfect: 'Perfect',
    good: 'Good',
    miss: 'Miss', early: 'Early!', late: 'Late!',
    ult: 'Ult',
    ready: 'READY',
  },

  // Отряд слева, порядок = кто ближе к врагу (воин идёт первым).
  party: ['haldor', 'aren', 'naia'],

  // Экипировка лидера (пока вместо экрана лагеря; в ?lab — переключатели «Лидер»).
  // weapon — ключ config.weapons: текстура посоха в руке и скилл карточки лидера.
  // costume: null | 'cloak' (дорожный плащ) | 'mantle' — Мантия Вольного Ветра меняет ульту на «Ветер звёзд».
  // necklace: null | 'restore' — ожерелье восстановления (на груди + зелёная аура). На лидере видны через риг
  // (config.rig.<облик>.gear). look — облик лидера из looks (SPEC §15: Aren или Mira, только косметика).
  leader: {
    weapon: 'staff_wood', costume: null, necklace: null, look: 'aren', looks: ['aren', 'mira'],
    // [ПРЕДЛОЖЕНИЕ] Без оружия (новый игрок, поход 1, SPEC §14): ближний боец, идёт к врагу и бьёт кулаком (anim.punch).
    // melee — как у Haldor (reach — зазор силуэтов, moveSpeed px/с, leash — не дальше px от места в строю).
    unarmed: { atk: 8, attackMs: 950, attackAnim: 'punch', melee: { reach: 10, moveSpeed: 300, leash: 90 } },
  },


  // Оружие лидера. rig — поправки к sprites.aren.weapon под эту текстуру (pivot — доли, tip — px текстуры).
  // skill — способность карточки лидера (тип = функция в BattleScene.castAbility). [ПРЕДЛОЖЕНИЕ] числа.
  weapons: {
    // «Залп листьев»: 3 листа веером с задержкой staggerMs, дугой в самую плотную группу; каждый бьёт по площади radius.
    staff_wood: {
      texture: 'staff_wood', rig: {},
      skill: { type: 'volley', icon: 'volley', leaves: 3, damage: 12, radius: 110, staggerMs: 70, cooldownMs: 6000 },
    },
    // «Смерч»: появляется перед отрядом и durationMs едет по всем врагам слева направо, задевая каждого
    // (в полосе hitHalfW px от оси) раз в tickMs.
    staff_wind: {
      texture: 'staff_wind', rig: { pivot: { x: 0.514, y: 0.373 }, tip: { x: 72, y: 86 } },
      skill: { type: 'tornado', icon: 'wind', damage: 6, tickMs: 400, durationMs: 2000, hitHalfW: 70, cooldownMs: 8000 },
    },
  },

  // Ульта лидера «Звездопад» (4-я карточка, hud.showUlt). Заряд — Perfect-тапы: chargePerfects[номер похода],
  // последний — для всех следующих. Один раз за поход. damage — всем врагам; мантия — × mantleMul. [ПРЕДЛОЖЕНИЕ]
  ult: { chargeBy: { 4: 5, after: 5 }, damage: 40, mantleMul: 1.4,   // сколько Perfect нужно по номеру похода (SPEC §3) [ПРЕДЛОЖЕНИЕ: 5 с первого раза]
    unlock: { size: 200, flyMs: 800, spins: 2, spinMs: 1300, rays: 9, rayLen: 300, rayAlpha: 0.34, y: 0.4 } },   // сценка «ульта открыта» в итогах (ResultScene)

  // Общие правила способностей. sparkBonus [ПРЕДЛОЖЕНИЕ]: нажатая, пока на экране есть искра, — сильнее
  // в sparkBonusMul и с золотой окантовкой эффекта. Выключается одной строкой: sparkBonus: false.
  abilities: { sparkBonus: true, sparkBonusMul: 1.3 },

  heroes: {
    haldor: {
      name: 'Haldor', texture: 'haldor',
      hp: 220, atk: 8, attackMs: 1300, range: 220, attackAnim: 'shieldBash',
      // Милишник: идёт к ближайшему врагу (moveSpeed px/с), но не дальше leash px от места в строю;
      // без врагов возвращается в строй.
      melee: { reach: 14, moveSpeed: 320, leash: 80 },   // leash короче — справа больше места врагам
      portrait: { cx: 200, cy: 120, half: 108 },
      // [ПРЕДЛОЖЕНИЕ] удар щитом: ударная волна по полу на все три дорожки, урон и отброс передней колонки
      // (передний враг каждой дорожки). reach — передний враг ближней дорожки не дальше reach px от Haldor,
      // иначе скилл не срабатывает. Радиус волны — до переднего врага + waveCols ширин колонки врагов
      // (ширина врага × enemyGrid.colGap); враги получают удар, когда до них доходит край волны.
      fam: 'copper',
      ability: { type: 'bash', icon: 'bash', damage: 26, knockback: 110, stunMs: 450, reach: 260, waveCols: 1.5, cooldownMs: 7000 },
    },
    aren: {
      name: 'Aren', texture: 'aren',
      hp: 130, atk: 10, attackMs: 1100, range: 9999, attackAnim: 'staffCast', projectile: 'leaf',   // range: бьёт листом через всё поле (раньше 340 — не доставал)
      portrait: { cx: 152, cy: 136, half: 94 },
      // Лидер: способность и посох — от оружия (config.leader.weapon → config.weapons[...].skill).
      // Отдельного лечения нет: лечат ожерелье и искры.
      fam: 'pistachio', leader: true,
    },
    naia: {
      name: 'Naia', texture: 'naia',
      hp: 95, atk: 13, attackMs: 1500, range: 9999, attackAnim: 'staffCast', projectile: 'water',
      portrait: { cx: 186, cy: 116, half: 106 },
      // [ПРЕДЛОЖЕНИЕ] водяной сгусток по самой плотной группе (anim.waterOrb); задетые враги мокрые:
      // wet.ms — сколько, wet.slow — замедление движения и атак (0.3 = на 30% медленнее), вид — anim.wet.
      fam: 'dusk',
      ability: { type: 'splash', icon: 'splash', damage: 22, radius: 150, cooldownMs: 8000, wet: { ms: 2000, slow: 0.3 } },
    },
  },

  enemies: {
    slime: {
      texture: 'slime', hp: 40, atk: 4, attackMs: 1400,
      speed: 110,                // px/с (прыжками). [ПРЕДЛОЖЕНИЕ] было 60 — бой должен завязываться быстро
      melee: { reach: 8 }, aggro: 'front',
      attackAnim: 'lunge', idle: 'jelly',
      tint: null,                // слайм уже бирюзовый и читается на траве; можно задать оттенок
    },
    // [ПРЕДЛОЖЕНИЕ] hp/atk/темп/скорость новых врагов — первые прикидки; в волны пока не добавлены.
    // deathColor — цвет всплеска при смерти (иначе anim.enemyDeath.burstColor).
    // Кабан-задира (танк): медленный, толстый, бьёт дубиной с наклоном корпуса (anim.bruteSmash).
    // Риг из частей (config.rig.brute, п.4е); rig.brute = null — цельный brute2.
    brute: {
      texture: 'brute', hp: 120, atk: 9, attackMs: 2000, speed: 80,
      melee: { reach: 10 }, aggro: 'front',
      attackAnim: 'bruteSmash', idle: 'sway', move: 'stomp', tint: null, deathColor: 0xd8bf94,
    },
    // Лесной дух (дальнобой): парит на своём слоте и бросает семечко (anim.projectiles.seed) из лапок.
    spirit: {
      texture: 'spirit', hp: 35, atk: 6, attackMs: 2200, speed: 90, aggro: 'nearest',
      attackAnim: 'cast', projectile: 'seed', idle: 'hover', move: 'glide', tint: null, deathColor: 0xe3edb4,
    },
    // Древесный страж (босс, сегмент босса в config.run включается этой записью): стоит на месте
    // и бьёт издалека лучом энергии из ядра (anim.coreAttack).
    guardian: {
      texture: 'guardian', hp: 600, atk: 16, attackMs: 3200, speed: 60, aggro: 'front',
      attackAnim: 'coreAttack', idle: 'breath', move: 'stomp', tint: null, deathColor: 0xd8bf94,
    },
  },

  // Сундуки (src/ui/Chest.js; пока только данные и ?lab). closed/open — текстуры; оба кадра выравниваются по центру
  // нижнего края непрозрачной части. openScale — масштаб открытого кадра к закрытому: кадрированы по-разному
  // (открытый выше из-за крышки), замер по ширине короба у низа. closed: null или нет файла — сундук сразу
  // открытый под вспышкой. fam — свет из палитры семей, по цвету арта; power — сила открытия [ПРЕДЛОЖЕНИЕ].
  chests: {
    height: 0.2,   // высота закрытого кадра, доля полосы сцены
    common:    { closed: 'chest_common_closed',    open: 'chest_common_open',    openScale: 1.15, fam: 'honey',     power: 1 },
    rare:      { closed: 'chest_rare_closed',      open: 'chest_rare_open',      openScale: 1.12, fam: 'pistachio', power: 1.25 },
    legendary: { closed: 'chest_legendary_closed', open: 'chest_legendary_open', openScale: 0.99, fam: 'rosewood',  power: 1.6 },
  },

  // Мета-цикл (src/state.js, ResultScene). [ПРЕДЛОЖЕНИЕ] все числа.
  // levelMul — +HP и урона героя за каждый уровень после первого; noLoseRuns — первые N походов проиграть
  // нельзя (SPEC §2: HP героев не падает ниже 1); gold — золото за победу [min, max].
  meta: {
    saveKey: 'freewind_save_v2',
    startGold: 0,
    levelMul: 0.1,
    noLoseRuns: 2,
    gold: [40, 60],
  },

  // Итоги похода и сундук (src/scenes/ResultScene.js). [ПРЕДЛОЖЕНИЕ] все числа.
  // Удача (SPEC §6) = base + typeBonus[тип похода] + meterMax × заполнение шкалы из боя (очки / hud.luckMax),
  // не больше cap. Шкала даёт до meterMax = 50 из максимума 90 — больше трети итога. Редкость сундука —
  // по порогам rarityAt (тип похода задаёт минимум: minRarity). Золото за победу — meta.gold, по шкале.
  // Вещь — из items этой редкости, сначала те, которых ещё нет; дубль превращается в dupGold золота.
  result: {
    delayMs: 1100,           // после победной позы до итогов
    shade: 0.72,             // затемнение боя (ink)
    cardY: 0.6, buttonsY: 0.77,   // карточка вещи и кнопки, доли высоты
    goldCountMs: 900,
    luck: {
      base: 10, typeBonus: { normal: 0, rare: 15, legendary: 30 }, meterMax: 50, cap: 100,
      rarityAt: { rare: 45, legendary: 85 }, minRarity: { normal: 'common', rare: 'rare', legendary: 'legendary' },
      barW: 520, barH: 30, meterMs: 500, fillMs: 1100,
    },
    dupGold: 20,
    // Сундук: низ на chestY × высоты, высота chestH × высоты; taps — тапов до открытия, тряска × shakeMul[i]
    chestY: 0.7, chestH: 0.2, taps: 3, shakeMul: [0.8, 1.3, 1.9],
    // Заливка мёдом под вспышкой (вместо белой): до alpha за inMs, спад outMs
    honey: { alpha: 0.42, inMs: 260, outMs: 900 },
    // Вещь вылетает к itemY, крутится spins оборотов за spinMs; лучи цвета редкости вращаются (raySpinMs на оборот)
    item: { y: 0.39, size: 190, riseMs: 700, spins: 2, spinMs: 1300, rays: 9, rayLen: 300, rayAlpha: 0.32, raySpinMs: 16000 },
    // Легендарный сундук: свечение растёт с каждым тапом, затем заряд chargeMs (дрожь, перья стягиваются к сундуку),
    // две встречные короны лучей, перья и звёзды вокруг вещи
    legendary: {
      tapGlow: [0.9, 1.4, 2.0], chargeMs: 1300, tremble: 0.35, inFeathers: 16,
      rays: 14, rayLen: 420, rayAlpha: 0.4, feathers: 14, starEveryMs: 260,
    },
  },

  // Лагерь (src/scenes/CampScene.js, TASK_meta п.4). [ПРЕДЛОЖЕНИЕ] все числа.
  // Фон bg_camp.jpg (1024×1536) заполняет экран, костёр стоит на fireY × высоты. Низ — деревянная панель
  // (шмотки, ряд героев, Adventure), стек считается от нижнего края. Герои: масштаб = рост по config.formation
  // относительно высоты heroH × H, ряд: x — доля ширины, y — от верха панели вверх (px), k — множитель роста.
  // Апгрейд героя: +meta.levelMul HP и урона за уровень, цена по уровню costs[lv - 1], максимум maxLevel.
  // Экран выбора лидера (src/scenes/LeaderSelectScene.js): карточка cardW×cardH, портрет portrait px, y — центр (доля
  // высоты), gap — между карточками, btnGap — от низа карточки до центра кнопки Start, dim — затемнение фона лагеря. [ПРЕДЛОЖЕНИЕ]
  leaderSelect: { cardW: 300, cardH: 400, portrait: 236, gap: 24, y: 0.42, btnW: 240, btnGap: 74, dim: 0.62 },

  camp: {
    // UI2: фон на всю высоту (масштаб H/1536, по центру), тени сверху и снизу ink (alpha → 0 на h px). [ПРЕДЛОЖЕНИЕ] числа — по макету camp_concept v4
    shade: { top: { alpha: 0.55, h: 230 }, bottom: { alpha: 0.7, h: 380 } },
    // Живой огонь (CampScene.buildFire), координаты — доли текстуры bg_camp. Пламя — кроп фона с мягким краем,
    // «дышит» от двух синусов разной частоты (freq, рад/мс): масштаб по y/x и лёгкий наклон (skew, рад). Свечение над костром
    // и эллипс света на земле мерцают тем же шумом (alpha [min, max]). Искры — один эмиттер, одновременно ~1250/gapMs.
    // Фонари: свечение с собственной фазой, шум lanterns.freq. [ПРЕДЛОЖЕНИЕ] все числа.
    fire: {
      center: [0.5, 0.49], base: 0.53, ground: 0.575,
      crop: { x: [0.41, 0.59], y: [0.4, 0.54] },
      breath: { scaleY: [0.96, 1.06], scaleX: [0.98, 1.03], skew: 0.05, freq: [0.0031, 0.0073] },
      glow: { size: 5.5, alpha: [0.09, 0.22] },
      floor: { w: 9, h: 2.4, alpha: [0.07, 0.18] },
      sparks: { gapMs: 300, life: [1000, 1500], rise: [90, 150], drift: 28, size: 0.24, spread: 0.02 },
      lanterns: { points: [[0.37, 0.27], [0.53, 0.29], [0.7, 0.27], [0.24, 0.34]], size: 2.6, alpha: [0.35, 0.75], freq: [0.002, 0.0051] },
    },
    fireflies: { n: 16, alpha: 0.9, size: [0.12, 0.28], driftMs: [3600, 7000] },
    // Место героя: u, v — точка ног в долях текстуры bg_camp, h — рост в долях высоты экрана (лицом к огню: правый зеркально)
    stand: {
      haldor: { u: 0.25, v: 0.60,  h: 0.157 },
      naia:   { u: 0.75, v: 0.60,  h: 0.154 },
      aren:   { u: 0.5,  v: 0.745, h: 0.183 },
    },
    // Герой = его карточка: плашка под ногами (dark семьи, имя cream слева, Lv light семьи справа) и мёдовая кнопка апгрейда
    plate: { h: 40, gap: 6, r: 14, stroke: 3, nameSize: 24, lvSize: 20, padX: 12, inner: 14, minW: 150 },
    upBtn: { w: 136, h: 50, gap: 8, coin: 34, size: 24, arrow: 26 },
    // Сценка присоединения героя (CampScene.playJoin): выходит из-за палатки (from — точка фона, доли текстуры),
    // идёт на своё место walkMs, над ним плашка с именем на plaqueMs. [ПРЕДЛОЖЕНИЕ] числа.
    join: { from: [0.22, 0.425], startScale: 0.5, delayMs: 700, walkMs: 1900, plaqueMs: 2300, plaqueY: 230 },
    upgrade: { costs: [30, 50, 80, 120], maxLevel: 5 },
    // Верх (тихая зона TASK_hud) и низ лагеря, логические px (720×1558): плашка золота, заголовок Camp, знак звука;
    // кнопка снаряжения (гнездо ui_socket с рюкзаком, точка «!» у новой вещи) и Adventure с подписью похода.
    top: { gold: { x: 40, y: 26, w: 236, h: 86, coin: 104, coinX: 54, textX: 72, size: 40, stroke: 7 }, title: { size: 44, stroke: 8, lineW: 120, lineH: 4, lineY: 28 }, sound: 86, soundPad: 20 },
    bag: { x: 100, w: 112, icon: 0.5, dot: 15 },
    button: { w: 420, h: 84, x: 420, bottom: 80, size: 40, labelY: -9, subSize: 19, subY: 24, sub: 'Forest · Expedition' },
  },

  // Экран снаряжения (src/scenes/GearScene.js, docs/TASK_ui.md п.6, макет gear_concept.png), логические px 720×H. [ПРЕДЛОЖЕНИЕ] числа по макету.
  // Низ считается от слотов (slotsY = 0.45 H, но не ниже, чем влезает сетка), лидер стоит над слотами: рост ≤ leaderH × H.
  gear: {
    dim: 0.62, back: 86, leaderH: 0.27, glow: 6.5, slot: 124, slotGap: 62, cardH: 196, cardW: 672, cell: 150, cellGap: 24, cardCell: 152, minCells: 8,
  },

  // Выбор похода (src/scenes/ExpeditionScene.js, TASK_meta п.5). [ПРЕДЛОЖЕНИЕ]
  // Какие карточки в походе — config.script[N].cards (после сценария — script.after); all — запас, если cards нет.
  // minPower — минимум «силы отряда» (сумма уровней героев отряда) для карточки; недоступная — с замком.
  // Иллюстрация — кроп фона (bg: ключ config.backgrounds, cropY — доли высоты картинки сверху/снизу).
  expedition: {
    all: ['normal', 'rare'],
    minPower: { normal: 0, rare: 4, legendary: 6 },
    types: {
      normal:    { label: 'Normal',    bg: 'forest_1', cropY: [0.3, 0.86] },
      rare:      { label: 'Rare',      bg: 'forest_3', cropY: [0.3, 0.86] },
      legendary: { label: 'Legendary', bg: 'forest_3', cropY: [0.3, 0.86] },
    },
    teaser: { name: 'Mountains', note: 'Coming soon' },
    card: { w: 620, h: 210, teaserH: 120, gap: 16, titleH: 84 },
  },

  // Шмотки лидера (SPEC §5). Ключ = значение слота в state.equipped / config.leader (weapon — ключ
  // config.weapons, costume — 'cloak' | 'mantle', necklace — 'restore'). icon — текстура значка в карточке,
  // desc — что даёт (одна строка в карточке сундука). Эффекты в бою [ПРЕДЛОЖЕНИЕ] числа:
  // partyHpMul — HP всего отряда; regen — доля maxHp каждому живому герою раз в tickMs (тихо, без цифр);
  // perfectHeal — доля maxHp всему отряду за каждый Perfect. Скилл оружия — config.weapons, ульта мантии — ult.mantleMul.
  items: {
    staff_wood: { slot: 'weapon',   rarity: 'common',    name: 'Wooden Staff',            icon: 'staff_wood',     desc: 'Skill: Leaf Volley' },
    cloak:      { slot: 'costume',  rarity: 'common',    name: 'Travel Cloak',            icon: 'costume_cloak',  desc: 'Party +10% HP', partyHpMul: 1.1 },
    restore:    { slot: 'necklace', rarity: 'rare',      name: 'Necklace of Restoration', icon: 'necklace',       desc: 'Party regen · heal on Perfect',
      regen: { frac: 0.01, tickMs: 1000 }, perfectHeal: 0.04 },
    staff_wind: { slot: 'weapon',   rarity: 'rare',      name: 'Wind Staff',              icon: 'staff_wind',     desc: 'Skill: Tornado' },
    mantle:     { slot: 'costume',  rarity: 'legendary', name: 'Mantle of the Free Wind', icon: 'costume_mantle', desc: 'Ult becomes Wind of Stars ×1.4' },
  },
  // Цвет редкости — семья палитры (рамки, лучи, свет сундука) и подпись в карточке
  rarities: {
    common:    { fam: 'honey',     label: 'Common' },
    rare:      { fam: 'pistachio', label: 'Rare' },
    legendary: { fam: 'rosewood',  label: 'Legendary' },
  },

  // Волны по походам (SPEC §14): 1 — только слаймы, 2 — слаймы + кабан, 3 — слаймы + кабан + дух.
  // spawnGapMs — пауза между появлением врагов внутри волны; порядок в spawns = порядок появления.
  // Набор на поход выбирает config.script[N].waves. Сетка держит до 9 врагов (3 дорожки × 3 колонки).
  waveSets: {
    // [ПРЕДЛОЖЕНИЕ] поход 1: было — отдельного набора не было; стало 2 / 3 / 4 слайма. Лидер один: без тапов
    // 3 слайма у него занимают ~45 с, поэтому волны меньше, чем в походе 2.
    1: [
      { spawns: [{ type: 'slime', count: 2 }], spawnGapMs: 800 },
      { spawns: [{ type: 'slime', count: 3 }], spawnGapMs: 800 },
      { spawns: [{ type: 'slime', count: 4 }], spawnGapMs: 700 },
    ],
    // Порядок появления важен: слот i = дорожка i % 3 (середина, ближняя, дальняя), а ближний бой не обгоняет
    // союзника на своей дорожке. Кабан широкий: кто встал за ним, стоит за правым краем, поэтому кабан идёт
    // третьим (один на дальней дорожке). Дух дальний и стоит на слоте: идёт последним, чтобы никого не запереть.
    // [ПРЕДЛОЖЕНИЕ] поход 2: было — отдельного набора не было; стало 4 / 6 слаймов, затем 2 слайма + кабан + слайм.
    2: [
      { spawns: [{ type: 'slime', count: 4 }], spawnGapMs: 700 },
      { spawns: [{ type: 'slime', count: 6 }], spawnGapMs: 600 },
      { spawns: [{ type: 'slime', count: 2 }, { type: 'brute', count: 1 }, { type: 'slime', count: 1 }], spawnGapMs: 650 },
    ],
    3: [
      { spawns: [{ type: 'slime', count: 3 }], spawnGapMs: 800 },
      // [ПРЕДЛОЖЕНИЕ] было: кабан, 3 слайма (кабан на средней дорожке, 4-й слайм за ним за краем экрана);
      // стало: 2 слайма, кабан, слайм — состав тот же, кабан на дальней дорожке.
      { spawns: [{ type: 'slime', count: 2 }, { type: 'brute', count: 1 }, { type: 'slime', count: 1 }], spawnGapMs: 650 },
      // [ПРЕДЛОЖЕНИЕ] было: 2 слайма, кабан, 2 духа, 2 слайма (7 врагов; последние слаймы застревали за духом
      // и кабаном за правым краем, дух на кабане); стало: 2 слайма, кабан, 2 духа (5 врагов, всё на экране).
      { spawns: [{ type: 'slime', count: 2 }, { type: 'brute', count: 1 }, { type: 'spirit', count: 2 }], spawnGapMs: 550 },
    ],
  },
  get waves() { return this.waveSets[3]; },   // только для ?lab; в бою — config.script[N].waves

  // Маршрут по типу похода (BattleScene): какой фон на каких волнах, музыка боя, босс в конце.
  // Сегмент босса играется, только если в config.enemies есть запись enemy (guardian — древесный страж).
  // Редкий поход целиком на закатном bg_forest_3 (арена, фон стоит на месте), музыка boss с первой волны.
  // [ПРЕДЛОЖЕНИЕ] обычный поход без стража: босс — только редкий (SPEC §14, поход 3).
  routes: {
    normal: {
      music: 'battle',
      segments: [
        { waves: [0, 1], bg: 'forest_1' },
        { waves: [2], bg: 'forest_2' },
      ],
    },
    rare: {
      music: 'boss',
      segments: [
        { waves: [0, 1, 2], bg: 'forest_3' },
        { boss: true, enemy: 'guardian', bg: 'forest_3' },
      ],
    },
  },

  // Подсказки первого раза (src/ui/Hint.js, docs/hints_concept.png, TASK_ftue п.6). Вид один на всю игру: три кольца cream
  // расходятся за ringMs, плашка wood с хвостиком, текст cream bold. Экран не затемняется, игра не на паузе.
  // [ПРЕДЛОЖЕНИЕ] все числа ниже. Флаги — STATE.hints.<id>; тексты ≤ 3 слов.
  // text — текст; from — номер похода (STATE.run), с которого подсказка актуальна (?debug «поход N» гасит флаги тех, что раньше);
  // urgent — срочная: вытесняет несрочную, что висит сейчас; slow — множитель времени искр, пока подсказка висит (только spark); autoMs — гаснет сама и больше не покажется (luck).
  hints: {
    ringMs: 1200, ringAlpha: [0.9, 0.45, 0.2], ringGrow: 0.9,   // кольца: прозрачность, прирост радиуса (доля r)
    ttlMs: 6000,      // не сделал за это время — гаснет, возвращается через retryMs, пока условие верно
    retryMs: 2500,
    plaque: { h: 56, padX: 24, tail: 16, gap: 12, fontSize: 28, stroke: 5, bobPx: 4, bobMs: 900 },
    spark:   { text: 'Tap the spark!',   from: 1, slow: 0.5, r: 46, urgent: true },
    luck:    { text: 'Perfect = luck!',  from: 1, autoMs: 2500, r: 30, urgent: true },
    chest:   { text: 'Tap to open',      from: 1, r: 110 },
    gear:    { text: 'New gear!',        from: 2, r: 52, side: 'above', edge: 50 },   // над кнопкой снаряжения
    equip:   { text: 'Equip',            from: 2, r: 44 },
    // gear / go: плашка над кнопкой (edge — от центра кнопки до плашки), кнопки снизу экрана [ПРЕДЛОЖЕНИЕ]
    go:      { text: 'Adventure!',       from: 2, r: 70, side: 'above', edge: 50 },
    card:    { text: 'Use skill!',       from: 2, r: 70 },
    heal:    { text: 'Catch the heal!',  from: 2, r: 46, urgent: true },
    // upgrade: плашка под кнопкой апгрейда лидера, не на герое и не на плашке имени [ПРЕДЛОЖЕНИЕ]
    upgrade: { text: 'Level up',         from: 3, r: 44, side: 'below', edge: 30 },   // под кнопкой лидера: земля, героя не закрывает
    ult:     { text: 'Starfall!',        from: 4, r: 70 },
  },

  // Сценарий походов (SPEC §14, docs/TASK_meta.md п.6). Ключ — номер похода; after — всё, что дальше (случайные веса:
  // сундук по удаче — config.result.luck, карточки — expedition.all, замки по expedition.minPower).
  // party — кто в бою (порядок = ближайший к врагу первым); кто присоединился после похода — разница со следующим
  // составом (state.completeRun, сценка в лагере). cards — типы карточек похода; teaser — закрытая «Mountains»;
  // locks: false — замки «силы отряда» не проверяются. waves — ключ config.waveSets. chest { rarity, item } —
  // гарантированная награда (перекрывает бросок сундука). clutch — сценарный Clutch (SPEC §3): первый удар enemy
  // оставляет герою leaveHp × maxHp (ниже 25%, но не смертельный), сразу появляется лечащая искра: heal — доля maxHp,
  // score — очки в шкалу удачи, retries — сколько раз искра появится снова, если её упустили.
  script: {
    // sparks — поверх config.sparks в этом походе: реже искры (учим искры, поход 1) [ПРЕДЛОЖЕНИЕ]; окна — config.sparks.ramp
    1: {
      camp: { gear: false, upgrade: false }, cards: ['normal'], party: ['aren'], waves: 1, locks: false, chest: { rarity: 'common', item: 'staff_wood' },
      sparks: { spawnEveryMs: 4200 },
    },
    2: {
      camp: { gear: true, upgrade: false, slots: ['weapon'] }, cards: ['normal'], party: ['aren'], waves: 2, locks: false, chest: { rarity: 'common', item: 'cloak' },
      clutch: { enemy: 'brute', leaveHp: 0.2, heal: 0.6, score: 5, retries: 2 },
    },
    3: { camp: { gear: true, upgrade: true, slots: ['weapon', 'costume'] }, cards: ['rare'], party: ['haldor', 'aren'], waves: 3, locks: false, unlockUlt: true, chest: { rarity: 'rare', item: 'restore' } },   // unlockUlt: победа над стражем открывает ульту
    4: {
      camp: { gear: true, upgrade: true, slots: ['weapon', 'costume', 'necklace'] }, cards: ['normal', 'rare'], teaser: true, party: ['haldor', 'aren', 'naia'], waves: 3, locks: false,
      chest: { rarity: 'legendary', item: 'mantle' },
    },
    after: { camp: { gear: true, upgrade: true, slots: ['weapon', 'costume', 'necklace'] }, cards: ['normal', 'rare'], teaser: true, party: ['haldor', 'aren', 'naia'], waves: 3, locks: true },
  },
  // Плейтест (docs/PLAN.md п.8б). [ПРЕДЛОЖЕНИЕ] все числа.
  // ?mode=auto — контрольная группа без искр: ульта заряжается сама и бьёт сама, удача и золото идут как у среднего
  // ручного игрока (виртуальный слот вместо искры каждые sparks.spawnEveryMs: perfectRate — доля «Perfect» (заряд ульты,
  // лечение шмоток), scorePerSlot — очки в шкалу удачи за слот: 0.45×3 + 0.35×1 ≈ 1.7, с комбо ×1.2 ≈ 2).
  playtest: {
    auto: { perfectRate: 0.45, scorePerSlot: 2.0, ultRetryMs: 300 },
    maxEvents: 1500,         // в localStorage хранится не больше событий; старые отбрасываются
    sheetUrl: null,          // адрес Apps Script (docs/playtest_sheet.md); null — отправка run_end выключена
  },
  wavePauseMs: 1400,
  abilityStartCharge: 0.5,   // карточки стартуют наполовину заряженными

  sparks: {
    lifeMs: 1400,           // сколько живёт искра
    closeMs: 1000,          // в этот момент кольцо совпадает с ядром
    perfectWindowMs: 110,   // БАЗА и нижняя граница: |тап - closeMs| <= окна => Perfect (реальные окна — ramp × typeMul, см. ниже)
    goodWindowMs: 280,      // БАЗА и нижняя граница: |тап - closeMs| <= окна => Good, иначе Miss (Early!/Late! по знаку)
    // Прогрессия сложности [ПРЕДЛОЖЕНИЕ, решение автора 04.12 по плейтесту 1: тестер жала на ~0.5 с раньше и бросила тапать].
    // Окна по номеру похода (STATE.run) линейно от from (поход 1) к to (поход ramp.runs и дальше), потом × typeMul типа
    // похода (редкий строже, легендарный ещё строже); perfect/good не уже базовых выше (perfectWindowMs/goodWindowMs).
    // earlyGraceMs — прощение раннего тапа: тап раньше окна Good, но не дальше grace за ним — засчитывается как Good.
    ramp: {
      runs: 8,
      from: { perfectWindowMs: 170, goodWindowMs: 380, earlyGraceMs: 300 },
      to:   { perfectWindowMs: 120, goodWindowMs: 300, earlyGraceMs: 120 },
    },
    typeMul: { normal: 1, rare: 0.9, legendary: 0.8 },   // легендарный пока заперт, множитель заранее
    coreRadius: 30,
    glowRadius: 46,         // видимый размер искры (ядро + ореол)
    ringStartRadius: 96,
    hitScale: 1.5,          // зона касания = 1.5 × glowRadius
    firstDelayMs: 2200,
    spawnEveryMs: 3000,     // ~один момент в 3 секунды
    maxActive: 2,
    minDistance: 190,
    // Искра не садится на непрозрачную рамку героя или врага (+ pad px); проверяется до tries позиций.
    avoid: { tries: 8, pad: 20 },
    // Внутри полосы сцены, в её нижней половине; отступы от краёв и от низа сцены.
    zone: { xMin: 90, xMax: 630, yMinFrac: 0.5625, yMaxPad: 50 },
    perfect: { damage: 30, heal: 8, score: 3 },
    good: { damage: 14, heal: 0, score: 1 },
    comboStep: 0.25,        // множитель растёт на шаг за каждое попадание подряд
    comboMax: 2,
  },

  fx: {
    shakeMs: 90, shakeIntensity: 0.0025,
    phaserFx: true,          // glow Phaser (WebGL) только на ульте и легендарке
    maxParticles: 90,        // потолок частиц (пыль, шлейфы, всплески) на всю сцену
    // Цифры урона и лечения: поп, потом подъём и затухание
    numbers: {
      dmgSize: 36, critSize: 48, healSize: 34, bigSize: 66,   // bigSize — удар большой звезды ульты [ПРЕДЛОЖЕНИЕ]
      dmgColor: '#ffffff', healColor: '#c6f28a',
      stroke: '#3b3428', strokeW: 7, popMs: 150, riseMs: 700, rise: 54,
    },
  },

  // Все числа анимаций (src/battle/anim.js). Углы в градусах, время в мс, смещения в px мира.
  // jitter — разброс периода у каждого персонажа (±), чтобы ничего не было синхронно.
  anim: {
    defaults: { hero: 'breath', slime: 'jelly' },
    // Пружина оружия (sprites.*.weapon.follow) считается подшагами не длиннее этого (с):
    // иначе на телефоне при длинном кадре она раскачивается. 1/120 устойчиво до stiffness ~2000.
    springMaxStep: 1 / 120,
    idle: {
      breath: { periodMs: 1800, sy: 0.026, sx: -0.01, leanDeg: 1.2, jitter: 0.15 },
      jelly:  { periodMs: 950, amp: 0.045, jitter: 0.15 },
      sway:   { periodMs: 1500, leanDeg: 3, oy: 3, jitter: 0.15 },
      hover:  { periodMs: 2300, base: 18, oy: 12, sy: 0.02, shadowAlpha: 0.45, jitter: 0.15 },
    },
    step: { periodMs: 560, lift: 7, leanDeg: 5, wobbleDeg: 1.5, squash: 0.04, jitter: 0.15, dustEvery: 2 },
    // Риг из частей (src/battle/rig.js, anim.js). Углы ° (вперёд = в сторону взгляда), смещения px мира.
    //   spring[role] — пружина части (stiffness, damping = доля критического, maxDeg — предел отставания);
    //   drag[role] — ° отставания на каждый px/с скорости вперёд (плащ отлетает назад), до dragMaxSpeed px/с.
    //   idle — покой: качание руки и плаща (период ms).
    //   walk — ходьба (цикл = periodMs у anim.step): ноги ±legDeg в противофазе, поднятая нога на lift px,
    //   legLenPx — длина ноги в px мира (бёдра опускаются на L·(1−cos θ), чтобы ступня стояла на земле),
    //   два подскока корпуса bob за цикл (в момент переноса ноги), наклон leanDeg ± wobbleDeg, рука в фазе ноги A
    //   (= противофаза ноге B) ±armDeg, плащ ±capeDeg с запаздыванием capeLag цикла и пружиной (на остановке
    //   1–2 затухающих колебания), squash в момент постановки (squashPow — острота пика), пыль через dustEvery
    //   постановок. minRate — доля скорости цикла в начале и конце марша.
    //   Органика (доли цикла): skew — перенос ноги быстрее опоры (0 — синус), liftPow — мягкость подъёма ступни,
    //   plantLag — вес (squash) приходит чуть после касания, bobLag/wobbleLag/armLag — подскок, качание корпуса
    //   и рука отстают от ног. startMs/stopMs — вход в ходьбу и выход в покой. hemDeg/hemBack/hemLag — подол мантии
    //   (только у рига с частью hem). Поправки персонажа — config.rig.<юнит>.walk / idle (поверх этих чисел).
    //   overlap — доля длительности фазы действия, на которую ключ стартует позже (корпус за ногами, рука и
    //   плащ за корпусом), догоняет к концу фазы.
    rig: {
      overlap: { tx: 0.08, ty: 0.08, tr: 0.12, armBack: 0.22, armFront: 0.22, cape: 0.3, hem: 0.3 },
      spring: {
        cape:     { stiffness: 300, damping: 0.28, maxDeg: 45 },
        hem:      { stiffness: 260, damping: 0.35, maxDeg: 8 },
        armBack:  { stiffness: 340, damping: 0.4, maxDeg: 35 },
        armFront: { stiffness: 340, damping: 0.4, maxDeg: 35 },
      },
      drag: { cape: 0.014 }, dragMaxSpeed: 500,
      // swayArmDeg/swayArmLag — руки в покое sway (кабан): корпус качается вокруг бедра, руки отстают (lag, рад)
      idle: { armDeg: 2.2, armMs: 2100, capeDeg: 2.5, capeMs: 2400, armFrontDeg: 1.2, hemDeg: 0.6, swayArmDeg: 2, swayArmLag: 0.7 },
      walk: {
        legDeg: 22, legLenPx: 60, lift: 7, bob: 2.5, leanDeg: 2.5, wobbleDeg: 1.5, armDeg: 16, capeDeg: 5, capeBack: 2, capeLag: 0.15,
        squash: 0.035, squashPow: 6, dustEvery: 2, minRate: 0.4,
        hemDeg: 2.5, hemBack: 0.8, hemLag: 0.2,
        armFrontDeg: 6, skew: 0.22, liftPow: 1.6, plantLag: 0.03, bobLag: 0.04, wobbleLag: 0.08, armLag: 0.05, startMs: 340, stopMs: 300,
      },
    },
    // [ПРЕДЛОЖЕНИЕ] Удар кулаком (лидер без оружия, anim.punch): замах (корпус назад, кулак за корпус, пауза holdMs) →
    // выпад (задняя нога толкает, пыль) → контакт (hit-stop hitStopMs обоих, кольцо, звёздочки, след кулака) →
    // follow-through (корпус и рука идут дальше) → отдача → оседание. Все тайминги ms, углы °, смещения px мира.
    // Бьёт левая рука без посоха — armFront с alt.bare (арты автора, решение 03.12). Рука не выше плеча (решение 03.12):
    // углы от покоя, + вперёд; покой — A-поза, рука отведена ~30° назад-вниз, потолок — плечо (~+120°), берём 105–110°
    // (кулак на уровне груди, ниже плеча). rig — фазы windup / thrust / follow / back.
    // armSpring: false — рука без пружины на время удара (общая anim.rig.spring.armFront с maxDeg 35 отставала на выпаде в 80 мс:
    // к контакту рука была на −10° вместо −78°). Звук: hit_light (rate ниже) + слой step_heavy — глухой «бум» (нет новых файлов).
    punch: {
      windupMs: 170, holdMs: 70, back: 12, crouch: 0.08, windupLeanDeg: 5,
      thrustMs: 80, maxDash: 54, bite: 8, stretch: 0.1, leanDeg: 8, dust: 3,
      hitStopMs: 50, follow: 6, followLeanDeg: 3, followMs: 90,
      ringSize: 70, ringMs: 240, stars: 3,
      smearWidth: 9, smearAlpha: 0.35, smearMs: 110, smearLen: 0.3,
      sfx: { name: 'hit_light', volume: 0.9, rate: [0.8, 0.95] },
      sfxLayer: { name: 'step_heavy', volume: 1, rate: [0.75, 0.9] },
      overshoot: 6, returnMs: 260, settleMs: 180, settleSquash: 0.03,
      armSpring: false,
      rig: {
        windup: { tr: -9, tx: -3, legA: -8, legB: 10, armFront: -40, armBack: 10, cape: 10, hem: 2 },
        thrust: { tr: 12, tx: 4, legA: -22, legB: 22, armFront: 108, armBack: -14, cape: -28, hem: -3 },
        follow: { tr: 15, tx: 5, legA: -24, legB: 24, armFront: 112, armBack: -16, cape: -32, hem: -4 },
        back:   { tr: -2, legA: -4, legB: 4, armFront: 10, armBack: 0, cape: 10 },
      },
    },
    melee: {
      windupMs: 170, windupBack: 16, windupSquash: 0.08, leanDeg: 8,
      dashMs: 120, bite: 8, maxDash: 60, stretch: 0.12,
      arcMs: 170, arcRadius: 62, arcWidth: 9, impactAt: 0.55,
      returnMs: 260, overshoot: 7, settleMs: 170, settleSquash: 0.035,
      bashPower: 1.3,
    },
    cast: {
      riseMs: 200, rise: 10, stretch: 0.05, leanDeg: 4, handX: 0.22, handY: 0.6,
      glowRadius: 30, glowAlpha: 0.45, recoilMs: 200, recoil: 9, settleMs: 220,
    },
    projectiles: {
      // stretch — вытягивание капли по полёту; splash — брызги при попадании (гравитация px/с²)
      water: { color: 0x5aa6d6, core: 0xe8f8ff, haloAlpha: 0.45, radius: 11, flightMs: 400, arcHeight: 80, trail: 12, stretch: 1.7, splash: 7, gravity: 900, ringSize: 90 },
      leaf:  { color: 0x8fae48, core: 0xd8f3a0, radius: 10, flightMs: 430, arcHeight: 100, trail: 10, spin: 2.5, ringSize: 70 },
      spark: { color: 0xe4c16b, core: 0xfff1c4, radius: 12, flightMs: 260, arcHeight: 50, trail: 10, ringSize: 80 },
      // Семечко духа: картинка texture (size — видимый размер, px), дуга с вращением, мягкое свечение
      // pistachio light; при попадании маленький всплеск листиков (leaves штук, leafColor — цвета травы).
      seed:  { texture: 'seed', color: 0xe3edb4, core: 0xe3edb4, haloAlpha: 0.35, radius: 12, size: 34, flightMs: 520, arcHeight: 110, trail: 8, spin: 2, ringSize: 60, leaves: 6, leafSize: 14, leafColor: [0x8fae48, 0xb1a944, 0x9db65e] },
    },
    // rig — реакция частей (слой rigReact, × силу удара): корпус назад (tr < 0), рука и плащ вперёд по инерции
    // (их пружины дают запаздывание и перелёт на возврате).
    hit: {
      hitStopMs: 50, whiteMs: 70, whiteAlpha: 0.55, knockback: 14, critMul: 1.5, squash: 0.1, outMs: 90, backMs: 240,
      rig: { tr: -8, tx: -2, armBack: 20, armFront: -12, cape: 24, hem: 6 },
    },
    // rig — падение назад у героя из частей: pose — поза частей (корпус откидывается вокруг бедра, ноги
    // подгибаются, рука и плащ обвисают), sy/sx/leanDeg — общее сжатие и наклон вместо цельного.
    knockout: {
      ms: 520, sy: 0.84, sx: 1.06, leanDeg: -9, tint: 0x9a9285, alpha: 0.6, shadow: 0.5,
      rig: { sy: 0.95, sx: 1, leanDeg: -4, pose: { tr: -34, tx: -10, ty: 12, legA: 14, legB: -10, armBack: 38, armFront: -20, cape: 34, hem: 8 } },
    },
    slimeJump: {
      hopDist: 70, crouchFrac: 0.16, airFrac: 0.5, crouch: 0.18, stretch: 0.2, height: 46,
      land: 0.22, landMs: 60, wobbleCycles: 2, wobbleDecay: 3.2, labDurationMs: 1100,
      // Только для сетки (anim.jelly): насколько растекается низ в приседе и при приземлении
      crouchSpread: 0.16, landSpread: 0.2,
    },
    // [ПРЕДЛОЖЕНИЕ] Слайм — деформация сетки (src/battle/jelly.js, docs/TASK_rig.md §3).
    //   mesh: false — откат на цельный спрайт и твины (если на телефоне просядет FPS).
    //   grid — клеток по ширине/высоте. idle — волна по высоте: amp (доля размера), waveLag — на сколько радиан верх
    //   отстаёт от низа, heightMul — доля сжатия по высоте, swayPx — качание верха вбок, хвост: tailPx, tailRate
    //   (× частота волны), tailLag (рад). tail — кончик завитка в долях текстуры и радиус его зоны.
    //   lag — пружина «верх догоняет основание» (inertia — доля скорости основания, которую верх «не успел»,
    //   pow — как быстро вес растёт к верху, tailMul — хвост запаздывает сильнее, maxPx — предел, px мира).
    //   dent — вмятина: px глубина, bulgePx выпуклость с другой стороны, y/edge/radius — где (доли текстуры),
    //   inMs/outMs — вдавливание и возврат. spreadFlatten — растекание заодно приплющивает верх.
    jelly: {
      mesh: true,
      grid: { cols: 8, rows: 6 },
      idle: { periodMs: 1100, amp: 0.035, waveLag: 1.3, heightMul: 0.8, swayPx: 7, tailPx: 16, tailRate: 1, tailLag: 1.1 },
      tail: { x: 0.76, y: 0.14, radius: 0.34 },
      lag: { stiffness: 140, damping: 0.32, inertia: 0.09, pow: 1.6, tailMul: 1.2, maxPx: 22, maxImpulse: 900 },
      dent: { px: 46, bulgePx: 12, y: 0.62, edge: 0.06, radius: 0.24, inMs: 70, outMs: 420 },
      spreadFlatten: 0.35,
    },
    lunge: { windupMs: 150, back: 10, squash: 0.08, dashMs: 100, bite: 10, maxDash: 70, hop: 8, returnMs: 240 },
    // Тяжёлый выпад (враг с heavy, кабан): долгий замах с наклоном назад, удар с наклоном вперёд,
    // пыль, мягкая тряска; цель отлетает и сплющивается сильнее (knockMul, squashMul).
    lungeHeavy: {
      windupMs: 300, back: 18, squash: 0.1, leanDeg: 6, dashMs: 120, bite: 12, maxDash: 80, hop: 4, returnMs: 380,
      knockMul: 1.6, squashMul: 1.4, dust: 4, shakeMs: 90, shakeIntensity: 0.002,
    },
    // Удар кабана (цельный спрайт, наклон вокруг точки опоры). Замах windupMs: корпус откидывается назад
    // (backDeg), отходит (back), приседает (squash) и чуть поднимается (rise); пауза holdMs. Удар strikeMs:
    // резкий наклон вперёд (fwdDeg) с рывком к цели (bite, maxDash), вытягивание (stretch). В момент удара —
    // пыль у цели (dust; на dustReach роста впереди) и под ногами (dustFeet), мягкая короткая тряска (shakeMs, shakeIntensity),
    // цель отлетает сильнее (knockMul, squashMul). Задержка в ударе impactHoldMs, возврат returnMs.
    bruteSmash: {
      windupMs: 340, backDeg: 9, back: 14, squash: 0.08, rise: 4, holdMs: 90,
      strikeMs: 110, fwdDeg: 15, bite: 12, maxDash: 70, stretch: 0.06,
      dust: 6, dustReach: 0.5, dustFeet: 3, shakeMs: 90, shakeIntensity: 0.0025, knockMul: 1.6, squashMul: 1.4,
      impactHoldMs: 110, returnMs: 380,
      // Риг (кабан из частей): наклоны backDeg/fwdDeg — корпусом вокруг бедра (tr), ноги стоят. windup — рука с
      // дубиной (armFront) поднята вперёд-вверх до уровня головы, дубина лежит над головой назад; корпус откинут и
      // присел, кулак (armBack) вперёд для равновесия. strike — рука вниз мимо покоя: дубина по дуге через верх
      // вперёд-вниз к цели (пружина руки даёт хлёст), корпус наклонён к цели. Через спину рука уходит под торс и
      // пропадает, поэтому замах — через перед. [ПРЕДЛОЖЕНИЕ]
      rig: {
        windup: { tr: -9, tx: -3, ty: 4, armFront: 120, armBack: 16, legA: -3, legB: 4 },
        strike: { tr: 15, tx: 6, ty: 3, armFront: -35, armBack: -14, legA: 5, legB: -5 },
      },
    },
    // Атака стража из ядра (sprites.guardian.core). Покой: ядро пульсирует (pulseMs, размер pulseSize в px
    // текстуры, яркость pulseMin..pulseMax). Замах windupMs: тело откидывается (leanDeg, back) и приседает
    // (crouch), ядро разгорается мёдом и pistachio (chargeSize, chargeAlpha), к ядру стягиваются искры (gather),
    // под стражем — кольцо на земле. Луч: из ядра в цель вырастает за beamGrowMs (три слоя: ореол pistachio,
    // мёд, светлая сердцевина; толщина beamWidth), держится beamHoldMs и дрожит (flicker), по нему бегут
    // искры (motes); тело отжимает назад (recoil). Урон — в момент касания. На цели мягкое свечение, кольцо,
    // долгая слабая тряска. Потом луч сужается за beamFadeMs.
    coreAttack: {
      pulseMs: 2600, pulseSize: 140, pulseMin: 0.3, pulseMax: 0.6, haloSize: 250, haloAlpha: 0.3,
      windupMs: 850, leanDeg: 6, back: 16, crouch: 0.06, chargeSize: 130, chargeAlpha: 0.35, gather: 10, gatherRadius: 130,
      groundRing: 260,
      // Риг (страж): windup — корпус откидывается и приседает, руки разводятся наружу (левая на +, правая на −), под
      // ядро; beam — на выбросе корпус подаётся вперёд, руки шире; recoil — отдача, руки частично возвращаются. [ПРЕДЛОЖЕНИЕ]
      rig: {
        windup: { tr: -5, tx: -3, ty: 4, armFront: 38, armBack: -38, legA: -2, legB: 2 },
        beam:   { tr: 4, tx: 3, ty: 0, armFront: 52, armBack: -52, legA: 2, legB: -2 },
        recoil: { tr: -3, tx: -2, ty: 1, armFront: 30, armBack: -30, legA: -1, legB: 1 },
      },
      beamGrowMs: 150, beamHoldMs: 560, beamFadeMs: 280, beamWidth: 40, flicker: 0.14, motes: 12,
      recoil: 10, thrust: 8, stretch: 0.04, returnMs: 460,
      flashSize: 210, flashAlpha: 0.6, shakeMs: 520, shakeIntensity: 0.0022,
    },
    // Походки врагов (def.move; нет — прыжки слайма anim.slimeJump). dist — шаг перемещения за один заход, px.
    // stomp (кабан, страж): тяжёлые шаги с подъёмом lift, переваливание с ноги на ногу (rockDeg), наклон вперёд,
    //   присед и пыль на каждом шаге.
    // glide (дух): плывёт с наклоном по ходу, чуть поднимается, за ним мерцающая пыльца.
    //   rig — шаги рига (кабан, страж; поверх — config.rig.<юнит>.stomp): корпус поднимается на lift, опорная нога
    //   стоит на земле (отклонена назад на plantBack × legDeg), шагающая идёт вперёд на legDeg и выше на legLift px;
    //   руки (arms: [в фазе ноги A, в противофазе]) качаются ±armDeg за цикл из двух шагов; наклон и переваливание —
    //   корпусом вокруг бедра (ноги не наклоняются вместе с ним). [ПРЕДЛОЖЕНИЕ]
    stomp: { dist: 60, stepMs: 360, lift: 7, leanDeg: 4, rockDeg: 4, squash: 0.06, dust: 2, settleMs: 180,
      rig: { legDeg: 12, legLift: 8, plantBack: 0.35, armDeg: 8, arms: ['armFront', 'armBack'] } },
    glide: { dist: 90, tiltDeg: 10, rise: 10, stretch: 0.05, trailEveryMs: 90, trailColor: 0xe3edb4, settleMs: 260 },
    boss: { windupMs: 400, rise: 14, leanDeg: -8, grow: 0.06, strikeMs: 110, dist: 40, squash: 0.12, shakeMs: 140, shakeIntensity: 0.004, returnMs: 340 },
    // Каст посохом (Naia — вода, Aren — лист): посох назад с приседом, свет стягивается к навершию,
    // взмах вперёд с перелётом, снаряд из tip, отдача, возврат пружиной.
    staffCast: {
      windupMs: 200, backDeg: 35, crouch: 0.06, leanDeg: 3, gather: 7, gatherRadius: 60, glowSize: 46,
      swingMs: 140, swingDeg: 20, overshootDeg: 6, stretch: 0.04, recoilMs: 170, recoil: 8, returnMs: 420,
      // [ПРЕДЛОЖЕНИЕ] Герой из частей с посохом в кулаке (Aren, Mira, Naia): фазы рук и корпуса (° вперёд +).
      // windup — рука с посохом назад-вверх, корпус откинут; swing — выброс вперёд; recoil — отдача корпуса.
      // Наклон самого посоха на экране — backDeg/swingDeg выше (поворот руки вычитается). Своя поза персонажа —
      // config.rig.<юнит>.poses.staffCast. flash — вспышка навершия в момент выброса (size, ringSize px).
      rig: {
        windup: { tr: -5, tx: -2, armFront: -70, armBack: 14, cape: 8, hem: 3 },
        swing:  { tr: 6, tx: 2, armFront: 55, armBack: -12, cape: -12, hem: -3 },
        recoil: { tr: -3, tx: -1, armFront: 30, armBack: 4, cape: 8, hem: 2 },
      },
      flash: { size: 70, ringSize: 60, alpha: 0.7, ms: 220 },
    },
    // Удар щитом (Haldor): щит к груди + присед → рывок → щит вперёд → вспышка-силуэт, кольцо, звёздочки.
    shieldBash: {
      pullMs: 170, pullX: -8, pullDeg: -6, pullScale: 0.95, crouch: 0.08, back: 12, leanDeg: 6,
      dashMs: 120, bite: 6, maxDash: 60, stretch: 0.1,
      thrustMs: 70, thrustX: 15, thrustDeg: 10, thrustScale: 1.1,
      flashMs: 90, flashAlpha: 0.85, ringSize: 130, ringMs: 320, stars: 4, dust: 5,
      knockMul: 1.7, squashMul: 1.6, overshoot: 7, returnMs: 320, settleMs: 170,
      // Рука-держатель (armFront с alt.straight): на пике выпада подменяется на прямую, на возврате — обратно
      straightArm: 'straight',
      // Части рига по фазам: pull — присед, dash — выпад (нога B вперёд, A назад), thrust — щит вперёд,
      // back — перелёт на возврате. tr — корпус вперёд (°), armBack — рука (вперёд +), cape — плащ (назад −;
      // к рывку добавляется отлёт от скорости, anim.rig.drag).
      rig: {
        pull:   { tr: -5, legA: -10, legB: 12, armBack: -10, armFront: -22, cape: 8 },
        dash:   { tr: 7, legA: -28, legB: 30, armBack: -26, armFront: -8, cape: -30 },
        thrust: { tr: 12, legA: -30, legB: 32, armBack: 8, armFront: 4, cape: -40 },
        back:   { tr: -3, legA: -6, legB: 6, armBack: 4, armFront: -6, cape: 14 },
      },
    },
    // [ПРЕДЛОЖЕНИЕ] Ударная волна щита (скилл Haldor): после рывка щит бьёт в землю. Полуэллипс на полу вперёд от
    // щита (медная семья), растёт за growMs (Cubic.Out) до радиуса скилла; по высоте — до всех дорожек + yPad px.
    // lineW — толщина края (px), shadeAlpha — тёмная тень края, fillAlpha — заливка внутри, echo — второй, отстающий край (доля радиуса).
    // По краю: пыль dust штук на каждом из dustAt (доли роста), камешки pebbles (размер pebbleSize, px) с гравитацией.
    // Трещина у щита: cracks лучей длиной crackLen px (cracksMs), мягкое свечение crackGlow px. Тряска shakeMs/shakeIntensity.
    shieldWave: {
      growMs: 420, fadeMs: 260, yPad: 22, lineW: 12, fillAlpha: 0.2, echo: 0.78, edgeAlpha: 0.9, shadeAlpha: 0.3,
      dust: 5, dustAt: [0.25, 0.5, 0.8], pebbles: 9, pebbleSize: 9, pebbleSpeed: [140, 260], pebbleGravity: 1100,
      cracks: 5, crackLen: 46, cracksMs: 320, crackGlow: 120, shakeMs: 90, shakeIntensity: 0.0025,
    },
    // [ПРЕДЛОЖЕНИЕ] Водяной сгусток (скилл Naia): крупная сфера (size px, ×2 от обычной капли с ability-масштабом),
    // летит дугой arcHeight за flightMs, дрожит (wobble — доля размера, wobbleHz) и переливается (бликами inner,
    // крутятся shimmerHz об/с), хвост из капель trail (каждые trailEvery кадров). При попадании — всплеск вверх
    // splashUp капель (скорость splashSpeed, gravity), кольцо, лужа на полу под группой: эллипс puddle × радиус скилла,
    // держится puddleMs, высыхает за dryMs.
    waterOrb: {
      size: 44, flightMs: 560, arcHeight: 130, wobble: 0.09, wobbleHz: 7, inner: 3, shimmerHz: 0.8, trail: 18, trailEvery: 1,
      splashUp: 14, splashSpeed: [220, 380], gravity: 950, ringSize: 150, puddle: 1.5, puddleAlpha: 0.5, puddleMs: 1500, dryMs: 500,
    },
    // [ПРЕДЛОЖЕНИЕ] Мокрый враг: оттенок tint (dusk light, не бирюза — слаймы бирюзовые), капли стекают вниз каждые
    // dripMs (размер dripSize, px, падают на dripFall px), пузырьки вверх каждые bubbleMs. Анимации покоя тоже медленнее (slow).
    wet: { tint: 0xc9d6f6, dripMs: 140, dripSize: 10, dripFall: [26, 48], bubbleMs: 320, bubbleSize: 9 },
    // Победа: оружие вверх (weaponLift px, наклон weaponDeg), корпус распрямляется, свободная рука вскидывается,
    // hops мягких подскоков высотой hop. rig — поза частей (свободная рука вверх-назад: вперёд она прячется за торсом).
    victory: {
      raiseMs: 360, weaponLift: 64, weaponX: 4, weaponDeg: 10, weaponScale: 1.12, hop: 7, hops: 2,
      rig: { tr: -4, armBack: -140, armFront: 95, cape: 10 },
      // [ПРЕДЛОЖЕНИЕ] Герой с посохом в кулаке: посох вверх рукой (pose), staffDeg — наклон посоха на экране
      staff: { pose: { tr: -4, armFront: 150, armBack: -25, cape: 10, hem: 3 }, staffDeg: -8 },
    },
    // [ПРЕДЛОЖЕНИЕ] Свечение шмоток лидера за телом (Unit.syncGearGlow): эллипс на высоте y роста, размер size роста
    // (widthMul — ширина к высоте), пульс pulseMs на pulseSize. necklace — зелёная аура, mantle — розово-золотое.
    gear: {
      necklace: { color: 0xa8d870, alpha: 0.45, size: 0.95, widthMul: 0.8, y: 0.5, pulseMs: 2600, pulseSize: 0.08 },
      mantle:   { color: 0xf0b48c, alpha: 0.26, size: 1.1, widthMul: 0.75, y: 0.52, pulseMs: 3400, pulseSize: 0.06 },
    },
    // Лечение (Aren): посох вертикально, навершие светится, светлячки к цели, кольцо на земле, искорки и листья.
    heal: {
      raiseMs: 220, lift: 10, glowSize: 60, color: 0xbff07a, color2: 0xffe39a,
      flies: 8, flySize: 30, flyMs: [520, 760], flyStaggerMs: 45, curve: 80,
      ringSize: 130, ringMs: 650, sparkles: 10, leaves: 3, riseMs: [600, 800], rise: [60, 110],
      pulseMs: 200, pulseAlpha: 0.35, holdMs: 200, returnMs: 340,
    },
    // «Залп листьев» (Aren, staff_wood): посох назад (как staffCast), свет pistachio у навершия, взмах — листья
    // веером из tip: у каждого своя высота дуги arcs; leafScale — размер к обычному листу; при попадании —
    // всплеск листиков burst и плоский эллипс на полу (floorRing × radius, flat = layout.zones.areaFlat).
    volley: { leafScale: 1.6, flightMs: 520, arcs: [70, 140, 210], spread: 0.55, burst: 7, floorRing: 2.0 },
    // «Смерч» (Aren, staff_wind): воронка из мятных полос layers ярусов (радиус низа rBase, верха rTop, px;
    // высота height × рост Haldor), полосы крутятся со скоростью spin рад/с, ось покачивается на wobble px.
    // Вокруг кружат листья leaves, у основания пыль каждые dustEveryMs, на полу эллипс тени. growMs/fadeMs —
    // появление и исчезновение. startGap — на сколько px перед передним героем появляется.
    tornado: {
      layers: 8, rBase: 16, rTop: 58, height: 0.75, spin: 7, wobble: 7, strip: 2.0, strips: 3, lineW: 6, bodyAlpha: 0.22,
      leaves: 6, dustEveryMs: 90, growMs: 260, fadeMs: 320, startGap: 60, shadowAlpha: 0.3,
    },
    // «Звездопад» (ульта лидера): замах → кат-ин → портал → звёзды → большая звезда → послевкусие.
    // Посох вверх (raiseMs, lift), сцена темнеет до shade (ink) за shadeMs; звезда бьёт мягкой вспышкой
    // flashSize (alpha flashAlpha), звёздочками sparkles и эллипсом на полу; slantDeg — наклон падения от вертикали.
    // mantle — «Ветер звёзд»: звёзд × starsMul, перья feathers на звезду по спирали (radius, turns), лучи rays из sky,
    // в конце розово-золотая волна по земле (waveMs), свечение лидера glow (Phaser preFX, WebGL).
    // Полировка (docs/TASK_ftue.md п.8), все числа [ПРЕДЛОЖЕНИЕ]: charge — замах (магический круг под лидером:
    // радиус r, кольца ringAlpha, точки dots/руны runes крутятся в разные стороны за spinMs; искры sparks
    // стягиваются к навершию за sparkMs, свечение навершия растёт в tipGrow раз).
    starfall: {
      raiseMs: 400, lift: 12, holdMs: 0, shade: 0.45, shadeMs: 380, returnMs: 320,
      // cutin — кат-ин (сцена CutIn поверх, бой на паузе): полоса h под углом angleDeg на высоте y (доля полосы сцены),
      // въезд inMs (Back.Out), держится holdMs, выезд outMs; портрет portrait px, надпись font px; линии скорости
      // lines (cream, lineAlpha); с мантией — feathers перьев в полосе и светлая розово-золотая гамма.
      cutin: { inMs: 180, holdMs: 260, outMs: 160, y: 0.34, angleDeg: -9, h: 190, portrait: 172, font: 78, lines: 26, lineAlpha: 0.2, feathers: 8 },
      charge: { r: 92, ringAlpha: 0.75, discAlpha: 0.3, dots: 10, runes: 6, spinMs: 2600, sparks: 12, sparkMs: [260, 380], sparkSize: 18, tipGrow: 1.9 },
      // [ПРЕДЛОЖЕНИЕ] Лидер из частей: посох над головой, обе руки вверх; поза держится до возврата.
      // staffDeg — наклон посоха на экране (почти вертикально). Своя — config.rig.<юнит>.poses.starfall.
      rig: { pose: { tr: -4, ty: -2, armFront: 165, armBack: 150, cape: 12, hem: 3 }, staffDeg: -6 },
      // Портал в sky над группой (y — доля sky, size px; открывается за openMs, руна крутится за spinMs):
      // из него волной падают stars звёзд размером size [от, до] — интервал от gapMs[0] до gapMs[1] (ускорение),
      // полёт fallMs, хвост tail × размера и trail частиц. Затем большая звезда big в центр группы врагов.
      portal: { y: 0.24, size: 200, openMs: 260, alpha: 0.85, spinMs: 2400, leadMs: 80, closeMs: 460 },
      stars: 7, gapMs: [110, 40], fallMs: 340, slantDeg: 28, size: [70, 90], trail: 6, tail: 2.6, flashSize: 150, flashAlpha: 0.55, sparkles: 4,
      big: { size: 170, fallMs: 420, delayMs: 40, trail: 10, tail: 3.2 },
      // Удар большой звезды: hit-stop всей сцены hitStopMs, зум камеры zoom → 1 за zoomMs, мягкая тряска shakeMs/shake,
      // волна по земле wave × ширины (waveMs), тёплая вспышка honey (ADD, flashAlpha) и лёгкий тёплый тон экрана
      // screenAlpha — не белый. Числа урона — fx.numbers.bigSize.
      impact: { hitStopMs: 80, zoom: 1.04, zoomMs: 460, shakeMs: 140, shake: 0.003, flashSize: 330, flashAlpha: 0.42, screenAlpha: 0.14, screenMs: 360, wave: 1.25, waveMs: 760, waveAlpha: 0.8 },
      // Послевкусие: dust пылинок взлетают на rise px от места удара (разброс spread) и медленно оседают за dustMs;
      // затемнение и круг гаснут за fadeMs.
      after: { dust: 16, dustMs: [900, 1250], rise: [40, 110], spread: 170, fadeMs: 600 },
      mantle: {
        starsMul: 1.3, feathers: 2, radius: 26, turns: 1.5, featherSize: 26, rays: 5, rayAlpha: 0.2,
        waveMs: 900, waveWidth: 1.2, glowStrength: 4, glowColor: 0xffe39a,
      },
    },
    enemyDeath: {
      squashMs: 220, fadeMs: 260, burst: 10, burstColor: 0xbfe8e0,
      luckSparks: [2, 4], flightMs: 700, arcHeight: 170, staggerMs: 80, pulseMs: 320,
    },
    // Открытие сундука (× chests.*.power): падение и приземление, тряска shakes раз (наклон shakeDeg, подскок hop),
    // присед, вспышка flashSize × высоты (под ней подмена кадра), луч beam, искры sparkles, оседание.
    chestOpen: {
      dropHeight: 90, dropMs: 380, land: 0.12, settleMs: 380,
      shakes: 3, shakeMs: 150, shakeDeg: 5, hop: 8, crouchMs: 160, crouch: 0.08,
      flashMs: 240, flashSize: 1.7, flashAlpha: 0.75, stretch: 0.1,
      beamAlpha: 0.35, beamLength: 2.2, beamHoldMs: 500, sparkles: 6,
    },
    bossEntry: {
      dropHeight: 650, fallMs: 420, stretch: 0.25, land: 0.3, landMs: 90, settleMs: 520,
      dust: 14, shakeMs: 180, shakeIntensity: 0.005, zoom: 1.05, zoomInMs: 140, zoomOutMs: 620,
    },
  },
};

// Поправки sprites.* для персонажей с ригом (config.rig.*.sprite): применяются один раз при загрузке.
// rig.<персонаж> = null оставляет цельный спрайт из sprites.* без изменений.
for (const [tex, r] of Object.entries(CONFIG.rig)) {
  if (!r?.sprite) continue;
  const { weapon, ...rest } = r.sprite, sp = CONFIG.sprites[tex];
  Object.assign(sp, rest);
  if (weapon) Object.assign(sp.weapon, weapon);
}
