import { hamletTranslator } from './hamlet-copy.js';

const copy = {
  bridge6: ['This expedition or open commission finishes under Hamlet (worlds/6) rules. The Tower opens when you return to F20 with no open commission.',
    '此行或未完委托沿用营地（worlds/6）规则。回到 F20 且没有未完委托时，高塔开放。'],
  act1: ['Act I · The Kiln', '第一幕 · 熔炉'],
  act2: ['Act II · Tide & Root', '第二幕 · 潮汐与古根'],
  act3: ['Act III · Banner & Bell', '第三幕 · 缝旗与末钟'],
  towerComplete: ['Tower complete · F21–F29', '高塔通关 · F21–F29'],
  finalSeal: [ending => `F29 Chronicle seal: ${ending}`, ending => `F29 正史印记：${ending}`],
  finalDuel: ['Duel', '决斗'], finalDeliver: ['Deliver', '交付'],
  sealFinal: ['Seal the final floor and return to F20.', '将末钟楼载入正史，返回 F20。'],
  'bell-clapper': ['Bell Clapper', '钟舌'],
  bellClapperRule: ['Freight for the Act III endpoint. It stays with this route.', '第三幕终点交付所需的货物，仅留在本路线。'],
  act3F27: ['The watch rings for relief. The night watch rings for the missing. Both hands hold the same rope.',
    '晨岗敲钟换班，夜守敲钟怀念失踪者。两双手握着同一根绳。'],
  act3F28: ['The old watch won’t let go until the relief takes the weight. The gate still needs another pair of hands.',
    '接班人托住横杆前，旧班绝不松手。城门还缺一双手。'],
  act3F29: ['One bell, two calls: one for the new watch, one for the missing.',
    '一口钟传两种信号：留一拍给接班人回应，也留一拍念出失踪者的名字。'],
  smith: ['Smith', '锻造'], stillness: ['Stillness', '静养'],
  stillnessRule: ['Heal 30% · Ward off the next fight’s first curse', '回复 30% · 抵挡下战首次诅咒'],
  stillnessIntro: ['The bell is quiet here. Rest, smith a card, or prepare a ward for your next fight.', '这里听不见钟声。可以休整、锻造一张牌，或为下场战斗准备免咒。'],
  restHint: ['Choose a service to see its effects before committing.', '选择一项服务，确认前可查看效果。'],
  stillnessWard: ['Next fight: block the first curse injection.', '下场战斗：抵挡首次诅咒注入。'],
  curseWard: ['Curse Ward', '静养免咒'],
  hpLost: [h => `HP lost: ${h}`, h => `本战失血 ${h} 次`],
  hpLostRule: ['Counts each actual HP loss, not blocked hits. Healing does not reset it.', '每次实际失血计一次，完全格挡不计；治疗不会清零。'],
  'morning-rite': [n => `Morning Rite ${n}`, n => `晨仪 ${n}`],
  riteShort: ['Rite', '晨仪'],
  corkBracer: ['Cork Bracer', '软木护腕'],
  riteRule: ['At turn start, after Poison, gain this much Strength if still alive (max 3 stacks).', '回合开始时先结算中毒；若仍存活，获得等量力量（最多 3 层）。'],
  selfCost: [n => `Self-HP Cost ${n}`, n => `自损 ${n}`],
  selfShort: [n => `Self ${n}`, n => `自损 ${n}`],
  painCost: [n => `Pain ${n}`, n => `疼痛 ${n}`],
  bloodPart: [n => `Blood Cost ${n}`, n => `血契 ${n}`],
  hpPayment: [(hp, parts, left) => `${hp} HP; ${parts.join(', ')} → ${left} left`,
    (hp, parts, left) => `生命 ${hp}；${parts.join('、')} → 剩 ${left}`],
  hpRefusal: [(hp, parts) => `${hp} HP; ${parts.join(', ')} → lethal, 0 HP paid`,
    (hp, parts) => `生命 ${hp}；${parts.join('、')} → 致死，扣除 0 生命`],
  hpUnpaid: [(hp, parts) => `${hp} HP; ${parts.join(', ')} required`,
    (hp, parts) => `生命 ${hp}；需支付${parts.join('、')}`],
  painRule: ['Unplayable. Lose 1 HP when you play another card while this is in hand.', '不可打出。此牌在手时，每打出另一张牌失去 1 点生命。'],
  doubtRule: ['Unplayable. If in hand at End Turn, apply Weak 1 after existing Weak decays.', '不可打出。结束回合时若仍在手中，在虚弱衰减后施加 1 层虚弱。'],
  doubtNext: ['Next turn: Weak 1', '下回合虚弱 1'],
  curseDiscard: [name => `${name} → discard`, name => `${name} → 弃牌堆`],
  pain: ['Pain', '疼痛'], doubt: ['Doubt', '疑虑'],
  hpScale: [(base, scale) => `${base} + ${scale} damage for each HP loss this combat (at most 4), counted before this card’s costs.`,
    (base, scale) => `伤害 ${base} + 本战每次失血 ${scale} 点（最多计 4 次），按打出前的次数计算。`],
  scaledFace: [(damage, h) => `${damage} dmg · H ${h}`, (damage, h) => `${damage} 伤 · 失血 ${h} 次`],
  'tide-flask': ['Tide Flask', '潮汐瓶'],
  tideFlaskRule: ['Freight for the Act II endpoint. It stays with this route.', '第二幕终点交付所需的货物，仅留在本路线。'],
  energized: [n => `Energized ${n}`, n => `储能 ${n}`],
  overload: [n => `Overload ${n}`, n => `过载 ${n}`],
  'blood-cost': ['Blood Cost', '血契'],
  bloodActive: ['Blood Cost active', '血契生效'],
  bloodRule: ['This turn, the next card that costs Energy pays 3 HP per Energy instead. Cannot pay your last HP.',
    '本回合下一张耗能牌改为每费支付 3 生命；不得付掉最后 1 点生命。'],
  nextEnergy: [(n, sum) => `Next turn ${n}⚡ ${sum}`, (n, sum) => `下回合 ${n}⚡ ${sum}`],
  nextEnergyRule: ['Next-turn Energy is capped at 6. Energized and Overload reset at the start of that turn.',
    '下回合能量最多为 6。储能与过载在该回合开始时清零。'],
  podBlock: [n => `Twin-Chamber Pod +${n} BLK`, n => `双腔种荚 +${n} 格挡`],
  stanceFace: ['Stance · 1→6 BLK', '架势 · 1→6盾'],
  stanceRule: ['With at least 1 Energy but not enough to play this card, spend 1 to gain 6 Block and discard instead. Once per combat per copy; unavailable under Blood Cost.',
    '有至少 1 点能量但不足以打出本牌时，可改为花 1 点能量获得 6 格挡并弃牌。每张牌每战一次；血契生效时不可用。'],
  stancePlay: [n => `+${n} BLK · Stance (discard)`, n => `+${n} 甲 · 架势（弃牌）`],
  bloodPay: [(n, left) => `Pay ${n} HP (${left} left) · 0E`, (n, left) => `付 ${n} 生命（剩 ${left}）· 0 费`],
  bloodFace: [n => `♦ Pay ${n} HP`, n => `♦ 付 ${n} 生命`],
  bloodNeeds: [n => `Needs ${n} HP`, n => `需 ${n} 生命`],
  bloodBlocked: [(need, cost) => `Blocked: needs ${need} HP (Blood Cost ${cost})`,
    (need, cost) => `不可打出：需至少 ${need} 生命（血契 ${cost}）`],
  aimForEffects: ['Aim at an enemy to see the effects.', '瞄准敌人查看效果。'],
  authoredPackCounts: [(n, e, door, boss) => `Combat ${n} · Elite ${e} · Event ${door} · Boss ${boss}`,
    (n, e, door, boss) => `战斗 ${n} · 精英 ${e} · 事件 ${door} · 首领 ${boss}`],
  authoredPool: [(cards, relics) => `World cards ${cards} · Ordinary relics ${relics}`, (cards, relics) => `世界卡牌 ${cards} · 普通遗物 ${relics}`],
  authoredSlots: ['Remaining route slots', '剩余路线站点'],
  act2F24: ['The orchards need the stored tide. A stranded ferry needs it now.',
    '树根为下游果园蓄潮。渡口一艘船搁了浅，等不到明天。'],
  act2F25: ['The lift can lower the ferry now, but someone will have to make up the current it draws.',
    '吊机现在就能放下渡船，但借走的潮力总得有人补上。'],
  act2F26: ['The well feeds two channels. One carries the night ferry; the other holds water for dawn.',
    '井下通着两条水道：一路载夜渡，一路为黎明蓄水。'],
  epilogue: ['Epilogue Revisit', '重访尾声'],
  epilogue0: ['0★ Reconstruction District', '0★ 重建区'], epilogue6: ['6★ New Order', '6★ 新序'],
  sideRoute: ['Side-Route · Glass Marsh', '旁路 · 玻璃沼泽'],
  sideUnlocked: ['Glass Marsh opens as a separate side-route from F20.', '玻璃沼泽作为独立旁路从 F20 开放。'],
  legacyEra: ['Continue your Kiln history', '续走你的熔炉史'],
  year0: ['Year 0', '第0年'], year10: ['Year 10', '第10年'], year20: ['Year 20', '第20年'],
  supplyLine: ['Rebel Supply Line', '叛军补给线'],
  duel: ['Duel', '决斗'],
  branchLock: ['Your first clear locks the Kiln’s historical branch.', '首次通关将锁定熔炉的历史分支。'],
  nextFloor: [name => `Next from F20: ${name}`, name => `从 F20 前往：${name}`],
  revisit: ['This floor is already sealed in the Chronicle. No new clear rewards.', '此层已载入正史。重访不会产生新的通关奖励。'],
  masterwork: ['Masterwork', '神兵'],
  firstPayBanked: [pay => `First-clear pay (${pay}) is already in the treasury.`, pay => `首次通关奖励（${pay}）已存入库金。`],
  forgeRank: [rank => `Permanent rank +${rank}`, rank => `永久锻造等级 +${rank}`],
  forgeGain: [n => `Permanent forge rank +${n} if kept`, n => `带回后永久锻造等级 +${n}`],
  forgeRule: ['Normal plays deal 11 damage. Empowered plays grow 13 → 15 → 17; each permanent forge rank adds one empowered play per combat, then plays return to 11.',
    '普通打出造成 11 点伤害。强化打出依次为 13、15，锻阶 3 起为 17；每级永久锻阶为每场战斗增加一次强化打出，之后恢复 11 点伤害。'],
  masterworkGate: ['Instruction Lv2: carry the base face and keep the vault rank. Lv3: carry the full rank. Uses one extra card slot and the Rare slot.',
    '授业 2 级：携带基础面，仓库锻阶保留。3 级：携带完整锻阶。占一个额外牌格及稀有牌格。'],
  outboundRank: [rank => `Outbound forge rank ${rank}`, rank => `出征锻阶 ${rank}`],
  charges: [(damage, n) => `${damage} dmg · ${n} left`, (damage, n) => `${damage} 伤 · 余 ${n} 次`],
  temper: [n => `Temper ${n}`, n => `锻打 ${n}`],
  temperRule: ['Upgrade the first eligible other cards in hand, left to right, for this fight.', '从左往右强化手中最先符合条件的其他牌，仅本战有效。'],
  temperPreview: [names => `Temper → ${names}`, names => `锻打 → ${names}`],
  temperNone: ['Temper: no eligible cards', '锻打：无符合条件的牌'],
  temperTarget: ['Will be Tempered', '将被锻打'],
  plate: [n => `Temper Plate ${n}`, n => `淬层 ${n}`],
  plateRule: ['At end of turn, gain Block equal to Temper Plate, then lose 1 stack (max 6).', '回合结束时获得等量格挡，随后减少 1 层（最多 6 层）。'],
  plateShort: [n => `▱ ${n}`, n => `▱ 淬层 ${n}`],
  overheat: ['Overheat', '过热'],
  overheatRule: ['When drawn into hand, lose 1 Energy (minimum 0). Ethereal; cannot be played.', '抽入手牌时失去 1 点能量（最低为 0）。虚无，不可打出。'],
  overheatMicro: ['Draw: −1 Energy', '抽入：−1 能量'],
  needsVaultPick: ['Choose a viable loadout from the vault before embarking.', '请选择仓库牌，组成可用牌组后再出征。'],
};

