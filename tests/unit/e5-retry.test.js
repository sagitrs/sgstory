import assert from 'node:assert/strict';
import test from 'node:test';
import { tavernRules } from '../../src/engine/tavern.js';
import { deepFreeze } from '../../src/engine/types.js';
import { assertFreshTavernTable, beginRetry } from '../../src/ui/tavern-retry.js';
import { claim } from '../fixtures/pantheon-cup.js';
import { cup, finishCup, forge, perfectForge, table } from '../fixtures/tavern.js';

const forgeLast = { ...table(forge, 16), commands: [...perfectForge, ['mg-claim', 'skip']] };
const cupLast = { ...table(cup, 499), xpStart: 0, commands: [...claim.commands, ['mg-claim', 'gold']] };
const digLast = { ...table('dwarven-vein-dig/2', 0), commands: [
  ['mg-place', 0, 8, 0], ['mg-survey', 2, 11], ['mg-place', 1, 9, 0], ['mg-blast', 0, 10],
  ['mg-survey', 2, 5], ['mg-place', 2, 10, 3], ['mg-place', 0, 16, 0],
] };
const drinks = (count, choice) => Array.from({ length: count }, () => ['mg-drink', choice]);
const oldCup = { ...table('kiln-cup-duel/1'), commands: drinks(4, 'keeper') };
const oldDig = { ...table('dwarven-vein-dig/1'), commands: [6, 7, 8].map(cell => ['mg-place', 0, cell, 0]) };

for (const [last, branch] of [
  [forgeLast, [['mg-peek'], ['mg-coal'], ['mg-take-out']]],
  [cupLast, [...claim.commands, ['mg-claim', tavernRules.replay({ ...cupLast, commands: claim.commands }).scene.view.prize.id]]],
  [digLast, [digLast.commands[0], ['mg-cashout']]],
  [oldCup, drinks(2, 'self')],
  [oldDig, [['mg-cashout']]],
]) {
  test(last.gameId + ' reproduces each public view and receipt and allows a distinct legal result', () => {
    const bytes = JSON.stringify(last);
    const retry = beginRetry(deepFreeze(last));
    const original = tavernRules.replay(last).receipt;
    const start = retry.read();
    assert.equal(start.retry, true);
    assert.equal(start.badge, '复盘 · 不计分 / Replay · Unscored');
    assert.deepEqual(start.table, { ...last, commands: [] });
    assert.ok(Object.isFrozen(start.view.legal));
    assert.ok(Object.isFrozen(start.originalReceipt));
    assert.deepEqual(start.originalReceipt, original);
    for (const [index, command] of last.commands.entries()) {
      const prior = retry.getToken();
      const move = [...command];
      const next = retry.step(move, prior);
      move[0] = 'changed';
      assert.notEqual(prior, retry.getToken());
      assert.equal(next, retry.read());
      assert.ok(Object.isFrozen(next) && Object.isFrozen(next.commands.at(-1)));
      assert.equal(next.stepCount, index + 1);
      assert.equal(next.diverged, false);
      assert.equal(next.keptGain, 0);
      const commands = last.commands.slice(0, index + 1);
      assert.deepEqual(next.commands, commands);
      const expected = tavernRules.replay({ ...last, commands });
      assert.deepEqual(next.view, expected.scene?.view ?? null);
      assert.deepEqual(next.receipt, expected.receipt ?? null);
    }
    assert.deepEqual(retry.read().receipt, original);
    assert.throws(() => retry.step(['mg-forfeit']), /Completed/);
    retry.dispose();

    const other = beginRetry(last);
    for (const command of branch) other.step(command);
    const result = other.read();
    assert.equal(result.diverged, true);
    assert.equal(result.keptGain, 0);
    assert.deepEqual(result.originalReceipt, original);
    assert.ok(result.receipt);
    assert.deepEqual(result.receipt, tavernRules.replay({ ...last, commands: branch }).receipt);
    assert.notDeepEqual(result.receipt, original);
    other.dispose();
    assert.equal(JSON.stringify(last), bytes);
  });
}

