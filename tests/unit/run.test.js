import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createRun, createRunReceipt, dispatch, getActionCards, getActiveModifiers, getRemovalPrice, getRunCardDefinitions, SHOP_CARD_PRICES,
} from '../../src/engine/run.js';
import { deepFreeze } from '../../src/engine/types.js';
import { floor21Kiln } from '../../src/worlds/floor21-kiln.js';
import { floor22Marsh } from '../../src/worlds/floor22-marsh.js';
import { floor23Spire } from '../../src/worlds/floor23-spire.js';
import { getHeroClass, listHeroClasses } from '../../src/worlds/index.js';
import { attacking, chooseBlessing, fixtures, nodeAt, play, quickDungeon, quickPack, quickRouteToBoss,
  select, skip, winQuickFight } from '../helpers.js';

const { starterDeck: STARTER_DECK } = getHeroClass('warrior');

function atBlessing(pack = quickPack(21), ...more) {
  return select(createRun({ seed: 'controller', registry: fixtures(pack, ...more) }), 'portal-f21');
}

function onMap(state = atBlessing(), id = 'warm-anvil') {
  return chooseBlessing(state, id);
}

function afterNormal(state, take = false) {
  const reward = winQuickFight(select(state, nodeAt(state, 1, 'combat')));
  return take ? play(reward, `reward-${reward.scene.cardIds[0]}`, 'reward') : skip(reward);
}

function throughEvent(state) {
  state = play(state, 'advance', nodeAt(state, 2, 'event'));
  const option = getActionCards(state).find(card => ['sell-scrap', 'walk-on'].includes(card.id));
  return play(state, option.id, 'event');
}

function enterMidpoint(state, nodeType) {
  return select(throughEvent(afterNormal(state)), nodeAtForMidpoint(nodeType, state.floor));
}

const nodeAtForMidpoint = (type, floor) => `f${floor}-r3-n${['elite', 'shop', 'treasure'].indexOf(type)}`;

function beforeBoss(state) {
  const node = state.graph.nodes.find(node => node.row === 4 && getActionCards(state)[0].legalTargets.includes(node.id));
  state = select(state, node.id);
  if (state.phase === 'combat') state = skip(winQuickFight(state));
  else {
    const option = getActionCards(state).find(card => ['sell-scrap', 'walk-on'].includes(card.id));
    state = play(state, option.id, 'event');
  }
  return select(state, nodeAt(state, 5, 'rest'));
}

test('both class cards initialize exact starters via the unified portal command', () => {
  const start = deepFreeze(createRun({ seed: 125, registry: fixtures(quickPack(21)) }));
  assert.deepEqual(getActionCards(start).map(({ id, legalTargets }) => [id, legalTargets]),
    [['embark-warrior', ['portal-f21']], ['embark-rogue', ['portal-f21']]]);
  for (const [heroId, maxHp, size] of [['warrior', 80, 10], ['rogue', 70, 12]]) {
    const embarked = play(start, `embark-${heroId}`, 'portal-f21');
    assert.deepEqual(embarked, dispatch(start, { type: 'EMBARK', heroId, nodeId: 'portal-f21' }));
    assert.equal(embarked.heroId, heroId);
    assert.equal(embarked.floor, 21);
    assert.equal(embarked.phase, 'blessing');
    assert.equal(new Set(embarked.scene.optionIds).size, 3);
    assert.deepEqual(embarked.player, { hp: maxHp, maxHp, gold: 99, maxEnergy: 3, drawPerTurn: 5, maxHandSize: 10 });
    assert.deepEqual(embarked.deck, getHeroClass(heroId).starterDeck);
    assert.equal(embarked.deck.length, size);
    assert.equal(embarked.nextCardId, size + 1);
    assert.throws(() => dispatch(embarked, { type: 'EMBARK', heroId, nodeId: 'portal-f21' }), /not legal in phase/);
  }
  const altar = play(start, 'embark-warrior', 'portal-f21');
  const map = play(altar, 'warm-anvil', 'altar');
  assert.deepEqual(map, onMap(altar));
  assert.equal(map.phase, 'map');
  const node = nodeAt(map, 1, 'combat');
  const battle = play(map, 'advance', node);
  assert.deepEqual(battle, select(map, node));
  assert.deepEqual(battle.deck, STARTER_DECK);
  assert.equal(battle.combat.player.statuses.strength, 1);
  assert.equal(battle.combat.hand.length, 5);
  assert.equal(battle.rng.state, battle.combat.rng.state);
  assert.equal(start.phase, 'base');
});

