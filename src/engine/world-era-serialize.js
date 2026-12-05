import { array, check, COMBAT_PHASES, id, integer, member, sameData, shape, unique } from './types.js';
import { carryClimb } from './world-climb.js';
import { deserializeClimb, decodeWorldsV4Snapshot, serializeClimb } from './world-climb-serialize.js';
import { serializeWorlds as serializeV3, validateWorlds as validateV3 } from './world-v3-serialize.js';
import { assertEraData } from './world-era-events.js';
import { endEraTurn, playEraCard, startEraCombat } from './world-era-combat.js';
import { eraNodesAt } from './world-era-map.js';
import { carryEra, createEra, currentEraEvent, dispatchWorldsV5, eraBoundaryPublication, eraDestinations, eraFightOrigin,
  isSafeEraCarry, legalEraSelection, replayEraTerminal, replayEraVerb } from './world-era.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { CLIMB_BRIDGE_SCENES } from '../worlds/climb-rules.js';
import { DELIVERY_GOODS, DISTRICT_ADDRESSES, ERA_RULES, ERA_SCHEMA, ERA_WORLDS, eraPeacefulSite, isContestedEra, MAX_ERA_INPUTS } from '../worlds/era-rules.js';
import { MAX_WORLD_REVISION } from './world-expedition.js';

export { dispatchWorldsV5 };
export const ERA_SNAPSHOT_LIMIT = 1024 * 1024;
const path = 'era snapshot';
const require = (ok, reason) => check(ok, path, reason);
const within = (n, lo, hi) => Number.isSafeInteger(n) && n >= lo && n <= hi;
const live = 'fight';
const sceneFields = {
  base: [], previewBoundary: [], junction: ['world'], district: ['world', 'address'], map: ['visit'],
  node: ['visit', 'r'], reward: ['visit', 'r'], fight: ['visit', 'r', 'entryHP', 'startRng', 'inputs'],
};
const fields = ['schema', 'rules', 'mode', 'origin', 'campaignId', 'revision', 'seed', 'heroId', 'hp', 'maxHP',
  'gold', 'deck', 'nextCardId', 'items', 'stars', 'visits', 'scene'];
const arity = { buy: 2, event: 3, attack: 2, win: 1, draft: 2, rest: 2, pass: 1, deliver: 1, freight: 2 };
const grammar = {
  normal: /^(win( draft)?)?$/, elite: /^(win( draft)?)?$/,
  event: /^(event|pass|attack( (win|pass))?)?$/, shop: /^(buy )*(buy|pass)?$/,
  rest: /^(rest|pass)?$/, endpoint: /^(deliver|attack( (deliver|win( draft)?))?)?$/,
  transit: /^(freight( (deliver|attack( (win|deliver))?))?|attack( (win|deliver|freight( (win|deliver))?))?|deliver)$/,
  district: /^event$/, service: /^event$/,
};
const contested = kind => kind === 'route' || kind === 'transit';
const scheduled = type => type === 'normal' || type === 'elite';
const attack = row => row?.ops.find(([op]) => op === 'attack')?.[1];
const tail = state => state.visits[state.scene.visit]?.rows.at(-1);

function checkSize(snapshot) {
  require(typeof snapshot === 'string' && snapshot.length <= ERA_SNAPSHOT_LIMIT &&
    new TextEncoder().encode(snapshot).length <= ERA_SNAPSHOT_LIMIT, 'snapshot exceeds 1 MiB UTF-8 limit or is not text');
  return snapshot;
}

