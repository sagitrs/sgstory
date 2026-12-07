import { resolveCardDefinition } from './effects.js';
import { labExtraCards, makeLabDraft, makeLabShop } from './lab-run-policy.js';
import { permanentEraCards } from './world-era-combat.js';
import { deepFreeze, isAffliction } from './types.js';
import { ENCOUNTER_CATALOG, encounterPrinting, encounterRewardProfile, resolveEncounterPrinting } from '../worlds/encounter-catalog.js';
import { CURSE_CARDS, STATUS_CARDS } from '../worlds/affliction-cards.js';
import { ERA_COUNTDOWN_CURSES, FREQUENCY_JAM } from '../worlds/era-items.js';
import { DRAFT_WEIGHTS, ERA_PRICES, TIERS } from '../worlds/era-rules.js';
import { getHeroClass } from '../worlds/heroes.js';
import { act2Modifiers } from '../worlds/tower-act2.js';
import { act3Modifiers } from '../worlds/tower-act3.js';
import { towerCardDefinition } from '../worlds/tower-catalog.js';
import { masterworkRank, TOWER_CARDS, TOWER_CURSES } from '../worlds/tower-keywords.js';

const uniqueDefs = defs => [...new Map(defs.map(def => [def.id, def])).values()];
const allSkills = Object.values(ENCOUNTER_CATALOG.worlds).flatMap(world => world.boundSkills);
const skillsById = new Map(allSkills.map(skill => [skill.card.id, skill]));
export const sandboxSkill = id => skillsById.get(id);
export const sandboxAid = deck => deck.reduce((sum, { cardId }) => {
  const skill = sandboxSkill(cardId);
  return sum + (skill ? (skill.aid === 'order' ? 1 : -1) : 0);
}, 0);

export function sandboxCardPools(pool, heroId) {
  const selected = Object.values(pool).flat().map(encounterPrinting);
  const profiles = [...new Set(selected.map(encounterRewardProfile))];
  return {
    cards: uniqueDefs(profiles.flatMap(profile => localCards(profile, heroId))),
    relics: uniqueDefs(profiles.flatMap(profile => profile.relics)),
  };
}

export const localCards = (profile, heroId) => profile.cardIds.map(id => towerCardDefinition(id, heroId));

// Prefer the requested class/local bucket, falling back first in tier and
// then across buckets. There is no rejection loop when tiers are sparse.
function draw(preferred, fallback, used, weights, rng) {
  const available = cards => cards.filter(card => !used.includes(card.id));
  const first = available(preferred);
  const cards = first.length ? first : available(fallback);
  if (!cards.length) return null;
  const tiers = TIERS.map((rarity, i) => {
    const item = cards.filter(card => card.rarity === rarity);
    return { item, weight: item.length ? weights[i] : 0 };
  });
  return rng.pick(tiers.some(tier => tier.weight) ? rng.pickWeighted(tiers) : tiers.findLast(tier => tier.item.length).item);
}

export function sandboxDraft(state, node, floor) {
  if (state.lab) return makeLabDraft(state, node, floor.extraCards);
  const { rng } = floor, { type, r, col, card } = node;
  const pools = [getHeroClass(state.heroId).classCards, localCards(encounterRewardProfile(card), state.heroId)];
  const fallback = uniqueDefs([...pools.flat(), ...floor.cardPools.cards]);
  const ids = [];
  for (const [slot, bucket] of [0, 1, rng('payout', 'draft-source', r, col).nextInt(0, 1)].entries()) {
    const drawn = draw(pools[bucket], fallback, ids, DRAFT_WEIGHTS[type], rng('payout', 'draft', r, col, slot));
    if (drawn) ids.push(drawn.id);
  }
  return ids;
}

export function sandboxShopCards(state, floor) {
  if (state.lab) return makeLabShop(state, floor.extraCards);
  const pools = [getHeroClass(state.heroId).classCards, floor.cardPools.cards];
  const fallback = uniqueDefs(pools.flat()), used = [];
  return ['class-card', 'local-card'].map((slot, i) => {
    const def = draw(pools[i], fallback, used, DRAFT_WEIGHTS.normal, floor.rng('payout', 'shop', 'card', i));
    if (def) used.push(def.id);
    return { slot, kind: 'card', id: def?.id ?? null, tier: def?.rarity ?? null,
      price: def ? ERA_PRICES.card[TIERS.indexOf(def.rarity)] : null, sold: false };
  });
}

