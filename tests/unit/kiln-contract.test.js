import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKiln, dispatchKiln, kilnCardDefinitions, resolveVerb, roomTargets } from '../../src/engine/kiln-contract.js';
import { deserializeKiln, serializeKiln } from '../../src/engine/kiln-serialize.js';
import { createRng } from '../../src/engine/rng.js';
import { deepFreeze } from '../../src/engine/types.js';
import { getHeroClass } from '../../src/worlds/heroes.js';
import { CARGO, COLOSSUS, ENTITIES, KEEPER, KILN_RELICS, LOCKER, RELIEF_GUARD, ROBBERY, SLAG } from '../../src/worlds/kiln-contract-data.js';
import { kilnModel, kilnMarkup } from '../../src/ui/kiln-view.js';
import { kilnTranslator } from '../../src/ui/kiln-copy.js';
import { inspectorEntry, queryInspector } from '../../src/ui/viewmodel.js';
import { KILN_SAVE_KEY, kilnCodec } from '../../src/ui/kiln-storage.js';
import { openKeyedCoordinatedSlot } from '../../src/ui/storage.js';
import { legacyKilnExchange, legacyKilnSnapshot, nextStarterAction } from '../fixtures/kiln.js';

const issue = (state, action) => dispatchKiln(state, { revision: state.revision, contractId: state.contractId, ...action });
const verb = (state, id, target, selection) => resolveVerb(state, id, target, selection).command;
const rob = state => dispatchKiln(state, verb(state, 'rob', 'merchant'));
const buy = state => dispatchKiln(state, verb(state, 'trade', 'merchant', CARGO.id));
const roundTrip = state => deserializeKiln(serializeKiln(state));
const createTrial = options => createKiln({ contractId: 'trial', ...options, routeRevision: 1 });

function win(state) {
  for (let i = 0; state.phase === 'combat' && i < 100; i++) {
    const action = nextStarterAction(state);
    assert.deepEqual(issue(roundTrip(state), action), issue(state, action));
    state = issue(state, action);
  }
  assert.equal(state.phase, 'reward');
  return roundTrip(state);
}

for (const heroId of ['warrior', 'rogue']) {
  test(`Kiln ${heroId} starts at Refuge Landing with only the normal starter kit and untouched RNG`, () => {
    const hero = getHeroClass(heroId);
    for (const seed of [73, '73']) {
      const state = createKiln({ heroId, seed });
      assert.deepEqual(roundTrip(state), state);
      assert.deepEqual(state.deck, hero.starterDeck);
      assert.deepEqual(state.player, { hp: hero.maxHp, maxHp: hero.maxHp, gold: 99 });
      assert.deepEqual(state.relics, []);
      assert.deepEqual(state.rng, createRng(seed).serialize());
      assert.deepEqual([state.visit, state.location, state.phase, state.side, state.forgeOutlaw, state.colossus],
        [1, 'refuge-landing', 'landing', 'visitor', false, 'active']);
      assert.equal(state.routeRevision, 2);
    }
    assert.notDeepEqual(createKiln({ seed: 73 }).rng, createKiln({ seed: '73' }).rng);
  });

  test(`Kiln ${heroId} robbery records aggression before the fight, survives reloads, and grants exact loot once`, () => {
    const state = createTrial({ heroId, seed: '73' });
    const fighting = roundTrip(rob(state));
    assert.deepEqual([fighting.phase, fighting.forgeOutlaw, fighting.cargo.status, fighting.player.gold], ['combat', true, 'stock', 99]);
    assert.deepEqual(fighting.combat.enemies.map(e => e.hp), [24, 28]);
    assert.deepEqual(ROBBERY.enemies.map(e => e.intents.map(i => [i.type, i.effects[0].amount])),
      [[['block', 5], ['attack', 6]], [['attack', 7], ['block', 4]]]);
    const reward = win(fighting);
    assert.deepEqual(reward.pendingReward, { origin: ROBBERY.id, cargoId: CARGO.id, gold: 12 });
    assert.equal(reward.player.gold, 99);
    const claimed = roundTrip(issue(reward, { type: 'CLAIM_REWARD', gold: 111, allegiance: 'kiln' }));
    assert.equal(claimed.player.gold, 111);
    assert.deepEqual(claimed.relics, []);
    assert.equal(claimed.side, 'visitor');
    assert.equal(claimed.pendingReward, null);
    assert.deepEqual(claimed.cargo, { status: 'carried' });
    assertCargoOnly(reward, claimed);
    assert.equal(kilnModel(reward, 'en').items.length, 0);
    assert.equal(kilnModel(claimed, 'en').items.length, 1);
    assert.equal(resolveVerb(claimed, 'trade', 'merchant').reasonKey, 'withdrawn');
    assert.equal(claimed.entities['hearth-guard'], 'withdrawn');
    assert.equal(resolveVerb(claimed, 'commission', 'runesmith').reasonKey, 'outlawRefusal');
    assert.throws(() => issue(claimed, { type: 'CLAIM_REWARD' }));
    const left = roundTrip(issue(claimed, { type: 'LEAVE' }));
    assert.deepEqual(left.receipt, { contractId: 'trial', heroId, visits: 1, outcome: 'trial-ended', worldOutcome: 'occupied',
      forgeOutlaw: true, cargoDisposition: 'carried', finalGold: 111, battles: 1 });
    assert.throws(() => issue(left, { type: 'LEAVE' }));
  });
}

test('Kiln forecasts and Back are pure; dispatch revalidates pair, selection, price, and revision', () => {
  const state = deepFreeze(createTrial());
  const before = serializeKiln(state);
  assert.equal(resolveVerb(state, 'rob', 'runesmith').reasonKey, 'wrongTarget');
  assert.equal(resolveVerb(state, 'trade', 'merchant').command, null);
  const order = resolveVerb(state, 'commission', 'runesmith', 'card-1');
  assert.equal(order.requiresConfirm, true);
  assert.equal(order.params.cost, 20);
  assert.equal(serializeKiln(state), before, 'preview and cancel do not spend gold or change RNG');
  const smithed = roundTrip(dispatchKiln(state, { ...order.command, cost: 0 }));
  assert.equal(smithed.player.gold, 79);
  assert.equal(smithed.deck[0].upgraded, true);
  assert.equal(resolveVerb(smithed, 'commission', 'runesmith', 'card-2').reasonKey, 'commissionUsed');
  assert.throws(() => dispatchKiln(smithed, order.command), /stale revision/);
  assert.throws(() => dispatchKiln(createTrial({ contractId: 'new' }), order.command), /stale revision/);
  assert.throws(() => dispatchKiln(state, { ...order.command, entityId: 'merchant' }), /wrongTarget/);
  const purchase = roundTrip(buy(state));
  assert.equal(purchase.player.gold, 69);
  assert.equal(resolveVerb(purchase, 'rob', 'merchant').reasonKey, 'coreSold');
  assertCargoOnly(state, purchase);
  assert.equal(resolveVerb(purchase, 'commission', 'runesmith', CARGO.id).reasonKey, 'invalidSelection');
  assert.throws(() => issue(purchase, { type: 'REMOVE', cardInstanceId: CARGO.id }));
  assert.throws(() => dispatchKiln(purchase, verb(state, 'rob', 'merchant')), /stale revision/);
  assert.equal(roundTrip(issue(purchase, { type: 'LEAVE' })).cargo.status, 'carried');
});

