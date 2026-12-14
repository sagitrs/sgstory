import { createArcStore as createStore } from './arc-store-core.js';
import { worldsTravelerCodec } from './traveler-storage.js';

export { arcPageKey } from './story-envelope.js';

const decodeLegacy = (raw, getItem) => worldsTravelerCodec({ getItem }).decode(raw);

export function createArcStore(storage, api, { exclusive, exclusiveDual, signal } = {}) {
  return createStore(storage, api, { exclusive, exclusiveDual, signal, decodeLegacy });
}
