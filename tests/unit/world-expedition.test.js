import assert from 'node:assert/strict';
import test from 'node:test';
import { endTurn, playCard } from '../../src/engine/combat.js';
import { attackDamage, getCardDefinition, getEnemyIntent } from '../../src/engine/effects.js';
import { deepFreeze, validateCardDef } from '../../src/engine/types.js';
import {
  createCampaign, dispatchWorld, hasWorldAid, previewAidImpact, quoteEndpoint, resolveWorldVerb, roomTargets, worldAid,
} from '../../src/engine/world-expedition.js';
import { deserializeWorlds, serializeWorlds, validateWorlds } from '../../src/engine/world-expedition-serialize.js';
import { worldsModel } from '../../src/ui/worlds-view.js';
import { worldsTranslator } from '../../src/ui/worlds-copy.js';
import { arrival, echo, endpointConfirm, framing, STORY_COPY, storyText } from '../../src/ui/worlds-story.js';
import { openWorldsSlot, WORLDS_SAVE_KEY, worldsCodec } from '../../src/ui/worlds-storage.js';
import { nextStarterAction } from '../fixtures/kiln.js';
import { STATUS_CARDS } from '../../src/worlds/affliction-cards.js';
import { EXPEDITION_LORE, EXPEDITION_WORLDS } from '../../src/worlds/expedition-defs.js';
import { floor22Marsh } from '../../src/worlds/floor22-marsh.js';
import { getHeroClass } from '../../src/worlds/heroes.js';

const { kiln, marsh } = EXPEDITION_WORLDS;
const core = 'sealed-forge-core';
const prism = 'cut-prism';
const strip = 'furnace-cipher-log';
const solution = 'short-short-long';
const piles = ['hand', 'drawPile', 'discardPile', 'exhaustPile', 'powers'];
const command = (state, type, params) => ({ type, campaignId: state.campaignId, revision: state.revision, ...params });
const forged = (state, verbId, entityId = null, extra) => command(state, 'VERB', { verbId, entityId, confirmed: true, ...extra });
const confirmed = resolved => ({ ...resolved.command, ...(resolved.requiresConfirm && { confirmed: true }) });
function use(state, verb, target = null, selection, defs) {
  const resolved = resolveWorldVerb(state, verb, target, selection, defs);
  assert.ok(resolved.command, `${verb}: ${resolved.reasonKey}`);
  return dispatchWorld(state, confirmed(resolved), defs);
}
const nextTurn = (state, defs) => dispatchWorld(state, command(state, 'END_TURN'), defs);
const roundTrip = (state, defs) => deserializeWorlds(serializeWorlds(state, defs), defs);
const bound = (world, index, side) => ({ id: `bound-${world.id}-${index}`,
  cardId: world.boundSkills.find(skill => skill.aid === side).card.id, upgraded: false });
const permanent = state => state.deck.filter(card => card.id.startsWith('card-'));
const locate = (c, id) => piles.find(key => c[key].some(card => card.id === id));

function approach(state, world, choices = [], { buy = false, defs } = {}) {
  if (state.scene.kind === 'base') state = use(state, 'enter', null, undefined, defs);
  for (const [i, room] of world.rooms.entries()) {
    assert.deepEqual(state.scene, { kind: 'room', world: world.id, index: i });
    if (room.kind === 'market' && buy) state = use(state, 'buy', room.sellerId, undefined, defs);
    const side = choices[i === 0 ? 0 : 1];
    state = room.kind === 'aid' && side ? use(state, 'aid', room.targets[side === 'order' ? 0 : 1].id, undefined, defs) :
      use(state, 'pass', null, undefined, defs);
  }
  assert.deepEqual(state.scene, { kind: 'endpoint', world: world.id });
  return state;
}

function cheapestKilnDelivery(options) {
  const endpoint = approach(createCampaign(options), kiln, ['chaos', 'chaos'], { buy: true });
  return use(endpoint, 'deliver', 'crown-anvil');
}

// Play the real Colossus duel without mutating a combat fixture. Block the slam
// when practical and attack on the other turns, with free cards first.
function winKiln(state, defs) {
  let active = use(state, 'duel', 'colossus', undefined, defs);
  for (let i = 0; i < 100; i++) {
    const { combat: c } = active.scene;
    const [boss] = c.enemies;
    const incoming = getEnemyIntent(boss).effects.filter(effect => effect.type === 'attack')
      .reduce((total, effect) => total + attackDamage(effect.amount, boss, c.player) * (effect.hits ?? 1), 0);
    const playable = c.hand.map(card => ({ card, def: getCardDefinition(c, card) }))
      .filter(({ def }) => def.cost !== null && def.cost <= c.player.energy);
    const picked = playable.find(({ def }) => def.cost === 0) ||
      (c.player.block < incoming && boss.hp + boss.block > 15 && playable.find(({ def }) => def.targetMode === 'self')) ||
      playable.find(({ def }) => def.targetMode === 'single-enemy');
    const fields = picked && { cardInstanceId: picked.card.id, targetId: picked.def.targetMode === 'self' ? null : boss.id };
    const action = command(active, picked ? 'PLAY_CARD' : 'END_TURN', fields);
    const next = dispatchWorld(active, action, defs);
    assert.deepEqual(roundTrip(next, defs), next);
    if (next.scene.kind !== 'duel') {
      assert.equal(next.scene.kind, 'stop');
      return { before: active, after: next, action };
    }
    active = next;
  }
  assert.fail('Colossus duel did not settle');
}

function assertDeparture(before, after, scene, overrides = {}) {
  assert.deepEqual(after, { ...before, revision: before.revision + 1, deck: permanent(before), scene, ...overrides });
  assert.deepEqual(roundTrip(after), after);
}

test('Campaigns start at F20 with exact starter allocations and independent Chaos ratings', () => {
  for (const heroId of ['warrior', 'rogue']) {
    const hero = getHeroClass(heroId);
    const state = createCampaign({ campaignId: `first-${heroId}`, seed: 'tide', heroId });
    assert.equal(state.schema, 'worlds/1');
    assert.equal(state.revision, 0);
    assert.deepEqual(state.scene, { kind: 'base' });
    assert.deepEqual(state.chaosByWorld, { kiln: 3, marsh: 3 });
    assert.equal(state.hp, hero.maxHp);
    assert.equal(state.gold, 99);
    assert.deepEqual(state.deck, hero.starterDeck);
    assert.notEqual(state.deck, hero.starterDeck);
    assert.equal(state.nextCardId, state.deck.length + 1);
    assert.deepEqual(state.items, []);
    assert.deepEqual(roundTrip(state), state);
    const nextCampaign = createCampaign({ heroId, campaignId: 'new-campaign' });
    assert.throws(() => dispatchWorld(nextCampaign, resolveWorldVerb(state, 'enter').command), /stale revision/);
  }
  for (const opts of [{ heroId: 'mage' }, { campaignId: '' }, { seed: 0.25 }]) {
    assert.throws(() => createCampaign(opts), /worlds/);
  }
});

