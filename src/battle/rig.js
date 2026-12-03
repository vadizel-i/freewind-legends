import { CONFIG } from '../config.js';

// Общий риг из частей (config.rig, docs/TASK_anim3.md §0). Один код для всех: Haldor, потом Aren, Naia, мобы.
// Сборка = Container в точке опоры юнита (0,0 = foot), масштаб bodyScale, внутри плоский список Image
// (часть + её дымка + белый тон) в порядке depth. Поза — плоский объект P с ключами RIG_KEYS (px мира как у act.oy,
// градусы; «вперёд» = в сторону взгляда арта), приходит из anim.js (idle/ходьба + act + react).
//   tx, ty, tr — сдвиг и наклон торса вперёд (вокруг бедра torso.hip), его точки крепления едут вместе с ним;
//   <role>     — качание части вперёд (+) вокруг её pivot;  <role>Y — подъём/опускание части в px.
// Часть с hold (px текстуры части, кулак) держит оружие юнита: Unit.syncWeapon ставит его хват в holdPoint().
// alt — запасные картинки части ({ имя: { texture, pivot, hold, grip, angle, attach, scale } }), swap(role, имя)
// подменяет (рука на выпаде, вариант плаща). gear — шмотки лидера (плащ костюма, ожерелье), setGear показывает их.
// grip (у части с hold) / crop — обрезка по строкам текстуры: пальцы поверх древка; торс без подола.
// Части с пружиной (config.anim.rig.spring[role]) догоняют цель с запаздыванием и затуханием; подшаги не длиннее
// anim.springMaxStep, поэтому на телефоне при 20 fps ничего не болтается.

const DEG = Math.PI / 180;

export const RIG_ROLES = ['legA', 'legB', 'armBack', 'armFront', 'cape', 'hem', 'wingA', 'wingB', 'armL', 'armR', 'club'];
export const RIG_KEYS = ['tx', 'ty', 'tr', ...RIG_ROLES, ...RIG_ROLES.map((r) => `${r}Y`)];
export const rigZero = (o = {}) => { for (const k of RIG_KEYS) o[k] = 0; return o; };
// out += p × k (по всем ключам)
export const rigAdd = (out, p, k = 1) => { for (const key of RIG_KEYS) out[key] += p[key] * k; return out; };

const LEG_ROLES = new Set(['legA', 'legB']);

export class Rig {
  constructor(scene, unit, cfg) {
    this.unit = unit;
    this.cfg = cfg;
    this.c = scene.add.container(0, 0);
    this.t = { x: 0, y: 0, r: 0 };           // поза торса в последнем кадре (art px, радианы · facing)
    this.cos = 1; this.sin = 0;
    const T = cfg.torso;
    // Торс — те же три картинки, что у цельного спрайта (тело, дымка, белый тон)
    const entries = [{ role: 'torso', depth: T.depth ?? 10, imgs: [unit.body, unit.haze, unit.white] }];
    // Торс без подола (обрезка снизу: подол — отдельная часть из той же текстуры, качается при ходьбе)
    if (T.crop) for (const im of entries[0].imgs) Rig.crop(im, T.crop);
    // Шмотки лидера (cfg.gear): костюм — часть cape с вариантами (alt по ключу костюма), ожерелье — часть necklace.
    // Без надетой вещи часть скрыта (setGear).
    const all = [...cfg.parts];
    const G = cfg.gear;
    if (G?.costume) {
      const [first] = Object.values(G.costume);
      all.push({ role: 'cape', ...first, alt: G.costume, gear: 'costume' });
    }
    if (G?.necklace) all.push({ role: 'necklace', ...G.necklace, gear: 'necklace' });
    this.parts = [];
    const triple = (key) => {
      const main = scene.add.image(0, 0, key);
      const haze = scene.add.image(0, 0, key).setTintFill(CONFIG.colors.haze);
      const white = scene.add.image(0, 0, key).setTintFill(0xffffff).setAlpha(0);
      return [main, haze, white];
    };
    for (const p of all) {
      const [main, haze, white] = triple(p.texture);
      // Точка вращения (pivot — px части; при отражении по X зеркалим и её)
      const part = { cfg: p, main, haze, white, imgs: [main, haze, white], spring: null, alt: null, hidden: false };
      this.setPivot(part);
      if (p.crop) for (const im of part.imgs) Rig.crop(im, p.crop);
      // Ожерелье: «вариант» — сам объект config (ползунки ?lab правят его напрямую)
      if (p.gear === 'necklace') part.alt = G.necklace;
      if (p.hold) this.holder = part;
      this.parts.push(part);
      entries.push({ role: p.role, depth: p.depth ?? 0, imgs: part.imgs });
    }
    // Пальцы кулака-держателя поверх оружия (grip — полоса строк текстуры руки): древко проходит сквозь хват.
    // Отдельный Container с тем же преобразованием, что у сборки; Unit кладёт его над слоем оружия.
    this.gripC = null;
    if (this.holder?.cfg.grip) {
      const imgs = triple(this.holder.cfg.texture);
      this.grip = { main: imgs[0], haze: imgs[1], white: imgs[2], imgs };
      this.gripC = scene.add.container(0, 0, imgs);
      this.syncGripTexture();
    }
    this.restoreTints();
    entries.sort((a, b) => a.depth - b.depth);
    this.order = entries.flatMap((e) => e.imgs);
    this.c.add(this.order);
  }

