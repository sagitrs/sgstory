import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commitReturn, currentHamletEvent, dispatchWorldsV6, hamletCommissionPacks, hamletDestinations, hamletDistrictSlots,
  hamletDraft, hamletMap, hamletPriorHostility, hamletQuotes, hamletReachable, hamletStock, hasHamletKilnSenateSeat,
  previewHamletPlay, quoteReturn, replayHamletFight, resolveHamletVerb } from '../../src/engine/hamlet-run.js';
import { floorSkill } from '../../src/engine/world-expedition.js';
import { dealEraDoors, generateEraMap, generateEraShop } from '../../src/engine/world-era-map.js';
import { BLUEPRINT, BOX, CLASP, FREQUENCY_JAM, HEAVY_MEMORY, LAB_RARES, ordinaryEraRelic, RING, RING_RARES } from '../../src/worlds/era-items.js';
import { CIPHER_STRIP, FIRST_KILN_PAY, LOCAL_FACTIONS, MAX_ERA_INPUTS } from '../../src/worlds/era-rules.js';
import { HUNGOVER } from '../../src/worlds/climb-afflictions.js';
import { commissionLogistics, commissionNodeId, commissionRng, SUPPLY_ECHO_LOGISTICS } from '../../src/worlds/hamlet-commission-cards.js';
import { act, at, bestUpgrade, choose, districtHandback, embark, heroes, loadoutFor, policy, recall, sceneOf, select,
  start, step, toCamp, until, verb } from '../fixtures/hamlet-policy.js';

const end = { type: 'END_TURN' };
const leg = state => state.activeLeg;
const injury = (state, hp) => ({ ...state, base: { ...state.base, hp }, activeLeg: state.activeLeg && { ...leg(state), hp } });
const tracks = (state, changes) => ({ ...state, base: { ...state.base, tracks: { ...state.base.tracks, ...changes } } });
const level = (state, n) => tracks(state, Object.fromEntries(Object.keys(state.base.tracks).map(id => [id, n])));
const planned = (state, ...args) => resolveHamletVerb(state, ...args);
const denied = (state, ...args) => assert.equal(planned(state, ...args).allowed, false);
const to = (state, kind, row, options) => until(state, s => at(s, kind, row), options);
const kiln = (seed = 0, hero = 'warrior', loadout) => embark(start(seed, hero), 'kiln', loadout);
const echo = (state, loadout = {}, packId = 'f21-3') => embark(state, packId, loadout, 'commission');
const bossDraft = state => to(state, 'clear', 11);
const rowKey = state => leg(state).routeKey;
const latestRow = state => state.chronicleLedger.routes[rowKey(state)].rows.at(-1);
const inventory = base => base.vaultCards.length + base.vaultRelics.filter(ordinaryEraRelic).length;
const audit = (state, kind) => state.ledgerHead.pendingEntries.filter(entry => entry.kind === kind);
function storyDoor(state, eventId) {
  const { seed } = state;
  const { world, packId } = leg(state);
  const i = dealEraDoors(seed, world, Number(packId.at(-1))).indexOf(eventId);
  assert.notEqual(i, -1);
  return select(to(state, 'map', i < 2 ? 3 : 6, { shop: false }), i % 2);
}

function restartAtZero(hero) {
  let state = to(kiln(0, hero, { principal: 99 }), 'shop', 4, { shop: false });
  while (leg(state).principalLeft) {
    const gold = leg(state).principalLeft + leg(state).earnedLeft;
    const offer = hamletStock(state).find(o => !o.sold && !o.unavailable && o.kind === 'card' && o.price <= gold);
    assert.ok(offer, 'witness needs a legal way to spend all principal');
    state = act(state, 'buy', offer.slot);
  }
  const defeated = toCamp(state, { shop: false }, s => at(s, 'fight') ? end : null);
  assert.equal(defeated.lastReturn.reason, 'defeat');
  assert.equal(defeated.base.treasury, 0);
  assert.equal(defeated.base.hp, Math.ceil(defeated.base.maxHP * .4));
  const restarted = embark(defeated, 'kiln', loadoutFor(defeated));
  assert.equal(leg(restarted).hp, defeated.base.hp);
  assert.equal(leg(restarted).principalLeft, 0);
  const cleared = toCamp(restarted, { shop: false });
  assert.equal(cleared.lastReturn.reason, 'duel-win');
  return { defeated, cleared };
}

