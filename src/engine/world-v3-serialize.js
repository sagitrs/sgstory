import { createRng, validateRngState } from './rng.js';
import { array, check, integer, shape, validateStatuses } from './types.js';
import {
  activeExpedition, boundInstanceId, CAMPAIGN_GOLD, dealRoom, deliveryGood, duelSetup, eligibleSubsets, emptySeizures,
  expeditionWorld, isSettled, legacyDealIds, MAX_WORLD_REVISION, ONWARD_TRAVEL_PAY, ownsSeizurePrize, planAttack, POOL_WORLD_IDS,
  sceneCombatSetup, seededOffer, seizurePrize, startSceneCombat, startWorldDuel, validCampaignId, validWorldSeed, WORLDS_SCHEMA,
} from './world-v3.js';
import { WORLDS_SCHEMA as V2_SCHEMA } from './world-pool.js';
import { decodeWorldsSnapshot as decodeV2, validateWorlds as validateV2 } from './world-pool-serialize.js';
import { getCardDefinition } from './effects.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { EXPEDITION_EVENT_POOLS } from '../worlds/expedition-event-pools.js';
import { getHeroClass } from '../worlds/heroes.js';

// Keep the v2 codec pinned for migration. These campaign checks retain its
// route/custody rules, with new bounds for combat origins and seized prizes.
const require = (ok, why) => check(ok, 'worlds snapshot', why);
const between = (n, lo, hi) => Number.isSafeInteger(n) && n >= lo && n <= hi;
const plain = value => value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value));
function exact(value, expected) {
  if (value === expected) return true;
  if (Array.isArray(expected) ? !Array.isArray(value) : !plain(expected) || !plain(value)) return false;
  const keys = Reflect.ownKeys(expected);
  return Reflect.ownKeys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key) && exact(value[key], expected[key]));
}

function list(value, path, min, max) {
  array(value, path, min, max);
  check(Reflect.ownKeys(value).length === value.length + 1, path, 'unexpected array field');
}

const sceneFields = {
  base: [], room: ['world', 'index'], endpoint: ['world'], duel: ['world', 'side', 'combat'],
  sceneCombat: ['world', 'index', 'targetId', 'entryHP', 'combat'], stop: ['world'], previewBoundary: [],
};

const STRIP = 'furnace-cipher-log';
const activeSteps = { room: 1, sceneCombat: 2, endpoint: 4, duel: 5 };
// Seizing takes a start and a win. Like buying the good, it accounts for one
// publication beyond room advancement. Count a seized good only once.
const extraPublications = ({ items, chaosByWorld: stars, seizedByWorld }) => Number(items.includes(STRIP)) +
  POOL_WORLD_IDS.filter(id => items.includes(deliveryGood(id)) || stars[id] === 6).length +
  POOL_WORLD_IDS.filter(id => ['relic', 'specialty'].includes(seizedByWorld[id])).length;
const hasSlot = scene => scene.kind === 'room' || scene.kind === 'sceneCombat';

function validateScene(state) {
  const { scene, chaosByWorld: stars, revision } = state;
  shape(stars, POOL_WORLD_IDS, [], 'worlds chaos');
  require(POOL_WORLD_IDS.every(id => stars[id] === 3 || isSettled(stars[id])) &&
    (!isSettled(stars.marsh) || isSettled(stars.kiln)), 'world chaos or predecessor reachability');
  require(typeof scene?.kind === 'string' && Object.hasOwn(sceneFields, scene.kind), 'scene kind');
  shape(scene, ['kind', ...sceneFields[scene.kind]], [], 'worlds scene');
  const settledCount = POOL_WORLD_IDS.filter(id => isSettled(stars[id])).length;
  const publications = extraPublications(state);
  require(revision >= 5 * settledCount + publications, 'settlement or item revision');
  if (scene.kind === 'previewBoundary') require(settledCount === 2 && revision >= 11 + publications, 'preview reachability');
  if (scene.kind === 'base' && (settledCount || publications)) {
    require(revision >= 5 * settledCount + publications + (settledCount ? 1 : 2), 'base reachability');
  }
  if (!sceneFields[scene.kind].includes('world')) return;
  const world = expeditionWorld(EXPEDITION_WORLDS, scene.world);
  require(world && (world.id === 'kiln' || isSettled(stars.kiln)) &&
    (scene.kind === 'stop' ? isSettled(stars[world.id]) : stars[world.id] === 3), 'scene chaos or predecessor reachability');
  if (hasSlot(scene)) integer(scene.index, 'worlds room index', 0, 2);
  if (activeExpedition(scene)) require(revision >= 5 * settledCount + publications + activeSteps[scene.kind] + (scene.index ?? 0), 'scene revision');
  return world;
}

