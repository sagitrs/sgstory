import { entryKeys, requireValid, validateBuildId, validateManifest, validateRelease } from './release-schema.js';
import { createVersionProbe, decodeJson, deploymentRoot, fetchEntity, OfflineError } from './version-probe.js';
import { CINEMA_PACKAGE_KEY, TABLE_PACKAGE_KEYS } from './table-packages.js';

export const BASELINE_B_BUILD_ID = 'be895a3a2814a9e22fe88ebca10a0cd3f1ae24ee-7f896fc0b7d988bc7758cb3faea407f1e5c5936314d63e7263fec292aa60c6bf';
export const BASELINE_B_MANIFEST_SHA256 = '8ee8d64d5a33424cc9470fd03828d5ad90b07f86e33ccb67a130c6105f6c087d';

const baseline = pin => pin.buildId === BASELINE_B_BUILD_ID || pin.manifestSha256 === BASELINE_B_MANIFEST_SHA256;
const verifiedGraphs = new WeakMap();

function freezeGraph(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeGraph(child);
    Object.freeze(value);
  }
  return value;
}

function e5Graph(pin, manifest) {
  if (baseline(pin) || manifest.buildId !== pin.buildId) return false;
  if (verifiedGraphs.has(manifest)) {
    if (verifiedGraphs.get(manifest) !== pin.manifestSha256) return false;
  } else validateManifest(manifest, pin.buildId);
  const { entries } = manifest;
  return Object.keys(entries).length === 18 && Object.hasOwn(entries, 'story-returns') &&
    TABLE_PACKAGE_KEYS.every(key => Object.hasOwn(entries, key)) &&
    entries['table-kiln-cup-duel'].optional.includes(entries[CINEMA_PACKAGE_KEY].entry);
}

// Evidence comes from an independent reader audit, never from the target graph.
// expiresAt is UTC epoch milliseconds. Re-read revocation on every live guard.
export function verifyDualGenCompatibility(pin, manifest, evidence) {
  try {
    if (!evidence || !same(pin, evidence) || typeof pin.manifestSha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(pin.manifestSha256) || evidence.invalidated || evidence.expired ||
        evidence.revoked || evidence.valid === false || ('expiresAt' in evidence &&
          (!Number.isSafeInteger(evidence.expiresAt) || evidence.expiresAt <= Date.now()))) return false;
    return ['worldsV1V2', 'customV1V2', 'replay', 'continuation'].every(key =>
      Object.hasOwn(evidence.capabilities, key) && evidence.capabilities[key] === true) && e5Graph(pin, manifest);
  } catch { return false; }
}

async function verify(bytes, digest, guard) {
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  guard();
  requireValid(Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('') === digest);
}

function same(a, b) {
  return a.buildId === b.buildId && a.manifestSha256 === b.manifestSha256;
}

