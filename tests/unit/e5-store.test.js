import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { arc } from '../../src/ui/arc-link.js';
import { createArcStore } from '../../src/ui/arc-storage.js';
import { createArcStore as createCoreStore } from '../../src/ui/arc-store-core.js';
import { createStoryLoader } from '../../src/ui/story-lazy.js';
import { peekStoryEnvelope, peekStoryRoots, sha256Hex, towerEnvelopeFor,
  WORLDS_SAVE_KEY as v1Key, WORLDS_SAVE_KEY_V2 as v2Key } from '../../src/ui/story-envelope.js';
import { openDualKeyedCoordinatedSlot, openDualKeyedSlot, openKeyedCoordinatedSlot,
  waitForDualSaveTurn } from '../../src/ui/storage.js';

const campaignId = 'arc-fixture';
const init = { campaignId, seed: 0, initialJobId: 'warrior', start: 'quick',
  loadout: { upgradedStarterIds: [], vaultCardIds: [], relicIds: [], activeKeepsake: null, principal: 0 } };
const cupGameId = 'kiln-cup-duel/2';
const modern = { replace: false, rules: 'arc/2', startCup: cupGameId };
const recall = { campaignId, revision: 0, type: 'VERB', verbId: 'recall', entityId: null, confirmed: true };
const embark = { campaignId, revision: 1, type: 'VERB', verbId: 'embark', entityId: 'tower:21',
  selection: { routeKind: 'chronicle' }, confirmed: true, cupGameId };
const turn = revision => ({ type: 'END_TURN', campaignId, revision });
const quiet = (result, status) => assert.deepEqual(result, { status, state: null, receipts: [], facts: [] });
const base = v1Key + '.arc10.arc-fixture.base.c64d56a36159f68e4ce8d237668fdb62de92c5fabca001ccbdbbd0c292f54629';

// Use W1's real recall and loan receipts for the locked bridge. Supply the
// forthcoming version stamp and synthetic turns for storage boundary tests.
const stamp = state => ({ ...state, schema: 'worlds/10', rules: 'arc/2' });
const api = {
  createArc(input, options) {
    const state = arc.api.createArc(input);
    return options ? stamp(state) : state;
  },
  stepArc(state, command, record) {
    record?.(command.type);
    if (command.type === 'END_TURN') {
      const revision = state.revision + 1;
      return { state: { ...state, revision }, receipts: [{ revision }] };
    }
    const { cupGameId, ...legacy } = command;
    const result = arc.api.stepArc(state, legacy);
    return cupGameId ? { ...result, state: stamp(result.state) } : result;
  },
};

function memory() {
  const values = new Map(), writes = [], metas = {};
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem(key, value) {
      if (key === db.quota) throw new Error('quota');
      writes.push(key);
      values.set(key, value);
    },
  };
  let queue = Promise.resolve();
  function exclusiveDual(operate) {
    const next = queue.then(() => {
      const staged = {};
      const result = operate({ ...metas }, {
        putV1: m => { staged.v1 = m; }, putV2: m => { staged.v2 = m; },
      });
      if (db.abort) throw new Error('commit lost');
      Object.assign(metas, staged);
      return result;
    });
    queue = next.catch(() => {});
    return next;
  }
  const db = {
    storage, values, writes, metas, exclusiveDual,
    get raws() { return { v1: storage.getItem(v1Key), v2: storage.getItem(v2Key) }; },
    get admission() {
      return { v1: { raw: this.raws.v1, generation: metas.v1?.generation ?? null },
        v2: { raw: this.raws.v2, generation: metas.v2?.generation ?? null } };
    },
    store: signal => createArcStore(storage, api, { exclusiveDual, signal }),
    open: signal => db.store(signal).open(db.admission),
    retained: admission => openKeyedCoordinatedSlot(storage,
      fn => exclusiveDual(({ v1 }, { putV1 }) => fn(v1, putV1)), v1Key,
      { decode: state => ({ run: { state } }), encode: raw => raw }, admission),
  };
  return db;
}

