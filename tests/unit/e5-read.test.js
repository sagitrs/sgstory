import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import * as api from '../../src/engine/arc-run.js';
import { createArcStore } from '../../src/ui/arc-storage.js';
import { openKeyedCoordinatedSlot } from '../../src/ui/storage.js';
import { empty, key, keyV2, prefix, project, rootOf, storyBytes, storySnapshot, storyWitness,
  unpack, verifyStoryWrite } from '../fixtures/arc-journeys.mjs';
import { storyRaceCases, storyRaceTurn, verifyStoryRace } from '../fixtures/arc-races.mjs';

const cases = storyRaceCases();
const cut = cases.find(c => c.name === 'cutover-first');
const seal = cases.find(c => c.name === 'seal');

function rig(before) {
  const disk = { ...before }, writes = [], metas = {};
  let queue = Promise.resolve(), abort = false;
  const storage = {
    getItem: id => disk[id] ?? null,
    setItem(id, raw) {
      const row = { op: 'setItem', key: id, before: storage.getItem(id), after: storage.getItem(id), success: false };
      writes.push(row);
      if (id === env.quota) throw Error('quota');
      disk[id] = row.after = raw;
      row.success = true;
    },
  };
  const exclusiveDual = fn => {
    const turn = queue.then(() => {
      const pending = {};
      const result = fn(metas, { putV1: m => { pending.v1 = m; }, putV2: m => { pending.v2 = m; } });
      if (abort) {
        abort = false;
        throw Error('transaction aborted');
      }
      Object.assign(metas, pending);
      return result;
    });
    queue = turn.catch(() => {});
    return turn;
  };
  const env = {
    storage, writes, disk, abort() { abort = true; },
    open: () => createArcStore(storage, api, { exclusiveDual }).open({
      v1: { raw: disk[key], generation: metas.v1?.generation ?? null },
      v2: { raw: disk[keyV2], generation: metas.v2?.generation ?? null },
    }),
    retained: codec => openKeyedCoordinatedSlot(storage,
      fn => exclusiveDual(({ v1 }, { putV1 }) => fn(v1, putV1)), key, codec),
  };
  return env;
}

for (const c of cases) test('physical Story race / ' + c.name, async () => {
  const env = rig(c.before);
  const result = await storyRaceTurn(c, env);
  verifyStoryRace(c, result, env.disk, env.writes);
  if (!c.command) assert.throws(() => project(api, storyWitness(env.disk)));
});

test('historical fixtures retain their shape and replay both sealed pages and tail verbatim', () => {
  assert.deepEqual(storyBytes({ [key]: null, [keyV2]: null }), empty);
  const legacy = storyBytes(cut.before);
  assert.deepEqual(Object.keys(legacy), ['root', 'parts']);
  assert.equal(rootOf(legacy).schema, 'worlds/9');
  assert.equal(rootOf(legacy).rules, 'arc/1');
  assert.equal(rootOf(legacy).tail.length, 1);
  assert.equal(legacy.parts.length, 2);
  for (const [id, bytes] of legacy.parts) {
    assert.ok(id.startsWith('sgstory.worlds.v1.arc9.'));
    assert.equal(JSON.parse(bytes).schema, 'arc-page/1');
  }
  assert.equal(project(api, legacy).state.revision, 65);
  assert.deepEqual(storySnapshot(prefix(api, legacy, 65)), cut.before);
  for (const n of [0, 1, 31, 32, 63, 64]) {
    const bytes = prefix(api, legacy, n);
    assert.equal(rootOf(bytes).tail.length, n % 32);
    assert.deepEqual(unpack(bytes), unpack(legacy).slice(0, n));
  }
});