function validateDeal(state) {
  const { deal, scene, items, chaosByWorld: stars } = state;
  const active = activeExpedition(scene);
  if (deal === null) return require(!active, 'missing active deal');
  shape(deal, ['world', 'layout', 'ids'], [], 'worlds deal');
  require(POOL_WORLD_IDS.includes(deal.world) && stars[deal.world] === 3 &&
    (deal.world === 'kiln' || isSettled(stars.kiln)), 'deal world reachability');
  require(active ? deal.world === scene.world : scene.kind === 'base' ||
    (scene.kind === 'stop' && scene.world === 'kiln' && deal.world === 'marsh'), 'deal scene');
  const entryOffset = (deal.world === 'marsh' ? 5 : 0) + extraPublications(state);
  const routeSteps = active ? activeSteps[scene.kind] + (scene.index ?? 0) : scene.kind === 'base' ? 2 : 3;
  // A retained deal requires at least entry + departure (and re-entry for a stop).
  require(state.revision >= entryOffset + routeSteps, 'deal revision');
  list(deal.ids, 'worlds deal ids', 3, 3);
  if (deal.layout === 'legacy1') {
    require(exact(deal.ids, legacyDealIds(deal.world)), 'legacy deal ids');
  } else {
    require(deal.layout === 'pool' && new Set(deal.ids).size === 3, 'deal layout or duplicate ids');
    const hasGood = items.includes(deliveryGood(deal.world));
    const supplyIndex = deal.ids.findIndex((_, index) => dealRoom(deal, index)?.supply);
    const withoutSupply = supplyIndex === -1;
    require((!withoutSupply || hasGood) &&
      eligibleSubsets(deal.world, withoutSupply).some(subset => subset.every(id => deal.ids.includes(id))), 'deal subset');
    if (withoutSupply) {
      // The good must have been bought on a previous visit, costing an
      // additional entry and departure beyond the purchase publication.
      require(state.revision >= entryOffset + routeSteps + 2, 'carried-good deal revision');
    } else if (hasGood) {
      const fromCombat = state.seizedByWorld[deal.world] === 'good';
      if (hasSlot(scene)) require(scene.index >= supplyIndex + Number(fromCombat), 'good before supply completion');
      if (!active) require(state.revision >= entryOffset + routeSteps + supplyIndex + Number(fromCombat), 'supply claim revision');
    }
  }
}