test('The catalog has precisely four 0-energy floor-bound tactical printings', () => {
  for (const [world, ids] of [[kiln, ['kiln-brace-drill', 'kiln-pressure-cut']], [marsh, ['marsh-reed-stance', 'marsh-shard-feint']]]) {
    assert.equal(world.boundSkills.length, 2);
    world.boundSkills.forEach((entry, i) => {
      const { card, ...metadata } = entry;
      assert.deepEqual(metadata, { scope: 'floor', ownerWorld: world.id, aid: ['order', 'chaos'][i] });
      assert.equal(validateCardDef(card), card);
      assert.equal(card.id, ids[i]);
      assert.equal(card.cost, 0);
      assert.equal(card.type, i ? 'attack' : 'skill');
      assert.equal(card.targetMode, i ? 'single-enemy' : 'self');
      assert.deepEqual(card.effects, [{ type: i ? 'attack' : 'block', amount: 3 }, { type: 'draw', amount: 1 }]);
      assert.deepEqual(card.flags, { exhaust: true });
      assert.equal(card.upgrade, undefined);
    });
  }
});

for (const heroId of ['warrior', 'rogue']) {
  for (const [world, hp, gold] of [[kiln, [90, 84, 78, 72, 66], [40, 45, 50, 55, 60]],
    [marsh, [119, 113, 107, 101, 95], [20, 25, 30, 35, 40]]]) {
    test(`${heroId}: all five aid values quote and commit both ${world.id} challenges`, () => {
      const fresh = createCampaign({ heroId });
      const start = world === kiln ? fresh : use(winKiln(approach(fresh, kiln, ['order', 'order'])).after, 'advance');
      for (const [i, choices] of [['chaos', 'chaos'], ['chaos'], ['chaos', 'order'], ['order'], ['order', 'order']].entries()) {
        const s = deepFreeze(approach(start, world, choices, { buy: true }));
        assert.equal(worldAid(s.deck, world.id), i - 2);
        assert.equal(worldAid(s.deck, world.nextId), 0);
        for (const side of ['order', 'chaos']) assert.equal(hasWorldAid(s.deck, world.id, side), choices.includes(side));
        assert.deepEqual(s.deck.slice(permanent(s).length), choices.map((side, j) => bound(world, j * 2, side)));
        assert.equal(s.nextCardId, fresh.nextCardId);
        const duel = resolveWorldVerb(s, 'duel', world.endpoint.targets[0].id);
        const expectedDuel = { kind: 'duel', hp: hp[i] };
        assert.deepEqual(duel.params.quote, expectedDuel);
        assert.deepEqual(quoteEndpoint(world, 'order', i - 2), expectedDuel);
        const combat = dispatchWorld(s, confirmed(duel));
        assert.deepEqual([combat.scene.combat.enemies[0].hp, combat.scene.combat.enemies[0].maxHp], [hp[i], hp[i]]);
        assert.deepEqual(roundTrip(combat), combat);
        const delivery = resolveWorldVerb(s, 'deliver', world.endpoint.targets[1].id);
        const expectedDelivery = { kind: 'deliver', itemId: world === kiln ? core : prism, quantity: 1, gold: gold[i] };
        assert.deepEqual(delivery.params.quote, expectedDelivery);
        assert.deepEqual(quoteEndpoint(world, 'chaos', i - 2), expectedDelivery);
        const settled = dispatchWorld(s, confirmed(delivery));
        assertDeparture(s, settled, { kind: 'stop', world: world.id }, {
          gold: s.gold - gold[i], items: [], chaosByWorld: { ...s.chaosByWorld, [world.id]: 6 },
        });
      }
    });
  }
}

test('Aid preview is pure and matches both endpoint quotes after committing the grant', () => {
  const base = deepFreeze(use(createCampaign(), 'enter'));
  const expected = { aid: 0, nextAid: 1, before: { order: { kind: 'duel', hp: 78 },
    chaos: { kind: 'deliver', itemId: core, quantity: 1, gold: 50 } },
  after: { order: { kind: 'duel', hp: 72 }, chaos: { kind: 'deliver', itemId: core, quantity: 1, gold: 55 } } };
  const snapshot = serializeWorlds(base);
  assert.deepEqual(previewAidImpact(base, 'order'), expected);
  assert.deepEqual(resolveWorldVerb(base, 'aid', 'runner').params.impact, expected);
  assert.equal(serializeWorlds(base), snapshot);
  const next = use(base, 'aid', 'runner');
  assert.equal(next.chaosByWorld.kiln, 3);
  assert.deepEqual(next.scene, { kind: 'room', world: 'kiln', index: 1 });
  assert.equal(previewAidImpact(next, 'chaos'), null);
  const end = use(use(next, 'pass'), 'pass');
  assert.deepEqual(resolveWorldVerb(end, 'duel', 'colossus').params.quote, expected.after.order);
  assert.deepEqual(use(base, 'pass').deck, base.deck);
});

test('A played floor-bound card goes to real Exhaust without changing aid in the owned deck', () => {
  let state = use(approach(createCampaign({ seed: 0 }), kiln, ['order', 'order']), 'duel', 'colossus');
  const id = 'bound-kiln-0';
  for (let i = 0; i < 3 && locate(state.scene.combat, id) !== 'hand'; i++) state = nextTurn(state);
  const c = state.scene.combat;
  assert.equal(locate(c, id), 'hand');
  const next = dispatchWorld(deepFreeze(state), command(state, 'PLAY_CARD', { cardInstanceId: id, targetId: 'player' }));
  assert.deepEqual(next.scene.combat, playCard(c, id, 'player'));
  assert.equal(locate(next.scene.combat, id), 'exhaustPile');
  assert.equal(next.scene.combat.player.block, c.player.block + 3);
  assert.equal(next.scene.combat.player.energy, c.player.energy);
  assert.equal(next.scene.combat.hand.length, c.hand.length);
  assert.deepEqual(next.deck, state.deck);
  assert.equal(worldAid(next.deck, 'kiln'), 2);
  assert.equal(hasWorldAid(next.deck, 'kiln', 'order'), true);
  assert.deepEqual(roundTrip(next), next);
});

test('Sovereign duel reload parity includes real Shard Minion and Dazed in discard, hand and exhaust', () => {
  const room0 = use(cheapestKilnDelivery({ seed: 0 }), 'advance');
  const start = use(approach(room0, marsh, ['order', 'order']), 'duel', 'sovereign');
  const encounter = floor22Marsh.pools.enemies.boss[0];
  const c = start.scene.combat;
  assert.deepEqual(c.enemies[0].definition, { ...encounter.enemies[0], maxHp: 95 });
  assert.deepEqual(c.summons, encounter.summons);
  assert.deepEqual(c.cards, [...getHeroClass('warrior').starterCards, ...marsh.boundSkills.map(skill => skill.card),
    STATUS_CARDS.find(card => card.id === 'dazed')]);
  let live = start;
  let reloaded = roundTrip(start);
  for (const pile of ['discardPile', 'hand', 'exhaustPile']) {
    const facts = [];
    live = dispatchWorld(live, command(live, 'END_TURN'), EXPEDITION_WORLDS, fact => facts.push(fact));
    const combat = live.scene.combat;
    assert.deepEqual(combat.enemies[1].definition, encounter.summons[0]);
    assert.equal(combat.enemies[1].hp, 8);
    assert.equal(combat.nextEnemyId, 3);
    assert.equal(combat.nextTempId, 2);
    assert.deepEqual(combat[pile].find(card => card.id === 'temp-1'), { id: 'temp-1', cardId: 'dazed', upgraded: false });
    assert.equal(live.deck.some(card => card.id === 'temp-1'), false);
    if (pile === 'discardPile') assert.deepEqual(facts.map(fact => [fact.operation, fact.cardInstanceId]), [['inject', 'temp-1']]);
    reloaded = roundTrip(nextTurn(reloaded));
    assert.deepEqual(reloaded, live);
  }
  assertDeparture(live, use(live, 'extract'), { kind: 'base' });
});

