import { deepFreeze } from '../engine/types.js';

const text = (en, zh) => ({ en, 'zh-CN': zh });
const attack = amount => ({ type: 'attack', amount });
const block = amount => ({ type: 'block', amount });
const doom = (amount, target = 'target') => ({ type: 'status', status: 'doom', amount, target });
const faceCopy = (copy, face) => text(...Object.values(copy).map(line => line.replace(/(\d+)\/(\d+)/g, (_, base, plus) => face ? plus : base)));

function card(id, en, zh, type, rarity, cost, icon, trigger, enRule, zhRule, enMicro, zhMicro, faces, options = {}) {
  const rules = text(enRule, zhRule), micro = text(enMicro, zhMicro);
  const face = i => ({ effects: faces[i], rules: faceCopy(rules, i), micro: faceCopy(micro, i), description: faceCopy(rules, i).en });
  return { id, name: en, names: text(en, zh), type, rarity, cost, icon, trigger,
    targetMode: type === 'attack' ? 'single-enemy' : 'self', flags: {}, ...face(0), ...options,
    upgrade: { ...face(1), names: text(`${en}+`, `${zh}+`), ...(options.upgrade ?? {}) } };
}

function curse(id, en, zh, trigger, enRule, zhRule, enMicro, zhMicro) {
  return { id, name: en, names: text(en, zh), type: 'curse', rarity: 'special', cost: null, targetMode: 'none',
    icon: 'curse', trigger, unplayable: true, combatOnly: true, flags: { ethereal: true }, effects: [],
    rules: text(enRule, zhRule), micro: text(enMicro, zhMicro), description: enRule };
}

// The bindings name interpreter semantics, not serialized callbacks. The same
// transition that commits each trigger also produces its public forecast.
function pack(id, title, tags, orderedCards, stressCard, bindings) {
  const handlers = Object.fromEntries(bindings.map(([trigger, phase]) => [trigger, { phase, preview: 'transition' }]));
  return { id, title, tags, orderedCards, samplePriority: orderedCards.map(card => card.id), stressCard, handlers };
}

