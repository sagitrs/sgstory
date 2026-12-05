import {
  carryClimb, climbFightOrigin, climbReachable, createClimb, dispatchWorldsV4, replayClimbTerminal, replayClimbVerb, WORLDS_SCHEMA,
} from './world-climb.js';
import { climbCombatSetup, startClimbCombat } from './world-climb-combat.js';
import { assertClimbData, CLIMB_EVENTS, climbEvent } from './world-climb-events.js';
import { generateClimbMap } from './world-climb-map.js';
import { getCardDefinition } from './effects.js';
import { validateRngState } from './rng.js';
import { array, check, id, integer, member, sameData, shape, validateStatuses } from './types.js';
import { MAX_WORLD_REVISION } from './world-expedition.js';
import { decodeWorldsSnapshot as decodeV3, validateWorlds as validateV3 } from './world-v3-serialize.js';
import { CLIMB_BRIDGE_SCENES, CLIMB_RULES, CLIMB_SAFE_SCENES, CLIMB_WORLDS } from '../worlds/climb-rules.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { getHeroClass } from '../worlds/heroes.js';

export { dispatchWorldsV4 };
export const CLIMB_SNAPSHOT_LIMIT = 1024 * 1024;
const path = 'climb snapshot';
const require = (ok, reason) => check(ok, path, reason);
const between = (value, lo, hi) => Number.isSafeInteger(value) && value >= lo && value <= hi;
const sceneFields = {
  base: [], previewBoundary: [], map: ['world'], stop: ['world'],
  node: ['world', 'r'], reward: ['world', 'r'], fight: ['world', 'r', 'entryHP', 'startRng', 'combat'],
};
const grammar = {
  normal: /^(win( draft)?)?$/, elite: /^(win( draft)?)?$/,
  event: /^(event|pass|attack( (win|pass))?)?$/, shop: /^(buy )*(buy|pass)?$/,
  rest: /^(rest|pass)?$/, endpoint: /^(deliver|attack( (deliver|win( draft)?))?)?$/,
};
const arity = { buy: 2, event: 3, attack: 2, win: 1, draft: 2, rest: 2, pass: 1, deliver: 1 };

function routes(state) {
  shape(state.floors, CLIMB_WORLDS, [], path);
  const maps = {};
  for (const world of CLIMB_WORLDS) {
    const floor = state.floors[world];
    shape(floor, ['entered', 'rows', 'stopServiceUsed'], [], path);
    require(typeof floor.entered === 'boolean' && typeof floor.stopServiceUsed === 'boolean', 'floor flags');
    array(floor.rows, path, 0, floor.entered ? 11 : 0);
    const map = maps[world] = generateClimbMap(state.seed, world, CLIMB_EVENTS);
    for (const [i, row] of floor.rows.entries()) {
      shape(row, ['r', 'col', 'ops', 'firstTerminal'], [], path);
      require(row.r === i + 1 && between(row.col, 0, map.rows[i].length - 1), 'noncontiguous row or invalid column');
      const node = map.rows[i][row.col];
      array(row.ops, path, 0, node.type === 'shop' ? 6 : 3);
      for (const op of row.ops) {
        array(op, path, 1, 3);
        require(op.length === arity[op[0]] && Object.hasOwn(arity, op[0]), 'invalid receipt arity');
        if (op.length >= 2 && !(op[1] === null && ['draft', 'rest'].includes(op[0]))) id(op[1], path);
        if (op.length === 3 && op[2] !== null) id(op[2], path);
      }
      const ops = row.ops.map(([op]) => op);
      require(grammar[node.type].test(ops.join(' ')), 'invalid row receipt order');
      const fought = ['normal', 'elite'].includes(node.type) || ops.includes('attack');
      member(row.firstTerminal, [null, 'win', 'defeat'], path);
      require((!row.firstTerminal || fought) && (row.firstTerminal !== 'win' || ops.includes('win')) &&
        (!ops.includes('win') || row.firstTerminal !== null), 'invalid first terminal');
    }
  }
  return maps;
}

