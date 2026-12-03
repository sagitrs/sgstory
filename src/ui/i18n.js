export const LOCALE_KEY = 'sgstory.locale.v1';
const isLocale = locale => locale === 'zh' || locale === 'en';
export const otherLocale = locale => locale === 'zh' ? 'en' : 'zh';

export function loadLocale(storage, navigatorLike) {
  try {
    const stored = storage?.getItem(LOCALE_KEY);
    if (isLocale(stored)) return stored;
  } catch { /* The browser preference is still available. */ }
  return /^zh/i.test(navigatorLike?.language ?? '') ? 'zh' : 'en';
}

export function saveLocale(storage, locale) {
  if (!isLocale(locale) || !storage) return false;
  try {
    storage.setItem(LOCALE_KEY, locale);
    return true;
  } catch {
    return false;
  }
}

// Pairs are [English, Simplified Chinese]. Templates take presentation values,
// never engine objects. English world prose is sourced from the supplied pack.
const copy = {
  documentTitle: ['sgstory — Floors 20–23', 'sgstory — 20–23层'],
  documentDescription: ['A portrait deckbuilding climb from Ashen Crossroads to Starlit Spire (Floors 20–23).',
    '从灰烬十字路口登上星蚀尖塔（20–23层）的竖屏牌组构筑游戏。'],
  localeButton: ['中文', 'EN'], switchLocale: ['Switch to Simplified Chinese', '切换到英语'],
  floorChip: [n => `F${n}`, n => `${n}层`], floor: ['Floor', '楼层'],
  health: [(n, max) => `${n}/${max} HP`, (n, max) => `${n}/${max} 生命`],
  healthLabel: [(n, max) => `${n} of ${max} HP`, (n, max) => `生命 ${n}，上限 ${max}`],
  gold: [n => `${n} Gold`, n => `${n} 金币`], goldShort: [n => `${n} G`, n => `${n} 金币`],
  blockAmount: [n => `${n} Block`, n => `${n} 格挡`],
  energy: ['Energy', '能量'], energyAmount: [n => `${n} Energy`, n => `${n} 能量`],
  energyLabel: [(n, max) => `${n} of ${max} Energy`, (n, max) => `能量 ${n}，上限 ${max}`],
  inspectRun: ['Inspect run', '查看本局'], deck: ['Deck', '牌组'], map: ['Map', '地图'],
  inspectRelics: [n => `Inspect relics and blessings (${n} relics)`, n => `查看遗物与祝福（${n} 件遗物）`],
  relicCount: [n => `Relics ${n}`, n => `遗物 ${n}`],
  runHistory: ['Run History', '战史'], relics: ['Relics', '遗物'], blessing: ['Blessing', '祝福'], relic: ['Relic', '遗物'],
  relicsAndBlessings: ['Relics & blessings', '遗物与祝福'], noModifiers: ['No relics or blessings yet.', '尚无遗物或祝福。'],
  mapTitle: [n => `Floor ${n} map`, n => `第 ${n} 层地图`], deckTitle: [n => `Run deck · ${n}`, n => `本局牌组 · ${n} 张`],
  pileTitle: [(pile, n) => `${pile} pile · ${n}`, (pile, n) => `${pile}堆 · ${n} 张`],
  noCards: ['No cards here.', '这里没有卡牌。'], noHistory: ['Completed runs will appear here.', '完成的冒险会记录在这里。'],
  close: ['Close', '关闭'], closeInspection: ['Close inspection', '关闭详情'],
  cardTray: ['Card tray', '卡牌栏'], actionCards: ['Action cards', '行动牌'], endTurn: ['End Turn', '结束回合'],
  cardPages: ['Card pages', '卡牌分页'], previousPage: ['Previous card page', '上一页卡牌'], nextPage: ['Next card page', '下一页卡牌'],
  emptyHand: ['Your hand is empty.', '手中没有卡牌。'],
  mapHint: ['Tap a reachable node, or drag Advance onto it.', '点击可达节点，或将「前进」拖到节点上。'],
  gestureHint: ['Drag a card onto a target, or tap to select.', '拖动卡牌到目标上，或点击卡牌进行选择。'],
  release: ['Release to play', '松手打出'], saveUnavailable: ['Local saving is unavailable.', '无法在本地存档。'],
  rowLabel: [(n, label, state) => `Row ${n}: ${label}, ${state}`, (n, label, state) => `第 ${n} 排：${label}，${state}`],
  battleHeader: [(type, turn) => `${type} · Turn ${turn}`, (type, turn) => `${type} · 第 ${turn} 回合`],
  intentTitle: [(name, type) => `${name} (${type})`, (name, type) => `${name}（${type}）`],
  entrance: ['Tower entrance', '高塔入口'], runSeed: ['Run seed', '本局种子'],
  seedLabel: [seed => `Seed: ${seed}`, seed => `种子：${seed}`], randomSeed: ['Random if blank', '留空则随机生成'],
  newRun: ['New Run', '新开一局'], startingBlessing: ['Starting blessing', '启程祝福'],
  offerBlessing: ['Offer one blessing at the altar.', '在祭坛上选取一项祝福。'], chooseRoute: ['Choose your route', '选择路线'],
  spoils: ['Spoils of battle', '战利品'], claimReward: ['Claim your reward', '领取奖励'],
  rewardBoss: ['Take the rare card or skip it.', '领取这张稀有牌，或跳过。'],
  rewardNormal: ['Take one card or skip the draft.', '选取一张卡牌，或跳过。'],
  encounter: ['Encounter', '奇遇'], respite: ['Respite', '歇息'], warmth: ['A moment of warmth', '篝火余温'],
  smithAtCampfire: ['Choose a card to upgrade at the campfire.', '在篝火旁选择一张卡牌升级。'],
  restOrSmith: ['Recover 30% max HP or improve one card.', '恢复最大生命值的 30%，或升级一张卡牌。'],
  treasure: ['Treasure', '宝藏'], sealedChest: ['A sealed chest', '密封的宝箱'], chestContents: ['A relic and gold await inside.', '箱中藏有一件遗物和一些金币。'],
  treasureOpened: ['Treasure Opened', '宝箱已开启'], treasureOpenedSubtitle: ['You found these spoils inside the chest.', '你从宝箱中获得了以下战利品。'],
  treasureSpoils: ['Treasure Spoils', '宝箱战利品'], floorRelicsCollected: ['All floor relics already collected.', '本层遗物已全部收集。'],
  tradingPost: ['Trading post', '交易站'], merchant: [floor => `${floor} Merchant`, floor => `${floor}商人`],
  removeAtPedestal: ['Choose a deck card to remove at the pedestal.', '在除牌台上选择一张卡牌移除。'],
  shopOptions: ['Buy supplies or pay to thin your deck.', '购买补给，或付费精简牌组。'], serviceUsed: ['Service used', '服务已使用'],
  towerPrevails: ['The tower prevails', '止步高塔'], towerConquered: ['Tower conquered', '征服高塔'],
  floorConquered: [floor => `${floor} conquered`, floor => `已征服${floor}`],
  runReceipt: ['Run receipt', '冒险结算'], battlesWon: ['Battles won', '胜场'], finalHp: ['Final HP', '剩余生命'], goldLabel: ['Gold', '金币'], cards: ['Cards', '卡牌'],
  altar: ['Floor Altar', '楼层祭坛'], reward: ['Reward', '奖励'], campfire: ['Campfire', '篝火'],
  chest: ['Chest', '宝箱'], merchantCounter: ['Merchant Counter', '商人柜台'], pedestal: ['Card Removal Pedestal', '除牌台'],
  returnToBase: ['Return to Floor 20', '返回20层'],
  chooseDestination: ['Choose a reachable destination.', '选择一个可达的目的地。'],
  skipReward: ['Continue without taking a card.', '不拿卡牌，继续前进。'],
  continueTreasure: ['Continue', '收下并继续'], continueTreasureRules: ['Return to the map.', '收下战利品并返回地图。'],
  openTreasure: ['Find a relic and 25–40 Gold.', '获得一件遗物和 25–40 金币。'],
  cancelSelection: ['Go back without changing your deck.', '返回，不更改牌组。'], leaveShop: ['Return to the map.', '返回地图。'],
  returnReceipt: ['Save this run receipt and return to the Crossroads.', '保存本局战绩，返回灰烬十字路口。'],
  enterPortal: ['Climb to the Cinder Kiln on Floor 21.', '登上第 21 层的烬炉工坊。'],
  restHeal: [n => `Heal ${n} HP (30% of max HP).`, n => `恢复 ${n} 点生命（生命上限的 30%）。`],
  upgradeCard: [(name, rules) => `Upgrade to ${name}: ${rules}`, (name, rules) => `升级为${name}：${rules}`],
  chooseUpgrade: ['Choose a card to upgrade permanently.', '选择一张卡牌永久升级。'],
  removeCard: [name => `Permanently remove ${name} from the deck.`, name => `从牌组永久移除「${name}」。`],
  chooseRemoval: ['Choose a card to remove permanently.', '选择一张卡牌永久移除。'],
  eventGold: [n => `${n > 0 ? 'Gain' : 'Pay'} ${Math.abs(n)} Gold`, n => `${n > 0 ? '获得' : '支付'} ${Math.abs(n)} 金币`],
  eventRelic: ['Gain a relic', '获得一件遗物'], eventUpgrade: ['Upgrade a random eligible card', '随机升级一张可升级的卡牌'],
  eventRemove: ['Remove a random card', '随机移除一张卡牌'],
  eventCard: [name => `Add ${name} to the deck`, name => `将「${name}」加入牌组`],
  eventLeave: ['Leave without taking anything.', '空手离开。'],
  noEffect: ['No effect', '无效果'], unplayable: ['Unplayable', '无法打出'], seeRules: ['See rules', '查看效果'],
  deal: [(n, all) => `Deal ${n} dmg${all ? ' to ALL' : ''}`, (n, all) => `${all ? '对所有敌人各' : ''}造成 ${n} 点伤害`],
  gainBlock: [n => `Gain ${n} Block`, n => `获得 ${n} 点格挡`],
  statusRule: [(stat, n, self, all) => `${n < 0 ? (self ? 'Lose' : 'Remove') : self ? 'Gain' : 'Apply'} ${Math.abs(n)} ${stat}${all ? ' to ALL' : ''}`,
    (stat, n, self, all) => `${all ? '对所有敌人' : ''}${n < 0 ? (self ? '失去' : '移除') : self ? '获得' : '施加'} ${Math.abs(n)} 层${stat}`],
  drawCards: [n => `Draw ${n} card${n === 1 ? '' : 's'}`, n => `抽 ${n} 张牌`],
  gainEnergy: [n => `Gain ${n} Energy`, n => `获得 ${n} 点能量`],
  heal: [n => `Heal ${n} HP`, n => `恢复 ${n} 点生命`], loseHp: [n => `Lose ${n} HP`, n => `失去 ${n} 点生命`],
  retainBlock: ['Keep Block between turns', '回合之间保留格挡'],
  addToPile: [(n, card, pile) => `Add ${n} ${card} to ${pile}`, (n, card, pile) => `将 ${n} 张「${card}」加入${pile}`],
  microAttack: [(n, all) => `${n} ${all ? 'ALL' : 'DMG'}`, (n, all) => `${n} ${all ? '群' : '伤'}`],
  microBlock: [n => `${n} BLK`, n => `${n} 甲`], microStatus: [(n, stat, all) => `${n} ${stat}${all ? ' ALL' : ''}`,
    (n, stat, all) => `${n} ${stat}${all ? '·群' : ''}`],
  microEnergy: [n => `+${n} EN`, n => `+${n} 能`], microRetainBlock: ['Keep BLK', '保留甲'], microAdd: [n => `Add ${n}`, n => `加 ${n}`],
  microDrawRider: [n => `D${n}`, n => `抽${n}`], microJoin: [(base, rider) => `${base} · ${rider}`, (base, rider) => `${base}·${rider}`],
  damage: [n => `${n} DMG`, n => `${n} 伤`], blockBadge: [n => `+${n} BLK`, n => `+${n} 甲`],
  energyBadge: [n => `+${n} EN`, n => `+${n} 能量`],
  hpDelta: [n => `${n} HP`, n => `${n} 生命`], drawBadge: [n => `Draw ${n}`, n => `抽 ${n}`],
  summon: [name => `Summon ${name}`, name => `召唤 ${name}`], lethal: ['LETHAL', '斩杀'],
  playCard: ['Play card', '打出卡牌'], badgeJoin: [parts => parts.join(' · '), parts => parts.join('·')],
  previewHp: [range => `HP ${range}`, range => `生命 ${range}`],
  previewMaxHp: [range => `Max HP ${range}`, range => `生命上限 ${range}`],
  previewBlock: [range => `BLK ${range}`, range => `护甲 ${range}`],
  previewEnergy: [range => `Energy ${range}`, range => `能量 ${range}`],
  previewGold: [range => `Gold ${range}`, range => `金币 ${range}`],
  previewDeck: [range => `Deck ${range}`, range => `牌组 ${range}张`],
  previewLethal: [text => `LETHAL! ${text}`, text => `击杀! ${text}`],
  previewDefeat: ['Fatal!', '致命!'],
  previewBreak: [n => `Break ${n}`, n => `破甲 ${n}`],
  previewBlocked: ['Blocked', '全格挡'],
  previewAllDamage: [n => `ALL ${n} DMG`, n => `全体 ${n} 伤`],
  previewKills: [(n, total) => `Kills ${n}/${total}`, (n, total) => `击杀 ${n}/${total}`],
  previewAllLethal: ['ALL LETHAL!', '全灭!'],
  previewAllStatus: [text => `${text} to all`, text => `全体 ${text}`],
  previewDraw: [n => `Draw ${n}`, n => `抽${n}牌`],
  previewThorns: [text => `Thorns ${text}`, text => `反伤 ${text}`],
  previewThornsBlock: [n => `Thorns uses ${n} BLK`, n => `反伤消耗 ${n} 甲`],
  previewFullHp: [n => `Full HP (${n})`, n => `生命已满（${n}）`],
  previewNoChange: ['No change', '无变化'],
  previewEnter: [name => `Enter ${name}`, name => `进入 ${name}`],
  previewPortal: [(floor, name) => `Enter F${floor} · ${name}`, (floor, name) => `前往 ${floor}层 · ${name}`],
  previewStart: [effects => `Start fights ${effects}`, effects => `每战初始 ${effects}`],
  previewDrawBonus: [n => `+${n} Draw/fight`, n => `每战+${n}抽`],
  previewTurnStart: [effects => `Turn start ${effects}`, effects => `每回合开始 ${effects}`],
  previewTurnEnd: [effects => `Turn end ${effects}`, effects => `每回合结束 ${effects}`],
  previewFloorScope: ['This floor', '仅本层'],
  previewLeaveEvent: ['Leave (no change)', '离开（无变化）'],
  previewRelics: [n => `+${n} Relic${n === 1 ? '' : 's'}`, n => `+${n} 遗物`],
  previewRandomUpgrade: [n => `Upgrade ${n} random card${n === 1 ? '' : 's'}`, n => `随机升级${n}张牌`],
  previewRandomRemove: [n => `Remove ${n} random card${n === 1 ? '' : 's'}`, n => `随机移出${n}张牌`],
  previewAddNamed: [name => `Add ${name}`, name => `加入「${name}」`],
  previewBuyCard: [range => `Deck ${range}`, range => `加入牌组 (${range}张)`],
  previewBuyRelic: [name => `Gain ${name}`, name => `获得「${name}」`],
  previewPickRemoval: [n => `Pick card to remove (-${n} G)`, n => `选择移出1张牌 (-${n} 金币)`],
  previewRemove: [(name, range) => `Remove ${name} (${range})`, (name, range) => `移出「${name}」(${range}张)`],
  previewLeaveShop: ['Leave shop · To map', '离开商店 · 返回地图'],
  previewSmith: ['Pick 1 card to upgrade', '选择升级1张牌'],
  previewUpgrade: [(names, diff) => `Upgrade: ${names}${diff ? ` (${diff})` : ''}`,
    (names, diff) => `升级: ${names}${diff ? ` (${diff})` : ''}`],
  previewUpgradeDamage: [(before, after) => `${before}→${after} DMG`, (before, after) => `${before}伤→${after}伤`],
  previewUpgradeBlock: [range => `${range} BLK`, range => `${range} 甲`],
  previewUpgradeDraw: [range => `Draw ${range}`, range => `抽牌 ${range}`],
  previewUpgradeHeal: [range => `Heal ${range}`, range => `治疗 ${range}`],
  previewUpgradeHpLoss: [range => `Self damage ${range}`, range => `自伤 ${range}`],
  previewUpgradeCost: [range => `Cost ${range}`, range => `耗能 ${range}`],
  previewCancel: ['Cancel', '取消选择'],
  previewChest: ['Open chest · Gold & Relic', '打开宝箱 · 获得金币与遗物'],
  previewAddDeck: [range => `Add to deck (${range})`, range => `加入牌组 (${range}张)`],
  previewCollect: ['Collect & return', '收下战利品 · 返回地图'],
  previewSkip: ['Skip · To map', '跳过选牌 · 返回地图'],
  previewSkipCard: ['Skip card', '跳过选牌'],
  previewWin: ['Finish run · Victory', '结束冒险 · 胜利'],
  previewReturn: ['Save receipt · Return to F20', '保存战报 · 返回 20层基地'],
  unknownName: ['Unknown', '未知'], unknownDescription: ['No description available.', '暂无说明。'],
  actionUnavailable: ['That action is not available.', '当前无法执行该行动。'],
};

