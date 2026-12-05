import { array, check, deepFreeze, id, integer, member, shape, string, unique, validateEnemyDef } from './types.js';
import { KILN_CLIMB_EVENTS } from '../worlds/climb-events-kiln.js';
import { MARSH_CLIMB_EVENTS } from '../worlds/climb-events-marsh.js';
import { CLIMB_EVENT_REFUSALS } from '../worlds/climb-event-copy.js';
import { CIPHER_STRIP, CLIMB_PACKS, CLIMB_WORLDS, DELIVERY_GOODS, LOCAL_FACTIONS, TIERS } from '../worlds/climb-rules.js';
import { climbRelic } from '../worlds/climb-relics.js';
import { HUNGOVER } from '../worlds/climb-afflictions.js';
import { STATUS_CARDS } from '../worlds/affliction-cards.js';

// Unlike JSON.stringify, this rejects executable/hidden fields, sparse arrays,
// foreign prototypes and cycles rather than silently changing their meaning.
export function assertClimbData(value, path, parents = new Set()) {
  if (value === null || ['boolean', 'string'].includes(typeof value) || Number.isFinite(value)) return;
  const list = Array.isArray(value);
  check(value && typeof value === 'object' && (list ? Object.getPrototypeOf(value) === Array.prototype :
    [Object.prototype, null].includes(Object.getPrototypeOf(value))) && !parents.has(value), path, 'expected plain acyclic data');
  parents.add(value);
  const keys = Reflect.ownKeys(value);
  if (list) check(keys.length === value.length + 1, path, 'unexpected array fields');
  for (const key of keys) {
    if (list && key === 'length') continue;
    const field = Object.getOwnPropertyDescriptor(value, key);
    check(typeof key === 'string' && field.enumerable && Object.hasOwn(field, 'value') &&
      (!list || (/^(0|[1-9]\d*)$/.test(key) && Number(key) < value.length)), path, 'unexpected data field');
    assertClimbData(field.value, path, parents);
  }
  parents.delete(value);
}

function copy(value, path) {
  shape(value, ['en', 'zh-CN'], [], path);
  string(value.en, `${path}.en`);
  string(value['zh-CN'], `${path}.zh-CN`);
}

const sides = ['order', 'chaos'];
const costs = ['gold', 'lose-hp'];
const grants = ['gold', 'heal', 'heal-roll', 'card', 'curse', 'good', 'relic', 'aid', 'pass'];
const fields = {
  gold: ['amount'], 'lose-hp': ['amount'], heal: ['amount'], 'heal-roll': ['amounts'], upgrade: [],
  card: ['cardId'], curse: ['cardId'], good: ['itemId'], exchange: ['inputTier'], pass: [],
};

function operation(effect, world, allowed, path) {
  check(effect && allowed.includes(effect.type), path, 'unknown or misplaced operation');
  const { type } = effect;
  const required = type === 'relic' ? (Object.hasOwn(effect, 'itemId') ? ['itemId'] : ['faction', 'tier', 'sameFaction']) : fields[type] ?? [];
  shape(effect, ['type', ...required], type === 'aid' ? ['side'] : type === 'startSceneCombat' ? ['targetId'] : [], path);
  if (Object.hasOwn(effect, 'amount')) integer(effect.amount, path, type === 'gold' ? -Number.MAX_SAFE_INTEGER : 1);
  if (type === 'heal-roll') {
    array(effect.amounts, path, 2, 2);
    effect.amounts.forEach(n => integer(n, path, 1));
  }
  if (type === 'exchange') check(world === 'kiln' && TIERS.includes(effect.inputTier), path, 'invalid exchange tier or world');
  if (type === 'card') check(CLIMB_PACKS[world].cards.some(card => card.id === effect.cardId), path, 'unknown local card');
  if (type === 'curse') check(effect.cardId === HUNGOVER.id, path, 'unknown curse');
  if (type === 'good') check(effect.itemId === DELIVERY_GOODS[world].id, path, 'unknown local good');
  if (type === 'relic') check(Object.hasOwn(effect, 'itemId') ? climbRelic(effect.itemId)?.world === world :
    LOCAL_FACTIONS[world].includes(effect.faction) && TIERS.includes(effect.tier) && typeof effect.sameFaction === 'boolean',
  path, 'invalid relic offer');
  if (effect.side !== undefined) member(effect.side, sides, path);
}

const reservedChoices = ['enter', 'extract', 'select-node', 'next-floor', 'draft', 'talk', 'observe', 'attack', 'pass', 'buy', 'rest', 'deliver'];

