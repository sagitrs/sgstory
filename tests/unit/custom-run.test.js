import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getCardDefinition } from '../../src/engine/effects.js';
import { createCustomRun, currentCustomEvent, currentCustomNode, customCache, customDraft, customMap, customQuotes,
  customStock, dispatchCustom as step, previewCustomPlay, resolveCustomDiscovery, resolveCustomOp } from '../../src/engine/custom-run.js';
import { deserializeCustom, serializeCustom } from '../../src/engine/custom-serialize.js';
import { composePacks, customRngForFloor, resolveFloorCard } from '../../src/engine/floor-pack-deal.js';
import { floorSkill } from '../../src/engine/world-expedition.js';
import { eraFaction } from '../../src/worlds/era-factions.js';
import { BOX, CLASP, ERA_COUNTDOWN_CURSES, ERA_RELICS, FREQUENCY_JAM, HEAVY_MEMORY, LAB_RARES, ordinaryEraRelic, ORDINARY_ERA_RELICS, RING, RING_RARES } from '../../src/worlds/era-items.js';
import { CIPHER_STRIP, DRAFT_WEIGHTS, ERA_PACKS, ERA_PRICES, LOCAL_FACTIONS, MAX_ERA_INPUTS, TIERS, VICTORY_GOLD } from '../../src/worlds/era-rules.js';
import { getHeroClass } from '../../src/worlds/heroes.js';
import { at, boxRoute, choice, claspFight, constructFight, crossMix, customPolicy, dealtRows, districtMix, generationMix, halfClaspFight,
  held, heroes, inHand, jamFight, memoryRoute, mixedAidFight, mixedRival, mixes, resultOf, serve, start, until } from '../fixtures/custom-policy.js';

function simulate(hero, ids, seed, options) {
  let state = start(seed, ids, hero);
  const cursed = card => ERA_COUNTDOWN_CURSES.some(curse => curse.id === card.cardId);
  const { maxHP: baseHP } = state;
  const stats = { intake: state.gold, spend: 0, maxHP: baseHP, removals: 0, ticks: 0, grants: 0, fights: 0, elites: 0 };
  const rng = customRngForFloor(seed, ids);
  while (!resultOf(state) && state.revision < 8320) {
    const command = customPolicy(state, options);
    const next = step(state, command);
    if (next.scene.kind === 'fight' && state.scene.kind !== 'fight') stats.fights++;
    if (next.scene.kind === 'reward' && state.scene.kind === 'fight') {
      const node = currentCustomNode(state);
      assert.equal(next.gold - state.gold, rng('payout', node.r, node.col).nextInt(...VICTORY_GOLD[node.type]));
      if (node.type === 'elite') stats.elites++;
      const newlyOwned = next.items.filter(id => !state.items.includes(id));
      if (node.type === 'normal') assert.deepEqual(newlyOwned, []);
      else {
        const factions = LOCAL_FACTIONS[node.card.sourceWorld];
        const boss = node.type === 'endpoint';
        const first = boss ? factions[1] : rng('drop', node.r, node.col, 'faction').pick(factions);
        const rolled = boss || rng('drop', node.r, node.col, 'tier').nextInt(1, 4) > 3 ? 'rare' : 'uncommon';
        const tiers = [rolled, ...['rare', 'uncommon', 'common'].filter(tier => tier !== rolled)];
        const candidates = tiers.flatMap(tier => [first, factions.find(faction => faction !== first)].map(faction =>
          ORDINARY_ERA_RELICS.filter(relic => relic.faction === faction && relic.rarity === tier && !state.items.includes(relic.id))))
          .find(bucket => bucket.length);
        assert.deepEqual(newlyOwned, candidates ? [rng('drop', node.r, node.col, 'relic').pick(candidates).id] : []);
      }
      const draft = customDraft(next);
      assert.equal(new Set(draft).size, 3);
      if (node.type === 'endpoint') {
        const rares = pool => pool.filter(card => card.rarity === 'rare').map(card => card.id);
        const fromHero = rares(getHeroClass(hero).classCards);
        const fromLocal = rares(Object.values(ERA_PACKS).flatMap(pack => pack.cards));
        assert.ok(fromHero.includes(draft[0]) && fromLocal.includes(draft[1]));
        assert.ok((rng('draft-source', node.r).nextInt(0, 1) ? fromLocal : fromHero).includes(draft[2]));
      }
    }
    if (next.gold >= state.gold) stats.intake += next.gold - state.gold;
    else stats.spend += state.gold - next.gold;
    stats.maxHP = Math.max(stats.maxHP, next.maxHP);
    if (next.items !== state.items) {
      assert.equal(next.items.length, new Set(next.items).size);
      stats.grants += next.items.filter(id => !state.items.includes(id) && ERA_RELICS.some(relic => relic.id === id)).length;
    }
    if (next.deck !== state.deck) {
      const cards = new Map(next.deck.map(card => [card.id, card]));
      for (const card of state.deck) {
        const after = cards.get(card.id);
        if (cursed(card)) stats.ticks += card.combatsRemaining - (after?.combatsRemaining ?? 0);
        else if (!after && card.cardId !== FREQUENCY_JAM.id && !floorSkill(card.cardId)) stats.removals++;
      }
      assert.ok(next.deck.filter(card => floorSkill(card.cardId)).length <= 2);
    }
    state = next;
  }
  assert.ok(resultOf(state), 'all runs terminate');
  assert.ok(stats.intake <= 785 && stats.maxHP <= baseHP + 18 && stats.removals <= 3 && stats.grants <= 10 && stats.fights <= 8,
    JSON.stringify({ hero, seed, ids, ...stats }));
  assert.equal(state.gold, stats.intake - stats.spend);
  assert.equal(new Set(state.route).size, state.route.length);
  assert.ok(!state.deck.some(card => floorSkill(card.cardId)));
  if (resultOf(state).startsWith('victory')) assert.equal(state.route.length, 11);
  return { ...stats, result: resultOf(state), route: state.route };
}

