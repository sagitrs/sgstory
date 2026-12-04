import { openKeyedSlot } from './storage.js';
import { deserializeKiln, serializeKiln } from '../engine/kiln-serialize.js';

export const KILN_SAVE_KEY = 'sgstory.kiln.v1';
export const kilnCodec = Object.freeze({
  decode(raw) {
    if (typeof raw !== 'string') return { run: { state: null } };
    try {
      const envelope = JSON.parse(raw);
      if (Object.keys(envelope).length !== 2 || typeof envelope.revision !== 'string' ||
          !/^\d{1,10}(-\d{1,10}){3}$/.test(envelope.revision)) throw new Error('Invalid Kiln envelope');
      return { run: { state: deserializeKiln(envelope.snapshot) } };
    } catch {
      return { run: { state: null, recovery: true } };
    }
  },
  encode(state) {
    return JSON.stringify({ revision: globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-'),
      snapshot: serializeKiln(state) });
  },
});
export const openKilnSlot = storage => openKeyedSlot(storage, KILN_SAVE_KEY, kilnCodec);
