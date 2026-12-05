import { array, check, deepFreeze, id, integer, member, shape, string, unique, validateEnemyDef } from './types.js';
import { assertClimbData } from './world-climb-events.js';
import { KILN_ERA_EVENTS } from '../worlds/era-events-kiln.js';
import { MARSH_ERA_EVENTS } from '../worlds/era-events-marsh.js';
import { eraFaction, validateEraFactionCoverage } from '../worlds/era-factions.js';
import { CLIMB_PACKS, LOCAL_FACTIONS, TIERS } from '../worlds/climb-rules.js';
import { BLUEPRINT, BOX, CLASP, RING } from '../worlds/era-items.js';

// Share the pinned plain-data guard, not the historical event schema.
export const assertEraData = (value, path = 'era data') => assertClimbData(value, path);
const path = 'era events';
const need = (ok, reason) => check(ok, path, reason);
const sides = ['order', 'chaos'];
const words = value => value.trim().split(/\s+/u).length;
function copy(value) {
  shape(value, ['en', 'zh-CN'], [], path);
  Object.values(value).forEach(text => { string(text, path); need(text.trim() === text && text.length, 'blank or padded copy'); });
}

const operations = {
  gold: [['amount']], 'lose-hp': [['amount'], ['perRemoval']], heal: [['amount']], 'max-hp': [['amount']],
  'full-heal': [[]], 'heal-roll': [['outcomes']], upgrade: [[], ['count', 'random']], remove: [[], ['filter', 'min', 'max']],
  card: [['cardId']], curse: [['cardId']], 'card-offer': [['tier', 'pool', 'choose', 'upgraded']],
  relic: [['faction', 'tier', 'sameFaction']], give: [['faction', 'tiers']], salvage: [['faction', 'tiers']],
  exchange: [['faction', 'tiers', 'outputFaction'], ['outputTier', 'count']], linked: [['itemId']],
  charity: [[]], aid: [[], ['side']], pass: [[]],
};
const reserved = ['enter', 'travel', 'extract', 'select-node', 'next-floor', 'skip-travel', 'address', 'draft', 'talk', 'observe',
  'attack', 'duel', 'pass', 'buy', 'rest', 'deliver', 'freight', 'heal'];
const isBool = value => typeof value === 'boolean';
function operation(effect, world, allowed) {
  need(effect && Object.hasOwn(operations, effect.type) && (!allowed || allowed.includes(effect.type)), 'unknown or misplaced operation');
  const { type } = effect;
  const [required, optional = []] = operations[type];
  shape(effect, ['type', ...required], optional, path);
  for (const key of ['count', 'min', 'max']) if (Object.hasOwn(effect, key)) integer(effect[key], path, 1, 2);
  for (const key of ['random', 'perRemoval', 'sameFaction', 'choose', 'upgraded']) if (Object.hasOwn(effect, key)) need(isBool(effect[key]), 'invalid operation flag');
  for (const key of ['faction', 'outputFaction']) if (Object.hasOwn(effect, key)) member(effect[key], [null, ...LOCAL_FACTIONS[world]], path);
  if (Object.hasOwn(effect, 'amount')) integer(effect.amount, path, type === 'gold' ? -Number.MAX_SAFE_INTEGER : 1);
  if (effect.tiers) { array(effect.tiers, path, 1, 3); unique(effect.tiers, path); effect.tiers.forEach(tier => member(tier, TIERS, path)); }
  if (Object.hasOwn(effect, 'tier')) member(effect.tier, TIERS, path);
  if (Object.hasOwn(effect, 'outputTier')) member(effect.outputTier, ['next', ...TIERS], path);
  if (Object.hasOwn(effect, 'filter')) member(effect.filter, ['ordinary', 'upgraded', 'starter-or-curse'], path);
  if (type === 'card') need(CLIMB_PACKS[world].cards.some(card => card.id === effect.cardId), 'unknown local card');
  if (type === 'curse') need(effect.cardId === 'hungover', 'unknown event curse');
  if (type === 'card-offer') member(effect.pool, ['local', 'class'], path);
  if (type === 'linked') member(effect.itemId, [BOX, CLASP, RING, BLUEPRINT, 'decode', 'memorial'], path);
  if (type === 'aid' && Object.hasOwn(effect, 'side')) member(effect.side, sides, path);
  if (type === 'heal-roll') {
    array(effect.outcomes, path, 2, 2);
    for (const face of effect.outcomes) {
      shape(face, ['heal'], ['cardId'], path);
      integer(face.heal, path, 1);
      if (Object.hasOwn(face, 'cardId')) operation({ type: 'card', cardId: face.cardId }, world);
    }
  }
}

