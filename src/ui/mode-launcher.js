import { assetUrl } from './asset-url.js';
import { mountContextRails } from './context-view.js';
import { createHostRouter } from './host-router.js';
import { loadLocale } from './i18n.js';
import { createOfflineRun } from './offline-run.js';
import { mountPresentationLife } from './presentation-life.js';
import { CINEMA_PACKAGE_KEY, TABLE_PACKAGE_KEYS } from './table-packages.js';
import { validateManifest } from './release-schema.js';
import { createReleaseClient } from './release-client.js';
import { bindReleasePanel, releasePanelModel, renderReleasePanel } from './release-panel.js';

// The immutable URL and the deployment directory may differ. Capture both
// before the router canonicalizes the public address.
const pin = globalThis.__SG_RELEASE__ ?? null;
const base = globalThis.location && new URL(pin?.base ?? './', location.href);
const buildId = pin?.buildId ?? null;
let storage;
try { storage = window.localStorage; } catch { /* Settings remain available. */ }
const locale = loadLocale(storage, globalThis.navigator);
if (globalThis.document) document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';

const shared = new Set(['./src/ui/styles/lifecycle.css', './src/ui/styles/context.css']);
const modules = {
  worlds: () => import('./worlds-app.js'),
  tavern: () => import('./tavern-app.js'),
  custom: () => import('./custom-app.js'),
};

function stylesheet(id, mode, signal) {
  const path = assetUrl(id, mode);
  if (!path) throw new Error('Unknown stylesheet');
  signal.throwIfAborted();
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL(path, base).href;
  link.media = 'not all';
  return new Promise((resolve, reject) => {
    link.onload = () => resolve(link);
    link.onerror = () => {
      link.remove();
      reject(new Error('Stylesheet unavailable'));
    };
    signal.addEventListener('abort', () => {
      link.remove();
      reject(signal.reason);
    }, { once: true });
    document.head.append(link);
  });
}

async function prepareModule(mode, signal) {
  const module = await modules[mode]();
  signal.throwIfAborted();
  if (module.HOST_MODE !== mode) throw new Error('Host mismatch');
  const ids = module.HOST_STYLES.filter(id => !shared.has(id));
  const batch = new AbortController();
  signal.addEventListener('abort', () => batch.abort(), { once: true });
  let styles;
  try {
    styles = await Promise.all(ids.map(id => stylesheet(id, mode, batch.signal)));
  } catch (error) {
    batch.abort();
    throw error;
  }
  signal.throwIfAborted();
  return { styles, template: module.createHostTemplate(), mount: module.mountHost };
}

function hostOptions(args) {
  const { root, scope, route } = args;
  const life = mountPresentationLife({ root, signal: scope.signal });
  const contextRails = mountContextRails({ gameRoot: root, window, signal: scope.signal });
  release.enter(route.mode);
  return { ...args, life, contextRails, publishContext: contextRails.update };
}

async function prepareHost(mode, captured, signal) {
  if (captured !== pin) throw new Error('Release changed');
  // Only the initial Story selection needs the light controller. All other
  // transitions prepare the destination before retiring the current host.
  if (mode !== 'worlds' || router.route || (location.hash && location.hash !== '#start')) {
    const prepared = await prepareModule(mode, signal);
    return { ...prepared, mount: args => prepared.mount(hostOptions(args)) };
  }
  const { mountEntryShell } = await import('./entry-shell.js');
  signal.throwIfAborted();
  return {
    template: '', styles: [],
    mount(args) {
      const { root, scope } = args;
      const options = hostOptions(args);
      const prepare = () => prepareModule('worlds', scope.signal);
      async function install(route, prepared, bootIntent) {
        scope.signal.throwIfAborted();
        const curtain = document.createElement('div');
        curtain.className = 'entry-curtain';
        curtain.setAttribute('role', 'status');
        curtain.textContent = bootIntent ? (locale === 'zh' ? '进入首战…' : 'Entering first fight…')
          : (locale === 'zh' ? '旅程…' : 'Story…');
        document.body.append(curtain);
        try {
          for (const style of prepared.styles) style.media = 'all';
          root.innerHTML = prepared.template;
          return await prepared.mount({ ...options, route, bootIntent });
        } finally { curtain.remove(); }
      }
      return mountEntryShell({ ...options, storage, prepare, install, sequence: () => router.navSeq });
    },
  };
}

