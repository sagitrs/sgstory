// Authored card/pack copy lives in the catalog. These are Custom-only UI labels.
export const labLanguage = locale => locale === 'zh' || locale === 'zh-CN' ? 'zh-CN' : 'en';
const copy = {
  title: ['Card Lab', '卡牌手感试验场'],
  off: ['Off', '关闭'],
  mechanics: ['Mechanic packs', '机制包'],
  samples: ['Opening samples', '首手试牌'],
  stress: ['Curse stress', '诅咒压力'],
  on: ['On', '开'],
  switchOff: ['Off', '关'],
  scope: ['Filters draft and shop cards; starter cards and explicit event rewards stay unchanged.', '筛选草案与商店卡牌；职业起始牌和事件明示奖励不变。'],
  start: ['Start lab run', '开始试验'],
  summary: ['Lab Summary', '试验摘要'],
  lastSummary: ['Last Lab Summary', '上次试验摘要'],
  copy: ['Copy', '复制'],
  copied: ['Summary copied.', '已复制试验摘要。'],
  copyFailed: ['Copy unavailable. Select the text to copy it manually.', '无法自动复制，请选中文字后手动复制。'],
  doom: ['Doom', '厄运'],
  executes: ['Executes after action', '行动后处决'],
  exact: [n => `Exact kill: +${n} Block`, n => `精准击杀：+${n} 格挡`],
  spill: [n => `Spill ${n}`, n => `溅射 ${n}`],
  light: [n => `Light · ${n}`, n => `轻档 · ${n}`],
  heavy: [n => `Heavy · ${n}`, n => `重击 · ${n}`],
  full: [n => `Full · ${n}`, n => `全盾 · ${n}`],
  spend: [(n, hits) => `Spend ${n} · ${hits} ${hits === 1 ? 'hit' : 'hits'}`, (n, hits) => `花 ${n} · 打 ${hits} 次`],
  finale: [n => `Finale · ${n} Block`, n => `压轴 · ${n} 格挡`],
  combo: [n => `Combo · ${n}`, n => `连击 · ${n}`],
  edge: [n => `Edge · ${n}`, n => `边缘 · ${n}`],
  morph: [n => `→ ${n} Block`, n => `→ ${n} 格挡`],
  discount: [n => `→ ${n} Energy`, n => `→ ${n} 能量`],
  blood: [(n, before, after) => `Blood cost ${n} HP · ${before}→${after} HP`, (n, before, after) => `血费 ${n} HP · ${before}→${after} HP`],
  bloodBlocked: [n => `Lethal blood cost: ${n} HP`, n => `血费致死：${n} HP`],
  penalty: [n => `End Turn: −${n} HP from curse`, n => `结束回合：诅咒 −${n} HP`],
  avoided: ['End Turn: curse avoided (0 HP)', '结束回合：已规避诅咒（0 HP）'],
  lethalCurse: [n => `End Turn: lethal curse (−${n} HP)`, n => `结束回合：诅咒致死（−${n} HP）`],
  schedules: [(enemy, curse) => `${enemy} queues ${curse} after acting.`, (enemy, curse) => `${enemy}行动后预定「${curse}」。`],
  incoming: [curse => `Next hand: ${curse}`, curse => `下回合入手：${curse}`],
  queued: [curse => `Queued: ${curse}`, curse => `待投放：${curse}`],
};
export const labTranslator = locale => (key, ...args) => {
  const line = copy[key][Number(labLanguage(locale) === 'zh-CN')];
  return typeof line === 'function' ? line(...args) : line;
};
