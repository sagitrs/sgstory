import { createRng } from './rng.js';
import { check } from './types.js';
import { getHeroClass } from '../worlds/heroes.js';
import { CLIMB_RELICS, climbRelic } from '../worlds/climb-relics.js';
import {
  CIPHER_STRIP, CLIMB_PACKS, CLIMB_PRICES, CLIMB_ROWS, CLIMB_RULES, DELIVERY_GOODS, DRAFT_WEIGHTS,
  LOCAL_FACTIONS, NORMAL_ROWS, RESEARCH_TRADES, TIERS, VICTORY_GOLD,
} from '../worlds/climb-rules.js';

export const climbRng = (seed, world, ...domain) => createRng(JSON.stringify([CLIMB_RULES, seed, world, ...domain]));
export const climbNodeId = (world, r, col) => `${world}:${r}:${col}`;
const nodeRng = (state, node, ...domain) => climbRng(state.seed, node.world, node.r, node.col, ...domain);

// Internal graph includes the encounter/event IDs. The map presenter should
// keep event doors anonymous until the player commits to one.
export function generateClimbMap(seed, world, eventRegistry) {
  check(Object.hasOwn(CLIMB_PACKS, world), 'climb map', 'unknown world');
  const { normal, elite, boss } = CLIMB_PACKS[world].enemies;
  const normals = [0, 1].flatMap(bag => climbRng(seed, world, 'normal-bag', bag).shuffle(normal));
  const definitions = eventRegistry?.[world];
  check(Array.isArray(definitions), 'climb map', 'missing event registry');
  const doors = [...new Set(climbRng(seed, world, 'events').shuffle(definitions).map(event => event.id))];
  check(doors.length >= 4, 'climb map', 'at least four distinct event IDs required');
  let eventIndex = 0;
  const rows = CLIMB_ROWS.map((types, index) => types.map((type, col) => {
    const r = index + 1;
    let contentId = null;
    if (type === 'normal') contentId = normals[NORMAL_ROWS.indexOf(r)].id;
    if (type === 'elite') contentId = elite[0].id;
    if (type === 'endpoint') contentId = boss[0].id;
    if (type === 'event') contentId = doors[eventIndex++];
    return { id: climbNodeId(world, r, col), world, r, col, type, contentId,
      next: CLIMB_ROWS[r]?.map((_, nextCol) => climbNodeId(world, r + 1, nextCol)) ?? [] };
  }));
  return { world, rows, nodes: rows.flat() };
}

export function scheduledEncounter(node) {
  const { normal, elite, boss } = CLIMB_PACKS[node.world].enemies;
  if (node.type === 'normal') return normal.find(def => def.id === node.contentId);
  if (node.type === 'elite') return elite[0];
  if (node.type === 'endpoint') return boss[0];
}

function weightedCard(pool, used, weights, rng) {
  const buckets = TIERS.map(tier => pool.filter(card => card.rarity === tier && !used.includes(card.id)));
  const tier = rng.pickWeighted(buckets.map((item, index) => ({ item, weight: item.length ? weights[index] : 0 })));
  return rng.pick(tier);
}

export function climbDraft(state, node) {
  const pools = [getHeroClass(state.heroId).classCards, CLIMB_PACKS[node.world].cards];
  const sources = [0, 1, nodeRng(state, node, 'draft-source', 2).nextInt(0, 1)];
  const ids = [];
  sources.forEach((source, slot) => ids.push(weightedCard(pools[source], ids, DRAFT_WEIGHTS[node.type],
    nodeRng(state, node, 'draft', slot)).id));
  return ids;
}

const candidates = (items, world, faction, tier) => CLIMB_RELICS.filter(relic =>
  relic.world === world && relic.faction === faction && relic.rarity === tier && !items.includes(relic.id));

