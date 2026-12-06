import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { getEnemyIntent } from '../../src/engine/effects.js';
import { serializeHamlet } from '../../src/engine/hamlet-serialize.js';
import { inspectTowerPlay } from '../../src/engine/tower-combat.js';
import { commitReturn, currentTowerEvent, dispatchTower, previewTowerPlay, previewTowerRunEndTurn, quoteReturn, replayTowerFight,
  resolveTowerVerb, towerCommissionPacks, towerDestinations, towerMap, towerQuotes, towerStock } from '../../src/engine/tower-run.js';
import { decodeWorldsV7Snapshot, deserializeTower, dispatchWorldsV7Session, encodeTowerSnapshot, projectSafeBridge6, sealTowerLedgerPages, serializeTower,
  validateTower, verifyTowerLedgerChain } from '../../src/engine/tower-serialize.js';
import { ACT2_BOUND_SKILLS, ACT2_FACTIONS, ACT2_FLOORS, ACT2_FREIGHT, ACT2_LOCAL_CARDS, ACT2_RELICS } from '../../src/worlds/tower-act2.js';
import { classifyTowerCard, classifyTowerRelic, TOWER_DEPTHS, towerCardDefinition, towerRelicDefinition, towerRoute } from '../../src/worlds/tower-catalog.js';
import { ERA_ROWS } from '../../src/worlds/era-rules.js';
import { floorCardPack } from '../../src/worlds/floor-card-packs.js';
import { SUPPLY_ECHO_LOGISTICS } from '../../src/worlds/hamlet-commission-cards.js';
import { act, atEvent, choice, depths, embark, end, loadoutFor, opt, packOf, policy, prepareRetry, readyForAct2, resolve,
  select, socketOf, step, toCamp, toRow, until } from '../fixtures/tower-act2-policy.js';
import * as legacy from '../fixtures/hamlet-policy.js';
import { at, heroes, sceneOf, stamp, verb } from '../fixtures/tower-policy.js';

const raid = (s, i, options, principal = 0) => toCamp(embark(s, depths[i], loadoutFor(s, principal)), options);
const door = (s, row, col, id) => {
  s = select(toRow(s, row), col);
  assert.ok(atEvent(s, id), `expected ${id}, found ${currentTowerEvent(s)?.id}`);
  return s;
};
const piles = combat => [combat.hand, combat.drawPile, combat.discardPile, combat.exhaustPile, combat.powers].flat();
const play = (cardInstanceId, targetId = null) => ({ type: 'PLAY_CARD', cardInstanceId, targetId });
const campWith = (hero, seed = 0) => readyForAct2(seed, hero);
function roundTrip(s, maxPageBytes) {
  const { state, sealedPages } = sealTowerLedgerPages(s, { maxPageBytes });
  const options = { ...opt, maxPageBytes, readPage: (_, index) => JSON.stringify(sealedPages[index]) };
  const { snapshot, state: verified } = encodeTowerSnapshot(state, options);
  assert.deepEqual(verified, state);
  const decoded = decodeWorldsV7Snapshot(snapshot, options).state;
  assert.deepEqual(decoded, state);
  assert.deepEqual(deserializeTower(snapshot, options), state);
  assert.equal(serializeTower(decoded, options), snapshot);
  assert.equal(validateTower(decoded, options), decoded);
  assert.equal(verifyTowerLedgerChain(state, options.readPage, options), true);
  return { state, decoded, snapshot, options, sealedPages };
}

const bilingual = value => ['en', 'zh-CN'].every(key => typeof value?.[key] === 'string' && value[key].trim());
const aidSide = instance => ACT2_BOUND_SKILLS.find(skill => skill.card.id === instance.cardId)?.aid;
const boundCards = s => s.activeLeg.deck.filter(card => aidSide(card));
function assertQuote(s) {
  const { aid, duel, deliver } = towerQuotes(s);
  assert.equal(aid, boundCards(s).reduce((n, card) => n + (aidSide(card) === 'order' ? 1 : -1), 0));
  assert.ok(aid >= -2 && aid <= 2);
  assert.equal(duel.hp, packOf(s).fights.boss.enemies[0].maxHp - 6 * aid);
  assert.equal(deliver.gold, 40 + 5 * aid);
  assert.equal(deliver.freight, s.activeLeg.routeFreight ? 0 : 25);
  assert.equal(deliver.itemId, ACT2_FREIGHT.id);
  assert.equal(deliver.total, deliver.gold + deliver.freight);
  return { aid, duel, deliver };
}

