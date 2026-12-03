import { STATUS_CARDS, CURSE_CARDS } from '../worlds/affliction-cards.js';

const enumeration = (...values) => Object.freeze(Object.fromEntries(
  values.map(value => [value.toUpperCase().replaceAll('-', '_'), value]),
));

export const CARD_TYPES = enumeration('attack', 'skill', 'power', 'status', 'curse');
export const TARGET_MODES = enumeration('single-enemy', 'all-enemies', 'self', 'none');
export const RARITIES = enumeration('starter', 'common', 'uncommon', 'rare', 'special');
export const isAffliction = card => card.type === 'status' || card.type === 'curse';
export const isAltarCard = card => card.rarity === 'special' && !isAffliction(card);
export const NODE_TYPES = enumeration('portal', 'blessing', 'combat', 'elite', 'event', 'rest', 'treasure', 'shop', 'boss');
export const INTENT_TYPES = enumeration('attack', 'block', 'buff', 'debuff', 'summon', 'mixed', 'wait');
export const STATUS_IDS = enumeration('vulnerable', 'weak', 'frail', 'strength', 'dexterity', 'poison', 'metallicize', 'thorns', 'ritual');
export const TIMED_DEBUFFS = Object.freeze(['vulnerable', 'weak', 'frail']);
export const CARD_FLAGS = Object.freeze(Object.fromEntries(
  ['exhaust', 'innate', 'retain', 'ethereal', 'upgraded'].map(flag => [flag.toUpperCase(), flag]),
));
export const PHASES = enumeration('base', 'blessing', 'map', 'combat', 'reward', 'event', 'rest', 'treasure', 'shop', 'victory', 'defeat');
export const COMBAT_PHASES = enumeration('player', 'victory', 'defeat');
export const ACTION_TYPES = Object.freeze(Object.fromEntries([
  'PLAY_CARD', 'EMBARK', 'SELECT_NODE', 'END_TURN', 'CHOOSE_BLESSING', 'TAKE_REWARD', 'SKIP_REWARD',
  'CHOOSE_EVENT', 'REST', 'SMITH', 'OPEN_TREASURE', 'BUY_CARD', 'BUY_RELIC', 'REMOVE_CARD',
  'LEAVE_SHOP', 'CANCEL_SELECTION', 'RETURN_TO_BASE',
].map(type => [type, type])));

export const DIAMOND_ROWS = Object.freeze([
  ['blessing'], ['combat', 'combat'], ['combat', 'event', 'combat'],
  ['elite', 'shop', 'treasure'], ['event', 'combat'], ['rest', 'rest'], ['boss'],
].map(Object.freeze));

export function check(ok, path, expected) {
  if (!ok) throw new TypeError(`${path}: ${expected}`);
}

export function shape(value, required, optional, path) {
  check(value && [Object.prototype, null].includes(Object.getPrototypeOf(value)), path, 'expected an object');
  for (const key of required) check(Object.hasOwn(value, key), `${path}.${key}`, 'required field missing');
  for (const key of Reflect.ownKeys(value)) {
    check(required.includes(key) || optional.includes(key), path, `unknown field ${String(key)}`);
  }
}

export function array(value, path, min = 0, max = Infinity) {
  check(Array.isArray(value) && value.length >= min && value.length <= max, path,
    min === max ? `expected exactly ${min} entries` : `expected an array of ${min}–${max} entries`);
  for (let i = 0; i < value.length; i++) check(Object.hasOwn(value, i), `${path}[${i}]`, 'missing entry');
}

export function integer(value, path, min = 0, max = Number.MAX_SAFE_INTEGER) {
  check(Number.isSafeInteger(value) && value >= min && value <= max, path, `expected integer in [${min}, ${max}]`);
}

export function id(value, path) {
  check(typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value), path, 'expected a lowercase kebab-case ID');
}

export function string(value, path) {
  check(typeof value === 'string' && value.trim().length > 0, path, 'expected nonempty text');
}

export function member(value, values, path) {
  check(values.includes(value), path, `expected one of: ${values.join(', ')}`);
}

export function unique(values, path) {
  check(new Set(values).size === values.length, path, 'duplicate ID or entry');
}

