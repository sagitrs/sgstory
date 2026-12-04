import { endTurn, playCard, startCombat } from './combat.js';
import { createRng, restoreRng } from './rng.js';
import { check, COMBAT_PHASES, deepFreeze, shape } from './types.js';
import {
  boundInstanceId, CAMPAIGN_GOLD, createCampaign as createLegacyCampaign, duelSetup as legacyDuelSetup, entryWorld,
  expeditionWorld, hasKilnSenateSeat, MAX_WORLD_REVISION, purgeFloorBoundCards, quoteEndpoint,
  resolveWorldVerb as resolveLegacyVerb, worldAid,
} from './world-expedition.js';
import { EXPEDITION_LORE, EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { EXPEDITION_EVENT_POOLS, KILN_ENDINGS } from '../worlds/expedition-event-pools.js';
import { getHeroClass } from '../worlds/heroes.js';

export { boundInstanceId, CAMPAIGN_GOLD, entryWorld, expeditionWorld, floorSkill, hasKilnSenateSeat, hasWorldAid,
  MAX_WORLD_REVISION, purgeFloorBoundCards, quoteEndpoint, validCampaignId, validWorldSeed, worldAid } from './world-expedition.js';
export const WORLDS_SCHEMA = 'worlds/2';
export const ONWARD_TRAVEL_PAY = 60;
export const POOL_WORLD_IDS = Object.freeze(['kiln', 'marsh']);
export const isSettled = stars => stars === 0 || stars === 6;
export const activeExpedition = scene => ['room', 'endpoint', 'duel'].includes(scene.kind);
const sideFor = stars => stars === 0 ? 'order' : 'chaos';
export const createCampaign = options => ({ ...createLegacyCampaign(options), schema: WORLDS_SCHEMA, deal: null });
export const settlementTravelPay = (state, world) => world === 'kiln' && state.chaosByWorld.kiln === 3 ? ONWARD_TRAVEL_PAY : 0;
export const kilnEnding = state => state.chaosByWorld.kiln === 6 ? KILN_ENDINGS.chaos :
  state.chaosByWorld.kiln === 0 ? KILN_ENDINGS[hasKilnSenateSeat(state) ? 'senate' : 'order'] : null;

export const deliveryGood = world => EXPEDITION_WORLDS[world].rooms[1].itemId;
export const legacyDealIds = world => EXPEDITION_WORLDS[world].rooms.map((_, index) => `legacy-${index}`);
const eventById = Object.fromEntries(POOL_WORLD_IDS.map(world => [world,
  new Map(EXPEDITION_EVENT_POOLS[world].events.map(event => [event.id, event]))]));
export function dealRoom(deal, index) {
  if (deal?.layout === 'legacy1') return expeditionWorld(EXPEDITION_WORLDS, deal.world)?.rooms[index];
  if (deal?.layout === 'pool' && Object.hasOwn(eventById, deal.world)) return eventById[deal.world].get(deal.ids[index]);
}

function combinations(ids, size) {
  if (size === 0) return [[]];
  return ids.flatMap((id, i) => combinations(ids.slice(i + 1), size - 1).map(rest => [id, ...rest]));
}
const subsets = deepFreeze(Object.fromEntries(POOL_WORLD_IDS.map(world => {
  const events = EXPEDITION_EVENT_POOLS[world].events;
  const nonSupply = events.filter(event => !event.supply).map(event => event.id);
  const supply = events.find(event => event.supply).id;
  return [world, { withGood: combinations(nonSupply, 3), withoutGood: combinations(nonSupply, 2).map(ids => [supply, ...ids]) }];
})));
export const eligibleSubsets = (world, carryingGood) => subsets[world][carryingGood ? 'withGood' : 'withoutGood'];
const sameSubset = (a, b) => a.every(id => b.includes(id));

function drawDeal(state, world) {
  const previous = state.deal?.world === world ? state.deal.ids : [];
  const eligible = eligibleSubsets(world, state.items.includes(deliveryGood(world))).filter(ids => !sameSubset(ids, previous));
  const rng = restoreRng(state.rng);
  const ids = rng.shuffle(rng.pick(eligible));
  state.rng = rng.serialize();
  state.deal = { world, layout: 'pool', ids };
}

// Kind is 'specialty' or 'relic'. The seed's type and each ordered pool are
// part of the offer's identity; neither inspection nor refusal consumes RNG.
export function seededOffer(state, world, kind) {
  if (!POOL_WORLD_IDS.includes(world) || !['specialty', 'relic'].includes(kind)) return undefined;
  return createRng(JSON.stringify(['pool/1', state.seed, world, kind])).pick(EXPEDITION_EVENT_POOLS[world][kind]);
}
export function ownedSpecialtyDefs(state) {
  return POOL_WORLD_IDS.flatMap(world => EXPEDITION_EVENT_POOLS[world].specialty
    .filter(({ def }) => state.deck.some(card => card.cardId === def.id)).map(({ def }) => def));
}
export function ownedRelicDefs(state) {
  return POOL_WORLD_IDS.flatMap(world => EXPEDITION_EVENT_POOLS[world].relic
    .filter(({ def }) => state.items.includes(def.id)).map(({ def }) => def));
}
export function permanentCardDefs(state) {
  return [...getHeroClass(state.heroId).starterCards, ...ownedSpecialtyDefs(state)];
}
export function duelSetup(state, worldDef, side) {
  const { encounter, cards, injectable } = legacyDuelSetup(state, worldDef, side);
  const starterCount = getHeroClass(state.heroId).starterCards.length;
  return { encounter, cards: [...cards.slice(0, starterCount), ...ownedSpecialtyDefs(state), ...cards.slice(starterCount)],
    injectable, modifiers: ownedRelicDefs(state) };
}
export function startWorldDuel(state, worldDef, side, record) {
  const { encounter, cards, modifiers } = duelSetup(state, worldDef, side);
  const { maxHp, maxEnergy, drawPerTurn, maxHandSize } = getHeroClass(state.heroId);
  return startCombat({ player: { hp: state.hp, maxHp, maxEnergy, drawPerTurn, maxHandSize },
    deck: state.deck, cards, encounter, modifiers, rng: state.rng }, record);
}

export function currentRoom(state) {
  const { scene, deal, chaosByWorld } = state;
  if (scene.kind === 'room' && deal?.world === scene.world && chaosByWorld[scene.world] === 3) return dealRoom(deal, scene.index);
}
export function roomTargets(state) {
  const { scene, chaosByWorld } = state;
  const world = expeditionWorld(EXPEDITION_WORLDS, scene.world);
  if (!world) return [];
  if (scene.kind === 'stop' && isSettled(chaosByWorld[world.id])) return world.settled[sideFor(chaosByWorld[world.id])].targets;
  if (chaosByWorld[world.id] !== 3) return [];
  return (scene.kind === 'endpoint' ? world.endpoint : currentRoom(state))?.targets ?? [];
}

// Face-up even when owned or unaffordable; legality is reported by the resolver.
export function roomOffers(state) {
  const room = currentRoom(state);
  const offers = {};
  if (room?.choices?.train) offers.specialty = seededOffer(state, state.scene.world, 'specialty');
  if (room?.choices?.['buy-relic']) offers.relic = seededOffer(state, state.scene.world, 'relic');
  return offers;
}
export function worldLore(state, entityId) {
  const room = currentRoom(state);
  if (room?.lore) return room.lore[entityId];
  const { scene, chaosByWorld } = state;
  if (!roomTargets(state).some(target => target.id === entityId)) return undefined;
  const mood = scene.kind === 'stop' ? sideFor(chaosByWorld[scene.world]) : 'contested';
  const seat = scene.world === 'kiln' && hasKilnSenateSeat(state) ? '.seat' : '';
  return EXPEDITION_LORE[`lore.${scene.world}.${entityId}.${mood}${seat}`];
}

function grantAt(state, side) {
  const { scene } = state;
  const skill = EXPEDITION_WORLDS[scene.world].boundSkills.find(entry => entry.aid === side);
  return { id: boundInstanceId(scene.world, scene.index), cardId: skill.card.id, upgraded: false };
}
export function previewAidImpact(state, side) {
  const room = currentRoom(state);
  if (!room || (side !== 'order' && side !== 'chaos')) return null;
  const hpCost = room.choices?.aid?.hpCost ?? (room.kind === 'aid' ? 0 : undefined);
  if (hpCost === undefined || state.hp <= hpCost || state.deck.length - (state.nextCardId - 1) >= 2) return null;
  const grant = grantAt(state, side);
  if (state.deck.some(card => card.id === grant.id)) return null;
  const world = EXPEDITION_WORLDS[state.scene.world];
  const aid = worldAid(state.deck, world.id);
  const nextAid = aid + (side === 'order' ? 1 : -1);
  const quotes = value => ({ order: quoteEndpoint(world, 'order', value), chaos: quoteEndpoint(world, 'chaos', value) });
  return { hpCost, aid, nextAid, before: quotes(aid), after: quotes(nextAid) };
}

const denied = reasonKey => ({ allowed: false, reasonKey, forecastKey: null, params: {}, command: null, requiresConfirm: false });
const newRoomVerbs = new Set(['aid', 'buy', 'decrypt', 'train', 'buy-relic', 'heal', 'sealed-tin', 'upgrade', 'talk', 'observe']);

export function resolveWorldVerb(state, verbId, entityId = null, selection) {
  const { scene, deal } = state;
  const room = currentRoom(state);
  const poolRoom = room && deal.layout === 'pool';
  const allow = (params = {}, requiresConfirm = false, ready = true) => ({ allowed: true, reasonKey: null,
    forecastKey: `${verbId}Forecast`, params, requiresConfirm,
    command: ready ? { type: 'VERB', verbId, entityId, ...(selection !== undefined && { selection }),
      campaignId: state.campaignId, revision: state.revision } : null });
  if (activeExpedition(scene) && deal?.world !== scene.world) return denied('wrongScene');
  if (scene.kind === 'room' && verbId === 'pass') {
    if (selection !== undefined) return denied('invalidSelection');
    if (entityId !== null) return denied('wrongTarget');
    return room ? allow() : denied('wrongScene');
  }
  // Reuse v1's verb rules for legacy rooms and unchanged sites.
  if (!(poolRoom && newRoomVerbs.has(verbId)) && !(scene.kind === 'stop' && verbId === 'upgrade')) {
    const result = resolveLegacyVerb(state, verbId, entityId, selection);
    if (result.allowed && (verbId === 'deliver' || verbId === 'duel')) {
      return { ...result, params: { ...result.params, travelPay: settlementTravelPay(state, scene.world) } };
    }
    if (result.allowed && verbId === 'aid') return { ...result, params: { ...result.params, hpCost: 0 } };
    return result;
  }

  if (!['upgrade', 'decrypt'].includes(verbId) && selection !== undefined) return denied('invalidSelection');
  const target = roomTargets(state).find(target => target.id === entityId);
  if (!target) return denied('wrongTarget');
  if (verbId === 'talk' || verbId === 'observe') {
    if (target.entityKind !== (verbId === 'talk' ? 'character' : 'object')) return denied(verbId === 'talk' ? 'useObserve' : 'useTalk');
    return { ...allow({}, false, false), loreKey: `lore.${scene.world}.${room.id}.${entityId}.contested` };
  }
  if (verbId === 'aid') {
    if (!room.choices.aid) return denied('unavailableAid');
    if (state.hp <= room.choices.aid.hpCost) return denied('notEnoughHp');
    const side = target.entityKind === 'character' ? 'order' : 'chaos';
    const impact = previewAidImpact(state, side);
    return impact ? allow({ side, name: room.choices.aid[side], cardId: grantAt(state, side).cardId, hpCost: impact.hpCost, impact }, true) :
      denied('unavailableAid');
  }
  const stopService = scene.kind === 'stop' && EXPEDITION_WORLDS[scene.world].settled[sideFor(state.chaosByWorld[scene.world])].service;
  const choice = poolRoom ? room.choices[verbId] : stopService?.kind === verbId && target.entityKind === 'character' &&
    { cost: stopService.cost, targetId: entityId };
  if (!choice || choice.targetId !== entityId) return denied('wrongTarget');
  switch (verbId) {
    case 'buy':
      if (state.items.includes(choice.itemId)) return denied('alreadyOwned');
      if (state.gold < choice.cost) return denied('notEnoughGold');
      return allow({ itemId: choice.itemId, cost: choice.cost }, true);
    case 'decrypt':
      if (state.items.includes(choice.itemId)) return denied('alreadyOwned');
      if (selection === undefined) return allow({}, false, false);
      return selection === choice.solution ? allow({ itemId: choice.itemId }, true) : denied('wrongPattern');
    case 'train': case 'buy-relic': {
      const kind = verbId === 'train' ? 'specialty' : 'relic';
      const offer = seededOffer(state, scene.world, kind);
      if (kind === 'specialty' ? state.deck.some(card => card.cardId === offer.def.id) : state.items.includes(offer.def.id)) {
        return denied('alreadyOwned');
      }
      if (state.gold < offer.cost) return denied('notEnoughGold');
      return allow(offer, true);
    }
    case 'heal': case 'sealed-tin': {
      if (choice.requiresItem && !state.items.includes(choice.requiresItem)) return denied('missingItem');
      const missing = getHeroClass(state.heroId).maxHp - state.hp;
      if (missing <= 0) return denied('fullHealth');
      if (state.gold < choice.cost) return denied('notEnoughGold');
      return allow(verbId === 'heal' ? { cost: choice.cost, amount: Math.min(missing, choice.amount) } :
        { cost: choice.cost, outcomes: choice.outcomes.map(({ amount, probability }) => ({ amount, probability, heal: Math.min(missing, amount) })) }, true);
    }
    case 'upgrade': {
      const definitions = permanentCardDefs(state);
      const eligible = state.deck.filter(card => !card.upgraded && definitions.some(def => def.id === card.cardId && def.upgrade))
        .map(card => card.id);
      if (!eligible.length || (selection !== undefined && !eligible.includes(selection))) return denied('invalidSelection');
      if (state.gold < choice.cost) return denied('notEnoughGold');
      return allow({ cost: choice.cost, eligible }, selection !== undefined, selection !== undefined);
    }
    default: return denied('unavailableVerb');
  }
}

function arrive(state, world) {
  if (world === null) return { kind: 'previewBoundary' };
  if (isSettled(state.chaosByWorld[world])) return { kind: 'stop', world };
  drawDeal(state, world);
  return { kind: 'room', world, index: 0 };
}
const nextRoom = ({ world, index }) => index < 2 ? { kind: 'room', world, index: index + 1 } : { kind: 'endpoint', world };

function leaveFloor(state, exit, side) {
  const { world } = state.scene;
  state.deck = purgeFloorBoundCards(state.deck);
  if (exit === 'settle') {
    state.gold += settlementTravelPay(state, world);
    state.chaosByWorld[world] = side === 'order' ? 0 : 6;
    state.deal = null;
    state.scene = { kind: 'stop', world };
  } else if (exit === 'advance') {
    state.scene = arrive(state, EXPEDITION_WORLDS[world].nextId);
  } else {
    if (exit === 'defeat') state.hp = getHeroClass(state.heroId).maxHp;
    state.scene = { kind: 'base' };
  }
}

function commitVerb(state, { verbId, selection }, params, record) {
  const { scene } = state;
  const { world } = scene;
  if (params.cost !== undefined) state.gold -= params.cost;
  switch (verbId) {
    case 'enter': state.scene = arrive(state, entryWorld().id); break;
    case 'pass': break;
    case 'aid': state.hp -= params.hpCost; state.deck.push(grantAt(state, params.side)); break;
    case 'buy': case 'decrypt': state.items.push(params.itemId); return;
    case 'train': {
      const id = state.nextCardId++;
      state.deck.splice(id - 1, 0, { id: `card-${id}`, cardId: params.def.id, upgraded: false });
      break;
    }
    case 'buy-relic': state.items.push(params.def.id); break;
    case 'heal': state.hp += params.amount; break;
    case 'sealed-tin': {
      const rng = restoreRng(state.rng);
      state.hp += rng.pick(params.outcomes).heal;
      state.rng = rng.serialize();
      break;
    }
    case 'upgrade': state.deck.find(card => card.id === selection).upgraded = true; break;
    case 'deliver':
      state.gold -= params.quote.gold;
      state.items = state.items.filter(id => id !== params.quote.itemId);
      leaveFloor(state, 'settle', params.side);
      break;
    case 'duel': {
      const combat = startWorldDuel(state, EXPEDITION_WORLDS[world], params.side, record);
      state.scene = { kind: 'duel', world, side: params.side, combat };
      state.rng = combat.rng;
      break;
    }
    case 'extract': case 'advance': leaveFloor(state, verbId); return;
  }
  if (scene.kind === 'room') state.scene = nextRoom(scene);
}

export function dispatchWorld(state, command, record) {
  check(state.schema === WORLDS_SCHEMA, 'worlds', 'wrong schema');
  check(command?.campaignId === state.campaignId && command.revision === state.revision, 'worlds', 'stale revision');
  check(state.revision < MAX_WORLD_REVISION, 'worlds', 'revision exhausted');
  const fields = ['type', 'campaignId', 'revision'];
  if (command.type === 'VERB') {
    shape(command, [...fields, 'verbId', 'entityId'], ['selection', 'confirmed'], 'world command');
    const { verbId, entityId, selection } = command;
    const resolved = resolveWorldVerb(state, verbId, entityId, selection);
    check(resolved.command, 'worlds', resolved.reasonKey ?? (resolved.loreKey ? 'discovery is read-only' : 'selection required'));
    check(!resolved.requiresConfirm || command.confirmed === true, 'worlds', 'confirmation required');
    const next = structuredClone(state);
    next.revision++;
    commitVerb(next, command, resolved.params, record);
    return next;
  }
  check(command.type === 'PLAY_CARD' || command.type === 'END_TURN', 'worlds', 'unknown command');
  const playing = command.type === 'PLAY_CARD';
  shape(command, playing ? [...fields, 'cardInstanceId'] : fields, playing ? ['targetId'] : [], 'world command');
  const { world, side, combat } = state.scene;
  check(state.scene.kind === 'duel' && state.chaosByWorld[world] === 3 && state.deal?.world === world, 'worlds', 'not in a contested duel');
  const next = structuredClone(state);
  next.revision++;
  const result = playing ? playCard(combat, command.cardInstanceId, command.targetId, record) : endTurn(combat, record);
  next.hp = result.player.hp;
  next.rng = result.rng;
  if (result.phase === COMBAT_PHASES.DEFEAT) leaveFloor(next, 'defeat');
  else if (result.phase === COMBAT_PHASES.VICTORY) leaveFloor(next, 'settle', side);
  else next.scene.combat = result;
  return next;
}
