import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createSandboxRun, dispatchCustom, MAX_CUSTOM_COMMANDS } from '../../src/engine/custom-run.js';
import { CUSTOM_SNAPSHOT_LIMIT, deserializeCustom, isCustomSuccessor, serializeCustom,
  UnsupportedCustomFormat } from '../../src/engine/custom-serialize.js';
import { sandboxPoolFromPreset } from '../../src/engine/sandbox-deal.js';
import { CUSTOM_SAVE_KEY, CUSTOM_SAVE_KEY_V2, openCoordinatedCustomSlot, openCustomSlot,
  readCustomSlot } from '../../src/ui/custom-storage.js';

// Locked E5 snapshots, factored at the journal boundary for standalone CI.
// The manifest hashes cover the entire snapshot including field order.
const roots = {
  3: '{"schema":"custom/3","rules":"sandbox-deal/1","catalog":"encounter-catalog/1","labCatalog":null,"runId":"custom","heroId":"warrior","seed":2,"pool":{"normal":[],"elite":[],"event":["minigame/kiln-cup-duel/v1"],"boss":[]},"lab":null',
  4: '{"schema":"custom/4","rules":"sandbox-job-mix/1","catalog":"encounter-catalog/1","labCatalog":null,"runId":"custom","heroId":"warrior","seed":2,"pool":{"normal":[],"elite":[],"event":["minigame/kiln-cup-duel/v1"],"boss":[]},"lab":null,"jobCatalog":"traveler-jobs/1","loot":{"jobIds":["rogue","warrior"],"includeLocal":false}',
  5: '{"schema":"custom/5","rules":"sandbox-deal/2","catalog":"encounter-catalog/1","labCatalog":null,"runId":"custom","heroId":"warrior","seed":0,"pool":{"normal":[],"elite":[],"event":["minigame/kiln-cup-duel/v2"],"boss":[]},"lab":null,"cupGameId":"kiln-cup-duel/2"',
  6: '{"schema":"custom/6","rules":"sandbox-job-mix/2","catalog":"encounter-catalog/1","labCatalog":null,"runId":"custom","heroId":"warrior","seed":0,"pool":{"normal":[],"elite":[],"event":["minigame/kiln-cup-duel/v2"],"boss":[]},"lab":null,"jobCatalog":"traveler-jobs/1","loot":{"jobIds":["rogue","warrior"],"includeLocal":false},"cupGameId":"kiln-cup-duel/2"',
};
const drink = ['mg-drink', 'keeper'], gold = ['mg-claim', 'gold'];
const classic = [...Array(5).fill(drink), gold];
const pantheon = [...Array(4).fill([['mg-cup-lock'], ['mg-cup-take', '0']]).flat(), gold];
const fixtures = [
  ['custom3-claim', 5, '83d80970abfaed8db3eb4ab9584fbe8cd1c495428acda04f8370e1aebc00ce07'],
  ['custom3-done', 6, 'be3683195d234bea4a244e22cf64b8d99a42eb23366f849e4b431ad54d337e28'],
  ['custom3-mid', 1, 'bd64d32e2eaef6c31a17b9233f7513dc8d88beeaf4fdd679b6fa1017001f1396'],
  ['custom3-open', 0, '906f75d2d7b5e097b7ca50e050da3e53e7c04aed3960fae803e404f17e160f24'],
  ['custom4-claim', 5, 'e179341a7bf439a5618dc4ecfe08a410c959b7848eed6e464461fb728aedbff6'],
  ['custom4-done', 6, '9655ab2e85b2517566fed316bcf62b118638bdd089a153d54500ca6da1a9d2d5'],
  ['custom4-mid', 1, 'a1f061eafa76804306778c8aafe0dc8cb30e931b9557856960e472f6dc1cf089'],
  ['custom4-open', 0, 'd5d16784379235e054fe91eae51da8befaff6480b519f4ed3439cb8eaacab256'],
  ['custom5-classic-open', 0, '8d214c8c772ebf362da72c70d68b29254f41d7348c4e3bb95d22b7ae02d347ef'],
  ['custom5-new-claim', 8, '73420f9ba9d884e2828a80a46ebd0e0d4d4c415cdbeb49a8897d5ba3d4f691a3'],
  ['custom5-new-done', 9, '9df9e9c973556dc0f083503d181ce3e98f4240bbbd1cee2e641464019aaac7ca'],
  ['custom5-new-open', 0, '2bdbcc27cb95dbcdbd2d5725c11f638b8d3062091a6890b8c79df4bcb28bef64'],
  ['custom5-new-r1', 1, 'f76e349932ff1e87b431ff0d3764cf737755824390ada10a6d77a08481f9a53e'],
  ['custom5-new-r2', 2, '41e0ab36cf86fd57ee6e7a2c802685e7c92bdd7507e0f42647405f7bd8858eb1'],
  ['custom6-classic-open', 0, '717f1fdb9e33e968ecb7b8e6a83ce46bddf88e27adbbec16e98813a98ce96832'],
  ['custom6-new-claim', 8, '9a0be0692b8e2296136a1c6cb261d4b913e65b70a0b12902adea2184e1af57a2'],
  ['custom6-new-done', 9, 'b55879d3e9538d3faf5310c4c7b6a8c28d45a308de8e589c1239dc53e307db03'],
  ['custom6-new-open', 0, '8bf02554a9551a6b0dee77054ae520ebae1c5b8038814ebbf083113b6db88432'],
  ['custom6-new-r1', 1, 'f1a8378403fb7872a008415ec028b1de2614b2fdb081559df822f777286cb196'],
  ['custom6-new-r2', 2, '2f6c8b06b09941eb6180fa2c55447ac8a73dd5bee54faccbfdc04d8dd4507cda'],
];
function bytes(version, revision = 0, oldCup = false) {
  const root = oldCup ? roots[version].replace('/v2"', '/v1"').replace('duel/2"', 'duel/1"') : roots[version];
  const commands = (version < 5 || oldCup ? classic : pantheon).slice(0, revision);
  return root + ',"revision":' + revision + ',"commands":' + JSON.stringify(commands) + '}';
}
const state = (...args) => deserializeCustom(bytes(...args));
const cold = raw => deserializeCustom(raw, { cache: false });

