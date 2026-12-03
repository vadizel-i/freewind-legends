import { CONFIG } from '../config.js';
import * as sfx from '../audio/sfx.js';

// DOM-панель лаборатории: кнопки, ползунки, «Copy config». Меняет CONFIG вживую.
const CSS = `
#lab { position: fixed; top: 0; right: 0; bottom: 0; width: min(330px, 62vw); z-index: 20;
  overflow-y: auto; background: rgba(46, 39, 30, 0.93); color: #f3e6c4; font: 12px/1.3 system-ui, sans-serif;
  padding: 8px 10px 40px; box-sizing: border-box; touch-action: pan-y; user-select: none; }
#lab.collapsed { transform: translateX(100%); }
#lab-toggle { position: fixed; top: 8px; right: 8px; z-index: 21; background: #7a5b45; color: #fff6dc;
  border: 0; border-radius: 6px; padding: 6px 10px; font: 600 12px system-ui; }
#lab h4 { margin: 12px 0 5px; font-size: 11px; letter-spacing: .06em; text-transform: uppercase; color: #e4c16b; }
#lab .row { display: flex; flex-wrap: wrap; gap: 4px; }
#lab button { background: #6e5944; color: #f3e6c4; border: 1px solid #8a6a50; border-radius: 5px; padding: 5px 7px; font: 12px system-ui; }
#lab button.on { background: #e4c16b; color: #3b3428; border-color: #e4c16b; }
#lab button[disabled] { opacity: .4; }
#lab label.sl { display: grid; grid-template-columns: 96px 1fr 50px; gap: 6px; align-items: center; margin: 3px 0; }
#lab label.sl input { width: 100%; }
#lab label.sl span.v { text-align: right; font-variant-numeric: tabular-nums; }
#lab textarea { width: 100%; height: 120px; background: #2b241c; color: #f3e6c4; border: 1px solid #6e5944; font: 11px monospace; }
#lab .note { opacity: .7; font-size: 11px; }
`;

export class LabPanel {
  constructor(lab) {
    this.lab = lab;
    this.changed = new Set(); // ветки config, которые меняли ползунками, например 'sprites.haldor'
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    this.el = document.createElement('div');
    this.el.id = 'lab';
    this.toggle = document.createElement('button');
    this.toggle.id = 'lab-toggle';
    this.toggle.textContent = 'Lab';
    this.toggle.onclick = () => this.el.classList.toggle('collapsed');
    // Не пропускаем касания панели в игру
    for (const ev of ['pointerdown', 'touchstart', 'mousedown']) this.el.addEventListener(ev, (e) => e.stopPropagation());
    document.body.append(this.el, this.toggle);
    this.render();
  }

  destroy() { this.el.remove(); this.toggle.remove(); }

  h(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    Object.assign(e, props);
    e.append(...kids.filter((k) => k != null));
    return e;
  }

  group(title, ...kids) { return [this.h('h4', { textContent: title }), ...kids]; }

  buttons(items, isOn, onClick) {
    return this.h('div', { className: 'row' }, ...items.map((it) => {
      const b = this.h('button', { textContent: it.label, className: isOn(it) ? 'on' : '', disabled: !!it.disabled, title: it.title || '' });
      b.onclick = () => onClick(it);
      return b;
    }));
  }

  // Ползунок на поле obj[key]; branch — путь ветки для «Copy config».
  slider(label, obj, key, min, max, step, branch) {
    const v = this.h('span', { className: 'v', textContent: String(obj[key]) });
    const input = this.h('input', { type: 'range', min, max, step, value: obj[key] });
    input.oninput = () => {
      obj[key] = parseFloat(input.value);
      v.textContent = input.value;
      if (branch) this.changed.add(branch);
      this.lab.refresh();
    };
    return this.h('label', { className: 'sl' }, this.h('span', { textContent: label }), input, v);
  }

