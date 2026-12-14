import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as arc from '../../src/engine/arc-run.js';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { withArcMemory } from '../../src/ui/arc-memory.js';
import { createArcStore } from '../../src/ui/arc-store-core.js';
import { towerEnvelopeFor } from '../../src/ui/story-envelope.js';
import { openKeyedCoordinatedSlot } from '../../src/ui/storage.js';
import { createSandboxRun, dispatchCustom } from '../../src/engine/custom-run.js';
import { deserializeCustom, serializeCustom } from '../../src/engine/custom-serialize.js';
import { openCoordinatedCustomSlot } from '../../src/ui/custom-storage.js';
import { tavernRules, createTavernRules } from '../../src/engine/tavern.js';
import { TAVERN_TABLES, ARCHIVED_TAVERN_TABLES } from '../../src/worlds/tavern-tables.js';
import { tavernCodec } from '../../src/ui/tavern-storage.js';
import { E5_BYTE_FIXTURES, FIXTURES_INDEX_SHA256, fixtureBytes, fixtureUtf8,
  customEnvelope, dualStorage } from '../fixtures/e5-bytes.js';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = name => JSON.parse(fixtureUtf8(name));
const keyed = E5_BYTE_FIXTURES.filter(f => f.key);

test('49/49 locked files and signed index, including physical reference keys', () => {
  const manifest = E5_BYTE_FIXTURES.map(({ base64, ...row }) => row);
  assert.equal(sha(JSON.stringify(manifest, null, 2) + '\n'), FIXTURES_INDEX_SHA256);
  assert.equal(new Set(manifest.map(f => f.name)).size, 49);
  for (const [kind, count] of [['observed', 25], ['proposed', 24]]) {
    assert.equal(manifest.filter(f => f.kind === kind).length, count);
  }
  for (const entry of E5_BYTE_FIXTURES) {
    const bytes = fixtureBytes(entry.name);
    assert.equal(bytes.length, entry.bytes);
    assert.equal(sha(bytes), entry.sha256);
    assert.equal(bytes.toString('base64'), entry.base64);
    assert.deepEqual(Buffer.from(fixtureUtf8(entry.name)), bytes);
  }
});

const api = withArcMemory(arc);
const storyTab = db => createArcStore(db.storage, api, db).open(db.admission);
const raw = label => fixtureUtf8(label + '.raw');
const root = label => JSON.parse(JSON.parse(raw(label)).snapshot);
const recall = root('arc9-returned').tail[0].command;
const embark = root('arc10-bridge').tail[0].command;
const base = keyed.find(f => f.name === 'arc9-base.snapshot');
const modern = { rules: 'arc/2', startCup: 'kiln-cup-duel/2' };

// Independent canonical receipt encoding, including nested objects in arrays.
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}