function validateDeck(state, hero, world) {
  const { deck, scene, nextCardId, deal } = state;
  const starterCount = hero.starterDeck.length;
  const cursor = hasSlot(scene) ? scene.index : activeExpedition(scene) ? 3 : 0;
  const sources = Array.from({ length: cursor }, (_, i) => i).filter(index => {
    const room = dealRoom(deal, index);
    return room?.choices?.aid || room?.kind === 'aid';
  });
  list(deck, 'worlds deck', starterCount, starterCount + 2 + sources.length);
  require(between(nextCardId, starterCount + 1, starterCount + 3) &&
    nextCardId - 1 <= deck.length && deck.length - (nextCardId - 1) <= Math.min(2, sources.length), 'permanent card allocator or aid count');
  const specials = new Set();
  let spend = 0;
  hero.starterDeck.forEach((starter, i) => {
    const { upgraded } = deck[i] ?? {};
    require(typeof upgraded === 'boolean' && exact(deck[i], { ...starter, upgraded }) &&
      (!upgraded || hero.starterCards.some(def => def.id === starter.cardId && def.upgrade)), 'starter card instance');
    if (upgraded) spend += 20;
  });
  for (let i = starterCount; i < nextCardId - 1; i++) {
    const instance = deck[i];
    const owner = POOL_WORLD_IDS.find(id => EXPEDITION_EVENT_POOLS[id].specialty.some(({ def }) => def.id === instance?.cardId));
    require(owner && !specials.has(owner) && deal?.layout !== 'legacy1' &&
      (owner === 'kiln' ? !specials.has('marsh') : isSettled(state.chaosByWorld.kiln)), 'specialty custody or reachability');
    const { def, cost } = seededOffer(state, owner, 'specialty');
    const { upgraded } = instance;
    require(typeof upgraded === 'boolean' && (!upgraded || def.upgrade) &&
      exact(instance, { id: `card-${i + 1}`, cardId: def.id, upgraded }), 'specialty offer or instance');
    specials.add(owner);
    spend += cost + (upgraded ? 20 : 0);
  }
  let lastSource = -1;
  for (const instance of deck.slice(nextCardId - 1)) {
    const skill = world.boundSkills.find(skill => skill.card.id === instance?.cardId);
    const source = sources.find(index => instance?.id === boundInstanceId(world.id, index));
    require(skill?.ownerWorld === world.id && source > lastSource &&
      exact(instance, { id: instance.id, cardId: skill.card.id, upgraded: false }), 'floor-bound card owner, source or instance');
    lastSource = source;
  }
  return spend;
}

function validateItems(state) {
  const { items, chaosByWorld: stars, deal } = state;
  list(items, 'worlds items', 0, 5);
  const allowed = new Set([STRIP]);
  let spend = 0;
  for (const world of POOL_WORLD_IDS) {
    if (world !== 'kiln' && !isSettled(stars.kiln)) break;
    const market = EXPEDITION_WORLDS[world].rooms[1];
    if (stars[world] !== 6) allowed.add(market.itemId);
    // A chaos settlement consumes the good and pays at least the two-aid quote.
    if (stars[world] === 6) {
      const { base, step } = EXPEDITION_WORLDS[world].endpoint.chaos;
      spend += market.cost + base - 2 * step;
    } else if (items.includes(market.itemId)) spend += market.cost;
    if (deal?.layout !== 'legacy1') {
      const { def, cost } = seededOffer(state, world, 'relic');
      allowed.add(def.id);
      if (items.includes(def.id)) spend += cost;
    }
  }
  require(new Set(items).size === items.length && items.every(item => allowed.has(item)), 'item custody or reachability');
  return spend;
}

function seizureDiscount(state) {
  const { seizedByWorld, chaosByWorld: stars, deal, revision, scene } = state;
  let discount = 0;
  for (const world of POOL_WORLD_IDS) {
    const kind = seizedByWorld[world];
    if (kind === null) continue;
    require(deal?.layout !== 'legacy1' && (world === 'kiln' || isSettled(stars.kiln)) &&
      (isSettled(stars[world]) || deal?.world === world), 'seizure reachability');
    require(revision >= (world === 'kiln' ? 3 : 8) + Number(scene.kind === 'base'), 'seizure revision');
    const prize = seizurePrize(state, world, kind);
    require(ownsSeizurePrize(state, prize) || (kind === 'good' && stars[world] === 6), 'seizure custody');
    // The good's original price is the only part waived even when consumed.
    // Specialty upgrades and minimum endpoint tribute are still charged.
    discount += prize.cost;
  }
  return discount;
}

const actorFields = ['id', 'hp', 'maxHp', 'block', 'statuses'];
function validateActor(actor) {
  integer(actor.block, 'duel block');
  validateStatuses(actor.statuses, 'duel statuses');
  require(Object.values(actor.statuses).every(amount => amount !== 0), 'zero status');
}

const effectsOf = def => def.intents.flatMap(intent => intent.effects);

