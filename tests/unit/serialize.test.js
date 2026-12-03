import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRun, dispatch, getRunCardDefinitions, SHOP_CARD_PRICES } from '../../src/engine/run.js';
import { deserializeState, replayRun, serializeState } from '../../src/engine/serialize.js';
import { floor22Marsh } from '../../src/worlds/floor22-marsh.js';
import { floor23Spire } from '../../src/worlds/floor23-spire.js';
import { attacking, chooseBlessing, fixtures, nodeAt, play, quickDungeon, quickPack, quickRouteToBoss,
  select, skip, winQuickFight } from '../helpers.js';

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
  const opened = roundTrip(dispatch(chest, { type: 'OPEN_TREASURE' }));
  const afterTreasure = roundTrip(skip(opened));
  const preRest = skip(winQuickFight(select(afterTreasure, nodeAt(afterTreasure, 4, 'combat'))));
  const rest = roundTrip(select(preRest, nodeAt(preRest, 5, 'rest')));
  const smith = roundTrip(dispatch(rest, { type: 'SMITH' }));
  const readyBoss = dispatch(smith, { type: 'SMITH', cardInstanceId: 'card-1' });
  const boss = roundTrip(select(readyBoss, nodeAt(readyBoss, 6, 'boss')));
  const bossReward = roundTrip(winQuickFight(boss));
  const victory = roundTrip(skip(bossReward));
  const returned = roundTrip(dispatch(victory, { type: 'RETURN_TO_BASE', seed: 12 }));
  assert.equal(returned.lastReceipt.outcome, 'victory');
});

test('a Warrior receipt survives embarking as Rogue and is validated against the Warrior pool', () => {
  const base = createRun({ registry: fixtures(quickPack(21)) });
  const altar = play(base, 'embark-warrior', 'portal-f21');
  const boss = winQuickFight(quickRouteToBoss(altar, 'warm-anvil'));
  const victory = play(boss, `reward-${boss.scene.cardIds[0]}`, 'reward');
  const returned = roundTrip(play(victory, 'return-to-base', 'base'));
  const rogue = roundTrip(play(returned, 'embark-rogue', 'portal-f21'));
  assert.equal(rogue.heroId, 'rogue');
  assert.equal(rogue.lastReceipt.heroId, 'warrior');
  assert.deepEqual(rogue.lastReceipt.deck, victory.deck);
  assert.equal(rogue.lastReceipt.deck.at(-1).cardId, boss.scene.cardIds[0]);
  assert.ok(rogue.deck.some(card => card.cardId === 'smoke-step'));
  roundTrip(select(chooseBlessing(rogue, 'warm-anvil'), 'f21-r1-n0'));

  for (const [heroId, reason] of [['wayfarer', /lastReceipt.heroId.*unregistered/], ['rogue', /lastReceipt.deck.*unknown/]]) {
    assert.throws(() => deserializeState(serializeState({ ...rogue, lastReceipt: { ...rogue.lastReceipt, heroId } })), reason);
  }
  const wrongDeck = { ...rogue, deck: victory.deck };
  assert.throws(() => deserializeState(serializeState(wrongDeck)), /deck.*unknown card definition/);
});

