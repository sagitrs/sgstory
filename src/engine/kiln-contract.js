import { startCombat, playCard, endTurn } from './combat.js';
import { createRng, restoreRng, validateSeed } from './rng.js';
import { check, COMBAT_PHASES } from './types.js';
import { getHeroClass } from '../worlds/heroes.js';
import {
  BASE, CARGO, COLOSSUS, DISCOVERY_VERBS, ENCOUNTERS, ENTITIES, EXCHANGE, FOUNDRY, GATE, KEEPER, KILN_CARDS, KILN_RELICS,
  LANDING, LOCKER, RELIEF, RELIEF_GUARD, REST_HP, ROBBERY, ROUTE_REVISION, SLAG, SUPPLIES, TRIAL_REVISION, VALVE, VERBS,
} from '../worlds/kiln-contract-data.js';

export const KILN_SCHEMA = 'kiln/2';
export const validContractId = id => typeof id === 'string' && /^[a-z0-9-]{1,80}$/.test(id);
export const validKilnSeed = seed => Number.isSafeInteger(seed) || (typeof seed === 'string' && seed.length <= 128);

export const isTrial = state => state.routeRevision === TRIAL_REVISION;
export const kilnRelicDefinitions = state => state.relics.map(id => KILN_RELICS.find(def => def.id === id));
export const draftPool = (heroId, origin) => [...getHeroClass(heroId).classCards, ...KILN_CARDS]
  .filter(def => origin !== COLOSSUS.id || def.rarity === 'rare');

export function kilnCardDefinitions(state) {
  const { starterCards } = getHeroClass(state.heroId);
  return [...starterCards, ...(!isTrial(state) ? draftPool(state.heroId, SLAG.id) : [])];
}

export function createKiln({ seed = 0, heroId = 'warrior', contractId = 'contract', routeRevision = ROUTE_REVISION } = {}) {
  const hero = getHeroClass(heroId);
  check(hero, 'kiln', 'unknown hero');
  check(validContractId(contractId) && validKilnSeed(seed), 'kiln', 'invalid identity or seed');
  check([TRIAL_REVISION, ROUTE_REVISION].includes(routeRevision), 'kiln', 'unknown route revision');
  const trial = routeRevision === TRIAL_REVISION;
  return { schema: KILN_SCHEMA, routeRevision, contractId, revision: 0,
    seed: validateSeed(seed), rng: createRng(seed).serialize(), heroId, visit: 1,
    location: trial ? EXCHANGE : LANDING, phase: trial ? 'exchange' : 'landing',
    player: { hp: hero.maxHp, maxHp: hero.maxHp, gold: 99 },
    deck: structuredClone(hero.starterDeck), nextCardId: hero.starterDeck.length + 1, relics: [],
    side: 'visitor', forgeOutlaw: false, colossus: 'active',
    entities: { merchant: 'present', runesmith: 'present', 'hearth-guard': 'present', ...(!trial && { [RELIEF_GUARD]: 'present' }) },
    commissionUsed: false, cargo: { status: 'stock' }, legacyCoreSlot: null, battles: 0,
    combat: null, encounterOrigin: null, pendingReward: null, receipt: null,
    ...(!trial && { gatePassed: false, valveKeeper: 'present', tollPaid: false, freeUpgradeUsed: false,
      restUsed: false, supplyClaimed: false, landingPick: null, bossPick: null }),
  };
}

const bind = (state, payload) => ({ ...payload, contractId: state.contractId, revision: state.revision });
const denied = reasonKey => ({ allowed: false, reasonKey, forecastKey: null, params: {},
  requiresConfirm: false, command: null });
export const barredExchange = state => state.visit === 2 && state.side === 'kiln';
export const reliefPost = state => state.visit === 2 && state.forgeOutlaw && !barredExchange(state) &&
  state.entities[RELIEF_GUARD] === 'present';
export const supplyEntity = state => state.valveKeeper === 'defeated' ? LOCKER : KEEPER;
export const fixedExit = state => ({ landing: 'landingPass', exchange: reliefPost(state) ? 'withdraw' : 'leave',
  gate: state.visit === 1 ? 'retreat' : 'gateExit', foundry: 'extract', interlude: 'returnKiln' })[state.phase];

export function roomTargets(state) {
  if (isTrial(state)) return state.phase === 'exchange' ? ['merchant', 'runesmith'] : [];
  switch (state.phase) {
    case 'landing': return ['slag-runner', 'boundary-stele'];
    case 'exchange':
      if (barredExchange(state)) return ['ancestor-hearth'];
      if (state.visit === 2 && state.forgeOutlaw) {
        return [...(reliefPost(state) ? [RELIEF_GUARD] : []), 'runesmith', 'ancestor-hearth'];
      }
      return ['merchant', 'runesmith', 'ancestor-hearth'];
    case 'gate': return [supplyEntity(state), 'pressure-gauge'];
    case 'foundry': return ['piston-colossus', 'crown-anvil'];
    default: return [];
  }
}

