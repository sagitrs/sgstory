import { getHeroClass } from '../worlds/index.js';
import { createRun, getRunCardDefinitions } from '../engine/run.js';
import { ACTION_TYPES, PHASES } from '../engine/types.js';
import { arrivesAt, emptyFeedback, needsReveal, pendingReveal, RECENT_LIMIT } from './feedback.js';
import { deserializeState, serializeState } from '../engine/serialize.js';

export const SAVE_KEY = 'sgstory.run.v1';
export const HISTORY_LIMIT = 50;
const validHistoryEntry = entry => entry && getHeroClass(entry.heroId) && ['victory', 'defeat'].includes(entry.outcome) &&
  (typeof entry.seed === 'string' || Number.isSafeInteger(entry.seed)) &&
  ['floor', 'battlesWon', 'hp', 'maxHp', 'gold'].every(key => Number.isSafeInteger(entry[key])) &&
  ['deck', 'relics'].every(key => Array.isArray(entry[key]));

// A checksum over the exact stored snapshot binds the outer-envelope data;
// it is not a security primitive or a second source of run truth.
function snapshotKey(snapshot) {
  let hash = 2166136261;
  for (let i = 0; i < snapshot.length; i++) hash = Math.imul(hash ^ snapshot.charCodeAt(i), 16777619);
  return `${snapshot.length}:${hash >>> 0}`;
}

const integer = Number.isSafeInteger;
const natural = n => integer(n) && n >= 0;
const positive = n => natural(n) && n > 0;
const id = s => typeof s === 'string' && /^[a-z0-9][a-z0-9-]*$/i.test(s) && s.length <= 128;
const nullableId = s => s === null || id(s);
const flag = b => typeof b === 'boolean';
const scope = s => ['run', 'floor'].includes(s);
const identity = s => ['random', 'chosen'].includes(s);
const record = (value, fields, optional = {}) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => Object.hasOwn(fields, key) || Object.hasOwn(optional, key)) &&
  Object.entries(fields).every(([key, test]) => Object.hasOwn(value, key) && test(value[key])) &&
  Object.entries(optional).every(([key, test]) => !Object.hasOwn(value, key) || test(value[key]));
const combatSource = source => {
  const base = { kind: id, id };
  switch (source?.kind) {
    case 'relic': case 'blessing': return record(source, { ...base, scope, copy: positive,
      timing: value => ['onCombatStart', 'onTurnStart', 'onTurnEnd'].includes(value) });
    case 'hand': return record(source, { ...base, cardInstanceId: id, timing: value => value === 'endTurnInHand' });
    case 'card': return record(source, { ...base, cardInstanceId: id });
    case 'enemy': return record(source, { ...base, enemyInstanceId: id });
    default: return false;
  }
};