// Shops hold the rolled tier. Event prizes can also pin the named faction.
export function selectClimbRelic(items, world, faction, tier, rng, { sameTier = false, sameFaction = false } = {}) {
  const factions = sameFaction ? [faction] : [faction, ...LOCAL_FACTIONS[world].filter(local => local !== faction)];
  const tiers = sameTier ? [tier] : [tier, ...[...TIERS].reverse().filter(otherTier => otherTier !== tier)];
  for (const rarity of tiers) {
    for (const maker of factions) {
      const pool = candidates(items, world, maker, rarity);
      if (pool.length) return rng.pick(pool);
    }
  }
  return null;
}

export function climbVictoryOffer(state, node) {
  const gold = nodeRng(state, node, 'payout', 0).nextInt(...VICTORY_GOLD[node.type]);
  const [a, b] = LOCAL_FACTIONS[node.world];
  let roll = null;
  if (node.type === 'normal' && node.r === 1) roll = [a, 'common'];
  if (node.type === 'elite') {
    const faction = node.r === 2 ? (node.world === 'kiln' ? a : b) : nodeRng(state, node, 'drop-faction', 0).pick([a, b]);
    const tier = nodeRng(state, node, 'drop-tier', 0).nextInt(1, 4) <= 3 ? 'uncommon' : 'rare';
    roll = [faction, tier];
  }
  if (node.type === 'endpoint') roll = [b, 'rare'];
  return { gold, cardIds: climbDraft(state, node), relic: roll && selectClimbRelic(state.items, node.world,
    ...roll, nodeRng(state, node, 'drop', 0)), relicRoll: roll };
}

export function generateClimbShop(state, node) {
  const { world } = node;
  const { id, price } = DELIVERY_GOODS[world];
  const taken = [...state.items];
  const pools = [getHeroClass(state.heroId).classCards, CLIMB_PACKS[world].cards];
  return [
    { slot: 'good', kind: 'good', id, price },
    ...pools.map((pool, i) => {
      const slot = i === 0 ? 'class-card' : 'local-card';
      const card = weightedCard(pool, [], DRAFT_WEIGHTS.normal, nodeRng(state, node, 'shop-card', slot));
      return { slot, kind: 'card', id: card.id, tier: card.rarity, price: CLIMB_PRICES.card[TIERS.indexOf(card.rarity)] };
    }),
    ...LOCAL_FACTIONS[world].map((faction, i) => {
      const slot = i === 0 ? 'relic-a' : 'relic-b';
      const roll = nodeRng(state, node, 'shop-tier', slot).nextInt(1, 4);
      const tier = TIERS[(i === 0 ? (roll <= 2 ? 0 : 1) : (roll <= 3 ? 1 : 2))];
      const relic = selectClimbRelic(taken, world, faction, tier, nodeRng(state, node, 'shop-relic', slot), { sameTier: true });
      if (relic) taken.push(relic.id);
      return { slot, kind: 'relic', id: relic?.id ?? null, tier, price: relic ? CLIMB_PRICES.relic[TIERS.indexOf(tier)] : null };
    }),
  ];
}

export function researchExchange(state, node, optionId, inputTier, inputId) {
  const refusal = reasonKey => ({ allowed: false, reasonKey });
  if (node.world !== 'kiln' || !Object.hasOwn(RESEARCH_TRADES, inputTier)) return refusal('invalidResearchTrade');
  const input = climbRelic(inputId);
  if (!state.items.includes(inputId)) return refusal('researchInputNotOwned');
  if (input?.faction !== 'furnace-kin' || input.rarity !== inputTier) return refusal('researchInputWrongFactionOrTier');
  const { outputTier, count } = RESEARCH_TRADES[inputTier];
  const order = nodeRng(state, node, 'research', optionId).shuffle(candidates([], 'kiln', 'dwarven', outputTier));
  const outputs = order.filter(relic => !state.items.includes(relic.id)).slice(0, count);
  if (outputs.length < count) return refusal('notEnoughDistinctResearchOutputs');
  const items = [...state.items.filter(id => id !== inputId), ...outputs.map(relic => relic.id)];
  if (!items.includes(CIPHER_STRIP)) items.push(CIPHER_STRIP);
  return { allowed: true, input, outputs, outputTier, count, items };
}
