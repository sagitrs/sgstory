import { createDefaultWorldRegistry, createWorldRegistry, DEFAULT_HERO_ID, getClassCards, getHeroClass,
  getWorldPack, listUnlockedHeroClasses, STATUS_CARDS, CURSE_CARDS } from '../worlds/index.js';
import { createRng, restoreRng } from './rng.js';
import { endTurn, playCard, startCombat } from './combat.js';
import { generateTopology, getReachableNodeIds } from './topology.js';
import { ACTION_TYPES, check, COMBAT_PHASES, member, shape } from './types.js';

export const SCHEMA_VERSION = '0.1.0';
const BASE_FLOOR = 20;
const LAST_FLOOR = 23;
const REWARD_WEIGHTS = {
  combat: { common: 60, uncommon: 33, rare: 7 },
  elite: { common: 45, uncommon: 40, rare: 15 },
  boss: { common: 0, uncommon: 0, rare: 1 },
};
export const SHOP_CARD_PRICES = Object.freeze({
  common: Object.freeze([45, 55]), uncommon: Object.freeze([70, 85]), rare: Object.freeze([135, 155]),
});

function requireHero(heroId) {
  const hero = getHeroClass(heroId);
  check(hero, 'heroId', 'unregistered hero class');
  return hero;
}

export function getRunCardDefinitions(registry, heroId = DEFAULT_HERO_ID) {
  const { starterCards, classCards } = requireHero(heroId);
  return [
    ...starterCards, ...classCards, ...STATUS_CARDS, ...CURSE_CARDS,
    ...registry.flatMap(pack => [...(pack.pools?.cards ?? []), ...(pack.pools?.extraCards ?? [])]),
  ];
}
const currentPack = state => getWorldPack(state.registry, state.floor);
const currentNode = state => state.graph.nodes.find(node => node.id === state.currentNodeId);
const cardDef = (state, cardId) => getRunCardDefinitions(state.registry, state.heroId).find(card => card.id === cardId);
const smithable = state => state.deck.filter(card => !card.upgraded && cardDef(state, card.cardId).upgrade);
export const getRemovalPrice = state => 75 + 25 * state.removals;

export function createRun({ seed = 0, registry = createDefaultWorldRegistry(), heroId = DEFAULT_HERO_ID } = {}) {
  return freshRun(seed, createWorldRegistry(registry), heroId);
}

function freshRun(seed, registry, heroId, lastReceipt = null) {
  const rng = createRng(seed);
  const base = getWorldPack(registry, BASE_FLOOR);
  check(base, 'createRun', 'Floor 20 is not registered');
  const { maxHp, gold, maxEnergy, drawPerTurn, maxHandSize, starterDeck } = requireHero(heroId);
  const graph = generateTopology(base, rng);
  return {
    schemaVersion: SCHEMA_VERSION, heroId, seed: Object.is(seed, -0) ? 0 : seed, registry, rng: rng.serialize(),
    phase: 'base', floor: BASE_FLOOR, graph, currentNodeId: null, visitedNodeIds: [], path: [],
    player: { hp: maxHp, maxHp, gold, maxEnergy, drawPerTurn, maxHandSize },
    deck: structuredClone(starterDeck), nextCardId: starterDeck.length + 1,
    relics: [], blessings: [], removals: 0, clearedFloors: [], battlesWon: 0,
    combat: null, scene: null, lastReceipt,
  };
}

function recordCard(record, operation, identity, { id, cardId, upgraded }, afterUpgraded) {
  record?.({ operation, identity, cardInstanceId: id, cardId, upgraded, ...(afterUpgraded !== undefined && { afterUpgraded }) });
}

function upgradeCard(card, record, identity) {
  const before = card.upgraded;
  card.upgraded = true;
  if (record) recordCard(record, 'upgrade', identity, { ...card, upgraded: before }, card.upgraded);
}

function removeCard(state, index, record, identity) {
  const [card] = state.deck.splice(index, 1);
  recordCard(record, 'remove', identity, card);
}

function addCard(state, cardId, record) {
  const def = cardDef(state, cardId);
  check(def && def.type !== 'status', state.phase, 'only permanent cards can enter the deck');
  const card = { id: `card-${state.nextCardId++}`, cardId, upgraded: false };
  state.deck.push(card);
  recordCard(record, 'card', 'chosen', card);
}

