import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { readFileSync } from 'node:fs';
import { serializeTower } from '../../src/engine/tower-serialize.js';
import { serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { arc } from '../../src/ui/arc-link.js';
import { createArcStore } from '../../src/ui/arc-store-core.js';
import * as sync from '../../src/ui/arc-storage.js';
import * as tower from '../../src/ui/tower-storage.js';
import { arcPageKey, HAMLET_SNAPSHOT_LIMIT, peekStoryEnvelope, sha256Hex, towerEnvelopeFor,
  WORLDS_SAVE_KEY as key } from '../../src/ui/story-envelope.js';
import { createStoryLoader, loadStory, prepareStory } from '../../src/ui/story-lazy.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';
import { start as startTower } from '../fixtures/tower-policy.js';
import { memorySlot, start } from '../fixtures/traveler-policy.js';

const { init } = campaignCase('quick');
const fixture = path => readFileSync(new URL('../fixtures/' + path, import.meta.url), 'utf8').trimEnd();
const legacyRoot = () => towerEnvelopeFor(serializeTraveler(start()));
const empty = { raw: null, generation: null };
const begin = session => session.start(init, { replace: false });
const endTurn = state => arc.api.quoteArc(state, { type: 'END_TURN' }).command;

test('hints grant no authority, only null is empty, and exports preserve exact storage bindings', async () => {
  assert.equal(tower.WORLDS_SAVE_KEY, key);
  assert.equal(tower.towerEnvelopeFor, towerEnvelopeFor);
  assert.equal(tower.arcPageKey, arcPageKey);
  assert.equal(sync.arcPageKey, arcPageKey);
  assert.equal(tower.sha256Hex, sha256Hex);
  assert.equal(tower.HAMLET_SNAPSHOT_LIMIT, HAMLET_SNAPSHOT_LIMIT);
  assert.equal(arc.createArcStore, createArcStore);
  assert.equal(peekStoryEnvelope(null), 'empty');
  for (const raw of [undefined, '', 'null', '{}', '{', false, 0, towerEnvelopeFor('{"schema":"worlds/10"}')]) {
    assert.equal(peekStoryEnvelope(raw), 'unknown');
  }
  const db = memorySlot(), store = createArcStore(db.storage, arc.api, db);
  assert.deepEqual(store.inspect(null), { kind: 'empty', state: null, refs: new Map() });
  const unavailable = () => { throw new Error('offline'); };
  const loader = createStoryLoader({ legacy: unavailable });
  assert.deepEqual(await loader.prepare(null), { hint: 'empty' });
  await assert.rejects(loader.prepare(undefined), /unreadable/);
  const raw = JSON.stringify({ revision: 'bad', snapshot: '{"schema":"worlds/9"}' });
  assert.deepEqual(await loader.prepare(raw), { hint: 'arc' });
  assert.equal(store.inspect(raw).kind, 'recovery');
  await assert.rejects(loader.prepare('bad'), /offline/);
  assert.deepEqual(db.writes, []);
});

test('registry shares pending loads, retries failures and accepts only literal, finite edges', async () => {
  const source = readFileSync(new URL('../../src/ui/story-lazy.js', import.meta.url), 'utf8');
  const edges = [...source.matchAll(/\bimport\s*\(\s*(['"])(\.\/[\w-]+\.js)\1\s*\)/g)];
  assert.equal(edges.length, source.match(/\bimport\s*\(/g).length);
  assert.ok(edges.some(match => match[2] === './traveler-storage.js'));
  for (const name of ['quick', 'arc', 'legacy', 'returns', 'table', 'laterPresentation']) {
    const request = loadStory(name);
    assert.equal(request, loadStory(name));
    assert.ok(await request);
  }
  for (const bad of ['constructor', '__proto__', './arc-link.js']) await assert.rejects(loadStory(bad), /unknown/);
  let calls = 0;
  const { load } = createStoryLoader({ legacy() {
    if (++calls === 1) throw new Error('offline');
    return loadStory('legacy');
  } });
  const failed = load('legacy');
  assert.equal(load('legacy'), failed);
  await assert.rejects(failed, /offline/);
  assert.equal(await load('legacy'), await loadStory('legacy'));
  assert.equal(calls, 2);
});

test('Arc static graph bypasses the synchronous facade and legacy slot readers', () => {
  const seen = new Set();
  function visit(url) {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    assert.doesNotMatch(url.pathname, /\/(?:arc-storage|traveler-storage|tower-storage|hamlet-storage|worlds-storage|traveler-serialize|tower-serialize)\.js$/);
    const source = readFileSync(url, 'utf8');
    for (const [, path] of source.matchAll(/(?:from|import)\s*['"](\.[^'"]+)['"]/g)) visit(new URL(path, url));
  }
  visit(new URL('../../src/ui/arc-link.js', import.meta.url));
  assert.ok([...seen].some(path => path.endsWith('/arc-store-core.js')));
});

test('v1–8 use the pinned decoder on demand and preserve exact root and page bytes', async () => {
  const bundle = JSON.parse(fixture('worlds-v6/ledger-bundle.json'));
  const roots = [1, 2, 3, 4, 5].map(v => towerEnvelopeFor(fixture('worlds-v' + v + '/' +
    (v === 4 ? 'preview' : 'base') + '.json')));
  roots.push(bundle.root, towerEnvelopeFor(serializeTower(startTower())), legacyRoot());
  let loads = 0;
  const loader = createStoryLoader({ legacy() { loads++; return loadStory('legacy'); } });
  for (const [index, raw] of roots.entries()) {
    const db = memorySlot(raw);
    if (raw === bundle.root) for (const bytes of bundle.pages) {
      const { campaignId, pageIndex } = JSON.parse(bytes);
      db.values.set(tower.towerPageKey(campaignId, pageIndex), bytes);
    }
    const before = new Map(db.values);
    assert.equal(JSON.parse(JSON.parse(raw).snapshot).schema, 'worlds/' + (index + 1));
    const { hint, decodeLegacy } = await loader.prepare(raw);
    assert.equal(hint, 'legacy');
    const found = createArcStore(db.storage, arc.api, { ...db, decodeLegacy }).inspect(raw);
    assert.equal(found.kind, 'legacy');
    assert.deepEqual(found, sync.createArcStore(db.storage, arc.api, db).inspect(raw));
    assert.deepEqual(found.state, db.codec.decode(raw).run.state);
    if (raw === bundle.root) assert.deepEqual([...found.refs.values()].sort(), [...bundle.pages].sort());
    assert.deepEqual(db.values, before);
    assert.deepEqual(db.writes, []);
  }
  assert.equal(loads, 1);
});

test('schema changes retire the writer before import and never label a missing adapter as damage', async () => {
  const db = memorySlot(), store = createArcStore(db.storage, arc.api, db);
  const writer = await store.open(empty);
  assert.equal((await begin(writer)).status, 'saved');
  const raw = legacyRoot(), previous = db.raw;
  db.values.set(key, raw);
  assert.throws(() => store.inspect(raw), /legacy adapter required/);
  const rejected = await store.open({ raw: previous, generation: writer.generation });
  assert.equal(rejected.rejected, true);
  assert.equal((await begin(rejected)).status, 'stale');
  await assert.rejects(store.open({ raw, generation: writer.generation }), /legacy adapter required/);

  const gate = Promise.withResolvers();
  const loader = createStoryLoader({ legacy: () => gate.promise });
  const pending = loader.prepare(raw, store);
  assert.equal((await writer.commit(endTurn(writer.state))).status, 'stale');
  gate.resolve(await loadStory('legacy'));
  const prepared = await pending;
  const legacy = createArcStore(db.storage, arc.api, { ...db, ...prepared });
  assert.equal(legacy.inspect(raw).kind, 'legacy');
  const unknown = await loader.prepare('bad', legacy);
  assert.equal(unknown.hint, 'unknown');
  assert.equal(createArcStore(db.storage, arc.api, unknown).inspect('bad').kind, 'recovery');
  db.values.set(key, previous);
  const fresh = await loader.prepare(previous, legacy);
  assert.deepEqual(fresh, { hint: 'arc' });
  assert.equal(createArcStore(db.storage, arc.api, fresh).inspect(previous).kind, 'arc');
  assert.deepEqual(db.writes, [key]);
});

test('both store paths arbitrate the same racing command and produce identical bytes', async () => {
  async function race(factory) {
    const db = memorySlot(), store = factory(db.storage, arc.api, db);
    const a = await store.open(empty);
    assert.equal((await begin(a)).status, 'saved');
    const b = await store.open({ raw: db.raw, generation: a.generation });
    const command = endTurn(a.state);
    const results = await Promise.all([a.commit(command), b.commit(command), a.commit(command)]);
    assert.deepEqual(results.map(r => r.status), ['saved', 'stale', 'stale']);
    assert.deepEqual(db.writes, [key, key]);
    return db.values;
  }
  assert.deepEqual(await race(createArcStore), await race(sync.createArcStore));
});

test('F29 hot path never restarts or replays, cold inspection verifies once, corrupt pages block publication', async () => {
  const { commands } = campaignCase('f29');
  let starts = 0, steps = 0;
  const api = { ...arc.api,
    createArc(...args) { starts++; return arc.api.createArc(...args); },
    stepArc(...args) { steps++; return arc.api.stepArc(...args); },
  };
  const db = memorySlot(), store = createArcStore(db.storage, api, db);
  const session = await store.open(empty);
  assert.equal((await begin(session)).status, 'saved');
  for (const cmd of commands) assert.equal((await session.commit(cmd)).status, 'saved');
  assert.equal(api.arcPublic(session.state).depth, 'tower:29');
  assert.equal((await session.commit(endTurn(session.state))).status, 'saved');
  const n = commands.length + 1;
  assert.deepEqual([starts, steps], [1, n]);
  const prepared = await prepareStory(db.raw, store);
  assert.deepEqual([starts, steps], [1, n]);
  const cold = createArcStore(db.storage, api, { ...db, ...prepared });
  const found = cold.inspect(db.raw);
  assert.deepEqual(found.state, session.state);
  assert.deepEqual([starts, steps], [2, n * 2]);
  const page = found.refs.keys().next().value;
  assert.ok(page);
  db.values.set(page, 'damaged');
  const before = new Map(db.values);
  assert.equal(cold.inspect(db.raw).kind, 'recovery');
  assert.equal(sync.createArcStore(db.storage, api, db).inspect(db.raw).kind, 'recovery');
  const damaged = await cold.open({ raw: db.raw, generation: session.generation });
  assert.equal((await begin(damaged)).status, 'recovery');
  assert.deepEqual(db.values, before);
});

test('epoch listeners share one mount, reject stale writers and detach on abort', async t => {
  const target = new EventTarget(), controller = new AbortController();
  const original = globalThis.addEventListener;
  globalThis.addEventListener = target.addEventListener.bind(target);
  t.after(() => {
    if (original) globalThis.addEventListener = original;
    else delete globalThis.addEventListener;
  });
  const db = memorySlot(), options = { ...db, signal: controller.signal };
  const store = createArcStore(db.storage, arc.api, options);
  sync.createArcStore(db.storage, arc.api, options);
  const counts = () => ['pageshow', 'storage'].map(name => getEventListeners(target, name).length);
  assert.deepEqual(counts(), [1, 1]);
  const a = await store.open(empty);
  target.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  assert.equal((await begin(a)).status, 'stale');
  const b = await store.open({ raw: null, generation: a.generation });
  target.dispatchEvent(Object.assign(new Event('storage'), { key: key + '.page.1' }));
  assert.equal((await begin(b)).status, 'stale');
  const c = await store.open({ raw: null, generation: b.generation });
  controller.abort();
  assert.deepEqual(counts(), [0, 0]);
  assert.equal((await begin(c)).status, 'stale');
  assert.deepEqual(db.writes, []);
});
