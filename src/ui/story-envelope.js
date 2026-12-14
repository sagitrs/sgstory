import { HAMLET_SNAPSHOT_LIMIT, sha256Hex } from '../engine/hamlet-serialize.js';

export { HAMLET_SNAPSHOT_LIMIT, sha256Hex };
export { arcPageKey, baseKey as arcBaseKey, pageKey as arcPageKeyV2 } from '../engine/arc-journal.js';
// Keep the slot name available without importing the legacy Worlds codec.
export const WORLDS_SAVE_KEY = 'sgstory.worlds.v1';
export const WORLDS_SAVE_KEY_V2 = 'sgstory.worlds.v2';
export const nonce = snapshot => sha256Hex(snapshot).slice(0, 32).match(/.{8}/g).map(word => parseInt(word, 16)).join('-');
export const towerEnvelopeFor = snapshot => JSON.stringify({ revision: nonce(snapshot), snapshot });

// A dependency hint only. Even an Arc-shaped root must pass the original
// envelope comparison and journal restore before it can be used.
export function peekStoryEnvelope(raw) {
  if (raw === null) return 'empty';
  if (typeof raw !== 'string') return 'unknown';
  try {
    const snapshot = JSON.parse(raw)?.snapshot;
    if (typeof snapshot !== 'string' || snapshot.length > HAMLET_SNAPSHOT_LIMIT) return 'unknown';
    const { schema, rules } = JSON.parse(snapshot);
    if (schema === 'worlds/9' || (schema === 'worlds/10' && rules === 'arc/2')) return 'arc';
    if (typeof schema === 'string' && /^worlds\/[1-9]\d+$/.test(schema) && schema !== 'worlds/10') return 'future';
    if (typeof schema === 'string' && /^worlds\/[1-8]$/.test(schema)) return 'legacy';
  } catch { /* Malformed input has no reliable hint. */ }
  return 'unknown';
}

// Hints are empty, legacy (1–8), arc (9 or 10/arc/2), future (>10), or unknown.
// An unreadable or malformed v2 must never expose the legacy branch.
export function peekStoryRoots(roots) {
  return peekStoryEnvelope(roots.v2 === null ? roots.v1 : roots.v2);
}
