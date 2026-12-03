import { deepFreeze } from '../engine/types.js';
import { attack, block, card } from './builders.js';

// A starter without a heroId can be shared by any class.
export const SHARED_STARTER_CARDS = deepFreeze([
  { ...card('strike', 'Strike', 'starter', 'attack', 1, 'single-enemy',
    [attack(6)], { effects: [attack(9)] }), pool: 'starter', art: './assets/art/cards/strike.webp' },
  { ...card('defend', 'Defend', 'starter', 'skill', 1, 'self',
    [block(5)], { effects: [block(8)] }), pool: 'starter', art: './assets/art/cards/defend.webp' },
]);

export function starterDeck(defends, ...signatureCards) {
  return [
    ...Array(5).fill('strike'), ...Array(defends).fill('defend'), ...signatureCards,
  ].map((cardId, i) => ({ id: `card-${i + 1}`, cardId, upgraded: false }));
}
