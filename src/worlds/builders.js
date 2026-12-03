// Small data constructors shared by dungeon packs; no runtime behavior.
export const attack = (amount, hits) => hits === undefined ? { type: 'attack', amount } : { type: 'attack', amount, hits };
export const block = amount => ({ type: 'block', amount });
export const status = (stat, amount, target = 'self') => ({ type: 'status', status: stat, amount, target });
export const draw = amount => ({ type: 'draw', amount });
export const energy = amount => ({ type: 'energy', amount });
export const card = (id, name, rarity, type, cost, targetMode, effects, upgrade, flags = {}) =>
  ({ id, name, rarity, type, cost, targetMode, effects, upgrade, flags });

export const intent = (type, name, ...effects) => ({ type, name, effects });
export const hit = (name, amount, hits) => intent('attack', name, attack(amount, hits));
export const guard = (name, amount) => intent('block', name, block(amount));
export const enemy = (id, name, maxHp, ...intents) => ({ id, name, maxHp, intents });
export const encounter = (id, name, ...enemies) => ({ id, name, enemies });
