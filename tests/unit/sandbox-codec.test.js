import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createCustomRun, customMap, dispatchCustom, MAX_CUSTOM_COMMANDS } from '../../src/engine/custom-run.js';
import { CUSTOM_SNAPSHOT_LIMIT, deserializeCustom, isCustomSuccessor, serializeCustom } from '../../src/engine/custom-serialize.js';
import { sandboxPoolFromPreset } from '../../src/engine/sandbox-deal.js';
import { customPolicy } from '../fixtures/custom-policy.js';
import { legacyGoldens } from '../fixtures/sandbox-goldens.js';
import { finish, poolFor, start, verdict } from '../fixtures/sandbox-policy.js';

const sha = value => createHash('sha256').update(value).digest('hex');
const cold = snapshot => deserializeCustom(snapshot, { cache: false });

for (const [index, { lab, hashes }] of legacyGoldens.entries()) {
  test(`custom/${index + 1} stays byte-identical to pre-E1 snapshots on cold replay`, () => {
    let state = createCustomRun({ seed: 9, packIds: ['f22-3', 'f21-3'], lab });
    for (const [revision, stateSHA, saveSHA] of hashes) {
      while (state.revision < revision) state = dispatchCustom(state, customPolicy(state, { deliver: true }));
      const bytes = serializeCustom(state);
      assert.equal(sha(bytes), saveSHA);
      assert.equal(sha(JSON.stringify(state)), stateSHA);
      const restored = cold(bytes);
      assert.equal(sha(JSON.stringify(restored)), stateSHA);
      assert.equal(serializeCustom(restored), bytes);
    }
  });
}

// Post-E2 journals exercise ordinary and Lab payouts before and after the shop.
for (const [lab, saveSHA, stateSHA] of [
  [null, '9e086b5f29fbfa6546f80a62d53ac686f76eb70e6b305986f1d82b08fb69866a', 'b439f95aeda4849d2e7defbeaf8a135cadbb89577aa19ecbc97086a520842b3f'],
  [verdict, 'edfe5b5aade34e525b4c24f24917182d36429b304c8b75c424c6da1c8f82de35', 'dd77398036a3da25cce05c0fd01b0d1a8b67093ffb31ad799a0906734471b1ca'],
]) test(`custom/3 ${lab ? 'Lab' : 'ordinary'} journal preserves post-E2 bytes on cold replay`, () => {
  const state = finish(start(0, { lab }), { deliver: true });
  const bytes = serializeCustom(state);
  assert.equal(sha(bytes), saveSHA);
  const restored = cold(bytes);
  assert.equal(sha(JSON.stringify(restored)), stateSHA);
  assert.equal(serializeCustom(restored), bytes);
});

test('custom/3 canonical drafts, public contract, exact warm and cold replay', () => {
  const { normal, elite, event, boss } = sandboxPoolFromPreset('act2:f24');
  const initial = start(-0, { pool: { event: [...event].reverse(), normal: [...normal].reverse(), elite, boss }, lab: verdict });
  const wire = JSON.parse(serializeCustom(initial));
  assert.deepEqual(Object.keys(wire), ['schema', 'rules', 'catalog', 'labCatalog', 'runId', 'heroId', 'seed', 'pool', 'lab', 'revision', 'commands']);
  assert.deepEqual([wire.schema, wire.rules, wire.catalog, wire.labCatalog, wire.seed], ['custom/3', 'sandbox-deal/1', 'encounter-catalog/1', 'lab-cards/1', 0]);
  assert.deepEqual(wire.pool, { normal, elite, event, boss });
  const one = dispatchCustom(initial, ['node', 1, -0]);
  const two = dispatchCustom(one, ['end']);
  assert.deepEqual(JSON.parse(serializeCustom(two)).commands, [['node', 1, 0], ['end']]);
  serializeCustom(one);
  const bytes = JSON.stringify({ ...wire, revision: 2, commands: [['node', 1, 0], ['end']] });
  for (const restored of [deserializeCustom(bytes), cold(bytes)]) {
    assert.deepEqual(restored, two);
    assert.deepEqual(customMap(restored), customMap(two));
    assert.equal(serializeCustom(restored), bytes);
  }
  assert.equal(isCustomSuccessor(one, two), true);
  assert.equal(isCustomSuccessor(initial, two), false);
});