// The ledger omits travel, voluntary departures, extra losses, the chosen
// paid smith target and combat actions. Replay the bounded receipts in order,
// with a closure over those omitted *campaign* transitions. A candidate carries
// an HP interval (hp is its high end) and the minimum publications for that
// path. Damage in opaque combats is not a recorded receipt; outside combat,
// heals and nonlethal costs apply to both endpoints of the interval.
function replay(saved, baseline, maps, maxHp) {
  const upgrades = saved.deck.filter(card => card?.upgraded === true).map(card => card.id);
  const allowed = next => next.revision <= saved.revision && CLIMB_WORLDS.every(world =>
    !next.floors[world].entered || saved.floors[world].entered);
  const rowAt = (state, world) => state.floors[world].rows.at(-1);
  const key = ({ state, lo }) => JSON.stringify([state.scene.kind, state.scene.world, state.scene.r,
    state.hp, lo, state.gold, state.deck, state.nextCardId, state.items, ...CLIMB_WORLDS.map(world => {
      const { entered, stopServiceUsed } = state.floors[world];
      return [entered, stopServiceUsed];
    })]);
  function compact(candidates) {
    const byKey = new Map();
    for (const candidate of candidates) {
      const k = key(candidate);
      if (!byKey.has(k) || byKey.get(k).state.revision > candidate.state.revision) byKey.set(k, candidate);
    }
    return [...byKey.values()];
  }
  function closure(candidates) {
    const seen = new Map();
    const queue = [];
    function add(state, lo) {
      if (!state || !allowed(state)) return;
      const entry = { state, lo };
      const k = key(entry);
      if (seen.has(k) && seen.get(k).state.revision <= state.revision) return;
      seen.set(k, entry);
      queue.push(entry);
    }
    for (const { state, lo } of candidates) add(state, lo);
    for (const entry of queue) {
      if (seen.get(key(entry)) !== entry) continue;
      const { state, lo } = entry;
      const { kind, world, r } = state.scene;
      const row = world && rowAt(state, world);
      if (kind === 'base') add(replayClimbVerb(state, 'enter'), lo);
      else {
        const exit = replayClimbVerb(state, 'extract');
        add(exit, lo);
        // A fight may be abandoned immediately at entry HP, or after any
        // number of plays. Neither case records a terminal or a reward.
        if (kind === 'fight' && lo > 1) add({ ...exit, revision: exit.revision + 1 }, 1);
      }
      if (kind === 'stop') {
        const onward = replayClimbVerb(state, 'next-floor');
        add(onward, !state.floors.marsh.entered && onward.floors.marsh.entered ? maxHp : lo);
        if (saved.floors[world].stopServiceUsed && !state.floors[world].stopServiceUsed) {
          const { service, targets } = EXPEDITION_WORLDS[world].settled[state.chaosByWorld[world] === 0 ? 'order' : 'chaos'];
          if (service.kind === 'upgrade') {
            for (const pick of upgrades) add(replayClimbVerb(state, 'upgrade', targets[0].id, pick), lo);
          } else if (lo < maxHp) {
            const high = { ...state, hp: Math.min(state.hp, maxHp - 1) };
            add(replayClimbVerb(high, 'heal', targets[0].id), Math.min(maxHp, lo + service.amount));
          }
        }
      }
      if (kind === 'map' && row) {
        const locked = climbReachable(state).find(node => node.r === row.r);
        if (locked) add(replayClimbVerb(state, 'select-node', locked.id), lo);
      }
      if (kind === 'node') {
        const attack = row.ops.find(([op]) => op === 'attack');
        if (attack) add(replayClimbVerb(state, 'attack', attack[1]), lo);
      }
      if (kind === 'fight' && row.r === r && row.firstTerminal === 'defeat' && (state.hp < maxHp ||
          lo < maxHp || state.deck.some(card => card.id.startsWith('bound-')))) {
        add(replayClimbTerminal(state, 'defeat', 0), maxHp);
      }
    }
    return [...seen.values()];
  }

  let candidates = [{ state: baseline, lo: baseline.hp }];
  function milestone(advance) {
    candidates = compact(closure(candidates).flatMap(entry => {
      const step = advance(entry);
      return step && allowed(step.state) ? [step] : [];
    }));
    require(candidates.length, 'unreachable row receipt, cost or offer');
  }
  for (const world of CLIMB_WORLDS) {
    for (const row of saved.floors[world].rows) {
      const { r, col, firstTerminal } = row;
      const node = maps[world].rows[r - 1][col];
      const at = (state, kind) => state.scene.kind === kind && state.scene.world === world && state.scene.r === r;
      const defeat = () => milestone(({ state }) => at(state, 'fight') && { state: replayClimbTerminal(state, 'defeat', 0), lo: maxHp });
      milestone(({ state, lo }) => {
        if (state.scene.kind !== 'map' || state.scene.world !== world || state.floors[world].rows.length !== r - 1) return;
        const next = replayClimbVerb(state, 'select-node', node.id);
        return next && { state: next, lo };
      });
      if (firstTerminal === 'defeat' && ['normal', 'elite'].includes(node.type)) defeat();
      for (const [op, arg, pick] of row.ops) {
        if (op === 'win') {
          milestone(({ state }) => {
            if (!at(state, 'fight')) return;
            const high = replayClimbTerminal(state, 'victory', state.hp);
            return { state: high, lo: 1 };
          });
        } else {
          milestone(({ state, lo }) => {
            if (!at(state, op === 'draft' ? 'reward' : 'node')) return;
            const choice = op === 'event' && climbEvent(world, node.contentId).choices.find(choice => choice.id === arg);
            if (op === 'event' && (!choice || choice.effects.some(effect => effect.type === 'startSceneCombat'))) return;
            const target = op === 'deliver' ? EXPEDITION_WORLDS[world].endpoint.targets[1].id :
              choice ? choice.target : ['buy', 'attack'].includes(op) ? arg : null;
            const selection = choice ? pick : ['rest', 'draft'].includes(op) ? arg : undefined;
            const next = replayClimbVerb(state, choice ? arg : op, target, selection);
            if (!next) return;
            if (choice || (op === 'rest' && arg === null)) {
              const hpCost = choice ? choice.cost.filter(effect => effect.type === 'lose-hp').reduce((n, effect) => n + effect.amount, 0) : 0;
              const low = { ...state, hp: Math.max(lo, hpCost + 1) };
              lo = replayClimbVerb(low, choice ? arg : op, target, selection).hp;
            }
            return { state: next, lo };
          });
          if (op === 'attack' && firstTerminal === 'defeat') defeat();
        }
      }
    }
  }
  const live = saved.scene.kind === 'fight';
  const wantedHp = live ? saved.scene.entryHP : saved.hp;
  const final = closure(candidates).filter(({ state, lo }) =>
    between(wantedHp, lo, state.hp) && Object.is(saved.gold, state.gold) && saved.nextCardId === state.nextCardId &&
    ['deck', 'items', 'chaosByWorld', 'floors'].every(field => sameData(saved[field], state[field])) &&
    ['kind', 'world', 'r'].every(field => saved.scene[field] === state.scene[field]));
  require(final.length, 'ledger does not match economy, custody, route or scene');
  if (live) {
    const earliest = final.reduce((a, b) => a.state.revision <= b.state.revision ? a : b).state;
    validateFight(saved, { ...earliest, hp: wantedHp });
  }
}