export function validateStatuses(statuses, path = 'statuses') {
  shape(statuses, [], Object.values(STATUS_IDS), path);
  for (const [status, amount] of Object.entries(statuses)) {
    integer(amount, `${path}.${status}`, ['strength', 'dexterity'].includes(status) ? -Number.MAX_SAFE_INTEGER : 0);
  }
}

const EFFECT_FIELDS = {
  attack: [['amount'], ['hits', 'target']],
  block: [['amount'], []],
  status: [['status', 'amount'], ['target']],
  draw: [['amount'], []],
  energy: [['amount'], []],
  heal: [['amount'], []],
  'lose-hp': [['amount'], []],
  'retain-block': [[], []],
  summon: [['enemyId'], []],
  'add-card': [['cardId', 'pile'], ['amount']],
};

export function validateEffects(effects, path, source) {
  array(effects, path);
  effects.forEach((effect, i) => {
    const p = `${path}[${i}]`;
    check(effect && Object.hasOwn(EFFECT_FIELDS, effect.type), p, 'unknown effect type');
    const [required, optional] = EFFECT_FIELDS[effect.type];
    shape(effect, ['type', ...required], optional, p);
    if (Object.hasOwn(effect, 'amount')) {
      const signed = effect.type === 'status' && ['strength', 'dexterity'].includes(effect.status);
      integer(effect.amount, `${p}.amount`, signed ? -Number.MAX_SAFE_INTEGER : 1);
    }
    if (Object.hasOwn(effect, 'hits')) integer(effect.hits, `${p}.hits`, 1, 100);
    if (Object.hasOwn(effect, 'target')) member(effect.target, ['self', 'target', 'all-enemies'], `${p}.target`);
    if (effect.type === 'status') member(effect.status, Object.values(STATUS_IDS), `${p}.status`);
    if (effect.type === 'summon') {
      check(source === 'intent', p, 'only enemy intents may summon');
      id(effect.enemyId, `${p}.enemyId`);
    }
    if (effect.type === 'add-card') {
      id(effect.cardId, `${p}.cardId`);
      member(effect.pile, ['drawPile', 'discardPile', 'hand'], `${p}.pile`);
    }
    if (source === 'intent') {
      check(!['draw', 'energy', 'retain-block'].includes(effect.type), p, 'player-only effect');
    }
    if (!['card', 'intent'].includes(source)) {
      check(effect.target !== 'target' && (effect.type !== 'attack' || effect.target), p, 'hook cannot require a selected target');
    }
  });
}

export function validateOptionalArt(def, p) {
  // Asset paths are opaque metadata; the engine never resolves or loads them.
  if (Object.hasOwn(def, 'art')) string(def.art, `${p}.art`);
}

function named(def, p) {
  id(def.id, `${p}.id`);
  string(def.name, `${p}.name`);
  if (Object.hasOwn(def, 'description')) string(def.description, `${p}.description`);
  validateOptionalArt(def, p);
}

function flags(value, p) {
  shape(value, [], ['exhaust', 'innate', 'retain', 'ethereal'], p);
  for (const key of Object.keys(value)) check(typeof value[key] === 'boolean', `${p}.${key}`, 'expected boolean flag');
}

function cost(value, type, p) {
  if (value === null) check(['status', 'curse'].includes(type), p, 'only status/curse cards may be unplayable');
  else integer(value, p);
}

