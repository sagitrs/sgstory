import { createRng } from './rng.js';
import { isSandboxDealSchema } from './sandbox-deal.js';
import { array, check, sameData, shape, unique } from './types.js';
import { DRAFT_WEIGHTS, ERA_PRICES, TIERS } from '../worlds/era-rules.js';
import { LAB_CATALOG_VERSION, LAB_MECHANIC_IDS, labPack } from '../worlds/lab-catalog.js';

const path = 'lab configuration';
export function normalizeLab(lab, { canonical = false } = {}) {
  if (lab === undefined && !canonical) return null;
  shape(lab, ['mechanicIds', 'openingSamples', 'curseStress'], [], path);
  array(lab.mechanicIds, path, canonical ? 1 : 0, LAB_MECHANIC_IDS.length);
  check(Reflect.ownKeys(lab.mechanicIds).length === lab.mechanicIds.length + 1, path, 'unexpected mechanicIds field');
  unique(lab.mechanicIds, path);
  const mechanicIds = LAB_MECHANIC_IDS.filter(id => lab.mechanicIds.includes(id));
  check(mechanicIds.length === lab.mechanicIds.length, path, 'unknown mechanic ID');
  check(!canonical || sameData(mechanicIds, lab.mechanicIds), path, 'noncanonical mechanic order');
  const { openingSamples, curseStress } = lab;
  check(typeof openingSamples === 'boolean' && typeof curseStress === 'boolean', path, 'expected boolean toggles');
  return mechanicIds.length ? { mechanicIds, openingSamples, curseStress } : null;
}

export function labOpeningSamples(mechanicIds) {
  const priorities = LAB_MECHANIC_IDS.filter(id => mechanicIds.includes(id)).map(id => labPack(id).samplePriority);
  return Array.from({ length: priorities.length ? 3 : 0 }, (_, i) => priorities[i % priorities.length][Math.floor(i / priorities.length)]);
}

export const labExtraCards = mechanicIds => mechanicIds.flatMap(id => labPack(id).orderedCards);
export const labLootRng = (seed, packIds, mechanicIds, ...domain) =>
  createRng(JSON.stringify(['lab-loot/1', seed, packIds, LAB_CATALOG_VERSION, mechanicIds, ...domain]));

function draw(pool, used, weights, rng) {
  const options = TIERS.map((rarity, i) => {
    const item = pool.filter(card => card.rarity === rarity && !used.includes(card.id));
    return { item, weight: item.length ? weights[i] : 0 };
  });
  if (weights === DRAFT_WEIGHTS.endpoint) return rng.pick(options.findLast(option => option.item.length).item);
  return rng.pick(rng.pickWeighted(options));
}

export const sandboxLabLootRng = (seed, labCatalog, mechanicIds, kind, r, col, slot) =>
  createRng(JSON.stringify(['sandbox-lab-loot/1', seed, labCatalog, mechanicIds, kind, r, col, slot]));

export function makeLabDraft({ schema, seed, packIds, labCatalog, lab: { mechanicIds } }, { r, col, type }, pool = labExtraCards(mechanicIds)) {
  const used = [];
  for (let slot = 0; slot < 3; slot++) {
    const rng = isSandboxDealSchema(schema) ? sandboxLabLootRng(seed, labCatalog, mechanicIds, 'draft', r, col, slot) :
      labLootRng(seed, packIds, mechanicIds, 'draft', r, col, slot);
    used.push(draw(pool, used, DRAFT_WEIGHTS[type], rng).id);
  }
  return used;
}

export function makeLabShop({ schema, seed, packIds, labCatalog, lab: { mechanicIds } }, pool = labExtraCards(mechanicIds), { r = 4, col = 0 } = {}) {
  const used = [];
  return ['class-card', 'local-card'].map(slot => {
    const rng = isSandboxDealSchema(schema) ? sandboxLabLootRng(seed, labCatalog, mechanicIds, 'shop', r, col, slot) :
      labLootRng(seed, packIds, mechanicIds, 'shop', slot, 'card');
    const { id, rarity: tier } = draw(pool, used, DRAFT_WEIGHTS.normal, rng);
    used.push(id);
    return { slot, kind: 'card', id, tier, price: ERA_PRICES.card[TIERS.indexOf(tier)], sold: false };
  });
}
