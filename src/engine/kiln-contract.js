import { startCombat, playCard, endTurn } from './combat.js';
import { createRng, validateSeed } from './rng.js';
import { check, COMBAT_PHASES, deepFreeze } from './types.js';
import { getHeroClass } from '../worlds/heroes.js';
import { BASE, CARGO, EXCHANGE, ROBBERY, ROUTE_REVISION, VERBS } from '../worlds/kiln-contract-data.js';

export const KILN_SCHEMA = 'kiln/1';
export const validContractId = id => typeof id === 'string' && /^[a-z0-9-]{1,80}$/.test(id);
export const validKilnSeed = seed => Number.isSafeInteger(seed) || (typeof seed === 'string' && seed.length <= 128);

// Only the combat adapter sees a status definition. The cargo stays an
// ordinary permanent deck instance; no classic catalog includes it.
const cargoProjection = deepFreeze({ id: CARGO.id, name: 'Sealed Forge Core',
  type: 'status', rarity: 'special', cost: null, targetMode: 'none', effects: [], flags: {} });

export function kilnCardDefinitions(heroId, carried = false) {
  const { starterCards } = getHeroClass(heroId);
  return carried ? [...starterCards, cargoProjection] : starterCards;
}

export function createKiln({ seed = 0, heroId = 'warrior', contractId = 'trial' } = {}) {
  const hero = getHeroClass(heroId);
  check(hero, 'kiln', 'unknown hero');
  check(validContractId(contractId) && validKilnSeed(seed), 'kiln', 'invalid identity or seed');
  return { schema: KILN_SCHEMA, routeRevision: ROUTE_REVISION, contractId, revision: 0,
    seed: validateSeed(seed), rng: createRng(seed).serialize(), heroId, visit: 1, location: EXCHANGE, phase: 'exchange',
    player: { hp: hero.maxHp, maxHp: hero.maxHp, gold: 99 },
    deck: structuredClone(hero.starterDeck), nextCardId: hero.starterDeck.length + 1, relics: [],
    side: 'visitor', forgeOutlaw: false, colossus: 'active',
    entities: { merchant: 'present', runesmith: 'present', 'hearth-guard': 'present' },
    commissionUsed: false, cargo: { status: 'stock' }, battles: 0,
    combat: null, encounterOrigin: null, pendingReward: null, receipt: null };
}

const bind = (state, payload) => ({ ...payload, contractId: state.contractId, revision: state.revision });
const denied = reasonKey => ({ allowed: false, reasonKey, forecastKey: null, params: {},
  requiresConfirm: false, command: null });

export function resolveVerb(state, verbId, entityId, selection) {
  if (state.phase !== 'exchange') return denied('notExchange');
  if (!Object.hasOwn(VERBS, verbId) || VERBS[verbId].target !== entityId) return denied('wrongTarget');
  if (state.entities[entityId] !== 'present') return denied('withdrawn');
  const { cost } = VERBS[verbId];
  const allow = (forecastKey, ready, extra = {}) => ({ allowed: true, reasonKey: null, forecastKey,
    params: { cost, ...extra }, requiresConfirm: ready,
    command: ready ? bind(state, { type: 'VERB', verbId, entityId, ...(selection !== undefined && { selection }) }) : null });
  if (verbId === 'trade') {
    if (selection === undefined) return allow(state.cargo.status === 'stock' ? 'tradeForecast' : 'coreSold', false);
    if (selection !== CARGO.id) return denied('invalidSelection');
    if (state.cargo.status !== 'stock') return denied('coreSold');
    if (state.player.gold < cost) return denied('notEnoughGold');
    return allow('tradeForecast', true);
  }
  if (verbId === 'rob') {
    if (selection !== undefined) return denied('invalidSelection');
    if (state.cargo.status !== 'stock') return denied('coreSold');
    if (state.forgeOutlaw) return denied('outlawRefusal');
    return allow('robForecast', true);
  }
  if (state.forgeOutlaw) return denied('outlawRefusal');
  if (state.commissionUsed) return denied('commissionUsed');
  if (state.player.gold < cost) return denied('notEnoughGold');
  const eligible = state.deck.filter(card => !card.upgraded &&
    kilnCardDefinitions(state.heroId).some(def => def.id === card.cardId && def.upgrade));
  if (!eligible.length) return denied('invalidSelection');
  if (selection !== undefined && !eligible.some(card => card.id === selection)) return denied('invalidSelection');
  return allow('commissionForecast', selection !== undefined, { eligible: eligible.map(card => card.id) });
}

