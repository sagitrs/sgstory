import { createDefaultWorldRegistry, createWorldRegistry, getClassCards, getHeroClass, getWorldPack } from '../worlds/index.js';
import { createRun, dispatch, getActiveModifiers, getRemovalPrice, getRunCardDefinitions,
  SCHEMA_VERSION, SHOP_CARD_PRICES } from './run.js';
import { validateRngState, validateSeed } from './rng.js';
import { generateTopology, validateTopology } from './topology.js';
import { array, check, id, integer, isAltarCard, member, PHASES, sameData as same, shape, unique, validateOptionalArt, validateStatuses } from './types.js';

const bool = (value, p) => check(typeof value === 'boolean', p, 'expected boolean');
const ids = entries => entries.map(entry => entry.id);
const slots = pack => ({ combat: pack.pools.enemies.normal, elite: pack.pools.enemies.elite,
  boss: pack.pools.enemies.boss, event: pack.pools.events });
const fought = node => ['boss', 'combat', 'elite'].includes(node.type);
// Snapshot bounds allow hero growth without accepting impractical turn or hand sizes.
const heroLimits = { maxHp: 999, maxEnergy: 20, drawPerTurn: 20, maxHandSize: 15 };

function instanceList(list, defs, prefix, nextId, p, min = 0) {
  array(list, p, min);
  for (const card of list) {
    shape(card, ['id', 'cardId', 'upgraded'], [], p);
    const def = defs.find(def => def.id === card.cardId);
    const match = typeof card.id === 'string' && card.id.match(/^(card|temp)-([1-9][0-9]*)$/);
    check(match && match[1] === prefix && Number(match[2]) < nextId, p, 'invalid card instance ID');
    check(def, p, 'unknown card definition');
    if (prefix === 'card') check(def.type !== 'status', p, 'status cards are combat-only');
    else check(def.type !== 'curse' && !isAltarCard(def), p, 'curse and altar cards cannot be temporary');
    bool(card.upgraded, p);
    check(!card.upgraded || def.upgrade, p, 'card has no upgrade definition');
  }
  unique(ids(list), p);
}

function health(actor, p, maxHp = Number.MAX_SAFE_INTEGER) {
  integer(actor.maxHp, `${p}.maxHp`, 1, maxHp);
  integer(actor.hp, `${p}.hp`, 0, actor.maxHp);
}

function progress(run, registry, p) {
  array(run.path, `${p}.path`, run.floor === 20 ? 0 : 2);
  array(run.clearedFloors, `${p}.clearedFloors`);
  integer(run.battlesWon, `${p}.battlesWon`);
  integer(run.removals, `${p}.removals`);
  integer(run.gold, `${p}.gold`);
  health(run, p, heroLimits.maxHp);
  const allRelics = registry.flatMap(pack => pack.pools?.relics ?? []);
  array(run.relics, `${p}.relics`);
  run.relics.forEach(id => member(id, ids(allRelics), `${p}.relics`));

  let previous;
  let layout;
  let pack;
  for (const record of run.path) {
    shape(record, ['floor', 'nodeId', 'type'], ['contentId'], `${p}.path`);
    const { floor, nodeId, type, contentId } = record;
    if (floor !== previous?.floor) {
      check(previous ? floor === previous.floor + 1 && ['portal', 'boss'].includes(previous.type) : floor === 20,
        `${p}.path`, 'invalid floor transition');
      pack = getWorldPack(registry, floor);
      check(pack, `${p}.path`, 'unregistered floor');
      layout = generateTopology(pack);
      check(layout.rows[0].includes(nodeId), `${p}.path`, 'must enter at first row');
    } else {
      check(layout.edges.some(edge => edge.from === previous.nodeId && edge.to === nodeId), `${p}.path`, 'invalid path edge');
    }
    const node = layout.nodes.find(node => node.id === nodeId);
    check(node?.type === type, `${p}.path`, 'unknown node or mismatched node type');
    if (fought(node) || type === 'event') {
      member(contentId, pack.topology.slots?.[type] ?? ids(slots(pack)[type]), `${p}.path.contentId`);
    } else check(!Object.hasOwn(record, 'contentId'), `${p}.path`, 'unexpected content ID');
    previous = record;
  }
  check((previous?.floor ?? 20) === run.floor && (run.floor !== 20 || run.path.length === 0), p, 'path floor mismatch');
  const bosses = run.path.filter(node => node.type === 'boss').map(node => node.floor);
  const wins = run.path.filter(fought).length;
  const incompleteFight = ['combat', 'defeat'].includes(run.phase ?? run.outcome) && previous && fought(previous);
  if (incompleteFight && previous.type === 'boss') bosses.pop();
  check(run.battlesWon === wins - Number(!!incompleteFight) && same(run.clearedFloors, bosses), p, 'battle progress mismatch');

  const blessingFloors = run.path.filter(node => node.type === 'blessing').map(node => node.floor);
  if ((run.phase === 'blessing') || (previous?.type === 'blessing' && run.outcome === 'defeat' &&
      run.blessings.length < blessingFloors.length)) blessingFloors.pop();
  array(run.blessings, `${p}.blessings`, blessingFloors.length, blessingFloors.length);
  run.blessings.forEach((choice, i) => {
    shape(choice, ['id', 'floor'], [], `${p}.blessings`);
    check(choice.floor === blessingFloors[i], p, 'blessing floor mismatch');
    member(choice.id, ids(getWorldPack(registry, choice.floor).pools.blessings), `${p}.blessings.id`);
  });
}