// Max allocations over a cyclic intent sequence. A dead actor may have acted
// fewer times; a summoned actor cannot act in the round that creates it.
function intentBudget(def, turns, type, key, id) {
  const counts = def.intents.map(intent => intent.effects.reduce((n, effect) =>
    n + (effect.type === type && effect[key] === id ? effect.amount ?? 1 : 0), 0));
  const cycles = Math.floor(turns / counts.length);
  const tail = turns % counts.length;
  const maxTail = def.randomStart ? Math.max(...counts.map((_, i) =>
    counts.concat(counts).slice(i, i + tail).reduce((a, b) => a + b, 0))) : counts.slice(0, tail).reduce((a, b) => a + b, 0);
  return cycles * counts.reduce((a, b) => a + b, 0) + maxTail;
}

function validateEnemies(c, encounter, label) {
  const initial = encounter.enemies;
  const summonDefs = encounter.summons ?? [];
  list(c.enemies, `${label} enemies`, initial.length, c.turn === 1 || !summonDefs.length ? initial.length : undefined);
  require(c.nextEnemyId === c.enemies.length + 1, `${label} enemy allocator`);
  const summonable = new Set();
  c.enemies.forEach((enemy, i) => {
    shape(enemy, [...actorFields, 'definition', 'intentIndex'], [], `${label} enemy`);
    const def = initial[i] ?? summonDefs.find(candidate => candidate.id === enemy.definition?.id && summonable.has(candidate.id));
    require(def && enemy.id === `enemy-${i + 1}` && exact(enemy.definition, def) &&
      enemy.maxHp === def.maxHp && between(enemy.hp, 0, def.maxHp), `${label} enemy definition or HP`);
    validateActor(enemy);
    const current = (c.turn - 1) % def.intents.length;
    require(between(enemy.intentIndex, 0, def.intents.length - 1) && (i >= initial.length || def.randomStart ||
      (enemy.hp > 0 ? enemy.intentIndex === current : enemy.intentIndex < c.turn)), `${label} enemy intent`);
    for (const effect of effectsOf(def)) if (effect.type === 'summon') summonable.add(effect.enemyId);
  });
  const living = c.enemies.filter(enemy => enemy.hp > 0).length;
  require(between(living, 1, Math.max(3, initial.length)), 'duel living enemy count');

  const allocationBudget = (type, key, id) => c.enemies.reduce((n, { definition }, i) =>
    n + intentBudget(definition, Math.max(0, c.turn - (i < initial.length ? 1 : 2)), type, key, id), 0);
  for (const { id } of summonDefs) {
    const count = c.enemies.slice(initial.length).filter(enemy => enemy.definition.id === id).length;
    require(count <= allocationBudget('summon', 'enemyId', id), 'duel summon allocation');
  }
  return allocationBudget;
}

function validatePiles(state, injectable, allocationBudget, label, assist) {
  const c = state.scene.combat;
  const piles = ['hand', 'drawPile', 'discardPile', 'exhaustPile', 'powers'];
  for (const pile of piles) list(c[pile], `${label} ${pile}`);
  require(c.hand.length <= c.player.maxHandSize, `${label} hand size`);
  integer(c.nextTempId, `${label} temporary card allocator`, 1);
  const instances = piles.flatMap(pile => c[pile]);
  // An assist is one canonical local instance, not a temp allocation.
  const localDeck = assist ? [...state.deck, assist] : state.deck;
  require(instances.length - localDeck.length === c.nextTempId - 1, `${label} pile conservation`);
  const owned = new Map(localDeck.map(instance => [instance.id, instance]));
  const seen = new Set();
  const tempCounts = new Map();
  for (const card of instances) {
    shape(card, ['id', 'cardId', 'upgraded'], [], `${label} card instance`);
    require(!seen.has(card.id), `${label} duplicate card instance`);
    seen.add(card.id);
    if (owned.has(card.id)) {
      require(exact(card, owned.get(card.id)), `${label} owned or assist card instance`);
    } else {
      const match = typeof card.id === 'string' && /^temp-([1-9]\d*)$/.exec(card.id);
      require(match && between(Number(match[1]), 1, c.nextTempId - 1) && card.upgraded === false &&
        injectable.has(card.cardId), `${label} temporary card instance`);
      tempCounts.set(card.cardId, (tempCounts.get(card.cardId) ?? 0) + 1);
    }
  }
  require(localDeck.every(card => seen.has(card.id)), `${label} missing owned or assist card`);
  for (const [id, count] of tempCounts) require(count <= allocationBudget('add-card', 'cardId', id), `${label} injection allocation`);
  require(c.powers.every(card => getCardDefinition(c, card).type === 'power') &&
    c.exhaustPile.every(card => {
      const def = getCardDefinition(c, card);
      return def.flags.ethereal || (def.flags.exhaust && def.type !== 'power');
    }), `${label} exhaust or power pile`);
  if (assist && c.turn === 1) require(c.hand.some(card => card.id === assist.id) || c.exhaustPile.some(card => card.id === assist.id),
    'scene combat Turn 1 assist placement');
}

