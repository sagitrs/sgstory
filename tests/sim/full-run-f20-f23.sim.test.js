import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseAction } from '../fixtures/climb-policy.js';
import { createRun, createRunReceipt, dispatch, getActionCards } from '../../src/engine/run.js';
import { deserializeState, replayRun, serializeState } from '../../src/engine/serialize.js';

const drop = (cardInstanceId, targetId) => ({ type: 'PLAY_CARD', cardInstanceId, targetId });
const done = state => ['victory', 'defeat'].includes(state.phase);

function simulate(seed, heroId) {
  const embark = drop(`embark-${heroId}`, 'portal-f21');
  let state = dispatch(createRun({ seed }), embark);
  let lowHp = 1;
  const actions = [embark];
  while (!done(state)) {
    if (actions.length >= 1000 || state.combat?.turn > 70) {
      return { softlock: `F${state.floor} ${state.phase} ${state.currentNodeId} on action ${actions.length}` };
    }
    const action = chooseAction(state);
    state = dispatch(state, action);
    actions.push(action);
    lowHp = Math.min(lowHp, state.player.hp / state.player.maxHp);
  }
  return { seed, state, actions, lowHp, receipt: createRunReceipt(state) };
}

for (const [heroId, name] of [['warrior', 'Warrior'], ['rogue', 'Rogue']]) test(`${name}: 50 seeded runs finish with a nontrivial victory rate`, t => {
  const runs = [];
  const crashes = [];
  const softlocks = [];
  const attempts = 50;
  for (let seed = 0; seed < attempts; seed++) {
    try {
      const result = simulate(seed, heroId);
      if (result.softlock) softlocks.push(`${seed}: ${result.softlock}`);
      else runs.push(result);
    } catch (error) {
      crashes.push(`${seed}: ${error.stack}`);
    }
  }

  const winners = runs.filter(run => run.receipt.outcome === 'victory');
  const losers = runs.filter(run => run.receipt.outcome === 'defeat');
  const reached = floor => runs.filter(({ receipt }) => receipt.floor >= floor).length;
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const avgHp = mean(winners.map(run => run.receipt.hp));
  const avgBattles = mean(runs.map(run => run.receipt.battlesWon));
  t.diagnostic(`${name}: ${winners.length}/${attempts} wins (${winners.length * 100 / attempts}%); ` +
    `reach F21/F22/F23/Victory: ${[reached(21), reached(22), reached(23), winners.length].join('/')}; ` +
    `avg winner HP ${avgHp.toFixed(2)}, avg battles won ${avgBattles.toFixed(2)}; ` +
    `avg lowest winner HP ${(100 * mean(winners.map(run => run.lowHp))).toFixed(2)}%; ` +
    `crashes ${crashes.length}, softlocks ${softlocks.length}`);
  assert.deepEqual(crashes, []);
  assert.deepEqual(softlocks, []);
  assert.equal(winners.length + losers.length, attempts);
  assert.ok(winners.length >= 13, `only ${winners.length} wins; expected at least 13`);

  for (const { seed, state, receipt } of runs) {
    assert.equal(receipt.heroId, heroId);
    if (receipt.outcome === 'victory') {
      assert.equal(receipt.floor, 23);
      assert.deepEqual(receipt.clearedFloors, [21, 22, 23]);
      assert.equal(receipt.path.at(-1).contentId, 'celestial-arbiter-fight');
    }
    assert.deepEqual(getActionCards(state).map(({ name, legalTargets }) => [name, legalTargets]), [['Return to Floor 20', ['base']]]);
    const base = dispatch(state, drop('return-to-base', 'base'));
    assert.deepEqual(base, { ...createRun({ seed, heroId }), lastReceipt: receipt });
    assert.deepEqual(deserializeState(serializeState(base)), base);
  }

  for (const { seed, state, actions } of runs) {
    assert.equal(serializeState(replayRun(seed, actions)), serializeState(state), `midpoint replay of seed ${seed}`);
  }
  for (const sample of [winners[0], winners.at(-1), losers[0], losers.at(-1)].filter(Boolean)) {
    const { seed, state, actions, receipt } = sample;
    const snapshot = serializeState(state);
    assert.equal(serializeState(replayRun(seed, actions, { expectedSnapshot: snapshot })), snapshot);
    const base = dispatch(state, drop('return-to-base', 'base'));
    assert.equal(serializeState(replayRun(seed, [...actions, drop('return-to-base', 'base')])), serializeState(base));
    assert.deepEqual(base.lastReceipt, receipt);
  }
});