test('Smoke Step blocks and weakens the selected enemy in one action', () => {
  const pack = quickPack(21, pack => {
    for (const fight of pack.pools.enemies.normal) fight.enemies.forEach(enemy => { enemy.maxHp = 30; });
  });
  const start = createRun({ seed: 'smoke-step', registry: fixtures(pack) });
  const map = onMap(play(start, 'embark-rogue', 'portal-f21'));
  // Start with the whole deck visible so the test is independent of the shuffle.
  map.player.maxHandSize = map.player.drawPerTurn = 12;
  const battle = select(map, nodeAt(map, 1, 'combat'));
  const { id } = battle.combat.hand.find(card => card.cardId === 'smoke-step');
  assert.throws(() => play(battle, id, 'player'), /illegal target/i);
  const after = play(battle, id, 'enemy-1');
  assert.equal(after.phase, 'combat');
  assert.equal(after.scene, null);
  assert.equal(after.combat.player.block, 7);
  assert.equal(after.combat.player.energy, battle.combat.player.energy - 1);
  assert.equal(after.combat.enemies[0].statuses.weak, 1);
  assert.equal(after.combat.hand.length, battle.combat.hand.length - 1);
  assert.ok(after.combat.discardPile.some(card => card.id === id));
});

for (const { id: heroId, name } of listHeroClasses()) test(`${name}: seeded drafts and shops split Class and current World pools`, () => {
  const packs = [floor21Kiln, floor22Marsh, floor23Spire].map(pack => quickDungeon(pack));
  const registry = fixtures(...packs);
  const defs = new Map(getRunCardDefinitions(registry, heroId).map(def => [def.id, def]));
  const totals = new Map();
  function checkDraft(reward, source) {
    assert.equal(reward.scene.source, source);
    const cards = reward.scene.cardIds.map(id => defs.get(id));
    assert.equal(new Set(cards).size, 3);
    assert.deepEqual(cards.slice(0, 2).map(card => card.pool), ['class', 'world']);
    for (const card of cards) {
      if (card.pool === 'class') assert.equal(card.heroId, reward.heroId);
      else assert.equal(card.floor, reward.floor);
      if (source === 'boss') assert.equal(card.rarity, 'rare');
    }
    const key = `${reward.floor}:${source}`;
    totals.set(key, (totals.get(key) ?? 0) + cards.filter(card => card.pool === 'class').length);
  }
  const seeds = 120;
  for (let seed = 0; seed < seeds; seed++) {
    let altar = play(createRun({ seed, registry }), `embark-${heroId}`, 'portal-f21');
    for (const pack of packs) {
      let state = chooseBlessing(altar, pack.pools.blessings[0].id);
      const normal = winQuickFight(select(state, nodeAt(state, 1, 'combat')));
      checkDraft(normal, 'combat');
      state = skip(normal);
      state = skip(winQuickFight(select(state, nodeAt(state, 2, 'combat'))));
      const shop = select(state, nodeAt(state, 3, 'shop'));
      const rack = shop.scene.cards.map(offer => defs.get(offer.id));
      assert.equal(new Set(rack).size, 6);
      assert.equal(rack.filter(card => card.pool === 'class' && card.heroId === shop.heroId).length, 3);
      assert.equal(rack.filter(card => card.pool === 'world' && card.floor === shop.floor).length, 3);

      // Sample the other branch without changing the continuation RNG.
      checkDraft(winQuickFight(select(state, nodeAt(state, 3, 'elite'))), 'elite');
      state = dispatch(shop, { type: 'LEAVE_SHOP' });
      state = skip(winQuickFight(select(state, nodeAt(state, 4, 'combat'))));
      state = dispatch(select(state, nodeAt(state, 5, 'rest')), { type: 'REST' });
      const boss = winQuickFight(select(state, nodeAt(state, 6, 'boss')));
      checkDraft(boss, 'boss');
      altar = skip(boss);
    }
    assert.equal(altar.phase, 'victory');
  }
  assert.equal(totals.size, 9);
  for (const [key, classCount] of totals) {
    const share = classCount / (3 * seeds);
    assert.ok(share >= 0.4 && share <= 0.6, `${key}: Class share ${share}`);
  }
});

