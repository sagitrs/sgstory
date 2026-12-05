import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import {
  climbQuotes, climbReachable, climbReward, climbStock, createClimb, currentClimbEvent,
  dispatchWorldsV4, hasKilnSenateSeat, kilnEnding, resolveClimbVerb,
} from '../../src/engine/world-climb.js';
import { CLIMB_EVENTS } from '../../src/engine/world-climb-events.js';
import { generateClimbMap } from '../../src/engine/world-climb-map.js';
import {
  CLIMB_SNAPSHOT_LIMIT, decodeWorldsV4Snapshot, deserializeClimb, serializeClimb, validateClimb,
} from '../../src/engine/world-climb-serialize.js';
import { getCardDefinition } from '../../src/engine/effects.js';
import { createCampaign as createV3, currentRoom, dispatchWorld as dispatchV3, resolveWorldVerb } from '../../src/engine/world-v3.js';
import { decodeWorldsSnapshot as decodeV3, serializeWorlds as serializeV3 } from '../../src/engine/world-v3-serialize.js';
import { CLIMB_RELICS, climbRelic } from '../../src/worlds/climb-relics.js';
import { getHeroClass } from '../../src/worlds/heroes.js';
import { openCoordinatedWorldsClimbSlot, WORLDS_SAVE_KEY, worldsClimbCodec } from '../../src/ui/worlds-climb-storage.js';
import { climbAction, fightAction } from '../fixtures/world-climb-policy.js';

const strip = 'furnace-cipher-log';
const verb = (verbId, entityId = null, selection) => ({ type: 'VERB', verbId, entityId,
  ...(selection !== undefined && { selection }), confirmed: true });
const play = (instance, targetId = null) => ({ type: 'PLAY_CARD', cardInstanceId: instance.id, targetId });
const end = { type: 'END_TURN' };
const campaign = state => state.mode === 'bridge' ? state.v3 : state;
const command = (state, action) => ({ ...action, campaignId: campaign(state).campaignId, revision: campaign(state).revision });
const step = (state, action, record) => dispatchWorldsV4(state, command(state, action), CLIMB_EVENTS, record);
const select = (state, col = 0) => verb('select-node', climbReachable(state)[col].id);
const defaultPolicy = (state, options) => climbAction(state, { ...options, events: CLIMB_EVENTS });
const endFight = (state, policy = fightAction) => follow(state, s => s.scene.kind !== 'fight', policy);
const at = (state, world, r, kind = 'node') => state.scene.kind === kind && state.scene.world === world && state.scene.r === r;
const ready = (state, action) => resolveClimbVerb(state, action.verbId, action.entityId, action.selection).allowed;
const tail = state => state.floors[state.scene.world].rows.at(-1);

function follow(state, done, policy = defaultPolicy) {
  for (let i = 0; i < 750; i++) {
    if (done(state)) return state;
    assert.notEqual(state.scene.kind, 'previewBoundary', 'passed intended checkpoint');
    state = step(state, policy(state));
  }
  assert.fail(`did not reach checkpoint (seed ${state.seed})`);
}

function checkPoint(state, actions = []) {
  const snapshot = serializeClimb(state);
  let resumed = decodeWorldsV4Snapshot(snapshot).state;
  assert.deepEqual(resumed, state);
  assert.equal(serializeClimb(resumed), snapshot);
  for (const action of actions) {
    const input = typeof action === 'function' ? action(state) : action;
    const outcomes = [[], []];
    state = step(state, input, event => outcomes[0].push(event));
    resumed = step(resumed, input, event => outcomes[1].push(event));
    assert.deepEqual(outcomes[0], outcomes[1]);
    assert.equal(serializeClimb(resumed), serializeClimb(state));
  }
  return state;
}

function reject(state, mutations) {
  for (const [name, mutate, message] of mutations) {
    const forged = structuredClone(state);
    mutate(forged);
    assert.throws(() => deserializeClimb(JSON.stringify(forged)), message ?? TypeError, name);
    assert.throws(() => validateClimb(forged), message ?? TypeError, name);
  }
}

function eventNode(state, id, world, r) {
  return generateClimbMap(state.seed, world, CLIMB_EVENTS).rows[r - 1].find(node => node.contentId === id);
}

function beforeResearch({ seed = 5, elite = false } = {}) {
  const initial = createClimb({ seed });
  const r = [3, 6].find(row => eventNode(initial, 'researcher', 'kiln', row));
  const { col } = eventNode(initial, 'researcher', 'kiln', r);
  const state = follow(initial, s => s.scene.kind === 'map' && s.scene.world === 'kiln' && climbReachable(s)[0]?.r === r,
    s => defaultPolicy(s, { elite }));
  return step(state, select(state, col));
}

const trade = (state, tier) => {
  const input = state.items.find(id => climbRelic(id)?.faction === 'furnace-kin' && climbRelic(id).rarity === tier);
  assert.ok(input, `${tier} available on real route`);
  assert.equal(currentClimbEvent(state).id, 'researcher');
  return verb(`trade-${tier}`, 'torg', input);
};

