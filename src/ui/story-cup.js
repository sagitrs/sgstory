import { G1c, G2c, cupPairForGameId, isCupGameId } from '../engine/cup-version.js';
import { cupRuleOptionCopy } from './table-labels.js';

export const DEFAULT_STORY_CUP = G2c;
export const normalizeStoryCup = (gameId = DEFAULT_STORY_CUP) => cupPairForGameId(gameId).gameId;
export const storyCupOptions = locale => [G2c, G1c].map(id => cupRuleOptionCopy(id, locale));

// Only new identities take defaults. Journal restore always uses the recorded options.
export function buildStoryStartOptions({ rules = 'arc/2', start, cupGameId }) {
  if (rules !== 'arc/2' || !['quick', 'camp'].includes(start)) throw new TypeError('cupVersionConflict');
  return { rules, startCup: start === 'quick' ? normalizeStoryCup(cupGameId) : null };
}

function mainDeparture(command) {
  return command?.type === 'VERB' && command.verbId === 'embark' &&
    ['tower:21', 'tower:22', 'tower:23'].includes(command.entityId) &&
    command.selection?.routeKind === 'chronicle';
}

// Check the verified state before decorating a draft. quoteArc remains the
// authority for the loadout, confirmation and final stamped command.
export function isEligibleBridgeEmbark(state, command) {
  return mainDeparture(command) && (state?.schema === 'worlds/9' && state.rules === 'arc/1' ||
    state?.schema === 'worlds/10' && state.rules === 'arc/2') &&
    state.actor?.activeLeg === null && !state.meta?.pending && state.meta?.nextDepth === command.entityId;
}

export function attachEmbarkCupGameId(command, cupGameId) {
  if (!mainDeparture(command)) {
    if (Object.hasOwn(command, 'cupGameId')) throw new TypeError('cupVersionConflict');
    return command;
  }
  return { ...command, cupGameId: normalizeStoryCup(cupGameId) };
}

const consumed = new WeakMap();
const validGeneration = n => n === null || Number.isSafeInteger(n) && n >= 0;
export function consumeBootIntent(intent) {
  if (!intent || !Object.isFrozen(intent) || intent.singleUse !== true || intent.rules !== 'arc/2' ||
      !isCupGameId(intent.cupGameId)) return false;
  const { signal, generations, routeToken, intentId } = intent;
  if (!(signal instanceof AbortSignal) || signal.aborted || !generations || !Object.isFrozen(generations) ||
      !validGeneration(generations.v1) || !validGeneration(generations.v2) || intent.generation !== generations.v1 ||
      typeof routeToken !== 'string' || !routeToken || typeof intentId !== 'string' || !intentId ||
      typeof intent.isCurrent !== 'function' || intent.isCurrent() !== true) return false;
  // Copies of the same request under this mount must not get another turn.
  if (!consumed.has(signal)) consumed.set(signal, new Set());
  const ids = consumed.get(signal);
  if (ids.has(intentId)) return false;
  ids.add(intentId);
  return true;
}
