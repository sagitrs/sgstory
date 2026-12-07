import { check, deepFreeze, validateCardDef } from '../engine/types.js';
import { ROGUE } from './hero-rogue.js';
import { WARRIOR } from './hero-warrior.js';

export const TRAVELER_JOB_CATALOG = 'traveler-jobs/1';
export const TRAVELER_MAX_HP_BONUS = 24;

// Share authored card faces, not the Classic registry, unlocks or menu order.
function job({ id, name, starterCards, starterDeck, classCards, maxHp, maxEnergy, drawPerTurn, maxHandSize }, zh) {
  return { id, name: { en: name, 'zh-CN': zh }, initiallyUnlocked: true, maxHp,
    starterCards, starterDeck: starterDeck.map(card => card.cardId), jobCards: classCards,
    combat: { maxEnergy, drawPerTurn, maxHandSize } };
}

function validateJobs(jobs) {
  const need = (ok, why) => check(ok, TRAVELER_JOB_CATALOG, why);
  const owner = new Map();
  const positive = n => Number.isSafeInteger(n) && n > 0;
  const ids = new Set();
  for (const def of jobs) {
    need(/^[a-z][a-z0-9-]*$/.test(def.id) && !ids.has(def.id) && Object.hasOwn(def.name, 'en') &&
      Object.hasOwn(def.name, 'zh-CN') && Object.values(def.name).every(name => typeof name === 'string' && name.trim()) &&
      typeof def.initiallyUnlocked === 'boolean' && positive(def.maxHp) &&
      Object.values(def.combat).every(positive), 'invalid job identity or stats');
    ids.add(def.id);
    const starters = new Set(def.starterCards.map(card => card.id));
    need(starters.size === def.starterCards.length && def.starterDeck.length >= 5 &&
      def.starterDeck.every(id => starters.has(id)) && def.jobCards.length > 0, 'invalid starter deck or job pool');
    const seen = new Set();
    for (const card of [...def.starterCards, ...def.jobCards]) {
      validateCardDef(card);
      const shared = starters.has(card.id) && card.heroId === undefined;
      need(!seen.has(card.id) && (shared || card.heroId === def.id) &&
        (owner.get(card.id) === undefined || shared && owner.get(card.id) === card), 'duplicate or misowned card');
      need(starters.has(card.id) ? card.pool === 'starter' :
        card.pool === 'class' && ['common', 'uncommon', 'rare'].includes(card.rarity), 'invalid card pool');
      seen.add(card.id);
      owner.set(card.id, card);
    }
  }
  return deepFreeze(jobs);
}

export const TRAVELER_JOBS = validateJobs([job(WARRIOR, '战士'), job(ROGUE, '盗贼')]);
const byId = new Map(TRAVELER_JOBS.map(def => [def.id, def]));
export const getTravelerJob = id => byId.get(id);
