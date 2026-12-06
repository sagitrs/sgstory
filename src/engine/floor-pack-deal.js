import { createRng, restoreRng, validateSeed } from './rng.js';
import { check, deepFreeze } from './types.js';
import { ERA_ROWS, ERA_RULES } from '../worlds/era-rules.js';
import { FLOOR_CARD_LISTS, floorCardPack, resolvePackCard, storyPackId } from '../worlds/floor-card-packs.js';

export const CUSTOM_DEAL_RULES = 'custom-deal/1';
const need = (ok, reason) => check(ok, 'floor pack deal', reason);
const lists = Object.keys(FLOOR_CARD_LISTS);

export function canonicalPackIds(packIds) {
  need(Array.isArray(packIds) && packIds.length > 0, 'select at least one floor pack');
  const packs = [...packIds].map(id => {
    const pack = floorCardPack(id);
    need(pack, 'unknown floor pack');
    return pack;
  });
  need(new Set(packs).size === packs.length, 'duplicate floor pack');
  return packs.sort((a, b) => a.floor - b.floor || a.star - b.star).map(pack => pack.id);
}

// Wire readers must check order as well as playability; setup can canonicalize toggles.
export function isCanonicalPackIds(packIds) {
  try { return canonicalPackIds(packIds).every((id, i) => id === packIds[i]); }
  catch { return false; }
}

export function validateCustomPackIds(packIds) {
  const ids = canonicalPackIds(packIds);
  const packs = ids.map(floorCardPack);
  need(packs.every(pack => pack.customSelectable), 'Story-only floor pack');
  need(packs.some(pack => pack.combatCards.length), 'add a combat pack');
  return ids;
}

export function isValidCustomSelection(packIds) {
  try { validateCustomPackIds(packIds); return true; }
  catch { return false; }
}

const compositions = new Map();
// Custom needs combat. Story may compose a single peaceful district or stop.
export function composePacks(packIds, rules = CUSTOM_DEAL_RULES) {
  need(rules === CUSTOM_DEAL_RULES || rules === ERA_RULES, 'unknown composition rules');
  const ids = rules === ERA_RULES ? canonicalPackIds(packIds) : validateCustomPackIds(packIds);
  need(rules !== ERA_RULES || ids.length === 1, 'Story requires one floor pack');
  const key = ids.join(',');
  if (compositions.has(key)) return compositions.get(key);
  const packs = ids.map(floorCardPack);
  const pools = {};
  for (const list of lists) {
    const variants = new Map();
    for (const pack of packs) for (const card of pack[list]) {
      if (!variants.has(card.variantKey)) variants.set(card.variantKey, { ...card, sourcePackIds: [] });
      variants.get(card.variantKey).sourcePackIds.push(pack.id);
    }
    pools[list] = [...variants.values()];
  }
  const union = key => [...new Set(packs.flatMap(pack => pack.rewardPool[key]))];
  const composed = deepFreeze({ packIds: ids, layout: packs.length === 1 ? packs[0].layout : 'climb11', ...pools,
    rewardPool: { worldCardIds: union('worldCardIds'), ordinaryRelicIds: union('ordinaryRelicIds') } });
  compositions.set(key, composed);
  return composed;
}

export const storyNodeId = (world, star, r, col) => `${world}:${star}:${r}:${col}`;
export const storyRng = (seed, world, star, ...domain) => createRng(JSON.stringify([ERA_RULES, seed, world, star, ...domain]));

// Factories created here share the semantic cache even across reloads. An
// injected factory is isolated by its identity, so it cannot populate it.
const namespaces = new WeakMap();
function namespacedRng(factory, rules, seed, selection) {
  namespaces.set(factory, { rules, selection, key: JSON.stringify([rules, seed, selection]) });
  return factory;
}
export function storyRngForFloor(seed, world, star) {
  return namespacedRng((...d) => storyRng(seed, world, star, ...d), ERA_RULES, seed, storyPackId(world, star));
}
export function customRngForFloor(seed, packIds) {
  validateSeed(seed);
  need(typeof seed !== 'string' || seed.length <= 128, 'invalid Custom seed');
  const ids = validateCustomPackIds(packIds);
  return namespacedRng((...d) => createRng(JSON.stringify([CUSTOM_DEAL_RULES, seed, ids, ...d])), CUSTOM_DEAL_RULES, seed, ids.join(','));
}

const cache = new Map();
const injectedCaches = new WeakMap();
const maxCachedDeals = 512;

function cardsFromBag(cards, rng, domain) {
  let bag = [], bagIndex = 0, offset = 0;
  return () => {
    if (offset === bag.length) {
      bag = rng(domain, bagIndex++).shuffle(cards);
      offset = 0;
    }
    return bag[offset++];
  };
}

function splitDoors(cards, rng) {
  const card = id => cards.find(event => event.eventId === id);
  const [daughter, ironback] = rng.shuffle([card('two-wanderers'), card('monument-of-patches')]);
  const [bardin, mira] = rng.shuffle([card('last-manual'), card('orphan-hearth')]);
  return [...rng.shuffle([daughter, bardin]), ...rng.shuffle([ironback, mira])];
}