async function replayStory(start, entries, checkpoints) {
  const db = dualStorage('worlds'), tab = await storyTab(db);
  const journal = makeArcJournal(api);
  const { init, rules, startCup } = root(start);
  const options = rules === 'arc/2' ? { rules, startCup } : undefined;
  let live = journal.begin(init, options);
  let direct = arc.createArc(init, options);
  const started = await tab.start(init, { ...options, replace: false });
  assert.equal(started.status, 'saved');
  assert.deepEqual(started.state, direct);

  async function check(label) {
    const expected = raw(label);
    const key = label.startsWith('arc9') ? db.v1 : db.v2;
    assert.equal(live.snapshot, JSON.parse(expected).snapshot, label);
    assert.equal(tab.raw, expected, label);
    assert.equal(db.values.get(key), expected, label);
    assert.equal(db.writes.at(-1), key);
    const restored = journal.restore(JSON.parse(expected).snapshot, db.storage.getItem);
    assert.deepEqual(restored.state, direct);
    const count = db.writes.length;
    const cold = await storyTab(db);
    assert.deepEqual(cold.state, direct);
    assert.deepEqual(arc.arcPublic(cold.state), arc.arcPublic(direct));
    assert.equal(db.writes.length, count);
  }
  await check(start);
  for (const { command, receiptDigest } of entries) {
    const { revision, campaignId, ...intent } = command;
    const quote = arc.quoteArc(direct, intent);
    assert.equal(quote.allowed, true, quote.reasonKey);
    assert.deepEqual(quote.command, command);
    const result = arc.stepArc(direct, quote.command);
    direct = result.state;
    const receipts = canonical(result.receipts);
    assert.equal(sha(receipts), receiptDigest, 'receipts after revision ' + revision);
    live = journal.append(live.verified, command);
    const offset = db.writes.length;
    const saved = await tab.commit(command);
    assert.equal(saved.status, 'saved');
    for (const next of [live, saved]) {
      assert.deepEqual(next.state, direct);
      assert.deepEqual(next.receipts, result.receipts);
    }
    const key = direct.schema === 'worlds/9' ? db.v1 : db.v2;
    assert.deepEqual(db.writes.slice(offset), [...live.pages.map(p => p.key), key]);
    for (const { key, bytes } of live.pages) {
      const locked = keyed.find(f => f.key === key);
      assert.ok(locked, key);
      assert.equal(bytes, fixtureUtf8(locked.name));
      assert.equal(db.values.get(key), bytes);
    }
    const label = checkpoints[direct.revision];
    if (label) await check(label);
    if (label === 'arc10-done') {
      assert.equal(receipts, fixtureUtf8('arc10-done.receipts'));
      assert.equal(direct.meta.toleranceXP, 2);
    }
  }
  return db;
}

for (const version of [9, 10]) test('worlds/' + version + ' quick through sealed page and claim', async () => {
  const prefix = 'arc' + version + '-';
  const page = keyed.find(f => f.name.startsWith(prefix) && f.name.endsWith('.page'));
  const labels = version === 9 ? ['doors', 'event', 'open', 'mid', 'claim', 'done']
    : ['r32', 'event', 'open', 'locked', 'claim', 'done'];
  const checkpoints = Object.fromEntries(labels.map(l => [root(prefix + l).revision, prefix + l]));
  const db = await replayStory(prefix + 'quick', [...json(page.name).entries, ...root(prefix + 'done').tail], checkpoints);
  const key = version === 9 ? db.v1 : db.v2;
  assert.equal(db.values.has(version === 9 ? db.v2 : db.v1), false);
  assert.deepEqual(db.writes.slice(32, 34), [page.key, key]);
  assert.equal(db.values.get(page.key), fixtureUtf8(page.name));
});

test('Story classic, camp and bridge preserve the signed legacy base before v2 publication', async () => {
  for (const label of ['arc10-classic', 'arc10-camp']) {
    const db = await replayStory(label, [], {});
    assert.deepEqual(db.writes, [db.v2]);
  }
  const db = await replayStory('arc9-quick', [...root('arc9-returned').tail, ...root('arc10-bridge').tail],
    { 1: 'arc9-returned', 2: 'arc10-bridge' });
  assert.deepEqual(db.writes, [db.v1, db.v1, base.key, db.v2]);
  assert.equal(db.values.get(db.v1), raw('arc9-returned'));
  assert.equal(db.values.get(base.key), fixtureUtf8(base.name));
});

const customTab = db => openCoordinatedCustomSlot(db.storage, db.exclusiveDual, undefined, { nonce: '0-1-2-3' });
const replaceCustom = (tab, state) => tab.commit(state, undefined, undefined, { replace: true });
const custom = label => deserializeCustom(fixtureUtf8('custom' + label + '.snapshot'), { cache: false });