function takeCore(state) {
  check(state.cargo.status === 'stock' && !state.deck.some(card => card.cardId === CARGO.id), 'cargo', 'not in stock');
  const id = `card-${state.nextCardId++}`;
  state.deck.push({ id, cardId: CARGO.id, upgraded: false });
  state.cargo = { status: 'carried', instanceId: id };
}

// K1 has no sale/surrender route. This custody operation is independent of
// any route (and never credits gold or chooses an allegiance).
export function settleCargo(state, instanceId, status) {
  const matches = state.deck.filter(card => card.cardId === CARGO.id);
  check(['sold', 'surrendered', 'forfeited'].includes(status) && state.cargo.status === 'carried' &&
    state.cargo.instanceId === instanceId && matches.length === 1 && matches[0].id === instanceId &&
    !matches[0].upgraded && state.deck.filter(card => card.id === instanceId).length === 1 && !state.combat,
  'cargo', 'invalid custody settlement');
  return { ...state, deck: state.deck.filter(card => card.id !== instanceId), cargo: { status } };
}

export function kilnReceipt(state, outcome) {
  return { contractId: state.contractId, heroId: state.heroId, visits: state.visit, outcome, worldOutcome: 'occupied',
    forgeOutlaw: state.forgeOutlaw, cargoDisposition: state.cargo.status, finalGold: state.player.gold, battles: state.battles };
}

function finish(state, outcome) {
  state.phase = 'terminal';
  state.location = BASE;
  state.receipt = kilnReceipt(state, outcome);
}

export function dispatchKiln(state, command, record) {
  check(command?.contractId === state.contractId && command.revision === state.revision,
    'kiln', 'stale revision');
  const next = structuredClone(state);
  next.revision++;
  switch (command.type) {
    case 'VERB': {
      const { verbId, entityId, selection } = command;
      const resolved = resolveVerb(state, verbId, entityId, selection);
      check(resolved.command, 'kiln', resolved.reasonKey ?? 'selection required');
      next.player.gold -= resolved.params.cost;
      if (verbId === 'trade') takeCore(next);
      if (verbId === 'commission') {
        next.commissionUsed = true;
        next.deck.find(card => card.id === selection).upgraded = true;
      }
      if (verbId === 'rob') {
        const { maxHp, maxEnergy, drawPerTurn, maxHandSize } = getHeroClass(state.heroId);
        next.forgeOutlaw = true;
        next.phase = 'combat';
        next.encounterOrigin = ROBBERY.id;
        next.combat = startCombat({ player: { hp: state.player.hp, maxHp, maxEnergy, drawPerTurn, maxHandSize },
          deck: state.deck, cards: kilnCardDefinitions(state.heroId), encounter: ROBBERY, rng: state.rng }, record);
        next.rng = next.combat.rng;
      }
      break;
    }
    case 'PLAY_CARD': case 'END_TURN': {
      check(state.phase === 'combat' && state.combat, 'kiln', 'not in combat');
      const combat = command.type === 'PLAY_CARD' ?
        playCard(state.combat, command.cardInstanceId, command.targetId, record) : endTurn(state.combat, record);
      next.player.hp = combat.player.hp;
      next.rng = combat.rng;
      next.combat = combat;
      if (combat.phase !== COMBAT_PHASES.PLAYER) {
        next.combat = null;
        next.battles++;
        if (combat.phase === COMBAT_PHASES.VICTORY) {
          next.phase = 'reward';
          next.pendingReward = { origin: ROBBERY.id, cargoId: CARGO.id, gold: ROBBERY.gold };
          next.entities.merchant = next.entities['hearth-guard'] = 'withdrawn';
        } else finish(next, 'defeat');
      }
      break;
    }
    case 'CLAIM_REWARD':
      check(state.phase === 'reward' && state.pendingReward, 'kiln', 'no pending reward');
      takeCore(next);
      next.player.gold += ROBBERY.gold;
      next.pendingReward = null;
      next.phase = 'exchange';
      break;
    case 'LEAVE':
      check(state.phase === 'exchange', 'kiln', 'not in exchange');
      finish(next, 'trial-ended');
      break;
    default: check(false, 'kiln', 'unknown command');
  }
  return next;
}