export const LAB_BATCH1 = deepFreeze([
  pack('cadence', text('Cadence', '节拍'), ['energy', 'sequence'], [
    card('lc-last-beat', 'Last Beat', '落拍', 'skill', 'common', 1, 'block', 'finale',
      'Gain 5/7 Block. Finale: add 4 to its base value.', '获得 5/7 格挡。压轴：这次基础格挡再加 4。', 'Finale +4', '压轴 +4盾',
      [[block(5)], [block(7)]], { bonus: 4 }),
    card('lc-step-dial', 'Step Dial', '换档', 'attack', 'common', 1, 'mixed', 'step-dial',
      'Deal 6/8. At 2 or more Energy, spend 2 instead and deal 13/16.', '造成 6/8 伤害。若至少有 2 能量，自动付 2，改造成 13/16。',
      'Light / Heavy', '轻击／重击', [[attack(6)], [attack(8)]], { alternate: 13, upgrade: { alternate: 16 } }),
    card('lc-fold-guard', 'Folding Guard', '折盾', 'skill', 'uncommon', 2, 'block', 'fold-guard',
      'Gain 12/15 Block. At exactly 1 Energy, spend 1 for 5/7 Block instead.', '获得 12/15 格挡。若恰有 1 能量，付 1，改得 5/7。',
      '1E light guard', '1费轻盾', [[block(12)], [block(15)]], { alternate: 5, upgrade: { alternate: 7 } }),
    card('lc-pickup', 'Pickup', '抢拍', 'attack', 'uncommon', 0, 'advance', 'pickup',
      'Deal 3/5, plus 4 if you already played two cards this turn. Exhaust.', '造成 3/5 伤害。若本回合此前已打至少两张牌，基础伤害再加 4。消耗。',
      'Third play +4', '第三张 +4', [[attack(3)], [attack(5)]], { bonus: 4, flags: { exhaust: true } }),
    card('lc-flywheel', 'Flywheel', '飞轮', 'attack', 'rare', 'X', 'power', 'flywheel',
      'Spend all Energy. Deal 5/6 per Energy spent, up to three hits. Requires 1 Energy.', '花光能量，每点造成一次 5/6 伤害，最多三击。至少需 1 能量。',
      'X · max 3 hits', 'X费·至多三击', [[attack(5)], [attack(6)]], { maxHits: 3 }),
  ], curse('lc-missed-beat', 'Missed Beat', '漏拍', 'unspent', 'At end of turn, lose 2 HP if you have Energy left.',
    '回合末若还有能量，失去 2 HP。', 'Unspent: −2 HP', '留费 −2HP'),
  [['finale', 'quote'], ['step-dial', 'quote'], ['fold-guard', 'quote'], ['pickup', 'quote'], ['flywheel', 'quote'], ['unspent', 'handEnd']]),
  pack('verdict', text('Verdict', '裁决'), ['doom', 'killing-hit'], [
    card('lv-writ', 'Sign the Writ', '落款', 'skill', 'common', 1, 'debuff', 'doom',
      'Apply 8/11 Doom.', '给予 8/11 厄运。', 'Doom 8/11', '厄运 8/11', [[doom(8)], [doom(11)]], { targetMode: 'single-enemy' }),
    card('lv-caliper', 'Caliper', '卡尺', 'attack', 'common', 1, 'attack', 'exact',
      'Deal 7/9. Exact kill: gain 6/8 Block.', '造成 7/9 伤害。精准击杀：获得 6/8 格挡。', 'Exact: Block', '精准得盾',
      [[attack(7)], [attack(9)]], { bonus: 6, upgrade: { bonus: 8 } }),
    card('lv-stay', 'Stay of Judgment', '缓判', 'skill', 'uncommon', 1, 'wait', 'doom',
      'Gain 5/7 Block. Apply 3/4 Doom to the target.', '获得 5/7 格挡，给予目标 3/4 厄运。', 'Block + Doom', '格挡＋厄运',
      [[block(5), doom(3)], [block(7), doom(4)]], { targetMode: 'single-enemy' }),
    card('lv-offcut', 'Offcut', '余刃', 'attack', 'uncommon', 1, 'advance', 'spill',
      'Deal 8/11. On overkill, spill the excess, up to 6/8, onto the next living enemy.', '造成 8/11 伤害。超杀：将溢出值、最多 6/8，打向下一名活敌。',
      'Spill excess', '超杀溅射', [[attack(8)], [attack(11)]], { bonus: 6, upgrade: { bonus: 8 } }),
    card('lv-black-dial', 'Black Dial', '黑表盘', 'attack', 'rare', 2, 'status', 'doom',
      'Deal 5/7 to all enemies, then apply 8/10 Doom to each survivor.', '对全体造成 5/7 伤害，再给予每名幸存敌人 8/10 厄运。',
      'Sweep + Doom', '群攻＋厄运', [[attack(5), doom(8, 'all-enemies')], [attack(7), doom(10, 'all-enemies')]],
      { targetMode: 'all-enemies' }),
  ], curse('lv-unsigned', 'Unsigned', '空印', 'no-verdict', 'At end of turn, lose 2 HP unless you increased an enemy’s Doom or killed an enemy this turn.',
    '回合末若本回合既未实际增加敌人的厄运，也未击杀敌人，失去 2 HP。', 'No verdict: −2 HP', '未盖印 −2HP'),
  [['doom', 'status'], ['exact', 'hit'], ['spill', 'hit'], ['no-verdict', 'handEnd']]),
  pack('margins', text('Margins', '牌缘'), ['hand-order', 'held'], [
    card('lm-edge', 'Edge Cut', '切边', 'attack', 'common', 1, 'attack', 'edge',
      'Deal 5/7. At either edge of your hand, deal 10/13 instead.', '造成 5/7 伤害。若在手牌任一端，改为 10/13。', 'Edge bonus', '边缘强化',
      [[attack(5)], [attack(7)]], { alternate: 10, upgrade: { alternate: 13 } }),
    card('lm-soft-fold', 'Soft Fold', '软折', 'skill', 'common', 1, 'block', 'morph',
      'Gain 4/6 Block. While held, playing a card for at least 2 Energy changes this to 11/14.', '获得 4/6 格挡。持有时若打出实付至少 2 能量的牌，本次在手期间改得 11/14。',
      'Can morph', '可蜕变', [[block(4)], [block(6)]], { alternate: 11, upgrade: { alternate: 14 } }),
    card('lm-spool', 'Double Needle', '双针', 'attack', 'uncommon', 1, 'skill', 'needle',
      'Deal 5/7. First use each combat: return to the right edge. Second use: Exhaust.', '造成 5/7 伤害。每战首次打出后回到最右端；第二次打出后消耗。',
      '{n} uses', '余 {n} 针', [[attack(5)], [attack(7)]]),
    card('lm-ink', 'Running Ink', '润墨', 'attack', 'uncommon', 2, 'buff', 'discount',
      'Deal 10/13. Playing another Skill while this is held reduces its cost by 1, to a minimum of 1, until it leaves your hand.',
      '造成 10/13 伤害。持有时打出另一张技能，本次在手期间减 1 费，最低 1。', 'Skill discounts', '技能减费', [[attack(10)], [attack(13)]]),
    card('lm-twin-margin', 'Folded Blades', '对折刃', 'attack', 'rare', 2, 'mixed', 'edge',
      'Deal 9/12 to all enemies. At either hand edge, deal 14/18 instead.', '对全体造成 9/12 伤害。若在手牌任一端，改为 14/18。',
      'Edge sweep', '边缘群攻', [[attack(9)], [attack(12)]], { targetMode: 'all-enemies', alternate: 14, upgrade: { alternate: 18 } }),
  ], curse('lm-crease', 'Crease', '折痕', 'no-edge', 'At end of turn, lose 2 HP unless you played a card from a hand edge this turn.',
    '回合末若本回合未从手牌边缘打出过牌，失去 2 HP。', 'No edge: −2 HP', '未走边 −2HP'),
  [['edge', 'quote'], ['morph', 'held'], ['needle', 'destination'], ['discount', 'held'], ['no-edge', 'handEnd']]),
]);
