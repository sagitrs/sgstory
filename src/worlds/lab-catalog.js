import { array, check, deepFreeze, id, integer, member, shape, string, unique } from '../engine/types.js';
import { CURSE_CARDS, STATUS_CARDS } from './affliction-cards.js';
import { ERA_COUNTDOWN_CURSES, FREQUENCY_JAM } from './era-items.js';
import { ERA_PACKS } from './era-rules.js';
import { EXPEDITION_WORLDS } from './expedition-defs.js';
import { listHeroClasses } from './heroes.js';
import { LAB_BATCH1 } from './lab-batch1.js';
import { TOWER_CARDS, TOWER_CURSES } from './tower-keywords.js';

export const LAB_CATALOG_VERSION = 'lab-cards/1';
export const CUSTOM_LAB_SCHEMA = 'custom/2';
export const CUSTOM_LAB_RULES = 'custom-lab/1';

// SVG keys in primitives.js. Keep the registry headless (no UI import).
const icons = `talk observe settings portal blessing combat attack drawPile discardPile exhaustPile block power skill status
  curse elite boss event shop pedestal treasure rest advance relic pendant altar-card reward enemy player buff debuff summon
  mixed wait anvil glass-reeds star-orbit`.split(/\s+/);
const phases = Object.freeze({ finale: 'quote', 'step-dial': 'quote', 'fold-guard': 'quote', pickup: 'quote', flywheel: 'quote',
  doom: 'status', exact: 'hit', spill: 'hit', edge: 'quote', morph: 'held', needle: 'destination', discount: 'held',
  unspent: 'handEnd', 'no-verdict': 'handEnd', 'no-edge': 'handEnd' });

const reservedIds = new Set([
  ...listHeroClasses().flatMap(hero => [...hero.starterCards, ...hero.classCards]),
  ...Object.values(ERA_PACKS).flatMap(pack => pack.cards),
  ...Object.values(EXPEDITION_WORLDS).flatMap(world => world.boundSkills.map(skill => skill.card)),
  ...CURSE_CARDS, ...STATUS_CARDS, ...ERA_COUNTDOWN_CURSES.map(curse => curse.card), FREQUENCY_JAM, ...TOWER_CARDS, ...TOWER_CURSES,
].map(card => card.id));

function bilingual(copy, path) {
  shape(copy, ['en', 'zh-CN'], [], path);
  for (const line of Object.values(copy)) string(line, path);
}

function validateFace(face, path, playable) {
  check(face, path, 'missing face');
  for (const field of ['names', 'rules', 'micro']) bilingual(face[field], `${path}.${field}`);
  array(face.effects, `${path}.effects`, playable ? 1 : 0, playable ? Infinity : 0);
  for (const effect of face.effects) {
    member(effect?.type, ['attack', 'block', 'status'], `${path}.effect`);
    const status = effect.type === 'status';
    const attack = effect.type === 'attack';
    shape(effect, ['type', 'amount', ...(status ? ['status'] : [])], attack ? ['hits', 'target'] : status ? ['target'] : [], path);
    integer(effect.amount, `${path}.amount`, 1);
    if (status) member(effect.status, ['doom'], `${path}.status`);
    if (Object.hasOwn(effect, 'hits')) integer(effect.hits, `${path}.hits`, 1);
    if (Object.hasOwn(effect, 'target')) member(effect.target, ['target', 'all-enemies'], `${path}.target`);
  }
}