test('trained cup uses the original XP and leaves official state and write APIs untouched', t => {
  const state = deepFreeze(finishCup(finishCup(null, 0), 6, 'rogue'));
  const bytes = JSON.stringify(state);
  const write = t.mock.fn(() => assert.fail('Official API called'));
  const storage = { setItem: write, removeItem: write, clear: write, getItem: write };
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else delete globalThis.localStorage;
  });
  const retry = beginRetry(state.last, { active: state.active, storage, store: write, commit: write, publish: write });
  assert.equal(retry.read().table.xpStart, 18);
  for (const command of state.last.commands) retry.step(command);
  assert.equal(retry.read().receipt.xpStart, 18);
  assert.deepEqual(retry.read().receipt, retry.read().originalReceipt);
  retry.dispose();
  assert.equal(JSON.stringify(state), bytes);
  assert.equal(write.mock.callCount(), 0);
});

test('admission requires a verified terminal record, the right XP schema and no active table', () => {
  const { xpStart, ...missingXP } = cupLast;
  for (const invalid of [null, undefined, {}, table(), missingXP, { ...cupLast, xpStart: 101 },
    { ...forgeLast, xpStart }, { ...forgeLast, tableId: '' }, { ...forgeLast, seed: -1 },
    { ...forgeLast, practiceRules: 'other' }, { ...forgeLast, practiceJobId: null },
    { ...forgeLast, commands: [['mg-claim', 'skip']] }, { ...forgeLast, commands: perfectForge }]) {
    assert.throws(() => beginRetry(invalid), TypeError);
  }
  assert.throws(() => beginRetry(forgeLast, { active: table() }), /Active/);
  assert.throws(() => beginRetry(forgeLast, { isStale: () => true }), /Stale/);
  assert.throws(() => beginRetry(forgeLast, { signal: AbortSignal.abort() }), /Stale/);
});

test('invalid, duplicate and delayed commands preserve the last accepted projection and token', () => {
  const retry = beginRetry(forgeLast);
  const first = retry.getToken();
  const coal = ['mg-coal'];
  const before = retry.step(coal);
  const token = retry.getToken();
  assert.equal(before.diverged, true);
  assert.throws(() => retry.step(coal), /Duplicate/);
  assert.throws(() => retry.step(['mg-coal'], first), /Stale/);
  for (const bad of [null, 'mg-coal', [], ['mg-claim', 'skip'], ['mg-coal', 1],
    Object.assign(['mg-coal'], { extra: true }), ['unknown']]) {
    assert.throws(() => retry.step(bad), TypeError);
    assert.equal(retry.read(), before);
    assert.equal(retry.getToken(), token);
  }
  assert.equal(retry.step(['mg-coal'], token).diverged, true);
});

test('a reentrant step is blocked and invalidation during verification discards the candidate', () => {
  let checks = 0, retry;
  retry = beginRetry(forgeLast, { isStale() {
    checks++;
    if (checks === 2) assert.throws(() => retry.step(['mg-coal']), /in progress/);
    return checks === 3;
  } });
  assert.throws(() => retry.step(['mg-peek']), /Stale/);
  assert.equal(retry.read().disposed, true);
});

for (const reason of ['dispose', 'abort', 'revision']) {
  test(reason + ' clears the session permanently', () => {
    const controller = new AbortController();
    let revision = 7;
    const retry = beginRetry(forgeLast, { signal: controller.signal, isStale: () => revision !== 7 });
    assert.ok(retry.isActive());
    retry.step(['mg-peek']);
    if (reason === 'dispose') retry.dispose();
    if (reason === 'abort') controller.abort();
    if (reason === 'revision') revision++;
    assert.throws(() => retry.step(['mg-coal']), /Stale/);
    revision = 7;
    const empty = retry.read();
    assert.equal(empty.disposed, true);
    assert.equal(empty.stepCount, 0);
    assert.deepEqual(empty.commands, []);
    for (const key of ['table', 'view', 'receipt', 'originalReceipt']) assert.equal(empty[key], null);
    assert.equal(retry.isActive(), false);
    assert.equal(retry.getToken(), null);
    retry.dispose();
    assert.equal(retry.read(), empty);
  });
}

test('formal play again requires both a fresh seed and a fresh table ID', () => {
  const next = table(forge, 17);
  assert.equal(assertFreshTavernTable(next, null), next);
  assert.equal(assertFreshTavernTable(next, forgeLast), next);
  assert.throws(() => assertFreshTavernTable({ ...next, seed: forgeLast.seed }, forgeLast), TypeError);
  assert.throws(() => assertFreshTavernTable({ ...next, tableId: forgeLast.tableId }, forgeLast), TypeError);
});