test('native union: exact keys, carry identity, route receipts and pending draft custody', () => {
  const base = createClimb();
  checkPoint(base, [verb('enter'), select, fightAction]);
  reject(base, [
    ['unknown union field', s => { s.v3 = {}; }], ['bad rules', s => { s.rules = 'w4.1'; }],
    ['unknown origin field', s => { s.origin.gold = 99; }], ['invalid HP', s => { s.hp = 79; }],
    ['unearned gold', s => { s.gold++; }], ['forged stars', s => { s.chaosByWorld.marsh = 6; }],
    ['preview before settlement', s => { s.scene = { kind: 'previewBoundary' }; }],
    ['Marsh without Kiln clearance', s => { s.floors.marsh.entered = true; s.revision = 100; }],
    ['unearned bound card', s => s.deck.push({ id: 'bound-kiln-3', cardId: 'kiln-brace-drill', upgraded: false })],
  ]);
  const pending = endFight(step(step(base, verb('enter')), verb('select-node', 'kiln:1:0')));
  assert.equal(pending.scene.kind, 'reward');
  const choice = climbReward(pending)[0];
  const claimed = checkPoint(pending, [verb('draft', null, choice), select]);
  assert.equal(claimed.deck.at(-1).cardId, choice);
  checkPoint(pending, [verb('extract'), verb('enter'), verb('draft', null, null)]);
  reject(pending, [
    ['duplicate terminal', s => tail(s).ops.push(['win'])], ['win without terminal', s => { tail(s).firstTerminal = null; }],
    ['misclassified pending draft', s => { s.scene = { kind: 'map', world: 'kiln' }; }],
    ['draft once then still pending', s => tail(s).ops.push(['draft', null])],
    ['row jump', s => { tail(s).r = 2; }], ['duplicate relic', s => s.items.push(s.items[0])],
    ['foreign hero card', s => {
      tail(s).ops.push(['draft', 'backstab']);
      s.deck.push({ id: `card-${s.nextCardId++}`, cardId: 'backstab', upgraded: false });
      s.scene = { kind: 'map', world: 'kiln' };
    }],
    ['same hero non-offer', s => {
      tail(s).ops.push(['draft', getHeroClass(s.heroId).classCards.find(card => !climbReward(s).includes(card.id)).id]);
      s.scene = { kind: 'map', world: 'kiln' };
    }],
  ]);
});

test('partial shop and defeat re-entry keep the exact admission slots and locked column', () => {
  const shop = follow(createClimb({ seed: 5 }), s => at(s, 'kiln', 4));
  const partial = step(shop, verb('buy', 'good'));
  const reopened = checkPoint(partial, [verb('extract'), verb('enter'), select]);
  assert.deepEqual(climbStock(reopened), climbStock(partial));
  assert.equal(resolveClimbVerb(reopened, 'buy', 'good').reasonKey, 'soldStockSlot');
  assert.throws(() => step(reopened, verb('buy', 'good')), /soldStockSlot/);
  reject(reopened, [
    ['spent slot receipt repeated', s => tail(s).ops.push(['buy', 'good'])],
    ['forged slot', s => { tail(s).ops[0][1] = 'relic-c'; }],
    ['receipt without payment', s => { s.gold += climbStock(partial)[0].price; }],
  ]);
  const second = follow(createClimb(), s => at(s, 'kiln', 2, 'fight'));
  reject(second, [['live locked sibling', s => { tail(s).col = 1; }, /RNG/]]);
  const loss = endFight(second, () => end);
  assert.equal(loss.scene.kind, 'base');
  assert.equal(loss.floors.kiln.rows.at(-1).firstTerminal, 'defeat');
  const retried = checkPoint(loss, [verb('enter'), select, fightAction]);
  assert.deepEqual(retried.scene.startRng, second.scene.startRng);
  assert.throws(() => step(step(loss, verb('enter')), verb('select-node', 'kiln:2:1')), /unreachableNode/);
});

test('real Common/Uncommon/Rare Researcher exchange receipts and strict strip custody', () => {
  for (const [seed, tier] of [[5, 'common'], [3, 'uncommon'], [46, 'rare']]) {
    const before = beforeResearch({ seed, elite: tier !== 'common' });
    const action = trade(before, tier);
    const after = checkPoint(before, [action]);
    const acquired = after.items.filter(id => !before.items.includes(id) && id !== strip);
    assert.equal(acquired.length, tier === 'rare' ? 2 : 1);
    assert.ok(acquired.every(id => climbRelic(id).faction === 'dwarven' && climbRelic(id).rarity === (tier === 'common' ? 'uncommon' : 'rare')));
    assert.ok(!after.items.includes(action.selection));
    assert.equal(after.items.filter(id => id === strip).length, 1);
    checkPoint(after, [select]);
    reject(after, [
      ['paid input retained', s => s.items.push(action.selection)], ['missing strip', s => { s.items = s.items.filter(id => id !== strip); }],
      ['duplicate strip', s => s.items.push(strip)],
      ['unearned Rare', s => s.items.push(CLIMB_RELICS.find(relic => relic.rarity === 'rare' && !s.items.includes(relic.id)).id)],
      ['wrong faction or tier', s => { s.items[s.items.indexOf(acquired[0])] = 'reed-strainer'; }],
      ['wrong event sibling', s => { tail(s).col ^= 1; }],
      ...(tier === 'rare' ? [['duplicate Rare within matching count', s => { s.items[s.items.indexOf(acquired[1])] = acquired[0]; }]] : []),
    ]);
  }
});