export function towerTranslator(locale) {
  const fallback = hamletTranslator(locale);
  return (key, ...args) => {
    if (!Object.hasOwn(copy, key)) return fallback(key, ...args);
    const value = copy[key][locale === 'zh' ? 1 : 0];
    return typeof value === 'function' ? value(...args) : value;
  };
}

// A Masterwork rank adds one empowered play per combat. The empowered hit is
// 11 + min(6, 2 × rank): 13 at rank 1, 15 at rank 2, and 17 from rank 3 on.
// 17 is the single-play saturation bonus; ranks themselves are never capped.
export const FORGE_BASE_DAMAGE = 11;
export const FORGE_MAX_BONUS = 6;

const nonNegativeRank = rank => Number.isInteger(rank) && rank >= 0;
const nonNegativeCount = value => Number.isInteger(value) && value >= 0;
const baseDamage = damage => Number.isFinite(damage) && damage > 0 ? Math.round(damage) : FORGE_BASE_DAMAGE;
const empoweredFor = (rank, base) => base + Math.min(FORGE_MAX_BONUS, 2 * rank);

// Plain numbers only: never a formula variable, placeholder, or undefined.
export function forgeText({ rank, remaining, damage, nextRank, locale } = {}) {
  const zh = locale === 'zh';
  const numb = baseDamage(damage), base = String(numb);
  const rankKnown = nonNegativeRank(rank);
  const empowered = String(rankKnown ? empoweredFor(rank, numb) : numb + FORGE_MAX_BONUS);
  const every = zh ? `每次 ${base}` : `${base} each play`;
  const summary = (n, hit) => n === 0 ? every : n === 1 ?
    (zh ? `首下 ${hit}，此后 ${base}` : `1st play ${hit}, then ${base}`) :
    (zh ? `前 ${n} 次各 ${hit}，此后 ${base}` :
      `First ${n} plays ${hit} each, then ${base}`);
  const nextSummary = n => n === 1 ? (zh ? `首下 ${empoweredFor(1, numb)}，此后 ${base}` :
    `1st play ${empoweredFor(1, numb)}, then ${base}`) :
    n === 4 ? (zh ? `额外一次 ${empoweredFor(4, numb)}，第 5 次起 ${base}` :
      `1 extra play at ${empoweredFor(4, numb)}, ${base} from 5th`) :
    n > 4 ? (zh ? '仅多一次强化打出' : '1 extra empowered play') :
    summary(n, empoweredFor(n, numb));
  const micro = !rankKnown ? (zh ? '强化打出' : 'Empowered play') : rank === 0 ? every : rank === 1 ?
    (zh ? `首下 ${empowered}` : `1st ${empowered}`) :
    (zh ? `前 ${rank} 次各 ${empowered}` : `First ${rank} ${empowered} each`);
  const rules = rankKnown ? summary(rank, empowered) : (zh ?
    '普通打出为 11；强化打出依次为 13、15，锻阶 3 起为 17，每级锻阶增加一次强化打出。' :
    'Normal plays deal 11; empowered plays deal 13, then 15, and 17 from rank 3. Each forge rank adds one empowered play per combat.');
  const next = nextRank === undefined ? (rankKnown ? nextSummary(rank + 1) : (zh ? '下一阶未知' : 'Next rank unknown')) :
    nonNegativeRank(nextRank) ? nextSummary(nextRank) : (zh ? '下一阶未知' : 'Next rank unknown');
  const remainingText = !nonNegativeCount(remaining) ? undefined : remaining === 0 ? (zh ? `仅 ${base}` : `${base} only`) :
    (zh ? `本战还剩 ${remaining} 次 ${empowered}，之后 ${base}` :
      `${remaining} play${remaining === 1 ? '' : 's'} at ${empowered} left, then ${base}`);
  return { micro, rules: remainingText ?? rules, next, ...(remainingText !== undefined && { remaining: remainingText }) };
}
