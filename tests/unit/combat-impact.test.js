import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dispatchWithOutcome } from '../../src/engine/run.js';
import { deepFreeze } from '../../src/engine/types.js';
import { deriveCombatImpact, deriveStoryImpact } from '../../src/ui/combat-impact.js';
import { mountCombatImpact } from '../../src/ui/combat-impact-view.js';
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

const play = { type: 'PLAY_CARD', targetId: 'enemy-1', cardInstanceId: 'card-11' };
function hit(ordinal, hp0, raw = 4, b0 = 0, targetId = 'enemy-1', sourceId = 'player') {
  const blocked = Math.min(b0, raw);
  const hpLoss = Math.min(hp0, raw - blocked);
  return { kind: 'attack', ordinal, raw, hp0, hp1: hp0 - hpLoss, b0, b1: b0 - blocked,
    blocked, hpLoss, targetId, sourceId };
}
const incoming = (block, raw = 8) => hit(0, 80, raw, block, 'player', 'enemy-1');
const twin = [hit(0, 33), hit(1, 29)];
function story(contacts, { action = play, pace = 'standard', reduced, ...extra } = {}) {
  return deriveStoryImpact(deepFreeze({ event: { action }, evidence: { contacts, verified: true, ...extra }, pace, reduced }));
}
const attacks = plan => plan.frames.filter(f => f.kind === 'attack');
const ids = plan => plan.sounds.map(s => s.id);

for (const [pace, fast] of [['standard', false], ['fast', true]]) {
  test(pace + ' W0 steps, sounds and hard window are independent of the legacy contact key', () => {
    const plan = story(twin, { pace });
    const [first, second] = fast ? [32, 74] : [135, 235];
    assert.equal(plan.durationMs, fast ? 95 : 375);
    assert.deepEqual(plan.frames.map(f => f.ms), [0, fast ? 0 : 60, first, second]);
    assert.equal(plan.frames[0].fly, !fast);
    assert.deepEqual(attacks(plan).map(f => [f.ordinal, f.hp, f.label, f.heavy]),
      [[0, 29, '−4', false], [1, 25, '−4', true]]);
    assert.deepEqual(plan.sounds.map(s => [s.id, s.ms, s.short]),
      [['combat.play', 0, fast], ['combat.cut1', first, fast], ['combat.cut2', second, fast]]);
    assert.ok(second - first >= (fast ? 32 : 70));
    const many = story(Array.from({ length: 5 }, (_, i) => hit(i, 33 - i * 4)), { pace });
    assert.deepEqual(attacks(many).map(f => f.ms), fast ? [18, 33, 48, 63, 78] : [105, 152.5, 200, 247.5, 295]);
    const lethal = story([hit(0, 2), hit(1, 0)], { pace });
    assert.deepEqual(attacks(lethal).map(f => [f.ms, f.hp, f.label]), [[first, 0, '−2']]);
    assert.deepEqual(ids(lethal), ['combat.play', 'combat.cut1']);
  });

  test(pace + ' smoke plays only observed gain, then END spends it', () => {
    const block = { ordinal: 0, kind: 'block', sourceId: 'player', targetId: 'player', hp0: 70, hp1: 70,
      b0: 0, b1: 7, raw: null, blocked: null, hpLoss: 0 };
    const plan = story([block], { pace, cues: [{ cardId: 'smoke-step', intent0: 8, intent1: 6 }] });
    assert.deepEqual(plan.frames.slice(1).map(f => f.ms), fast ? [12, 25, 50] : [55, 100, 185]);
    assert.deepEqual(ids(plan), ['combat.play', 'combat.evade', 'combat.block']);
    assert.equal(plan.frames[2].label, 'Weak 8 → 6');
    assert.equal(plan.frames[3].zh, '+7 甲 · 预计全挡');
    assert.deepEqual(attacks(plan), []);
    const [contact] = attacks(story([hit(0, 70, 6, 7, 'player', 'enemy-1')], { action: end, pace }));
    assert.deepEqual([contact.hp, contact.block, contact.zh, contact.label], [70, 1, '全挡 6 · 余 1', 'Blocked 6 · 1 left']);
  });

  test(pace + ' F29 requires actual injection and source-specific bell evidence', () => {
    const source = { kind: 'enemy', id: 'horn-vigil', enemyInstanceId: 'enemy-1' };
    const inject = { operation: 'inject', cardId: 'doubt', cardInstanceId: 'temp-1', pile: 'discardPile', source };
    const plan = story([], { action: end, pace, cues: [inject] });
    assert.deepEqual(plan.frames.map(f => f.ms), fast ? [12, 76] : [70, 270]);
    assert.equal(plan.frames[0].anchor, 'enemy-1');
    assert.deepEqual(story([], { action: end, cues: [{ ...inject, operation: 'immune' }] }).frames, []);
    const contacts = [incoming(0, 5), hit(1, 75, 5, 0, 'player', 'enemy-1')];
    const options = { action: end, pace, cues: [{ source }] };
    const bells = story(contacts, options);
    assert.deepEqual(attacks(bells).map(f => [f.bellIndex, f.hp]), [[1, 75], [2, 70]]);
    assert.deepEqual(bells.sounds.filter(s => s.id === 'combat.bell').map(s => s.ms), fast ? [32, 74] : [135, 235]);
    assert.ok(!ids(bells).some(id => id.includes('cut')));
    assert.equal(story(contacts, { ...options, reduced: true }).frames[0].zh, '5+5 · 两击');
    assert.ok(!ids(story(contacts, { action: end })).includes('combat.bell'));
  });
}

