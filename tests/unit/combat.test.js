import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endTurn, playCard } from '../../src/engine/combat.js';
import { getEnemyIntent, previewCardPlay } from '../../src/engine/effects.js';
import { createRng, restoreRng } from '../../src/engine/rng.js';
import { deepFreeze } from '../../src/engine/types.js';
import { CURSE_CARDS, STATUS_CARDS } from '../../src/worlds/index.js';
import { floor21Kiln } from '../../src/worlds/floor21-kiln.js';
import { floor22Marsh } from '../../src/worlds/floor22-marsh.js';
import { attack, attacking, block, enemy, fight, offensive, skill, status, wait } from '../helpers.js';

const hook = hooks => ({ id: 'test-modifier', name: 'Test Modifier', hooks });
const filler = skill('filler', []);
const ids = pile => pile.map(card => card.id);

test('combat starts with seeded shuffle, innate first, start hooks before first intent roll and draw', () => {
  const innate = skill('innate', [], { flags: { innate: true } });
  const state = fight([filler, innate], {
    seed: 123, deckIds: ['filler', 'innate', 'filler', 'filler', 'filler', 'filler'],
    enemies: [enemy({ intents: [attacking(4), wait, attacking(8)], randomStart: true })],
    modifiers: [hook({
      onCombatStart: [status('strength', 2), { type: 'draw', amount: 1 }],
      onTurnStart: [{ type: 'energy', amount: 1 }, block(2)],
    })],
    player: { drawPerTurn: 2 },
  });
  const rng = createRng(123);
  const shuffled = rng.shuffle(['card-1', 'card-2', 'card-3', 'card-4', 'card-5', 'card-6']);
  const nonInnate = shuffled.filter(id => id !== 'card-2');
  assert.deepEqual(ids(state.hand), ['card-2', ...nonInnate.slice(0, 2)]);
  assert.deepEqual(ids(state.drawPile), nonInnate.slice(2));
  assert.equal(state.enemies[0].intentIndex, rng.nextInt(0, 2));
  assert.deepEqual(state.rng, rng.serialize());
  assert.deepEqual(state.player.statuses, { strength: 2 });
  assert.equal(state.player.energy, 4);
  assert.equal(state.player.block, 2);
  assert.equal(state.turn, 1);
});

test('combat-start Block and Energy survive Turn 1, then reset on Turn 2 unless Block is retained', () => {
  const anchor = skill('anchor', [{ type: 'retain-block' }], { cost: 1 });
  const state = deepFreeze(fight([anchor], {
    enemies: [enemy({ intents: [attacking(3)] })],
    modifiers: [hook({ onCombatStart: [block(7), { type: 'energy', amount: 2 }] })],
  }));
  assert.equal(state.turn, 1);
  assert.equal(state.player.block, 7);
  assert.equal(state.player.energy, 5);

  const next = endTurn(state);
  assert.equal(next.turn, 2);
  assert.equal(next.player.hp, state.player.hp, 'opening Block absorbs the first attack');
  assert.equal(next.player.block, 0);
  assert.equal(next.player.energy, 3);

  const retained = endTurn(playCard(state, 'card-1'));
  assert.equal(retained.turn, 2);
  assert.equal(retained.player.block, 4);
  assert.equal(retained.player.energy, 3);
});

test('reshuffles discard mid-draw with the exact continuation RNG and leaves input untouched', () => {
  const state = deepFreeze(fight([filler], { deckIds: Array(7).fill(filler.id) }));
  assert.equal(state.drawPile.length, 2);
  const rng = restoreRng(state.rng);
  const expected = rng.shuffle(state.hand);
  const next = endTurn(state);
  assert.deepEqual(next.hand, [...state.drawPile, ...expected.slice(0, 3)]);
  assert.deepEqual(next.drawPile, expected.slice(3));
  assert.deepEqual(next.rng, rng.serialize());
  assert.deepEqual(next.discardPile, []);
  assert.equal(state.turn, 1);
  assert.equal(next.turn, 2);
});

test('draw overflow at 10 goes to discard and preview reflects actual hand gain', () => {
  const drawer = skill('drawer', [{ type: 'draw', amount: 3 }], { flags: { innate: true } });
  const state = fight([drawer, filler], {
    player: { drawPerTurn: 10 }, deckIds: [drawer.id, ...Array(12).fill(filler.id)],
  });
  assert.equal(state.hand.length, 10);
  assert.deepEqual(state.discardPile, []);
  assert.equal(previewCardPlay(state, state.hand[0].id, 'player').draw, 1);
  const next = playCard(state, state.hand[0].id, 'player');
  assert.equal(next.hand.length, 10);
  assert.deepEqual(next.discardPile, [...state.drawPile.slice(1), state.hand[0]]);
  assert.equal(next.drawPile.length, 0);
});