const combatPiles = ['hand', 'drawPile', 'discardPile', 'exhaustPile', 'powers'];
function assertCargoOnly(before, after) {
  for (const key of ['deck', 'nextCardId', 'rng', 'combat', 'legacyCoreSlot']) {
    assert.deepEqual(after[key], before[key], `${key} unchanged by ${before.cargo.status} → ${after.cargo.status}`);
  }
}

test('kiln/2 rejects core instances, catalog definitions, custody IDs and invalid legacy slots', () => {
  const stock = createKiln();
  const r = route();
  r.use('landingPass');
  const carried = r.use('trade', 'merchant', CARGO.id);
  r.use('leave');
  const fighting = r.use('gateFight', KEEPER);
  assert.deepEqual([stock.schema, carried.legacyCoreSlot, fighting.combat.hand.length], ['kiln/2', null, 5]);
  const core = { id: `card-${fighting.nextCardId}`, cardId: CARGO.id, upgraded: false };
  const legacyCore = JSON.parse(legacyKilnSnapshot('combat-hand')).combat.cards.at(-1);
  assert.equal(legacyCore.id, CARGO.id);
  const variants = [
    { ...stock, legacyCoreSlot: stock.nextCardId, nextCardId: stock.nextCardId + 1 },
    { ...carried, cargo: { status: 'carried', instanceId: core.id } },
    { ...carried, deck: [...carried.deck, core], nextCardId: carried.nextCardId + 1 },
    { ...fighting, combat: { ...fighting.combat, cards: [...fighting.combat.cards, legacyCore] } },
    ...combatPiles.map(pile => ({ ...fighting, combat: { ...fighting.combat, [pile]: [...fighting.combat[pile], core] } })),
    ...[undefined, -1, 0, 1, 1.5, String(carried.nextCardId), carried.nextCardId, carried.nextCardId + 1]
      .map(legacyCoreSlot => ({ ...carried, legacyCoreSlot })),
  ];
  for (const bad of variants) {
    assert.throws(() => serializeKiln(bad), /kiln snapshot/);
    assert.throws(() => deserializeKiln(JSON.stringify(bad)), /kiln snapshot/);
  }
});

test('Kiln strict codec rejects impossible route, deck, combat and receipt data; defeat is terminal', () => {
  const initial = createTrial();
  const fighting = rob(initial);
  const purchased = buy(initial);
  let lost = fighting;
  while (lost.phase === 'combat') lost = roundTrip(issue(lost, { type: 'END_TURN' }));
  assert.equal(lost.receipt.outcome, 'defeat');
  assert.equal(lost.player.gold, 99);
  assert.equal(lost.player.hp, 0);
  const variants = [
    { ...initial, routeRevision: 2 }, { ...initial, seed: [] }, { ...initial, rng: { state: -1 } },
    { ...initial, visit: 2 }, { ...initial, blessing: null }, { ...initial, side: 'kiln' },
    { ...initial, player: { ...initial.player, gold: 100 } }, { ...initial, cargo: { status: 'sold' } },
    { ...purchased, cargo: { status: 'carried', instanceId: 'card-1' } },
    { ...purchased, deck: [...purchased.deck.slice(0, -1), { ...purchased.deck.at(-1), upgraded: true }] },
    { ...fighting, forgeOutlaw: false }, { ...fighting, pendingReward: {} },
    { ...fighting, combat: { ...fighting.combat, hand: [fighting.combat.hand[0], ...fighting.combat.hand.slice(0, -1)] } },
    { ...fighting, combat: { ...fighting.combat, enemies: [{ ...fighting.combat.enemies[0], hp: 25 }, fighting.combat.enemies[1]] } },
    { ...lost, receipt: { ...lost.receipt, finalGold: 101 } }, { ...lost, location: 'forge-exchange' },
  ];
  for (const bad of variants) assert.throws(() => deserializeKiln(JSON.stringify(bad)), /kiln|RNG/);
});

test('Kiln coordinator uses a keyed codec; losers halt, aborted writes reconcile without replay, no fallback writes', async () => {
  const state = createTrial();
  let raw = null, meta, writes = 0, abort = false;
  const storage = {
    getItem(key) { assert.equal(key, KILN_SAVE_KEY); return raw; },
    setItem(key, next) { assert.equal(key, KILN_SAVE_KEY); raw = next; writes++; },
  };
  const exclusive = async operate => {
    let staged = meta;
    const result = operate(meta, value => { staged = value; });
    if (abort) throw Error('aborted after setItem');
    meta = staged;
    return result;
  };
  const open = (turn = exclusive) => openKeyedCoordinatedSlot(storage, turn, KILN_SAVE_KEY, kilnCodec);
  assert.equal(kilnCodec.decode('{"snapshot":"classic"}').run.recovery, true);
  const a = await open(), b = await open();
  assert.equal(await a.commit(state), 'saved');
  assert.equal(await b.commit(state), 'stale');
  abort = true;
  const fighting = rob(state);
  assert.equal(await a.commit(fighting), 'stale');
  assert.equal(writes, 2);
  abort = false;
  const generation = meta.generation;
  const recovered = await open();
  assert.deepEqual(recovered.run.state, fighting);
  assert.equal(meta.generation, generation + 1);
  assert.equal(writes, 2);
  const unavailable = await open(async () => { throw Error('no IndexedDB'); });
  assert.equal(unavailable.unavailable, true);
  assert.equal(await unavailable.commit(state, undefined, undefined, { replace: true }), 'failed');
  assert.equal(writes, 2);
});