function validateCombat(state, hero, label, { encounter, cards, injectable, modifiers, assist }, replayOpening, maxTurns) {
  const { combat: c } = state.scene;
  shape(c, ['phase', 'turn', 'rng', 'player', 'enemies', 'nextEnemyId', 'nextTempId', 'hand', 'drawPile',
    'discardPile', 'exhaustPile', 'powers', 'cards', 'modifiers', 'summons'], [], `${label} combat`);
  require(c.phase === 'player' && exact(c.rng, state.rng) && between(c.turn, 1, maxTurns) &&
    exact(c.cards, cards) && exact(c.modifiers, modifiers) && exact(c.summons, encounter.summons ?? []), `${label} combat catalog or phase`);

  const { maxHp, maxEnergy, maxHandSize, drawPerTurn } = hero;
  const stats = { hp: state.hp, maxHp, maxEnergy, maxHandSize, drawPerTurn };
  shape(c.player, [...actorFields, 'maxEnergy', 'maxHandSize', 'drawPerTurn', 'energy', 'retainBlock'], [], `${label} player`);
  require(c.player.id === 'player' && Object.entries(stats).every(([key, value]) => c.player[key] === value) &&
    between(c.player.energy, 0, maxEnergy) && c.player.retainBlock === false, `${label} player resources`);
  validateActor(c.player);
  const allocationBudget = validateEnemies(c, encounter, label);
  validatePiles(state, injectable, allocationBudget, label, assist);

  // Before the first play, no starter or bound card has left the opening
  // hand for discard, exhaust or powers. Check the untouched actors exactly.
  if (c.turn === 1 && !c.discardPile.length && !c.exhaustPile.length && !c.powers.length) {
    // Replay the real hooks. Opening actors and hand size in these encounters
    // are independent of shuffle order; the saved RNG is already post-shuffle.
    const opening = replayOpening();
    require(exact(c.player, opening.player) && c.hand.length === opening.hand.length && exact(c.enemies, opening.enemies) &&
      (!assist || exact(c.hand[0], assist)), `${label} opening state`);
  }
}

function validateDuel(state, hero, world) {
  const { side } = state.scene;
  require((side === 'order' || side === 'chaos') && world.endpoint[side].kind === 'duel', 'duel faction');
  validateCombat(state, hero, 'duel', duelSetup(state, world, side), () => startWorldDuel(state, world, side), state.revision);
}