function bothKeepsakesAtDistrict(hero) {
  let state = start(5, hero);
  const climb = (s, loadout, custody) => toCamp(embark(s, 'kiln', loadout), { custody });
  state = climb(state, loadoutFor(state));
  assert.equal(state.stars.kiln, 2);
  state = act(state, 'upgrade-track', 'instruction');
  state = climb(state, loadoutFor(state));
  assert.equal(state.stars.kiln, 1);
  state = act(act(state, 'upgrade-track', 'appraisal'), 'upgrade-track', 'appraisal');
  const relic = state.base.vaultRelics.find(id => ordinaryEraRelic(id)?.faction === 'dwarven');
  assert.ok(relic);
  const loadout = { ...loadoutFor(state), relicIds: [relic] };
  state = embark(state, 'kiln', loadout);
  const box = choose(storyDoor(state, 'two-wanderers'), 'take-box', { give: relic });
  assert.ok(box.base.keepsakes.includes(BOX));
  assert.ok(box.base.linkedJamId);
  assert.equal(leg(box).deck.filter(card => card.cardId === FREQUENCY_JAM.id).length, 1);
  assert.ok(!box.base.vaultRelics.includes(relic));
  assert.ok(leg(box).consumedLoans.some(receipt => receipt.id === relic));
  const jamReady = s => {
    if (!at(s, 'fight')) return false;
    const { combat } = sceneOf(s);
    const jam = combat.hand.find(c => c.id === s.base.linkedJamId);
    const enemy = jam && combat.enemies.find(foe => previewHamletPlay(s, jam.id, foe.id).playable);
    return enemy ? { jam, enemy } : false;
  };
  const jamFight = until(box, jamReady);
  const { jam, enemy } = jamReady(jamFight);
  const jammed = step(jamFight, { type: 'PLAY_CARD', cardInstanceId: jam.id, targetId: enemy.id });
  assert.equal(sceneOf(jammed).sidecar.stunTarget, enemy.id);
  assert.deepEqual(replayHamletFight(JSON.parse(JSON.stringify(jammed))), sceneOf(jammed));
  const extracted = recall(jammed);
  const restarted = select(embark(extracted, 'kiln', loadoutFor(extracted)));
  assert.equal(sceneOf(restarted).sidecar.stunTarget, null);
  const monument = storyDoor(box, 'monument-of-patches');
  const ring = choose(monument, 'take-ring');
  assert.ok(leg(ring).combatItems.includes(RING));
  assert.equal(ring.base.curses.find(c => c.cardId === HEAVY_MEMORY.id).combatsRemaining, 2);
  const paused = recall(ring);
  assert.ok(paused.base.keepsakes.includes(BOX) && paused.base.keepsakes.includes(RING));
  assert.equal(paused.base.curses[0].combatsRemaining, 2);
  const retry = embark(paused, 'kiln', loadoutFor(paused));
  assert.ok(leg(retry).deck.some(c => c.id === paused.base.linkedJamId));
  const result = toCamp(retry);
  assert.equal(result.stars.kiln, 0);
  assert.equal(result.base.curses.length, 0);
  return result;
}

test('F20 camp and Chronicle use exact read-only Story topology, no arrival healing or free treasury', () => {
  let state = start(1, 'rogue');
  assert.deepEqual([state.schema, state.rules, state.mode], ['worlds/6', 'hamlet/1', 'hamlet']);
  assert.equal(state.base.treasury, 99);
  assert.deepEqual(hamletDestinations(state), ['kiln']);
  assert.deepEqual(hamletCommissionPacks(state), ['f21-3']);
  denied(state, 'embark', 'marsh');
  denied(state, 'embark', 'kiln', { principal: 100 });
  const confirmed = planned(state, 'upgrade-track', 'cauldron').command;
  assert.throws(() => dispatchWorldsV6(state, confirmed), /confirmation/);
  state = dispatchWorldsV6(state, { ...confirmed, confirmed: true });
  assert.equal(state.base.treasury, 59);
  assert.throws(() => step(state, verb('infirmary-aid')), /fullHealth/);
  state = act(injury(state, 37), 'infirmary-aid');
  assert.deepEqual([state.base.hp, state.base.treasury], [52, 39]);
  const active = embark(state, 'kiln', { principal: 20 });
  denied(active, 'upgrade-track', 'bandaging');
  denied(active, 'embark', 'kiln');
  const expected = generateEraMap(state.seed, 'kiln', 3);
  assert.deepEqual(hamletMap(active), expected.rows.map(row => row.map(({ contentId, ...node }) => node)));
  const first = select(active);
  assert.equal(leg(first).scene.entryHP, 52);
  assert.equal(leg(first).scene.combat.player.hp, 52);
  const home = recall(first);
  assert.equal(home.base.treasury, 39);
  assert.equal(home.base.hp, 52);
  assert.equal(leg(echo(home)).hp, 52);
});

test('return quotes are pure; every ordinary scene is recallable and shallow retreats never extract rewards', () => {
  for (const n of [0, 3]) {
    const initial = embark(level(start(0), n), 'kiln', { principal: 70 });
    for (const state of [initial, select(initial), to(initial, 'reward', 1), to(initial, 'map', 2)]) {
      const pre = JSON.stringify(state);
      const quote = quoteReturn(state);
      assert.deepEqual(quote, quoteReturn(state));
      assert.equal(JSON.stringify(state), pre);
      assert.ok(quote.d <= 1);
      assert.deepEqual([quote.rate, quote.earnedReturned, quote.keepCap], [0, 0, 0]);
      const claim = { legId: quote.legId, reason: quote.reason, revision: state.revision };
      const returned = commitReturn(state, claim);
      assert.equal(returned.base.treasury, 99);
      assert.equal(inventory(returned.base), 0);
      assert.equal(returned.revision, state.revision + 1);
      assert.throws(() => commitReturn(returned, claim), /stale/);
      assert.throws(() => commitReturn(state, { ...claim, legId: 'bad' }), /stale/);
      assert.throws(() => commitReturn(state, { ...claim, reason: 'deliver' }), /reason/);
    }
  }
  const initial = kiln(0);
  for (const [kind, r] of [['shop', 4], ['rest', 8], ['event', 3], ['endpoint', 11]]) {
    const state = to(initial, kind, r);
    const returned = act(state, 'recall');
    assert.equal(returned.lastReturn.reason, 'safe-recall');
    assert.equal(leg(returned), null);
    assert.deepEqual(hamletReachable(embark(returned)).map(n => n.col), [sceneOf(state).col]);
  }
  const reward = to(initial, 'reward', 1);
  const card = hamletDraft(reward)[0];
  const result = recall(reward, { finalDraftCardId: card });
  assert.equal(result.lastReturn.lostIds.length, 2); // draft card plus first Chronicle cache
  assert.equal(hamletReachable(embark(result))[0].r, 2);
  const deep = to(initial, 'reward', 7);
  const chosen = hamletDraft(deep)[0];
  const { eligibleSpoils } = quoteReturn(deep, 'safe-recall', { finalDraftCardId: chosen });
  const spoil = eligibleSpoils.at(-1);
  assert.equal(spoil.card.cardId, chosen);
  assert.throws(() => recall(deep, { keptIds: [spoil.id] }), /unknown spoil/);
  assert.throws(() => recall(deep, { keptIds: [spoil.id, spoil.id], finalDraftCardId: chosen }), /invalid spoil/);
  assert.throws(() => recall(deep, { finalDraftCardId: 'forged' }), /invalid draft/);
  assert.ok(recall(deep, { keptIds: [spoil.id], finalDraftCardId: chosen }).base.vaultCards.some(card => card.id === spoil.card.id));
});