for (const { name } of E5_BYTE_FIXTURES.filter(f => f.name.startsWith('custom'))) {
  test(name + ' reducer, cold replay, warm identity and coordinated snapshot', async () => {
    const snapshot = fixtureUtf8(name);
    const { revision, commands, ...config } = JSON.parse(snapshot);
    const cold = deserializeCustom(snapshot, { cache: false });
    assert.equal(serializeCustom(cold), snapshot);
    assert.strictEqual(deserializeCustom(snapshot), cold);
    assert.notStrictEqual(deserializeCustom(snapshot, { cache: false }), cold);
    const other = snapshot.replace('"runId":"custom"', '"runId":"other"');
    const switched = deserializeCustom(other);
    assert.equal(switched.runId, 'other');
    assert.equal(serializeCustom(switched), other);
    assert.strictEqual(deserializeCustom(snapshot), cold);

    const db = dualStorage('custom'), tab = await customTab(db);
    const legacy = ['custom/3', 'custom/4'].includes(config.schema);
    const key = legacy ? db.v1 : db.v2;
    let state = createSandboxRun(config, { instantPlaytest: true });
    const initialGold = state.gold;
    assert.equal(await tab.commit(state), 'saved');
    for (const command of commands) {
      state = dispatchCustom(state, command);
      assert.equal(await tab.commit(state), 'saved');
    }
    assert.deepEqual(state, cold);
    assert.equal(serializeCustom(state), snapshot);
    assert.deepEqual(db.writes, Array(revision + 1).fill(key));
    assert.deepEqual(db.values, new Map([[key, customEnvelope(snapshot)]]));
    const restored = await customTab(db);
    assert.deepEqual(restored.run.state, state);
    assert.equal(restored.raw, customEnvelope(snapshot));
    assert.equal(db.writes.length, revision + 1);
    if (name.endsWith('-done.snapshot')) {
      const r = state.minigameReceipt;
      assert.deepEqual([r.playerTipsy, r.keeperTipsy], legacy ? [1, 3] : [6, 15]);
      assert.deepEqual([r.gold, state.gold - initialGold], [12, 12]);
      if (!legacy) assert.deepEqual([r.xpStart, r.xpGain, r.xpEnd], [0, 0, 0]);
      assert.throws(() => dispatchCustom(state, ['mg-claim', 'gold']));
    }
  });
}

test('same runId and revision never share a cache entry across versions, jobs or cup identities', () => {
  const snapshots = E5_BYTE_FIXTURES.filter(f => f.name.endsWith('-open.snapshot')).map(f => fixtureUtf8(f.name));
  assert.equal(snapshots.length, 6);
  const states = snapshots.map(snapshot => deserializeCustom(snapshot));
  assert.equal(new Set(states).size, 6);
  snapshots.forEach((snapshot, i) => {
    assert.strictEqual(deserializeCustom(snapshot), states[i]);
    assert.deepEqual(states[i], deserializeCustom(snapshot, { cache: false }));
  });
});

function replayTavern(label) {
  const bytes = fixtureUtf8(label + '.json');
  const original = JSON.parse(bytes);
  const { commands, xpStart, ...opening } = original.active ?? original.last;
  const classic = label === 'tavern-classic-active';
  const rules = classic ? createTavernRules([TAVERN_TABLES[0], ARCHIVED_TAVERN_TABLES[0]]) : tavernRules;
  let state = rules.open(null, { ...opening, commands: [] });
  const project = s => tavernRules.replay(s.active ?? s.last);
  const temperature = s => {
    const { scene, receipt } = project(s);
    return (scene?.view ?? receipt).temperature;
  };
  const temps = [temperature(state)];
  for (const command of commands) {
    const before = JSON.stringify(state);
    const next = tavernRules.advance(state, command);
    assert.equal(JSON.stringify(state), before);
    state = next;
    temps.push(temperature(state));
  }
  assert.equal(JSON.stringify(state), bytes);
  const envelope = JSON.stringify({ revision: 'a'.repeat(32), snapshot: bytes });
  const decoded = tavernCodec.decode(envelope).run.state;
  assert.deepEqual(project(decoded), project(original));
  assert.deepEqual(project(tavernRules.validate(original)), project(state));
  assert.equal(JSON.stringify(original), bytes);
  if (classic) {
    // The two-table writer above owns the historical bytes. Today's reader
    // supplies both dig records in memory and a non-enumerable unopened cup.
    assert.deepEqual(decoded.active, original.active);
    for (const [id, record] of Object.entries(original.ledger)) assert.deepEqual(decoded.ledger[id], record);
    for (const version of [1, 2]) assert.equal(decoded.ledger['dwarven-vein-dig/' + version].played, 0);
    assert.equal(Object.getOwnPropertyDescriptor(decoded.ledger, modern.startCup).enumerable, false);
    assert.deepEqual(project(decoded), rules.replay(original.active));
  } else {
    assert.equal(JSON.parse(tavernCodec.encode(decoded)).snapshot, bytes);
  }
  return { state, temps, ...project(decoded) };
}