function validatedFeedback(value, snapshot, state) {
  if (!record(value, { snapshotKey: key => key === snapshotKey(snapshot), pendingId: n => n === null || positive(n),
    recent: groups => Array.isArray(groups) && groups.length <= RECENT_LIMIT })) return;
  const cards = new Set(getRunCardDefinitions(state.registry, state.heroId).map(card => card.id));
  const floor = n => state.registry.some(pack => pack.floor === n);
  const modifier = { modifierId: id, modifierFloor: floor, scope };
  const card = { cardId: key => cards.has(key), cardInstanceId: id, upgraded: flag };
  const amounts = { before: integer, after: integer };
  const hasModifier = (kind, key, n) => state.registry.some(pack => (n === undefined || pack.floor === n) &&
    pack.pools?.[kind]?.some(def => def.id === key));
  const enemies = new Set(state.registry.flatMap(pack => Object.values(pack.pools?.enemies ?? {}).flatMap(list =>
    list.flatMap(encounter => [...encounter.enemies, ...(encounter.summons ?? [])].map(enemy => enemy.id)))));
  const validSource = source => combatSource(source) && (source.kind === 'relic' || source.kind === 'blessing' ?
    hasModifier(`${source.kind}s`, source.id) : (source.kind === 'enemy' ? enemies : cards).has(source.id));
  const auto = { source: validSource };
  const variants = {
    card: [{ ...card, identity }], upgrade: [{ ...card, identity, afterUpgraded: flag }], remove: [{ ...card, identity }],
    gold: [amounts], heal: [amounts, auto], 'floor-recovery': [amounts],
    'lose-hp': [amounts, { ...auto, cause: key => ['thorns', 'poison'].includes(key) }],
    relic: [{ ...modifier, identity, count: positive }], blessing: [modifier], 'blessing-expired': [modifier],
    block: [{ ...amounts, ...auto }], energy: [{ ...amounts, ...auto }], draw: [{ ...auto, count: natural }],
    'retain-block': [auto], summon: [{ ...auto, enemyId: id }], 'enemy-hp': [{ ...auto, ...amounts, targetId: id }],
    status: [{ ...auto, ...amounts, targetId: id, status: id }],
    inject: [{ ...auto, ...card, pile: key => ['hand', 'discardPile', 'drawPile', 'exhaustPile'].includes(key) }],
  };
  const fact = entry => {
    if (!entry || !Object.hasOwn(variants, entry.operation)) return false;
    const { operation, modifierId, modifierFloor } = entry;
    const [fields, optional] = variants[operation];
    return record(entry, { operation: id, ...fields }, optional) && (!modifierId ||
      hasModifier(operation === 'relic' ? 'relics' : 'blessings', modifierId, modifierFloor));
  };
  const place = { floor, nodeId: nullableId };
  const actionType = type => Object.hasOwn(ACTION_TYPES, type);
  const action = a => record(a, { type: actionType }, { cardInstanceId: id, targetId: nullableId, nodeId: id,
    heroId: id, blessingId: id, cardId: id, choiceId: id, relicId: id }) && (a.type !== 'CHOOSE_EVENT' || id(a.choiceId));
  const onPath = ({ floor, nodeId }) => state.path.find(node => node.floor === floor && node.nodeId === nodeId);
  const sourceMatches = source => {
    const node = onPath(source);
    return node && node.contentId === source.contentId;
  };
  const group = g => record(g, { id: positive, source: s => record(s, place, { contentId: id }) && sourceMatches(s), action,
    destination: d => record(d, { ...place, phase: p => Object.values(PHASES).includes(p) }) && onPath(d),
    facts: entries => Array.isArray(entries) && entries.length > 0 && entries.every(fact) }) &&
    (g.action.type !== 'CHOOSE_EVENT' || state.registry.find(pack => pack.floor === g.source.floor).pools.events
      .find(event => event.id === g.source.contentId)?.choices.some(choice => choice.id === g.action.choiceId));
  if (!value.recent.every((g, i) => group(g) && (i === 0 || g.id > value.recent[i - 1].id))) return;
  const { recent, pendingId } = value;
  const pending = pendingReveal(value);
  if (pendingId !== null && (!pending || pending !== recent.at(-1) || !arrivesAt(pending, state) || !needsReveal(pending))) return;
  return { recent, pendingId };
}

function readSlot(storage, slotKey = SAVE_KEY) {
  try { return storage?.getItem(slotKey); } catch { return undefined; }
}

function decodeRun(raw) {
  let saved;
  try { if (typeof raw === 'string') saved = JSON.parse(raw); } catch { /* Keep malformed raw data for recovery. */ }
  const history = Array.isArray(saved?.history) ? saved.history.filter(validHistoryEntry).slice(0, HISTORY_LIMIT) : [];
  let state;
  try { state = deserializeState(saved?.snapshot); }
  catch { return { run: { state: createRun(), history, ...(typeof raw === 'string' && { recovery: true }) } }; }
  let feedback;
  try { feedback = validatedFeedback(saved.feedbackV1, saved.snapshot, state); } catch { /* Discard feedback only. */ }
  return {
    run: { state, history, ...(feedback?.recent.length && { feedback }) },
    repair: !feedback || !Array.isArray(saved.history) || saved.history.length !== history.length,
  };
}

export function loadRun(storage) {
  return decodeRun(readSlot(storage)).run;
}

function encodeRun(state, history, feedback) {
  const snapshot = serializeState(state);
  const feedbackV1 = { ...feedback, snapshotKey: snapshotKey(snapshot) };
  const revision = globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-');
  return JSON.stringify({ revision, snapshot, history: history.slice(0, HISTORY_LIMIT), feedbackV1 });
}

