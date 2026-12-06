import { createRng } from '../engine/rng.js';
import { deepFreeze } from '../engine/types.js';
import { HAMLET_RULES } from './hamlet-rules.js';

const copy = (en, zh) => ({ en, 'zh-CN': zh });
const logistics = (id, title, detail, choice) => ({
  id, title, intro: copy(
    `Past-route supply commission — does not alter the present. ${detail.en}`,
    `过去路线的补给委托，不改变现在。${detail['zh-CN']}`),
  cast: [], fixtures: [], choices: [choice, { id: 'leave', label: copy('Leave', '离开'), effects: [{ type: 'pass' }] }],
});

export const SUPPLY_ECHO_LOGISTICS = deepFreeze([
  logistics('splint-bench', copy('Splint Bench', '夹板凳'),
    copy('Clean splints and a seat wait beside the road.', '路边备有干净夹板和一张凳子。'),
    { id: 'splint', label: copy('Rest briefly · Heal 6 HP', '稍作休息 · 恢复6点生命'), effects: [{ type: 'heal', amount: 6 }] }),
  logistics('hold-drill', copy('Hold-Line Drill', '守线演练'),
    copy('Practice bracing the supply line.', '练习稳住补给线。'),
    { id: 'drill', label: copy('Practice Order aid · Pay 4 HP', '练习秩序援助 · 支付4点生命'),
      cost: [{ type: 'lose-hp', amount: 4 }], effects: [{ type: 'aid', side: 'order' }] }),
  logistics('breach-drill', copy('Breach Drill', '破线演练'),
    copy('Practice breaking through a blocked lane.', '练习突破堵塞的通道。'),
    { id: 'drill', label: copy('Practice Chaos aid · Pay 4 HP', '练习混沌援助 · 支付4点生命'),
      cost: [{ type: 'lose-hp', amount: 4 }], effects: [{ type: 'aid', side: 'chaos' }] }),
  logistics('field-anvil', copy('Field Repair Bench', '修理台'),
    copy('Tune one card with the tools laid out here.', '用台上的工具调校一张牌。'),
    { id: 'repair', label: copy('Upgrade one card · Pay 20G', '升级一张牌 · 支付20金币'),
      cost: [{ type: 'gold', amount: -20 }], effects: [{ type: 'upgrade' }] }),
]);

export const commissionRng = (seed, commissionNo, packId, ...domain) =>
  createRng(JSON.stringify([HAMLET_RULES, seed, commissionNo, packId, ...domain]));
export const commissionNodeId = (commissionNo, packId, r, col) => `echo:${commissionNo}:${packId}:${r}:${col}`;

// One shuffle deals the four branches across the two event rows, without replacement.
export const commissionLogistics = (seed, commissionNo, packId) =>
  commissionRng(seed, commissionNo, packId, 'logistics').shuffle(SUPPLY_ECHO_LOGISTICS);