test('safe vs emergency quotes use leg depth and combat HP cap; boss draft cannot downgrade the clear', () => {
  const initial = embark(level(start(0), 3), 'kiln', { principal: 0 });
  const ready = to(initial, 'endpoint', 11);
  const duel = hamletQuotes(ready).duel.championId;
  const fight = act(ready, 'duel', duel);
  const emergency = quoteReturn(fight);
  assert.deepEqual([emergency.d, emergency.rate, emergency.keepCap], [5, 55, 3]);
  assert.deepEqual([quoteReturn(ready).rate, quoteReturn(ready).keepCap], [80, 4]);
  assert.equal(emergency.earnedReturned, Math.floor(leg(fight).earnedLeft * .55));
  const overhealed = { ...fight, activeLeg: { ...leg(fight), scene: { ...sceneOf(fight), entryHP: 44 } } };
  assert.equal(quoteReturn(overhealed).hpBeforeAid, Math.min(44, sceneOf(fight).combat.player.hp));
  let exhausted = fight;
  while (sceneOf(exhausted).combat.player.energy > 0) {
    const play = policy(exhausted);
    assert.equal(play.type, 'PLAY_CARD');
    exhausted = step(exhausted, play);
  }
  assert.equal(recall(exhausted).lastReturn.reason, 'emergency-recall');
  const camp = recall(fight);
  assert.deepEqual(camp.stars, { kiln: 3, marsh: 3 });
  assert.equal(camp.firstPay, false);
  const redo = act(select(embark(camp)), 'duel', duel);
  assert.deepEqual(sceneOf(redo).origin.encounter, sceneOf(fight).origin.encounter);
  assert.equal(sceneOf(redo).combat.enemies[0].hp, sceneOf(redo).combat.enemies[0].maxHp);
  assert.deepEqual(sceneOf(redo).inputs, []);
  assert.equal(leg(redo).scheduledWinsThisLeg, 0);
  const draft = bossDraft(fight);
  assert.equal(draft.stars.kiln, 2);
  assert.deepEqual(hamletDestinations(draft), ['kiln', 'marsh']);
  assert.deepEqual(hamletCommissionPacks(draft), ['f21-3', 'f21-2', 'f22-3']);
  const quote = quoteReturn(draft);
  assert.equal(quote.reason, 'duel-win');
  assert.equal(quote.earnedReturned, leg(draft).earnedLeft + FIRST_KILN_PAY);
  assert.throws(() => quoteReturn(draft, 'safe-recall'), /reason/);
  const skip = recall(draft);
  const pick = recall(draft, { finalDraftCardId: hamletDraft(draft)[0] });
  assert.equal(skip.base.hp, skip.base.maxHP);
  assert.equal(skip.base.treasury, pick.base.treasury);
  assert.equal(pick.base.vaultCards.length, skip.base.vaultCards.length + 1);
  assert.ok(pick.firstPay);
  const marsh = embark(injury(pick, 41), 'marsh');
  assert.equal(leg(marsh).hp, 41);
  assert.equal(sceneOf(select(marsh)).entryHP, 41);
  const second = toCamp(embark(pick, 'marsh', loadoutFor(pick)));
  assert.equal(second.lastReturn.reason, 'duel-win');
  assert.equal(second.lastReturn.firstKilnPay, 0);
  assert.deepEqual(hamletDestinations(second), ['kiln', 'marsh', 'preview']);
});

test('gold debits principal first, freight and sold slots persist only with their route, and endpoint freight is not discounted', () => {
  const shop = to(kiln(0, 'warrior', { principal: 20 }), 'shop', 4, { shop: false });
  const accrued = leg(shop).earnedLeft;
  const bought = act(shop, 'buy', 'good');
  assert.deepEqual([leg(bought).principalLeft, leg(bought).earnedLeft], [0, accrued - 10]);
  assert.equal(leg(bought).newCargo.length, leg(shop).newCargo.length);
  assert.equal(leg(bought).routeFreight, 'sealed-forge-core');
  const spend = audit(bought, 'gold').at(-1);
  assert.deepEqual([spend.fromPrincipal, spend.fromEarned], [20, 10]);
  const camp = recall(bought);
  denied(camp, 'salvage-relic', 'sealed-forge-core');
  const other = echo(camp);
  assert.equal(leg(other).routeFreight, null);
  const outbound = select(embark(recall(other), 'kiln', { principal: 20 }));
  assert.equal(leg(outbound).routeFreight, 'sealed-forge-core');
  assert.ok(hamletStock(outbound).find(o => o.slot === 'good').sold);
  denied(outbound, 'buy', 'good');
  const ready = to(outbound, 'endpoint', 11, { shop: false });
  const nopurchase = to(shop, 'endpoint', 11, { shop: false });
  assert.equal(hamletQuotes(nopurchase).deliver.total - hamletQuotes(ready).deliver.total, 30);
  const winner = act(ready, 'deliver', 'crown-anvil');
  assert.equal(winner.lastReturn.reason, 'deliver');
  assert.equal(winner.chronicleLedger.routes['f21-3'].routeFreight, null);
  assert.equal(winner.stars.kiln, 4);
  assert.equal(leg(embark(winner)).routeFreight, null);
  const oldEra = act(to(embark(winner, 'kiln', loadoutFor(winner)), 'endpoint', 11, { shop: false }), 'deliver', 'crown-anvil');
  assert.equal(oldEra.stars.kiln, 5);
  assert.equal(oldEra.lastReturn.firstKilnPay, 0);
  const backAtClearedEra = toCamp(embark(oldEra, 'kiln', loadoutFor(oldEra)));
  assert.equal(backAtClearedEra.stars.kiln, 4);
  const transit = embark(backAtClearedEra, 'kiln', loadoutFor(backAtClearedEra));
  assert.ok(hamletQuotes(transit).transit);
  assert.deepEqual(hamletReachable(transit), []);
});