  render() {
    const lab = this.lab;
    const ids = lab.unitIds;
    const sel = lab.selected, tgt = lab.target;
    const bgId = lab.stage.bgId;
    const tex = lab.unit(sel).tex;
    const sp = CONFIG.sprites[tex];
    const isHero = !!CONFIG.formation.heroes[sel];
    const place = isHero ? CONFIG.formation.heroes[sel] : CONFIG.formation;
    const placeBranch = isHero ? `formation.heroes.${sel}` : 'formation';
    const bg = CONFIG.backgrounds[bgId];
    const opt = (label, value) => ({ label, value });

    const actions = lab.actions.map((a) => ({ label: a.label, value: a.id, disabled: !a.run, title: a.run ? (a.title || '') : a.later }));
    const branch = lab.actionBranch;

    this.el.replaceChildren(
      ...this.group('Фон', this.buttons(Object.keys(CONFIG.backgrounds).map((id) => opt(id, id)), (o) => o.value === bgId, (o) => { lab.setBackground(o.value).then(() => this.render()); })),
      ...this.group('Стык фона и скролл',
        this.buttons([opt('mirror', 'mirror'), opt('blend', 'blend'), opt('прокрутка', 'scroll')],
          (o) => (o.value === 'scroll' ? lab.autoScroll : CONFIG.stage.tileMode === o.value),
          (o) => { if (o.value === 'scroll') lab.autoScroll = !lab.autoScroll; else lab.setTileMode(o.value); this.render(); })),
      ...this.group('Персонаж', this.buttons(ids.map((id) => opt(id, id)), (o) => o.value === sel, (o) => { lab.selected = o.value; this.render(); })),
      ...this.group('Цель', this.buttons(ids.map((id) => opt(id, id)), (o) => o.value === tgt, (o) => { lab.target = o.value; this.render(); })),
      ...this.group('Враги',
        this.buttons(Object.keys(CONFIG.enemies).map((id) => opt(id, id)), (o) => o.value === lab.enemyType, (o) => { lab.showEnemy(o.value); this.render(); }),
        this.buttons([opt('атака', 'attack'), opt('походка', 'gait'), opt('попадание', 'hit'), opt('смерть', 'death')], () => false, (o) => lab.enemyAction(o.value)),
        this.buttons([opt('кабан: шаг', 'gait'), opt('кабан: атака', 'attack'), opt('кабан: удар по нему', 'hit'), opt('кабан: выбывание', 'death')], () => false, (o) => { lab.bruteAction(o.value); this.render(); }),
        this.buttons([opt('страж: шаг', 'gait'), opt('страж: атака', 'attack'), opt('страж: удар по нему', 'hit'), opt('страж: выбывание', 'death')], () => false, (o) => { lab.bruteAction(o.value, 'guardian'); this.render(); }),
        this.h('div', { className: 'note', textContent: 'Тип врага на стенде. Атака — по Haldor (или по выбранной цели-герою).' })),
      ...this.group('Лидер',
        this.buttons([opt('без оружия', null), ...Object.keys(CONFIG.weapons).map((k) => opt(k, k))], (o) => o.value === CONFIG.leader.weapon,
          (o) => { lab.setLeaderWeapon(o.value); this.render(); }),
        this.buttons((CONFIG.leader.looks ?? []).map((k) => opt(k, k)), (o) => o.value === CONFIG.leader.look,
          (o) => { lab.setLeaderLook(o.value); this.render(); }),
        this.buttons([opt('без костюма', null), opt('плащ', 'cloak'), opt('мантия', 'mantle')], (o) => o.value === CONFIG.leader.costume,
          (o) => { lab.setLeaderCostume(o.value); this.render(); }),
        this.buttons([opt('без ожерелья', null), opt('ожерелье', 'restore')], (o) => o.value === CONFIG.leader.necklace,
          (o) => { lab.setLeaderNecklace(o.value); this.render(); }),
        this.buttons([opt('удар кулаком', 'punch')], (o) => o.value === lab.currentAction, (o) => lab.play(o.value)),
        this.buttons([opt('бонус искры', 'gold')], () => lab.goldPreview, () => { lab.goldPreview = !lab.goldPreview; this.render(); }),
        this.buttons([opt('залп листьев', 'volley'), opt('смерч', 'tornado'), opt('звездопад', 'starfall')], (o) => o.value === lab.currentAction, (o) => lab.play(o.value)),
        this.h('div', { className: 'note', textContent: 'Облик лидера (Aren / Mira), костюм (плащ за спиной), ожерелье (на груди + аура), посох = скилл карточки. Мантия меняет звездопад на «Ветер звёзд». «Бонус искры» — золотая окантовка (×1.3 в бою).' })),
      ...this.group('Сундуки',
        this.buttons(Object.keys(CONFIG.chests).filter((k) => typeof CONFIG.chests[k] === 'object').map((k) => opt(k, k)),
          (o) => o.value === lab.chestRarity, (o) => { lab.chestRarity = o.value; lab.play('chest'); }),
        this.buttons([opt('убрать', 'remove')], () => false, () => lab.removeChest()),
        this.slider('height', CONFIG.chests, 'height', 0.05, 0.4, 0.005, 'chests'),
        this.slider(`${lab.chestRarity}.openScale`, CONFIG.chests[lab.chestRarity], 'openScale', 0.6, 1.6, 0.005, `chests.${lab.chestRarity}`),
        this.slider(`${lab.chestRarity}.power`, CONFIG.chests[lab.chestRarity], 'power', 0.5, 2.5, 0.05, `chests.${lab.chestRarity}`),
        this.h('div', { className: 'note', textContent: 'Кнопка редкости — открыть. Нет закрытого кадра — сразу открытый под вспышкой.' })),
      ...this.group('Действия',
        this.buttons(actions, (o) => o.value === lab.currentAction, (o) => lab.play(o.value)),
        this.h('div', { className: 'note', textContent: 'Действие: выбранный персонаж → цель. «Своя атака» — из def.attackAnim (страж — энергия из ядра).' })),
      ...(branch ? this.group(`Числа: ${branch}`, ...this.autoSliders(branch)) : []),
      ...this.group('Звуки',
        this.buttons(sfx.ids().map((id) => opt(id, id)), () => false, (o) => {
          const snd = sfx.play(o.value, o.value === 'tornado' ? { loop: true } : {});
          if (o.value === 'tornado') setTimeout(() => sfx.fadeOut(snd, lab, 400), 2000);
        }),
        this.slider('volume', CONFIG.sfx, 'volume', 0, 1, 0.01, 'sfx'),
        this.h('div', { className: 'note', textContent: 'Кнопка — сыграть id (случайный вариант, разброс высоты). Действия на стенде сами играют свои звуки. До первого касания звук заблокирован браузером.' })),
      ...this.group('Просмотр',
        this.buttons([0.25, 0.5, 1].map((s) => opt(`${s}×`, s)), (o) => o.value === lab.speed, (o) => { lab.setSpeed(o.value); this.render(); }),
        this.buttons([opt('Повтор', 'repeat'), opt('Опоры и хитбоксы', 'debug')],
          (o) => (o.value === 'repeat' ? lab.repeat : lab.showDebug),
          (o) => { if (o.value === 'repeat') lab.repeat = !lab.repeat; else lab.showDebug = !lab.showDebug; this.render(); })),
      ...this.group(`Спрайт: ${tex}`,
        this.slider('footX', sp, 'footX', 0.3, 0.7, 0.001, `sprites.${tex}`),
        this.slider('footY', sp, 'footY', 0.8, lab.unit(sel).rig ? 1.5 : 1.0, 0.001, `sprites.${tex}`),
        // С height масштаб считается из роста (относительно Haldor), scale не используется
        sp.height != null
          ? this.slider('height', sp, 'height', 0.3, 2.5, 0.01, `sprites.${tex}`)
          : this.slider('scale', sp, 'scale', 0.1, 0.6, 0.005, `sprites.${tex}`),
        this.slider('facing', sp, 'facing', -1, 1, 2, `sprites.${tex}`),
        // Точка броска (дух) и ядро (страж) — доли текстуры; на стенде голубая и медовая точки
        ...['hand', 'core'].filter((k) => sp[k]).flatMap((k) => [
          this.slider(`${k}.x`, sp[k], 'x', 0, 1, 0.005, `sprites.${tex}`),
          this.slider(`${k}.y`, sp[k], 'y', 0, 1, 0.005, `sprites.${tex}`),
        ])),
      ...(lab.unit(sel).rig ? this.rigGroup(lab.unit(sel), tex) : []),
      ...this.group('Расстановка',
        this.buttons([opt('Перетаскивание', 'drag')], () => lab.arrange, () => { lab.arrange = !lab.arrange; this.render(); }),
        this.h('div', { className: 'note', textContent: lab.arrange
          ? 'Тяни героя: вверх-вниз — глубина, вбок — frontX (передний) или jitter. Слайм вбок — enemyFrontX.'
          : 'Включи «Перетаскивание», чтобы двигать персонажей пальцем или мышью.' }),
        this.slider('overlap', CONFIG.formation, 'overlap', 0.3, 1.3, 0.01, 'formation'),
        this.slider('arc', CONFIG.formation, 'arc', -40, 40, 1, 'formation'),
        this.slider('frontX', CONFIG.formation, 'frontX', 0.2, 0.7, 0.005, 'formation'),
        this.slider('enemyFrontX', CONFIG.formation, 'enemyFrontX', 0.4, 0.9, 0.005, 'formation'),
        this.slider('heroHeight', CONFIG.formation, 'heroHeight', 0.1, 0.4, 0.005, 'formation'),
        ...(isHero ? [
          this.slider(`${sel}.depth`, place, 'depth', 0, 1, 0.01, placeBranch),
          this.slider(`${sel}.jitter`, place, 'jitter', -60, 60, 1, placeBranch),
        ] : []),
        this.buttons([opt('Copy formation', 'copyF')], () => false, () => this.copyFormation())),
      ...this.group('Глубина',
        ...['min', 'max', 'farScale', 'nearScale', 'farHaze', 'nearHaze'].map((k) =>
          this.slider(k, CONFIG.formation.depth, k, 0, k.endsWith('Scale') ? 1.5 : 1, 0.01, 'formation.depth'))),
      ...this.group(`Фон: ${bgId}`,
        this.slider(`${bg.floorY ? 'floorY' : 'pathY'} верх`, bg.floorY ?? bg.pathY, 0, 0.4, 1, 0.005, `backgrounds.${bgId}`),
        this.slider(`${bg.floorY ? 'floorY' : 'pathY'} низ`, bg.floorY ?? bg.pathY, 1, 0.4, 1, 0.005, `backgrounds.${bgId}`),
        this.slider('focusX', bg, 'focusX', 0, 1, 0.01, `backgrounds.${bgId}`)),
      ...this.group('Config',
        this.buttons([opt('Copy config', 'copy')], () => false, () => this.copy()),
        this.out = this.h('textarea', { readOnly: true, placeholder: 'Изменённые ветки появятся здесь' })),
    );
  }

