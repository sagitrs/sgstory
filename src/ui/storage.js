import { getHeroClass } from '../worlds/index.js';
import { createRun, getRunCardDefinitions } from '../engine/run.js';
import { ACTION_TYPES, PHASES } from '../engine/types.js';
import { arrivesAt, emptyFeedback, needsReveal, pendingReveal, RECENT_LIMIT } from './feedback.js';
import { deserializeState, serializeState } from '../engine/serialize.js';

export const SAVE_KEY = 'sgstory.run.v1';
export const HISTORY_LIMIT = 50;
const validHistoryEntry = entry => entry && getHeroClass(entry.heroId) && ['victory', 'defeat'].includes(entry.outcome) &&
  (typeof entry.seed === 'string' || Number.isSafeInteger(entry.seed)) &&
  ['floor', 'battlesWon', 'hp', 'maxHp', 'gold'].every(key => Number.isSafeInteger(entry[key])) &&
  ['deck', 'relics'].every(key => Array.isArray(entry[key]));

// A checksum over the exact stored snapshot binds the outer-envelope data;
// it is not a security primitive or a second source of run truth.
function snapshotKey(snapshot) {
  let hash = 2166136261;
  for (let i = 0; i < snapshot.length; i++) hash = Math.imul(hash ^ snapshot.charCodeAt(i), 16777619);
  return `${snapshot.length}:${hash >>> 0}`;
}

const integer = Number.isSafeInteger;
const natural = n => integer(n) && n >= 0;
const positive = n => natural(n) && n > 0;
const id = s => typeof s === 'string' && /^[a-z0-9][a-z0-9-]*$/i.test(s) && s.length <= 128;
const nullableId = s => s === null || id(s);
const flag = b => typeof b === 'boolean';
const scope = s => ['run', 'floor'].includes(s);
const identity = s => ['random', 'chosen'].includes(s);
const record = (value, fields, optional = {}) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => Object.hasOwn(fields, key) || Object.hasOwn(optional, key)) &&
  Object.entries(fields).every(([key, test]) => Object.hasOwn(value, key) && test(value[key])) &&
  Object.entries(optional).every(([key, test]) => !Object.hasOwn(value, key) || test(value[key]));
const combatSource = source => {
  const base = { kind: id, id };
  switch (source?.kind) {
    case 'relic': case 'blessing': return record(source, { ...base, scope, copy: positive,
      timing: value => ['onCombatStart', 'onTurnStart', 'onTurnEnd'].includes(value) });
    case 'hand': return record(source, { ...base, cardInstanceId: id, timing: value => value === 'endTurnInHand' });
    case 'card': return record(source, { ...base, cardInstanceId: id });
    case 'enemy': return record(source, { ...base, enemyInstanceId: id });
    default: return false;
  }
};