test('frozen, bilingual Act II registry: unique copy, costs and remedies, local archetypes, and shipped art only', () => {
  const ids = new Set(), copy = { en: new Set(), 'zh-CN': new Set() }, archetypes = new Map(), art = new Set();
  const inspect = value => {
    if (!value || typeof value !== 'object') return;
    assert.ok(Object.isFrozen(value));
    if (value.art) art.add(value.art);
    Object.values(value).forEach(inspect);
  };
  const line = value => {
    assert.ok(bilingual(value), JSON.stringify(value));
    for (const [locale, lines] of Object.entries(copy)) {
      assert.ok(!lines.has(value[locale]), value[locale]);
      lines.add(value[locale]);
    }
  };
  [ACT2_FLOORS, ACT2_FACTIONS, ACT2_LOCAL_CARDS, ACT2_BOUND_SKILLS, ACT2_RELICS, ACT2_FREIGHT].forEach(inspect);
  assert.deepEqual(Object.values(ACT2_FACTIONS).map(({ faction, name }) => [faction, name['zh-CN']]), [['elves', '精灵族'], ['old-gods', '古神族']]);
  assert.deepEqual(ACT2_FLOORS.map(pack => pack.fights.boss.enemies[0].maxHp), [108, 120, 132]);
  for (const pack of ACT2_FLOORS) {
    const { id, depthId, fights, events, cardIds } = pack;
    assert.equal(TOWER_DEPTHS[depthId].implemented, true);
    assert.equal(towerRoute(depthId).sourcePackId, id);
    assert.equal(floorCardPack(id), undefined); // not a Custom / floor-pack/1 entry
    assert.equal(fights.normal.length, 3);
    assert.equal(events.length, 4);
    for (const fight of [...fights.normal, fights.elite, fights.boss]) for (const enemy of fight.enemies) {
      assert.ok(ACT2_FACTIONS[enemy.faction] && enemy.name && enemy.nameZh && enemy.art);
      const pattern = JSON.stringify([enemy.intents.map(intent => intent.effects), fight.enemies.filter(other => other !== enemy).map(other => other.id)]);
      const past = archetypes.get(enemy.id) ?? new Set();
      assert.ok(!past.has(pattern), enemy.id);
      past.add(pattern);
      archetypes.set(enemy.id, past);
      for (const intent of enemy.intents.filter(intent => intent.effects.some(effect => effect.status === 'overload'))) {
        assert.match(intent.name, /Overload/);
        assert.match(intent.nameZh, /过载/);
      }
    }
    for (const scene of events) {
      assert.ok(!ids.has(scene.id));
      ids.add(scene.id);
      assert.ok(scene.intro.en.split(/[.!?](?: |$)/).length - 1 >= 2);
      [scene.title, scene.intro, ...scene.cast.flatMap(person => [person.name, person.lore]),
        ...scene.fixtures.flatMap(prop => [prop.name, prop.lore]), ...scene.choices.map(choice => choice.label),
        ...Object.values(scene.outcomes).map(({ text }) => text)].forEach(line);
      assert.ok(scene.choices.some(({ cost }) => cost.some(effect => effect.type === 'gold' && effect.amount < 0)));
      assert.ok(scene.choices.some(({ cost, effects }) => !cost.some(e => e.type === 'gold') &&
        !effects.some(e => ['card', 'card-offer'].includes(e.type)) && effects.some(e => ['aid', 'heal', 'upgrade'].includes(e.type))));
    }
    cardIds.map(id => towerCardDefinition(id)).forEach(inspect);
    assert.ok(cardIds.map(id => towerCardDefinition(id)).filter(def => def.rarity === 'rare' && !def.heavy).length >= 2);
  }
  assert.equal(ids.size, 12);
  assert.deepEqual(ACT2_BOUND_SKILLS.map(({ card }) => [card.id, classifyTowerCard({ cardId: card.id }), card.cost, card.flags.exhaust]),
    [['root-tether', 'floor-bound', 0, true], ['tide-surge', 'floor-bound', 0, true]]);
  for (const relic of ACT2_RELICS) {
    assert.ok(ACT2_FACTIONS[relic.faction] && bilingual(relic.description));
    assert.deepEqual(classifyTowerRelic(relic.id), { kind: 'ordinary', rarity: relic.rarity, storyRare: false });
  }
  for (const path of art) {
    assert.match(path, /^\.\/assets\/art\/(?:enemies\/[^/]+|cards\/[^/]+|relics\/[^/]+|worlds\/(?:f22-marsh|f23-spire))\.webp$/);
    assert.ok(existsSync(new URL(`../../${path}`, import.meta.url)), path);
  }
});

function settledSnapshot(hero, star) {
  if (hero === 'warrior') return readFileSync(new URL(`../fixtures/worlds-v6/settled-${star}.json`, import.meta.url), 'utf8');
  let camp = legacy.start(0, hero);
  for (let i = 0; i < 3; i++) {
    camp = legacy.toCamp(legacy.embark(camp, 'kiln', legacy.loadoutFor(camp)), { deliver: star === 6, shop: false });
  }
  return serializeHamlet(camp);
}