for (const ids of mixes) for (const hero of heroes) {
  const name = ids.length === 11 ? 'all-11' : ids.join('+');
  test(`200 first-attempt Duels plus elite and paid Deliver witnesses: ${name} ${hero}`, t => {
    const results = {};
    const max = { intake: 0, spend: 0, maxHP: 0, removals: 0, ticks: 0, grants: 0 };
    for (let seed = 0; seed < 200; seed++) {
      const run = simulate(hero, ids, seed, { engage: true, shop: true });
      assert.ok(['victory-duel', 'defeat'].includes(run.result));
      results[run.result] = (results[run.result] ?? 0) + 1;
      for (const metric of Object.keys(max)) max[metric] = Math.max(max[metric], run[metric]);
    }
    assert.ok(results['victory-duel'] >= 50, JSON.stringify(results));
    let witness = null;
    for (let seed = 0; seed < 200 && witness === null; seed++) {
      const run = simulate(hero, ids, seed, { elite: true, deliver: true, engage: true });
      if (run.result === 'victory-deliver' && run.elites === 2) witness = seed;
    }
    assert.notEqual(witness, null, 'both elites and Deliver in one legal run');
    t.diagnostic(`${name} ${hero} ${JSON.stringify({ results, max, twoEliteDeliverSeed: witness })}`);
  });
}

function paidFinish(state) {
  const endpoint = until(state, s => at(s, 11, 'endpoint'), { deliver: true });
  const { deliver } = customQuotes(endpoint);
  assert.ok(endpoint.items.includes(deliver.itemId));
  const won = step(endpoint, ['deliver']);
  assert.equal(resultOf(won), 'victory-deliver');
  assert.equal(won.gold, endpoint.gold - deliver.gold);
  assert.deepEqual(won.items, endpoint.items.filter(item => item !== deliver.itemId));
  assert.deepEqual(customDraft(won), []);
  return won;
}

