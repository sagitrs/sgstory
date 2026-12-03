import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dispatchWithOutcome } from '../../src/engine/run.js';
import { deepFreeze } from '../../src/engine/types.js';
import { deriveCombatImpact } from '../../src/ui/combat-impact.js';
import { proportionsFixtures } from '../fixtures/proportions.js';

const { states } = proportionsFixtures();
const end = { type: 'END_TURN' };
const attack = (amount, hits = 1) => ({ type: 'attack', amount, hits });
const buff = { type: 'status', status: 'strength', amount: 1 };
const wait = [];
const setup = (intents = [wait], hp = 30) => {
  const state = structuredClone(states.combat);
  state.player.hp = state.combat.player.hp = hp;
  state.combat.modifiers = [];
  state.combat.player.block = 0;
  state.combat.player.statuses = {};
  state.combat.hand = [];
  state.combat.enemies = state.combat.enemies.slice(0, intents.length);
  state.combat.nextEnemyId = intents.length + 1;
  state.combat.enemies.forEach((enemy, index) => {
    enemy.definition = { ...enemy.definition, id: 'same-definition', intents: [{ effects: intents[index] }] };
    Object.assign(enemy, { intentIndex: 0, statuses: {}, block: 0, hp: 20 });
  });
  return state;
};
function card(state, effects, targetMode = 'single-enemy', targetId = 'enemy-1') {
  state.combat.cards.push({ id: 'cue-test', name: 'Cue test', type: 'attack', targetMode, flags: {}, cost: 0, effects });
  state.combat.hand.push({ id: 'test-instance', cardId: 'cue-test', upgraded: false });
  return { type: 'PLAY_CARD', cardInstanceId: 'test-instance', targetId: targetMode === 'single-enemy' ? targetId : null };
}
function cues(before, command = end) {
  const { state: after, outcome } = dispatchWithOutcome(before, command);
  const bytes = JSON.stringify([before, after, outcome]);
  const rng = JSON.stringify([before.rng, before.combat.rng, after.rng, after.combat?.rng]);
  [before, after, outcome].forEach(deepFreeze);
  const impact = deriveCombatImpact(before, after, outcome);
  assert.deepEqual(deriveCombatImpact(before, after, outcome), impact);
  assert.equal(JSON.stringify([before, after, outcome]), bytes);
  assert.equal(JSON.stringify([before.rng, before.combat.rng, after.rng, after.combat?.rng]), rng);
  return { ...impact, after, outcome };
}
const pill = (id, kind, amount) => ({ id, kind, ...(amount !== undefined && { amount }) });
const lunge = (id, targets, direction, distance, delay = 0) => ({ id, targets, direction, distance, delay });
const heroHits = (targets, direction = 'toward') => lunge('player', targets, direction, 8);
const hurtHero = (id, delay = 0) => lunge(id, ['player'], 'toward', 7, delay);

test('impact accepts only committed combat commands and checks trace against visible actor values', () => {
  const before = setup();
  const { after, outcome } = cues(before, card(before, [attack(6)]));
  const empty = { pills: [], lunges: [], pulses: [], fallen: [] };
  for (const [from, to, result] of [[states.map, after, outcome], [before, before, outcome], [before, after, null],
    [before, after, { ...outcome, action: { type: 'SELECT_NODE' } }]]) {
    assert.deepEqual(deriveCombatImpact(from, to, result), empty);
  }
  const mismatch = structuredClone(after);
  mismatch.combat.enemies[0].hp++;
  assert.deepEqual(deriveCombatImpact(before, mismatch, outcome), empty);
  mismatch.combat.player.block++;
  assert.deepEqual(deriveCombatImpact(before, mismatch, outcome), empty);
});