test('shield absorption, break and real loss use the same instant, never a zero-block break', () => {
  const full = story([hit(0, 33, 6, 7)]);
  assert.equal(attacks(full)[0].label, 'Block 6 · 1 left');
  assert.ok(ids(full).includes('combat.block'));
  for (const [block, label, secondary, sounds] of [
    [8, '挡 8 · 破盾', '', ['combat.break']],
    [5, '挡 5', '−3 HP', ['combat.break', 'combat.leak']],
    [0, '−8', '', ['combat.leak']],
  ]) {
    const plan = story([incoming(block)], { action: end });
    const [f] = attacks(plan);
    assert.deepEqual([f.zh, f.secondary, f.block, f.hp, f.broken], [label, secondary, 0, 72 + block, block > 0]);
    assert.deepEqual(ids(plan), ['combat.cut1', ...sounds]);
    assert.ok(plan.sounds.every(s => s.ms === f.ms));
  }
});

test('enemy starts stagger in standard and preserve order on a shared fast frame', () => {
  const contacts = [incoming(3), hit(1, 75, 7, 0, 'player', 'enemy-2')];
  for (const pace of ['standard', 'fast']) {
    const plan = story(contacts, { action: end, pace });
    assert.deepEqual(attacks(plan).map(f => [f.ms, f.hp]), [[pace === 'fast' ? 32 : 135, 75], [pace === 'fast' ? 32 : 395, 68]]);
    assert.equal(plan.durationMs, pace === 'fast' ? 95 : 635);
  }
  const sweep = story([hit(0, 10), hit(1, 10, 4, 0, 'enemy-2')]);
  assert.deepEqual(sweep.sounds.slice(1).map(s => s.pan), [-.35, .35]);
});

test('poison lethal and thorns bind only to resolved entities', () => {
  const tick = { ...hit(0, 2), sourceId: null, kind: 'poison' };
  const plan = story([tick, incoming(0)], { action: end });
  assert.deepEqual(ids(plan), ['combat.poison']);
  assert.equal(plan.frames[0].ms, plan.sounds[0].ms);
  const reflect = story([twin[0], { ...incoming(0), kind: 'thorns', ordinal: 1 }]);
  assert.equal(reflect.frames.at(-1).targetId, 'player');
  assert.equal(reflect.frames.at(-1).ms, 135);
  assert.ok(ids(reflect).includes('combat.leak'));
});

test('failed reconciliation discards the entire trace and reduced keeps one static total', () => {
  const changes = [{ targetId: 'enemy-1', hp0: 33, hp1: 26, b0: 2, b1: 0 }];
  const plan = story(twin, { verified: false, changes, summary: 'net' });
  assert.equal(plan.summary, 'net');
  assert.deepEqual(plan.frames.map(f => [f.kind, f.hp, f.label]), [['net', 26, '−7 HP']]);
  assert.deepEqual(ids(plan), ['combat.play']);
  const reduced = story(twin, { reduced: true });
  assert.deepEqual(ids(reduced), ['confirm']);
  assert.equal(reduced.durationMs, 0);
  assert.deepEqual(reduced.frames.map(f => [f.static, f.hits, f.secondary]), [[true, 2, '−8 HP']]);
  for (const type of ['SELECT_CARD', 'CANCEL', 'INVALID']) {
    assert.deepEqual(story(twin, { action: { type } }), { frames: [], sounds: [], durationMs: 0, summary: null });
  }
});