for (const hero of heroes) for (const star of [0, 6]) test(`${hero}: migrated settled ${star}★ connects directly to F24 by default; an explicit Act I gate still rejects it`, () => {
  const raw = settledSnapshot(hero, star);
  const bridge = decodeWorldsV7Snapshot(raw).state;
  const camp = projectSafeBridge6(bridge);
  assert.deepEqual(camp.milestones, []);
  assert.equal(camp.kilnMode, 'legacy-era');
  assert.equal(camp.stars.kiln, star);
  assert.equal(camp.heroId, hero);
  assert.equal(camp.chronicleLedger.cleared.marsh, false);
  const act1 = { maxAct: 1 };
  assert.equal(resolveTowerVerb(camp, 'embark', depths[0], undefined, act1).reasonKey, 'unimplementedDepth');
  assert.ok(!towerDestinations(camp, act1).includes(depths[0]) && !towerCommissionPacks(camp, act1).includes('act2:f24'));
  assert.ok(towerDestinations(camp).includes(depths[0]) && towerCommissionPacks(camp).includes('act2:f24'));
  assert.equal(resolve(camp, 'embark', depths[1]).reasonKey, 'lockedDestination');
  const command = verb('embark', depths[0]);
  assert.throws(() => dispatchTower(camp, stamp(camp, command), undefined, act1), /unimplementedDepth/);
  const leg = dispatchWorldsV7Session(bridge, stamp(camp, command));
  const { snapshot, options } = roundTrip(leg);
  assert.equal(leg.activeLeg.routeId, 'act2:f24');
  assert.deepEqual(leg.milestones, []);
  assert.deepEqual(leg.stars, camp.stars);
  assert.deepEqual(leg.chronicleLedger.cleared, camp.chronicleLedger.cleared);
  assert.deepEqual(towerMap(leg).map(row => row.map(node => node.type)), ERA_ROWS);
  assert.ok(towerMap(leg).flat().every(node => !('event' in node || 'card' in node)));
  assert.throws(() => decodeWorldsV7Snapshot(snapshot, { ...options, maxAct: 1 }), /unimplementedDepth/);
  assert.throws(() => deserializeTower(snapshot, act1), /unimplementedDepth/);
  assert.throws(() => serializeTower(leg, act1), /unimplementedDepth/);
  assert.equal(resolveTowerVerb(leg, 'recall', null, undefined, act1).reasonKey, 'unimplementedDepth');
  assert.deepEqual(deserializeTower(snapshot), leg);
  assert.equal(serializeTower(leg), snapshot);
});

for (const hero of heroes) test(`${hero}: three Duels and three 0G Deliveries unlock F27 directly; revisits never mint`, () => {
  const start = campWith(hero);
  const originalMilestones = start.milestones.length;
  assert.equal(start.chronicleLedger.cleared.marsh, false);
  for (const deliver of [false, true]) {
    let s = start;
    for (const [i, depth] of depths.entries()) {
      assert.ok(towerDestinations(s).includes(depth));
      assert.ok(!towerDestinations(s, { maxAct: 1 }).includes(depth));
      assert.equal(resolveTowerVerb(s, 'embark', depth, undefined, { maxAct: 1 }).reasonKey, 'unimplementedDepth');
      const arrival = embark(s, depth, loadoutFor(s));
      assert.equal(towerQuotes(arrival).aid, 0);
      assert.equal(arrival.activeLeg.routeFreight, null);
      const shopFreight = deliver && i === 1;
      const ready = until(arrival, x => at(x, 'endpoint'), { deliver, shopFreight });
      const { duel, deliver: tribute } = assertQuote(ready);
      assert.equal(ready.activeLeg.lockedLoadout.principal, 0);
      assert.equal(ready.activeLeg.scheduledWinsThisLeg, 5);
      assert.ok(ready.activeLeg.earnedLeft >= 90 - (shopFreight ? 25 : 0));
      assert.equal(ready.activeLeg.routeFreight, shopFreight ? 'tide-flask' : null);
      if (shopFreight) roundTrip(ready);
      if (deliver && i === 2) {
        const loaded = act(ready, 'freight', tribute.itemId);
        assert.equal(loaded.activeLeg.routeFreight, tribute.itemId);
        assert.equal(loaded.activeLeg.earnedLeft, ready.activeLeg.earnedLeft - 25);
        assert.equal(towerQuotes(loaded).deliver.freight, 0);
        s = act(loaded, 'deliver', socketOf(loaded));
      } else if (deliver) s = act(ready, 'deliver', socketOf(ready));
      else {
        const encounter = resolve(ready, 'duel', duel.championId).params.attack.encounter;
        assert.equal(encounter.enemies[0].maxHp, duel.hp);
        const clear = until(act(ready, 'duel', duel.championId), x => at(x, 'clear'));
        assert.deepEqual(boundCards(clear), []);
        assert.ok(clear.unlockedDepths.includes(`tower:${25 + i}`)); // before claiming the pending draft
        s = toCamp(clear);
      }
      const pack = packOf(ready);
      assert.equal(s.lastReturn.reason, deliver ? 'deliver' : 'duel-win');
      assert.deepEqual(s.milestones.at(-1), { depthId: depth, branch: 'act2', outcome: s.lastReturn.reason });
      assert.deepEqual(s.chronicleLedger.routes[pack.id].aids, []);
      assert.equal(s.chronicleLedger.routes[pack.id].routeFreight, null);
      assert.ok(!s.base.vaultCards.some(aidSide));
      assert.equal(resolve(s, 'salvage-relic', 'tide-flask').allowed, false);
      if (!deliver && i === 0) {
        assert.ok(s.base.vaultRelics.includes('ring-of-soundings'));
        assert.equal(act(s, 'salvage-relic', 'ring-of-soundings').base.treasury - s.base.treasury, 32);
      }
      const revisit = embark(s, depth);
      assert.ok(revisit.activeLeg.peaceful && at(revisit, 'revisit'));
      for (const [verb, target] of [['attack', duel.championId], ['duel', duel.championId], ['deliver', socketOf(revisit)], ['freight', tribute.itemId]]) {
        assert.equal(resolve(revisit, verb, target).reasonKey, 'peacefulStop');
      }
      assert.equal(resolve(revisit, 'observe', socketOf(revisit)).command, null);
      const returned = commitReturn(revisit, { legId: revisit.activeLeg.legId, revision: revisit.revision, reason: 'peaceful-return' }, opt);
      for (const key of ['base', 'stars', 'milestones', 'unlockedDepths', 'chronicleLedger']) assert.deepEqual(returned[key], s[key]);
      assert.deepEqual(returned.lastReturn.keptIds, []);
      assert.equal(returned.lastReturn.earnedReturned, 0);
      s = returned;
    }
    assert.equal(s.act2Complete, true);
    assert.equal(s.milestones.length, originalMilestones + 3);
    assert.ok(s.unlockedDepths.includes('tower:27') && towerDestinations(s).includes('tower:27'));
    assert.equal(resolveTowerVerb(s, 'embark', 'tower:27').allowed, true);
    for (const maxAct of [1, 2]) {
      assert.ok(!towerDestinations(s, { maxAct }).includes('tower:27'));
      assert.equal(resolveTowerVerb(s, 'embark', 'tower:27', undefined, { maxAct }).reasonKey, 'unimplementedDepth');
    }
    assert.deepEqual(s.stars, start.stars);
    assert.equal(s.epilogueRouteId, start.epilogueRouteId);
    assert.deepEqual(s.base.keepsakes, start.base.keepsakes);
    const { sealedPages } = roundTrip(s, 8192);
    assert.ok(sealedPages.length > 1);
  }
});