test('All floor exits preserve the traveler; victory and defeat carry the actual final combat RNG', () => {
  const reached = approach(createCampaign(), kiln, ['order', 'order'], { buy: true });
  const { before, after, action } = winKiln(reached);
  const terminal = playCard(before.scene.combat, action.cardInstanceId, action.targetId);
  assert.equal(terminal.phase, 'victory');
  assertDeparture(before, after, { kind: 'stop', world: 'kiln' }, {
    chaosByWorld: { kiln: 0, marsh: 3 }, hp: terminal.player.hp, rng: terminal.rng,
  });
  assert.throws(() => dispatchWorld(after, action), /stale revision/);
  assert.throws(() => dispatchWorld(after, { ...action, revision: after.revision }), /contested duel/);
  const up = use(after, 'upgrade', 'runesmith', 'card-1');
  assert.equal(up.gold, after.gold - 20);
  assert.deepEqual(up.deck[0], { ...after.deck[0], upgraded: true });

  // Advance defensively purges even if passed a non-deserializable stop with stale cards.
  const dirty = { ...up, deck: [...up.deck, bound(kiln, 0, 'order'), bound(kiln, 2, 'order')] };
  const marshStart = use(dirty, 'advance');
  assertDeparture(dirty, marshStart, { kind: 'room', world: 'marsh', index: 0 });
  const duel = use(approach(marshStart, marsh, ['order', 'chaos'], { buy: true }), 'duel', 'sovereign');
  let live = nextTurn(duel);
  const extracted = use(live, 'extract');
  assertDeparture(live, extracted, { kind: 'base' });
  assert.deepEqual(use(extracted, 'enter').scene, { kind: 'stop', world: 'kiln' });
  for (let i = 0; i < 20; i++) {
    const result = endTurn(live.scene.combat);
    const next = nextTurn(live);
    if (result.phase === 'defeat') {
      assertDeparture(live, next, { kind: 'base' }, { hp: 80, rng: result.rng });
      assert.deepEqual(next.items, [core, prism]);
      assert.equal(next.gold, 29);
      assert.deepEqual(next.chaosByWorld, { kiln: 0, marsh: 3 });
      return;
    }
    assert.deepEqual(roundTrip(next), next);
    live = next;
  }
  assert.fail('expected real defeat');
});

test('Settled passage supports paid healing, revisits and the true preview boundary', () => {
  const kilnWin = winKiln(approach(createCampaign(), kiln, ['order', 'order'])).after;
  const marshStart = use(use(kilnWin, 'upgrade', 'runesmith', 'card-1'), 'advance');
  const reached = approach(marshStart, marsh, ['chaos', 'chaos'], { buy: true });
  const marshStop = use(reached, 'deliver', 'prism-socket');
  assertDeparture(reached, marshStop, { kind: 'stop', world: 'marsh' },
    { gold: reached.gold - 20, items: [], chaosByWorld: { kiln: 0, marsh: 6 } });
  const upgraded = use(marshStop, 'upgrade', 'lapidary', 'card-5');
  assert.equal(upgraded.gold, marshStop.gold - 20);
  const boundary = use(upgraded, 'advance');
  assertDeparture(upgraded, boundary, { kind: 'previewBoundary' });
  const revisitKiln = use(use(boundary, 'extract'), 'enter');
  assert.deepEqual(use(revisitKiln, 'advance').scene, { kind: 'stop', world: 'marsh' });

  const hurt = deepFreeze({ ...cheapestKilnDelivery(), hp: 75 });
  const healed = use(hurt, 'heal', 'keeper');
  assert.equal(healed.hp, 80);
  assert.equal(healed.gold, hurt.gold - 15);
  assert.equal(resolveWorldVerb(healed, 'heal', 'keeper').reasonKey, 'fullHealth');
  assert.equal(use({ ...hurt, hp: 40 }, 'heal', 'keeper').hp, 52);
});

test('Unconfirmed, unaffordable or repeated delivery never debits, and extraction remains open', () => {
  const ready = approach(createCampaign(), kiln, ['chaos', 'chaos'], { buy: true });
  const payment = resolveWorldVerb(ready, 'deliver', 'crown-anvil');
  assert.equal(payment.requiresConfirm, true);
  assert.throws(() => dispatchWorld(deepFreeze(ready), payment.command), /confirmation required/);
  for (const [override, reason] of [[{ gold: payment.params.quote.gold - 1 }, 'notEnoughGold'], [{ items: [] }, 'missingItem']]) {
    const s = deepFreeze({ ...ready, ...override });
    const serialized = serializeWorlds(s);
    assert.equal(resolveWorldVerb(s, 'deliver', 'crown-anvil').reasonKey, reason);
    assert.throws(() => dispatchWorld(s, confirmed(payment)), new RegExp(reason));
    assert.equal(serializeWorlds(s), serialized);
    assertDeparture(s, use(s, 'extract'), { kind: 'base' });
  }
  const paid = deepFreeze(dispatchWorld(ready, confirmed(payment)));
  assert.equal(paid.gold, 29);
  assert.deepEqual(paid.items, []);
  assert.throws(() => dispatchWorld(paid, confirmed(payment)), /stale revision/);
  assert.throws(() => dispatchWorld(paid, forged(paid, 'deliver', 'crown-anvil')), /peacefulStop/);
});

test('Both absorbing stops enforce a peaceful allowlist even for current-revision forged commands', () => {
  const endpoints = [winKiln(approach(createCampaign(), kiln, ['order', 'order'])).after, cheapestKilnDelivery()];
  for (const stop of endpoints.map(deepFreeze)) {
    const [person, fixture] = roomTargets(stop);
    const bytes = serializeWorlds(stop);
    for (const verb of ['fight', 'duel', 'rob', 'sabotage', 'tribute', 'deliver', 'aid', 'reverse-allegiance', 'encounter', 'buy', 'pass']) {
      for (const { id } of [person, fixture]) assert.throws(() => dispatchWorld(stop, forged(stop, verb, id)), /peacefulStop/);
    }
    for (const type of ['FIGHT', 'DUEL', 'ROB', 'TRIBUTE', 'GRANT', 'SETTLE', 'START_COMBAT', 'SABOTAGE', 'PLAY_CARD', 'END_TURN']) {
      const fields = type === 'PLAY_CARD' ? { cardInstanceId: 'card-1' } : undefined;
      assert.throws(() => dispatchWorld(stop, command(stop, type, fields)), /unknown command|contested duel/);
    }
    assert.equal(serializeWorlds(stop), bytes);
    assert.deepEqual(use(stop, 'advance').scene, { kind: 'room', world: 'marsh', index: 0 });
  }
});

