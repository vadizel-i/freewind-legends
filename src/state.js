import { CONFIG } from './config.js';
import { DEBUG, track } from './analytics.js';
import { scriptFor, partyFor } from './script.js';

// Состояние игрока (docs/TASK_meta.md п.1): золото, уровни героев, отряд, инвентарь шмоток, что надето,
// номер похода, счётчик сундуков. Хранится в localStorage (config.meta.saveKey); любая ошибка хранилища
// (приватное окно, запрет) — играем без сохранения. Значения нового игрока — из config: отряд — из config.script
// (partyFor(run), считается от номера похода), надето config.leader (weapon / costume / necklace).
// Новый игрок (SPEC §14): без оружия (бьёт кулаками), ульта закрыта, лидер не выбран (look = null → экран LeaderSelect).
// Деревянный посох — награда сундука похода 1, ульта открывается за стража в походе 3.
const KEY = () => CONFIG.meta.saveKey;

function fresh() {
  const equipped = { weapon: null, necklace: null, costume: null };
  return {
    v: 2,
    gold: CONFIG.meta.startGold,
    levels: Object.fromEntries(Object.keys(CONFIG.heroes).map((id) => [id, 1])),
    party: partyFor(1),
    pendingJoin: [],   // кто присоединился после последнего похода (сценка в лагере ещё не показана)
    look: null,          // 'aren' | 'mira'; null — лидер не выбран
    ultUnlocked: false,  // ульта «Звездопад» открывается победой над стражем (поход 3)
    hints: {},           // показанные подсказки первого раза: { id: true } (config.hints)
    inventory: [],
    seenGear: [],        // вещи, которые игрок уже видел на экране снаряжения (точка «!» у кнопки в лагере)
    equipped,
    run: 1,        // номер следующего похода (1-based)
    chests: 0,     // сколько сундуков открыто
  };
}

function load() {
  const base = fresh();
  try {
    const raw = localStorage.getItem(KEY());
    if (!raw) return base;
    const s = JSON.parse(raw);
    if (s?.v !== base.v) return base;
    const st = { ...base, ...s, levels: { ...base.levels, ...s.levels }, equipped: { ...base.equipped, ...s.equipped } };
    st.party = partyFor(st.run);   // отряд — всегда по номеру похода
    applyLook(st.look);
    return st;
  } catch { return base; }
}

// Облик лидера читают Unit, риг и портреты через config.leader.look — держим его равным STATE.look
function applyLook(look) {
  if (!look || !CONFIG.leader.looks.includes(look)) return;
  CONFIG.leader.look = look;
  // Подпись карточек лагеря и боя — имя выбранного облика (Aren / Mira), а не имя героя-лидера из config.heroes
  const lead = Object.values(CONFIG.heroes).find((h) => h.leader);
  if (lead) lead.name = look[0].toUpperCase() + look.slice(1);
}

export const STATE = load();

export function setLook(look) {
  STATE.look = look;
  applyLook(look);
  save();
  track('leader_pick', { look });
}

export function unlockUlt() {
  if (STATE.ultUnlocked) return false;
  STATE.ultUnlocked = true;
  save();
  return true;
}

// Подсказка первого раза показана и выполнена (config.hints): больше не появится
export function markHint(id) {
  if (STATE.hints[id]) return;
  STATE.hints[id] = true;
  save();
  track('hint_done', { id });
}

export function save() {
  try { localStorage.setItem(KEY(), JSON.stringify(STATE)); } catch { /* без сохранения */ }
}

export function reset() {
  try { localStorage.removeItem(KEY()); } catch { /* ничего */ }
  Object.keys(STATE).forEach((k) => delete STATE[k]);
  Object.assign(STATE, fresh());
}

// Экипировка лидера в форме config.leader (её читают Unit, риг и ульта)
export const loadout = () => ({ ...STATE.equipped, look: STATE.look });

// Множитель HP и урона героя от уровня (config.meta.levelMul за каждый уровень после первого)
export const levelMul = (id) => 1 + CONFIG.meta.levelMul * ((STATE.levels[id] ?? 1) - 1);

export const hasNewGear = () => STATE.inventory.some((id) => !STATE.seenGear.includes(id));
export function markGearSeen() { STATE.seenGear = [...STATE.inventory]; save(); }
export const owns = (itemId) => STATE.inventory.includes(itemId);
export const isEquipped = (itemId) => STATE.equipped[CONFIG.items[itemId]?.slot] === itemId;

export function addItem(itemId) {
  if (!owns(itemId)) STATE.inventory.push(itemId);
  save();
}

export function equip(itemId) {
  const it = CONFIG.items[itemId];
  if (!it) return;
  addItem(itemId);
  if (!STATE.seenGear.includes(itemId)) STATE.seenGear.push(itemId);   // надел — значит видел: «!» у кнопки снаряжения не нужен
  STATE.equipped[it.slot] = itemId;
  save();
  track('gear_equip', { item: itemId, slot: it.slot, rarity: it.rarity });
}

export function addGold(n) { STATE.gold += n; save(); }

// Потратить золото; false, если не хватает
export function spendGold(n) {
  if (STATE.gold < n) return false;
  STATE.gold -= n; save();
  return true;
}

// Снять вещь (ожерелье и костюм; оружие у лидера всегда в руке)
export function unequip(slot) { STATE.equipped[slot] = null; save(); }

// Конец победного похода: следующий номер, отряд по сценарию; кто пришёл — в pendingJoin (сценка в лагере)
export function completeRun() {
  const prev = STATE.party;
  STATE.run++;
  STATE.party = partyFor(STATE.run);
  STATE.pendingJoin = STATE.party.filter((id) => !prev.includes(id));
  save();
  return STATE.pendingJoin;
}

// Забрать новичков для сценки (один раз)
export function takeJoins() {
  const j = STATE.pendingJoin ?? [];
  if (j.length) { STATE.pendingJoin = []; save(); }
  return j;
}

// ?debug: «как будто пройдены походы до n» — вещи гарантированных сундуков получены и надеты, отряд по сценарию
export function debugSetRun(n) {
  STATE.inventory = [];
  STATE.equipped = { weapon: null, necklace: null, costume: null };
  STATE.ultUnlocked = n >= 4;   // ульта — за стража в походе 3
  STATE.hints = {};             // подсказки прошлых походов считаем показанными (config.hints.<id>.from)
  for (const [id, h] of Object.entries(CONFIG.hints)) if (h?.from && h.from < n) STATE.hints[id] = true;
  if (!STATE.look) setLook(CONFIG.leader.look);   // лидер не выбран — берём облик по умолчанию
  for (let k = 1; k < n; k++) {
    const id = scriptFor(k).chest?.item;
    if (id) equip(id);
  }
  STATE.run = n;
  STATE.party = partyFor(n);
  STATE.pendingJoin = [];
  save();
}

// Сила отряда — сумма уровней героев отряда (минимум для карточек похода, config.expedition.minPower)
export const partyPower = () => STATE.party.reduce((s, id) => s + (STATE.levels[id] ?? 1), 0);

// Кнопка «сброс» в ?debug: стирает сохранение и перезапускает страницу
if (DEBUG) {
  const b = document.createElement('button');
  b.textContent = 'reset save';
  b.style.cssText = 'position:fixed;left:6px;bottom:calc(env(safe-area-inset-bottom) + 6px);z-index:11;'
    + 'font:11px monospace;color:#f3e6c4;background:rgba(40,34,26,0.8);border:1px solid #7a5b45;border-radius:6px;padding:4px 8px;';
  b.addEventListener('click', () => { reset(); location.reload(); });
  document.body.appendChild(b);
}
