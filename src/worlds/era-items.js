import { deepFreeze } from '../engine/types.js';
import { CLIMB_RELICS } from './climb-relics.js';
import { HUNGOVER } from './climb-afflictions.js';

export const BOX = 'fathers-cipher-box';
export const CLASP = 'steam-clasp';
export const RING = 'unit07-copper-ring';
export const BLUEPRINT = 'master-blueprint';
export const LAB_RARES = Object.freeze(['tape-capstan', 'phase-lamp', 'archive-hammer']);
export const RING_RARES = Object.freeze(['last-bearing', 'nameplate']);
export const ORDINARY_ERA_RELICS = CLIMB_RELICS;
export const ordinaryEraRelic = id => ORDINARY_ERA_RELICS.find(relic => relic.id === id);

const effect = (type, amount) => ({ type, amount });
const status = (status, amount) => ({ type: 'status', status, amount });
const open = (...onCombatStart) => ({ onCombatStart });
const relic = (id, en, zh, faction, rarity, description, hooks = {}) => ({
  id, world: 'kiln', faction, rarity, name: { en, 'zh-CN': zh }, icon: '◈', description, hooks,
});
export const ERA_RELICS = deepFreeze([
  ...ORDINARY_ERA_RELICS,
  relic(BOX, 'Father’s Cipher Box', '父亲的解密盒', 'dwarven', 'special', 'Carries Frequency Jam.'),
  relic(CLASP, 'Steam Clasp', '蒸汽卡扣', 'dwarven', 'special', 'First Attack each fight: gain 4 Block, or 8 at half HP or less.'),
  relic(RING, 'Unit-07’s Copper Ring', '七号的铜环', 'furnace-kin', 'special', 'Open: gain 6 Block.', open(effect('block', 6))),
  relic(BLUEPRINT, 'Master Blueprint', '大师蓝图', 'dwarven', 'rare', 'Open: draw 2 and gain 1 Energy.', open(effect('draw', 2), effect('energy', 1))),
  relic('tape-capstan', 'Tape Capstan', '卷带轴', 'dwarven', 'rare', 'Open: draw 2.', open(effect('draw', 2))),
  relic('phase-lamp', 'Phase Lamp', '相位灯', 'dwarven', 'rare', 'Open: gain 1 Energy and 6 Block.', open(effect('energy', 1), effect('block', 6))),
  relic('archive-hammer', 'Archive Hammer', '档案锤', 'dwarven', 'rare', 'Open: gain 2 Strength.', open(status('strength', 2))),
  relic('last-bearing', 'Last Bearing', '末班轴承', 'furnace-kin', 'rare', 'Open: gain 2 Dexterity.', open(status('dexterity', 2))),
  relic('nameplate', 'Unit-07’s Nameplate', '七号铭牌', 'dwarven', 'rare', 'Start: gain 3 Block.', { onTurnStart: [effect('block', 3)] }),
]);

export function eraModifiers(items) {
  return ERA_RELICS.filter(relic => items.includes(relic.id) && Object.keys(relic.hooks).length)
    .map(({ id, name, description, art, hooks }) => ({ id, name: name.en, description, ...(art && { art }), hooks }));
}

export const FREQUENCY_JAM = deepFreeze({
  id: 'frequency-jam', name: 'Frequency Jam', 'zh-CN': '同频干扰', type: 'skill', rarity: 'special',
  cost: 1, flags: { exhaust: true }, targetMode: 'single-enemy', effects: [], eraOp: 'jamOneFurnaceKin',
});
export const HEAVY_MEMORY = deepFreeze({
  id: 'heavy-memory', name: { en: 'Heavy Memory', 'zh-CN': '沉重回忆' }, unplayable: true, combatsRemaining: 2,
  card: { id: 'heavy-memory', name: 'Heavy Memory', type: 'curse', rarity: 'special', cost: null, targetMode: 'none', effects: [] },
});
export const ERA_COUNTDOWN_CURSES = Object.freeze([HUNGOVER, HEAVY_MEMORY]);

export function countEraCurses(deck, nodeId) {
  const cleared = [];
  const remaining = deck.flatMap(card => {
    if (!ERA_COUNTDOWN_CURSES.some(curse => curse.id === card.cardId) || card.lastCountedNode === nodeId) return [card];
    if (card.combatsRemaining === 1) {
      cleared.push(card.id);
      return [];
    }
    // Before expiry, a copy can have counted at most one other node.
    return [{ ...card, combatsRemaining: card.combatsRemaining - 1, lastCountedNode: nodeId }];
  });
  return { deck: remaining, cleared };
}
