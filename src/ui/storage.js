import { getHeroClass } from '../worlds/index.js';
import { createRun } from '../engine/run.js';
import { deserializeState, serializeState } from '../engine/serialize.js';

export const SAVE_KEY = 'sgstory.run.v1';
const HISTORY_LIMIT = 50;
const validHistoryEntry = entry => entry && getHeroClass(entry.heroId) && ['victory', 'defeat'].includes(entry.outcome) &&
  (typeof entry.seed === 'string' || Number.isSafeInteger(entry.seed)) &&
  ['floor', 'battlesWon', 'hp', 'maxHp', 'gold'].every(key => Number.isSafeInteger(entry[key])) &&
  ['deck', 'relics'].every(key => Array.isArray(entry[key]));

export function loadRun(storage) {
  let saved;
  try { saved = JSON.parse(storage?.getItem(SAVE_KEY)); } catch { /* Storage may be unavailable. */ }
  const history = Array.isArray(saved?.history) ? saved.history.filter(validHistoryEntry).slice(0, HISTORY_LIMIT) : [];
  try { return { state: deserializeState(saved?.snapshot), history }; }
  catch { return { state: createRun(), history }; }
}

export function saveRun(storage, state, history) {
  try {
    if (!storage) return false;
    storage.setItem(SAVE_KEY, JSON.stringify({ snapshot: serializeState(state), history: history.slice(0, HISTORY_LIMIT) }));
    return true;
  } catch {
    return false;
  }
}
