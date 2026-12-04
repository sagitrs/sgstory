import { endTurn, playCard, startCombat } from './combat.js';
import { check, COMBAT_PHASES, shape } from './types.js';
import {
  activeExpedition as activeV2, boundInstanceId, createCampaign as createV2, dealRoom as dealRoomV2, deliveryGood,
  dispatchWorld as dispatchV2, isSettled, MAX_WORLD_REVISION, permanentCardDefs, POOL_WORLD_IDS, previewAidImpact,
  purgeFloorBoundCards, resolveWorldVerb as resolveV2, roomTargets as targetsV2, seededOffer, ownedRelicDefs,
  WORLDS_SCHEMA as V2_SCHEMA, worldLore as loreV2,
} from './world-pool.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { SCENE_EVENT_POOLS } from '../worlds/expedition-event-pools.js';
import { getHeroClass } from '../worlds/heroes.js';

export {
  boundInstanceId, CAMPAIGN_GOLD, deliveryGood, duelSetup, eligibleSubsets, entryWorld, expeditionWorld,
  floorSkill, hasKilnSenateSeat, hasWorldAid, isSettled, kilnEnding, legacyDealIds, MAX_WORLD_REVISION,
  ONWARD_TRAVEL_PAY, ownedRelicDefs, ownedSpecialtyDefs, permanentCardDefs, POOL_WORLD_IDS, previewAidImpact,
  purgeFloorBoundCards, quoteEndpoint, roomOffers, seededOffer, settlementTravelPay, startWorldDuel,
  validCampaignId, validWorldSeed, worldAid,
} from './world-pool.js';

export const WORLDS_SCHEMA = 'worlds/3';
export const emptySeizures = () => ({ kiln: null, marsh: null });
export const createCampaign = options => ({ ...createV2(options), schema: WORLDS_SCHEMA, seizedByWorld: emptySeizures() });
export const activeExpedition = scene => scene.kind === 'sceneCombat' || activeV2(scene);

const sceneById = Object.fromEntries(POOL_WORLD_IDS.map(world => [world,
  new Map(SCENE_EVENT_POOLS[world].events.map(event => [event.id, event]))]));
export function dealRoom(deal, index) {
  if (deal?.layout === 'pool' && Object.hasOwn(sceneById, deal.world)) return sceneById[deal.world].get(deal.ids[index]);
  return dealRoomV2(deal, index);
}
export function currentRoom(state) {
  const { scene, deal, chaosByWorld } = state;
  if (scene.kind === 'room' && deal?.world === scene.world && chaosByWorld[scene.world] === 3) return dealRoom(deal, scene.index);
}
export const roomTargets = state => currentRoom(state)?.targets ?? targetsV2(state);
export function worldLore(state, entityId) {
  const room = currentRoom(state);
  return room?.lore ? room.lore[entityId] : loreV2(state, entityId);
}

const nextRoom = ({ world, index }) => index < 2 ? { kind: 'room', world, index: index + 1 } : { kind: 'endpoint', world };
const inContestedPool = ({ scene: { world }, deal, chaosByWorld }) => deal?.layout === 'pool' &&
  deal.world === world && chaosByWorld[world] === 3;
function aidGrant(state, side) {
  const { world, index } = state.scene;
  const { card } = EXPEDITION_WORLDS[world].boundSkills.find(entry => entry.aid === side);
  return { id: boundInstanceId(world, index), cardId: card.id, upgraded: false };
}

export function seizurePrize(state, world, kind) {
  if (kind === 'good') return { kind, itemId: deliveryGood(world), cost: EXPEDITION_WORLDS[world].rooms[1].cost };
  const { def, cost } = seededOffer(state, world, kind);
  return kind === 'relic' ? { kind, itemId: def.id, cost } : { kind, cardId: def.id, cost };
}
export const ownsSeizurePrize = (state, prize) => prize.kind === 'specialty' ?
  state.deck.some(card => card.cardId === prize.cardId) : state.items.includes(prize.itemId);

const denied = reasonKey => ({ allowed: false, reasonKey, forecastKey: null, params: {}, command: null, requiresConfirm: false });
const noAttack = reasonKey => ({ allowed: false, reasonKey });

