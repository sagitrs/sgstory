import test from 'node:test';
import assert from 'node:assert/strict';
import { makeArcJournal, inspectArcSnapshot, listArcRefs, baseKey, pageKey } from '../../src/engine/arc-journal.js';
import { sha256Hex } from '../../src/engine/hamlet-serialize.js';

const campaignId = 'arc-fixture';
const quick = { campaignId, initialJobId: 'warrior', seed: 0, start: 'quick',
  loadout: { activeKeepsake: null, principal: 0, relicIds: [], upgradedStarterIds: [], vaultCardIds: [] } };
const camp = { ...quick, start: 'camp' };
const game = 'kiln-cup-duel/2';
const options = { rules: 'arc/2', startCup: game };
const turn = revision => ({ campaignId, revision, type: 'END_TURN' });
const recall = revision => ({ campaignId, revision, confirmed: true, entityId: null, type: 'VERB', verbId: 'recall' });
const embark = revision => ({ campaignId, revision, confirmed: true, cupGameId: game, entityId: 'tower:21',
  selection: { routeKind: 'chronicle' }, type: 'VERB', verbId: 'embark' });
const baseHash = 'c64d56a36159f68e4ce8d237668fdb62de92c5fabca001ccbdbbd0c292f54629';
const prefix = 'sgstory.worlds.v1.arc10.arc-fixture.';
const change = (bytes, alter) => {
  const data = JSON.parse(bytes);
  alter(data);
  return JSON.stringify(data, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
};

// First recall and second loan from the locked arc-fixture run. Keep the test independent
// of the external designer directory and of the version-aware campaign engine.
const returned = [{ source: 'tower', kind: 'return', data: { kind: 'return', legId: 'leg-1',
  reason: 'emergency-recall', d: 0, rate: 0, principalReturned: 0, earnedReturned: 0, keptIds: [], lostIds: [],
  consumedIds: [], hpBeforeAid: 80, hpAfterAid: 80, firstKilnPay: 0, principalSpent: 0, earnedLost: 0,
  treasuryAfter: 99, revision: 1 } }];
const loan = [{ source: 'tower', kind: 'loan', data: { kind: 'loan', ownedLoans: {
  cardIds: [11, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => 'card-' + n), relicIds: [], keepsakeIds: [],
  linkedJamId: null }, principal: 0, treasuryAfter: 99, revision: 2, legId: 'leg-2' } }];

function engine() {
  const witnessed = new WeakSet();
  function issue(revision, v2, activeLeg) {
    const state = { campaignId, revision, actor: { activeLeg }, mode: 'arc',
      schema: v2 ? 'worlds/10' : 'worlds/9', rules: v2 ? 'arc/2' : 'arc/1' };
    witnessed.add(state);
    return state;
  }
  return {
    steps: 0,
    createArc(init, args) {
      assert.ok(Object.isFrozen(init.loadout));
      this.createdWith = args;
      return issue(0, !!args, init.start === 'quick' ? {} : null);
    },
    stepArc(before, cmd, record) {
      assert.ok(witnessed.has(before));
      assert.ok(Object.isFrozen(before.actor));
      this.steps++;
      record?.(cmd.type);
      const revision = before.revision + 1;
      const v2 = before.rules === 'arc/2' || !!cmd.cupGameId;
      const active = cmd.verbId === 'recall' ? null : cmd.verbId === 'embark' ? {} : before.actor.activeLeg;
      const receipts = cmd.verbId === 'recall' ? returned : cmd.verbId === 'embark' ? loan : [{ revision }];
      return { state: issue(revision, v2, active), receipts };
    },
  };
}

function run(init, opts) {
  const api = engine(), journal = makeArcJournal(api), refs = new Map();
  let live = journal.begin(init, opts);
  function step(command = turn, record) {
    live = journal.append(live.verified, command(live.state.revision), record);
    for (const { key, bytes } of live.pages) refs.set(key, bytes);
    return live;
  }
  return { api, journal, refs, step, get live() { return live; }, read: key => refs.get(key) ?? null };
}

test('quick and camp begin, append, cold resume and token ownership', () => {
  for (const startCup of [game, 'kiln-cup-duel/1', null]) {
    const r = run(startCup ? quick : camp, { ...options, startCup, replace: false });
    const root = inspectArcSnapshot(r.live.snapshot);
    assert.equal(root.startCup, startCup);
    assert.deepEqual(r.api.createdWith, { rules: 'arc/2', startCup });
    assert.equal(root.base, null);
    assert.deepEqual(r.live.pages, []);
    if (startCup === game) assert.equal(sha256Hex(r.live.snapshot),
      '4f19f592173a0843154520fb9558e23c30d5febdc3ae46796135f46d5105ebd3');
    const facts = [];
    const next = r.step(startCup ? turn : embark, fact => facts.push(fact));
    assert.deepEqual(facts, [startCup ? 'END_TURN' : 'VERB']);
    const other = makeArcJournal(engine());
    assert.throws(() => other.append(next.verified, turn(1)), /unverified/);
    const cold = other.restore(next.snapshot, r.read);
    assert.deepEqual(cold.state, next.state);
    assert.equal(other.append(cold.verified, turn(1)).state.revision, 2);
  }
});

test('exact locked base, bridge snapshot, original witness and immutable reference', () => {
  const r = run(quick);
  const base = r.step(recall);
  assert.equal(sha256Hex(base.snapshot), baseHash);
  const next = r.step(embark);
  assert.equal(sha256Hex(next.snapshot), 'ed2a8f01290b1eb04abe89367ba21575a5d5d0d532d3e97cd52d596866b881c1');
  assert.equal(baseKey(campaignId, baseHash), prefix + 'base.' + baseHash);
  assert.deepEqual(next.pages, [{ key: prefix + 'base.' + baseHash, bytes: base.snapshot }]);
  assert.deepEqual(r.journal.restore(next.snapshot, r.read).state, next.state);
  assert.equal(r.api.steps, 4);
});

test('suffix page boundaries count from the base and retain all legacy references', () => {
  for (const b of [null, 0, 1, 31, 64, 65]) {
    const r = b === null ? run(quick, options) : run(camp);
    for (let i = 0; i < b; i++) r.step();
    const base = b === null ? null : sha256Hex(r.live.snapshot);
    let prev = null;
    for (let n = 1; n <= 65; n++) {
      const next = r.step(n === 1 && base ? embark : turn);
      const root = inspectArcSnapshot(next.snapshot);
      assert.equal(root.base, base);
      assert.equal(root.count, Math.floor(n / 32));
      assert.equal(root.tail.length, n % 32);
      if (n % 32 === 0) {
        const [{ key, bytes }] = next.pages;
        const page = JSON.parse(bytes);
        assert.equal(page.schema, 'arc-page/2');
        assert.equal(page.base, base);
        assert.equal(page.prev, prev);
        assert.equal(page.entries.length, 32);
        assert.equal(page.entries[0].revision, (b ?? 0) + n - 31);
        prev = sha256Hex(bytes);
        assert.equal(key, prefix + page.index + '.' + prev);
        assert.equal(key, pageKey(campaignId, root.count - 1, prev));
      }
      assert.equal(root.head, prev);
    }
    const { snapshot, state } = r.live;
    assert.equal(r.api.steps, state.revision);
    assert.deepEqual(listArcRefs(snapshot, r.read), r.refs);
    assert.deepEqual(r.journal.restore(snapshot, r.read).state, state);
    assert.equal(r.api.steps, 2 * state.revision);
    for (const key of r.refs.keys()) {
      assert.throws(() => r.journal.restore(snapshot, k => k === key ? null : r.read(k)), /missing/);
    }
  }
});

test('invalid starts, unknown versions and forged state stamps fail closed', () => {
  const j = makeArcJournal(engine());
  for (const opts of [{ rules: 'arc/2' }, { ...options, startCup: null }, { ...options, startCup: 'unknown' },
    { ...options, rules: 'arc/3' }, { ...options, extra: true }]) assert.throws(() => j.begin(quick, opts));
  assert.throws(() => j.begin(camp, options));
  for (const edit of [i => i.extra = 1, i => i.seed = 'x'.repeat(129), i => i.loadout.principal = 201,
    i => i.loadout.relicIds = ['a', 'a'], i => i.loadout.extra = 'x']) {
    const init = structuredClone(quick);
    edit(init);
    assert.throws(() => j.begin(init, options));
  }
  const { snapshot } = j.begin(quick, options);
  for (const edit of [r => r.rules = 'arc/1', r => r.schema = 'worlds/11', r => r.state = {},
    r => r.head = baseHash, r => r.revision = 0x100000000, r => r.startCup = null]) {
    assert.throws(() => j.restore(change(snapshot, edit)));
  }
  const api = engine();
  const wrong = makeArcJournal(api);
  const live = wrong.begin(quick, options);
  api.stepArc = s => ({ state: { ...s, revision: 1, rules: 'arc/1' }, receipts: [] });
  assert.throws(() => wrong.append(live.verified, turn(0)), /version/);
  api.createArc = () => ({ campaignId, revision: 0, schema: 'worlds/9', rules: 'arc/2' });
  assert.throws(() => wrong.restore(snapshot), /version/);
});

test('only explicit confirmed main departures can bridge, and legacy replay never upgrades', () => {
  const r = run(quick);
  assert.throws(() => r.step(embark));
  const base = r.step(recall);
  for (const patch of [{ confirmed: false }, { cupGameId: 'unknown' }, { entityId: 'tower:24' },
    { selection: { routeKind: 'commission' } }, { verbId: 'recall' }, { extra: true }]) {
    assert.throws(() => r.step(i => ({ ...embark(i), ...patch })));
  }
  const { cupGameId, ...legacy } = embark(1);
  const old = r.step(() => legacy);
  assert.equal(inspectArcSnapshot(old.snapshot).schema, 'worlds/9');
  const forged = change(old.snapshot, root => root.tail[1].command = embark(1));
  assert.throws(() => r.journal.restore(forged), /unexpected cup/);
  const v2 = run(camp, { ...options, startCup: null });
  assert.throws(() => v2.step(() => ({ ...legacy, revision: 0 })));
  assert.throws(() => v2.step(i => ({ ...turn(i), cupGameId })));
  assert.equal(r.journal.append(base.verified, embark(1)).state.schema, 'worlds/10');
});

test('F21–23 main departures select a cup while peaceful visits and later acts retain their writer', () => {
  for (const entityId of ['tower:21', 'tower:22', 'tower:23', 'tower:24']) {
    const api = engine();
    const create = api.createArc;
    api.createArc = function (...args) {
      const state = create.apply(this, args);
      state.meta = { nextDepth: entityId };
      return state;
    };
    const journal = makeArcJournal(api);
    const old = journal.begin(camp, { replace: false });
    assert.equal(api.createdWith, undefined);
    const cmd = { ...embark(0), entityId, cupGameId: 'kiln-cup-duel/1' };
    if (entityId !== 'tower:24') {
      const next = journal.append(old.verified, cmd);
      assert.equal(journal.restore(next.snapshot, () => old.snapshot).state.schema, 'worlds/10');
    } else {
      assert.throws(() => journal.append(old.verified, cmd));
      delete cmd.cupGameId;
      assert.equal(journal.append(old.verified, cmd).state.schema, 'worlds/9');
      const modern = journal.begin(camp, { ...options, startCup: null });
      assert.throws(() => journal.append(modern.verified, embark(0)));
      assert.equal(journal.append(modern.verified, { ...cmd, entityId: 'tower:21' }).state.schema, 'worlds/10');
    }
  }
});

test('bridge rejects empty or false first step, changed base, chained roots and active prefixes', () => {
  const r = run(quick);
  const base = r.step(recall);
  const { snapshot } = r.step(embark);
  for (const edit of [root => { root.tail = []; root.revision--; }, root => root.tail[0].command = turn(1),
    root => delete root.tail[0].command.cupGameId, root => root.init.seed++, root => root.startCup = game,
    root => root.base = '0'.repeat(64), root => root.tail[0].receiptDigest = baseHash]) {
    assert.throws(() => r.journal.restore(change(snapshot, edit), r.read));
  }
  const active = run(quick).step().snapshot;
  const chained = run(quick, options).step().snapshot;
  for (const bytes of [active, chained, base.snapshot + ' ', change(base.snapshot, p => p.tail[0].receiptDigest = baseHash)]) {
    const changed = change(snapshot, root => root.base = sha256Hex(bytes));
    assert.throws(() => r.journal.restore(changed, () => bytes));
  }
});

test('page digest, canonical bytes, contiguous stamps, base, index and predecessor are checked', () => {
  const r = run(quick, options);
  for (let n = 0; n < 64; n++) r.step();
  const { snapshot, pages: [{ bytes }] } = r.live;
  assert.throws(() => r.journal.restore(snapshot, () => bytes + ' '), /digest/);
  for (const edit of [p => p.index--, p => p.prev = null, p => p.entries.pop(), p => p.base = baseHash,
    p => p.entries[0].command.revision++, p => p.entries[2].revision++, p => p.schema = 'arc-page/1',
    p => p.campaignId = 'other', p => p.extra = 1, p => p.entries[1].receiptDigest = baseHash, null]) {
    const bad = edit ? change(bytes, edit) : ' ' + bytes;
    const root = change(snapshot, s => s.head = sha256Hex(bad));
    assert.throws(() => r.journal.restore(root, key => key.endsWith(sha256Hex(bad)) ? bad : r.read(key)));
  }
  const huge = change(snapshot, s => { s.count = 134217727; s.revision = 4294967264; });
  let reads = 0;
  assert.throws(() => r.journal.restore(huge, () => { reads++; return null; }), /missing/);
  assert.equal(reads, 1);
});

test('plain inputs, canonical JSON and byte limits apply before issuing a boundary', () => {
  const r = run(quick, options);
  let called = false;
  const accessor = { get bad() { called = true; return 1; } };
  for (const bad of [accessor, Object.create(null), Object.defineProperty({}, 'hidden', { value: 1 }),
    Array(1), new Date(), { [Symbol()]: true }]) assert.throws(() => r.step(i => ({ ...turn(i), bad })));
  assert.equal(called, false);
  for (const text of ['汉'.repeat(2700), 'a'.repeat(8193)]) assert.throws(() => r.step(i => ({ ...turn(i), text })), /oversized/);
  for (let i = 0; i < 32; i++) r.step();
  const { snapshot } = r.live;
  for (const bytes of [' ' + snapshot, snapshot + '\n', '\ufeff' + snapshot, '汉'.repeat(350000), 'a'.repeat(1048577)]) {
    assert.throws(() => r.journal.restore(bytes, r.read));
  }
  assert.throws(() => r.journal.restore(snapshot, () => '汉'.repeat(94000)), /oversized/);
  const old = run(camp);
  assert.throws(() => r.journal.restore(old.step(embark).snapshot, () => '汉'.repeat(350000)), /oversized/);
});