test('Forged grants, permanent card operations and duplicate market purchases are rejected before debit', () => {
  const room0 = use(createCampaign(), 'enter');
  const grant = resolveWorldVerb(room0, 'aid', 'runner').command;
  const shop = deepFreeze(use(room0, 'aid', 'runner'));
  assert.throws(() => dispatchWorld(shop, grant), /stale revision/);
  const loaded = deepFreeze(roundTrip(shop));
  assert.deepEqual(loaded, shop);
  for (const s of [shop, loaded]) {
    for (const [verb, target, selection] of [['aid', 'runner'], ['aid', 'merchant'], ['aid', 'hearth'],
      ['buy', 'merchant', 'kiln-brace-drill'], ['talk', 'merchant', 'kiln-brace-drill'], ['observe', 'hearth', 'kiln-pressure-cut']]) {
      assert.throws(() => dispatchWorld(s, forged(s, verb, target, selection && { selection })), /worlds/);
    }
  }
  const purchased = deepFreeze(use(shop, 'buy', 'merchant'));
  assert.deepEqual(purchased.deck, shop.deck);
  assert.equal(purchased.gold, 69);
  assert.throws(() => dispatchWorld(purchased, forged(purchased, 'buy', 'merchant')), /alreadyOwned/);
  const room2 = use(shop, 'pass');
  const end = use(room2, 'aid', 'keeper');
  assert.deepEqual(end.deck.slice(-2), [bound(kiln, 0, 'order'), bound(kiln, 2, 'order')]);
  assert.throws(() => dispatchWorld(end, forged(end, 'aid', 'colossus')), /unavailableAid/);
  for (const deck of [[...room2.deck, bound(kiln, 2, 'order')], [...room2.deck, bound(marsh, 0, 'chaos')]]) {
    const bad = deepFreeze({ ...room2, deck });
    assert.throws(() => dispatchWorld(bad, forged(bad, 'aid', 'keeper')), /unavailableAid/);
  }
  assert.throws(() => dispatchWorld(room2, forged(room2, 'aid', 'keeper', { source: 0 })), /unknown field/);
  const stop = winKiln(end).after;
  const illegal = deepFreeze({ ...stop, deck: [...stop.deck, bound(kiln, 0, 'order')] });
  for (const selection of ['bound-kiln-0', 'kiln-brace-drill', 'card-999']) {
    assert.throws(() => dispatchWorld(illegal, forged(illegal, 'upgrade', 'runesmith', { selection })), /invalidSelection/);
    for (const verb of ['remove', 'sell', 'copy']) {
      assert.throws(() => dispatchWorld(illegal, forged(illegal, verb, 'runesmith', { selection })), /peacefulStop/);
      assert.throws(() => dispatchWorld(end, forged(end, verb, 'colossus', { selection })), /invalidSelection/);
    }
  }
  assert.equal(illegal.gold, end.gold);
});

test('A swapped Duel/Deliver registry uses the declared encounter and settles the selected faction', () => {
  const swapped = structuredClone(EXPEDITION_WORLDS);
  const def = swapped.kiln;
  [def.endpoint.order, def.endpoint.chaos] = [def.endpoint.chaos, def.endpoint.order];
  deepFreeze(swapped);
  const state = approach(createCampaign({ seed: 0 }, swapped), def, ['order', 'order'], { buy: true, defs: swapped });
  const deliver = resolveWorldVerb(state, 'deliver', 'crown-anvil', undefined, swapped);
  assert.equal(deliver.params.side, 'order');
  assert.equal(deliver.params.quote.gold, 40);
  const delivered = dispatchWorld(state, confirmed(deliver), swapped);
  assert.equal(delivered.chaosByWorld.kiln, 0);
  assert.equal(delivered.gold, 29);
  assert.deepEqual(roundTrip(delivered, swapped), delivered);
  const duel = use(state, 'duel', 'colossus', undefined, swapped);
  assert.equal(duel.scene.side, 'chaos');
  assert.equal(duel.scene.combat.enemies[0].maxHp, 90);
  assert.equal(worldAid(duel.deck, 'kiln', swapped), 2);
  assert.deepEqual(roundTrip(duel, swapped), duel);
  assert.throws(() => serializeWorlds(duel), /duel faction/);
  assert.throws(() => serializeWorlds({ ...duel, scene: { ...duel.scene, side: 'order' } }, swapped), /duel faction/);
  const { after } = winKiln(state, swapped);
  assert.equal(after.chaosByWorld.kiln, 6);
  assert.deepEqual(after.deck, permanent(state));
  assert.deepEqual(after.items, [core]);
});

test('The snapshot rejects invalid scene, Chaos, identity, item and floor/permanent ownership fields', () => {
  const base = createCampaign();
  const room0 = use(base, 'enter');
  const room1 = use(room0, 'aid', 'runner');
  const room2 = use(use(room1, 'buy', 'merchant'), 'pass');
  const end = use(room2, 'aid', 'keeper');
  const stop = use(end, 'deliver', 'crown-anvil');
  const earlyMarsh = use(stop, 'advance');
  const boundary = use(use(approach(use(winKiln(approach(base, kiln)).after, 'advance'), marsh,
    ['chaos', 'chaos'], { buy: true }), 'deliver', 'prism-socket'), 'advance');
  for (const s of [base, room0, room1, room2, end, stop, earlyMarsh, boundary]) assert.deepEqual(roundTrip(s), s);
  const extraBound = s => ({ ...s, deck: [...s.deck, bound(kiln, 0, 'order')] });
  const bad = [
    { ...base, schema: 'kiln/2' }, { ...base, revision: -1 }, { ...base, heroId: 'scout' }, { ...base, rng: { state: 2 ** 32 } },
    { ...base, seed: [] }, { ...base, campaignId: 'UPPER' }, { ...base, items: [core] }, { ...base, extra: false },
    { ...room0, scene: { ...room0.scene, combat: null } }, { ...room0, scene: { ...room0.scene, index: 3 } },
    { ...room0, scene: { ...room0.scene, world: 'spire' } }, { ...room1, nextCardId: room1.nextCardId + 1 },
    { ...room2, items: [core, core] }, { ...room2, items: ['kiln-brace-drill'] }, { ...room2, items: Array(1) },
    { ...end, chaosByWorld: { kiln: 4, marsh: 3 } }, { ...end, chaosByWorld: { kiln: 0, marsh: 3 } },
    { ...stop, chaosByWorld: { kiln: 3, marsh: 3 } }, { ...earlyMarsh, chaosByWorld: { kiln: 3, marsh: 3 } },
    { ...stop, scene: { kind: 'previewBoundary' } }, { ...boundary, chaosByWorld: { kiln: 3, marsh: 6 } },
    ...[base, room0, room1, room2, end, stop, earlyMarsh, boundary].map(extraBound),
    { ...room1, deck: [...permanent(room1), bound(kiln, 2, 'order')] },
    { ...room1, deck: [...permanent(room1), bound(kiln, 1, 'order')] },
    { ...end, deck: [...permanent(end), bound(marsh, 0, 'order')] },
    { ...end, deck: [...permanent(end), { ...bound(kiln, 0, 'order'), upgraded: true }] },
    { ...end, deck: [...permanent(end), bound(kiln, 2, 'order'), bound(kiln, 2, 'chaos')] },
    { ...end, deck: [{ ...end.deck[0], cardId: 'kiln-pressure-cut' }, ...end.deck.slice(1)] },
    { ...end, deck: [{ ...end.deck[0], id: 'card-01' }, ...end.deck.slice(1)] },
  ];
  for (const [i, state] of bad.entries()) assert.throws(() => validateWorlds(state), /worlds|Invalid RNG/, `variant ${i}`);
  assert.throws(() => deserializeWorlds('null'), /worlds/);
});

