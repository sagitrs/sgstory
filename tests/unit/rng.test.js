import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRng, restoreRng, serializeRng } from '../../src/engine/rng.js';

test('mulberry32 stream is repeatable for integer and string seeds', () => {
  const stream = seed => {
    const rng = createRng(seed);
    return Array.from({ length: 16 }, () => rng.nextFloat());
  };
  for (const seed of [0, -37, 2 ** 45 + 37, 'cinders', '🜂']) {
    assert.deepEqual(stream(seed), stream(seed));
    assert.ok(stream(seed).every(value => value >= 0 && value < 1));
  }
  assert.notDeepEqual(stream('7'), stream(7));
  assert.notDeepEqual(stream(3), stream(2 ** 32 + 3));
  const rng = createRng(0);
  assert.deepEqual(Array.from({ length: 4 }, () => rng.nextInt(0, 0xffffffff)),
    [2916038506, 523048625, 1189289894, 3091637245]);
});

test('PRNG JSON round-trip resumes at the exact next draw and does not alias', () => {
  const rng = createRng('ceramic');
  rng.nextFloat();
  rng.nextInt(-30, 120);
  const snapshot = JSON.parse(JSON.stringify(serializeRng(rng)));
  const restored = restoreRng(snapshot);
  snapshot.state = 0;
  for (let i = 0; i < 10; i++) assert.equal(rng.nextInt(12, 20), restored.nextInt(12, 20));
  assert.deepEqual(serializeRng(rng), restored.serialize());
});

test('deterministic shuffle copies its input; weighted selection ignores zero weights', () => {
  const items = Object.freeze([1, 2, 3, 4, 5, 6]);
  const rng = createRng(37);
  const shuffled = rng.shuffle(items);
  assert.notEqual(shuffled, items);
  assert.deepEqual(shuffled, createRng(37).shuffle(items));
  assert.deepEqual(items, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(shuffled.toSorted(), items);
  assert.equal(rng.pickWeighted([{ item: 'a', weight: 0 }, { item: 'b', weight: 4 }]), 'b');
  assert.ok(items.includes(rng.pick(items)));
  assert.equal(rng.nextInt(-4, -4), -4);
  const interval = new Set(Array.from({ length: 100 }, () => rng.nextInt(-1, 1)));
  assert.deepEqual(interval, new Set([-1, 0, 1]));
});

test('PRNG rejects malformed seeds, state, ranges, and empty or invalid choices', () => {
  const rng = createRng(3);
  for (const seed of [null, NaN, Infinity, 1.5, {}, 2 ** 53]) assert.throws(() => createRng(seed), /seed/i);
  for (const state of [null, {}, { state: 0, extra: 1 }, { state: -1 }, { state: 2 ** 32 }, { state: '0' }]) {
    assert.throws(() => restoreRng(state), /RNG snapshot/);
  }
  assert.throws(() => rng.nextInt(2, 1), /range/);
  assert.throws(() => rng.nextInt(0, 2 ** 32), /range/);
  assert.throws(() => rng.pick([]), /empty/);
  assert.throws(() => rng.pickWeighted([{ item: 'a', weight: -1 }]), /weighted/);
  assert.throws(() => rng.pickWeighted([{ item: 'a', weight: 0 }]), /positive/);
});