test('Tavern forge heat and dig payout reproduce completed ledgers and receipts', () => {
  const forge = replayTavern('tavern-forge');
  assert.deepEqual(forge.temps, [0, 0, 3, 8, 14, 21, 21, 21]);
  assert.deepEqual([forge.receipt.outcome, forge.receipt.gold, forge.receipt.temperature], ['perfect', 9, 21]);
  const dig = replayTavern('tavern-dig');
  assert.deepEqual([dig.receipt.outcome, dig.receipt.gold], ['gold-vein', 22]);
});

test('Tavern seed 499 awards XP and gold exactly once on claim', () => {
  const pending = replayTavern('tavern-pending').state;
  const { state, receipt: r } = replayTavern('tavern-done');
  assert.equal(pending.active.seed, 499);
  assert.equal(pending.ledger[pending.active.gameId].toleranceXP, 0);
  const claim = ['mg-claim', 'gold'];
  assert.deepEqual(tavernRules.advance(pending, claim), state);
  assert.deepEqual([r.outcome, r.playerTipsy, r.keeperTipsy, r.gold, r.xpStart, r.xpGain, r.xpEnd],
    ['win', 8, 22, 18, 0, 8, 8]);
  assert.equal(state.ledger[r.gameId].toleranceXP, 8);
  assert.throws(() => tavernRules.advance(state, claim));
  assert.equal(JSON.stringify(pending), fixtureUtf8('tavern-pending.json'));
  assert.equal(JSON.stringify(state), fixtureUtf8('tavern-done.json'));
});

test('Tavern legacy active stays intact and 220/226 share only the pre-reveal view', () => {
  const classic = replayTavern('tavern-classic-active').state;
  assert.equal(classic.active.gameId, 'kiln-cup-duel/1');
  assert.equal(tavernRules.validate(classic).ledger[modern.startCup].toleranceXP, 0);
  assert.equal(JSON.stringify(classic), fixtureUtf8('tavern-classic-active.json'));
  const pair = [220, 226].map(seed => replayTavern('pair-' + seed));
  assert.deepEqual(pair[0].scene.view, pair[1].scene.view);
  const faces = pair.map(({ state }) => {
    const next = tavernRules.advance(state, ['mg-cup-take', '0']);
    return tavernRules.replay(next.active).scene.view.last.faces;
  });
  assert.notDeepEqual(...faces);
});

// The retained tab has only a single-key admission, just like the older build.
// Its legal next command competes with the new tab's first v2 publication.
function retainedTab(db, codec) {
  return openKeyedCoordinatedSlot(db.storage, db.exclusiveLegacy, db.v1, codec);
}

const storyCutover = {
  label: 'worlds/9 to 10', host: 'worlds',
  before: raw('arc9-returned'), after: raw('arc10-bridge'),
  refs: [[base.key, fixtureUtf8(base.name)]],
  open: storyTab,
  async cutover(tab) {
    const result = await tab.commit(embark);
    if (result.status === 'stale') assert.deepEqual(result, { status: 'stale', state: null, receipts: [], facts: [] });
    return result.status;
  },
  async retained(db) {
    const journal = makeArcJournal(api);
    const slot = await retainedTab(db, {
      decode: bytes => ({ run: journal.restore(JSON.parse(bytes).snapshot, db.storage.getItem) }),
      encode: next => towerEnvelopeFor(next.snapshot),
    });
    const { cupGameId, ...legacy } = embark;
    const next = journal.append(slot.run.verified, legacy);
    assert.equal(next.state.schema, 'worlds/9');
    return () => slot.commit(next);
  },
  async advance(tab) {
    assert.equal(tab.state.schema, 'worlds/10');
    assert.equal((await tab.commit({ ...recall, revision: 2 })).status, 'saved');
    assert.equal(tab.state.revision, 3);
  },
};