test('The snapshot rejects fake lead HP, summons, catalogs and unaccounted or illegally exhausted instances', () => {
  const fresh = use(cheapestKilnDelivery(), 'advance');
  const duel = use(approach(fresh, marsh, ['order', 'order']), 'duel', 'sovereign');
  const wrongOpening = structuredClone(duel);
  wrongOpening.scene.combat.enemies[0].hp--;
  assert.throws(() => serializeWorlds(wrongOpening), /duel opening/);
  const active = nextTurn(duel);
  assert.deepEqual(roundTrip(active), active);
  const corruptions = [
    c => { c.enemies[0].maxHp++; c.enemies[0].definition.maxHp++; }, c => { c.enemies[0].hp = 96; },
    c => { c.enemies[1].definition.intents[0].effects[0].amount++; }, c => { c.enemies[1].id = 'enemy-3'; },
    c => { c.enemies.push({ ...c.enemies[1], id: 'enemy-3' }); c.nextEnemyId++; }, c => { c.nextEnemyId = 1; },
    c => { c.cards.push(STATUS_CARDS[0]); }, c => { c.cards.find(card => card.id === 'dazed').flags.ethereal = false; },
    c => { c.summons[0].maxHp++; }, c => { c.rng = { state: (c.rng.state ^ 1) >>> 0 }; }, c => { c.phase = 'victory'; },
    c => { c.hand[0].upgraded = true; }, c => { c.drawPile[0] = c.hand[0]; }, c => { c.drawPile.pop(); },
    c => { c.exhaustPile.push(c.hand.splice(c.hand.findIndex(card => card.id.startsWith('card-')), 1)[0]); },
    c => { c.powers.push(c.discardPile.pop()); }, c => { c.nextTempId++; },
    c => { c.discardPile.find(card => card.id === 'temp-1').id = 'temp-01'; },
    c => { c.discardPile.find(card => card.id === 'temp-1').id = 'temp-2'; },
    c => { c.discardPile.find(card => card.id === 'temp-1').upgraded = true; },
    c => { c.discardPile.find(card => card.id === 'temp-1').cardId = 'slag-gunk'; },
    c => { c.discardPile.push({ id: 'temp-2', cardId: 'dazed', upgraded: false }); c.nextTempId++; },
  ];
  for (const [i, mutate] of corruptions.entries()) {
    const bad = structuredClone(active);
    mutate(bad.scene.combat);
    assert.throws(() => deserializeWorlds(JSON.stringify(bad)), /duel/, `variant ${i}`);
  }
});

test('Exchange has two speakers, but only the seller can sell and only a confirmed current solution can print', () => {
  const refuge = use(createCampaign(), 'enter');
  const shop = deepFreeze(use(refuge, 'pass')); // No Refuge clue or aid pickup.
  const bytes = serializeWorlds(shop);
  assert.deepEqual(kiln.rooms[1].research, { targetId: 'researcher', itemId: strip, solution });
  assert.equal(kiln.rooms[1].sellerId, 'merchant');
  assert.equal(marsh.rooms[1].sellerId, 'tinker');
  assert.deepEqual(Object.values(EXPEDITION_WORLDS).flatMap(world => world.rooms.filter(room => room.research)), [kiln.rooms[1]]);
  const legal = (s, page) => worldsModel(s, 'en', page).cards.map(({ verb, legalTargets }) => [verb, legalTargets]);
  assert.deepEqual(legal(shop, 'discovery'), [['talk', ['merchant', 'researcher']], ['observe', ['hearth']]]);
  assert.deepEqual(legal(shop, 'actions'), [['buy', ['merchant']], ['decrypt', ['researcher']]]);
  assert.throws(() => dispatchWorld(shop, forged(shop, 'buy', 'researcher')), /wrongTarget/);
  const open = resolveWorldVerb(shop, 'decrypt', 'researcher');
  assert.deepEqual(open, { allowed: true, reasonKey: null, forecastKey: 'decryptForecast',
    params: {}, command: null, requiresConfirm: false });
  const wrong = resolveWorldVerb(shop, 'decrypt', 'researcher', 'long-short-short');
  assert.equal(wrong.allowed, false);
  assert.equal(wrong.reasonKey, 'wrongPattern');
  assert.equal(wrong.command, null);
  const answer = resolveWorldVerb(shop, 'decrypt', 'researcher', solution);
  assert.deepEqual(answer.command, command(shop, 'VERB', { verbId: 'decrypt', entityId: 'researcher', selection: solution }));
  assert.equal(answer.requiresConfirm, true);
  assert.throws(() => dispatchWorld(shop, open.command), /stale revision/); // Cancel has nothing to dispatch.
  assert.throws(() => dispatchWorld(shop, forged(shop, 'decrypt', 'researcher')), /selection required/);
  assert.throws(() => dispatchWorld(shop, answer.command), /confirmation required/);
  for (const target of ['merchant', 'hearth', null]) {
    assert.throws(() => dispatchWorld(shop, forged(shop, 'decrypt', target, { selection: solution })), /wrongTarget/);
  }
  for (const selection of ['long-short-short', null, strip]) {
    assert.throws(() => dispatchWorld(shop, forged(shop, 'decrypt', 'researcher', { selection })), /wrongPattern/);
  }
  assert.throws(() => dispatchWorld(shop, { ...confirmed(answer), itemId: strip }), /unknown field/);
  const funded = use(shop, 'buy', 'merchant');
  assert.throws(() => dispatchWorld(funded, confirmed(answer)), /stale revision/);
  const marshShop = use(use(cheapestKilnDelivery(), 'advance'), 'pass');
  for (const [state, id] of [[createCampaign(), 'researcher'], [refuge, 'runner'], [use(shop, 'pass'), 'keeper'],
    [approach(createCampaign(), kiln), 'colossus'], [marshShop, 'tinker']]) {
    assert.throws(() => dispatchWorld(state, forged(state, 'decrypt', id, { selection: solution })), /wrongTarget/);
  }
  assert.equal(serializeWorlds(shop), bytes);
  const printed = deepFreeze(dispatchWorld(shop, confirmed(answer)));
  assert.deepEqual(printed, { ...shop, revision: shop.revision + 1, items: [strip] });
  assert.throws(() => dispatchWorld(printed, confirmed(answer)), /stale revision/);
  assert.throws(() => dispatchWorld(printed, forged(printed, 'decrypt', 'researcher', { selection: solution })), /alreadyOwned/);
  assert.deepEqual(legal(printed, 'actions'), [['buy', ['merchant']], ['decrypt', []]]);
  assert.deepEqual(use(funded, 'decrypt', 'researcher', solution).items, [core, strip]);
});