function validatedFeedback(value, snapshot, state) {
  if (!record(value, { snapshotKey: key => key === snapshotKey(snapshot), pendingId: n => n === null || positive(n),
    recent: groups => Array.isArray(groups) && groups.length <= RECENT_LIMIT })) return;
  const cards = new Set(getRunCardDefinitions(state.registry, state.heroId).map(card => card.id));
  const floor = n => state.registry.some(pack => pack.floor === n);
  const modifier = { modifierId: id, modifierFloor: floor, scope };
  const card = { cardId: key => cards.has(key), cardInstanceId: id, upgraded: flag };
  const amounts = { before: integer, after: integer };
  const hasModifier = (kind, key, n) => state.registry.some(pack => (n === undefined || pack.floor === n) &&
    pack.pools?.[kind]?.some(def => def.id === key));
  const enemies = new Set(state.registry.flatMap(pack => Object.values(pack.pools?.enemies ?? {}).flatMap(list =>
    list.flatMap(encounter => [...encounter.enemies, ...(encounter.summons ?? [])].map(enemy => enemy.id)))));
  const validSource = source => combatSource(source) && (source.kind === 'relic' || source.kind === 'blessing' ?
    hasModifier(`${source.kind}s`, source.id) : (source.kind === 'enemy' ? enemies : cards).has(source.id));
  const auto = { source: validSource };
  const variants = {
    card: [{ ...card, identity }], upgrade: [{ ...card, identity, afterUpgraded: flag }], remove: [{ ...card, identity }],
    gold: [amounts], heal: [amounts, auto], 'floor-recovery': [amounts],
    'lose-hp': [amounts, { ...auto, cause: key => ['thorns', 'poison'].includes(key) }],
    relic: [{ ...modifier, identity, count: positive }], blessing: [modifier], 'blessing-expired': [modifier],
    block: [{ ...amounts, ...auto }], energy: [{ ...amounts, ...auto }], draw: [{ ...auto, count: natural }],
    'retain-block': [auto], summon: [{ ...auto, enemyId: id }], 'enemy-hp': [{ ...auto, ...amounts, targetId: id }],
    status: [{ ...auto, ...amounts, targetId: id, status: id }],
    inject: [{ ...auto, ...card, pile: key => ['hand', 'discardPile', 'drawPile', 'exhaustPile'].includes(key) }],
  };
  const fact = entry => {
    if (!entry || !Object.hasOwn(variants, entry.operation)) return false;
    const { operation, modifierId, modifierFloor } = entry;
    const [fields, optional] = variants[operation];
    return record(entry, { operation: id, ...fields }, optional) && (!modifierId ||
      hasModifier(operation === 'relic' ? 'relics' : 'blessings', modifierId, modifierFloor));
  };
  const place = { floor, nodeId: nullableId };
  const actionType = type => Object.hasOwn(ACTION_TYPES, type);
  const action = a => record(a, { type: actionType }, { cardInstanceId: id, targetId: nullableId, nodeId: id,
    heroId: id, blessingId: id, cardId: id, choiceId: id, relicId: id }) && (a.type !== 'CHOOSE_EVENT' || id(a.choiceId));
  const onPath = ({ floor, nodeId }) => state.path.find(node => node.floor === floor && node.nodeId === nodeId);
  const sourceMatches = source => {
    const node = onPath(source);
    return node && node.contentId === source.contentId;
  };
  const group = g => record(g, { id: positive, source: s => record(s, place, { contentId: id }) && sourceMatches(s), action,
    destination: d => record(d, { ...place, phase: p => Object.values(PHASES).includes(p) }) && onPath(d),
    facts: entries => Array.isArray(entries) && entries.length > 0 && entries.every(fact) }) &&
    (g.action.type !== 'CHOOSE_EVENT' || state.registry.find(pack => pack.floor === g.source.floor).pools.events
      .find(event => event.id === g.source.contentId)?.choices.some(choice => choice.id === g.action.choiceId));
  if (!value.recent.every((g, i) => group(g) && (i === 0 || g.id > value.recent[i - 1].id))) return;
  const { recent, pendingId } = value;
  const pending = pendingReveal(value);
  if (pendingId !== null && (!pending || pending !== recent.at(-1) || !arrivesAt(pending, state) || !needsReveal(pending))) return;
  return { recent, pendingId };
}

function readSlot(storage) {
  try { return storage?.getItem(SAVE_KEY); } catch { return undefined; }
}

function decodeRun(raw) {
  let saved;
  try { if (typeof raw === 'string') saved = JSON.parse(raw); } catch { /* Keep malformed raw data for recovery. */ }
  const history = Array.isArray(saved?.history) ? saved.history.filter(validHistoryEntry).slice(0, HISTORY_LIMIT) : [];
  let state;
  try { state = deserializeState(saved?.snapshot); }
  catch { return { run: { state: createRun(), history, ...(typeof raw === 'string' && { recovery: true }) } }; }
  let feedback;
  try { feedback = validatedFeedback(saved.feedbackV1, saved.snapshot, state); } catch { /* Discard feedback only. */ }
  return {
    run: { state, history, ...(feedback?.recent.length && { feedback }) },
    repair: !feedback || !Array.isArray(saved.history) || saved.history.length !== history.length,
  };
}

export function loadRun(storage) {
  return decodeRun(readSlot(storage)).run;
}

function encodeRun(state, history, feedback) {
  const snapshot = serializeState(state);
  const feedbackV1 = { ...feedback, snapshotKey: snapshotKey(snapshot) };
  const revision = globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-');
  return JSON.stringify({ revision, snapshot, history: history.slice(0, HISTORY_LIMIT), feedbackV1 });
}

// Standalone envelope writer. The browser uses openRunSlot for guarded commits.
export function saveRun(storage, state, history, feedback = emptyFeedback()) {
  try {
    if (!storage) return false;
    storage.setItem(SAVE_KEY, encodeRun(state, history, feedback));
    return true;
  } catch {
    return false;
  }
}

export function openRunSlot(storage) {
  let expected = readSlot(storage);
  const { run, repair } = decodeRun(expected);
  let recovery = !!run.recovery;
  return {
    run,
    repair,
    unavailable: expected === undefined,
    commit(state, history, feedback, { replace = false } = {}) {
      if (expected === undefined) return 'failed'; // Never replace a slot we couldn't read.
      if (recovery && !replace) return 'recovery';
      try {
        const data = encodeRun(state, history, feedback);
        const live = readSlot(storage);
        if (live === undefined) return 'failed';
        // Exact outer-envelope comparison includes the revision. It also
        // distinguishes legacy writes, deletion and changes to corrupt data.
        if (live !== expected) return 'stale';
        storage.setItem(SAVE_KEY, data);
        expected = data;
        recovery = false;
        return 'saved';
      } catch {
        return 'failed';
      }
    },
  };
}