for (const hero of heroes) test(`legal mixed-year custody and paid Deliver witnesses (10, 0, 32, 49): ${hero}`, () => {
  const giveBox = boxRoute(districtMix, 10, hero);
  assert.ok(giveBox.items.includes(BOX));
  assert.ok(giveBox.deck.some(card => card.cardId === FREQUENCY_JAM.id));
  const lab = serve(giveBox, 6, 'central-lab', { deliver: true });
  const decode = choice(lab, 'decode');
  const jam = lab.deck.find(card => card.cardId === FREQUENCY_JAM.id);
  const link = resolveCustomOp(lab, decode).params.bargain.forecast.find(effect => effect.type === 'linked');
  assert.equal(link.removed, jam.id);
  assert.equal(link.take, BOX);
  const decoded = step(lab, decode);
  assert.ok(!decoded.items.includes(BOX) && !decoded.deck.some(card => card.id === jam.id));
  assert.equal(decoded.items.filter(id => LAB_RARES.includes(id)).length, 2);
  assert.ok(decoded.items.includes(CIPHER_STRIP));
  paidFinish(decoded);

  const ring = memoryRoute(hero);
  const memory = state => state.deck.find(card => card.cardId === HEAVY_MEMORY.id);
  assert.ok(ring.items.includes(RING));
  assert.equal(memory(ring).combatsRemaining, 2);
  const junk = serve(ring, 6, 'junk-shop', { deliver: true });
  assert.equal(memory(junk).combatsRemaining, 1);
  assert.equal(memory(junk).lastCountedNode, 'custom:5:0');
  const honored = step(junk, choice(junk, 'return-ring'));
  assert.deepEqual(memory(honored), memory(junk));
  assert.ok(!honored.items.includes(RING) && RING_RARES.every(id => honored.items.includes(id)));
  assert.equal(honored.hp, honored.maxHP);
  assert.ok(!memory(paidFinish(honored)));

  const labFirst = serve(start(32, districtMix, hero), 3, 'central-lab', { cacheFaction: 'furnace-kin' });
  const give = held(labFirst, 'furnace-kin');
  assert.equal(ordinaryEraRelic(give).rarity, 'common');
  assert.equal(resolveCustomOp(labFirst, choice(labFirst, 'decode')).reasonKey, 'missingLinkedJam');
  assert.equal(resolveCustomOp(labFirst, ['pass']).allowed, true);
  const traded = step(labFirst, choice(labFirst, 'ordinary-lab', { give }));
  assert.ok(!traded.items.includes(give));
  const dwarf = held(traded, 'dwarven');
  assert.equal(ordinaryEraRelic(dwarf).rarity, 'common');
  const daughter = serve(traded, 6, 'two-wanderers', { deliver: true });
  const boxed = step(daughter, choice(daughter, 'take-box', { give: dwarf }));
  assert.ok(boxed.items.includes(BOX) && !boxed.items.includes(dwarf));
  paidFinish(boxed);

  const torg = serve(start(49, generationMix, hero), 3, 'researcher');
  assert.equal(currentCustomNode(torg).card.sourceStar, 3);
  assert.equal(currentCustomEvent(torg).cast[0].id, 'torg');
  const later = serve(step(torg, ['pass']), 6, 'two-wanderers', { deliver: true });
  assert.equal(currentCustomNode(later).card.sourceStar, 1);
  assert.equal(currentCustomEvent(later).cast[0].id, 'daughter');
  paidFinish(later);
});

