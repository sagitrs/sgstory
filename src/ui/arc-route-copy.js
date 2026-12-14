import { isLegacyTableVersion, tableVersionBadge, tableVersionLabel } from './table-labels.js';

// Node R — pure copy mappings for the E3 route strip, story events and
// post-purchase shop gaps. This module never reads engine state, storage or
// hidden event/map objects: routeStrip receives only public [{row,types}]
// stops, eventLine is a static authored lookup, and shopDelta is arithmetic
// over caller-supplied public numbers. Unknown data degrades; nothing is
// invented (no fake seal progress, row, material, price or event outcome).

const langOf = locale => locale === 'zh' || locale === 'zh-CN' ? 'zh' : 'en';
const num = value => {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};
const whole = value => {
  const number = num(value);
  return number !== null && Number.isInteger(number) && number >= 0 ? number : null;
};

const MATERIALS = {
  'sealed-forge-core': { en: 'Sealed Forge Core', zh: '封印炉芯', shortEn: 'core', shortZh: '炉芯' },
  'tide-flask': { en: 'Tide Flask', zh: '潮汐瓶', shortEn: 'tide flask', shortZh: '潮汐瓶' },
  'bell-clapper': { en: 'Bell Clapper', zh: '钟舌', shortEn: 'bell clapper', shortZh: '钟舌' },
  'cut-prism': { en: 'Cut Prism', zh: '切面棱晶', shortEn: 'prism', shortZh: '棱晶' },
};

// Public landmark types from visible map nodes. Unknown types stay unknown.
const LANDMARK = {
  normal: ['Fight', '战'], elite: ['Elite', '精'], event: ['Event', '事'], shop: ['Shop', '店'],
  rest: ['Rest', '休'], endpoint: ['End', '终'], boss: ['Boss', '首'], minigame: ['Mining', '矿'],
  door: ['Door', '门'], treasure: ['Treasure', '宝'], blessing: ['Blessing', '福'],
  safe: ['Safe', '安'], peaceful: ['Safe', '安'],
};

const depthNumber = value => {
  const direct = num(value);
  if (direct !== null && Number.isInteger(direct)) return direct;
  if (typeof value !== 'string') return null;
  const match = value.match(/(?:^|[:Ff])(\d+)$/);
  return match ? Number(match[1]) : null;
};

export function arcTableLabel(depth, row, gameId, locale) {
  if (row !== 6 || ![21, 22, 23].includes(depthNumber(depth))) return null;
  if (gameId === 'minigame') return langOf(locale) === 'zh' ? '小游戏' : 'Minigame';
  const name = tableVersionLabel(gameId, locale);
  return isLegacyTableVersion(gameId) ? name + ' · ' + tableVersionBadge(gameId, locale) : name;
}

const positionOf = (depth, row, lang) => {
  const floor = depthNumber(depth);
  const stop = whole(row);
  if (floor === null) return stop === null ? '—' : `R${stop}/11`;
  return stop === null ? `F${floor}` : `F${floor} R${stop}/11`;
};

const sealLine = (contract, lang) => {
  if (!contract || typeof contract !== 'object') return '';
  if (contract.accepted !== true) return lang === 'zh' ? '未签' : 'Unsigned';
  const stamps = Array.isArray(contract.stamps) ? contract.stamps.filter(Number.isFinite).length : 0;
  const required = whole(contract.required);
  if (required === null) return lang === 'zh' ? `印 ${stamps}` : `${stamps} seals`;
  return lang === 'zh' ? `印 ${stamps}/${required}` : `${stamps}/${required} seals`;
};

const materialOf = (contract, lang) => {
  const named = typeof contract?.materialName === 'string' && contract.materialName.trim()
    ? contract.materialName.trim() : null;
  const known = MATERIALS[contract?.itemId];
  return { named, known, name: named ?? (known ? known[lang] : null) };
};