for (const hero of heroes) test(`${hero}: Act II Supply Echo deals only the four logistics cards and hands out a common relic`, () => {
  const camp = campWith(hero);
  const packId = 'act2:f24';
  const offers = towerCommissionPacks(camp, opt);
  assert.ok(offers.includes(packId) && !offers.includes('act2:f25'));
  let s = embark(camp, packId, loadoutFor(camp), 'commission');
  let logisticIds = [];
  let drills = 0;
  for (const row of [3, 6]) {
    const map = toRow(s, row);
    const doors = [select(map, 0), select(map, 1)];
    logisticIds = [...logisticIds, ...doors.map(door => currentTowerEvent(door).id)];
    s = doors.find(door => currentTowerEvent(door).id.endsWith('-drill')) ?? doors[0];
    if (currentTowerEvent(s).id.endsWith('-drill')) {
      s = choice(s, 'drill');
      assert.equal(boundCards(s).length, ++drills);
    }
  }
  assert.ok(drills > 0);
  assert.deepEqual(logisticIds.sort(), SUPPLY_ECHO_LOGISTICS.map(card => card.id).sort());
  const paused = act(s, 'recall');
  assert.deepEqual(towerCommissionPacks(paused), [packId]);
  assert.deepEqual(towerCommissionPacks(paused, { maxAct: 1 }), []);
  // Use the uninterrupted leg to demonstrate freight solvency independent of storage/recall retention.
  const ready = until(s, x => at(x, 'endpoint'), { deliver: true });
  const clear = act(ready, 'deliver', socketOf(ready));
  const relicId = sceneOf(clear).commissionRelics[0];
  assert.ok(sceneOf(clear).commissionRelics.every(id => towerRelicDefinition(id).rarity === 'common' && towerRelicDefinition(id).world === 'act2'));
  assert.ok(relicId);
  assert.equal(resolve(clear, 'draft').reasonKey, 'useClearReturn');
  const returned = step(clear, { type: 'RETURN', legId: clear.activeLeg.legId, confirmed: true, reason: 'deliver', commissionRelicId: relicId });
  assert.ok(returned.base.vaultRelics.includes(relicId));
  assert.equal(returned.openCommission, null);
  assert.equal(returned.nextCommissionNo, camp.nextCommissionNo + 1);
  for (const key of ['unlockedDepths', 'milestones', 'stars', 'chronicleLedger']) assert.deepEqual(returned[key], camp[key]);
  assert.deepEqual(returned.base.keepsakes, camp.base.keepsakes);
  assert.ok(!returned.base.vaultCards.some(aidSide));
  assert.equal(act(returned, 'salvage-relic', relicId).base.treasury - returned.base.treasury, 12);
  roundTrip(returned);
});