test('source scaling, private doors, starter, and discovery never advance or publish a command', () => {
  const s = createCustomRun({ heroId: 'rogue', packIds: [...generationMix].reverse(), seed: 49 });
  assert.equal(s.gold, 99);
  assert.equal(s.hp, getHeroClass('rogue').maxHp);
  assert.deepEqual(s.deck, getHeroClass('rogue').starterDeck);
  assert.deepEqual(s.packIds, generationMix);
  const atDoor = until(s, s => at(s, 3));
  assert.ok(customMap(atDoor).nodes.filter(node => node.type === 'event').every(node => !Object.hasOwn(node, 'card')));
  const doorPlan = resolveCustomOp(atDoor, ['node', 3, 0]);
  assert.ok(!Object.hasOwn(doorPlan.params.node, 'card'));
  const torg = serve(atDoor, 3, 'researcher');
  assert.ok(resolveCustomDiscovery(torg, 'talk', 'torg').lore.en);
  assert.ok(resolveCustomDiscovery(torg, 'observe', 'radio').lore.en);
  for (const [verb, target] of [['talk', 'torg'], ['observe', 'radio'], ['talk', 'radio']]) {
    const rev = torg.revision;
    assert.equal(resolveCustomDiscovery(torg, verb, target).command, null);
    assert.equal(torg.revision, rev);
    assert.throws(() => step(torg, [verb, target]), /command or arity/);
  }
  const lab = serve(boxRoute(), 6, 'central-lab');
  assert.equal(resolveCustomOp(lab, ['attack', 'old-researcher']).reasonKey, 'peacefulStop');
  assert.throws(() => step(lab, ['attack', 'old-researcher']), /peacefulStop/);
  const [first, second] = [1, 3].map(star => composePacks(generationMix).combatCards.find(card =>
    card.baseId === 'slag-runner-patrol' && card.sourcePackIds.includes(`f21-${star}`)));
  assert.equal(resolveFloorCard(first).enemies[0].maxHp, 45);
  assert.equal(resolveFloorCard(second).enemies[0].maxHp, 30);
});

test('cache, draft, stock and opening RNG use the tagged domains; stock survives purchases', () => {
  // The first fight is Kiln but the boss is Marsh: no shop palette dependency.
  const seed = 19, ids = ['f21-1', 'f22-3'];
  const original = start(seed, ids);
  const rng = customRngForFloor(seed, ids);
  const opening = step(original, ['node', 1, 0]);
  assert.deepEqual(opening.scene.startRng, rng('combat', 1, 0, null).serialize());
  const reward = until(opening, s => at(s, 1, 'reward'));
  assert.deepEqual(customCache(reward), LOCAL_FACTIONS.kiln.map(faction => rng('cache', faction).pick(
    composePacks(ids).rewardPool.ordinaryRelicIds.map(ordinaryEraRelic).filter(r => r.faction === faction && r.rarity === 'common')).id));
  assert.throws(() => step(reward, ['draft', null]), /pendingCache/);
  const claimed = step(reward, ['cache', customCache(reward)[1]]);
  assert.throws(() => step(claimed, ['cache', null]), /invalidDraft/);
  const classCards = getHeroClass(original.heroId).classCards;
  const merged = composePacks(ids).rewardPool.worldCardIds.map(id => [...ERA_PACKS.kiln.cards, ...ERA_PACKS.marsh.cards].find(card => card.id === id));
  const cardPick = (pool, used, random) => random.pick(random.pickWeighted(TIERS.map((tier, i) => {
    const item = pool.filter(card => card.rarity === tier && !used.includes(card.id));
    return { item, weight: item.length ? DRAFT_WEIGHTS.normal[i] : 0 };
  })));
  const pools = [classCards, merged], distinct = [];
  for (const [slot, source] of [0, 1, rng('draft-source', 1).nextInt(0, 1)].entries()) {
    distinct.push(cardPick(pools[source], distinct, rng('draft', 1, slot)).id);
  }
  assert.deepEqual(customDraft(claimed), distinct);
  const shop = until(step(claimed, ['draft', distinct[0]]), s => at(s, 4, 'shop'));
  const stock = customStock(shop);
  assert.equal(customQuotes(shop).sourceWorld, 'marsh');
  assert.deepEqual(stock[0], { slot: 'good', kind: 'good', id: 'cut-prism', price: 20, sold: false });
  for (const [i, entry] of stock.slice(1, 3).entries()) {
    const expected = cardPick(pools[i], [], rng('shop', entry.slot, 'card'));
    assert.equal(entry.id, expected.id);
    assert.equal(entry.price, ERA_PRICES.card[TIERS.indexOf(expected.rarity)]);
  }
  const excluded = [...shop.items];
  for (const [i, entry] of stock.slice(3).entries()) {
    const roll = rng('shop', entry.slot, 'tier').nextInt(1, 4);
    const tier = TIERS[i === 0 ? Number(roll > 2) : 1 + Number(roll > 3)];
    const candidates = composePacks(ids).rewardPool.ordinaryRelicIds.map(ordinaryEraRelic)
      .filter(relic => relic.rarity === tier && !excluded.includes(relic.id));
    assert.equal(entry.id, rng('shop', entry.slot, 'relic').pick(candidates).id);
    assert.equal(entry.price, ERA_PRICES.relic[TIERS.indexOf(tier)]);
    excluded.push(entry.id);
  }
  for (const slot of ['good', 'relic-a']) {
    const buy = step(shop, ['buy', slot]);
    assert.deepEqual(customStock(buy), stock.map(entry => entry.slot === slot ? { ...entry, sold: true } : entry));
    assert.throws(() => step(buy, ['buy', slot]), /unavailableStock/);
  }
});