test('normal combat victory awards seeded 12–20 Gold and 3 distinct cards, take or skip', () => {
  const map = onMap();
  const battle = select(map, nodeAt(map, 1, 'combat'));
  const reward = winQuickFight(battle);
  assert.equal(reward.scene.source, 'combat');
  assert.equal(reward.combat, null);
  assert.equal(new Set(reward.scene.cardIds).size, 3);
  assert.ok(reward.scene.gold >= 12 && reward.scene.gold <= 20);
  assert.equal(reward.player.gold, battle.player.gold + reward.scene.gold);
  assert.equal(reward.relics.length, 0);
  assert.equal(reward.battlesWon, 1);
  assert.deepEqual(reward, winQuickFight(battle));
  const cardId = reward.scene.cardIds[1];
  const taken = dispatch(reward, { type: 'TAKE_REWARD', cardId });
  assert.deepEqual(taken, play(reward, `reward-${cardId}`, 'reward'));
  assert.deepEqual(taken.deck.at(-1), { id: 'card-11', cardId, upgraded: false });
  assert.equal(taken.phase, 'map');
  assert.deepEqual(skip(reward).deck, battle.deck);
  assert.throws(() => dispatch(reward, { type: 'TAKE_REWARD', cardId: 'strike' }), /not an offered reward/);
});

test('elite victory grants 28–36 Gold, one floor relic and 3 card choices', () => {
  const battle = enterMidpoint(onMap(), 'elite');
  const reward = winQuickFight(battle);
  assert.equal(reward.scene.source, 'elite');
  assert.equal(new Set(reward.scene.cardIds).size, 3);
  assert.ok(reward.scene.gold >= 28 && reward.scene.gold <= 36);
  assert.equal(reward.player.gold - battle.player.gold, reward.scene.gold);
  assert.deepEqual(reward.relics, [reward.scene.relicId]);
  assert.ok(reward.registry[1].pools.relics.some(relic => relic.id === reward.scene.relicId));
});

test('event choice cards apply their exact risk and reward once', () => {
  const pack = quickPack(21, pack => { pack.topology.slots.event = ['borrowed-mold']; });
  const map = afterNormal(onMap(atBlessing(pack)), true);
  const event = select(map, nodeAt(map, 2, 'event'));
  assert.equal(event.phase, 'event');
  assert.deepEqual(getActionCards(event).map(card => card.id), ['hold-clamp', 'sell-scrap', 'take-the-shackle']);
  const molded = play(event, 'hold-clamp', 'event');
  assert.equal(molded.player.hp, event.player.hp - 6);
  assert.equal(molded.deck.filter(card => card.upgraded).length, 1);
  assert.deepEqual(molded, dispatch(event, { type: 'CHOOSE_EVENT', choiceId: 'hold-clamp' }));
  const sold = play(event, 'sell-scrap', 'event');
  assert.equal(sold.player.gold, event.player.gold + 18);
  assert.throws(() => play(molded, 'hold-clamp', 'event'), /no such action card/);
  assert.throws(() => dispatch(event, { type: 'CHOOSE_EVENT', choiceId: 'made-up' }), /unknown event choice/);
});

test('campfire Rest heals floor(30% of max HP) and Smith upgrades exactly one eligible card', () => {
  const pack = quickPack(21, pack => {
    pack.pools.blessings[0].effects = [{ type: 'lose-hp', amount: 33 }];
  });
  const shop = enterMidpoint(onMap(atBlessing(pack)), 'shop');
  const rest = beforeBoss(dispatch(shop, { type: 'LEAVE_SHOP' }));
  const healed = play(rest, 'rest', 'campfire');
  assert.deepEqual(healed, dispatch(rest, { type: 'REST' }));
  assert.equal(healed.player.hp, rest.player.hp + 24);
  const selecting = play(rest, 'smith', 'campfire');
  assert.equal(selecting.scene.mode, 'smith');
  assert.deepEqual(dispatch(selecting, { type: 'CANCEL_SELECTION' }), rest);
  const smithed = play(selecting, 'card-1', 'campfire');
  assert.deepEqual(smithed, dispatch(rest, { type: 'SMITH', cardInstanceId: 'card-1' }));
  assert.deepEqual(smithed.deck.map(card => card.upgraded), [true, ...Array(9).fill(false)]);
  assert.equal(smithed.player.hp, rest.player.hp);
  assert.throws(() => dispatch(rest, { type: 'SMITH', cardInstanceId: 'nonexistent' }), /not eligible/);
  assert.throws(() => dispatch(smithed, { type: 'REST' }), /not legal/);
});

