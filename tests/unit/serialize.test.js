import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRun, dispatch } from '../../src/engine/run.js';
import { deserializeState, replayRun, serializeState } from '../../src/engine/serialize.js';
import { attacking, chooseBlessing, fixtures, nodeAt, quickPack, select, skip, winQuickFight } from '../helpers.js';

function roundTrip(state) {
  const json = serializeState(state);
  const restored = deserializeState(json);
  assert.deepEqual(restored, state);
  assert.equal(serializeState(restored), json);
  assert.ok(Object.isFrozen(restored.registry));
  return restored;
}

test('snapshot round-trips base, altar, map, fight, rewards, every scene, victory and returned base', () => {
  const registry = fixtures(quickPack(21));
  const base = roundTrip(createRun({ seed: 'snapshot', registry }));
  const altar = roundTrip(select(base, 'portal-f21'));
  const map = roundTrip(chooseBlessing(altar, 'kiln-tithe'));
  const fight = roundTrip(select(map, nodeAt(map, 1, 'combat')));
  const reward = roundTrip(winQuickFight(fight));
  const ready = roundTrip(skip(reward));
  const event = roundTrip(select(ready, nodeAt(ready, 2, 'event')));
  const choiceId = event.path.at(-1).contentId === 'ash-toll' ? 'walk-on' : 'sell-scrap';
  const midpoint = roundTrip(dispatch(event, { type: 'CHOOSE_EVENT', choiceId }));
  const shop = roundTrip(select(midpoint, nodeAt(midpoint, 3, 'shop')));
  const removing = roundTrip(dispatch(shop, { type: 'REMOVE_CARD' }));
  roundTrip(dispatch(removing, { type: 'REMOVE_CARD', cardInstanceId: 'card-1' }));
  const chest = roundTrip(select(midpoint, nodeAt(midpoint, 3, 'treasure')));
  const opened = dispatch(chest, { type: 'OPEN_TREASURE' });
  const preRest = skip(winQuickFight(select(opened, nodeAt(opened, 4, 'combat'))));
  const rest = roundTrip(select(preRest, nodeAt(preRest, 5, 'rest')));
  const smith = roundTrip(dispatch(rest, { type: 'SMITH' }));
  const readyBoss = dispatch(smith, { type: 'SMITH', cardInstanceId: 'card-1' });
  const boss = roundTrip(select(readyBoss, nodeAt(readyBoss, 6, 'boss')));
  const bossReward = roundTrip(winQuickFight(boss));
  const victory = roundTrip(skip(bossReward));
  const returned = roundTrip(dispatch(victory, { type: 'RETURN_TO_BASE', seed: 12 }));
  assert.equal(returned.lastReceipt.outcome, 'victory');
});

test('defeat and previous receipt round-trip', () => {
  const pack = quickPack(21, pack => {
    pack.pools.enemies.normal.forEach(encounter => { encounter.enemies[0].intents = [attacking(90)]; });
  });
  const altar = select(createRun({ registry: fixtures(pack) }), 'portal-f21');
  const battle = select(chooseBlessing(altar, 'warm-anvil'), 'f21-r1-n0');
  const defeat = roundTrip(dispatch(battle, { type: 'END_TURN' }));
  assert.equal(defeat.phase, 'defeat');
  assert.equal(roundTrip(dispatch(defeat, { type: 'RETURN_TO_BASE' })).lastReceipt.hp, 0);
});

test('replay verifies byte-exact equivalence and resumed play across a snapshot', () => {
  const seed = 'replay';
  const actions = [
    { type: 'PLAY_CARD', cardInstanceId: 'portal', targetId: 'portal-f21' },
    { type: 'CHOOSE_BLESSING', blessingId: 'stoked-hearth' },
    { type: 'SELECT_NODE', nodeId: 'f21-r1-n0' },
    { type: 'END_TURN' },
    { type: 'END_TURN' },
  ];
  const initial = createRun({ seed });
  const expected = serializeState(actions.reduce(dispatch, initial));
  assert.equal(serializeState(replayRun(seed, actions)), expected);
  assert.equal(serializeState(replayRun(seed, actions, { expectedSnapshot: expected })), expected);
  assert.throws(() => replayRun('other-seed', actions, { expectedSnapshot: expected }), /equivalence failed/);
  assert.throws(() => replayRun(seed, [...actions, { type: 'SELECT_NODE', nodeId: 'f21-r6-n0' }]), /not legal/);
});

test('deserialize rejects malformed, incompatible and internally inconsistent snapshots', () => {
  const base = createRun();
  const combat = select(chooseBlessing(select(base, 'portal-f21'), 'warm-anvil'), 'f21-r1-n0');
  for (const invalid of ['{}', 'null', '[]', '{broken', null, base]) {
    assert.throws(() => deserializeState(invalid), /Invalid snapshot/);
  }
  const invalid = (state, corrupt, err) => {
    const parsed = JSON.parse(serializeState(state));
    corrupt(parsed);
    assert.throws(() => deserializeState(JSON.stringify(parsed)), err);
  };
  invalid(base, item => item.schemaVersion = '0.0.1', /incompatible schema version/);
  invalid(base, item => item.rng.state = -1, /RNG snapshot/);
  invalid(base, item => item.registry.pop() && item.registry.pop(), /missing base/);
  invalid(base, item => item.extra = true, /unknown field/);
  invalid(base, item => item.deck[0].cardId = 'absent', /unknown card/);
  invalid(base, item => item.deck[1].id = item.deck[0].id, /duplicate ID/);
  invalid(base, item => item.player.hp = 77, /hp/);
  invalid(base, item => item.player.gold = -1, /gold/);
  invalid(base, item => item.phase = 'victory', /base\/floor mismatch/);
  invalid(combat, item => item.combat.rng.state = (item.rng.state + 1) >>> 0, /RNG differs/);
  invalid(combat, item => item.combat.player.energy = null, /energy/);
  invalid(combat, item => item.combat.player.statuses.mystery = 1, /unknown field/);
  invalid(combat, item => item.combat.hand.pop(), /not partition/);
  invalid(combat, item => item.combat.enemies[0].intentIndex = 99, /intentIndex/);
  invalid(combat, item => item.graph.nodes[1].contentId = 'fake', /contentId/);
  invalid(combat, item => item.visitedNodeIds.pop(), /visited nodes/);
  invalid(combat, item => item.clearedFloors.push(21), /battle progress/);
  invalid(combat, item => item.scene = { type: 'combat' }, /unexpected scene/);
});