test('Kiln event-local offers stay Kiln even with sixteen merged shop/draft definitions', () => {
  const seed = Array.from({ length: 200 }, (_, i) => i).find(seed => {
    const rows = dealtRows(start(seed, crossMix));
    return rows[0][0].card.sourceWorld === 'kiln' && rows[2].some(node => node.card.eventId === 'patchwork-repairman');
  });
  assert.notEqual(seed, undefined);
  const repair = serve(start(seed, crossMix), 3, 'patchwork-repairman', { cacheFaction: 'furnace-kin' });
  const give = held(repair, 'furnace-kin');
  const { r, col, card: { variantKey } } = currentCustomNode(repair);
  const offered = customRngForFloor(seed, crossMix)('event', r, col, variantKey, 'trade-card', 1, 'cards')
    .shuffle(ERA_PACKS.kiln.cards.filter(card => card.rarity === 'uncommon'))[0].id;
  const traded = step(repair, choice(repair, 'trade-card', { give }));
  assert.equal(traded.deck.at(-1).cardId, offered);
  assert.equal(traded.deck.at(-1).upgraded, true);
  assert.ok(!traded.items.includes(give));
});

test('mixed aid changes both Kiln quotes and is playable there; rivals assist in slot 0, allies aggro together', () => {
  const room = mixedRival();
  const before = customQuotes(room);
  const kept = mixedAidFight();
  const after = customQuotes(kept);
  assert.equal(before.sourceWorld, 'kiln');
  assert.equal(after.aid, 1);
  assert.equal(after.duel.hp, before.duel.hp - 6);
  assert.equal(after.deliver.gold, before.deliver.gold + 5);
  assert.equal(currentCustomNode(kept).card.sourceWorld, 'kiln');
  const reed = inHand(kept, 'marsh-reed-stance');
  assert.ok(previewCustomPlay(kept, reed.id).playable);
  const played = step(kept, ['play', reed.id, null]);
  assert.ok(played.scene.combat.exhaustPile.some(card => card.id === reed.id));
  const abandoned = step(kept, ['abandon']);
  assert.equal(resultOf(abandoned), 'abandoned');
  assert.ok(!abandoned.deck.some(card => floorSkill(card.cardId)));

  const rival = step(room, ['attack', 'court-pilot']);
  const hand = rival.scene.combat.hand[0];
  const def = getCardDefinition(rival.scene.combat, hand);
  assert.deepEqual([def.id, def.cost, def.flags], ['assist-two-timetables-ferryman', 0,
    { innate: true, retain: true, exhaust: true, upgraded: false }]);
  assert.ok(!rival.deck.some(card => card.id === hand.id));
  const won = until(rival, s => at(s, 4));
  assert.ok(!won.deck.some(card => card.id === hand.id));
  assert.equal(customQuotes(won).aid, 1);
  const other = until(step(room, ['attack', 'ferryman']), s => at(s, 4));
  assert.equal(customQuotes(other).aid, -1);
  assert.equal(customQuotes(other).duel.hp, before.duel.hp + 6);
  assert.equal(customQuotes(other).deliver.gold, before.deliver.gold - 5);

  const daughter = serve(start(10), 3, 'two-wanderers');
  for (const target of ['daughter', 'family-guard']) {
    const allied = step(daughter, ['attack', target]);
    assert.deepEqual(allied.scene.combat.enemies.map(enemy => enemy.definition.id), ['daughter', 'family-guard']);
    assert.deepEqual(allied.scene.combat.enemies.map(enemy => enemy.maxHp), [26, 36]);
    assert.equal(allied.scene.combat.hand.some(card => card.id.startsWith('assist-')), false);
  }
});