  // Кулак (низ картинки руки, на tipPx выше края) в мировых координатах — для следа удара
  fistWorld(role = 'armFront', tipPx = 28) {
    const part = this.parts.find((p) => p.cfg.role === role);
    if (!part) return null;
    const pv = part.alt?.pivot ?? part.cfg.pivot;
    return part.main.getWorldTransformMatrix().transformPoint(0, part.main.height - tipPx - pv.y, {});
  }

  // Своя пружина части на время действия (жёстче общей, чтобы рука успевала за быстрым выпадом); cfg = false — без пружины (рука строго по твину), null — общая
  setSpring(role, cfg) {
    const part = this.parts.find((p) => p.cfg.role === role);
    if (part) part.springOv = cfg;
  }

  // Рука поверх торса на время действия (удар кулаком: кулак летит вперёд мимо груди); off — порядок по depth конфига
  setFront(role, on) {
    const part = this.parts.find((p) => p.cfg.role === role);
    if (!part || !this.c.scene) return;
    if (part.keepFront) on = true;   // постоянно поверх торса (alt.front): голая рука иначе уходит под тело
    if (!!part.front === on) return;
    part.front = on;
    if (on) part.imgs.forEach((im) => this.c.bringToTop(im));
    else {
      this.c.removeAll();
      this.c.add(this.order);
      for (const p of this.parts) if (p.front) p.imgs.forEach((im) => this.c.bringToTop(im));
    }
  }

  // Показать только строки [top, bottom) текстуры (px); bottom по умолчанию — до низа
  static crop(im, c) {
    const top = c.top ?? 0, bottom = c.bottom ?? im.frame.height;
    im.setCrop(0, top, im.frame.width, bottom - top);
  }

  // Пальцы: та же текстура, что у руки-держателя сейчас (подмена alt), обрезанная по grip
  syncGripTexture() {
    if (!this.grip) return;
    const h = this.holder, key = h.alt?.texture ?? h.cfg.texture;
    const g = h.alt ? h.alt.grip : h.cfg.grip;
    for (const im of this.grip.imgs) {
      im.setTexture(key).setOrigin(h.main.originX, h.main.originY).setFlipX(h.main.flipX);
      if (g) Rig.crop(im, g); else im.setCrop(0, 0, 0, 0);
    }
  }

  // Надеть шмотки: costume — ключ варианта cfg.gear.costume (null — без плаща), necklace — есть ли ожерелье
  setGear({ costume = null, necklace = false } = {}) {
    for (const part of this.parts) {
      const g = part.cfg.gear;
      if (!g) continue;
      const on = g === 'costume' ? !!(costume && part.cfg.alt?.[costume]) : !!necklace;
      if (g === 'costume' && on) this.swap(part.cfg.role, costume);
      part.hidden = !on;
      for (const im of part.imgs) im.setVisible(on);
    }
  }