const actorFields = ['id', 'hp', 'maxHp', 'block', 'statuses'];
function actor(value) {
  integer(value.block, path);
  validateStatuses(value.statuses, path);
  require(Object.values(value.statuses).every(n => n !== 0), 'zero status stack');
}

function intentBudget(def, turns, start, matches) {
  const counts = def.intents.map(({ effects }) => effects.reduce((n, effect) => n + (matches(effect) ? effect.amount ?? 1 : 0), 0));
  const len = counts.length;
  const cycles = Math.floor(turns / len) * counts.reduce((a, b) => a + b, 0);
  const tail = offset => counts.concat(counts).slice(offset, offset + turns % len).reduce((a, b) => a + b, 0);
  return cycles + (start === null ? Math.max(...counts.map((_, i) => tail(i))) : tail(start));
}

function enemyAllocations(c, encounter, opening) {
  const initial = encounter.enemies;
  const summons = encounter.summons ?? [];
  array(c.enemies, path, initial.length, summons.length && c.turn > 1 ? Infinity : initial.length);
  require(c.nextEnemyId === c.enemies.length + 1, 'enemy allocator');
  const sources = [];
  const counts = new Map();
  for (const [i, enemy] of c.enemies.entries()) {
    shape(enemy, [...actorFields, 'definition', 'intentIndex'], [], path);
    const def = initial[i] ?? summons.find(def => def.id === enemy.definition?.id);
    require(def && enemy.id === `enemy-${i + 1}` && sameData(enemy.definition, def) &&
      enemy.maxHp === def.maxHp && between(enemy.hp, 0, def.maxHp), 'enemy definition or HP');
    actor(enemy);
    const len = def.intents.length;
    const start = opening.enemies[i]?.intentIndex ?? (def.randomStart ? null : 0);
    const distance = start === null ? null : (enemy.intentIndex - start + len) % len;
    const turns = c.turn - (i < initial.length ? 1 : 2);
    require(between(enemy.intentIndex, 0, len - 1) && (start === null || (i < initial.length && enemy.hp > 0 ?
      distance === turns % len : distance <= turns)), 'enemy intent index');
    if (i >= initial.length) {
      const allocated = (counts.get(def.id) ?? 0) + 1;
      const budget = sources.reduce((n, source) => n + intentBudget(...source, e => e.type === 'summon' && e.enemyId === def.id), 0);
      require(allocated <= budget, 'summon allocation exceeds intent budget');
      counts.set(def.id, allocated);
    }
    sources.push([def, turns, start]);
  }
  require(between(c.enemies.filter(enemy => enemy.hp > 0).length, 1, Math.max(3, initial.length)), 'living enemy count');
  return cardId => sources.reduce((n, source) => n + intentBudget(...source, e => e.type === 'add-card' && e.cardId === cardId), 0);
}

