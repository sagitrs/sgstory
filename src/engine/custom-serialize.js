import { createCustomRun, customCommands, CUSTOM_SCHEMA, dispatchCustom, isCustomRun, isMix, isSandboxRun,
  isSandboxV2, MAX_CUSTOM_COMMANDS, normalizeSandboxLoot,
  SANDBOX_MIX_RULES, SANDBOX_MIX_SCHEMA, SANDBOX_MIX_RULES_V2, SANDBOX_MIX_SCHEMA_V2 } from './custom-run.js';
import { CUSTOM_DEAL_RULES, isCanonicalPackIds, isValidCustomSelection } from './floor-pack-deal.js';
import { array, check, integer, sameData, shape } from './types.js';
import { normalizeLab } from './lab-run-policy.js';
import { instantPlaytestPrinting, normalizeSandboxPool, SANDBOX_DEAL_RULES, SANDBOX_SCHEMA,
  SANDBOX_DEAL_RULES_V2, SANDBOX_SCHEMA_V2 } from './sandbox-deal.js';
import { ENCOUNTER_CATALOG_VERSION, ENCOUNTER_KINDS } from '../worlds/encounter-catalog.js';
import { CUSTOM_LAB_RULES, CUSTOM_LAB_SCHEMA, LAB_CATALOG_VERSION } from '../worlds/lab-catalog.js';
import { TRAVELER_JOB_CATALOG } from '../worlds/traveler-jobs.js';
import { FLOOR_PACK_VERSION } from '../worlds/floor-card-packs.js';

export const CUSTOM_SNAPSHOT_LIMIT = 1024 * 1024;
const path = 'custom snapshot';
const need = (ok, reason) => check(ok, path, reason);
const eraIdentity = ['schema', 'rules', 'catalog', 'runId', 'heroId', 'seed', 'packIds'];
const labIdentity = ['schema', 'rules', 'catalog', 'labCatalog', 'runId', 'heroId', 'seed', 'packIds', 'lab'];
const sandboxIdentity = ['schema', 'rules', 'catalog', 'labCatalog', 'runId', 'heroId', 'seed', 'pool', 'lab'];
const mixIdentity = [...sandboxIdentity, 'jobCatalog', 'loot'];
const formats = new Map([
  [CUSTOM_SCHEMA, { rules: CUSTOM_DEAL_RULES, identity: eraIdentity }],
  [CUSTOM_LAB_SCHEMA, { rules: CUSTOM_LAB_RULES, identity: labIdentity }],
  [SANDBOX_SCHEMA, { rules: SANDBOX_DEAL_RULES, identity: sandboxIdentity }],
  [SANDBOX_MIX_SCHEMA, { rules: SANDBOX_MIX_RULES, identity: mixIdentity }],
  [SANDBOX_SCHEMA_V2, { rules: SANDBOX_DEAL_RULES_V2, identity: [...sandboxIdentity, 'cupGameId'] }],
  [SANDBOX_MIX_SCHEMA_V2, { rules: SANDBOX_MIX_RULES_V2, identity: [...mixIdentity, 'cupGameId'] }],
]);
const identity = wire => formats.get(wire.schema).identity;

export class UnsupportedCustomFormat extends TypeError {}

function checkSize(snapshot) {
  need(typeof snapshot === 'string' && snapshot.length <= CUSTOM_SNAPSHOT_LIMIT &&
    new TextEncoder().encode(snapshot).length <= CUSTOM_SNAPSHOT_LIMIT, 'snapshot exceeds 1 MiB UTF-8 limit or is not text');
  return snapshot;
}

// Only reducer-produced, frozen states go in the cache. Check the exact
// journal prefix, not a checksum or a claimed run identity/revision alone.
// One latest entry per identity, bounded by insertion order, never by time.
const prefixes = new Map();
const maxPrefixes = 8;
const keyOf = wire => JSON.stringify(identity(wire).flatMap(field => {
  if (field === 'loot') return [[wire.loot.jobIds, wire.loot.includeLocal]];
  if (field === 'pool') return ENCOUNTER_KINDS.map(kind => wire.pool[kind]);
  if (field === 'lab') return [wire.lab === null ? null : [wire.lab.mechanicIds, wire.lab.openingSamples, wire.lab.curseStress]];
  return [wire[field]];
}));
function remember(key, state, commands) {
  prefixes.delete(key);
  prefixes.set(key, { state, commands: Object.freeze(commands) });
  if (prefixes.size > maxPrefixes) prefixes.delete(prefixes.keys().next().value);
}