const names = {
  'table-forge-overheat': ['Forge', '锻炉'],
  'table-dig-v1': ['Dig v1', '挖矿 v1'],
  'table-dwarven-vein-dig': ['Dig v2', '挖矿 v2'],
  'table-cup-v1': ['Cup v1', '杯局 v1'],
  'table-kiln-cup-duel': ['Cup v2', '杯局 v2'],
  [CINEMA_PACKAGE_KEY]: ['Optional cinema', '可选影院'],
};
const cup = 'table-kiln-cup-duel';

// Host projections already contain the versioned table keys. Cinema is always
// installed separately and never enters the minimum run or activation lease.
export function runKeys(mode, keys = []) {
  const result = new Set([mode]);
  for (const key of keys) {
    if (key !== mode && !TABLE_PACKAGE_KEYS.includes(key) &&
        !['story-quick', 'story-current', 'story-legacy', 'story-returns', 'tavern-lobby', 'sandbox-editor'].includes(key)) {
      throw new TypeError('Unknown run package');
    }
    if (key !== CINEMA_PACKAGE_KEY) result.add(key);
  }
  return [...result];
}

// Count each independent worker transaction, excluding version and manifest.
export function packageBytes(manifest, mode, keys) {
  const ids = new Set();
  for (const key of ['index', mode, ...keys]) {
    const { entry, critical } = manifest.entries[key];
    ids.add(entry);
    for (const id of critical) ids.add(id);
  }
  let bytes = 0;
  for (const id of ids) bytes += manifest.assets[id].bytes;
  return bytes;
}