test('Hungover saves actual hand and discard, counts one defeat per node, and leaves an allocator gap', () => {
  let state = step(beforeResearch(), verb('share-a-drink', 'torg'));
  assert.ok(!state.items.includes(strip));
  const curseId = state.deck.at(-1).id;
  const curse = s => s.deck.find(card => card.id === curseId);
  reject(state, [['pre-cleared curse', s => s.deck.pop()], ['pre-ticked curse', s => { curse(s).combatsRemaining = 1; }]]);
  state = step(step(state, select(state)), verb('pass'));
  state = step(state, select(state));
  const has = (s, pile) => s.scene.combat?.[pile].some(card => card.id === curseId);
  state = follow(state, s => has(s, 'hand'), () => end);
  assert.deepEqual(state.scene.combat.hand.find(card => card.id === curseId), { id: curseId, cardId: 'hungover', upgraded: false });
  state = checkPoint(state, [end]);
  assert.ok(has(state, 'discardPile'));
  const loss = endFight(checkPoint(state, [end]), () => end);
  assert.equal(curse(loss).combatsRemaining, 1);
  assert.equal(curse(loss).lastCountedNode, 'kiln:5:0');
  const again = checkPoint(loss, [verb('enter'), select]);
  assert.equal(curse(endFight(again, () => end)).combatsRemaining, 1);
  state = endFight(again);
  state = step(state, verb('draft', null, null));
  state = step(step(state, select(state)), verb('pass'));
  state = step(state, select(state));
  const lastPlay = follow(state, s => step(s, fightAction(s)).scene.kind !== 'fight', fightAction);
  state = checkPoint(lastPlay, [fightAction]);
  assert.equal(state.scene.kind, 'reward');
  assert.equal(curse(state), undefined);
  assert.equal(state.nextCardId, Number(curseId.slice(5)) + 1);
  assert.equal(state.deck.length, state.nextCardId - 2);
  checkPoint(state, [s => verb('draft', null, climbReward(s)[0])]);
});

function kilnStopWith({ signed, stars }) {
  const before = beforeResearch();
  const result = step(before, signed ? trade(before, 'common') : verb('share-a-drink', 'torg'));
  return follow(result, s => s.scene.kind === 'stop' && s.scene.world === 'kiln', s => defaultPolicy(s, { deliver: stars === 6 }));
}

test('all four Kiln strip/ending combinations, paid service, and pending boss draft on the way to Marsh', () => {
  for (const signed of [false, true]) for (const stars of [0, 6]) {
    const stop = kilnStopWith({ signed, stars });
    assert.equal(stop.chaosByWorld.kiln, stars);
    assert.equal(stop.items.includes(strip), signed);
    assert.equal(kilnEnding(stop).senateSeat, signed && stars === 0);
    assert.equal(hasKilnSenateSeat(stop), signed && stars === 0);
    assert.equal(kilnEnding(stop).publicDisclosure, stars === 6);
    assert.equal(resolveClimbVerb(stop, 'attack', 'colossus').reasonKey, 'peacefulStop');
    assert.throws(() => step(stop, verb('attack', 'colossus')), /peacefulStop/);
    const service = stars === 0 ? verb('upgrade', 'runesmith', 'card-1') : verb('heal', 'keeper');
    const legal = ready(stop, service);
    if (stars === 0) assert.ok(legal);
    const next = checkPoint(stop, [...(legal ? [service] : []), verb('next-floor')]);
    assert.equal(next.hp, 80);
    if (legal) assert.equal(next.floors.kiln.stopServiceUsed, true);
    reject(stop, [['already-settled Attack receipt', s => s.floors.kiln.rows[10].ops.push(['attack', 'colossus'])]]);
  }
  const researcher = beforeResearch();
  const opening = follow(step(researcher, trade(researcher, 'common')), s => at(s, 'kiln', 11, 'fight'));
  const pending = endFight(opening);
  assert.equal(pending.chaosByWorld.kiln, 0);
  assert.equal(pending.scene.kind, 'reward');
  assert.equal(resolveClimbVerb(pending, 'next-floor').allowed, false);
  checkPoint(pending, [verb('extract'), verb('enter'), verb('draft', null, null), verb('next-floor')]);
  reject(pending, [['Marsh before boss draft', s => { s.floors.marsh.entered = true; }]]);
});

