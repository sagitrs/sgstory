import { openKeyedSlot } from './storage.js';
import { decodeWorldsSnapshot, serializeWorlds } from '../engine/world-pool-serialize.js';
import { WORLDS_SAVE_KEY } from './worlds-storage.js';

export { WORLDS_SAVE_KEY };
export const worldsPoolCodec = Object.freeze({
  decode(raw) {
    if (typeof raw !== 'string') return { run: { state: null } };
    try {
      const envelope = JSON.parse(raw);
      if (Object.keys(envelope).length !== 2 || typeof envelope.revision !== 'string' ||
          !/^\d{1,10}(-\d{1,10}){3}$/.test(envelope.revision)) throw new Error('Invalid worlds envelope');
      // A migration is not a repair: the slot keeps its exact raw baseline
      // until an ordinary coordinated commit publishes a v2 envelope.
      return { run: decodeWorldsSnapshot(envelope.snapshot) };
    } catch {
      return { run: { state: null, recovery: true } };
    }
  },
  encode(state) {
    return JSON.stringify({ revision: globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-'),
      snapshot: serializeWorlds(state) });
  },
});
export const openWorldsPoolSlot = storage => openKeyedSlot(storage, WORLDS_SAVE_KEY, worldsPoolCodec);