function receipt(value, registry) {
  const p = 'lastReceipt';
  shape(value, ['schemaVersion', 'heroId', 'seed', 'outcome', 'floor', 'hp', 'maxHp', 'gold', 'deck', 'relics',
    'blessings', 'path', 'clearedFloors', 'battlesWon', 'removals'], [], p);
  check(value.schemaVersion === SCHEMA_VERSION, p, 'incompatible schema version');
  validateSeed(value.seed);
  member(value.outcome, ['victory', 'defeat'], `${p}.outcome`);
  check(value.floor > 20 && (value.hp === 0) === (value.outcome === 'defeat'), p, 'inconsistent outcome');
  progress(value, registry, p);
  if (value.outcome === 'victory') check(value.path.at(-1)?.type === 'boss', p, 'victory requires a boss');
  check(getHeroClass(value.heroId), `${p}.heroId`, 'unregistered hero class');
  instanceList(value.deck, getRunCardDefinitions(registry, value.heroId), 'card', Infinity, `${p}.deck`, 1);
}

// Only strip art at positions where the definition schema allows it. An
// unexpected field (including `art` in an effect, flag, intent or hook) still
// fails equality, as does adding/removing an upgrade or changing its rules.
function withoutArt(def, card = false) {
  const { art, ...rules } = def;
  if (card && rules.upgrade && typeof rules.upgrade === 'object' && !Array.isArray(rules.upgrade)) {
    rules.upgrade = withoutArt(rules.upgrade);
  }
  return rules;
}

function sameDefinition(saved, expected, p, card = false) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return false;
  if (same(saved, expected)) return true;
  validateOptionalArt(saved, p);
  if (card && saved.upgrade && typeof saved.upgrade === 'object') validateOptionalArt(saved.upgrade, `${p}.upgrade`);
  return same(withoutArt(saved, card), withoutArt(expected, card));
}

const sameDefinitions = (saved, expected, p, card = false) => Array.isArray(saved) &&
  saved.length === expected.length && saved.every((def, i) => sameDefinition(def, expected[i], `${p}[${i}]`, card));