test('public cues need no battlefield and are deduplicated per purchase, arrival or hand', () => {
  for (const act of [1, 2, 3]) {
    const plan = story([], { action: null, cues: [{ kind: 'door', act }, 'map.door', 'draw', 'draw'] });
    assert.equal(plan.sounds[0].act, act);
    assert.deepEqual(ids(plan), ['map.door', 'combat.draw']);
    assert.deepEqual(plan.frames, []);
  }
  assert.deepEqual(ids(story([], { action: null, cues: ['shop.pay', 'reward.take'] })), ['shop.pay']);
  assert.deepEqual(ids(story([], { action: null, cues: ['reward.take'] })), ['reward.take']);
});

test('guard needs a visible gain and late enemy block still has a complete window', () => {
  const guard = { type: 'ARC', op: 'guard' };
  const changes = [{ targetId: 'player', b0: 0, b1: 4, hp0: 80, hp1: 80 }];
  assert.deepEqual(ids(story([], { action: guard, changes })), ['combat.block']);
  assert.deepEqual(ids(story([], { action: guard })), []);
  const plan = story([incoming(0), { kind: 'block', ordinal: 1, targetId: 'enemy-2', sourceId: 'enemy-2',
    hp0: 13, hp1: 13, b0: 0, b1: 3, blocked: null, hpLoss: 0 }], { action: end });
  assert.equal(plan.frames.at(-1).ms, 395);
  assert.equal(plan.durationMs, 635);
});

const rivet = { kind: 'rivet', amount: 3, targetId: 'player', cardInstanceId: play.cardInstanceId };
const gain = (b0, b1) => ({ kind: 'block', ordinal: 0, targetId: 'player', sourceId: 'player', b0, b1,
  hp0: 70, hp1: 70, blocked: null, hpLoss: 0 });

for (const pace of ['standard', 'fast']) test(pace + ' rivet precedes card effects on the play clock', () => {
  const fast = pace === 'fast';
  const plan = story(twin, { pace, cues: [rivet, rivet] });
  const [frame, ...rest] = plan.frames;
  assert.deepEqual([frame.kind, frame.targetId, frame.cardInstanceId, frame.amount, frame.ms, frame.durationMs],
    ['rivet', 'player', play.cardInstanceId, 3, 0, fast ? 80 : 160]);
  assert.deepEqual([frame.label, frame.zh], ['Rivet +3 Block', '铆钉 +3 甲']);
  assert.equal(plan.durationMs, fast ? 95 : 375);
  assert.deepEqual(rest, story(twin, { pace }).frames);
  assert.deepEqual(ids(plan), ['combat.play', 'legacy.rivet', 'combat.cut1', 'combat.cut2']);
  assert.deepEqual(plan.sounds[1], { ms: frame.ms, id: 'legacy.rivet', pan: 0, short: fast });
  const reduced = story(twin, { pace, cues: [rivet], reduced: true });
  assert.deepEqual(reduced.frames[0], { ...frame, static: true });
  assert.deepEqual(ids(reduced), ['confirm']);
  assert.equal(reduced.durationMs, 0);
});

test('rivet splits a combined gain and preserves separate ordinary Block even for another +3', () => {
  const changes = [gain(2, 8)];
  for (const contacts of [[gain(2, 8)], [gain(2, 5), gain(5, 8)], [gain(5, 8)]]) {
    const plan = story(contacts, { changes, cues: [rivet] });
    assert.deepEqual(plan.frames.filter(f => f.label).map(f => [f.label, f.block]),
      [['Rivet +3 Block', 5], ['+3 Block', 8]]);
    assert.deepEqual(ids(plan), ['combat.play', 'legacy.rivet', 'combat.block']);
  }
  const only = story([{ ...gain(2, 5), source: { kind: 'arc', id: 'refit' } }], { cues: [rivet] });
  assert.deepEqual(ids(only), ['combat.play', 'legacy.rivet']);
  assert.ok(!only.frames.some(f => f.kind === 'block'));
});

test('committed rivet survives lethal and failed preview reconciliation without repeating net Block', () => {
  const lethal = story([hit(0, 2)], { cues: [rivet], terminal: true });
  assert.deepEqual(ids(lethal), ['combat.play', 'legacy.rivet', 'combat.cut1']);
  assert.equal(attacks(lethal)[0].hp, 0);
  for (const [b1, extra] of [[null, []], [5, []], [12, ['+7 Block']]]) {
    const plan = story(twin, { verified: false, terminal: b1 === null, changes: [gain(2, b1)], cues: [rivet] });
    assert.deepEqual(plan.frames.map(f => f.label), ['Rivet +3 Block', ...extra]);
    assert.deepEqual(ids(plan), ['combat.play', 'legacy.rivet']);
  }
});

