import { deepFreeze } from '../engine/types.js';
import { SCENE_EVENT_POOLS } from './expedition-event-pools.js';

export const line = (en, zh) => ({ en, 'zh-CN': zh });

export const CLIMB_EVENT_REFUSALS = deepFreeze({
  notEnoughGold: line('Not enough gold for this bargain.', '金币不够，做不了这笔交易。'),
  notEnoughHp: line('You must have at least 1 HP left after helping.', '帮忙后必须至少剩下 1 点生命。'),
  invalidUpgrade: line('Choose an eligible, unupgraded card.', '请选择一张尚未升级且可升级的牌。'),
  noUnownedRelic: line('No unowned relic fits this exact offer. Nothing is charged.', '没有符合这项报价的未拥有遗物，不会扣除代价。'),
  researchInputNotOwned: line('Choose a relic you own to hand over.', '请选择一件你持有的遗物交给托格。'),
  researchInputWrongFactionOrTier: line('Torg needs a Furnace-kin relic of the stated rarity.', '托格需要指定稀有度的熔炉族遗物。'),
  notEnoughDistinctResearchOutputs: line('Torg cannot pay the full exchange in distinct relics you do not own.', '托格没有足够数量、彼此不同且你尚未持有的遗物来付清报酬。'),
  unavailableAid: line('You cannot carry another floor skill.', '你不能再携带一项本层技能。'),
  lockedAttackTarget: line('You already chose a side to attack.', '你已经选定了攻击对象。'),
  eventAttackLocked: line('The bargain closed when you attacked.', '你动手时，这桩交易就结束了。'),
  invalidSelection: line('Choose what to offer or work on before committing.', '请先选好要交付的遗物或要升级的牌。'),
  wrongTarget: line('That choice belongs to a different target.', '这项选择不适用于当前目标。'),
  missingItem: line('You do not have the required item.', '你没有所需的物品。'),
  alreadyOwned: line('You already have that item.', '你已经持有这件物品。'),
});

// Authoring helpers emit plain records. Reuse the pinned v3 intent profiles,
// but keep native targets, story and prize custody independent of v3 rooms.
export function person(world, roomId, sourceId, id, name, lore, victoryOutcomeKey = 'victory') {
  const source = SCENE_EVENT_POOLS[world].events.find(room => room.id === roomId).targets.find(target => target.id === sourceId);
  const { art, icon, group, aidSide, combatProfile } = source;
  return { id, name, lore, icon, group, ...(art && { art }), victoryOutcomeKey,
    ...(aidSide && { aidSide, assistName: line(`${name.en} · ${aidSide === 'order' ? 'Brace' : 'Counterstrike'}`,
      `${name['zh-CN']} · ${aidSide === 'order' ? '稳姿援护' : '反击'}`) }),
    combatProfile: { ...combatProfile, id, name: name.en } };
}

export const fixture = (id, name, lore) => ({ id, name, lore });
export const outcome = (text, effects) => ({ text, ...(effects && { effects }) });
export const choice = (id, target, label, effects, { cost = [], selection = null } = {}) => ({
  id, target, label, refusal: line('This choice is not available right now.', '现在无法作出这项选择。'),
  requires: [], selection, cost, effects, outcomeKey: id,
});
export const hp = amount => ({ type: 'lose-hp', amount });
export const gold = amount => ({ type: 'gold', amount });
export const card = cardId => ({ type: 'card', cardId });
export const relic = (faction, tier, sameFaction) => ({ type: 'relic', faction, tier, sameFaction });
export const upgrade = { type: 'upgrade' };
export const rivalEdges = [['order', 'chaos'], ['chaos', 'order']];
export const aidChoices = (cast, labels) => cast.map(({ id }, i) => choice(`aid-${id}`, id, labels[i], [{ type: 'aid' }], { cost: [hp(4)] }));

export const SCOPE_CODA = line(
  'On the new scope, the spot traces two short peaks and one long one. The static resolves into the Guards’ encrypted channel. Torg prints the trace on a copper Cipher Log.',
  '新示波器的光点画出两短一长三道峰。杂音里显出了守卫的加密频道，托格把波形印在一块破译铜片上。');

export const RESEARCH_REACTIONS = deepFreeze({
  common: line('“We’re short of the plainest parts. I’m not about to be picky!” He presses your payment into your hand and bends back over the bench.',
    '「连最普通的零件都缺，哪能挑！」他把报酬塞给你，又伏到桌上。'),
  uncommon: line('“Where did you find this beauty?” He takes a dusty box off the shelf. “Grandpa left it to me. No use for my work, but you’ll get your money’s worth!” Before you lift the lid, your relic is in pieces.',
    '「好东西！哪儿弄来的？」他从积灰的架子上取下盒子。「爷爷留的。我研究用不上，可你这趟不亏！」盒盖还没打开，他已经把你的遗物拆散了。'),
  rare: line('“Durin above! What *is* this?” He looks from you to the part and back. “Your name goes right after mine on the paper!” He hands you a bag. “Grandpa’s. Better with you than on that shelf. Good luck, brother from another world!”',
    '「都林在上！这是什么？」他看你，又看零件。「论文上，我名字后面就写你的！」他从架上取下一个袋子。「爷爷留下的。你比我用得上。祝你好运，异世界的兄弟！」'),
  drink: line('You wake on the lab cot with a purse on the blanket. “Nobody’s let me talk like that in ages. Thanks to you, I want to get back to work!” The frame on his desk is still empty.',
    '醒来时，你躺在实验室的小床上，钱袋压在毯角。「好久没人陪我说这么多话了。多亏了你，我又想接着研究了！」桌上的仪器还是个空架子。'),
});
