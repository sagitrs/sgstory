import { endTurn, playCard, startCombat } from './combat.js';
import { createRng } from './rng.js';
import { check, COMBAT_PHASES, shape } from './types.js';
import { CURSE_CARDS, STATUS_CARDS } from '../worlds/affliction-cards.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { getHeroClass } from '../worlds/heroes.js';

export const WORLDS_SCHEMA = 'worlds/1';
export const CAMPAIGN_GOLD = 99;
export const MAX_WORLD_REVISION = 0xffffffff;
export const validCampaignId = id => typeof id === 'string' && /^[a-z0-9-]{1,80}$/.test(id);
export const validWorldSeed = seed => Number.isSafeInteger(seed) || (typeof seed === 'string' && seed.length <= 128);
export const expeditionWorld = (worldDefs, id) => typeof id === 'string' && Object.hasOwn(worldDefs, id) ? worldDefs[id] : undefined;
export function entryWorld(worldDefs = EXPEDITION_WORLDS) {
  const worlds = Object.values(worldDefs);
  const successors = new Set(worlds.map(world => world.nextId));
  return worlds.find(world => !successors.has(world.id));
}
const sideSign = side => side === 'order' ? 1 : -1;
const isSide = side => side === 'order' || side === 'chaos';
const sides = ['order', 'chaos'];
const isSettled = chaos => chaos === 0 || chaos === 6;
const mood = chaos => chaos === 0 ? 'order' : chaos === 6 ? 'chaos' : 'contested';
export const hasKilnSenateSeat = state => state.chaosByWorld.kiln === 0 && state.items.includes('furnace-cipher-log');
const settlementChaos = (chaos, side) => Math.max(0, Math.min(6, chaos - 3 * sideSign(side)));

// The caller starts/replaces a campaign only after confirmation, with a fresh campaignId.
export function createCampaign({ seed = 0, heroId = 'warrior', campaignId = 'campaign' } = {}, worldDefs = EXPEDITION_WORLDS) {
  const hero = getHeroClass(heroId);
  check(hero, 'worlds', 'unknown hero');
  check(validCampaignId(campaignId) && validWorldSeed(seed), 'worlds', 'invalid identity or seed');
  return { schema: WORLDS_SCHEMA, campaignId, revision: 0, seed, rng: createRng(seed).serialize(), heroId,
    hp: hero.maxHp, gold: CAMPAIGN_GOLD, deck: structuredClone(hero.starterDeck), nextCardId: hero.starterDeck.length + 1,
    items: [], chaosByWorld: Object.fromEntries(Object.keys(worldDefs).map(id => [id, 3])), scene: { kind: 'base' } };
}

export const boundInstanceId = (worldId, index) => `bound-${worldId}-${index}`;
const worldSkills = (worldDefs, worldId) => expeditionWorld(worldDefs, worldId)?.boundSkills ?? [];
export function floorSkill(cardId, worldDefs = EXPEDITION_WORLDS) {
  for (const { boundSkills } of Object.values(worldDefs)) {
    const skill = boundSkills.find(entry => entry.card.id === cardId && entry.scope === 'floor');
    if (skill) return skill;
  }
}
const worldSkill = (skill, worldId) => skill.scope === 'floor' && skill.ownerWorld === worldId;
const aidSkill = (worldDefs, worldId, side) => worldSkills(worldDefs, worldId)
  .find(skill => worldSkill(skill, worldId) && skill.aid === side);

export function worldAid(deck, worldId, worldDefs = EXPEDITION_WORLDS) {
  const skills = worldSkills(worldDefs, worldId).filter(skill => worldSkill(skill, worldId));
  return deck.reduce((aid, { cardId }) => {
    const entry = skills.find(skill => skill.card.id === cardId);
    return entry ? aid + sideSign(entry.aid) : aid;
  }, 0);
}

export function hasWorldAid(deck, worldId, side, worldDefs = EXPEDITION_WORLDS) {
  return worldSkills(worldDefs, worldId).some(skill => worldSkill(skill, worldId) && skill.aid === side &&
    deck.some(instance => instance.cardId === skill.card.id));
}

export function quoteEndpoint(worldDef, side, aidValue) {
  check(isSide(side), 'worlds', 'unknown faction');
  const challenge = worldDef.endpoint[side];
  check(challenge.kind === 'duel' || challenge.kind === 'deliver', 'worlds', 'unknown endpoint challenge');
  const amount = challenge.base - challenge.step * aidValue * sideSign(side);
  return challenge.kind === 'duel' ? { kind: 'duel', hp: amount } :
    { kind: 'deliver', itemId: challenge.itemId, quantity: 1, gold: amount };
}

