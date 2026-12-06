import { carryClimb, dispatchWorldsV4 } from './world-climb.js';
import { dispatchWorld as dispatchV3 } from './world-v3.js';
import { ERA_EVENTS } from './world-era-events.js';
import { check, COMBAT_PHASES, shape } from './types.js';
import { MAX_WORLD_REVISION, purgeFloorBoundCards, quoteEndpoint, validCampaignId, validWorldSeed, worldAid } from './world-expedition.js';
import { carriedEraHP, endEraTurn, playEraCard, startEraCombat } from './world-era-combat.js';
import { eraDraft, eraNodeRng, eraNodesAt, eraRelicOffers, eraScheduledEncounter, eraVictoryOffer, generateEraShop } from './world-era-map.js';
import { addCard, attackPlan as packAttackPlan, eraUpgrade, eventPlan, legalEraSelection } from './pack-event-plan.js';
import { EXPEDITION_LORE, EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { BOX, countEraCurses, RING } from '../worlds/era-items.js';
import { CIPHER_STRIP, DELIVERY_GOODS, DISTRICT_ADDRESSES, ERA_ROW_FIXTURES, ERA_RULES, ERA_SCHEMA,
  ERA_WORLDS, eraPeacefulSite, FIRST_KILN_PAY, isContestedEra, MAX_ERA_INPUTS, STARTING_GOLD } from '../worlds/era-rules.js';
import { getHeroClass } from '../worlds/heroes.js';

export { eraRemovable, eraUpgrade, legalEraSelection } from './pack-event-plan.js';
export const WORLDS_SCHEMA = ERA_SCHEMA;
const deny = reasonKey => ({ allowed: false, reasonKey });
const allow = (params = {}, requiresConfirm = false) => ({ allowed: true, params, requiresConfirm });
const base = () => ({ kind: 'base' });
const junction = world => ({ kind: 'junction', world });
const freshRow = (r, col) => ({ r, col, ops: [], firstTerminal: null });
const receipt = (row, type) => row?.ops.find(op => op[0] === type);
const has = (row, type) => Boolean(receipt(row, type));
const complete = row => row?.ops.some(([op]) => ['draft', 'event', 'rest', 'pass', 'deliver'].includes(op)) ||
  ([3, 6].includes(row?.r) && has(row, 'win'));
const settled = visit => visit.rows.at(-1)?.r === 11 && ['win', 'deliver'].some(op => has(visit.rows.at(-1), op));
const active = state => state.visits.findIndex(visit => ['route', 'transit'].includes(visit.kind) &&
  (!settled(visit) || (visit.kind === 'route' && !complete(visit.rows.at(-1)))));
const carry = state => state.origin.kind === 'carry4' ? state.origin.boundary : null;
const legacyCleared = (state, world) => (carry(state)?.chaosByWorld[world] ?? 3) !== 3;
const cleared = (state, world, star) => (star === 3 && legacyCleared(state, world)) || state.visits.some(visit =>
  visit.kind === 'route' && visit.world === world && visit.star === star && settled(visit));
export const eraWorldCleared = (state, world) => legacyCleared(state, world) || state.visits.some(visit =>
  visit.world === world && visit.kind === 'route' && settled(visit));
export const hasEraKilnSenateSeat = state => state.stars.kiln === 0 && state.items.includes(CIPHER_STRIP);
const sceneWorld = state => state.scene.world ?? state.visits[state.scene.visit]?.world;
const currentVisit = state => state.visits[state.scene.visit];
const currentRow = state => currentVisit(state)?.rows.at(-1);

export function createEra({ seed = 0, heroId = 'warrior', campaignId = 'campaign' } = {}) {
  const hero = getHeroClass(heroId);
  check(hero && validCampaignId(campaignId) && validWorldSeed(seed), 'era', 'invalid hero, identity or seed');
  return { schema: ERA_SCHEMA, rules: ERA_RULES, mode: 'eras', origin: { kind: 'fresh' }, campaignId, revision: 0,
    seed, heroId, hp: hero.maxHp, maxHP: hero.maxHp, gold: STARTING_GOLD, deck: structuredClone(hero.starterDeck),
    nextCardId: hero.starterDeck.length + 1, items: [], stars: { kiln: 3, marsh: 3 }, visits: [], scene: base() };
}

export const isSafeEraCarry = boundary => boundary?.schema === 'worlds/4' && boundary.rules === 'w4.0' && boundary.mode === 'climb' &&
  ['base', 'stop', 'previewBoundary'].includes(boundary.scene.kind) && ERA_WORLDS.every(world => {
    const { rows } = boundary.floors[world];
    return !rows.length || (boundary.chaosByWorld[world] !== 3 && complete(rows.at(-1)));
  });

// Only for boundaries already validated by the historical reader or reducer.
// Projection is not a payment or an arrival.
export function carryEra(boundary) {
  check(isSafeEraCarry(boundary), 'era', 'carry requires a validated safe w4 boundary');
  const { campaignId, revision, seed, heroId, hp, gold, deck, nextCardId, items, chaosByWorld, scene } = structuredClone(boundary);
  for (const card of deck) if (card.lastCountedNode != null) card.lastCountedNode = `w4:${card.lastCountedNode}`;
  return { ...createEra({ campaignId, seed, heroId }), revision, hp, gold, deck, nextCardId, items, stars: chaosByWorld,
    origin: { kind: 'carry4', boundary: structuredClone(boundary) },
    scene: scene.kind === 'stop' ? destination(chaosByWorld, scene.world) : scene };
}

const nodeAt = (state, world, star, r, col) => eraNodesAt(state.seed, world, star, r)[col];
export function currentEraNode(state) {
  if (state.scene.kind === 'junction' && isContestedEra(state.stars[state.scene.world]) &&
    cleared(state, state.scene.world, state.stars[state.scene.world])) {
    const { world } = state.scene;
    return nodeAt(state, world, state.stars[world], 11, 0);
  }
  const visit = currentVisit(state);
  const row = currentRow(state);
  return row && ['node', 'reward', 'fight'].includes(state.scene.kind) ? nodeAt(state, visit.world, visit.star, row.r, row.col) : null;
}

function poolAt(events, world, star) {
  return (world === 'kiln' ? events?.kiln?.[star] : events?.marsh) ?? [];
}
const eventById = (events, { world, star, contentId }) => poolAt(events, world, star).find(event => event.id === contentId);
export function currentEraEvent(state, events = ERA_EVENTS) {
  if (state.scene.kind === 'district') return eventById(events, { world: 'kiln', star: 0, contentId: state.scene.address }) ?? null;
  const node = currentEraNode(state);
  return state.scene.kind === 'node' && node?.type === 'event' ? eventById(events, node) ?? null : null;
}

function reachable(state) {
  const { kind, world } = state.scene;
  if (kind === 'junction' && active(state) === -1 && isContestedEra(state.stars[world]) && !cleared(state, world, state.stars[world])) {
    return eraNodesAt(state.seed, world, state.stars[world], 1);
  }
  if (kind !== 'map') return [];
  const visit = currentVisit(state);
  const tail = visit.rows.at(-1);
  return eraNodesAt(state.seed, visit.world, visit.star, tail.r + Number(complete(tail))).filter(node =>
    complete(tail) || node.col === tail.col);
}
export function eraReachable(state) {
  return reachable(state).map(node => node.type === 'event' ? { ...node, contentId: null } : node);
}
export function eraDoorHints(state) {
  return reachable(state).filter(node => node.type === 'event' && node.world === 'kiln' && node.star === 1)
    .flatMap(({ id, contentId }) => contentId === 'two-wanderers' ? [{ id, hint: 'travel-pack' }] :
      contentId === 'monument-of-patches' ? [{ id, hint: 'copper-ring' }] : []);
}
export function eraDistrictSlots(state) {
  return state.stars.kiln === 0 ? DISTRICT_ADDRESSES.map(address => ({ address,
    used: state.visits.some(visit => visit.kind === 'district' && visit.address === address) })) : [];
}

export function eraQuotes(state, world = sceneWorld(state), star = state.stars[world]) {
  const def = EXPEDITION_WORLDS[world];
  const aid = worldAid(state.deck, world);
  const duel = quoteEndpoint(def, 'order', aid);
  if (world === 'kiln') duel.hp += 28 * Math.abs(3 - star);
  const deliver = quoteEndpoint(def, 'chaos', aid);
  const visit = currentVisit(state);
  const transit = visit?.world === world && visit.star === star ? visit.kind === 'transit' : cleared(state, world, star);
  const freight = transit && !state.items.includes(deliver.itemId) ? DELIVERY_GOODS[world].price : 0;
  return { aid, duel, deliver: { ...deliver, freight, total: deliver.gold + freight }, transit };
}

export function eraStock(state) {
  const node = currentEraNode(state);
  if (node?.type === 'endpoint' && ['junction', 'node'].includes(state.scene.kind) && eraQuotes(state).transit) {
    const good = DELIVERY_GOODS[node.world];
    return state.items.includes(good.id) ? [] : [{ slot: 'freight', kind: 'good', ...good }];
  }
  if (state.scene.kind !== 'node' || node?.type !== 'shop') return [];
  const sold = currentRow(state).ops.filter(([op]) => op === 'buy').map(([, slot]) => slot);
  const added = sold.filter(slot => slot === 'good' || slot.startsWith('relic-')).length;
  const admission = { ...state, items: state.items.slice(0, state.items.length - added) };
  return generateEraShop(admission, node).map(entry => ({ ...entry, sold: sold.includes(entry.slot) }));
}
export const eraReward = state => state.scene.kind === 'reward' ? eraDraft(state, currentEraNode(state)) : [];

// Flavor derives only from earlier committed attacks, never from a mutable
// relationship score. Groups are authored IDs, separate from enemy factions.
export function eraPriorHostility(state, world, star, group, events = ERA_EVENTS) {
  if (!group) return [];
  const before = state.visits.findIndex(visit => visit.world === world && visit.star === star);
  return state.visits.slice(0, before < 0 ? state.visits.length : before).flatMap(visit => {
    if (visit.kind !== 'route' || visit.world !== world || visit.star <= star || visit.star > 3) return [];
    return visit.rows.flatMap(row => {
      const target = receipt(row, 'attack')?.[1];
      if (!target || ![3, 6].includes(row.r)) return [];
      const event = eventById(events, nodeAt(state, world, visit.star, row.r, row.col));
      return event?.cast.some(person => person.id === target && person.group === group) ?
        [{ star: visit.star, eventId: event.id, target }] : [];
    });
  });
}

function eventContext(state, node) {
  const { world, star, r, col, contentId } = node;
  return {
    sourceWorld: world, sourceStar: star, eventId: contentId, peaceful: !isContestedEra(star),
    rng: (choiceId, index, ...purpose) => eraNodeRng(state, node, 'event-effect', choiceId, index, ...purpose),
    relicOffers: (next, faction, tier, choiceId, index) => eraRelicOffers(next, node, faction, tier, ['event-effect', choiceId, index]),
    boundId: `bound-${world}-${star}-${r}-${col}`,
    quotes: next => eraQuotes(next, world, star),
    maxHPCap: getHeroClass(state.heroId).maxHp + 24,
    lockedTarget: receipt(currentRow(state), 'attack')?.[1],
    endpoint: node.type === 'endpoint' ? aid => eraScheduledEncounter(node, aid) : null,
  };
}

const attackPlan = (state, node, event, targetId) => packAttackPlan(state, eventContext(state, node), event, targetId);

function destination(stars, world) {
  return world === 'preview' ? { kind: 'previewBoundary' } : world === 'kiln' && stars.kiln === 0 ?
    { kind: 'district', world, address: null } : junction(world);
}
const unlocked = (state, world) => world === 'kiln' || (world === 'marsh' && eraWorldCleared(state, 'kiln')) ||
  (world === 'preview' && eraWorldCleared(state, 'marsh'));
export const eraDestinations = state => [...ERA_WORLDS, 'preview'].filter(world => unlocked(state, world));

function travelPlan(state, world, skipping = false) {
  if (!unlocked(state, world)) return deny('lockedDestination');
  const pending = active(state);
  if (pending >= 0 && !skipping) {
    const visit = state.visits[pending];
    if (visit.world !== world) return deny(settled(visit) ? 'pendingDraft' : 'unfinishedClimb');
    const tail = visit.rows.at(-1);
    if (has(tail, 'win') && !complete(tail)) return allow({ arrival: { kind: 'reward', visit: pending, r: tail.r } });
    if (visit.kind === 'transit') return allow({ arrival: { kind: 'node', visit: pending, r: 11 } });
    return allow({ arrival: { kind: 'map', visit: pending } });
  }
  return allow({ arrival: destination(state.stars, world) });
}

function resolve(state, verb, entity, selection, events) {
  const { scene } = state;
  const { kind } = scene;
  const world = sceneWorld(state);
  const plain = selection == null;
  if (verb === 'extract') return kind !== 'base' && entity === null && plain ? allow() : deny('wrongScene');
  if (kind === 'reward') {
    if (verb === 'skip-travel' && plain && currentRow(state).r === 11) {
      const plan = travelPlan(state, entity ?? world, true);
      return plan.allowed ? allow(plan.params, true) : plan;
    }
    if (verb === 'draft' && entity === null) return plain || eraReward(state).includes(selection) ? allow() : deny('invalidDraft');
    return deny('pendingDraft');
  }
  if (['enter', 'travel', 'next-floor'].includes(verb)) {
    if (!plain || !['base', 'junction', 'district', 'previewBoundary'].includes(kind)) return deny('wrongScene');
    const destination = verb === 'next-floor' && world && entity === null ? EXPEDITION_WORLDS[world].nextId ?? 'preview' :
      verb === 'enter' && entity === null ? (state.visits[active(state)]?.world ?? 'kiln') : entity;
    return travelPlan(state, destination);
  }
  if (verb === 'select-node' && plain) {
    const node = reachable(state).find(node => node.id === entity);
    // A door's content stays private until the command commits its column.
    return node ? allow({ node, ...(firstMarshAdmission(state, node.world) && { arrivalHP: state.maxHP }) }) : deny('unreachableNode');
  }
  if (verb === 'address' && kind === 'district' && plain && (entity === null || DISTRICT_ADDRESSES.includes(entity))) return allow();
  if (!['junction', 'district', 'node'].includes(kind)) return deny('wrongScene');
  const node = currentEraNode(state);
  const event = currentEraEvent(state, events);
  const service = kind === 'junction' ? eraPeacefulSite(world, state.stars[world]) : null;
  const endpoint = node?.type === 'endpoint' ? EXPEDITION_WORLDS[world].endpoint : null;
  const fixture = ERA_ROW_FIXTURES[node?.type];
  const targets = event ? [...event.cast.map(person => ({ ...person, entityKind: 'character' })),
    ...event.fixtures.map(object => ({ ...object, entityKind: 'object' }))] : (service ?? endpoint)?.targets ?? (fixture ? [fixture] : []);
  const target = targets.find(item => item.id === entity);
  if (verb === 'talk' || verb === 'observe') {
    if (!plain || target?.entityKind !== (verb === 'talk' ? 'character' : 'object')) return deny('wrongTarget');
    const side = service ? (state.stars[world] === 0 ? 'order' : 'chaos') : 'contested';
    const hostility = eraPriorHostility(state, world, node?.star ?? state.stars[world], target.group, events);
    const lore = target.lore ?? EXPEDITION_LORE[`lore.${world}.${entity}.${side}`];
    return { ...allow(), readOnly: true, lore, hostility,
      ...(hostility.length && target.hostilityLore && { hostilityLore: target.hostilityLore }) };
  }
  if (verb === 'attack' || verb === 'duel') {
    if (service || kind === 'district') return deny('peacefulStop');
    if (!node || !plain || (verb === 'duel' && !endpoint)) return deny('wrongScene');
    const plan = attackPlan(state, node, event, entity);
    return plan.allowed ? allow({ attack: plan }, true) : plan;
  }
  if (service) {
    if (verb !== 'heal' || !plain || target?.entityKind !== 'character') return deny('wrongTarget');
    if (carry(state)?.floors[world].stopServiceUsed || state.visits.some(visit => visit.kind === 'service' && visit.world === world)) return deny('spentService');
    const { cost, amount } = service.service;
    const heal = Math.min(amount, state.maxHP - state.hp);
    return state.gold < cost ? deny('notEnoughGold') : heal ? allow({ service: { cost, heal } }, true) : deny('fullHealth');
  }
  if (verb === 'pass' && node && ['shop', 'rest', 'event'].includes(node.type) && entity === null && plain) return allow();
  if (verb === 'buy' && node?.type === 'shop' && plain) {
    const offer = eraStock(state).find(offer => offer.slot === entity);
    if (!offer?.id || offer.sold || (offer.kind !== 'card' && state.items.includes(offer.id))) return deny('unavailableStock');
    return state.gold >= offer.price ? allow({ offer }, true) : deny('notEnoughGold');
  }
  if (verb === 'rest' && node?.type === 'rest' && entity === null) {
    if (plain) return allow({ heal: Math.min(state.maxHP - state.hp, Math.ceil(0.30 * state.maxHP)) }, true);
    const upgrade = eraUpgrade(state, selection);
    return upgrade ? allow({ upgrade }, true) : deny('invalidUpgrade');
  }
  if (endpoint && plain) {
    const { deliver: quote, transit } = eraQuotes(state);
    if (verb === 'freight' && transit && entity === quote.itemId && quote.freight) {
      return state.gold >= quote.freight ? allow({ freight: quote.itemId, quote }, true) : { ...deny('notEnoughGold'), params: { quote } };
    }
    if (verb === 'deliver' && target?.entityKind === 'object') {
      if (!transit && !state.items.includes(quote.itemId)) return { ...deny('missingItem'), params: { quote } };
      return state.gold >= quote.total ? allow({ quote }, true) : { ...deny('notEnoughGold'), params: { quote } };
    }
  }
  if (!event) return deny('unavailableVerb');
  if (kind === 'district' && eraDistrictSlots(state).find(slot => slot.address === scene.address)?.used) return deny('spentAddress');
  if (receipt(currentRow(state), 'attack')) return deny('eventAttackLocked');
  const choice = event.choices.find(choice => choice.id === verb);
  if (!choice || (choice.target ?? null) !== entity) return deny('wrongTarget');
  if (!legalEraSelection(selection)) return deny('invalidSelection');
  if (kind === 'district' && (!choice.effects?.length || choice.effects.every(effect => effect.type === 'pass'))) return deny('notEconomic');
  const eventNode = node ?? { world, star: 0, r: 0, col: 0, contentId: scene.address };
  const plan = eventPlan(state, eventContext(state, eventNode), choice, target, selection);
  const linked = scene.address === 'central-lab' ? BOX : scene.address === 'junk-shop' ? RING : null;
  const warning = state.items.includes(linked) && !choice.effects.some(effect =>
    effect.type === 'linked' && ['decode', 'memorial'].includes(effect.itemId)) ? { closesAddressWith: linked } : null;
  return plan.allowed ? allow({ event: plan, warning }, true) : plan;
}

export function resolveEraVerb(state, verbId, entityId = null, selection, events = ERA_EVENTS) {
  const result = resolve(state, verbId, entityId, selection, events);
  if (!result.allowed || result.readOnly) return { ...result, command: null };
  const { event, attack, node, ...params } = result.params;
  if (event) params.event = { forecast: event.forecast, outcomeKey: event.outcomeKey };
  if (attack) {
    const { economy, ...details } = attack;
    params.attack = details;
  }
  if (node) params.node = node.type === 'event' ? { ...node, contentId: null } : node;
  return { ...result, params, command: { type: 'VERB', verbId, entityId,
    ...(selection !== undefined && { selection: structuredClone(selection) }), campaignId: state.campaignId, revision: state.revision } };
}

function fork(state) {
  return { ...state, revision: state.revision + 1, deck: structuredClone(state.deck), items: [...state.items],
    visits: structuredClone(state.visits), stars: { ...state.stars } };
}
function depart(state, defeat = false) {
  if (defeat) state.hp = state.maxHP;
  else if (state.scene.kind === 'fight') state.hp = carriedEraHP(state.scene.entryHP, state.scene.combat);
  state.deck = purgeFloorBoundCards(state.deck);
  state.scene = base();
}
function travel(state, arrival) {
  const world = arrival.world ?? state.visits[arrival.visit]?.world;
  if (world !== sceneWorld(state)) state.deck = purgeFloorBoundCards(state.deck);
  state.scene = arrival;
}
const firstMarshAdmission = (state, world) => world === 'marsh' && !carry(state)?.floors.marsh.entered &&
  !state.visits.some(visit => visit.world === world);

function admit(state, node, kind) {
  const { world, star } = node;
  // Arrival is the first committed Marsh entry. Inspecting its junction and
  // leaving before admission never creates a history row or a healing receipt.
  if (firstMarshAdmission(state, world)) state.hp = state.maxHP;
  const visit = state.visits.push({ world, star, kind, rows: [freshRow(node.r, node.col)], address: null }) - 1;
  state.scene = { kind: 'node', visit, r: node.r };
  return visit;
}
function shift(state, visit, direction, draft) {
  state.stars[visit.world] = visit.star + direction;
  state.deck = purgeFloorBoundCards(state.deck);
  if (!draft) state.scene = destination(state.stars, visit.world);
}
function finishCombat(state, events, record) {
  const { phase } = state.scene.combat;
  if (phase === COMBAT_PHASES.PLAYER) return;
  const visit = currentVisit(state);
  const node = currentEraNode(state);
  const row = currentRow(state);
  const lost = phase === COMBAT_PHASES.DEFEAT;
  row.firstTerminal ??= lost ? 'defeat' : 'win';
  const curses = countEraCurses(state.deck, node.id);
  state.deck = curses.deck;
  if (lost) depart(state, true);
  else {
    const firstClear = node.type === 'endpoint' && !eraWorldCleared(state, node.world);
    const firstCache = node.r === 1 && !state.visits.some(v => v.world === node.world && v.kind === 'route' && has(v.rows[0], 'win'));
    row.ops.push(['win']);
    state.hp = carriedEraHP(state.scene.entryHP, state.scene.combat);
    if (node.type === 'event') {
      const plan = attackPlan(state, node, eventById(events, node), receipt(row, 'attack')[1]);
      check(plan.allowed, 'era', 'invalid victory reward');
      Object.assign(state, plan.economy);
      state.scene = { kind: 'map', visit: state.scene.visit };
    } else if (visit.kind === 'transit') shift(state, visit, -1, false);
    else {
      const { gold, relic } = eraVictoryOffer(state, node, { cache: firstCache });
      state.gold += gold;
      if (relic) state.items.push(relic.id);
      state.scene = { kind: 'reward', visit: state.scene.visit, r: node.r };
      if (node.type === 'endpoint') {
        if (firstClear && node.world === 'kiln') state.gold += FIRST_KILN_PAY;
        shift(state, visit, -1, true);
      }
    }
  }
  if (curses.cleared.length) record?.({ operation: 'announcement', key: 'eraCurseCleared', instanceIds: curses.cleared });
}

function startFight(state, node, encounter, events, record, options) {
  state.scene = startEraCombat(state, node, encounter, { ...options, visit: state.scene.visit }, record);
  state.hp = state.scene.combat.player.hp;
  finishCombat(state, events, record);
}

function commit(state, { verbId, entityId, selection }, params, events, record, beginFight = startFight) {
  const { kind, visit: index } = state.scene;
  const world = sceneWorld(state);
  if (verbId === 'extract') return depart(state);
  if (verbId === 'address') { state.scene = { ...state.scene, address: entityId }; return; }
  if (verbId === 'skip-travel') { currentRow(state).ops.push(['draft', null]); return travel(state, params.arrival); }
  if (params.arrival) return travel(state, params.arrival);
  if (params.node) {
    const { node } = params;
    const visit = kind === 'junction' ? admit(state, node, 'route') : index;
    const rows = state.visits[visit].rows;
    if (rows.at(-1).r !== node.r) rows.push(freshRow(node.r, node.col));
    state.scene = { kind: 'node', visit, r: node.r };
    if (['normal', 'elite'].includes(node.type)) beginFight(state, node, eraScheduledEncounter(node), events, record);
    return;
  }
  if (params.service || kind === 'district') {
    const service = params.service;
    const row = freshRow(0, 0);
    const district = kind === 'district';
    row.ops.push(service ? ['event', 'heal', null] : ['event', verbId, structuredClone(selection ?? null)]);
    state.visits.push({ world, star: state.stars[world], kind: district ? 'district' : 'service', rows: [row], address: district ? state.scene.address : null });
    if (service) { state.gold -= service.cost; state.hp += service.heal; }
    else Object.assign(state, params.event.economy);
    return;
  }
  if (kind === 'junction') admit(state, currentEraNode(state), 'transit');
  const row = currentRow(state);
  const visit = currentVisit(state);
  if (params.attack) {
    const { targetId, encounter, assistDef } = params.attack;
    if (!has(row, 'attack')) row.ops.push(['attack', targetId]);
    return beginFight(state, currentEraNode(state), encounter, events, record, { targetId, assistDef });
  }
  if (params.offer) {
    const { offer } = params;
    state.gold -= offer.price;
    if (offer.kind === 'card') addCard(state, offer.id);
    else state.items.push(offer.id);
    row.ops.push(['buy', entityId]);
    return;
  }
  if (params.quote?.freight) {
    const { itemId, freight } = params.quote;
    state.gold -= freight;
    state.items.push(itemId);
    row.ops.push(['freight', itemId]);
    if (verbId === 'freight') return;
  }
  if (params.event) {
    Object.assign(state, params.event.economy);
    row.ops.push(['event', verbId, structuredClone(selection ?? null)]);
    state.scene = { kind: 'map', visit: index };
    return;
  }
  switch (verbId) {
    case 'deliver': {
      const first = !eraWorldCleared(state, world);
      state.gold -= params.quote.gold;
      state.items = state.items.filter(id => id !== params.quote.itemId);
      row.ops.push(['deliver']);
      if (first && world === 'kiln') state.gold += FIRST_KILN_PAY;
      return shift(state, visit, 1, false);
    }
    case 'rest':
      if (params.upgrade) state.deck.find(card => card.id === selection).upgraded = true;
      else state.hp += params.heal;
      row.ops.push(['rest', selection ?? null]);
      break;
    case 'draft':
      if (selection != null) addCard(state, selection);
      row.ops.push(['draft', selection ?? null]);
      if (row.r === 11) { state.scene = destination(state.stars, world); return; }
      break;
    case 'pass': row.ops.push(['pass']); break;
    default: check(false, 'era', 'unhandled verb');
  }
  state.scene = { kind: 'map', visit: state.scene.visit };
}

const fields = ['type', 'campaignId', 'revision'];
export function dispatchEra(state, command, events = ERA_EVENTS, record) {
  check(state.schema === ERA_SCHEMA && state.rules === ERA_RULES && state.mode === 'eras', 'era', 'wrong schema or rules');
  check(command?.campaignId === state.campaignId && command.revision === state.revision, 'era', 'stale revision');
  check(state.revision < MAX_WORLD_REVISION, 'era', 'revision exhausted');
  if (command.type === 'VERB') {
    shape(command, [...fields, 'verbId', 'entityId'], ['selection', 'confirmed'], 'era command');
    const result = resolve(state, command.verbId, command.entityId, command.selection, events);
    check(result.allowed && !result.readOnly, 'era', result.reasonKey ?? 'discovery is read-only');
    check(!result.requiresConfirm || command.confirmed === true, 'era', 'confirmation required');
    const next = fork(state);
    commit(next, command, result.params, events, record);
    return next;
  }
  const playing = command.type === 'PLAY_CARD';
  check(state.scene.kind === 'fight' && (playing || command.type === 'END_TURN'), 'era', 'not a combat command');
  shape(command, playing ? [...fields, 'cardInstanceId'] : fields, playing ? ['targetId'] : [], 'era command');
  const { cardInstanceId, targetId } = command;
  const scene = playing ? playEraCard(state.scene, cardInstanceId, targetId, state.items, record) : endEraTurn(state.scene, record);
  scene.inputs = [...scene.inputs, playing ? ['play', cardInstanceId, targetId ?? null] : ['end']];
  const changes = { scene, hp: scene.combat.player.hp };
  if (scene.combat.phase === COMBAT_PHASES.PLAYER && scene.inputs.length < MAX_ERA_INPUTS) {
    return { ...state, ...changes, revision: state.revision + 1 };
  }
  const next = Object.assign(fork(state), changes);
  if (scene.combat.phase !== COMBAT_PHASES.PLAYER) finishCombat(next, events, record);
  else {
    depart(next);
    record?.({ operation: 'announcement', key: 'eraInputLimitRetreat' });
  }
  return next;
}

// Codec-only helpers: historical terminals are opaque, live prefixes are not.
export function replayEraVerb(state, verbId, entityId = null, selection) {
  const result = resolve(state, verbId, entityId, selection, ERA_EVENTS);
  if (!result.allowed || result.readOnly) return null;
  const next = fork(state);
  commit(next, { verbId, entityId, selection }, result.params, ERA_EVENTS, undefined, (state, node) => {
    state.scene = { kind: 'fight', visit: state.scene.visit, r: node.r, entryHP: state.hp, combat: { player: { hp: state.hp } } };
  });
  return next;
}

export function replayEraTerminal(state, phase, hp) {
  const next = fork(state);
  next.scene = { ...next.scene, combat: { phase, player: { hp } } };
  finishCombat(next, ERA_EVENTS);
  return next;
}

export function eraFightOrigin(state) {
  const node = currentEraNode(state);
  const visit = state.scene.visit;
  if (['normal', 'elite'].includes(node.type)) return { node, encounter: eraScheduledEncounter(node), options: { visit } };
  const plan = attackPlan(state, node, eventById(ERA_EVENTS, node), receipt(currentRow(state), 'attack')?.[1]);
  check(plan.allowed, 'era fight', 'invalid attack origin');
  const { encounter, targetId, assistDef } = plan;
  return { node, encounter, options: { visit, targetId, assistDef } };
}

// A command accepted by a pinned reducer is published with that writer, even
// when it just reached a safe boundary. The next ordinary action uses w5.
const boundaryPublications = new WeakMap();
export const eraBoundaryPublication = state => boundaryPublications.get(state);
export function dispatchWorldsV5(state, command, events = ERA_EVENTS, record) {
  if (state.mode === 'bridge4') {
    const v4 = dispatchWorldsV4(state.v4, command, undefined, record);
    if (!isSafeEraCarry(v4)) return { ...state, v4 };
    const era = carryEra(v4);
    boundaryPublications.set(era, v4);
    return era;
  }
  if (state.mode === 'bridge') {
    const v3 = dispatchV3(state.v3, command, record);
    if (!['base', 'stop', 'previewBoundary'].includes(v3.scene.kind)) return { ...state, v3 };
    const era = carryEra(carryClimb(v3));
    boundaryPublications.set(era, v3);
    return era;
  }
  return dispatchEra(state, command, events, record);
}