function route(options = {}) {
  const initial = createKiln({ seed: '73', ...options });
  let state = initial;
  const journal = [];
  const act = action => {
    const command = { contractId: state.contractId, revision: state.revision, ...action };
    const next = issue(state, command);
    if (state.cargo.status !== next.cargo.status) assertCargoOnly(state, next);
    assert.equal(next.legacyCoreSlot, null);
    assert.ok(next.deck.every(card => card.cardId !== CARGO.id));
    if (next.combat) {
      assert.ok(next.combat.cards.every(def => def.id !== CARGO.id));
      assert.ok(combatPiles.flatMap(pile => next.combat[pile]).every(card => card.cardId !== CARGO.id));
    }
    assert.deepEqual(roundTrip(next), next);
    state = roundTrip(next);
    journal.push([command, serializeKiln(next)]);
    return state;
  };
  const use = (id, target = null, selection) => {
    const result = resolveVerb(state, id, target, selection);
    assert.ok(result.command, `${id}: ${result.reasonKey}`);
    return act(result.command);
  };
  const fight = (id, target) => {
    use(id, target);
    for (let i = 0; state.combat && i < 200; i++) act(nextStarterAction(state));
    assert.equal(state.combat, null);
    assert.notEqual(state.receipt?.outcome, 'defeat', id);
    return state;
  };
  const replay = () => {
    let fresh = createKiln(initial);
    for (const [command, bytes] of journal) {
      fresh = dispatchKiln(fresh, command);
      assert.equal(serializeKiln(fresh), bytes);
      fresh = deserializeKiln(bytes);
    }
    assert.deepEqual(fresh, state);
  };
  return { get state() { return state; }, act, use, fight, replay };
}
const reissue = (state, verbId, entityId = null, selection) => issue(state, { type: 'VERB', verbId, entityId, selection });
const claim = (run, selection) => run.act({ type: 'CLAIM_REWARD', selection });

function assertReturnCarriesTraveler(run) {
  const before = run.state;
  const after = run.use('returnKiln');
  assert.deepEqual(after, { ...before, revision: before.revision + 1, visit: 2, location: 'forge-exchange', phase: 'exchange' });
}

test('K2 hauler: sell one cleared core for 117g, keep the boss active, file one successful receipt', () => {
  const r = route({ heroId: 'rogue' });
  r.use('landingPass');
  r.use('trade', 'merchant', CARGO.id);
  r.use('leave');
  r.use('pay', KEEPER);
  r.use('extract');
  assert.throws(() => reissue(r.state, 'returnKiln'), /settleBeforeDeparture/);
  assert.throws(() => reissue(r.state, 'rest'), /fullHealth/);
  const unloaded = r.use('unload');
  assert.equal(unloaded.player.gold, 117);
  assert.throws(() => reissue(r.state, 'unload'), /noCargoToSettle/);
  assertReturnCarriesTraveler(r);
  assert.equal(resolveVerb(r.state, 'trade', 'merchant').reasonKey, 'noShipment');
  assert.equal(resolveVerb(r.state, 'rob', 'merchant').reasonKey, 'noShipment');
  assert.equal(resolveVerb(r.state, 'commission', 'runesmith').allowed, true);
  r.use('leave');
  assert.equal(r.state.valveKeeper, 'present');
  assert.throws(() => reissue(r.state, 'pay', KEEPER), /gateAlreadyOpen/);
  assert.throws(() => reissue(r.state, 'gateFight', KEEPER), /gateAlreadyOpen/);
  const done = r.use('gateExit');
  assert.equal(done.colossus, 'active');
  assert.deepEqual(done.receipt, { contractId: 'contract', heroId: 'rogue', visits: 2, outcome: 'success',
    worldOutcome: 'occupied', forgeOutlaw: false, cargoDisposition: 'sold', finalGold: 117, battles: 0 });
  assert.throws(() => reissue(done, 'gateExit'), /wrongScene/);
  assert.throws(() => reissue(done, 'returnKiln'), /wrongScene/);
  assert.throws(() => issue(done, { type: 'CLAIM_REWARD' }), /no pending reward/);
  r.replay();
});

test('K2 collaborator: confirm exact 50g + core, return with 7g, claim one real supply from the living Keeper', () => {
  const r = route();
  r.use('landingPass');
  r.use('trade', 'merchant', CARGO.id);
  r.use('leave');
  r.use('pay', KEEPER);
  const before = deepFreeze(r.state);
  const pledge = resolveVerb(before, 'pledge', 'piston-colossus');
  assert.equal(pledge.requiresConfirm, true);
  assert.deepEqual(pledge.params, { cost: 50 });
  assert.equal(pledge.forecastKey, 'pledgeForecast');
  assert.throws(() => dispatchKiln(before, { ...pledge.command, entityId: KEEPER }), /wrongTarget/);
  assert.equal(before.side, 'visitor');
  const pledged = r.act({ ...pledge.command, cost: 0 });
  assert.equal(pledged.player.gold, 7);
  assert.equal(pledged.side, 'kiln');
  assert.equal(pledged.cargo.status, 'surrendered');
  assert.equal(pledged.battles, 0);
  assert.deepEqual(pledged.relics, []);
  assert.throws(() => dispatchKiln(pledged, pledge.command), /stale revision/);
  assert.throws(() => reissue(pledged, 'rest'), /notEnoughGold/);
  assertReturnCarriesTraveler(r);
  assert.equal(resolveVerb(r.state, 'commission', 'runesmith').reasonKey, 'doorsBarred');
  r.use('leave');
  assert.equal(r.state.valveKeeper, 'present');
  assert.throws(() => reissue(r.state, 'brass-brace', LOCKER), /wrongTarget/);
  r.use('brass-brace', KEEPER);
  assert.equal(r.state.supplyClaimed, true);
  assert.deepEqual(r.state.deck.map(c => c.cardId), [...pledged.deck.map(c => c.cardId), 'brass-brace']);
  assert.throws(() => reissue(r.state, 'forge-tonic', KEEPER), /supplyUsed/);
  assert.equal(r.use('gateExit').receipt.worldOutcome, 'pledged');
  assert.equal(r.state.player.gold, 7);
  r.replay();
});