test('no rivet from block amount, installation, wrong instance or incomplete cue', () => {
  for (const options of [{}, { action: { type: 'ARC', op: 'refit' }, cues: [rivet] }, { action: end, cues: [rivet] },
    { cues: ['rivet', { ...rivet, cardInstanceId: 'card-12' }, { ...rivet, amount: 4 }, { ...rivet, targetId: 'enemy-1' }] }]) {
    const plan = story([gain(0, 3)], options);
    assert.ok(!ids(plan).includes('legacy.rivet'));
    assert.ok(!plan.frames.some(f => f.kind === 'rivet'));
    assert.ok(ids(plan).includes('combat.block'));
  }
});

function rivetStage(t, lang, pace, reduced = false) {
  let tick;
  const animations = [], calls = [];
  class Node {
    children = [];
    dataset = {};
    style = {};
    offsetWidth = 120;
    textContent = '';
    isConnected = true;
    constructor(left = 0, top = 0, width = 360, height = 600) {
      this.getBoundingClientRect = () => ({ left, top, width, height });
    }
    closest() { return this; }
    matches() { return true; }
    querySelector(key) { return this[key]; }
    querySelectorAll(key) { return this[key] ?? []; }
    setAttribute(key, value) { this[key] = value; }
    toggleAttribute() {}
    append(node) { this.children.push(node); }
    replaceChildren() { this.children = []; }
    animate(frames, options) {
      const handle = { node: this, frames, options, cancel() { this.cancelled = true; } };
      animations.push(handle);
      return handle;
    }
  }
  const doc = Object.assign(new EventTarget(), { documentElement: { lang }, timeline: { currentTime: 1000 },
    createElement: () => new Node() });
  const win = { matchMedia: () => Object.assign(new EventTarget(), { matches: reduced }),
    requestAnimationFrame(fn) { tick = fn; return 1; }, cancelAnimationFrame() { tick = null; } };
  for (const [key, value] of Object.entries({ document: doc, window: win })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    globalThis[key] = value;
    t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
  }
  const root = new Node();
  const hero = new Node(15, 100, 100, 180);
  hero.dataset.targetId = 'player';
  hero['.standee'] = new Node();
  hero['.vitals .shield'] = new Node(60, 240, 30, 20);
  root['.battlefield'] = Object.assign(new Node(0, 0, 360, 320), { clientWidth: 360, clientHeight: 320,
    clientTop: 0, clientLeft: 0, '.actor': [hero] });
  const card = new Node(120, 450, 100, 72);
  card.dataset.cardId = play.cardInstanceId;
  card['.rivet-dot'] = new Node(200, 460, 8, 8);
  root['.battle-tray [data-card-id]'] = [card];
  const impacts = mountCombatImpact(root, { getPace: () => pace, audio: { play(...args) { calls.push(args); } } });
  t.after(impacts.clear);
  const plan = story([], { pace, reduced, cues: [rivet] });
  function start(old, signal) { impacts.play(null, old, null, 'player', { plan, signal }); }
  function advance(ms) { doc.timeline.currentTime += ms; tick?.(); }
  return { ...impacts, root, card, host: root.children[0], animations, calls, doc, start, advance };
}

for (const [lang, pace] of [['zh-CN', 'standard'], ['en', 'fast']]) {
  test(pace + ' rivet flash and localized pill share captured geometry and cancel together', t => {
    const fx = rivetStage(t, lang, pace);
    const old = fx.capture(play.cardInstanceId);
    fx.root['.battle-tray [data-card-id]'] = [];
    const controller = new AbortController();
    fx.start(old, controller.signal);
    const duration = pace === 'standard' ? 160 : 80;
    fx.advance(duration / 2);
    const flash = fx.host.children.find(n => n.dataset.rivetFlash === '');
    const pill = fx.host.children.find(n => n.dataset.impactTrack === '2');
    for (const node of [flash, pill]) {
      assert.equal(node.dataset.impactKind, 'rivet');
      assert.equal(node.dataset.impactMs, '0');
      assert.equal(node.dataset.impactOrdinal, '-1');
      assert.equal(node['aria-hidden'], 'true');
      assert.equal(node.style.pointerEvents, 'none');
      assert.equal(node.style.left, '204px');
    }
    assert.equal(flash.style.top, '464px');
    assert.equal(pill.style.top, '429px');
    assert.equal(pill.textContent, lang === 'en' ? 'Rivet +3 Block' : '铆钉 +3 甲');
    assert.match(pill.style.fontSize, /^1[4-6]px$/);
    assert.equal(pill.style.opacity, '1');
    const animation = fx.animations.find(a => a.node === flash);
    assert.equal(animation.startTime, 1000);
    assert.equal(animation.options.duration, duration);
    assert.equal(animation.frames.find(k => k.offset === .5).opacity, 1);
    assert.equal(fx.calls[1][0], 'legacy.rivet');
    assert.equal(fx.calls[1][1].delayMs, animation.options.delay);
    controller.abort();
    assert.equal(fx.host.children.length, 0);
    assert.ok(fx.animations.every(a => a.cancelled));
  });
}