const materialLine = (contract, lang) => {
  if (!contract || typeof contract !== 'object') return '';
  const { named, known, name } = materialOf(contract, lang);
  if (contract.canDeliver === true) return lang === 'zh' ? '可交付' : 'Ready to deliver';
  if (contract.material === true) {
    if (!name) return lang === 'zh' ? '备齐' : 'Material ready';
    if (known && !named) return lang === 'zh' ? '备齐' : `${known.shortEn[0].toUpperCase()}${known.shortEn.slice(1)} ready`;
    return lang === 'zh' ? '备齐' : `${name} ready`;
  }
  if (contract.accepted === true && contract.buildReady === false) return lang === 'zh' ? '缺构筑' : 'Build needed';
  if (known && !named) return lang === 'zh' ? `缺${known.shortZh}` : `No ${known.shortEn}`;
  if (name) return lang === 'zh' ? `缺${name}` : `No ${name}`;
  return lang === 'zh' ? '缺材料' : 'Material missing';
};

const stopLabel = (types, lang, depth, row) => {
  const list = Array.isArray(types) ? types : typeof types === 'string' ? [types] : [];
  const labels = [...new Set(list.filter(type => typeof type === 'string' && type))]
    .map(type => arcTableLabel(depth, row, type, lang) ??
      LANDMARK[type]?.[lang === 'zh' ? 1 : 0] ?? '?');
  return labels.length ? labels.join('/') : '?';
};

const rowsByStop = rows => {
  const map = new Map();
  if (!Array.isArray(rows)) return map;
  for (const entry of rows) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const stop = whole(entry.row);
    if (stop === null || map.has(stop)) continue;
    map.set(stop, entry.types);
  }
  return map;
};

export function routeStrip({ depth, row, contract, rows, locale } = {}) {
  const lang = langOf(locale);
  const stop = whole(row);
  const map = rowsByStop(rows);
  const at = target => {
    if (target > 11) return '—';
    if (!map.has(target)) return '?';
    return stopLabel(map.get(target), lang, depth, target);
  };
  const landmarks = stop === null ? ['?', '?'] : stop >= 11 ? ['—', '—'] : [at(stop + 1), at(stop + 2)];
  return { position: positionOf(depth, row, lang), seals: sealLine(contract, lang),
    material: materialLine(contract, lang), landmarks };
}

// One render-ready summary for S/V: non-empty fields joined with " · ".
export function routeSummary(input) {
  const strip = routeStrip(input);
  const route = strip.landmarks.every(label => label === '—') ? '' : strip.landmarks.join(' → ');
  const table = arcTableLabel(input?.depth, input?.row, input?.gameId, input?.locale);
  return [strip.position, strip.seals, strip.material, table, route].filter(Boolean).join(' · ');
}

const E = (en, zh) => ({ en, zh });

