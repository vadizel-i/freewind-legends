import { CONFIG } from '../config.js';
import * as sfx from '../audio/sfx.js';
import * as anim from './anim.js';
import * as fx from './fx.js';
import { opaqueBox, texOf } from './formation.js';
import { Rig, rigZero } from './rig.js';
import { Jelly, jellyEnabled } from './jelly.js';

// Персонаж = Container (тень, тело, дымка дальнего ряда, белый тон, слой fx).
// Контейнер стоит в точке опоры (ноги), масштаб = ряд, зеркало по facing.
// Поза = idle (процедурный) + act + react (твины из anim.js), см. sync().
// Персонаж с записью в config.rig собран из частей (rig.js): вместо трёх картинок тела — Container с частями.
export class Unit {
  constructor(scene, id, def, side, place) {
    this.scene = scene;
    this.id = id;
    this.def = def;
    this.side = side; // 'hero' | 'enemy'
    this.tex = texOf(def);   // у лидера — облик из config.leader.look
    this.sp = CONFIG.sprites[this.tex];
    this.maxHp = def.hp;
    this.hp = def.hp;
    this.alive = true;
    this.attackTimer = Phaser.Math.Between(0, def.attackMs * 0.6);
    this.stunUntil = 0;
    this.busyUntil = 0;
    this.baseTint = def.tint ?? null;
    this.wetUntil = 0;         // мокрый (скилл Naia): до какого времени сцены, wetSlow — доля замедления
    this.wetSlow = 0;

    // Слои позы и служебное состояние анимаций
    this.act = { x: 0, oy: 0, sx: 1, sy: 1, rot: 0 };
    this.react = { x: 0, oy: 0, sx: 1, sy: 1, rot: 0 };
    // Поза частей рига (ключи rig.js): действия и реакции — твины, idle/ходьба — процедурно (anim.rigPose)
    this.rigCfg = CONFIG.rig?.[this.tex] ?? null;
    this.rigAct = rigZero();
    this.rigReact = rigZero();
    this.rigP = rigZero();
    this.rigA = rigZero();   // буферы idle-позы (текущий режим и предыдущий при переходе)
    this.rigB = rigZero();
    this.walkClock = 0;      // часы ходьбы: идут со скоростью цикла (в марше привязаны к скорости фона)
    this.vf = 0;             // скорость вперёд, px/с (плащ отлетает назад при рывке)
    this.lastWx = null;
    this.defaultIdle = def.idle ?? CONFIG.anim.defaults[side === 'hero' ? 'hero' : def.texture] ?? 'breath';
    this.idle = { mode: this.defaultIdle, prev: null, blend: 1 };
    this.tw = new Set();
    this.actToken = 0;
    this.hitToken = 0;
    this.freezeMs = 0;
    this.shadowMul = 1;
    this.depthBias = 0;   // атакующий на время удара рисуется поверх цели в том же ряду
    this.lastStep = 0;
    // Свой темп и фаза: ничего не синхронно
    const jit = (CONFIG.anim.idle[this.defaultIdle]?.jitter ?? 0.15);
    this.tempo = 1 + Phaser.Math.FloatBetween(-jit, jit);
    this.phase = Math.random() * Math.PI * 2;
    this.idleClock = Math.random() * 1000;

    this.root = scene.add.container(place.x, place.y);
    const bodyTex = this.sp.bodyTexture ?? this.tex;
    this.body = scene.add.image(0, 0, bodyTex);
    this.haze = scene.add.image(0, 0, bodyTex).setTintFill(CONFIG.colors.haze);
    this.white = scene.add.image(0, 0, bodyTex).setTintFill(0xffffff).setAlpha(0);
    if (this.baseTint) this.body.setTint(this.baseTint);
    this.bodyScale = place.bodyScale ?? this.sp.scale * (CONFIG.formation.unitScale ?? 1);
    this.shadow = scene.add.ellipse(0, 0, 10, 10, CONFIG.colors.shadow, 1);
    this.fx = scene.add.container(0, 0); // аура, свечение
    // Ядро (sprites.*.core, страж): ореол pistachio + свечение мёда поверх ядра, ADD. charge 0..1 — разгорание
    // при замахе (anim.coreAttack); в покое ядро медленно пульсирует (syncCore).
    this.core = null;
    if (this.sp.core) {
      const ADD = Phaser.BlendModes.ADD, fam = CONFIG.colors.fam;
      this.core = {
        charge: 0,
        halo: scene.add.image(0, 0, 'fx_glow').setTint(fam.pistachio.l).setBlendMode(ADD),
        glow: scene.add.image(0, 0, 'fx_glow').setTint(fam.honey.m).setBlendMode(ADD),
      };
      this.fx.add([this.core.halo, this.core.glow]);
    }
    // Слой оружия (cutout-риг): картинка + дымка + белый тон, спереди или сзади тела
    this.wpn = { x: 0, y: 0, rot: 0, s: 1 };   // поза оружия от действий (px мира, радианы)
    this.wSpring = null;                         // состояние пружины follow-through
    this.weapon = null;
    const wcfg = this.sp.weapon;
    if (wcfg) {
      this.weapon = scene.add.image(0, 0, wcfg.texture);
      this.wHaze = scene.add.image(0, 0, wcfg.texture).setTintFill(CONFIG.colors.haze);
      this.wWhite = scene.add.image(0, 0, wcfg.texture).setTintFill(0xffffff).setAlpha(0);
    }
    // Кулак, держащий оружие (weapon.hand): сзади — вся кисть, спереди — только пальцы (обрезка),
    // между ними оружие: древко проходит сквозь хват.
    this.handBack = null;
    this.handFront = null;
    if (wcfg?.hand) {
      this.handBack = scene.add.image(0, 0, wcfg.hand.texture);
      this.handFront = scene.add.image(0, 0, wcfg.hand.texture);
    }
    const wl = this.weapon ? [this.weapon, this.wHaze, this.wWhite] : [];
    const back = wcfg?.depth === 'back';
    const hb = this.handBack ? [this.handBack] : [];
    const hf = this.handFront ? [this.handFront] : [];
    this.rig = this.rigCfg ? new Rig(scene, this, this.rigCfg) : null;
    // Слайм: сетка поверх картинки (jelly.js); картинки тела остаются невидимыми для рамок и твинов
    this.jelly = !this.rig && jellyEnabled(scene, this) ? new Jelly(scene, this) : null;
    const bodyLayers = this.rig ? [this.rig.c] : [this.body, this.haze, this.white, ...(this.jelly?.meshes ?? [])];
    // Свечение шмоток лидера (ожерелье — зелёная аура, мантия — розово-золотое) — за телом, над тенью
    this.gearGlow = [];
    if (def.leader) {
      const ADD = Phaser.BlendModes.ADD;
      this.gearGlow = ['necklace', 'mantle'].map((k) => ({ key: k, on: false, img: scene.add.image(0, 0, 'fx_glow').setBlendMode(ADD).setAlpha(0).setVisible(false) }));
    }
    const grip = this.rig?.gripC ? [this.rig.gripC] : [];
    this.root.add([this.shadow, ...this.gearGlow.map((g) => g.img), ...(back ? wl : []), ...bodyLayers, ...hb, ...(back ? [] : wl), ...grip, ...hf, this.fx]);
    this.wPhase = Math.random() * Math.PI * 2;
    this.hpBar = scene.add.graphics();
    this.hpShownAt = -Infinity;   // когда последний раз получил урон (полоска HP видна после урона)

    this.applySprite();
    // Лидер: посох и скилл — от экипировки (config.leader.weapon)
    this.weaponKey = null;
    this.weaponRig = null;
    // Экипировка: в бою — из state (scene.loadout), в ?lab — config.leader
    const lo = scene.loadout ?? CONFIG.leader;
    if (def.leader && this.weapon) this.equipWeapon(lo.weapon);
    if (def.leader) this.setGear(lo);
    this.setPlace(place);
    this.sync(0);
  }