function marshBoss(seed = 0) {
  return follow(createClimb({ seed }), s => at(s, 'marsh', 11, 'fight'));
}

test('Marsh summon, Dazed, random starts and temporary instance budgets', () => {
  const opening = marshBoss();
  const summoned = checkPoint(opening, [end]);
  const { combat } = summoned.scene;
  assert.equal(combat.turn, 2);
  assert.equal(combat.enemies[1].definition.id, 'shard-minion');
  assert.ok([...combat.discardPile, ...combat.hand, ...combat.drawPile].some(card => card.cardId === 'dazed'));
  checkPoint(summoned, [fightAction, fightAction, fightAction]);
  reject(summoned, [
    ['wrong derived RNG', s => { s.scene.startRng.state ^= 1; }, /RNG/],
    ['invalid current RNG', s => { s.scene.combat.rng.state = 0x100000000; }, /RNG/],
    ['forged enemy catalog', s => { s.scene.combat.summons[0].maxHp++; }, /catalog/],
    ['extra summon over budget', s => {
      const c = s.scene.combat;
      c.enemies.push({ ...structuredClone(c.enemies[1]), id: `enemy-${c.nextEnemyId++}`, hp: 0 });
    }, /summon allocation/],
    ['extra Dazed over budget', s => {
      const c = s.scene.combat;
      c.discardPile.push({ id: `temp-${c.nextTempId++}`, cardId: 'dazed', upgraded: false });
    }, /injection/],
    ['uninjectable Cinder Burn', s => {
      const c = s.scene.combat;
      c.discardPile.push({ id: `temp-${c.nextTempId++}`, cardId: 'cinder-burn', upgraded: false });
    }, /uninjectable/],
    ['impossible live intent', s => { s.scene.combat.enemies[0].intentIndex++; }, /intent/],
  ]);
  const random = follow(createClimb({ seed: 1 }), s => s.scene.kind === 'fight' && s.scene.combat.enemies.some(e => e.definition.randomStart));
  checkPoint(random, [fightAction, end, fightAction]);
  reject(random, [['wrong random start', s => {
    const enemy = s.scene.combat.enemies.find(e => e.definition.randomStart);
    enemy.intentIndex = (enemy.intentIndex + 1) % enemy.definition.intents.length;
  }, /intent/]]);
});

// Deck-capacity route: take all drafts, both affordable face-up cards and a
// permanent-card outcome at each mystery door. Known seeds below pin the
// checkpoints; they are not part of the separately published sampling policy.
const cardEvents = {
  'last-cart': ['bind-brake', 'ore-cart'], 'two-aprons': ['attack', 'apprentice'], 'parts-drawer': ['return-stick', 'drawer'],
  ladle: ['carry-ration', 'cook'], hammer: ['learn-rhythm', 'steam-hammer'],
  'second-passenger': ['buy-shell', 'planks'], 'mirror-practice': ['attack', 'pupil'], 'sunken-case': ['take-dew', 'case'],
};
const priority = ['flash-boiler', 'backstab', 'quick-strain', 'bellows-stance'];
function capacityPolicy(state) {
  const { kind, world, r } = state.scene;
  const fallback = () => defaultPolicy(state, { elite: true });
  if (kind === 'reward') {
    const ids = climbReward(state);
    return verb('draft', null, ids.find(id => priority.includes(id)) ?? fallback().selection ?? ids[0]);
  }
  const nodes = climbReachable(state);
  if (nodes.length === 2 && nodes[0].type === 'event') {
    const row = generateClimbMap(state.seed, world, CLIMB_EVENTS).rows[nodes[0].r - 1];
    const choice = row.find(node => Object.hasOwn(cardEvents, node.contentId));
    if (choice) return verb('select-node', choice.id);
  }
  if (kind === 'node' && r === 4) {
    const cards = climbStock(state).filter(offer => offer.kind === 'card' && !offer.sold && offer.price <= state.gold);
    const card = cards.find(offer => priority.includes(offer.id)) ?? cards[0];
    return card ? verb('buy', card.slot) : verb('pass');
  }
  const event = currentClimbEvent(state);
  const options = event && cardEvents[event.id];
  if (options && ready(state, verb(...options))) return verb(...options);
  return fallback();
}

function stall(state) {
  const c = state.scene.combat;
  const summon = c.enemies.slice(1).find(enemy => enemy.hp > 0);
  const playable = c.hand.map(instance => ({ instance, def: getCardDefinition(c, instance) }))
    .filter(({ def }) => def.cost !== null && def.cost <= c.player.energy);
  const defense = playable.find(({ def }) => def.effects.some(effect => effect.type === 'retain-block')) ??
    playable.find(({ def }) => def.targetMode !== 'single-enemy' && !def.effects.some(e => e.type === 'attack' ||
      e.type === 'status' && ['poison', 'thorns'].includes(e.status)) && def.effects.some(e =>
      ['energy', 'draw', 'block', 'heal'].includes(e.type) || e.type === 'status' && ['dexterity', 'metallicize'].includes(e.status)));
  const attack = summon && playable.find(({ def }) => def.targetMode === 'single-enemy' && def.effects.some(e => e.type === 'attack'));
  return defense ? play(defense.instance) : attack ? play(attack.instance, summon.id) : end;
}

