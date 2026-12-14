import { CACHE_PROTOCOL, isCacheReply, isCacheRequest, isTableSelection } from './cache-protocol.js';
import { CINEMA_PACKAGE_KEY } from './table-packages.js';

function assetIds(manifest, keys) {
  const ids = new Set();
  for (const key of keys) {
    if (!Object.hasOwn(manifest.entries, key)) throw new TypeError('Unknown package');
    const { entry, critical } = manifest.entries[key];
    ids.add(entry);
    for (const id of critical) ids.add(id);
  }
  return ids;
}

// Exclusions affect the displayed increment only. Each transaction is self-contained.
export function measurePackageBytes(manifest, packageKeys, { excludeKeys = [] } = {}) {
  const ids = assetIds(manifest, packageKeys);
  for (const id of assetIds(manifest, excludeKeys)) ids.delete(id);
  let total = 0;
  for (const id of ids) {
    const { url, bytes } = manifest.assets[id];
    if (/(?:^|\/)(?:version\.json|sw\.js|manifest\.webmanifest)$/.test(url)) continue;
    if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new TypeError('Invalid asset size');
    total += bytes;
  }
  if (!Number.isSafeInteger(total)) throw new TypeError('Invalid package size');
  return total;
}

const labels = {
  development: '开发版 · 不提供更新/离线 / Development build · updates and offline unavailable',
  online: '需联网 / Internet required',
  uncontrolled: '下次安全进入后验证 / Verify on the next safe visit',
  preparing: '正在下载 / Downloading',
  verifying: '正在验证 / Verifying',
  ready: '此程可离线 / This run is available offline',
};