test('K2 honest liberator: real patrol draft and Colossus rare draft, one relic, separate paid and free upgrades', () => {
  const r = route();
  const patrol = r.fight('landingFight', 'slag-runner');
  assert.equal(patrol.player.gold, 99);
  assert.deepEqual(patrol.relics, []);
  assert.deepEqual(patrol.pendingReward, { origin: SLAG.id, offers: ['grit', 'opening', 'hold-fast'] });
  assert.throws(() => issue(patrol, { type: 'CLAIM_REWARD', selection: 'strike' }), /not a draft offer/);
  claim(r, 'grit');
  r.use('commission', 'runesmith', 'card-1');
  r.use('leave');
  r.use('pay', KEEPER);
  const gold = r.state.player.gold;
  const won = r.fight('slay', 'piston-colossus');
  assert.equal(won.player.gold, gold);
  assert.deepEqual(won.relics, ['safety-valve']);
  assert.equal(won.colossus, 'destroyed');
  assert.equal(won.side, 'forgehold');
  assert.equal(won.pendingReward.origin, COLOSSUS.id);
  assert.equal(won.pendingReward.offers.length, 3);
  assert.ok(won.pendingReward.offers.every(id => kilnCardDefinitions(won).find(def => def.id === id).rarity === 'rare'));
  const picked = won.pendingReward.offers[0];
  const interlude = claim(r, picked);
  assert.deepEqual(interlude.relics, won.relics);
  assert.equal(interlude.deck.at(-1).cardId, picked);
  assert.throws(() => issue(interlude, { type: 'CLAIM_REWARD', selection: picked }), /no pending reward/);
  const rested = r.use('rest');
  assert.equal(rested.player.hp, Math.min(interlude.player.hp + 12, interlude.player.maxHp));
  assert.equal(rested.player.gold, gold - 15);
  assert.throws(() => reissue(rested, 'rest'), /restUsed/);
  assertReturnCarriesTraveler(r);
  const free = r.use('freeUpgrade', 'runesmith', rested.deck.at(-1).id);
  assert.equal(free.player.gold, rested.player.gold);
  assert.equal(free.commissionUsed && free.freeUpgradeUsed, true);
  assert.equal(free.deck.filter(c => c.upgraded).length, 2);
  assert.equal(free.deck.at(-1).upgraded, true);
  assert.throws(() => reissue(free, 'freeUpgrade', 'runesmith', 'card-2'), /freeUpgradeUsed/);
  assert.equal(resolveVerb(free, 'trade', 'merchant', CARGO.id).reasonKey, 'noShipment', 'untouched core is not offered on Visit 2');
  const view = kilnModel(free, 'zh');
  const relic = view.items.find(v => v.category === 'relic');
  assert.equal(relic.definitionId, 'safety-valve');
  assert.equal(relic.name, '安全阀');
  assert.equal(relic.hooks[0].id, 'onTurnStart');
  assert.ok(view.inspectorZones[0].stacks.some(v => v.definitionId === picked && v.upgraded));
  r.use('leave');
  assert.throws(() => reissue(r.state, 'slay', 'piston-colossus'), /wrongScene/);
  assert.equal(r.use('gateExit').receipt.worldOutcome, 'liberated');
  r.replay();
});

test('K2 robber→liberator: outlaw persists after the boss and defeats a distinct relief guard for no repeat loot', () => {
  const r = route();
  r.fight('landingFight', 'slag-runner');
  claim(r, null);
  r.fight('rob', 'merchant');
  claim(r);
  r.use('leave');
  r.use('pay', KEEPER);
  r.fight('slay', 'piston-colossus');
  claim(r, null);
  r.use('unload');
  r.use('rest');
  assertReturnCarriesTraveler(r);
  assert.equal(r.state.forgeOutlaw, true);
  assert.equal(r.state.colossus, 'destroyed');
  assert.throws(() => reissue(r.state, 'freeUpgrade', 'runesmith', 'card-1'), /outlawRefusal/);
  assert.throws(() => reissue(r.state, 'leave'), /faceReliefGuard/);
  assert.throws(() => reissue(r.state, 'reliefFight', 'hearth-guard'), /wrongTarget/);
  const before = r.state;
  const withdrawn = reissue(before, 'withdraw');
  assert.equal(withdrawn.phase, 'gate');
  assert.equal(withdrawn.battles, before.battles);
  const combat = r.use('reliefFight', RELIEF_GUARD).combat;
  assert.deepEqual(combat.enemies.map(e => [e.definition.id, e.hp]), [[RELIEF_GUARD, 28]]);
  assert.deepEqual(combat.modifiers, KILN_RELICS.filter(def => before.relics.includes(def.id)));
  assert.equal(combat.player.block, 2, 'Safety Valve applies on turn start');
  while (r.state.combat) r.act(nextStarterAction(r.state));
  assert.equal(r.state.phase, 'exchange');
  assert.deepEqual([r.state.player.gold, r.state.cargo, r.state.deck, r.state.relics, r.state.pendingReward],
    [before.player.gold, before.cargo, before.deck, before.relics, null]);
  assert.equal(r.state.entities[RELIEF_GUARD], 'defeated');
  assert.equal(r.state.entities['hearth-guard'], 'withdrawn');
  assert.throws(() => reissue(r.state, 'reliefFight', RELIEF_GUARD), /noReliefGuard/);
  assert.throws(() => reissue(r.state, 'freeUpgrade', 'runesmith', 'card-1'), /outlawRefusal/);
  r.use('leave');
  assert.equal(r.use('gateExit').receipt.forgeOutlaw, true);
  assert.equal(r.state.receipt.worldOutcome, 'liberated');
  r.replay();
});

test('K2 retreat never strands a traveler or pays for an uncleared core; Visit 2 offers a clean exit', () => {
  const r = route();
  r.use('landingPass');
  r.use('trade', 'merchant', CARGO.id);
  const gate = r.use('leave');
  // The empty purse is a resolver boundary check, not a reachable money ledger.
  const emptyGate = { ...gate, player: { ...gate.player, gold: 0 } };
  assert.throws(() => reissue(emptyGate, 'pay', KEEPER), /notEnoughGold/);
  assert.equal(reissue(emptyGate, 'retreat').phase, 'interlude');
  r.use('retreat');
  assert.equal(r.state.gatePassed, false);
  assert.equal(r.state.cargo.status, 'forfeited');
  assert.equal(r.state.player.gold, 69);
  assert.throws(() => reissue(r.state, 'unload'), /noCargoToSettle/);
  r.use('returnKiln');
  r.use('commission', 'runesmith', 'card-2');
  r.use('leave');
  assert.equal(resolveVerb(r.state, 'pay', KEEPER).allowed, true);
  assert.equal(resolveVerb(r.state, 'gateFight', KEEPER).allowed, true);
  assert.equal(roundTrip(reissue(r.state, 'pay', KEEPER)).receipt.finalGold, 37);
  const won = dispatchKiln(r.state, resolveVerb(r.state, 'gateFight', KEEPER).command);
  assert.equal(won.combat.enemies[0].hp, 33);
  const done = r.use('gateExit');
  assert.deepEqual([done.receipt.outcome, done.receipt.cargoDisposition, done.receipt.finalGold], ['success', 'forfeited', 49]);
  r.replay();
});