const pileNames = ['hand', 'drawPile', 'discardPile', 'exhaustPile', 'powers'];
const energyOf = effects => effects.reduce((gain, effect) => gain + (effect.type === 'energy' ? effect.amount : 0), 0);

function validatePiles(c, setup, assist, budget) {
  for (const pile of pileNames) array(c[pile], path, 0, pile === 'hand' ? c.player.maxHandSize : Infinity);
  integer(c.nextTempId, path, 1);
  const owned = new Map(setup.deck.map(card => [card.id, card]));
  require(pileNames.reduce((n, pile) => n + c[pile].length, 0) === owned.size + c.nextTempId - 1, 'card pile conservation');
  const seen = new Set();
  const temps = new Map();
  const played = [];
  let actions = 0;
  for (const pile of pileNames) for (const instance of c[pile]) {
    shape(instance, ['id', 'cardId', 'upgraded'], [], path);
    require(!seen.has(instance.id), 'duplicate combat instance');
    seen.add(instance.id);
    if (owned.has(instance.id)) require(sameData(instance, owned.get(instance.id)), 'altered master or assist instance');
    else {
      const match = typeof instance.id === 'string' && /^temp-([1-9]\d*)$/.exec(instance.id);
      require(match && between(Number(match[1]), 1, c.nextTempId - 1) && instance.upgraded === false &&
        setup.cards.some(card => card.id === instance.cardId && card.type === 'status'), 'uninjectable card');
      temps.set(instance.cardId, (temps.get(instance.cardId) ?? 0) + 1);
    }
    if (instance.id === assist) require(pile === 'hand' || pile === 'exhaustPile', 'assist pile');
    const def = getCardDefinition(c, instance);
    if (pile === 'exhaustPile') require(def.flags.ethereal || (def.flags.exhaust && def.cost !== null && def.type !== 'power'), 'invalid exhausted card');
    if (pile === 'powers') require(def.type === 'power' && def.cost !== null, 'invalid power card');
    if (pile === 'powers' || (pile === 'exhaustPile' && !def.flags.ethereal)) {
      played.push(def);
      actions++;
    }
  }
  require(setup.deck.every(card => seen.has(card.id)), 'missing combat instance');
  for (const [cardId, count] of temps) {
    const cardBudget = played.reduce((n, def) => n + def.effects.reduce((sum, effect) =>
      sum + (effect.type === 'add-card' && effect.cardId === cardId ? effect.amount ?? 1 : 0), 0), 0);
    require(count <= budget(cardId) + cardBudget, 'injection exceeds intent budget');
  }
  // All energy-producing cards in w4.0 exhaust or are powers. Only a card
  // that left the playable piles can have contributed to this turn's cap.
  let cap = c.player.maxEnergy + setup.modifiers.reduce((n, { hooks }) => n + energyOf(hooks.onTurnStart ?? []) +
    (c.turn === 1 ? energyOf(hooks.onCombatStart ?? []) : 0), 0);
  for (const def of played) cap += Math.max(0, energyOf(def.effects) - (def.cost ?? 0));
  integer(c.player.energy, `${path} energy`, 0, cap);
  require(c.player.retainBlock === played.some(def => def.effects.some(effect => effect.type === 'retain-block')), 'unearned retain block');
  return actions;
}

