import { KILN_SCHEMA, createKiln, draftPool, kilnCardDefinitions, kilnReceipt, kilnRelicDefinitions, validContractId, validKilnSeed } from './kiln-contract.js';
import { getCardDefinition } from './effects.js';
import { startCombat } from './combat.js';
import { createRng, validateRngState } from './rng.js';
import { check, STATUS_IDS } from './types.js';
import { getHeroClass } from '../worlds/heroes.js';
import {
  BASE, CARGO, COLOSSUS, ENCOUNTERS, EXCHANGE, FOUNDRY, GATE, KILN_RELICS, LANDING, RELIEF, RELIEF_GUARD,
  ROBBERY, ROUTE_REVISION, SLAG, SUPPLIES, TRIAL_REVISION, VALVE, VERBS,
} from '../worlds/kiln-contract-data.js';

const fields = (value, names) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
const between = (n, lo, hi) => Number.isSafeInteger(n) && n >= lo && n <= hi;
const empty = list => Array.isArray(list) && list.length === 0;
const exact = (a, b) => a === b || (b !== null && typeof b === 'object' &&
  fieldsOrArray(a, b) && Object.keys(b).every(key => exact(a[key], b[key])));
const fieldsOrArray = (a, b) => Array.isArray(b)
  ? Array.isArray(a) && a.length === b.length && Object.keys(a).length === b.length && b.every((_, i) => Object.hasOwn(a, i))
  : fields(a, Object.keys(b));
const require = (ok, why) => check(ok, 'kiln snapshot', why);
const rngMatches = (a, b) => validateRngState(a).state === validateRngState(b).state;

const LEGACY_SCHEMA = 'kiln/1';
// Decode-only definition: never available to the live combat adapter.
const legacyCoreCard = { id: CARGO.id, name: 'Sealed Forge Core', type: 'status',
  rarity: 'special', cost: null, targetMode: 'none', effects: [], flags: {} };
const snapshotCards = state => [...kilnCardDefinitions(state),
  ...(state.schema === LEGACY_SCHEMA && state.cargo.status === 'carried' ? [legacyCoreCard] : [])];

function allocatedCore(state, slot, acquired, carried) {
  const { cargo, legacyCoreSlot } = state;
  const legacy = state.schema === LEGACY_SCHEMA;
  require(exact(cargo, { status: cargo?.status, ...(legacy && carried && { instanceId: `card-${slot}` }) }) &&
    (legacy || legacyCoreSlot === null || (acquired && legacyCoreSlot === slot)), 'cargo custody');
  return legacy ? acquired : legacyCoreSlot !== null;
}