test('event fight target, assist and fresh enemy state survive route suspension, not combat teardown', () => {
  const scene = storyDoor(kiln(), 'watering-down-the-pot');
  const fight = act(scene, 'attack', 'pipe-regulator');
  assert.equal(sceneOf(fight).origin.targetId, 'pipe-regulator');
  assert.equal(sceneOf(fight).combat.hand[0].id, sceneOf(fight).origin.assistDef.id);
  const later = step(fight, policy(fight));
  assert.deepEqual(replayHamletFight(JSON.parse(JSON.stringify(later))), sceneOf(later));
  const camp = recall(later);
  assert.equal(camp.lastReturn.reason, 'emergency-recall');
  const room = select(embark(camp), 1);
  assert.equal(latestRow(room).attack, 'pipe-regulator');
  denied(room, 'attack', 'mira');
  denied(room, 'pass');
  denied(room, 'ration', 'mira');
  const restarted = act(room, 'attack', 'pipe-regulator');
  assert.deepEqual(sceneOf(restarted).combat.enemies, sceneOf(fight).combat.enemies);
  assert.deepEqual(sceneOf(restarted).inputs, []);
  assert.equal(sceneOf(restarted).sidecar.stunTarget, null);
  const after = until(restarted, s => at(s, 'map', 7));
  assert.equal(leg(after).scheduledWinsThisLeg, 0);
  assert.equal(leg(after).deck.filter(c => floorSkill(c.cardId)).length, 1);
  const remembered = recall(after);
  assert.deepEqual(hamletPriorHostility(remembered, 'kiln', 2, 'regulator'),
    [{ star: 3, eventId: 'watering-down-the-pot', target: 'pipe-regulator' }]);
  assert.deepEqual(hamletPriorHostility(echo(remembered), 'kiln', 2, 'regulator'), []);
});

test('Mira max HP and story costs commit immediately, and shop and event offers exclude offhand relics', () => {
  const room = storyDoor(kiln(2, 'warrior', { principal: 26 }), 'watering-down-the-pot');
  const ration = choose(room, 'ration');
  assert.equal(ration.base.maxHP, 86);
  assert.equal(leg(ration).principalLeft, 0);
  assert.equal(leg(ration).earnedLeft, leg(room).earnedLeft - 24);
  assert.equal(recall(ration).base.maxHP, 86);
  const hidden = ordinaryEraRelic('slag-apron');
  const seeded = start(0);
  const shopProbe = generateEraShop({ ...seeded, items: [] }, { world: 'kiln', star: 3, r: 4, col: 0 });
  const ownedShopRelic = shopProbe.find(entry => entry.kind === 'relic' && entry.id).id;
  const vaultRelics = [...new Set([hidden.id, ownedShopRelic])];
  const backed = { ...seeded, base: { ...seeded.base, vaultRelics } };
  const camp = embark(backed);
  assert.deepEqual(leg(camp).combatItems, []);
  const shop = to(camp, 'shop', 4);
  assert.ok(!hamletStock(shop).some(offer => offer.kind === 'relic' && vaultRelics.includes(offer.id)));
  const available = ORDINARY_KILN_COMMON;
  const all = { ...seeded, base: { ...seeded.base, vaultRelics: available } };
  const scavenger = storyDoor(embark(all), 'scavenger-in-the-rubble');
  assert.equal(planned(scavenger, 'lift', 'ironback').reasonKey, 'noUnownedRelic');
});

const ORDINARY_KILN_COMMON = ['slag-apron', 'signal-eye'];

test('story removals commit loan consumption before recall; a discarded upgrade never resurrects a starter', () => {
  const initial = kiln(0, 'warrior', { principal: 80 });
  const room = storyDoor(initial, 'patchwork-repairman');
  const upgrade = bestUpgrade(room);
  const remove = leg(room).deck.find(card => card.cardId === 'strike' && card.id !== upgrade).id;
  const refit = choose(room, 'refit', { upgrade: [upgrade], remove: [remove] });
  assert.equal(leg(refit).principalLeft, 20);
  assert.ok(!refit.base.core.some(card => card.id === remove));
  assert.ok(leg(refit).consumedLoans.some(loan => loan.id === remove));
  const result = recall(refit);
  assert.ok(!leg(embark(result)).deck.some(card => card.id === remove));
  assert.equal(result.base.core.find(card => card.id === upgrade).upgraded, false);
  assert.ok(result.lastReturn.consumedIds.includes(remove));
});

