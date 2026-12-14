import * as storageCoordinator from './storage.js';
import { isCustomRun, isSandboxV2 } from '../engine/custom-run.js';
import { deserializeCustom, isCustomSuccessor, isLegacyCustomSnapshot, serializeCustom } from '../engine/custom-serialize.js';

export const CUSTOM_SAVE_KEY = 'sgstory.custom.v1';
export const CUSTOM_SAVE_KEY_V2 = 'sgstory.custom.v2';
const keys = Object.freeze({ v1Key: CUSTOM_SAVE_KEY, v2Key: CUSTOM_SAVE_KEY_V2 });
const validNonce = value => typeof value === 'string' && /^\d{1,10}(-\d{1,10}){3}$/.test(value) &&
  value.split('-').every(part => Number(part) <= 0xffffffff);

function envelope(state, nonce) {
  const revision = nonce ?? globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-');
  if (!validNonce(revision)) throw new TypeError('Invalid Custom nonce');
  return JSON.stringify({ revision, snapshot: serializeCustom(state) });
}

function decode({ v1, v2 }, legacyOnly = false) {
  const activeKey = v2 !== null ? 'v2' : v1 !== null ? 'v1' : null;
  if (!activeKey) return { activeKey, run: { state: null } };
  const raw = activeKey === 'v2' ? v2 : v1;
  let value;
  try {
    value = JSON.parse(raw);
    if (typeof value?.snapshot !== 'string' || Object.keys(value).length !== 2 || !validNonce(value.revision)) {
      throw new TypeError('Invalid Custom envelope');
    }
    const state = deserializeCustom(value.snapshot);
    if (isSandboxV2(state) !== (activeKey === 'v2')) throw new TypeError('Wrong Custom key');
    return { activeKey, run: { state } };
  } catch {
    const replaceable = activeKey === 'v1' && (isLegacyCustomSnapshot(value?.snapshot) ||
      (legacyOnly && raw && !value?.snapshot));
    return { activeKey, run: { state: null, recovery: true, ...(!replaceable && { blockReplace: true }) } };
  }
}

// Single-envelope consumers (including Story returns) read the legacy key.
export const customCodec = Object.freeze({
  decode(raw) {
    const { state, recovery } = decode({ v1: raw, v2: null }).run;
    return { run: { state, ...(recovery && { recovery }) } };
  },
  encode(state) {
    if (isSandboxV2(state)) throw new TypeError('Wrong Custom key');
    return envelope(state);
  },
});

function readRoots(storage) {
  let v2, v1, legacyOnly = false;
  try { v2 = storage.getItem(CUSTOM_SAVE_KEY_V2); } catch (error) {
    // A single-key adapter can explicitly report a key mismatch. All other
    // read errors leave v2 undefined, which forbids fallback and replacement.
    if (error?.actual === CUSTOM_SAVE_KEY_V2 && error.expected === CUSTOM_SAVE_KEY) {
      legacyOnly = true;
      v2 = null;
    }
  }
  try { v1 = storage.getItem(CUSTOM_SAVE_KEY); } catch { /* unreadable */ }
  return { raws: { v1, v2 }, legacyOnly };
}

export function readCustomSlot(storage) {
  const { raws, legacyOnly } = readRoots(storage);
  const { activeKey, run } = decode(raws, legacyOnly);
  const raw = activeKey ? raws[activeKey] : null;
  // Preserve the enumerable projection of unkeyed read-only receipt readers.
  if (raw != null && !storage?.setItem && raws.v1 === raws.v2) {
    if (run.blockReplace) Object.defineProperty(run, 'blockReplace', { enumerable: false });
    return Object.defineProperties({ raw, run }, { raws: { value: raws }, activeKey: { value: activeKey } });
  }
  return { raw, raws, activeKey, run };
}

const matches = (a, b) => a.v2 === b.v2 && (a.v2 !== null || a.v1 === b.v1);

function stopped(raws, activeKey, run, status) {
  return { raw: activeKey ? raws[activeKey] : null, raws, activeKey, run,
    unavailable: true, rejected: status === 'stale', blockReplace: !!run.blockReplace,
    generation: undefined, generations: { v1: undefined, v2: undefined }, commit: async () => status };
}

async function checkedSlot(storage, exclusive, pinned, { coordinator = storageCoordinator, nonce } = {}) {
  const { raws, legacyOnly } = readRoots(storage);
  const { activeKey, run } = decode(raws, legacyOnly);
  const stop = status => stopped(raws, activeKey, run, status);
  if (run.blockReplace) return stop('recovery');
  const single = typeof pinned === 'string' || pinned === null;
  if (single ? pinned !== (activeKey ? raws[activeKey] : null) :
    pinned !== undefined && !matches(pinned.raws ?? pinned, raws)) return stop('stale');

  const codec = {
    decode,
    encode(state) {
      return { target: isSandboxV2(state) ? 'v2' : 'v1', data: envelope(state, nonce) };
    },
  };
  const admission = pinned?.generations ? { raws, generations: pinned.generations } : undefined;
  let slot;
  const legacyPin = single && raws.v2 === null && coordinator.openKeyedCoordinatedSlot;
  if (exclusive && (legacyOnly || legacyPin || !coordinator.openDualKeyedCoordinatedSlot)) {
    if (raws.v2 !== null || !coordinator.openKeyedCoordinatedSlot) return stop('failed');
    slot = await coordinator.openKeyedCoordinatedSlot(storage, exclusive, CUSTOM_SAVE_KEY, customCodec);
  } else if (exclusive) {
    slot = await coordinator.openDualKeyedCoordinatedSlot(storage, exclusive, keys, codec, admission);
  } else {
    if (!coordinator.openDualKeyedSlot) return stop('failed');
    slot = await coordinator.openDualKeyedSlot(storage, keys, codec, admission);
  }
  if (slot.rejected || !matches(raws, readRoots(storage).raws) || (slot.raws && !matches(raws, slot.raws))) {
    slot.close?.();
    return stop('stale');
  }
  let prior = slot.run.state;
  const commit = slot.commit.bind(slot);
  // Keep the coordinator's live generation and raw getters intact.
  slot.commit = async (state, history, feedback, options) => {
    if (slot.blockReplace || slot.run.blockReplace) return 'recovery';
    if (slot.unavailable) return 'failed';
    const replace = options?.replace === true;
    if (!isCustomRun(state) || (!replace && (prior ? !isCustomSuccessor(prior, state) : !slot.run.recovery && state.revision !== 0))) {
      return 'failed';
    }
    const result = await commit(state, history, feedback, { replace });
    if (result === 'saved') prior = state;
    return result;
  };
  return slot;
}

export const openCustomSlot = (storage, pinned, options) => checkedSlot(storage, null, pinned, options);
export const openCoordinatedCustomSlot = (storage, exclusive, pinned, options) =>
  checkedSlot(storage, exclusive, pinned, options);