  // Пересчитать нормализацию спрайта (вызывается и из ?lab).
  applySprite() {
    this.sp = CONFIG.sprites[this.tex];
    for (const im of this.layers) im.setOrigin(this.sp.footX, this.sp.footY);
  }

  get layers() { return [this.body, this.haze, this.white]; }
  get weaponLayers() { return this.weapon ? [this.weapon, this.wHaze, this.wWhite] : []; }
  // Всё, что тускнеет/белеет вместе с телом
  get bodyParts() {
    return [this.body, ...(this.rig?.mains ?? []), this.weapon, this.handBack, this.handFront].filter(Boolean);
  }
  // Прозрачность: у рига — на Container целиком (перекрытия частей не просвечивают)
  get alphaParts() {
    return [this.rig?.c ?? this.body, this.rig?.gripC, this.weapon, this.handBack, this.handFront].filter(Boolean);
  }
  get hazeParts() { return [this.haze, ...(this.rig?.hazes ?? []), ...(this.weapon ? [this.wHaze] : [])]; }
  get whiteParts() { return [this.white, ...(this.rig?.whites ?? []), ...(this.weapon ? [this.wWhite] : [])]; }
  // Снять тон выбывания (затемнение частей рига возвращается)
  clearTints() {
    this.bodyParts.forEach((b) => b.clearTint());
    this.rig?.restoreTints();
  }