function encodeSnapshot(state, commands) {
  const wire = Object.fromEntries(identity(state).map(field => [field, state[field]]));
  return checkSize(JSON.stringify({ ...wire, revision: state.revision, commands }));
}

export function serializeCustom(state) {
  need(isCustomRun(state), 'expected an immutable Custom reducer state');
  const commands = customCommands(state);
  const snapshot = encodeSnapshot(state, commands);
  remember(keyOf(state), state, commands);
  return snapshot;
}

function parseSnapshot(snapshot) {
  const wire = JSON.parse(checkSize(snapshot));
  const format = formats.get(wire?.schema);
  if (!format || wire.rules !== format.rules) throw new UnsupportedCustomFormat('custom snapshot: unknown schema or rules');
  return wire;
}

// A damaged journal can only use legacy replacement if its format is known.
export function isLegacyCustomSnapshot(snapshot) {
  try { return !isSandboxV2(parseSnapshot(snapshot)); } catch { return false; }
}

export function deserializeCustom(snapshot, { cache = true } = {}) {
  const wire = parseSnapshot(snapshot);
  const isLab = wire.schema === CUSTOM_LAB_SCHEMA;
  shape(wire, [...identity(wire), 'revision', 'commands'], [], path);
  const instantPlaytest = isSandboxRun(wire) && Boolean(instantPlaytestPrinting(wire.pool));
  if (isSandboxRun(wire)) {
    need(wire.catalog === ENCOUNTER_CATALOG_VERSION, 'unknown sandbox catalog');
    if (isMix(wire)) {
      need(wire.jobCatalog === TRAVELER_JOB_CATALOG, 'unknown job catalog');
      normalizeSandboxLoot(wire.loot);
    }
    need(wire.labCatalog === (wire.lab === null ? null : LAB_CATALOG_VERSION), 'invalid sandbox Lab catalog');
    if (wire.lab !== null) normalizeLab(wire.lab, { canonical: true });
    normalizeSandboxPool(wire.pool, { canonical: true, instantPlaytest });
  } else {
    need(wire.catalog === FLOOR_PACK_VERSION && (!isLab || wire.labCatalog === LAB_CATALOG_VERSION),
      'unknown schema, rules or catalog');
    if (isLab) normalizeLab(wire.lab, { canonical: true });
    array(wire.packIds, path, 1, 11);
    need(isCanonicalPackIds(wire.packIds) && isValidCustomSelection(wire.packIds), 'invalid or noncanonical pack selection');
  }
  array(wire.commands, path, 0, MAX_CUSTOM_COMMANDS);
  integer(wire.revision, path, 0, MAX_CUSTOM_COMMANDS);
  need(wire.revision === wire.commands.length, 'revision does not match command count');
  const key = keyOf(wire);
  const prefix = cache ? prefixes.get(key) : null;
  const matches = prefix && prefix.commands.length <= wire.commands.length &&
    prefix.commands.every((op, i) => sameData(op, wire.commands[i]));
  // With no exact in-memory prefix, replay from the same starter as live play.
  const { revision, commands, ...initial } = wire;
  let state = matches ? prefix.state : createCustomRun(initial, { instantPlaytest });
  for (let i = state.revision; i < revision; i++) state = dispatchCustom(state, commands[i]);
  const journal = customCommands(state);
  if (isSandboxV2(wire)) need(encodeSnapshot(state, journal) === snapshot, 'noncanonical sandbox snapshot');
  if (cache) remember(key, state, journal);
  return state;
}

export function isCustomSuccessor(prior, next) {
  if (!isCustomRun(prior) || !isCustomRun(next) || next.revision !== prior.revision + 1 || keyOf(prior) !== keyOf(next)) return false;
  const commands = customCommands(next);
  return customCommands(prior).every((op, i) => sameData(op, commands[i]));
}
