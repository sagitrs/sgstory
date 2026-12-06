import { modeNames } from './i18n.js';
import { worldsTranslator } from './worlds-copy.js';

const copy = {
  storyMode: modeNames.story,
  reconstruction: ['Reconstruction District', '重建区'],
  supplyRoute: ['Rebel Supply Route', '叛军补给线'],
  supplyRouteShort: ['Supply', '补给线'],
  newOrder: ['New Order', '新序确立'],
  year: [n => `Year ${n ? '+' : ''}${n}`, n => `${n ? '+' : '第'}${n}年`],
  marshEra: ['Contested', '争夺中'],
  marshOrder: ['Paper Timetable', '纸面班表'],
  marshOrderShort: ['Paper', '纸面'],
  marshChaos: ['Light-Sign Timetable', '光纹班表'],
  marshChaosShort: ['Light-Sign', '光纹'],
  chooseRoute: ['Choose a route', '选择路线'],
  chooseAddress: ['Four addresses, four independent services. Visit in any order.', '四个地址，各有一次服务。可按任意顺序探访。'],
  districtBack: ['All addresses', '返回街区'],
  availableService: ['Service available', '可使用服务'],
  spentAddress: ['Service completed', '服务已完成'],
  spentService: ['Local service already used.', '已使用过此地服务。'],
  decodedTapes: ['Tapes decoded · Decoded Brass Strip', '磁带已破译 · 破译铜片'],
  permanentSeat: ['Permanent Furnace-kin seat in the Dwarven Senate.', '熔炉族在矮人元老院拥有永久席位。'],
  closesAddress: [name => `This uses the address’s only service. You will keep ${name}, but can no longer hand it in here.`, name => `这会用掉此地唯一一次服务。你会保留${name}，但以后不能再在这里交还。`],
  freight: ['Freight Counter', '货运柜台'],
  freightTotal: [(item, freight, tribute, total) => `${item}: ${freight} freight + ${tribute} tribute = ${total} total.`,
    (item, freight, tribute, total) => `${item}：货运 ${freight} + 贡金 ${tribute} = 共 ${total}。`],
  transit: ['Cleared route. A new resolution changes the rating but pays no loot, draft or travel gold.', '路线已通关。再次解决终点只改变星级，不给战利品、选牌或通行费。'],
  nextF22: ['Next Floor → F22', '直达下一层 → F22'],
  previewF23: ['F23 Preview', 'F23 预览'],
  resume: ['Resume climb', '继续攀登'],
  'skip-travel': ['Skip & travel', '跳过选牌并出发'],
  skipTo: [name => `Skip & travel → ${name}`, name => `跳过并前往 → ${name}`],
  skipTravelConfirm: [name => `Leave this card reward unclaimed and travel to ${name}?`, name => `放弃本次卡牌奖励并前往${name}？`],
  pendingDraft: ['Finish or skip the pending draft first.', '请先领取或跳过待选奖励。'],
  unavailableStock: ['This offer is no longer available.', '这件货品已不可购买。'],
  pickOfferedCard: ['Choose one of the offered cards.', '请选择一张提供的牌。'],
  notEnoughCards: ['Not enough eligible cards.', '符合条件的牌不足。'],
  sameRemoveAndUpgrade: ['Choose different cards to remove and upgrade.', '请选择不同的牌来移除和强化。'],
  unreachableNode: ['This door is not reachable yet.', '这扇门尚不可到达。'],
  missingLinkedJam: ['The linked Frequency Jam card is missing.', '缺少关联的同频干扰牌。'],
  unfinishedClimb: ['Resume the unfinished climb before traveling elsewhere.', '请先继续未完成的攀登。'],
  lockedDestination: ['Clear the previous floor first.', '请先通关上一层。'],
  firstUnlock: [pay => `First clear: permanently unlock F22 and earn ${pay}.`, pay => `首次通关：永久解锁 F22，并获得 ${pay}。`],
  firstMarsh: ['First arrival: restore full HP.', '首次到达：恢复全部生命。'],
  firstMarshClear: ['First clear: unlock the F23 preview.', '首次通关：解锁 F23 预览。'],
  'travel-pack': ['travel pack', '行囊'],
  'copper-ring': ['copper ring', '铜环'],
  originalIntent: [text => `Original intent: ${text}`, text => `原意图：${text}`],
  stunned: ['Stunned', '眩晕'],
  noJamTarget: ['No living, unstunned Furnace-kin target.', '没有存活且未眩晕的熔炉族目标。'],
  illegalJamTarget: ['Jam requires a living, unstunned Furnace-kin target.', '同频干扰只能指向存活且未眩晕的熔炉族。'],
  jamRule: ['Stun one Furnace-kin enemy. It skips its entire current intent.', '眩晕一名熔炉族敌人，跳过其本次完整意图。'],
  jamMicro: ['Stun Furnace-kin', '眩晕熔炉族'],
  noDamage: ['0 HP damage', '0 生命伤害'],
  claspBlock: [n => `Steam Clasp: +${n} Block`, n => `蒸汽卡扣：+${n} 格挡`],
  claspRule: ['First Attack each fight: gain 4 Block before damage, or 8 at half HP or less.', '每战首次攻击牌在造成伤害前获得 4 格挡；生命不超过一半时改为 8。'],
  boxRule: ['Carries Frequency Jam. Surrendering the Box also removes that card.', '携带同频干扰。交出解密盒也会移除这张牌。'],
  eraCurseCleared: ['The countdown ended. The curse left your deck.', '倒计时结束，诅咒已从牌组移除。'],
  eraInputLimitRetreat: ['Combat input limit reached. Returned to F20 without rewards; the encounter is still open.', '已达战斗操作上限。无奖励返回 F20，仍可继续挑战。'],
  chooseRemove: [n => `Choose a card to remove (${n})`, n => `选择要移除的牌（${n}）`],
  chooseTune: [n => `Choose a card to upgrade (${n})`, n => `选择要强化的牌（${n}）`],
  chooseOffered: ['Choose one offered card', '从提供的牌中选一张'],
  finishRemoval: ['Remove only the selected card', '只移除已选的牌'],
  removeExact: [name => `Remove ${name}`, name => `移除${name}`],
  giveExact: [name => `Give up ${name}`, name => `交出${name}`],
  receive: [name => `Receive ${name}`, name => `获得${name}`],
  maxHPGain: [(n, max) => `Max HP +${n} → ${max}`, (n, max) => `最大生命 +${n} → ${max}`],
  perCardHP: [n => `−${n} HP per card`, n => `每张牌 −${n} 生命`],
  notEnoughHp: ['This cost must leave at least 1 HP.', '支付后至少须保留 1 点生命。'],
  invalidOrdinaryRelic: ['No eligible ordinary relic.', '没有符合条件的普通遗物。'],
  invalidRemoval: ['No eligible card to remove.', '没有可移除的牌。'],
  unsafeRemainingDeck: ['Keep at least five ordinary playable cards, including one that can damage enemies.', '至少保留五张普通可打出的牌，其中一张必须能伤害敌人。'],
  notEnoughDistinctRelics: ['Not enough distinct unowned relics for this bargain.', '未拥有的不同遗物不足，无法完成交易。'],
  missingCustodyItem: ['You are not carrying the required item.', '你未携带所需器物。'],
  eligibleSalvageHeld: ['Torg buys eligible salvage; road money is only for travelers without it.', '托格会收购合格零件；只给没有这类零件的旅人路费。'],
  reservedLabReward: ['Two distinct reserved Dwarven Rare relics', '两件不同的矮人专属稀有遗物'],
  tradeReward: [(faction, tier, n) => `Random unowned ${faction} · ${tier} ×${n}`, (faction, tier, n) => `随机未拥有的${faction} · ${tier} ×${n}`],
  farewell: ['Leave this room without taking a service.', '离开这里，不使用服务。'],
};

export const eraTranslator = locale => {
  const fallback = worldsTranslator(locale);
  return (key, ...args) => {
    if (!Object.hasOwn(copy, key)) return fallback(key, ...args);
    const value = copy[key][locale === 'zh' ? 1 : 0];
    return typeof value === 'function' ? value(...args) : value;
  };
};

export function eraRating(locale, world, star, compact = false) {
  const t = eraTranslator(locale);
  const form = key => t(compact ? `${key}Short` : key);
  const label = world === 'marsh' ? star === 0 ? form('marshOrder') : star === 6 ? form('marshChaos') : t('marshEra') :
    star === 6 ? t('newOrder') : star >= 4 ? form('supplyRoute') :
      `${t('year', 10 * (3 - star))}${star === 0 && !compact ? ` · ${t('reconstruction')}` : ''}`;
  return `${star} ★ · ${label}`;
}