for (const [name, revision, hash] of fixtures) test(name + ' locked bytes, cold, warm and switched identity', () => {
  const version = Number(name[6]);
  const snapshot = bytes(version, revision, name.includes('classic'));
  assert.equal(createHash('sha256').update(snapshot).digest('hex'), hash);
  const restored = cold(snapshot);
  assert.ok(Object.isFrozen(restored));
  assert.equal(serializeCustom(restored), snapshot);
  assert.strictEqual(deserializeCustom(snapshot), restored);
  assert.notStrictEqual(cold(snapshot), restored);
  const other = deserializeCustom(snapshot.replace('"custom"', '"another"'));
  assert.equal(other.runId, 'another');
  assert.notStrictEqual(other, restored);
  assert.strictEqual(deserializeCustom(snapshot), restored);
  assert.equal(serializeCustom(deserializeCustom(snapshot)), snapshot);
});

test('eight identities, cold reads leave cache untouched, successors require the full prefix', () => {
  const raw = Array.from({ length: 9 }, (_, i) => bytes(5).replace('"custom"', '"run-' + i + '"'));
  const first = deserializeCustom(raw[0]);
  raw.slice(1, 8).forEach(snapshot => deserializeCustom(snapshot));
  cold(raw[8]);
  assert.strictEqual(deserializeCustom(raw[0]), first);
  const second = deserializeCustom(raw[1]);
  raw.slice(2).forEach(snapshot => deserializeCustom(snapshot));
  assert.notStrictEqual(deserializeCustom(raw[0]), first);
  assert.notStrictEqual(deserializeCustom(raw[1]), second);
  const one = state(5, 1), two = state(5, 2);
  assert.strictEqual(one.deck, two.deck);
  assert.ok(isCustomSuccessor(one, two));
  assert.ok(!isCustomSuccessor(state(6, 1), two));
  assert.ok(!isCustomSuccessor(state(5), two));
  const branch = dispatchCustom(one, ['mg-cup-take', '1']);
  assert.ok(!isCustomSuccessor(branch, state(5, 3)));
  serializeCustom(branch);
  assert.deepEqual(state(5, 3), cold(bytes(5, 3)));
});