function receipts(saved, baseline) {
  // Even after a carry, every upward transit burns at least 20G, and every
  // reverse Duel must be paid for by an earlier upward move or by initial stars.
  array(saved.visits, path, 0, 10 + 7 + 12 + 2 * Math.floor((baseline.gold + 3109) / 20));
  return saved.visits.map(visit => {
    shape(visit, ['world', 'star', 'kind', 'rows', 'address'], [], path);
    const { world, star, kind, rows, address } = visit;
    member(world, ERA_WORLDS, path);
    member(kind, ['route', 'transit', 'district', 'service'], path);
    if (contested(kind)) require(isContestedEra(star), 'contested visit requires contested star');
    if (kind === 'district') require(world === 'kiln' && star === 0 && DISTRICT_ADDRESSES.includes(address), 'invalid district address');
    else require(address === null, 'unexpected address');
    if (kind === 'service') require(eraPeacefulSite(world, star), 'invalid service star');
    array(rows, path, 1, kind === 'route' ? 11 : 1);
    return rows.map((row, index) => {
      shape(row, ['r', 'col', 'ops', 'firstTerminal'], [], path);
      const r = kind === 'route' ? index + 1 : kind === 'transit' ? 11 : 0;
      require(row.r === r, 'invalid row index');
      const node = r ? eraNodesAt(saved.seed, world, star, r)[row.col] : null;
      require(r ? Number.isInteger(row.col) && node : row.col === 0, 'invalid column');
      const type = kind === 'route' ? node.type : kind;
      array(row.ops, path, 0, type === 'shop' ? 6 : 3);
      for (const op of row.ops) {
        array(op, path, 1, 3);
        require(Object.hasOwn(arity, op[0]) && op.length === arity[op[0]], 'invalid receipt arity');
        if (op.length > 1 && !(op[1] === null && ['rest', 'draft'].includes(op[0]))) id(op[1], path);
        if (op[0] === 'event') require(legalEraSelection(op[2]), 'invalid event selection');
      }
      const ops = row.ops.map(([op]) => op);
      require(grammar[type].test(ops.join(' ')), 'invalid row receipt order');
      const fought = scheduled(node?.type) || ops.includes('attack');
      member(row.firstTerminal, [null, 'win', 'defeat'], path);
      require((!row.firstTerminal || fought) && (row.firstTerminal !== 'win' || ops.includes('win')) &&
        (!ops.includes('win') || row.firstTerminal !== null), 'invalid first terminal');
      return node;
    });
  });
}

function sceneShape(scene, visitCount, maxHp) {
  const { kind } = scene ?? {};
  require(typeof kind === 'string' && Object.hasOwn(sceneFields, kind), 'unknown scene');
  shape(scene, ['kind', ...sceneFields[kind]], [], path);
  if (Object.hasOwn(scene, 'world')) member(scene.world, ERA_WORLDS, path);
  if (kind === 'district') member(scene.address, [null, ...DISTRICT_ADDRESSES], path);
  if (Object.hasOwn(scene, 'visit')) integer(scene.visit, path, 0, visitCount - 1);
  if (Object.hasOwn(scene, 'r')) integer(scene.r, path, 1, 11);
  if (kind !== live) return;
  shape(scene.startRng, ['state'], [], path);
  integer(scene.startRng.state, path, 0, 0xffffffff);
  integer(scene.entryHP, path, 1, maxHp);
  // The 1024th accepted input either settles the fight or retires it.
  array(scene.inputs, path, 0, MAX_ERA_INPUTS - 1);
  for (const input of scene.inputs) {
    array(input, path, 1, 3);
    require(input[0] === 'end' && input.length === 1 || input[0] === 'play' && input.length === 3, 'invalid combat input');
    if (input[0] === 'play') {
      id(input[1], path);
      if (input[2] !== null) id(input[2], path);
    }
  }
}