  // Режим «Риг»: точки крепления и вращения каждой части, центр наклона корпуса, ручная поза, Copy rig.
  // Пока ползунок двигается, юнит стоит в позе покоя: жёлтые точки на стенде — pivot частей, зелёная — hip.
  rigGroup(u, tex) {
    const cfg = CONFIG.rig[tex], br = `rig.${tex}`;
    const T = u.body, out = [];
    out.push(this.slider('hip.x', cfg.torso.hip, 'x', 0, T.width, 1, br), this.slider('hip.y', cfg.torso.hip, 'y', 0, T.height, 1, br));
    for (const part of u.rig.parts) {
      // Шмотки: ползунки правят надетый вариант (config.rig.*.gear); снятые не показываются
      if (part.cfg.gear && part.hidden) continue;
      const c = part.cfg.gear ? part.alt : part.cfg, w = part.main.width, h = part.main.height, n = part.cfg.role;
      out.push(this.h('div', { className: 'note', textContent: `${n} · ${c.texture}` }),
        this.slider(`${n} attach.x`, c.attach, 'x', 0, T.width, 1, br), this.slider(`${n} attach.y`, c.attach, 'y', 0, T.height * 1.3, 1, br),
        this.slider(`${n} pivot.x`, c.pivot, 'x', 0, w, 1, br), this.slider(`${n} pivot.y`, c.pivot, 'y', 0, h, 1, br),
        this.slider(`${n} angle`, c, 'angle', -90, 90, 0.5, br), this.slider(`${n} scale`, c, 'scale', 0.1, 2, 0.005, br),
        this.slider(`${n} depth`, c, 'depth', -5, 15, 0.5, br));
    }
    // Ручная поза (слой действия): те же ключи, что в config.anim.*.rig; хвост «Y» — подъём части в px
    const keys = ['tr', 'tx', 'ty', ...new Set(u.rig.parts.flatMap((p) => [p.cfg.role, `${p.cfg.role}Y`]))].filter((k) => k in u.rigAct);
    out.push(this.h('div', { className: 'note', textContent: 'Поза вручную (rigAct): вперёд +, ° / px' }),
      ...keys.map((k) => { const px = /^t[xy]$|Y$/.test(k), m = px ? 40 : 150; return this.slider(`поза ${k}`, u.rigAct, k, -m, m, 0.5, null); }));
    const reset = () => { Object.keys(u.rigAct).forEach((k) => { u.rigAct[k] = 0; }); this.render(); };
    out.push(this.buttons([{ label: 'Сбросить позу' }, { label: 'Copy rig' }], () => false, (o) => (o.label === 'Copy rig' ? this.copyRig(tex) : reset())));
    // Референс: цельная картинка (rig.ref) того же роста — поверх (полупрозрачно) или рядом
    if (cfg.ref) {
      const lab = this.lab;
      out.push(this.buttons([{ label: 'референс поверх', value: 'over' }, { label: 'референс рядом', value: 'side' }], (o) => lab.refMode === o.value,
        (o) => { lab.refMode = lab.refMode === o.value ? 'off' : o.value; this.render(); }));
    }
    return this.group(`Риг: ${tex}`, ...out);
  }