// Standalone envelope writer. The browser uses openRunSlot for guarded commits.
export function saveRun(storage, state, history, feedback = emptyFeedback()) {
  try {
    if (!storage) return false;
    storage.setItem(SAVE_KEY, encodeRun(state, history, feedback));
    return true;
  } catch {
    return false;
  }
}

const coordinatorName = 'sgstory.save-coordinator';
const coordinatorStore = 'slots';

async function openCoordinator() {
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(coordinatorName, 1);
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new Error('Save coordinator blocked')); };
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      if (blocked) request.transaction.abort();
      else request.result.createObjectStore(coordinatorStore);
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

// A storage event can arrive before the writer's IDB completion callback.
// Reveal-sensitive readers wait behind that transaction without updating metadata.
export async function waitForSaveTurn(slotKey, { requireCoordinator = false } = {}) {
  if (!globalThis.indexedDB) return { status: 'failed' };
  try {
    if (!requireCoordinator && indexedDB.databases && !(await indexedDB.databases()).some(db => db.name === coordinatorName)) {
      return { status: 'ready', generation: null };
    }
    const db = await openCoordinator();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(coordinatorStore, 'readonly');
        const request = tx.objectStore(coordinatorStore).get(slotKey);
        tx.oncomplete = () => resolve({ status: 'ready', generation: request.result?.generation ?? null });
        tx.onabort = reject;
      });
    } finally { db.close(); }
  } catch { return { status: 'failed' }; }
}

function exclusiveTurn(db, slotKey, operate) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(coordinatorStore, 'readwrite', { durability: 'strict' });
    const slots = tx.objectStore(coordinatorStore);
    const request = slots.get(slotKey);
    let result, error;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(error ?? tx.error ?? new Error('Save coordinator aborted'));
    request.onsuccess = () => {
      // Keep the comparison, synchronous localStorage write, and metadata
      // update in this active transaction callback. No async work in the turn.
      try { result = operate(request.result, meta => slots.put(meta, slotKey)); }
      catch (cause) {
        error = cause;
        try { tx.abort(); } catch { /* Already aborted. */ }
      }
    };
  });
}

const runCodec = { decode: decodeRun, encode: encodeRun };

export async function openRunSlot(storage) {
  return openKeyedSlot(storage, SAVE_KEY, runCodec);
}

export async function openKeyedSlot(storage, slotKey, codec, admission) {
  // Always use IndexedDB in the browser, including on insecure LAN origins.
  const db = await openCoordinator().catch(() => null);
  const slot = await openKeyedCoordinatedSlot(storage, operate => exclusiveTurn(db, slotKey, operate), slotKey, codec, admission);
  return Object.assign(slot, { close: () => db?.close() });
}

const rawDigest = raw => raw === null ? null : snapshotKey(raw);
const nextMeta = (meta, raw) => ({ generation: (meta?.generation ?? 0) + 1, digest: rawDigest(raw) });

// Coordination is injectable for deterministic transaction tests, not as a
// browser fallback. Only metadata is stored in IDB; localStorage is the truth.
export async function openCoordinatedSlot(storage, exclusive) {
  return openKeyedCoordinatedSlot(storage, exclusive, SAVE_KEY, runCodec);
}