// Replay copies the economic prefix using the reducer. Opaque completed fights
// and unlogged retreats can lower HP; only printed heals and defeat can raise
// it. A candidate retains [lo, state.hp] and the minimum revision to reach it.
function replay(saved, baseline, nodes) {
  const isLive = saved.scene.kind === live;
  const budget = saved.revision - (isLive ? saved.scene.inputs.length : 0);
  const allowed = state => state && state.revision <= budget;
  const key = ({ state, lo }) => JSON.stringify([state.scene.kind, state.scene.world, state.scene.address,
    state.scene.visit, state.scene.r, state.hp, lo, state.gold, state.deck, state.nextCardId, state.items]);
  function compact(entries) {
    const seen = new Map();
    for (const entry of entries) {
      if (!allowed(entry?.state)) continue;
      const k = key(entry);
      if (!seen.has(k) || seen.get(k).state.revision > entry.state.revision) seen.set(k, entry);
    }
    return [...seen.values()];
  }
  function closure(entries, focus) {
    const seen = new Map(), queue = [];
    function add(state, lo) {
      if (!allowed(state)) return;
      const entry = { state, lo };
      const k = key(entry);
      if (seen.has(k) && seen.get(k).state.revision <= state.revision) return;
      seen.set(k, entry);
      queue.push(entry);
    }
    entries.forEach(({ state, lo }) => add(state, lo));
    for (const entry of queue) {
      if (seen.get(key(entry)) !== entry) continue;
      const { state, lo } = entry;
      const { scene } = state;
      const row = tail(state);
      if (scene.kind !== 'base') {
        const exit = replayEraVerb(state, 'extract');
        add(exit, lo);
        if (scene.kind === live && lo > 1) add({ ...exit, revision: exit.revision + 1 }, 1);
      }
      if (['base', 'previewBoundary', 'district', 'junction'].includes(scene.kind)) {
        for (const world of eraDestinations(state)) {
          if (scene.kind === 'base' || world === focus.world || world === saved.scene.world || world === 'preview') {
            add(replayEraVerb(state, 'travel', world), lo);
          }
        }
      }
      if (scene.kind === 'district') {
        const address = focus.address ?? null;
        if (scene.address !== address) add(replayEraVerb(state, 'address', address), lo);
      }
      if (scene.kind === 'map' && row &&
          !row.ops.some(([op]) => ['draft', 'event', 'rest', 'pass', 'deliver', 'win'].includes(op))) {
        const { world, star } = state.visits[scene.visit];
        const node = eraNodesAt(state.seed, world, star, row.r)[row.col];
        add(replayEraVerb(state, 'select-node', node.id), lo);
      }
      if (scene.kind === 'node' && attack(row) && !row.ops.some(([op]) => ['win', 'pass', 'deliver'].includes(op))) {
        add(replayEraVerb(state, 'attack', attack(row)), lo);
      }
      if (scene.kind === live && row.firstTerminal === 'defeat') {
        add(replayEraTerminal(state, COMBAT_PHASES.DEFEAT, 0), state.maxHP);
      }
    }
    return [...seen.values()];
  }

  let candidates = [{ state: baseline, lo: baseline.hp }];
  function advance(fn, focus, entries = candidates) {
    return compact(closure(entries, focus).map(fn));
  }
  function milestone(fn, focus) {
    candidates = advance(fn, focus);
    require(candidates.length, 'unreachable era receipt, cost or offer');
  }
  function choiceStep({ state, lo }, verb, target, selection, service = false) {
    const high = service ? { ...state, hp: Math.min(state.hp, state.maxHP - 1) } : state;
    if (lo > high.hp) return;
    const next = replayEraVerb(high, verb, target, selection);
    if (!next) return;
    // Costs only impose a lower bound. Monotone heal/cost composition gives
    // the image of the interval; find the first legal HP via the same plan.
    const hpCost = (currentEraEvent(state)?.choices.find(choice => choice.id === verb)?.cost ?? [])
      .filter(effect => effect.type === 'lose-hp')
      .reduce((loss, effect) => loss + effect.amount * (effect.perRemoval ? selection?.remove?.length ?? 0 : 1), 0);
    const low = replayEraVerb({ ...state, hp: Math.max(lo, hpCost + 1) }, verb, target, selection);
    if (!low) return;
    return { state: next, lo: low.hp };
  }

  for (const [index, visit] of saved.visits.entries()) {
    const { world, star, kind, rows, address } = visit;
    const focus = { world, address };
    if (!contested(kind)) {
      milestone(entry => {
        const { state } = entry;
        if (state.visits.length !== index || state.scene.world !== world || state.stars[world] !== star) return;
        const [, verb, selection] = rows[0].ops[0];
        if (kind === 'district') {
          if (state.scene.kind !== 'district' || state.scene.address !== address) return;
          const choice = currentEraEvent(state)?.choices.find(choice => choice.id === verb);
          if (choice) return choiceStep(entry, verb, choice.target, selection);
        } else if (state.scene.kind === 'junction' && verb === 'heal' && selection === null) {
          const target = eraPeacefulSite(world, star).targets.find(target => target.entityKind === 'character');
          return choiceStep(entry, verb, target.id, null, true);
        }
      }, focus);
      continue;
    }
    for (const [i, row] of rows.entries()) {
      const node = nodes[index][i];
      const at = (state, sceneKind) => state.scene.kind === sceneKind && state.scene.visit === index && state.scene.r === row.r;
      const terminal = (entry, phase) => {
        const { state } = entry;
        if (!at(state, live)) return;
        const next = replayEraTerminal(state, phase, phase === COMBAT_PHASES.VICTORY ? state.hp : 0);
        return { state: next, lo: phase === COMBAT_PHASES.VICTORY ? 1 : state.maxHP };
      };
      const defeat = () => milestone(entry => terminal(entry, COMBAT_PHASES.DEFEAT), focus);
      if (kind === 'route') {
        milestone(({ state, lo }) => {
          if (i === 0 ? !(state.scene.kind === 'junction' && state.scene.world === world &&
            state.visits.length === index && state.stars[world] === star) :
            !(state.scene.kind === 'map' && state.scene.visit === index && state.visits[index].rows.length === i)) return;
          const next = replayEraVerb(state, 'select-node', node.id);
          if (next) return { state: next, lo: i === 0 && world === 'marsh' && !baseline.origin.boundary?.floors.marsh.entered &&
            !state.visits.some(visit => visit.world === 'marsh') ? next.maxHP : lo };
        }, focus);
        if (row.firstTerminal === 'defeat' && scheduled(node.type)) defeat();
      }
      function verbStep(entry, op, arg, selection, opening) {
        const { state } = entry;
        if (opening ? !(state.scene.kind === 'junction' && state.scene.world === world && state.visits.length === index &&
          state.stars[world] === star) : !at(state, op === 'draft' ? 'reward' : 'node')) return;
        const choice = op === 'event' && currentEraEvent(state)?.choices.find(choice => choice.id === arg);
        if (op === 'event' && !choice) return;
        const target = op === 'deliver' ? EXPEDITION_WORLDS[world].endpoint.targets[1].id : choice ? choice.target :
          ['attack', 'buy', 'freight'].includes(op) ? arg : null;
        const result = choiceStep(entry, choice ? arg : op, target, choice ? selection : ['rest', 'draft'].includes(op) ? arg : null);
        // A junction command must actually open the intended transit, not a
        // shop or terminal service; final comparison also verifies every op.
        if (opening && result?.state.visits[index]?.kind !== 'transit') return;
        return result;
      }
      for (let j = 0; j < row.ops.length; j++) {
        const [op, arg, selection] = row.ops[j];
        const opening = kind === 'transit' && j === 0;
        if (op === 'win') milestone(entry => terminal(entry, COMBAT_PHASES.VICTORY), focus);
        else if (op === 'freight' && row.ops[j + 1]?.[0] === 'deliver') {
          // Freight+tribute may be one atomic publication, or two with an
          // intervening Extract. Both paths produce the same pair of receipts.
          const atomic = advance(entry => arg === DELIVERY_GOODS[world].id && !entry.state.items.includes(arg) ?
            verbStep(entry, 'deliver', null, null, opening) : null, focus);
          const bought = advance(entry => verbStep(entry, op, arg, selection, opening), focus);
          const separate = advance(entry => verbStep(entry, 'deliver', null, null, false), focus, bought);
          candidates = compact([...atomic, ...separate]);
          require(candidates.length, 'unreachable freight or delivery');
          j++;
        } else if (op === 'draft' && row.r === 11 && arg === null) {
          const normal = advance(entry => verbStep(entry, op, arg, selection, false), focus);
          // Skip & travel resolves the endpoint draft in the same publication.
          const skipped = closure(candidates, focus).flatMap(({ state, lo }) => at(state, 'reward') ?
            eraDestinations(state).flatMap(destination => {
              const next = replayEraVerb(state, 'skip-travel', destination);
              return next ? [{ state: next, lo }] : [];
            }) : []);
          candidates = compact([...normal, ...skipped]);
          require(candidates.length, 'unreachable endpoint draft');
        } else {
          milestone(entry => verbStep(entry, op, arg, selection, opening), focus);
          if (op === 'attack' && row.firstTerminal === 'defeat') defeat();
        }
      }
    }
  }
  const { scene } = saved;
  const wantedHP = isLive ? scene.entryHP : saved.hp;
  const focus = { world: scene.world, address: scene.address };
  const matches = closure(candidates, focus).filter(({ state, lo }) => within(wantedHP, lo, state.hp) &&
    ['kind', 'world', 'address', 'visit', 'r'].every(field => state.scene[field] === scene[field]) &&
    ['maxHP', 'gold', 'nextCardId'].every(field => state[field] === saved[field]) &&
    ['deck', 'items', 'stars', 'visits'].every(field => sameData(state[field], saved[field])));
  require(matches.length, 'ledger does not match economy, custody, visits or scene');
  if (!isLive) return scene;
  return reconstruct(saved, matches[0].state);
}

