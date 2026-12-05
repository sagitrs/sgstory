import { endTurn, playCard } from './combat.js';
import { CLIMB_EVENTS, climbEvent, climbEventRefusal } from './world-climb-events.js';
import { dispatchWorld as dispatchV3 } from './world-v3.js';
import { resolveCardDefinition } from './effects.js';
import { check, COMBAT_PHASES, shape } from './types.js';
import { floorSkill, hasKilnSenateSeat, MAX_WORLD_REVISION, purgeFloorBoundCards, quoteEndpoint,
  validCampaignId, validWorldSeed, worldAid } from './world-expedition.js';
import { carriedClimbHP, makeClimbAssist, permanentClimbCards, startClimbCombat } from './world-climb-combat.js';
import { climbDraft, climbNodeId, climbRng, climbVictoryOffer, generateClimbMap, generateClimbShop,
  researchExchange, scheduledEncounter, selectClimbRelic } from './world-climb-map.js';
import { EXPEDITION_LORE, EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { HUNGOVER, HUNGOVER_CLEARED, countHungover } from '../worlds/climb-afflictions.js';
import { climbRelic } from '../worlds/climb-relics.js';
import { CLIMB_BRIDGE_SCENES, CLIMB_PACKS, CLIMB_RULES, CLIMB_SAFE_SCENES, CLIMB_SERVICE_FIXTURES, CLIMB_WORLDS, DELIVERY_GOODS, FIRST_KILN_PAY,
  LOCAL_FACTIONS, STARTING_GOLD, TIERS } from '../worlds/climb-rules.js';
import { getHeroClass } from '../worlds/heroes.js';

export { kilnEnding, hasKilnSenateSeat } from './world-v3.js';
export const WORLDS_SCHEMA = 'worlds/4';
const fields = ['type', 'campaignId', 'revision'];
const emptyFloor = () => ({ entered: false, rows: [], stopServiceUsed: false });
const emptyFloors = () => Object.fromEntries(CLIMB_WORLDS.map(world => [world, emptyFloor()]));
const maxHP = state => getHeroClass(state.heroId).maxHp;
const settled = (state, world) => state.chaosByWorld[world] !== 3;

export function createClimb({ seed = 0, heroId = 'warrior', campaignId = 'campaign' } = {}) {
  const hero = getHeroClass(heroId);
  check(hero && validCampaignId(campaignId) && validWorldSeed(seed), 'climb', 'invalid hero, identity or seed');
  return { schema: WORLDS_SCHEMA, mode: 'climb', rules: CLIMB_RULES, origin: { kind: 'fresh' },
    campaignId, revision: 0, seed, heroId, hp: hero.maxHp, gold: STARTING_GOLD, deck: structuredClone(hero.starterDeck),
    nextCardId: hero.starterDeck.length + 1, items: [], chaosByWorld: { kiln: 3, marsh: 3 }, floors: emptyFloors(),
    scene: { kind: 'base' } };
}

// Only for snapshots already validated by the pinned v3 reader. Conversion is
// not an arrival, a payout, or a publication.
export function carryClimb(v3) {
  check(v3?.schema === 'worlds/3' && CLIMB_SAFE_SCENES.includes(v3.scene.kind),
    'climb', 'carry requires validated v3 at a safe boundary');
  const { campaignId, revision, seed, heroId, hp, gold, deck, nextCardId, items, chaosByWorld, scene } = structuredClone(v3);
  const floors = emptyFloors();
  for (const world of CLIMB_WORLDS) floors[world].entered = chaosByWorld[world] !== 3;
  return { schema: WORLDS_SCHEMA, mode: 'climb', rules: CLIMB_RULES, origin: { kind: 'carry', v3: structuredClone(v3) },
    campaignId, revision, seed, heroId, hp, gold, deck, nextCardId, items, chaosByWorld, floors, scene };
}

const has = (row, type) => row.ops.some(op => op[0] === type);
const receipt = (row, type) => row.ops.find(op => op[0] === type);
const lockedTarget = row => receipt(row, 'attack')?.[1];
const complete = row => row.ops.some(([op]) => ['draft', 'event', 'rest', 'pass', 'deliver'].includes(op)) ||
  ([3, 6].includes(row.r) && has(row, 'win'));
const pendingDraft = row => row && !complete(row) && has(row, 'win');
const rowAt = (state, world, r) => state.floors[world].rows[r - 1];
const graph = (state, world, events) => generateClimbMap(state.seed, world, events);
const nodeAt = (state, world, row, events) => graph(state, world, events).rows[row.r - 1][row.col];
const currentRow = state => rowAt(state, state.scene.world, state.scene.r);
const eventAt = (node, events) => climbEvent(node.world, node.contentId, events);

export function currentClimbEvent(state, events = CLIMB_EVENTS) {
  if (state.scene.kind !== 'node' || ![3, 6].includes(state.scene.r)) return null;
  return eventAt(nodeAt(state, state.scene.world, currentRow(state), events), events);
}

export function climbReachable(state, events = CLIMB_EVENTS) {
  if (state.scene.kind !== 'map') return [];
  const { world } = state.scene;
  const tail = state.floors[world].rows.at(-1);
  const committed = tail && !complete(tail);
  const r = !tail ? 1 : tail.r + (committed ? 0 : 1);
  const nodes = graph(state, world, events).rows[r - 1] ?? [];
  return (committed ? nodes.filter(node => node.col === tail.col) : nodes).map(node =>
    node.type === 'event' ? { ...node, contentId: null } : node);
}

export function climbQuotes(state, world) {
  const def = EXPEDITION_WORLDS[world];
  const aid = worldAid(state.deck, world);
  return { aid, duel: quoteEndpoint(def, 'order', aid), deliver: quoteEndpoint(def, 'chaos', aid) };
}

export function climbUpgrade(state, instanceId) {
  const instance = state.deck.find(card => card.id === instanceId);
  const def = instance && !instance.upgraded && permanentClimbCards(state.heroId).find(card => card.id === instance.cardId);
  return def?.upgrade ? { instanceId, before: resolveCardDefinition(def), after: resolveCardDefinition(def, true) } : null;
}

export function climbStock(state) {
  const { world, r, kind } = state.scene;
  if (kind !== 'node' || r !== 4) return [];
  const row = currentRow(state);
  const sold = row.ops.filter(([op]) => op === 'buy').map(([, slot]) => slot);
  // Custody is append-only while the shop is open. Rewind item purchases,
  // not card purchases, to price the slots from the original admission.
  const added = sold.filter(slot => slot === 'good' || slot.startsWith('relic-')).length;
  const admission = { ...state, items: state.items.slice(0, state.items.length - added) };
  return generateClimbShop(admission, { world, r, col: row.col }).map(entry => ({ ...entry, sold: sold.includes(entry.slot) }));
}

export function climbReward(state, events = CLIMB_EVENTS) {
  if (state.scene.kind !== 'reward') return [];
  return climbDraft(state, nodeAt(state, state.scene.world, currentRow(state), events));
}

function depart(state, defeat = false) {
  if (defeat) state.hp = maxHP(state);
  else if (state.scene.kind === 'fight') state.hp = carriedClimbHP(state.scene.entryHP, state.scene.combat);
  state.deck = purgeFloorBoundCards(state.deck);
  state.scene = { kind: 'base' };
}

function arrive(state, world, onward = false) {
  if (world === null) {
    state.scene = { kind: 'previewBoundary' };
    return;
  }
  const floor = state.floors[world];
  const tail = floor.rows.at(-1);
  if (!floor.entered && !settled(state, world)) {
    floor.entered = true;
    if (onward) state.hp = maxHP(state);
  }
  state.scene = pendingDraft(tail) ? { kind: 'reward', world, r: tail.r } :
    { kind: settled(state, world) ? 'stop' : 'map', world };
}

function addCard(state, cardId, extra) {
  state.deck.push({ id: `card-${state.nextCardId++}`, cardId, upgraded: false, ...extra });
}

function aidInstance(state, node, side) {
  const skill = EXPEDITION_WORLDS[node.world].boundSkills.find(skill => skill.aid === side);
  const id = `bound-${node.world}-${node.r}`;
  if (skill && state.deck.filter(card => floorSkill(card.cardId)).length < 2 && !state.deck.some(card => card.id === id)) {
    return { id, cardId: skill.card.id, upgraded: false };
  }
}

// Event registry contract (trusted content, not commands):
// cast uses v3's id/name/group/combatProfile/aidSide and fixtures use id/lore;
// hostileEdges are directed group pairs. A combatant may set victoryOutcomeKey.
// Choices use target (entity id or null), requires (item/absent-item gates),
// selection ('upgrade' or 'relic'), cost and effects (ordered operation arrays).
// Outcomes are keyed { text, effects? }; victory effects grant rewards only,
// and must not depend on remaining HP, affordability, or a picker selection.
// Attack is a sole operation (no up-front cost), recorded by target, not alias.
function effectsPlan(state, node, option, effects, target, selection, { victory = false } = {}) {
  const next = { ...state, items: [...state.items], deck: state.deck.map(card => ({ ...card })) };
  const forecast = [];
  const deny = reasonKey => ({ allowed: false, reasonKey });
  for (const [slot, effect] of effects.entries()) {
    const { amount, type } = effect;
    const rng = (...tag) => climbRng(state.seed, node.world, node.r, node.col, 'event-effect', option, slot, ...tag);
    switch (type) {
      case 'gold':
        check(Number.isSafeInteger(amount), 'climb event', 'invalid gold amount');
        if (next.gold + amount < 0) return deny('notEnoughGold');
        next.gold += amount;
        forecast.push({ type, amount });
        break;
      case 'lose-hp': case 'heal': {
        check(Number.isSafeInteger(amount) && amount > 0, 'climb event', 'invalid HP amount');
        if (type === 'lose-hp' && next.hp <= amount) return deny('notEnoughHp');
        const actual = type === 'heal' ? Math.min(amount, maxHP(state) - next.hp) : amount;
        next.hp += type === 'heal' ? actual : -actual;
        forecast.push({ type, amount: actual });
        break;
      }
      case 'heal-roll': {
        const { amounts } = effect;
        check(amounts?.length === 2 && amounts.every(value => Number.isSafeInteger(value) && value > 0),
          'climb event', 'heal-roll requires two positive amounts');
        const outcomes = amounts.map(value => ({ heal: Math.min(value, maxHP(state) - next.hp), probability: 0.5 }));
        next.hp += rng('heal').pick(outcomes).heal;
        forecast.push({ type, outcomes });
        break;
      }
      case 'upgrade': {
        const upgrade = climbUpgrade(next, selection);
        if (!upgrade) return deny('invalidUpgrade');
        next.deck.find(card => card.id === selection).upgraded = true;
        forecast.push({ type, ...upgrade });
        break;
      }
      case 'card': {
        const { cardId } = effect;
        const pool = [...getHeroClass(state.heroId).classCards, ...CLIMB_PACKS[node.world].cards];
        if (!pool.some(card => card.id === cardId)) return deny('unknownEventCard');
        addCard(next, cardId);
        forecast.push({ type, cardId });
        break;
      }
      case 'curse':
        if (effect.cardId !== HUNGOVER.id) return deny('unknownEventCurse');
        addCard(next, HUNGOVER.id, { combatsRemaining: HUNGOVER.combatsRemaining, lastCountedNode: null });
        forecast.push({ type, cardId: HUNGOVER.id, combatsRemaining: HUNGOVER.combatsRemaining });
        break;
      case 'good': {
        const { itemId } = effect;
        if (itemId !== DELIVERY_GOODS[node.world].id) return deny('unknownEventGood');
        if (next.items.includes(itemId)) {
          if (!victory) return deny('alreadyOwned');
          forecast.push({ type, itemId: null, reasonKey: 'alreadyOwned' });
        } else {
          next.items.push(itemId);
          forecast.push({ type, itemId });
        }
        break;
      }
      case 'relic': {
        const exact = effect.itemId && climbRelic(effect.itemId);
        if (effect.itemId ? exact?.world !== node.world :
          !LOCAL_FACTIONS[node.world].includes(effect.faction) || !TIERS.includes(effect.tier)) return deny('unknownEventRelic');
        const relic = exact ? (!next.items.includes(exact.id) ? exact : null) :
          selectClimbRelic(next.items, node.world, effect.faction, effect.tier, rng('relic'),
            { sameTier: true, sameFaction: Boolean(effect.sameFaction) });
        if (!relic && !victory) return deny('noUnownedRelic');
        if (relic) next.items.push(relic.id);
        forecast.push({ type, itemId: relic?.id ?? null, ...(relic ? {} : { reasonKey: 'noUnownedRelic' }) });
        break;
      }
      case 'exchange': {
        const trade = researchExchange(next, node, option, effect.inputTier, selection);
        if (!trade.allowed) return trade;
        next.items = trade.items;
        forecast.push({ type, sacrifice: trade.input, outputTier: trade.outputTier, count: trade.count });
        break;
      }
      case 'aid': {
        const side = effect.side ?? target?.aidSide;
        const instance = aidInstance(next, node, side);
        const before = climbQuotes(next, node.world);
        if (instance) next.deck.push(instance);
        else if (!victory) return deny('unavailableAid');
        forecast.push({ type, side, cardId: instance?.cardId ?? null, before, after: climbQuotes(next, node.world),
          ...(!instance && { reasonKey: 'unavailableAid' }) });
        break;
      }
      case 'pass': break;
      default: return deny('unknownEventOperation');
    }
  }
  const { hp, gold, deck, nextCardId, items } = next;
  return { allowed: true, forecast, economy: { hp, gold, deck, nextCardId, items } };
}

function attackPlan(state, row, node, targetId, events) {
  const deny = reasonKey => ({ allowed: false, reasonKey });
  const locked = lockedTarget(row);
  if (locked && targetId !== locked) return deny('lockedAttackTarget');
  if (node.type === 'endpoint') {
    const def = EXPEDITION_WORLDS[node.world];
    if (targetId !== def.endpoint.targets[0].id) return deny('wrongTarget');
    const quote = climbQuotes(state, node.world).duel;
    const base = scheduledEncounter(node);
    const [lead, ...others] = base.enemies;
    const encounter = { ...base, enemies: [{ ...lead, maxHp: quote.hp }, ...others] };
    return { allowed: true, targetId, encounter, quote };
  }
  if (node.type !== 'event') return deny('wrongScene');
  const event = eventAt(node, events);
  const target = event.cast.find(person => person.id === targetId && person.combatProfile);
  if (!target) return deny('wrongTarget');
  const enemies = event.cast.filter(person => person.combatProfile &&
    (person === target || (target.group && person.group === target.group))).map(person => person.combatProfile);
  const ally = event.cast.find(person => person.aidSide &&
    event.hostileEdges.some(([from, to]) => target.group === from && person.group === to));
  const assistDef = makeClimbAssist(event.id, ally);
  const outcomeKey = target.victoryOutcomeKey ?? null;
  const effects = [...(event.outcomes[outcomeKey]?.effects ?? [])];
  if (effects.some(({ type, amount }) => !['card', 'curse', 'relic', 'good', 'heal', 'heal-roll', 'aid', 'pass'].includes(type) &&
    !(type === 'gold' && amount >= 0))) return deny('invalidVictoryOutcome');
  if (ally && !effects.some(effect => effect.type === 'aid')) effects.unshift({ type: 'aid', side: ally.aidSide });
  const reward = effectsPlan(state, node, outcomeKey ?? 'attack', effects, ally, null, { victory: true });
  if (!reward.allowed) return reward;
  return { allowed: true, targetId, encounter: { id: event.id, enemies }, enemyCount: enemies.length,
    totalHP: enemies.reduce((sum, enemy) => sum + enemy.maxHp, 0), assistDef, ally, outcomeKey,
    forecast: reward.forecast, economy: reward.economy };
}

function choicePlan(state, row, node, choiceId, targetId, selection, events) {
  const deny = reasonKey => ({ allowed: false, reasonKey });
  const event = eventAt(node, events);
  const choice = event.choices.find(choice => choice.id === choiceId);
  if (!choice) return deny('unknownEventChoice');
  if ((choice.target ?? null) !== targetId) return deny('wrongTarget');
  for (const requirement of choice.requires ?? []) {
    if (requirement.type === 'item' && !state.items.includes(requirement.itemId)) return deny('missingItem');
    if (requirement.type === 'absent-item' && state.items.includes(requirement.itemId)) return deny('alreadyOwned');
    if (!['item', 'absent-item'].includes(requirement.type)) return deny('unknownEventRequirement');
  }
  const target = [...event.cast, ...event.fixtures].find(person => person.id === targetId);
  if (targetId !== null && !target) return deny('wrongTarget');
  const cost = choice.cost ?? [];
  if (cost.some(effect => !(effect.type === 'gold' && effect.amount < 0) && effect.type !== 'lose-hp')) {
    return deny('invalidEventCost');
  }
  const effects = [...cost, ...(choice.effects ?? [])];
  if (effects.length === 1 && effects[0].type === 'startSceneCombat' && selection == null) {
    return attackPlan(state, row, node, effects[0].targetId ?? targetId, events);
  }
  if (lockedTarget(row)) return deny('eventAttackLocked');
  if (choice.selection ? typeof selection !== 'string' || !selection : selection != null) return deny('invalidSelection');
  const plan = effectsPlan(state, node, choiceId, effects, target, selection);
  return { ...plan, outcomeKey: choice.outcomeKey ?? null };
}

// Reconstruct the committed outcome without reapplying payments or rewards.
export function climbEventOutcome(state, world, r, events = CLIMB_EVENTS) {
  const row = rowAt(state, world, r);
  if (!row || ![3, 6].includes(r)) return null;
  const event = eventAt(nodeAt(state, world, row, events), events);
  const choice = receipt(row, 'event');
  const key = choice ? event.choices.find(entry => entry.id === choice[1])?.outcomeKey :
    has(row, 'win') ? event.cast.find(target => target.id === lockedTarget(row))?.victoryOutcomeKey : has(row, 'pass') ? 'pass' : null;
  return event.outcomes[key] ? { key, text: event.outcomes[key].text } : null;
}

function resolve(state, verbId, entityId, selection, events) {
  const { scene } = state;
  const { kind, world } = scene;
  const deny = reasonKey => ({ allowed: false, reasonKey });
  const allow = (params = {}, requiresConfirm = false) => ({ allowed: true, params, requiresConfirm });
  const plain = entityId === null && selection == null;
  if (verbId === 'extract') return kind !== 'base' && plain ? allow() : deny('wrongScene');
  if (verbId === 'enter') return kind === 'base' && plain ? allow() : deny('wrongScene');
  if (verbId === 'select-node' && kind === 'map' && selection == null) {
    const node = climbReachable(state, events).find(node => node.id === entityId);
    return node ? allow({ node }) : deny('unreachableNode');
  }
  if (verbId === 'next-floor') return kind === 'stop' && plain ? allow() : deny('wrongScene');
  if (verbId === 'draft' && kind === 'reward' && entityId === null) {
    const cardIds = climbReward(state, events);
    return selection === null || cardIds.includes(selection) ? allow({ cardIds }) : deny('invalidDraft');
  }
  const row = kind === 'node' ? currentRow(state) : null;
  const node = row && nodeAt(state, world, row, events);
  const event = node?.type === 'event' && eventAt(node, events);
  const def = EXPEDITION_WORLDS[world];
  const side = kind === 'stop' && (state.chaosByWorld[world] === 0 ? 'order' : 'chaos');
  const site = kind === 'stop' ? def.settled[side] : node?.type === 'endpoint' ? def.endpoint : null;
  const serviceFixture = node && CLIMB_SERVICE_FIXTURES[node.type];
  const targets = event ? [...event.cast.map(person => ({ ...person, entityKind: 'character' })),
    ...event.fixtures.map(fixture => ({ ...fixture, entityKind: 'object' }))] :
    site?.targets ?? (serviceFixture ? [serviceFixture] : []);
  const target = targets.find(target => target.id === entityId);
  if (verbId === 'talk' || verbId === 'observe') {
    if (selection != null || target?.entityKind !== (verbId === 'talk' ? 'character' : 'object')) return deny('wrongTarget');
    const suffix = world === 'kiln' && hasKilnSenateSeat(state) ? '.seat' : '';
    const loreKey = `lore.${world}.${entityId}.${side || 'contested'}${suffix}`;
    return { ...allow(), readOnly: true, loreKey, lore: target.lore ?? EXPEDITION_LORE[loreKey] };
  }
  if (kind === 'stop') {
    if (verbId === 'attack') return deny('peacefulStop');
    const service = site.service;
    if (verbId !== service.kind || target?.entityKind !== 'character') return deny('wrongTarget');
    if (state.floors[world].stopServiceUsed) return deny('stopServiceUsed');
    if (state.gold < service.cost) return deny('notEnoughGold');
    if (verbId === 'upgrade') {
      const upgrade = climbUpgrade(state, selection);
      return upgrade ? allow({ cost: service.cost, upgrade }, true) : deny('invalidUpgrade');
    }
    if (selection != null) return deny('invalidSelection');
    const heal = Math.min(maxHP(state) - state.hp, service.amount);
    return heal ? allow({ cost: service.cost, heal }, true) : deny('fullHealth');
  }
  if (!node) return deny('wrongScene');
  if (verbId === 'pass' && plain && ['event', 'shop', 'rest'].includes(node.type)) return allow();
  if (verbId === 'buy' && node.type === 'shop' && selection == null) {
    const offer = climbStock(state).find(entry => entry.slot === entityId);
    if (!offer?.id) return deny('emptyStockSlot');
    if (offer.sold) return deny('soldStockSlot');
    if (offer.kind !== 'card' && state.items.includes(offer.id)) return deny('alreadyOwned');
    return state.gold >= offer.price ? allow({ offer }, true) : deny('notEnoughGold');
  }
  if (verbId === 'rest' && node.type === 'rest' && entityId === null) {
    if (selection === null) return allow({ heal: Math.min(maxHP(state) - state.hp, Math.ceil(0.30 * maxHP(state))) }, true);
    const upgrade = climbUpgrade(state, selection);
    return upgrade ? allow({ upgrade }, true) : deny('invalidUpgrade');
  }
  if (verbId === 'deliver' && node.type === 'endpoint' && selection == null) {
    if (target?.entityKind !== 'object') return deny('wrongTarget');
    const quote = climbQuotes(state, world).deliver;
    if (!state.items.includes(quote.itemId)) return deny('missingItem');
    return state.gold >= quote.gold ? allow({ quote }, true) : deny('notEnoughGold');
  }
  if (verbId === 'attack' && selection == null) {
    const plan = attackPlan(state, row, node, entityId, events);
    return plan.allowed ? allow({ attack: plan }, true) : plan;
  }
  if (event) {
    const plan = choicePlan(state, row, node, verbId, entityId, selection, events);
    if (plan.allowed) return allow(plan.encounter ? { attack: plan } : { event: plan }, true);
    return plan;
  }
  return deny('unavailableVerb');
}

export function resolveClimbVerb(state, verbId, entityId = null, selection, events = CLIMB_EVENTS) {
  const result = resolve(state, verbId, entityId, selection, events);
  if (!result.allowed) {
    const refusal = climbEventRefusal(currentClimbEvent(state, events), verbId, result.reasonKey);
    return { ...result, ...(refusal && { refusal }), command: null };
  }
  if (result.readOnly) return { ...result, command: null };
  const { params, requiresConfirm } = result;
  const { event, attack, ...publicParams } = params;
  if (event) publicParams.event = { forecast: event.forecast, outcomeKey: event.outcomeKey };
  if (attack) {
    const { economy, ...plan } = attack;
    publicParams.attack = plan;
  }
  return { allowed: true, requiresConfirm, params: publicParams, command: { type: 'VERB', verbId, entityId,
    ...(selection !== undefined && { selection }), campaignId: state.campaignId, revision: state.revision } };
}

function settle(state, world, stars) {
  check(!settled(state, world), 'climb', 'floor already settled');
  if (world === 'kiln') state.gold += FIRST_KILN_PAY;
  state.chaosByWorld[world] = stars;
  state.deck = purgeFloorBoundCards(state.deck);
  state.scene = { kind: stars === 0 ? 'reward' : 'stop', world, ...(stars === 0 && { r: 11 }) };
}

function finishCombat(state, events, record) {
  const { world, r, combat, entryHP } = state.scene;
  if (combat.phase === COMBAT_PHASES.PLAYER) return;
  const defeated = combat.phase === COMBAT_PHASES.DEFEAT;
  const row = currentRow(state);
  const node = nodeAt(state, world, row, events);
  row.firstTerminal ??= defeated ? 'defeat' : 'win';
  const { deck, cleared } = countHungover(state.deck, node.id);
  state.deck = deck;
  if (defeated) depart(state, true);
  else {
    row.ops.push(['win']);
    state.hp = carriedClimbHP(entryHP, combat);
    if (node.type === 'event') {
      const plan = attackPlan(state, row, node, lockedTarget(row), events);
      check(plan.allowed, 'climb', 'invalid event combat outcome');
      Object.assign(state, plan.economy);
      state.hp = Math.min(entryHP, state.hp);
      state.scene = { kind: 'map', world };
    } else {
      const offer = climbVictoryOffer(state, node);
      state.gold += offer.gold;
      if (offer.relic) state.items.push(offer.relic.id);
      else if (offer.relicRoll) record?.({ operation: 'announcement', key: 'noUnownedRelic', en: 'No unowned relic', gold: 0 });
      if (node.type === 'endpoint') settle(state, world, 0);
      else state.scene = { kind: 'reward', world, r };
    }
  }
  if (cleared.length) record?.({ operation: 'announcement', ...HUNGOVER_CLEARED, instanceIds: cleared });
}

function startFight(state, node, encounter, events, record, options) {
  state.scene = startClimbCombat(state, node, encounter, options, record);
  state.hp = state.scene.combat.player.hp;
  finishCombat(state, events, record);
}

function commitVerb(state, command, params, events, record, start = startFight) {
  const { scene: { kind, world } } = state;
  const { verbId, entityId, selection } = command;
  switch (verbId) {
    case 'enter': return arrive(state, 'kiln');
    case 'next-floor': return arrive(state, EXPEDITION_WORLDS[world].nextId, true);
    case 'extract': return depart(state);
    case 'select-node': {
      const { node } = params;
      if (!rowAt(state, world, node.r)) state.floors[world].rows.push({ r: node.r, col: node.col, ops: [], firstTerminal: null });
      if (node.type === 'normal' || node.type === 'elite') return start(state, node, scheduledEncounter(node), events, record);
      state.scene = { kind: 'node', world, r: node.r };
      return;
    }
  }
  if (kind === 'stop') {
    state.gold -= params.cost;
    if (params.upgrade) state.deck.find(card => card.id === selection).upgraded = true;
    else state.hp += params.heal;
    state.floors[world].stopServiceUsed = true;
    return;
  }
  const row = currentRow(state);
  if (params.attack) {
    const { targetId, encounter, assistDef } = params.attack;
    if (!lockedTarget(row)) row.ops.push(['attack', targetId]);
    return start(state, nodeAt(state, world, row, events), encounter, events, record, { targetId, assistDef });
  }
  if (params.event) {
    Object.assign(state, params.event.economy);
    row.ops.push(['event', verbId, selection ?? null]);
  } else if (verbId === 'buy') {
    const { offer } = params;
    state.gold -= offer.price;
    if (offer.kind === 'card') addCard(state, offer.id);
    else state.items.push(offer.id);
    row.ops.push(['buy', entityId]);
    return;
  } else if (verbId === 'deliver') {
    state.gold -= params.quote.gold;
    state.items = state.items.filter(id => id !== params.quote.itemId);
    row.ops.push(['deliver']);
    return settle(state, world, 6);
  } else if (verbId === 'rest') {
    if (params.upgrade) state.deck.find(card => card.id === selection).upgraded = true;
    else state.hp += params.heal;
    row.ops.push(['rest', selection]);
  } else if (verbId === 'draft') {
    if (selection !== null) addCard(state, selection);
    row.ops.push(['draft', selection]);
  } else row.ops.push(['pass']);
  state.scene = { kind: settled(state, world) ? 'stop' : 'map', world };
}

// Clone only the campaign ledger here; the combat engine already copies its
// working data, and the validated carry baseline is never mutated.
function fork(state) {
  return { ...state, revision: state.revision + 1, floors: structuredClone(state.floors),
    deck: structuredClone(state.deck), items: [...state.items], chaosByWorld: { ...state.chaosByWorld } };
}

export function dispatchClimb(state, command, events = CLIMB_EVENTS, record) {
  check(state.schema === WORLDS_SCHEMA && state.mode === 'climb' && state.rules === CLIMB_RULES, 'climb', 'wrong rules or schema');
  check(command?.campaignId === state.campaignId && command.revision === state.revision, 'climb', 'stale revision');
  check(state.revision < MAX_WORLD_REVISION, 'climb', 'revision exhausted');
  if (command.type === 'VERB') {
    shape(command, [...fields, 'verbId', 'entityId'], ['selection', 'confirmed'], 'climb command');
    const result = resolve(state, command.verbId, command.entityId, command.selection, events);
    check(result.allowed && !result.readOnly, 'climb', result.reasonKey ?? 'discovery is read-only');
    check(!result.requiresConfirm || command.confirmed === true, 'climb', 'confirmation required');
    const next = fork(state);
    commitVerb(next, command, result.params, events, record);
    return next;
  }
  const playing = command.type === 'PLAY_CARD';
  check((playing || command.type === 'END_TURN') && state.scene.kind === 'fight', 'climb', 'not a combat command');
  shape(command, playing ? [...fields, 'cardInstanceId'] : fields, playing ? ['targetId'] : [], 'climb command');
  const combat = playing ? playCard(state.scene.combat, command.cardInstanceId, command.targetId, record) :
    endTurn(state.scene.combat, record);
  const changes = { hp: combat.player.hp, scene: { ...state.scene, combat } };
  if (combat.phase === COMBAT_PHASES.PLAYER) return { ...state, ...changes, revision: state.revision + 1 };
  const next = Object.assign(fork(state), changes);
  finishCombat(next, events, record);
  return next;
}

export function dispatchWorldsV4(state, command, events = CLIMB_EVENTS, record) {
  if (state.mode !== 'bridge') return dispatchClimb(state, command, events, record);
  check(state.schema === WORLDS_SCHEMA && CLIMB_BRIDGE_SCENES.includes(state.v3?.scene.kind), 'climb bridge', 'invalid origin');
  const v3 = dispatchV3(state.v3, command, record);
  return CLIMB_SAFE_SCENES.includes(v3.scene.kind) ? carryClimb(v3) : { schema: WORLDS_SCHEMA, mode: 'bridge', v3 };
}

// Codec-only projection: use the same quotes and mutations without running
// an opening draw or inventing a combat command from a historical receipt.
export function replayClimbVerb(state, verbId, entityId = null, selection) {
  const result = resolve(state, verbId, entityId, selection, CLIMB_EVENTS);
  if (!result.allowed || result.readOnly) return null;
  const next = fork(state);
  commitVerb(next, { verbId, entityId, selection }, result.params, CLIMB_EVENTS, undefined, (next, node) => {
    next.scene = { kind: 'fight', world: node.world, r: node.r, entryHP: next.hp,
      combat: { player: { hp: next.hp } } };
  });
  return next;
}

export function replayClimbTerminal(state, phase, hp) {
  const next = fork(state);
  next.scene = { ...state.scene, combat: { phase, player: { hp } } };
  finishCombat(next, CLIMB_EVENTS);
  return next;
}

export function climbFightOrigin(state) {
  const row = currentRow(state);
  const node = nodeAt(state, state.scene.world, row, CLIMB_EVENTS);
  if (node.type === 'normal' || node.type === 'elite') return { node, encounter: scheduledEncounter(node) };
  const plan = attackPlan(state, row, node, lockedTarget(row), CLIMB_EVENTS);
  check(plan.allowed, 'climb fight', 'invalid attack origin');
  const { encounter, targetId, assistDef } = plan;
  return { node, encounter, options: { targetId, assistDef } };
}