  // Точка вращения (pivot — px части; при отражении по X зеркалим и её). Вызывается и из ?lab после правки pivot.
  setPivot(part) {
    const p = part.cfg, a = part.alt, w = part.main.width, h = part.main.height;
    const pv = a?.pivot ?? p.pivot;
    const ox = (p.mirror ? w - pv.x : pv.x) / w, oy = pv.y / h;
    for (const im of part.imgs) im.setOrigin(ox, oy).setFlipX(!!p.mirror);
  }
  refreshPivots() { this.parts.forEach((p) => this.setPivot(p)); this.syncGripTexture(); }

  // Подменить картинку части на запасную из cfg.alt (name = null — вернуть основную)
  swap(role, name) {
    const part = this.parts.find((p) => p.cfg.role === role);
    if (!part) return;
    const alt = name ? part.cfg.alt?.[name] : null;
    if (alt === part.alt) return;
    part.alt = alt;
    part.keepFront = !!alt?.front;
    this.setFront(role, part.keepFront);
    const key = alt?.texture ?? part.cfg.texture;
    for (const im of part.imgs) im.setTexture(key);
    this.setPivot(part);
    if (part === this.holder) this.syncGripTexture();
  }

  // Точка кулака части-держателя в координатах контейнера и её поворот относительно покоя (радианы, · facing)
  holdPoint(out = {}) {
    const part = this.holder, c = part.cfg, a = part.alt, im = part.main;
    const hold = a?.hold ?? c.hold, pv = a?.pivot ?? c.pivot;
    const sc = im.scaleX, m = c.mirror ? -1 : 1;
    const lx = (hold.x - pv.x) * m * sc, ly = (hold.y - pv.y) * sc;
    const cs = Math.cos(im.rotation), sn = Math.sin(im.rotation);
    out.x = im.x + lx * cs - ly * sn;
    out.y = im.y + lx * sn + ly * cs;
    // Phaser держит rotation в ±180°: рука вверх переходит через стык — разницу заворачиваем обратно
    out.r = Phaser.Math.Angle.Wrap(im.rotation - ((a?.angle ?? c.angle ?? 0) * DEG) * this.facing);
    return out;
  }

  // Точка опоры в px текстуры торса: из sprites.*.footX/footY (их же двигают ползунки ?lab)
  get foot() {
    const b = this.unit.body, sp = this.unit.sp;
    return { x: sp.footX * b.width, y: sp.footY * b.height };
  }

  // Картинки частей (без торса): тон нокаута, прозрачность, дымка, белая вспышка
  get mains() { return [...this.parts.map((p) => p.main), ...(this.grip ? [this.grip.main] : [])]; }
  get hazes() { return [...this.parts.map((p) => p.haze), ...(this.grip ? [this.grip.haze] : [])]; }
  get whites() { return [...this.parts.map((p) => p.white), ...(this.grip ? [this.grip.white] : [])]; }

  // Затемнение частей (shade 0..1) — после очистки тона (возрождение)
  restoreTints() {
    const parts = this.grip ? [...this.parts, { cfg: this.holder.cfg, main: this.grip.main }] : this.parts;
    for (const p of parts) {
      const sh = p.cfg.shade;
      if (sh) p.main.setTint(Phaser.Display.Color.GetColor(255 * (1 - sh), 255 * (1 - sh), 255 * (1 - sh)));
      else p.main.clearTint();
    }
  }

  // Точка текстуры торса (px) → координаты контейнера (art px от точки опоры) с учётом позы торса
  torsoPoint(px, py, out = {}) {
    const F = this.foot, H = this.cfg.torso.hip;
    const qx = px - F.x - (H.x - F.x), qy = py - F.y - (H.y - F.y);
    out.x = (H.x - F.x) + this.cos * qx - this.sin * qy + this.t.x;
    out.y = (H.y - F.y) + this.sin * qx + this.cos * qy + this.t.y;
    return out;
  }

