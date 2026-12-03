import { CONFIG } from '../config.js';

// Слайм: деформация сетки поверх своей картинки (docs/TASK_rig.md §3), config.anim.jelly.
// Три Mesh (тело, дымка дальнего ряда, белый тон) повторяют общую позу юнита (oy, sx, sy, rot — те же твины,
// что у цельного спрайта) и сверху гнут вершины:
//   волна idle — верх отстаёт от низа, хвост-завиток с большей амплитудой;
//   spread    — низ растекается шире (присед перед прыжком, приземление; твин из anim.slimeJump);
//   lag       — пружина «верх догоняет низ»: при разгоне и остановке верх и хвост запаздывают;
//   dent      — вмятина со стороны удара (anim.hit), с другой стороны лёгкая выпуклость.
// Картинки тела (u.body/haze/white) остаются невидимыми: по ним считаются рамки, а их alpha/tint
// (твины вспышки, дымки, смерти) копируются в сетку. mesh: false в конфиге или Canvas — цельный спрайт и твины.

export function jellyEnabled(scene, unit) {
  const J = CONFIG.anim.jelly;
  return !!(J?.mesh && unit.def.idle === 'jelly' && scene.sys.renderer.type === Phaser.WEBGL);
}

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export class Jelly {
  constructor(scene, unit) {
    const J = CONFIG.anim.jelly;
    this.u = unit;
    this.s = { spread: 0, dent: 0, side: 1 };        // твинятся из anim.js
    this.lag = { x: 0, y: 0, vx: 0, vy: 0 };          // пружина запаздывания, px мира
    this.vb = null;                                    // скорость основания в прошлом кадре
    this.last = null;
    const tex = unit.body.texture.key;
    const W = unit.body.width, H = unit.body.height;
    this.W = W; this.H = H;
    const { cols, rows } = J.grid;
    // Сетка (cols+1)×(rows+1): вершины в px текстуры от точки опоры, y вверх (так считает Mesh в ortho)
    const fx = unit.sp.footX * W, fy = unit.sp.footY * H;
    const verts = [], uvs = [], idx = [];
    this.rest = [];
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const tu = i / cols, tv = j / rows;
        const px = tu * W - fx, py = tv * H - fy;
        verts.push(px, -py);
        uvs.push(tu, tv);
        // h — высота над точкой опоры 0..1, wt — вес хвоста (близость к кончику завитка)
        const h = Math.max(0, Math.min(1, -py / fy));
        const d = Math.hypot(tu - J.tail.x, (tv - J.tail.y) * (H / W));
        this.rest.push({ x: px, y: py, h, wt: smooth(1 - d / J.tail.radius), tu, tv });
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1, e = c + 1;
        idx.push(a, c, b, b, c, e);
      }
    }
    const make = () => {
      const m = scene.add.mesh(0, 0, tex);
      m.addVertices(verts, uvs, idx);
      m.hideCCW = false;
      m.ignoreDirtyCache = true;     // вершины двигаем каждый кадр
      m.setOrtho(m.width, m.height); // 1 единица вершины = 1 px
      return m;
    };
    this.main = make();
    this.haze = make();
    this.white = make();
    this.haze.tintFill = true; this.white.tintFill = true;
    this.paint(this.haze, CONFIG.colors.haze);
    this.paint(this.white, 0xffffff);
    this.meshes = [this.main, this.haze, this.white];
    // Phaser с индексами разворачивает вершины: у каждого треугольника свои три (вершина k = узел сетки idx[k]).
    // Узлы считаются один раз, затем раскладываются по всем копиям.
    this.map = idx;
    this.gx = new Float32Array(this.rest.length);
    this.gy = new Float32Array(this.rest.length);
    this.proxies = [unit.body, unit.haze, unit.white];
    for (const im of this.proxies) im.setVisible(false);
    this.tint = null;
  }

  paint(m, color) { for (const v of m.vertices) v.color = color; }

  // Вклад idle-волны: 1 в режиме jelly, плавно при переходе
  idleWeight() {
    const I = this.u.idle;
    const cur = I.mode === 'jelly' ? 1 : 0;
    if (I.blend >= 1 || !I.prev) return cur;
    return cur * I.blend + (I.prev === 'jelly' ? 1 : 0) * (1 - I.blend);
  }

  // dt — мс кадра; вызывается из Unit.sync после того, как картинки тела получили позу
  sync(dt) {
    const u = this.u, J = CONFIG.anim.jelly, b = u.body;
    // Поза и видимость — с невидимых картинок
    for (let k = 0; k < 3; k++) {
      const m = this.meshes[k], p = this.proxies[k];
      m.setPosition(b.x, b.y).setScale(b.scaleX, b.scaleY).setRotation(b.rotation).setAlpha(p.alpha);
    }
    const t = b.isTinted ? b.tintTopLeft : 0xffffff;
    if (t !== this.tint) { this.tint = t; this.paint(this.main, t); }

    // Пружина запаздывания: основание (точка опоры) двигается, верх догоняет. Скачок скорости основания
    // передаётся пружине импульсом, интеграция подшагами (устойчиво на 20 fps).
    const ts = u.scene.tweens.timeScale;
    const h = u.freezeMs > 0 ? 0 : Math.min(0.05, (dt * ts) / 1000);
    const bx = u.x + u.act.x + u.react.x, by = u.act.oy + u.react.oy;
    const L = this.lag, S = J.lag;
    if (h > 0) {
      if (this.last) {
        const vx = (bx - this.last.x) / h, vy = (by - this.last.y) / h;
        if (this.vb) {
          const mx = S.maxImpulse;
          L.vx -= Phaser.Math.Clamp(vx - this.vb.x, -mx, mx) * S.inertia;
          L.vy -= Phaser.Math.Clamp(vy - this.vb.y, -mx, mx) * S.inertia;
        }
        this.vb = { x: vx, y: vy };
      }
      const n = Math.ceil(h / CONFIG.anim.springMaxStep), hs = h / n;
      const k = S.stiffness, d = 2 * S.damping * Math.sqrt(k);
      for (let i = 0; i < n; i++) {
        L.vx += (-k * L.x - d * L.vx) * hs; L.x += L.vx * hs;
        L.vy += (-k * L.y - d * L.vy) * hs; L.y += L.vy * hs;
      }
      L.x = Phaser.Math.Clamp(L.x, -S.maxPx, S.maxPx);
      L.y = Phaser.Math.Clamp(L.y, -S.maxPx, S.maxPx);
      this.last = { x: bx, y: by };
    }

    // Мир → px текстуры: масштаб тела и ряда, зеркало
    const sc = Math.max(0.01, u.bodyScale * u.rowScale);
    const mirror = u.facingDir * u.sp.facing;
    const lx = (L.x * mirror) / sc, ly = L.y / sc;

    const I = J.idle, w = this.idleWeight();
    const ph = (u.idleClock / (I.periodMs * u.tempo)) * Math.PI * 2 + u.phase;
    const sp = this.s.spread, dent = this.s.dent;
    const dSide = this.s.side;                       // +1 — удар по правому краю текстуры
    const D = J.dent, sig2 = 2 * D.radius * D.radius;
    const dcx = dSide > 0 ? D.edge : 1 - D.edge;
    const vs = this.main.vertices, vh = this.haze.vertices, vw = this.white.vertices;
    for (let i = 0; i < this.rest.length; i++) {
      const r = this.rest[i], hh = r.h;
      let x = r.x, y = r.y;
      // Idle: волна по высоте (верх отстаёт), лёгкое качание вбок, хвост сильнее
      if (w > 0) {
        const s = w * I.amp * Math.sin(ph - I.waveLag * hh);
        x += r.x * s;
        y -= r.y * s * I.heightMul;
        x += w * I.swayPx * hh * hh * Math.sin(ph * 0.5 - I.waveLag * hh);
        if (r.wt > 0) {
          const tp = ph * I.tailRate - I.tailLag;
          x += w * I.tailPx * r.wt * Math.sin(tp);
          y += w * I.tailPx * 0.45 * r.wt * Math.cos(tp);
        }
      }
      // Низ растекается (вес падает к верху)
      if (sp) {
        const low = (1 - hh) * (1 - hh);
        x += r.x * sp * low;
        y -= r.y * sp * J.spreadFlatten * (1 - low);
      }
      // Запаздывание верха и хвоста
      const lw = Math.pow(hh, S.pow) * (1 + S.tailMul * r.wt);
      x += lx * lw; y += ly * lw;
      // Вмятина со стороны удара и выпуклость с другой
      if (dent) {
        const dy = r.tv - D.y;
        const g1 = Math.exp(-((r.tu - dcx) ** 2 + dy * dy) / sig2);
        const g2 = Math.exp(-((r.tu - (1 - dcx)) ** 2 + dy * dy) / sig2);
        x -= dSide * dent * (D.px * g1 + D.bulgePx * g2);
        y -= dent * D.px * 0.25 * g1;
      }
      this.gx[i] = x; this.gy[i] = -y;
    }
    const map = this.map, gx = this.gx, gy = this.gy;
    for (let k = 0; k < map.length; k++) {
      const x = gx[map[k]], y = gy[map[k]];
      vs[k].x = x; vs[k].y = y;
      vh[k].x = x; vh[k].y = y;
      vw[k].x = x; vw[k].y = y;
    }
  }

  // Удар: dir — направление отброса в мире (от атакующего). Сторона удара в координатах текстуры.
  side(dir) {
    const u = this.u;
    this.s.side = -dir * u.facingDir * u.sp.facing;
  }
}