function discoveryLore(state, entityId) {
  switch (entityId) {
    case 'merchant': return state.visit === 1 ? 'merchantFirstLore' : 'merchantReturnLore';
    case 'runesmith':
      if (state.forgeOutlaw) return 'runesmithOutlawLore';
      return state.side === 'forgehold' && state.colossus === 'destroyed' ? 'runesmithLiberatedLore' : 'runesmithLore';
    case 'ancestor-hearth': return barredExchange(state) ? 'hearthBarredLore' : 'ancestorHearthLore';
    case KEEPER:
      if (state.visit === 1) return 'keeperFirstLore';
      return state.side === 'kiln' ? 'keeperPledgedLore' : 'keeperReturnLore';
    case 'pressure-gauge': return state.colossus === 'destroyed' ? 'gaugeLiberatedLore' : 'pressureGaugeLore';
    case RELIEF_GUARD: return state.colossus === 'destroyed' ? 'reliefLiberatedLore' : 'reliefGuardLore';
    case 'piston-colossus': return state.cargo.status === 'carried' ? 'colossusCoreLore' : 'pistonColossusLore';
    default: return `${ENTITIES[entityId].nameKey}Lore`;
  }
}

function resolveDiscovery(state, verbId, entityId, selection) {
  if (isTrial(state)) return denied('wrongTarget');
  const targets = roomTargets(state);
  if (!targets.length) return denied('wrongScene');
  if (selection !== undefined) return denied('invalidSelection');
  const talk = verbId === 'talk';
  if (!targets.includes(entityId) || (state.entities[entityId] ?? 'present') !== 'present') {
    return denied(talk ? 'noAnswer' : 'wrongTarget');
  }
  const character = ENTITIES[entityId].entityKind === 'character';
  if (talk !== character) return denied(talk ? 'useObserve' : 'useTalk');
  return { allowed: true, reasonKey: null, forecastKey: `${verbId}Forecast`, loreKey: discoveryLore(state, entityId),
    params: { cost: 0 }, requiresConfirm: false, command: null };
}

export function resolveVerb(state, verbId, entityId, selection) {
  if (Object.hasOwn(DISCOVERY_VERBS, verbId)) return resolveDiscovery(state, verbId, entityId, selection);
  if (!Object.hasOwn(VERBS, verbId)) return denied('wrongTarget');
  const { target, phase, cost, confirm = false } = VERBS[verbId];
  if ((target === 'supply' ? supplyEntity(state) : target) !== entityId) return denied('wrongTarget');
  if (state.phase !== phase) return denied('wrongScene');
  const allow = (forecastKey = `${verbId}Forecast`, { ready = true, requiresConfirm = confirm, ...extra } = {}) => {
    if (!isTrial(state) && target !== null && !roomTargets(state).includes(entityId)) return denied('wrongTarget');
    return { allowed: true, reasonKey: null, forecastKey, params: { cost, ...extra }, requiresConfirm,
      command: ready ? bind(state, { type: 'VERB', verbId, entityId, ...(selection !== undefined && { selection }) }) : null };
  };
  if (!['trade', 'commission', 'freeUpgrade'].includes(verbId) && selection !== undefined) return denied('invalidSelection');
  if (state.player.gold < cost && !['trade', 'commission', 'freeUpgrade', 'pledge'].includes(verbId)) return denied('notEnoughGold');
  switch (verbId) {
    case 'trade': case 'rob':
      if (state.visit === 2) return denied('noShipment');
      if (state.entities.merchant !== 'present') return denied('withdrawn');
      if (verbId === 'trade' && selection === undefined) return allow(state.cargo.status === 'stock' ? 'tradeForecast' : 'coreSold', { ready: false });
      if (verbId === 'trade' && selection !== CARGO.id) return denied('invalidSelection');
      if (state.cargo.status !== 'stock') return denied('coreSold');
      if (state.forgeOutlaw) return denied('outlawRefusal');
      if (state.player.gold < cost) return denied('notEnoughGold');
      return allow(undefined, { requiresConfirm: true });
    case 'commission': case 'freeUpgrade': {
      if (barredExchange(state)) return denied('doorsBarred');
      if (state.forgeOutlaw) return denied('outlawRefusal');
      if (verbId === 'freeUpgrade' && (state.visit !== 2 || state.side !== 'forgehold' || state.colossus !== 'destroyed')) return denied('liberatorsOnly');
      if (verbId === 'freeUpgrade' ? state.freeUpgradeUsed : state.commissionUsed) return denied(`${verbId}Used`);
      if (state.player.gold < cost) return denied('notEnoughGold');
      const defs = kilnCardDefinitions(state);
      const eligible = state.deck.filter(card => !card.upgraded && defs.some(def => def.id === card.cardId && def.upgrade)).map(card => card.id);
      if (!eligible.length || (selection !== undefined && !eligible.includes(selection))) return denied('invalidSelection');
      return allow(undefined, { ready: selection !== undefined, requiresConfirm: selection !== undefined, eligible });
    }
    case 'reliefFight': case 'withdraw':
      return reliefPost(state) ? allow() : denied('noReliefGuard');
    case 'leave': return reliefPost(state) ? denied('faceReliefGuard') : allow();
    case 'gateFight': case 'pay':
      return state.gatePassed || state.side === 'kiln' ? denied('gateAlreadyOpen') : allow();
    case 'retreat': case 'gateExit':
      return verbId === fixedExit(state) ? allow(state.gatePassed ? 'gateExitForecast' : undefined) : denied('wrongScene');
    case 'pledge':
      if (state.cargo.status !== 'carried') return denied('needCore');
      if (state.player.gold < cost) return denied('notEnoughGold');
      return allow();
    case 'brass-brace': case 'forge-tonic':
      if (state.visit !== 2 || state.side !== 'kiln') return denied('sealRequired');
      return state.supplyClaimed ? denied('supplyUsed') : allow('supplyForecast');
    case 'unload': case 'forfeit':
      return state.cargo.status === 'carried' && (verbId === 'forfeit' || state.gatePassed) ? allow() : denied('noCargoToSettle');
    case 'rest':
      if (state.restUsed) return denied('restUsed');
      return state.player.hp < state.player.maxHp ? allow() : denied('fullHealth');
    case 'returnKiln':
      return state.cargo.status === 'carried' ? denied('settleBeforeDeparture') : allow();
    default: return allow();
  }
}

