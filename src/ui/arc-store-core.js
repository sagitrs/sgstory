import { makeArcJournal } from '../engine/arc-journal.js';
import { openDualKeyedCoordinatedSlot, openDualKeyedSlot, waitForDualSaveTurn } from './storage.js';
import { HAMLET_SNAPSHOT_LIMIT, towerEnvelopeFor, WORLDS_SAVE_KEY, WORLDS_SAVE_KEY_V2 } from './story-envelope.js';

const need = (ok, why) => { if (!ok) throw new TypeError(`arc storage: ${why}`); };
const keys = { v1Key: WORLDS_SAVE_KEY, v2Key: WORLDS_SAVE_KEY_V2 };
const rules = {
  'worlds/4': 'w4.0', 'worlds/5': 'w5.0', 'worlds/6': 'hamlet/1',
  'worlds/7': 'tower/1', 'worlds/8': 'traveler-jobs/1', 'worlds/9': 'arc/1',
};
const failed = status => ({ status, state: null, receipts: [], facts: [] });

// A page can return from BFCache with exactly the same bytes and an obsolete session.
// Share one listener pair per mount (or document for unscoped callers).
const epochs = new WeakMap();
function epochFor(signal) {
  const owner = signal ?? globalThis;
  if (!epochs.has(owner)) {
    let epoch = 0, shared = 0;
    const changed = new Map();
    globalThis.addEventListener?.('pageshow', event => { if (event.persisted) shared = ++epoch; }, { signal });
    globalThis.addEventListener?.('storage', ({ key }) => {
      if (key === null || key === WORLDS_SAVE_KEY_V2) shared = ++epoch;
      else if (key === WORLDS_SAVE_KEY) epoch++;
      else if (key.startsWith(WORLDS_SAVE_KEY + '.')) changed.set(key, ++epoch);
    }, { signal });
    epochs.set(owner, () => {
      const opened = epoch;
      return (activeKey, refs) => {
        if (activeKey !== 'v2') return opened !== epoch;
        if (shared > opened) return true;
        for (const key of refs.keys()) if (changed.get(key) > opened) return true;
        return false;
      };
    });
  }
  return epochs.get(owner);
}

function copyAdmission(value) {
  need(value && (value.raw === null || typeof value.raw === 'string') &&
    (value.generation === null || Number.isSafeInteger(value.generation)), 'invalid admission');
  return { raw: value.raw, generation: value.generation };
}

// Old injected coordinators retain their v1 metadata fields. Keep the second
// record alongside them under the very same exclusion callback.
function adaptExclusive(exclusive) {
  return operate => exclusive((meta, put) => {
    let v1 = meta, v2 = meta?.v2;
    const result = operate({ v1, v2 }, {
      putV1(next) { v1 = next; },
      putV2(next) { v2 = next; },
    });
    if (v1 !== meta || v2 !== meta?.v2) put({ ...v1, v2 });
    return result;
  });
}