test('multiple Innates and a retained battle-only assist preserve opening order and legal piles', () => {
  const opening = follow(createClimb({ seed: 0, heroId: 'rogue' }), s => at(s, 'marsh', 3, 'fight'), s => {
    if (s.scene.world === 'marsh' && climbReachable(s)[0]?.type === 'event') return select(s, 1);
    if (at(s, 'marsh', 3)) return verb('attack', 'court-pilot');
    return capacityPolicy(s);
  });
  const { combat } = opening.scene;
  const [assist, ...hand] = combat.hand;
  assert.match(assist.cardId, /^assist-two-timetables-/);
  assert.ok(hand.filter(card => getCardDefinition(combat, card).flags.innate).length >= 2);
  assert.ok(!opening.deck.some(card => card.id === assist.id));
  const later = checkPoint(opening, [end, end]);
  assert.ok(later.scene.combat.hand.some(card => card.id === assist.id));
  const used = checkPoint(later, [play(assist)]);
  assert.ok(used.scene.combat.exhaustPile.some(card => card.id === assist.id));
  reject(later, ['drawPile', 'discardPile', 'powers'].map(pile => [`assist in ${pile}`, s => {
    const combat = s.scene.combat;
    const index = combat.hand.findIndex(card => card.id === assist.id);
    combat[pile].push(...combat.hand.splice(index, 1));
  }, /assist pile/]));
  reject(opening, [['changed intact opening RNG', s => { s.scene.combat.rng.state ^= 1; }, /RNG|opening/]]);
});

test('legal high-energy Flash Boiler plus Shift Clock and exact combat cards/modifiers', () => {
  const opening = follow(createClimb({ seed: 3, heroId: 'rogue' }), s => at(s, 'marsh', 2, 'fight'), capacityPolicy);
  const { combat } = opening.scene;
  const flash = combat.hand.find(card => card.cardId === 'flash-boiler');
  assert.ok(flash);
  assert.ok(combat.modifiers.some(relic => relic.id === 'shift-clock'));
  assert.equal(combat.player.energy, combat.player.maxEnergy + 1);
  const high = checkPoint(opening, [play(flash)]);
  assert.equal(high.scene.combat.player.energy, combat.player.energy + (flash.upgraded ? 2 : 1));
  checkPoint(high, [fightAction, end]);
  reject(opening, [['unplayed energy card cannot grant Energy', s => { s.scene.combat.player.energy++; }, /energy/]]);
  reject(high, [
    ['forged energy', s => { s.scene.combat.player.energy++; }, /energy/],
    ['forged modifier hook', s => { s.scene.combat.modifiers.find(r => r.id === 'shift-clock').hooks.onCombatStart[0].amount++; }, /modifiers/],
    ['forged foreign card catalog', s => { s.scene.combat.cards.push(getHeroClass('warrior').classCards[0]); }, /catalog/],
    ['zero status', s => { s.scene.combat.player.statuses.weak = 0; }, /zero status/],
  ]);
});

test('exact maximal native card allocation, five stock slots, and 80-turn combat stay well under 1 MiB', () => {
  const initial = createClimb({ seed: 2, heroId: 'rogue' });
  const firstShop = follow(initial, s => at(s, 'kiln', 4), capacityPolicy);
  const secondShop = follow(firstShop, s => at(s, 'marsh', 4), capacityPolicy);
  for (const shop of [firstShop, secondShop]) {
    const stock = climbStock(shop);
    assert.equal(stock.length, 5);
    assert.ok(stock.every(offer => offer.id && !offer.sold));
    checkPoint(shop, [capacityPolicy, capacityPolicy, verb('pass')]);
  }
  const limited = follow(createClimb({ seed: 1, heroId: 'rogue' }), s => at(s, 'marsh', 4), capacityPolicy);
  const empty = climbStock(limited).find(offer => !offer.id);
  assert.ok(empty);
  assert.equal(resolveClimbVerb(limited, 'buy', empty.slot).reasonKey, 'emptyStockSlot');
  reject(limited, [['forged purchase of empty stock', s => tail(s).ops.push(['buy', empty.slot])]]);
  const opening = follow(secondShop, s => at(s, 'marsh', 9, 'fight'), capacityPolicy);
  const longest = follow(opening, s => s.scene.combat?.turn === 80, stall);
  assert.equal(longest.scene.kind, 'fight');
  assert.ok(longest.scene.combat.powers.length > 0);
  checkPoint(longest, [stall, stall, stall]);
  const final = follow(longest, s => s.scene.kind === 'previewBoundary', capacityPolicy);
  const max = getHeroClass('rogue').starterDeck.length + 12 + 4 + 4;
  assert.equal(final.deck.length, max);
  assert.equal(final.nextCardId, max + 1);
  const sizes = [firstShop, secondShop, longest, final].map(s => new TextEncoder().encode(serializeClimb(s)).length);
  assert.ok(Math.max(...sizes) < CLIMB_SNAPSHOT_LIMIT / 8);
  console.log(`Codec stress: ${max} permanent cards, 5/5 slots per shop, turn ${longest.scene.combat.turn}, max ${Math.max(...sizes)} UTF-8 bytes`);
});