export function createReleaseController({ evidenceFor, makeOffline = createOfflineRun,
  routeSafe = () => router.safeForUpdate() } = {}) {
  let client, initializing, progress, permission, mode, safety, digest, checking, authorized;
  let run = [], confirming = false, failed = false, sequence = 0;
  let offline = makeOffline(), revision = 0;
  const listeners = new Set();
  const packages = new Map();
  const selection = () => ({ entryKey: mode, packageKeys: runKeys(mode, run) });
  let manifest, gettingManifest;
  const notify = () => { for (const paint of listeners) paint(); };
  const safe = () => !!globalThis.document && !document.hidden && routeSafe() === true &&
    (typeof safety === 'function' ? safety() : safety !== false);
  // Always supply a resolver, including when no attestations have been issued.
  // This enables the client's strict check before either host veto runs.
  const lookup = candidate => (safety?.evidenceFor ?? evidenceFor)?.(candidate);
  const compatible = (candidate, graph) => safety?.compatible?.(candidate, graph) ?? true;
  const authorizeRollback = (latest, candidate, graph) =>
    safety?.authorizeRollback?.(latest, candidate, graph) ?? true;

  function acquire() {
    if (!safe()) return null;
    const turn = revision;
    if (safety?.acquire) {
      const lease = safety.acquire();
      if (!lease) return null;
      const target = selection();
      return { ...target, valid: () => revision === turn && lease.valid() &&
        (lease.entryKey == null || lease.entryKey === target.entryKey) &&
        (lease.packageKeys == null || lease.packageKeys.every(key => target.packageKeys.includes(key))),
        drain: () => lease.drain(), release: () => lease.release() };
    }
    const seq = router.navSeq, href = location.href;
    const game = document.getElementById('game');
    const lock = new AbortController();
    let changed = false;
    window.addEventListener('storage', () => { changed = true; }, { signal: lock.signal });
    const stop = event => { event.preventDefault(); event.stopImmediatePropagation(); };
    for (const name of ['click', 'pointerdown', 'keydown', 'submit']) {
      document.addEventListener(name, stop, { capture: true, signal: lock.signal });
    }
    return {
      ...selection(),
      drain: () => safety?.drain?.() ?? safe(),
      valid: () => revision === turn && !changed && game.isConnected && seq === router.navSeq && href === location.href && safe(),
      release: () => lock.abort(),
    };
  }

  // Fetch only the pinned metadata when a host offers optional tables.
  // The browser checks the immutable version's digest before exposing the body.
  async function loadManifest() {
    const hash = btoa(String.fromCharCode(...digest.match(/../g).map(pair => parseInt(pair, 16))));
    const url = new URL('r/' + buildId + '/assets.' + digest + '.json', base);
    const response = await fetch(url, { integrity: 'sha256-' + hash, redirect: 'error',
      cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) return;
    manifest = validateManifest(await response.text(), buildId);
  }
  function offered(tables = [], lang = locale) {
    const rows = new Map();
    for (const row of tables) if (TABLE_PACKAGE_KEYS.includes(row.key)) rows.set(row.key, row);
    function offer(key) {
      if (TABLE_PACKAGE_KEYS.includes(key) && !rows.has(key)) {
        rows.set(key, { key, name: names[key][lang === 'zh' || lang === 'zh-CN' ? 1 : 0] });
      }
    }
    run.forEach(offer);
    if (rows.has(cup)) offer(CINEMA_PACKAGE_KEY);
    return [...rows.values()];
  }
  function tableRow({ key, name }) {
    if (!manifest) return { key, name };
    const table = packages.get(key) ?? offline.table(key, manifest);
    const status = table.status;
    if (status === 'unavailable') return { key, name };
    packages.set(key, table);
    const state = status === 'download' ? 'missing' : status === 'retry' ? 'failed' : status;
    return { key, name, bytes: packageBytes(manifest, mode, [key]), state };
  }
  function connectOffline() {
    packages.clear();
    offline.dispose();
    offline = makeOffline({ built: true, root: base, buildId, manifestSha256: digest,
      ...selection(), onChange: () => queueMicrotask(notify) });
    return offline.afterPaint().then(notify);
  }

  async function initialize() {
    const url = new URL('r/' + buildId + '/version.json', base);
    const response = await fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) throw new Error('Version unavailable');
    const version = await response.json();
    const { manifestSha256 } = version;
    if (version.schema !== 'release/1' || version.buildId !== buildId || !/^[a-f0-9]{64}$/.test(manifestSha256) ||
        version.manifestUrl !== 'r/' + buildId + '/assets.' + manifestSha256 + '.json') throw new Error('Pin mismatch');
    client = createReleaseClient({
      base, buildId, manifestSha256, safeForUpdate: safe, acquire, evidenceFor: lookup, compatible, authorizeRollback,
      mode: ['localhost', '127.0.0.1'].includes(location.hostname) ? 'local' : 'pages',
      onProgress({ buildId: target, total, remaining }) {
        progress = { totalBytes: total, completedBytes: total - remaining };
        // Pause before the first asset request, outside fetchEntity's network
        // timeout. Re-probe after consent and ask again if the target changes.
        if (remaining === total && authorized !== target + '/' + total) {
          permission = { ...Promise.withResolvers(), key: target + '/' + total };
          client.cancel();
        }
        notify();
      },
      prepareOffline: (candidate, signal, lease = selection()) => !offline.state.available ||
        offline.candidate({ ...candidate, ...lease }),
      pinWorker: (_, message) => offline.candidate(message, message.requestId),
    });
    digest = manifestSha256;
    failed = false;
    void connectOffline();
  }
  function afterPaint() {
    if (pin) return initializing ??= initialize().catch(() => {
      initializing = null;
      failed = true;
      notify();
    });
  }
  function qualification() {
    const state = offline.state;
    if (state.status !== 'ready' || !run.includes(cup) || packages.get(CINEMA_PACKAGE_KEY)?.status === 'ready') return state;
    return { ...state, status: 'base-ready', label: '基础玩法可离线 / Base play available offline' };
  }
  function read({ locale: lang = locale, tables, safe: beforeSettings } = {}) {
    const state = permission ? 'verify' : failed ? 'offline' : client?.status ?? (pin ? 'idle' : 'dev');
    const rows = offered(tables, lang).map(tableRow);
    const { status } = qualification();
    const runBytes = status === 'online' && manifest && run.every(key => Object.hasOwn(manifest.entries, key)) &&
      run.some(key => TABLE_PACKAGE_KEYS.includes(key)) &&
      rows.some(row => row.bytes) ? packageBytes(manifest, mode, run) : undefined;
    return { locale: lang, tables: rows, buildId, state, candidateId: client?.ready?.buildId,
      safe: beforeSettings ?? safe(), confirming, ...progress, unverifiedBytes: progress?.totalBytes,
      runBytes, offline: status === 'uncontrolled' ? 'pending' : status };
  }
  function cancel() {
    sequence++;
    confirming = false;
    client?.cancel();
    permission?.resolve(false);
    permission = checking = authorized = null;
    notify();
  }
  async function check(turn) {
    await afterPaint();
    if (!client || sequence !== turn) return 'offline';
    confirming = false;
    for (;;) {
      progress = null;
      const result = client.checkForUpdate();
      notify();
      const status = await result;
      if (sequence !== turn || !permission) return status;
      const approval = permission;
      if (!await approval.promise || sequence !== turn) return 'offline';
      authorized = approval.key;
      permission = null;
    }
  }
  function checkForUpdate() {
    if (!checking) {
      const turn = ++sequence;
      checking = check(turn).finally(() => {
        if (sequence !== turn) return;
        checking = authorized = null;
        notify();
      });
    }
    return checking;
  }
  async function activateReadyBuild() {
    confirming = false;
    try { return await client?.activateReadyBuild() ?? false; } finally { notify(); }
  }
  function review(options) {
    const { signal, opener } = options;
    if (!safe() || !client?.ready || signal?.aborted) return;
    const dialog = document.createElement('dialog');
    document.body.append(dialog);
    confirming = true;
    const inputs = () => read({ locale: options.locale });
    dialog.innerHTML = renderReleasePanel(releasePanelModel(inputs()));
    const binding = bindReleasePanel(dialog, { read: inputs, signal, opener, onAction(action) {
      dialog.close();
      if (action === 'switch' && confirming && safe()) void activateReadyBuild();
    } });
    function remove() {
      confirming = false;
      binding.dispose();
      signal?.removeEventListener('abort', remove);
      dialog.remove();
    }
    dialog.addEventListener('close', remove, { once: true });
    signal?.addEventListener('abort', remove, { once: true });
    dialog.showModal();
  }
  // Story renders the model before opening Settings, then binds it in the
  // same turn. The open sheet itself blocks safe(). Preserve eligibility for
  // the Review button only. Review and activation both recheck live safety.
  let beforeSettings;
  function panelModel(options) {
    const inputs = read(options);
    beforeSettings = inputs.safe;
    queueMicrotask(() => { beforeSettings = undefined; });
    return releasePanelModel(inputs);
  }
  function bindPanel(root, options = {}) {
    const { signal, opener } = options;
    const panel = { ...options, safe: options.safe ?? beforeSettings };
    beforeSettings = undefined;
    const inputs = () => read(panel);
    let disposed = false;
    let lastHtml = null;
    function paint() {
      const html = renderReleasePanel(releasePanelModel(inputs()));
      const old = root.querySelector('[data-release-panel]');
      if (old && html === lastHtml) return;
      if (!old) {
        root.insertAdjacentHTML('beforeend', html);
        lastHtml = html;
        return;
      }

      const detailsOpen = old.querySelector('details')?.open === true;
      const active = document.activeElement;
      let focus;
      if (old.contains(active)) {
        const { releaseAction: action, releaseValue: value } = active.dataset;
        if (action) focus = { kind: 'action', action, value };
        else if (active.tagName === 'SUMMARY') focus = { kind: 'summary' };
        else if (active.tagName === 'CODE') focus = { kind: 'code' };
      }

      old.outerHTML = html;
      lastHtml = html;
      const next = root.querySelector('[data-release-panel]');
      const details = next?.querySelector('details');
      if (detailsOpen && details) details.open = true;
      if (!focus || !next) return;

      let target;
      if (focus.kind === 'action') {
        const buttons = [...next.querySelectorAll('[data-release-action]')];
        const matches = button => button.dataset.releaseAction === focus.action;
        target = buttons.find(button => matches(button) && button.dataset.releaseValue === focus.value)
          ?? buttons.find(matches);
      } else {
        target = next.querySelector(focus.kind);
      }
      target?.focus({ preventScroll: true });
    }
    function onAction(action, value) {
      if (action === 'download-run') void offline.prepare();
      if (action === 'download' && value) {
        const table = packages.get(value);
        if (!table) return;
        const hadBase = offline.state.available;
        const pending = table.download();
        notify();
        void pending.then(async ok => {
          if (!ok && hadBase && packages.get(value) === table && !offline.state.available) {
            await offline.verify();
          }
          notify();
        });
      }
      if (action === 'check' || action === 'retry') void checkForUpdate();
      if (action === 'verify') permission?.resolve(true);
      if (action === 'cancel') cancel();
      if (action === 'review' || action === 'later') {
        dispose();
        if (options.close) options.close();
        else root.closest('dialog')?.close();
        opener?.focus({ preventScroll: true });
        if (action === 'review') requestAnimationFrame(() => review(options));
      }
    }
    const binding = bindReleasePanel(root, { read: inputs, signal, opener, onAction });
    function dispose() {
      if (disposed) return;
      disposed = true;
      listeners.delete(paint);
      signal?.removeEventListener('abort', dispose);
      root.removeEventListener('close', dispose);
      binding.dispose();
      confirming = false;
      if (checking) cancel();
    }
    listeners.add(paint);
    signal?.addEventListener('abort', dispose, { once: true });
    root.addEventListener('close', dispose);
    paint();
    if (pin && offered(options.tables).length && !manifest) {
      void afterPaint().then(() => {
        if (disposed || !digest || manifest) return;
        gettingManifest ??= loadManifest().catch(() => { /* Keep downloads unavailable. */ })
          .finally(() => { gettingManifest = null; notify(); });
      });
    }
    if (offline.state.available) {
      const cinema = packages.get(CINEMA_PACKAGE_KEY);
      const recheck = cinema?.status === 'ready';
      void offline.verify().then(async ok => {
        if (ok && recheck && packages.get(CINEMA_PACKAGE_KEY) === cinema) {
          if (!await cinema.verify() && packages.get(CINEMA_PACKAGE_KEY) === cinema) await offline.verify();
          notify();
        }
      });
    }
    return { dispose, close() { binding.close(); dispose(); } };
  }
  return {
    buildId, afterPaint, cancel, checkForUpdate, activateReadyBuild, bindPanel,
    panelModel,
    setEvidenceProvider(provider) { evidenceFor = provider; },
    offline: {
      get state() { return qualification(); },
      get packageKeys() { return selection().packageKeys; },
      setRun(keys) {
        run = runKeys(mode, keys);
        revision++;
        packages.clear();
        offline.setRun([...run]);
      },
      prepare: ({ userInitiated = false, auto = false } = {}) =>
        !userInitiated && (auto || mode === 'tavern') && run.some(key => TABLE_PACKAGE_KEYS.includes(key))
          ? Promise.resolve(false) : offline.prepare(),
      verify: () => offline.verify(), revoke: () => offline.revoke(),
      status: () => offline.status(), invalidate: () => offline.invalidate(),
      table: (key, manifest) => offline.table(key, manifest),
    },
    setSafeForUpdate(value) { safety = value; notify(); },
    enter(next) {
      if (mode && mode !== next) cancel();
      revision++;
      packages.clear();
      mode = next;
      safety = undefined;
      confirming = false;
      run = [];
      if (digest) void connectOffline();
    },
  };
}

const release = createReleaseController();
const router = globalThis.document && createHostRouter({ base, pin, prepareHost, release, onSuspend: release.cancel,
  reverify: () => (globalThis.__SG_RELEASE__ ?? null) === pin,
  onTransition: () => requestAnimationFrame(() => requestAnimationFrame(() => release.afterPaint())),
});
if (router) void router.start().then(started => {
  if (started) return;
  const error = document.querySelector('body > [role="alert"]');
  if (!error) return;
  const camp = document.createElement('a');
  camp.href = new URL('worlds.html#camp', base).href;
  camp.textContent = locale === 'zh' ? '回营' : 'Camp';
  camp.style.cssText = 'color:#ffd681;padding:14px';
  // An initial failure can precede the first installed host.
  camp.rel = 'external';
  error.append(camp);
});