function reconstruct(saved, before) {
  const { entryHP, startRng, inputs } = saved.scene;
  const { node, encounter, options } = eraFightOrigin(before);
  let projection = startEraCombat({ ...before, hp: entryHP }, node, encounter, options);
  require(sameData(startRng, projection.startRng), 'wrong fight start RNG');
  require(projection.combat.phase === COMBAT_PHASES.PLAYER, 'fight opening already settled');
  for (const [op, instance, target] of inputs) {
    projection = op === 'end' ? endEraTurn(projection) : playEraCard(projection, instance, target, saved.items);
    require(projection.combat.phase === COMBAT_PHASES.PLAYER, 'fight input prefix already settled');
  }
  require(saved.hp === projection.combat.player.hp, 'live fight HP does not match replay');
  return { ...saved.scene, combat: projection.combat, sidecar: projection.sidecar };
}

function native(saved) {
  shape(saved, fields, [], path);
  require(saved.schema === ERA_SCHEMA && saved.rules === ERA_RULES && saved.mode === 'eras', 'wrong schema, rules or mode');
  let baseline;
  if (saved.origin?.kind === 'carry4') {
    shape(saved.origin, ['kind', 'boundary'], [], path);
    const boundary = deserializeClimb(JSON.stringify(saved.origin.boundary));
    require(['campaignId', 'heroId', 'seed'].every(key => saved[key] === boundary[key]), 'carry identity mismatch');
    baseline = carryEra(boundary);
  } else {
    shape(saved.origin, ['kind'], [], path);
    require(saved.origin.kind === 'fresh', 'unknown origin');
    baseline = createEra(saved);
  }
  integer(saved.revision, path, baseline.revision, MAX_WORLD_REVISION);
  integer(saved.maxHP, path, baseline.maxHP, baseline.maxHP + 24);
  integer(saved.hp, path, 1, saved.maxHP);
  integer(saved.gold, path, 0, baseline.gold + 3109);
  integer(saved.nextCardId, path, baseline.nextCardId, baseline.nextCardId + 110);
  array(saved.deck, path, 5, baseline.deck.length + 110);
  array(saved.items, path, 0, 37);
  unique(saved.items, path);
  shape(saved.stars, ERA_WORLDS, [], path);
  ERA_WORLDS.forEach(world => integer(saved.stars[world], path, 0, 6));
  const nodes = receipts(saved, baseline);
  sceneShape(saved.scene, saved.visits.length, saved.maxHP);
  return { ...saved, scene: replay(saved, baseline, nodes) };
}