export function validateLabCatalog(packs) {
  array(packs, 'lab catalog', 1);
  const packIds = [], cardIds = [...reservedIds];
  for (const pack of packs) {
    const p = `lab catalog.${pack?.id}`;
    shape(pack, ['id', 'title', 'tags', 'orderedCards', 'samplePriority', 'stressCard', 'handlers'], [], p);
    id(pack.id, p);
    packIds.push(pack.id);
    bilingual(pack.title, `${p}.title`);
    array(pack.tags, `${p}.tags`, 1);
    pack.tags.forEach(tag => id(tag, `${p}.tags`));
    array(pack.orderedCards, `${p}.orderedCards`, 3);
    array(pack.samplePriority, `${p}.samplePriority`, 3, pack.orderedCards.length);
    unique(pack.samplePriority, `${p}.samplePriority`);
    for (const key of pack.samplePriority) check(pack.orderedCards.some(card => card.id === key), p, 'invalid samplePriority');
    shape(pack.handlers, [], Object.keys(phases), `${p}.handlers`);
    for (const [key, handler] of Object.entries(pack.handlers)) {
      shape(handler, ['phase', 'preview'], [], `${p}.handlers.${key}`);
      check(handler.phase === phases[key] && handler.preview === 'transition', p, 'invalid trigger phase or missing preview semantics');
    }
    for (const card of [...pack.orderedCards, pack.stressCard]) {
      const c = `${p}.${card?.id}`;
      const playable = card !== pack.stressCard;
      shape(card, ['id', 'name', 'names', 'type', 'rarity', 'cost', 'targetMode', 'icon', 'trigger', 'flags', 'effects', 'rules', 'micro', 'description'],
        playable ? ['upgrade', 'bonus', 'alternate', 'maxHits'] : ['unplayable', 'combatOnly'], c);
      id(card.id, c);
      cardIds.push(card.id);
      member(card.icon, icons, `${c}.icon`);
      check(Object.hasOwn(pack.handlers, card.trigger), c, 'unknown trigger or missing preview semantics');
      validateFace(card, c, playable);
      check(card.name === card.names.en && card.description === card.rules.en, c, 'invalid base copy');
      shape(card.flags, [], playable ? ['exhaust'] : ['ethereal'], `${c}.flags`);
      check(Object.values(card.flags).every(flag => typeof flag === 'boolean'), c, 'expected boolean flags');
      if (playable) {
        member(card.type, ['attack', 'skill', 'power'], `${c}.type`);
        member(card.rarity, ['common', 'uncommon', 'rare'], `${c}.rarity`);
        member(card.targetMode, ['self', 'single-enemy', 'all-enemies'], `${c}.targetMode`);
        if (card.trigger === 'flywheel') check(card.cost === 'X', c, 'expected X cost');
        else integer(card.cost, `${c}.cost`, 0, 6);
        check(phases[card.trigger] !== 'handEnd', c, 'invalid playable trigger');
        shape(card.upgrade, ['names', 'rules', 'micro', 'description', 'effects'], ['alternate', 'bonus', 'maxHits'], `${c}+`);
        validateFace(card.upgrade, `${c}+`, true);
        check(card.upgrade.description === card.upgrade.rules.en, c, 'invalid upgrade copy');
        for (const lang of ['en', 'zh-CN']) check(card.upgrade.names[lang] === `${card.names[lang]}+`, c, 'invalid + name');
        for (const key of { finale: ['bonus'], 'step-dial': ['alternate'], 'fold-guard': ['alternate'], pickup: ['bonus'],
          flywheel: ['maxHits'], exact: ['bonus'], spill: ['bonus'], edge: ['alternate'], morph: ['alternate'] }[card.trigger] ?? []) {
          integer(card[key], `${c}.${key}`, 1);
          integer(card.upgrade[key] ?? card[key], `${c}+.${key}`, 1);
        }
      } else {
        check(card.type === 'curse' && card.rarity === 'special' && card.cost === null && card.targetMode === 'none' &&
          card.unplayable === true && card.combatOnly === true && card.flags?.ethereal === true && !card.upgrade &&
          phases[card.trigger] === 'handEnd', c, 'invalid stress curse');
      }
    }
  }
  unique(packIds, 'lab pack IDs');
  unique(cardIds, 'lab card IDs');
  return true;
}

export function createLabCatalog(packs, version = LAB_CATALOG_VERSION) {
  validateLabCatalog(packs);
  const frozen = deepFreeze(structuredClone(packs));
  return deepFreeze({ version, packs: frozen, mechanicIds: frozen.map(pack => pack.id),
    byPack: Object.fromEntries(frozen.map(pack => [pack.id, pack])),
    byCard: Object.fromEntries(frozen.flatMap(pack => [...pack.orderedCards, pack.stressCard].map(card => [card.id, card]))) });
}

export const LAB_CATALOG = createLabCatalog(LAB_BATCH1);
export const LAB_MECHANIC_IDS = LAB_CATALOG.mechanicIds;
export const labPack = id => Object.hasOwn(LAB_CATALOG.byPack, id) ? LAB_CATALOG.byPack[id] : undefined;
export const labCard = id => Object.hasOwn(LAB_CATALOG.byCard, id) ? LAB_CATALOG.byCard[id] : undefined;