// Authored public situations and main-choice costs for the F21–F29 climb
// events. Native Talk/Inspect/Attack verbs stay outside this table and return
// null so the host keeps its existing native copy.
const EVENTS = {
  'patchwork-repairman': {
    '': E('Bardin needs you to steady his knee brace.', '巴林的护膝松了，需要你扶住。'),
    'lend-a-hand': E('Steady the knee · 7 HP · Upgrade one card', '扶稳膝盖 · 7 HP · 选一张强化'),
    refit: E('Refit your kit · 60G · Remove one card and upgrade one card', '整修行装 · 60G · 移除一张牌并强化一张'),
    'trade-card': E('Trade a spare part · Give one eligible relic · Gain a parts lead', '换一件备件 · 交出一件合格遗物 · 换取零件线索'),
  },
  'scavenger-in-the-rubble': {
    '': E('Ironback wants the parts under the slab.', '铁背要取回石板下的零件。'),
    lift: E('Lift · 7 HP · Recover parts', '抬石板 · 7 HP · 找回备件'),
    pay: E('Buy parts · 45G', '买备件 · 45G'),
    scrap: E('Sell scrap · Remove one common card · +25G', '卖废料 · 移除一张普通牌 · +25G'),
  },
  researcher: {
    '': E('Torg’s radio hisses in time with the Guards; he needs parts to finish the instrument.',
      '守卫一说话，托格的收音机就按拍子响。他缺零件拼出仪器。'),
    'trade-common': E('Trade a common relic · Gain a parts lead', '交一件普通遗物 · 换取零件线索'),
    'trade-uncommon': E('Trade an uncommon relic · Gain a parts lead', '交一件罕见遗物 · 换取零件线索'),
    'trade-rare': E('Trade a rare relic · Gain parts leads', '交一件稀有遗物 · 换取零件线索'),
    'share-a-drink': E('Share a drink · +150G · Gain a curse card', '陪他喝一杯 · +150G · 获得一张诅咒牌'),
  },
  'watering-down-the-pot': {
    '': E('Mira waters the pot; the Pipe Regulator shuts the valve.', '米拉再添一瓢水，管工便拧紧了阀。'),
    ration: E('Fund a full ration · 50G · +6 max HP and heal 25', '凑足一份口粮 · 50G · +6 最大生命并回复 25'),
    soup: E('Buy soup · 35G · Heal 15 or more', '买汤 · 35G · 回复 15 或更多'),
  },
  trader: {
    '': E('Torg has traded his cup for a scale; he buys Guard parts.', '托格把酒杯换成了一架秤，收守卫零件。'),
    salvage: E('Sell Guard salvage · Gain gold by rarity', '卖守卫零件 · 按稀有度换取金币'),
    charity: E('Take road money · +30G · Requires no Furnace-kin relic', '收下路费 · +30G · 需未持有熔炉族遗物'),
  },
  'chief-tech': {
    '': E('Bardin’s new hand holds the plate but cannot reach the clasp.', '巴林的假手夹稳钢板，却够不到卡扣。'),
    'joint-trade': E('Trade a joint · Give a common dwarven relic · +50G', '换接头 · 交一件普通矮人遗物 · +50G'),
    'take-clasp': E('Reach the clasp · 12 HP · Gain the clasp', '够到卡扣 · 12 HP · 取得卡扣'),
    'chief-heal': E('Dress your wounds · Heal 15', '包扎伤口 · 回复 15'),
    'chief-upgrade': E('Tune one card · Upgrade one card', '调校一张牌 · 强化一张'),
  },
  'ironback-toll': {
    '': E('Ironback takes the toll; the rebel scout drops the bar again.', '铁背收下路费，叛军斥候又放下栏杆。'),
    toll: E('Pay for a spare · 70G', '付钱买备件 · 70G'),
    'trade-upgraded': E('Trade tuned gear · Give an upgraded relic · Gain a spare and heal 15',
      '换调好的装备 · 交出一件已强化遗物 · 获得备件并回复 15'),
  },
  'ration-ticket': {
    '': E('Mira tears the last ration ticket and needs a sack carried.', '米拉撕开最后一张配给票，需要人搬粮袋。'),
    'buy-ticket': E('Buy a ticket · 80G', '买饭票 · 80G'),
    'carry-sack': E('Carry the grain · 10 HP · +110G and a card offer', '搬粮袋 · 10 HP · +110G 并获得一次选牌'),
    'ticket-soup': E('Take hot soup · Heal 10', '喝口热汤 · 回复 10'),
  },
  'two-wanderers': {
    '': E('The girl offers her father’s cipher box for something useful on the road.',
      '姑娘想用父亲的解密盒换一件路上可用的东西。'),
    'take-box': E('Trade for the cipher box · Give an eligible dwarven relic · Gain the box',
      '换解密盒 · 交出一件合格矮人遗物 · 取得解密盒'),
    directions: E('Take trail directions · Leave without a trade', '听取路线指引 · 不做交易直接离开'),
  },
  'last-manual': {
    '': E('Bardin lays his last manual open and asks what you will learn.', '巴林摊开最后一本手册，问你要学哪一招。'),
    study: E('Practice two moves · 10 HP · Upgrade two cards', '练两招 · 10 HP · 强化两张'),
    'manual-trade': E('Strip and rebuild · 100G · Remove one card and gain a rare dwarven relic',
      '拆件重装 · 100G · 移除一张牌并获得稀有矮人遗物'),
    'clasp-blueprint': E('Trade the clasp for a blueprint · Give the clasp · Gain the blueprint',
      '用卡扣换蓝图 · 交出一件卡扣 · 取得蓝图'),
  },
  'monument-of-patches': {
    '': E('Ironback’s core gauge reads eleven percent; he offers the copper ring.',
      '铁背的炉芯表只剩百分之十一，他解下铜环。'),
    'buy-bearing': E('Buy a fine spare · 120G', '买上等备件 · 120G'),
    'take-ring': E('Carry the copper ring · Gain the ring', '带走铜环 · 取得铜环'),
    'strip-cards': E('Strip one or two cards · Lose 5 HP per card removed', '拆掉一至两张牌 · 每拆一张失去 5 HP'),
  },
  'orphan-hearth': {
    '': E('Mira’s low stove needs fuel, and its Guard will trade a lesson.', '米拉的矮灶缺柴，看守的守卫愿意教一招。'),
    'fund-hearth': E('Fund the hearth · 100G · +10 max HP and heal 25', '资助孤儿灶 · 100G · +10 最大生命并回复 25'),
    'learn-rare': E('Practice with the Guard · 8 HP · Choose one rare card', '跟守卫练习 · 8 HP · 从稀有牌中选一张'),
    'rebuild-hearth': E('Refit the stove · Give a common relic · Gain an uncommon relic and remove one card',
      '改装矮灶 · 交出一张普通牌 · 换一张罕见牌并移除一张'),
  },
  'two-hands': {
    '': E('A Guard and a Keeper hold the same valve; neither lets go first.', '守卫与看守各握阀轮一端，谁也不肯先松手。'),
    'aid-shelter-guard': E('Aid the Guard · 4 HP · Gain this floor’s skill', '帮守卫 · 4 HP · 获得本层技能'),
    'aid-valve-keeper': E('Aid the Keeper · 4 HP · Gain this floor’s skill', '帮看守 · 4 HP · 获得本层技能'),
    'brace-bypass': E('Brace the bypass · 6 HP · Upgrade one card', '撑住旁通阀 · 6 HP · 强化一张'),
  },
  'last-cart': {
    '': E('The brake rope frays while the Guard Runner and Rebel Scout argue over seats.',
      '刹车绳正在散股，信使与斥候还在争座位。'),
    'aid-guard-runner': E('Aid the Runner · 4 HP · Gain this floor’s skill', '帮信使 · 4 HP · 获得本层技能'),
    'aid-rebel-scout': E('Aid the Scout · 4 HP · Gain this floor’s skill', '帮斥候 · 4 HP · 获得本层技能'),
    'bind-brake': E('Bind the brake · 25G · Gain the Brass Buckler', '扎紧刹车绳 · 25G · 获得黄铜圆盾'),
  },
  'two-aprons': {
    '': E('Two aprons take turns striking one shield; the Apprentice cannot explain the middle dent.',
      '两副围裙轮流敲一面盾，学徒说不清中间那道凹痕。'),
    'buy-lesson': E('Buy the Slag Bomb lesson · 45G · Gain Slag Bomb', '买炉渣炸弹课程 · 45G · 获得炉渣炸弹'),
    'hold-shield': E('Hold the shield · 5 HP · Upgrade one card', '举盾 · 5 HP · 强化一张'),
  },
  hammer: {
    '': E('An empty steam hammer misses every ninth beat.', '无人操作的蒸汽锤每第九下都落空。'),
    'hot-blank': E('Catch the hot blank · 6 HP · Upgrade one card', '接住热坯 · 6 HP · 强化一张'),
    'fit-pin': E('Fit a stop pin · 35G · Gain an uncommon Furnace-kin relic', '装上止动销 · 35G · 获得罕见熔炉族遗物'),
    'learn-rhythm': E('Learn its rhythm · Gain Kiln Tap', '学它的节拍 · 获得炉击'),
  },
  'silt-promissory': {
    '': E('A stranded ferry scrapes the bank while Ilen measures the root against the new waterline.',
      '搁浅的渡船刮着岸，伊伦比着新水线量树根。'),
    'pay-for-cut': E('Buy Shoal Cut · 28G', '买浅滩斩 · 28G'),
    'tie-silt-line': E('Tie a line to the live root · Gain this floor’s aid', '在活根上系缆 · 获得本层援助'),
  },
  'tilted-berth': {
    '': E('Ves wedges a capstan under a listing gangplank as the next ferry launches.',
      '维斯把绞盘楔进歪斜跳板下，下一班船已经离岸。'),
    'buy-wake-fitting': E('Buy an Old-God fitting · 32G', '买古神族配件 · 32G'),
    'turn-capstan': E('Turn the capstan · 4 HP · Gain aid', '转动绞盘 · 4 HP · 获得援助'),
  },
  'living-plane': {
    '': E('Sela’s shavings tighten as the tide rises; she sets out a second handle.',
      '水一涨，塞拉刨下的木卷就缩紧；她摆出第二个把手。'),
    'plane-card': E('Pay to true an edge · 24G · Upgrade one card', '修直刃口 · 24G · 强化一张'),
    'tend-shavings': E('Sort the live shavings · Gain aid and heal 5', '拣出活刨花 · 获得援助并回复 5'),
  },
  'orchard-receipts': {
    '': E('Tar dries the rescue receipts; one has washed blank except for a thumbprint.',
      '塔尔晾着救援收据，有一张只剩指印。'),
    'sell-counterweight': E('Sell a tidal relic · Gain gold by rarity', '出售潮汐遗物 · 按稀有度换取金币'),
    'replace-slip': E('Pay for waterproof slips · 30G · Gain a common Old-God relic', '买防水收据纸 · 30G · 获得普通古神族遗物'),
    'read-prints': E('Match the thumbprints · Gain aid', '核对指印 · 获得援助'),
  },
  'double-hoist': {
    '': E('Two hoists pull one cradle in opposite directions; another tug will tip it.',
      '两架吊机朝相反方向拉同一只吊篮，再拉一下就会翻。'),
    'fund-spare-sling': E('Fund a spare sling · 35G · Gain an uncommon Old-God relic', '出钱添吊带 · 35G · 获得罕见古神族遗物'),
    'ease-both-ropes': E('Ease both ropes · Gain aid', '松开两边绳索 · 获得援助'),
  },
  'pod-gauge': {
    '': E('Two glass needles cross over a seed pod; Noam asks which moves first.',
      '两根玻璃针在种荚上方交叉，诺安问哪根先动。'),
    'buy-calibrated-pod': E('Buy the calibrated pod · 55G · Gain an uncommon elven relic', '买校准种荚 · 55G · 获得罕见精灵族遗物'),
    'exchange-pod': E('Exchange a relic for a pod · Give one eligible relic · Gain an uncommon elven relic',
      '用遗物换种荚 · 交出一件合格遗物 · 获得罕见精灵族遗物'),
    'read-gauge': E('Read the needles together · Gain aid', '一起读双针 · 获得援助'),
  },
  'hand-over-hand': {
    '': E('Aster hangs a practice weight over the open shaft; the live rope bears two handprints.',
      '阿斯特把练习配重吊在竖井上，正吃力的绳上印着两个手印。'),
    'learn-canopy': E('Practice Canopy Ebb · 35G', '练习林冠落潮 · 35G'),
    'spot-lift': E('Spot the lift · 4 HP · Gain aid', '守护起吊 · 4 HP · 获得援助'),
  },
  'ballast-crate': {
    '': E('Rill checks a crate against a return manifest with one name rewritten by another hand.',
      '里尔核对退货清单，有个名字被另一种笔迹补了回去。'),
    'cut-ballast': E('Pay to strip a card · 22G · Remove one card', '拆掉一张牌 · 22G · 移除一张牌'),
    'donate-ballast': E('Donate a relic and mend gear · Give one relic · Upgrade one card', '捐遗物，修装备 · 交出一件遗物 · 强化一张'),
    'carry-pouch': E('Carry the returned pouch · Gain aid', '送回小袋 · 获得援助'),
  },
  'pulse-at-the-lip': {
    '': E('Mael holds a wick above the well; its reflection beats faster than your pulse.',
      '梅尔把灯芯举在井上，倒影跳得比你的脉搏快。'),
    'study-vein': E('Learn Borrow the Vein · 26G', '学习借脉 · 26G'),
    'steady-wick': E('Steady the wick · Gain aid and heal 8', '稳住灯芯 · 获得援助并回复 8'),
  },
  'shores-to-come': {
    '': E('Iri sets three clay shores on the coping; one cracks as the well breathes.',
      '伊里在井沿摆出三个陶岸，井一呼吸就裂了一个。'),
    'buy-winter-graft': E('Buy a winter graft · 64G · Gain a rare elven relic', '买越冬接枝 · 64G · 获得稀有精灵族遗物'),
    'patch-shore': E('Patch the broken shore · Gain aid and heal 6', '补好裂开的岸 · 获得援助并回复 6'),
  },
  'twin-reckoning': {
    '': E('Thess has chained two ledgers to one desk; one is dry and one keeps dripping.',
      '忒斯把两本账锁在同一张桌上，一本干着，一本滴水不停。'),
    'pay-for-sounding': E('Learn Wellbottom Echo · 42G', '学习井底回声 · 42G'),
    'swap-pledge': E('Exchange a relic for an Ebb Compass · Give one eligible relic', '用遗物换退潮罗盘 · 交出一件合格遗物'),
    'sign-both-books': E('Witness both tallies · Gain aid', '见证两本账 · 获得援助'),
  },
  'turning-basin': {
    '': E('Siv rolls the last stone to the well while a ferry turns in the space below.',
      '希芙把最后一块石头滚到井旁，下面一条渡船正借位掉头。'),
    'shore-the-bank': E('Reinforce the bank · 30G · Upgrade one card and heal 12', '加固河岸 · 30G · 强化一张并回复 12'),
    'keep-basin-open': E('Lever the stone back · 5 HP · Gain aid', '撬回石头 · 5 HP · 获得援助'),
  },
  'seam-under-seam': {
    '': E('A torn banner hangs at elbow height; Esa feels for the join without looking away from the bridge.',
      '裂旗垂到肘边，埃萨盯着桥，手沿旗布摸接缝。'),
    'learn-seam-guard': E('Learn Seam Guard · 26G', '学习护缝 · 26G'),
    'lace-the-hem': E('Lace the loose hem · Gain aid and heal 6', '系紧松开的旗边 · 获得援助并回复 6'),
  },
  'empty-peg': {
    '': E('Nar carves a shorter peg beside one untouched supper bowl.', '纳尔削着一枚更短的木钉，旁边有只碗没人动过。'),
    'buy-spare-tongue': E('Buy a demon fitting · 28G', '买魔族配件 · 28G'),
    'set-a-place': E('Set another place · Gain aid and heal 7', '再摆一个座位 · 获得援助并回复 7'),
  },
  'two-hands-one-rope': {
    '': E('Jus and Kel both hold the rope while Oma listens for the far bank to answer.',
      '尤斯和凯尔都握着绳，奥玛听着对岸有没有回声。'),
    'buy-cork-fitting': E('Buy a human fitting · 30G', '买人族配件 · 30G'),
    'count-a-gap': E('Count out a gap · Gain aid and heal 5', '数出一个空拍 · 获得援助并回复 5'),
  },
  'the-unlit-lamp': {
    '': E('Ilo polishes a cold lantern and moves it one hook toward the village as the fog thickens.',
      '伊洛擦着冷灯，雾越厚越把灯往村子那头挪一钩。'),
    'learn-relay-step': E('Learn Relay Step · 29G', '学习交接步 · 29G'),
    'wipe-the-glass': E('Wipe the harbor glass · Gain aid and heal 8', '擦净望港玻璃 · 获得援助并回复 8'),
  },
  'inside-the-shield': {
    '': E('Vara lays a shield belly-up; two neat marks lie beneath one broad dent.',
      '瓦拉把盾翻过来，一大块凹痕下有两道齐整记号。'),
    'learn-hold-the-gap': E('Learn Hold the Gap · 32G', '学习堵缺口 · 32G'),
    'line-the-shield': E('Pad the inside · Gain aid and heal 8', '给盾内加垫 · 获得援助并回复 8'),
  },
  'board-turned-in': {
    '': E('A watch board faces the wall while Mel props it clear so the fresh ink can dry.',
      '值守牌对着墙，梅尔垫高它好让新墨晾干。'),
    'buy-dusk-fitting': E('Buy a vigil fitting · 42G', '买夜守配件 · 42G'),
    'hold-the-board': E('Hold the board clear · Gain aid and heal 7', '扶牌离墙 · 获得援助并回复 7'),
  },
  'seven-breaths': {
    '': E('Ren wedges a boot under the gate bar while Kir lifts the lantern for Sor to write.',
      '任恩用靴子顶住门杠，基尔举灯让索尔写字。'),
    'buy-stitch-fitting': E('Buy a relief fitting · 44G', '买换岗配件 · 44G'),
    'take-the-weight': E('Take the other end · Gain aid and heal 6', '抬住另一头 · 获得援助并回复 6'),
  },
  'bright-thumbprint': {
    '': E('Dan rubs a dull pin while a boot sounds on every third stair beyond the wall.',
      '丹恩擦着发暗的销，墙外靴子每隔三级响一次。'),
    'learn-split-palisade': E('Learn Split the Palisade · 28G', '学习破栅 · 28G'),
    'pass-the-pin': E('Pass the pin up · Gain aid and heal 9', '把销往上传 · 获得援助并回复 9'),
  },
  'wool-at-the-yoke': {
    '': E('Yue tucks wool around the yoke; every footfall on the steps stays audible.',
      '阿越把羊毛塞进钟轭，台阶上的脚步依然分明。'),
    'learn-muffle': E('Learn Muffle the Rope · 28G', '学习裹钟绳 · 28G'),
    'pad-the-yoke': E('Pad the far side · Gain aid and heal 9', '垫好另一侧 · 获得援助并回复 9'),
  },
  'crack-at-sunrise': {
    '': E('A stripe of light cuts the stairwell; Bea has traced its reach with a broom edge.',
      '一道光划过梯井，贝娅用扫帚边标出它照到的地方。'),
    'buy-watchwheel-fitting': E('Buy a tower fitting · 60G', '买钟楼配件 · 60G'),
    'sweep-the-sightline': E('Clear the sightline · Gain aid and heal 7', '清出瞭望线 · 获得援助并回复 7'),
  },
  'a-stroke-to-answer': {
    '': E('Tav tests the cord while Lim steadies the bronze and Mao listens to the rope.',
      '塔夫试绳，林姆扶着青铜，毛恩听着绳子。'),
    'buy-name-fitting': E('Buy a roll-call fitting · 62G', '买点名配件 · 62G'),
    'practice-the-answer': E('Practice the reply · Gain aid and heal 8', '练一遍回应 · 获得援助并回复 8'),
  },
  'two-rubbings': {
    '': E('Wen unfolds two rubbings on the landing; both lift at the corners when the bell sways.',
      '温恩在平台摊开两张拓片，钟一摇四角都翘。'),
    'learn-last-peal': E('Learn Last Peal · 38G', '学习终响 · 38G'),
    'hold-the-paper': E('Hold the corners · Gain aid and heal 10', '按住纸角 · 获得援助并回复 10'),
  },
};