test('power, exhaust, retain and ethereal use distinct routing and precedence', () => {
  const cards = [
    skill('armour', [status('metallicize', 3)], { type: 'power', flags: { innate: true, exhaust: true } }),
    skill('flare', [], { flags: { exhaust: true, innate: true } }),
    skill('ghost', [], { flags: { ethereal: true, retain: true, innate: true } }),
    skill('hold', [], { flags: { retain: true, innate: true } }),
    skill('regular', [], { flags: { innate: true } }),
    filler,
  ];
  const state = fight(cards, { deckIds: [...cards.map(def => def.id), ...Array(5).fill(filler.id)], enemies: [enemy({ intents: [attacking(5)] })] });
  const power = previewCardPlay(state, 'card-1');
  assert.equal(power.isPower, true);
  assert.equal(power.exhausts, false);
  const played = playCard(playCard(state, 'card-1'), 'card-2');
  assert.deepEqual(ids(played.powers), ['card-1']);
  assert.deepEqual(ids(played.exhaustPile), ['card-2']);
  const next = endTurn(played);
  assert.equal(next.player.hp, 73, 'Metallicize absorbed 3 of the 5 attack');
  assert.deepEqual(ids(next.powers), ['card-1']);
  assert.deepEqual(ids(next.exhaustPile), ['card-2', 'card-3']);
  assert.equal(next.hand[0].id, 'card-4');
  assert.deepEqual(ids(next.discardPile), ['card-5']);
});

test('Block resets unless retained; timed debuffs decay on each actor’s end turn', () => {
  const retain = skill('anchor', [{ type: 'retain-block' }, block(5)]);
  const state = fight([retain], { enemies: [enemy({
    statuses: { ritual: 2, metallicize: 4, weak: 2, vulnerable: 1, frail: 2 },
    intents: [{ type: 'block', name: 'Shield', effects: [block(5)] }, attacking(4)],
  })] });
  state.player.statuses = { vulnerable: 1, weak: 2, frail: 1, dexterity: 1, metallicize: 3 };
  state.enemies[0].block = 12;
  const next = endTurn(playCard(state, 'card-1'));
  assert.equal(next.player.block, 7);
  assert.deepEqual(next.player.statuses, { weak: 1, dexterity: 1, metallicize: 3 });
  assert.equal(next.enemies[0].block, 9, 'old Block cleared and intent Block is not a card');
  assert.deepEqual(next.enemies[0].statuses, { ritual: 2, metallicize: 4, strength: 2, weak: 1, frail: 1 });
  assert.equal(getEnemyIntent(next.enemies[0]).name, 'Attack');
  const again = endTurn(next);
  assert.equal(again.player.hp, 75);
  assert.equal(again.player.block, 6, 'incoming attack used existing Strength and Weak');
  assert.equal(again.enemies[0].statuses.strength, 4);
  assert.equal(again.enemies[0].statuses.weak, undefined);
  assert.equal(again.enemies[0].statuses.frail, undefined);
  const resets = endTurn({ ...state, player: { ...state.player, block: 10 } });
  assert.equal(resets.player.block, 0);
});

test('enemy poison decrements, ignores Block and skips the poisoned enemy’s lethal intent', () => {
  const state = fight([filler], { enemies: [
    enemy({ maxHp: 4, statuses: { poison: 4 }, intents: [attacking(90)] }),
    enemy({ maxHp: 8, statuses: { poison: 3 }, intents: [wait, attacking(2)] }),
  ] });
  state.enemies[0].block = 999;
  const next = endTurn(state);
  assert.deepEqual(next.enemies.map(({ hp, statuses, intentIndex }) =>
    [hp, statuses.poison, intentIndex]), [[0, 3, 0], [5, 2, 1]]);
  assert.equal(next.player.hp, 75);
  const lethalPoison = { ...next, enemies: [next.enemies[0], { ...next.enemies[1], hp: 2 }] };
  const finished = endTurn(lethalPoison);
  assert.equal(finished.phase, 'victory');
  assert.equal(finished.turn, next.turn);
  assert.equal(finished.player.hp, 75);
});

test('player poison bypasses retained Block, ticks before hooks/draw, and can end combat', () => {
  const scar = { type: 'mixed', name: 'Toxin', effects: [status('poison', 4, 'target')] };
  const state = fight([filler], {
    player: { hp: 8 }, modifiers: [hook({ onTurnStart: [block(8)] })], enemies: [enemy({ intents: [scar, wait] })],
  });
  state.player.retainBlock = true;
  const next = endTurn(state);
  assert.equal(next.player.hp, 4);
  assert.equal(next.player.block, 16);
  assert.equal(next.player.statuses.poison, 3);
  const lethal = endTurn({ ...next, player: { ...next.player, hp: 2 } });
  assert.equal(lethal.phase, 'defeat');
  assert.equal(lethal.player.block, 16);
  assert.equal(lethal.player.statuses.poison, 2);
  assert.equal(lethal.hand.length, 0, 'lethal poison stopped the turn before drawing');
});

test('summons telegraph immediately, wait to act, and foe-to-player effects resolve left to right', () => {
  const summon = { type: 'summon', name: 'Call', effects: [{ type: 'summon', enemyId: 'minion' }] };
  const minion = enemy({ id: 'minion', intents: [attacking(2)] });
  const state = fight([filler], {
    enemies: [enemy({ intents: [summon] }), enemy({ intents: [attacking(1)] })],
    summons: [minion],
  });
  const next = endTurn(state);
  assert.equal(next.player.hp, 74);
  assert.equal(next.enemies.length, 3);
  assert.equal(next.enemies[2].definition.id, minion.id);
  assert.equal(getEnemyIntent(next.enemies[2]).name, 'Attack');
  const again = endTurn(next);
  assert.equal(again.enemies.length, 3);
  assert.equal(again.player.hp, 71);
});