export function duelSetup(state, worldDef, side, worldDefs = EXPEDITION_WORLDS) {
  const quote = quoteEndpoint(worldDef, side, worldAid(state.deck, worldDef.id, worldDefs));
  check(quote.kind === 'duel', 'worlds', 'endpoint is not a duel');
  const original = worldDef.endpoint[side].encounter;
  const [lead, ...others] = original.enemies;
  const encounter = { ...original, enemies: [{ ...lead, maxHp: quote.hp }, ...others] };
  const injectable = new Set([...original.enemies, ...(original.summons ?? [])].flatMap(enemy => enemy.intents
    .flatMap(intent => intent.effects.filter(effect => effect.type === 'add-card').map(effect => effect.cardId))));
  const afflictions = [...STATUS_CARDS, ...CURSE_CARDS].filter(card => injectable.has(card.id));
  check(afflictions.length === injectable.size, 'worlds', 'unknown injectable affliction');
  const cards = [...getHeroClass(state.heroId).starterCards, ...worldDef.boundSkills.map(skill => skill.card), ...afflictions];
  return { encounter, cards, injectable };
}

function siteAt(state, worldDefs) {
  const { scene, chaosByWorld } = state;
  const world = expeditionWorld(worldDefs, scene.world);
  if (!world) return undefined;
  const chaos = chaosByWorld[world.id];
  if (scene.kind === 'stop' && isSettled(chaos)) return world.settled[mood(chaos)];
  if (chaos !== 3) return undefined;
  if (scene.kind === 'room') return world.rooms[scene.index];
  if (scene.kind === 'endpoint') return world.endpoint;
}

export const roomTargets = (state, worldDefs = EXPEDITION_WORLDS) => siteAt(state, worldDefs)?.targets ?? [];

function grantAt(state, side, worldDefs) {
  const { scene, deck } = state;
  if (!isSide(side) || scene.kind !== 'room' || ![0, 2].includes(scene.index) || siteAt(state, worldDefs)?.kind !== 'aid') return;
  const skill = aidSkill(worldDefs, scene.world, side);
  const id = boundInstanceId(scene.world, scene.index);
  if (skill && !deck.some(instance => instance.id === id) &&
      deck.filter(instance => floorSkill(instance.cardId, worldDefs)).length < 2) {
    return { id, cardId: skill.card.id, upgraded: false };
  }
}

// Both sides' quotes are projected from the same grant and quote rules as dispatch.
export function previewAidImpact(state, side, worldDefs = EXPEDITION_WORLDS) {
  const grant = grantAt(state, side, worldDefs);
  if (!grant) return null;
  const world = expeditionWorld(worldDefs, state.scene.world);
  const aid = worldAid(state.deck, world.id, worldDefs);
  const nextAid = worldAid([...state.deck, grant], world.id, worldDefs);
  const quotes = value => Object.fromEntries(sides.map(faction => [faction, quoteEndpoint(world, faction, value)]));
  return { aid, nextAid, before: quotes(aid), after: quotes(nextAid) };
}

const denied = reasonKey => ({ allowed: false, reasonKey, forecastKey: null, params: {}, command: null, requiresConfirm: false });
const peaceful = new Set(['talk', 'observe', 'heal', 'upgrade', 'advance', 'extract']);
const untargeted = new Set(['enter', 'pass', 'advance', 'extract']);