  // Мокрый (скилл Naia): оттенок anim.wet.tint, капли и пузырьки, движение и атаки медленнее на slow (см. BattleScene)
  setWet(ms, slow) {
    if (!this.alive) return;
    this.wetUntil = this.scene.time.now + ms;
    this.wetSlow = slow;
    if (!this.wet) {
      this.wet = true; this.wetClock = 0; this.bubbleClock = 0; this.applyTint();
      // Намок: тихий высокий всплеск чуть после удара сгустка (не сливается с его splash)
      sfx.play('splash', { volume: CONFIG.sfx.wetVolume, rate: 1.35, delay: 140 });
    }
  }
  isWet(now = this.scene.time.now) { return !!this.wet && now < this.wetUntil; }
  // Множитель скорости (1 — обычная)
  get speedMul() { return this.isWet() ? 1 - this.wetSlow : 1; }

  // Тон тела: базовый (def.tint) × мокрый (умножение по каналам)
  applyTint() {
    const mul = (a, b) => ['r', 'g', 'b'].reduce((acc, _, i) => {
      const sh = 16 - i * 8;
      return acc | ((Math.round((((a >> sh) & 255) * ((b >> sh) & 255)) / 255)) << sh);
    }, 0);
    let t = this.baseTint;
    if (this.wet) t = t === null ? CONFIG.anim.wet.tint : mul(t, CONFIG.anim.wet.tint);
    for (const b of this.bodyParts) t === null ? b.clearTint() : b.setTint(t);
  }

  // Капли стекают вниз, пузырьки поднимаются; по окончании оттенок снимается
  syncWet(dt) {
    if (!this.alive || !this.isWet()) { this.wet = false; if (this.alive) this.applyTint(); return; }
    const W = CONFIG.anim.wet, s = this.scene, h = this.height, half = (this.body.width * this.bodyScale * this.rowScale) * 0.3;
    const dusk = CONFIG.colors.fam.dusk, p = CONFIG.anim.projectiles.water;
    this.wetClock += dt;
    this.bubbleClock += dt;
    if (this.wetClock >= W.dripMs) {
      this.wetClock = 0;
      const x = this.x + Phaser.Math.FloatBetween(-half, half), y = this.y - h * Phaser.Math.FloatBetween(0.25, 0.8);
      fx.puff(s, 'fx_drop', x, y, { size: W.dripSize, tint: p.color, alpha: 0.85, depth: this.y + 3, rotation: Math.PI / 2, add: false },
        { y: y + Phaser.Math.Between(W.dripFall[0], W.dripFall[1]), alpha: 0, scaleX: '*=1.3', scaleY: '*=0.7', duration: Phaser.Math.Between(420, 560), ease: 'Quad.In' });
    }
    if (this.bubbleClock >= W.bubbleMs) {
      this.bubbleClock = 0;
      const x = this.x + Phaser.Math.FloatBetween(-half, half), y = this.y - h * Phaser.Math.FloatBetween(0.3, 0.7);
      fx.puff(s, 'fx_glow', x, y, { size: W.bubbleSize, tint: dusk.l, alpha: 0.8, depth: this.y + 3 },
        { y: y - Phaser.Math.Between(20, 36), x: x + Phaser.Math.Between(-6, 6), alpha: 0, scale: '*=1.4', duration: Phaser.Math.Between(560, 760), ease: 'Sine.Out' });
    }
  }