test('Thorns triggers on fully blocked hits and stops the slain attacker’s multi-hit', () => {
  const state = fight([filler], {
    modifiers: [hook({ onCombatStart: [status('thorns', 5)], onTurnStart: [block(10)] })],
    enemies: [enemy({ maxHp: 5, intents: [attacking(4, 3)] })],
  });
  const next = endTurn(state);
  assert.equal(next.enemies[0].hp, 0);
  assert.equal(next.player.hp, 75);
  assert.equal(next.player.block, 6);
  assert.equal(next.phase, 'victory');
});

test('immediate defeat stops multi-hit attacks, later intents and effects', () => {
  const multi = { type: 'mixed', name: 'Multi', effects: [attack(4, 3), status('weak', 1, 'target')] };
  const state = deepFreeze(fight([filler], {
    player: { hp: 3 }, modifiers: [hook({ onCombatStart: [status('thorns', 2)] })],
    enemies: [enemy({ intents: [multi] }), enemy({ intents: [attacking(4)] })],
  }));
  const next = endTurn(state);
  assert.equal(next.phase, 'defeat');
  assert.equal(next.turn, 1);
  assert.equal(next.player.hp, 0);
  assert.equal(next.player.statuses.weak, undefined);
  assert.deepEqual(next.enemies.map(enemy => enemy.hp), [48, 50]);
  assert.throws(() => endTurn(next), /not in player action phase/);
});

test('Thorns can kill the player during their own card play, including a double KO', () => {
  const state = fight([offensive('jab', [attack(5, 3), status('strength', 5)])], {
    player: { hp: 4 }, enemies: [enemy({ maxHp: 5, statuses: { thorns: 4 } })],
  });
  const next = playCard(state, 'card-1', 'enemy-1');
  assert.equal(next.enemies[0].hp, 0);
  assert.equal(next.player.hp, 0);
  assert.equal(next.phase, 'defeat');
  assert.equal(next.player.statuses.strength, undefined);
});


test('Burn and Greed Debt trigger together through Block before hand cleanup; lethal Burn stops the turn', () => {
  const cards = [...STATUS_CARDS, ...CURSE_CARDS, filler];
  const combat = fight(cards, { deckIds: ['greed-debt', 'filler'], enemies: [enemy({ intents: [attacking(3)] })] });
  combat.hand.unshift({ id: 'temp-1', cardId: 'cinder-burn', upgraded: false });
  combat.nextTempId = 2;
  combat.player.block = 50;
  const result = endTurn(combat);
  assert.equal(result.player.hp, combat.player.hp - 3);
  assert.equal(result.turn, 2);
  assert.equal(combat.player.hp, 75);
  const lethal = endTurn({ ...combat, player: { ...combat.player, hp: 2 } });
  assert.equal(lethal.phase, 'defeat');
  assert.equal(lethal.player.hp, 0);
  assert.equal(lethal.player.block, 50);
  assert.equal(lethal.turn, 1);
  assert.deepEqual(lethal.hand, combat.hand);
});

test('Dazed exhausts on turn end and Slag Gunk can be played for 1 Energy to clear it', () => {
  const combat = fight([...STATUS_CARDS, filler], { deckIds: ['filler'],
    modifiers: [hook({ onCombatStart: ['dazed', 'slag-gunk'].map(cardId => ({ type: 'add-card', cardId, pile: 'hand' })) })] });
  assert.equal(previewCardPlay(combat, 'temp-1').playable, false);
  const preview = previewCardPlay(combat, 'temp-2');
  assert.deepEqual([preview.playable, preview.cost, preview.exhausts], [true, 1, true]);
  const played = playCard(combat, 'temp-2');
  assert.equal(played.player.energy, combat.player.energy - 1);
  assert.deepEqual(ids(played.exhaustPile), ['temp-2']);
  const next = endTurn(played);
  assert.deepEqual(ids(next.exhaustPile), ['temp-2', 'temp-1']);
});

test('Bank Coals and Raise a Reflection inject one temporary status into the discard pile', () => {
  for (const [encounter, intentIndex, cardId] of [
    [floor21Kiln.pools.enemies.elite[0], 1, 'cinder-burn'], [floor22Marsh.pools.enemies.boss[0], 0, 'dazed'],
  ]) {
    const combat = fight([...STATUS_CARDS, filler], { enemies: encounter.enemies, summons: encounter.summons,
      deckIds: Array(10).fill('filler') });
    combat.enemies[0].intentIndex = intentIndex;
    const next = endTurn(combat);
    assert.equal(next.player.hp, combat.player.hp);
    assert.deepEqual(next.discardPile.filter(card => card.id.startsWith('temp-')), [{ id: 'temp-1', cardId, upgraded: false }]);
  }
});