export function validateCardDef(def, p = 'card') {
  shape(def, ['id', 'name', 'type', 'rarity', 'cost', 'targetMode', 'effects'],
    ['description', 'flags', 'upgrade', 'art', 'pool', 'heroId', 'floor', 'endTurnInHand'], p);
  named(def, p);
  if (Object.hasOwn(def, 'pool')) member(def.pool, ['starter', 'class', 'world'], `${p}.pool`);
  if (def.pool === 'class' || (def.pool === 'starter' && Object.hasOwn(def, 'heroId'))) id(def.heroId, `${p}.heroId`);
  else check(!Object.hasOwn(def, 'heroId'), p, 'heroId requires a starter or class pool');
  if (def.pool === 'world') integer(def.floor, `${p}.floor`, 1);
  else check(!Object.hasOwn(def, 'floor'), p, 'floor requires a world pool');
  member(def.type, Object.values(CARD_TYPES), `${p}.type`);
  member(def.rarity, Object.values(RARITIES), `${p}.rarity`);
  member(def.targetMode, Object.values(TARGET_MODES), `${p}.targetMode`);
  cost(def.cost, def.type, `${p}.cost`);
  if (Object.hasOwn(def, 'flags')) flags(def.flags, `${p}.flags`);
  function cardEffects(effects, path) {
    validateEffects(effects, path, 'card');
    for (const effect of effects) {
      const selected = effect.target === 'target' || (effect.type === 'attack' && !effect.target);
      check(!selected || def.targetMode !== 'none', path, 'selected-target effect needs a target mode');
    }
  }
  cardEffects(def.effects, `${p}.effects`);
  if (Object.hasOwn(def, 'endTurnInHand')) {
    check(isAffliction(def), p, 'endTurnInHand requires a status or curse');
    validateEffects(def.endTurnInHand, `${p}.endTurnInHand`, 'hook');
  }
  if (Object.hasOwn(def, 'upgrade')) {
    check(!isAffliction(def), p, 'status and curse cards cannot be upgraded');
    const u = def.upgrade;
    shape(u, [], ['cost', 'effects', 'flags', 'description', 'art'], `${p}.upgrade`);
    validateOptionalArt(u, `${p}.upgrade`);
    check(Object.keys(u).length > 0, `${p}.upgrade`, 'empty upgrade');
    if (Object.hasOwn(u, 'cost')) cost(u.cost, def.type, `${p}.upgrade.cost`);
    if (Object.hasOwn(u, 'effects')) cardEffects(u.effects, `${p}.upgrade.effects`);
    if (Object.hasOwn(u, 'flags')) flags(u.flags, `${p}.upgrade.flags`);
    if (Object.hasOwn(u, 'description')) string(u.description, `${p}.upgrade.description`);
  }
  return def;
}

function validateDraftPool(cards, pool, originKey, origin, p) {
  for (const card of cards) {
    check(card.pool === pool && card[originKey] === origin, p, `invalid origin for ${card.id}`);
    member(card.rarity, ['common', 'uncommon', 'rare'], `${p}.${card.id}.rarity`);
    check(!isAffliction(card), p, `status and curse cards cannot enter draft pools`);
    check(card.upgrade && card.cost !== null, p, `pool card ${card.id} must be playable and upgradeable`);
  }
  for (const [rarity, min] of [['common', 1], ['uncommon', 1], ['rare', 2]]) {
    check(cards.filter(card => card.rarity === rarity).length >= min, p, `requires at least ${min} ${rarity} card(s)`);
  }
}

export function validateHeroClass(hero, p = 'heroClass') {
  shape(hero, ['id', 'name', 'maxHp', 'gold', 'maxEnergy', 'drawPerTurn', 'maxHandSize',
    'starterCards', 'starterDeck', 'classCards', 'defaultUnlocked'], ['art'], p);
  named(hero, p);
  check(typeof hero.defaultUnlocked === 'boolean', `${p}.defaultUnlocked`, 'expected boolean');
  for (const key of ['maxHp', 'maxEnergy', 'drawPerTurn', 'maxHandSize']) integer(hero[key], `${p}.${key}`, 1);
  integer(hero.gold, `${p}.gold`);
  array(hero.starterCards, `${p}.starterCards`, 1);
  array(hero.classCards, `${p}.classCards`, 4);
  const cards = [...hero.starterCards, ...hero.classCards];
  const ids = cards.map((card, i) => validateCardDef(card, `${p}.cards[${i}]`).id);
  unique(ids, `${p}.cards`);
  validateDraftPool(hero.classCards, 'class', 'heroId', hero.id, `${p}.classCards`);
  for (const card of hero.starterCards) {
    check(card.pool === 'starter' && (card.heroId === undefined || card.heroId === hero.id) && card.rarity === 'starter' && !isAffliction(card), p,
      `invalid starter origin or rarity for ${card.id}`);
  }
  for (const card of cards) {
    for (const effect of [...card.effects, ...(card.upgrade?.effects ?? [])]) {
      if (effect.type === 'add-card') check([...cards, ...STATUS_CARDS].some(def => def.id === effect.cardId), p,
        `unknown card ${effect.cardId}`);
    }
  }
  array(hero.starterDeck, `${p}.starterDeck`, 1);
  hero.starterDeck.forEach((instance, i) => {
    shape(instance, ['id', 'cardId', 'upgraded'], [], `${p}.starterDeck[${i}]`);
    check(instance.id === `card-${i + 1}` && instance.upgraded === false, p, 'invalid starter card instance');
    member(instance.cardId, hero.starterCards.map(card => card.id), `${p}.starterDeck[${i}].cardId`);
  });
  return hero;
}