function customCutover(version) {
  const next = version + 2;
  return {
    label: 'custom/' + version + ' to ' + next, host: 'custom',
    before: customEnvelope(fixtureUtf8('custom' + version + '-open.snapshot')),
    after: customEnvelope(fixtureUtf8('custom' + next + '-new-open.snapshot')),
    refs: [],
    open: customTab,
    cutover: tab => replaceCustom(tab, custom(next + '-new-open')),
    async retained(db) {
      const slot = await retainedTab(db, {
        decode: bytes => ({ run: { state: deserializeCustom(JSON.parse(bytes).snapshot) } }),
        encode: state => customEnvelope(serializeCustom(state)),
      });
      const successor = dispatchCustom(slot.run.state, ['mg-drink', 'keeper']);
      assert.equal(serializeCustom(successor), fixtureUtf8('custom' + version + '-mid.snapshot'));
      return () => slot.commit(successor);
    },
    async advance(tab) {
      assert.equal(await tab.commit(dispatchCustom(tab.run.state, ['mg-cup-lock'])), 'saved');
      assert.equal(tab.raw, customEnvelope(fixtureUtf8('custom' + next + '-new-r1.snapshot')));
    },
  };
}

for (const scenario of [storyCutover, customCutover(3), customCutover(4)]) {
  const { label, host, before, after, refs, open, cutover, retained, advance } = scenario;
  const setup = () => {
    const db = dualStorage(host);
    db.values.set(db.v1, before);
    return db;
  };
  const published = db => {
    assert.deepEqual(db.writes, [...refs.map(([key]) => key), db.v2]);
    assert.deepEqual(db.values, new Map([[db.v1, before], ...refs, [db.v2, after]]));
  };

  for (const first of ['v1', 'v2']) test(label + ' first cutover race, ' + first + ' wins', async () => {
    const db = setup(), tab = await open(db);
    const legacy = await retained(db);
    const { generation, digest } = db.metas.v1;
    const race = [legacy, () => cutover(tab)];
    if (first === 'v2') race.reverse();
    assert.deepEqual(await Promise.all(race.map(write => write())), ['saved', 'stale']);
    assert.equal(db.metas.v1.generation, generation + 1);
    if (first === 'v1') {
      assert.deepEqual(db.writes, [db.v1]);
      assert.notEqual(db.values.get(db.v1), before);
      assert.equal(db.values.has(db.v2), false);
      assert.equal((await open(db)).activeKey, 'v1');
      return;
    }
    published(db);
    assert.equal(db.metas.v1.digest, digest);
    const independent = await retained(db);
    assert.equal(await independent(), 'saved');
    const changed = db.values.get(db.v1);
    assert.notEqual(changed, before);
    assert.equal(db.values.get(db.v2), after);
    for (const [key, bytes] of refs) assert.equal(db.values.get(key), bytes);
    const restored = await open(db);
    assert.equal(restored.activeKey, 'v2');
    assert.equal(restored.raw, after);
    await advance(restored);
    assert.equal(db.values.get(db.v1), changed);
    assert.equal((await open(db)).raw, restored.raw);
  });

  test(label + ' IDB abort after setItem silences success and fences retry until reload', async () => {
    const db = setup(), tab = await open(db);
    const initial = structuredClone(db.metas);
    db.abortNext();
    assert.equal(await cutover(tab), 'stale');
    published(db);
    assert.deepEqual(db.metas, initial);
    assert.equal(await cutover(tab), 'stale');
    published(db);
    const restored = await open(db);
    assert.equal(restored.raw, after);
    assert.equal(db.metas.v2.generation, initial.v2.generation + 1);
    published(db);
    await advance(restored);
  });
}

async function protectedRoots(scenario, future, unknown, replace) {
  const { host, open, before } = scenario;
  for (const [slot, inputs] of [['v1', [future]], ['v2', ['', '{', '{}', future, unknown, before]]]) {
    for (const bytes of inputs) {
      const db = dualStorage(host);
      db.values.set(db.v1, before);
      db.values.set(db[slot], bytes);
      const original = new Map(db.values);
      const tab = await open(db);
      assert.equal(tab.blockReplace, true);
      assert.equal(await replace(tab), 'recovery');
      assert.deepEqual(db.values, original);
      assert.deepEqual(db.writes, []);
    }
  }
}

