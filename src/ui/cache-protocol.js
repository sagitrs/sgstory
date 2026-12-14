// Keep the protocol predicates identical in the standalone classic worker.
export const CACHE_PROTOCOL = 'cache-protocol/1';
const entries = ['index', 'worlds', 'tavern', 'custom', 'classic', 'kiln'];
const build = /^[0-9a-f]{40}-[0-9a-f]{64}$/;
const digest = /^[0-9a-f]{64}$/;
const token = /^[A-Za-z0-9_-]{1,128}$/;
const fields = ['protocol', 'op', 'requestId', 'base', 'buildId', 'manifestSha256', 'entryKey', 'packageKeys'];
const matches = (pattern, value) => typeof value === 'string' && pattern.test(value);
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function isCacheRequest(m) {
  if (!m || typeof m !== 'object') return false;
  const nonce = Object.hasOwn(m, 'nonce');
  if (!exact(m, nonce ? [...fields, 'nonce'] : fields) || m.protocol !== CACHE_PROTOCOL
    || !['PIN', 'PREPARE', 'VERIFY', 'STATUS', 'INVALIDATE'].includes(m.op)
    || (nonce && (m.op !== 'PIN' || !matches(token, m.nonce)))
    || !matches(token, m.requestId) || !matches(build, m.buildId) || !matches(digest, m.manifestSha256)
    || !entries.includes(m.entryKey) || typeof m.base !== 'string') return false;
  try {
    const url = new URL(m.base);
    if (url.origin + url.pathname !== m.base || !/^\/(?:[\w-]+\/)*$/.test(url.pathname)
      || !(url.protocol === 'https:' || (url.protocol === 'http:'
        && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) return false;
  } catch { return false; }
  const keys = m.packageKeys;
  return Array.isArray(keys) && keys.length > 0 && keys.length <= 64
    && Reflect.ownKeys(keys).length === keys.length + 1 && new Set(keys).size === keys.length
    && Array.from(keys).every(key => matches(/^[a-z][a-z0-9-]{0,63}$/, key));
}

export function isCacheReply(reply, request) {
  const extra = ['ok', 'controlled', 'verifiedCount', 'expectedCount'];
  return isCacheRequest(request) && exact(reply, [...Object.keys(request), ...extra])
    && Object.keys(request).every(key => key === 'packageKeys'
      ? Array.isArray(reply[key]) && Reflect.ownKeys(reply[key]).length === request[key].length + 1
        && reply[key].length === request[key].length && request[key].every((v, i) => reply[key][i] === v)
      : reply[key] === request[key])
    && typeof reply.ok === 'boolean' && typeof reply.controlled === 'boolean'
    && Number.isSafeInteger(reply.expectedCount) && Number.isSafeInteger(reply.verifiedCount)
    && reply.verifiedCount >= 0 && reply.verifiedCount <= reply.expectedCount;
}

// Only these selections may use a different package set under the active pin.
export function isTableSelection(keys) {
  const table = keys.find(key => key.startsWith('table-'));
  return !!table && (keys.length === 1
    || (keys.length === 2 && keys.includes('tavern-lobby') && table !== 'table-cup-cinema'));
}
