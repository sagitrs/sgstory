import { resolveCardDefinition } from './effects.js';
import { floorSkill } from './world-expedition.js';
import { makeEraAssist, permanentEraCards } from './world-era-combat.js';
import { CURSE_CARDS } from '../worlds/affliction-cards.js';
import { HUNGOVER } from '../worlds/climb-afflictions.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { validateEraFactionCoverage } from '../worlds/era-factions.js';
import { BLUEPRINT, BOX, CLASP, FREQUENCY_JAM, HEAVY_MEMORY, LAB_RARES, ordinaryEraRelic, RING, RING_RARES } from '../worlds/era-items.js';
import { CIPHER_STRIP, ERA_PACKS, LOCAL_FACTIONS, TIERS } from '../worlds/era-rules.js';
import { getHeroClass } from '../worlds/heroes.js';

const deny = reasonKey => ({ allowed: false, reasonKey });

export function eraUpgrade(state, instanceId, extraCards = []) {
  const instance = state.deck.find(card => card.id === instanceId);
  const def = instance && !instance.upgraded && [...permanentEraCards(state.heroId), ...extraCards].find(card => card.id === instance.cardId);
  return def?.upgrade ? { instanceId, before: resolveCardDefinition(def), after: resolveCardDefinition(def, true) } : null;
}

export function eraRemovable(state, filter = 'ordinary', extraCards = []) {
  const catalog = [...permanentEraCards(state.heroId), ...extraCards];
  return state.deck.filter(instance => /^card-[1-9]\d*$/.test(instance.id) && (filter !== 'upgraded' || instance.upgraded) &&
    (catalog.some(def => def.id === instance.cardId && (filter !== 'starter-or-curse' || def.pool === 'starter')) ||
      (filter !== 'upgraded' && CURSE_CARDS.some(def => def.id === instance.cardId))));
}
export function validDeck(state, extraCards = []) {
  const catalog = [...permanentEraCards(state.heroId), ...extraCards];
  const cards = state.deck.flatMap(instance => {
    const def = catalog.find(def => def.id === instance.cardId);
    return def ? [resolveCardDefinition(def, instance.upgraded)] : [];
  }).filter(def => def.cost !== null && !['status', 'curse'].includes(def.type));
  return cards.length >= 5 && cards.some(def => def.effects.some(effect => {
    const enemy = effect.target === 'all-enemies' || (effect.target !== 'self' &&
      ['single-enemy', 'all-enemies'].includes(def.targetMode) && (effect.target === 'target' || effect.type === 'attack'));
    return enemy && effect.amount > 0 && (effect.type === 'attack' || (effect.type === 'status' && effect.status === 'poison'));
  }));
}

export function addCard(state, cardId, extra) {
  state.deck.push({ id: `card-${state.nextCardId++}`, cardId, upgraded: false, ...extra });
}
const addCurse = (state, curse) => addCard(state, curse.id, { combatsRemaining: curse.combatsRemaining, lastCountedNode: null });