  // Расставить части по позе P (px мира) для общей позы юнита g = { oy, sx, sy, rot } и кадра dt (мс)
  apply(P, g, dt, bodyScale, facing, vf) {
    const u = this.unit, F = this.foot;
    const k = 1 / bodyScale;
    this.facing = facing;
    this.c.setPosition(0, g.oy).setScale(bodyScale * g.sx, bodyScale * g.sy).setRotation(g.rot);
    this.gripC?.setPosition(0, g.oy).setScale(bodyScale * g.sx, bodyScale * g.sy).setRotation(g.rot);
    // Поза торса
    const tr = P.tr * DEG * facing;
    this.cos = Math.cos(tr); this.sin = Math.sin(tr);
    this.t.x = P.tx * k * facing; this.t.y = P.ty * k; this.t.r = tr;
    // Торс: картинка стоит в точке опоры, поворот вокруг бедра ⇒ позиция = T(0,0)
    const p0 = this.torsoPoint(F.x, F.y, this.scratch ??= {});
    for (const im of [u.body, u.haze, u.white]) im.setPosition(p0.x, p0.y).setRotation(tr);
    // Пружины: шаг не длиннее springMaxStep, во время hit-stop стоят
    const ts = u.scene.tweens.timeScale;
    const h = u.freezeMs > 0 ? 0 : Math.min(0.05, (dt * ts) / 1000);
    const R = CONFIG.anim.rig, maxStep = CONFIG.anim.springMaxStep;
    const n = h > 0 ? Math.ceil(h / maxStep) : 0, hs = n ? h / n : 0;
    for (const part of this.parts) {
      const c = part.cfg, role = c.role;
      const sign = c.sign ?? -1;
      const inherit = c.inherit ?? !LEG_ROLES.has(role);
      if (part.hidden) continue;
      const at = part.alt?.attach ?? c.attach;
      const pos = this.torsoPoint(at.x, at.y, this.scratch2 ??= {});
      let ang = (part.alt?.angle ?? c.angle ?? 0) * DEG + sign * (P[role] ?? 0) * DEG + (inherit ? P.tr * DEG : 0);
      const sp = part.springOv === false ? null : (part.springOv ?? R.spring[role]);
      if (sp) {
        // Сопротивление при движении вперёд (плащ отлетает назад): цель сдвигается против скорости
        const drag = (R.drag[role] ?? 0) * Phaser.Math.Clamp(vf, -R.dragMaxSpeed, R.dragMaxSpeed);
        const target = ang - sign * drag * DEG;
        const st = part.spring ??= { r: target, v: 0 };
        if (n) {
          const kk = sp.stiffness, d = 2 * sp.damping * Math.sqrt(kk);
          for (let i = 0; i < n; i++) { st.v += (kk * (target - st.r) - d * st.v) * hs; st.r += st.v * hs; }
          const m = sp.maxDeg * DEG;
          st.r = Phaser.Math.Clamp(st.r, target - m, target + m);
        }
        ang = st.r;
      }
      // Предел качания от покоя (range, °): дальше у части виден шов
      if (c.range != null) {
        const rest = (part.alt?.angle ?? c.angle ?? 0) * DEG + (inherit ? P.tr * DEG : 0), m = c.range * DEG;
        ang = Phaser.Math.Clamp(ang, rest - m, rest + m);
      }
      const y = pos.y + (P[`${role}Y`] ?? 0) * k;
      const rot = ang * facing, sc = part.alt?.scale ?? c.scale ?? 1;
      for (const im of part.imgs) im.setPosition(pos.x, y).setRotation(rot).setScale(sc);
    }
    // Пальцы кулака — копия позы руки-держателя
    if (this.grip) {
      const m = this.holder.main;
      for (const im of this.grip.imgs) im.setPosition(m.x, m.y).setRotation(m.rotation).setScale(m.scaleX);
    }
  }
}
