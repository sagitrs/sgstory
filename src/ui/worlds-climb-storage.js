import { openKeyedCoordinatedSlot, openKeyedSlot } from './storage.js';
import { WORLDS_SAVE_KEY } from './worlds-storage.js';
import { decodeWorldsV4Snapshot, serializeClimb } from '../engine/world-climb-serialize.js';

export { WORLDS_SAVE_KEY };
const validNonce = value => typeof value === 'string' && /^\d{1,10}(-\d{1,10}){3}$/.test(value) &&
  value.split('-').every(part => Number(part) <= 0xffffffff);

export const worldsClimbCodec = Object.freeze({
  decode(raw) {
    if (typeof raw !== 'string') return { run: { state: null } };
    try {
      const envelope = JSON.parse(raw);
      if (!envelope || Object.keys(envelope).length !== 2 || !validNonce(envelope.revision) || typeof envelope.snapshot !== 'string') {
        throw new TypeError('Invalid Worlds envelope');
      }
      return { run: decodeWorldsV4Snapshot(envelope.snapshot) };
    } catch {
      return { run: { state: null, recovery: true } };
    }
  },
  encode(state) {
    const snapshot = serializeClimb(state);
    return JSON.stringify({ revision: globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-'), snapshot });
  },
});

export const openWorldsClimbSlot = storage => openKeyedSlot(storage, WORLDS_SAVE_KEY, worldsClimbCodec);
export const openCoordinatedWorldsClimbSlot = (storage, exclusive) =>
  openKeyedCoordinatedSlot(storage, exclusive, WORLDS_SAVE_KEY, worldsClimbCodec);