function combatSnapshot(state, defs, node, pack) {
  const p = 'combat';
  const value = state.combat;
  shape(value, ['phase', 'turn', 'rng', 'player', 'enemies', 'nextEnemyId', 'nextTempId',
    'hand', 'drawPile', 'discardPile', 'exhaustPile', 'powers', 'cards', 'modifiers', 'summons'], [], p);
  member(value.phase, ['player'], `${p}.phase`);
  integer(value.turn, `${p}.turn`, 1);
  validateRngState(value.rng);
  check(same(value.rng, state.rng), p, 'RNG differs from run');
  check(sameDefinitions(value.cards, defs, `${p}.cards`, true) &&
    sameDefinitions(value.modifiers, getActiveModifiers(state), `${p}.modifiers`), p, 'combat definitions differ from registry');
  shape(value.player, ['id', 'hp', 'maxHp', 'maxEnergy', 'drawPerTurn', 'maxHandSize', 'statuses',
    'block', 'energy', 'retainBlock'], [], `${p}.player`);
  for (const key of ['hp', 'maxHp', 'maxEnergy', 'drawPerTurn', 'maxHandSize']) {
    check(value.player[key] === state.player[key], `${p}.player.${key}`, 'differs from run');
  }
  check(value.player.id === 'player', p, 'invalid player ID');
  bool(value.player.retainBlock, `${p}.player.retainBlock`);
  integer(value.player.block, `${p}.player.block`);
  integer(value.player.energy, `${p}.player.energy`);
  validateStatuses(value.player.statuses, `${p}.player.statuses`);
  const encounter = slots(pack)[node.type].find(item => item.id === node.contentId);
  check(sameDefinitions(value.summons, encounter.summons ?? [], `${p}.summons`), p, 'summon definitions differ from encounter');
  array(value.enemies, `${p}.enemies`, encounter.enemies.length);
  integer(value.nextEnemyId, `${p}.nextEnemyId`, value.enemies.length + 1, value.enemies.length + 1);
  for (const [i, enemy] of value.enemies.entries()) {
    const ep = `${p}.enemies[${i}]`;
    shape(enemy, ['id', 'definition', 'hp', 'maxHp', 'block', 'statuses', 'intentIndex'], [], ep);
    check(enemy.id === `enemy-${i + 1}`, ep, 'invalid enemy ID');
    const allowed = i < encounter.enemies.length ? [encounter.enemies[i]] : encounter.summons ?? [];
    check(allowed.some(def => sameDefinition(enemy.definition, def, `${ep}.definition`)), ep, 'enemy definition differs from encounter');
    check(enemy.maxHp === enemy.definition.maxHp, ep, 'max HP differs from definition');
    health(enemy, ep);
    integer(enemy.block, `${ep}.block`);
    validateStatuses(enemy.statuses, `${ep}.statuses`);
    integer(enemy.intentIndex, `${ep}.intentIndex`, 0, enemy.definition.intents.length - 1);
  }
  const alive = value.enemies.filter(enemy => enemy.hp > 0).length;
  check(alive >= 1 && alive <= 3, p, 'invalid number of living enemies');
  integer(value.nextTempId, `${p}.nextTempId`, 1);
  for (const key of ['hand', 'drawPile', 'discardPile', 'exhaustPile', 'powers']) array(value[key], `${p}.${key}`);
  check(value.hand.length <= value.player.maxHandSize, p, 'hand exceeds limit');
  const cards = [...value.hand, ...value.drawPile, ...value.discardPile, ...value.exhaustPile, ...value.powers];
  const temps = cards.filter(card => typeof card?.id === 'string' && card.id.startsWith('temp-'));
  instanceList(temps, defs, 'temp', value.nextTempId, `${p}.temporaryCards`, value.nextTempId - 1);
  check(temps.every(card => !card.upgraded), p, 'temporary cards cannot be upgraded');
  const permanent = cards.filter(card => !temps.includes(card));
  check(permanent.length === state.deck.length && state.deck.every(card => permanent.some(item => same(item, card))),
    p, 'card piles do not partition the run deck');
  check(value.powers.every(card => defs.find(def => def.id === card.cardId)?.type === 'power'), p, 'non-power in powers');
}