test('Deliver uses the reachable aid suffix, including an abandoned or defeated Duel', () => {
  function route(state) {
    const nodes = climbReachable(state);
    if (state.scene.world === 'marsh' && nodes[0]?.type === 'event') return select(state, nodes[0].r === 3 ? 1 : 0);
    const event = currentClimbEvent(state);
    if (state.scene.world === 'marsh' && event) {
      const person = event.cast.find(person => person.aidSide === 'order');
      return verb(`aid-${person.id}`, person.id);
    }
    return defaultPolicy(state, { deliver: true });
  }
  const afterAid = follow(createClimb(), s => s.scene.world === 'marsh' && s.scene.kind === 'map' &&
    s.floors.marsh.rows.length === 3 && s.floors.marsh.rows[2].ops.length > 0, route);
  const all = follow(afterAid, s => at(s, 'marsh', 11), route);
  const suffix = follow(step(afterAid, verb('extract')), s => at(s, 'marsh', 11), route);
  assert.equal(climbQuotes(all, 'marsh').deliver.gold, 40);
  assert.equal(climbQuotes(suffix, 'marsh').deliver.gold, 35);
  const bound = card => card.id.startsWith('bound-');
  assert.deepEqual(suffix.deck.filter(bound).map(card => card.id), ['bound-marsh-6']);
  reject(suffix, [['non-suffix bound inventory', s => {
    s.deck = s.deck.filter(card => !bound(card));
    const older = all.deck.find(card => card.id === 'bound-marsh-3');
    s.deck.splice(all.deck.indexOf(older), 0, older);
  }]]);
  const deliver = verb('deliver', 'prism-socket');
  for (const before of [all, suffix]) {
    const stop = checkPoint(before, [deliver]);
    assert.equal(stop.gold, before.gold - climbQuotes(before, 'marsh').deliver.gold);
    assert.ok(!stop.deck.some(bound));
    checkPoint(stop, [verb('upgrade', 'lapidary', 'card-1'), verb('next-floor'), verb('extract')]);
    reject(stop, [['unreachable tribute quote (not a suffix)', s => { s.gold += 3; }]]);
  }
  const abandoned = step(all, verb('attack', 'sovereign'));
  const loss = endFight(abandoned, () => end);
  assert.equal(loss.scene.kind, 'base');
  const reentry = [verb('enter'), verb('next-floor'), select];
  for (const before of [step(abandoned, verb('extract')), loss]) {
    const stop = checkPoint(before, [...reentry, deliver, verb('next-floor')]);
    assert.equal(stop.chaosByWorld.marsh, 6);
    assert.equal(stop.gold, before.gold - 30);
  }
});

function keyed(raw = null) {
  let bytes = raw;
  let writes = 0;
  let meta;
  let queued = Promise.resolve();
  const storage = {
    getItem(key) { assert.equal(key, WORLDS_SAVE_KEY); return bytes; },
    setItem(key, value) { assert.equal(key, WORLDS_SAVE_KEY); bytes = value; writes++; },
  };
  const exclusive = task => {
    const turn = queued.then(() => task(meta, next => { meta = next; }));
    queued = turn.catch(() => {});
    return turn;
  };
  return { get raw() { return bytes; }, get writes() { return writes; }, open: () => openCoordinatedWorldsClimbSlot(storage, exclusive) };
}
const envelope = snapshot => JSON.stringify({ revision: '1-2-3-4', snapshot });
const fixtures = version => {
  const folder = new URL(`../fixtures/worlds-v${version}/`, import.meta.url);
  return readdirSync(folder).filter(file => file.endsWith('.json')).map(file => [file, readFileSync(new URL(file, folder), 'utf8')]);
};
const capture = name => fixtures(3).find(([file]) => file === `${name}.json`)[1];

function oldAction(v3) {
  const { kind, world } = v3.scene;
  if (kind === 'sceneCombat' || kind === 'duel') return fightAction(v3);
  if (kind === 'room') {
    const cipher = currentRoom(v3)?.choices?.decrypt;
    if (cipher && !v3.items.includes(strip)) return verb('decrypt', cipher.targetId, 'short-short-long');
    return verb('pass');
  }
  assert.equal(kind, 'endpoint');
  const id = world === 'kiln' ? 'colossus' : 'sovereign';
  return resolveWorldVerb(v3, 'attack', id).allowed ? verb('attack', id) : verb('duel', id);
}

