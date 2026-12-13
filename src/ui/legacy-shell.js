import { assetUrl } from './asset-url.js';
import { contextModel } from './context-model.js';
import { createMountScope } from './mount-scope.js';
import { createOfflineRun } from './offline-run.js';
import { mountPresentationLife } from './presentation-life.js';
import { createReleaseClient } from './release-client.js';
import { validateRelease } from './release-schema.js';
import { bindReleasePanel, releasePanelModel, renderReleasePanel } from './release-panel.js';
import { decodeJson, fetchEntity } from './version-probe.js';

const line = (kind, text) => ({ public: true, kind, text });
const settingsSheet = dialog => dialog.open && ['settings', 'kiln-settings'].includes(dialog.dataset.sheet);

export function mountLegacyShell({ root, bands, host, settings, closeSettings, read }) {
  const scope = createMountScope();
  const { signal, listen, raf, own } = scope;
  const life = mountPresentationLife({ root, signal });
  const { buildId, base = document.baseURI } = globalThis.__SG_RELEASE__ ?? {};
  const pinned = page => new URL('r/' + buildId + '/' + page, base).href;
  const banner = document.createElement('header');
  banner.className = 'legacy-banner';
  banner.innerHTML = '<strong></strong><span></span><a></a>';
  const [title, compact, back] = banner.children;
  back.href = buildId ? pinned('worlds.html#start') : './worlds.html#start';
  root.classList.add('legacy');
  root.prepend(banner);

  function stylesheet(name) {
    const href = assetUrl('./src/ui/styles/' + name + '.css', host);
    if (!href) return false;
    const url = new URL(href, document.baseURI).href;
    if ([...document.styleSheets].some(sheet => sheet.href === url)) return true;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    own(() => link.remove());
    return new Promise(resolve => {
      link.onload = () => resolve(true);
      link.onerror = () => resolve(false);
      document.head.append(link);
    });
  }
  void stylesheet('lifecycle');

  function pinLinks(container) {
    if (!buildId) return;
    for (const link of container.querySelectorAll('a[href^="./"]')) {
      const page = link.getAttribute('href').slice(2);
      if (['worlds.html', 'custom.html'].includes(page)) link.href = pinned(page);
    }
  }
  function refresh() {
    pinLinks(bands);
    const zh = read().locale === 'zh';
    title.textContent = zh ? '旧版冒险 · 进度独立' : 'Legacy · Separate save';
    compact.textContent = zh ? '旧版 · 独立进度' : 'Legacy · Separate';
    back.textContent = zh ? '回当前故事' : 'Back to Story';
  }

  // Project only rendered controls and their public descriptions. Never pass a
  // game snapshot, deck, draw pile or unvisited node through to the view.
  const desktop = matchMedia('(min-width: 960px) and (min-height: 600px)');
  let view, loading, scheduled, selection, preview, lookup, hovered;
  function describe(node) {
    if (!node || !bands.contains(node)) return;
    if (node.matches('.map-node[data-node-state="reachable"]')) {
      return { public: true, kind: 'route', name: node.getAttribute('aria-label') };
    }
    if (node.matches('[data-card-id]')) return cardInfo(lookup?.(node));
  }
  function cardInfo(card) {
    if (card) return { public: true, kind: card.result ? 'action' : 'card',
      key: card.id, name: card.name, cost: card.cost, detail: card.rules, reason: card.disabledReason };
  }
  function publish() {
    if (!view || scheduled) return;
    scheduled = raf(() => {
      scheduled = null;
      const { locale, revision = 0, scene, hint } = read();
      const objective = [...bands.querySelectorAll('h1, .kiln-scene-note, .stage-content > p:not(.kiln-kicker), .toolbar-idle > span')]
        .map(node => line('objective', node.textContent));
      const publicRoute = [...bands.querySelectorAll('.map-node:is([data-node-state="reachable"],[data-node-state="current"])')]
        .map(node => line('route', node.getAttribute('aria-label')));
      const model = contextModel({ host, locale, revision, objective, publicRoute,
        scene: line('scene', scene ?? bands.querySelector('.floor-chip')?.textContent),
        selected: selection, focus: describe(document.activeElement), hover: describe(hovered),
        forecast: { ...line('forecast', preview), key: selection?.key, revision }, hints: line('hint', hint) });
      view.update(model);
    });
  }
  async function loadContext() {
    if (!desktop.matches || loading) return;
    loading = true;
    // The optional desktop renderer is delivered independently of the hosts.
    const module = await import('./context-view.js').catch(() => null);
    if (!module || signal.aborted || !await stylesheet('context') || signal.aborted) return;
    view = module.mountContextRails({ gameRoot: root, window, signal });
    view.setModal(!!root.querySelector('dialog[open]'));
    publish();
  }
  listen(desktop, 'change', loadContext);
  listen(bands, 'focusin', publish);
  listen(bands, 'focusout', publish);
  listen(bands, 'pointerover', event => {
    hovered = event.target.closest('[data-card-id], .map-node');
    publish();
  });
  listen(bands, 'pointerout', () => { hovered = null; publish(); });
  function inspect(card, forecast, lookupCard) {
    selection = cardInfo(card);
    preview = forecast;
    lookup = lookupCard;
    publish();
  }

  const confirmation = document.createElement('dialog');
  confirmation.className = 'drawer legacy-confirm';
  root.append(confirmation);
  const pointers = new Set();
  let client, offline, checking, verifying, progress, locked = false;
  let state = buildId ? 'idle' : 'dev';
  // Legacy commits are single-flight. Both hosts publish the new snapshot
  // only after commit and remain busy until the entire turn has settled.
  function clean() {
    const snapshot = read();
    try {
      return !document.hidden && !pointers.size && snapshot.clean && snapshot.current();
    } catch { return false; }
  }
  const safeForUpdate = () => clean() && !root.querySelector('dialog[open]');
  function acquire() {
    if (locked || !safeForUpdate()) return null;
    locked = root.inert = true;
    const { generation } = read();
    return { entryKey: host, drain: () => true,
      valid: () => locked && generation === read().generation && safeForUpdate(),
      release() { locked = root.inert = false; } };
  }
  function panelInput() {
    const status = offline?.state.status;
    return { locale: read().locale, buildId, state, candidateId: client?.ready?.buildId,
      safe: state === 'ready' && clean(), confirming: confirmation.open,
      offline: status === 'uncontrolled' ? 'pending' : status,
      unverifiedBytes: verifying?.total, ...progress };
  }
  let deferred = false;
  function renderPanel() {
    if (!settingsSheet(settings)) return;
    deferred = pointers.size > 0;
    if (deferred) return;
    const container = settings.querySelector('.drawer-content');
    const old = container.querySelector('[data-release-panel]');
    const model = releasePanelModel(panelInput());
    if (old?.dataset.releasePanel === 'checking' && model.state === 'checking' && model.progress) {
      Object.assign(old.querySelector('progress'), model.progress);
      return;
    }
    const html = renderReleasePanel(model);
    if (old) {
      const expanded = old.querySelector('details')?.open;
      const focused = old.contains(document.activeElement);
      old.outerHTML = html;
      const panel = container.querySelector('[data-release-panel]');
      if (expanded) panel.querySelector('details').open = true;
      if (focused) (panel.querySelector('[data-release-action]:not([data-release-action="copy"])') ??
        panel.querySelector('summary'))?.focus({ preventScroll: true });
    } else container.insertAdjacentHTML('beforeend', html);
  }
  function cancel() {
    client?.cancel();
    checking = verifying = progress = null;
    state = 'offline';
    confirmation.close();
    renderPanel();
  }
  async function check(authorization) {
    if (!client) return initialize(true);
    const request = checking = { authorization };
    state = 'checking';
    progress = verifying = null;
    renderPanel();
    const result = await client.checkForUpdate();
    if (checking !== request) return;
    checking = null;
    state = verifying ? 'verify' : result;
    renderPanel();
  }
  function onProgress({ buildId, remaining, total }) {
    // The first callback precedes every asset request. Stop at the manifest
    // until the user approves this exact immutable graph and byte count.
    const consent = checking?.authorization;
    if (consent?.buildId !== buildId || consent.total !== total) {
      verifying = { buildId, total };
      client.cancel();
      return;
    }
    progress = { totalBytes: total, completedBytes: total - remaining };
    renderPanel();
  }
  async function onAction(action) {
    if (action === 'later') {
      client.cancel();
      state = 'idle';
      confirmation.close();
      renderPanel();
      return;
    }
    if (action === 'cancel') return cancel();
    if (action === 'review') {
      closeSettings();
      if (!safeForUpdate()) return;
      confirmation.innerHTML = renderReleasePanel(releasePanelModel({ ...panelInput(), confirming: true }));
      confirmation.showModal();
    } else if (action === 'switch') {
      confirmation.close();
      if (!safeForUpdate() || !await client.activateReadyBuild()) cancel();
    } else await check(action === 'verify' ? verifying : null);
  }
  bindReleasePanel(root, { signal, read: panelInput, onAction });
  listen(confirmation, 'cancel', cancel);
  listen(root, 'pointerdown', e => pointers.add(e.pointerId), true);
  function release(e) {
    if (pointers.delete(e.pointerId) && !pointers.size && deferred) raf(renderPanel);
  }
  listen(document, 'pointerup', release, true);
  listen(document, 'pointercancel', release, true);
  listen(window, 'blur', () => {
    pointers.clear();
    if (deferred) renderPanel();
  });
  listen(window, 'storage', () => { if (state === 'ready' && !clean()) cancel(); });
  listen(window, 'pagehide', () => { if (client) cancel(); });
  listen(document, 'freeze', () => { if (client) cancel(); });
  listen(document, 'visibilitychange', () => { if (document.hidden && client) cancel(); });

  let settingsOpen = false;
  function overlays() {
    const covered = !!root.querySelector('dialog[open]');
    life.setCovered('modal', covered);
    view?.setModal(covered);
    const open = settingsSheet(settings);
    if (open) {
      pinLinks(settings);
      if (!settings.querySelector('[data-release-panel]')) renderPanel();
      if (!settingsOpen && offline) void offline.verify();
    }
    settingsOpen = open;
  }
  const observer = new MutationObserver(overlays);
  for (const dialog of root.querySelectorAll('dialog')) observer.observe(dialog, {
    attributes: true, attributeFilter: ['open'], childList: true,
  });
  own(() => observer.disconnect());

  async function initialize(manual = false) {
    if (checking) return;
    const request = checking = {};
    state = 'checking';
    renderPanel();
    try {
      const data = await fetchEntity(pinned('version.json'), { signal });
      if (checking !== request || signal.aborted) return;
      const pin = validateRelease(decodeJson(data), buildId);
      const packages = { entryKey: host, packageKeys: [host] };
      offline = createOfflineRun({ ...pin, ...packages, root: base, built: true, onChange: renderPanel });
      client = createReleaseClient({ ...pin, base, safeForUpdate, acquire, onProgress,
        compatible: candidate => candidate.schema === pin.schema,
        prepareOffline: candidate => !offline.state.available || offline.candidate({ ...candidate, ...packages }),
        pinWorker: (_, candidate) => offline.candidate({ ...candidate, ...packages }, crypto.randomUUID()) });
      own(() => { client.dispose(); offline.dispose(); });
      checking = null;
      state = 'idle';
      renderPanel();
      await offline.afterPaint();
      if (offline.state.status === 'online') void offline.prepare();
      if (manual && !checking && state === 'idle') void check();
    } catch {
      if (checking === request) cancel();
    }
  }
  raf(() => raf(() => {
    void loadContext();
    if (buildId) void initialize();
  }));
  listen(window, 'pagehide', event => { if (!event.persisted) scope.abort(); });
  return { refresh, inspect, safeForUpdate, newRun() {
    offline?.setRun([host]);
    if (offline) void offline.prepare();
  } };
}