  // JSON config.rig.<персонаж> в буфер и в поле (вставить в config.js)
  async copyRig(tex) {
    const text = JSON.stringify({ rig: { [tex]: CONFIG.rig[tex] } }, null, 2);
    this.out.value = text;
    try { await navigator.clipboard.writeText(text); this.flashNote('Rig скопирован'); }
    catch { this.out.select(); this.flashNote('Буфер недоступен — скопируй из поля'); }
  }

  // JSON ветки config.formation (+ рост героев из sprites) в буфер и в поле.
  async copyFormation() {
    const heights = {};
    for (const id of CONFIG.party) {
      const tex = CONFIG.heroes[id].texture;
      heights[tex] = { height: CONFIG.sprites[tex].height };
    }
    const text = JSON.stringify({ formation: CONFIG.formation, sprites: heights }, null, 2);
    this.out.value = text;
    try { await navigator.clipboard.writeText(text); this.flashNote('Formation скопирован'); }
    catch { this.out.select(); this.flashNote('Буфер недоступен — скопируй из поля'); }
  }

  // Ползунки для всех чисел ветки config (один уровень вложенности), цвета пропускаются.
  autoSliders(branch) {
    const obj = branch.split('.').reduce((o, k) => o[k], CONFIG);
    const out = [];
    const add = (o, prefix) => {
      for (const [k, v] of Object.entries(o)) {
        if (v && typeof v === 'object' && !Array.isArray(v)) { if (!prefix) add(v, `${k}.`); continue; }
        if (typeof v !== 'number' || /color|tint|core/i.test(k)) continue;
        const a = Math.abs(v);
        let min, max, step;
        if (/Deg$|^angle$/.test(k)) { max = Math.max(45, a * 3); min = -max; step = 0.5; }
        else if (a <= 1 && !Number.isInteger(v)) { min = v < 0 ? -1 : 0; max = 1; step = 0.001; }
        else { min = v < 0 ? -a * 3 : 0; max = Math.max(10, a * 3); step = (a >= 10 || Number.isInteger(v)) ? 1 : 0.01; }
        out.push(this.slider(prefix + k, o, k, min, max, step, branch));
      }
    };
    add(obj, '');
    return out;
  }

  // JSON изменённых веток в буфер; textarea — запасной вариант.
  async copy() {
    const out = {};
    for (const path of this.changed) {
      const keys = path.split('.');
      let src = CONFIG, dst = out;
      keys.forEach((k, i) => {
        src = src[k];
        if (i === keys.length - 1) dst[k] = structuredClone(src);
        else dst = dst[k] ??= {};
      });
    }
    const text = JSON.stringify(out, null, 2);
    this.out.value = text;
    try {
      await navigator.clipboard.writeText(text);
      this.out.placeholder = '';
      this.flashNote('Скопировано в буфер');
    } catch {
      this.out.select();
      this.flashNote('Буфер недоступен — скопируй из поля');
    }
  }

  flashNote(msg) {
    const n = this.h('div', { className: 'note', textContent: msg });
    this.out.after(n);
    setTimeout(() => n.remove(), 2000);
  }
}
