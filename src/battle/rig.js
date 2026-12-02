import { CONFIG } from '../config.js';

// Общий риг из частей (config.rig, docs/TASK_anim3.md §0). Один код для всех: Haldor, потом Aren, Naia, мобы.
// Сборка = Container в точке опоры юнита (0,0 = foot), масштаб bodyScale, внутри плоский список Image
// (часть + её дымка + белый тон) в порядке depth. Поза — плоский объект P с ключами RIG_KEYS (px мира как у act.oy,
// градусы; «вперёд» = в сторону взгляда арта), приходит из anim.js (idle/ходьба + act + react).
//   tx, ty, tr — сдвиг и наклон торса вперёд (вокруг бедра torso.hip), его точки крепления едут вместе с ним;
//   <role>     — качание части вперёд (+) вокруг её pivot;  <role>Y — подъём/опускание части в px.
// Часть с hold (px текстуры части, кулак) держит оружие юнита: Unit.syncWeapon ставит его хват в holdPoint().
// alt — запасные картинки части ({ имя: { texture, pivot, hold, angle } }), swap(role, имя) подменяет (рука на выпаде).
// Части с пружиной (config.anim.rig.spring[role]) догоняют цель с запаздыванием и затуханием; подшаги не длиннее
// anim.springMaxStep, поэтому на телефоне при 20 fps ничего не болтается.

const DEG = Math.PI / 180;

export const RIG_ROLES = ['legA', 'legB', 'armBack', 'armFront', 'cape', 'wingA', 'wingB', 'armL', 'armR', 'club'];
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
    this.parts = [];
    for (const p of cfg.parts) {
      const main = scene.add.image(0, 0, p.texture);
      const haze = scene.add.image(0, 0, p.texture).setTintFill(CONFIG.colors.haze);
      const white = scene.add.image(0, 0, p.texture).setTintFill(0xffffff).setAlpha(0);
      // Точка вращения (pivot — px части; при отражении по X зеркалим и её)
      const part = { cfg: p, main, haze, white, imgs: [main, haze, white], spring: null, alt: null };
      this.setPivot(part);
      if (p.hold) this.holder = part;
      this.parts.push(part);
      entries.push({ role: p.role, depth: p.depth ?? 0, imgs: part.imgs });
    }
    this.restoreTints();
    entries.sort((a, b) => a.depth - b.depth);
    this.c.add(entries.flatMap((e) => e.imgs));
  }

  // Точка вращения (pivot — px части; при отражении по X зеркалим и её). Вызывается и из ?lab после правки pivot.
  setPivot(part) {
    const p = part.cfg, a = part.alt, w = part.main.width, h = part.main.height;
    const pv = a?.pivot ?? p.pivot;
    const ox = (p.mirror ? w - pv.x : pv.x) / w, oy = pv.y / h;
    for (const im of part.imgs) im.setOrigin(ox, oy).setFlipX(!!p.mirror);
  }
  refreshPivots() { this.parts.forEach((p) => this.setPivot(p)); }

  // Подменить картинку части на запасную из cfg.alt (name = null — вернуть основную)
  swap(role, name) {
    const part = this.parts.find((p) => p.cfg.role === role);
    if (!part) return;
    const alt = name ? part.cfg.alt?.[name] : null;
    if (alt === part.alt) return;
    part.alt = alt;
    const key = alt?.texture ?? part.cfg.texture;
    for (const im of part.imgs) im.setTexture(key);
    this.setPivot(part);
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
    out.r = im.rotation - ((a?.angle ?? c.angle ?? 0) * DEG) * this.facing;
    return out;
  }

  // Точка опоры в px текстуры торса: из sprites.*.footX/footY (их же двигают ползунки ?lab)
  get foot() {
    const b = this.unit.body, sp = this.unit.sp;
    return { x: sp.footX * b.width, y: sp.footY * b.height };
  }

  // Картинки частей (без торса): тон нокаута, прозрачность, дымка, белая вспышка
  get mains() { return this.parts.map((p) => p.main); }
  get hazes() { return this.parts.map((p) => p.haze); }
  get whites() { return this.parts.map((p) => p.white); }

  // Затемнение частей (shade 0..1) — после очистки тона (возрождение)
  restoreTints() {
    for (const p of this.parts) {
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
      const pos = this.torsoPoint(c.attach.x, c.attach.y, this.scratch2 ??= {});
      let ang = (part.alt?.angle ?? c.angle ?? 0) * DEG + sign * (P[role] ?? 0) * DEG + (inherit ? P.tr * DEG : 0);
      const sp = R.spring[role];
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
      const rot = ang * facing, sc = c.scale ?? 1;
      for (const im of part.imgs) im.setPosition(pos.x, y).setRotation(rot).setScale(sc);
    }
  }
}
