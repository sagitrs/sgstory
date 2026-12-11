import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dispatchCustom } from '../../src/engine/custom-run.js';
import { deserializeCustom, serializeCustom } from '../../src/engine/custom-serialize.js';
import { DWARVEN_VEIN_DIG as v1, DWARVEN_VEIN_DIG_V2 as v2,
  SABOTEUR_MINE_GOALS as goals, validDigCommand } from '../../src/engine/dwarven-vein-dig.js';
import { chooseSabotage, dwarvenSaboteurDuel as kernel, mineRouteValue } from '../../src/engine/dwarven-saboteur-duel.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { deserializeTraveler, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { readTavern, tavernCodec } from '../../src/ui/tavern-storage.js';
import { chooseMiningAction, saboteurDeal, simulateMining } from '../fixtures/saboteur-policy.js';

const fixture = name => JSON.parse(readFileSync(new URL('../fixtures/goldens/' + name + '.json', import.meta.url), 'utf8'));
const golden = fixture('dwarven-dig-v1');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const publicView = kernel.publicView;
const place = (slot, cell, rot = 0) => ['mg-place', slot, cell, rot];

test('Clean-main Story and Sandbox mining roots reproduce the original projection and wire bytes', () => {
  for (const states of Object.values(golden.story)) {
    for (const { raw, pages, digest: expected } of Object.values(states)) {
      const options = { readPage: (_, i) => pages[i] };
      const state = deserializeTraveler(raw, options);
      assert.equal(digest(state), expected);
      assert.equal(serializeTraveler(state, options), raw);
    }
  }
  for (const schema of Object.values(golden.sandbox)) {
    for (const { open, mid, receipt } of Object.values(schema)) {
      for (const { raw, digest: expected } of [open, mid, receipt]) {
        const cold = deserializeCustom(raw, { cache: false });
        assert.equal(digest(cold), expected);
        assert.equal(serializeCustom(cold), raw);
        assert.equal(deserializeCustom(raw), cold);
      }
      const next = dispatchCustom(deserializeCustom(open.raw), place(0, 6));
      assert.equal(serializeCustom(next), mid.raw);
      assert.equal(digest(next), mid.digest);
    }
  }
});

test('Tavern reads original roots without a write and maintains independent mining ledgers', async () => {
  for (const { raw, digest: expected } of Object.values(golden.tavern)) {
    const wire = JSON.parse(JSON.parse(raw).snapshot);
    let reads = 0;
    const result = await readTavern({ getItem() { reads++; return raw; } },
      async () => ({ status: 'ready', generation: null }));
    assert.equal(reads, 2);
    assert.equal(result.raw, raw);
    const { state } = result;
    const ledger = Object.fromEntries(Object.keys(wire.ledger).map(id => [id, state.ledger[id]]));
    assert.equal(digest({ ...state, ledger }), expected);
    assert.equal(state.ledger[v2].played, 0);
    assert.deepEqual(tavernRules.validate(state), state);
  }
  const active = tavernCodec.decode(golden.tavern.mineActive.raw).run.state;
  assert.equal(tavernRules.replay(active.active).scene.view.cells.length, 20);
  const done = [place(0, 7), place(0, 8)].reduce(tavernRules.advance, active);
  assert.deepEqual(done, tavernCodec.decode(golden.tavern.mineLast.raw).run.state);
  const mixed = fixture('dwarven-dig-v2-tavern');
  const state = tavernCodec.decode(mixed.raw).run.state;
  assert.equal(digest(state), mixed.digest);
  assert.deepEqual(state.ledger[v1], done.ledger[v1]);
  assert.equal(state.ledger[v2].bests.bestGold, 22);
  assert.equal(tavernRules.replay(state.last).receipt.gameId, v2);
});

test('All Saboteur permutations deal, and the opening has 162 combinations without a softlock', () => {
  const enemyOrders = new Set(), veinOrders = new Set();
  for (let seed = 0; seed < 1024; seed++) {
    const game = saboteurDeal(seed);
    enemyOrders.add(JSON.stringify([game.faceUp, ...game.enemyDeck]));
    veinOrders.add(JSON.stringify(game.veins));
    assert.deepEqual(game.hand, ['tee', 'straight', 'survey']);
    assert.equal(game.deck[0], 'blast');
  }
  assert.equal(enemyOrders.size, 60);
  assert.equal(veinOrders.size, 6);
  const game = saboteurDeal(0);
  const view = publicView(game);
  const actions = view.hand.flatMap((card, slot) => [
    ...view.targets[slot].flatMap((cells, rot) => cells.map(cell =>
      card === 'survey' ? ['mg-survey', slot, cell] : place(slot, cell, rot))),
    ['mg-discard', slot],
  ]);
  assert.equal(actions.length, 18);
  let count = 0;
  const seenIntents = new Set();
  for (const cards of enemyOrders) {
    const [faceUp, ...enemyDeck] = JSON.parse(cards);
    if (seenIntents.has(faceUp)) continue;
    seenIntents.add(faceUp);
    for (const i of [0, 1, 2]) {
      const veins = [...game.veins.slice(i), ...game.veins.slice(0, i)];
      for (const action of actions) {
        const next = kernel.step({ ...game, faceUp, enemyDeck, veins }, action);
        assert.ok(mineRouteValue(next.board, {}).frontier);
        assert.ok(publicView(next).legal.some(verb => verb === 'mg-place' || verb === 'mg-blast'));
        count++;
      }
    }
  }
  assert.equal(count, 162);
});