test('snapshots require a registered hero, ordered mixed drafts, and evenly split shop offers', () => {
  const base = createRun({ registry: fixtures(quickPack(21), floor22Marsh) });
  const reject = (state, reason) => assert.throws(() => deserializeState(serializeState(state)), reason);
  assert.equal(roundTrip(base).heroId, 'warrior');
  assert.throws(() => createRun({ heroId: 'missing' }), /heroId/);
  assert.throws(() => getRunCardDefinitions(base.registry, 'missing'), /heroId/);
  reject({ ...base, heroId: 'missing' }, /heroId.*unregistered/);
  reject({ ...base, heroId: undefined }, /heroId.*missing/);

  const defs = getRunCardDefinitions(base.registry, base.heroId);
  const classDefs = defs.filter(card => card.pool === 'class');
  const worldDefs = defs.filter(card => card.floor === 21);
  const wrongFloor = floor22Marsh.pools.cards[0];
  const altar = select(base, 'portal-f21');
  const map = chooseBlessing(altar, 'warm-anvil');
  const normal = roundTrip(winQuickFight(select(map, nodeAt(map, 1, 'combat'))));
  const [classId, worldId, wildcardId] = normal.scene.cardIds;
  const draft = (state, cardIds) => ({ ...state, scene: { ...state.scene, cardIds } });
  reject(draft(normal, [worldId, classId, wildcardId]), /cardIds\[0\]/);
  reject(draft(normal, [classId, wrongFloor.id, wildcardId]), /cardIds\[1\]/);
  reject(draft(normal, [classId, worldId, 'strike']), /cardIds\[2\]/);
  reject(draft(normal, [classId, worldId, worldId]), /duplicate/);
  const drafted = roundTrip(dispatch(normal, { type: 'TAKE_REWARD', cardId: classId }));
  assert.equal(drafted.deck.at(-1).cardId, classId);
  const next = skip(winQuickFight(select(drafted, nodeAt(drafted, 2, 'combat'))));
  const shop = roundTrip(select(next, nodeAt(next, 3, 'shop')));
  const shopCards = shop.scene.cards;
  const rack = cards => ({ ...shop, scene: { ...shop.scene, cards } });
  const offerOf = def => ({ id: def.id, price: SHOP_CARD_PRICES[def.rarity][0], purchased: false });
  reject(rack(shopCards.slice(0, 5)), /expected exactly 6/);
  reject(rack([...shopCards.slice(0, 5), shopCards[0]]), /duplicate/);
  reject(rack([...shopCards.slice(0, 5), offerOf(wrongFloor)]), /unknown item/);
  reject(rack([...shopCards.slice(0, 5), offerOf(classDefs.find(def => !shopCards.some(offer => offer.id === def.id)))]),
    /three Class and three current World/);
  const worldOffer = shopCards.find(offer => worldDefs.some(def => def.id === offer.id));
  const bought = roundTrip(dispatch({ ...shop, player: { ...shop.player, gold: 200 } },
    { type: 'BUY_CARD', cardId: worldOffer.id }));
  assert.equal(bought.deck.at(-1).cardId, worldOffer.id);
  assert.equal(bought.scene.cards.find(offer => offer.id === worldOffer.id).purchased, true);

  const boss = roundTrip(winQuickFight(quickRouteToBoss(altar, 'warm-anvil')));
  reject(draft(boss, boss.scene.cardIds.slice(0, 1)), /expected exactly 3/);
  reject(draft(boss, [...boss.scene.cardIds.slice(0, 2), classDefs.find(card => card.rarity === 'common').id]), /cardIds\[2\]/);
});

test('opened treasure snapshots require a treasure node, a valid gold roll and no draft', () => {
  const registry = fixtures(quickPack(21), floor22Marsh);
  const altar = select(createRun({ seed: 'treasure-snapshot', registry }), 'portal-f21');
  const map = chooseBlessing(altar, 'warm-anvil');
  const normal = winQuickFight(select(map, 'f21-r1-n1'));
  const mid = skip(winQuickFight(select(skip(normal), 'f21-r2-n2')));
  const chest = select(mid, nodeAt(mid, 3, 'treasure'));
  const opened = dispatch(chest, { type: 'OPEN_TREASURE' });
  assert.ok(opened.scene.relicId);
  const relicIds = registry[1].pools.relics.map(({ id }) => id);
  const exhausted = roundTrip({ ...opened, relics: relicIds, scene: { ...opened.scene, relicId: null } });
  assert.equal(skip(exhausted).phase, 'map');

  const reject = (state, change, reason) => assert.throws(() => deserializeState(serializeState({
    ...state, scene: { ...state.scene, ...change },
  })), reason);
  for (const gold of [24, 41, 25.5, '25']) reject(opened, { gold }, /scene\.gold/);
  for (const cardIds of [[normal.scene.cardIds[0]], null]) reject(opened, { cardIds }, /scene\.cardIds: expected exactly 0 entries/);
  reject(opened, { source: 'combat' }, /reward source differs from node/);
  reject(normal, opened.scene, /reward source differs from node/);
  reject(opened, { relicId: relicIds.find(id => !opened.relics.includes(id)) }, /scene\.relicId/);
  const otherFloorRelic = registry[2].pools.relics[0].id;
  reject({ ...opened, relics: [...opened.relics, otherFloorRelic] }, { relicId: otherFloorRelic }, /scene\.relicId/);
});