test('K2 defeated Keeper cannot offer supplies; the keyed locker recognizes the Kiln seal', () => {
  const r = route({ heroId: 'rogue' });
  r.use('landingPass');
  r.use('trade', 'merchant', CARGO.id);
  r.use('leave');
  const cleared = r.fight('gateFight', KEEPER);
  assert.deepEqual([cleared.phase, cleared.player.gold, cleared.gatePassed, cleared.valveKeeper, cleared.pendingReward],
    ['foundry', 69, true, 'defeated', null]);
  r.use('pledge', 'piston-colossus');
  r.use('returnKiln');
  r.use('leave');
  assert.deepEqual(kilnModel(r.state, 'en').targets, [LOCKER, 'pressure-gauge']);
  assert.throws(() => reissue(r.state, 'forge-tonic', KEEPER), /wrongTarget/);
  const supply = r.use('forge-tonic', LOCKER);
  assert.equal(supply.deck.at(-1).cardId, 'forge-tonic');
  assert.throws(() => reissue(supply, 'brass-brace', LOCKER), /supplyUsed/);
  assert.equal(r.use('gateExit').receipt.finalGold, 19);
  r.replay();
});

test('K2 rejects a short purse at Pledge and supports explicitly forfeiting passed cargo', () => {
  const r = route();
  r.use('landingPass');
  r.use('trade', 'merchant', CARGO.id);
  r.use('commission', 'runesmith', 'card-1');
  r.use('leave');
  r.use('pay', KEEPER);
  assert.equal(r.state.player.gold, 37);
  assert.throws(() => reissue(r.state, 'pledge', 'piston-colossus'), /notEnoughGold/);
  r.use('extract');
  assert.equal(resolveVerb(r.state, 'forfeit', null).requiresConfirm, true);
  r.use('forfeit');
  assert.equal(r.state.cargo.status, 'forfeited');
  assert.throws(() => reissue(r.state, 'unload'), /noCargoToSettle/);
  r.use('returnKiln');
  r.use('leave');
  assert.equal(r.use('gateExit').receipt.finalGold, 37);
});

test('K2 pledged outlaw sees barred doors first but never loses outlaw status', () => {
  const r = route({ heroId: 'rogue' });
  r.use('landingPass');
  r.fight('rob', 'merchant');
  claim(r);
  r.use('leave');
  r.use('pay', KEEPER);
  r.use('pledge', 'piston-colossus');
  r.use('returnKiln');
  assert.equal(r.state.forgeOutlaw, true);
  assert.deepEqual(kilnModel(r.state, 'en').targets, ['ancestor-hearth']);
  assert.throws(() => reissue(r.state, 'reliefFight', RELIEF_GUARD), /noReliefGuard/);
  r.use('leave');
  assert.equal(r.use('gateExit').receipt.forgeOutlaw, true);
});

// Each checkpoint names its visible targets in order, the verb they accept,
// and the expected passage. A withdrawn (but visible) portrait has no passage.
function auditDiscovery(state, entries) {
  const before = serializeKiln(state);
  const { revision, rng } = structuredClone(state);
  deepFreeze(state);
  const targets = entries.map(([id]) => id);
  assert.deepEqual(roomTargets(state), targets);
  const model = kilnModel(state, 'en', 'discovery');
  assert.deepEqual(model.targets, targets);
  for (const id of ['talk', 'observe']) {
    if (targets.length) assert.deepEqual(model.cards.find(card => card.id === id).legalTargets,
      entries.filter(([, read]) => read === id).map(([entity]) => entity));
    for (const entity of [...Object.keys(ENTITIES), 'not-here', null]) {
      const entry = entries.find(([key]) => key === entity);
      const result = resolveVerb(state, id, entity);
      if (entry?.[1] === id) {
        const loreKey = entry[2];
        assert.deepEqual(result, { allowed: true, reasonKey: null, forecastKey: `${id}Forecast`, loreKey,
          params: { cost: 0 }, requiresConfirm: false, command: null });
        assert.match(kilnTranslator('en')(loreKey), /[.!?]$/);
        assert.match(kilnTranslator('zh-CN')(loreKey), /^[^a-z]+[。！？]$/i);
        assert.throws(() => reissue(state, id, entity), /discovery is read-only/);
        for (const selection of [null, false, 'anything']) {
          assert.equal(resolveVerb(state, id, entity, selection).reasonKey, 'invalidSelection');
          assert.throws(() => reissue(state, id, entity, selection), /invalidSelection/);
        }
      } else {
        assert.equal(result.allowed, false);
        assert.equal(result.command, null);
        assert.equal(result.loreKey, undefined);
        assert.equal(result.reasonKey, !targets.length ? 'wrongScene' :
          entry?.[1] ? id === 'talk' ? 'useObserve' : 'useTalk' : id === 'talk' ? 'noAnswer' : 'wrongTarget');
      }
    }
  }
  assert.equal(serializeKiln(state), before);
  assert.equal(state.revision, revision);
  assert.deepEqual(state.rng, rng);
}

const runnerLore = ['slag-runner', 'talk', 'slagRunnerLore'];
const steleLore = ['boundary-stele', 'observe', 'boundarySteleLore'];
const smithLore = key => ['runesmith', 'talk', key];
const openHearthLore = ['ancestor-hearth', 'observe', 'ancestorHearthLore'];
const occupiedGaugeLore = ['pressure-gauge', 'observe', 'pressureGaugeLore'];
const liberatedGaugeLore = ['pressure-gauge', 'observe', 'gaugeLiberatedLore'];
const lockerLore = [LOCKER, 'observe', 'supplyLockerLore'];
const anvilLore = ['crown-anvil', 'observe', 'crownAnvilLore'];

