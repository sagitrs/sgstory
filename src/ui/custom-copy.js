import { modeNames } from './i18n.js';
import { eraTranslator } from './worlds-era-copy.js';

const copy = {
  campaign: modeNames.custom,
  warrior: ['Warrior', '战士'],
  rogue: ['Rogue', '游侠'],
  needCombat: ['Add a combat pack; these four sites supply events only.', '请再选一个战斗卡包；这四处地点只提供事件。'],
  needPack: ['Select at least one Floor Pack.', '请至少选择一个楼层卡包。'],
  marshShared: ['Marsh eras share identical combat and event content in this revision.', '此版本中，玻璃沼泽各时代的战斗和事件内容相同。'],
  peacefulEvents: ['Peaceful events', '和平事件'],
  peaceful: ['Peaceful', '和平'],
  corrupt: ['This Custom save cannot be read. Its bytes will be kept until you confirm replacement.', '无法读取自定义存档。确认替换前会保留原始存档。'],
  saveFailed: ['Could not save the Custom run. No changes were published.', '无法保存自定义远征，画面未更新。'],
  cacheTitle: ['Choose a Common relic', '选择一件普通遗物'],
  cacheHint: ['One from each local faction. Take one or skip, then choose a card.', '本地两方各提供一件。选一件或跳过，然后选择卡牌。'],
  skipCache: ['Skip cache', '跳过遗物'],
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