test('cauldron and bandaging affect only their upstairs service; upgrades can be insured but not free', () => {
  const initial = embark(tracks(start(0), { cauldron: 3, bandaging: 3 }));
  const rest = injury(to(initial, 'rest', 8), 30);
  assert.equal(leg(act(rest, 'rest')).hp, 66);
  const card = leg(rest).deck.find(card => card.cardId === 'strike');
  const smith = act(rest, 'rest', null, card.id);
  assert.equal(leg(smith).hp, 39);
  const [delta] = leg(smith).upgradeDeltas.filter(spoil => spoil.instanceId === card.id);
  assert.ok(delta);
  const upgraded = recall(smith, { keptIds: [delta.id] });
  assert.ok(upgraded.base.core.find(instance => instance.id === card.id).upgraded);
  assert.equal(recall(smith).base.core.find(instance => instance.id === card.id).upgraded, false);
  assert.equal(leg(embark(upgraded)).deck.find(instance => instance.id === card.id).upgraded, false);
});

test('smithing a borrowed base face does not create a spoil for a starter upgrade already owned', () => {
  const firstRest = to(kiln(), 'rest', 8);
  const { id } = leg(firstRest).deck.find(card => card.cardId === 'strike' && !card.upgraded);
  const firstSmith = act(firstRest, 'rest', null, id);
  const delta = leg(firstSmith).upgradeDeltas.find(spoil => spoil.instanceId === id);
  const camp = recall(firstSmith, { keptIds: [delta.id] });
  const upgraded = state => state.base.core.find(card => card.id === id).upgraded;
  assert.equal(upgraded(camp), true);

  const secondRest = to(embark(camp, 'kiln', { upgradedStarterIds: [] }), 'rest', 10);
  assert.equal(leg(secondRest).deck.find(card => card.id === id).upgraded, false);
  const secondSmith = act(secondRest, 'rest', null, id);
  assert.equal(leg(secondSmith).deck.find(card => card.id === id).upgraded, true);
  assert.ok(!leg(secondSmith).upgradeDeltas.some(spoil => spoil.instanceId === id));
  assert.ok(!quoteReturn(secondSmith).eligibleSpoils.some(spoil => spoil.instanceId === id));
  assert.ok(audit(secondSmith, 'upgrade').some(entry => entry.instanceId === id && entry.sourceKind === 'smith'));
  assert.equal(upgraded(recall(secondSmith)), true);
});

test('Hungover ticks on real terminals once per combat ID; cap abort/eject never tick or export healing', () => {
  const event = storyDoor(kiln(), 'researcher');
  const drank = choose(event, 'drink');
  assert.equal(drank.base.curses[0].cardId, HUNGOVER.id);
  assert.equal(leg(drank).earnedLeft, leg(event).earnedLeft + 150);
  const shop = to(drank, 'shop', 4, { shop: false });
  const fight = select(act(shop, 'pass'));
  const mid = recall(fight);
  assert.equal(mid.base.curses[0].combatsRemaining, 2);
  const par = select(embark(mid));
  const over = { ...par, activeLeg: { ...leg(par), scene: { ...sceneOf(par), inputs: Array(MAX_ERA_INPUTS - 1).fill(['end']) } } };
  const capped = step(over, end);
  assert.equal(capped.lastReturn.reason, 'defeat');
  assert.equal(capped.base.hp, 32);
  assert.equal(capped.base.curses[0].combatsRemaining, 2);
  const lost = toCamp(fight, {}, s => at(s, 'fight') ? end : null);
  assert.equal(lost.lastReturn.reason, 'defeat');
  assert.equal(lost.base.curses[0].combatsRemaining, 1);
  assert.equal(lost.base.curses[0].lastCountedNode, 'kiln:3:5:0');
  const lostAgain = toCamp(select(embark(lost)), {}, s => at(s, 'fight') ? end : null);
  assert.equal(lostAgain.base.curses[0].combatsRemaining, 1);
  const another = to(echo(lostAgain), 'reward', 1);
  assert.match(sceneOf(another).nodeId, /^echo:1:f21-3:1:0$/);
  assert.equal(another.base.curses.length, 0);
});

