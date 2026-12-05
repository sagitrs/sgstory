import { deepFreeze } from '../engine/types.js';
import { floor21Kiln } from './floor21-kiln.js';
import { floor22Marsh } from './floor22-marsh.js';

const historical = new Map([...floor21Kiln.pools.relics, ...floor22Marsh.pools.relics].map(def => [def.id, def]));
const effect = (type, amount) => ({ type, amount });
const status = (status, amount, target) => ({ type: 'status', status, amount, ...(target && { target }) });
const enemyStatus = (id, amount) => status(id, amount, 'all-enemies');
const block = amount => effect('block', amount);
const draw = amount => effect('draw', amount);
const energy = amount => effect('energy', amount);
const open = (...onCombatStart) => ({ onCombatStart });
const start = (...onTurnStart) => ({ onTurnStart });
const end = (...onTurnEnd) => ({ onTurnEnd });

function faction(world, faction, entries) {
  return entries.map(([rarity, id, en, zh, description, hooks]) => {
    const old = historical.get(id);
    return { id, world, faction, rarity, name: { en, 'zh-CN': zh }, icon: '◈',
      description: old?.description ?? description, ...(old?.art && { art: old.art }), hooks: hooks ?? old.hooks };
  });
}

export const CLIMB_RELICS = deepFreeze([
  ...faction('kiln', 'furnace-kin', [
    ['common', 'slag-apron', 'Slag Apron', '炉裙', 'Open: gain 5 Block.', open(block(5))],
    ['common', 'signal-eye', 'Signal Eye', '信号眼', 'Open: apply 1 Weak to all enemies.', open(enemyStatus('weak', 1))],
    ['common', 'pilot-fuse', 'Pilot Fuse', '引火丝', 'Open: attack all enemies for 4.', open({ ...effect('attack', 4), target: 'all-enemies' })],
    ['uncommon', 'safety-valve', 'Safety Valve', '安全阀'],
    ['uncommon', 'pressure-tooth', 'Pressure Tooth', '加压齿', 'Open: gain 1 Strength.', open(status('strength', 1))],
    ['uncommon', 'warning-coil', 'Warning Coil', '警报线圈', 'Open: apply 2 Vulnerable to all enemies.', open(enemyStatus('vulnerable', 2))],
    ['rare', 'second-heart', 'Second Heart', '第二炉心', 'Start: gain 1 Energy.', start(energy(1))],
    ['rare', 'warning-drum', 'Warning Drum', '报警鼓', 'Open: gain 2 Strength and 5 Block.', open(status('strength', 2), block(5))],
    ['rare', 'return-spring', 'Return Spring', '回程簧', 'Open: gain 4 Block. Start: draw 1.', { ...open(block(4)), ...start(draw(1)) }],
  ]),
  ...faction('kiln', 'dwarven', [
    ['common', 'chalk-line', 'Chalk Line', '粉线盒', 'Open: draw 1.', open(draw(1))],
    ['common', 'bench-vice', 'Bench Vice', '台钳', 'Open: gain 6 Block.', open(block(6))],
    ['common', 'spark-file', 'Spark File', '火星锉', 'Open: gain 2 Thorns.', open(status('thorns', 2))],
    ['uncommon', 'lodged-rivet', 'Lodged Rivet', '嵌钉'],
    ['uncommon', 'emberspoon', 'Emberspoon', '余烬勺'],
    ['uncommon', 'cap-lamp', 'Cap Lamp', '帽灯', 'Open: gain 1 Energy and 3 Block.', open(energy(1), block(3))],
    ['rare', 'grandpas-flywheel', 'Grandpa’s Flywheel', '祖父的飞轮', 'Open: gain 2 Strength and draw 1.', open(status('strength', 2), draw(1))],
    ['rare', 'double-bottom', 'Double Bottom', '双层盾底', 'Open: gain 10 Block. End: gain 2 Block.', { ...open(block(10)), ...end(block(2)) }],
    ['rare', 'shift-clock', 'Shift Clock', '换班钟', 'Open: gain 1 Energy. Start: draw 1.', { ...open(energy(1)), ...start(draw(1)) }],
    ['rare', 'first-hammer', 'First Hammer', '第一把锤', 'Open: gain 1 Ritual.', open(status('ritual', 1))],
  ]),
  ...faction('marsh', 'reedkeeper', [
    ['common', 'ferry-knot', 'Ferry Knot', '渡绳结', 'Open: gain 5 Block.', open(block(5))],
    ['uncommon', 'reed-strainer', 'Reed Strainer', '滤苇'],
    ['rare', 'flood-bell', 'Flood Bell', '涨水铃', 'Start: gain 1 Energy.', start(energy(1))],
  ]),
  ...faction('marsh', 'shard-court', [
    ['common', 'mirror-bead', 'Mirror Bead', '镜珠'],
    ['uncommon', 'opal-spindle', 'Opal Spindle', '蛋白石纺锤'],
    ['rare', 'second-face', 'Second Face', '第二张脸', 'Open: gain 2 Dexterity and draw 1.', open(status('dexterity', 2), draw(1))],
  ]),
]);

export const climbRelic = id => CLIMB_RELICS.find(relic => relic.id === id);

export function climbModifiers(items) {
  return CLIMB_RELICS.filter(relic => items.includes(relic.id))
    .map(({ id, name, description, art, hooks }) => ({ id, name: name.en, description, ...(art && { art }), hooks }));
}