test('opening treasure grants loot once and waits for Continue before returning to the map', () => {
  const chest = deepFreeze(enterMidpoint(onMap(), 'treasure'));
  assert.throws(() => play(chest, 'open', 'merchant'), /illegal target/);
  const opened = deepFreeze(play(chest, 'open', 'chest'));
  assert.deepEqual(opened, dispatch(chest, { type: 'OPEN_TREASURE' }));
  assert.equal(opened.phase, 'reward');
  const { gold, relicId } = opened.scene;
  assert.deepEqual(opened.scene, { type: 'reward', source: 'treasure', gold, relicId, cardIds: [] });
  assert.ok(Number.isInteger(gold) && gold >= 25 && gold <= 40);
  assert.equal(opened.player.gold, chest.player.gold + gold);
  assert.ok(floor21Kiln.pools.relics.some(relic => relic.id === relicId));
  assert.deepEqual(opened.relics, [...chest.relics, relicId]);
  assert.throws(() => dispatch(opened, { type: 'OPEN_TREASURE' }), /not legal/);
  assert.throws(() => dispatch(opened, { type: 'TAKE_REWARD', cardId: 'strike' }), /not an offered reward/);
  assert.deepEqual(getActionCards(opened), [{ id: 'skip-reward', name: 'Continue', legalTargets: ['reward'],
    command: { type: 'SKIP_REWARD' } }]);
  const map = skip(opened);
  assert.deepEqual(map, play(opened, 'skip-reward', 'reward'));
  assert.deepEqual(map, { ...opened, phase: 'map', scene: null });
  assert.ok(nodeAt(map, 4, 'combat'));
});

test('shop inventory, rarity bands, purchases and one escalating removal per shop', () => {
  const pack = quickPack(21, pack => {
    pack.pools.blessings[2].effects = [{ type: 'gold', amount: 350 }];
  });
  const shop = deepFreeze(enterMidpoint(onMap(atBlessing(pack, quickPack(22)), 'kiln-tithe'), 'shop'));
  const defs = getRunCardDefinitions(shop.registry, shop.heroId);
  assert.equal(new Set(shop.scene.cards.map(({ id }) => id)).size, 6);
  assert.equal(new Set(shop.scene.relics.map(({ id }) => id)).size, 2);
  for (const { id, price } of shop.scene.cards) {
    const [low, high] = SHOP_CARD_PRICES[defs.find(def => def.id === id).rarity];
    assert.ok(price >= low && price <= high);
  }
  assert.ok(shop.scene.relics.every(({ price }) => price >= 120 && price <= 160));

  const offer = shop.scene.cards[0];
  const bought = play(shop, `buy-${offer.id}`, 'merchant');
  assert.equal(bought.player.gold, shop.player.gold - offer.price);
  assert.equal(bought.deck.at(-1).cardId, offer.id);
  assert.throws(() => dispatch(bought, { type: 'BUY_CARD', cardId: offer.id }), /not available/);
  const relic = bought.scene.relics[0];
  const equipped = play(bought, `relic-${relic.id}`, 'merchant');
  assert.equal(equipped.player.gold, bought.player.gold - relic.price);
  assert.deepEqual(equipped.relics, [relic.id]);
  assert.equal(getRemovalPrice(equipped), 75);

  const selecting = play(equipped, 'remove', 'pedestal');
  assert.equal(selecting.scene.mode, 'remove');
  const removed = play(selecting, 'card-1', 'pedestal');
  assert.equal(removed.player.gold, equipped.player.gold - 75);
  assert.equal(removed.deck.find(card => card.id === 'card-1'), undefined);
  assert.equal(getRemovalPrice(removed), 100);
  assert.throws(() => dispatch(removed, { type: 'REMOVE_CARD', cardInstanceId: 'card-2' }), /service has been used/);

  const rest = beforeBoss(play(removed, 'leave-shop', 'merchant'));
  const map = play(rest, 'rest', 'campfire');
  const boss = winQuickFight(select(map, nodeAt(map, 6, 'boss')));
  const nextShop = enterMidpoint(onMap(skip(boss), 'f22-warm-anvil'), 'shop');
  const nextRemoval = dispatch(nextShop, { type: 'REMOVE_CARD', cardInstanceId: 'card-2' });
  assert.equal(nextRemoval.player.gold, nextShop.player.gold - 100);
  assert.equal(getRemovalPrice(nextRemoval), 125);
  assert.equal(shop.scene.removed, false);
});

