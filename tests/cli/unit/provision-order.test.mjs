import { test } from 'node:test';
import assert from 'node:assert/strict';
import game from '../../../src/cli/examples/provision-order.mjs';
import { Session } from '../../../src/cli/session.mjs';

const start = () => new Session(game, 42);
function choose(s, id) {
  const { revision, boundary } = s.frame();
  const result = s.choose(id, boundary);
  assert.equal(result.kind, 'accepted', JSON.stringify(result));
  assert.equal(result.revision, revision + 1);
}
function refused(s, id, boundary, code) {
  const before = s.snapshot();
  const frame = s.frame();
  const result = s.choose(id, boundary);
  assert.equal(result.kind, 'refused');
  assert.equal(result.code, code);
  assert.deepEqual(s.snapshot(), before);
  assert.deepEqual(s.frame(), frame);
}

test('provision quote commits only on payment and cannot be charged twice', () => {
  const s = start();
  const initial = s.snapshot();
  choose(s, 'order');
  assert.deepEqual(s.snapshot().state, { ...initial.state, order: { step: 'quantity' } });
  choose(s, 'two');
  assert.deepEqual(s.snapshot().state, { ...initial.state, order: { step: 'review', quantity: 2 } });
  const review = s.frame();
  choose(s, 'pay');
  const paid = s.snapshot();
  assert.deepEqual(paid.state, { coins: 0, packs: 2, stock: 0, order: null });
  assert.deepEqual(paid.rng, initial.rng);
  assert.deepEqual(paid.log.map(row => [row.revision, row.choice]), [[1, 'order'], [2, 'two'], [3, 'pay']]);
  refused(s, 'pay', review.boundary, 'STALE_ACTION');
  refused(s, 'pay', s.frame().boundary, 'UNKNOWN_CHOICE');
});

test('old pay and cancel inputs do not apply to a reselected or restored order', () => {
  const s = start();
  const idle = s.snapshot().state;
  choose(s, 'order');
  const first = s.frame();
  choose(s, 'cancel');
  assert.deepEqual(s.snapshot().state, idle);
  choose(s, 'order');
  refused(s, 'cancel', first.boundary, 'STALE_ACTION');
  choose(s, 'two');
  const oldReview = s.frame();
  choose(s, 'cancel');
  assert.deepEqual(s.snapshot().state, idle);
  choose(s, 'order');
  choose(s, 'one');
  refused(s, 'pay', oldReview.boundary, 'STALE_ACTION');
  const newReview = s.frame();
  s.restore(s.snapshot());
  assert.equal(s.frame().revision, newReview.revision);
  refused(s, 'pay', newReview.boundary, 'STALE_ACTION');
  choose(s, 'pay');
  assert.deepEqual(s.snapshot().state, { coins: 3, packs: 1, stock: 1, order: null });
});

test('a valid provision quote can lose stock before payment', () => {
  const s = start();
  choose(s, 'order');
  choose(s, 'two');
  const review = s.frame();
  assert.equal(review.view.choices.find(c => c.id === 'pay').enabled, true);
  choose(s, 'yield');
  refused(s, 'pay', review.boundary, 'STALE_ACTION');
  refused(s, 'pay', s.frame().boundary, 'CONDITION');
  assert.deepEqual(s.snapshot().state, { coins: 6, packs: 0, stock: 1, order: { step: 'review', quantity: 2 } });
  choose(s, 'cancel');
  choose(s, 'order');
  refused(s, 'two', s.frame().boundary, 'CONDITION');
  choose(s, 'one');
  choose(s, 'pay');
  assert.deepEqual(s.snapshot().state, { coins: 3, packs: 1, stock: 0, order: null });
});

test('unrestorable provision steps and partial settlements leave the session intact', () => {
  const s = start();
  choose(s, 'order');
  choose(s, 'one');
  const before = s.snapshot();
  const frame = s.frame();
  for (const change of [
    { order: { step: 'charging' } }, { order: { step: 'quantity', quantity: 1 } },
    { order: { step: 'review' } }, { order: { step: 'review', quantity: 3 } },
    { coins: 3 }, { stock: 0 }, { packs: 1, coins: 3, stock: 1 },
  ]) {
    const bad = { ...before, state: { ...before.state, ...change } };
    assert.throws(() => s.restore(bad), { code: 'GAME_STATE' });
    assert.deepEqual(s.snapshot(), before);
    assert.deepEqual(s.frame(), frame);
  }
});
