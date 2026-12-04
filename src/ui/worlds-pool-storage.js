import { openKeyedSlot } from './storage.js';
import { decodeWorldsSnapshot, serializeWorlds } from '../engine/world-pool-serialize.js';
import { decodeWorldsSnapshot as decodeV3, serializeWorlds as serializeV3 } from '../engine/world-v3-serialize.js';
import { WORLDS_SAVE_KEY } from './worlds-storage.js';

export { WORLDS_SAVE_KEY };
const codec = (decode, encode) => Object.freeze({
  decode(raw) {
    if (typeof raw !== 'string') return { run: { state: null } };
    try {
      const envelope = JSON.parse(raw);
      if (Object.keys(envelope).length !== 2 || typeof envelope.revision !== 'string' ||
          !/^\d{1,10}(-\d{1,10}){3}$/.test(envelope.revision)) throw new Error('Invalid worlds envelope');
      // A migration is not a repair: the slot keeps its exact raw baseline
      // until an ordinary coordinated commit publishes the new envelope.
      return { run: decode(envelope.snapshot) };
    } catch {
      return { run: { state: null, recovery: true } };
    }
  },
  encode(state) {
    return JSON.stringify({ revision: globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-'),
      snapshot: encode(state) });
  },
});
export const worldsPoolCodec = codec(decodeWorldsSnapshot, serializeWorlds);
export const openWorldsPoolSlot = storage => openKeyedSlot(storage, WORLDS_SAVE_KEY, worldsPoolCodec);
export const worldsV3Codec = codec(decodeV3, serializeV3);
export const openWorldsV3Slot = storage => openKeyedSlot(storage, WORLDS_SAVE_KEY, worldsV3Codec);
