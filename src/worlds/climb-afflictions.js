import { deepFreeze } from '../engine/types.js';

export const HUNGOVER = deepFreeze({
  id: 'hungover', unplayable: true, combatsRemaining: 2,
  name: { en: 'Hungover', 'zh-CN': '醉酒' },
  card: { id: 'hungover', name: 'Hungover', type: 'curse', rarity: 'special',
    cost: null, targetMode: 'none', effects: [] },
});

export const HUNGOVER_CLEARED = deepFreeze({
  key: 'hungoverCleared', en: 'Your head clears. Hungover left your deck.', 'zh-CN': '你终于清醒了。醉酒已移除。',
});

// The climb only moves forward, and only the current committed node can be
// retried. A single last-counted ID per copy therefore suffices.
export function countHungover(deck, nodeId) {
  const cleared = [];
  const remaining = deck.flatMap(card => {
    if (card.cardId !== HUNGOVER.id || card.lastCountedNode === nodeId) return [card];
    if (card.combatsRemaining === 1) {
      cleared.push(card.id);
      return [];
    }
    return [{ ...card, combatsRemaining: card.combatsRemaining - 1, lastCountedNode: nodeId }];
  });
  return { deck: remaining, cleared };
}