test('K4 discovery: Landing, open Exchange, Gate and Foundry offer distinct targets and react to cargo and visit', () => {
  const r = route();
  assert.deepEqual(Object.fromEntries(Object.entries(ENTITIES).map(([id, { entityKind }]) => [id, entityKind])), {
    merchant: 'character', runesmith: 'character', 'hearth-guard': 'character', [RELIEF_GUARD]: 'character',
    'slag-runner': 'character', [KEEPER]: 'character', 'piston-colossus': 'character', [LOCKER]: 'object',
    'boundary-stele': 'object', 'ancestor-hearth': 'object', 'pressure-gauge': 'object', 'crown-anvil': 'object',
  });
  for (const [key, en, zh] of [
    ['noAnswer', 'No one here answers.', '这里无人应答。'],
    ['useObserve', 'It cannot answer. Use Observe.', '无法与无机物对话，请使用「观察」。'],
    ['useTalk', 'Use Talk, or tap to inspect.', '请使用「对话」，或轻点查看。'],
  ]) assert.deepEqual([kilnTranslator('en')(key), kilnTranslator('zh-CN')(key)], [en, zh]);
  auditDiscovery(r.state, [runnerLore, steleLore]);
  auditDiscovery(r.use('landingFight', 'slag-runner'), []);
  while (r.state.combat) r.act(nextStarterAction(r.state));
  auditDiscovery(r.state, []);
  auditDiscovery(claim(r, null), [['merchant', 'talk', 'merchantFirstLore'], smithLore('runesmithLore'), openHearthLore]);
  auditDiscovery(r.use('leave'), [[KEEPER, 'talk', 'keeperFirstLore'], occupiedGaugeLore]);
  auditDiscovery(r.use('pay', KEEPER), [['piston-colossus', 'talk', 'pistonColossusLore'], anvilLore]);
  auditDiscovery(r.use('extract'), []);
  auditDiscovery(r.use('returnKiln'), [['merchant', 'talk', 'merchantReturnLore'], smithLore('runesmithLore'), openHearthLore]);
  auditDiscovery(r.use('leave'), [[KEEPER, 'talk', 'keeperReturnLore'], occupiedGaugeLore]);
  assert.equal(kilnModel(r.state, 'en').verbPage, 'discovery');
  auditDiscovery(r.use('gateExit'), []);
});

test('K4 discovery: a pledge bars all speakers at Exchange and changes the living Keeper dialogue', () => {
  const r = route();
  r.use('landingPass');
  r.use('trade', 'merchant', CARGO.id);
  r.use('leave');
  auditDiscovery(r.use('pay', KEEPER), [['piston-colossus', 'talk', 'colossusCoreLore'], anvilLore]);
  r.use('pledge', 'piston-colossus');
  auditDiscovery(r.use('returnKiln'), [['ancestor-hearth', 'observe', 'hearthBarredLore']]);
  assert.equal(kilnModel(r.state, 'en').verbPage, 'discovery');
  auditDiscovery(r.use('leave'), [[KEEPER, 'talk', 'keeperPledgedLore'], occupiedGaugeLore]);
  auditDiscovery(r.use('brass-brace', KEEPER), [[KEEPER, 'talk', 'keeperPledgedLore'], occupiedGaugeLore]);
});

test('K4 discovery: the defeated Keeper’s locker is observable without granting or regranting supplies', () => {
  for (const pledge of [false, true]) {
    const r = route({ heroId: 'rogue' });
    r.use('landingPass');
    if (pledge) r.use('trade', 'merchant', CARGO.id);
    r.use('leave');
    r.fight('gateFight', KEEPER);
    if (pledge) r.use('pledge', 'piston-colossus');
    else r.use('extract');
    r.use('returnKiln');
    auditDiscovery(r.use('leave'), [lockerLore, occupiedGaugeLore]);
    if (pledge) {
      auditDiscovery(r.use('forge-tonic', LOCKER), [lockerLore, occupiedGaugeLore]);
      assert.throws(() => reissue(r.state, 'brass-brace', LOCKER), /supplyUsed/);
    } else {
      assert.throws(() => reissue(r.state, 'brass-brace', LOCKER), /sealRequired/);
    }
  }
});

test('K4 discovery: outlaw precedence survives liberation, and withdrawn and defeated speakers do not answer', () => {
  for (const [outlaw, liberated] of [[true, false], [true, true], [false, true]]) {
    const r = route();
    r.use('landingPass');
    if (outlaw) {
      r.fight('rob', 'merchant');
      auditDiscovery(claim(r), [['merchant'], smithLore('runesmithOutlawLore'), openHearthLore]);
    }
    r.use('leave');
    r.use('pay', KEEPER);
    if (liberated) {
      r.fight('slay', 'piston-colossus');
      claim(r, null);
    } else r.use('extract');
    if (outlaw) r.use('unload');
    const smith = smithLore(outlaw ? 'runesmithOutlawLore' : 'runesmithLiberatedLore');
    auditDiscovery(r.use('returnKiln'), [outlaw ?
      [RELIEF_GUARD, 'talk', liberated ? 'reliefLiberatedLore' : 'reliefGuardLore'] :
      ['merchant', 'talk', 'merchantReturnLore'], smith, openHearthLore]);
    if (outlaw) auditDiscovery(r.fight('reliefFight', RELIEF_GUARD), [smith, openHearthLore]);
    auditDiscovery(r.use('leave'), [[KEEPER, 'talk', 'keeperReturnLore'], liberated ? liberatedGaugeLore : occupiedGaugeLore]);
  }
});

test('K4 discovery: K1 trial retains its targets and action cards and rejects both reading verbs', () => {
  const state = deepFreeze(createTrial());
  const before = serializeKiln(state);
  assert.deepEqual(roomTargets(state), ['merchant', 'runesmith']);
  const model = kilnModel(state, 'en', 'discovery');
  assert.equal(model.verbPage, null);
  assert.deepEqual(model.cards.map(card => card.id), ['trade', 'rob', 'commission']);
  for (const id of ['talk', 'observe']) {
    assert.equal(resolveVerb(state, id, 'merchant').reasonKey, 'wrongTarget');
    assert.throws(() => reissue(state, id, 'merchant'), /wrongTarget/);
  }
  assert.equal(serializeKiln(state), before);
});

