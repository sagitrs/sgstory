import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyDamage, attackDamage, cardBlock, previewCardPlay, resolveCardDefinition } from '../../src/engine/effects.js';
import { playCard } from '../../src/engine/combat.js';
import { deepFreeze } from '../../src/engine/types.js';
import { attack, block, enemy, fight, offensive, skill, status } from '../helpers.js';

const actor = statuses => ({ statuses });

test('attack math applies both multipliers before flooring, and clamps negatives to zero', () => {
  assert.equal(attackDamage(6, actor({}), actor({})), 6);
  assert.equal(attackDamage(6, actor({ strength: 3 }), actor({})), 9);
  assert.equal(attackDamage(6, actor({ weak: 1 }), actor({})), 4);
  assert.equal(attackDamage(6, actor({}), actor({ vulnerable: 1 })), 9);
  assert.equal(attackDamage(6, actor({ strength: 1, weak: 1 }), actor({ vulnerable: 1 })), 7);
  assert.equal(attackDamage(7, actor({ strength: -10, weak: 1 }), actor({ vulnerable: 1 })), 0);
});

test('card Block adds Dexterity before Frail and floors and clamps', () => {
  assert.equal(cardBlock(5, actor({})), 5);
  assert.equal(cardBlock(5, actor({ dexterity: 2 })), 7);
  assert.equal(cardBlock(5, actor({ dexterity: 2, frail: 1 })), 5);
  assert.equal(cardBlock(5, actor({ dexterity: -6, frail: 1 })), 0);
});

test('damage absorbs Block first, can bypass Block, and caps HP loss at remaining HP', () => {
  const target = { hp: 10, block: 8 };
  assert.deepEqual(applyDamage(target, 5), { blocked: 5, hpLoss: 0 });
  assert.deepEqual(applyDamage(target, 7, { ignoreBlock: true }), { blocked: 0, hpLoss: 7 });
  assert.deepEqual(target, { hp: 3, block: 3 });
  assert.deepEqual(applyDamage(target, 8), { blocked: 3, hpLoss: 3 });
  assert.deepEqual(target, { hp: 0, block: 0 });
});

test('preview agrees with actual multi-hit AoE, Block, Thorns, statuses, draw, heal and energy', () => {
  const combo = offensive('combo', [
    block(6), attack(7, 3), status('vulnerable', 2, 'all-enemies'), status('strength', 1),
    { type: 'draw', amount: 1 }, { type: 'heal', amount: 8 }, { type: 'energy', amount: 2 },
  ], { cost: 1, flags: { exhaust: true, innate: true }, targetMode: 'all-enemies' });
  const spare = skill('spare', []);
  const state = fight([combo, spare], {
    enemies: [enemy({ maxHp: 12, statuses: { vulnerable: 1, thorns: 2 } }), enemy({ maxHp: 30 })],
    player: { drawPerTurn: 1, hp: 71 },
  });
  state.enemies[0].block = 8;
  state.enemies[1].block = 4;
  state.player.statuses = { strength: 3, weak: 1, frail: 1, dexterity: 2 };
  deepFreeze(state);
  const id = state.hand[0].id;
  const preview = previewCardPlay(state, id, 'enemy-2');
  assert.deepEqual(preview, {
    playable: true, reason: null, cost: 1, targetMode: 'all-enemies', legalTargets: ['enemy-1', 'enemy-2'],
    blockGain: 6, hits: 3, targets: [
      { id: 'enemy-1', damagePerHit: 11, hits: 2, totalDamage: 22, blocked: 8, hpLoss: 12, lethal: true, statusesApplied: {},
        hpBefore: 12, hpAfter: 0, blockBefore: 8, blockAfter: 0 },
      { id: 'enemy-2', damagePerHit: 7, hits: 3, totalDamage: 21, blocked: 4, hpLoss: 17, lethal: false,
        statusesApplied: { vulnerable: 2 }, hpBefore: 30, hpAfter: 13, blockBefore: 4, blockAfter: 0 },
    ],
    playerStatusesApplied: { strength: 1 }, draw: 1, energyGain: 2, heal: 4, exhausts: true, isPower: false,
    recoil: { blocked: 4, hpLoss: 0 },
    player: { hpBefore: 71, hpAfter: 75, hpLoss: 0, heal: 4, blockBefore: 0, blockAfter: 2, blockGain: 6,
      energyBefore: 3, energyAfter: 4, lethal: false },
  });
  assert.deepEqual(previewCardPlay(state, id), preview);
  const after = playCard(state, id, 'enemy-2');
  assert.equal(after.player.block, preview.blockGain - 4);
  assert.equal(after.player.energy, state.player.energy - preview.cost + preview.energyGain);
  assert.equal(after.player.hp, state.player.hp + preview.heal);
  assert.equal(after.player.statuses.strength, 4);
  assert.equal(after.exhaustPile[0].id, id);
  assert.equal(after.hand.length, preview.draw);
  for (const [i, result] of preview.targets.entries()) {
    assert.equal(after.enemies[i].hp, state.enemies[i].hp - result.hpLoss);
    assert.equal(after.enemies[i].block, state.enemies[i].block - result.blocked);
  }
  assert.equal(after.enemies[1].statuses.vulnerable, preview.targets[1].statusesApplied.vulnerable);
});

