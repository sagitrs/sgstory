import { HAMLET_BUILDINGS } from '../worlds/hamlet-rules.js';
import { customTranslator } from './custom-copy.js';
import { towerTranslator } from './tower-copy.js';

export const portalLanguage = locale => locale === 'zh' || locale === 'zh-CN' ? 'zh-CN' : 'en';
const copy = {
  camp: ['Ashen Crossroads · F20', '灰烬十字口 · F20'],
  portal: ['Portal', '传送门'],
  sandbox: ['Sandbox', '远征沙盘'],
  sandboxSubtitle: ['Custom & Card Lab', '自定义 · 试验场'],
  returnToCamp: ['Return to F20', '返回 F20'],
  towerNav: ['Tower', '高塔'],
  echoNav: ['Echo', '委托'],
  customReturns: ['Custom', '自定义'],
  chronicleTitle: ['Chronicle Tower', '正史高塔'],
  echoTitle: ['Supply Echo', '回声委托'],
  customTitle: ['Custom Expedition', '自定义远征'],
  chronicleOpen: [n => `Chronicle open through F${n}`, n => `正史已开放至 F${n}`],
  firstExpedition: ['Choose your first expedition', '选择你的第一趟远征'],
  noTraveler: ['No Story traveler yet', '尚未登记故事旅人'],
  registerTraveler: ['Register traveler', '登记旅人'],
  away: ['Your Story traveler is away. Resume Story to recall and use the camp.', '故事旅人仍在楼上。继续故事并传回后，即可使用营地。'],
  resumeStory: ['Resume Story', '继续故事'],
  suspendStory: ['Suspend and visit camp', '暂存并查看营地'],
  recallStory: ['Recall to F20', '传回 F20'],
  chronicleIntro: ['Enter with your Story loadout. Your choices advance the Chronicle.', '携故事行囊出发。你的选择会推进正史。'],
  echoIntro: ['Use your Story loadout. Bring spoils back under camp rules; the Chronicle does not change.', '携故事行囊出发。按营地规则带回战利品，不改变正史。'],
  noCommissions: ['No commissions available yet.', '暂时没有可接委托。'],
  noVault: ['Register a Story traveler to use the Vault.', '登记故事旅人后即可使用仓库。'],
  resumeEcho: ['Resume open commission', '继续未完委托'],
  customIntro: ['A standalone 11-row run. Camp gold, gear and story progress do not change.', '独立的 11 站远征，不改变营地金币、装备或正史进度。'],
  savedExpedition: [(hero, r) => `Saved expedition: ${hero} · Row ${r}/11`, (hero, r) => `已存远征：${hero} · 第 ${r}/11 站`],
  resumeExpedition: ['Resume expedition', '继续远征'],
  configureExpedition: ['Configure a new expedition', '配置新远征'],
  startExpedition: ['Start expedition', '开始远征'],
  hero: ['Hero', '旅人'],
  seed: ['Seed (optional)', '种子（选填）'],
  floorPacks: ['Floor Packs', '楼层卡包'],
  availableCards: ['Available cards', '可用牌池'],
  runSize: ['This run: 11 rows, 2 event visits, 1 endpoint', '本局：11 站、2 次事件、1 处终点'],
  replaceCustomTitle: ['Replace Custom save?', '替换自定义存档？'],
  replaceCustom: ['Replace the Custom save? This cannot be undone. Your Story save is unchanged.', '替换自定义存档？此操作无法撤销，不影响故事存档。'],
  suspendCustom: ['Suspend and return to F20', '暂存并返回 F20'],
  abandonCustom: ['Abandon and return to F20', '放弃并返回 F20'],
  abandonPrompt: ['End this expedition and return to camp? You cannot resume it. Nothing enters the Vault.', '结束本次远征并返回营地？此局将无法继续，不会有物品入库。'],
  keepPlaying: ['Keep playing', '继续游玩'],
  confirmAbandon: ['Confirm abandon', '确认放弃'],
  vault: ['Vault', '仓库'],
  returns: ['Returns', '归来记录'],
  noReturns: ['No returns yet', '暂无归来记录'],
  'victory-duel': ['Duel victory', '决斗胜利'],
  'victory-deliver': ['Delivery victory', '交货胜利'],
  defeat: ['Defeated', '战败'],
  abandoned: ['Abandoned', '已放弃'],
  withdrawn: ['Withdrawn: combat input limit', '已撤退：达到战斗操作上限'],
  customReturn: [outcome => `Custom: ${outcome}`, outcome => `自定义：${outcome}`],
  unchangedRow: [r => `Row ${r}/11 · Camp unchanged`, r => `第 ${r}/11 站 · 营地资产未变`],
  replacedReturn: ['This Custom record has been replaced.', '该自定义记录已更换。'],
  campNoTraveler: ['No Story traveler yet', '尚未登记旅人'],
  awayShort: ['Your Story traveler is away', '故事仍在楼上'],
  recoveryShort: ['Story save could not be read', '无法读取故事存档'],
  recoverStory: ['Recover Story save', '恢复故事存档'],
  storyReturns: ['Story', '故事'],
  trainingPurpose: ['Extra cards', '额外牌'],
  reliquaryPurpose: ['Relic slots', '器物格'],
  depotPurpose: ['Keep spoils', '保留战利品'],
  infirmaryPurpose: ['Rest & first aid', '休息与急救'],
  buildingsVault: ['Buildings & Vault', '建筑与仓库'],
  archiveReturns: ['Archive & Returns', '档案与回执'],
  legacyAdventures: ['Legacy adventures · Separate saves', '旧版冒险 · 各自独立进度'],
  legacyClassic: ['Classic adventure', '经典冒险'],
  legacyKiln: ['Kiln adventure', '窑炉冒险'],
  vaultSummary: [(cards, relics, keepsakes) => `${cards} cards · ${relics} relics · ${keepsakes} keepsakes`,
    (cards, relics, keepsakes) => `${cards} 牌 · ${relics} 器物 · ${keepsakes} 纪念物`],
  suggestionFallback: ['Suggested next step', '建议下一步'],
};

export function portalTranslator(locale) {
  const index = portalLanguage(locale) === 'zh-CN' ? 1 : 0;
  const lang = index ? 'zh' : 'en';
  const fallback = towerTranslator(lang), custom = customTranslator(lang);
  return (key, ...args) => {
    if (['corrupt', 'needCombat', 'needPack', 'saveFailed'].includes(key)) return custom(key, ...args);
    if (!Object.hasOwn(copy, key)) return fallback(key, ...args);
    const value = copy[key][index];
    return typeof value === 'function' ? value(...args) : value;
  };
}

const buildingNames = Object.fromEntries(HAMLET_BUILDINGS.map(({ id, name }) => [id, name]));
buildingNames['hearth-infirmary'] = { en: 'Hearth Infirmary', 'zh-CN': '炉火医舍' };
// "Relic Vault" refers to the existing Reliquary, not a new building ID.
buildingNames['relic-vault'] = buildingNames.reliquary;

export function campBuildingName(building, locale) {
  const id = typeof building === 'string' ? building : building?.id;
  const lang = portalLanguage(locale);
  return Object.hasOwn(buildingNames, id) ? buildingNames[id][lang] : building?.name?.[lang] ?? id ?? '';
}
