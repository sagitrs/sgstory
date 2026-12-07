import { HAMLET_TRACKS } from '../worlds/hamlet-rules.js';
import { eraTranslator } from './worlds-era-copy.js';

export const hamletLocale = locale => locale === 'zh' ? 'zh-CN' : 'en';
const copy = {
  camp: ['Ashen Crossroads', '灰烬十字口'], treasury: ['Treasury', '库金'],
  vault: ['Vault', '仓库'], embark: ['Embark', '出征'],
  campLine: ['Prepare for your next expedition.', '为下一次出征做好准备。'],
  aid: [(hp, gold) => `+${hp} HP / ${gold}G`, (hp, gold) => `+${hp} 生命 / ${gold}G`],
  aidTitle: ['Infirmary quick aid', '医舍急救'],
  aidQuote: [(hp, cost, left) => `Recover ${hp} HP for ${cost}G (${left}G left).`, (hp, cost, left) => `付 ${cost}G，恢复 ${hp} 生命，剩 ${left}G。`],
  trainingStat: [n => `+${n} Cards`, n => `额外牌 ${n}`], rackStat: [n => `${n} ${n === 1 ? 'Slot' : 'Slots'}`, n => `器物格 ${n}`],
  packStat: [n => `Keep ${n}`, n => `可保货 ${n}`], restStat: [n => `+${n} Rest`, n => `休息 +${n}`],
  'card-case': ['Extra Cards', '出征牌格'], rack: ['Combat Relic Slots', '战斗遗物格'], packs: ['Spoils Kept', '可保货物'],
  seal: ['Earned Gold Retention', '新赚金币保留率'], cauldron: ['Rest Healing', '休息治疗'], bandaging: ['Smith Healing', '锻造治疗'],
  maxTrack: ['Fully upgraded', '已升满'], level: [n => `Lv ${n}`, n => `${n} 级`],
  trackQuote: [(cost, effect, left) => `Pay ${cost}G: ${effect} (${left}G left)`, (cost, effect, left) => `付 ${cost}G，${effect}，剩 ${left}G`],
  trackShort: [(cost, effect, short) => `${cost}G: ${effect} (${short}G short)`, (cost, effect, short) => `${cost}G，${effect}，还差 ${short}G`],
  unlock: [(building, track, level) => `Unlock: ${building} · ${track} Lv ${level}`, (building, track, level) => `解锁：${building} · ${track} ${level} 级`],
  vaultCards: ['Ordinary cards', '普通卡牌'], vaultRelics: ['Ordinary relics', '普通遗物'],
  storyRares: ['Story-rare relics', '剧情稀有遗物'], keepsakes: ['Keepsakes', '纪念物'], curses: ['Curses', '诅咒'],
  emptyVault: ['Nothing stored here yet.', '此处暂无藏品。'], salvage: ['Salvage', '拆解'],
  inspectVaultCard: ['Inspect', '查看'],
  salvageQuote: [(name, gold, after) => `Salvage ${name} for ${gold}G? Treasury after: ${after}G.`,
    (name, gold, after) => `拆解${name}可得 ${gold}G。拆解后库金 ${after}G。`],
  destination: ['Destination', '目的地'], loadout: ['Loadout', '整备'], confirmEmbark: ['Confirm Embark', '确认出征'],
  chronicle: ['Chronicle', '正史远征'], commission: ['Supply Echo', '回声委托'],
  chronicleLine: ['Continue the story at its current rating.', '按当前星级继续正史。'],
  echoLine: ['Past-route supply commission — does not alter the present.', '过去路线的补给委托，不改变现在。'],
  resumeEcho: ['Resume open commission', '继续未完委托'],
  cardSlots: [(core, n, cap) => `Core ${core} + Extra ${n}/${cap}`, (core, n, cap) => `核心 ${core} + 额外 ${n}/${cap}`],
  relicSlots: [(n, cap) => `Relics ${n}/${cap}`, (n, cap) => `遗物 ${n}/${cap}`],
  starterPlus: ['Upgraded starters', '已强化初始牌'],
  starterOpt: ['Carry the + face using an extra slot. Unchecked carries the base face.', '勾选后携带强化面并占一个额外牌格；不勾选则携带基础面。'],
  none: ['None', '无'], active: ['Active', '启用'],
  jamNotice: ['The Box automatically carries Frequency Jam.', '解密盒自动携带同频干扰。'],
  principal: ['Principal Gold', '本金'],
  principalQuote: [(n, left) => `Take ${n}G principal · ${left}G stays in camp`, (n, left) => `携带本金 ${n}G · 营地保留 ${left}G`],
  vaultPick: ['Choose a highlighted vault card to complete a playable deck.', '请选择高亮的仓库牌，补齐可用牌组。'],
  trainingLoaners: [names => `Temporary training cards: ${names}`, names => `临时训练牌：${names}`],
  recall: ['Recall', '传回'], recallTitle: ['Recall to F20', '传回 F20'],
  principalReturn: [n => `Your ${n}G principal returns in full.`, n => `自己的 ${n}G 全带回。`],
  earnedReturn: [(earned, returned) => `Of ${earned}G earned this leg, ${returned}G returns.`, (earned, returned) => `这趟新赚 ${earned}G，能带回 ${returned}G。`],
  earlyReturn: ['With fewer than two scheduled victories, no earned gold or new spoils return. Loaned originals are protected unless already given up.',
    '预定战斗胜利不足两次，新赚金币和新战利品均不带回。未交出的借用原件会保留。'],
  peacefulReturn: ['Peaceful visit complete. Return to camp with your belongings.', '和平访问结束。你可以带着随身物品返回营地。'],
  clearReturn: ['Route cleared. Return with all spoils and full health.', '路线已通关。带回所有战利品并恢复全部生命。'],
  emergency: ['Leaving combat ends this fight. Re-entering starts a fresh fight at the same encounter.', '现在撤离会结束战斗。再次进入时，同一遭遇将重新开始。'],
  keepChoice: [n => `Choose up to ${n} ${n === 1 ? 'spoil' : 'spoils'}`, n => `最多选 ${n} 件战利品`],
  noSpoils: ['No new spoils will return.', '没有新战利品可带回。'],
  guaranteed: ['Already secured in the Vault', '已存入仓库'],
  returnHP: [(before, after) => `Camp HP: ${after}${after > before ? ` (first aid +${after - before})` : ''}`,
    (before, after) => `回营生命：${after}${after > before ? `（急救 +${after - before}）` : ''}`],
  pickFirst: ['Pick 1 card first', '先选 1 张牌'], skipRecall: ['Skip draft & recall', '跳过选牌并传回'],
  clearDraft: ['Final card reward (optional)', '最终卡牌奖励（可跳过）'],
  clearRelic: ['Commission faction relic (optional)', '委托阵营遗物（可跳过）'],
  finishReturn: ['Return to Camp', '返回营地'],
  returnReceipt: ['Last return', '上次归来'], defeatReceipt: ['Returned after defeat', '战败归营'], clearReceipt: ['Expedition cleared', '远征通关'],
  receiptLine: [(p, e, n, hp) => `${p}G principal · ${e}G rewards · ${n} kept · ${hp} HP`, (p, e, n, hp) => `本金 ${p}G · 收益 ${e}G · 带回 ${n} 件 · ${hp} 生命`],
  priorRules: ['This expedition finishes under prior rules; the F20 camp opens once it concludes.', '此行按旧规则完成，结束后开放营地。'],
  onwardCamp: ['Return via F20 for the next floor', '经 F20 营地前往下一层'],
  invalidUpgrade: ['No eligible card to upgrade.', '没有可强化的牌。'],
  eventAttackLocked: ['Finish the locked encounter first.', '请先完成已锁定的遭遇。'],
  useClearReturn: ['Choose your clear rewards before returning.', '请在归营前选择通关奖励。'],
};

