import { createKiln, kilnCardDefinitions, kilnReceipt, validContractId, validKilnSeed } from './kiln-contract.js';
import { startCombat } from './combat.js';
import { createRng, validateRngState } from './rng.js';
import { check } from './types.js';
import { getHeroClass } from '../worlds/heroes.js';
import { BASE, CARGO, EXCHANGE, ROBBERY, ROUTE_REVISION, VERBS } from '../worlds/kiln-contract-data.js';

const fields = (value, names) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
const between = (n, lo, hi) => Number.isSafeInteger(n) && n >= lo && n <= hi;
const empty = list => Array.isArray(list) && list.length === 0;
const exact = (a, b) => a === b || (b !== null && typeof b === 'object' &&
  fieldsOrArray(a, b) && Object.keys(b).every(key => exact(a[key], b[key])));
const fieldsOrArray = (a, b) => Array.isArray(b)
  ? Array.isArray(a) && a.length === b.length && Object.keys(a).length === b.length && b.every((_, i) => Object.hasOwn(a, i))
  : fields(a, Object.keys(b));
const require = (ok, why) => check(ok, 'kiln/1 snapshot', why);
const rngMatches = (a, b) => validateRngState(a).state === validateRngState(b).state;

function validateCombat(state, hero, entryRevision) {
  const c = state.combat;
  require(fields(c, ['phase', 'turn', 'rng', 'player', 'enemies', 'nextEnemyId', 'nextTempId', 'hand', 'drawPile',
    'discardPile', 'exhaustPile', 'powers', 'cards', 'modifiers', 'summons']), 'combat fields');
  require(c.phase === 'player' && rngMatches(c.rng, state.rng) && c.nextEnemyId === 3 && c.nextTempId === 1 &&
    ['exhaustPile', 'powers', 'modifiers', 'summons'].every(key => empty(c[key])) &&
    exact(c.cards, kilnCardDefinitions(state.heroId)), 'combat catalog');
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

export function validateKiln(state) {
  require(validKilnSeed(state?.seed) && validContractId(state?.contractId) && getHeroClass(state.heroId), 'identity');
  const hero = getHeroClass(state.heroId);
  const initial = createKiln({ seed: state.seed, heroId: state.heroId, contractId: state.contractId });
  require(fields(state, Object.keys(initial)) && state.schema === initial.schema && state.routeRevision === ROUTE_REVISION &&
    state.visit === 1 && state.side === 'visitor' && state.colossus === 'active' && empty(state.relics) &&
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
  const cargoId = `card-${initial.nextCardId}`;
  require(exact(state.cargo, carried ? { status: 'carried', instanceId: cargoId } : { status: 'stock' }) &&
    (!outlaw || carried === (won && !rewarding)) && state.nextCardId === initial.nextCardId + Number(carried), 'cargo custody');
  const last = initial.deck.length;
  require(Array.isArray(state.deck) && state.deck.length === last + Number(carried), 'deck size');
  let upgrades = 0;
  for (const [i, instance] of initial.deck.entries()) {
    const upgraded = state.deck[i]?.upgraded;
    require(typeof upgraded === 'boolean' && exact(state.deck[i], { ...instance, upgraded }), 'starter instances');
    upgrades += Number(upgraded);
  }
  require(upgrades === Number(state.commissionUsed) && (!carried ||
    exact(state.deck[last], { id: cargoId, cardId: CARGO.id, upgraded: false })), 'commission and cargo instances');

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

export const serializeKiln = state => JSON.stringify(validateKiln(state));
export function deserializeKiln(snapshot) {
  require(typeof snapshot === 'string' && snapshot.length <= 32768, 'snapshot bytes');
  return validateKiln(JSON.parse(snapshot));
}
