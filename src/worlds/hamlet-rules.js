import { deepFreeze, isAffliction } from '../engine/types.js';
import { floorSkill } from '../engine/world-expedition.js';
import { CURSE_CARDS, STATUS_CARDS } from './affliction-cards.js';
import { CIPHER_STRIP, CLIMB_PACKS, DELIVERY_GOODS, TIERS } from './climb-rules.js';
import {
  BLUEPRINT, BOX, CLASP, ERA_COUNTDOWN_CURSES, FREQUENCY_JAM, LAB_RARES, ordinaryEraRelic, RING, RING_RARES,
} from './era-items.js';
import { listHeroClasses, uniqueHeroCards } from './heroes.js';

export const HAMLET_SCHEMA = 'worlds/6';
export const HAMLET_RULES = 'hamlet/1';
export const HAMLET_MODE = 'hamlet';
export const MAX_EMBARK_PRINCIPAL = 200;
export const FIRST_AID_RATIO = 0.40;
export const INFIRMARY_HEAL_COST = 20;
export const INFIRMARY_HEAL_AMOUNT = 15;
export const MAX_TRACK_LEVEL = 3;

export const CARD_SALVAGE_PRICES = deepFreeze({ common: 5, uncommon: 9, rare: 15 });
export const RELIC_SALVAGE_PRICES = deepFreeze({ common: 12, uncommon: 20, rare: 32 });
export const SAFE_RETENTION_BY_D = Object.freeze([0, 0, 30, 50, 65, 65]);
export const EMERGENCY_PENALTY_PP = 25;
export const GOLD_MIN_D = 2;
export const SPOIL_MIN_D = 3;

const name = (en, zh) => ({ en, 'zh-CN': zh });
const track = (id, en, zh, levels, costs) => ({ id, name: name(en, zh), levels, costs });
export const HAMLET_BUILDINGS = deepFreeze([
  { id: 'training-hall', name: name('Training Hall', '演武场'), tracks: [
    track('card-case', 'Card Case', '牌匣', [2, 3, 4, 5], [55, 85, 130]),
    track('instruction', 'Instruction', '授业', [
      { faces: { common: 'base' }, rareMax: 0 },
      { faces: { common: 'both', uncommon: 'base' }, rareMax: 0 },
      { faces: { common: 'both', uncommon: 'both', rare: 'base' }, rareMax: 1 },
      { faces: { common: 'both', uncommon: 'both', rare: 'both' }, rareMax: 2 },
    ], [60, 100, 150]),
  ] },
  { id: 'reliquary', name: name('Reliquary', '器物库'), tracks: [
    track('rack', 'Relic Rack', '挂架', [1, 2, 3, 4], [60, 90, 150]),
    track('appraisal', 'Appraisal Desk', '鉴定台', [
      { uncommonMax: 0, rareMax: 0 }, { uncommonMax: 1, rareMax: 0 },
      { uncommonMax: null, rareMax: 1 }, { uncommonMax: null, rareMax: 2 },
    ], [70, 110, 160]),
  ] },
  { id: 'waystone-depot', name: name('Waystone Depot', '归途驿站'), tracks: [
    track('seal', 'Strongbox Seal', '钱匣封条', [0, 5, 10, 15], [50, 85, 120]),
    track('packs', 'Pack Frame', '驮架', [1, 2, 3, 4], [60, 90, 130]),
  ] },
  { id: 'hearth-infirmary', name: name('Hearth Infirmary', '炉边医舍'), tracks: [
    track('cauldron', 'Tonic Cauldron', '药锅', [0, 4, 8, 12], [40, 65, 100]),
    track('bandaging', 'Field Bandaging', '巧手包扎', [0, 3, 6, 9], [45, 70, 105]),
  ] },
]);
export const HAMLET_TRACKS = deepFreeze(Object.fromEntries(HAMLET_BUILDINGS.flatMap(building =>
  building.tracks.map(def => [def.id, { ...def, buildingId: building.id }]))));

export const safeRetentionRate = (d, sealLevel) => d < GOLD_MIN_D ? 0 :
  SAFE_RETENTION_BY_D[Math.min(d, SAFE_RETENTION_BY_D.length - 1)] + HAMLET_TRACKS.seal.levels[sealLevel];
export const retreatSpoilCap = (d, packsLevel, emergency = false) => d < SPOIL_MIN_D ? 0 :
  Math.max(0, HAMLET_TRACKS.packs.levels[packsLevel] - Number(emergency));
export const restHeal = (hp, maxHP, cauldronLevel) =>
  Math.min(maxHP - hp, Math.ceil(maxHP * 0.30) + HAMLET_TRACKS.cauldron.levels[cauldronLevel]);