test('two source-world bound grants affect one boss, and rest is an exclusive heal or upgrade', () => {
  const passenger = serve(start(4, crossMix), 3, 'second-passenger');
  const base = customQuotes(passenger);
  const one = step(passenger, choice(passenger, 'aid-reedkeeper'));
  const pot = serve(one, 6, 'watering-down-the-pot', { deliver: true });
  const twice = until(step(pot, ['attack', 'pipe-regulator']), s => at(s, 7));
  assert.deepEqual(twice.deck.filter(card => floorSkill(card.cardId)).map(card => floorSkill(card.cardId).ownerWorld), ['marsh', 'kiln']);
  const quote = customQuotes(twice);
  assert.equal(quote.aid, 2);
  assert.equal(quote.duel.hp, base.duel.hp - 12);
  assert.equal(quote.deliver.gold, base.deliver.gold + 10);
  const rest = until(twice, s => at(s, 8, 'rest'));
  const recovered = step(rest, ['rest', null]);
  assert.equal(recovered.hp, Math.min(rest.maxHP, rest.hp + Math.ceil(0.30 * rest.maxHP)));
  assert.throws(() => step(recovered, ['rest', null]), /wrongScene/);
  const card = rest.deck.find(instance => instance.cardId === 'strike' && !instance.upgraded);
  const practiced = step(rest, ['rest', card.id]);
  assert.equal(practiced.hp, rest.hp);
  assert.ok(practiced.deck.find(instance => instance.id === card.id).upgraded);
  const finished = paidFinish(practiced);
  assert.ok(!finished.deck.some(card => floorSkill(card.cardId)));
});

test('Jam stuns a living Furnace-kin only; Marsh construct and Kiln fauna are refused', () => {
  const kiln = jamFight();
  const jam = inHand(kiln, FREQUENCY_JAM.id);
  const target = kiln.scene.combat.enemies[0];
  assert.equal(eraFaction(target.definition.id), 'furnace-kin');
  assert.ok(previewCustomPlay(kiln, jam.id, target.id).stun);
  assert.equal(kiln.scene.sidecar.stunTarget, null);
  const stunned = step(kiln, ['play', jam.id, target.id]);
  assert.equal(stunned.scene.sidecar.stunTarget, target.id);
  assert.ok(stunned.scene.combat.exhaustPile.some(card => card.id === jam.id));
  const next = step(stunned, ['end']);
  assert.equal(next.scene.sidecar.stunTarget, null);
  assert.equal(next.hp, stunned.hp);

  const construct = constructFight();
  assert.equal(construct.scene.combat.enemies[0].definition.id, 'alchemist-construct');
  const noJam = (state, id) => {
    const jam = inHand(state, FREQUENCY_JAM.id);
    assert.ok(jam);
    assert.deepEqual(previewCustomPlay(state, jam.id, id).legalTargets, []);
    assert.throws(() => step(state, ['play', jam.id, id]), /No unstunned Furnace-kin target/);
  };
  noJam(construct, construct.scene.combat.enemies[0].id);
  const fauna = until(boxRoute(['f21-1', 'f22-3'], 7), s => at(s, 5, 'fight') && inHand(s, FREQUENCY_JAM.id), {},
    s => at(s, 5, 'fight') ? ['end'] : null);
  for (const enemy of fauna.scene.combat.enemies) {
    assert.equal(eraFaction(enemy.definition.id), 'kiln-fauna');
    noJam(fauna, enemy.id);
  }
});

