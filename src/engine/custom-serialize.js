import { createCustomRun, customCommands, CUSTOM_SCHEMA, dispatchCustom, isCustomRun, MAX_CUSTOM_COMMANDS } from './custom-run.js';
import { CUSTOM_DEAL_RULES, isCanonicalPackIds, isValidCustomSelection } from './floor-pack-deal.js';
import { array, check, integer, sameData, shape } from './types.js';
import { FLOOR_PACK_VERSION } from '../worlds/floor-card-packs.js';

export const CUSTOM_SNAPSHOT_LIMIT = 1024 * 1024;
const path = 'custom snapshot';
const need = (ok, reason) => check(ok, path, reason);
const identity = ['schema', 'rules', 'catalog', 'runId', 'heroId', 'seed', 'packIds'];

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
const keyOf = wire => JSON.stringify(identity.map(field => wire[field]));
function remember(key, state, commands) {
  prefixes.delete(key);
  prefixes.set(key, { state, commands: Object.freeze(commands) });
  if (prefixes.size > maxPrefixes) prefixes.delete(prefixes.keys().next().value);
}

export function serializeCustom(state) {
  need(isCustomRun(state), 'expected an immutable Custom reducer state');
  const wire = Object.fromEntries(identity.map(field => [field, state[field]]));
  const commands = customCommands(state);
  const snapshot = checkSize(JSON.stringify({ ...wire, revision: state.revision, commands }));
  remember(keyOf(wire), state, commands);
  return snapshot;
}

export function deserializeCustom(snapshot, { cache = true } = {}) {
  const wire = JSON.parse(checkSize(snapshot));
  shape(wire, [...identity, 'revision', 'commands'], [], path);
  need(wire.schema === CUSTOM_SCHEMA && wire.rules === CUSTOM_DEAL_RULES && wire.catalog === FLOOR_PACK_VERSION,
    'unknown schema, rules or catalog');
  array(wire.packIds, path, 1, 11);
  need(isCanonicalPackIds(wire.packIds) && isValidCustomSelection(wire.packIds), 'invalid or noncanonical pack selection');
  array(wire.commands, path, 0, MAX_CUSTOM_COMMANDS);
  integer(wire.revision, path, 0, MAX_CUSTOM_COMMANDS);
  need(wire.revision === wire.commands.length, 'revision does not match command count');
  const key = keyOf(wire);
  const prefix = cache ? prefixes.get(key) : null;
  const matches = prefix && prefix.commands.length <= wire.commands.length &&
    prefix.commands.every((op, i) => sameData(op, wire.commands[i]));
  // With no exact in-memory prefix, replay from the same starter as live play.
  let state = matches ? prefix.state : createCustomRun(wire);
  for (let i = state.revision; i < wire.commands.length; i++) state = dispatchCustom(state, wire.commands[i]);
  if (cache) remember(key, state, customCommands(state));
  return state;
}

export function isCustomSuccessor(prior, next) {
  if (!isCustomRun(prior) || !isCustomRun(next) || next.revision !== prior.revision + 1 || keyOf(prior) !== keyOf(next)) return false;
  const commands = customCommands(next);
  return customCommands(prior).every((op, i) => sameData(op, commands[i]));
}
