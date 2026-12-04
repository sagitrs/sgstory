import { createRng, validateRngState } from './rng.js';
import { array, check, integer, shape, validateStatuses } from './types.js';
import {
  boundInstanceId, CAMPAIGN_GOLD, duelSetup, entryWorld, expeditionWorld, floorSkill, MAX_WORLD_REVISION,
  validCampaignId, validWorldSeed, WORLDS_SCHEMA,
} from './world-expedition.js';
import { getCardDefinition } from './effects.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { getHeroClass } from '../worlds/heroes.js';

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
  stop: ['world'], previewBoundary: [],
};
const settled = chaos => chaos === 0 || chaos === 6;

function validateScene(state, worldDefs, research) {
  const { scene, chaosByWorld } = state;
  // Each claimed reward used one publication, in addition to navigation.
  const revision = state.revision - research.size;
  const ids = Object.keys(worldDefs);
  shape(chaosByWorld, ids, [], 'worlds chaos');
  require(typeof scene?.kind === 'string' && Object.hasOwn(sceneFields, scene.kind), 'scene kind');
  shape(scene, ['kind', ...sceneFields[scene.kind]], [], 'worlds scene');

  const visited = new Set();
  let reached = true;
  let floorOffset = 0;
  let atWorld;
  for (let world = entryWorld(worldDefs); world; world = expeditionWorld(worldDefs, world.nextId)) {
    require(!visited.has(world.id), 'world route cycle');
    visited.add(world.id);
    const stars = chaosByWorld[world.id];
    require(stars === 3 || (settled(stars) && reached), 'world chaos or predecessor reachability');
    for (const [reward, grant] of research) {
      if (grant.world !== world.id) continue;
      // Before the research room (or at Base), the traveler must have left
      // the floor after printing, then re-entered to reach an earlier room.
      const returnSteps = scene.kind === 'base' ? 1 :
        scene.kind === 'room' && scene.world === world.id && scene.index < grant.index ? 2 + scene.index : 0;
      require(reached && revision >= floorOffset + grant.index + 1 + returnSteps, `research reachability: ${reward}`);
    }
    if (research.size && scene.kind === 'base' && settled(stars)) {
      require(revision >= floorOffset + world.rooms.length + 3, 'research return from settled world');
    }
    if (scene.world === world.id) {
      require(reached && (scene.kind === 'stop' ? settled(stars) : stars === 3), 'scene chaos or predecessor reachability');
      atWorld = world;
      const steps = { room: 1, endpoint: world.rooms.length + 1, duel: world.rooms.length + 2, stop: world.rooms.length + 2 };
      if (scene.kind === 'room') integer(scene.index, 'worlds room index', 0, world.rooms.length - 1);
      require(revision >= floorOffset + steps[scene.kind] + (scene.index ?? 0), 'scene revision');
    }
    reached &&= settled(stars);
    floorOffset += world.rooms.length + 2; // Enter (or advance from the prior stop), pass rooms, settle.
    require(world.nextId === null || expeditionWorld(worldDefs, world.nextId), 'unknown successor');
  }
  require(visited.size > 0 && visited.size === ids.length, 'disconnected world route');
  if (scene.kind === 'previewBoundary') require(reached && revision > floorOffset, 'preview reachability');
  if (sceneFields[scene.kind].includes('world')) require(atWorld, 'unknown scene world');
  return atWorld;
}