function heal(state, amount, record, operation = 'heal') {
  const before = state.player.hp;
  state.player.hp = Math.min(state.player.maxHp, state.player.hp + amount);
  record?.({ operation, before, after: state.player.hp });
}

function changeGold(state, amount, record) {
  const before = state.player.gold;
  state.player.gold += amount;
  record?.({ operation: 'gold', before, after: state.player.gold });
}

function spend(state, amount, record) {
  check(state.player.gold >= amount, state.phase, `not enough gold (requires ${amount})`);
  changeGold(state, -amount, record);
}

function finishNode(state) {
  state.scene = null;
  state.phase = 'map';
}

function gainRelic(state, id, record, identity) {
  state.relics.push(id);
  record?.({ operation: 'relic', identity, modifierId: id, scope: 'run', modifierFloor: state.floor,
    count: state.relics.filter(relic => relic === id).length });
}

function takeRelic(state, rng, record) {
  const pool = currentPack(state).pools.relics;
  const unowned = pool.filter(relic => !state.relics.includes(relic.id));
  // Prefer unowned relics, but always honor a guaranteed drop on small floors.
  const { id } = rng.pick(unowned.length ? unowned : pool);
  gainRelic(state, id, record, 'random');
  return id;
}

function enterFloor(state, floor, rng, receipt) {
  const pack = getWorldPack(state.registry, floor);
  check(pack?.topology.type === 'diamond-dag', 'enterFloor', `Floor ${floor} has no registered dungeon pack`);
  state.floor = floor;
  state.graph = generateTopology(pack, rng);
  state.currentNodeId = null;
  state.visitedNodeIds = [];
  enterNode(state, state.graph.nodes.find(node => node.row === 0), rng, receipt);
}

function enterNode(state, node, rng, receipt) {
  state.currentNodeId = node.id;
  state.visitedNodeIds.push(node.id);
  state.path.push({ floor: state.floor, nodeId: node.id, type: node.type, ...(node.contentId && { contentId: node.contentId }) });
  const pack = currentPack(state);
  if (receipt) receipt.source = sceneSource(state, node);
  switch (node.type) {
    case 'portal':
      enterFloor(state, node.toFloor, rng, receipt);
      break;
    case 'blessing':
      state.phase = 'blessing';
      state.scene = { type: 'blessing', optionIds: rng.shuffle(pack.pools.blessings.map(def => def.id)).slice(0, 3) };
      break;
    case 'combat': case 'elite': case 'boss': {
      const pool = pack.pools.enemies[node.type === 'combat' ? 'normal' : node.type];
      const encounter = pool.find(item => item.id === node.contentId);
      const { hp, maxHp, maxEnergy, drawPerTurn, maxHandSize } = state.player;
      const modifiers = getActiveModifiers(state);
      state.phase = 'combat';
      state.combat = startCombat({
        player: { hp, maxHp, maxEnergy, drawPerTurn, maxHandSize }, deck: state.deck,
        cards: getRunCardDefinitions(state.registry, state.heroId), encounter, modifiers, rng: rng.serialize(),
      }, receipt?.record);
      return resolveCombat(state, receipt?.record);
    }
    case 'shop':
      state.phase = 'shop';
      state.scene = makeShop(state, rng);
      break;
    case 'rest':
      state.phase = 'rest';
      state.scene = { type: 'rest', mode: 'browse' };
      break;
    case 'event': case 'treasure':
      state.phase = node.type;
      state.scene = { type: node.type };
      break;
    default:
      throw new TypeError(`Unsupported node type: ${node.type}`);
  }
  return rng;
}

export function getActiveModifiers(state) {
  const allRelics = state.registry.flatMap(pack => pack.pools?.relics ?? []);
  return [
    ...state.relics.map(id => allRelics.find(def => def.id === id)),
    ...state.blessings.flatMap(({ floor, id }) => {
      const def = getWorldPack(state.registry, floor).pools.blessings.find(item => item.id === id);
      return def.scope === 'run' || floor === state.floor ? [def] : [];
    }),
  ];
}

function makeShop(state, rng) {
  const { cards, relics } = currentPack(state).pools;
  const unowned = relics.filter(def => !state.relics.includes(def.id));
  const owned = relics.filter(def => state.relics.includes(def.id));
  return {
    type: 'shop', mode: 'browse', removed: false,
    cards: [...rng.shuffle(getClassCards(state.heroId)).slice(0, 3), ...rng.shuffle(cards).slice(0, 3)].map(def => ({
      id: def.id, price: rng.nextInt(...SHOP_CARD_PRICES[def.rarity]), purchased: false,
    })),
    relics: [...rng.shuffle(unowned), ...rng.shuffle(owned)].slice(0, 2).map(def => ({
      id: def.id, price: rng.nextInt(120, 160), purchased: false,
    })),
  };
}