export const smithHeal = (hp, maxHP, bandagingLevel) =>
  Math.min(maxHP - hp, HAMLET_TRACKS.bandaging.levels[bandagingLevel]);

// The same permanent catalog as era combat, without depending on its runtime.
const permanentCards = new Map([
  ...uniqueHeroCards(listHeroClasses()), ...Object.values(CLIMB_PACKS).flatMap(pack => pack.cards),
].map(def => [def.id, def]));
export function hamletCardDefinition(cardId, heroId) {
  const def = permanentCards.get(cardId);
  if (def?.heroId !== undefined && heroId !== undefined && def.heroId !== heroId) return undefined;
  return def;
}
export const isTrainingCard = instance => instance?.temporary === true ||
  (typeof instance?.id === 'string' && instance.id.startsWith('train-'));

export function classifyHamletCard(instance, heroId) {
  if (isTrainingCard(instance)) return 'training';
  const cardId = instance?.cardId;
  if (cardId === FREQUENCY_JAM.id) return 'jam';
  if (ERA_COUNTDOWN_CURSES.some(curse => curse.id === cardId)) return 'countdown-curse';
  if (floorSkill(cardId)) return 'floor-bound';
  if (CURSE_CARDS.some(def => def.id === cardId)) return 'curse';
  if (STATUS_CARDS.some(def => def.id === cardId)) return 'status';
  const def = hamletCardDefinition(cardId, heroId);
  if (!def || isAffliction(def)) return 'unknown';
  if (def.pool === 'starter') return 'starter';
  return TIERS.includes(def.rarity) ? 'ordinary' : 'unknown';
}

export function isHamletCardUpgradable(instance, heroId) {
  const kind = classifyHamletCard(instance, heroId);
  return (kind === 'ordinary' || kind === 'starter') && instance.upgraded === false &&
    Boolean(hamletCardDefinition(instance.cardId, heroId)?.upgrade);
}

export const HAMLET_KEEPSAKES = Object.freeze([CIPHER_STRIP, BOX, CLASP, RING]);
export const ACTIVE_KEEPSAKES = Object.freeze([CLASP, RING]);
export const STORY_RARE_RELIC_IDS = Object.freeze([BLUEPRINT, ...LAB_RARES, ...RING_RARES]);
export const ROUTE_FREIGHT_IDS = Object.freeze(Object.values(DELIVERY_GOODS).map(good => good.id));

export function classifyHamletRelic(id) {
  const relic = ordinaryEraRelic(id);
  if (relic) return { kind: 'ordinary', rarity: relic.rarity, storyRare: false };
  if (STORY_RARE_RELIC_IDS.includes(id)) return { kind: 'story-rare', rarity: 'rare', storyRare: true };
  if (HAMLET_KEEPSAKES.includes(id)) return { kind: 'keepsake' };
  if (ROUTE_FREIGHT_IDS.includes(id)) return { kind: 'freight' };
  return { kind: 'unknown' };
}

export function instructionAllows(level, { rarity, upgraded }) {
  const faces = HAMLET_TRACKS.instruction.levels[level].faces;
  return Object.hasOwn(faces, rarity) && (faces[rarity] === 'both' || upgraded === false);
}
export function appraisalAllows(level, { uncommonCount, rareCount }) {
  const { uncommonMax, rareMax } = HAMLET_TRACKS.appraisal.levels[level];
  return uncommonCount <= (uncommonMax ?? Infinity) && rareCount <= rareMax;
}

// Earliest quality unlock, or null if the item cannot go in that slot at any tier.
// Counts include the item itself when supplied (for hints on aggregate limits).
export function upgradeRequirementHint(kind, item, { uncommonCount, rareCount } = {}) {
  if (kind === 'card') {
    const category = classifyHamletCard(item);
    if (category !== 'ordinary' && !(category === 'starter' && item.upgraded === true)) return null;
    const rarity = category === 'starter' ? 'common' : hamletCardDefinition(item.cardId).rarity;
    const level = HAMLET_TRACKS.instruction.levels.findIndex((tier, i) =>
      instructionAllows(i, { rarity, upgraded: item.upgraded }) &&
      (rareCount ?? Number(rarity === 'rare')) <= tier.rareMax);
    return level < 0 ? null : { trackId: 'instruction', level };
  }
  if (kind === 'relic') {
    const { rarity } = classifyHamletRelic(item);
    if (!rarity) return null;
    const level = HAMLET_TRACKS.appraisal.levels.findIndex((_, i) => appraisalAllows(i, {
      uncommonCount: uncommonCount ?? Number(rarity === 'uncommon'), rareCount: rareCount ?? Number(rarity === 'rare'),
    }));
    return level < 0 ? null : { trackId: 'appraisal', level };
  }
  return null;
}