// A plan is a forecast, never part of a command or a persisted scene. It is
// recomputed from the aimed target and the current ownership/deal every time.
export function planAttack(state, targetId) {
  const { scene, deal, chaosByWorld } = state;
  const { world } = scene;
  if (scene.kind === 'stop' || isSettled(chaosByWorld[world])) return noAttack('peacefulStop');
  if (scene.kind !== 'room' && scene.kind !== 'endpoint') return noAttack('wrongScene');
  if (deal?.world !== world || chaosByWorld[world] !== 3) return noAttack('wrongScene');
  if (scene.kind === 'endpoint') {
    const duel = resolveV2(state, 'duel', targetId);
    return duel.command ? { allowed: true, kind: 'duel', targetId, ...duel.params } : noAttack(duel.reasonKey ?? 'unavailableChallenge');
  }
  if (deal.layout !== 'pool') return noAttack('wrongScene');
  const room = currentRoom(state);
  if (!room) return noAttack('wrongScene');
  const cast = room.targets.filter(target => target.entityKind === 'character');
  const target = cast.find(person => person.id === targetId);
  if (!target) return noAttack('wrongTarget');
  const enemies = cast.filter(person => person.group === target.group).map(person => person.combatProfile);
  const ally = cast.find(person => room.hostileEdges.some(([from, to]) => from === target.group && to === person.group)) ?? null;
  let reward = null;
  if (ally?.aidSide) {
    const instance = aidGrant(state, ally.aidSide);
    const available = state.deck.length - (state.nextCardId - 1) < 2 && !state.deck.some(card => card.id === instance.id);
    if (available) reward = { kind: 'aid', side: ally.aidSide, hpCost: 0, instance };
  } else if (room.prizeKind && state.seizedByWorld[world] === null) {
    const { cost, ...prize } = seizurePrize(state, world, room.prizeKind);
    if (!ownsSeizurePrize(state, prize)) reward = prize;
  }
  return { allowed: true, kind: 'sceneCombat', world, index: scene.index, eventId: room.id, targetId,
    entryHP: state.hp, enemies, ally, reward };
}

function allow(state, verbId, entityId, params = {}, { requiresConfirm = false, readOnly = false } = {}) {
  return { allowed: true, reasonKey: null, forecastKey: `${verbId}Forecast`, params, requiresConfirm,
    command: readOnly ? null : { type: 'VERB', verbId, entityId, campaignId: state.campaignId, revision: state.revision } };
}
export function resolveWorldVerb(state, verbId, entityId = null, selection) {
  if (verbId === 'attack') {
    const plan = planAttack(state, entityId);
    if (!plan.allowed) return denied(plan.reasonKey);
    if (selection !== undefined) return denied('invalidSelection');
    const params = plan.kind === 'duel' ? { side: plan.side, quote: plan.quote, chaos: plan.chaos, travelPay: plan.travelPay, plan } : { plan };
    return allow(state, verbId, entityId, params, { requiresConfirm: true });
  }
  if (state.scene.kind === 'sceneCombat') {
    if (verbId !== 'extract' || !inContestedPool(state)) return denied('wrongScene');
    if (selection !== undefined) return denied('invalidSelection');
    if (entityId !== null) return denied('wrongTarget');
    return allow(state, verbId, entityId);
  }
  const room = currentRoom(state);
  if (room && state.deal.layout === 'pool' && ['aid', 'talk', 'observe'].includes(verbId)) {
    if (selection !== undefined) return denied('invalidSelection');
    const target = room.targets.find(target => target.id === entityId);
    if (!target) return denied('wrongTarget');
    if (verbId === 'talk' || verbId === 'observe') {
      if (target.entityKind !== (verbId === 'talk' ? 'character' : 'object')) return denied(verbId === 'talk' ? 'useObserve' : 'useTalk');
      return { ...allow(state, verbId, entityId, {}, { readOnly: true }),
        loreKey: `lore.${state.scene.world}.${room.id}.${entityId}.contested` };
    }
    if (!room.choices.aid) return denied('unavailableAid');
    const side = target.aidSide;
    if (!side) return denied('wrongTarget');
    if (state.hp <= room.choices.aid.hpCost) return denied('notEnoughHp');
    const impact = previewAidImpact(state, side);
    return impact ? allow(state, verbId, entityId, { side, name: room.choices.aid[side], cardId: aidGrant(state, side).cardId,
      hpCost: impact.hpCost, impact }, { requiresConfirm: true }) : denied('unavailableAid');
  }
  return resolveV2(state, verbId, entityId, selection);
}

export function sceneCombatSetup(state, plan) {
  const assistDef = plan.ally?.assistDef;
  const assist = assistDef ? { id: assistDef.id, cardId: assistDef.id, upgraded: false } : null;
  return {
    encounter: { id: plan.eventId, enemies: plan.enemies },
    cards: [...permanentCardDefs(state), ...EXPEDITION_WORLDS[plan.world].boundSkills.map(skill => skill.card),
      ...(assistDef ? [assistDef] : [])],
    assist, modifiers: ownedRelicDefs(state),
  };
}
export function startSceneCombat(state, plan, record) {
  const { encounter, cards, assist, modifiers } = sceneCombatSetup(state, plan);
  const { maxHp, maxEnergy, drawPerTurn, maxHandSize } = getHeroClass(state.heroId);
  return startCombat({ player: { hp: plan.entryHP, maxHp, maxEnergy, drawPerTurn, maxHandSize },
    deck: [...state.deck, ...(assist ? [assist] : [])], cards, encounter, modifiers, rng: state.rng }, record);
}