  // Сменить текстуру оружия (экипировка: staff_wood → staff_wind и т.д.)
  setWeaponTexture(key) {
    for (const im of this.weaponLayers) im.setTexture(key);
  }

  // Надеть оружие из config.weapons: текстура + поправки рига (pivot/tip под эту картинку).
  // key = null — без оружия (новый игрок, SPEC §14): посох скрыт, ability = null, бьёт кулаком (anim.punch).
  equipWeapon(key) {
    if (!this.weapon) return;
    const w = CONFIG.weapons[key];
    this.armed = !!w;
    for (const im of this.weaponLayers) im.setVisible(this.armed);
    this.handBack?.setVisible(this.armed);
    this.handFront?.setVisible(this.armed);
    // Без посоха — рука без отверстия под древко (cfg.alt.bare), с посохом — обычная
    this.rig?.swap('armFront', this.armed ? null : 'bare');
    if (!w) { this.weaponKey = null; this.weaponRig = null; return; }
    this.weaponKey = key;
    this.weaponRig = w.rig;
    this.setWeaponTexture(w.texture);
  }

  // Шмотки лидера на виду (config.leader: costume — плащ cape_<костюм> за торсом, necklace — ожерелье на груди):
  // части рига + свечение за телом (anim.gear: ожерелье — зелёная аура, мантия — розово-золотое).
  setGear({ costume = null, necklace = null } = {}) {
    this.rig?.setGear({ costume, necklace: !!necklace });
    for (const g of this.gearGlow) {
      g.on = g.key === 'necklace' ? !!necklace : costume === g.key;
      g.img.setVisible(g.on);
    }
  }

  // Свечение шмоток: эллипс за телом на высоте груди, мягкий пульс по idle-часам
  syncGearGlow() {
    const G = CONFIG.anim.gear, H = this.body.height * this.sp.footY * this.bodyScale;
    for (const g of this.gearGlow) {
      if (!g.on) continue;
      const c = G[g.key];
      const k = 0.5 + 0.5 * Math.sin((this.idleClock / c.pulseMs) * Math.PI * 2 + this.phase + (g.key === 'mantle' ? 1.7 : 0));
      const size = H * c.size * (1 + c.pulseSize * k);
      g.img.setTint(c.color).setPosition(0, -H * c.y).setScale((size * c.widthMul) / 64, size / 64)
        .setAlpha(this.alive ? c.alpha * (0.75 + 0.25 * k) : 0);
    }
  }

  // Риг оружия: sprites.*.weapon + поправки надетого оружия (ползунки ?lab меняют sprites.*.weapon вживую)
  get wcfg() {
    const base = this.sp.weapon;
    return this.weaponRig ? { ...base, ...this.weaponRig } : base;
  }

  // Способность карточки: у лидера — скилл надетого оружия, у остальных — def.ability
  get ability() {
    return this.def.leader ? CONFIG.weapons[this.weaponKey]?.skill ?? null : this.def.ability;
  }

