import { matchesMime, requireValid, validateRelease } from './release-schema.js';

export class OfflineError extends Error {}

export function deploymentRoot(base) {
  const url = new URL(base, globalThis.location?.href);
  requireValid(String(base) === url.href || String(base) === url.pathname);
  requireValid(['https:', 'http:'].includes(url.protocol) && !url.username && !url.password &&
    !url.search && !url.hash && ['/', '/sgstory/'].includes(url.pathname) &&
    (!globalThis.location || url.origin === globalThis.location.origin));
  return url.href;
}

export function probePaths(epochMs) {
  const first = 2 * (Math.floor(epochMs / 20000) % 32);
  return [first, first + 1].map(n => 'checks/' + String(n).padStart(2, '0') + '.json');
}

function fresh(headers, start, end, local) {
  const raw = headers.get('Date'), date = Date.parse(raw);
  const age = headers.get('Age'), cache = headers.get('X-Cache');
  if (!Number.isFinite(date) || new Date(date).toUTCString() !== raw ||
      date < start - 2000 || date > end + 2000 || headers.has('Warning')) return false;
  if (age !== '0' && !(local && age === null)) return false;
  if (cache === null) return local;
  const hops = cache.toUpperCase().split(',').map(s => s.trim());
  return hops.at(-1) === 'MISS' && !/HIT|STALE/.test(cache.toUpperCase());
}

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const done = () => {
      signal.removeEventListener('abort', abort);
      resolve();
    };
    const timer = setTimeout(done, ms);
    function abort() {
      clearTimeout(timer);
      reject(new OfflineError());
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}

// Bound both headers and body, including fetch implementations that ignore abort.
export async function fetchEntity(url, { fetch = globalThis.fetch, signal, timeout = 5000,
  inspect, record, verify = false } = {}) {
  if (signal?.aborted || timeout <= 0) throw new OfflineError();
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, Math.min(timeout, 5000));
  signal?.addEventListener('abort', abort);
  const stopped = new Promise((_, reject) =>
    controller.signal.addEventListener('abort', () => reject(new OfflineError()), { once: true }));
  const request = async () => {
    let response;
    try {
      response = await fetch(url, { method: 'GET', mode: 'same-origin', cache: 'no-store',
        redirect: 'error', credentials: 'omit', signal: controller.signal,
        ...(verify && { headers: { 'X-Sgstory-Verify': '1' } }) });
    } catch { throw new OfflineError(); }
    if (controller.signal.aborted) throw new OfflineError();
    record?.(response);
    requireValid(response.status === 200 && !response.redirected && !response.type?.startsWith('opaque')
      && (!response.url || response.url === url));
    inspect?.(response);
    requireValid(matchesMime(url, response.headers.get('Content-Type')));
    try { return await response.arrayBuffer(); } catch { throw new OfflineError(); }
  };
  try {
    return await Promise.race([request(), stopped]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    abort();
  }
}

export function decodeJson(buffer) {
  return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
}

export function createVersionProbe({ base, mode = 'pages', fetch, now = Date.now,
  observe = () => {}, onWait = () => {}, sleep = delay } = {}) {
  const root = deploymentRoot(base);
  let running, lastPrimary;
  async function run(signal) {
    const start = now(), deadline = start + 30000;
    if (signal.aborted) throw new OfflineError();
    const next = start - start % 20000 + 20000;
    async function read(path) {
      const url = root + path, began = now();
      let response;
      try {
        const bytes = await fetchEntity(url, { fetch, signal, timeout: deadline - began,
          record(res) { response = res; },
          inspect(res) {
            if (!fresh(res.headers, began, now(), mode === 'local')) throw new OfflineError();
          } });
        if (now() > deadline || now() - began > 5000) throw new OfflineError();
        return validateRelease(decodeJson(bytes));
      } finally {
        const timing = globalThis.performance?.getEntriesByName(url).at(-1);
        observe({ url, start: began, end: now(), finalUrl: response?.url, status: response?.status,
          headers: response && Object.fromEntries(response.headers),
          worker: timing && timing.workerStart > 0, delivery: timing?.deliveryType });
      }
    }
    for (let round = 0; round < 2; round++) {
      if (round) {
        onWait(next);
        if (signal.aborted) throw new OfflineError();
        if (now() < next) await sleep(next - now(), signal);
        if (now() < next) throw new OfflineError();
      }
      if (signal.aborted || now() >= deadline || now() >= next + 20000) throw new OfflineError();
      const [primary, backup] = probePaths(round ? next : start);
      // Reserve the unconsumed backup for a same-slot post-verification check.
      const paths = lastPrimary === primary ? [backup, primary] : [primary, backup];
      const reference = read('version.json').catch(() => null);
      let pin, invalid;
      for (const path of paths) {
        if (signal.aborted || now() >= deadline) throw new OfflineError();
        try {
          pin = await read(path);
          lastPrimary = path;
          break;
        } catch (error) {
          if (!(error instanceof OfflineError)) invalid = error;
        }
      }
      const other = await reference;
      if (signal.aborted || now() > deadline) throw new OfflineError();
      if (pin) {
        requireValid(!other || (pin.buildId === other.buildId && pin.manifestSha256 === other.manifestSha256));
        return Object.freeze(pin);
      }
      if (invalid) throw invalid;
    }
    throw new OfflineError();
  }

  return function probe(signal = new AbortController().signal) {
    if (running && !running.signal.aborted) return running.promise;
    const promise = run(signal).finally(() => {
      if (running?.promise === promise) running = null;
    });
    running = { signal, promise };
    return promise;
  };
}