function sceneSnapshot(state, pack, node) {
  const { scene, phase } = state;
  const p = 'scene';
  if (['base', 'map', 'combat', 'victory', 'defeat'].includes(phase)) {
    check(scene === null, p, 'unexpected scene');
    return;
  }
  check(scene?.type === phase, p, 'scene/phase mismatch');
  if (phase === 'blessing') {
    shape(scene, ['type', 'optionIds'], [], p);
    array(scene.optionIds, p, 3, 3);
    unique(scene.optionIds, p);
    scene.optionIds.forEach(id => member(id, ids(pack.pools.blessings), p));
  } else if (phase === 'reward') {
    shape(scene, ['type', 'source', 'gold', 'relicId', 'cardIds'], [], p);
    const range = { combat: [12, 20], elite: [28, 36], boss: [60, 80], treasure: [25, 40] };
    member(scene.source, Object.keys(range), `${p}.source`);
    check(scene.source === node.type, p, 'reward source differs from node');
    integer(scene.gold, `${p}.gold`, ...range[scene.source]);
    if (scene.source === 'combat') check(scene.relicId === null, p, 'normal combat does not grant a relic');
    else if (scene.source !== 'treasure' || scene.relicId !== null) {
      member(scene.relicId, ids(pack.pools.relics).filter(id => state.relics.includes(id)), `${p}.relicId`);
    }
    const count = scene.source === 'treasure' ? 0 : 3;
    array(scene.cardIds, `${p}.cardIds`, count, count);
    unique(scene.cardIds, `${p}.cardIds`);
    if (count) {
      const eligible = cards => ids(cards.filter(card => scene.source !== 'boss' || card.rarity === 'rare'));
      const classIds = eligible(getClassCards(state.heroId));
      const worldIds = eligible(pack.pools.cards);
      member(scene.cardIds[0], classIds, `${p}.cardIds[0]`);
      member(scene.cardIds[1], worldIds, `${p}.cardIds[1]`);
      member(scene.cardIds[2], [...classIds, ...worldIds], `${p}.cardIds[2]`);
    }
  } else if (phase === 'rest') {
    shape(scene, ['type', 'mode'], [], p);
    member(scene.mode, ['browse', 'smith'], `${p}.mode`);
    if (scene.mode === 'smith') {
      const defs = getRunCardDefinitions(state.registry, state.heroId);
      check(state.deck.some(card => !card.upgraded && defs.find(def => def.id === card.cardId).upgrade), p, 'nothing to smith');
    }
  } else if (phase === 'shop') {
    shape(scene, ['type', 'mode', 'removed', 'cards', 'relics'], [], p);
    member(scene.mode, ['browse', 'remove'], `${p}.mode`);
    bool(scene.removed, `${p}.removed`);
    check(!scene.removed || state.removals > 0, p, 'removal history missing');
    if (scene.mode === 'remove') check(!scene.removed && state.deck.length > 1 && state.player.gold >= getRemovalPrice(state),
      p, 'removal not available');
    const classCards = getClassCards(state.heroId);
    for (const key of ['cards', 'relics']) {
      const pool = key === 'cards' ? [...classCards, ...pack.pools.cards] : pack.pools.relics;
      const count = key === 'cards' ? 6 : 2;
      array(scene[key], `${p}.${key}`, count, count);
      for (const offer of scene[key]) {
        shape(offer, ['id', 'price', 'purchased'], [], `${p}.offer`);
        const def = pool.find(def => offer.id === def.id);
        check(def, p, 'offer references unknown item');
        integer(offer.price, `${p}.offer.price`, ...(key === 'cards' ? SHOP_CARD_PRICES[def.rarity] : [120, 160]));
        bool(offer.purchased, `${p}.offer.purchased`);
      }
      unique(ids(scene[key]), `${p}.${key}`);
    }
    check(scene.cards.filter(offer => classCards.some(card => card.id === offer.id)).length === 3,
      `${p}.cards`, 'requires three Class and three current World offers');
  } else shape(scene, ['type'], [], p);
}