test('Pre-PR worlds/1 bytes round-trip; strip custody survives extraction and defeat and enforces grant reachability', () => {
  // Captured from the baseline serializer (99 − 30 − 60 = 9 gold).
  const beforePR = '{"schema":"worlds/1","campaignId":"pre-pr","revision":6,"seed":"pre-pr","rng":{"state":2989537988},"heroId":"warrior","hp":80,"gold":9,"deck":[' +
    '{"id":"card-1","cardId":"strike","upgraded":false},{"id":"card-2","cardId":"strike","upgraded":false},' +
    '{"id":"card-3","cardId":"strike","upgraded":false},{"id":"card-4","cardId":"strike","upgraded":false},' +
    '{"id":"card-5","cardId":"strike","upgraded":false},{"id":"card-6","cardId":"defend","upgraded":false},' +
    '{"id":"card-7","cardId":"defend","upgraded":false},{"id":"card-8","cardId":"defend","upgraded":false},' +
    '{"id":"card-9","cardId":"defend","upgraded":false},{"id":"card-10","cardId":"breaching-blow","upgraded":false}],' +
    '"nextCardId":11,"items":[],"chaosByWorld":{"kiln":6,"marsh":3},"scene":{"kind":"stop","world":"kiln"}}';
  const oldStop = deserializeWorlds(beforePR);
  assert.equal(serializeWorlds(oldStop), beforePR);
  assert.deepEqual(oldStop.items, []);
  const shop = use(use(createCampaign(), 'enter'), 'aid', 'runner');
  const printed = use(shop, 'decrypt', 'researcher', solution);
  const extracted = use(printed, 'extract');
  const refuge = use(extracted, 'enter');
  const gate = use(printed, 'pass');
  const endpoint = use(gate, 'aid', 'keeper');
  assert.deepEqual(extracted.deck, permanent(printed));
  for (const [state, minimum] of [[printed, 3], [extracted, 4], [refuge, 5], [gate, 4], [endpoint, 5]]) {
    assert.equal(state.revision, minimum);
    assert.deepEqual(roundTrip(state), state);
    assert.throws(() => serializeWorlds({ ...state, revision: minimum - 1 }), /revision|reachability/);
  }
  assert.throws(() => serializeWorlds({ ...oldStop, revision: 5, items: [strip] }), /scene revision/);
  assert.throws(() => serializeWorlds({ ...printed, items: [strip, strip] }), /item custody/);
  assert.throws(() => serializeWorlds({ ...printed, scene: { kind: 'room', world: 'marsh', index: 1 } }), /reachability/);
  let duel = use(endpoint, 'duel', 'colossus');
  assert.ok(piles.flatMap(pile => duel.scene.combat[pile]).every(card => card.cardId !== strip));
  for (let i = 0; duel.scene.kind === 'duel' && i < 20; i++) duel = roundTrip(nextTurn(duel));
  assert.deepEqual(duel.scene, { kind: 'base' });
  assert.deepEqual(duel.deck, permanent(printed));
  assert.deepEqual(duel.items, [strip]);
  for (const start of [duel, extracted]) {
    assert.equal(resolveWorldVerb(use(use(roundTrip(start), 'enter'), 'pass'), 'decrypt', 'researcher').reasonKey, 'alreadyOwned');
  }
  assert.deepEqual(createCampaign({ campaignId: 'reset' }).items, []);
});

test('All four Kiln outcomes preserve custody and select settled arrival and lore after reload', () => {
  for (const hasStrip of [false, true]) for (const side of ['order', 'chaos']) {
    const enter = use(createCampaign(), 'enter');
    let shop = use(enter, 'aid', side === 'order' ? 'runner' : 'stele');
    if (hasStrip) shop = use(shop, 'decrypt', 'researcher', solution);
    shop = use(shop, 'buy', 'merchant');
    const endpoint = use(use(shop, 'pass'), 'aid', side === 'order' ? 'keeper' : 'gauge');
    const action = side === 'chaos' && confirmed(resolveWorldVerb(endpoint, 'deliver', 'crown-anvil'));
    const victory = side === 'order' ? winKiln(endpoint) : { before: endpoint, action, after: dispatchWorld(endpoint, action) };
    const suffix = side === 'order' && hasStrip ? '.seat' : '';
    assert.equal(echo(victory.before, victory.action, victory.after), side === 'order' ?
      `echo.kiln.victory.order${suffix}` : 'echo.kiln.deliver.chaos');
    const stop = roundTrip(victory.after);
    const items = [...(hasStrip ? [strip] : []), ...(side === 'order' ? [core] : [])];
    assert.deepEqual(stop.items, items);
    assert.equal(stop.chaosByWorld.kiln, side === 'order' ? 0 : 6);
    assert.deepEqual(stop.deck, permanent(stop));
    const revisit = roundTrip(use(roundTrip(use(stop, 'extract')), 'enter'));
    for (const state of [stop, revisit]) {
      assert.equal(arrival(state), `arrival.kiln.stop.${side}${suffix}`);
      const person = side === 'order' ? 'runesmith' : 'keeper';
      const fixture = side === 'order' ? 'hearth' : 'gauge';
      assert.equal(resolveWorldVerb(state, 'talk', person).loreKey, `lore.kiln.${person}.${side}${suffix}`);
      assert.equal(resolveWorldVerb(state, 'observe', fixture).loreKey, `lore.kiln.${fixture}.${side}${suffix}`);
      assert.throws(() => dispatchWorld(state, forged(state, 'decrypt', 'researcher', { selection: solution })), /peacefulStop/);
      assert.deepEqual(state.items, items);
    }
    const marshStart = roundTrip(use(revisit, 'advance'));
    assert.deepEqual(marshStart.items, items);
    if (side === 'order') {
      const marshStop = roundTrip(use(approach(marshStart, marsh, ['chaos', 'chaos'], { buy: true }), 'deliver', 'prism-socket'));
      assert.deepEqual(marshStop.items, items);
      assert.deepEqual(roundTrip(use(marshStop, 'advance')).items, items);
    }
  }
});

const obsoleteLore = /\bbells?\b|nine[- ]habitats|boiler crews|钟|九个?栖息地|炉班|Shattered Marsh|碎晶宫廷/i;