function validateEvent(event, world) {
  const path = `climb events.${world}`;
  shape(event, ['id', 'title', 'paragraphs', 'cast', 'fixtures', 'hostileEdges', 'choices', 'outcomes'], [], path);
  id(event.id, path);
  copy(event.title, path);
  array(event.paragraphs, path, 2, 2);
  event.paragraphs.forEach(paragraph => copy(paragraph, path));
  array(event.cast, path, 0, 3);
  array(event.fixtures, path, 1);
  array(event.hostileEdges, path);
  array(event.choices, path, 1);
  const outcomeKeys = Object.keys(event.outcomes ?? {});
  shape(event.outcomes, ['pass'], outcomeKeys, path);
  const references = new Set(['pass']);
  const targetIds = [];
  for (const [cast, required, optional] of [[event.cast, ['group', 'combatProfile', 'victoryOutcomeKey'], ['art', 'icon', 'aidSide', 'assistName']],
    [event.fixtures, [], ['art', 'icon']]]) {
    for (const target of cast) {
      shape(target, ['id', 'name', 'lore', ...required], optional, path);
      id(target.id, path);
      targetIds.push(target.id);
      copy(target.name, path);
      copy(target.lore, path);
      for (const key of ['art', 'icon']) if (Object.hasOwn(target, key)) string(target[key], path);
      if (!required.length) continue;
      id(target.group, path);
      const combat = validateEnemyDef(target.combatProfile, path);
      check(combat.id === target.id && combat.name === target.name.en && combat.intents.every(intent => intent.effects.every(effect =>
        effect.type !== 'summon' && (effect.type !== 'add-card' || STATUS_CARDS.some(card => card.id === effect.cardId)))), path, 'invalid profile origin');
      member(target.victoryOutcomeKey, outcomeKeys.filter(key => key !== 'pass'), path);
      references.add(target.victoryOutcomeKey);
      if (Object.hasOwn(target, 'aidSide')) {
        member(target.aidSide, sides, path);
        copy(target.assistName, path);
      } else check(!Object.hasOwn(target, 'assistName'), path, 'assist needs an aid side');
    }
  }
  unique(targetIds, path);
  const groups = new Set(event.cast.map(target => target.group));
  for (const edge of event.hostileEdges) {
    array(edge, path, 2, 2);
    const [from, to] = edge;
    const rival = event.cast.filter(person => person.group === to);
    check(from !== to && groups.has(from) && groups.has(to) && rival.length === 1 && rival[0].aidSide &&
      event.hostileEdges.filter(([group]) => group === from).length === 1, path, 'invalid hostile edge or ambiguous assist');
  }
  unique(event.choices.map(choice => choice?.id), path);
  for (const choice of event.choices) {
    shape(choice, ['id', 'target', 'label', 'refusal', 'requires', 'selection', 'cost', 'effects', 'outcomeKey'], [], path);
    id(choice.id, path);
    check(!reservedChoices.includes(choice.id), path, 'reserved choice ID');
    member(choice.target, [null, ...targetIds], path);
    copy(choice.label, path);
    copy(choice.refusal, path);
    array(choice.requires, path);
    for (const gate of choice.requires) {
      shape(gate, ['type', 'itemId'], [], path);
      member(gate.type, ['item', 'absent-item'], path);
      check(gate.itemId === CIPHER_STRIP || Object.values(DELIVERY_GOODS).some(good => good.id === gate.itemId) ||
        climbRelic(gate.itemId), path, 'unknown required item');
    }
    array(choice.cost, path);
    array(choice.effects, path, 1);
    for (const cost of choice.cost) {
      operation(cost, world, costs, path);
      check(cost.type !== 'gold' || cost.amount < 0, path, 'gold cost must be negative');
    }
    const attack = choice.effects.some(effect => effect.type === 'startSceneCombat');
    for (const effect of choice.effects) {
      operation(effect, world, [...grants, 'upgrade', 'exchange', 'startSceneCombat'], path);
      check(effect.type !== 'gold' || effect.amount > 0, path, 'gold grant must be positive');
      if (effect.type === 'aid' && !effect.side) check(event.cast.some(person => person.id === choice.target && person.aidSide), path, 'aid needs an ally');
      if (effect.type === 'startSceneCombat') check(choice.effects.length === 1 && !choice.cost.length && !choice.requires.length &&
        event.cast.some(person => person.id === choice.target && person.id === (effect.targetId ?? choice.target)), path, 'invalid attack choice');
    }
    const pickers = choice.effects.filter(effect => ['upgrade', 'exchange'].includes(effect.type));
    check(pickers.length <= 1 && choice.selection === (pickers[0]?.type === 'upgrade' ? 'upgrade' : pickers.length ? 'relic' : null), path, 'invalid picker');
    member(choice.outcomeKey, attack ? [null] : outcomeKeys.filter(key => key !== 'pass'), path);
    if (!attack) references.add(choice.outcomeKey);
  }
  for (const key of outcomeKeys) {
    id(key, path);
    check(references.has(key), path, 'unreferenced outcome');
    const outcome = event.outcomes[key];
    shape(outcome, ['text'], event.cast.some(person => person.victoryOutcomeKey === key) ? ['effects'] : [], path);
    copy(outcome.text, path);
    if (outcome.effects) {
      array(outcome.effects, path);
      for (const effect of outcome.effects) {
        operation(effect, world, grants, path);
        check((effect.type !== 'gold' || effect.amount > 0) && (effect.type !== 'aid' || effect.side), path, 'invalid victory grant');
      }
    }
  }
}

export function validateClimbEventRegistry(registry) {
  const path = 'climb events';
  assertClimbData(registry, path);
  shape(registry, CLIMB_WORLDS, [], path);
  for (const world of CLIMB_WORLDS) {
    array(registry[world], path, 4);
    registry[world].forEach(event => validateEvent(event, world));
    unique(registry[world].map(event => event.id), path);
  }
  return registry;
}

export const CLIMB_EVENTS = deepFreeze(validateClimbEventRegistry({ kiln: KILN_CLIMB_EVENTS, marsh: MARSH_CLIMB_EVENTS }));
export const climbEvent = (world, id, registry = CLIMB_EVENTS) => registry[world]?.find(event => event.id === id);
export const climbEventRefusal = (event, choiceId, reasonKey) => Object.hasOwn(CLIMB_EVENT_REFUSALS, reasonKey) ?
  CLIMB_EVENT_REFUSALS[reasonKey] : event?.choices.find(choice => choice.id === choiceId)?.refusal;