async function returned(db, signal) {
  const session = await db.open(signal);
  assert.equal((await session.start(init, { rules: 'arc/1', replace: false })).status, 'saved');
  assert.equal((await session.commit(recall)).status, 'saved');
  assert.deepEqual(db.writes, [v1Key, v1Key]);
  assert.equal(sha256Hex(session.raw), 'e1843a40925a14cefc229f8dc2f61807c278b3e33b3031ecdb02e8311bb56f11');
  return session;
}

test('first bridge writes locked base before root, fences old admissions and ignores later retained writes', async t => {
  const events = new EventTarget(), original = globalThis.addEventListener;
  globalThis.addEventListener = events.addEventListener.bind(events);
  t.after(() => {
    if (original) globalThis.addEventListener = original;
    else delete globalThis.addEventListener;
  });
  const notify = key => events.dispatchEvent(Object.assign(new Event('storage'), { key }));
  const db = memory(), session = await returned(db, new AbortController().signal);
  const old = db.admission, digest = db.metas.v1.digest;
  assert.deepEqual(session.generations, { v1: 3, v2: 1 });
  assert.equal((await session.commit(embark)).status, 'saved');
  assert.deepEqual(db.writes, [v1Key, v1Key, base, v2Key]);
  assert.equal(db.values.get(base), JSON.parse(old.v1.raw).snapshot);
  assert.equal(db.raws.v1, old.v1.raw);
  assert.equal(db.metas.v1.digest, digest);
  assert.equal(sha256Hex(db.raws.v2), '99b3859668976c91eb72212b6a426f41572a15b588fd7fe9d4b79e73a2a6f0e0');
  assert.deepEqual(session.generations, { v1: 4, v2: 2 });
  assert.equal(session.activeKey, 'v2');
  assert.equal((await db.retained(old.v1)).rejected, true);
  assert.equal((await db.store().open(old)).rejected, true);
  assert.equal(await (await db.retained()).commit('independent'), 'saved');
  notify(v1Key);
  notify(v1Key + '.arc9.unrelated');
  assert.equal((await session.commit(turn(2))).status, 'saved');
  assert.equal(db.raws.v1, 'independent');
  assert.equal(db.metas.v1.generation, 5);
  assert.equal(db.metas.v2.generation, 3);
  assert.deepEqual(session.raws, db.raws);
  assert.deepEqual((await db.open()).state, session.state);
  notify(base);
  quiet(await session.commit(turn(3)), 'stale');
});

test('retained single-key writer and cutover from one baseline have exactly one winner in either order', async () => {
  for (const first of ['v1', 'v2']) {
    const db = memory(), session = await returned(db), retained = await db.retained();
    const old = db.raws.v1;
    const run = { v1: () => retained.commit('retained'), v2: async () => (await session.commit(embark)).status };
    assert.deepEqual(await Promise.all([run[first](), run[first === 'v1' ? 'v2' : 'v1']()]), ['saved', 'stale']);
    assert.equal(db.raws.v1, first === 'v1' ? 'retained' : old);
    assert.equal(db.values.has(base), first === 'v2');
    assert.equal(db.values.has(v2Key), first === 'v2');
  }
});

test('empty to 10 leaves v1 absent, seals page before root and refuses downgrade or changed refs', async () => {
  const db = memory(), session = await db.open();
  assert.equal((await session.start(init, modern)).status, 'saved');
  assert.equal(sha256Hex(session.raw), '2f04ab1fe36db7927e55286cc3fe85066bea02ea91e2b25067b82f9470cf8cd5');
  assert.deepEqual(session.generations, { v1: 2, v2: 2 });
  quiet(await session.start({ ...init, campaignId: 'other' }, { replace: true }), 'failed');
  for (let n = 0; n < 31; n++) assert.equal((await session.commit(turn(n))).status, 'saved');
  const other = await db.open();
  const results = await Promise.all([session.commit(turn(31)), other.commit(turn(31)), session.commit(turn(31))]);
  assert.deepEqual(results.map(r => r.status), ['saved', 'stale', 'stale']);
  const page = db.writes.at(-2);
  assert.ok(page.startsWith(v1Key + '.arc10.arc-fixture.0.'));
  assert.deepEqual(db.writes, [...Array(32).fill(v2Key), page, v2Key]);
  assert.equal(db.raws.v1, null);
  assert.deepEqual(db.store().inspect(db.raws).state, session.state);
  db.values.delete(page);
  quiet(await session.commit(turn(32)), 'stale');
  await protectedRecovery(db);
});