  // place: { x, y, row, bodyScale? } — row = formation.depthOf(): { t, y, scale, haze }
  setPlace(place) {
    // Уничтоженный враг может ещё лежать в scene.enemies (после конца боя список не чистится) — ресайз его пропускает
    if (!this.root.active) return;
    this.x = place.x;
    this.y = place.y;
    this.row = place.row;
    if (place.bodyScale && place.bodyScale !== this.bodyScale) this.bodyScale = place.bodyScale;
    const sw = (this.rigCfg?.torso.shadowWidth ?? this.body.width) * this.bodyScale * (this.side === 'enemy' ? 0.9 : 0.7);
    if (sw !== this.shadowW) { this.shadowW = sw; this.shadow.setSize(sw, sw * 0.24); }
    if (this.alive) this.hazeParts.forEach((h) => h.setAlpha(this.row.haze));
  }

  get facingDir() { return this.side === 'hero' ? 1 : -1; } // куда должен смотреть в мире
  get rowScale() { return this.row.scale; }
  // Видимая высота в мире (от ног до макушки)
  get height() { return this.body.height * this.sp.footY * this.bodyScale * this.rowScale; }
  get hpRatio() { return this.hp / this.maxHp; }
  get sprite() { return this.root; }
  isBusy(now) { return now < this.busyUntil; }

  damage(amount, { crit = false, from = null, big = false } = {}) {
    if (!this.alive) return;
    // Первые походы проиграть нельзя (config.meta.noLoseRuns): герой не падает ниже 1 HP
    const floor = this.side === 'hero' && this.scene.noLose ? 1 : 0;
    this.hp = Math.max(floor, this.hp - amount);
    this.hpShownAt = this.scene.time.now;
    fx.floatNumber(this.scene, this.x, this.y - this.height - 10, `${Math.round(amount)}`, big ? 'big' : crit ? 'crit' : 'dmg');
    if (this.hp <= 0) { anim.hitStop([this, from], CONFIG.anim.hit.hitStopMs); this.die(); return; }
    anim.hit(this, { from, crit });
  }