test('all 15 pinned historical captures are read-only; real v3 continuation publishes one revision into native', async () => {
  const counts = [];
  for (const version of [1, 2, 3]) {
    counts.push(fixtures(version).length);
    for (const [name, snapshot] of fixtures(version)) {
      const label = `v${version}/${name}`;
      const old = decodeV3(snapshot);
      if (version === 3) assert.equal(serializeV3(old.state), snapshot.trimEnd(), label);
      const raw = envelope(snapshot);
      const store = keyed(raw);
      const slot = await store.open();
      assert.ok(!slot.run.recovery, label);
      assert.deepEqual(slot.run.migration, old.migration, label);
      assert.equal(store.raw, raw, label);
      assert.equal(store.writes, 0, label);
      let current = slot.run.state;
      let expected = old.state;
      assert.equal(campaign(current).revision, expected.revision, label);
      if (version === 1) {
        const pay = ['kiln-senate-seat.json', 'marsh-contested.json', 'mid-duel.json'].includes(name) ? 60 : 0;
        assert.equal(slot.run.migration.onwardTravelPay, pay, label);
      }
      let commands = 0;
      while (current.mode === 'bridge') {
        assert.ok(++commands < 150, label);
        const action = oldAction(expected);
        assert.deepEqual(current.v3, expected, label);
        const reports = [[], []];
        const resumed = deserializeClimb(serializeClimb(current));
        expected = dispatchV3(expected, command(current, action), effect => reports[0].push(effect));
        current = step(current, action, effect => reports[1].push(effect));
        assert.deepEqual(reports[1], reports[0], label);
        assert.equal(serializeClimb(current), serializeClimb(step(resumed, action)), label);
        assert.equal(campaign(current).revision, expected.revision, label);
        if (current.mode === 'bridge') assert.equal(await slot.commit(current), 'saved', label);
      }
      assert.equal(current.mode, 'climb', label);
      assert.deepEqual(current.origin, { kind: 'carry', v3: expected }, label);
      for (const field of ['scene', 'hp', 'gold', 'deck', 'nextCardId', 'items', 'chaosByWorld', 'seed']) {
        assert.deepEqual(current[field], expected[field], `${label} ${field}`);
      }
      for (const floor of Object.values(current.floors)) assert.deepEqual(floor.rows, [], label);
      if (name.includes('seat') || name === 'settled.json' || name === 'duel.json') assert.ok(hasKilnSenateSeat(current), label);
      if (name === 'preview.json') assert.deepEqual(current.scene, { kind: 'previewBoundary' });
      if (commands) {
        const prev = worldsClimbCodec.decode(store.raw).run.state;
        assert.equal(campaign(prev).revision, current.revision - 1, label);
        assert.equal(await slot.commit(current), 'saved', label);
        assert.equal(store.writes, commands, label);
        assert.deepEqual((await store.open()).run.state, current, label);
      } else {
        assert.equal(store.raw, raw, label);
        const action = verb(current.scene.kind === 'base' ? 'enter' : 'extract');
        const ordinary = checkPoint(current, [action]);
        assert.equal(ordinary.revision, current.revision + 1);
        assert.equal(await slot.commit(ordinary), 'saved', label);
        assert.equal(store.writes, 1, label);
      }
    }
  }
  assert.deepEqual(counts, [5, 4, 6]);
});

test('carry is a pinned boundary, not a grant; a historical contested strip survives native trade once', () => {
  const safe = decodeWorldsV4Snapshot(capture('settled')).state;
  reject(safe, [
    ['carry identity changed', s => { s.campaignId = 'different'; }],
    ['carry revision before baseline', s => { s.revision--; }],
    ['carry travel pay claimed again', s => { s.gold += 60; }],
    ['carry old seizures dropped', s => { delete s.origin.v3.seizedByWorld; }],
    ['carry at unsafe origin', s => { s.origin.v3 = JSON.parse(capture('duel')); }],
  ]);
  assert.throws(() => serializeClimb({ schema: 'worlds/4', mode: 'bridge', v3: JSON.parse(capture('settled')) }), /active expedition/);
  assert.throws(() => serializeClimb({ ...decodeWorldsV4Snapshot(capture('scene-assist')).state, gold: 0 }), /unknown field/);
  const old = fixtures(1).find(([name]) => name === 'exchange-strip.json')[1];
  const carry = checkPoint(decodeWorldsV4Snapshot(old).state, [verb('extract')]);
  assert.deepEqual(carry.items, [strip]);
  assert.equal(carry.chaosByWorld.kiln, 3);
  // Seed 3 offers both the old cipher desk and a native Researcher door.
  const v3Step = (state, action) => dispatchV3(state, { ...action, campaignId: state.campaignId, revision: state.revision });
  let v3 = v3Step(createV3({ seed: 3 }), verb('enter'));
  for (let i = 0; i < 60 && !currentRoom(v3)?.choices.decrypt; i++) {
    if (v3.scene.kind === 'base') v3 = v3Step(v3, verb('enter'));
    else if (v3.scene.kind === 'endpoint') v3 = v3Step(v3, verb('extract'));
    else v3 = v3Step(v3, verb('pass'));
  }
  const cipher = currentRoom(v3).choices.decrypt;
  const signed = v3Step(v3, verb('decrypt', cipher.targetId, 'short-short-long'));
  const native = checkPoint(decodeWorldsV4Snapshot(serializeV3(signed)).state, [verb('extract')]);
  const researcher = follow(native, s => currentClimbEvent(s)?.id === 'researcher');
  assert.ok(researcher.items.includes(strip));
  const after = checkPoint(researcher, [trade(researcher, 'common')]);
  assert.equal(after.items.filter(id => id === strip).length, 1);
});