test('All 27 reachable lore tuples have one English and one Chinese string and no discovery command', () => {
  const tuples = {
    kiln: { contested: [['runner', 'stele'], ['merchant', 'hearth', 'researcher'], ['keeper', 'gauge'], ['colossus', 'crown-anvil']],
      order: [['runesmith', 'hearth']], 'order.seat': [['runesmith', 'hearth']], chaos: [['keeper', 'gauge']] },
    marsh: { contested: [['reedkeeper', 'reed-marker'], ['tinker', 'pool'], ['ferryman', 'sluice'], ['sovereign', 'prism-socket']],
      order: [['reedkeeper', 'reed-marker']], chaos: [['lapidary', 'prism-socket']] },
  };
  const keys = [];
  for (const [world, byMood] of Object.entries(tuples)) {
    const start = world === 'kiln' ? use(createCampaign(), 'enter') : use(cheapestKilnDelivery(), 'advance');
    for (const [mood, locations] of Object.entries(byMood)) {
      let s = mood === 'contested' ? start : { ...start, revision: start.revision + 4, scene: { kind: 'stop', world },
        chaosByWorld: { ...start.chaosByWorld, [world]: mood === 'chaos' ? 6 : 0 },
        items: mood === 'order.seat' ? [strip] : [], ...(mood === 'order.seat' && { revision: start.revision + 5 }) };
      for (const targets of locations) {
        deepFreeze(s);
        assert.deepEqual(roomTargets(s), targets.map((id, i) => ({ id, entityKind: i === 1 ? 'object' : 'character' })));
        const bytes = serializeWorlds(s);
        targets.forEach((id, i) => {
          const verb = i === 1 ? 'observe' : 'talk';
          const key = `lore.${world}.${id}.${mood}`;
          keys.push(key);
          const result = resolveWorldVerb(s, verb, id);
          assert.deepEqual(result, { allowed: true, reasonKey: null, forecastKey: `${verb}Forecast`, params: {},
            requiresConfirm: false, command: null, loreKey: key });
          assert.equal(resolveWorldVerb(s, i === 1 ? 'talk' : 'observe', id).allowed, false);
          assert.equal(resolveWorldVerb(s, verb, id, 'grant-card').allowed, false);
          assert.throws(() => dispatchWorld(s, forged(s, verb, id)), /read-only/);
          const copy = EXPEDITION_LORE[key];
          assert.deepEqual(Object.keys(copy).sort(), ['en', 'zh-CN']);
          assert.match(copy.en, /[A-Za-z]/);
          assert.match(copy['zh-CN'], /\p{Script=Han}/u);
          assert.doesNotMatch(copy['zh-CN'], /\p{Script=Latin}/u);
          for (const value of Object.values(copy)) assert.doesNotMatch(value, obsoleteLore);
        });
        assert.equal(serializeWorlds(s), bytes);
        if (s.scene.kind === 'room') s = use(s, 'pass');
      }
    }
  }
  assert.equal(keys.length, 27);
  assert.deepEqual(Object.keys(EXPEDITION_LORE).sort(), keys.sort());
});

test('Story selectors cover every bilingual beat with frozen inputs and resolver-only legality', () => {
  const keys = new Set();
  const check = (key, expected) => {
    assert.equal(key, expected);
    if (expected === null) return;
    keys.add(key);
    assert.deepEqual(Object.keys(STORY_COPY[key]).sort(), ['en', 'zh-CN']);
    assert.match(storyText(key, 'en'), /[A-Za-z]/);
    assert.match(storyText(key, 'zh-CN'), /\p{Script=Han}/u);
    assert.doesNotMatch(storyText(key, 'zh-CN'), /\p{Script=Latin}/u);
    for (const locale of ['en', 'zh-CN']) assert.doesNotMatch(storyText(key, locale), obsoleteLore);
  };
  const at = (state, key) => check(arrival(deepFreeze(state)), key && `arrival.${key}`);
  const aim = (state, verb, target, key, selection) => {
    deepFreeze(state);
    const resolved = deepFreeze(resolveWorldVerb(state, verb, target, selection));
    check(framing(state, verb, target, resolved), key && `frame.${key}`);
    return resolved;
  };
  const react = (before, action, after, key) => check(echo(deepFreeze(before), deepFreeze(action), deepFreeze(after)), key && `echo.${key}`);
  const step = (s, verb, target, key, selection) => {
    const resolved = resolveWorldVerb(deepFreeze(s), verb, target, selection);
    const action = deepFreeze(confirmed(resolved));
    const next = dispatchWorld(s, action);
    react(s, action, next, key);
    return next;
  };
  const deny = (state, verb, target, reason) => assert.equal(aim(state, verb, target, null).reasonKey, reason);
  const base = deepFreeze(createCampaign());
  at(null, null);
  at(base, 'base');
  aim(base, 'enter', null, null);
  const first = step(base, 'enter', null, null);
  const kilnEndpoint = approach(base, kiln, ['order', 'order']);
  const kilnVictory = winKiln(kilnEndpoint);
  react(kilnVictory.before, kilnVictory.action, kilnVictory.after, 'kiln.victory.order');
  const marshStart = step(kilnVictory.after, 'advance', null, 'advance.marsh.room.0');
  for (const [world, entry] of [[kiln, first], [marsh, marshStart]]) {
    let state = entry;
    for (const [index, room] of world.rooms.entries()) {
      const where = `${world.id}.room.${index}`;
      at(state, where);
      const [person, fixture] = room.targets.map(({ id }) => id);
      aim(state, 'talk', person, 'talk');
      aim(state, 'observe', fixture, 'observe');
      deny(state, 'talk', fixture, 'useObserve');
      deny(state, 'observe', person, 'useTalk');
      if (room.kind === 'aid') {
        for (const [target, side] of [[person, 'order'], [fixture, 'chaos']]) {
          aim(state, 'aid', target, `${where}.aid.${side}`);
          step(state, 'aid', target, `${where}.aid.${side}`);
        }
      } else {
        aim(state, 'buy', person, `${world.id}.buy`);
        deny(state, 'buy', fixture, 'wrongTarget');
        deny({ ...state, gold: 0 }, 'buy', person, 'notEnoughGold');
        const bought = step(state, 'buy', person, `${where}.buy`);
        deny(bought, 'buy', person, 'alreadyOwned');
      }
      state = step(state, 'pass', null, `${where}.pass`);
    }
    at(state, `${world.id}.endpoint`);
    const [champion, altar] = world.endpoint.targets.map(({ id }) => id);
    const funded = approach(entry, world, ['chaos', 'chaos'], { buy: true });
    aim(state, 'duel', champion, `${world.id}.duel.order`);
    aim(funded, 'deliver', altar, `${world.id}.deliver.chaos`);
    deny(state, 'deliver', altar, 'missingItem');
    deny({ ...funded, gold: 0 }, 'deliver', altar, 'notEnoughGold');
    const delivery = step(funded, 'deliver', altar, `${world.id}.deliver.chaos`);
    const duelEntry = world === marsh ? use(cheapestKilnDelivery({ seed: '0' }), 'advance') : entry;
    const prepared = approach(duelEntry, world, ['order', 'order']);
    const duel = step(prepared, 'duel', champion, null);
    at(duel, null);
    aim(duel, 'extract', null, null);
    step(duel, 'extract', null, 'extract');
    react(duel, command(duel, 'END_TURN'), nextTurn(duel), null);
    let fight = duel;
    for (let turns = 0; fight.scene.kind === 'duel' && turns < 30; turns++) {
      const action = command(fight, 'END_TURN');
      const after = nextTurn(fight);
      react(fight, action, after, after.scene.kind === 'base' ? 'defeat' : null);
      fight = after;
    }
    assert.equal(fight.scene.kind, 'base');
    let victory = kilnVictory.after;
    if (world === marsh) {
      let active = duel;
      for (let turns = 0; active.scene.kind === 'duel' && turns < 60; turns++) {
        const skill = active.scene.combat.hand.find(card => card.id.startsWith('bound-'));
        const action = deepFreeze({ ...command(active, 'END_TURN'), ...(skill ?
          { type: 'PLAY_CARD', cardInstanceId: skill.id, targetId: 'player' } : nextStarterAction(active.scene)) });
        const after = dispatchWorld(deepFreeze(active), action);
        react(active, action, after, after.scene.kind === 'stop' ? 'marsh.victory.order' : null);
        active = after;
      }
      assert.equal(active.scene.kind, 'stop');
      victory = active;
    }
    for (const [side, stop] of [['chaos', delivery], ['order', victory]]) {
      at(stop, `${world.id}.stop.${side}`);
      check(endpointConfirm(world.id, side), `confirm.${world.id}.${side}`);
      const { service, targets } = world.settled[side];
      const s = { ...stop, hp: Math.min(75, stop.hp) };
      const [{ id: target }] = targets;
      const key = `${world.id}.${service.kind}.${side}`;
      aim(s, service.kind, target, key);
      deny({ ...s, gold: 0 }, service.kind, target, 'notEnoughGold');
      step(s, service.kind, target, key, service.kind === 'upgrade' ? 'card-1' : undefined);
      if (world === marsh) {
        const threshold = step(stop, 'advance', null, 'advance.previewBoundary');
        at(threshold, 'previewBoundary');
        const revisit = step(step(threshold, 'extract', null, 'extract'), 'enter', null, null);
        step(revisit, 'advance', null, `advance.marsh.stop.${side}`);
      }
    }
  }
  react(first, null, createCampaign({ campaignId: 'new-campaign' }), null);
  react(first, forged(first, 'pass'), { ...first, revision: first.revision + 1, campaignId: 'new-campaign' }, null);
  react(first, forged(first, 'pass'), first, null);
  const exchange = use(use(base, 'enter'), 'aid', 'runner');
  aim(exchange, 'talk', 'researcher', 'talk');
  aim(exchange, 'decrypt', 'researcher', 'kiln.decrypt');
  const printed = step(exchange, 'decrypt', 'researcher', 'kiln.room.1.decrypt', solution);
  const seatVictory = winKiln(use(use(printed, 'pass'), 'aid', 'keeper'));
  react(seatVictory.before, seatVictory.action, seatVictory.after, 'kiln.victory.order.seat');
  at(roundTrip(seatVictory.after), 'kiln.stop.order.seat');
  check(endpointConfirm('marsh', 'contested'), null);
  assert.equal(storyText('missing', 'zh-CN'), '');
  assert.equal(storyText('arrival.base', 'zh'), '');
  assert.deepEqual([...keys].sort(), Object.keys(STORY_COPY).sort());
});

