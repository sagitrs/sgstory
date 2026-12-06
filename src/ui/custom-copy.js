import { modeNames } from './i18n.js';
import { eraTranslator } from './worlds-era-copy.js';

const copy = {
  campaign: modeNames.custom,
  warrior: ['Warrior', '战士'],
  rogue: ['Rogue', '游侠'],
  start: ['Start', '开始'],
  setup: ['Build your expedition', '组建你的远征'],
  setupIntro: ['Choose a hero and combine Floor Packs for one expedition.', '选择旅人并混搭楼层卡包，开启一局远征。'],
  newRun: ['New Custom Run', '新建自定义远征'],
  resumeRun: ['Back to saved run', '返回已存远征'],
  available: ['Available cards', '可用卡牌'],
  runSize: ['This run: 11 rows, 2 event visits, 1 endpoint', '本局：11 站、2 次事件、1 处终点'],
  needCombat: ['Add a combat pack; these four sites supply events only.', '请再选一个战斗卡包；这四处地点只提供事件。'],
  needPack: ['Select at least one Floor Pack.', '请至少选择一个楼层卡包。'],
  marshShared: ['Marsh eras share identical combat and event content in this revision.', '此版本中，玻璃沼泽各时代的战斗和事件内容相同。'],
  peacefulEvents: ['Peaceful events', '和平事件'],
  peaceful: ['Peaceful', '和平'],
  optionalSeed: ['Seed (optional)', '种子（选填）'],
  corrupt: ['This Custom save cannot be read. Its bytes will be kept until you confirm replacement.', '无法读取自定义存档。确认替换前会保留原始存档。'],
  replaceRun: ['Replace Custom run?', '替换自定义远征？'],
  replaceBody: ['This replaces only the Custom save. Story and archive saves stay unchanged.', '仅替换自定义模式存档。故事模式及旧版存档不受影响。'],
  saveFailed: ['Could not save the Custom run. No changes were published.', '无法保存自定义远征，画面未更新。'],
  abandon: ['Abandon expedition', '放弃远征'],
  abandonBody: ['End this expedition? Choose another mode or close the tab to suspend it instead.', '要结束本次远征吗？若只想暂停，切换模式或关闭标签页即可。'],
  cacheTitle: ['Choose a Common relic', '选择一件普通遗物'],
  cacheHint: ['One from each local faction. Take one or skip, then choose a card.', '本地两方各提供一件。选一件或跳过，然后选择卡牌。'],
  skipCache: ['Skip cache', '跳过遗物'],
  receipt: ['Expedition receipt', '远征结算'],
  'victory-duel': ['Victory · Duel', '胜利 · 决斗'],
  'victory-deliver': ['Victory · Delivery', '胜利 · 交货'],
  defeat: ['Defeat', '战败'],
  abandoned: ['Abandoned', '已放弃'],
  withdrawn: ['Withdrawn · combat input limit', '已撤退 · 达到战斗操作上限'],
  rowReached: [n => `Row reached: ${n} / 11`, n => `到达站点：${n} / 11`],
  delivery: [(world, item, price, tribute) => `${world} delivery: ${item} (${price}) + ${tribute} tribute`,
    (world, item, price, tribute) => `${world}交货：${item}（${price}）＋贡金 ${tribute}`],
  localDecode: ['The Lab decoded the tapes. The Box and Frequency Jam were surrendered for two Rare relics and the Decoded Brass Strip. This outcome belongs to this expedition only.', '实验室已破译磁带。交出的解密盒与同频干扰换来了两件稀有遗物与破译铜片。此结果仅属于本次远征。'],
  goldShort: [n => `${n}G`, n => `${n} 金币`],
};
// A custody cue is not a forecast: the full exchange stays off the tile.
const custodyMicros = {
  decode: ['Lose Jam', '失同频干扰'],
  'return-ring': ['Return Ring', '归还铜环'],
  'clasp-blueprint': ['Swap Clasp', '换卡扣'],
  'take-box': ['Gain Jam', '获得同频干扰'],
  'take-ring': ['Gain Ring', '获得铜环'],
  'take-clasp': ['Gain Clasp', '获得卡扣'],
};
export const customCustodyMicro = (locale, id) => Object.hasOwn(custodyMicros, id) ?
  custodyMicros[id][locale === 'zh' ? 1 : 0] : undefined;

export const customTranslator = locale => {
  const fallback = eraTranslator(locale);
  return (key, ...args) => {
    const value = Object.hasOwn(copy, key) && copy[key][locale === 'zh' ? 1 : 0];
    return typeof value === 'function' ? value(...args) : value || fallback(key, ...args);
  };
};