test('F22 snapshots preserve summons, status pressure and the multi-floor path', () => {
  const registry = fixtures(quickPack(21), quickDungeon(floor22Marsh, { keepBoss: true }), floor23Spire);
  const kilnAltar = select(createRun({ registry }), 'portal-f21');
  const marshAltar = roundTrip(skip(winQuickFight(quickRouteToBoss(kilnAltar, 'warm-anvil'))));
  assert.equal(marshAltar.floor, 22);
  assert.deepEqual(marshAltar.clearedFloors, [21]);
  const boss = quickRouteToBoss(marshAltar, 'dew-crown');
  assert.equal(boss.combat.enemies[0].statuses.poison, 3);
  const summon = dispatch(roundTrip(boss), { type: 'END_TURN' });
  assert.deepEqual(summon.combat.enemies.map(foe => [foe.definition.id, foe.hp]),
    [['sovereign-of-shards', 104], ['shard-minion', 8]]);
  assert.equal(summon.combat.nextEnemyId, 3);
  assert.equal(summon.player.hp, boss.player.hp, 'a newly summoned enemy does not attack yet');

  const debuffed = dispatch(roundTrip(summon), { type: 'END_TURN' });
  assert.deepEqual(debuffed.combat.player.statuses, { ...boss.combat.player.statuses, weak: 2, frail: 2 });
  const poisoned = roundTrip(dispatch(debuffed, { type: 'END_TURN' }));
  assert.equal(poisoned.combat.player.statuses.poison, 3);
  assert.equal(poisoned.path.length, 15);
  assert.deepEqual([...new Set(poisoned.path.map(step => step.floor))], [20, 21, 22]);

  const tampered = structuredClone(summon);
  tampered.combat.summons[0].art = './old-minion.webp';
  tampered.combat.enemies[1].definition.art = './other-minion.webp';
  assert.deepEqual(deserializeState(serializeState(tampered)), summon, 'summon art refreshed without altering the actor');
  tampered.combat.summons[0].maxHp++;
  assert.throws(() => deserializeState(serializeState(tampered)), /summon definitions differ from encounter/);
  tampered.combat.summons[0].maxHp--;
  tampered.combat.enemies[1].definition.name = 'Other Minion';
  assert.throws(() => deserializeState(serializeState(tampered)), /enemy definition differs from encounter/);
});

test('F23 snapshots preserve Ritual, Strength, shield, and multi-hit continuation', () => {
  const registry = fixtures(quickPack(21), quickDungeon(floor22Marsh), quickDungeon(floor23Spire, { keepBoss: true }));
  const kiln = select(createRun({ registry }), 'portal-f21');
  const marsh = skip(winQuickFight(quickRouteToBoss(kiln, 'warm-anvil')));
  const spire = roundTrip(skip(winQuickFight(quickRouteToBoss(marsh, 'clearwater-oath'))));
  assert.equal(spire.floor, 23);
  const boss = roundTrip(quickRouteToBoss(spire, 'zenith-vow'));
  assert.deepEqual(boss.clearedFloors, [21, 22]);
  assert.equal(boss.path.length, 22);
  const action = { type: 'END_TURN' };
  const shielded = roundTrip(dispatch(boss, action));
  const [foe] = shielded.combat.enemies;
  assert.equal(foe.definition.id, 'celestial-arbiter');
  assert.equal(foe.block, 17);
  assert.deepEqual(foe.statuses, { ritual: 2, strength: 2 });
  assert.deepEqual(foe.definition.intents[foe.intentIndex].effects, [{ type: 'attack', amount: 9, hits: 3 }]);
  const attacked = dispatch(shielded, action);
  assert.equal(attacked.player.hp, shielded.player.hp - (33 - shielded.combat.player.block));
  assert.equal(roundTrip(attacked).combat.enemies[0].statuses.strength, 4);
  assert.equal(serializeState(dispatch(roundTrip(shielded), action)), serializeState(attacked));
});

