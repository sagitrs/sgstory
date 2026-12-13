import { makeArcJournal } from '../engine/arc-journal.js';
import { openKeyedCoordinatedSlot, openKeyedSlot } from './storage.js';
import { HAMLET_SNAPSHOT_LIMIT, towerEnvelopeFor, WORLDS_SAVE_KEY } from './story-envelope.js';

const need = (ok, why) => { if (!ok) throw new TypeError(`arc storage: ${why}`); };
const failed = status => ({ status, state: null, receipts: [], facts: [] });

// A page can return from BFCache with exactly the same bytes and an obsolete session.
// Share one listener pair per mount (or document for unscoped callers).
const epochs = new WeakMap();
function epochFor(signal) {
  const owner = signal ?? globalThis;
  if (!epochs.has(owner)) {
    let epoch = 0;
    globalThis.addEventListener?.('pageshow', event => { if (event.persisted) epoch++; }, { signal });
    globalThis.addEventListener?.('storage', ({ key }) => {
      if (key === null || key === WORLDS_SAVE_KEY || key.startsWith(WORLDS_SAVE_KEY + '.')) epoch++;
    }, { signal });
    epochs.set(owner, () => epoch);
  }
  return epochs.get(owner);
}

export function createArcStore(storage, api, { exclusive, decodeLegacy, signal } = {}) {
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

  function discover(raw, journal, getItem) {
    const refs = new Map();
    const read = key => {
      const bytes = getItem(key);
      if (typeof bytes === 'string') refs.set(key, bytes);
      return bytes;
    };
    const result = (kind, state = null, verified = null, id = null) => ({ kind, state, refs, verified, id });
    if (raw === null) return result('empty');
    let id;
    try {
      const { snapshot } = JSON.parse(raw);
      need(typeof snapshot === 'string' && snapshot.length <= HAMLET_SNAPSHOT_LIMIT, 'invalid snapshot');
      const root = JSON.parse(snapshot);
      id = root?.init?.campaignId ?? root?.campaignId;
      if (root?.schema !== 'worlds/9') {
        if (!decodeLegacy) return result('needs-legacy');
        const { run } = decodeLegacy(raw, read);
        if (run.state && !run.recovery) return result('legacy', run.state, null, id);
      } else {
        need(towerEnvelopeFor(snapshot) === raw, 'invalid envelope');
        const { state, verified } = journal.restore(snapshot, read);
        return result('arc', state, verified, id);
      }
    } catch { /* Preserve the readable identity for confirmed recovery. */ }
    return result('recovery', null, null, id);
  }

  function inspect(raw) {
    if (raw === undefined) invalidate();
    const { kind, state, refs } = discover(raw, makeArcJournal(api), key => {
      try { return readStorage(key); }
      catch (error) { invalidate(); throw error; }
    });
    need(kind !== 'needs-legacy', 'legacy adapter required');
    return { kind, state, refs };
  }

  async function open(admission) {
    need(admission && (admission.raw === null || typeof admission.raw === 'string') &&
      (admission.generation === null || Number.isSafeInteger(admission.generation)), 'invalid admission');
    const baseline = { raw: admission.raw, generation: admission.generation };
    const journal = makeArcJournal(api);
    const opened = epoch();
    let slot, current, prepared, busy = false, invalid = false, readFailed = false;
    function close() {
      invalid = true;
      slot?.close?.();
      sessions.delete(close);
    }
    sessions.add(close);
    const stale = () => invalid || signal?.aborted || opened !== epoch() || slot.rejected;
    function getItem(key) {
      try { return readStorage(key); }
      catch (error) { readFailed = true; invalidate(); throw error; }
    }
    const txStorage = {
      getItem,
      setItem(key, raw) {
        // The keyed slot has checked root bytes and generation in this same turn.
        need(!stale() && key === WORLDS_SAVE_KEY && prepared?.raw === raw, 'stale write');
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
        storage.setItem(key, raw);
      },
    };
    const codec = {
      decode(raw) {
        current = discover(raw, journal, getItem);
        return { run: { state: current.state, recovery: current.kind === 'recovery' } };
      },
      encode(state) {
        need(prepared && state === prepared.state, 'unstaged state');
        return prepared.raw;
      },
    };
    slot = await (exclusive ? openKeyedCoordinatedSlot(txStorage, exclusive, WORLDS_SAVE_KEY, codec, baseline) :
      openKeyedSlot(txStorage, WORLDS_SAVE_KEY, codec, baseline));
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
      if (current.kind === 'recovery' && !replace) return failed('recovery');
      if (start && (typeof options?.replace !== 'boolean' || !replace && current.kind !== 'empty')) return failed('failed');
      if (!start && current.kind !== 'arc') return failed('failed');

      busy = true;
      try {
        const facts = [];
        const next = start ? journal.begin(input) : journal.append(current.verified, input, event => facts.push(event));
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