export function validateState(state) {
  shape(state, ['schemaVersion', 'heroId', 'seed', 'registry', 'rng', 'phase', 'floor', 'graph', 'currentNodeId', 'visitedNodeIds',
    'path', 'player', 'deck', 'nextCardId', 'relics', 'blessings', 'removals', 'clearedFloors', 'battlesWon',
    'combat', 'scene', 'lastReceipt'], [], 'snapshot');
  check(state.schemaVersion === SCHEMA_VERSION, 'snapshot.schemaVersion', 'incompatible schema version');
  validateSeed(state.seed);
  validateRngState(state.rng);
  const registry = createWorldRegistry(state.registry);
  check(same(registry, state.registry) && getWorldPack(registry, 20), 'snapshot.registry', 'missing base or unordered registry');
  const pack = getWorldPack(registry, state.floor);
  check(pack, 'snapshot.floor', 'unregistered floor');
  member(state.phase, Object.values(PHASES), 'snapshot.phase');
  check((state.phase === 'base') === (state.floor === 20), 'snapshot.phase', 'base/floor mismatch');
  shape(state.player, ['hp', 'maxHp', 'gold', 'maxEnergy', 'drawPerTurn', 'maxHandSize'], [], 'player');
  for (const key of ['maxEnergy', 'drawPerTurn', 'maxHandSize']) {
    integer(state.player[key], `player.${key}`, 1, heroLimits[key]);
  }
  check((state.phase === 'defeat') === (state.player.hp === 0), 'snapshot', 'HP does not match phase');
  progress({ ...state, ...state.player }, registry, 'snapshot');
  const hero = getHeroClass(state.heroId);
  check(hero, 'snapshot.heroId', 'unregistered hero class');
  const defs = getRunCardDefinitions(registry, hero.id);
  integer(state.nextCardId, 'nextCardId', hero.starterDeck.length + 1);
  instanceList(state.deck, defs, 'card', state.nextCardId, 'deck', 1);
  if (state.lastReceipt !== null) receipt(state.lastReceipt, registry);

  validateTopology(state.graph);
  const layout = generateTopology(pack);
  const coordinates = nodes => nodes.map(({ contentId, art, ...node }) => node);
  check(state.graph.floor === state.floor && state.graph.topologyType === layout.topologyType &&
    same(state.graph.rows, layout.rows) && same(state.graph.edges, layout.edges) &&
    same(coordinates(state.graph.nodes), coordinates(layout.nodes)), 'graph', 'layout differs from pack');
  for (const node of state.graph.nodes) {
    if (fought(node) || node.type === 'event') {
      member(node.contentId, pack.topology.slots?.[node.type] ?? ids(slots(pack)[node.type]), 'graph.contentId');
    } else check(!Object.hasOwn(node, 'contentId'), 'graph', 'unexpected content ID');
  }
  const path = state.path.filter(entry => entry.floor === state.floor);
  check(same(state.visitedNodeIds, path.map(entry => entry.nodeId)) && state.currentNodeId === (path.at(-1)?.nodeId ?? null),
    'snapshot', 'visited nodes do not match path');
  for (const entry of path) check(state.graph.nodes.find(node => node.id === entry.nodeId)?.contentId === entry.contentId,
    'path', 'content differs from graph');
  const node = state.graph.nodes.find(node => node.id === state.currentNodeId);
  if (state.phase === 'combat') {
    check(node && fought(node), 'snapshot.phase', 'combat requires an encounter node');
    combatSnapshot(state, defs, node, pack);
  } else check(state.combat === null, 'snapshot.combat', 'unexpected combat');
  if (['blessing', 'event', 'shop', 'rest', 'treasure'].includes(state.phase)) {
    check(node?.type === state.phase, 'snapshot.phase', 'phase does not match node');
  }
  if (state.phase === 'reward') check(node && (fought(node) || node.type === 'treasure'),
    'snapshot.phase', 'reward requires an encounter or treasure node');
  if (state.phase === 'victory') check(node?.type === 'boss' && (state.floor === 23 || !getWorldPack(registry, state.floor + 1)),
    'snapshot.phase', 'victory requires final registered boss');
  if (state.phase === 'map') check(node && node.type !== 'boss', 'snapshot.phase', 'map requires a non-boss node');
  sceneSnapshot(state, pack, node);
  return state;
}

export function serializeState(state) {
  check(state?.schemaVersion === SCHEMA_VERSION, 'serializeState', 'incompatible schema version');
  return JSON.stringify(state);
}