test('Act II costly events use ordinary item custody: buy, exchange, gift, salvage, smith and consume on loan', () => {
  let s = campWith('warrior');
  const crossing = embark(s, depths[0], { principal: 50 });
  const stall = door(crossing, 3, 0, 'silt-promissory');
  const { params, command } = resolve(stall, 'pay-for-cut', 'ilen');
  assert.equal(params.bargain.forecast[0].amount, -28);
  assert.equal(command.confirmed, undefined);
  assert.throws(() => step(stall, command), /confirmation required/);
  s = choice(stall, 'pay-for-cut');
  const sale = door(s, 6, 0, 'orchard-receipts');
  const local = sale.activeLeg.combatItems.find(id => towerRelicDefinition(id)?.world === 'act2');
  assert.ok(local);
  const soldNew = choice(sale, 'sell-counterweight', { give: local });
  assert.equal(soldNew.activeLeg.earnedLeft - sale.activeLeg.earnedLeft, 12);
  assert.ok(!soldNew.activeLeg.newCargo.some(spoil => spoil.relicId === local));
  const returned = toCamp(sale, { deliver: true });
  assert.ok(returned.base.vaultRelics.includes(local));
  const cut = returned.base.vaultCards.find(card => card.cardId === 'shoal-cut');
  assert.ok(cut);
  const loadout = { relicIds: [local], vaultCardIds: [cut.id], principal: 65 };
  const balcony = door(embark(returned, depths[1], loadout), 3, 1, 'ballast-crate');
  const gift = choice(balcony, 'donate-ballast', { give: local, upgrade: [cut.id] });
  assert.deepEqual(gift.activeLeg.consumedLoans, [{ kind: 'relic', id: local }]);
  assert.ok(!gift.base.vaultRelics.includes(local));
  assert.ok(gift.activeLeg.deck.find(card => card.id === cut.id).upgraded);
  const delta = gift.activeLeg.upgradeDeltas.find(spoil => spoil.instanceId === cut.id);
  const extract = toRow(gift, 6);
  const upgraded = step(extract, { type: 'RETURN', legId: extract.activeLeg.legId, reason: quoteReturn(extract).reason, confirmed: true,
    keptIds: [delta.id] });
  assert.ok(upgraded.base.vaultCards.find(card => card.id === cut.id).upgraded);
  assert.deepEqual(upgraded.lastReturn.consumedIds, [local]);
  const removed = act(choice(balcony, 'cut-ballast', { remove: [cut.id] }), 'recall');
  assert.deepEqual(removed.lastReturn.consumedIds, [cut.id]);
  assert.ok(!removed.base.vaultCards.some(card => card.id === cut.id));
  const podRoom = door(act(balcony, 'pass'), 6, 0, 'pod-gauge');
  const trade = choice(podRoom, 'exchange-pod', { give: local });
  assert.deepEqual(trade.activeLeg.consumedLoans, [{ kind: 'relic', id: local }]);
  assert.ok(trade.activeLeg.combatItems.includes('twin-chamber-pod'));
  const bank = toCamp(trade, { deliver: true });
  assert.equal(act(bank, 'salvage-relic', 'twin-chamber-pod').base.treasury - bank.base.treasury, 20);
  roundTrip(bank);
  roundTrip(removed);
  roundTrip(upgraded);
});

test('Act II repeat encounters change public intent; recall and defeat cannot advance admission', () => {
  const camp = raid(campWith('warrior'), 0, { deliver: true });
  const start = embark(camp, depths[1], loadoutFor(camp));
  const early = select(toRow(start, 2), 1);
  const late = select(toRow(early, 7), 1);
  const [first, second] = [early, late].map(s => sceneOf(s).combat.enemies[0]);
  assert.equal(first.definition.id, 'sluice-warden');
  assert.equal(second.definition.id, first.definition.id);
  assert.notDeepEqual(getEnemyIntent(first), getEnemyIntent(second));
  assert.deepEqual(second.definition.intents.slice(1), first.definition.intents);
  assert.equal(resolve(camp, 'embark', depths[2]).reasonKey, 'lockedDestination');
  const retreat = act(early, 'recall');
  assert.equal(retreat.lastReturn.d, 1);
  assert.equal(retreat.lastReturn.earnedReturned, 0);
  assert.deepEqual(retreat.lastReturn.keptIds, []);
  const defeat = toCamp(early, {}, (s, command) => at(s, 'fight') ? end : command);
  assert.equal(defeat.lastReturn.reason, 'defeat');
  for (const returned of [retreat, defeat]) {
    assert.deepEqual(returned.milestones, camp.milestones);
    assert.deepEqual(returned.unlockedDepths, camp.unlockedDepths);
    const resumed = select(embark(returned, depths[1], loadoutFor(returned)), 1);
    assert.deepEqual(sceneOf(resumed).origin.encounter, sceneOf(early).origin.encounter);
    assert.deepEqual(sceneOf(resumed).startRng, sceneOf(early).startRng);
  }
});

