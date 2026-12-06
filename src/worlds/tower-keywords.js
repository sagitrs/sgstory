import { deepFreeze, integer } from '../engine/types.js';

const statusDef = (id, name, zh, cap, icon) => ({ id, name, 'zh-CN': zh, cap, icon });
export const TOWER_STATUSES = deepFreeze(Object.fromEntries([
  statusDef('temper-plate', 'Temper Plate', '淬层', 6, '▱'),
  statusDef('energized', 'Energized', '储能', 3, '⊕'),
  statusDef('overload', 'Overload', '过载', 3, '⊖'),
  statusDef('blood-cost', 'Blood Cost', '血契', 1, '♦'),
  statusDef('morning-rite', 'Morning Rite', '晨仪', 3, '☀'),
].map(def => [def.id, def])));

const effect = (type, amount) => ({ type, amount });
const status = (status, amount, target = 'self') => ({ type: 'status', status, amount, target });
const block = amount => effect('block', amount);
const damage = amount => effect('attack', amount);
const drawOne = effect('draw', 1);
const card = (id, name, zh, rarity, cost, type, targetMode, effects, keywords = {}) =>
  ({ id, name, 'zh-CN': zh, rarity, cost, type, targetMode, effects, ...keywords });
const skill = (id, name, zh, rarity, cost, effects, keywords) =>
  card(id, name, zh, rarity, cost, 'skill', 'self', effects, keywords);
const plus = (...effects) => ({ effects });
const exhaust = { exhaust: true };

export const TOWER_CARDS = deepFreeze([
  skill('scale-fold', 'Scale-Fold', '叠鳞', 'common', 1, [block(4), status('temper-plate', 2)],
    { upgrade: plus(block(6), status('temper-plate', 3)) }),
  skill('proofing-hammer', 'Proofing Hammer', '校锤', 'common', 1, [block(5)],
    { temper: 1, upgrade: { ...plus(block(7)), temper: 2 } }),
  card('thousand-forge-chisel', 'Thousand-Forge Chisel', '千锻凿', 'rare', 2, 'attack', 'single-enemy', [damage(11)],
    { masterwork: true }),
  skill('dew-reservoir', 'Dew Reservoir', '蓄露', 'common', 1, [block(5), status('energized', 1)],
    { upgrade: plus(block(7), status('energized', 1)) }),
  skill('snatch-the-tide', 'Snatch the Tide', '抢潮', 'uncommon', 0, [effect('energy', 1), status('overload', 1)],
    { flags: exhaust, upgrade: plus(effect('energy', 2), status('overload', 1)) }),
  skill('borrow-the-vein', 'Borrow the Vein', '借脉', 'uncommon', 0, [status('blood-cost', 1)],
    { flags: exhaust, upgrade: plus(status('blood-cost', 1), drawOne) }),
  card('canopy-ebb', 'Canopy Ebb', '林冠落潮', 'rare', 4, 'attack', 'all-enemies', [damage(18)],
    { heavy: true, upgrade: plus(damage(24)) }),
  card('wellbottom-echo', 'Wellbottom Echo', '井底回声', 'rare', 5, 'attack', 'single-enemy',
    [damage(30), status('weak', 2, 'target')], { heavy: true, upgrade: plus(damage(38), status('weak', 3, 'target')) }),
  skill('moor-the-skiff', 'Moor the Skiff', '系舟', 'rare', 1, [block(8), drawOne], { upgrade: plus(block(11), drawOne) }),
  card('watchmans-clapper', "Watchman's Clapper", '守夜拍', 'uncommon', 2, 'power', 'self', [status('morning-rite', 1)],
    { upgrade: { cost: 1 } }),
  card('banner-rend', 'Banner-Rend', '裂旗斩', 'common', 1, 'attack', 'single-enemy', [damage(10)],
    { selfHpCost: 1, upgrade: plus(damage(13)) }),
  card('last-stand-spike', 'Last-Stand Spike', '背水钉', 'uncommon', 1, 'attack', 'single-enemy', [damage(6)],
    { hpLossScale: 2, upgrade: plus(damage(8)) }),
  skill('relief-guard-shield', 'Relief-Guard Shield', '交班盾', 'common', 1, [block(8)], { upgrade: plus(block(11)) }),
]);

const curse = (id, name, zh, flags = {}) => card(id, name, zh, 'special', null, 'curse', 'none', [],
  { flags, unplayable: true, combatOnly: true });
export const TOWER_CURSES = deepFreeze([
  curse('overheat', 'Overheat', '过热', { ethereal: true }), curse('pain', 'Pain', '疼痛'), curse('doubt', 'Doubt', '疑虑'),
]);
export const isTowerCurse = id => TOWER_CURSES.some(def => def.id === id);

const relic = (id, name, zh, rarity, trigger, block) => ({ id, name, 'zh-CN': zh, rarity, trigger, block, hooks: {} });
export const TOWER_RELICS = deepFreeze([
  relic('thin-anvil-plate', 'Thin Anvil Plate', '薄砧片', 'common', 'temper-change', 3),
  relic('twin-chamber-pod', 'Twin-Chamber Pod', '双腔种荚', 'uncommon', 'energy-offset', 4),
  relic('cork-bracer', 'Cork Bracer', '软木护腕', 'common', 'enemy-attack-hp-loss', 4),
]);

export const clampTowerEnergy = (base, energized, overload) => Math.max(0, Math.min(6, base + energized - overload));
export const masterworkRank = ({ forgeRank = 0 }) => {
  integer(forgeRank, 'forgeRank');
  return forgeRank;
};

// Select the outbound combat face, never mutate the vault instance.
export function masterworkLoanFace(instance, instruction) {
  integer(instruction, 'instruction', 0, 3);
  const rank = masterworkRank(instance);
  return instruction < 2 ? null : { ...instance, forgeRank: instruction === 2 ? 0 : rank };
}