export function eventLine({ eventId, choiceId, stake, locale } = {}) {
  const event = EVENTS[eventId];
  const line = event?.[choiceId || ''];
  if (!line) return null;
  // stake is accepted for interface compatibility; authored static costs stay
  // authoritative so a broken 0G quote can never render "free" or "0G short".
  return line[langOf(locale)];
}

export function shopDelta({ gold, price, materialPrice, materialName, materialId, buyId, owned, locale, action } = {}) {
  const lang = langOf(locale);
  const purse = num(gold), cost = num(price);
  if (purse === null || cost === null) return { left: null, shortfall: null, text: '' };
  const left = purse - cost;
  if (left < 0) {
    const shortfall = cost - purse;
    return { left, shortfall, text: lang === 'zh' ? `差 ${shortfall} G` : `Short ${shortfall} G` };
  }
  const base = lang === 'zh' ? `可买 · 余 ${left} G` : `Affordable · ${left} G left`;
  const material = num(materialPrice);
  const named = typeof materialName === 'string' && materialName.trim() ? materialName.trim() : null;
  const name = named ?? MATERIALS[materialId]?.[lang] ?? (lang === 'zh' ? '材料' : 'material');
  const buyingMaterial = typeof buyId === 'string' && materialId != null && buyId === materialId;
  if (owned !== true && !buyingMaterial && material !== null && material > 0 && left < material) {
    const gap = material - left;
    const text = lang === 'zh'
      ? `${action === 'smith' ? '锻造后' : '购买后'}余 ${left}G，买${name}还差 ${gap}G`
      : `${action === 'smith' ? 'Smithing leaves' : 'Leaves'} ${left} G, ${gap} G short of the ${name}`;
    return { left, shortfall: 0, text };
  }
  return { left, shortfall: 0, text: base };
}