export function hamletTranslator(locale) {
  const fallback = eraTranslator(locale);
  return (key, ...args) => {
    if (!Object.hasOwn(copy, key)) return fallback(key, ...args);
    const value = copy[key][locale === 'zh' ? 1 : 0];
    return typeof value === 'function' ? value(...args) : value;
  };
}

export function trackEffect(trackId, level, locale) {
  const value = HAMLET_TRACKS[trackId].levels[level];
  if (trackId === 'instruction') {
    const tiers = { common: 'C', uncommon: 'U', rare: 'R' };
    return Object.entries(value.faces).map(([tier, face]) =>
      `${tiers[tier]}${face === 'both' ? '/+' : ''}${tier === 'rare' ? ` ×${value.rareMax}` : ''}`).join(' · ');
  }
  if (trackId === 'appraisal') return ['C', value.uncommonMax !== 0 && `U${value.uncommonMax === null ? '' : ' ×1'}`,
    value.rareMax > 0 && `R ×${value.rareMax}`].filter(Boolean).join(' · ');
  if (trackId === 'seal') return locale === 'zh' ? `+${value} 个百分点` : `+${value} pp`;
  if (['cauldron', 'bandaging'].includes(trackId)) return `+${value} ${locale === 'zh' ? '生命' : 'HP'}`;
  return String(value);
}