test('Strike, partial and full block use effective HP and positive absorbed damage', () => {
  for (const [block, expected] of [[0, pill('enemy-1', 'damage', -6)], [2, pill('enemy-1', 'damage', -4)],
    [6, pill('enemy-1', 'blocked')]]) {
    const before = setup();
    before.combat.enemies[0].block = block;
    const { pills, lunges, pulses, fallen } = cues(before, card(before, [attack(6)]));
    assert.deepEqual(pills, [expected]);
    assert.deepEqual(lunges, [heroHits(['enemy-1'])]);
    assert.deepEqual([pulses, fallen], [[], []]);
  }
  const whiff = setup();
  whiff.combat.player.statuses.weak = 1;
  assert.deepEqual(cues(whiff, card(whiff, [attack(1)])).pills, []);
  const status = setup();
  assert.deepEqual(cues(status, card(status, [{ ...buff, target: 'target' }])).pills, []);
});

test('actual block gain, no reset/expiry/spend cue, capped heal and signed net HP', () => {
  const block = { type: 'block', amount: 8 };
  const heal = { type: 'heal', amount: 6 };
  const guard = setup();
  assert.deepEqual(cues(guard, card(guard, [block], 'self')).pills, [pill('player', 'block', 8)]);
  const expiry = setup([[attack(4)]]);
  expiry.combat.player.block = 8;
  expiry.combat.enemies[0].block = 6;
  assert.deepEqual(cues(expiry).pills, []);
  const newGuard = setup([[{ type: 'block', amount: 4 }]]);
  newGuard.combat.enemies[0].block = 8;
  assert.deepEqual(cues(newGuard).pills, [pill('enemy-1', 'block', 4)]);
  const capped = setup([wait], 78);
  assert.deepEqual(cues(capped, card(capped, [block, heal], 'self')).pills, [pill('player', 'heal', 2)]);
  const full = setup([wait], 80);
  assert.deepEqual(cues(full, card(full, [heal], 'self')).pills, []);
  const mixed = setup();
  mixed.combat.enemies[0].statuses.thorns = 9;
  const net = cues(mixed, card(mixed, [attack(6), heal]));
  assert.deepEqual(net.pills, [pill('enemy-1', 'damage', -6), pill('player', 'damage', -3)]);
  assert.deepEqual(net.pulses, [{ id: 'player', kind: 'thorns', delay: 60 }]);
});

test('AoE uses instance IDs and sums only resolved multi-hits capped by remaining HP', () => {
  const before = setup([wait, wait, wait]);
  Object.assign(before.combat.enemies[0], { block: 1, hp: 7 });
  Object.assign(before.combat.enemies[2], { hp: 0 });
  const { pills, lunges, fallen } = cues(before, card(before, [attack(4, 2)], 'all-enemies'));
  assert.deepEqual(pills, [pill('enemy-1', 'damage', -7), pill('enemy-2', 'damage', -8)]);
  assert.deepEqual(lunges, [heroHits(['enemy-1', 'enemy-2'], 'up')]);
  assert.deepEqual(fallen, ['enemy-1']);
  const single = setup();
  assert.deepEqual(cues(single, card(single, [attack(3, 2)])).lunges, [heroHits(['enemy-1'], 'up')]);
});

test('last-enemy kill and early defeat from Thorns never animate skipped hits/targets', () => {
  const before = setup();
  before.combat.enemies[0].hp = 3;
  let result = cues(before, card(before, [attack(20, 4)]));
  assert.equal(result.after.combat, null);
  assert.equal(result.after.phase, 'reward');
  assert.deepEqual(result.pills, [pill('enemy-1', 'damage', -3)]);
  assert.deepEqual(result.fallen, ['enemy-1']);
  const lethal = setup([wait, wait], 2);
  lethal.combat.enemies[0].statuses.thorns = 5;
  result = cues(lethal, card(lethal, [attack(4, 3)], 'all-enemies'));
  assert.equal(result.after.combat, null);
  assert.equal(result.after.phase, 'defeat');
  assert.deepEqual(result.pills, [pill('enemy-1', 'damage', -4), pill('player', 'thorns', -2)]);
  assert.deepEqual(result.lunges, [heroHits(['enemy-1'], 'up')]);
  assert.deepEqual(result.fallen, ['player']);
});

