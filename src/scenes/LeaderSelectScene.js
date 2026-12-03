import { CONFIG } from '../config.js';
import * as sfx from '../audio/sfx.js';
import { track } from '../analytics.js';
import { playMusic } from '../audio/music.js';
import { ensurePlaque, css } from '../battle/textures.js';
import { makeButton, popIn } from '../ui/Button.js';
import { setLook, STATE } from '../state.js';
import { scriptFor } from '../script.js';

const FONT = '"Trebuchet MS", Verdana, sans-serif';

// Выбор лидера при первом входе (SPEC §14 п.0, docs/TASK_ftue.md п.2): два портрета, имена, кнопка Start под выбранным.
// Выбор пишет STATE.look; дальше сразу поход 1 (лагерь не показывается). Показывается, пока STATE.look = null
// (?debug «reset save» возвращает сюда). Числа — config.leaderSelect.
export class LeaderSelectScene extends Phaser.Scene {
  constructor() { super('LeaderSelect'); }

  create() {
    const C = CONFIG.leaderSelect, col = CONFIG.colors;
    const W = this.scale.width, H = this.scale.height;
    playMusic(this, 'camp');
    // Фон лагеря с затемнением
    const s = Math.max(W / 1024, H / 1536);
    this.add.image(W / 2, H / 2, 'bg_camp').setScale(s).setDepth(-10);
    this.add.rectangle(0, 0, W, H, col.ink, C.dim).setOrigin(0).setDepth(-9);

    this.cards = CONFIG.leader.looks.map((look, i) => {
      const x = W / 2 + (i - (CONFIG.leader.looks.length - 1) / 2) * (C.cardW + C.gap), y = H * C.y;
      const fam = col.fam.pistachio;
      const c = this.add.container(x, y).setDepth(5);
      const plaque = this.add.image(0, 0, ensurePlaque(this, C.cardW, C.cardH));
      const ring = this.add.graphics();
      const py = -C.cardH / 2 + C.portrait / 2 + 36;
      const photo = this.add.image(0, py, `portrait_${look}`).setDisplaySize(C.portrait, C.portrait);
      const name = this.add.text(0, C.cardH / 2 - 52, look[0].toUpperCase() + look.slice(1), {
        fontFamily: FONT, fontStyle: 'bold', fontSize: '44px', color: css(col.cream), stroke: CONFIG.colors.textStroke, strokeThickness: 6, resolution: 2,
      }).setOrigin(0.5);
      c.add([plaque, ring, photo, name]);
      c.setSize(C.cardW * 1.1, C.cardH * 1.1).setInteractive({ useHandCursor: true });
      const draw = (on) => {
        ring.clear();
        ring.lineStyle(on ? 8 : 6, on ? col.fam.honey.m : fam.m, 1).strokeCircle(0, py, C.portrait / 2 + 3);
        ring.lineStyle(2, on ? col.fam.honey.l : fam.l, 0.6).strokeCircle(0, py, C.portrait / 2 - 6);
      };
      draw(false);
      c.on('pointerdown', () => this.pick(look));
      return { look, c, x, y, draw };
    });
    this.btn = null;
    this.picked = null;
    this.cameras.main.fadeIn(420, 59, 42, 46);
    track('leader_select_open', {});
  }

  pick(look) {
    if (this.leaving) return;
    const C = CONFIG.leaderSelect;
    sfx.play('ui_click');
    this.picked = look;
    for (const k of this.cards) {
      const on = k.look === look;
      k.draw(on);
      this.tweens.add({ targets: k.c, scale: on ? 1.05 : 0.96, alpha: on ? 1 : 0.7, duration: 160, ease: 'Sine.Out' });
    }
    const k = this.cards.find((o) => o.look === look);
    this.btn?.destroy();
    this.btn = makeButton(this, k.x, k.y + C.cardH / 2 + C.btnGap, { w: C.btnW, h: 76, label: 'Start', size: 38, depth: 10, onTap: () => this.start() });
    popIn(this, this.btn);
  }

  start() {
    if (this.leaving || !this.picked) return;
    this.leaving = true;
    sfx.play('ui_click');
    setLook(this.picked);
    this.cameras.main.fadeOut(300, 59, 42, 46);
    this.cameras.main.once('camerafadeoutcomplete', () => this.scene.start('Battle', { type: scriptFor(STATE.run).cards[0] }));
  }
}
