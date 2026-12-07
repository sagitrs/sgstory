import { eraRemovable } from './pack-event-plan.js';
import { localCards, sandboxAid, sandboxSkill, sandboxUpgrade } from './sandbox-policy.js';
import { ENCOUNTER_CATALOG, encounterOrdinaryRelic, encounterRewardProfile, resolveEncounterPrinting } from '../worlds/encounter-catalog.js';
import { ERA_PACKS } from '../worlds/era-rules.js';
import { RELIC_SALVAGE_PRICES } from '../worlds/hamlet-rules.js';
import { getHeroClass } from '../worlds/heroes.js';
import { classifyTowerCard, isMasterworkCard, towerCardDefinition } from '../worlds/tower-catalog.js';
import { masterworkRank } from '../worlds/tower-keywords.js';

export function sandboxQuotes(state, { boss, contract }) {
  const aid = sandboxAid(state.deck);
  return { aid, sourceWorld: boss.source.worldId,
    duel: { kind: 'duel', championId: contract.targets[0].id, hp: contract.hp - contract.hpStep * aid },
    deliver: { kind: 'deliver', itemId: contract.itemId, quantity: 1, price: contract.price,
      facilityId: contract.targets[1].id, gold: contract.tribute + contract.tributeStep * aid } };
}

// Only source capabilities vary. Costs, selection, forecast and commit all
// pass through the same pack-event-plan transaction as the original events.
export function sandboxEventContext(state, node, floor) {
  const { r, col, card } = node;
  const { worldId: sourceWorld, star: sourceStar } = card.source;
  const profile = encounterRewardProfile(card);
  const authored = profile.eventPolicy === 'authored';
  const eventId = resolveEncounterPrinting(card).id;
  const rng = (...domain) => floor.rng('event', r, col, card.faceId, ...domain);
  const extraCards = [...floor.cardPools.cards, ...(floor.extraCards ?? []),
    ...state.deck.map(card => towerCardDefinition(card.cardId, state.heroId)).filter(def => def && def.rarity !== 'special')];
  const policy = {
    authored,
    boundSkills: ENCOUNTER_CATALOG.worlds[sourceWorld].boundSkills,
    floorSkill: sandboxSkill,
    upgrade: sandboxUpgrade,
    removable: (next, filter) => eraRemovable(next, filter === 'upgraded' ? 'ordinary' : filter, extraCards).filter(card =>
      filter !== 'upgraded' || (isMasterworkCard(card.cardId) ? masterworkRank(card) > 0 : card.upgraded)),
    canGrantCard: cardId => ['starter', 'ordinary'].includes(classifyTowerCard({ cardId }, state.heroId)),
    localCards: authored ? localCards(profile, state.heroId) : ERA_PACKS[sourceWorld].cards,
    factions: profile.factions,
    ordinaryRelic: encounterOrdinaryRelic,
    ...(authored && { salvagePrices: RELIC_SALVAGE_PRICES }),
  };
  return { sourceWorld, sourceStar, eventId, rng, peaceful: card.site === 'peaceful',
    boundId: `bound-custom-${r}-${col}`, quotes: next => sandboxQuotes(next, floor.deal),
    maxHPCap: getHeroClass(state.heroId).maxHp + 18, extraCards, policy,
    relicOffers: (next, faction, tier, choice, index) => rng(choice, index, 'relic')
      .shuffle(profile.relics.filter(relic => relic.faction === faction && relic.rarity === tier))
      .filter(relic => !next.items.includes(relic.id)),
    endpoint: node.type === 'endpoint' ? aid => resolveEncounterPrinting(card, { aid }) : null };
}