test('conflicting immutable base prevents publication, orphan is reused only byte-for-byte', async () => {
  const db = memory(), session = await returned(db), old = db.raws;
  db.values.set(base, 'conflict');
  quiet(await session.commit(embark), 'failed');
  assert.equal(db.values.get(base), 'conflict');
  db.values.delete(base);
  db.quota = v2Key;
  quiet(await session.commit(embark), 'failed');
  assert.deepEqual(db.raws, old);
  assert.equal(db.values.get(base), JSON.parse(old.v1).snapshot);
  db.quota = null;
  assert.equal((await session.commit(embark)).status, 'saved');
  assert.deepEqual(db.writes.slice(2), [base, v2Key]);
  db.values.set(base, 'changed');
  quiet(await session.commit(turn(2)), 'stale');
  await protectedRecovery(db);
});

test('lost IDB completion leaves root durable, silences feedback, halts retry and reconciles on reload', async () => {
  const db = memory(), session = await returned(db), old = db.raws;
  db.abort = true;
  quiet(await session.commit(embark), 'stale');
  assert.equal(session.state.revision, 1);
  assert.deepEqual(session.raws, old);
  assert.equal(db.metas.v2.generation, 1);
  db.abort = false;
  quiet(await session.commit(embark), 'stale');
  const restored = await db.open();
  assert.equal(restored.state.revision, 2);
  assert.equal(restored.generation, 2);
  quiet(await restored.commit(embark), 'failed');
  assert.deepEqual(db.writes.slice(2), [base, v2Key]);
  assert.equal((await restored.commit(turn(2))).status, 'saved');
});

async function protectedRecovery(db) {
  const before = new Map(db.values), writes = db.writes.length;
  assert.equal(db.store().inspect(db.raws).blockReplace, true);
  const session = await db.open();
  assert.equal(session.blockReplace, true);
  assert.equal(session.state, null);
  quiet(await session.start({ ...init, campaignId: 'fresh' }, { ...modern, replace: true }), 'recovery');
  assert.deepEqual(db.values, before);
  assert.equal(db.writes.length, writes);
}

test('legacy bridge without rules decodes while unknown rules and protected recovery prevent replacement', async () => {
  const db = memory();
  const snapshot = readFileSync(new URL('../fixtures/worlds-v4/bridge.json', import.meta.url), 'utf8').trimEnd();
  const bridge = JSON.parse(snapshot);
  assert.equal(bridge.schema, 'worlds/4');
  assert.equal(bridge.mode, 'bridge');
  assert.equal(Object.hasOwn(bridge, 'rules'), false);
  db.values.set(v1Key, towerEnvelopeFor(snapshot));
  assert.equal(db.store().inspect(db.raws).kind, 'legacy');

  const protectedStore = createCoreStore(db.storage, api, {
    decodeLegacy: () => ({ run: { state: null, recovery: true, blockReplace: true } }),
  });
  assert.equal(protectedStore.inspect(db.raws).blockReplace, true);
  db.values.set(v1Key, towerEnvelopeFor(JSON.stringify({ ...bridge, rules: 'w4.99' })));
  await protectedRecovery(db);
});