function departCombat(state, defeated) {
  state.hp = defeated ? getHeroClass(state.heroId).maxHp : Math.min(state.hp, state.scene.entryHP);
  state.deck = purgeFloorBoundCards(state.deck);
  state.scene = { kind: 'base' };
}
function winSceneCombat(state) {
  const { scene } = state;
  // Only the pre-fight HP and scene are projected back; combat cannot change custody.
  const plan = planAttack({ ...state, hp: scene.entryHP, scene: { kind: 'room', world: scene.world, index: scene.index } }, scene.targetId);
  check(plan.allowed && plan.kind === 'sceneCombat', 'worlds', 'invalid scene combat origin');
  const { reward } = plan;
  if (reward?.kind === 'aid') state.deck.push(reward.instance);
  else if (reward) {
    if (reward.kind === 'specialty') {
      const id = state.nextCardId++;
      state.deck.splice(id - 1, 0, { id: `card-${id}`, cardId: reward.cardId, upgraded: false });
    } else state.items.push(reward.itemId);
    state.seizedByWorld[scene.world] = reward.kind;
  }
  state.hp = Math.min(state.hp, scene.entryHP);
  state.scene = nextRoom(scene);
}

// Peaceful verbs, sampling, and endpoint duels still run on the unchanged v2
// reducer. Translate only the schema; seizure custody is never given to v2.
function dispatchUnchanged(state, command, record) {
  const { seizedByWorld, ...old } = state;
  return { ...dispatchV2({ ...old, schema: V2_SCHEMA }, command, record), schema: WORLDS_SCHEMA, seizedByWorld: { ...seizedByWorld } };
}
export function dispatchWorld(state, command, record) {
  check(state.schema === WORLDS_SCHEMA, 'worlds', 'wrong schema');
  check(command?.campaignId === state.campaignId && command.revision === state.revision, 'worlds', 'stale revision');
  check(state.revision < MAX_WORLD_REVISION, 'worlds', 'revision exhausted');
  const fields = ['type', 'campaignId', 'revision'];
  const { scene } = state;
  if (command.type !== 'VERB') {
    if (scene.kind !== 'sceneCombat') return dispatchUnchanged(state, command, record);
    const playing = command.type === 'PLAY_CARD';
    check(playing || command.type === 'END_TURN', 'worlds', 'unknown command');
    shape(command, playing ? [...fields, 'cardInstanceId'] : fields, playing ? ['targetId'] : [], 'world command');
    check(inContestedPool(state), 'worlds', 'not in a contested scene combat');
    const result = playing ? playCard(scene.combat, command.cardInstanceId, command.targetId, record) : endTurn(scene.combat, record);
    const next = structuredClone(state);
    next.revision++;
    next.hp = result.player.hp;
    next.rng = result.rng;
    if (result.phase === COMBAT_PHASES.DEFEAT) departCombat(next, true);
    else if (result.phase === COMBAT_PHASES.VICTORY) winSceneCombat(next);
    else next.scene.combat = result;
    return next;
  }
  shape(command, [...fields, 'verbId', 'entityId'], ['selection', 'confirmed'], 'world command');
  const { verbId, entityId, selection } = command;
  const resolved = resolveWorldVerb(state, verbId, entityId, selection);
  check(resolved.command, 'worlds', resolved.reasonKey ?? (resolved.loreKey ? 'discovery is read-only' : 'selection required'));
  check(!resolved.requiresConfirm || command.confirmed === true, 'worlds', 'confirmation required');
  const plan = resolved.params.plan;
  if (plan?.kind === 'duel') return dispatchUnchanged(state, { ...command, verbId: 'duel' }, record);
  const paidAid = verbId === 'aid' && scene.kind === 'room' && state.deal?.layout === 'pool';
  if (!plan && !paidAid && scene.kind !== 'sceneCombat') return dispatchUnchanged(state, command, record);
  const next = structuredClone(state);
  next.revision++;
  if (plan) {
    const { world, index, targetId, entryHP } = plan;
    const combat = startSceneCombat(state, plan, record);
    next.scene = { kind: 'sceneCombat', world, index, targetId, entryHP, combat };
    next.hp = combat.player.hp;
    next.rng = combat.rng;
  } else if (paidAid) {
    next.hp -= resolved.params.hpCost;
    next.deck.push(aidGrant(state, resolved.params.side));
    next.scene = nextRoom(scene);
  } else departCombat(next, false);
  return next;
}