test('Supply Echo deals four authored logistics choices, retains floor aid on pause, then offers unique common faction relics', () => {
  assert.ok(Object.isFrozen(SUPPLY_ECHO_LOGISTICS) && SUPPLY_ECHO_LOGISTICS.every(card => Object.isFrozen(card.choices)));
  const state = start(0);
  const initial = echo(state, { principal: 55 });
  const ordered = commissionLogistics(0, 1, 'f21-3');
  assert.equal(new Set(ordered.map(c => c.id)).size, 4);
  assert.notDeepEqual(commissionRng(0, 1, 'f21-3', 'combat').serialize(), commissionRng(0, 2, 'f21-3', 'combat').serialize());
  assert.equal(hamletMap(initial)[0][0].id, commissionNodeId(1, 'f21-3', 1, 0));
  const rowOne = to(initial, 'reward', 1);
  assert.equal(leg(rowOne).newCargo.length, 0);
  for (const [i, logistics] of ordered.entries()) {
    const room = select(to(initial, 'map', i < 2 ? 3 : 6, { shop: false }), i % 2);
    const choice = logistics.choices[0].id;
    assert.equal(currentHamletEvent(room).id, logistics.id);
    assert.match(currentHamletEvent(room).intro.en, /does not alter the present/);
    assert.match(currentHamletEvent(room).intro['zh-CN'], /不改变现在/);
    const injured = injury(room, 30);
    const leave = choose(injured, 'leave');
    assert.equal(leg(leave).hp, 30);
    if (logistics.id === 'splint-bench') assert.equal(leg(choose(injured, choice)).hp, 36);
    else if (logistics.id === 'field-anvil') {
      const id = bestUpgrade(room);
      const broke = { ...room, activeLeg: { ...leg(room), principalLeft: 0, earnedLeft: 19 } };
      denied(broke, choice, null, { upgrade: [id] });
      denied(room, choice, null, { upgrade: ['train-1'] });
      const fixed = choose(room, choice, { upgrade: [id] });
      assert.equal(leg(fixed).principalLeft, 35);
      assert.equal(leg(fixed).upgradeDeltas[0].instanceId, id);
    } else {
      denied(injury(room, 4), choice);
      const proceed = choose(injured, choice);
      assert.equal(leg(proceed).hp, 26);
      const bound = leg(proceed).deck.find(c => floorSkill(c.cardId));
      assert.equal(floorSkill(bound.cardId).aid, logistics.id === 'hold-drill' ? 'order' : 'chaos');
      assert.ok(leg(echo(recall(proceed))).deck.some(c => c.id === bound.id));
      assert.ok(!leg(embark(recall(proceed))).deck.some(c => c.id === bound.id));
    }
  }
  const endpoint = to(initial, 'endpoint', 11, { deliver: true });
  const clear = act(endpoint, 'deliver', 'crown-anvil');
  const offer = quoteReturn(clear).commissionRelics;
  assert.equal(offer.length, 2);
  assert.deepEqual(offer.map(id => ordinaryEraRelic(id).faction), LOCAL_FACTIONS.kiln);
  assert.ok(offer.every(id => ordinaryEraRelic(id).rarity === 'common'));
  assert.throws(() => recall(clear, { commissionRelicId: 'phase-lamp' }), /invalid commission relic/);
  const camp = recall(clear, { commissionRelicId: offer[0] });
  assert.equal(camp.nextCommissionNo, 2);
  assert.equal(camp.openCommission, null);
  assert.deepEqual(camp.chronicleLedger, state.chronicleLedger);
  assert.deepEqual(camp.stars, state.stars);
  assert.deepEqual(camp.base.keepsakes, []);
  assert.equal(camp.lastReturn.firstKilnPay, 0);
  assert.ok(camp.base.vaultRelics.includes(offer[0]));
  assert.ok(!camp.base.vaultRelics.includes(offer[1]));
  assert.equal(audit(camp, 'commission-clear').length, 1);
  const nextRound = to(echo(camp), 'endpoint', 11, { deliver: true });
  const nextClear = act(nextRound, 'deliver', 'crown-anvil');
  if (leg(nextClear)) assert.ok(!quoteReturn(nextClear).commissionRelics.includes(offer[0]));
  const chronicleClear = toCamp(kiln());
  const opened = echo(chronicleClear, {}, 'f21-2');
  const paused = recall(opened);
  assert.deepEqual(hamletCommissionPacks(paused), ['f21-2']);
  denied(paused, 'embark', 'f21-3', { routeKind: 'commission' });
  assert.deepEqual(hamletMap(opened), hamletMap(echo(paused, {}, 'f21-2')));
});

test('Echo Duel retains its final draft; Marsh freight belongs to exactly one active commission or Chronicle route', () => {
  const before = toCamp(kiln());
  let commission = echo(before, { principal: 55 }, 'f22-3');
  commission = to(commission, 'shop', 4, { shop: false });
  const purchased = act(commission, 'buy', 'good');
  assert.equal(leg(purchased).routeFreight, 'cut-prism');
  assert.equal(leg(purchased).principalLeft, 35);
  const paused = recall(purchased);
  assert.equal(leg(embark(paused, 'marsh')).routeFreight, null);
  assert.equal(paused.openCommission.routeFreight, 'cut-prism');
  const boss = bossDraft(purchased);
  const quote = quoteReturn(boss);
  assert.equal(quote.reason, 'duel-win');
  assert.equal(quote.draft.length, 3);
  assert.equal(quote.firstKilnPay, 0);
  const result = recall(boss, { finalDraftCardId: quote.draft[0] });
  assert.ok(result.base.vaultCards.some(card => card.id === sceneOf(boss).draftInstanceId));
  assert.equal(result.nextCommissionNo, 2);
  assert.equal(result.openCommission, null);
  assert.deepEqual(result.stars, before.stars);
  assert.deepEqual(result.chronicleLedger, before.chronicleLedger);
  assert.equal(result.base.hp, result.base.maxHP);
  assert.equal(leg(echo(result, {}, 'f22-3')).routeFreight, null);
});

test('combat and replay activate only the selected keepsake even when both are owned', () => {
  const fresh = start();
  const camp = { ...fresh, base: { ...fresh.base, keepsakes: [CLASP, RING] } };
  for (const [activeKeepsake, openingBlock, claspBlock] of [[null, 0, 0], [CLASP, 0, 4], [RING, 6, 0]]) {
    const fight = select(embark(camp, 'kiln', { activeKeepsake }));
    const scene = sceneOf(fight);
    assert.equal(scene.combat.player.block, openingBlock, `opening Block with ${activeKeepsake}`);
    const strike = scene.combat.hand.find(card => card.cardId === 'strike');
    const targetId = scene.combat.enemies[0].id;
    const preview = previewHamletPlay(fight, strike.id, targetId);
    assert.equal(preview.playable, true);
    assert.equal(preview.claspBlock, claspBlock);
    assert.deepEqual(replayHamletFight(JSON.parse(JSON.stringify(fight))), scene);
    const after = step(fight, { type: 'PLAY_CARD', cardInstanceId: strike.id, targetId });
    assert.equal(sceneOf(after).combat.player.block, openingBlock + claspBlock);
    assert.deepEqual(replayHamletFight(JSON.parse(JSON.stringify(after))), sceneOf(after));
  }
});