test('preview snapshots exact HP and Block for clean hits, Block breaks, full Blocks and lethal hits', () => {
  for (const [startingBlock, hp, expectedHp, expectedBlock] of [[0, 17, 9, 0], [5, 17, 14, 0], [10, 17, 17, 2], [2, 6, 0, 0]]) {
    const state = fight([offensive('swing', [attack(8)])], { enemies: [enemy({ maxHp: hp })] });
    state.enemies[0].block = startingBlock;
    const trace = previewCardPlay(deepFreeze(state), 'card-1', 'enemy-1');
    const result = trace.targets[0];
    assert.deepEqual([result.hpBefore, result.hpAfter, result.blockBefore, result.blockAfter, result.lethal],
      [hp, expectedHp, startingBlock, expectedBlock, expectedHp === 0]);
    const after = playCard(state, 'card-1', 'enemy-1');
    assert.deepEqual([result.hpAfter, result.blockAfter], [after.enemies[0].hp, after.enemies[0].block]);
  }
});

test('player loss counts Thorns and lose-hp before healing, while lethal recoil halts later effects', () => {
  const combo = offensive('costly', [attack(8), { type: 'lose-hp', amount: 3 }, { type: 'heal', amount: 5 },
    block(2), { type: 'energy', amount: 2 }], { cost: 1 });
  const state = fight([combo], { enemies: [enemy({ maxHp: 17, statuses: { thorns: 4 } })], player: { hp: 60 } });
  state.player.block = 1;
  const trace = previewCardPlay(deepFreeze(state), 'card-1', 'enemy-1');
  assert.deepEqual(trace.player, { hpBefore: 60, hpAfter: 59, hpLoss: 6, heal: 5, blockBefore: 1, blockAfter: 2,
    blockGain: 2, energyBefore: 3, energyAfter: 4, lethal: false });
  assert.deepEqual(trace.recoil, { blocked: 1, hpLoss: 3 });
  const after = playCard(state, 'card-1', 'enemy-1').player;
  assert.deepEqual([trace.player.hpAfter, trace.player.blockAfter, trace.player.energyAfter], [after.hp, after.block, after.energy]);

  const doubleKo = fight([combo], { enemies: [enemy({ maxHp: 8, statuses: { thorns: 4 } })], player: { hp: 3 } });
  const fatal = previewCardPlay(deepFreeze(doubleKo), 'card-1', 'enemy-1');
  assert.equal(fatal.targets[0].lethal, true);
  assert.deepEqual(fatal.player, { hpBefore: 3, hpAfter: 0, hpLoss: 3, heal: 0, blockBefore: 0, blockAfter: 0,
    blockGain: 0, energyBefore: 3, energyAfter: 2, lethal: true });
  assert.equal(playCard(doubleKo, 'card-1', 'enemy-1').phase, 'defeat');

  const selfDamage = fight([skill('cost', [{ type: 'lose-hp', amount: 3 }])], { player: { hp: 2 } });
  selfDamage.player.block = 5;
  const self = previewCardPlay(deepFreeze(selfDamage), 'card-1', 'player');
  assert.equal(self.player.lethal, true);
  assert.deepEqual([self.player.hpAfter, self.player.hpLoss, self.player.blockAfter], [0, 2, 5]);
});