test('future, wrong slot, unknown rules, malformed envelopes and failed replay protect original bytes', async () => {
  const seed = memory(), session = await returned(seed);
  await session.commit(embark);
  const { v1, v2 } = seed.raws;
  const future = towerEnvelopeFor('{"schema":"worlds/11"}');
  const wrongRules = towerEnvelopeFor(JSON.parse(v2).snapshot.replace('arc/2', 'arc/7'));
  const bad = towerEnvelopeFor(JSON.parse(v2).snapshot.replace(/"receiptDigest":"\w+"/, '"receiptDigest":"' + '0'.repeat(64) + '"'));
  for (const [key, values] of [[v1Key, [future, '{broken', 'corrupt', v2, v1.replace('arc/1', 'arc/7')]],
    [v2Key, [future, '', '{', '{}', v1, v2, ' ' + v2, wrongRules, bad]]]) {
    for (const value of values) {
      const db = memory();
      db.values.set(v1Key, v1);
      db.values.set(key, value);
      if (value === bad || value === wrongRules) db.values.set(base, seed.values.get(base));
      await protectedRecovery(db);
    }
  }
  const db = memory();
  db.values.set(v1Key, ' ' + v1);
  const repair = await db.open();
  quiet(await repair.start(init, modern), 'recovery');
  assert.equal((await repair.start({ ...init, campaignId: 'fresh' }, { ...modern, replace: true })).status, 'saved');
  assert.equal(db.raws.v1, ' ' + v1);
});

test('lazy Story hints prefer v2 and table has only the cinema edge', async () => {
  const db = memory(), session = await returned(db);
  await session.commit(embark);
  const loader = createStoryLoader({ legacy: () => assert.fail('unexpected legacy import') });
  for (const raw of Object.values(db.raws)) assert.equal(peekStoryEnvelope(raw), 'arc');
  const roots = { get v1() { assert.fail('read retained root'); }, v2: session.raw };
  assert.equal(peekStoryRoots(roots), 'arc');
  assert.deepEqual(await loader.prepare(roots), { hint: 'arc' });
  assert.equal(db.store().inspect(roots).state.revision, 2);
  roots.v2 = '';
  assert.equal(peekStoryRoots(roots), 'unknown');
  assert.deepEqual(await loader.prepare(roots), { hint: 'unknown' });
  roots.v2 = towerEnvelopeFor('{"schema":"worlds/11"}');
  assert.equal(peekStoryRoots(roots), 'future');
  const source = readFileSync(new URL('../../src/ui/story-lazy.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /pantheon-|arc-storage/);
  assert.equal(await loader.load('table'), await import('../../src/ui/table-cinema.js'));
});

const codec = {
  decode: ({ v2 }) => ({ run: { state: v2, blockReplace: v2 === 'protected' }, activeKey: v2 === null ? null : 'v2' }),
  encode: value => value,
};
const keys = { v1Key, v2Key };

test('dual coordinator rejects stale admissions, reconciles both drifts and enforces codec guards', async () => {
  const db = memory();
  const open = admission => openDualKeyedCoordinatedSlot(db.storage, db.exclusiveDual, keys, codec, admission);
  const old = db.admission, slot = await open(old);
  assert.equal((await open(old)).rejected, true);
  assert.equal(await slot.commit({ target: 'bad', data: 'x' }), 'failed');
  assert.equal(await slot.commit({ target: 'v1', data: 1 }), 'failed');
  db.values.set(v1Key, 'legacy');
  db.values.set(v2Key, 'protected');
  assert.equal(await slot.commit({ target: 'v2', data: 'x' }), 'stale');
  assert.equal(db.metas.v1.generation, 2);
  assert.equal(db.metas.v2.generation, 2);
  const blocked = await open(db.admission);
  assert.equal(await blocked.commit({ target: 'v2', data: 'x' }, null, null, { replace: true }), 'recovery');
  db.values.set(v2Key, 'current');
  const live = await open(db.admission);
  assert.equal(await live.commit({ target: 'v1', data: 'old' }), 'failed');
  db.values.delete(v2Key);
  assert.equal(await live.commit({ target: 'v2', data: 'x' }), 'stale');
  assert.equal(db.metas.v2.generation, 4);
  assert.deepEqual(db.writes, []);
});

test('browser adapter reads twice per transaction and publishes synchronously inside the final request', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'indexedDB', original);
    else delete globalThis.indexedDB;
  });
  const log = [], metas = new Map();
  let exists = false;
  const database = {
    close() { log.push('close'); },
    transaction(name, mode, options) {
      log.push([name, mode, options?.durability]);
      const requests = [];
      const tx = {
        abort() { log.push('abort'); tx.onabort(); },
        objectStore() {
          return {
            get(key) {
              const request = { result: metas.get(key) };
              requests.push(request);
              log.push(['get', key]);
              return request;
            },
            put(meta, key) { log.push(['put', key]); metas.set(key, meta); },
          };
        },
      };
      queueMicrotask(() => {
        for (const request of requests) request.onsuccess?.();
        log.push('complete');
        tx.oncomplete();
      });
      return tx;
    },
  };
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {
    databases: async () => exists ? [{ name: 'sgstory.save-coordinator' }] : [],
    open() {
      exists = true;
      const request = { result: database };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  } });
  assert.deepEqual(await waitForDualSaveTurn(v1Key, v2Key), { status: 'ready', generations: { v1: null, v2: null } });
  assert.deepEqual(log, []);
  const storage = memory().storage;
  const write = storage.setItem;
  storage.setItem = (key, data) => { log.push(['root', key]); write(key, data); };
  const slot = await openDualKeyedSlot(storage, keys, codec);
  assert.equal(await slot.commit({ target: 'v2', data: 'new', beforeWrite() { log.push('check'); } }), 'saved');
  slot.close();
  assert.deepEqual(await waitForDualSaveTurn(v1Key, v2Key), { status: 'ready', generations: { v1: 2, v2: 2 } });
  const reads = [['get', v1Key], ['get', v2Key]];
  const begin = [['slots', 'readwrite', 'strict'], ...reads];
  assert.deepEqual(log, [
    ...begin, ['put', v1Key], ['put', v2Key], 'complete',
    ...begin, 'check', ['root', v2Key], ['put', v2Key], ['put', v1Key], 'complete', 'close',
    ['slots', 'readonly', undefined], ...reads, 'complete', 'close',
  ]);
});

