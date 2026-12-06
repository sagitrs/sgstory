import { hamletTranslator } from './hamlet-copy.js';

const copy = {
  bridge6: ['This expedition or open commission finishes under Hamlet (worlds/6) rules. The Tower opens when you return to F20 with no open commission.',
    '此行或未完委托沿用营地（worlds/6）规则。回到 F20 且没有未完委托时，高塔开放。'],
  act1: ['Act I · The Kiln', '第一幕 · 熔炉'],
  act2Boundary: ['Act II (F24–F26) coming next — this build ends after Act I.', '本版止于第一幕，第二幕（F24–F26）即将开放。'],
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
  forgeRule: ['The first r plays each combat deal 11 + min(6, 2r) damage; later plays deal 11.',
    '每场战斗前 r 次打出造成 11 + min(6, 2r) 伤害，之后为 11 伤害。'],
  masterworkGate: ['Instruction Lv2: base face (r=0), vault rank kept. Lv3: full rank. Uses one extra card slot and the Rare slot.',
    '授业 2 级：携带基础面（r=0），保留仓库等级。3 级：携带完整等级。占一个额外牌格及稀有牌格。'],
  outboundRank: [rank => `Outbound face: r=${rank}`, rank => `出征牌面：r=${rank}`],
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
  overheatInject: ['Overheat → discard', '过热 → 弃牌堆'],
  overheatRule: ['When drawn into hand, lose 1 Energy (minimum 0). Ethereal; cannot be played.', '抽入手牌时失去 1 点能量（最低为 0）。虚无，不可打出。'],
  overheatMicro: ['Draw: −1 Energy', '抽入：−1 能量'],
  anvilRule: ['The first time Temper upgrades a card each combat, gain 3 Block.', '每场战斗首次以锻打强化牌时，获得 3 点格挡。'],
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
