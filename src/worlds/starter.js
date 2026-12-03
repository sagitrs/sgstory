import { deepFreeze } from '../engine/types.js';

const origin = { pool: 'starter', heroId: 'wayfarer' };

const attack = amount => ({ type: 'attack', amount });
const block = amount => ({ type: 'block', amount });
const vulnerable = amount => ({ type: 'status', target: 'target', status: 'vulnerable', amount });

export const STARTER_CARDS = deepFreeze([
  {
    ...origin, id: 'strike', name: 'Strike', type: 'attack', rarity: 'starter', cost: 1, targetMode: 'single-enemy',
    effects: [attack(6)], upgrade: { effects: [attack(9)] },
  },
  {
    ...origin, id: 'defend', name: 'Defend', type: 'skill', rarity: 'starter', cost: 1, targetMode: 'self',
    effects: [block(5)], upgrade: { effects: [block(8)] },
  },
  {
    ...origin, id: 'breaching-blow', name: 'Breaching Blow', type: 'attack', rarity: 'starter', cost: 2, targetMode: 'single-enemy',
    effects: [attack(8), vulnerable(2)], upgrade: { effects: [attack(10), vulnerable(3)] },
  },
]);

export const STARTER_DECK = deepFreeze([
  ...Array(5).fill('strike'), ...Array(4).fill('defend'), 'breaching-blow',
].map((cardId, i) => ({ id: `card-${i + 1}`, cardId, upgraded: false })));
