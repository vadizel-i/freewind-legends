import { CONFIG } from '../config.js';
import { ensurePlaque, PLAQUE_PAD } from '../battle/textures.js';
import { STATE, markHint } from '../state.js';
import { AUTO } from '../playtest.js';

const AUTO_OFF = new Set(['spark', 'luck', 'heal', 'ult']);

const FONT = '"Trebuchet MS", Verdana, sans-serif';
const DEPTH = 9800;
const WOOD_LOW = 0x5a4338, WOOD_TOP = 0x7a5b45;   // тона плашки (ensurePlaque): хвостик берёт тон кромки, из которой растёт

// Подсказки первого раза (docs/hints_concept.png). Вид один на всю игру: вокруг цели три кольца cream расходятся
// за config.hints.ringMs, рядом плашка wood с хвостиком к цели, текст cream bold с обводкой ink, лёгкое покачивание.
// Экран не затемняется, окон «ОК» нет, игра не на паузе.
//
// Контроллер Hints (по одному на сцену) держит очередь: на экране одна подсказка за раз.
//   offer(id, cond)  — «хочу показать»: пока cond() верно и флаг STATE.hints.<id> не стоит, подсказка ждёт своей очереди;
//   done(id)         — нужное действие сделано: флаг навсегда, подсказка пропадает;
//   не сделал за ttlMs — гаснет, возвращается через retryMs, пока cond() верно («следующий удобный момент»);
//   autoMs в config.hints.<id> — гаснет сама и ставит флаг (luck).
// Цели задаёт СЦЕНА одним объектом targets { id: () => { x, y, r } | null } — чтобы перевесить подсказку, правят одну строку.
// null — цели сейчас нет (искра улетела, окно закрыто): подсказка прячется и ждёт.
export class Hints {
  constructor(scene, targets) {
    this.scene = scene;
    this.targets = targets;
    this.want = new Map();   // id → { cond, retryAt }
    this.cur = null;         // { id, hint, age }
    scene.events.on('update', this.tick, this);
    scene.events.once('shutdown', () => this.destroy());
  }

  // Во сколько раз замедлять время искр, пока висит подсказка с slow (config.hints.spark.slow)
  get timeScale() { return (this.cur && CONFIG.hints[this.cur.id].slow) || 1; }

  offer(id, cond = () => true) {
    if (AUTO && AUTO_OFF.has(id)) return;   // ?mode=auto: подсказок про искры, удачу, лечение и ульту нет
    if (STATE.hints[id] || this.want.has(id)) return;
    this.want.set(id, { cond, retryAt: 0 });
  }

  has(id) { return this.want.has(id) || this.cur?.id === id; }

  done(id) {
    this.want.delete(id);
    if (this.cur?.id === id) this.hide();
    markHint(id);
  }

  hide() {
    this.cur?.hint.hide();
    this.cur = null;
  }

  tick(_t, delta) {
    const H = CONFIG.hints, cur = this.cur;
    // Условие пропало или флаг уже стоит — снять с очереди
    for (const [id, w] of [...this.want]) {
      if (STATE.hints[id] || !w.cond()) { this.want.delete(id); if (cur?.id === id) this.hide(); }
    }
    // Срочная (искра, лечение) вытесняет несрочную, что висит сейчас
    if (this.cur && !H[this.cur.id].urgent && [...this.want].some(([id, w]) => H[id].urgent && this.scene.time.now >= w.retryAt && this.targets[id]?.())) this.hide();
    if (this.cur) {
      const c = this.cur, d = H[c.id], pos = this.targets[c.id]?.();
      c.age += delta;
      if (!pos) { this.hide(); return; }
      if (d.autoMs && c.age >= d.autoMs) { this.done(c.id); return; }
      if (c.age >= H.ttlMs) { this.want.get(c.id).retryAt = this.scene.time.now + H.retryMs; this.hide(); return; }
      c.hint.place(pos, delta);
      return;
    }
    const now = this.scene.time.now;
    const order = [...this.want].sort(([a], [b]) => !!H[b].urgent - !!H[a].urgent);
    for (const [id, w] of order) {
      if (now < w.retryAt) continue;
      const pos = this.targets[id]?.();
      if (!pos) continue;
      const hint = new Hint(this.scene, H[id].text);
      hint.place(pos, 0);
      this.cur = { id, hint, age: 0 };
      return;
    }
  }