function addCard(state, cardId) {
  const id = `card-${state.nextCardId++}`;
  state.deck.push({ id, cardId, upgraded: false });
  return id;
}

function takeCore(state) {
  check(state.cargo.status === 'stock', 'cargo', 'not in stock');
  state.cargo = { status: 'carried' };
}

function settleCargo(state, status) {
  check(state.cargo.status === 'carried', 'cargo', 'not carried');
  state.cargo = { status };
}

export function kilnReceipt(state, outcome) {
  const worldOutcome = state.side === 'kiln' ? 'pledged' : state.colossus === 'destroyed' ? 'liberated' : 'occupied';
  return { contractId: state.contractId, heroId: state.heroId, visits: state.visit, outcome, worldOutcome,
    forgeOutlaw: state.forgeOutlaw, cargoDisposition: state.cargo.status, finalGold: state.player.gold, battles: state.battles };
}

const move = (state, location, phase) => Object.assign(state, { location, phase });
function finish(state, outcome) {
  move(state, BASE, 'terminal');
  state.receipt = kilnReceipt(state, outcome);
}

function engage(state, encounter, record) {
  const { maxHp, maxEnergy, drawPerTurn, maxHandSize } = getHeroClass(state.heroId);
  state.phase = 'combat';
  state.encounterOrigin = encounter.id;
  state.combat = startCombat({ player: { hp: state.player.hp, maxHp, maxEnergy, drawPerTurn, maxHandSize },
    deck: state.deck, cards: kilnCardDefinitions(state), modifiers: kilnRelicDefinitions(state), encounter, rng: state.rng }, record);
  state.rng = state.combat.rng;
}

function passGate(state) {
  state.gatePassed = true;
  if (state.visit === 1) move(state, FOUNDRY, 'foundry');
  else finish(state, 'success');
}

function settleBattle(state, combat) {
  state.combat = null;
  state.battles++;
  const origin = state.encounterOrigin;
  if (combat.phase === COMBAT_PHASES.DEFEAT) return finish(state, 'defeat');
  if (origin === ROBBERY.id) {
    state.phase = 'reward';
    state.pendingReward = { origin, cargoId: CARGO.id, gold: ROBBERY.gold };
    state.entities.merchant = state.entities['hearth-guard'] = 'withdrawn';
  } else if (origin === VALVE.id) {
    state.encounterOrigin = null;
    state.valveKeeper = 'defeated';
    passGate(state);
  } else if (origin === RELIEF.id) {
    state.encounterOrigin = null;
    state.entities[RELIEF_GUARD] = 'defeated';
    move(state, EXCHANGE, 'exchange');
  } else {
    const rng = restoreRng(state.rng);
    if (origin === COLOSSUS.id) {
      state.colossus = 'destroyed';
      state.side = 'forgehold';
      state.relics.push(rng.pick(KILN_RELICS).id);
    }
    state.pendingReward = { origin, offers: rng.shuffle(draftPool(state.heroId, origin)).slice(0, 3).map(def => def.id) };
    state.rng = rng.serialize();
    state.phase = 'reward';
  }
}