function validateCombat(state, hero, entryRevision) {
  const c = state.combat;
  require(fields(c, ['phase', 'turn', 'rng', 'player', 'enemies', 'nextEnemyId', 'nextTempId', 'hand', 'drawPile',
    'discardPile', 'exhaustPile', 'powers', 'cards', 'modifiers', 'summons']), 'combat fields');
  require(c.phase === 'player' && rngMatches(c.rng, state.rng) && c.nextEnemyId === 3 && c.nextTempId === 1 &&
    ['exhaustPile', 'powers', 'modifiers', 'summons'].every(key => empty(c[key])) &&
    exact(c.cards, snapshotCards(state)), 'combat catalog');
  const { hp, maxHp } = state.player;
  const { maxEnergy, maxHandSize, drawPerTurn } = hero;
  const player = { hp, maxHp, maxEnergy, maxHandSize, drawPerTurn };
  const actions = state.revision - entryRevision;
  require(between(c.turn, 1, actions + 1) && actions <= 6 * c.turn - 1, 'turn and revision');
  const p = c.player;
  require(fields(p, [...Object.keys(player), 'id', 'block', 'energy', 'statuses', 'retainBlock']) &&
    Object.entries(player).every(([key, value]) => p[key] === value) && p.id === 'player' &&
    p.retainBlock === false && fields(p.statuses, []) &&
    between(p.block, 0, 24) && between(p.energy, 0, maxEnergy) &&
    hp >= Math.max(1, maxHp - 13 * (c.turn - 1)), 'combat player');
  const piles = [c.hand, c.drawPile, c.discardPile];
  require(piles.every(Array.isArray) && c.hand.length <= drawPerTurn, 'combat piles');
  const instances = piles.flat();
  require(instances.length === state.deck.length && new Set(instances.map(card => card?.id)).size === instances.length &&
    instances.every(card => card && exact(card, state.deck.find(permanent => permanent.id === card.id))), 'combat pile instances');

  require(Array.isArray(c.enemies) && c.enemies.length === ROBBERY.enemies.length && c.enemies.some(e => e?.hp > 0), 'enemies');
  const debuff = state.heroId === 'warrior' ? 'vulnerable' : 'weak';
  c.enemies.forEach((e, i) => {
    const def = ROBBERY.enemies[i];
    require(fields(e, ['id', 'definition', 'hp', 'maxHp', 'block', 'statuses', 'intentIndex']) &&
      e.id === `enemy-${i + 1}` && exact(e.definition, def) && e.maxHp === def.maxHp &&
      between(e.hp, 0, def.maxHp) && between(e.block, 0, i === 0 ? 5 : 4) &&
      (fields(e.statuses, []) || (fields(e.statuses, [debuff]) &&
        between(e.statuses[debuff], 1, actions * (state.heroId === 'warrior' ? 3 : 2)))) &&
      between(e.intentIndex, 0, 1) && (e.hp === 0 || e.intentIndex === (c.turn - 1) % 2), 'enemy state');
  });
  if (!actions) require(exact(c, startCombat({ player, deck: state.deck, cards: c.cards,
    encounter: ROBBERY, rng: createRng(state.seed).serialize() })), 'initial combat');
}

// Trial routes retain their own world and reward rules in both schemas.
function validateTrial(state, hero, initial) {
  require(state.visit === 1 && state.side === 'visitor' && state.colossus === 'active' && empty(state.relics) &&
    typeof state.forgeOutlaw === 'boolean' && typeof state.commissionUsed === 'boolean' &&
    between(state.revision, 0, 0xffffffff), 'route fields');
  validateRngState(state.rng);

  const terminal = state.phase === 'terminal';
  const fighting = state.phase === 'combat';
  const rewarding = state.phase === 'reward';
  const outlaw = state.forgeOutlaw;
  const defeated = terminal && state.receipt?.outcome === 'defeat';
  const won = outlaw && !fighting && !defeated;
  require(['exchange', 'combat', 'reward', 'terminal'].includes(state.phase) &&
    state.location === (terminal ? BASE : EXCHANGE) && (outlaw || !(fighting || rewarding || defeated)) &&
    state.encounterOrigin === (outlaw ? ROBBERY.id : null) &&
    state.battles === (outlaw && !fighting ? 1 : 0) &&
    exact(state.pendingReward, rewarding ? { origin: ROBBERY.id, cargoId: CARGO.id, gold: ROBBERY.gold } : null) &&
    (fighting || state.combat === null), 'phase transition');

  const presence = won ? 'withdrawn' : 'present';
  require(exact(state.entities, { merchant: presence, runesmith: 'present', 'hearth-guard': presence }), 'entity transition');
  const carried = state.cargo?.status === 'carried';
  const allocated = allocatedCore(state, initial.nextCardId, carried, carried);
  const hasCoreCard = state.schema === LEGACY_SCHEMA && carried;
  require((carried || state.cargo.status === 'stock') && (!outlaw || carried === (won && !rewarding)) &&
    state.nextCardId === initial.nextCardId + Number(allocated), 'trial custody');
  const last = initial.deck.length;
  require(Array.isArray(state.deck) && state.deck.length === last + Number(hasCoreCard), 'deck size');
  let upgrades = 0;
  for (const [i, instance] of initial.deck.entries()) {
    const upgraded = state.deck[i]?.upgraded;
    require(typeof upgraded === 'boolean' && exact(state.deck[i], { ...instance, upgraded }), 'starter instances');
    upgrades += Number(upgraded);
  }
  require(upgrades === Number(state.commissionUsed) && (!hasCoreCard ||
    exact(state.deck[last], { id: `card-${initial.nextCardId}`, cardId: CARGO.id, upgraded: false })), 'commission and cargo instances');

  const commission = Number(state.commissionUsed);
  const expectedGold = 99 - commission * VERBS.commission.cost +
    (carried ? (outlaw ? ROBBERY.gold : -VERBS.trade.cost) : 0);
  require(fields(state.player, ['hp', 'maxHp', 'gold']) && state.player.maxHp === hero.maxHp &&
    state.player.gold === expectedGold &&
    (defeated ? state.player.hp === 0 : between(state.player.hp, 1, hero.maxHp)), 'player resources');
  require(exact(state.receipt, terminal ? kilnReceipt(state, defeated ? 'defeat' : 'trial-ended') : null), 'receipt');
  if (!outlaw) {
    require(state.revision === commission + Number(carried) + Number(terminal) && state.player.hp === hero.maxHp &&
      rngMatches(state.rng, initial.rng), 'peaceful route');
  } else if (fighting) validateCombat(state, hero, commission + 1);
  else require(state.revision >= commission + 2 + Number(carried) + Number(terminal && !defeated), 'battle transition');
  return state;
}