test('identity isolates each pool kind and Lab config; warm cache cannot bless a different journal', () => {
  const initial = start(5);
  const a = dispatchCustom(initial, ['node', 1, 0]);
  const b = dispatchCustom(a, ['end']);
  serializeCustom(a);
  for (const [field, change] of [
    ['normal', sandboxPoolFromPreset('f21-1').normal],
    ['elite', sandboxPoolFromPreset('f21-1').elite],
    ['event', sandboxPoolFromPreset('f21-1').event],
    ['boss', sandboxPoolFromPreset('f21-1').boss],
  ]) {
    const alternative = start(5, { pool: { ...poolFor(), [field]: change } });
    const next = dispatchCustom(dispatchCustom(alternative, ['node', 1, 0]), ['end']);
    assert.equal(isCustomSuccessor(a, next), false, field);
    const bytes = serializeCustom(next);
    assert.deepEqual(deserializeCustom(bytes), cold(bytes));
  }
  const lab = dispatchCustom(start(5, { lab: verdict }), ['node', 1, 0]);
  assert.equal(isCustomSuccessor(a, dispatchCustom(lab, ['end'])), false);
  const other = dispatchCustom(initial, ['abandon']);
  assert.equal(isCustomSuccessor(other, b), false);
  const alternate = serializeCustom(other);
  assert.deepEqual(deserializeCustom(alternate), cold(alternate));
});

test('strict wire decoding rejects malformed or unknown data without repair', () => {
  const initial = start(3, { pool: sandboxPoolFromPreset('act3:f29') });
  const wire = JSON.parse(serializeCustom(initial));
  for (const [bad, change] of [
    ['schema', w => { w.schema = 'custom/4'; }], ['rules', w => { w.rules = 'sandbox-deal/2'; }],
    ['catalog', w => { w.catalog = 'encounter-catalog/2'; }], ['missing lab', w => { delete w.lab; }],
    ['wrong lab pairing', w => { w.labCatalog = 'lab-cards/1'; }],
    ['wrong Lab type', w => { w.lab = false; }], ['wrong Lab version', w => { w.lab = verdict; w.labCatalog = 'lab-cards/2'; }],
    ['wire signed out of class', w => { w.seed = {}; }], ['unknown hero', w => { w.heroId = 'none'; }],
    ['empty required kind', w => { w.pool.normal = []; }], ['missing kind', w => { delete w.pool.elite; }],
    ['null kind', w => { w.pool.event = null; }], ['not a string', w => { w.pool.normal[0] = 5; }],
    ['wrong kind', w => { w.pool.normal = [...w.pool.boss]; }],
    ['unknown printing', w => { w.pool.normal = ['tower/act2:f24/normal/ghost/base']; }],
    ['wrong case', w => { w.pool.normal = [w.pool.normal[0].toUpperCase()]; }],
    ['duplicate printing', w => { w.pool.event = [w.pool.event[0], ...w.pool.event]; }],
    ['noncanonical order', w => { w.pool.normal.reverse(); }],
    ['extra top-level key', w => { w.packIds = ['f21-1']; }], ['extra pool key', w => { w.pool.moves = []; }],
    ['wrong revision', w => { w.revision = 1; }],
    ['past journal bound', w => { w.commands = Array(MAX_CUSTOM_COMMANDS + 1).fill(['end']); w.revision = w.commands.length; }],
    ['bad command arity', w => { w.commands = [['node', 1]]; w.revision = 1; }],
    ['illegal command', w => { w.commands = [['node', 7, 0]]; w.revision = 1; }],
    ['malformed choice', w => { w.commands = [['choice', 'foo', 'bar', { upgrade: ['card-1', 'card-1'] }]]; w.revision = 1; }],
    ['noncanonical Lab', w => { w.labCatalog = 'lab-cards/1'; w.lab = { ...verdict, mechanicIds: ['verdict', 'cadence'] }; }],
    ['empty Lab', w => { w.labCatalog = 'lab-cards/1'; w.lab = { ...verdict, mechanicIds: [] }; }],
  ]) {
    const copy = structuredClone(wire);
    change(copy);
    const bytes = JSON.stringify(copy);
    assert.throws(() => cold(bytes), undefined, bad);
    assert.throws(() => deserializeCustom(bytes), undefined, bad);
  }
  const bytes = JSON.stringify(wire);
  assert.throws(() => cold(bytes.slice(0, -2)), SyntaxError);
  assert.throws(() => cold(bytes + ' '.repeat(CUSTOM_SNAPSHOT_LIMIT)), /1 MiB/);
  assert.throws(() => cold(bytes + 'é'.repeat(CUSTOM_SNAPSHOT_LIMIT / 2)), /1 MiB/);
  assert.equal(serializeCustom(initial), bytes);
});
