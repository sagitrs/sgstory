import { deepFreeze } from '../engine/types.js';

export const WAYFARER = deepFreeze({
  id: 'wayfarer', name: 'The Wayfarer', maxHp: 75, gold: 99, maxEnergy: 3, drawPerTurn: 5, maxHandSize: 10,
});

const attack = amount => ({ type: 'attack', amount });
const block = amount => ({ type: 'block', amount });
const vulnerable = amount => ({ type: 'status', target: 'target', status: 'vulnerable', amount });

export const STARTER_CARDS = deepFreeze([
  {
    id: 'strike', name: 'Strike', type: 'attack', rarity: 'starter', cost: 1, targetMode: 'single-enemy',
    effects: [attack(6)], upgrade: { effects: [attack(9)] },
  },
  {
    id: 'defend', name: 'Defend', type: 'skill', rarity: 'starter', cost: 1, targetMode: 'self',
    effects: [block(5)], upgrade: { effects: [block(8)] },
  },
  {
    id: 'breaching-blow', name: 'Breaching Blow', type: 'attack', rarity: 'starter', cost: 2, targetMode: 'single-enemy',
    effects: [attack(8), vulnerable(2)], upgrade: { effects: [attack(10), vulnerable(3)] },
  },
]);

export const STARTER_DECK = deepFreeze([
  ...Array(5).fill('strike'), ...Array(4).fill('defend'), 'breaching-blow',
].map((cardId, i) => ({ id: `card-${i + 1}`, cardId, upgraded: false })));
