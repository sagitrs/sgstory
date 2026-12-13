import { HAMLET_SNAPSHOT_LIMIT, sha256Hex } from '../engine/hamlet-serialize.js';

export { HAMLET_SNAPSHOT_LIMIT, sha256Hex };
export { arcPageKey } from '../engine/arc-journal.js';
// Keep the slot name available without importing the legacy Worlds codec.
export const WORLDS_SAVE_KEY = 'sgstory.worlds.v1';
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
    const schema = JSON.parse(snapshot)?.schema;
    if (schema === 'worlds/9') return 'arc';
    if (typeof schema === 'string' && /^worlds\/[1-8]$/.test(schema)) return 'legacy';
  } catch { /* Unknown roots also need the original reader. */ }
  return 'unknown';
}