test('End Turn orders proven sources, reports one hero total, and excludes mixed/buff intents', () => {
  const ordinary = cues(setup([[attack(5)]]));
  assert.deepEqual(ordinary.outcome.facts, []);
  assert.deepEqual(ordinary.lunges, [hurtHero('enemy-1')]);
  assert.deepEqual(ordinary.pills, [pill('player', 'damage', -5)]);
  const two = cues(setup([[attack(4)], [buff], [attack(6)]]));
  assert.deepEqual(two.lunges, [hurtHero('enemy-1'), hurtHero('enemy-3', 100)]);
  assert.deepEqual(two.pills, [pill('player', 'damage', -10)]);
  const mixed = cues(setup([[attack(4), buff]]));
  assert.deepEqual(mixed.lunges, []);
  assert.deepEqual(mixed.pills, [pill('player', 'damage', -4)]);
  const three = cues(setup([[attack(3)], [attack(4)], [attack(5)]]));
  assert.deepEqual(three.lunges, [hurtHero('enemy-1'), hurtHero('enemy-2', 100), hurtHero('enemy-3', 200)]);
});

test('End Turn distinguishes Burn and Poison only with proof; ambiguous loss is not counted twice', () => {
  const burn = { id: 'temp-1', cardId: 'cinder-burn', upgraded: false };
  const before = setup();
  before.combat.hand.push(burn);
  assert.deepEqual(cues(before).pills, [pill('player', 'burn', -2)]);
  const mixed = setup([[attack(4)]]);
  mixed.combat.hand.push(burn);
  assert.deepEqual(cues(mixed).pills, [pill('player', 'damage', -6)]);
  const poison = setup();
  poison.combat.player.statuses.poison = 3;
  poison.combat.enemies[0].statuses.poison = 4;
  const ticks = cues(poison);
  assert.deepEqual(ticks.pills, [pill('enemy-1', 'poison', -4), pill('player', 'poison', -3)]);
  assert.deepEqual(ticks.lunges, []);
  const fatal = setup([wait], 2);
  fatal.combat.player.statuses.poison = 3;
  assert.deepEqual(cues(fatal).pills, [pill('player', 'poison', -2)]);
  const last = setup([[attack(9)]]);
  Object.assign(last.combat.enemies[0], { hp: 2, statuses: { poison: 3 } });
  const lethalTick = cues(last);
  assert.equal(lethalTick.after.combat, null);
  assert.deepEqual(lethalTick.pills, [pill('enemy-1', 'poison', -2)]);
  assert.deepEqual(lethalTick.lunges, []);
});

test('End Turn attributes retaliation without inventing a counter-lunge; skips dead foes and summons', () => {
  const before = setup([[attack(4)], [attack(9)], [{ type: 'summon', enemyId: 'summoned' }]]);
  before.combat.player.statuses.thorns = 3;
  Object.assign(before.combat.enemies[1], { hp: 1, statuses: { poison: 2 } });
  before.combat.summons = [{ id: 'summoned', maxHp: 20, intents: [{ effects: [attack(12)] }] }];
  const { after, pills, lunges, pulses, fallen } = cues(before);
  assert.equal(after.combat.enemies.at(-1).id, 'enemy-4');
  assert.deepEqual(pills, [pill('enemy-1', 'thorns', -3), pill('enemy-2', 'damage', -1), pill('player', 'damage', -4)]);
  assert.deepEqual(pulses, [{ id: 'enemy-1', kind: 'thorns', delay: 60 }]);
  assert.deepEqual(lunges, [hurtHero('enemy-1')]);
  assert.deepEqual(fallen, ['enemy-2']);
});

test('fatal enemy fact proves its source, not later attacks or a guessed damage split', () => {
  const before = setup([[attack(2)], [buff, attack(9)], [attack(9)]], 5);
  const { after, pills, lunges, fallen } = cues(before);
  assert.equal(after.combat, null);
  assert.equal(after.phase, 'defeat');
  assert.deepEqual(pills, [pill('player', 'damage', -5)]);
  assert.deepEqual(lunges, [hurtHero('enemy-2')]);
  assert.deepEqual(fallen, ['player']);
  const burn = setup([[attack(9)]], 1);
  burn.combat.hand.push({ id: 'temp-1', cardId: 'cinder-burn', upgraded: false });
  assert.deepEqual(cues(burn).lunges, []);
});