test('UTF-8 limit and corrupt-byte recovery preserve last good keyed bytes on encode failure', async () => {
  const fresh = createClimb();
  const valid = serializeClimb(fresh);
  assert.deepEqual(deserializeClimb(valid.padEnd(CLIMB_SNAPSHOT_LIMIT, ' ')), fresh);
  assert.throws(() => deserializeClimb(valid.padEnd(CLIMB_SNAPSHOT_LIMIT + 1, ' ')), /1 MiB/);
  const forged = { ...fresh, oversized: '炉'.repeat(350000) };
  const multibyte = JSON.stringify(forged);
  assert.ok(multibyte.length < CLIMB_SNAPSHOT_LIMIT && new TextEncoder().encode(multibyte).length > CLIMB_SNAPSHOT_LIMIT);
  assert.throws(() => decodeWorldsV4Snapshot(multibyte), /1 MiB/);
  assert.throws(() => serializeClimb(forged), /1 MiB/);
  const store = keyed();
  const slot = await store.open();
  assert.equal(await slot.commit(fresh), 'saved');
  const lastGood = store.raw;
  assert.equal(await slot.commit(forged), 'failed');
  assert.equal(await slot.commit({ ...fresh, gold: 99999 }), 'failed');
  assert.equal(store.raw, lastGood);
  assert.equal(store.writes, 1);
  assert.equal(await slot.commit(step(fresh, verb('enter'))), 'saved');

  const rawV1 = JSON.parse(fixtures(1)[0][1]);
  for (const corrupt of ['not JSON', envelope(JSON.stringify({ ...rawV1, gold: 9999 })), envelope(multibyte),
    JSON.stringify({ revision: '4294967296-2-3-4', snapshot: valid }), JSON.stringify({ revision: '1-2-3-4', snapshot: valid, extra: true })]) {
    const store = keyed(corrupt);
    const slot = await store.open();
    assert.deepEqual(slot.run, { state: null, recovery: true });
    assert.equal(await slot.commit(fresh), 'recovery');
    assert.equal(store.raw, corrupt);
    assert.equal(store.writes, 0);
    assert.equal(await slot.commit(fresh, undefined, undefined, { replace: true }), 'saved');
    assert.equal(store.writes, 1);
    assert.deepEqual((await store.open()).run.state, fresh);
  }
});

test('coordinated tabs publish an exchange, last hit, draft and final curse tick at most once each', async () => {
  const race = async (state, action) => {
    const store = keyed(worldsClimbCodec.encode(state));
    const [a, b] = await Promise.all([store.open(), store.open()]);
    const nextA = step(a.run.state, action);
    const nextB = step(b.run.state, action);
    assert.deepEqual((await Promise.all([a.commit(nextA), b.commit(nextB)])).sort(), ['saved', 'stale']);
    assert.equal(store.writes, 1);
    const reloaded = (await store.open()).run.state;
    assert.equal(reloaded.revision, state.revision + 1);
    assert.deepEqual(reloaded, nextA);
    assert.equal(await b.commit(nextB), 'stale');
    return reloaded;
  };
  const researcher = beforeResearch();
  const exchanged = await race(researcher, trade(researcher, 'common'));
  assert.equal(exchanged.items.filter(id => id === strip).length, 1);
  let drink = step(researcher, verb('share-a-drink', 'torg'));
  const runToHit = (state, r) => follow(state, s => at(s, 'kiln', r, 'fight') && step(s, fightAction(s)).scene.kind === 'reward');
  const first = runToHit(drink, 5);
  const pending = await race(first, fightAction(first));
  assert.equal(pending.deck.find(card => card.cardId === 'hungover').combatsRemaining, 1);
  drink = await race(pending, verb('draft', null, climbReward(pending)[0]));
  const second = runToHit(drink, 7);
  const cleared = await race(second, fightAction(second));
  assert.equal(cleared.deck.some(card => card.cardId === 'hungover'), false);
});