test('Saboteur is public and deterministic, with the seed 4171 Gold counterfactual', () => {
  let game = saboteurDeal(4171);
  for (let i = 0; i < 4; i++) game = kernel.step(game, chooseMiningAction(publicView(game), 'tactical'));
  const action = chooseMiningAction(publicView(game), 'tactical');
  assert.deepEqual(action, place(1, 13));
  const [, , fresh] = action;
  const board = [...game.board];
  board[fresh] = 3;
  const unknown = { card: 'dead-end', cell: 2, rot: 3 };
  assert.deepEqual(chooseSabotage(board, {}, game.faceUp, fresh), unknown);
  assert.deepEqual(chooseSabotage(board, { 17: 'gold-vein' }, game.faceUp, fresh), { ...unknown, cell: 14 });
  assert.deepEqual(kernel.step(game, action).recap.at(-1), unknown);
  const before = publicView(game);
  for (let i = 0; i < 3; i++) {
    const unseen = { ...game, veins: [...game.veins.slice(i), ...game.veins.slice(0, i)],
      deck: [...game.deck].reverse(), enemyDeck: [...game.enemyDeck].reverse() };
    assert.deepEqual(publicView(unseen), before);
    assert.deepEqual(kernel.step(unseen, action).recap.at(-1), unknown);
  }
});

test('Reactions respect edge matching, connected paths, tool turns and settlement priority', () => {
  const game = { ...saboteurDeal(4171), faceUp: 'rockfall' };
  const first = kernel.step(game, place(0, 8));
  assert.deepEqual(first.recap, [{ card: 'rockfall', reason: 'no-target' }]);
  assert.equal(first.board[7], 15);
  assert.equal(first.board[8], 11);
  const fallen = kernel.step({ ...first, faceUp: 'rockfall' }, place(1, 9));
  assert.deepEqual(fallen.recap.at(-1), { card: 'rockfall', cell: 8 });
  assert.equal(publicView(fallen).cells[9].connected, false);
  assert.equal(publicView(fallen).cashoutGold, 0);
  const plugged = kernel.step({ ...game, faceUp: 'dead-end' }, place(0, 8));
  assert.equal(publicView(plugged).cells[9].kind, 'dead-end');
  assert.equal(mineRouteValue(plugged.board, {}).connected.has(9), false);
  assert.equal(kernel.allows(publicView(plugged), ['mg-blast', 0, 7]), false);
  const blasted = kernel.step(plugged, ['mg-blast', 0, 9]);
  assert.equal(blasted.board[9], 0);
  assert.equal(blasted.faceUp, plugged.faceUp);
  assert.deepEqual(blasted.recap, plugged.recap);
  assert.equal(kernel.settle(kernel.step(blasted, ['mg-cashout'])).receipt.gold, 4);
  assert.equal(kernel.settle(kernel.step(blasted, ['mg-forfeit'])).receipt.gold, 0);
  const twoPorts = [...game.board];
  twoPorts[1] = 6;
  twoPorts[8] = 11;
  assert.notEqual(chooseSabotage(twoPorts, {}, 'dead-end', null).cell, 2);
  const finalCard = { ...first, hand: ['straight', null, null], deck: [], faceUp: 'dead-end' };
  const exhausted = kernel.step(finalCard, ['mg-discard', 0]);
  assert.equal(exhausted.outcome, 'deep-cashout');
  assert.deepEqual(exhausted.recap, first.recap);
  finalCard.board = [...finalCard.board];
  finalCard.board[9] = 10;
  const hit = kernel.step(finalCard, place(0, 10));
  assert.equal(hit.outcome, game.veins[1]);
  assert.deepEqual(hit.recap, first.recap);
  assert.equal(validDigCommand(['mg-survey', 2, 17]), true);
  assert.equal(validDigCommand(['mg-survey', 2, 17], v1), false);
  assert.equal(validDigCommand(['mg-survey', 2, 14], v2), false);
  assert.equal(validDigCommand(place(0, 22), v1), false);
  const surveyed = kernel.step(game, ['mg-survey', 2, 5]);
  const second = kernel.step({ ...surveyed, hand: ['survey', ...surveyed.hand.slice(1)] }, ['mg-survey', 0, 11]);
  assert.equal(publicView(second).cells[17].vein, game.veins[2]);
  assert.equal(publicView(second).cells[17].deduced, true);
  assert.equal(second.faceUp, game.faceUp);
});

test('Paired 2,048-seed simulation matches the published production-kernel results', () => {
  const strategies = ['straight', 'tactical', 'early'];
  const sample = Object.fromEntries(strategies.map(policy => [policy,
    Array.from({ length: 2048 }, (_, i) => simulateMining(4096 + i, policy))]));
  const tally = runs => runs.reduce((result, { commands, outcome, gold }) => {
    const key = outcome.endsWith('cashout') ?
      (commands.at(-1)[0] === 'mg-cashout' ? 'cashout' : 'exhaust') : outcome;
    result[key] = (result[key] ?? 0) + 1;
    result.gold += gold;
    return result;
  }, { gold: 0 });
  assert.deepEqual(tally(sample.straight), { gold: 24024, 'gold-vein': 707, 'minor-ore': 690, 'cave-in': 86, cashout: 565 });
  assert.deepEqual(tally(sample.tactical), { gold: 28934, 'gold-vein': 934, 'minor-ore': 826, 'cave-in': 40, cashout: 237, exhaust: 11 });
  assert.deepEqual(tally(sample.early), { gold: 31090, 'gold-vein': 1045, 'minor-ore': 832, 'cave-in': 11, cashout: 150, exhaust: 10 });
  assert.deepEqual([4105, 4123].map(seed => [sample.tactical[seed - 4096].gold, sample.early[seed - 4096].gold]), [[9, 22], [22, 9]]);
});