const knownStatuses = Object.values(STATUS_IDS);
const statuses = (value, max) => value && fields(value, Object.keys(value)) &&
  Object.entries(value).every(([key, amount]) => knownStatuses.includes(key) && between(amount, 1, max));

function validateRouteCombat(state, hero, encounter, initial) {
  const c = state.combat;
  const { hp, maxHp } = state.player;
  const { maxEnergy, maxHandSize, drawPerTurn } = hero;
  const player = { hp, maxHp, maxEnergy, maxHandSize, drawPerTurn };
  const { enemies } = encounter;
  require(fields(c, ['phase', 'turn', 'rng', 'player', 'enemies', 'nextEnemyId', 'nextTempId', 'hand', 'drawPile',
    'discardPile', 'exhaustPile', 'powers', 'cards', 'modifiers', 'summons']) && c.phase === 'player' &&
    rngMatches(c.rng, state.rng) && between(c.turn, 1, state.revision) && c.nextEnemyId === enemies.length + 1 &&
    c.nextTempId === 1 && empty(c.summons) && exact(c.cards, snapshotCards(state)) &&
    exact(c.modifiers, kilnRelicDefinitions(state)), 'combat catalog');
  const p = c.player;
  const effectBound = 32 * state.revision;
  require(fields(p, [...Object.keys(player), 'id', 'block', 'energy', 'statuses', 'retainBlock']) &&
    Object.entries(player).every(([key, value]) => p[key] === value) && p.id === 'player' &&
    typeof p.retainBlock === 'boolean' && statuses(p.statuses, effectBound) &&
    between(p.block, 0, effectBound) && between(p.energy, 0, maxEnergy + effectBound), 'combat player');
  const piles = [c.hand, c.drawPile, c.discardPile, c.exhaustPile, c.powers];
  require(piles.every(Array.isArray) && c.hand.length <= maxHandSize, 'combat piles');
  const instances = piles.flat();
  require(instances.length === state.deck.length && new Set(instances.map(card => card?.id)).size === instances.length &&
    instances.every(card => card && exact(card, state.deck.find(permanent => permanent.id === card.id))) &&
    c.powers.every(card => getCardDefinition(c, card).type === 'power') && c.exhaustPile.every(card => {
      const def = getCardDefinition(c, card);
      return def.type !== 'power' && (def.flags.exhaust || def.flags.ethereal);
    }), 'combat pile instances');
  require(Array.isArray(c.enemies) && c.enemies.length === enemies.length && c.enemies.some(e => e?.hp > 0), 'enemies');
  c.enemies.forEach((e, i) => {
    const def = enemies[i];
    const maxBlock = Math.max(0, ...def.intents.map(intent => intent.effects.filter(effect => effect.type === 'block')
      .reduce((sum, effect) => sum + effect.amount, 0)));
    require(fields(e, ['id', 'definition', 'hp', 'maxHp', 'block', 'statuses', 'intentIndex']) &&
      e.id === `enemy-${i + 1}` && exact(e.definition, def) && e.maxHp === def.maxHp &&
      between(e.hp, 0, def.maxHp) && between(e.block, 0, maxBlock) && statuses(e.statuses, effectBound) &&
      between(e.intentIndex, 0, def.intents.length - 1) &&
      (e.hp === 0 || def.randomStart || e.intentIndex === (c.turn - 1) % def.intents.length), 'enemy state');
  });
  if (state.revision === 1) require(exact(c, startCombat({ player: { ...player, hp: maxHp }, deck: state.deck,
    cards: c.cards, encounter, rng: initial.rng })), 'initial Landing combat');
}

