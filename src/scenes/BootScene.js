import { CONFIG } from '../config.js';
import { css } from '../battle/textures.js';
import { preloadMusic } from '../audio/music.js';
import { preloadSfx, initSfx } from '../audio/sfx.js';
import { STATE } from '../state.js';

// Загрузка картинок и подготовка круглых портретов для карточек.
export class BootScene extends Phaser.Scene {
  constructor() { super('Boot'); }

  preload() {
    const width = CONFIG.view.width;
    const height = this.scale.gameSize.height;
    const bar = this.add.graphics();
    this.load.on('progress', (p) => {
      bar.clear();
      bar.fillStyle(CONFIG.colors.woodDark, 1).fillRoundedRect(160, height / 2 - 10, width - 320, 20, 10);
      bar.fillStyle(CONFIG.colors.gold, 1).fillRoundedRect(160, height / 2 - 10, (width - 320) * p, 20, 10);
    });
    this.failed = [];
    this.load.on('loaderror', (f) => this.failed.push(f.key));
    const lab = !!this.registry.get('lab');
    // Только ?lab: цельные спрайты до рига (на них опирался бой, пока героев и мобов не нарезали на части)
    const legacy = ['haldor_body', 'naia_body', 'brute2', 'guardian'];
    const base = ['aren', 'mira', 'haldor', 'naia', 'slime', 'naia_staff', 'shield', 'staff_wood', 'staff_wind', 'spirit', 'seed',
      ...(lab ? legacy : [])];
    for (const key of base) this.load.image(key, `assets/${key}.png`);
    // Части рига (config.rig): торс и все части, которых ещё нет в очереди
    const queued = new Set(base);
    for (const rig of Object.values(CONFIG.rig)) {
      if (!rig) continue;
      const gear = [...Object.values(rig.gear?.costume ?? {}), ...(rig.gear?.necklace ? [rig.gear.necklace] : [])].map((g) => g.texture);
      const weapon = rig.sprite?.weapon?.texture ? [rig.sprite.weapon.texture] : [];
      for (const key of [rig.torso.texture, ...(lab && rig.ref ? [rig.ref.texture] : []), ...rig.parts.flatMap((p) => [p.texture, ...Object.values(p.alt ?? {}).map((a) => a.texture)]), ...gear, ...weapon]) {
        if (queued.has(key)) continue;
        queued.add(key);
        this.load.image(key, `assets/${key}.png`);
      }
    }
    if (lab) {
      this.load.image('aren_body', 'assets/aren_body.webp');
      this.load.image('aren_hand', 'assets/aren_hand.webp');
    }
    // Пока только загрузка: костюмы (иконки шмоток), фон лагеря. Сундуки — все кадры из config.chests.
    // Значки шмоток (config.items.*.icon) — то, чего ещё нет в очереди
    for (const key of Object.values(CONFIG.items).map((it) => it.icon)) {
      if (queued.has(key)) continue;
      queued.add(key);
      this.load.image(key, `assets/${key}.png`);
    }
    for (const ch of Object.values(CONFIG.chests)) {
      for (const key of [ch.closed, ch.open]) if (key) this.load.image(key, `assets/${key}.png`);
    }
    this.load.image('bg_camp', 'assets/bg_camp.jpg');
    this.load.image('ui_socket', 'assets/ui_socket.png');   // гнездо кнопки снаряжения в лагере
    for (const bg of Object.values(CONFIG.backgrounds)) this.load.image(bg.key, bg.file);
    preloadMusic(this);
    preloadSfx(this);
  }

  // Загрузка прошла с ошибками (обрыв сети при перезагрузке страницы): игру с дырами в ассетах не запускаем —
  // в редком походе не хватало фона/музыки, и бой зависал. Показываем «тап — повторить» (перезагрузка страницы).
  showOffline() {
    const { width } = CONFIG.view, h = this.scale.gameSize.height;
    console.warn('[boot] не загрузилось:', this.failed.join(', '));
    this.add.text(width / 2, h / 2 - 40, 'Connection lost.\nTap to retry', {
      fontFamily: '"Trebuchet MS", Verdana, sans-serif', fontSize: '40px', color: '#f3e6c4', align: 'center',
    }).setOrigin(0.5);
    this.input.once('pointerdown', () => location.reload());
  }

  create() {
    if (this.failed.length) { this.showOffline(); return; }
    initSfx(this.game);
    for (const id of CONFIG.party) this.makePortrait(CONFIG.heroes[id]);
    // Портреты обликов лидера (Aren / Mira): та же рамка, что у героя-лидера
    const leader = Object.values(CONFIG.heroes).find((h) => h.leader);
    for (const look of CONFIG.leader.looks ?? []) if (leader) this.makePortrait({ ...leader, texture: look });
    // ?go=battle — сразу в бой (отладка); по умолчанию — лагерь
    const go = new URLSearchParams(location.search).get('go');
    // Лидер не выбран (новый игрок) — выбор лидера, затем сразу поход 1 (SPEC §14)
    const first = !STATE.look ? 'LeaderSelect' : 'Camp';
    this.scene.start(this.registry.get('lab') ? 'Lab' : go === 'battle' ? 'Battle' : first);
  }

  makePortrait(hero) {
    const size = 160;
    const key = `portrait_${hero.texture}`;
    if (this.textures.exists(key)) return;
    const src = this.textures.get(hero.texture).getSourceImage();
    const tex = this.textures.createCanvas(key, size, size);
    const ctx = tex.getContext();
    const { cx, cy, half } = hero.portrait;
    ctx.save();
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.clip();
    // Фон портрета: light → mid семьи героя (config.colors.fam)
    const f = CONFIG.colors.fam[hero.fam];
    const g = ctx.createRadialGradient(size * 0.4, size * 0.35, size * 0.05, size / 2, size / 2, size * 0.6);
    g.addColorStop(0, css(f.l)); g.addColorStop(1, css(f.m));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(src, cx - half, cy - half, half * 2, half * 2, 0, 0, size, size);
    ctx.restore();
    tex.refresh();
  }
}