function claimReward(state, selection) {
  check(state.phase === 'reward' && state.pendingReward, 'kiln', 'no pending reward');
  const { origin, offers } = state.pendingReward;
  if (origin === ROBBERY.id) {
    check(selection === undefined, 'kiln', 'invalid spoils selection');
    takeCore(state);
    state.player.gold += ROBBERY.gold;
    move(state, EXCHANGE, 'exchange');
  } else {
    check(selection === null || offers.includes(selection), 'kiln', 'not a draft offer');
    if (selection !== null) addCard(state, selection);
    const landing = origin === SLAG.id;
    state[landing ? 'landingPick' : 'bossPick'] = selection ?? 'skipped';
    move(state, landing ? EXCHANGE : BASE, landing ? 'exchange' : 'interlude');
  }
  state.pendingReward = null;
  if (!isTrial(state)) state.encounterOrigin = null;
}

function commitVerb(state, verbId, selection, { cost }, record) {
  state.player.gold -= cost;
  const encounter = VERBS[verbId].encounter;
  if (encounter) return engage(state, ENCOUNTERS[encounter].def, record);
  switch (verbId) {
    case 'trade': takeCore(state); break;
    case 'rob': state.forgeOutlaw = true; engage(state, ROBBERY, record); break;
    case 'commission': case 'freeUpgrade':
      state[`${verbId}Used`] = true;
      state.deck.find(card => card.id === selection).upgraded = true;
      break;
    case 'landingPass': move(state, EXCHANGE, 'exchange'); break;
    case 'leave': case 'withdraw':
      if (isTrial(state)) finish(state, 'trial-ended');
      else move(state, GATE, 'gate');
      break;
    case 'pay': state.tollPaid = true; passGate(state); break;
    case 'retreat':
      if (state.cargo.status === 'carried') settleCargo(state, 'forfeited');
      move(state, BASE, 'interlude');
      break;
    case 'gateExit': finish(state, 'success'); break;
    case 'pledge':
      settleCargo(state, 'surrendered');
      state.side = 'kiln';
      // Fall through to the same departure as Extract.
    case 'extract': move(state, BASE, 'interlude'); break;
    case 'unload': case 'forfeit':
      settleCargo(state, verbId === 'unload' ? 'sold' : 'forfeited');
      break;
    case 'rest': state.restUsed = true; state.player.hp = Math.min(state.player.maxHp, state.player.hp + REST_HP); break;
    case 'returnKiln': state.visit = 2; move(state, EXCHANGE, 'exchange'); break;
    default:
      check(SUPPLIES.includes(verbId), 'kiln', 'unknown verb');
      state.supplyClaimed = true;
      addCard(state, verbId);
  }
}

export function dispatchKiln(state, command, record) {
  check(command?.contractId === state.contractId && command.revision === state.revision, 'kiln', 'stale revision');
  const next = structuredClone(state);
  next.revision++;
  switch (command.type) {
    case 'LEAVE': // The original K1 command remains valid at Exchange.
    case 'VERB': {
      const { verbId, entityId, selection } = command.type === 'LEAVE' ? { verbId: 'leave', entityId: null } : command;
      const resolved = resolveVerb(state, verbId, entityId, selection);
      check(resolved.command, 'kiln', resolved.reasonKey ?? (resolved.loreKey ? 'discovery is read-only' : 'selection required'));
      commitVerb(next, verbId, selection, resolved.params, record);
      break;
    }
    case 'PLAY_CARD': case 'END_TURN': {
      check(state.phase === 'combat' && state.combat, 'kiln', 'not in combat');
      const combat = command.type === 'PLAY_CARD' ?
        playCard(state.combat, command.cardInstanceId, command.targetId, record) : endTurn(state.combat, record);
      next.player.hp = combat.player.hp;
      next.rng = combat.rng;
      next.combat = combat;
      if (combat.phase !== COMBAT_PHASES.PLAYER) settleBattle(next, combat);
      break;
    }
    case 'CLAIM_REWARD': claimReward(next, command.selection); break;
    default: check(false, 'kiln', 'unknown command');
  }
  return next;
}