test('K2 defeat closes the contract at F20, and the codec rejects fabricated visits, rewards, and receipts', () => {
  const r = route();
  const fighting = r.use('landingFight', 'slag-runner');
  assert.equal(fighting.combat.enemies[0].hp, 30);
  while (r.state.combat) r.act({ type: 'END_TURN' });
  const lost = r.state;
  assert.equal(lost.location, 'f20-base');
  assert.deepEqual([lost.receipt.outcome, lost.receipt.battles, lost.receipt.visits], ['defeat', 1, 1]);
  assert.throws(() => reissue(lost, 'returnKiln'));
  for (const bad of [
    { ...fighting, visit: 2 }, { ...fighting, location: 'pressure-gate' }, { ...fighting, gatePassed: true },
    { ...fighting, landingPick: 'grit' }, { ...fighting, supplyClaimed: true }, { ...fighting, relics: ['safety-valve'] },
    { ...fighting, combat: { ...fighting.combat, powers: fighting.combat.hand } },
    { ...lost, receipt: { ...lost.receipt, outcome: 'success' } }, { ...lost, visit: 3 },
  ]) assert.throws(() => deserializeKiln(JSON.stringify(bad)), /kiln/);
  r.replay();
});

test('A drafted Forge Tonic uses the original block, heal and exhaust rules in a later fight', () => {
  const r = route({ heroId: 'rogue' });
  r.fight('landingFight', 'slag-runner');
  assert.ok(r.state.pendingReward.offers.includes('forge-tonic'));
  claim(r, 'forge-tonic');
  const tonic = r.state.deck.at(-1);
  r.use('leave');
  r.use('gateFight', KEEPER);
  for (let i = 0; i < 5 && (r.state.player.hp === r.state.player.maxHp ||
    !r.state.combat.hand.some(c => c.id === tonic.id)); i++) r.act({ type: 'END_TURN' });
  const { combat, player } = r.state;
  assert.ok(player.hp < player.maxHp);
  assert.ok(combat.hand.some(c => c.id === tonic.id));
  const after = r.act({ type: 'PLAY_CARD', cardInstanceId: tonic.id, targetId: 'player' });
  assert.deepEqual(after.combat.exhaustPile, [tonic]);
  assert.equal(after.combat.player.block, combat.player.block + 6);
  assert.equal(after.player.hp, Math.min(player.maxHp, player.hp + 3));
  r.replay();
});

for (const [seed, relicId, timing] of [[14, 'safety-valve', 'onTurnStart'], [3, 'emberspoon', 'onTurnEnd'], [2, 'lodged-rivet', 'onCombatStart']]) {
  test(`Seeded ${relicId} applies at ${timing} during a real Visit 2 relief fight`, () => {
    const r = route({ seed });
    r.use('landingPass');
    r.fight('rob', 'merchant');
    claim(r);
    r.use('leave');
    r.use('pay', KEEPER);
    r.fight('slay', 'piston-colossus');
    claim(r, null);
    r.use('unload');
    r.use('returnKiln');
    assert.deepEqual(r.state.relics, [relicId]);
    const initial = r.use('reliefFight', RELIEF_GUARD);
    if (relicId === 'safety-valve') {
      assert.equal(initial.combat.player.block, 2);
      assert.equal(r.act({ type: 'END_TURN' }).combat.player.block, 2);
    } else if (relicId === 'lodged-rivet') {
      assert.equal(initial.combat.player.statuses.dexterity, 1);
      const defend = initial.combat.hand.find(c => c.cardId === 'defend');
      assert.ok(defend);
      assert.equal(r.act({ type: 'PLAY_CARD', cardInstanceId: defend.id, targetId: 'player' }).combat.player.block, 6);
    } else {
      assert.ok(initial.player.hp < initial.player.maxHp);
      const facts = [];
      const action = { type: 'END_TURN', contractId: initial.contractId, revision: initial.revision };
      dispatchKiln(initial, action, fact => facts.push(fact));
      assert.ok(facts.some(f => f.operation === 'heal' && f.source?.id === relicId && f.source.timing === timing && f.after - f.before === 1));
      assert.equal(r.act(action).player.hp, initial.player.hp + 1 - 7);
    }
    r.replay();
  });
}

for (const [file, slot, pile] of [
  ['stock', null], ['trial-carried', 11], ['sold', 12], ['surrendered', 11], ['forfeited', 11],
  ['combat-hand', 12, 'hand'], ['combat-drawPile', 12, 'drawPile'], ['combat-discardPile', 12, 'discardPile'],
]) {
  test(`Frozen kiln/1 ${file} migrates only custody and the spent card allocation`, () => {
    const bytes = legacyKilnSnapshot(file);
    const before = JSON.parse(bytes);
    assert.equal(before.schema, 'kiln/1');
    assert.throws(() => serializeKiln(before), /schema/, 'the old schema is decode-only');
    const after = deserializeKiln(bytes);
    const expected = { ...before, schema: 'kiln/2', legacyCoreSlot: slot, cargo: { status: before.cargo.status } };
    if (before.cargo.status === 'carried') {
      const coreId = `card-${slot}`;
      assert.equal(before.cargo.instanceId, coreId);
      assert.equal(before.deck.find(card => card.id === coreId).cardId, CARGO.id);
      const withoutCore = cards => cards.filter(card => card.id !== coreId);
      expected.deck = withoutCore(before.deck);
      if (pile) {
        assert.deepEqual(combatPiles.filter(id => before.combat[id].some(card => card.id === coreId)), [pile]);
        expected.combat = { ...before.combat, [pile]: withoutCore(before.combat[pile]),
          cards: before.combat.cards.filter(def => def.id !== CARGO.id) };
      }
    } else if (slot) {
      const spent = Array.from({ length: before.nextCardId - 1 }, (_, i) => i + 1)
        .filter(id => !before.deck.some(card => card.id === `card-${id}`));
      assert.deepEqual(spent, [slot]);
    }
    // Deep equality covers exact order, revisions, RNG, turn, hands and resources.
    assert.deepEqual(after, expected);
    assert.deepEqual(roundTrip(after), after);
    assert.equal(JSON.parse(serializeKiln(after)).schema, 'kiln/2');
    if (pile) {
      const next = roundTrip(issue(after, { type: 'END_TURN' }));
      assert.equal(next.nextCardId, before.nextCardId);
      assert.equal(next.legacyCoreSlot, slot);
    }
  });
}