const labels = {
  pile: { drawPile: ['Draw', '抽牌'], discardPile: ['Discard', '弃牌'], exhaustPile: ['Exhaust', '消耗'], hand: ['Hand', '手牌'] },
  status: {
    strength: ['Strength', '力量'], dexterity: ['Dexterity', '敏捷'], vulnerable: ['Vulnerable', '易伤'], weak: ['Weak', '虚弱'],
    frail: ['Frail', '脆弱'], poison: ['Poison', '中毒'], metallicize: ['Metallicize', '金属化'], thorns: ['Thorns', '荆棘'], ritual: ['Ritual', '仪式'],
  },
  shortStatus: { strength: ['STR', '力'], dexterity: ['DEX', '敏'], vulnerable: ['VULN', '易'], weak: ['WEAK', '弱'],
    frail: ['FRAIL', '脆'], poison: ['PSN', '毒'], metallicize: ['MET', '金'], thorns: ['THN', '棘'], ritual: ['RIT', '仪'] },
  microDebuff: { vulnerable: ['V', '易'], weak: ['W', '弱'], frail: ['F', '脆'], poison: ['P', '毒'] },
  keyword: { power: ['Power', '能力'], exhaust: ['Exhaust', '消耗'], innate: ['Innate', '固有'], retain: ['Retain', '保留'],
    ethereal: ['Ethereal', '虚无'], upgraded: ['Upgraded', '升级'] },
  previewStatus: { vulnerable: ['Vuln', '易伤'] },
  previewNode: { elite: ['Elite', '精英战'], rest: ['Rest', '休息点'], boss: ['Boss', '首领战'] },
  node: { portal: ['Portal', '传送门'], blessing: ['Altar', '祭坛'], combat: ['Battle', '战斗'], elite: ['Elite', '精英'],
    event: ['Event', '事件'], rest: ['Rest', '休息'], treasure: ['Chest', '宝箱'], shop: ['Shop', '商店'], boss: ['Boss', '首领'] },
  intent: { attack: ['Attack', '攻击'], block: ['Block', '防御'], buff: ['Buff', '强化'], debuff: ['Debuff', '削弱'],
    summon: ['Summon', '召唤'], mixed: ['Mixed', '复合'], wait: ['Wait', '等待'] },
  phase: { base: ['Base', '据点'], blessing: ['Blessing', '祝福'], map: ['Map', '地图'], combat: ['Combat', '战斗'],
    reward: ['Reward', '奖励'], event: ['Event', '事件'], rest: ['Rest', '休息'], treasure: ['Treasure', '宝箱'], shop: ['Shop', '商店'],
    victory: ['Victory', '胜利'], defeat: ['Defeat', '失败'] },
  nodeState: { current: ['current', '当前位置'], reachable: ['reachable', '可前往'], visited: ['visited', '已到访'], future: ['future', '尚未到达'] },
  action: { portal: ['Enter Portal', '进入传送门'], advance: ['Advance', '前进'], 'skip-reward': ['Skip', '跳过'],
    rest: ['Rest', '休息'], smith: ['Smith', '锻造'], cancel: ['Cancel', '取消'], open: ['Open', '打开宝箱'],
    remove: ['Remove Card', '移除卡牌'], 'leave-shop': ['Leave', '离开商店'], 'return-to-base': copy.returnToBase },
};