function cardReward(state, rng, source) {
  const classCards = getClassCards(state.heroId);
  const worldCards = currentPack(state).pools.cards;
  const weights = REWARD_WEIGHTS[source];
  function pick(pool, except) {
    const available = pool.filter(card => card.id !== except);
    const rarities = Object.keys(weights).filter(rarity => weights[rarity] > 0 && available.some(def => def.rarity === rarity));
    const rarity = rng.pickWeighted(rarities.map(item => ({ item, weight: weights[item] })));
    return rng.pick(available.filter(card => card.rarity === rarity)).id;
  }

  const classId = pick(classCards);
  const worldId = pick(worldCards);
  // Three slots cannot split evenly: reserve one of each, then flip a fair coin.
  const thirdId = rng.nextInt(0, 1) === 0 ? pick(classCards, classId) : pick(worldCards, worldId);
  return [classId, worldId, thirdId];
}

function resolveCombat(state, record) {
  const combat = state.combat;
  state.player.hp = combat.player.hp;
  const rng = restoreRng(combat.rng);
  if (combat.phase === COMBAT_PHASES.PLAYER) return rng;
  state.combat = null;
  if (combat.phase === COMBAT_PHASES.DEFEAT) {
    state.phase = 'defeat';
    return rng;
  }
  const source = currentNode(state).type;
  const gold = source === 'boss' ? rng.nextInt(60, 80) :
    source === 'elite' ? rng.nextInt(28, 36) : rng.nextInt(12, 20);
  changeGold(state, gold, record);
  state.battlesWon++;
  if (source === 'boss') state.clearedFloors.push(state.floor);
  const relicId = source !== 'combat' ? takeRelic(state, rng, record) : null;
  state.phase = 'reward';
  state.scene = { type: 'reward', source, gold, relicId, cardIds: cardReward(state, rng, source) };
  return rng;
}

function finishReward(state, rng, record) {
  if (state.scene.source !== 'boss') return finishNode(state);
  state.scene = null;
  const next = getWorldPack(state.registry, state.floor + 1);
  if (state.floor >= LAST_FLOOR || !next) {
    state.phase = 'victory';
  } else {
    heal(state, Math.floor((state.player.maxHp - state.player.hp) / 2), record, 'floor-recovery');
    const floor = state.floor;
    enterFloor(state, next.floor, rng);
    if (record) {
      for (const { id, floor: chosenFloor } of state.blessings) {
        if (chosenFloor !== floor) continue;
        const def = getWorldPack(state.registry, floor).pools.blessings.find(blessing => blessing.id === id);
        if (def.scope === 'floor') record({ operation: 'blessing-expired', modifierId: id, modifierFloor: floor, scope: 'floor' });
      }
    }
  }
}

function applySceneEffects(state, rng, effects, record) {
  for (const effect of effects) {
    switch (effect.type) {
      case 'gold':
        if (effect.amount < 0) spend(state, -effect.amount, record);
        else changeGold(state, effect.amount, record);
        break;
      case 'heal': heal(state, effect.amount, record); break;
      case 'lose-hp': {
        const before = state.player.hp;
        state.player.hp = Math.max(0, state.player.hp - effect.amount);
        record?.({ operation: 'lose-hp', before, after: state.player.hp });
        if (state.player.hp === 0) {
          state.phase = 'defeat';
          state.scene = null;
          return;
        }
        break;
      }
      case 'relic': takeRelic(state, rng, record); break;
      case 'upgrade': {
        const choices = smithable(state);
        check(choices.length, state.phase, 'no upgradeable cards');
        upgradeCard(rng.pick(choices), record, 'random');
        break;
      }
      case 'remove':
        check(state.deck.length > 1, state.phase, 'cannot remove the last card');
        removeCard(state, rng.nextInt(0, state.deck.length - 1), record, 'random');
        break;
      case 'card': addCard(state, effect.cardId, record); break;
      default: throw new TypeError(`Unsupported scene effect: ${effect.type}`);
    }
  }
  finishNode(state);
}