function validateEvent(event, world, peaceful) {
  shape(event, ['id', 'title', 'intro', 'cast', 'fixtures', 'choices', 'outcomes', 'hostileEdges'], ['summons'], path);
  id(event.id, path);
  copy(event.title);
  copy(event.intro);
  const { en, 'zh-CN': zh } = event.intro;
  const englishSentences = en.match(/[.!?](?=\s|$)/gu)?.length ?? 0;
  const chineseSentences = zh.match(/[。！？]/gu)?.length ?? 0;
  need(words(en) <= 36 && [...zh].length <= 65 && !/[\r\n\u2028\u2029]/u.test(en + zh) &&
    [2, 3].includes(englishSentences) && [2, 3].includes(chineseSentences), 'intro must be one concise paragraph');
  array(event.cast, path, 0, 3);
  array(event.fixtures, path, 1);
  array(event.choices, path, 1);
  array(event.hostileEdges, path);
  const enemies = [];
  const references = new Set(['pass']);
  const victoryKeys = new Set();
  const targetIds = [];
  for (const [targets, people] of [[event.cast, true], [event.fixtures, false]]) for (const target of targets) {
    shape(target, ['id', 'name', 'lore', ...(people ? ['group'] : [])], ['art', 'icon', 'hostilityLore',
      ...(people ? ['combatProfile', 'victoryOutcomeKey', 'aidSide', 'assistName'] : ['group'])], path);
    id(target.id, path);
    targetIds.push(target.id);
    copy(target.name);
    copy(target.lore);
    if (Object.hasOwn(target, 'hostilityLore')) { id(target.group, path); copy(target.hostilityLore); }
    if (!people) continue;
    id(target.group, path);
    need(eraFaction(target.id), 'unknown cast faction');
    if (peaceful) {
      need(!['combatProfile', 'victoryOutcomeKey', 'aidSide', 'assistName'].some(key => Object.hasOwn(target, key)), 'peaceful cast cannot be attacked');
      continue;
    }
    const profile = validateEnemyDef(target.combatProfile, path);
    need(profile.id === target.id && profile.name === target.name.en, 'profile does not match cast');
    enemies.push(profile);
    id(target.victoryOutcomeKey, path);
    victoryKeys.add(target.victoryOutcomeKey);
    references.add(target.victoryOutcomeKey);
    if (Object.hasOwn(target, 'aidSide')) { member(target.aidSide, sides, path); copy(target.assistName); }
    else need(!Object.hasOwn(target, 'assistName'), 'assist needs an aid side');
  }
  unique(targetIds, path);
  const summons = event.summons ?? [];
  array(summons, path, 0, peaceful ? 0 : Infinity);
  summons.forEach(profile => validateEnemyDef(profile, path));
  unique(summons.map(profile => profile.id), path);
  validateEraFactionCoverage([{ enemies, summons }]);
  const sourceGroups = new Set();
  for (const edge of event.hostileEdges) {
    array(edge, path, 2, 2);
    const [from, to] = edge;
    const rivals = event.cast.filter(person => person.group === to && person.aidSide);
    need(!peaceful && from !== to && event.cast.some(person => person.group === from) && rivals.length === 1 && !sourceGroups.has(from), 'ambiguous hostile edge');
    sourceGroups.add(from);
  }
  unique(event.choices.map(choice => choice.id), path);
  for (const choice of event.choices) {
    shape(choice, ['id', 'target', 'label', 'refusal', 'cost', 'effects', 'outcomeKey'], [], path);
    id(choice.id, path);
    need(!reserved.includes(choice.id), 'reserved verb');
    member(choice.target, [null, ...targetIds], path);
    copy(choice.label);
    copy(choice.refusal);
    array(choice.cost, path);
    choice.cost.forEach(effect => {
      operation(effect, world, ['gold', 'lose-hp']);
      need(effect.type !== 'gold' || effect.amount < 0, 'gold cost must be negative');
    });
    array(choice.effects, path, 1);
    for (const effect of choice.effects) {
      operation(effect, world);
      need(effect.type !== 'lose-hp' && (effect.type !== 'gold' || effect.amount > 0), 'expected typed grant');
      if (effect.type === 'aid') need(!peaceful && (effect.side || event.cast.some(person => person.id === choice.target && person.aidSide)), 'aid needs an ally');
    }
    need(!peaceful || choice.effects.some(effect => effect.type !== 'pass'), 'district choices must be services');
    need(choice.outcomeKey === choice.id && !references.has(choice.outcomeKey), 'missing or conflicting outcome');
    references.add(choice.outcomeKey);
  }
  shape(event.outcomes, [...references], [], path);
  for (const [key, outcome] of Object.entries(event.outcomes)) {
    shape(outcome, ['text'], victoryKeys.has(key) ? ['effects'] : [], path);
    copy(outcome.text);
    // Require authored scene copy, not a generic toast in either language.
    need(words(outcome.text.en) >= 5 && [...outcome.text['zh-CN']].length >= 8 &&
      !/^(?:reward gained|victory|success|done)\b/i.test(outcome.text.en) && !/^(?:获得奖励|胜利|成功)[。！!]?$/u.test(outcome.text['zh-CN']), 'outcome must describe a room change');
    if (outcome.effects) {
      array(outcome.effects, path);
      outcome.effects.forEach(effect => operation(effect, world, ['card', 'relic', 'aid']));
    }
  }
}

export function validateEraEventRegistry(registry) {
  assertEraData(registry, path);
  shape(registry, ['kiln', 'marsh'], [], path);
  shape(registry.kiln, ['0', '1', '2', '3', '4', '5'], [], path);
  for (const [world, star, events] of [...Object.entries(registry.kiln).map(([star, events]) => ['kiln', Number(star), events]),
    ['marsh', 3, registry.marsh]]) {
    array(events, path, 4, 4);
    events.forEach(event => validateEvent(event, world, star === 0));
    unique(events.map(event => event.id), path);
  }
  return deepFreeze(registry);
}

export const ERA_EVENTS = validateEraEventRegistry({ kiln: KILN_ERA_EVENTS, marsh: MARSH_ERA_EVENTS });
