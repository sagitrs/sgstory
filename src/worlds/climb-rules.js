import { deepFreeze } from '../engine/types.js';
import { floor21Kiln } from './floor21-kiln.js';
import { floor22Marsh } from './floor22-marsh.js';

export const CLIMB_RULES = 'w4.0';
export const CLIMB_WORLDS = Object.freeze(['kiln', 'marsh']);
export const CLIMB_ROWS = deepFreeze([
  ['normal'], ['normal', 'elite'], ['event', 'event'], ['shop'], ['normal'],
  ['event', 'event'], ['normal', 'elite'], ['rest'], ['normal'], ['rest'], ['endpoint'],
]);
export const NORMAL_ROWS = Object.freeze([1, 2, 5, 7, 9]);
export const TIERS = Object.freeze(['common', 'uncommon', 'rare']);
export const DRAFT_WEIGHTS = deepFreeze({ normal: [60, 33, 7], elite: [45, 40, 15], endpoint: [0, 0, 100] });
export const VICTORY_GOLD = deepFreeze({ normal: [18, 24], elite: [38, 50], endpoint: [48, 64] });
export const CLIMB_PRICES = deepFreeze({ card: [50, 75, 140], relic: [80, 125, 200] });
export const CLIMB_SERVICE_FIXTURES = deepFreeze({
  shop: { id: 'shop-counter', entityKind: 'object', lore: {
    en: 'The unattended counter holds the goods, with their prices marked.',
    'zh-CN': '柜台无人值守，商品旁都标着价格。',
  } },
  rest: { id: 'rest-bench', entityKind: 'object', lore: {
    en: 'There is room to rest or work on a single card.',
    'zh-CN': '这里可以休息，也可以磨炼一张牌。',
  } },
});
export const FIRST_KILN_PAY = 60;
export const STARTING_GOLD = 99;
export const CIPHER_STRIP = 'furnace-cipher-log';
export const CLIMB_SAFE_SCENES = Object.freeze(['base', 'stop', 'previewBoundary']);
export const CLIMB_BRIDGE_SCENES = Object.freeze(['room', 'endpoint', 'duel', 'sceneCombat']);
export const LOCAL_FACTIONS = deepFreeze({ kiln: ['furnace-kin', 'dwarven'], marsh: ['reedkeeper', 'shard-court'] });
export const DELIVERY_GOODS = deepFreeze({
  kiln: { id: 'sealed-forge-core', price: 30 },
  marsh: { id: 'cut-prism', price: 20 },
});
export const RESEARCH_TRADES = deepFreeze({
  common: { outputTier: 'uncommon', count: 1 },
  uncommon: { outputTier: 'rare', count: 1 },
  rare: { outputTier: 'rare', count: 2 },
});

function projectMarsh(encounter) {
  return { ...encounter, enemies: encounter.enemies.map(enemy => ({
    ...enemy, maxHp: Math.max(1, Math.floor(0.80 * enemy.maxHp)),
    intents: enemy.intents.map(intent => ({ ...intent, effects: intent.effects.map(effect =>
      effect.type === 'attack' ? { ...effect, amount: Math.max(1, Math.floor(0.75 * effect.amount)) } : effect) })),
  })) };
}

export const CLIMB_PACKS = deepFreeze({
  kiln: floor21Kiln.pools,
  marsh: {
    ...floor22Marsh.pools,
    enemies: {
      normal: floor22Marsh.pools.enemies.normal.map(projectMarsh),
      elite: floor22Marsh.pools.enemies.elite.map(projectMarsh),
      boss: floor22Marsh.pools.enemies.boss,
    },
  },
});