test('bridge uses exact snapshot, legacy refs and suffix even when dormant v1 diverges', () => {
  const snapshot = { ...seal.expected, [key]: cut.retained };
  const bytes = storyWitness({ ...snapshot, 'sgstory.custom.v2': 'foreign' });
  assert.equal(bytes.activeKey, 'sgstory.worlds.v2');
  assert.deepEqual(storySnapshot(bytes), snapshot);
  for (const [id, raw] of Object.entries(snapshot)) {
    assert.equal(bytes.sha256[id], createHash('sha256').update(raw).digest('hex'));
  }
  const root = rootOf(bytes);
  assert.equal(root.schema, 'worlds/10');
  assert.equal(root.count, 1);
  assert.equal(root.tail.length, 0);
  const base = 'sgstory.worlds.v1.arc10.arc-fixture.base.' + root.base;
  assert.equal(snapshot[base], JSON.parse(cut.before[key]).snapshot);
  const page = 'sgstory.worlds.v1.arc10.arc-fixture.0.' + root.head;
  assert.equal(JSON.parse(snapshot[page]).schema, 'arc-page/2');
  assert.deepEqual(bytes.bases, [base]);
  assert.deepEqual(bytes.pages, [page]);
  assert.deepEqual(bytes.arc9, storyWitness(cut.before).arc9);
  const entries = unpack(bytes);
  assert.deepEqual(entries.slice(0, 65), unpack(storyBytes(cut.before)));
  assert.deepEqual(entries[65].command, cut.command);
  assert.deepEqual(entries.at(-1).command, seal.command);
  assert.equal(project(api, bytes).state.revision, 97);
  assert.deepEqual(storySnapshot(prefix(api, bytes, 65)), cut.before);
  assert.deepEqual(storySnapshot(prefix(api, bytes, 66)), cut.expected);
  for (const [id, raw] of bytes.parts) {
    const damaged = storyWitness({ ...snapshot, [id]: raw + ' ' });
    assert.throws(() => unpack(damaged), /digest mismatch/);
    assert.throws(() => project(api, damaged), /replay failed/);
  }
});

test('new quick and camp keep v1 absent, including when re-sealed at revision zero', async () => {
  for (const start of ['quick', 'camp']) {
    const env = rig(storySnapshot(empty));
    const session = await env.open();
    const startCup = start === 'quick' ? 'kiln-cup-duel/2' : null;
    const result = await session.start({ ...cut.init, start }, { rules: 'arc/2', startCup, replace: false });
    assert.equal(result.status, 'saved');
    const bytes = storyBytes(env.disk);
    assert.equal(bytes.v1, null);
    assert.equal(rootOf(bytes).startCup, startCup);
    assert.deepEqual(project(api, bytes).state, result.state);
    verifyStoryWrite(empty, bytes, env.writes);
    assert.deepEqual(storySnapshot(prefix(api, bytes, 0)), env.disk);
  }
});

test('no schema guessing, wrong slot or renamed page namespace', () => {
  assert.throws(() => storyWitness({ [key]: cut.before[key] }), /unreadable/);
  assert.throws(() => rootOf({ root: cut.expected[keyV2] }), /wrong Story save version/);
  assert.throws(() => rootOf(storyWitness({ [key]: null, [keyV2]: cut.before[key] })), /wrong Story save version/);
  const renamed = Object.fromEntries(Object.entries(seal.expected).map(([id, raw]) =>
    [id.replace('v1.arc10.', 'v2.arc10.'), raw]));
  assert.throws(() => unpack(storyWitness(renamed)));
  assert.throws(() => project(api, storyWitness(renamed)));
});

test('exact order rejects duplicates, wrong values, missing parts, failed attempts and dual writes', async () => {
  for (const c of [cut, seal]) {
    const env = rig(c.before);
    await storyRaceTurn(c, env);
    const before = storyWitness(c.before), after = storyWitness(env.disk);
    const [part, root] = env.writes;
    assert.ok(part.key.startsWith('sgstory.worlds.v1.arc10.'));
    assert.equal(root.key, keyV2);
    for (const log of [[root, part], [part, root, root], [root], [{ ...part, after: '' }, root],
      [{ ...part, success: false }, root], [part, { ...root, key }, root]]) {
      assert.throws(() => verifyStoryWrite(before, after, log), /write sequence/);
    }
  }
});

test('quota before publication leaves only reusable immutable bytes and no feedback', async () => {
  for (const c of [cut, seal]) {
    const id = Object.keys(c.expected).find(id => !Object.hasOwn(c.before, id));
    for (const quota of [id, keyV2]) {
      const env = rig(c.before);
      env.quota = quota;
      const session = await env.open();
      assert.deepEqual(await session.commit(c.command), { status: 'failed', state: null, facts: [], receipts: [] });
      assert.deepEqual(env.disk, quota === id ? c.before : { ...c.before, [id]: c.expected[id] });
      assert.equal(env.writes.at(-1).success, false);
      const before = storyWitness(env.disk);
      const recovered = await env.open();
      assert.equal(recovered.state.revision, c.command.revision);
      env.quota = null;
      env.writes.length = 0;
      assert.equal((await recovered.commit(c.command)).status, 'saved');
      verifyStoryWrite(before, storyWitness(env.disk), env.writes);
      assert.deepEqual(env.disk, c.expected);
    }
  }
});