for (const v of [5, 6]) test('custom/' + v + ' requires canonical identity, shape, bounds and reachable commands', () => {
  const snapshot = bytes(v, 2);
  const wire = JSON.parse(snapshot);
  const alter = changes => JSON.stringify({ ...wire, ...changes });
  const oversized = Array(MAX_CUSTOM_COMMANDS + 1).fill(['mg-cup-lock']);
  for (const invalid of [
    ' ' + snapshot, snapshot.replace('"seed":0', '"seed":-0'), snapshot.replace('"seed":0', '"seed":0,"seed":0'),
    snapshot.replace('"normal":[],"elite":[]', '"elite":[],"normal":[]'), JSON.stringify({ seed: 0, ...wire }),
    alter({ revision: 1 }), alter({ revision: '2' }), alter({ revision: oversized.length, commands: oversized }),
    alter({ seed: false }), alter({ labCatalog: 'lab-cards/1' }), alter({ xp: 0 }), alter({ scene: {} }), alter({ private: {} }),
    alter({ cupGameId: undefined }), alter({ cupGameId: null }), alter({ cupGameId: 'kiln-cup-duel/1' }),
    snapshot.replace('/v2"', '/v1"'), alter({ commands: [drink, drink] }), alter({ commands: [gold, gold] }),
    alter({ commands: [['mg-start', 'kiln-cup-duel/1'], drink] }), snapshot + ' '.repeat(CUSTOM_SNAPSHOT_LIMIT),
    snapshot + '界'.repeat(CUSTOM_SNAPSHOT_LIMIT / 2),
  ]) {
    deserializeCustom(snapshot);
    assert.throws(() => deserializeCustom(invalid));
    assert.throws(() => cold(invalid));
  }
  for (const raw of [alter({ schema: 'custom/7' }), alter({ rules: 'future' })]) {
    assert.throws(() => deserializeCustom(raw), UnsupportedCustomFormat);
  }
  const { commands, revision, ...config } = wire;
  const pool = sandboxPoolFromPreset('f21-1');
  const create = cupGameId => createSandboxRun({ ...config, pool, cupGameId, seed: -0,
    labCatalog: 'lab-cards/1', lab: { mechanicIds: ['verdict'], openingSamples: true, curseStress: false } });
  const left = create('kiln-cup-duel/1'), right = create('kiln-cup-duel/2');
  assert.equal(left.seed, 0);
  assert.ok(!isCustomSuccessor(left, dispatchCustom(right, ['node', 1, 0])));
  for (const run of [left, right]) {
    const raw = serializeCustom(run);
    assert.deepEqual(cold(raw), run);
    const bad = JSON.parse(raw);
    bad.pool.normal.reverse();
    assert.throws(() => deserializeCustom(JSON.stringify(bad)));
  }
});

const nonce = '0-1-2-3';
const wrap = (snapshot, revision = nonce) => JSON.stringify({ revision, snapshot });
const replace = slot => run => slot.commit(run, undefined, undefined, { replace: true });
const keys = { v1: 'sgstory.custom.v1', v2: 'sgstory.custom.v2' };
const digest = raw => raw === null ? null : createHash('sha256').update(raw).digest('hex');

