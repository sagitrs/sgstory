import { array, deepFreeze, unique, validateHeroClass, validateWorldPack } from '../engine/types.js';
import { floor20Base } from './floor20-base.js';
import { floor21Kiln } from './floor21-kiln.js';
import { floor22Marsh } from './floor22-marsh.js';
import { floor23Spire } from './floor23-spire.js';
import { WAYFARER } from './hero-wayfarer.js';

export { validateWorldPack };

export const DEFAULT_HERO_ID = 'wayfarer';
// Add new hero modules here; run creation and drafting consume only this catalog.
const heroes = deepFreeze([WAYFARER].map(hero => validateHeroClass(hero)));
unique(heroes.map(hero => hero.id), 'registry hero IDs');

export const listHeroClasses = () => heroes;
export const getHeroClass = heroId => heroes.find(hero => hero.id === heroId);
export const getClassCards = heroId => getHeroClass(heroId)?.classCards;

// The registry is an immutable, JSON-compatible value, not a process-global singleton.
export function createWorldRegistry(packs = []) {
  array(packs, 'registry');
  for (const pack of packs) validateWorldPack(pack);
  const copy = structuredClone(packs);
  unique(copy.map(pack => pack.floor), 'registry floors');
  unique(copy.map(pack => pack.id), 'registry World Pack IDs');
  const pools = key => copy.flatMap(pack => pack.pools?.[key] ?? []);
  const heroCards = heroes.flatMap(hero => [...hero.starterCards, ...hero.classCards]);
  unique([...heroCards, ...pools('cards'), ...pools('extraCards')].map(card => card.id), 'registry card IDs');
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