export async function openKeyedCoordinatedSlot(storage, exclusive, slotKey, { decode, encode }, admission) {
  let expected = readSlot(storage, slotKey);
  let generation, rejected = false;
  try {
    ({ raw: expected, generation } = await exclusive((meta, put) => {
      const raw = readSlot(storage, slotKey);
      if (raw === undefined) throw new Error('Cannot read save slot');
      if (admission && (admission.raw !== raw || admission.generation !== (meta?.generation ?? null))) {
        rejected = true;
        return { raw, generation: undefined };
      }
      if (!meta || meta.digest !== rawDigest(raw)) {
        meta = nextMeta(meta, raw);
        put(meta); // Reconcile external writes or a writer lost after setItem.
      }
      return { raw, generation: meta.generation };
    }));
  } catch { /* No exclusion: retain the readable baseline for memory-only play. */ }
  const { run, repair } = decode(expected);
  let recovery = !!run.recovery;
  let halted = false;
  let busy = false;
  const failed = () => {
    const live = readSlot(storage, slotKey);
    if (expected !== undefined && live !== expected) {
      halted = true;
      return 'stale';
    }
    return 'failed';
  };
  return {
    run,
    repair,
    unavailable: generation === undefined,
    rejected,
    get generation() { return generation; },
    get raw() { return expected; },
    async commit(state, history, feedback, { replace = false } = {}) {
      if (halted || rejected) return 'stale';
      if (generation === undefined || busy) return failed();
      let wrote = false;
      const stale = () => {
        halted = true;
        return { result: 'stale' };
      };
      busy = true;
      try {
        const data = encode(state, history, feedback);
        const turn = await exclusive((meta, put) => {
          const live = readSlot(storage, slotKey);
          if (live === undefined) return stale();
          if (!meta || meta.digest !== rawDigest(live)) {
            // Never execute a command during reconciliation, even if its raw
            // baseline happens to agree. Invalidate all outstanding readers.
            const result = stale();
            put(nextMeta(meta, live));
            return result;
          }
          if (meta.generation !== generation || live !== expected) return stale();
          if (recovery && !replace) return { result: 'recovery' };
          const next = nextMeta(meta, data);
          storage.setItem(slotKey, data);
          wrote = true;
          put(next);
          return { result: 'saved', generation: next.generation };
        });
        if (turn.result === 'saved') {
          expected = data;
          generation = turn.generation;
          recovery = false;
        }
        return turn.result;
      } catch {
        // setItem isn't rolled back by IDB. Don't publish or retry: reload
        // adopts the actual durable envelope and repairs the metadata only.
        if (wrote || halted) return stale().result;
        return failed();
      } finally { busy = false; }
    },
  };
}

export async function waitForDualSaveTurn(v1Key, v2Key, { requireCoordinator = false } = {}) {
  if (!globalThis.indexedDB) return { status: 'failed' };
  try {
    if (!requireCoordinator && indexedDB.databases && !(await indexedDB.databases()).some(db => db.name === coordinatorName)) {
      return { status: 'ready', generations: { v1: null, v2: null } };
    }
    const db = await openCoordinator();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(coordinatorStore, 'readonly');
        const slots = tx.objectStore(coordinatorStore);
        const r1 = slots.get(v1Key);
        const r2 = slots.get(v2Key);
        tx.oncomplete = () => resolve({ status: 'ready', generations: {
          v1: r1.result?.generation ?? null, v2: r2.result?.generation ?? null,
        } });
        tx.onabort = reject;
      });
    } finally { db.close(); }
  } catch { return { status: 'failed' }; }
}

function exclusiveDualTurn(db, v1Key, v2Key, operate) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(coordinatorStore, 'readwrite', { durability: 'strict' });
    const slots = tx.objectStore(coordinatorStore);
    const r1 = slots.get(v1Key);
    const r2 = slots.get(v2Key);
    let result, error;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(error ?? tx.error ?? new Error('Save coordinator aborted'));
    r2.onsuccess = () => {
      try {
        result = operate({ v1: r1.result, v2: r2.result }, {
          putV1: meta => slots.put(meta, v1Key), putV2: meta => slots.put(meta, v2Key),
        });
      } catch (cause) {
        error = cause;
        tx.abort();
      }
    };
  });
}

export async function openDualKeyedSlot(storage, { v1Key, v2Key }, codec, admission) {
  const db = await openCoordinator().catch(() => null);
  const slot = await openDualKeyedCoordinatedSlot(storage,
    operate => exclusiveDualTurn(db, v1Key, v2Key, operate), { v1Key, v2Key }, codec, admission);
  return Object.assign(slot, { close: () => db?.close() });
}

function reconcile(meta, raw, put) {
  if (meta && meta.digest === rawDigest(raw)) return meta;
  const next = nextMeta(meta, raw);
  put(next);
  return next;
}