// Choices carry costs and ordered typed effects, never executable callbacks.
// Forecast, dispatch and ledger replay all run the same atomic plan.
export function eventPlan(state, context, choice, target, selection, victory = false) {
  const next = { ...state, deck: structuredClone(state.deck), items: [...state.items] };
  const { sourceWorld, eventId, quotes, boundId, maxHPCap, extraCards, policy } = context;
  const canOffer = id => policy?.canOfferCard?.(id) ?? true;
  const canAcquire = (kind, id) => policy?.canAcquireCard?.(kind, id) ?? true;
  const upgradeCard = policy?.upgrade ?? ((view, id) => eraUpgrade(view, id, extraCards));
  const forecast = [];
  const { give, remove, upgrade, pick } = selection ?? {};
  const used = new Set();
  const use = key => used.add(key);
  const applyHeal = amount => { const heal = Math.min(amount, next.maxHP - next.hp); next.hp += heal; return heal; };
  const effects = [...(choice.cost ?? []), ...(choice.effects ?? [])];
  if (remove?.some(id => upgrade?.includes(id))) return deny('sameRemoveAndUpgrade');
  for (const [i, effect] of effects.entries()) {
    const { type, amount } = effect;
    const rng = (...purpose) => context.rng(choice.id, i, ...purpose);
    const relicOffers = (faction, tier) => context.relicOffers(next, faction, tier, choice.id, i);
    switch (type) {
      case 'gold':
        if (!Number.isSafeInteger(amount) || next.gold + amount < 0) return deny('notEnoughGold');
        next.gold += amount;
        forecast.push({ type, amount });
        break;
      case 'lose-hp': {
        const loss = amount * (effect.perRemoval ? remove?.length ?? 0 : 1);
        if (loss < 1 || next.hp <= loss) return deny('notEnoughHp');
        next.hp -= loss;
        forecast.push({ type, amount: loss });
        break;
      }
      case 'heal': case 'full-heal':
        forecast.push({ type, amount: applyHeal(type === 'heal' ? amount : next.maxHP) });
        break;
      case 'heal-roll': {
        const eligible = effect.outcomes.filter(({ cardId }) => !cardId || canOffer(cardId));
        if (!eligible.length) return deny('notEnoughCards');
        const outcomes = eligible.map(({ heal, cardId }) => ({ heal: Math.min(heal, next.maxHP - next.hp),
          ...(cardId && { cardId }), probability: 1 / eligible.length }));
        const outcome = rng('heal').pick(outcomes);
        if (outcome.cardId && !canAcquire('event', outcome.cardId)) return deny('unknownEventCard');
        applyHeal(outcome.heal);
        if (outcome.cardId) addCard(next, outcome.cardId);
        forecast.push({ type, outcomes });
        break;
      }
      case 'max-hp': {
        const mira = { 'watering-down-the-pot': 6, 'orphan-hearth': 10, 'smoking-canteen': 8 };
        if (!Object.hasOwn(mira, eventId) || target?.id !== 'mira' || mira[eventId] !== amount) return deny('invalidMaxHP');
        const gain = Math.min(maxHPCap - next.maxHP, amount);
        next.maxHP += gain;
        forecast.push({ type, amount: gain, maxHP: next.maxHP });
        break;
      }
      case 'remove': {
        use('remove');
        const eligible = policy?.removable?.(next, effect.filter) ?? eraRemovable(next, effect.filter, extraCards);
        if (!remove || remove.length < (effect.min ?? 1) || remove.length > (effect.max ?? 1) ||
          !remove.every(id => eligible.some(instance => instance.id === id))) return deny('invalidRemoval');
        forecast.push({ type, cards: eligible.filter(instance => remove.includes(instance.id)) });
        next.deck = next.deck.filter(instance => !remove.includes(instance.id));
        break;
      }
      case 'upgrade': {
        const eligible = next.deck.filter(instance => upgradeCard(next, instance.id)).map(instance => instance.id);
        const n = effect.count ?? 1;
        const ids = effect.random ? rng('upgrade').shuffle(eligible).slice(0, n) : upgrade;
        if (!effect.random) use('upgrade');
        if (ids?.length !== n || !ids.every(id => eligible.includes(id))) return deny('invalidUpgrade');
        const upgrades = ids.map(id => upgradeCard(next, id));
        forecast.push({ type, cards: upgrades.map(({ instance, ...preview }) => preview) });
        next.deck = next.deck.map(instance => {
          const change = upgrades.find(entry => entry.instanceId === instance.id);
          return change ? change.instance ?? { ...instance, upgraded: true } : instance;
        });
        break;
      }
      case 'card': {
        if (!canAcquire('event', effect.cardId) ||
          !(policy?.canGrantCard?.(effect.cardId) ?? permanentEraCards(state.heroId).some(def => def.id === effect.cardId)))
          return deny('unknownEventCard');
        addCard(next, effect.cardId);
        forecast.push({ type, cardId: effect.cardId });
        break;
      }
      case 'card-offer': {
        const pool = effect.pool === 'local' ? policy?.localCards ?? ERA_PACKS[sourceWorld].cards :
          policy?.classCards ?? getHeroClass(state.heroId).classCards;
        const count = effect.choose ? 3 : 1;
        const eligible = pool.filter(card => card.rarity === effect.tier && canOffer(card.id));
        const offers = context.offeredCardId === undefined ? rng('cards').shuffle(eligible).slice(0, count) :
          eligible.filter(card => card.id === context.offeredCardId).slice(0, 1);
        if (offers.length !== count) return deny('notEnoughCards');
        const card = effect.choose ? offers.find(card => card.id === pick) : offers[0];
        if (effect.choose) use('pick');
        if (!card) return { ...deny('pickOfferedCard'), offers: offers.map(card => resolveCardDefinition(card, effect.upgraded)) };
        if (!canAcquire('event', card.id)) return deny('unknownEventCard');
        addCard(next, card.id, { upgraded: Boolean(effect.upgraded) });
        forecast.push({ type, offers: offers.map(card => resolveCardDefinition(card, effect.upgraded)), cardId: card.id });
        break;
      }
      case 'curse':
        if (effect.cardId !== HUNGOVER.id || !canAcquire('curse', effect.cardId)) return deny('unknownEventCurse');
        addCurse(next, HUNGOVER);
        forecast.push({ type, cardId: HUNGOVER.id, combatsRemaining: HUNGOVER.combatsRemaining });
        break;
      case 'relic': {
        const factions = effect.sameFaction ? [effect.faction] : [effect.faction, ...(policy?.factions ?? LOCAL_FACTIONS[sourceWorld]).filter(f => f !== effect.faction)];
        const relic = factions.flatMap(f => relicOffers(f, effect.tier))[0];
        if (!relic && !victory) return deny('noUnownedRelic');
        if (relic) next.items.push(relic.id);
        forecast.push({ type, itemId: relic?.id ?? null });
        break;
      }
      case 'give': case 'salvage': case 'exchange': {
        use('give');
        const relic = (policy?.ordinaryRelic ?? ordinaryEraRelic)(give);
        if (!relic || relic.world !== sourceWorld || !next.items.includes(give) ||
          (effect.faction && relic.faction !== effect.faction) || (effect.tiers && !effect.tiers.includes(relic.rarity))) return deny('invalidOrdinaryRelic');
        const tier = effect.outputTier === 'next' ? TIERS[TIERS.indexOf(relic.rarity) + 1] : effect.outputTier ?? relic.rarity;
        const n = effect.count ?? 1;
        const outputs = type === 'exchange' ? relicOffers(effect.outputFaction ?? relic.faction, tier).slice(0, n).map(item => item.id) : [];
        if (type === 'exchange' && outputs.length !== n) return deny('notEnoughDistinctRelics');
        const gold = type === 'salvage' ? (policy?.salvagePrices ?? { common: 100, uncommon: 180, rare: 300 })[relic.rarity] : 0;
        next.items = [...next.items.filter(id => id !== give), ...outputs];
        next.gold += gold;
        forecast.push({ type, give, outputs, gold });
        break;
      }
      case 'charity':
        if (next.items.some(id => ordinaryEraRelic(id)?.faction === 'furnace-kin')) return deny('eligibleSalvageHeld');
        next.gold += 30;
        forecast.push({ type: 'gold', amount: 30 });
        break;
      case 'linked': {
        const reward = linkedPlan(next, eventId, effect.itemId, rng('reserved'), canAcquire);
        if (!reward.allowed) return reward;
        forecast.push({ type, ...reward.params });
        break;
      }
      case 'aid': {
        const side = effect.side ?? target?.aidSide;
        const skill = (policy?.boundSkills ?? EXPEDITION_WORLDS[sourceWorld].boundSkills).find(skill => skill.aid === side);
        const id = boundId;
        const granted = skill && canAcquire('aid', skill.card.id) &&
          next.deck.filter(card => (policy?.floorSkill ?? floorSkill)(card.cardId)).length < 2 && !next.deck.some(card => card.id === id);
        if (!granted && !victory) return deny('unavailableAid');
        const before = quotes(next);
        if (granted) next.deck.push({ id, cardId: skill.card.id, upgraded: false });
        forecast.push({ type, side, cardId: granted ? skill.card.id : null, before, after: quotes(next) });
        break;
      }
      case 'pass': break;
      default: return deny('unknownEventOperation');
    }
  }
  if (!Object.keys(selection ?? {}).every(key => used.has(key))) return deny('unusedSelection');
  if (used.has('remove') && !validDeck(next, extraCards)) return deny('unsafeRemainingDeck');
  const { hp, maxHP, gold, deck, nextCardId, items } = next;
  return { allowed: true, forecast, economy: { hp, maxHP, gold, deck, nextCardId, items }, outcomeKey: choice.outcomeKey ?? choice.id };
}