test('CLASP activates immediately, survives recall, and exchanges for a guaranteed-vault BLUEPRINT', () => {
  let state = toCamp(kiln());
  state = act(state, 'upgrade-track', 'instruction');
  state = storyDoor(embark(state, 'kiln', loadoutFor(state)), 'chief-tech');
  const clasp = choose(state, 'take-clasp');
  assert.ok(clasp.base.keepsakes.includes(CLASP));
  const fight = to(clasp, 'fight', 5);
  let s = fight;
  let attack;
  for (let i = 0; i < 4 && !attack; i++) {
    const { combat } = sceneOf(s);
    const targetId = combat.enemies.find(enemy => enemy.hp > 0).id;
    for (const instance of combat.hand) {
      const preview = previewHamletPlay(s, instance.id, targetId);
      if (preview.playable && preview.claspBlock) { attack = { preview, instance, targetId }; break; }
    }
    if (!attack) s = step(s, end);
  }
  assert.ok(attack);
  assert.ok(attack.preview.claspBlock === 4 || attack.preview.claspBlock === 8);
  const spent = step(s, { type: 'PLAY_CARD', cardInstanceId: attack.instance.id, targetId: attack.targetId });
  if (at(spent, 'fight')) assert.ok(sceneOf(spent).sidecar.firstAttackUsed);
  state = recall(clasp);
  state = toCamp(embark(state, 'kiln', loadoutFor(state)));
  assert.equal(state.stars.kiln, 1);
  state = storyDoor(embark(state, 'kiln', loadoutFor(state, { activeKeepsake: null })), 'last-manual');
  assert.ok(!leg(state).combatItems.includes(CLASP));
  const traded = choose(state, 'clasp-blueprint');
  assert.ok(!traded.base.keepsakes.includes(CLASP));
  assert.ok(traded.base.vaultRelics.includes(BLUEPRINT));
  assert.deepEqual(quoteReturn(traded).autoVaultedStoryRares, [BLUEPRINT]);
  const camp = recall(traded);
  assert.ok(camp.base.vaultRelics.includes(BLUEPRINT));
  denied(camp, 'salvage-relic', BLUEPRINT);
});

test('both heroes: legal BOX and RING 30-year routes, atomic handbacks, keepsakes and peaceful settlement', () => {
  for (const hero of heroes) {
    const district = bothKeepsakesAtDistrict(hero);
    const originalJam = district.base.linkedJamId;
    const decoded = districtHandback(injury(district, 34), BOX);
    assert.equal(decoded.base.linkedJamId, null);
    assert.ok(!decoded.base.keepsakes.includes(BOX));
    assert.ok(!leg(decoded).deck.some(c => c.id === originalJam));
    assert.ok(decoded.base.keepsakes.includes(RING));
    assert.equal(decoded.base.vaultRelics.filter(id => LAB_RARES.includes(id)).length, 2);
    assert.ok(hasHamletKilnSenateSeat(decoded) && decoded.base.keepsakes.includes(CIPHER_STRIP));
    assert.equal(hamletDistrictSlots(decoded).filter(slot => slot.used).length, 1);
    denied(decoded, 'decode', 'old-researcher');
    assert.equal(quoteReturn(decoded).reason, 'peaceful-return');
    const recalled = act(decoded, 'next-floor', 'marsh');
    assert.equal(recalled.base.hp, 34);
    assert.equal(recalled.lastReturn.reason, 'peaceful-return');
    assert.deepEqual(recalled.lastReturn.lostIds, []);
    assert.deepEqual(recalled.lastReturn.consumedIds, [BOX, originalJam]);
    const handedBack = districtHandback(recalled, RING);
    assert.equal(leg(handedBack).lockedLoadout.activeKeepsake, null);
    assert.ok(!handedBack.base.keepsakes.includes(RING));
    assert.ok(RING_RARES.every(id => handedBack.base.vaultRelics.includes(id)));
    const camp = recall(handedBack);
    assert.deepEqual(camp.lastReturn.consumedIds, [RING]);
    const fresh = embark(camp, 'marsh');
    assert.equal(leg(fresh).hp, camp.base.hp);
    console.log(`witness ${hero}: seed 5, BOX → Central Lab and RING → Ironback's Junk Shop, 0 commissions`);
  }
});

test('0★/6★ peaceful Marsh and 6★ peaceful Kiln service are once-only, never free heal triggers', () => {
  // Border fixtures: star progression itself is exercised by real endpoint routes above.
  for (const [world, star] of [['marsh', 0], ['marsh', 6], ['kiln', 6]]) {
    const initial = injury(start(), 34);
    const state = { ...initial, stars: { ...initial.stars, [world]: star }, chronicleLedger: { ...initial.chronicleLedger,
      cleared: { kiln: true, marsh: true } } };
    const site = embark(state, world, { principal: 20 });
    assert.equal(leg(site).hp, 34);
    assert.equal(quoteReturn(site).reason, 'peaceful-return');
    const target = world === 'kiln' ? 'keeper' : star === 0 ? 'reedkeeper' : 'lapidary';
    denied(site, 'attack', target);
    const healed = act(site, 'heal', target);
    assert.equal(leg(healed).hp, 46);
    const camp = recall(healed);
    assert.equal(camp.base.hp, 46);
    assert.equal(camp.base.treasury, 84);
    denied(embark(camp, world), 'heal', target);
  }
});