function hooks(value, p) {
  shape(value, [], ['onCombatStart', 'onTurnStart', 'onTurnEnd'], p);
  for (const [name, effects] of Object.entries(value)) validateEffects(effects, `${p}.${name}`, 'hook');
}

export function validateRelicDef(def, p = 'relic') {
  shape(def, ['id', 'name', 'hooks'], ['description', 'art'], p);
  named(def, p);
  hooks(def.hooks, `${p}.hooks`);
  check(Object.values(def.hooks).some(effects => effects.length), p, 'relic needs a combat hook');
  return def;
}

export function validateBlessingDef(def, p = 'blessing') {
  shape(def, ['id', 'name', 'scope'], ['description', 'hooks', 'effects', 'art'], p);
  named(def, p);
  member(def.scope, ['floor', 'run'], `${p}.scope`);
  if (Object.hasOwn(def, 'hooks')) hooks(def.hooks, `${p}.hooks`);
  if (Object.hasOwn(def, 'effects')) sceneEffects(def.effects, `${p}.effects`);
  check(def.effects?.length || Object.values(def.hooks ?? {}).some(effects => effects.length), p, 'blessing needs a bonus');
  return def;
}

export function validateIntentDef(intent, p = 'intent') {
  shape(intent, ['type', 'name', 'effects'], [], p);
  member(intent.type, Object.values(INTENT_TYPES), `${p}.type`);
  string(intent.name, `${p}.name`);
  validateEffects(intent.effects, `${p}.effects`, 'intent');
  const types = {
    attack: 'attack', block: 'block', buff: 'status', debuff: 'status', summon: 'summon',
  };
  if (Object.hasOwn(types, intent.type)) {
    check(intent.effects.some(effect => effect.type === types[intent.type]), p, 'effects do not match intent type');
  } else {
    check((intent.type === 'wait') === (intent.effects.length === 0), p, 'only a wait intent may have no effects');
  }
  return intent;
}

export function validateEnemyDef(def, p = 'enemy') {
  shape(def, ['id', 'name', 'maxHp', 'intents'], ['description', 'statuses', 'randomStart', 'art'], p);
  named(def, p);
  integer(def.maxHp, `${p}.maxHp`, 1);
  array(def.intents, `${p}.intents`, 1);
  def.intents.forEach((intent, i) => validateIntentDef(intent, `${p}.intents[${i}]`));
  if (Object.hasOwn(def, 'statuses')) validateStatuses(def.statuses, `${p}.statuses`);
  if (Object.hasOwn(def, 'randomStart')) check(typeof def.randomStart === 'boolean', p, 'expected boolean randomStart');
  return def;
}

const SCENE_FIELDS = {
  gold: ['amount'], heal: ['amount'], 'lose-hp': ['amount'], relic: [],
  upgrade: [], remove: [], card: ['cardId'],
};

function sceneEffects(effects, p) {
  array(effects, p);
  effects.forEach((effect, i) => {
    const path = `${p}[${i}]`;
    check(effect && Object.hasOwn(SCENE_FIELDS, effect.type), path, 'unknown scene effect type');
    shape(effect, ['type', ...SCENE_FIELDS[effect.type]], [], path);
    if (Object.hasOwn(effect, 'amount')) {
      integer(effect.amount, `${path}.amount`, effect.type === 'gold' ? -Number.MAX_SAFE_INTEGER : 1);
      check(effect.amount !== 0, path, 'zero amount');
    }
    if (effect.type === 'card') id(effect.cardId, `${path}.cardId`);
  });
}

export function validateEventDef(def, p = 'event') {
  shape(def, ['id', 'name', 'description', 'choices'], ['art'], p);
  named(def, p);
  array(def.choices, `${p}.choices`, 2, 3);
  def.choices.forEach((choice, i) => {
    const path = `${p}.choices[${i}]`;
    shape(choice, ['id', 'name', 'effects'], ['description', 'art'], path);
    named(choice, path);
    sceneEffects(choice.effects, `${path}.effects`);
  });
  unique(def.choices.map(choice => choice.id), `${p}.choices`);
  check(new Set(def.choices.map(choice => JSON.stringify(choice.effects))).size === def.choices.length,
    `${p}.choices`, 'choices must have distinct effects');
  return def;
}