function validateSceneCombat(state, hero) {
  const { world, index, targetId, entryHP } = state.scene;
  require(state.deal?.layout === 'pool', 'scene combat requires pool layout');
  integer(entryHP, 'scene combat entryHP', 1, hero.maxHp);
  const origin = { ...state, hp: entryHP, scene: { kind: 'room', world, index } };
  const plan = planAttack(origin, targetId);
  require(plan.allowed && plan.kind === 'sceneCombat', 'scene combat attack origin');
  const setup = sceneCombatSetup(origin, plan);
  // Scene encounters allocate no temp cards. Endpoint injections still use
  // their own derived catalog and intent budgets above.
  const earliestStart = (world === 'marsh' ? 5 : 0) + extraPublications(state) + activeSteps.sceneCombat + index;
  const replayOpening = () => startSceneCombat(origin, plan);
  validateCombat(state, hero, 'scene combat', { ...setup, injectable: new Set() }, replayOpening, state.revision - earliestStart + 1);
  const c = state.scene.combat;
  if (c.turn === 1 && (c.discardPile.length || c.exhaustPile.length || c.powers.length)) {
    // Before the first enemy action, the only HP changes after opening come
    // from healing skills; all such cards in this catalog exhaust on play.
    const healing = c.exhaustPile.flatMap(card => getCardDefinition(c, card).effects)
      .reduce((hp, effect) => hp + (effect.type === 'heal' ? effect.amount : 0), 0);
    require(state.hp === Math.min(hero.maxHp, replayOpening().player.hp + healing), 'scene combat Turn 1 entryHP');
  }
}

export function validateWorlds(state) {
  shape(state, ['schema', 'campaignId', 'revision', 'seed', 'rng', 'heroId', 'hp', 'gold', 'deck',
    'nextCardId', 'items', 'chaosByWorld', 'deal', 'scene', 'seizedByWorld'], [], 'worlds snapshot');
  const hero = getHeroClass(state.heroId);
  require(state.schema === WORLDS_SCHEMA && validCampaignId(state.campaignId) && validWorldSeed(state.seed) && hero, 'schema or identity');
  integer(state.revision, 'worlds revision', 0, MAX_WORLD_REVISION);
  integer(state.hp, 'worlds hp', 1, hero.maxHp);
  shape(state.rng, ['state'], [], 'worlds rng');
  validateRngState(state.rng);
  list(state.items, 'worlds items', 0, 5);
  shape(state.seizedByWorld, POOL_WORLD_IDS, [], 'worlds seizedByWorld');
  require(POOL_WORLD_IDS.every(world => [null, 'good', 'relic', 'specialty'].includes(state.seizedByWorld[world])), 'seizure kind');
  const world = validateScene(state);
  validateDeal(state);
  // Deduct costs proved by custody or an irreversible delivery. Lost HP,
  // heals and exact historical quotes cannot be reconstructed from a snapshot.
  const spend = validateItems(state) + validateDeck(state, hero, world) - seizureDiscount(state);
  const budget = CAMPAIGN_GOLD + (isSettled(state.chaosByWorld.kiln) ? ONWARD_TRAVEL_PAY : 0);
  integer(state.gold, 'worlds gold', 0, budget - spend);
  if (state.revision === 0) require(state.scene.kind === 'base' && state.hp === hero.maxHp && state.gold === CAMPAIGN_GOLD &&
    !state.items.length && state.deck.every(card => !card.upgraded) && exact(state.rng, createRng(state.seed).serialize()), 'initial campaign');
  if (state.scene.kind === 'duel') validateDuel(state, hero, world);
  if (state.scene.kind === 'sceneCombat') validateSceneCombat(state, hero);
  return state;
}

const parse = snapshot => {
  require(typeof snapshot === 'string' && snapshot.length <= 131072, 'snapshot size');
  return JSON.parse(snapshot);
};
export const serializeWorlds = state => JSON.stringify(validateWorlds(state));
export const deserializeWorlds = snapshot => validateWorlds(parse(snapshot));

// Validate raw saves with their pinned codec before granting any new fields
// (or v1 travel pay). Return disclosure in memory, separate from save state.
export function decodeWorldsSnapshot(snapshot) {
  const raw = parse(snapshot);
  let previous;
  if (raw?.schema === V2_SCHEMA) {
    previous = { state: validateV2(raw), migration: { from: V2_SCHEMA, onwardTravelPay: 0 } };
  } else if (raw?.schema === 'worlds/1') previous = decodeV2(snapshot);
  else return { state: validateWorlds(raw) };
  const state = validateWorlds({ ...previous.state, schema: WORLDS_SCHEMA, seizedByWorld: emptySeizures() });
  return { state, migration: previous.migration };
}