test('rival standoff has a battle-only ally; aid signs, recall purge and untouched loan custody', () => {
  let s = campWith('rogue');
  s = raid(s, 0, { deliver: true });
  s = door(embark(s, depths[1], loadoutFor(s)), 6, 1, 'double-hoist');
  const talk = resolve(s, 'talk', 'lethi');
  assert.ok(talk.allowed && talk.readOnly && talk.command === null && bilingual(talk.lore));
  assert.ok(resolve(s, 'observe', 'cradle-pins').readOnly);
  for (const [target, ally, aid] of [['lethi', 'rook-of-the-lift', 'tide-surge'], ['rook-of-the-lift', 'lethi', 'root-tether']]) {
    const opening = resolve(s, 'attack', target);
    const assist = opening.params.attack.assistDef;
    assert.equal(opening.params.attack.ally.id, ally);
    const fight = act(s, 'attack', target);
    assert.equal(sceneOf(fight).combat.hand[0].id, assist.id);
    assert.ok(!fight.activeLeg.deck.some(card => card.cardId === assist.id));
    const won = until(fight, x => at(x, 'map', 7));
    assert.ok(won.activeLeg.deck.some(card => card.cardId === aid));
    assert.ok(!won.activeLeg.deck.some(card => card.cardId === assist.id));
    const recalled = act(won, 'recall');
    assert.deepEqual(recalled.chronicleLedger.routes['act2:f25'].aids, []);
    assert.deepEqual(recalled.milestones, s.milestones);
    assert.ok(!recalled.base.vaultCards.some(aidSide));
    assert.deepEqual(boundCards(embark(recalled, depths[1])), []);
  }
});

for (const hero of heroes) test(`${hero}: both floor skills play live, and the full ±2 quote formula has no extra cost`, () => {
  const camp = campWith(hero);
  let s = door(embark(camp, depths[0], loadoutFor(camp)), 3, 0, 'silt-promissory');
  s = door(choice(s, 'tie-silt-line'), 6, 0, 'orchard-receipts');
  s = choice(s, 'read-prints');
  assert.deepEqual(boundCards(s).map(card => card.cardId), ['root-tether', 'tide-surge']);
  assert.equal(assertQuote(s).aid, 0);
  const played = new Set();
  s = until(s, x => at(x, 'endpoint'), {}, (x, command) => {
    if (command.type === 'PLAY_CARD' || command.type === 'END_TURN') {
      const { combat } = sceneOf(x);
      const card = combat.hand.find(card => aidSide(card) && !played.has(card.cardId));
      if (card) {
        const preview = previewTowerPlay(x, card.id);
        assert.ok(preview.playable && preview.exhausts);
        assert.equal(preview.draw, 1);
        assert.equal(preview.cost, 0);
        if (aidSide(card) === 'chaos') assert.equal(preview.energyGain, 1);
        else assert.equal(preview.playerStatusesApplied.energized, 1);
        played.add(card.cardId);
        return play(card.id);
      }
      // Give both aids time to reach hand before ending the fight.
      const picked = combat.hand.find(card => card.id === command.cardInstanceId);
      if (played.size < 2 && picked && towerCardDefinition(picked.cardId, hero).type === 'attack') return end;
    }
  });
  assert.deepEqual([...played].sort(), ['root-tether', 'tide-surge']);
  assert.equal(assertQuote(s).deliver.total, 65);
  s = act(s, 'deliver', socketOf(s));
  assert.ok(!s.base.vaultCards.some(aidSide));

  const twoDoors = campWith(hero, 1);
  for (const order of [true, false]) {
    let x = door(embark(twoDoors, depths[0], loadoutFor(twoDoors)), 3, order ? 0 : 1, order ? 'silt-promissory' : 'orchard-receipts');
    x = choice(x, order ? 'tie-silt-line' : 'read-prints');
    const sign = order ? 1 : -1;
    const one = assertQuote(x);
    assert.deepEqual([one.aid, one.duel.hp, one.deliver.total], [sign, 108 - 6 * sign, 65 + 5 * sign]);
    x = door(x, 6, order ? 1 : 0, order ? 'living-plane' : 'tilted-berth');
    x = choice(x, order ? 'tend-shavings' : 'turn-capstan');
    x = until(x, state => at(state, 'endpoint'));
    const two = assertQuote(x);
    assert.deepEqual([two.aid, two.duel.hp, two.deliver.total], [2 * sign, 108 - 12 * sign, 65 + 10 * sign]);
    assert.equal(x.activeLeg.lockedLoadout.principal, 0);
    assert.equal(act(x, 'deliver', socketOf(x)).lastReturn.reason, 'deliver');
  }
});