function sourceCard(composedCard, rng, r, col) {
  const { sourcePackIds, variantKey, kind } = composedCard;
  const sourcePackId = sourcePackIds.length === 1 ? sourcePackIds[0] : rng('source', r, col, variantKey).pick(sourcePackIds);
  const pack = floorCardPack(sourcePackId);
  const list = lists.find(list => FLOOR_CARD_LISTS[list] === kind);
  return { ...pack[list].find(card => card.variantKey === variantKey), sourcePackId, sourceWorld: pack.world, sourceStar: pack.star };
}

function playerNode(node, storyOneStar) {
  if (node.type !== 'event') return node;
  const { card, ...visible } = node;
  const hint = storyOneStar && (card.eventId === 'two-wanderers' ? 'travel-pack' :
    card.eventId === 'monument-of-patches' ? 'copper-ring' : null);
  return hint ? { ...visible, hint } : visible;
}

function makeDeal(composed, rng, rules) {
  const story = rules === ERA_RULES;
  const { layout, packIds, eventCards, combatCards, eliteCards, bossCards } = composed;
  const first = floorCardPack(packIds[0]);
  const id = story ? (r, col) => storyNodeId(first.world, first.star, r, col) : (r, col) => `custom:${r}:${col}`;
  const node = (r, col, type, card, next) => ({ id: id(r, col), r, col, type, card: card ? sourceCard(card, rng, r, col) : null, next });
  const kilnOneStar = packIds.length === 1 && first.id === 'f21-1';
  let rows = [], addresses = [], delivery = null;
  if (layout === 'climb11') {
    const boss = story ? bossCards[0] : rng('boss').pick(bossCards);
    const endpoint = node(11, 0, 'endpoint', boss, []);
    delivery = floorCardPack(endpoint.card.sourcePackId).rewardPool.delivery;
    // w5 previously regenerated a row's full bag from the same tagged seed.
    // Taking successive entries from one such bag preserves every row's draw.
    const normal = cardsFromBag(combatCards, rng, 'normal-bag');
    const elite = story ? () => eliteCards[0] : cardsFromBag(eliteCards, rng, 'elite-bag');
    const doors = kilnOneStar ? splitDoors(eventCards, rng('split-doors')) : rng(story ? 'events' : 'doors').shuffle(eventCards);
    let door = 0;
    rows = ERA_ROWS.map((types, i) => types.map((type, col) => {
      if (type === 'endpoint') return endpoint;
      const card = type === 'normal' ? normal() : type === 'elite' ? elite() : type === 'event' ? doors[door++] : null;
      return node(i + 1, col, type, card, ERA_ROWS[i + 1]?.map((_, c) => id(i + 2, c)) ?? []);
    }));
  } else {
    addresses = eventCards.map((card, col) => node(0, col, card.site, card, []));
  }
  const visibleRows = rows.map(row => row.map(node => playerNode(node, story && kilnOneStar)));
  return deepFreeze({ rules, packIds, delivery, internal: { rows, nodes: rows.flat(), addresses },
    playerVisible: { rows: visibleRows, nodes: visibleRows.flat(), addresses } });
}

export function dealFloorFromPacks(composed, rngForDomain, rules) {
  need(rules === CUSTOM_DEAL_RULES || rules === ERA_RULES, 'unknown deal rules');
  const selection = composed?.packIds?.join(',');
  need(composed && compositions.get(selection) === composed, 'expected a composed floor');
  need(rules === ERA_RULES ? composed.packIds.length === 1 : composed.layout === 'climb11', 'selection not playable under these deal rules');
  need(typeof rngForDomain === 'function', 'expected a domain RNG factory');
  const namespace = namespaces.get(rngForDomain);
  let deals = cache, key = namespace?.key;
  if (namespace) {
    need(namespace.rules === rules && namespace.selection === selection, 'RNG namespace does not match deal');
  } else {
    if (!injectedCaches.has(rngForDomain)) injectedCaches.set(rngForDomain, new Map());
    deals = injectedCaches.get(rngForDomain);
    key = `${rules}:${selection}`;
  }
  if (!deals.has(key)) {
    // Each domain has its own working stream, even if a caller retains the RNG.
    const rng = (...domain) => restoreRng(rngForDomain(...domain).serialize());
    const deal = makeDeal(composed, rng, rules);
    if (deals.size >= maxCachedDeals) deals.delete(deals.keys().next().value);
    deals.set(key, deal);
  }
  return deals.get(key);
}

export function resolveFloorCard(dealtCard, { aid = 0 } = {}) {
  const pack = floorCardPack(dealtCard?.sourcePackId ?? dealtCard?.sourceId?.split('/')[0]);
  const list = lists.find(list => FLOOR_CARD_LISTS[list] === dealtCard?.kind);
  const card = pack?.[list]?.find(card => card.sourceId === dealtCard.sourceId && card.variantKey === dealtCard.variantKey);
  need(card, 'unknown floor card');
  return resolvePackCard(pack, card, aid);
}