const eventDefinition = state => currentPack(state).pools.events.find(event => event.id === currentNode(state).contentId);

// Stable synthetic IDs and targets for the UI. Commands are translated in the
// engine, so a dropped action card and its explicit command share validation.
export function getActionCards(state) {
  const make = (id, name, targets, command, info = {}) => ({ id, name, legalTargets: targets, ...info, command });
  const one = (id, name, target, type, fields) => make(id, name, [target], { type, ...fields });
  const travel = (id, name) => make(id, name, getReachableNodeIds(state.graph, state.currentNodeId, state.visitedNodeIds),
    { type: 'SELECT_NODE' });
  switch (state.phase) {
    case 'base': return listUnlockedHeroClasses().map(hero => make(`embark-${hero.id}`, `${hero.name} · Embark`,
      getReachableNodeIds(state.graph, state.currentNodeId, state.visitedNodeIds), { type: 'EMBARK', heroId: hero.id }));
    case 'map': return [travel('advance', 'Advance')];
    case 'blessing':
      return state.scene.optionIds.map(id => {
        const { name, description } = currentPack(state).pools.blessings.find(def => def.id === id);
        return make(id, name, ['altar'], { type: 'CHOOSE_BLESSING', blessingId: id }, { description });
      });
    case 'reward':
      if (state.scene.cardIds.length === 0) return [one('skip-reward', 'Continue', 'reward', 'SKIP_REWARD')];
      return [
        ...state.scene.cardIds.map(id => one(`reward-${id}`, cardDef(state, id).name, 'reward', 'TAKE_REWARD', { cardId: id })),
        one('skip-reward', 'Skip', 'reward', 'SKIP_REWARD'),
      ];
    case 'event':
      return eventDefinition(state).choices.map(({ id, name, description }) =>
        make(id, name, ['event'], { type: 'CHOOSE_EVENT', choiceId: id }, { description }));
    case 'rest':
      if (state.scene.mode === 'smith') return [
        ...smithable(state).map(card => one(card.id, cardDef(state, card.cardId).name, 'campfire', 'SMITH', { cardInstanceId: card.id })),
        one('cancel', 'Cancel', 'campfire', 'CANCEL_SELECTION'),
      ];
      return [
        one('rest', 'Rest', 'campfire', 'REST'),
        ...(smithable(state).length ? [one('smith', 'Smith', 'campfire', 'SMITH')] : []),
      ];
    case 'treasure': return [one('open', 'Open', 'chest', 'OPEN_TREASURE')];
    case 'shop': {
      const price = getRemovalPrice(state);
      const leave = one('leave-shop', 'Leave', 'merchant', 'LEAVE_SHOP');
      if (state.scene.mode === 'remove') return [
        ...state.deck.map(card => make(card.id, cardDef(state, card.cardId).name, ['pedestal'],
          { type: 'REMOVE_CARD', cardInstanceId: card.id }, { price })),
        one('cancel', 'Cancel', 'pedestal', 'CANCEL_SELECTION'), leave,
      ];
      const relics = currentPack(state).pools.relics;
      return [
        ...state.scene.cards.filter(offer => !offer.purchased).map(offer =>
          make(`buy-${offer.id}`, cardDef(state, offer.id).name, ['merchant'],
            { type: 'BUY_CARD', cardId: offer.id }, { price: offer.price })),
        ...state.scene.relics.filter(offer => !offer.purchased).map(offer =>
          make(`relic-${offer.id}`, relics.find(def => def.id === offer.id).name, ['merchant'],
            { type: 'BUY_RELIC', relicId: offer.id }, { price: offer.price })),
        ...(!state.scene.removed && state.deck.length > 1 ? [make('remove', 'Remove Card', ['pedestal'],
          { type: 'REMOVE_CARD' }, { price })] : []), leave,
      ];
    }
    case 'victory': case 'defeat': return [one('return-to-base', 'Return to Floor 20', 'base', 'RETURN_TO_BASE')];
    default: return [];
  }
}