export function createArcStore(storage, api, { exclusive, exclusiveDual, decodeLegacy, signal } = {}) {
  const coordinate = exclusiveDual ?? (exclusive && adaptExclusive(exclusive));
  const epoch = epochFor(signal);
  const sessions = new Set();
  function retireOthers(keep) {
    for (const close of sessions) if (close !== keep) close();
  }
  const invalidate = () => retireOthers(null);

  function readStorage(key) {
    const value = storage.getItem(key);
    need(value === null || typeof value === 'string', 'unreadable storage');
    return value;
  }

  function discover(input, journal, getItem, legacyAdapter = false) {
    const dual = input && typeof input === 'object';
    const v2 = dual && input.v2 !== null;
    const raw = dual ? (v2 ? input.v2 : input.v1) : input;
    const refs = new Map();
    const read = key => {
      const bytes = getItem(key);
      if (typeof bytes === 'string') refs.set(key, bytes);
      return bytes;
    };
    let id = null, blockReplace = true;
    const result = (kind, state = null, verified = null) => ({ kind, state, refs, verified, id,
      blockReplace: kind === 'recovery' && blockReplace });
    if (raw === null) return result('empty');
    try {
      const { snapshot } = JSON.parse(raw);
      need(typeof snapshot === 'string' && snapshot.length <= HAMLET_SNAPSHOT_LIMIT, 'invalid snapshot');
      const root = JSON.parse(snapshot);
      id = root?.init?.campaignId ?? root?.campaignId;
      const schema = root?.schema;
      if (v2 || schema === 'worlds/10') {
        need(schema === 'worlds/10' && (!dual || v2), 'wrong slot');
      } else {
        need(typeof schema === 'string' && /^worlds\/[1-9]$/.test(schema), 'unknown schema');
        if (schema !== 'worlds/9') {
          if (!decodeLegacy) return result('needs-legacy');
          const { run } = decodeLegacy(raw, read);
          // Early saves and bridge snapshots can omit the rules stamp.
          blockReplace = !!run.blockReplace || (Object.hasOwn(root, 'rules') && root.rules !== rules[schema]);
          return !blockReplace && run.state && !run.recovery ? result('legacy', run.state) : result('recovery');
        }
        // Only the original injected v1 harness retains its historical
        // confirmed-repair behavior for a damaged arc/1 rules field.
        blockReplace = !legacyAdapter && root.rules !== rules[schema];
        if (blockReplace) return result('recovery');
      }
      need(towerEnvelopeFor(snapshot) === raw, 'invalid envelope');
      const { state, verified } = journal.restore(snapshot, read);
      return result('arc', state, verified);
    } catch { return result('recovery'); }
  }

  function inspect(raw) {
    // With no supplied observation, select the authoritative root directly.
    if (!arguments.length) {
      try {
        const v2 = readStorage(WORLDS_SAVE_KEY_V2);
        raw = { v2, v1: v2 === null ? readStorage(WORLDS_SAVE_KEY) : undefined };
      } catch { raw = undefined; }
    }
    if (raw === undefined) invalidate();
    const { kind, state, refs, blockReplace } = discover(raw, makeArcJournal(api), key => {
      try { return readStorage(key); }
      catch (error) { invalidate(); throw error; }
    });
    need(kind !== 'needs-legacy', 'legacy adapter required');
    return { kind, state, refs, ...(kind === 'recovery' && { blockReplace }) };
  }

  async function open(admission) {
    const single = admission && Object.hasOwn(admission, 'raw');
    const baseline = single ? { v1: copyAdmission(admission), v2: { raw: null, generation: null } } :
      { v1: copyAdmission(admission?.v1), v2: copyAdmission(admission?.v2) };
    const journal = makeArcJournal(api);
    const changed = epoch();
    let slot, current, prepared, busy = false, invalid = false, readFailed = false;
    function close() {
      invalid = true;
      slot?.close?.();
      sessions.delete(close);
    }
    sessions.add(close);
    const stale = () => invalid || signal?.aborted || slot.rejected || changed(slot.activeKey, current.refs);
    function getItem(key) {
      try { return readStorage(key); }
      catch (error) { readFailed = true; invalidate(); throw error; }
    }
    function beforeWrite() {
      need(!stale(), 'stale write');
      for (const [name, bytes] of current.refs) {
        if (getItem(name) !== bytes) {
          invalidate();
          throw new Error('referenced page changed');
        }
      }
      const pending = prepared.pages.filter(page => {
        const existing = getItem(page.key);
        need(existing === null || existing === page.bytes, 'conflicting page');
        return existing === null;
      });
      for (const page of pending) storage.setItem(page.key, page.bytes);
    }
    const codec = {
      decode(raws) {
        current = discover(raws, journal, getItem, single && exclusive && !exclusiveDual);
        const activeKey = raws.v2 !== null ? 'v2' : raws.v1 !== null ? 'v1' : null;
        return { activeKey, run: { state: current.state, recovery: current.kind === 'recovery',
          blockReplace: current.blockReplace } };
      },
      encode(state) {
        need(prepared && state === prepared.state, 'unstaged state');
        return { target: state.schema === 'worlds/10' ? 'v2' : 'v1', data: prepared.raw, beforeWrite };
      },
    };
    // A v1-only admission always requires an absent v2. The old caller
    // observed no v2 generation, so bind it at the first coordinated read.
    let turn = coordinate;
    if (single && coordinate) {
      turn = operate => coordinate((metas, puts) => {
        baseline.v2.generation = metas.v2?.generation ?? null;
        return operate(metas, puts);
      });
    } else if (single) {
      const observed = await waitForDualSaveTurn(keys.v1Key, keys.v2Key);
      baseline.v2.generation = observed.generations?.v2 ?? null;
    }
    const txStorage = { getItem, setItem: (key, raw) => storage.setItem(key, raw) };
    slot = await (turn ? openDualKeyedCoordinatedSlot(txStorage, turn, keys, codec, baseline) :
      openDualKeyedSlot(txStorage, keys, codec, baseline));
    if (slot.unavailable || stale()) close();
    // A competing writer may have switched schemas during admission. Keep
    // the slot's original rejection and let the host re-read the new root.
    else if (current.kind === 'needs-legacy') {
      close();
      throw new TypeError('arc storage: legacy adapter required');
    }

    async function publish(input, options, start) {
      if (slot.rejected) return failed('stale');
      if (slot.unavailable || readFailed) return failed('failed');
      if (stale() || busy) return failed('stale');
      const replace = start && options?.replace === true;
      if (slot.blockReplace || (current.kind === 'recovery' && !replace)) return failed('recovery');
      if (start && (typeof options?.replace !== 'boolean' || !replace && current.kind !== 'empty')) return failed('failed');
      if (!start && current.kind !== 'arc') return failed('failed');

      busy = true;
      try {
        const facts = [];
        const next = start
          ? journal.begin(input, options.rules === 'arc/1' ? { replace } : options)
          : journal.append(current.verified, input, event => facts.push(event));
        if (start && current.id === next.state.campaignId) return failed('failed');
        prepared = { ...next, raw: towerEnvelopeFor(next.snapshot) };
        const status = await slot.commit(next.state, undefined, undefined, { replace });
        if (status === 'stale' || stale()) {
          close();
          return failed(readFailed ? 'failed' : 'stale');
        }
        if (status !== 'saved') return failed(status);
        if (start) retireOthers(close);
        const refs = start ? new Map() : current.refs;
        for (const { key, bytes } of next.pages) refs.set(key, bytes);
        current = { kind: 'arc', state: next.state, verified: next.verified, refs, id: next.state.campaignId };
        return { status, state: next.state, receipts: next.receipts, facts };
      } catch { return failed('failed'); }
      finally { busy = false; prepared = null; }
    }

    return Object.freeze({
      get raw() { return slot.raw ?? null; },
      get activeKey() { return slot.activeKey; },
      get blockReplace() { return slot.blockReplace; },
      get raws() { return slot.raws; },
      get generations() { return slot.generations; },
      get generation() { return slot.generation; },
      get unavailable() { return slot.unavailable || readFailed; },
      get rejected() { return slot.rejected; },
      get state() { return current.kind === 'arc' ? current.state : null; },
      start: (init, options) => publish(init, options, true),
      commit: command => publish(command, null, false),
    });
  }

  return Object.freeze({ inspect, open, invalidate });
}