test('a sealed v1 page stays in the bridge read set even after the retained root disappears', async () => {
  const db = memory();
  const campApi = { ...api, stepArc(state, command) {
    if (!command.cupGameId) return api.stepArc(state, command);
    return { state: stamp({ ...state, revision: state.revision + 1 }), receipts: [] };
  } };
  const store = createArcStore(db.storage, campApi, db);
  const writer = await store.open(db.admission);
  assert.equal((await writer.start({ ...init, start: 'camp' }, { replace: false })).status, 'saved');
  for (let n = 0; n < 32; n++) assert.equal((await writer.commit(turn(n))).status, 'saved');
  const page = db.writes.at(-2), old = db.raws.v1;
  assert.ok(page.startsWith(v1Key + '.arc9.'));
  assert.equal(db.writes.at(-1), v1Key);
  assert.equal((await writer.commit({ ...embark, revision: 32 })).status, 'saved');
  assert.equal(db.raws.v1, old);
  db.values.delete(v1Key);
  const read = db.storage.getItem;
  db.storage.getItem = key => {
    assert.notEqual(key, v1Key);
    return read(key);
  };
  const found = store.inspect();
  assert.equal(found.state.revision, 33);
  assert.equal(found.refs.get(page), db.values.get(page));
  db.storage.getItem = read;
  const cold = await store.open(db.admission);
  db.values.delete(page);
  quiet(await cold.commit(turn(33)), 'stale');
  assert.equal(store.inspect().blockReplace, true);
  assert.equal((await store.open(db.admission)).blockReplace, true);
});
