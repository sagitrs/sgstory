import { array, check, deepFreeze, sameData, unique, validateHeroClass } from '../engine/types.js';
import { WARRIOR } from './hero-warrior.js';
import { ROGUE } from './hero-rogue.js';

export const DEFAULT_HERO_ID = 'warrior';

export function uniqueHeroCards(heroes) {
  const definitions = new Map();
  for (const hero of heroes) {
    for (const card of [...hero.starterCards, ...hero.classCards]) {
      const existing = definitions.get(card.id);
      const shared = card.pool === 'starter' && card.heroId === undefined && sameData(existing, card);
      check(!existing || shared, 'registry card IDs', `duplicate ID ${card.id}`);
      definitions.set(card.id, existing ?? card);
    }
  }
  return [...definitions.values()];
}

export function createHeroRegistry(classes) {
  array(classes, 'hero registry', 1);
  const heroes = classes.map(hero => validateHeroClass(hero));
  unique(heroes.map(hero => hero.id), 'registry hero IDs');
  uniqueHeroCards(heroes);
  return deepFreeze(structuredClone(heroes));
}

// Register content modules here. Unlock policy is separate from card ownership
// so an unlocked class can use the same run and draft rules as a default class.
const heroes = createHeroRegistry([WARRIOR, ROGUE]);
const defaults = Object.freeze(heroes.filter(hero => hero.defaultUnlocked));

export const listHeroClasses = () => heroes;
export const listUnlockedHeroClasses = () => defaults;
export const getHeroClass = heroId => heroes.find(hero => hero.id === heroId);
export const getClassCards = heroId => getHeroClass(heroId)?.classCards;
