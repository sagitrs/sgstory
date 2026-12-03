// These cards have a schema rarity but no loot rarity in the UI.
const affliction = (id, name, type, options = {}) => ({
  id, name, type, rarity: 'special', cost: null, targetMode: 'none', effects: [], ...options,
});

export const STATUS_CARDS = [
  affliction('cinder-burn', 'Burn', 'status', {
    endTurnInHand: [{ type: 'lose-hp', amount: 2 }], art: './assets/art/cards/cinder-burn.webp',
  }),
  affliction('dazed', 'Dazed', 'status', {
    description: 'Exhausts at end of turn if still in hand.', flags: { ethereal: true }, art: './assets/art/cards/dazed.webp',
  }),
  affliction('slag-gunk', 'Slag Gunk', 'status', {
    description: 'Play to clear it for this fight.', cost: 1, flags: { exhaust: true }, art: './assets/art/cards/slag-gunk.webp',
  }),
];

export const CURSE_CARDS = [
  affliction('iron-shackle', 'Iron Shackle', 'curse', {
    description: 'Stays in your deck until removed.', art: './assets/art/cards/iron-shackle.webp',
  }),
  affliction('greed-debt', 'Greed Debt', 'curse', {
    endTurnInHand: [{ type: 'lose-hp', amount: 1 }], art: './assets/art/cards/greed-debt.webp',
  }),
];