export async function openDualKeyedCoordinatedSlot(storage, exclusiveDual, { v1Key, v2Key }, codec, admission) {
  const read = () => ({ v2: readSlot(storage, v2Key), v1: readSlot(storage, v1Key) });
  let expected, generations = {}, rejected = false;
  try {
    ({ raws: expected, generations } = await exclusiveDual((metas, puts) => {
      const raws = read();
      if (raws.v1 === undefined || raws.v2 === undefined) throw new Error('Cannot read save slot');
      if (admission && ['v1', 'v2'].some(k => admission[k]?.raw !== raws[k] ||
          admission[k].generation !== (metas[k]?.generation ?? null))) {
        rejected = true;
        return { raws, generations: { v1: undefined, v2: undefined } };
      }
      const v1 = reconcile(metas.v1, raws.v1, puts.putV1);
      const v2 = reconcile(metas.v2, raws.v2, puts.putV2);
      return { raws, generations: { v1: v1.generation, v2: v2.generation } };
    }));
  } catch { expected = read(); }
  const unavailable = generations.v1 === undefined || generations.v2 === undefined;
  const { run, repair, activeKey: initialKey } = codec.decode({ ...expected });
  let activeKey = initialKey ?? null, recovery = !!run.recovery, blockReplace = !!run.blockReplace;
  let busy = false, halted = false;
  function stale() {
    halted = true;
    return { result: 'stale' };
  }
  function failed() {
    if (readSlot(storage, v2Key) !== expected.v2 ||
        (expected.v2 === null && readSlot(storage, v1Key) !== expected.v1)) return stale().result;
    return 'failed';
  }
  async function commit(state, history, feedback, options = {}) {
    if (halted || rejected) return 'stale';
    if (unavailable || busy) return failed();
    if (blockReplace || (recovery && options?.replace !== true)) return 'recovery';
    busy = true;
    let wrote = false;
    try {
      const encoded = codec.encode(state, history, feedback, options);
      const { target, data } = encoded;
      if ((target !== 'v1' && target !== 'v2') || typeof data !== 'string') return failed();
      if (expected.v2 !== null && target === 'v1') return 'failed';
      const turn = await exclusiveDual((metas, puts) => {
        const raws = read();
        if (raws.v1 === undefined || raws.v2 === undefined) return stale();
        const legacy = expected.v2 === null;
        const { v1, v2 } = metas;
        const driftV1 = legacy && (!v1 || v1.digest !== rawDigest(raws.v1));
        const driftV2 = !v2 || v2.digest !== rawDigest(raws.v2);
        if (driftV1 || driftV2) {
          // Halt even if a reconciliation put or the transaction itself fails.
          const result = stale();
          if (driftV1) puts.putV1(nextMeta(v1, raws.v1));
          if (driftV2) puts.putV2(nextMeta(v2, raws.v2));
          return result;
        }
        if (v2.generation !== generations.v2 || raws.v2 !== expected.v2 ||
            (legacy && (v1.generation !== generations.v1 || raws.v1 !== expected.v1))) return stale();

        encoded.beforeWrite?.({ storage, raws, metas });
        storage.setItem(target === 'v1' ? v1Key : v2Key, data);
        wrote = true;
        const next = nextMeta(metas[target], data);
        const updated = { ...generations, [target]: next.generation };
        if (target === 'v1') puts.putV1(next);
        else {
          puts.putV2(next);
          if (legacy) {
            // Invalidate retained writers without changing a byte of their root.
            const fence = nextMeta(v1, raws.v1);
            puts.putV1(fence);
            updated.v1 = fence.generation;
          }
        }
        return { result: 'saved', target, generations: updated, raws: { ...raws, [target]: data } };
      });
      if (turn.result === 'saved') {
        expected = turn.raws;
        generations = turn.generations;
        activeKey = turn.target;
        recovery = blockReplace = false;
      }
      return turn.result;
    } catch {
      // A root survives an IDB abort. Only a new admission may adopt it.
      return wrote || halted ? stale().result : failed();
    } finally { busy = false; }
  }
  return {
    run, repair, unavailable, rejected, commit,
    get activeKey() { return activeKey; },
    get blockReplace() { return blockReplace; },
    get generation() { return activeKey === 'v2' ? generations.v2 : generations.v1; },
    get generations() { return { v1: generations.v1, v2: generations.v2 }; },
    get raw() { return activeKey === 'v2' ? expected.v2 : expected.v1; },
    get raws() { return { v1: expected.v1, v2: expected.v2 }; },
  };
}