test('Legacy corruption must be rejected before migration can hide it', () => {
  const corrupt = (file, change) => {
    const state = JSON.parse(legacyKilnSnapshot(file));
    change(state);
    assert.throws(() => deserializeKiln(JSON.stringify(state)), /kiln snapshot/);
  };
  for (const change of [
    s => { s.cargo.instanceId = 'card-1'; },
    s => { s.deck.at(-1).upgraded = true; },
    s => { s.combat.cards.at(-1).cost = 0; },
    s => { s.combat.cards.pop(); },
    s => { s.combat.hand = s.combat.hand.filter(card => card.id !== s.cargo.instanceId); },
    s => { s.combat.discardPile.push(s.combat.hand.find(card => card.id === s.cargo.instanceId)); },
    s => { s.combat.exhaustPile.push(s.combat.hand.splice(s.combat.hand.findIndex(card => card.id === s.cargo.instanceId), 1)[0]); },
    s => { s.combat.player.energy = -1; },
    s => { s.player.gold++; },
    s => { s.combat.rng.state++; },
    s => { s.phase = 'interlude'; },
    s => { s.legacyCoreSlot = 12; },
  ]) corrupt('combat-hand', change);
  corrupt('sold', s => { s.nextCardId--; });
  corrupt('surrendered', s => { s.deck.at(-1).id = 'card-11'; });
  corrupt('forfeited', s => { s.cargo.instanceId = 'card-11'; });
  corrupt('trial-carried', s => { s.cargo.instanceId = 'card-3'; });

  const after = deserializeKiln(legacyKilnSnapshot('sold'));
  for (const bad of [
    { ...after, legacyCoreSlot: null },
    { ...after, legacyCoreSlot: 11 },
    { ...after, deck: after.deck.map(card => card.id === 'card-13' ? { ...card, id: 'card-12' } : card) },
  ]) assert.throws(() => serializeKiln(bad), /kiln snapshot/);
});

test('Migrated allocator skips the spent slot on a future supply claim', () => {
  // The historical forfeited run proceeds to its own Visit 2 (not a replay).
  const retreat = deserializeKiln(legacyKilnSnapshot('forfeited'));
  assert.deepEqual(roundTrip(reissue(retreat, 'returnKiln')).deck, retreat.deck);

  // Re-enter the exact already-pledged checkpoint before its recorded supply claim.
  const legacy = JSON.parse(legacyKilnSnapshot('surrendered'));
  const { cardId } = legacy.deck.pop();
  legacy.nextCardId--;
  legacy.supplyClaimed = false;
  legacy.revision--;
  const before = deserializeKiln(JSON.stringify(legacy));
  const after = roundTrip(reissue(before, cardId, KEEPER));
  assert.equal(after.deck.at(-1).id, 'card-12');
  assert.equal(after.nextCardId, 13);
  assert.equal(after.legacyCoreSlot, 11);
  assert.deepEqual(after, deserializeKiln(legacyKilnSnapshot('surrendered')));
});

test('HUD and Inspector derive the same Tangible Items: 0 → 1 → 2 → 1 → 0', () => {
  const r = route();
  const states = [r.state];
  r.fight('landingFight', 'slag-runner');
  claim(r, 'grit');
  states.push(r.use('trade', 'merchant', CARGO.id));
  r.use('commission', 'runesmith', 'card-1');
  r.use('leave');
  r.use('pay', KEEPER);
  r.fight('slay', 'piston-colossus');
  states.push(claim(r, null));
  states.push(r.use('unload'));
  // The relic is not sellable. Only a new contract resets it.
  states.push(createKiln({ contractId: 'next' }));
  for (const locale of ['en', 'zh']) {
    for (const [i, state] of states.entries()) {
      const expected = [[], ['cargo'], ['cargo', 'relic'], ['relic'], []][i];
      const vm = kilnModel(state, locale);
      assert.deepEqual(vm.items.map(item => item.category).sort(), expected);
      const { inspectorZones: zones } = vm;
      const entry = inspectorEntry(zones, 'items');
      assert.deepEqual(entry, { zone: 'items', primary: 'items' });
      const items = queryInspector(zones, entry, locale);
      assert.deepEqual(items.stacks.map(item => item.category).sort(), expected);
      assert.equal(items.count, vm.items.length);
      assert.equal(items.deckCards, false);
      assert.deepEqual(items.chips.map(chip => chip.name), locale === 'en' ?
        ['Tangible Items', 'Cargo', 'Relics'] : ['器物', '货物', '遗物']);
      const deck = queryInspector(zones, inspectorEntry(zones, 'deck'), locale);
      assert.equal(deck.count, state.deck.length);
      assert.ok(deck.stacks.every(stack => stack.category === 'card' && stack.definitionId !== CARGO.id));
      const markup = kilnMarkup(state, vm, { page: 0 });
      const name = locale === 'en' ? `Tangible items (${items.count})` : `器物（${items.count} 件）`;
      assert.ok(markup.includes(`aria-label="${name}"><span aria-hidden="true">◈</span> ${items.count}`));
    }
    const legacy = deserializeKiln(legacyKilnSnapshot('trial-carried'));
    const [item] = kilnModel(legacy, locale).items;
    assert.equal(item.stackKey, 'cargo:sealed-forge-core');
    assert.deepEqual([item.cost, item.costLabel, item.displayRarity, item.upgraded, item.hooks, item.pickup],
      [undefined, null, 'none', undefined, [], null]);
    assert.equal(item.origin.floor, 21);
    assert.equal(item.description, locale === 'en' ? 'Carried for this trial; not for sale here.' : '本次试炼中随身携带，此处不可出售。');
  }
});

test('Original K1 save resumes after claimed spoils and ends under revision 1 without replay', () => {
  const { state, recovery } = kilnCodec.decode(legacyKilnExchange).run;
  assert.equal(recovery, undefined);
  assert.equal(state.schema, 'kiln/2');
  assert.equal(state.legacyCoreSlot, 11);
  assert.deepEqual(roundTrip(state), state);
  assert.deepEqual([state.routeRevision, state.phase, state.location, state.player.gold, state.cargo.status],
    [1, 'exchange', 'forge-exchange', 111, 'carried']);
  assert.throws(() => issue(state, { type: 'CLAIM_REWARD' }), /no pending reward/);
  const done = roundTrip(issue(state, { type: 'LEAVE' }));
  assert.deepEqual([done.routeRevision, done.receipt.visits, done.receipt.finalGold, done.receipt.outcome], [1, 1, 111, 'trial-ended']);
  assert.throws(() => reissue(done, 'returnKiln'), /wrongScene/);
});