// Resolve a target (its ID, or null for navigation). Append confirmed: true to a
// requiresConfirm command only after the caller has accepted its forecast.
export function resolveWorldVerb(state, verbId, entityId = null, selection, worldDefs = EXPEDITION_WORLDS) {
  const { scene } = state;
  const world = expeditionWorld(worldDefs, scene.world);
  const chaos = world && state.chaosByWorld[world.id];
  if ((scene.kind === 'stop' || isSettled(chaos)) && !peaceful.has(verbId)) return denied('peacefulStop');
  if (!['upgrade', 'duel', 'deliver', 'decrypt'].includes(verbId) && selection !== undefined) return denied('invalidSelection');
  const site = siteAt(state, worldDefs);
  const target = roomTargets(state, worldDefs).find(item => item.id === entityId);
  if (untargeted.has(verbId) ? entityId !== null : !target) return denied('wrongTarget');
  const forecastKey = `${verbId}Forecast`;
  const allow = (params = {}, requiresConfirm = false, ready = true) => ({ allowed: true, reasonKey: null, forecastKey, params,
    requiresConfirm, command: ready ? { type: 'VERB', verbId, entityId, ...(selection !== undefined && { selection }),
      campaignId: state.campaignId, revision: state.revision } : null });
  switch (verbId) {
    case 'talk': case 'observe':
      if (target.entityKind !== (verbId === 'talk' ? 'character' : 'object')) return denied(verbId === 'talk' ? 'useObserve' : 'useTalk');
      return { ...allow({}, false, false),
        loreKey: `lore.${world.id}.${entityId}.${mood(chaos)}${world.id === 'kiln' && hasKilnSenateSeat(state) ? '.seat' : ''}` };
    case 'enter': return scene.kind === 'base' && entryWorld(worldDefs) ? allow() : denied('wrongScene');
    case 'extract': return scene.kind !== 'base' ? allow() : denied('wrongScene');
    case 'advance': return scene.kind === 'stop' && isSettled(chaos) ? allow({ nextId: world.nextId }) : denied('wrongScene');
    case 'pass': return scene.kind === 'room' && site ? allow() : denied('wrongScene');
    case 'aid': {
      const side = target.entityKind === 'character' ? 'order' : 'chaos';
      const impact = previewAidImpact(state, side, worldDefs);
      if (!impact) return denied('unavailableAid');
      return allow({ side, name: site.aid[side], cardId: aidSkill(worldDefs, world.id, side).card.id, impact });
    }
    case 'buy':
      if (site?.kind !== 'market' || entityId !== site.sellerId) return denied('wrongTarget');
      if (state.items.filter(id => id === site.itemId).length >= site.max) return denied('alreadyOwned');
      if (state.gold < site.cost) return denied('notEnoughGold');
      return allow({ itemId: site.itemId, cost: site.cost }, true);
    case 'decrypt': {
      const research = scene.kind === 'room' && site?.research;
      if (!research || entityId !== research.targetId) return denied('wrongTarget');
      if (state.items.includes(research.itemId)) return denied('alreadyOwned');
      if (selection === undefined) return allow({}, false, false);
      if (selection !== research.solution) return denied('wrongPattern');
      return allow({ itemId: research.itemId }, true);
    }
    case 'duel': case 'deliver': {
      if (scene.kind !== 'endpoint' || chaos !== 3) return denied('wrongScene');
      if (target.entityKind !== (verbId === 'duel' ? 'character' : 'object')) return denied('wrongTarget');
      const choices = sides.filter(faction => site[faction].kind === verbId);
      if (!choices.length) return denied('unavailableChallenge');
      if (selection === undefined && choices.length > 1) return allow({ sides: choices }, false, false);
      const side = selection === undefined ? choices[0] : selection;
      if (!choices.includes(side)) return denied('invalidSelection');
      const quote = quoteEndpoint(world, side, worldAid(state.deck, world.id, worldDefs));
      if (quote.kind === 'deliver') {
        if (!state.items.includes(quote.itemId)) return denied('missingItem');
        if (state.gold < quote.gold) return denied('notEnoughGold');
      }
      return allow({ side, quote, chaos: settlementChaos(chaos, side) }, true);
    }
    case 'heal': case 'upgrade': {
      const service = site?.service;
      if (scene.kind !== 'stop' || service?.kind !== verbId || target.entityKind !== 'character') return denied('wrongTarget');
      const hero = getHeroClass(state.heroId);
      if (verbId === 'upgrade') {
        const eligible = state.deck.filter(instance => !instance.upgraded && !floorSkill(instance.cardId, worldDefs) &&
          hero.starterCards.some(def => def.id === instance.cardId && def.upgrade)).map(instance => instance.id);
        if (!eligible.length || (selection !== undefined && !eligible.includes(selection))) return denied('invalidSelection');
        if (state.gold < service.cost) return denied('notEnoughGold');
        return allow({ cost: service.cost, eligible }, selection !== undefined, selection !== undefined);
      }
      const amount = Math.min(hero.maxHp - state.hp, service.amount);
      if (amount <= 0) return denied('fullHealth');
      if (state.gold < service.cost) return denied('notEnoughGold');
      return allow({ cost: service.cost, amount }, true);
    }
    default: return denied('unavailableVerb');
  }
}

export const purgeFloorBoundCards = (deck, worldDefs = EXPEDITION_WORLDS) =>
  deck.filter(instance => !floorSkill(instance.cardId, worldDefs));

const arrive = (state, world) => world === null ? { kind: 'previewBoundary' } :
  isSettled(state.chaosByWorld[world]) ? { kind: 'stop', world } : { kind: 'room', world, index: 0 };