// A synchronous transaction body with staged metadata. Local writes survive abort.
function fixture(v1 = null, v2 = null) {
  const roots = new Map([[keys.v1, v1], [keys.v2, v2]]);
  const writes = [], reads = [];
  let metas = {}, abort = false, unreadable;
  const storage = {
    getItem(key) {
      reads.push(key);
      if (unreadable === key) throw new Error('unreadable');
      return roots.get(key);
    },
    setItem(key, data) { writes.push(key); roots.set(key, data); },
  };
  const exclusive = async operate => {
    const staged = { ...metas };
    const result = operate(metas, { putV1(meta) { staged.v1 = meta; }, putV2(meta) { staged.v2 = meta; } });
    if (abort) { abort = false; throw new Error('aborted'); }
    metas = staged;
    return result;
  };
  const coordinator = {
    openDualKeyedSlot(store, pair, codec, admission) {
      return this.openDualKeyedCoordinatedSlot(store, exclusive, pair, codec, admission);
    },
    async openDualKeyedCoordinatedSlot(store, turn, pair, codec, admission) {
      assert.equal(store, storage);
      assert.equal(turn, exclusive);
      assert.deepEqual(pair, { v1Key: keys.v1, v2Key: keys.v2 });
      const read = () => ({ v2: store.getItem(pair.v2Key), v1: store.getItem(pair.v1Key) });
      const generations = {}, raws = read();
      const bump = (k, meta, puts) => {
        generations[k] = (meta?.generation ?? 0) + 1;
        puts[k === 'v1' ? 'putV1' : 'putV2']({ generation: generations[k], digest: digest(raws[k]) });
      };
      const relevant = () => raws.v2 === null ? ['v1', 'v2'] : ['v2'];
      const rejected = await turn((seen, puts) => {
        if (admission && relevant().some(k => admission.raws[k] !== raws[k] ||
          admission.generations[k] !== seen[k]?.generation)) return true;
        for (const k of ['v1', 'v2']) {
          if (seen[k]?.digest !== digest(raws[k])) bump(k, seen[k], puts);
          else generations[k] = seen[k].generation;
        }
        return false;
      });
      const { run, activeKey, repair } = codec.decode(raws);
      let halted = false, recovery = !!run.recovery;
      return {
        run, activeKey, repair, raws, generations, unavailable: rejected, rejected, blockReplace: !!run.blockReplace,
        get raw() { return raws[this.activeKey] ?? null; },
        get generation() { return generations[this.activeKey]; },
        async commit(next, history, feedback, options) {
          if (halted || rejected) return 'stale';
          if (run.blockReplace || (recovery && !options.replace)) return 'recovery';
          let wrote = false;
          try {
            const { target, data } = codec.encode(next, history, feedback, options);
            if (target === 'v1' && raws.v2 !== null) return 'failed';
            return await turn((seen, puts) => {
              const live = read();
              if (relevant().some(k => live[k] !== raws[k] || seen[k].generation !== generations[k] ||
                seen[k].digest !== digest(live[k]))) return 'stale';
              const cutover = target === 'v2' && raws.v2 === null;
              store.setItem(keys[target], data);
              wrote = true;
              raws[target] = data;
              bump(target, seen[target], puts);
              if (cutover) bump('v1', seen.v1, puts);
              this.activeKey = target;
              recovery = false;
              return 'saved';
            });
          } catch {
            halted = wrote;
            return wrote ? 'stale' : 'failed';
          }
        },
      };
    },
  };
  return { storage, roots, reads, writes, get metas() { return metas; },
    abort() { abort = true; }, deny(key) { unreadable = key; },
    open: (pin, revision = nonce) => openCustomSlot(storage, pin, { coordinator, nonce: revision }),
    coordinated: pin => openCoordinatedCustomSlot(storage, exclusive, pin, { coordinator, nonce }) };
}