const localeIndex = locale => locale === 'zh' ? 1 : 0;
export const translator = locale => (key, ...args) => {
  const value = copy[key][localeIndex(locale)];
  return typeof value === 'function' ? value(...args) : value;
};
export const label = (locale, group, id) => labels[group]?.[id]?.[localeIndex(locale)];

// Registry IDs are unchanged. Intent names are the only canonical keys for
// definitions without IDs. Missing third-party copy gets a localized fallback.
const worldText = {
  'floor20-base': { name: '灰烬十字路口', subtitle: '高塔之下，一座幽静的石厅' },
  'floor21-kiln': { name: '烬炉工坊', subtitle: '熔炉轰鸣，黄铜齿轮驱动炉渣铸成的造物' },
  'floor22-marsh': { name: '镜沼泽', subtitle: '水洼流光溢彩，玻璃般的芦苇仍在生长' },
  'floor23-spire': { name: '星蚀尖塔', subtitle: '一座破碎的观星台悬于星光之中' },
  'portal-f21': { name: '通往21层的传送门' },
  wayfarer: { name: '旅人' },
  strike: { name: '打击' }, defend: { name: '防御' }, 'breaching-blow': { name: '破甲重击' },
  'kiln-tap': { name: '炉锤' }, 'brass-buckler': { name: '黄铜圆盾' }, 'slag-sweep': { name: '炉渣横扫' },
  'seam-splitter': { name: '裂缝劈斩' }, 'sparks-in-hand': { name: '掌中火星' }, 'bellows-stance': { name: '风箱架势' },
  'cooling-jacket': { name: '冷却护套' }, 'cog-shower': { name: '齿轮雨' }, 'foundry-apron': { name: '铸工围裙' },
  'white-heat': { name: '白热' }, 'backlash-plate': { name: '反震甲' }, 'pour-the-crucible': { name: '倾泻熔浆' },
  'reed-prick': { name: '芦刺' }, 'mire-mist': { name: '沼雾' }, 'opal-shell': { name: '欧泊壳' },
  'silt-snag': { name: '淤泥绊' }, 'quick-strain': { name: '急滤' }, 'vial-burst': { name: '药瓶爆裂' },
  'mirror-veil': { name: '镜幕' }, 'brittle-edge': { name: '脆刃' }, 'bog-flare': { name: '沼火' },
  'emerald-bloom': { name: '翠毒绽放' }, 'prism-lattice': { name: '棱镜晶格' }, 'clear-reflux': { name: '清液回流' },
  'star-needle': { name: '星芒针' }, 'orbit-guard': { name: '环轨守御' }, 'dawn-reserve': { name: '晨曦储能' },
  'comet-sweep': { name: '彗星横扫' }, 'light-step': { name: '轻步' }, 'meteor-thread': { name: '流星连缀' },
  'polished-axis': { name: '抛光转轴' }, 'sun-furnace': { name: '日炎熔炉' }, 'spare-orbit': { name: '备用轨道' },
  'fixed-star': { name: '恒星' }, 'halo-of-spines': { name: '棘刺光环' }, 'zenith-array': { name: '天顶阵列' },
  'warm-anvil': { name: '温热铁砧', description: '本层每场战斗开始时，获得 1 点力量。' },
  'stoked-hearth': { name: '旺火炉膛', description: '本层每个你的回合结束时，获得 2 点格挡。' },
  'kiln-tithe': { name: '炉火献礼', description: '立即获得 35 金币；本局每场战斗开始时多抽 1 张牌。' },
  'dew-crown': { name: '露珠之冠', description: '本层每场战斗开始时，对所有敌人施加 3 层中毒。' },
  'moss-mantle': { name: '苔藓披风', description: '本层每场战斗开始时，获得 2 点敏捷。' },
  'clearwater-oath': { name: '清水之誓', description: '立即恢复 9 点生命；本局每场战斗开始时获得 5 点格挡。' },
  'first-light': { name: '初光', description: '本层每场战斗开始时，额外获得 1 点能量并多抽 1 张牌。' },
  'patient-orbit': { name: '静守星轨', description: '本层每场战斗开始时，获得 2 层金属化。' },
  'zenith-vow': { name: '天顶誓约', description: '本局每场战斗开始时，获得 1 点力量和 1 点敏捷。' },
  'lodged-rivet': { name: '嵌入的铆钉', description: '每场战斗开始时，获得 1 点敏捷。' },
  'safety-valve': { name: '安全阀', description: '你的回合开始时，获得 2 点格挡。' },
  emberspoon: { name: '余烬匙', description: '你的回合结束时，恢复 1 点生命。' },
  'mirror-bead': { name: '镜珠', description: '每场战斗开始时，多抽 1 张牌。' },
  'reed-strainer': { name: '芦苇滤器', description: '每场战斗开始时，对所有敌人施加 2 层中毒。' },
  'opal-spindle': { name: '欧泊纺锤', description: '你的回合结束时，获得 3 点格挡。' },
  'morning-lens': { name: '晨光透镜', description: '每场战斗开始时，额外获得 2 点能量。' },
  'brass-ephemeris': { name: '黄铜星历', description: '每场战斗开始时，获得 1 点力量。' },
  'falling-pin': { name: '坠星针', description: '每场战斗开始时，获得 2 层荆棘。' },
  'slag-runner-patrol': { name: '炉渣巡逻队' }, 'slag-runner': { name: '炉渣奔行者' },
  'twin-clinkers': { name: '双炉渣怪' }, 'clinker-red': { name: '赤炉渣怪' }, 'clinker-ochre': { name: '赭炉渣怪' },
  'valve-keeper-post': { name: '阀门岗哨' }, 'valve-keeper': { name: '阀门看守' },
  'furnace-warden-fight': { name: '熔炉守卫' }, 'furnace-warden': { name: '熔炉守卫' },
  'piston-colossus-fight': { name: '活塞巨像' }, 'piston-colossus': { name: '活塞巨像' },
  'mire-leech-nest': { name: '沼蛭巢穴' }, 'mire-leech': { name: '沼蛭' },
  'glasswing-pair': { name: '双玻璃翼' }, 'amber-glasswing': { name: '琥珀玻璃翼' }, 'jade-glasswing': { name: '翡翠玻璃翼' },
  'prism-toad-patrol': { name: '棱蟾巡游' }, 'prism-toad': { name: '棱镜蟾蜍' },
  'alchemist-construct-fight': { name: '炼金构装体' }, 'alchemist-construct': { name: '炼金构装体' },
  'sovereign-of-shards-fight': { name: '碎镜之主' }, 'sovereign-of-shards': { name: '碎镜之主' }, 'shard-minion': { name: '碎镜仆从' },
  'orrery-watch': { name: '星仪巡哨' }, 'orrery-hound': { name: '星仪猎犬' },
  'twin-parallax': { name: '视差双星' }, 'near-parallax': { name: '近差星' }, 'far-parallax': { name: '远差星' },
  'zenith-stair': { name: '天顶阶梯' }, 'zenith-sphinx': { name: '天顶狮身像' },
  'void-sentinel-fight': { name: '虚空哨兵' }, 'void-sentinel': { name: '虚空哨兵' },
  'celestial-arbiter-fight': { name: '星轨裁决者' }, 'celestial-arbiter': { name: '星轨裁决者' },
  'borrowed-mold': { name: '借来的铸模', description: '铸模师愿意替你重锻一件工具，条件是你能握住滚烫的夹钳。' },
  'hold-clamp': { name: '握住夹钳', description: '失去 6 点生命；随机升级一张可升级的卡牌。' },
  'sell-scrap': { name: '卖掉废料', description: '获得 18 金币。' },
  'ash-toll': { name: '灰烬过路费', description: '一个机械仆从守着暖烘烘的长凳，旁边摆着上锁的遗物匣。' },
  'pay-toll': { name: '支付过路费', description: '支付 30 金币，换取一件烬炉工坊遗物。' },
  'warm-up': { name: '取暖', description: '恢复 8 点生命。' },
  'walk-on': { name: '继续赶路', description: '空手离开。' },
  'mirror-pool': { name: '镜池', description: '倒影递来一片完好的护甲。可你们之间的池水锋利如刃。' },
  'reach-through': { name: '伸手穿过水面', description: '失去 9 点生命；获得「镜幕」。' },
  'sip-the-dew': { name: '啜饮露水', description: '恢复 7 点生命。' },
  'skim-the-silt': { name: '淘取淤泥', description: '获得 20 金币。' },
  'tinkerers-toll': { name: '修补匠的买卖', description: '一个踩着高跷的修补匠，兜售从泥沼里捞出来的好东西。' },
  'buy-the-kit': { name: '买下工具', description: '支付 55 金币，换取一件镜沼泽遗物。' },
  'trade-a-tool': { name: '拿工具交换', description: '随机失去一张牌组中的卡牌；获得 25 金币。' },
  'help-dredge': { name: '帮忙打捞', description: '失去 5 点生命；随机升级一张可升级的卡牌。' },
  'astral-orrery': { name: '星辰仪', description: '夜空模型已经停转。一个配重空缺，唯有一枚透镜还在发光。' },
  'align-the-spheres': { name: '校准星球', description: '支付 40 金币；获得「晨曦储能」。' },
  'claim-the-lens': { name: '取走透镜', description: '失去 12 点生命，换取一件星蚀尖塔遗物。' },
  'bathe-in-light': { name: '沐浴星光', description: '恢复 9 点生命。' },
  'memory-ledger': { name: '记忆账簿', description: '账簿自行写下你记得的每一招。翻到最后一页，它把羽毛笔交给了你。' },
  'erase-a-line': { name: '擦去一行', description: '失去 8 点生命；随机移除一张卡牌。' },
  'gild-a-line': { name: '给一行镀金', description: '支付 35 金币；随机升级一张可升级的卡牌。' },
  'read-it-aloud': { name: '大声朗读', description: '获得 16 金币。' },
};

