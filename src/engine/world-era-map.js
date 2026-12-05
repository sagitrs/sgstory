import { createRng } from './rng.js';
import { check } from './types.js';
import { getHeroClass } from '../worlds/heroes.js';
import { ORDINARY_ERA_RELICS } from '../worlds/era-items.js';
import { DISTRICT_ADDRESSES, ERA_DOORS, ERA_PACKS, ERA_PRICES, ERA_ROWS, ERA_RULES, isContestedEra,
  DELIVERY_GOODS, DRAFT_WEIGHTS, LOCAL_FACTIONS, NORMAL_ROWS, TIERS, VICTORY_GOLD } from '../worlds/era-rules.js';

export const eraRng = (seed, world, star, ...domain) => createRng(JSON.stringify([ERA_RULES, seed, world, star, ...domain]));
export const eraNodeId = (world, star, r, col) => `${world}:${star}:${r}:${col}`;
export const eraNodeRng = (state, { world, star, r, col }, ...domain) => eraRng(state.seed, world, star, r, col, ...domain);

export function dealEraDoors(seed, world, star) {
  if (world === 'kiln' && star === 1) {
    const rng = eraRng(seed, world, star, 'split-doors');
    const [daughter, ironback] = rng.shuffle(['two-wanderers', 'monument-of-patches']);
    const [bardin, mira] = rng.shuffle(['last-manual', 'orphan-hearth']);
    return [...rng.shuffle([daughter, bardin]), ...rng.shuffle([ironback, mira])];
  }
  const pool = world === 'kiln' ? ERA_DOORS.kiln[star] : ERA_DOORS[world];
  check(isContestedEra(star) && Array.isArray(pool), 'era map', 'unknown door pool');
  return eraRng(seed, world, star, 'events').shuffle(pool);
}

export function eraNodesAt(seed, world, star, r) {
  if (!isContestedEra(star)) return [];
  const { normal, elite, boss } = ERA_PACKS[world].enemies;
  return (ERA_ROWS[r - 1] ?? []).map((type, col) => {
    let contentId = null;
    if (type === 'normal') {
      const i = NORMAL_ROWS.indexOf(r);
      contentId = eraRng(seed, world, star, 'normal-bag', Math.floor(i / normal.length)).shuffle(normal)[i % normal.length].id;
    }
    if (type === 'elite') contentId = elite[0].id;
    if (type === 'endpoint') contentId = boss[0].id;
    if (type === 'event') contentId = dealEraDoors(seed, world, star)[(r === 3 ? 0 : 2) + col];
    return { id: eraNodeId(world, star, r, col), world, star, r, col, type, contentId,
      next: ERA_ROWS[r]?.map((_, nextCol) => eraNodeId(world, star, r + 1, nextCol)) ?? [] };
  });
}

export function generateEraMap(seed, world, star) {
  check(Object.hasOwn(ERA_PACKS, world) && Number.isInteger(star) && star >= 0 && star <= 6, 'era map', 'unknown world or star');
  const rows = isContestedEra(star) ? ERA_ROWS.map((_, i) => eraNodesAt(seed, world, star, i + 1)) : [];
  return { world, star, rows, nodes: rows.flat(), addresses: world === 'kiln' && star === 0 ? DISTRICT_ADDRESSES : [] };
}

export function eraScheduledEncounter(node, aid = 0) {
  const { world, star, type, contentId } = node;
  const { normal, elite, boss } = ERA_PACKS[world].enemies;
  const endpoint = type === 'endpoint';
  const encounter = endpoint ? boss[0] : type === 'elite' ? elite[0] : normal.find(def => def.id === contentId);
  check(encounter, 'era map', 'unknown scheduled encounter');
  const k = world === 'kiln' ? Math.abs(3 - star) : 0;
  if (!endpoint && k === 0) return encounter;
  return { ...encounter, enemies: encounter.enemies.map(enemy => ({
    ...enemy,
    maxHp: endpoint ? enemy.maxHp + 28 * k - 6 * aid : Math.ceil(enemy.maxHp * (1 + 0.25 * k)),
    intents: k === 0 ? enemy.intents : enemy.intents.map((intent, i) => {
      const effects = intent.effects.map(effect => effect.type === 'attack' ? { ...effect, amount: effect.amount + k } : effect);
      if (endpoint && i < 2) {
        effects.push({ type: 'attack', amount: (i === 0 ? 6 : 5) + 2 * k });
        return { ...intent, type: 'mixed', effects };
      }
      return { ...intent, effects };
    }),
  })) };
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