export function validateEncounterDef(def, p = 'encounter') {
  shape(def, ['id', 'name', 'enemies'], ['summons', 'art'], p);
  named(def, p);
  array(def.enemies, `${p}.enemies`, 1, 3);
  if (Object.hasOwn(def, 'summons')) array(def.summons, `${p}.summons`);
  const summons = def.summons ?? [];
  unique(summons.map(enemy => enemy?.id), `${p}.summons`);
  for (const [i, enemy] of [...def.enemies, ...summons].entries()) {
    validateEnemyDef(enemy, `${p}.enemies/summons[${i}]`);
    for (const { effects } of enemy.intents) {
      for (const effect of effects.filter(effect => effect.type === 'summon')) {
        check(summons.some(item => item?.id === effect.enemyId), p, `unknown summon ${effect.enemyId}`);
      }
    }
  }
  return def;
}

export function validateDiamondRows(rows, p = 'rows') {
  array(rows, p, 7, 7);
  DIAMOND_ROWS.forEach((blueprint, row) => {
    array(rows[row], `${p}[${row}]`, blueprint.length, blueprint.length);
    blueprint.forEach((type, col) => member(rows[row][col],
      row === 4 && col === 0 ? ['event', 'elite'] : [type], `${p}[${row}][${col}]`));
  });
}

export function validatePortalNode(node, p = 'portal') {
  shape(node, ['id', 'type', 'name', 'toFloor'], ['art'], p);
  named(node, p);
  member(node.type, ['portal'], `${p}.type`);
  integer(node.toFloor, `${p}.toFloor`, 1);
}