test('Steam Clasp grants 4/8 only on the first committed Attack', () => {
  for (const [state, amount] of [[claspFight(), 4], [halfClaspFight(), 8]]) {
    const target = state.scene.combat.enemies[0].id;
    const attack = state.scene.combat.hand.find(card => previewCustomPlay(state, card.id, target).claspBlock === amount);
    assert.ok(state.items.includes(CLASP) && attack);
    for (let i = 0; i < 2; i++) assert.equal(previewCustomPlay(state, attack.id, target).claspBlock, amount);
    assert.equal(state.scene.sidecar.firstAttackUsed, false);
    const facts = [];
    const applied = step(state, ['play', attack.id, target], fact => facts.push(fact));
    assert.equal(applied.scene.sidecar.firstAttackUsed, true);
    assert.equal(facts.find(fact => fact.source?.id === CLASP).after - state.scene.combat.player.block, amount);
    for (const card of applied.scene.combat.hand) assert.equal(previewCustomPlay(applied, card.id, target).claspBlock, 0);
  }
});

test('input 1024 is real replayable play: one branch withdraws, the other settles normally', () => {
  const reward = until(start(10, ['f21-3']), s => at(s, 1, 'reward'));
  const iron = step(step(reward, ['cache', null]), ['draft', 'iron-skin']);
  let state = step(serve(iron, 3, 'researcher'), ['attack', 'torg']);
  const target = state.scene.combat.enemies[0].id;
  state = step(state, ['play', inHand(state, 'iron-skin').id, null]);
  while (state.scene.inputCount < MAX_ERA_INPUTS - 2) {
    const { combat, inputCount } = state.scene;
    const foe = combat.enemies[0];
    const strike = inHand(state, 'strike');
    const defend = inHand(state, 'defend');
    const attack = strike && foe.hp > 6 && foe.block === 0 && inputCount <= 20;
    state = step(state, attack ? ['play', strike.id, target] : defend && combat.player.energy && combat.player.block < 6 ?
      ['play', defend.id, null] : ['end']);
    assert.equal(state.scene.kind, 'fight');
  }
  const before = step(state, ['end']);
  assert.equal(before.scene.inputCount, 1023);
  const notices = [];
  const withdrawn = step(before, ['end'], notice => notices.push(notice));
  assert.equal(resultOf(withdrawn), 'withdrawn');
  assert.ok(notices.some(notice => notice.key === 'customInputLimitWithdrawal'));
  assert.equal(withdrawn.gold, before.gold);
  assert.deepEqual(withdrawn.items, before.items);
  assert.throws(() => step(withdrawn, ['node', 4, 0]), /runEnded/);
  const won = step(before, ['play', inHand(before, 'strike').id, target]);
  assert.ok(at(won, 4));
  assert.equal(won.revision, withdrawn.revision);
  assert.equal(won.gold, before.gold); // No scheduled spoils for a Torg event.
  for (const state of [before, withdrawn, won]) {
    assert.deepEqual(deserializeCustom(serializeCustom(state), { cache: false }), state);
  }
});