test('upgrade flags and costs resolve without altering the definition', () => {
  const card = deepFreeze(skill('tuned', [block(5)], {
    cost: 2, flags: { exhaust: true, innate: true },
    upgrade: { cost: 1, effects: [block(8)], flags: { exhaust: false, retain: true } },
  }));
  const resolved = resolveCardDefinition(card, true);
  assert.equal(resolved.name, 'tuned+');
  assert.equal(resolved.cost, 1);
  assert.deepEqual(resolved.effects, [block(8)]);
  assert.deepEqual(resolved.flags, { exhaust: false, innate: true, retain: true, upgraded: true });
  const state = fight([card]);
  state.hand[0].upgraded = true;
  assert.equal(previewCardPlay(state, 'card-1').blockGain, 8);
  assert.equal(playCard(state, 'card-1').discardPile.length, 1);
});

test('play and preview reject missing, dead or wrong targets, insufficient energy and unplayable cards', () => {
  const cards = [
    offensive('swing', [attack(2)], { cost: 3 }),
    skill('guard', [block(5)]),
    skill('nothing', [], { targetMode: 'none' }),
    skill('wound', [], { type: 'status', cost: null, targetMode: 'none' }),
  ];
  const fightState = fight(cards, { enemies: [enemy(), enemy()] });
  fightState.enemies[1].hp = 0;
  const negative = (state, id, targetId, reason) => {
    const preview = previewCardPlay(state, id, targetId);
    assert.equal(preview.playable, false);
    assert.match(preview.reason, reason);
    assert.throws(() => playCard(state, id, targetId), reason);
  };
  negative(fightState, 'card-1', undefined, /Illegal target/);
  negative(fightState, 'card-1', 'enemy-2', /Illegal target/);
  negative(fightState, 'card-2', 'enemy-1', /Illegal target/);
  negative(fightState, 'card-3', 'player', /Illegal target/);
  negative(fightState, 'card-4', null, /unplayable/);
  negative(fightState, 'missing', 'enemy-1', /not in hand/);
  negative({ ...fightState, player: { ...fightState.player, energy: 2 } }, 'card-1', 'enemy-1', /Not enough energy/);
  negative({ ...fightState, phase: 'victory' }, 'card-1', 'enemy-1', /action phase/);
  assert.deepEqual(previewCardPlay(fightState, 'card-2').legalTargets, ['player']);
  assert.deepEqual(previewCardPlay(fightState, 'card-3').legalTargets, []);
  assert.equal(previewCardPlay(fightState, 'card-1', 'enemy-1').playable, true);
});

test('preview and play stop at lethal, before remaining hits and later effects', () => {
  const state = fight([
    offensive('finisher', [attack(7, 3), status('strength', 5), { type: 'heal', amount: 2 }], { flags: { exhaust: true } }),
  ], { enemies: [enemy({ maxHp: 6 })], player: { hp: 30 } });
  const preview = previewCardPlay(state, 'card-1', 'enemy-1');
  assert.equal(preview.hits, 3);
  assert.equal(preview.targets[0].hits, 1);
  assert.equal(preview.targets[0].lethal, true);
  assert.deepEqual(preview.playerStatusesApplied, {});
  assert.equal(preview.heal, 0);
  const after = playCard(state, 'card-1', 'enemy-1');
  assert.equal(after.phase, 'victory');
  assert.equal(after.player.statuses.strength, undefined);
  assert.equal(after.player.hp, 30);
  assert.equal(after.exhaustPile.length, 1);
});
