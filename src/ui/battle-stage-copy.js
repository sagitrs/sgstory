const copy = {
  en: {
    turn: n => `Turn ${n}`, field: 'Battlefield', traveler: 'Traveler',
    order: 'Your move', piles: 'Card piles', actions: 'Battle actions', draw: 'Draw', discard: 'Discard', exhaust: 'Exhaust',
    doom: 'Doom', executes: 'Executes after action',
  },
  zh: {
    turn: n => `第 ${n} 回合`, field: '战场', traveler: '旅人',
    order: '轮到你行动', piles: '牌堆', actions: '战斗操作', draw: '抽牌', discard: '弃牌', exhaust: '消耗',
    doom: '厄运', executes: '行动后处决',
  },
};

export const stageCopy = locale => copy[locale === 'zh' ? 'zh' : 'en'];

export function storyCopy(locale) {
  const en = locale === 'en';
  return {
    info: en ? 'Status & intent' : '状态与意图',
    sound: on => en ? (on ? 'Sound on' : 'Sound off') : (on ? '声音已开启' : '声音已关闭'),
    play: en ? 'Play' : '打出',
    confirm: (name, target) => en ? `Play ${name} on ${target}` : `对${target}打出${name}`,
    tap: en ? 'Tap portrait or drag to target' : '点头像确认，也可拖至目标',
    choose: en ? 'Tap an enemy' : '点选一个敌人',
    repeat: en ? 'Tap again to play' : '再点一次打出',
    next: en ? 'Next turn' : '下轮起',
    stacks: en ? 'Current stacks' : '当前层数',
    original: en ? 'Original intent' : '原意图',
    poisonKill: en ? 'Poison first · KO' : '先毒致死',
    statuses: n => en ? `View ${n} effects` : `状态 ${n} · 查看`,
    hit: value => en ? `Hit you ${value}` : `攻你 ${value}`,
    block: n => en ? `Self +${n} Block` : `自身 +${n} 甲`,
    energize: n => en ? `Energize ${n}` : `储能 ${n}`,
    rite: n => en ? `Rite ${n} · Poison first. Alive? +${n} STR` : `晨仪 ${n} · 先毒，存活力量 +${n}`,
    riteRule: n => en ? `Start of turn: resolve Poison first; if alive, +${n} STR` : `回合开始先结算毒，仍存活则力量 +${n}`,
    doubt: en ? 'Doubt → Discard' : '疑虑 → 弃牌堆',
    shortDoubt: en ? 'Doubt · Weak 1 next turn' : '疑虑 · 下轮虚弱 1',
    doubtRule: en ? 'In hand at end of turn: Weak 1 next turn' : '回合末仍在手中，下轮虚弱 1',
    escort: ({ seals, required, guardCost, eligible }) => {
      const price = guardCost == null ? '' : en ? ` · Guard ${guardCost} Energy` : ` · 保护 ${guardCost} 能量`;
      return en ? `Escort seals ${seals}/${required}${price} · ${eligible ? 'Ready' : 'Guard unavailable'}` :
        `护送印记 ${seals}/${required}${price} · ${eligible ? '可保护' : '无法保护'}`;
    },
    energy: ({ base, energized, overload, budget }) => en ?
      `Next turn before draw · Base ${base} + Energized ${energized} − Overload ${overload} = ${budget}` :
      `下轮抽牌前 · 基础 ${base} + 储能 ${energized} − 过载 ${overload} = ${budget}`,
  };
}

export function riskText({ now, proposed, notes = [] }, hp, locale) {
  const en = locale === 'en', risk = proposed ?? now;
  if (proposed?.reason === 'target-required') {
    const current = riskText({ now }, hp, locale);
    return current.includes('\n') ? current : current + (en ? '\nPick a target' : '\n选目标看变化');
  }
  if (risk.kind === 'unknown') {
    const rivet = notes.find(note => note.key === 'refit')?.params.amount;
    const reason = {
      'hidden-effect': en ? 'Depends on draw' : '取决于新抽牌',
      'hook-mismatch': rivet ? (en ? `Rivet +${rivet} Block` : `铆钉 +${rivet} 甲`) : (en ? 'Effect varies' : '条件效果'),
      limit: en ? 'Action limit' : '行动上限',
    }[risk.reason] ?? (en ? 'No preview' : '无法预演');
    return (en ? 'Risk varies\n' : '受伤不定\n') + reason;
  }
  if (risk.min >= hp) return en ? 'Lethal' : '将倒下';
  const loss = r => r.kind === 'range' ? `${r.min}–${r.max}` : r.hpLoss ?? '?';
  if (proposed) {
    const change = `${loss(now)} → ${loss(proposed)}`;
    const left = risk.remainingBlock;
    return en ? `HP loss ${change}${left ? ' · ' + left + ' Block left' : ''}` :
      `入伤 ${change}${left ? '，余 ' + left + ' 甲' : ''}`;
  }
  if (!risk.max) return en ? 'No HP loss' : '不失血';
  return en ? `Lose ${loss(now)} HP now` : `当前会损失 ${loss(now)} HP`;
}