const ACTION_FIELDS = {
  PLAY_CARD: [['cardInstanceId'], ['targetId']], EMBARK: [['heroId', 'nodeId'], []], SELECT_NODE: [['nodeId'], []], END_TURN: [[], []],
  CHOOSE_BLESSING: [['blessingId'], []], TAKE_REWARD: [['cardId'], []], SKIP_REWARD: [[], []],
  CHOOSE_EVENT: [['choiceId'], []], REST: [[], []], SMITH: [[], ['cardInstanceId']], OPEN_TREASURE: [[], []],
  BUY_CARD: [['cardId'], []], BUY_RELIC: [['relicId'], []], REMOVE_CARD: [[], ['cardInstanceId']],
  LEAVE_SHOP: [[], []], CANCEL_SELECTION: [[], []], RETURN_TO_BASE: [[], ['seed']],
};

function validateAction(action) {
  member(action?.type, Object.values(ACTION_TYPES), 'action.type');
  const [required, optional] = ACTION_FIELDS[action.type];
  shape(action, ['type', ...required], optional, 'action');
  for (const key of [...required, ...optional]) {
    if (key === 'seed' || !Object.hasOwn(action, key) || (key === 'targetId' && action[key] === null)) continue;
    check(typeof action[key] === 'string' && action[key].length > 0, `action.${key}`, 'expected a nonempty ID');
  }
}

function requirePhase(state, action, ...phases) {
  check(phases.includes(state.phase), action.type, `not legal in phase ${state.phase}`);
}

const sceneSource = (state, node = currentNode(state)) => ({
  floor: state.floor, nodeId: node?.id ?? null, ...(node?.contentId && { contentId: node.contentId }),
});

export function dispatch(state, action) {
  return transition(state, action);
}

export function dispatchWithOutcome(state, action) {
  const facts = [];
  const receipt = { record: fact => facts.push(fact) };
  const next = transition(state, action, receipt);
  return { state: next, outcome: { action: receipt.action, source: receipt.source,
    destination: { floor: next.floor, nodeId: next.currentNodeId, phase: next.phase }, facts } };
}

