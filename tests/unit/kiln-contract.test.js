import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKiln, dispatchKiln, kilnCardDefinitions, resolveVerb, settleCargo } from '../../src/engine/kiln-contract.js';
import { deserializeKiln, serializeKiln } from '../../src/engine/kiln-serialize.js';
import { createRng } from '../../src/engine/rng.js';
import { startCombat, endTurn } from '../../src/engine/combat.js';
import { inspectCardPlay } from '../../src/engine/effects.js';
import { deepFreeze } from '../../src/engine/types.js';
import { getHeroClass } from '../../src/worlds/heroes.js';
import { CARGO, COLOSSUS, KEEPER, KILN_RELICS, LOCKER, RELIEF_GUARD, ROBBERY, SLAG } from '../../src/worlds/kiln-contract-data.js';
import { kilnModel } from '../../src/ui/kiln-view.js';
import { KILN_SAVE_KEY, kilnCodec } from '../../src/ui/kiln-storage.js';
import { openKeyedCoordinatedSlot } from '../../src/ui/storage.js';
import { legacyKilnExchange, nextStarterAction } from '../fixtures/kiln.js';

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
    assert.deepEqual(claimed.deck.slice(0, -1), state.deck);
    assert.deepEqual(claimed.deck.at(-1), { id: claimed.cargo.instanceId, cardId: CARGO.id, upgraded: false });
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
  assert.equal(resolveVerb(purchase, 'commission', 'runesmith', purchase.cargo.instanceId).reasonKey, 'invalidSelection');
  assert.throws(() => issue(purchase, { type: 'REMOVE', cardInstanceId: purchase.cargo.instanceId }));
  assert.throws(() => dispatchKiln(purchase, verb(state, 'rob', 'merchant')), /stale revision/);
  assert.equal(roundTrip(issue(purchase, { type: 'LEAVE' })).cargo.status, 'carried');
});

test('Kiln cargo projects to an ordinary inert draw/discard and settles only by exact custody ID', () => {
  const state = buy(createTrial());
  const { instanceId } = state.cargo;
  const cards = kilnCardDefinitions(state);
  assert.deepEqual(cards.at(-1), { id: CARGO.id, name: 'Sealed Forge Core', type: 'status', rarity: 'special',
    cost: null, targetMode: 'none', flags: {}, effects: [] });
  let combat;
  for (let seed = 0; seed < 20; seed++) {
    combat = startCombat({ deck: state.deck, cards, encounter: ROBBERY, rng: createRng(seed).serialize(),
      player: { hp: 80, maxHp: 80, maxEnergy: 3, drawPerTurn: 5, maxHandSize: 10 } });
    if (combat.hand.some(card => card.id === instanceId)) break;
  }
  assert.equal(combat.hand.length, 5);
  assert.equal(inspectCardPlay(combat, instanceId).reason, 'Card is unplayable');
  const after = endTurn(combat);
  assert.equal(after.player.hp, 73, 'only the escort attack affects HP');
  assert.deepEqual(after.player.statuses, {});
  assert.deepEqual(after.discardPile.find(card => card.id === instanceId), state.deck.at(-1));
  for (const disposition of ['sold', 'surrendered', 'forfeited']) {
    assert.throws(() => settleCargo(state, 'card-1', disposition), /custody/);
    assert.throws(() => settleCargo({ ...state, deck: [...state.deck, state.deck.at(-1)] }, instanceId, disposition));
    const settled = settleCargo(state, instanceId, disposition);
    assert.deepEqual(settled.cargo, { status: disposition });
    assert.deepEqual(settled.deck, state.deck.slice(0, -1));
    assert.throws(() => settleCargo(settled, instanceId, disposition));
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
  const { cargo } = r.use('trade', 'merchant', CARGO.id);
  r.use('leave');
  r.use('pay', KEEPER);
  r.use('extract');
  assert.throws(() => reissue(r.state, 'returnKiln'), /settleBeforeDeparture/);
  assert.throws(() => reissue(r.state, 'rest'), /fullHealth/);
  const unloaded = r.use('unload');
  assert.equal(unloaded.player.gold, 117);
  assert.equal(unloaded.deck.some(c => c.id === cargo.instanceId), false);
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
  const { cargo } = r.use('trade', 'merchant', CARGO.id);
  r.use('leave');
  r.use('pay', KEEPER);
  const before = deepFreeze(r.state);
  const pledge = resolveVerb(before, 'pledge', 'piston-colossus');
  assert.equal(pledge.requiresConfirm, true);
  assert.deepEqual(pledge.params, { cost: 50, instanceId: cargo.instanceId });
  assert.equal(pledge.forecastKey, 'pledgeForecast');
  assert.throws(() => dispatchKiln(before, { ...pledge.command, entityId: KEEPER }), /wrongTarget/);
  assert.equal(before.side, 'visitor');
  const pledged = r.act({ ...pledge.command, cost: 0, instanceId: 'card-1' });
  assert.equal(pledged.player.gold, 7);
  assert.equal(pledged.side, 'kiln');
  assert.equal(pledged.cargo.status, 'surrendered');
  assert.deepEqual(pledged.deck, before.deck.filter(c => c.id !== cargo.instanceId));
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
  const relic = view.inspectorZones[0].stacks.find(v => v.category === 'relic');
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
  assert.deepEqual(kilnModel(r.state, 'en').targets, [LOCKER]);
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
  assert.deepEqual(kilnModel(r.state, 'en').targets, []);
  assert.throws(() => reissue(r.state, 'reliefFight', RELIEF_GUARD), /noReliefGuard/);
  r.use('leave');
  assert.equal(r.use('gateExit').receipt.forgeOutlaw, true);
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

for (const [seed, relicId, timing] of [[0, 'safety-valve', 'onTurnStart'], [1, 'emberspoon', 'onTurnEnd'], [2, 'lodged-rivet', 'onCombatStart']]) {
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

test('Original K1 save resumes after claimed spoils and ends under revision 1 without replay', () => {
  const { state, recovery } = kilnCodec.decode(legacyKilnExchange).run;
  assert.equal(recovery, undefined);
  assert.equal(serializeKiln(state), JSON.parse(legacyKilnExchange).snapshot);
  assert.deepEqual([state.routeRevision, state.phase, state.location, state.player.gold, state.cargo.status],
    [1, 'exchange', 'forge-exchange', 111, 'carried']);
  assert.throws(() => issue(state, { type: 'CLAIM_REWARD' }), /no pending reward/);
  const done = roundTrip(issue(state, { type: 'LEAVE' }));
  assert.deepEqual([done.routeRevision, done.receipt.visits, done.receipt.finalGold, done.receipt.outcome], [1, 1, 111, 'trial-ended']);
  assert.throws(() => reissue(done, 'returnKiln'), /wrongScene/);
});
