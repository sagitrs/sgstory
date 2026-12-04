import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKiln, dispatchKiln, kilnCardDefinitions, resolveVerb, settleCargo } from '../../src/engine/kiln-contract.js';
import { deserializeKiln, serializeKiln } from '../../src/engine/kiln-serialize.js';
import { createRng } from '../../src/engine/rng.js';
import { startCombat, endTurn } from '../../src/engine/combat.js';
import { inspectCardPlay } from '../../src/engine/effects.js';
import { deepFreeze } from '../../src/engine/types.js';
import { getHeroClass } from '../../src/worlds/heroes.js';
import { CARGO, ROBBERY } from '../../src/worlds/kiln-contract-data.js';
import { KILN_SAVE_KEY, kilnCodec } from '../../src/ui/kiln-storage.js';
import { openKeyedCoordinatedSlot } from '../../src/ui/storage.js';
import { nextStarterAction } from '../fixtures/kiln.js';

const issue = (state, action) => dispatchKiln(state, { revision: state.revision, contractId: state.contractId, ...action });
const verb = (state, id, target, selection) => resolveVerb(state, id, target, selection).command;
const rob = state => dispatchKiln(state, verb(state, 'rob', 'merchant'));
const buy = state => dispatchKiln(state, verb(state, 'trade', 'merchant', CARGO.id));
const roundTrip = state => deserializeKiln(serializeKiln(state));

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
  test(`Kiln ${heroId} starts directly at Exchange with only the normal starter kit and untouched RNG`, () => {
    const hero = getHeroClass(heroId);
    for (const seed of [73, '73']) {
      const state = createKiln({ heroId, seed });
      assert.deepEqual(roundTrip(state), state);
      assert.deepEqual(state.deck, hero.starterDeck);
      assert.deepEqual(state.player, { hp: hero.maxHp, maxHp: hero.maxHp, gold: 99 });
      assert.deepEqual(state.relics, []);
      assert.deepEqual(state.rng, createRng(seed).serialize());
      assert.deepEqual([state.visit, state.location, state.phase, state.side, state.forgeOutlaw, state.colossus],
        [1, 'forge-exchange', 'exchange', 'visitor', false, 'active']);
    }
    assert.notDeepEqual(createKiln({ seed: 73 }).rng, createKiln({ seed: '73' }).rng);
  });

  test(`Kiln ${heroId} robbery records aggression before the fight, survives reloads, and grants exact loot once`, () => {
    const state = createKiln({ heroId, seed: '73' });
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
  const state = deepFreeze(createKiln());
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
  assert.throws(() => dispatchKiln(createKiln({ contractId: 'new' }), order.command), /stale revision/);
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
  const state = buy(createKiln());
  const { instanceId } = state.cargo;
  const cards = kilnCardDefinitions(state.heroId, true);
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
  const initial = createKiln();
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
  const state = createKiln();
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