function validateDeck(state, hero, world, worldDefs) {
  const { deck, scene, nextCardId } = state;
  const starterCount = hero.starterDeck.length;
  require(nextCardId === starterCount + 1, 'permanent card allocator');
  const sources = scene.kind === 'endpoint' || scene.kind === 'duel' ? [0, 2] :
    scene.kind === 'room' && scene.index > 0 ? [0] : [];
  list(deck, 'worlds deck', starterCount, starterCount + sources.length);
  hero.starterDeck.forEach((starter, i) => {
    const { upgraded } = deck[i] ?? {};
    require(typeof upgraded === 'boolean' && exact(deck[i], { ...starter, upgraded }) &&
      (!upgraded || hero.starterCards.some(def => def.id === starter.cardId && def.upgrade)), 'permanent card instance');
  });
  let lastSource = -1;
  for (const instance of deck.slice(starterCount)) {
    const skill = floorSkill(instance?.cardId, worldDefs);
    const source = sources.find(index => instance?.id === boundInstanceId(world.id, index));
    require(skill?.ownerWorld === world?.id && skill && world.boundSkills.includes(skill) &&
      world.rooms[source]?.kind === 'aid' && source > lastSource &&
      exact(instance, { id: instance.id, cardId: skill.card.id, upgraded: false }), 'floor-bound card owner, source or instance');
    lastSource = source;
  }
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

function validateEnemies(c, encounter) {
  const initial = encounter.enemies;
  const summonDefs = encounter.summons ?? [];
  list(c.enemies, 'duel enemies', initial.length, c.turn === 1 ? initial.length : undefined);
  require(c.nextEnemyId === c.enemies.length + 1, 'duel enemy allocator');
  const summonable = new Set();
  c.enemies.forEach((enemy, i) => {
    shape(enemy, [...actorFields, 'definition', 'intentIndex'], [], 'duel enemy');
    const def = initial[i] ?? summonDefs.find(candidate => candidate.id === enemy.definition?.id && summonable.has(candidate.id));
    require(def && enemy.id === `enemy-${i + 1}` && exact(enemy.definition, def) &&
      enemy.maxHp === def.maxHp && between(enemy.hp, 0, def.maxHp), 'duel enemy definition or HP');
    validateActor(enemy);
    require(between(enemy.intentIndex, 0, def.intents.length - 1) && (i >= initial.length || enemy.hp === 0 ||
      def.randomStart || enemy.intentIndex === (c.turn - 1) % def.intents.length), 'duel enemy intent');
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

function validatePiles(state, injectable, allocationBudget) {
  const c = state.scene.combat;
  const piles = ['hand', 'drawPile', 'discardPile', 'exhaustPile', 'powers'];
  for (const pile of piles) list(c[pile], `duel ${pile}`);
  require(c.hand.length <= c.player.maxHandSize, 'duel hand size');
  integer(c.nextTempId, 'duel temporary card allocator', 1);
  const instances = piles.flatMap(pile => c[pile]);
  require(instances.length - state.deck.length === c.nextTempId - 1, 'duel pile conservation');
  const owned = new Map(state.deck.map(instance => [instance.id, instance]));
  const seen = new Set();
  const tempCounts = new Map();
  for (const card of instances) {
    shape(card, ['id', 'cardId', 'upgraded'], [], 'duel card instance');
    require(!seen.has(card.id), 'duel duplicate card instance');
    seen.add(card.id);
    if (owned.has(card.id)) {
      require(exact(card, owned.get(card.id)), 'duel owned card instance');
    } else {
      const match = typeof card.id === 'string' && /^temp-([1-9]\d*)$/.exec(card.id);
      require(match && between(Number(match[1]), 1, c.nextTempId - 1) && card.upgraded === false &&
        injectable.has(card.cardId), 'duel temporary card instance');
      tempCounts.set(card.cardId, (tempCounts.get(card.cardId) ?? 0) + 1);
    }
  }
  for (const [id, count] of tempCounts) require(count <= allocationBudget('add-card', 'cardId', id), 'duel injection allocation');
  require(c.powers.every(card => getCardDefinition(c, card).type === 'power') &&
    c.exhaustPile.every(card => {
      const def = getCardDefinition(c, card);
      return def.flags.ethereal || (def.flags.exhaust && def.type !== 'power');
    }), 'duel exhaust or power pile');
}

function validateDuel(state, hero, world, worldDefs) {
  const { combat: c, side } = state.scene;
  require((side === 'order' || side === 'chaos') && world.endpoint[side].kind === 'duel', 'duel faction');
  const { encounter, cards, injectable } = duelSetup(state, world, side, worldDefs);
  shape(c, ['phase', 'turn', 'rng', 'player', 'enemies', 'nextEnemyId', 'nextTempId', 'hand', 'drawPile',
    'discardPile', 'exhaustPile', 'powers', 'cards', 'modifiers', 'summons'], [], 'duel combat');
  require(c.phase === 'player' && exact(c.rng, state.rng) && between(c.turn, 1, state.revision) &&
    exact(c.cards, cards) && exact(c.modifiers, []) && exact(c.summons, encounter.summons ?? []), 'duel combat catalog or phase');

  const { maxHp, maxEnergy, maxHandSize, drawPerTurn } = hero;
  const stats = { hp: state.hp, maxHp, maxEnergy, maxHandSize, drawPerTurn };
  shape(c.player, [...actorFields, 'maxEnergy', 'maxHandSize', 'drawPerTurn', 'energy', 'retainBlock'], [], 'duel player');
  require(c.player.id === 'player' && Object.entries(stats).every(([key, value]) => c.player[key] === value) &&
    between(c.player.energy, 0, maxEnergy) && c.player.retainBlock === false, 'duel player resources');
  validateActor(c.player);
  const allocationBudget = validateEnemies(c, encounter);
  validatePiles(state, injectable, allocationBudget);

  // Before the first play, no starter or bound card has left the opening
  // hand for discard, exhaust or powers. Check the untouched actors exactly.
  if (c.turn === 1 && !c.discardPile.length && !c.exhaustPile.length && !c.powers.length) {
    require(c.player.energy === maxEnergy && c.player.block === 0 && exact(c.player.statuses, {}) &&
      c.hand.length === drawPerTurn && c.enemies.every(enemy => enemy.hp === enemy.maxHp &&
      enemy.block === 0 && exact(enemy.statuses, enemy.definition.statuses ?? {})), 'duel opening state');
  }
}

function validateItems(items, worldDefs) {
  const goods = new Set();
  const research = new Map();
  for (const world of Object.values(worldDefs)) {
    for (const [index, room] of world.rooms.entries()) {
      if (room.kind === 'market') goods.add(room.itemId);
      if (room.research) {
        goods.add(room.research.itemId);
        research.set(room.research.itemId, { world: world.id, index });
      }
    }
  }
  list(items, 'worlds items', 0, goods.size);
  require(new Set(items).size === items.length && items.every(item => goods.has(item)), 'item custody');
  return new Map(items.filter(item => research.has(item)).map(item => [item, research.get(item)]));
}

export function validateWorlds(state, worldDefs = EXPEDITION_WORLDS) {
  shape(state, ['schema', 'campaignId', 'revision', 'seed', 'rng', 'heroId', 'hp', 'gold', 'deck',
    'nextCardId', 'items', 'chaosByWorld', 'scene'], [], 'worlds snapshot');
  const hero = getHeroClass(state.heroId);
  require(state.schema === WORLDS_SCHEMA && validCampaignId(state.campaignId) && validWorldSeed(state.seed) && hero, 'schema or identity');
  integer(state.revision, 'worlds revision', 0, MAX_WORLD_REVISION);
  integer(state.hp, 'worlds hp', 1, hero.maxHp);
  integer(state.gold, 'worlds gold', 0, CAMPAIGN_GOLD);
  shape(state.rng, ['state'], [], 'worlds rng');
  validateRngState(state.rng);
  const research = validateItems(state.items, worldDefs);
  const world = validateScene(state, worldDefs, research);
  validateDeck(state, hero, world, worldDefs);
  if (state.revision === 0) require(state.scene.kind === 'base' && state.hp === hero.maxHp && state.gold === CAMPAIGN_GOLD &&
    !state.items.length && state.deck.every(card => !card.upgraded) && Object.values(state.chaosByWorld).every(stars => stars === 3) &&
    exact(state.rng, createRng(state.seed).serialize()), 'initial campaign');
  if (state.scene.kind === 'duel') validateDuel(state, hero, world, worldDefs);
  return state;
}

export const serializeWorlds = (state, worldDefs) => JSON.stringify(validateWorlds(state, worldDefs));
export function deserializeWorlds(snapshot, worldDefs) {
  require(typeof snapshot === 'string' && snapshot.length <= 131072, 'snapshot size');
  return validateWorlds(JSON.parse(snapshot), worldDefs);
}