test('Story protects corrupt v2, unknown rules and worlds/11 against confirmed replacement', async () => {
  const snapshot = JSON.parse(raw('arc10-quick')).snapshot;
  await protectedRoots(storyCutover,
    towerEnvelopeFor(snapshot.replace('worlds/10', 'worlds/11')),
    towerEnvelopeFor(snapshot.replace('arc/2', 'arc/99')),
    async tab => {
      assert.equal(tab.state, null);
      const init = { ...root('arc10-quick').init, campaignId: 'fresh' };
      return (await tab.start(init, { ...modern, replace: true })).status;
    });
});

test('Sandbox protects corrupt v2, unknown rules and custom/7 against confirmed replacement', async () => {
  const snapshot = fixtureUtf8('custom6-new-open.snapshot');
  await protectedRoots(customCutover(4),
    customEnvelope(snapshot.replace('custom/6', 'custom/7')),
    customEnvelope(snapshot.replace('sandbox-job-mix/2', 'sandbox-job-mix/99')),
    tab => {
      assert.equal(tab.run.state, null);
      return replaceCustom(tab, custom('5-new-open'));
    });
});

test('Story cannot replace a bridge or sealed root with missing or altered references', async () => {
  const page = keyed.find(f => f.name === 'arc10-page0.page');
  for (const [label, ref] of [['arc10-bridge', base], ['arc10-r32', page]]) {
    for (const missing of [true, false]) {
      const db = dualStorage('worlds');
      db.values.set(db.v1, raw('arc9-returned'));
      db.values.set(db.v2, raw(label));
      if (!missing) db.values.set(ref.key, fixtureUtf8(ref.name) + ' ');
      const before = new Map(db.values);
      const tab = await storyTab(db);
      assert.equal(tab.blockReplace, true);
      const init = { ...root(label).init, campaignId: 'fresh' };
      assert.equal((await tab.start(init, { ...modern, replace: true })).status, 'recovery');
      assert.deepEqual(db.values, before);
      assert.deepEqual(db.writes, []);
    }
  }
});

test('two Story tabs claiming the same reward publish one locked result and one receipt sequence', async () => {
  const db = dualStorage('worlds');
  const page = keyed.find(f => f.name === 'arc10-page0.page');
  db.values.set(page.key, fixtureUtf8(page.name));
  db.values.set(db.v2, raw('arc10-claim'));
  const tabs = [await storyTab(db), await storyTab(db)];
  const claim = root('arc10-done').tail.at(-1).command;
  const [winner, loser] = await Promise.all(tabs.map(tab => tab.commit(claim)));
  assert.equal(winner.status, 'saved');
  assert.equal(canonical(winner.receipts), fixtureUtf8('arc10-done.receipts'));
  assert.deepEqual(loser, { status: 'stale', state: null, receipts: [], facts: [] });
  assert.equal(db.values.get(db.v2), raw('arc10-done'));
  assert.equal((await storyTab(db)).state.meta.toleranceXP, 2);
  assert.deepEqual(db.writes, [db.v2]);
});

test('two Sandbox tabs claiming gold publish exactly one locked done snapshot', async () => {
  for (const prefix of ['3-', '4-', '5-new-', '6-new-']) {
    const db = dualStorage('custom');
    const key = prefix.includes('new') ? db.v2 : db.v1;
    db.values.set(key, customEnvelope(fixtureUtf8('custom' + prefix + 'claim.snapshot')));
    const tabs = [await customTab(db), await customTab(db)];
    const results = await Promise.all(tabs.map(tab => tab.commit(dispatchCustom(tab.run.state, ['mg-claim', 'gold']))));
    assert.deepEqual(results, ['saved', 'stale']);
    assert.equal(db.values.get(key), customEnvelope(fixtureUtf8('custom' + prefix + 'done.snapshot')));
    assert.deepEqual(db.writes, [key]);
  }
});