test('reduced rivet uses the shield without a card or on an unobstructed screen change', t => {
  const fx = rivetStage(t, 'en', 'standard', true);
  const old = fx.capture(play.cardInstanceId);
  fx.start(fx.capture());
  function checkShield() {
    const flash = fx.host.children.find(n => n.dataset.rivetFlash === '');
    assert.deepEqual([flash.style.left, flash.style.top, flash.style.opacity], ['75px', '250px', '1']);
    assert.ok(fx.host.children.some(n => n.textContent === 'Rivet +3 Block'));
    assert.deepEqual(fx.animations, []);
  }
  checkShield();
  assert.deepEqual(fx.calls.map(([id]) => id), ['confirm']);
  fx.clear();
  assert.equal(fx.host.children.length, 0);
  delete fx.root['.battlefield'];
  fx.start(old);
  checkShield();
  fx.doc.hidden = true;
  fx.doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(fx.host.children.length, 0);
});

test('rivet corner fallback clears on the next play and on a failed pill render', t => {
  const fx = rivetStage(t, 'en', 'fast');
  delete fx.card['.rivet-dot'];
  const old = fx.capture(play.cardInstanceId);
  fx.start(old);
  const flash = fx.host.children.find(n => n.dataset.rivetFlash === '');
  assert.deepEqual([flash.style.left, flash.style.top], ['210px', '460px']);
  fx.start(fx.capture());
  assert.ok(!fx.host.children.includes(flash));
  assert.ok(fx.animations[0].cancelled);
  const create = fx.doc.createElement;
  fx.doc.createElement = () => {
    if (fx.host.children.length) throw Error('lost pill');
    return create();
  };
  fx.start(old);
  assert.equal(fx.host.children.length, 0);
  assert.ok(fx.animations.every(a => a.cancelled));
});

for (const pace of ['standard', 'fast']) test(pace + ' lethal reward controls allow only the committed rivet', t => {
  const fast = pace === 'fast';
  const fx = rivetStage(t, fast ? 'en' : 'zh-CN', pace);
  const old = fx.capture(fast ? null : play.cardInstanceId);
  delete fx.root['.battlefield'];
  delete fx.root['.battle-tray [data-card-id]'];
  fx.root['button, a, input, [role="button"]'] = [{
    getBoundingClientRect: () => ({ left: 30, top: 100, right: 330, bottom: 200 }),
  }];
  function finish(cues) {
    const plan = story([hit(0, 2)], { terminal: true, pace, cues });
    assert.equal(attacks(plan)[0].hp, 0);
    fx.play(null, old, null, play.targetId, { plan });
  }
  finish([]);
  assert.equal(fx.host.children.length, 0);
  fx.advance(150);
  assert.equal(fx.host.children.length, 0);

  finish([rivet]);
  const duration = fast ? 80 : 160;
  fx.advance(duration - 1);
  assert.deepEqual(fx.host.children.map(n => n.dataset.impactKind), ['rivet', 'rivet']);
  const [flash, pill] = fx.host.children;
  assert.equal(flash.dataset.rivetFlash, '');
  assert.equal(flash.style.top, fast ? '250px' : '464px');
  assert.equal(fx.host.style.clipPath, '');
  assert.equal(pill.className, 'impact-pill');
  assert.equal(pill.textContent, fast ? 'Rivet +3 Block' : '铆钉 +3 甲');
  assert.ok(fx.host.children.every(n => n.style.pointerEvents === 'none'));
  assert.equal(fx.calls.filter(([id]) => id === 'legacy.rivet').length, 1);
  assert.deepEqual(fx.animations.map(a => a.options.duration), [duration]);
  fx.advance(1);
  assert.equal(fx.host.children.length, 0);
  assert.ok(fx.animations[0].cancelled);
});
