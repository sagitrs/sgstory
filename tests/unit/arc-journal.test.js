import test from 'node:test';
import assert from 'node:assert/strict';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { HAMLET_SNAPSHOT_LIMIT, sha256Hex } from '../../src/engine/hamlet-serialize.js';
import { serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { arcPageKey, createArcStore } from '../../src/ui/arc-storage.js';
import { towerEnvelopeFor, WORLDS_SAVE_KEY as key } from '../../src/ui/tower-storage.js';
import { memorySlot, start } from '../fixtures/traveler-policy.js';

const campaignId = 'arc-fixture';
const init = { campaignId, seed: 0, initialJobId: 'warrior', start: 'quick',
  loadout: { upgradedStarterIds: [], vaultCardIds: [], relicIds: [], activeKeepsake: null, principal: 0 } };
const cmd = revision => ({ campaignId, revision, type: 'END_TURN' });
const rootOf = raw => JSON.parse(JSON.parse(raw).snapshot);
const quiet = (result, status) => assert.deepEqual(result, { status, state: null, receipts: [], facts: [] });

function engine() {
  const secrets = new WeakMap();
  function issue(campaignId, revision) {
    const state = { campaignId, revision, meta: { gains: [] } };
    secrets.set(state, revision + 7);
    return state;
  }
  return {
    steps: 0,
    createArc: init => issue(init.campaignId, 0),
    stepArc(state, command, record) {
      this.steps++;
      assert.equal(secrets.get(state), state.revision + 7);
      assert.ok(Object.isFrozen(state.meta.gains));
      assert.equal(command.revision, state.revision);
      assert.equal(command.type, 'END_TURN');
      const revision = state.revision + 1;
      record?.({ kind: 'turn', revision });
      const data = { z: [revision, '1'], a: { 2: false, 10: null } };
      return { state: issue(state.campaignId, revision), receipts: [{ source: 'tower', kind: 'turn', data }] };
    },
  };
}

function history(n) {
  const api = engine(), journal = makeArcJournal(api), pages = new Map();
  let result = journal.begin(init);
  for (let i = 0; i < n; i++) {
    result = journal.append(result.verified, cmd(i));
    for (const page of result.pages) pages.set(page.key, page.bytes);
  }
  return { ...result, journal, pages, api, read: k => pages.get(k) ?? null };
}

async function live(n = 0) {
  const db = memorySlot(), api = engine(), store = createArcStore(db.storage, api, db);
  const session = await store.open({ raw: null, generation: null });
  assert.equal((await session.start(init, { replace: false })).status, 'saved');
  for (let i = 0; i < n; i++) assert.equal((await session.commit(cmd(i))).status, 'saved');
  return { db, session, api, store, reopen: () => store.open({ raw: db.raw, generation: session.generation }) };
}

test('Arc page keys share the Worlds save prefix', () => {
  const digest = sha256Hex('page');
  assert.equal(arcPageKey(campaignId, 12, digest), `${key}.arc9.${campaignId}.12.${digest}`);
});

test('canonical receipts, chained page boundaries, frozen replay retains WeakMap state', () => {
  for (const n of [0, 1, 31, 32, 33, 64]) {
    const { journal, snapshot, state, pages, read, api } = history(n);
    const root = JSON.parse(snapshot);
    assert.equal(root.tail.length, n % 32);
    assert.equal(root.count, Math.floor(n / 32));
    assert.equal(root.revision, n);
    let prev = null, index = 0;
    for (const [name, bytes] of pages) {
      const page = JSON.parse(bytes);
      assert.equal(page.prev, prev);
      assert.equal(page.entries.length, 32);
      prev = sha256Hex(bytes);
      assert.equal(name, arcPageKey(campaignId, index++, prev));
    }
    assert.equal(root.head, prev);
    if (n === 1) assert.equal(root.tail[0].receiptDigest,
      sha256Hex('[{"data":{"a":{"10":null,"2":false},"z":[1,"1"]},"kind":"turn","source":"tower"}]'));
    const restored = journal.restore(snapshot, read);
    assert.deepEqual(restored.state, state);
    assert.equal(restored.snapshot, snapshot);
    assert.deepEqual(restored.pages, []);
    assert.equal(api.steps, 2 * n);
    assert.equal(journal.append(restored.verified, cmd(n)).state.revision, n + 1);
  }
});

test('token is private to its journal and inputs cannot mutate the log', () => {
  const { journal, verified } = history(0);
  for (const token of [{ ...verified }, history(0).verified, null]) assert.throws(() => journal.append(token, cmd(0)));
  const input = cmd(0);
  const first = journal.append(verified, input);
  input.type = 'bad';
  assert.equal(JSON.parse(journal.append(first.verified, cmd(1)).snapshot).tail[0].command.type, 'END_TURN');
  assert.throws(() => journal.append(verified, cmd(1)));
  assert.throws(() => journal.append(verified, { ...cmd(0), campaignId: 'other' }));
  for (const bad of [undefined, NaN, Infinity, Array(2), new Date(), Object.create({ x: 1 }), 3n]) {
    assert.throws(() => journal.append(verified, { ...cmd(0), bad }));
  }
});

test('chain, index, page digest, predecessor and contiguous stamps checked before replay', () => {
  const { journal, snapshot, pages, api } = history(64);
  const [first, second] = pages.values();
  const root = JSON.parse(snapshot);
  assert.throws(() => journal.restore(snapshot, () => first));
  assert.throws(() => journal.restore(JSON.stringify({ ...root, head: sha256Hex(first) }), () => first));
  for (const mutate of [p => p.index--, p => p.prev = null, p => p.entries[1].revision++,
    p => p.entries[0].command.revision++, p => p.campaignId = 'other', p => p.schema = 'arc-page/2']) {
    const page = JSON.parse(second);
    mutate(page);
    const bytes = JSON.stringify(page);
    assert.throws(() => journal.restore(JSON.stringify({ ...root, head: sha256Hex(bytes) }), () => bytes));
  }
  let reads = 0;
  const huge = JSON.stringify({ ...root, count: 134217727, revision: 4294967264 });
  assert.throws(() => journal.restore(huge, () => { reads++; return null; }));
  assert.equal(reads, 1);
  assert.equal(api.steps, 64);
});

test('even a fresh envelope cannot legitimize false receipts, extra state or unknown rules', async () => {
  const { db, store } = await live(33);
  assert.equal(store.inspect(db.raw).refs.size, 1);
  for (const change of [r => r.tail[0].receiptDigest = '0'.repeat(64), r => r.schema = 'worlds/10',
    r => r.rules = 'arc/2', r => r.mode = 'other', r => r.state = {}, r => r.revision--]) {
    const root = rootOf(db.raw);
    change(root);
    assert.equal(store.inspect(towerEnvelopeFor(JSON.stringify(root))).kind, 'recovery');
  }
  assert.equal(store.inspect(' ' + db.raw).kind, 'recovery');
  assert.equal(store.inspect(JSON.stringify({ ...JSON.parse(db.raw), revision: '0-0-0-0' })).kind, 'recovery');
});

test('UTF-8 limits for entries, pages and root apply before writes', async () => {
  const { journal, verified, snapshot } = history(32);
  assert.throws(() => journal.append(verified, { ...cmd(32), text: '汉'.repeat(2700) }), /oversized/);
  assert.throws(() => journal.restore(snapshot, () => '汉'.repeat(94000)), /oversized/);
  assert.throws(() => journal.restore('汉'.repeat(350000), () => null), /oversized/);
  const { session, db } = await live();
  const loadout = { ...init.loadout, relicIds: ['x'.repeat(HAMLET_SNAPSHOT_LIMIT)] };
  quiet(await session.start({ ...init, campaignId: 'new', loadout }, { replace: true }), 'failed');
  quiet(await session.commit({ ...cmd(0), text: '汉'.repeat(2700) }), 'failed');
  assert.deepEqual(db.writes, [key]);
});

test('page then failed root leaves only an immutable orphan, explicit retry reuses identical bytes', async () => {
  const { session, db } = await live(31);
  const before = db.raw;
  db.storage.beforeWrite = name => { if (name === key) throw new Error('quota'); };
  quiet(await session.commit(cmd(31)), 'failed');
  const page = db.writes.at(-2);
  assert.match(page, /\.arc9\.arc-fixture\.0\./);
  assert.equal(db.raw, before);
  assert.equal(session.state.revision, 31);
  delete db.storage.beforeWrite;
  const bytes = db.values.get(page);
  db.values.set(page, 'conflict');
  quiet(await session.commit(cmd(31)), 'failed');
  assert.equal(db.values.get(page), 'conflict');
  db.values.set(page, bytes);
  const saved = await session.commit(cmd(31));
  assert.equal(saved.status, 'saved');
  assert.deepEqual(saved.facts, [{ kind: 'turn', revision: 32 }]);
  assert.equal(saved.receipts.length, 1);
  assert.deepEqual(db.writes.slice(-3), [page, key, key]);
});

test('quota on sealing, changed references and read errors cannot publish', async () => {
  const { db, session, reopen } = await live(31);
  db.storage.beforeWrite = () => { throw new Error('quota'); };
  quiet(await session.commit(cmd(31)), 'failed');
  assert.equal(rootOf(db.raw).revision, 31);
  delete db.storage.beforeWrite;
  assert.equal((await session.commit(cmd(31))).status, 'saved');
  const page = db.writes.at(-2), bytes = db.values.get(page);
  db.storage.beforeTurn = () => db.values.delete(page);
  quiet(await session.commit(cmd(32)), 'stale');
  delete db.storage.beforeTurn;
  db.values.set(page, bytes);
  quiet(await session.commit(cmd(32)), 'stale');
  const other = await reopen();
  const get = db.storage.getItem;
  db.storage.getItem = name => { if (name === page) throw new Error('blocked'); return get(name); };
  quiet(await other.commit(cmd(32)), 'failed');
  assert.equal(other.unavailable, true);
  db.storage.getItem = get;
  assert.equal(rootOf(db.raw).revision, 32);
});

test('concurrent writers and duplicate submissions publish exactly one action', async () => {
  const { session, reopen, db } = await live();
  const other = await reopen();
  const [winner, loser, duplicate] = await Promise.all([session.commit(cmd(0)), other.commit(cmd(0)), session.commit(cmd(0))]);
  assert.equal(winner.status, 'saved');
  quiet(loser, 'stale');
  quiet(duplicate, 'stale');
  assert.equal(rootOf(db.raw).revision, 1);
  assert.deepEqual(db.writes, [key, key]);
});

test('generation defeats ABA and invalidation cancels a staged command inside the turn', async () => {
  const { db, store, session, reopen } = await live();
  const raw = db.raw, generation = session.generation, other = await reopen();
  assert.equal((await other.commit(cmd(0))).status, 'saved');
  // Reconcile A again through the coordinator. Both the live bytes and metadata
  // digest now match the old reader, leaving generation as the only difference.
  db.values.set(key, raw);
  const fresh = await store.open({ raw, generation: other.generation });
  assert.equal(fresh.generation, generation + 2);
  const rejected = await store.open({ raw, generation });
  assert.equal(rejected.rejected, true);
  quiet(await rejected.commit(cmd(0)), 'stale');
  quiet(await session.commit(cmd(0)), 'stale');
  db.storage.beforeTurn = store.invalidate;
  quiet(await fresh.commit(cmd(0)), 'stale');
  assert.equal(db.raw, raw);
});

test('legacy discovery is read-only, recovery requires explicit replacement with a fresh identity', async () => {
  const { store, db, session } = await live();
  assert.equal(store.inspect(null).kind, 'empty');
  const legacy = start();
  const raw = towerEnvelopeFor(serializeTraveler(legacy));
  assert.deepEqual(store.inspect(raw).state, legacy);
  assert.equal(store.inspect(raw).kind, 'legacy');
  assert.deepEqual(db.writes, [key]);
  const damaged = towerEnvelopeFor(JSON.stringify({ ...rootOf(db.raw), rules: 'unknown' }));
  db.values.set(key, damaged);
  const repair = await store.open({ raw: damaged, generation: session.generation });
  quiet(await repair.commit(cmd(0)), 'recovery');
  quiet(await repair.start(init, { replace: false }), 'recovery');
  quiet(await repair.start(init, { replace: true }), 'failed');
  assert.equal((await repair.start({ ...init, campaignId: 'fresh' }, { replace: true })).status, 'saved');
  assert.equal(rootOf(db.raw).init.campaignId, 'fresh');
  quiet(await session.commit(cmd(0)), 'stale');
});

test('525 hot steps stay bounded while cold open replays all receipts', async () => {
  const { api, session, reopen, db } = await live();
  for (let i = 0; i < 525; i++) {
    const before = api.steps;
    assert.equal((await session.commit(cmd(i))).status, 'saved');
    assert.ok(api.steps - before >= 1 && api.steps - before <= 2);
  }
  assert.equal(rootOf(db.raw).count, 16);
  const before = api.steps;
  const restored = await reopen();
  assert.equal(api.steps - before, 525);
  assert.deepEqual(restored.state, session.state);
});

test('unavailable coordinator or unreadable root cannot admit even a replacement', async () => {
  const db = memorySlot();
  const unavailable = createArcStore(db.storage, engine(), { exclusive: async () => { throw new Error('blocked'); } });
  const noTurn = await unavailable.open({ raw: null, generation: null });
  assert.equal(noTurn.unavailable, true);
  quiet(await noTurn.start(init, { replace: true }), 'failed');
  db.storage.getItem = () => { throw new Error('unreadable'); };
  const unreadable = await createArcStore(db.storage, engine(), db).open({ raw: null, generation: null });
  assert.equal(unreadable.unavailable, true);
  quiet(await unreadable.start(init, { replace: true }), 'failed');
  assert.deepEqual(db.writes, []);
});

test('a lost coordinator completion never publishes facts or retries a durable root', async () => {
  const db = memorySlot();
  let abort = false;
  const store = createArcStore(db.storage, engine(), { exclusive: operation => db.exclusive((meta, put) => {
    const value = operation(meta, put);
    if (abort) throw new Error('lost completion');
    return value;
  }) });
  const session = await store.open({ raw: null, generation: null });
  assert.equal((await session.start(init, { replace: false })).status, 'saved');
  abort = true;
  quiet(await session.commit(cmd(0)), 'stale');
  assert.equal(session.state.revision, 0);
  assert.equal(store.inspect(db.raw).state.revision, 1);
  quiet(await session.commit(cmd(0)), 'stale');
  assert.deepEqual(db.writes, [key, key]);
});
