import { openKeyedCoordinatedSlot, openKeyedSlot } from './storage.js';
import { WORLDS_SAVE_KEY } from './worlds-storage.js';
import { decodeWorldsV5Snapshot, serializeEra } from '../engine/world-era-serialize.js';

export { WORLDS_SAVE_KEY };
const validNonce = value => typeof value === 'string' && /^\d{1,10}(-\d{1,10}){3}$/.test(value) &&
  value.split('-').every(part => Number(part) <= 0xffffffff);

export const worldsEraCodec = Object.freeze({
  decode(raw) {
    if (typeof raw !== 'string') return { run: { state: null } };
    try {
      const envelope = JSON.parse(raw);
      if (!envelope || Object.keys(envelope).length !== 2 || !validNonce(envelope.revision) || typeof envelope.snapshot !== 'string') {
        throw new TypeError('Invalid Worlds envelope');
      }
      return { run: decodeWorldsV5Snapshot(envelope.snapshot) };
    } catch {
      return { run: { state: null, recovery: true } };
    }
  },
  encode(state) {
    const snapshot = serializeEra(state);
    return JSON.stringify({ revision: globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-'), snapshot });
  },
});

const campaign = state => state?.mode === 'bridge4' ? campaign(state.v4) : state?.mode === 'bridge' ? state.v3 : state;
async function checkedSlot(opened) {
  const slot = await opened;
  const initial = campaign(slot.run.state);
  let prior = initial && { campaignId: initial.campaignId, revision: initial.revision };
  return { ...slot, async commit(state, history, feedback, options) {
    const next = campaign(state);
    if (prior && !options?.replace && (next?.campaignId !== prior.campaignId || next.revision !== prior.revision + 1)) return 'failed';
    const result = await slot.commit(state, history, feedback, options);
    if (result === 'saved') prior = { campaignId: next.campaignId, revision: next.revision };
    return result;
  } };
}

export const openWorldsEraSlot = storage => checkedSlot(openKeyedSlot(storage, WORLDS_SAVE_KEY, worldsEraCodec));
export const openCoordinatedWorldsEraSlot = (storage, exclusive) =>
  checkedSlot(openKeyedCoordinatedSlot(storage, exclusive, WORLDS_SAVE_KEY, worldsEraCodec));