function validateFight(saved, before) {
  const { combat: c, startRng, entryHP } = saved.scene;
  const { node, encounter, options } = climbFightOrigin(before);
  const setup = climbCombatSetup(before, node, encounter, options);
  require(sameData(startRng, setup.rng), 'wrong fight start RNG');
  shape(c, ['phase', 'turn', 'rng', 'player', 'enemies', 'nextEnemyId', 'nextTempId', 'cards', 'modifiers', 'summons', ...pileNames], [], path);
  require(c.phase === 'player' && between(c.turn, 1, saved.revision - before.revision + 1), 'combat phase or turn');
  shape(c.rng, ['state'], [], path);
  validateRngState(c.rng);
  require(sameData(c.cards, setup.cards) && sameData(c.modifiers, setup.modifiers) && sameData(c.summons, encounter.summons ?? []), 'combat catalogs or modifiers');
  shape(c.player, [...actorFields, 'maxEnergy', 'drawPerTurn', 'maxHandSize', 'energy', 'retainBlock'], [], path);
  const stats = { ...setup.player, hp: saved.hp };
  require(c.player.id === 'player' && Object.entries(stats).every(([stat, value]) => c.player[stat] === value) &&
    typeof c.player.retainBlock === 'boolean', 'player stats');
  actor(c.player);
  const opening = startClimbCombat({ ...before, hp: entryHP }, node, encounter, options).combat;
  const budget = enemyAllocations(c, encounter, opening);
  const actions = validatePiles(c, setup, options?.assistDef?.id, budget);
  require(c.turn - 1 + actions <= saved.revision - before.revision, 'not enough revisions for the combat actions');
  // At the opening publication, or before an instance has left the opening
  // piles, the saved position must be unchanged. Never replace the saved
  // mutable RNG or hand when loading a turn in progress.
  if (saved.revision === before.revision || (c.turn === 1 && !c.exhaustPile.length && !c.powers.length && !c.discardPile.length)) {
    require(sameData(c, opening), 'changed untouched opening');
  }
}

function native(state) {
  shape(state, ['schema', 'mode', 'rules', 'origin', 'campaignId', 'revision', 'seed', 'heroId', 'hp', 'gold', 'deck',
    'nextCardId', 'items', 'chaosByWorld', 'floors', 'scene'], [], path);
  require(state.rules === CLIMB_RULES, 'wrong rules');
  let baseline;
  if (state.origin?.kind === 'carry') {
    shape(state.origin, ['kind', 'v3'], [], path);
    const v3 = validateV3(state.origin.v3);
    require(CLIMB_SAFE_SCENES.includes(v3.scene.kind) && ['campaignId', 'seed', 'heroId'].every(field => state[field] === v3[field]), 'invalid carry boundary or identity');
    baseline = carryClimb(v3);
  } else {
    shape(state.origin, ['kind'], [], path);
    require(state.origin.kind === 'fresh', 'unknown origin');
    baseline = createClimb(state);
  }
  integer(state.revision, path, baseline.revision, MAX_WORLD_REVISION);
  const { maxHp } = getHeroClass(state.heroId);
  integer(state.hp, path, 1, maxHp);
  integer(state.gold, path);
  array(state.deck, path, 1, baseline.deck.length + 30);
  array(state.items, path, 0, 28);
  require(typeof state.scene?.kind === 'string' && Object.hasOwn(sceneFields, state.scene.kind), 'unknown scene');
  shape(state.scene, ['kind', ...sceneFields[state.scene.kind]], [], path);
  if (state.scene.kind === 'fight') integer(state.scene.entryHP, path, 1, maxHp);
  replay(state, baseline, routes(state), maxHp);
}

function validated(state) {
  require(state?.schema === WORLDS_SCHEMA, 'wrong schema');
  if (state.mode === 'bridge') {
    shape(state, ['schema', 'mode', 'v3'], [], path);
    require(CLIMB_BRIDGE_SCENES.includes(validateV3(state.v3).scene.kind), 'bridge requires an active expedition');
  } else {
    require(state.mode === 'climb', 'unknown mode');
    native(state);
  }
  return state;
}

export function validateClimb(state) {
  assertClimbData(state, path);
  return validated(state);
}

function checkSize(snapshot) {
  require(typeof snapshot === 'string' && snapshot.length <= CLIMB_SNAPSHOT_LIMIT &&
    new TextEncoder().encode(snapshot).length <= CLIMB_SNAPSHOT_LIMIT, 'snapshot exceeds 1 MiB UTF-8 limit or is not text');
  return snapshot;
}

export function serializeClimb(state) {
  assertClimbData(state, path);
  const snapshot = checkSize(JSON.stringify(state));
  validated(state);
  return snapshot;
}

export const deserializeClimb = snapshot => validated(JSON.parse(checkSize(snapshot)));
export function decodeWorldsV4Snapshot(snapshot) {
  const raw = JSON.parse(checkSize(snapshot));
  if (raw?.schema === WORLDS_SCHEMA) return { state: validated(raw) };
  const { state: v3, migration } = decodeV3(snapshot);
  const state = CLIMB_SAFE_SCENES.includes(v3.scene.kind) ? carryClimb(v3) : { schema: WORLDS_SCHEMA, mode: 'bridge', v3 };
  return { state, ...(migration && { migration }) };
}