function transition(state, action, receipt) {
  validateAction(action);
  if (action.type === 'PLAY_CARD' && state.phase !== 'combat') {
    const card = getActionCards(state).find(card => card.id === action.cardInstanceId);
    check(card, 'PLAY_CARD', `no such action card in ${state.phase}: ${action.cardInstanceId}`);
    check(card.legalTargets.includes(action.targetId), 'PLAY_CARD', `illegal target: ${action.targetId}`);
    action = ['EMBARK', 'SELECT_NODE'].includes(card.command.type) ?
      { ...card.command, nodeId: action.targetId } : card.command;
  }
  const record = receipt?.record;
  if (receipt) {
    // Seeds belong to the run snapshot, not to the resolution receipt.
    const { seed, ...semanticAction } = action;
    receipt.action = semanticAction;
    receipt.source = sceneSource(state);
  }
  if (action.type === 'RETURN_TO_BASE') {
    requirePhase(state, action, 'victory', 'defeat');
    return freshRun(Object.hasOwn(action, 'seed') ? action.seed : state.seed, state.registry, state.heroId, createRunReceipt(state));
  }

  if (action.type === 'EMBARK') {
    requirePhase(state, action, 'base');
    check(listUnlockedHeroClasses().some(hero => hero.id === action.heroId), action.type, 'hero class is not available');
  }
  const next = action.type === 'EMBARK' ? freshRun(state.seed, state.registry, action.heroId, state.lastReceipt) :
    structuredClone({ ...state, registry: null, combat: null });
  next.registry = state.registry;
  let rng = restoreRng(next.rng);
  switch (action.type) {
    case 'EMBARK': case 'SELECT_NODE': {
      if (action.type === 'SELECT_NODE') requirePhase(next, action, 'map');
      const ids = getReachableNodeIds(next.graph, next.currentNodeId, next.visitedNodeIds);
      check(ids.includes(action.nodeId), action.type, `node is not reachable: ${action.nodeId}`);
      rng = enterNode(next, next.graph.nodes.find(node => node.id === action.nodeId), rng, receipt);
      break;
    }
    case 'PLAY_CARD': case 'END_TURN':
      requirePhase(next, action, 'combat');
      next.combat = action.type === 'PLAY_CARD' ? playCard(state.combat, action.cardInstanceId, action.targetId, record) :
        endTurn(state.combat, record);
      rng = resolveCombat(next, record);
      break;
    case 'CHOOSE_BLESSING': {
      requirePhase(next, action, 'blessing');
      check(next.scene.optionIds.includes(action.blessingId), action.type, 'not an offered blessing');
      const blessing = currentPack(next).pools.blessings.find(def => def.id === action.blessingId);
      next.blessings.push({ id: blessing.id, floor: next.floor });
      record?.({ operation: 'blessing', modifierId: blessing.id, modifierFloor: next.floor, scope: blessing.scope });
      applySceneEffects(next, rng, blessing.effects ?? [], record);
      break;
    }
    case 'TAKE_REWARD': case 'SKIP_REWARD':
      requirePhase(next, action, 'reward');
      if (action.type === 'TAKE_REWARD') {
        check(next.scene.cardIds.includes(action.cardId), action.type, 'not an offered reward');
        addCard(next, action.cardId, record);
      }
      finishReward(next, rng, record);
      break;
    case 'CHOOSE_EVENT': {
      requirePhase(next, action, 'event');
      const choice = eventDefinition(next).choices.find(choice => choice.id === action.choiceId);
      check(choice, action.type, 'unknown event choice');
      applySceneEffects(next, rng, choice.effects, record);
      break;
    }
    case 'REST':
      requirePhase(next, action, 'rest');
      heal(next, Math.floor(next.player.maxHp * 0.30), record);
      finishNode(next);
      break;
    case 'SMITH': {
      requirePhase(next, action, 'rest');
      const choices = smithable(next);
      check(choices.length, action.type, 'no upgradeable cards');
      if (action.cardInstanceId === undefined) next.scene.mode = 'smith';
      else {
        const card = choices.find(card => card.id === action.cardInstanceId);
        check(card, action.type, 'card is not eligible for an upgrade');
        upgradeCard(card, record, 'chosen');
        finishNode(next);
      }
      break;
    }
    case 'OPEN_TREASURE': {
      requirePhase(next, action, 'treasure');
      const gold = rng.nextInt(25, 40);
      changeGold(next, gold, record);
      const relicId = takeRelic(next, rng, record);
      next.phase = 'reward';
      next.scene = { type: 'reward', source: 'treasure', gold, relicId, cardIds: [] };
      break;
    }
    case 'BUY_CARD': case 'BUY_RELIC': {
      requirePhase(next, action, 'shop');
      check(next.scene.mode === 'browse', action.type, 'finish or cancel removal first');
      const isCard = action.type === 'BUY_CARD';
      const id = isCard ? action.cardId : action.relicId;
      const offer = (isCard ? next.scene.cards : next.scene.relics).find(offer => offer.id === id);
      check(offer && !offer.purchased, action.type, 'offer is not available');
      spend(next, offer.price, record);
      if (isCard) addCard(next, id, record);
      else gainRelic(next, id, record, 'chosen');
      offer.purchased = true;
      break;
    }
    case 'REMOVE_CARD': {
      requirePhase(next, action, 'shop');
      check(!next.scene.removed, action.type, 'removal service has been used in this shop');
      check(next.deck.length > 1, action.type, 'cannot remove the last card');
      if (action.cardInstanceId === undefined) {
        check(next.player.gold >= getRemovalPrice(next), action.type, 'not enough gold for removal');
        next.scene.mode = 'remove';
      } else {
        const index = next.deck.findIndex(card => card.id === action.cardInstanceId);
        check(index >= 0, action.type, 'card is not in the deck');
        spend(next, getRemovalPrice(next), record);
        removeCard(next, index, record, 'chosen');
        next.removals++;
        next.scene.removed = true;
        next.scene.mode = 'browse';
      }
      break;
    }
    case 'CANCEL_SELECTION':
      requirePhase(next, action, 'rest', 'shop');
      check(next.scene.mode !== 'browse', action.type, 'no selection to cancel');
      next.scene.mode = 'browse';
      break;
    case 'LEAVE_SHOP':
      requirePhase(next, action, 'shop');
      finishNode(next);
      break;
  }
  next.rng = rng.serialize();
  return next;
}

export function createRunReceipt(state) {
  if (!['victory', 'defeat'].includes(state.phase)) {
    check(state.lastReceipt, 'createRunReceipt', 'run has not ended');
    return structuredClone(state.lastReceipt);
  }
  const { seed, heroId, floor, player, deck, relics, blessings, path, clearedFloors, battlesWon, removals } = state;
  return structuredClone({
    schemaVersion: SCHEMA_VERSION, heroId, seed, outcome: state.phase, floor, hp: player.hp, maxHp: player.maxHp,
    gold: player.gold, deck, relics, blessings, path, clearedFloors, battlesWon, removals,
  });
}
