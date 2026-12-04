import { openKeyedSlot } from './storage.js';
import { deserializeWorlds, serializeWorlds } from '../engine/world-expedition-serialize.js';

export const WORLDS_SAVE_KEY = 'sgstory.worlds.v1';
export const worldsCodec = Object.freeze({
  decode(raw) {
    if (typeof raw !== 'string') return { run: { state: null } };
    try {
      const envelope = JSON.parse(raw);
      if (Object.keys(envelope).length !== 2 || typeof envelope.revision !== 'string' ||
          !/^\d{1,10}(-\d{1,10}){3}$/.test(envelope.revision)) throw new Error('Invalid worlds envelope');
      return { run: { state: deserializeWorlds(envelope.snapshot) } };
    } catch {
      return { run: { state: null, recovery: true } };
    }
  },
  encode(state) {
    return JSON.stringify({ revision: globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-'),
      snapshot: serializeWorlds(state) });
  },
});
export const openWorldsSlot = storage => openKeyedSlot(storage, WORLDS_SAVE_KEY, worldsCodec);
