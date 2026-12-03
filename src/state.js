import { CONFIG } from './config.js';
import { DEBUG, track } from './analytics.js';

// Состояние игрока (docs/TASK_meta.md п.1): золото, уровни героев, отряд, инвентарь шмоток, что надето,
// номер похода, счётчик сундуков. Хранится в localStorage (config.meta.saveKey); любая ошибка хранилища
// (приватное окно, запрет) — играем без сохранения. Значения нового игрока — из config: отряд config.party,
// надето config.leader (weapon / costume / necklace), инвентарь — то, что надето.
const KEY = () => CONFIG.meta.saveKey;

function fresh() {
  const L = CONFIG.leader;
  const equipped = { weapon: L.weapon ?? null, necklace: L.necklace ?? null, costume: L.costume ?? null };
  return {
    v: 1,
    gold: CONFIG.meta.startGold,
    levels: Object.fromEntries(Object.keys(CONFIG.heroes).map((id) => [id, 1])),
    party: [...CONFIG.party],
    look: L.look,
    inventory: Object.values(equipped).filter(Boolean),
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
    return { ...base, ...s, levels: { ...base.levels, ...s.levels }, equipped: { ...base.equipped, ...s.equipped } };
  } catch { return base; }
}

export const STATE = load();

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