const intentNames = {
  Scrape: '刮击', 'Tuck In': '缩身', 'Hot Kick': '灼热踢击', Chatter: '碎渣连响', Brace: '稳住阵脚', Clink: '铿锵撞击',
  Wrench: '扳手砸击', 'Vent Smoke': '排放烟尘', 'Steam Jets': '蒸汽喷射', 'Grate Bash': '炉栅猛击',
  'Bank Coals': '封存炭火', 'Rake Twice': '双重钩扫', Guard: '守御', Charge: '蓄力', 'Heavy Slam': '沉重砸击',
  Latch: '吸附', Rasp: '锉咬', Sink: '沉入泥中', 'Wing Cut': '翼刃', 'Fold Wings': '收翼', 'Dust Veil': '粉尘帷幕', Skim: '掠击',
  Croak: '鼓鸣', Lunge: '扑击', 'Tongue Lash': '舌鞭', 'Corrosive Spray': '腐蚀喷雾', 'Seal the Vat': '封缸', 'Twin Pistils': '双蕊连击',
  'Raise a Reflection': '唤起倒影', 'Splinter Rain': '碎片雨', 'Silver Venom': '银毒', Crownfall: '王冠坠击', 'Glass Fang': '玻璃尖牙',
  'Gear Teeth': '齿轮啮咬', 'Wind Up': '拧紧发条', Pendulum: '钟摆重击', Starshot: '星弹', Occult: '星掩',
  'Set the Sights': '锁定目标', 'Twofold Ray': '双重射线', 'Arc Beam': '弧光射束', Refract: '折射', 'Falling Stars': '群星坠落',
  'Gravitic Shell': '重力外壳', 'Null Pulse': '虚空脉冲', 'Event Horizon': '事件视界', 'Seal of Office': '裁决印记',
  'Astral Verdict': '星辰判决', 'Falling Gavel': '法槌落下', 'Seal the Court': '封闭法庭',
};

