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