test('bosses grant a three-Rare draft, a relic, and heal between registered floors until F23', () => {
  const packs = [floor21Kiln, floor22Marsh, floor23Spire].map(original => {
    const pack = quickDungeon(original);
    // Leave an odd HP deficit even after the pre-boss rest to prove rounding.
    pack.pools.blessings[0].effects = [{ type: 'lose-hp', amount: pack.floor === 23 ? 31 : 53 }];
    return pack;
  });
  let state = atBlessing(...packs, quickPack(24));
  for (const pack of packs) {
    const { floor, pools } = pack;
    assert.equal(state.floor, floor);
    assert.equal(state.phase, 'blessing');
    assert.deepEqual(new Set(state.scene.optionIds), new Set(pools.blessings.map(def => def.id)));
    for (const earlier of packs.filter(pack => pack.floor < floor)) {
      assert.ok(!getActiveModifiers(state).some(modifier => modifier.id === earlier.pools.blessings[0].id));
    }
    const battle = quickRouteToBoss(state, pools.blessings[0].id);
    const boss = winQuickFight(battle);
    assert.ok(boss.scene.gold >= 60 && boss.scene.gold <= 80);
    assert.equal(boss.player.gold - battle.player.gold, boss.scene.gold);
    assert.equal(boss.relics.length, battle.relics.length + 1);
    const defs = getRunCardDefinitions(boss.registry, boss.heroId);
    assert.equal(new Set(boss.scene.cardIds).size, 3);
    assert.ok(boss.scene.cardIds.every(id => defs.find(card => card.id === id)?.rarity === 'rare'));
    state = dispatch(boss, { type: 'TAKE_REWARD', cardId: boss.scene.cardIds[0] });
    assert.equal(state.player.hp, boss.player.hp + (floor < 23 ? Math.floor((boss.player.maxHp - boss.player.hp) / 2) : 0));
  }

  assert.equal(state.phase, 'victory');
  assert.deepEqual(getActionCards(state), [{
    id: 'return-to-base', name: 'Return to Floor 20', legalTargets: ['base'], command: { type: 'RETURN_TO_BASE' },
  }]);
  const receipt = createRunReceipt(state);
  assert.deepEqual(receipt.clearedFloors, [21, 22, 23]);
  assert.equal(receipt.path.length, 22);
  assert.equal(receipt.outcome, 'victory');
  const base = play(state, 'return-to-base', 'base');
  assert.equal(base.phase, 'base');
  assert.equal(base.player.hp, 80);
  assert.equal(base.player.gold, 99);
  assert.deepEqual(base.deck, STARTER_DECK);
  assert.deepEqual(base, { ...createRun({ seed: state.seed, registry: state.registry }), lastReceipt: receipt });
  assert.deepEqual(createRunReceipt(base), receipt);
  assert.equal(dispatch(state, { type: 'RETURN_TO_BASE', seed: 'next adventure' }).seed, 'next adventure');
});