for (const v of [5, 6]) {
  test('empty to custom/' + v + ' only publishes v2, with exact nonce and successors', async () => {
    const h = fixture();
    const pin = readCustomSlot(h.storage);
    assert.deepEqual(h.reads, [CUSTOM_SAVE_KEY_V2, CUSTOM_SAVE_KEY]);
    assert.equal(pin.activeKey, null);
    assert.deepEqual(pin.raws, { v1: null, v2: null });
    const slot = await h.open(pin);
    assert.equal(await slot.commit(state(v, 1)), 'failed');
    assert.equal(await slot.commit({ ...state(v) }), 'failed');
    assert.deepEqual(h.writes, []);
    assert.equal(await slot.commit(state(v)), 'saved');
    assert.equal(slot.raw, wrap(bytes(v)));
    assert.equal(h.roots.get(keys.v1), null);
    assert.equal(await slot.commit(state(v, 2)), 'failed');
    assert.equal(await slot.commit(state(11 - v, 1)), 'failed');
    assert.equal(await slot.commit(state(v, 1)), 'saved');
    assert.equal(await replace(slot)(state(3)), 'failed');
    assert.deepEqual(h.writes, [keys.v2, keys.v2]);
    assert.equal(readCustomSlot(h.storage).raw, wrap(bytes(v, 1)));
    assert.equal(h.metas.v1.digest, null);
  });

  test('custom/' + (v - 2) + ' cutover bumps v1 once, preserves bytes and rejects stale admissions', async () => {
    const old = wrap(bytes(v - 2));
    const h = fixture(old);
    const pin = readCustomSlot(h.storage);
    const a = await h.coordinated(pin.raws), b = await h.open(pin);
    const before = { ...a.generations };
    assert.equal(await a.commit(state(v)), 'failed');
    assert.equal(await replace(a)(state(v)), 'saved');
    assert.deepEqual(h.metas.v1, { generation: before.v1 + 1, digest: digest(old) });
    assert.equal(h.metas.v2.generation, before.v2 + 1);
    assert.equal(h.roots.get(keys.v1), old);
    assert.equal(await b.commit(state(v - 2, 1)), 'stale');
    assert.equal(await replace(await h.open(pin))(state(v)), 'stale');
    assert.deepEqual(h.writes, [keys.v2]);
    const dual = readCustomSlot(h.storage);
    assert.equal(dual.activeKey, 'v2');
    assert.equal(dual.raw, wrap(bytes(v)));
    const resumed = await h.coordinated(dual);
    h.roots.set(keys.v1, wrap(bytes(v - 2, 1)));
    assert.equal(await resumed.commit(state(v, 1)), 'saved');
    assert.equal(h.roots.get(keys.v1), wrap(bytes(v - 2, 1)));
    assert.equal(readCustomSlot(h.storage).run.state.schema, 'custom/' + v);
    assert.deepEqual(h.writes, [keys.v2, keys.v2]);
  });

  test('v1 continuation wins against concurrent custom/' + v + ' and invalidates old generations', async () => {
    const old = wrap(bytes(v - 2));
    const h = fixture(old);
    const left = await h.open(), right = await h.coordinated();
    const token = { raws: { ...left.raws }, generations: { ...left.generations } };
    assert.equal(await left.commit(state(v - 2, 1)), 'saved');
    assert.equal(await replace(right)(state(v)), 'stale');
    assert.equal(h.roots.get(keys.v1), wrap(bytes(v - 2, 1)));
    assert.equal(h.roots.get(keys.v2), null);
    assert.equal(await replace(left)(state(v - 2)), 'saved');
    assert.equal(h.roots.get(keys.v1), old);
    assert.equal(await replace(await h.open(token))(state(v)), 'stale');
    assert.deepEqual(h.writes, [keys.v1, keys.v1]);
  });
}

test('v2 corruption, wrong key, future schema or rules, and unreadable roots forbid replacement', async () => {
  const old = wrap(bytes(3));
  const future = wrap(bytes(5).replace('custom/5', 'custom/7'));
  const unknown = wrap(bytes(3).replace('sandbox-deal/1', 'sandbox-deal/99'));
  const extra = JSON.stringify({ ...JSON.parse(wrap(bytes(5))), extra: true });
  const invalid = ['', '{', '{}', old, extra, wrap(null), wrap('{'), wrap(bytes(5) + ' '), future, unknown,
    wrap(bytes(6), '4294967296-1-2-3'), wrap(bytes(6), '0-1-2'), wrap(bytes(5, 2).replace('mg-cup-lock', 'mg-claim'))];
  const deniedV2 = fixture(old, wrap(bytes(5))), deniedV1 = fixture();
  deniedV2.deny(keys.v2);
  deniedV1.deny(keys.v1);
  for (const h of [...invalid.map(raw => fixture(old, raw)), fixture(future), fixture(unknown), fixture(wrap(bytes(5))),
    fixture(''), fixture('{'), deniedV2, deniedV1]) {
    const pin = readCustomSlot(h.storage);
    assert.equal(pin.run.state, null);
    assert.ok(pin.run.recovery && pin.run.blockReplace);
    const slot = await h.coordinated(pin);
    assert.equal(slot.blockReplace, true);
    assert.equal(await replace(slot)(state(5)), 'recovery');
    assert.deepEqual(h.writes, []);
  }
});