test('The opening brief, ratings, faction names and endpoint consequences use the calibrated copy', () => {
  const en = worldsTranslator('en'), zh = worldsTranslator('zh');
  assert.equal(en('brief'), 'Each gate opens onto a different world. The first leads underground.');
  assert.equal(zh('brief'), '每扇门都通往不同的世界。第一扇通往地下。');
  for (const [value, english, chinese] of [[3, 'Contested', '争夺中'], [0, 'Order Restored', '旧序重建'], [6, 'New Order', '新序确立']]) {
    assert.equal(en('rating', value), `Chaos ${value}/6 ★ · ${english}`);
    assert.equal(zh('rating', value), `混乱度 ${value}/6 ★ · ${chinese}`);
  }
  for (const [key, english, chinese] of [['marsh', 'Glass Marsh', '碎晶沼泽'], ['court', 'Shard Court', '碎晶议庭'],
    ['reedkeepers', 'Reedkeepers', '守苇人'], ['dwarfGuard', 'Dwarves and Guards', '矮人与守卫'], ['furnaceRebels', 'Furnace Rebels', '熔炉叛军']]) {
    assert.equal(en(key), english);
    assert.equal(zh(key), chinese);
  }
  for (const [world, side, english, chinese] of [
    ['kiln', 'order', 'Win to restore Dwarven rule. The Furnace Guards who stayed will help rebuild.', '取胜就能恢复矮人的统治。留下的熔炉守卫会帮忙重建。'],
    ['kiln', 'chaos', 'Power the rebels’ takeover. The Furnace-kin will run the entire underground, not just the furnaces.', '为叛军接管地下提供动力。到时熔炉族将管理整个地下，不只是熔炉。'],
    ['marsh', 'order', 'Win, and the paper ferry schedule stands. A reflection still cannot book its own berth.', '若你取胜，渡船仍按纸班表开航。倒影仍不能单独订位。'],
    ['marsh', 'chaos', "Light the Court's route. Reflections gain standing; flesh passengers must register a light-sign.", '点亮议庭航线，倒影便有了席位；血肉乘客也须登记光纹。'],
  ]) {
    assert.equal(storyText(endpointConfirm(world, side), 'en'), english);
    assert.equal(storyText(endpointConfirm(world, side), 'zh-CN'), chinese);
  }
});

test('Worlds storage roundtrips through its real slot binding without reading or writing legacy slots', async t => {
  const legacy = [['sgstory.kiln.v1', 'legacy kiln bytes'], ['sgstory.run.v1', 'classic bytes']];
  const values = new Map(legacy);
  const reads = [], writes = [], transactions = [];
  const storage = {
    getItem(key) { reads.push(key); return values.get(key) ?? null; },
    setItem(key, raw) { writes.push(key); values.set(key, raw); },
  };
  // Minimal asynchronous coordinator double; exercise the exported openWorldsSlot
  // binding rather than substituting a different opener in the roundtrip test.
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  t.after(() => original ? Object.defineProperty(globalThis, 'indexedDB', original) : delete globalThis.indexedDB);
  const metadata = new Map();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {
    open() {
      const request = { result: { transaction() {
        const tx = { objectStore: () => ({ get(key) {
          transactions.push(key);
          const get = { result: metadata.get(key) };
          queueMicrotask(() => { get.onsuccess(); tx.oncomplete?.(); });
          return get;
        }, put(value, key) { transactions.push(key); metadata.set(key, value); } }) };
        tx.abort = () => { queueMicrotask(() => tx.onabort()); tx.oncomplete = null; };
        return tx;
      } } };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  } });
  assert.equal(WORLDS_SAVE_KEY, 'sgstory.worlds.v1');
  const first = await openWorldsSlot(storage);
  const stale = await openWorldsSlot(storage);
  assert.deepEqual(first.run, { state: null });
  assert.equal(first.unavailable, false);
  const state = nextTurn(use(approach(use(cheapestKilnDelivery(), 'advance'), marsh, ['order', 'order']), 'duel', 'sovereign'));
  assert.equal(await first.commit(state), 'saved');
  assert.equal(await stale.commit(createCampaign()), 'stale');
  assert.deepEqual((await openWorldsSlot(storage)).run, { state });
  assert.deepEqual(worldsCodec.decode(values.get(WORLDS_SAVE_KEY)).run, { state });
  assert.equal(worldsCodec.decode('{"snapshot":"old"}').run.recovery, true);
  assert.deepEqual(writes, [WORLDS_SAVE_KEY]);
  assert.ok(reads.length > 0 && reads.every(key => key === WORLDS_SAVE_KEY));
  assert.ok(transactions.length > 0 && transactions.every(key => key === WORLDS_SAVE_KEY));
  for (const [key, raw] of legacy) assert.equal(values.get(key), raw);
});
