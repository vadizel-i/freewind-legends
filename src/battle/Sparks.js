import { CONFIG } from '../config.js';

// Искры: появляются только внутри полосы сцены (её нижняя половина), кольцо сужается к ядру.
// Perfect/Good определяются отклонением момента тапа от closeMs (окна в config).
export class SparkSystem {
  constructor(scene, onResult) {
    this.scene = scene;
    this.cfg = CONFIG.sparks;
    this.onResult = onResult;
    this.list = [];
    this.enabled = true;
    this.nextAt = scene.time.now + this.cfg.firstDelayMs;
  }

  get zone() {
    // Внутри полосы сцены (пересчитывается от текущей раскладки)
    const z = this.cfg.zone;
    const s = this.scene.layout.scene;
    return { xMin: z.xMin, xMax: z.xMax, yMin: s.top + s.h * z.yMinFrac + this.cfg.glowRadius, yMax: s.bottom - z.yMaxPad };
  }

  update(now) {
    const c = this.cfg;
    // paused — во время марша новые искры не появляются (config.run.sparksDuringMarch)
    if (this.paused) this.nextAt = Math.max(this.nextAt, now + c.spawnEveryMs * 0.5);
    if (this.enabled && !this.paused && now >= this.nextAt && this.list.length < c.maxActive) {
      this.spawn(now);
      this.nextAt = now + c.spawnEveryMs * Phaser.Math.FloatBetween(0.85, 1.15);
    }
    for (const s of [...this.list]) {
      const t = now - s.born;
      if (t >= c.lifeMs) { this.resolve(s, t, true); continue; }
      this.drawRing(s, t);
    }
  }

  spawn(now) {
    const z = this.zone;
    let x = 0, y = 0;
    for (let i = 0; i < 24; i++) {
      x = Phaser.Math.Between(z.xMin, z.xMax);
      y = Phaser.Math.Between(z.yMin, z.yMax);
      if (this.list.every((s) => Phaser.Math.Distance.Between(x, y, s.x, s.y) >= this.cfg.minDistance)) break;
    }
    const col = CONFIG.colors;
    const root = this.scene.add.container(x, y).setDepth(5000);
    const glow = this.scene.add.circle(0, 0, this.cfg.glowRadius, col.gold, 0.22);
    const core = this.scene.add.circle(0, 0, this.cfg.coreRadius, col.gold, 1);
    const heart = this.scene.add.circle(-6, -7, this.cfg.coreRadius * 0.42, col.goldLight, 0.9);
    const ring = this.scene.add.graphics();
    root.add([glow, core, heart, ring]);
    root.setScale(0);
    this.scene.tweens.add({ targets: root, scale: 1, duration: 170, ease: 'Back.Out' });
    // Ядро мягко «дышит»
    this.scene.tweens.add({ targets: glow, scale: 1.12, alpha: 0.3, duration: 360, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    this.list.push({ x, y, born: now, root, ring, glow });
  }

  drawRing(s, t) {
    const c = this.cfg;
    const k = Math.min(1, t / c.closeMs);
    const r = Phaser.Math.Linear(c.ringStartRadius, c.coreRadius, k);
    const inPerfect = Math.abs(t - c.closeMs) <= c.perfectWindowMs;
    const fade = t > c.closeMs ? 1 - (t - c.closeMs) / (c.lifeMs - c.closeMs) : 1;
    s.ring.clear();
    s.ring.lineStyle(inPerfect ? 6 : 4, inPerfect ? CONFIG.colors.goldLight : CONFIG.colors.gold, 0.9 * fade);
    s.ring.strokeCircle(0, 0, r);
  }

  // Возвращает true, если тап попал в искру.
  tryHit(x, y, now) {
    const hitR = this.cfg.glowRadius * this.cfg.hitScale;
    let best = null, bestD = Infinity;
    for (const s of this.list) {
      const d = Phaser.Math.Distance.Between(x, y, s.x, s.y);
      if (d <= hitR && d < bestD) { best = s; bestD = d; }
    }
    if (!best) return false;
    this.resolve(best, now - best.born, false);
    return true;
  }

  resolve(s, t, timeout) {
    const c = this.cfg;
    this.list.splice(this.list.indexOf(s), 1);
    const dt = t - c.closeMs;
    let result = 'miss';
    if (!timeout && Math.abs(dt) <= c.perfectWindowMs) result = 'perfect';
    else if (!timeout && Math.abs(dt) <= c.goodWindowMs) result = 'good';

    this.scene.tweens.killTweensOf(s.glow);
    if (result === 'miss') {
      this.scene.tweens.add({ targets: s.root, alpha: 0, scale: 0.6, duration: 220, onComplete: () => s.root.destroy() });
    } else {
      s.ring.clear();
      this.burst(s.x, s.y, result === 'perfect' ? 10 : 6);
      this.scene.tweens.add({ targets: s.root, alpha: 0, scale: 1.5, duration: 240, ease: 'Quad.Out', onComplete: () => s.root.destroy() });
    }
    this.onResult(result, s.x, s.y, Math.round(dt), timeout);
  }

  burst(x, y, n) {
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / n + Math.random() * 0.4;
      const p = this.scene.add.circle(x, y, Phaser.Math.Between(4, 7), CONFIG.colors.goldLight, 0.95).setDepth(5001);
      const dist = Phaser.Math.Between(50, 85);
      this.scene.tweens.add({
        targets: p, x: x + Math.cos(a) * dist, y: y + Math.sin(a) * dist, alpha: 0, scale: 0.4,
        duration: 380, ease: 'Quad.Out', onComplete: () => p.destroy(),
      });
    }
  }

  clear() {
    this.enabled = false;
    for (const s of this.list) s.root.destroy();
    this.list.length = 0;
  }
}