test('run-scoped blessing persists after leaving its floor; defeat stops the run and can return to base', () => {
  const pack = quickPack(21);
  const lethal = quickPack(22, pack => {
    for (const encounter of pack.pools.enemies.normal) encounter.enemies[0].intents = [attacking(100)];
  });
  const map = onMap(atBlessing(pack, lethal), 'kiln-tithe');
  const rest = beforeBoss(dispatch(enterMidpoint(map, 'shop'), { type: 'LEAVE_SHOP' }));
  const ready = dispatch(rest, { type: 'REST' });
  const nextMap = onMap(skip(winQuickFight(select(ready, nodeAt(ready, 6, 'boss')))), 'f22-warm-anvil');
  assert.ok(getActiveModifiers(nextMap).some(def => def.id === 'kiln-tithe'));
  const battle = select(nextMap, nodeAt(nextMap, 1, 'combat'));
  assert.equal(battle.combat.hand.length, 6);
  const defeated = dispatch(battle, { type: 'END_TURN' });
  assert.equal(defeated.phase, 'defeat');
  assert.equal(defeated.player.hp, 0);
  const receipt = createRunReceipt(defeated);
  assert.deepEqual(receipt.clearedFloors, [21]);
  assert.equal(receipt.outcome, 'defeat');
  assert.deepEqual(dispatch(defeated, { type: 'RETURN_TO_BASE' }).lastReceipt, receipt);
});

test('invalid commands reject bad types, unaffordable offers, targets and unreachable nodes without mutation', () => {
  const base = createRun();
  for (const [action, err] of [
    [null, /action.type/],
    [{ type: 'UNKNOWN' }, /action.type/],
    [{ type: 'SELECT_NODE' }, /required field/],
    [{ type: 'END_TURN' }, /not legal/],
    [{ type: 'RETURN_TO_BASE' }, /not legal/],
    [{ type: 'PLAY_CARD', cardInstanceId: 'embark-warrior', targetId: 'altar' }, /illegal target/],
    [{ type: 'EMBARK', heroId: 'unknown', nodeId: 'portal-f21' }, /class is not available/],
    [{ type: 'EMBARK', heroId: 'rogue', nodeId: 'altar' }, /not reachable/],
    [{ type: 'SELECT_NODE', nodeId: 'portal-f21' }, /not legal in phase base/],
    [{ type: 'PLAY_CARD', cardInstanceId: 'ghost', targetId: 'portal-f21' }, /no such action card/],
  ]) assert.throws(() => dispatch(base, action), err);
  assert.throws(() => createRun({ registry: [] }), /Floor 20/);
  assert.throws(() => select(createRun({ registry: fixtures() }), 'portal-f21'), /no registered dungeon pack/);
  assert.throws(() => createRunReceipt(base), /has not ended/);
  const map = onMap();
  assert.throws(() => select(map, 'f21-r0-n0'), /not reachable/);
  assert.throws(() => select(map, 'f21-r6-n0'), /not reachable/);
  const poorPack = quickPack(21, pack => {
    pack.pools.blessings[0].effects = [{ type: 'gold', amount: -99 }];
  });
  const shop = deepFreeze(enterMidpoint(onMap(atBlessing(poorPack)), 'shop'));
  assert.throws(() => dispatch(shop, { type: 'BUY_CARD', cardId: shop.scene.cards[0].id }), /not enough gold/);
  assert.throws(() => dispatch(shop, { type: 'REMOVE_CARD' }), /not enough gold/);
  assert.equal(shop.scene.mode, 'browse');
});