// All departures overwrite the scene, including every combat-only allocation.
function leaveFloor(state, exit, worldDefs, side) {
  const { world } = state.scene;
  state.deck = purgeFloorBoundCards(state.deck, worldDefs);
  if (exit === 'settle') {
    state.chaosByWorld[world] = settlementChaos(state.chaosByWorld[world], side);
    state.scene = { kind: 'stop', world };
  } else if (exit === 'advance') {
    state.scene = arrive(state, expeditionWorld(worldDefs, world).nextId);
  } else {
    if (exit === 'defeat') state.hp = getHeroClass(state.heroId).maxHp;
    state.scene = { kind: 'base' };
  }
}

const nextRoom = ({ scene: { world, index } }, worldDefs) => index + 1 < expeditionWorld(worldDefs, world).rooms.length ?
  { kind: 'room', world, index: index + 1 } : { kind: 'endpoint', world };

function commitVerb(state, { verbId, selection }, params, worldDefs, record) {
  const { world } = state.scene;
  switch (verbId) {
    case 'enter': state.scene = arrive(state, entryWorld(worldDefs).id); break;
    case 'pass': state.scene = nextRoom(state, worldDefs); break;
    case 'aid':
      state.deck.push(grantAt(state, params.side, worldDefs));
      state.scene = nextRoom(state, worldDefs);
      break;
    case 'buy': state.gold -= params.cost; state.items.push(params.itemId); break;
    case 'decrypt': state.items.push(params.itemId); break;
    case 'heal': state.gold -= params.cost; state.hp += params.amount; break;
    case 'upgrade': state.gold -= params.cost; state.deck.find(card => card.id === selection).upgraded = true; break;
    case 'deliver':
      state.gold -= params.quote.gold;
      state.items = state.items.filter(id => id !== params.quote.itemId);
      leaveFloor(state, 'settle', worldDefs, params.side);
      break;
    case 'duel': {
      const { encounter, cards } = duelSetup(state, expeditionWorld(worldDefs, world), params.side, worldDefs);
      const { maxHp, maxEnergy, drawPerTurn, maxHandSize } = getHeroClass(state.heroId);
      const combat = startCombat({ player: { hp: state.hp, maxHp, maxEnergy, drawPerTurn, maxHandSize },
        deck: state.deck, cards, encounter, rng: state.rng }, record);
      state.scene = { kind: 'duel', world, side: params.side, combat };
      state.rng = combat.rng;
      break;
    }
    case 'extract': case 'advance': leaveFloor(state, verbId, worldDefs); break;
  }
}

export function dispatchWorld(state, command, worldDefs = EXPEDITION_WORLDS, record) {
  check(command?.campaignId === state.campaignId && command.revision === state.revision, 'worlds', 'stale revision');
  check(state.revision < MAX_WORLD_REVISION, 'worlds', 'revision exhausted');
  const fields = ['type', 'campaignId', 'revision'];
  if (command.type === 'VERB') {
    shape(command, [...fields, 'verbId', 'entityId'], ['selection', 'confirmed'], 'world command');
    const { verbId, entityId, selection } = command;
    const resolved = resolveWorldVerb(state, verbId, entityId, selection, worldDefs);
    check(resolved.command, 'worlds', resolved.reasonKey ?? (resolved.loreKey ? 'discovery is read-only' : 'selection required'));
    check(!resolved.requiresConfirm || command.confirmed === true, 'worlds', 'confirmation required');
    const next = structuredClone(state);
    next.revision++;
    commitVerb(next, command, resolved.params, worldDefs, record);
    return next;
  }
  check(command.type === 'PLAY_CARD' || command.type === 'END_TURN', 'worlds', 'unknown command');
  const playing = command.type === 'PLAY_CARD';
  shape(command, playing ? [...fields, 'cardInstanceId'] : fields, playing ? ['targetId'] : [], 'world command');
  const { world, side, combat } = state.scene;
  check(state.scene.kind === 'duel' && state.chaosByWorld[world] === 3, 'worlds', 'not in a contested duel');
  const next = structuredClone(state);
  next.revision++;
  const result = playing ? playCard(combat, command.cardInstanceId, command.targetId, record) : endTurn(combat, record);
  next.hp = result.player.hp;
  next.rng = result.rng;
  if (result.phase === COMBAT_PHASES.DEFEAT) leaveFloor(next, 'defeat', worldDefs);
  else if (result.phase === COMBAT_PHASES.VICTORY) leaveFloor(next, 'settle', worldDefs, side);
  else next.scene.combat = result;
  return next;
}
