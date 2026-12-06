import { openKeyedCoordinatedSlot, openKeyedSlot } from './storage.js';
import { isCustomRun } from '../engine/custom-run.js';
import { deserializeCustom, isCustomSuccessor, serializeCustom } from '../engine/custom-serialize.js';

export const CUSTOM_SAVE_KEY = 'sgstory.custom.v1';
const validNonce = value => typeof value === 'string' && /^\d{1,10}(-\d{1,10}){3}$/.test(value) &&
  value.split('-').every(part => Number(part) <= 0xffffffff);

export const customCodec = Object.freeze({
  decode(raw) {
    if (typeof raw !== 'string') return { run: { state: null } };
    try {
      const envelope = JSON.parse(raw);
      if (!envelope || Object.keys(envelope).length !== 2 || !Object.hasOwn(envelope, 'revision') ||
        !Object.hasOwn(envelope, 'snapshot') || !validNonce(envelope.revision) || typeof envelope.snapshot !== 'string') {
        throw new TypeError('Invalid Custom envelope');
      }
      return { run: { state: deserializeCustom(envelope.snapshot) } };
    } catch {
      return { run: { state: null, recovery: true } };
    }
  },
  encode(state) {
    const snapshot = serializeCustom(state);
    return JSON.stringify({ revision: globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-'), snapshot });
  },
});

function readBytes(storage) {
  try { return storage?.getItem(CUSTOM_SAVE_KEY); } catch { return undefined; }
}

// Boot/discovery reads raw bytes only. Pass them back at first-action admission
// so a suspended tab cannot silently attach to another tab's newer run.
export function readCustomSlot(storage) {
  const raw = readBytes(storage);
  return { raw, ...customCodec.decode(raw) };
}

async function checkedSlot(storage, pinned, open) {
  const stale = () => ({ ...customCodec.decode(pinned), unavailable: true, commit: async () => 'stale' });
  if (pinned !== readBytes(storage)) return stale();
  const slot = await open();
  if (pinned !== readBytes(storage)) return stale();
  let prior = slot.run.state;
  return { ...slot, async commit(state, history, feedback, options) {
    const replace = options?.replace === true;
    if (!isCustomRun(state) || (!replace && (prior ? !isCustomSuccessor(prior, state) : !slot.run.recovery && state.revision !== 0))) {
      return 'failed';
    }
    const result = await slot.commit(state, history, feedback, { replace });
    if (result === 'saved') prior = state;
    return result;
  } };
}

export const openCustomSlot = (storage, pinned = readBytes(storage)) =>
  checkedSlot(storage, pinned, () => openKeyedSlot(storage, CUSTOM_SAVE_KEY, customCodec));
export const openCoordinatedCustomSlot = (storage, exclusive, pinned = readBytes(storage)) =>
  checkedSlot(storage, pinned, () => openKeyedCoordinatedSlot(storage, exclusive, CUSTOM_SAVE_KEY, customCodec));