function validateRoute(state, hero, initial) {
  const { visit, phase, location, encounterOrigin: origin, pendingReward: reward, cargo, entities,
    forgeOutlaw, gatePassed, tollPaid, valveKeeper, colossus, side, player } = state;
  const second = visit === 2;
  const terminal = phase === 'terminal';
  const defeated = terminal && state.receipt?.outcome === 'defeat';
  const fighting = phase === 'combat';
  const rewarding = phase === 'reward';
  const atBattle = fighting || rewarding || defeated;
  const battle = typeof origin === 'string' && Object.hasOwn(ENCOUNTERS, origin) ? ENCOUNTERS[origin] : null;
  require((visit === 1 || second) && ['forgeOutlaw', 'gatePassed', 'tollPaid', 'commissionUsed', 'freeUpgradeUsed', 'restUsed', 'supplyClaimed']
    .every(key => typeof state[key] === 'boolean'), 'route flags');
  const locations = { landing: LANDING, exchange: EXCHANGE, gate: GATE, foundry: FOUNDRY, interlude: BASE, terminal: BASE };
  require(atBattle ? battle : origin === null, 'encounter origin');
  const onRoute = terminal ? (defeated ? battle.location : GATE) : atBattle ? battle.location :
    typeof phase === 'string' && Object.hasOwn(locations, phase) && locations[phase];
  require(onRoute && location === (terminal ? BASE : onRoute) && (fighting || state.combat === null) &&
    (rewarding || reward === null) && (!second || ![LANDING, FOUNDRY].includes(onRoute)) &&
    (!second || phase !== 'interlude') && (!terminal || defeated || second), 'phase transition');
  require((['present', 'defeated'].includes(valveKeeper)) && (tollPaid || valveKeeper === 'defeated') === gatePassed &&
    !(tollPaid && valveKeeper === 'defeated') && (onRoute !== FOUNDRY || gatePassed) &&
    (!(visit === 1 && [LANDING, EXCHANGE, GATE].includes(onRoute)) || !gatePassed) &&
    (!second || onRoute !== GATE || terminal || gatePassed || side === 'visitor') &&
    (origin !== VALVE.id || !gatePassed), 'gate passage');

  const liberated = colossus === 'destroyed';
  const pledged = side === 'kiln';
  const spoils = rewarding && origin === ROBBERY.id;
  const landingReward = rewarding && origin === SLAG.id;
  const bossReward = rewarding && origin === COLOSSUS.id;
  require((liberated || colossus === 'active') && side === (liberated ? 'forgehold' : pledged ? 'kiln' : 'visitor') &&
    (!(liberated || pledged) || (gatePassed && (second || phase === 'interlude' || bossReward))) &&
    Array.isArray(state.relics) && (liberated ? state.relics.length === 1 && KILN_RELICS.some(def => def.id === state.relics[0]) : empty(state.relics)) &&
    (liberated === (bossReward || state.bossPick !== null)) && (!bossReward || state.bossPick === null) &&
    (!state.freeUpgradeUsed || (second && liberated && !forgeOutlaw)) &&
    (!state.restUsed || (phase === 'interlude' || second) && state.battles > 0) &&
    (!state.supplyClaimed || (second && pledged && phase === 'gate' || terminal && !defeated && pledged)), 'world and services');
  for (const [pick, source] of [[state.landingPick, SLAG.id], [state.bossPick, COLOSSUS.id]]) {
    require(pick === null || pick === 'skipped' || draftPool(state.heroId, source).some(def => def.id === pick), 'draft pick');
  }
  require(onRoute !== LANDING || state.landingPick === null && !state.commissionUsed, 'Landing transition');
  if (rewarding) {
    if (spoils) require(exact(reward, { origin, cargoId: CARGO.id, gold: ROBBERY.gold }), 'spoils');
    else require((landingReward || bossReward) && fields(reward, ['origin', 'offers']) && reward.origin === origin &&
      Array.isArray(reward.offers) && reward.offers.length === 3 && new Set(reward.offers).size === 3 &&
      [...reward.offers].every(id => draftPool(state.heroId, origin).some(def => def.id === id)), 'draft offers');
  }

  const acquired = cargo?.status !== 'stock';
  const carried = cargo?.status === 'carried';
  const sold = cargo?.status === 'sold';
  const forfeited = cargo?.status === 'forfeited';
  const surrendered = cargo?.status === 'surrendered';
  const robberyWon = forgeOutlaw && (acquired || spoils);
  require((origin !== ROBBERY.id || !second && forgeOutlaw && !acquired) &&
    (!forgeOutlaw || (robberyWon || origin === ROBBERY.id) && onRoute !== LANDING) &&
    (!spoils || !acquired), 'robbery transition');
  const reliefWon = entities?.[RELIEF_GUARD] === 'defeated';
  const presence = robberyWon ? 'withdrawn' : 'present';
  require(exact(entities, { merchant: presence, runesmith: 'present', 'hearth-guard': presence,
    [RELIEF_GUARD]: reliefWon ? 'defeated' : 'present' }) &&
    (!(reliefWon || origin === RELIEF.id) || (second && forgeOutlaw && !pledged)) &&
    (origin !== RELIEF.id || !reliefWon) && (origin !== COLOSSUS.id || liberated === bossReward), 'entity transition');
  const onBaseOrReturn = phase === 'interlude' || second;
  require((!acquired || (carried || sold || forfeited || surrendered) && onRoute !== LANDING) &&
    (!carried || !second) && surrendered === pledged && (!sold || gatePassed) &&
    (!(sold || forfeited) || onBaseOrReturn) && (phase !== 'interlude' || gatePassed || !carried), 'cargo transition');

  // Reconstruct allocations in route order. A migrated run reserves the
  // historical core slot even after later drafts and supplies allocate IDs.
  let nextId = initial.nextCardId;
  const deck = [...initial.deck];
  const add = cardId => deck.push({ id: `card-${nextId++}`, cardId, upgraded: false });
  if (state.landingPick && state.landingPick !== 'skipped') add(state.landingPick);
  if (allocatedCore(state, nextId, acquired, carried)) {
    if (state.schema === LEGACY_SCHEMA && carried) add(CARGO.id);
    else nextId++;
  }
  if (state.bossPick && state.bossPick !== 'skipped') add(state.bossPick);
  if (state.supplyClaimed) {
    const id = state.deck?.[deck.length]?.cardId;
    require(SUPPLIES.includes(id), 'supplies');
    add(id);
  }
  require(state.nextCardId === nextId && Array.isArray(state.deck) && state.deck.length === deck.length, 'deck size');
  let upgrades = 0;
  const defs = kilnCardDefinitions(state);
  deck.forEach((instance, i) => {
    const upgraded = state.deck[i]?.upgraded;
    require(typeof upgraded === 'boolean' && exact(state.deck[i], { ...instance, upgraded }) &&
      (!upgraded || defs.some(def => def.id === instance.cardId && def.upgrade)) &&
      // The boss draft can only be upgraded after returning to the Exchange;
      // supplies arrive after all smith service has closed.
      (!upgraded || (!state.supplyClaimed || i !== deck.length - 1) &&
        (!(state.bossPick && state.bossPick !== 'skipped' && i === deck.length - 1) || second)), 'deck instances');
    upgrades += Number(upgraded);
  });
  require(upgrades === Number(state.commissionUsed) + Number(state.freeUpgradeUsed), 'smith upgrades');

  const gold = 99 + (acquired ? forgeOutlaw ? ROBBERY.gold : -VERBS.trade.cost : 0) -
    Number(tollPaid) * VERBS.pay.cost - Number(state.commissionUsed) * VERBS.commission.cost -
    Number(pledged) * VERBS.pledge.cost - Number(state.restUsed) * VERBS.rest.cost - Number(sold) * VERBS.unload.cost;
  const battles = [landingReward || state.landingPick !== null, robberyWon, valveKeeper === 'defeated', liberated, reliefWon, defeated]
    .filter(Boolean).length;
  require(fields(player, ['hp', 'maxHp', 'gold']) && player.maxHp === hero.maxHp && player.gold === gold && gold >= 0 &&
    (defeated ? player.hp === 0 : between(player.hp, 1, hero.maxHp)) && state.battles === battles, 'resources and battles');
  require(exact(state.receipt, terminal ? kilnReceipt(state, defeated ? 'defeat' : 'success') : null), 'receipt');
  const steps = Number(onRoute !== LANDING) + Number(![LANDING, EXCHANGE].includes(onRoute) || second) +
    Number(phase === 'interlude' || second) + Number(second) + Number(second && onRoute === GATE) +
    Number(terminal && !defeated && !tollPaid && valveKeeper !== 'defeated');
  const minRevision = Math.max(steps, 2 * battles + Number(fighting)) + Number(acquired) +
    Number(state.commissionUsed) + Number(state.freeUpgradeUsed) + Number(state.restUsed) + Number(state.supplyClaimed) + Number(sold);
  require(state.revision >= minRevision && (phase !== 'landing' || state.revision === 0), 'revision transition');
  if (fighting) validateRouteCombat(state, hero, battle.def, initial);
  else if (!battles) require(player.hp === hero.maxHp && rngMatches(state.rng, initial.rng), 'peaceful route');
}