// The host supplies synchronous safety/reader checks and a single exclusive
// navigation + commit lease. valid() must compare the captured writer, revision,
// refs and route with live state. The release client never receives slot data.
export function createReleaseClient(options = {}) {
  const { base, buildId, manifestSha256, fetch, mode, observe, onWait, now, sleep,
    onProgress = () => {}, safeForUpdate, acquire, evidenceFor, compatible, prepareOffline,
    authorizeRollback, location = globalThis.location, document = globalThis.document,
    worker = () => globalThis.navigator?.serviceWorker?.controller } = options;
  if (!buildId) return {
    status: 'dev', label: '开发版 · 不提供更新/离线', buildId: null, ready: null,
    checkForUpdate: async () => 'offline', activateReadyBuild: async () => false,
    cancel() {}, dispose() {},
  };
  validateBuildId(buildId);
  const root = deploymentRoot(base);
  const probe = createVersionProbe({ base: root, fetch, mode, observe, onWait, now, sleep });
  let checking, activating, candidate, navigationLease, disposed = false, status = 'idle';
  const digests = new Map([[buildId, manifestSha256]]);
  const seen = new Set([buildId]);
  let latest = buildId, rollbackSource;

  function cancel() {
    checking?.abort();
    activating?.abort();
    checking = candidate = null;
    if (navigationLease) {
      navigationLease.release();
      navigationLease = activating = null;
    }
    status = 'offline';
  }
  function visibility() {
    if (document.hidden) cancel();
  }
  const lifecycle = [[document, 'visibilitychange', visibility], [document, 'freeze', cancel],
    [document?.defaultView, 'pagehide', cancel]];
  for (const [target, event, listener] of lifecycle) target?.addEventListener(event, listener);

  async function published(signal, guard) {
    const pin = await probe(signal);
    guard();
    const known = digests.get(pin.buildId);
    requireValid(known === undefined || known === pin.manifestSha256);
    requireValid(!baseline(pin));
    digests.set(pin.buildId, pin.manifestSha256);
    return pin;
  }

  function approved(pin, manifest, rollbackFrom) {
    // Only forward checks may delegate the entire policy to a legacy caller.
    if ((rollbackFrom || evidenceFor || !compatible) &&
        !verifyDualGenCompatibility(pin, manifest, evidenceFor?.(pin))) return false;
    if (rollbackFrom && authorizeRollback?.(rollbackFrom, pin, manifest) !== true) return false;
    return !compatible || compatible(pin, manifest) === true;
  }

  function resources(signal, guard) {
    async function read(path) {
      guard();
      const bytes = await fetchEntity(root + path, { fetch, signal, verify: true });
      guard();
      return bytes;
    }
    async function graph(pin) {
      const version = await read(`r/${pin.buildId}/version.json`);
      guard();
      requireValid(same(validateRelease(decodeJson(version), pin.buildId), pin));
      const data = await read(pin.manifestUrl);
      guard();
      await verify(data, pin.manifestSha256, guard);
      guard();
      const manifest = freezeGraph(validateManifest(decodeJson(data), pin.buildId));
      verifiedGraphs.set(manifest, pin.manifestSha256);
      return manifest;
    }
    async function assets(manifest, ids, report) {
      let index = 0, remaining = ids.reduce((n, id) => n + manifest.assets[id].bytes, 0);
      const total = remaining;
      const progress = () => report && onProgress({ buildId: manifest.buildId, total, remaining });
      progress();
      async function consume() {
        while (index < ids.length) {
          const asset = manifest.assets[ids[index++]];
          const bytes = await read(asset.url);
          guard();
          requireValid(bytes.byteLength === asset.bytes);
          await verify(bytes, asset.sha256, guard);
          guard();
          remaining -= asset.bytes;
          progress();
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, ids.length) }, consume));
      guard();
    }
    return { graph, assets };
  }

  async function check(task) {
    const { signal } = task;
    function guard() {
      if (checking !== task || signal.aborted || document?.hidden) throw new OfflineError();
    }
    try {
      guard();
      const pin = await published(signal, guard);
      guard();
      const reader = resources(signal, guard);
      const manifest = await reader.graph(pin);
      guard();
      const current = pin.buildId === buildId;
      const rollbackFrom = latest === pin.buildId ? rollbackSource : seen.has(pin.buildId) ? latest : null;
      await reader.assets(manifest, Object.keys(manifest.assets), true);
      guard();
      if (!current || rollbackFrom) requireValid(approved(pin, manifest, rollbackFrom));
      if (!current && prepareOffline) {
        requireValid(await prepareOffline(pin, signal) === true);
        guard();
      }
      const final = await published(signal, guard);
      guard();
      requireValid(same(pin, final));
      if (!current || rollbackFrom) requireValid(approved(pin, manifest, rollbackFrom));
      if (!current) candidate = { pin, manifest, rollbackFrom };
      latest = pin.buildId;
      rollbackSource = rollbackFrom;
      seen.add(latest);
      return current ? 'current' : 'ready';
    } catch (error) {
      return signal.aborted || error instanceof OfflineError ? 'offline' : 'invalid';
    } finally {
      task.abort();
    }
  }

  function checkForUpdate() {
    if (checking) return checking.promise;
    if (disposed || activating || document?.hidden) return Promise.resolve('offline');
    const task = checking = new AbortController();
    candidate = null;
    status = 'checking';
    task.promise = Promise.resolve().then(() => check(task)).then(result => {
      if (checking !== task) return 'offline';
      checking = null;
      status = result;
      return result;
    });
    return task.promise;
  }

  async function activateReadyBuild() {
    if (!candidate || checking || activating || disposed || document?.hidden) return false;
    const target = candidate;
    const { pin, manifest } = target;
    const task = activating = new AbortController();
    let lease, navigating = false;
    function guard() {
      requireValid(!task.signal.aborted && candidate === target && !document?.hidden &&
        safeForUpdate?.() === true && lease.valid() === true && approved(pin, manifest, target.rollbackFrom));
    }
    try {
      if (safeForUpdate?.() !== true || !acquire) return false;
      lease = acquire();
      if (!lease) return false;
      guard();
      requireValid(await lease.drain() !== false);
      guard();
      const { entryKey, packageKeys = [] } = lease;
      requireValid(entryKeys.includes(entryKey) && Array.isArray(packageKeys));
      const ids = new Set();
      for (const key of [entryKey, ...packageKeys]) {
        requireValid(Object.hasOwn(manifest.entries, key));
        const { entry, critical } = manifest.entries[key];
        ids.add(entry);
        for (const id of critical) ids.add(id);
      }
      const selection = { entryKey, packageKeys: [...packageKeys] };
      const reader = resources(task.signal, guard);
      await reader.assets(manifest, [...ids], false);
      guard();
      if (prepareOffline) {
        requireValid(await prepareOffline(pin, task.signal, selection) === true);
        guard();
      }
      const final = await published(task.signal, guard);
      guard();
      requireValid(same(pin, final));
      const path = manifest.assets[manifest.entries[entryKey].entry].url;
      const hash = entryKey === 'worlds' ? '#camp' : entryKey === 'custom' ? '#sandbox' : '';
      const controller = worker();
      if (controller) {
        const message = { schema: 'cache-protocol/1', op: 'PIN', requestId: crypto.randomUUID(),
          base: root, buildId: pin.buildId, manifestSha256: pin.manifestSha256, entryKey,
          packageKeys: options.pinWorker ? selection.packageKeys : [] };
        if (options.pinWorker) {
          requireValid(await options.pinWorker(controller, message, task.signal) === true);
          guard();
          requireValid(worker() === controller);
        } else controller.postMessage(message);
      }
      guard();
      location.replace(root + path + hash);
      navigating = true;
      navigationLease = lease;
      candidate = null;
      status = 'navigating';
      return true;
    } catch (error) {
      candidate = null;
      status = error instanceof OfflineError || task.signal.aborted ? 'offline' : 'invalid';
      return false;
    } finally {
      if (!navigating) {
        task.abort();
        activating = null;
        if (lease) lease.release();
      }
    }
  }

  return {
    buildId, get status() { return status; }, get ready() { return candidate?.pin ?? null; },
    checkForUpdate, activateReadyBuild, cancel,
    dispose() {
      disposed = true;
      cancel();
      for (const [target, event, listener] of lifecycle) target?.removeEventListener(event, listener);
    },
  };
}