test('200 seeds per hero through the real dispatcher: banked gold, upgrades, retreats, recovery and no-grind progression', () => {
  const table = [];
  for (const hero of heroes) {
    const outcomes = { normal: [], elite: [], Deliver: [] };
    const depths = [];
    const runsToUpgrade = [];
    const recovery = [];
    const defeatStress = [];
    let f22 = 0;
    let duels = 0;
    let cleanDuels = 0;
    let witnessed;
    for (let seed = 0; seed < 200; seed++) {
      const profile = seed % 5;
      const route = profile === 1 ? 'elite' : profile === 2 ? 'Deliver' : 'normal';
      const options = { elite: route === 'elite', deliver: route === 'Deliver' };
      let state = start(seed, hero);
      const baseline = state.base.treasury;
      let runs = 0;
      let netBanked = 0;
      if (profile === 3) {
        const depth = 2 + Math.floor(seed / 5) % 3;
        const checkpoint = until(embark(state, 'kiln', loadoutFor(state)), s =>
          !s.activeLeg || (at(s, 'reward') && leg(s).scheduledWinsThisLeg === depth), { shop: false });
        if (checkpoint.activeLeg) {
          const q = quoteReturn(checkpoint);
          state = recall(checkpoint, { keptIds: q.eligibleSpoils.slice(0, q.keepCap).map(spoil => spoil.id) });
          depths.push(state.lastReturn.d);
        } else state = checkpoint;
        runs++;
        netBanked += state.base.treasury - baseline;
        if (state.base.treasury >= 60 && state.base.treasury > baseline) {
          state = act(state, 'upgrade-track', 'instruction');
          runsToUpgrade.push(runs);
        }
      }
      if (!state.chronicleLedger.cleared.kiln) {
        const before = state.base.treasury;
        state = toCamp(embark(state, 'kiln', loadoutFor(state)), options);
        runs++;
        netBanked += state.base.treasury - before;
      }
      if (state.lastReturn.reason === 'defeat') {
        assert.equal(state.base.hp, Math.ceil(state.base.maxHP * .4));
        const recovered = toCamp(embark(state, 'kiln', loadoutFor(state)), options);
        recovery.push(Number(recovered.chronicleLedger.cleared.kiln));
        netBanked += recovered.base.treasury - state.base.treasury;
        state = recovered;
        runs++;
      }
      outcomes[route].push(netBanked);
      if (profile === 4) {
        // Separate stress arm: take a real Row-1 defeat and try once, without
        // aid or commissions, from the exact first-aid boundary.
        const loss = toCamp(select(kiln(seed, hero)), {}, s => at(s, 'fight') ? end : null);
        assert.equal(loss.lastReturn.reason, 'defeat');
        assert.equal(loss.base.hp, Math.ceil(loss.base.maxHP * .4));
        const recovered = toCamp(embark(loss, 'kiln', loadoutFor(loss)));
        defeatStress.push(Number(recovered.chronicleLedger.cleared.kiln));
      }
      if (state.base.tracks.instruction === 0 && state.base.treasury >= 60 && state.base.treasury > baseline) {
        state = act(state, 'upgrade-track', 'instruction');
        runsToUpgrade.push(runs);
      }
      assert.equal(state.nextCommissionNo, 1);
      assert.equal(state.openCommission, null);
      if (hamletDestinations(state).includes('marsh')) {
        // Commit actual F22 admission, not just an unlock flag.
        const entry = select(embark(state, 'marsh', loadoutFor(state)));
        assert.equal(leg(entry).packId, 'f22-3');
        f22++;
        if (state.lastReturn.reason === 'duel-win') {
          duels++;
          if (runs === 1) { cleanDuels++; witnessed ??= seed; }
        }
      }
    }
    assert.ok(f22 > 100 && cleanDuels > 100, `no-grind gate failed: ${hero}, admitted=${f22}, first-leg duels=${cleanDuels}`);
    const zero = restartAtZero(hero);
    const mean = list => list.length ? (list.reduce((sum, n) => sum + n, 0) / list.length).toFixed(2) : '—';
    table.push({ hero, 'F22 / 200': f22, 'duels / first-leg': `${duels} / ${cleanDuels}`,
      'runs to upgrade (n)': `${mean(runsToUpgrade)} (${runsToUpgrade.length})`,
      ...Object.fromEntries(Object.entries(outcomes).map(([route, gold]) => [`net G ${route} (n)`, `${mean(gold)} (${gold.length})`])),
      'retreat depth (n)': `${mean(depths)} (${depths.length})`, 'policy defeats recovered': `${recovery.reduce((a, b) => a + b, 0)}/${recovery.length}`,
      'scripted defeat recovery': `${defeatStress.reduce((a, b) => a + b, 0)}/${defeatStress.length}`, 'zero-G defeat HP → clear G': `${zero.defeated.base.hp} → ${zero.cleared.base.treasury}` });
    console.log(`witness ${hero}: seed ${witnessed} F21 Duel → F22 with 0 commissions; seed 0 0G defeat → F21 Duel clear`);
  }
  console.table(table);
});

test('anti-farm: 100 real Row-1 wins and 100 locked re-entry attempts per building level', () => {
  for (const n of [0, 3]) {
    let netGold = 0;
    let netCargo = 0;
    let replays = 0;
    for (let i = 0; i < 100; i++) {
      // Independent campaigns supply genuinely unwon Row 1 nodes. Once
      // recalled, each of those same commissions refuses all Row 1 replays.
      const camp = level(start(i, heroes[i % 2]), n);
      const initial = echo(camp);
      const win = to(initial, 'reward', 1);
      assert.equal(leg(win).scheduledWinsThisLeg, 1);
      assert.ok(leg(win).earnedLeft > 0);
      const returned = recall(win, { finalDraftCardId: hamletDraft(win)[0] });
      const resumed = echo(returned);
      assert.equal(hamletReachable(resumed)[0].r, 2);
      denied(resumed, 'select-node', commissionNodeId(1, 'f21-3', 1, 0));
      replays++;
      const closed = recall(resumed);
      netGold += closed.base.treasury - camp.base.treasury;
      netCargo += inventory(closed.base) - inventory(camp.base);
    }
    assert.deepEqual([netGold, netCargo, replays], [0, 0, 100]);
    console.log(`Lv${n}: 100 Row-1 wins → Recall; 100 blocked replays; ${netGold}G, ${netCargo} salvageable items net`);
  }
});