function validateSnapshot(state, schema) {
  require(validKilnSeed(state?.seed) && validContractId(state?.contractId) && getHeroClass(state.heroId) &&
    [TRIAL_REVISION, ROUTE_REVISION].includes(state.routeRevision), 'identity');
  const hero = getHeroClass(state.heroId);
  const initial = createKiln(state);
  const keys = Object.keys(initial).filter(key => schema !== LEGACY_SCHEMA || key !== 'legacyCoreSlot');
  require(fields(state, keys) && state.schema === schema && between(state.revision, 0, 0xffffffff), 'schema');
  validateRngState(state.rng);
  if (state.routeRevision === TRIAL_REVISION) validateTrial(state, hero, initial);
  else validateRoute(state, hero, initial);
  return state;
}

function migrateLegacy(state) {
  const { cargo: { status, instanceId }, combat } = state;
  let legacyCoreSlot = null;
  if (status === 'carried') {
    legacyCoreSlot = Number(instanceId.slice('card-'.length));
    const withoutCore = pile => pile.filter(card => card.id !== instanceId);
    state.deck = withoutCore(state.deck);
    if (combat) {
      const pile = ['hand', 'drawPile', 'discardPile'].find(id => combat[id].some(card => card.id === instanceId));
      combat[pile] = withoutCore(combat[pile]);
      combat.cards = combat.cards.filter(def => def.id !== CARGO.id);
    }
  } else if (status !== 'stock') {
    // Legacy validation proved exactly one gap in the ordered allocations.
    const gap = state.deck.findIndex(({ id }, i) => id !== `card-${i + 1}`);
    legacyCoreSlot = gap < 0 ? state.nextCardId - 1 : gap + 1;
  }
  return Object.assign(state, { schema: KILN_SCHEMA, legacyCoreSlot, cargo: { status } });
}

export const validateKiln = state => validateSnapshot(state, KILN_SCHEMA);
export const serializeKiln = state => JSON.stringify(validateKiln(state));
export function deserializeKiln(snapshot) {
  require(typeof snapshot === 'string' && snapshot.length <= 32768, 'snapshot bytes');
  const state = JSON.parse(snapshot);
  if (state?.schema === LEGACY_SCHEMA) return validateKiln(migrateLegacy(validateSnapshot(state, LEGACY_SCHEMA)));
  return validateKiln(state);
}
