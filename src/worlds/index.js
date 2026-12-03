import { array, check, deepFreeze, unique, validateCardDef, validateWorldPack } from '../engine/types.js';
import { floor20Base } from './floor20-base.js';
import { floor21Kiln } from './floor21-kiln.js';
import { floor22Marsh } from './floor22-marsh.js';
import { floor23Spire } from './floor23-spire.js';
import { listHeroClasses, uniqueHeroCards } from './heroes.js';

import { STATUS_CARDS, CURSE_CARDS } from './affliction-cards.js';

for (const [type, cards] of [['status', STATUS_CARDS], ['curse', CURSE_CARDS]]) {
  for (const card of cards) {
    validateCardDef(card);
    check(card.type === type && !card.pool, card.id, `invalid shared ${type} card`);
  }
  deepFreeze(cards);
}

export { validateWorldPack, STATUS_CARDS, CURSE_CARDS };
export { DEFAULT_HERO_ID, createHeroRegistry, getClassCards, getHeroClass, listHeroClasses, listUnlockedHeroClasses } from './heroes.js';

// The registry is an immutable, JSON-compatible value, not a process-global singleton.
export function createWorldRegistry(packs = []) {
  array(packs, 'registry');
  for (const pack of packs) validateWorldPack(pack);
  const copy = structuredClone(packs);
  unique(copy.map(pack => pack.floor), 'registry floors');
  unique(copy.map(pack => pack.id), 'registry World Pack IDs');
  const pools = key => copy.flatMap(pack => pack.pools?.[key] ?? []);
  const heroCards = uniqueHeroCards(listHeroClasses());
  unique([...heroCards, ...pools('cards'), ...pools('extraCards'), ...STATUS_CARDS, ...CURSE_CARDS].map(card => card.id), 'registry card IDs');
  for (const key of ['relics', 'blessings']) unique(pools(key).map(def => def.id), `registry ${key} IDs`);
  return deepFreeze(copy.sort((a, b) => a.floor - b.floor));
}

export function registerWorldPack(registry, pack) {
  return createWorldRegistry([...registry, pack]);
}

export function getWorldPack(registry, floorOrId) {
  return registry.find(pack => pack.floor === floorOrId || pack.id === floorOrId);
}

export function listWorldPacks(registry) {
  return [...registry];
}

export function createDefaultWorldRegistry() {
  return createWorldRegistry([floor20Base, floor21Kiln, floor22Marsh, floor23Spire]);
}