// Pass only public, audited package keys. The caller owns the proof of run closure.
// Call afterPaint once from the first usable frame, and setRun even for same-key restarts.
export function createOfflineRun({
  built = false, root, buildId, manifestSha256, entryKey, packageKeys = [],
  onChange = () => {}, window: host = globalThis.window, timeoutMs = 120000,
} = {}) {
  let base = '';
  if (built && root) {
    try { base = new URL(root, host?.location?.href).href; } catch { /* Stay online. */ }
  }
  const pin = { base, buildId, manifestSha256, entryKey };
  function runKeys(input) {
    const unique = Array.isArray(input) ? [...new Set(input)] : [];
    return isCacheRequest({ ...pin, protocol: CACHE_PROTOCOL, op: 'PIN', requestId: 'run', packageKeys: unique })
      ? unique : [];
  }
  let keys = runKeys(packageKeys);
  let epoch = 0;
  let controller;
  let container;
  let disposed = false;
  let state;
  const listeners = [];
  const pending = new Set();
  const current = () => ({ ...pin, packageKeys: [...keys] });

  function publish(status) {
    state = Object.freeze({ status, available: status === 'ready', label: labels[status] });
    onChange(state);
    return state;
  }
  function revoke() {
    epoch++;
    for (const cancel of pending) cancel();
    return publish(!built ? 'development' : container && !container.controller ? 'uncontrolled' : 'online');
  }
  function connected() {
    return !disposed && controller && controller === container.controller && controller.scriptURL === base + 'sw.js';
  }
  async function send(op, target, nonce) {
    if (!connected()) throw new Error('No matching controller');
    const request = {
      protocol: CACHE_PROTOCOL, op, requestId: crypto.randomUUID(), ...target,
      ...(nonce === undefined ? {} : { nonce }),
    };
    if (!isCacheRequest(request)) throw new Error('Invalid package request');
    const worker = controller;
    const reply = await new Promise((resolve, reject) => {
      const { port1, port2 } = new MessageChannel();
      function finish(value) {
        clearTimeout(timer);
        pending.delete(cancel);
        port1.close();
        if (value) resolve(value);
        else reject(new Error('Worker unavailable'));
      }
      const cancel = () => finish(null);
      const timer = setTimeout(cancel, timeoutMs);
      pending.add(cancel);
      port1.onmessageerror = cancel;
      port1.onmessage = event => finish(event.data);
      try { worker.postMessage(request, [port2]); } catch { cancel(); }
    });
    if (worker !== controller || !connected() || !isCacheReply(reply, request) || !reply.controlled)
      throw new Error('Offline verification failed');
    if (!reply.ok) throw new Error('Package unavailable', { cause: reply });
    if (op === 'VERIFY' && (!reply.expectedCount || reply.expectedCount !== reply.verifiedCount))
      throw new Error('Incomplete offline package');
    return reply;
  }

  async function run(prepare) {
    revoke();
    if (!connected() || !keys.length || keys.every(key => key.startsWith('table-'))) return false;
    const turn = epoch;
    const target = current();
    publish(prepare ? 'preparing' : 'verifying');
    try {
      await send('PIN', target);
      if (turn !== epoch) return false;
      if (prepare) await send('PREPARE', target);
      if (turn !== epoch) return false;
      await send('VERIFY', target);
      if (turn !== epoch || !connected()) return false;
      publish('ready');
      return true;
    } catch {
      if (turn === epoch) revoke();
      return false;
    }
  }
  const verify = () => run(false);
  function listen(target, name, listener) {
    target.addEventListener(name, listener);
    listeners.push(() => target.removeEventListener(name, listener));
  }
  async function afterPaint() {
    if (!base || disposed || container) return state;
    try {
      const url = new URL(base);
      if (url.origin !== host.location.origin || !host.location.href.startsWith(base)
        || !isCacheRequest({ ...pin, protocol: CACHE_PROTOCOL, op: 'PIN', requestId: 'init', packageKeys: [entryKey] }))
        return state;
      container = host.navigator.serviceWorker;
      if (!container) return state;
      listen(container, 'controllerchange', () => { controller = null; revoke(); });
      listen(container, 'message', e => {
        if (e.source === controller && isCacheRequest(e.data) && e.data.op === 'INVALIDATE'
          && e.data.base === base && e.data.buildId === buildId && e.data.manifestSha256 === manifestSha256) revoke();
      });
      listen(host, 'pagehide', revoke);
      listen(host, 'pageshow', e => { if (e.persisted) verify(); });
      listen(host, 'offline', verify);
      const turn = epoch;
      const registration = await container.register(base + 'sw.js', { scope: base, updateViaCache: 'none' });
      if (disposed || registration.scope !== base || !container.controller
        || registration.active !== container.controller) return revoke();
      controller = container.controller;
      if (turn !== epoch) return state;
      if (keys.length) await verify();
      else await send('PIN', { ...pin, packageKeys: [entryKey] });
    } catch { revoke(); }
    return state;
  }

  // Candidate preparation never changes the current document's indicator or route.
  async function candidate({ buildId, manifestSha256, entryKey, packageKeys }, nonce) {
    const target = { base, buildId, manifestSha256, entryKey, packageKeys: [...packageKeys] };
    const turn = epoch;
    try {
      if (nonce !== undefined) await send('PIN', target, nonce);
      else {
        await send('PREPARE', target);
        if (turn !== epoch) return false;
        await send('VERIFY', target);
      }
      return turn === epoch;
    } catch { return false; }
  }

  function table(key, manifest, { packageKeys = [key], excludeKeys = [] } = {}) {
    let bytes = 0;
    let status = 'unavailable';
    const target = { ...pin, packageKeys: Object.freeze(runKeys(packageKeys)) };
    try {
      if (connected() && manifest.buildId === buildId && target.packageKeys.includes(key)
        && key.startsWith('table-') && isTableSelection(target.packageKeys)) {
        const chain = ['index', entryKey];
        bytes = measurePackageBytes(manifest, [...chain, ...target.packageKeys], {
          excludeKeys: excludeKeys.length ? [...chain, ...excludeKeys] : [],
        });
        status = 'download';
      }
    } catch { bytes = 0; }
    let checked = epoch;
    async function check(download) {
      if (!connected() || status === 'unavailable' || status === 'downloading') return false;
      checked = epoch;
      status = 'downloading';
      try {
        if (download) await send('PREPARE', target);
        if (checked === epoch) await send('VERIFY', target);
        status = checked === epoch ? 'ready' : 'retry';
        return status === 'ready';
      } catch (error) {
        status = 'retry';
        // A controlled negative cinema result says nothing about the minimum package.
        if (checked === epoch && !(key === CINEMA_PACKAGE_KEY && error.cause?.ok === false)) revoke();
        return false;
      }
    }
    return {
      bytes, packageKeys: target.packageKeys, get status() {
        if (!connected()) return 'unavailable';
        return checked !== epoch && status === 'ready' ? 'retry' : status;
      },
      download: () => check(true), verify: () => check(false),
    };
  }

  revoke();
  return {
    afterPaint, verify, prepare: () => run(true), table, candidate, revoke,
    get state() { return state.available && !connected() ? revoke() : state; },
    setRun(packageKeys) { keys = runKeys(packageKeys); revoke(); },
    async status() {
      const turn = epoch;
      try { return await send('STATUS', current()); }
      catch {
        if (turn === epoch) revoke();
        return null;
      }
    },
    async invalidate() {
      revoke();
      try { await send('INVALIDATE', current()); return true; } catch { return false; }
    },
    dispose() {
      disposed = true;
      listeners.splice(0).forEach(remove => remove());
      revoke();
    },
  };
}