function linkedPlan(state, eventId, itemId, rng, canAcquire) {
  const site = { [BOX]: 'two-wanderers', [CLASP]: 'chief-tech', [RING]: 'monument-of-patches',
    [BLUEPRINT]: 'last-manual', decode: 'central-lab', memorial: 'junk-shop' };
  if (!Object.hasOwn(site, itemId) || eventId !== site[itemId]) return deny('wrongCustodySite');
  let take = null;
  let outputs = [itemId];
  const jam = state.deck.filter(card => card.cardId === FREQUENCY_JAM.id);
  if (itemId === BLUEPRINT) take = CLASP;
  if (itemId === 'decode') {
    take = BOX;
    if (jam.length !== 1) return deny('missingLinkedJam');
    outputs = rng.shuffle(LAB_RARES).filter(id => !state.items.includes(id)).slice(0, 2);
    if (outputs.length !== 2) return deny('notEnoughDistinctRelics');
    if (!state.items.includes(CIPHER_STRIP)) outputs.push(CIPHER_STRIP);
  }
  if (itemId === 'memorial') { take = RING; outputs = [...RING_RARES]; }
  if (take && !state.items.includes(take)) return deny('missingCustodyItem');
  if (outputs.some(id => state.items.includes(id)) || (itemId === BOX && jam.length)) return deny('alreadyOwned');
  const removed = itemId === 'decode' ? jam[0].id : null;
  state.deck = state.deck.filter(card => card.id !== removed);
  state.items = [...state.items.filter(id => id !== take), ...outputs];
  const grant = itemId === BOX ? FREQUENCY_JAM.id : itemId === RING ? HEAVY_MEMORY.id : null;
  if (grant && !canAcquire('linked', grant)) return deny('unknownEventCard');
  if (itemId === BOX) addCard(state, grant);
  if (itemId === RING) addCurse(state, HEAVY_MEMORY);
  return { allowed: true, params: { take, outputs, removed, card: grant ? state.deck.at(-1) : null } };
}