  destroy() {
    this.scene.events.off('update', this.tick, this);
    this.hide();
    this.want.clear();
  }
}

// Один показ: кольца + плашка с хвостиком. place({ x, y, r }) каждый кадр — следует за целью.
export class Hint {
  constructor(scene, text) {
    this.scene = scene;
    const P = CONFIG.hints.plaque, col = CONFIG.colors;
    this.label = scene.add.text(0, 0, text, {
      fontFamily: FONT, fontStyle: 'bold', fontSize: `${P.fontSize}px`, color: '#fff3d6', stroke: '#3b2a2e', strokeThickness: P.stroke, resolution: 2,
    }).setOrigin(0.5);
    this.w = Math.ceil(this.label.width) + P.padX * 2;
    this.h = P.h;
    this.rings = scene.add.graphics().setDepth(DEPTH);
    this.root = scene.add.container(0, 0).setDepth(DEPTH + 1);
    this.tail = scene.add.graphics();
    this.root.add([scene.add.image(0, 0, ensurePlaque(scene, this.w, this.h, 16)), this.tail, this.label]);
    this.root.setAlpha(0);
    this.rings.setAlpha(0);
    scene.tweens.add({ targets: [this.root, this.rings], alpha: 1, duration: 220 });
    this.t = 0;
    this.col = col;
  }

  place(pos, delta) {
    const H = CONFIG.hints, P = H.plaque, W = this.scene.scale.width;
    this.t += delta;
    const { x, y, r } = pos;
    // Кольца: три волны со сдвигом по фазе, радиус растёт от края цели, прозрачность падает
    const g = this.rings.clear();
    H.ringAlpha.forEach((a, i) => {
      const u = ((this.t / H.ringMs) + i / H.ringAlpha.length) % 1;
      g.lineStyle(4, this.col.cream, a * (1 - u)).strokeCircle(x, y, r * (1 + H.ringGrow * u));
    });
    // Плашка над целью (хвостик вниз); у верхнего края — под целью (хвостик вверх)
    const edge = pos.edge ?? r * (1 + H.ringGrow * 0.5);   // edge — своё расстояние от центра цели до плашки (px), если кольцо мешает
    let above = y - edge - P.gap - P.tail - this.h / 2 > 10;
    if (pos.side) above = pos.side === 'above';
    const bob = Math.sin((this.t / P.bobMs) * Math.PI * 2) * P.bobPx;
    const py = above ? y - edge - P.gap - P.tail - this.h / 2 : y + edge + P.gap + P.tail + this.h / 2;
    const half = this.w / 2 + PLAQUE_PAD;
    const px = Phaser.Math.Clamp(x, half + 6, W - half - 6);
    this.root.setPosition(px, py + bob);
    // Хвостик: основание на кромке плашки, остриё — к цели (смещено, если плашку прижало к краю экрана)
    const tx = Phaser.Math.Clamp(x - px, -this.w / 2 + 28, this.w / 2 - 28), s = above ? 1 : -1, by = s * (this.h / 2 - 1);
    this.tail.clear();
    const fill = above ? WOOD_LOW : WOOD_TOP;
    this.tail.fillStyle(fill, 1).fillTriangle(tx - 13, by, tx + 13, by, tx, by + s * (P.tail + 2));
    this.tail.lineStyle(3, this.col.ink, 1).beginPath().moveTo(tx - 13, by).lineTo(tx, by + s * (P.tail + 2)).lineTo(tx + 13, by).strokePath();
    this.tail.fillStyle(fill, 1).fillRect(tx - 12, by - (s > 0 ? 1 : 3), 24, 4);
  }

  hide() {
    const o = [this.root, this.rings];
    this.scene.tweens.killTweensOf(o);
    this.scene.tweens.add({ targets: o, alpha: 0, duration: 160, onComplete: () => o.forEach((x) => x.destroy()) });
  }
}
