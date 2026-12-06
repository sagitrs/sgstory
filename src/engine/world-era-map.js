import { composePacks, dealFloorFromPacks, resolveFloorCard, storyNodeId, storyRng, storyRngForFloor } from './floor-pack-deal.js';
import { check } from './types.js';
import { getHeroClass } from '../worlds/heroes.js';
import { ORDINARY_ERA_RELICS } from '../worlds/era-items.js';
import { ERA_PACKS, ERA_PRICES, ERA_RULES, isContestedEra,
  DELIVERY_GOODS, DRAFT_WEIGHTS, LOCAL_FACTIONS, TIERS, VICTORY_GOLD } from '../worlds/era-rules.js';
import { floorCardPack, storyPackId } from '../worlds/floor-card-packs.js';

export { storyNodeId as eraNodeId, storyRng as eraRng };
export const eraNodeRng = (state, { world, star, r, col }, ...domain) => storyRng(state.seed, world, star, r, col, ...domain);

const storyFloor = (seed, world, star) => dealFloorFromPacks(
  composePacks([storyPackId(world, star)], ERA_RULES), storyRngForFloor(seed, world, star), ERA_RULES).internal;
const eraRow = (row, world, star) => row.map(({ id, r, col, type, card, next }) => ({
  id, world, star, r, col, type, contentId: card?.eventId ?? card?.baseId ?? null, next: [...next],
}));

export function dealEraDoors(seed, world, star) {
  check(isContestedEra(star), 'era map', 'unknown door pool');
  return storyFloor(seed, world, star).nodes.filter(node => node.type === 'event').map(node => node.card.eventId);
}

export function eraNodesAt(seed, world, star, r) {
  return isContestedEra(star) ? eraRow(storyFloor(seed, world, star).rows[r - 1] ?? [], world, star) : [];
}

export function generateEraMap(seed, world, star) {
  const floor = storyFloor(seed, world, star);
  const rows = floor.rows.map(row => eraRow(row, world, star));
  const addresses = world === 'kiln' && star === 0 ? Object.freeze(floor.addresses.map(node => node.card.eventId)) : [];
  return { world, star, rows, nodes: rows.flat(), addresses };
}

export function eraScheduledEncounter({ world, star, type, contentId }, aid = 0) {
  const pack = floorCardPack(storyPackId(world, star));
  const card = type === 'endpoint' ? pack.bossCards[0] : type === 'elite' ? pack.eliteCards[0] :
    pack.combatCards.find(card => card.baseId === contentId);
  check(card, 'era map', 'unknown scheduled encounter');
  return resolveFloorCard(card, { aid });
}

function weightedCard(pool, used, weights, rng) {
  const buckets = TIERS.map(tier => pool.filter(card => card.rarity === tier && !used.includes(card.id)));
  return rng.pick(rng.pickWeighted(buckets.map((item, index) => ({ item, weight: item.length ? weights[index] : 0 }))));
}

export function eraDraft(state, node) {
  const pools = [getHeroClass(state.heroId).classCards, ERA_PACKS[node.world].cards];
  const ids = [];
  [0, 1, eraNodeRng(state, node, 'draft-source', 2).nextInt(0, 1)].forEach((source, slot) =>
    ids.push(weightedCard(pools[source], ids, DRAFT_WEIGHTS[node.type], eraNodeRng(state, node, 'draft', slot)).id));
  return ids;
}

// Shuffle the catalog before filtering custody; a different sacrifice cannot reroll it.
export function eraRelicOffers(state, node, faction, tier, domain) {
  return eraNodeRng(state, node, ...domain).shuffle(ORDINARY_ERA_RELICS.filter(relic =>
    relic.world === node.world && relic.faction === faction && relic.rarity === tier)).filter(relic => !state.items.includes(relic.id));
}

function relicDrop(state, node, faction, tier, domain, { sameTier = false, sameFaction = false } = {}) {
  const factions = sameFaction ? [faction] : [faction, ...LOCAL_FACTIONS[node.world].filter(local => local !== faction)];
  const tiers = sameTier ? [tier] : [tier, ...[...TIERS].reverse().filter(other => other !== tier)];
  for (const rarity of tiers) {
    for (const maker of factions) {
      const [relic] = eraRelicOffers(state, node, maker, rarity, domain);
      if (relic) return relic;
    }
  }
  return null;
}

export function eraVictoryOffer(state, node, { cache = true } = {}) {
  const gold = eraNodeRng(state, node, 'payout', 0).nextInt(...VICTORY_GOLD[node.type]);
  const [a, b] = LOCAL_FACTIONS[node.world];
  let roll;
  if (node.type === 'normal' && node.r === 1 && cache) roll = [a, 'common'];
  if (node.type === 'elite') {
    const faction = node.r === 2 ? (node.world === 'kiln' ? a : b) : eraNodeRng(state, node, 'drop-faction', 0).pick([a, b]);
    const tier = eraNodeRng(state, node, 'drop-tier', 0).nextInt(1, 4) <= 3 ? 'uncommon' : 'rare';
    roll = [faction, tier];
  }
  if (node.type === 'endpoint') roll = [b, 'rare'];
  return { gold, relic: roll ? relicDrop(state, node, ...roll, ['drop', 0], { sameTier: node.r === 1 }) : null };
}

export function generateEraShop(state, node) {
  const { world } = node;
  const { id, price } = DELIVERY_GOODS[world];
  const admission = { ...state, items: [...state.items] };
  const pools = [getHeroClass(state.heroId).classCards, ERA_PACKS[world].cards];
  return [
    { slot: 'good', kind: 'good', id, price },
    ...pools.map((pool, i) => {
      const slot = i === 0 ? 'class-card' : 'local-card';
      const card = weightedCard(pool, [], DRAFT_WEIGHTS.normal, eraNodeRng(state, node, 'shop-card', slot));
      return { slot, kind: 'card', id: card.id, tier: card.rarity, price: ERA_PRICES.card[TIERS.indexOf(card.rarity)] };
    }),
    ...LOCAL_FACTIONS[world].map((faction, i) => {
      const slot = i === 0 ? 'relic-a' : 'relic-b';
      const roll = eraNodeRng(state, node, 'shop-tier', slot).nextInt(1, 4);
      const tier = TIERS[i === 0 ? (roll <= 2 ? 0 : 1) : (roll <= 3 ? 1 : 2)];
      const relic = relicDrop(admission, node, faction, tier, ['shop-relic', slot], { sameTier: true });
      if (relic) admission.items.push(relic.id);
      return { slot, kind: 'relic', id: relic?.id ?? null, tier, price: relic ? ERA_PRICES.relic[TIERS.indexOf(tier)] : null };
    }),
  ];
}