for (const hero of heroes) test(`${hero}: live F26 Stance, both Blood costs, reserve offset and journal replay`, () => {
  const warrior = hero === 'warrior';
  // The Warrior's F24 Duel funds the test's Rare slot and Pod loan; the cohort needs neither.
  let s = raid(campWith(hero, warrior ? 7 : 0), 0, { deliver: !warrior });
  const loadout = loadoutFor(s, 100);
  s = door(embark(s, depths[1], loadout), 3, 0, 'hand-over-hand');
  s = door(choice(s, 'learn-canopy'), 6, 0, 'pod-gauge');
  s = toCamp(choice(s, 'exchange-pod', { give: loadout.relicIds[0] }), { deliver: true });
  for (const track of ['instruction', 'instruction', 'appraisal']) s = act(s, 'upgrade-track', track);
  const vaultCardIds = ['canopy-ebb', 'spring-release'].map(id => s.base.vaultCards.find(card => card.cardId === id).id);
  s = door(embark(s, depths[2], { vaultCardIds, relicIds: ['twin-chamber-pod'], principal: 60 }), 3, warrior ? 1 : 0, 'pulse-at-the-lip');
  s = door(choice(s, 'study-vein'), 6, warrior ? 0 : 1, 'twin-reckoning');
  s = until(choice(s, 'pay-for-sounding'), x => at(x, 'endpoint'));
  s = act(s, 'duel', towerQuotes(s).duel.championId);
  assert.equal(sceneOf(s).combat.player.energy, 3);
  assert.match(getEnemyIntent(sceneOf(s).combat.enemies[0]).name, /Overload/);
  assert.equal(sceneOf(s).combat.modifiers.filter(modifier => modifier.id === 'twin-chamber-pod').length, 1);
  assert.equal(piles(sceneOf(s).combat).filter(card => ['canopy-ebb', 'wellbottom-echo', 'borrow-the-vein'].includes(card.cardId)).length, 3);
  const checked = new Set();
  function parity(state, command) {
    const { state: sealed, decoded } = roundTrip(state);
    assert.deepEqual(replayTowerFight(decoded), sceneOf(state));
    assert.deepEqual(previewTowerRunEndTurn(decoded), previewTowerRunEndTurn(state));
    assert.deepEqual(step(decoded, command), step(sealed, command));
  }
  const paid = new Set();
  for (let i = 0; i < 70 && at(s, 'fight') && checked.size < 5; i++) {
    const { combat, tower } = sceneOf(s);
    const { player, hand } = combat;
    const boss = combat.enemies[0], { id: target } = boss;
    const telegraph = getEnemyIntent(boss);
    const heavy = hand.filter(card => ['canopy-ebb', 'wellbottom-echo'].includes(card.cardId));
    const borrow = hand.find(card => card.cardId === 'borrow-the-vein');
    const reserve = hand.find(card => card.cardId === 'spring-release' || card.cardId === 'dew-reservoir');
    let command = end;
    const stance = heavy.find(card => previewTowerPlay(s, card.id).mode === 'stance');
    const wanted = heavy.find(card => !paid.has(card.cardId));
    const aim = wanted?.cardId === 'wellbottom-echo' ? target : null;
    const blood = wanted && previewTowerPlay(s, wanted.id, aim);
    const paying = blood?.playable && blood.hpCostBreakdown.bloodHp;
    if (borrow && !checked.has('borrow') && !player.statuses['blood-cost']) {
      command = play(borrow.id);
      const active = step(s, command);
      assert.equal(sceneOf(active).combat.player.statuses['blood-cost'], 1);
      parity(active, end);
      checked.add('borrow');
    } else if (!checked.has('stance') && stance) {
      const trace = previewTowerPlay(s, stance.id);
      assert.deepEqual([trace.cost, trace.blockGain, trace.hits], [1, 6, 0]);
      command = play(stance.id);
      parity(s, command);
      const next = step(s, command);
      assert.ok(sceneOf(next).tower.stanceUsed.includes(stance.id));
      assert.equal(sceneOf(next).combat.enemies[0].hp, boss.hp);
      checked.add('stance');
    } else if (paying) {
      const price = wanted.cardId === 'canopy-ebb' ? 12 : 15;
      assert.deepEqual([blood.hpCostBreakdown.bloodHp, blood.cost, blood.player.hpAfter], [price, 0, player.hp - price]);
      command = play(wanted.id, aim);
      parity(s, command);
      const losses = [];
      const next = step(s, command, entry => { if (entry.cause === 'blood-cost') losses.push(entry.before - entry.after); });
      assert.deepEqual(losses, [price]);
      if (at(next, 'fight')) {
        assert.equal(sceneOf(next).tower.hpLossCount, tower.hpLossCount + 1);
        assert.equal(sceneOf(next).combat.player.energy, player.energy);
      }
      paid.add(wanted.cardId);
      checked.add(wanted.cardId);
    } else if (!checked.has('pod') && reserve && !player.statuses.energized && !player.statuses['blood-cost'] &&
      telegraph.effects.some(e => e.status === 'overload') && previewTowerPlay(s, reserve.id, reserve.cardId === 'spring-release' ? target : null).playable) {
      command = play(reserve.id, reserve.cardId === 'spring-release' ? target : null);
      assert.equal(sceneOf(step(s, command)).combat.player.statuses.energized, 1);
    } else if (!checked.has('pod') && previewTowerRunEndTurn(s).offsetBlock) {
      const preview = previewTowerRunEndTurn(s);
      assert.deepEqual([preview.energized, preview.overload, preview.offsetBlock, preview.nextTurnEnergy], [1, 1, 4, 3]);
      parity(s, end);
      const after = sceneOf(step(s, end));
      assert.ok(after.tower.usedRelics.includes('twin-chamber-pod'));
      assert.equal(after.combat.player.block, 4);
      assert.ok(!after.combat.player.statuses.energized && !after.combat.player.statuses.overload);
      checked.add('pod');
    } else if (telegraph.effects.some(e => e.type === 'attack')) {
      const defense = ['neutralize', 'smoke-step', 'turning-pole', 'defend'].flatMap(id => hand.filter(card => card.cardId === id))
        .find(card => previewTowerPlay(s, card.id, card.cardId === 'defend' ? null : target).playable &&
          (!player.statuses['blood-cost'] || card.cardId === 'neutralize'));
      if (defense) command = play(defense.id, defense.cardId === 'defend' ? null : target);
    }
    s = step(s, command);
  }
  assert.deepEqual([...checked].sort(), ['borrow', 'canopy-ebb', 'pod', 'stance', 'wellbottom-echo']);
});