function refreshArt(saved, live) {
  if (!live) return;
  if (Object.hasOwn(live, 'art')) saved.art = live.art;
  else delete saved.art;
}

function refreshList(saved, live, refresh = refreshArt) {
  for (const def of saved ?? []) refresh(def, live?.find(item => item.id === def.id));
}

function refreshCardArt(saved, live) {
  refreshArt(saved, live);
  // An art-only upgrade in a custom pack still defines an upgrade. Do not
  // turn that definition into an invalid empty object when live has no path.
  if (saved.upgrade && live && (live.upgrade?.art || Object.keys(withoutArt(saved.upgrade)).length)) {
    refreshArt(saved.upgrade, live.upgrade ?? {});
  }
}

// Embedded world packs are the authority for saved mechanics (including
// custom registries). Use the shipping catalog only for art on matching IDs.
// Heroes and shared cards are already looked up in their live catalogs.
let liveRegistry;
function refreshSnapshotArt(state) {
  liveRegistry ??= createDefaultWorldRegistry();
  for (const pack of state.registry) {
    const live = getWorldPack(liveRegistry, pack.floor);
    if (live?.id !== pack.id) continue;
    refreshArt(pack, live);
    refreshArt(pack.theme, live.theme);
    if (live.targets) pack.targets = structuredClone(live.targets);
    else delete pack.targets;
    refreshList(pack.topology.nodes, live.topology.nodes);
    for (const key of ['cards', 'extraCards']) refreshList(pack.pools?.[key], live.pools?.[key], refreshCardArt);
    for (const key of ['relics', 'blessings']) refreshList(pack.pools?.[key], live.pools?.[key]);
    refreshList(pack.pools?.events, live.pools?.events, (event, def) => {
      refreshArt(event, def);
      refreshList(event.choices, def?.choices);
    });
    for (const type of ['normal', 'elite', 'boss']) {
      refreshList(pack.pools?.enemies[type], live.pools?.enemies[type], (encounter, def) => {
        refreshArt(encounter, def);
        refreshList(encounter.enemies, def?.enemies);
        refreshList(encounter.summons, def?.summons);
      });
    }
  }

  const pack = getWorldPack(state.registry, state.floor);
  if (pack.topology.nodes) refreshList(state.graph.nodes, pack.topology.nodes);
  else for (const node of state.graph.nodes) delete node.art; // Diamond art comes from pack.targets, not the saved graph.
  if (!state.combat) return;
  const { combat } = state;
  const node = state.graph.nodes.find(node => node.id === state.currentNodeId);
  const encounter = slots(pack)[node.type].find(item => item.id === node.contentId);
  refreshList(combat.cards, getRunCardDefinitions(state.registry, state.heroId), refreshCardArt);
  refreshList(combat.modifiers, getActiveModifiers(state));
  refreshList(combat.summons, encounter.summons);
  combat.enemies.forEach(({ definition }, i) => refreshArt(definition, encounter.enemies[i] ??
    encounter.summons?.find(def => def.id === definition.id)));
}

export function deserializeState(json) {
  try {
    check(typeof json === 'string', 'snapshot', 'expected JSON text');
    const state = validateState(JSON.parse(json));
    refreshSnapshotArt(state);
    state.registry = createWorldRegistry(state.registry);
    return state;
  } catch (cause) {
    throw new TypeError(`Invalid snapshot: ${cause.message}`, { cause });
  }
}

// With no external oracle, verify a second run resumed from a mid-replay snapshot.
export function replayRun(seed, actions, { registry, heroId, expectedSnapshot } = {}) {
  array(actions, 'replay actions');
  const initial = createRun({ seed, registry, heroId });
  const actual = actions.reduce(dispatch, initial);
  const midpoint = Math.floor(actions.length / 2);
  const expected = expectedSnapshot === undefined ? actions.slice(midpoint).reduce(dispatch,
    deserializeState(serializeState(actions.slice(0, midpoint).reduce(dispatch, initial)))) : deserializeState(expectedSnapshot);
  check(serializeState(actual) === serializeState(expected), 'replayRun', 'exact snapshot equivalence failed');
  return actual;
}