test('bounded hero stats round-trip without a starter-only pin; combat still must match the run', () => {
  const altar = select(createRun(), 'portal-f21');
  Object.assign(altar.player, { hp: 81, maxHp: 81, maxEnergy: 4, drawPerTurn: 6, maxHandSize: 12 });
  const battle = select(chooseBlessing(roundTrip(altar), 'warm-anvil'), 'f21-r1-n0');
  assert.equal(roundTrip(battle).combat.hand.length, 6);
  assert.equal(battle.combat.player.energy, 4);
  for (const key of ['maxHp', 'maxEnergy', 'drawPerTurn', 'maxHandSize']) {
    for (const value of [0, 1.5, 1000, '7']) {
      const bad = { ...altar, player: { ...altar.player, [key]: value } };
      assert.throws(() => deserializeState(serializeState(bad)), new RegExp(key));
    }
    const mismatch = structuredClone(battle);
    mismatch.combat.player[key]++;
    assert.throws(() => deserializeState(serializeState(mismatch)), /differs from run/);
  }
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
    { type: 'PLAY_CARD', cardInstanceId: 'embark-warrior', targetId: 'portal-f21' },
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
  invalid(base, item => item.registry.shift(), /missing base/);
  invalid(base, item => item.extra = true, /unknown field/);
  invalid(base, item => item.deck[0].cardId = 'absent', /unknown card/);
  invalid(base, item => item.deck[1].id = item.deck[0].id, /duplicate ID/);
  invalid(base, item => item.player.hp = 81, /hp/);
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


test('snapshots accept temporary statuses and permanent curses, but not the reverse', () => {
  const pack = quickPack(21, pack => {
    pack.topology.slots.event = ['borrowed-mold'];
    const clash = pack.pools.enemies.normal[0].enemies[0];
    clash.intents = [{ type: 'mixed', name: 'Burn', effects: [{ type: 'add-card', cardId: 'cinder-burn', pile: 'hand' }] }];
    pack.topology.slots.combat = [pack.pools.enemies.normal[0].id];
  });
  const altar = select(createRun({ registry: fixtures(pack) }), 'portal-f21');
  const map = roundTrip(chooseBlessing(altar, 'stoked-hearth'));
  assert.equal(map.deck.at(-1).cardId, 'kiln-brand');
  const clean = skip(winQuickFight(select(map, nodeAt(map, 1, 'combat'))));
  const event = select(clean, nodeAt(clean, 2, 'event'));
  const cursed = roundTrip(play(event, 'take-the-shackle', 'event'));
  const shop = select(cursed, nodeAt(cursed, 3, 'shop'));
  const depart = dispatch(shop, { type: 'LEAVE_SHOP' });
  const battle = select(depart, nodeAt(depart, 4, 'combat'));
  const active = roundTrip(dispatch(battle, { type: 'END_TURN' }));
  const burn = active.combat.hand.find(card => card.cardId === 'cinder-burn');
  assert.equal(burn.id, 'temp-1');
  assert.equal(active.deck.at(-1).cardId, 'iron-shackle');
  for (const invalid of ['iron-shackle', 'kiln-brand']) {
    const tampered = structuredClone(active);
    tampered.combat.hand.find(card => card.id === burn.id).cardId = invalid;
    assert.throws(() => deserializeState(serializeState(tampered)), /cannot be temporary/);
  }
  const badDeck = structuredClone(active);
  badDeck.deck.at(-1).cardId = 'dazed';
  assert.throws(() => deserializeState(serializeState(badDeck)), /status cards are combat-only/);
  // Return a legitimate terminal snapshot, then tamper with its stored receipt.
  let defeat = structuredClone(active);
  defeat.player.hp = defeat.combat.player.hp = 2;
  defeat = roundTrip(dispatch(defeat, { type: 'END_TURN' }));
  assert.equal(defeat.phase, 'defeat');
  const base = roundTrip(dispatch(defeat, { type: 'RETURN_TO_BASE' }));
  assert.equal(base.lastReceipt.deck.at(-1).cardId, 'iron-shackle');
  base.lastReceipt.deck.at(-1).cardId = 'slag-gunk';
  assert.throws(() => deserializeState(serializeState(base)), /lastReceipt.deck: status cards are combat-only/);
});