  // quiet — без всплывающей цифры (реген ожерелья)
  heal(amount, { quiet = false } = {}) {
    if (!this.alive) return 0;
    const before = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + amount);
    const got = this.hp - before;
    if (got > 0 && !quiet) fx.floatNumber(this.scene, this.x, this.y - this.height - 10, `+${Math.round(got)}`, 'heal');
    return got;
  }

  die() {
    this.alive = false;
    this.hpBar.clear();
    if (this.side === 'hero') { anim.knockout(this); return; }
    // Смерть врага: сплющивание, исчезновение, всплеск; искры удачи запускает сцена
    this.scene.onEnemyDeath?.(this);
    anim.enemyDeath(this).then(() => this.destroy());
  }

  destroy() {
    for (const t of this.tw) t.stop();
    this.root.destroy();
    this.hpBar.destroy();
  }

  sync(dt) {
    if (!this.root.active) return;
    // Часы idle идут со скоростью сцены и стоят во время hit-stop
    const ts = this.scene.tweens.timeScale;
    if (this.freezeMs > 0) this.freezeMs -= dt * ts;
    else this.idleClock += dt * ts * this.speedMul;   // мокрый — и покой медленнее
    if (this.wet) this.syncWet(dt * ts);

    const io = anim.idleOffsets(this);
    const a = this.act, r = this.react;
    const oy = io.oy + a.oy + r.oy;
    const sx = io.sx * a.sx * r.sx;
    const sy = io.sy * a.sy * r.sy;
    const rot = io.rot + a.rot + r.rot;
    const mirror = this.facingDir * this.sp.facing;
    const rs = this.rowScale;
    this.root.setPosition(this.x + a.x + r.x, this.y);
    this.root.setScale(rs * mirror, rs);
    this.root.setDepth(this.y + this.depthBias);
    if (this.rig) {
      // Скорость вперёд (сглаженная): по ней плащ отлетает назад. Часы ходьбы — со скоростью марша.
      const wx = this.x + a.x + r.x;
      if (this.lastWx !== null && dt > 0) {
        const v = Phaser.Math.Clamp(((wx - this.lastWx) / (dt * ts)) * 1000 * this.facingDir, -800, 800);
        this.vf += (v - this.vf) * 0.35;
      }
      this.lastWx = wx;
      if (this.freezeMs <= 0) this.walkClock += dt * ts * anim.gaitRate(this);
      this.rig.apply(anim.rigPose(this, io), { oy: oy / rs, sx, sy, rot: rot * this.sp.facing }, dt, this.bodyScale, this.sp.facing, this.vf);
    } else {
      for (const im of this.layers) {
        im.setPosition(0, oy / rs);
        im.setScale(this.bodyScale * sx, this.bodyScale * sy);
        im.rotation = rot * this.sp.facing;
      }
      if (this.jelly) this.jelly.sync(dt);
    }
    if (this.weapon) this.syncWeapon(dt, oy / rs, sx, sy, rot);
    if (this.core) this.syncCore();
    if (this.gearGlow.length) this.syncGearGlow();
    // Тень меньше и бледнее с высотой
    const lift = Phaser.Math.Clamp(-oy / 50, 0, 1);
    this.shadow.setScale(1 - lift * 0.4);
    this.shadow.setAlpha(0.38 * (1 - lift * 0.55) * io.shadow * this.shadowMul);
    this.drawHp(oy, sy);
  }

  // Оружие: точка хвата следует за телом (поворот, сжатие), угол и сдвиг догоняют пружиной.
  syncWeapon(dt, by, sx, sy, rot) {
    const w = this.wcfg, f = w.follow, sp = this.sp, b = this.body;
    const DEG = Math.PI / 180;
    const br = rot * sp.facing;                       // поворот тела в локальных координатах
    // Хват в локальных координатах тела (до поворота)
    // У рига хват едет вместе с торсом (наклон, подскок), а щит дополнительно поворачивается вместе с ним
    let lx, ly, lean = 0;
    if (this.rig?.holder) {
      // Оружие в кулаке части-держателя (armFront): хват едет и поворачивается вместе с рукой
      const q = this.rig.holdPoint(this.holdQ ??= {});
      // armFollow — доля поворота руки, которую повторяет оружие (кисть): посох в замахе не крутится вместе с рукой
      lx = q.x * this.bodyScale * sx; ly = q.y * this.bodyScale * sy; lean = q.r * (w.armFollow ?? 1);
    } else if (this.rig) {
      const q = this.rig.torsoPoint(w.grip.x, w.grip.y);
      lx = q.x * this.bodyScale * sx; ly = q.y * this.bodyScale * sy; lean = this.rig.t.r;
    } else {
      lx = (w.grip.x - sp.footX * b.width) * this.bodyScale * sx;
      ly = (w.grip.y - sp.footY * b.height) * this.bodyScale * sy;
    }
    const c = Math.cos(br), s = Math.sin(br);
    const tx = lx * c - ly * s;
    const ty = lx * s + ly * c + by;
    const sway = f.swayDeg * DEG * Math.sin((this.idleClock / f.swayMs) * Math.PI * 2 + this.wPhase);
    // Пружина (полунеявный Эйлер), dt в секундах
    let trot = br + lean + (w.angle * DEG + this.wpn.rot + sway) * sp.facing;
    const st = this.wSpring ??= { x: tx, y: ty, r: trot, vx: 0, vy: 0, vr: 0 };
    // Цель угла — ближайшая к текущему (без оборота через ±180°)
    trot = st.r + Phaser.Math.Angle.Wrap(trot - st.r);
    const h = Math.min(0.05, (dt * this.scene.tweens.timeScale) / 1000);
    if (this.freezeMs <= 0 && h > 0) {
      const k = f.stiffness, d = 2 * f.damping * Math.sqrt(k);
      // Подшаги: при длинном кадре (телефон, просадка fps) один шаг жёсткой пружины неустойчив
      // и оружие «разносит». Делим кадр на шаги не длиннее anim.springMaxStep.
      const n = Math.ceil(h / CONFIG.anim.springMaxStep), hs = h / n;
      for (let i = 0; i < n; i++) {
        st.vx += (k * (tx - st.x) - d * st.vx) * hs; st.x += st.vx * hs;
        st.vy += (k * (ty - st.y) - d * st.vy) * hs; st.y += st.vy * hs;
        st.vr += (k * (trot - st.r) - d * st.vr) * hs; st.r += st.vr * hs;
      }
      // Сдвиг отстаёт не больше maxLagPx, чтобы оружие не уходило из руки
      const m = f.maxLagPx / Math.max(0.01, this.bodyScale);
      st.x = Phaser.Math.Clamp(st.x, tx - m, tx + m);
      st.y = Phaser.Math.Clamp(st.y, ty - m, ty + m);
    }
    // rigid: кулак нарисован в теле, а оружие отдельно — ось оружия всегда точно в руке,
    // оружие может только поворачиваться (запаздывание по углу остаётся)
    if (w.rigid) { st.x = tx; st.y = ty; st.vx = 0; st.vy = 0; }
    // В кулаке части рига оружие не отрывается от руки: сдвиги действий (wpn.x/y) двигает сама рука
    const free = !w.rigid && !this.rig?.holder;
    const rs = this.rowScale;
    const px = st.x + (free ? (this.wpn.x * sp.facing) / rs : 0);
    const py = st.y + (free ? this.wpn.y / rs : 0);
    const scl = w.scale * this.bodyScale * this.wpn.s;
    for (const im of this.weaponLayers) {
      im.setOrigin(w.pivot.x, w.pivot.y).setPosition(px, py).setScale(scl).setRotation(st.r);
    }
    if (this.handBack) this.syncHand(w, px, py, br, st.r, (w.angle * DEG) * sp.facing);
  }

  // Свечение ядра: стоит на точке core тела (следует за наклоном и сжатием), пульс по idle-часам.
  syncCore() {
    const C = CONFIG.anim.coreAttack, c = this.sp.core, b = this.body, k = this.core;
    const p = b.getLocalTransformMatrix().transformPoint(c.x * b.width - b.displayOriginX, c.y * b.height - b.displayOriginY);
    const pulse = 0.5 + 0.5 * Math.sin((this.idleClock / C.pulseMs) * Math.PI * 2 + this.phase);
    const ch = k.charge, s = this.bodyScale;
    const gSize = (C.pulseSize * (0.92 + 0.16 * pulse) + C.chargeSize * ch) * s;
    const hSize = (C.haloSize * (0.95 + 0.1 * pulse) + C.chargeSize * 1.6 * ch) * s;
    k.glow.setPosition(p.x, p.y).setScale(gSize / k.glow.width)
      .setAlpha(Math.min(1, Phaser.Math.Linear(C.pulseMin, C.pulseMax, pulse) + ch * C.chargeAlpha));
    k.halo.setPosition(p.x, p.y).setScale(hSize / k.halo.width)
      .setAlpha(Math.min(1, C.haloAlpha * (0.7 + 0.3 * pulse) + ch * C.chargeAlpha));
  }

  // Кулак стоит на оси оружия; поворачивается вместе с телом и на долю follow — вслед за оружием.
  syncHand(w, px, py, br, wr, restOff) {
    const h = w.hand, sp = this.sp, DEG = Math.PI / 180;
    const tex = this.handBack.frame;
    const r = br + h.angle * DEG * sp.facing + h.follow * (wr - br - restOff);
    const scl = h.scale * this.bodyScale;
    const ox = h.pivot.x / tex.width, oy = h.pivot.y / tex.height;
    this.handBack.setOrigin(ox, oy).setPosition(px, py).setScale(scl).setRotation(r);
    this.handFront.setOrigin(ox, oy).setPosition(px, py).setScale(scl).setRotation(r)
      .setCrop(0, h.frontCrop.top, tex.width, h.frontCrop.bottom - h.frontCrop.top);
  }

  // Рамка тела в мире для ?lab (перетаскивание, отладка): у рига — торс вместе с частями
  bodyBounds() {
    const r = this.body.getBounds();
    if (this.rig) for (const p of this.rig.parts) if (!p.hidden) Phaser.Geom.Rectangle.Union(r, p.main.getBounds(), r);
    return r;
  }

  // Непрозрачная рамка тела (+ оружие) в мире, px; pad — отступ со всех сторон.
  frameRect(pad = 0) {
    const box = opaqueBox(this.scene, this.body.texture.key);
    const s = this.bodyScale * this.rowScale, m = this.facingDir * this.sp.facing;
    const ox = this.sp.footX * box.texW, oy = this.sp.footY * box.texH;
    const a = (box.x0 - ox) * s * m, b = (box.x1 - ox) * s * m;
    const r = new Phaser.Geom.Rectangle(this.x + Math.min(a, b), this.y + (box.y0 - oy) * s, Math.abs(b - a), box.h * s);
    if (this.weapon?.visible) Phaser.Geom.Rectangle.Union(r, this.weapon.getBounds(), r);
    return Phaser.Geom.Rectangle.Inflate(r, pad, pad);
  }

  // Зазор между краями силуэтов по x в сторону взгляда (отрицательный — заходят друг в друга).
  edgeGapTo(o) {
    const a = this.frameRect(), b = o.frameRect();
    return this.facingDir > 0 ? b.x - a.right : a.x - b.right;
  }

  // Точка в пикселях текстуры объекта → мир
  worldOf(img, x, y) {
    const p = img.getWorldTransformMatrix().transformPoint(x - img.displayOriginX, y - img.displayOriginY);
    return { x: p.x, y: p.y };
  }
  // Навершие оружия (снаряды и свечение стартуют отсюда); без оружия — null
  get tipWorld() {
    const w = this.wcfg;
    return this.weapon && w.tip ? this.worldOf(this.weapon, w.tip.x, w.tip.y) : null;
  }
  // Ядро в груди (sprites.*.core) в мире: отсюда сгусток атаки стража; без core — null
  get coreWorld() {
    const c = this.sp.core;
    return c ? this.worldOf(this.body, c.x * this.body.width, c.y * this.body.height) : null;
  }
  get gripWorld() {
    const w = this.wcfg;
    if (this.weapon && this.rig?.holder) {
      const q = this.rig.holdPoint();
      const p = this.rig.c.getWorldTransformMatrix().transformPoint(q.x, q.y);
      return { x: p.x, y: p.y };
    }
    return this.weapon ? this.worldOf(this.body, w.grip.x, w.grip.y) : null;
  }

  drawHp(oy, sy) {
    const g = this.hpBar;
    g.clear();
    if (!this.alive) return;
    const B = CONFIG.hud.hpBar;
    // Видна после урона showMs, потом гаснет за fadeMs (Sine)
    const t = this.scene.time.now - this.hpShownAt;
    const a = t < B.showMs ? 1 : 1 - Phaser.Math.Easing.Sine.In(Math.min(1, (t - B.showMs) / B.fadeMs));
    if (a <= 0.01) return;
    const w = (this.side === 'enemy' ? B.enemyW : B.heroW) * this.rowScale, h = B.height;
    const x = this.x - w / 2;
    const y = this.y - this.height * sy + oy - B.offsetY;
    g.setDepth(this.y + 2000);
    g.fillStyle(CONFIG.colors.hpBack, 0.85 * a).fillRoundedRect(x - 2, y - 2, w + 4, h + 4, (h + 4) / 2);
    const fill = this.side === 'hero' ? CONFIG.colors.heroHp : CONFIG.colors.enemyHp;
    if (this.hp > 0) g.fillStyle(fill, a).fillRoundedRect(x, y, Math.max(h, w * this.hpRatio), h, h / 2);
  }
}