test('200 fixed no-reroll Act II seeds per hero: first-attempt clears, 0G solvency and Heavy opening availability', () => {
  for (const hero of heroes) {
    const stats = { hero, firstAttempt: 0, duel: 0, deliver: 0, duelFloors: 0, deliverFloors: 0, affordable0G: 0,
      emptyHanded: 0, runsToClear: {}, heavyOpenings: 0, heavyDead: 0, heavySavedByStance: 0, stancePlays: 0,
      softLocks: 0, negativeEnergy: 0, lethalSelfPlay: 0 };
    for (let seed = 0; seed < 200; seed++) {
      let s = campWith(hero, seed), runs = 0;
      const outcomes = [];
      for (const depth of depths) {
        for (let attempt = 0; attempt < 4 && !s.milestones.some(seal => seal.depthId === depth); attempt++) {
          if (attempt) s = prepareRetry(s, 80);
          const deliver = seed % 2 === 1 || attempt > 0;
          const principal = attempt ? Math.min(s.base.treasury, 200) : 0;
          let fightTurn;
          s = toCamp(embark(s, depth, loadoutFor(s, principal)), { deliver, shopFreight: seed % 4 === 3 }, (x, command) => {
            const leg = x.activeLeg;
            if (at(x, 'endpoint') && deliver && !attempt) {
              assert.equal(leg.lockedLoadout.principal, 0);
              assert.ok(resolve(x, 'deliver', socketOf(x)).allowed, `${hero}/${seed}/${depth}: not solvent`);
              stats.affordable0G++;
            }
            if (at(x, 'reward') || at(x, 'clear')) {
              const draft = sceneOf(x).draft.map(id => towerCardDefinition(id, hero));
              assert.ok(draft.filter(card => card.heavy).length <= 1);
            }
            if (!at(x, 'fight')) return;
            const scene = sceneOf(x), { combat } = scene, { player, hand } = combat;
            if (player.energy < 0) stats.negativeEnergy++;
            const turn = `${scene.origin.nodeId}:${combat.turn}`;
            if (fightTurn !== turn) {
              fightTurn = turn;
              const foe = combat.enemies.find(enemy => enemy.hp > 0);
              for (const card of hand) {
                const def = towerCardDefinition(card.cardId, hero);
                if (!def?.heavy) continue;
                stats.heavyOpenings++;
                const self = inspectTowerPlay(scene, card.id, null, leg.combatItems);
                if (!self.reason && self.mode === 'stance') stats.heavySavedByStance++;
                else if (inspectTowerPlay(scene, card.id, def.targetMode === 'single-enemy' ? foe.id : null, leg.combatItems).reason) stats.heavyDead++;
              }
            }
            if (command.type === 'PLAY_CARD') {
              const plan = inspectTowerPlay(scene, command.cardInstanceId, command.targetId, leg.combatItems);
              if (plan.cost > player.energy) stats.negativeEnergy++;
              if (plan.hpCostBreakdown.blockedByLethal || plan.hpCostBreakdown.hpAfter < 1) stats.lethalSelfPlay++;
              if (plan.mode === 'stance') stats.stancePlays++;
            }
          });
          runs++;
          if (s.lastReturn.earnedReturned === 0 && s.lastReturn.keptIds.length === 0) stats.emptyHanded++;
        }
        const seal = s.milestones.find(seal => seal.depthId === depth);
        if (!seal) break;
        outcomes.push(seal.outcome);
        stats[seal.outcome === 'duel-win' ? 'duelFloors' : 'deliverFloors']++;
      }
      if (!s.act2Complete) stats.softLocks++;
      else {
        stats.firstAttempt += Number(runs === 3);
        stats.duel += Number(outcomes.every(result => result === 'duel-win'));
        stats.deliver += Number(outcomes.every(result => result === 'deliver'));
        stats.runsToClear[runs] = (stats.runsToClear[runs] ?? 0) + 1;
      }
      assert.equal(s.nextCommissionNo, 1);
      assert.equal(s.openCommission, null);
    }
    stats.heavyDeadHandRate = stats.heavyDead / stats.heavyOpenings;
    console.log(JSON.stringify(stats));
    assert.ok(stats.firstAttempt >= 100);
    assert.ok(stats.heavyOpenings > 0 && stats.stancePlays > 0 && stats.heavySavedByStance > 0);
    assert.ok(stats.heavyDeadHandRate < 0.5);
    assert.deepEqual([stats.softLocks, stats.negativeEnergy, stats.lethalSelfPlay], [0, 0, 0]);
  }
});