export function worldCopy(locale, definition, field = 'name') {
  if (locale !== 'zh') return definition?.[field];
  if (!definition || !Object.hasOwn(worldText, definition.id)) return undefined;
  const upgraded = field === 'name' && definition.flags?.upgraded;
  const value = worldText[definition.id][field];
  return value && upgraded ? `${value}+` : value;
}

export const intentName = (locale, intent) => locale === 'zh' ?
  (Object.hasOwn(intentNames, intent.name) ? intentNames[intent.name] : undefined) : intent.name;

// Engine errors are diagnostics, not UI strings. Recognize actionable reasons
// and avoid rendering IDs, phases, or arbitrary exception text to the player.
const reasons = {
  'not in player action phase': ['Not in player action phase', '当前不是玩家行动阶段。'],
  'card is not in hand': ['Card is not in hand', '这张牌不在手中。'],
  'card is unplayable': ['Card is unplayable', '这张牌无法打出。'],
  'not enough energy': ['Not enough energy', '能量不足'],
  'illegal target': ['Illegal target', '目标无效'],
  'not enough gold': ['Not enough gold', '金币不足'],
  'no eligible cards to upgrade': ['No eligible cards to upgrade', '没有可升级的卡牌'],
  'no upgradeable cards': ['No eligible cards to upgrade', '没有可升级的卡牌'],
  'cannot remove the last card': ['Cannot remove the last card', '不能移除最后一张卡牌。'],
  'no such action card': ['That action card is unavailable.', '该行动牌不可用。'],
  'node is not reachable': ['That destination is not reachable.', '无法前往该节点。'],
  'not an offered blessing': ['That blessing is unavailable.', '该祝福不可选。'],
  'not an offered reward': ['That reward is unavailable.', '该奖励不可选。'],
  'unknown event choice': ['That choice is unavailable.', '该选项不可用。'],
  'card is not eligible for an upgrade': ['That card cannot be upgraded.', '该卡牌不能升级。'],
  'finish or cancel removal first': ['Finish or cancel card removal first.', '请先完成或取消移除卡牌。'],
  'offer is not available': ['That offer is unavailable.', '该商品不可购买。'],
  'removal service has been used in this shop': ['The removal service has already been used.', '这家商店的除牌服务已使用。'],
  'card is not in the deck': ['That card is not in the deck.', '牌组中没有这张卡牌。'],
  'no selection to cancel': ['There is no selection to cancel.', '没有可取消的选择。'],
};

export function translateReason(locale, message) {
  const reason = message?.replace(/^[^:]+: /, '').toLowerCase();
  if (!reason) return null;
  const key = Object.keys(reasons).find(key => [undefined, ' ', ':'].includes(reason[key.length]) && reason.startsWith(key));
  return key ? reasons[key][localeIndex(locale)] : translator(locale)('actionUnavailable');
}
