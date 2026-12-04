import { translator } from './i18n.js';

const copy = {
  base: ['Ashen Crossroads', '灰烬十字路口'],
  exchange: ['Forge Exchange', '锻炉集市'],
  trial: ['Room trial · Floor 20', '房间试炼 · 第20层'],
  brief: ['The Kiln is still occupied. Visit the Forge Exchange to trade, commission an upgrade, or rob the merchant. This trial ends back here; it does not reach the Colossus.',
    '熔炉仍被占据。前往锻炉集市交易、委托强化，或抢劫商人。本次试炼将在此结束，不会挑战巨像。'],
  chooseHero: ['Choose a traveler', '选择旅人'],
  traveler: ['Each traveler brings their starter deck and 99 gold. No opening blessing.', '每位旅人携带初始牌组与99金币出发，不获得开局祝福。'],
  forgeMerchant: ['Forge Merchant', '锻炉商人'], runesmith: ['Runesmith', '符文铁匠'], hearthGuard: ['Hearth-Guard', '炉火卫士'],
  core: ['Sealed Forge Core', '封印炉芯'], cargo: ['Cargo', '货物'],
  cargoRules: ['Occupies one draw. Cannot be played, upgraded, or removed. Discards normally.', '占用一次抽牌。无法打出、强化或移除；正常弃置。'],
  trade: ['Trade', '交易'], rob: ['Rob', '抢劫'], commission: ['Commission', '委托强化'],
  leave: ['Leave', '离开'], verbs: ['Exchange actions', '集市行动'],
  gesture: ['Drag to a portrait, or select an action and tap its target.', '拖向头像，或先选择行动再点按目标。'],
  pickTarget: ['Choose a highlighted target.', '请选择高亮目标。'],
  notExchange: ['You are not at the Exchange.', '你不在锻炉集市。'],
  wrongTarget: ['This action does not apply to this target.', '该行动不适用于此目标。'],
  withdrawn: ['The merchant and escort have withdrawn.', '商人与护卫已离开。'],
  coreSold: ['The core is no longer in stock.', '炉芯已无库存。'],
  invalidSelection: ['That selection is not eligible.', '无法选择这一项。'],
  notEnoughGold: ['Not enough gold.', '金币不足。'],
  commissionUsed: ['You have already used the paid commission.', '你已使用过付费委托。'],
  outlawRefusal: ['The Runesmith permanently refuses service to outlaws.', '符文铁匠永久拒绝为叛徒服务。'],
  tradeForecast: [cost => `Buy one Sealed Forge Core for ${cost} gold. It enters your deck as Cargo.`, cost => `花费${cost}金币购买一个封印炉芯，作为货物加入牌组。`],
  robForecast: [cost => `Cost: ${cost} gold. Permanently become a forge outlaw and immediately fight the merchant and guard. The Runesmith will no longer serve you.`,
    cost => `花费：${cost}金币。你将永久成为锻炉叛徒，并立即与商人和护卫交战。符文铁匠将拒绝为你服务。`],
  commissionForecast: [cost => `Upgrade one eligible card for ${cost} gold. Once per contract.`, cost => `花费${cost}金币强化一张符合条件的牌；每份契约限一次。`],
  visitor: ['Visitor', '访客'], outlaw: ['Forge outlaw', '锻炉叛徒'],
  stocked: ['Core in stock', '炉芯有货'], offered: ['Commission available', '可接受委托'],
  occupied: ['The Colossus remains active; the Kiln is occupied.', '巨像仍在活动，熔炉仍被占据。'],
  confirmRob: ['Confirm robbery', '确认抢劫'], confirm: ['Confirm', '确认'], cancel: ['Cancel', '取消'],
  buy: ['Buy core', '购买炉芯'], exchangeFight: ['Exchange robbery', '集市劫案'],
  spoils: ['Robbery spoils', '抢劫战利品'], claim: ['Claim spoils', '领取战利品'],
  exactSpoils: [gold => `One core and ${gold} gold. No other rewards.`, gold => `一个炉芯与${gold}金币，无其他奖励。`],
  lootClaimed: [gold => `Claimed: one core and ${gold} gold.`, gold => `已领取：一个炉芯与${gold}金币。`],
  coreBought: ['Purchased: one core.', '已购买一个炉芯。'], newContract: ['New Contract', '新契约'],
  trialEnded: ['Exchange trial ended', '集市试炼已结束'], fell: ['Defeated at the Exchange', '在集市战败'],
  trialSummary: ['Back at Floor 20. This was an Exchange trial, not a full-contract victory.', '已返回第20层。本次仅为集市试炼，并未完成整份契约。'],
  defeatSummary: ['The robbery ended in defeat. No spoils were claimed.', '抢劫以战败告终，未领取任何战利品。'],
  custody: ['Core custody', '炉芯归属'], carried: ['Carried; not sold', '仍随身携带，未出售'],
  stock: ['Not acquired', '未取得'], battles: ['Battles fought', '交战次数'],
  memory: ['Saving is unavailable. Play is memory-only; replacing a saved contract is disabled.', '无法存档。进度仅保存在内存中，不能替换已保存的契约。'],
  recovery: ['Unreadable Kiln save. Embarking explicitly replaces it only if saving is available.', '无法读取熔炉存档。只有可存档时，明确选择出发才会替换它。'],
  resetDenied: ['The previous save could not be replaced.', '无法替换先前的存档。'],
  changed: ['The choice is no longer valid.', '该选择已失效。'],
};

export const kilnTranslator = locale => (key, ...args) => {
  if (!Object.hasOwn(copy, key)) return translator(locale)(key, ...args);
  const value = copy[key][locale === 'zh' ? 1 : 0];
  return typeof value === 'function' ? value(...args) : value;
};