test('nonce-only changes invalidate admission and invalid output nonces never publish', async () => {
  const h = fixture(null, wrap(bytes(6)));
  const pin = readCustomSlot(h.storage);
  h.roots.set(keys.v2, wrap(bytes(6), '4294967295-1-2-3'));
  assert.equal(await (await h.open(pin)).commit(state(6, 1)), 'stale');
  assert.equal(await (await h.open(undefined, '0-1-2-4294967296')).commit(state(6, 1)), 'failed');
  assert.deepEqual(h.writes, []);
});

test('post-setItem abort is stale, reload reconciles metadata without repeating the claim', async () => {
  const h = fixture(wrap(bytes(4)), wrap(bytes(6, 8)));
  const a = await h.coordinated(), b = await h.open();
  const done = state(6, 9);
  h.abort();
  assert.equal(await a.commit(done), 'stale');
  assert.equal(await a.commit(done), 'stale');
  assert.equal(await b.commit(done), 'stale');
  assert.equal(h.metas.v2.digest, digest(wrap(bytes(6, 8))));
  const resumed = await h.open();
  assert.deepEqual(resumed.run.state, done);
  assert.equal(h.metas.v2.digest, digest(wrap(bytes(6, 9))));
  assert.equal(await resumed.commit(done), 'failed');
  assert.deepEqual(h.writes, [keys.v2]);
});

test('only an identifiable legacy save permits explicit damaged-slot replacement', async () => {
  const h = fixture(wrap(bytes(4), 'invalid'));
  const pin = readCustomSlot(h.storage);
  assert.equal(pin.run.recovery, true);
  assert.ok(!pin.run.blockReplace);
  const slot = await h.coordinated(pin);
  assert.equal(await slot.commit(state(6)), 'recovery');
  assert.deepEqual(h.writes, []);
  assert.equal(await replace(slot)(state(6)), 'saved');
  assert.deepEqual(h.writes, [keys.v2]);
  assert.equal(h.roots.get(keys.v1), pin.raw);
});

test('a valid v2 root is authoritative even when retained v1 is unreadable or unknown', async () => {
  const h = fixture(wrap(bytes(3).replace('custom/3', 'custom/7')), wrap(bytes(5)));
  assert.equal(readCustomSlot(h.storage).run.state.schema, 'custom/5');
  h.deny(keys.v1);
  assert.equal(readCustomSlot(h.storage).run.state.schema, 'custom/5');
  const slot = await openCustomSlot(h.storage, readCustomSlot(h.storage), { coordinator: {} });
  assert.equal(await slot.commit(state(5, 1)), 'failed');
  assert.deepEqual(h.writes, []);
});

test('first cutover interrupted after setItem is adopted once and never rolls back v1', async () => {
  const old = wrap(bytes(3, 5));
  const h = fixture(old);
  const slot = await h.open();
  h.abort();
  assert.equal(await replace(slot)(state(5)), 'stale');
  assert.equal(await replace(slot)(state(5)), 'stale');
  assert.equal(h.roots.get(keys.v1), old);
  const resumed = await h.coordinated();
  assert.equal(resumed.raw, wrap(bytes(5)));
  assert.equal(await resumed.commit(state(5, 1)), 'saved');
  assert.deepEqual(h.writes, [keys.v2, keys.v2]);
});