export function sandboxUpgrade(state, id) {
  const instance = state.deck.find(card => card.id === id);
  if (!instance || sandboxSkill(instance.cardId)) return null;
  const def = towerCardDefinition(instance.cardId, state.heroId) ?? (state.lab && labExtraCards(state.lab.mechanicIds).find(card => card.id === instance.cardId));
  if (!def) return null;
  if (def.masterwork) {
    const rank = masterworkRank(instance);
    return { instanceId: id, before: resolveCardDefinition(def), after: resolveCardDefinition(def),
      forgeRankBefore: rank, forgeRankAfter: rank + 1, instance: { ...instance, forgeRank: rank + 1 } };
  }
  return !instance.upgraded && def.upgrade ? { instanceId: id, before: resolveCardDefinition(def),
    after: resolveCardDefinition(def, true), instance: { ...instance, upgraded: true } } : null;
}

export function sandboxCombatOptions(state, floor) {
  const builtIn = new Set([...permanentEraCards(state.heroId), ...CURSE_CARDS, ...ERA_COUNTDOWN_CURSES.map(curse => curse.card),
    FREQUENCY_JAM, ...TOWER_CARDS, ...allSkills.map(skill => skill.card), ...(floor.extraCards ?? [])].map(def => def.id));
  const held = state.deck.map(instance => towerCardDefinition(instance.cardId, state.heroId)).filter(Boolean);
  return {
    cards: uniqueDefs([...floor.cardPools.cards, ...held]).filter(def => !builtIn.has(def.id)),
    boundCards: allSkills.map(skill => skill.card),
    modifiers: [...act2Modifiers(state.items), ...act3Modifiers(state.items)],
  };
}

const negativeIds = new Set([...CURSE_CARDS, ...STATUS_CARDS, ...TOWER_CURSES, ...ERA_COUNTDOWN_CURSES.map(curse => curse.card)]
  .filter(isAffliction).map(card => card.id));
const negativeInsertion = effect => effect.type === 'add-card' && negativeIds.has(effect.cardId);
const nativeCurseNotice = deepFreeze({
  en: 'To test native enemy curses, turn off Card Lab.',
  'zh-CN': '要测首领原生诅咒，请关 Card Lab。',
});

// Headless pre-run advisory; this scans the selected pool, never the private deal.
export function sandboxLabWarning(pool, lab) {
  if (!lab?.mechanicIds.length) return null;
  for (const id of Object.values(pool).flat()) {
    const def = resolveEncounterPrinting(encounterPrinting(id));
    const enemies = def.enemies ?? def.cast.map(person => person.combatProfile).filter(Boolean);
    if ([...enemies, ...(def.summons ?? [])].some(enemy => enemy.intents.some(intent => intent.effects.some(negativeInsertion)))) {
      return nativeCurseNotice;
    }
  }
  return null;
}
const intentLabel = {
  attack: ['Attack', '攻击'], block: ['Block', '格挡'], status: ['Status', '状态'], summon: ['Summon', '召唤'],
  heal: ['Heal', '恢复'], 'lose-hp': ['Lose HP', '失去生命'], 'add-card': ['Add card', '加入牌'],
};

// Apply only to enemy/summon intents, not modifiers, assists or player cards.
// Strip stale display copy too; a mixed attack must not still promise Pain.
export function sandboxLabEncounter(encounter) {
  const clean = enemy => ({ ...enemy, intents: enemy.intents.map(intent => {
    const effects = intent.effects.filter(effect => !negativeInsertion(effect));
    if (effects.length === intent.effects.length) return intent;
    const labels = [...new Set(effects.map(effect => effect.type))].map(type => intentLabel[type]);
    const type = !effects.length ? 'wait' : effects.length === 1 && ['attack', 'block', 'summon'].includes(effects[0].type) ? effects[0].type : 'mixed';
    return { ...intent, type, effects, name: labels.length ? labels.map(l => l[0]).join(' + ') : 'Wait',
      nameZh: labels.length ? labels.map(l => l[1]).join('＋') : '等待' };
  }) });
  return { ...encounter, enemies: encounter.enemies.map(clean), ...(encounter.summons && { summons: encounter.summons.map(clean) }) };
}