export function legalEraSelection(selection) {
  if (selection == null) return true;
  if (typeof selection !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(selection))) return false;
  const keys = Reflect.ownKeys(selection);
  return keys.length > 0 && keys.every(key => {
    const value = selection[key];
    if (key === 'give' || key === 'pick') return typeof value === 'string';
    return (key === 'remove' || key === 'upgrade') && Array.isArray(value) && value.length >= 1 && value.length <= 2 &&
      new Set(value).size === value.length && [...value].every(id => typeof id === 'string');
  });
}

export function attackPlan(state, context, event, targetId) {
  if (context.peaceful) return deny('peacefulStop');
  if (context.lockedTarget && targetId !== context.lockedTarget) return deny('lockedAttackTarget');
  if (context.endpoint) {
    const quote = context.quotes(state);
    if (targetId !== (context.policy ? quote.duel.championId : EXPEDITION_WORLDS[context.sourceWorld].endpoint.targets[0].id)) return deny('wrongTarget');
    return { allowed: true, targetId, encounter: context.endpoint(quote.aid), quote: quote.duel, transit: quote.transit };
  }
  const target = event?.cast.find(person => person.id === targetId && person.combatProfile);
  if (!target) return deny('wrongTarget');
  const enemies = event.cast.filter(person => person.combatProfile && (person === target ||
    (target.group && person.group === target.group))).map(person => person.combatProfile);
  const ally = event.cast.find(person => person.aidSide && event.hostileEdges?.some(([from, to]) => target.group === from && person.group === to));
  const outcomeKey = target.victoryOutcomeKey ?? null;
  const effects = [...(event.outcomes?.[outcomeKey]?.effects ?? [])];
  if (effects.some(effect => !['card', 'relic', 'aid'].includes(effect.type))) return deny('invalidVictoryOutcome');
  if (ally && !effects.some(effect => effect.type === 'aid')) effects.unshift({ type: 'aid', side: ally.aidSide });
  const reward = eventPlan(state, context, { id: outcomeKey ?? 'attack', effects }, ally, null, true);
  if (!reward.allowed) return reward;
  const encounter = { id: event.id, enemies, ...(event.summons && { summons: event.summons }) };
  // Authored encounters have already been checked against their own catalog.
  if (!context.policy?.authored) validateEraFactionCoverage([encounter]);
  return { ...reward, targetId, encounter,
    enemyCount: enemies.length, totalHP: enemies.reduce((sum, enemy) => sum + enemy.maxHp, 0),
    assistDef: makeEraAssist(event.id, ally), ally, outcomeKey };
}