export function validateWorldPack(pack, p = 'worldPack') {
  shape(pack, ['id', 'floor', 'name', 'subtitle', 'theme', 'topology'], ['pools', 'art', 'targets'], p);
  named(pack, p);
  integer(pack.floor, `${p}.floor`, 1);
  string(pack.subtitle, `${p}.subtitle`);
  shape(pack.theme, ['palette', 'icon'], ['art'], `${p}.theme`);
  validateOptionalArt(pack.theme, `${p}.theme`);
  shape(pack.theme.palette, ['background', 'surface', 'accent', 'text'], [], `${p}.theme.palette`);
  for (const [key, color] of Object.entries(pack.theme.palette)) {
    check(typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color), `${p}.theme.palette.${key}`, 'expected #RRGGBB color');
  }
  string(pack.theme.icon, `${p}.theme.icon`);
  if (Object.hasOwn(pack, 'targets')) {
    const path = `${p}.targets`;
    // Scene target IDs (e.g. altar, campfire, merchant) can carry visual overrides.
    shape(pack.targets, [], Object.keys(pack.targets ?? {}), path);
    for (const [targetId, target] of Object.entries(pack.targets)) {
      const targetPath = `${path}.${targetId}`;
      id(targetId, targetPath);
      shape(target, [], ['art'], targetPath);
      validateOptionalArt(target, targetPath);
    }
  }
  const t = pack.topology;
  member(t?.type, ['full-mesh', 'diamond-dag'], `${p}.topology.type`);
  if (t.type === 'full-mesh') {
    shape(t, ['type', 'nodes'], [], `${p}.topology`);
    check(!Object.hasOwn(pack, 'pools'), p, 'base must not declare encounter pools');
    array(t.nodes, `${p}.topology.nodes`, 1);
    t.nodes.forEach((node, i) => validatePortalNode(node, `${p}.topology.nodes[${i}]`));
    unique(t.nodes.map(node => node.id), `${p}.topology.nodes`);
    if (pack.floor === 20) {
      check(t.nodes.length === 1 && t.nodes[0].id === 'portal-f21' && t.nodes[0].toFloor === 21,
        p, 'Floor 20 must contain only portal-f21 leading to Floor 21');
    }
    return pack;
  }
  check(pack.floor !== 20, p, 'Floor 20 requires full-mesh topology');
  shape(t, ['type', 'rows'], ['slots'], `${p}.topology`);
  validateDiamondRows(t.rows, `${p}.topology.rows`);
  const pools = pack.pools;
  shape(pools, ['blessings', 'cards', 'relics', 'enemies', 'events'], ['extraCards'], `${p}.pools`);
  const { blessings, cards, relics, enemies, events, extraCards = [] } = pools;
  if (Object.hasOwn(pools, 'extraCards')) array(pools.extraCards, `${p}.pools.extraCards`);
  shape(enemies, ['normal', 'elite', 'boss'], [], `${p}.pools.enemies`);
  for (const [key, list, min, max, validate] of [
    ['blessings', blessings, 3, Infinity, validateBlessingDef],
    ['cards', cards, 8, 8, validateCardDef],
    ['relics', relics, 3, Infinity, validateRelicDef],
    ['enemies.normal', enemies.normal, 3, Infinity, validateEncounterDef],
    ['enemies.elite', enemies.elite, 1, Infinity, validateEncounterDef],
    ['enemies.boss', enemies.boss, 1, 1, validateEncounterDef],
    ['events', events, 2, Infinity, validateEventDef],
    ['extraCards', extraCards, 0, Infinity, validateCardDef],
  ]) {
    const path = `${p}.pools.${key}`;
    array(list, path, min, max);
    list.forEach((entry, i) => validate(entry, `${path}[${i}]`));
    unique(list.map(entry => entry.id), path);
  }
  unique([...cards, ...extraCards].map(card => card.id), `${p}.pools.cards/extraCards`);
  validateDraftPool(cards, 'world', 'floor', pack.floor, `${p}.pools.cards`);
  check(extraCards.every(card => !card.pool || (isAltarCard(card) && card.pool === 'world' && card.floor === pack.floor)),
    `${p}.pools.extraCards`, 'extra cards must be outside the draft pools');

  const slots = { combat: enemies.normal, elite: enemies.elite, boss: enemies.boss, event: events };
  if (Object.hasOwn(t, 'slots')) {
    shape(t.slots, [], Object.keys(slots), `${p}.topology.slots`);
    for (const [type, ids] of Object.entries(t.slots)) {
      const path = `${p}.topology.slots.${type}`;
      array(ids, path, 1);
      unique(ids, path);
      ids.forEach(value => member(value, slots[type].map(entry => entry.id), path));
    }
  }
  unique([...enemies.normal, ...enemies.elite, ...enemies.boss].map(encounter => encounter.id),
    `${p}.pools.enemies`);

  // Packs can only reference their own cards and the shared affliction catalog.
  const definitions = [...cards, ...extraCards, ...STATUS_CARDS, ...CURSE_CARDS];
  const blessingCardIds = definitions.filter(card => !isAffliction(card)).map(card => card.id);
  const effectLists = [
    ...[...cards, ...extraCards].flatMap(card => [card.effects, card.upgrade?.effects ?? [], card.endTurnInHand ?? []]),
    ...[...blessings, ...relics].flatMap(modifier => Object.values(modifier.hooks ?? {})),
    ...[...enemies.normal, ...enemies.elite, ...enemies.boss].flatMap(encounter =>
      [...encounter.enemies, ...(encounter.summons ?? [])].flatMap(enemy => enemy.intents.map(intent => intent.effects))),
  ];
  const combatCardIds = definitions.filter(card => card.type !== 'curse' && !isAltarCard(card)).map(card => card.id);
  const eventCardIds = definitions.filter(card => card.type !== 'status' && !isAltarCard(card)).map(card => card.id);
  for (const effect of effectLists.flat()) {
    if (effect.type === 'add-card') member(effect.cardId, combatCardIds, `${p}.pools combat effect cardId`);
  }
  for (const { effects = [] } of blessings) {
    for (const effect of effects) {
      if (effect.type === 'card') member(effect.cardId, blessingCardIds, `${p}.pools blessing effect cardId`);
    }
  }
  for (const effect of events.flatMap(event => event.choices.flatMap(choice => choice.effects))) {
    if (effect.type === 'card') member(effect.cardId, eventCardIds, `${p}.pools event effect cardId`);
  }
  return pack;
}

export const sameData = (a, b) => a === b || Boolean(a && b && typeof a === 'object' && typeof b === 'object' &&
  Array.isArray(a) === Array.isArray(b) && Object.keys(a).length === Object.keys(b).length &&
  Object.keys(a).every(key => Object.hasOwn(b, key) && sameData(a[key], b[key])));

export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}