export function deserializeEra(snapshot) {
  return native(JSON.parse(checkSize(snapshot)));
}

function validateRuntime(state) {
  if (state?.scene?.kind !== live) return native(state);
  const { combat, sidecar, ...scene } = state.scene;
  const checked = native({ ...state, scene });
  require(sameData(combat, checked.scene.combat) && sameData(sidecar, checked.scene.sidecar), 'runtime fight differs from replay');
  return state;
}

export function validateEra(state) {
  assertEraData(state, path);
  return validateRuntime(state);
}

export function serializeEra(state) {
  assertEraData(state, path);
  const boundary = eraBoundaryPublication(state);
  if (boundary) {
    require(sameData(carryEra(boundary.schema === 'worlds/4' ? boundary : carryClimb(boundary)), state), 'changed legacy publication');
    return boundary.schema === 'worlds/4' ? serializeClimb(boundary) : serializeV3(boundary);
  }
  if (state?.mode === 'bridge4') {
    shape(state, ['schema', 'mode', 'v4'], [], path);
    require(state.schema === 'worlds/4' && !isSafeEraCarry(state.v4), 'invalid v4 bridge');
    return serializeClimb(state.v4);
  }
  if (state?.mode === 'bridge') {
    shape(state, ['schema', 'mode', 'v3'], [], path);
    require(state.schema === 'worlds/3' && CLIMB_BRIDGE_SCENES.includes(validateV3(state.v3).scene.kind), 'invalid v3 bridge');
    return serializeV3(state.v3);
  }
  let wire = state;
  if (state?.scene?.kind === live) {
    const { combat, sidecar, ...scene } = state.scene;
    wire = { ...state, scene };
  }
  const snapshot = checkSize(JSON.stringify(wire));
  validateRuntime(state);
  return snapshot;
}

export function decodeWorldsV5Snapshot(snapshot) {
  const raw = JSON.parse(checkSize(snapshot));
  if (raw?.schema === ERA_SCHEMA) return { state: native(raw) };
  const { state: v4, migration } = decodeWorldsV4Snapshot(snapshot);
  const state = isSafeEraCarry(v4) ? carryEra(v4) : raw?.schema !== 'worlds/4' && v4.mode === 'bridge' ?
    { schema: 'worlds/3', mode: 'bridge', v3: v4.v3 } : { schema: 'worlds/4', mode: 'bridge4', v4 };
  return { state, ...(migration && { migration }) };
}