test('each signature Special is gained at its Altar, upgradeable and outside every random offer pool', () => {
  const packs = [floor21Kiln, floor22Marsh, floor23Spire].map(pack => quickDungeon(pack));
  const signatures = [['stoked-hearth', 'kiln-brand'], ['moss-mantle', 'mirror-prism'], ['patient-orbit', 'star-oath']];
  let altar = atBlessing(...packs);
  for (const [blessingId, cardId] of signatures) {
    const defs = getRunCardDefinitions(altar.registry, altar.heroId);
    const draftOnly = ids => assert.ok(ids.every(id => {
      const def = defs.find(card => card.id === id);
      return ['common', 'uncommon', 'rare'].includes(def.rarity) && !['status', 'curse'].includes(def.type);
    }));
    assert.equal(altar.scene.optionIds.length, 3);
    assert.equal(altar.deck.some(card => card.cardId === cardId), false);
    let map = chooseBlessing(altar, blessingId);
    const signature = map.deck.at(-1);
    assert.equal(signature.cardId, cardId);
    for (const row of [1, 2]) {
      const reward = winQuickFight(select(map, nodeAt(map, row, 'combat')));
      draftOnly(reward.scene.cardIds);
      map = skip(reward);
    }
    const shop = select(map, nodeAt(map, 3, 'shop'));
    draftOnly(shop.scene.cards.map(card => card.id));
    const elite = winQuickFight(select(map, nodeAt(map, 3, 'elite')));
    draftOnly(elite.scene.cardIds);
    map = play(shop, 'leave-shop', 'merchant');
    map = skip(winQuickFight(select(map, nodeAt(map, 4, 'combat'))));
    const rest = select(map, nodeAt(map, 5, 'rest'));
    const smith = dispatch(rest, { type: 'SMITH' });
    assert.ok(getActionCards(smith).some(card => card.id === signature.id));
    const ready = dispatch(smith, { type: 'SMITH', cardInstanceId: signature.id });
    assert.deepEqual(ready.deck.at(-1), { ...signature, upgraded: true });
    const boss = winQuickFight(select(ready, nodeAt(ready, 6, 'boss')));
    draftOnly(boss.scene.cardIds);
    altar = skip(boss);
  }
  assert.equal(altar.phase, 'victory');
});

test('optional curses persist across fights, are not Smith candidates and can be purged at the Pedestal', () => {
  const kiln = quickPack(21, pack => {
    pack.topology.slots.event = ['borrowed-mold'];
    pack.pools.enemies.normal.forEach(({ enemies }) => {
      enemies[0].intents = [{ type: 'mixed', name: 'Clog', effects: [{ type: 'add-card', cardId: 'dazed', pile: 'hand' }] }];
    });
  });
  const spire = quickDungeon(floor23Spire);
  spire.topology.slots = { event: ['memory-ledger'] };
  let map = onMap(atBlessing(kiln, quickDungeon(floor22Marsh), spire));
  const event = select(afterNormal(map), nodeAt(afterNormal(map), 2, 'event'));
  const safe = play(event, 'sell-scrap', 'event');
  assert.deepEqual(safe.deck, event.deck);
  map = play(event, 'take-the-shackle', 'event');
  const curse = map.deck.at(-1);
  assert.equal(curse.cardId, 'iron-shackle');
  assert.equal(map.relics.length, event.relics.length + 1);
  const shop = select(map, nodeAt(map, 3, 'shop'));
  const removed = play(play(shop, 'remove', 'pedestal'), curse.id, 'pedestal');
  assert.ok(removed.deck.every(card => card.id !== curse.id));
  const depart = play(shop, 'leave-shop', 'merchant');
  const battle = select(depart, nodeAt(depart, 4, 'combat'));
  assert.ok(['hand', 'drawPile'].some(key => battle.combat[key].some(card => card.id === curse.id)));
  const withStatus = dispatch(battle, { type: 'END_TURN' });
  assert.ok(withStatus.combat.hand.some(card => card.id === 'temp-1'));
  const reward = winQuickFight(withStatus);
  assert.ok(reward.deck.every(card => card.cardId !== 'dazed'));
  assert.equal(reward.combat, null);
  map = skip(reward);
  const rest = select(map, nodeAt(map, 5, 'rest'));
  const smith = dispatch(rest, { type: 'SMITH' });
  assert.ok(!getActionCards(smith).some(card => card.id === curse.id));
  assert.throws(() => dispatch(smith, { type: 'SMITH', cardInstanceId: curse.id }), /not eligible/);
  map = dispatch(rest, { type: 'REST' });
  const marsh = skip(winQuickFight(select(map, nodeAt(map, 6, 'boss'))));
  const next = skip(winQuickFight(quickRouteToBoss(marsh, 'dew-crown')));
  assert.deepEqual(next.deck.at(-1), curse);
  map = onMap(next, 'zenith-vow');
  const after = afterNormal(map);
  const ledger = select(after, nodeAt(after, 2, 'event'));
  const signed = play(ledger, 'sign-the-ledger', 'event');
  assert.equal(signed.player.gold, ledger.player.gold + 90);
  assert.equal(signed.deck.at(-1).cardId, 'greed-debt');
});
