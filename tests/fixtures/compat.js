import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { deserializeState, serializeState } from '../../src/engine/serialize.js';

const read = file => readFileSync(new URL(`compat/${file}`, import.meta.url), 'utf8');
export const historicSaves = JSON.parse(read('manifest.json')).map(entry => ({ ...entry, raw: read(entry.file).trimEnd() }));
export const historicalCombat = historicSaves.find(entry => entry.file === 'acab9dd8-rogue-73-combat.json');

// Cross-writer oracle: order object keys and omit art when hashing the rules
// and state. The reader's much narrower art allowlist is tested separately.
export const rulesDigest = data => createHash('sha256').update(JSON.stringify(data, (_key, value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort()
    .filter(key => key !== 'art').map(key => [key, value[key]])) : value)).digest('hex');

export function largeHand(count) {
  const state = deserializeState(JSON.parse(historicalCombat.raw).snapshot);
  for (let i = state.deck.length; i < 15; i++) {
    state.deck.push({ id: `card-${state.nextCardId++}`, cardId: 'strike', upgraded: false });
  }
  state.player.maxHandSize = state.combat.player.maxHandSize = 15;
  Object.assign(state.combat, { hand: state.deck.slice(0, count), drawPile: state.deck.slice(count) });
  return JSON.stringify({ snapshot: serializeState(state), history: [] });
}
