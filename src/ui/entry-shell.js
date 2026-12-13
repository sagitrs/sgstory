import { STARTING_GOLD } from '../worlds/climb-rules.js';
import { validWorldSeed } from '../engine/world-expedition.js';
import { arcPanel } from './arc-panels.js';
import { contextModel } from './context-model.js';
import { loadLocale, saveLocale } from './i18n.js';
import { createMountScope } from './mount-scope.js';
import { CAMP_HREF } from './portal-routes.js';
import { waitForSaveTurn } from './storage.js';
import { WORLDS_SAVE_KEY } from './story-envelope.js';
import { appearanceMarkup, paintTravelerPreferences } from './traveler-copy.js';
import { mountTravelerPersona } from './traveler-persona.js';

const empty = Object.freeze([]);
const kit = Object.freeze({ upgradedStarterIds: empty, vaultCardIds: empty, relicIds: empty, activeKeepsake: null });

// Only null after admission qualifies. All other bytes belong to the host's
// original reader, including legacy, unrecognized and corrupt envelopes.
async function admit(storage, signal, { requireCoordinator = false } = {}) {
  const raw = storage?.getItem(WORLDS_SAVE_KEY);
  if (raw !== null && typeof raw !== 'string') throw new Error('Unreadable save');
  if (raw !== null && !requireCoordinator) return { empty: false, generation: null };
  const turn = await waitForSaveTurn(WORLDS_SAVE_KEY, { requireCoordinator });
  signal.throwIfAborted();
  if (turn.status !== 'ready' || turn.generation === undefined) throw new Error('Save unavailable');
  const live = storage?.getItem(WORLDS_SAVE_KEY);
  if (live !== null && typeof live !== 'string') throw new Error('Unreadable save');
  return { empty: live === null, generation: turn.generation };
}

export async function mountEntryShell(options) {
  const { root, scope, storage, release, life, contextRails, publishContext,
    prepare, install, navigate, sequence } = options;
  let route = options.route;
  const shell = createMountScope();
  const retire = scope.own(() => shell.abort());
  const { signal, listen } = shell;
  const local = { seed: '', advanced: false, loadout: { ...kit, principal: 0 } };
  let locale = loadLocale(storage, navigator);
  const t = (zh, en) => locale === 'zh' ? zh : en;
  let epoch = 0, intent, handoff, host, panel, generation, loading;
  const appearance = mountTravelerPersona(storage, window, () => {
    if (panel && !intent) render();
    if (dialog.open) paintTravelerPreferences(dialog, appearance, locale);
  }, { signal });
  root.classList.add('entry');
  root.innerHTML = '<header><strong>F20</strong><button data-control="settings" aria-haspopup="dialog"></button></header>' +
    '<main data-panel-key="entry"></main><p role="status"></p><dialog aria-labelledby="entry-settings"></dialog>';
  const main = root.querySelector('main');
  const message = root.querySelector('[role=status]');
  const settings = root.querySelector('button');
  const dialog = root.querySelector('dialog');
  let binding;

  function preferences() {
    binding?.dispose();
    dialog.innerHTML = `<h2 id="entry-settings">${settings.textContent}</h2>
      <button data-control="lang-zh" data-lang="zh" aria-pressed="${locale === 'zh'}">中文</button>
      <button data-control="lang-en" data-lang="en" aria-pressed="${locale === 'en'}">English</button>
      ${appearanceMarkup(appearance, locale)}
      <div data-build></div><form method="dialog"><button>${t('关闭', 'Close')}</button></form>`;
    binding = release.bindPanel(dialog.querySelector('[data-build]'), { locale, signal, opener: settings });
  }
  function cover(open) {
    life.setCovered('settings', open);
    contextRails.setModal(open);
  }
  listen(settings, 'click', () => {
    preferences();
    dialog.showModal();
    cover(true);
  });
  listen(dialog, 'close', () => {
    binding?.dispose();
    cover(false);
    settings.focus({ preventScroll: true });
  });
  shell.own(() => cover(false));
  listen(dialog, 'click', ({ target }) => {
    const { personaChoice, lang } = target.closest('button')?.dataset ?? {};
    if (personaChoice) return appearance.select(personaChoice);
    if (lang) {
      locale = lang;
      saveLocale(storage, locale);
      label();
      if (panel) render();
    } else return;
    preferences();
    dialog.querySelector('[data-lang][aria-pressed=true]').focus();
  });

  function label() {
    settings.textContent = t('设置', 'Settings');
    document.documentElement.lang = t('zh-CN', 'en');
    document.title = t('SGStory · 旅程', 'SGStory · Story');
    publishContext(contextModel({ host: 'index', locale }));
  }
  function render() {
    panel = arcPanel({ name: 'start', local, locale, persona: appearance.persona });
    main.innerHTML = panel.html;
    for (const img of main.querySelectorAll('img')) img.fetchPriority = 'high';
  }
  function invalidate() {
    epoch++;
    intent = handoff = null;
    main.removeAttribute('aria-busy');
    settings.disabled = false;
    message.textContent = '';
  }
  function recovery() {
    invalidate();
    panel = null;
    main.innerHTML = `<h1 role="alert">${t('无法读取旅程', 'Unable to load journey')}</h1>
      <button data-retry>${t('重试', 'Retry')}</button>
      <a href="${CAMP_HREF}">${t('回营', 'Camp')}</a>`;
  }
  function preload() {
    return loading ??= prepare()
      .catch(error => { loading = null; throw error; });
  }
  async function promote(next, prepared, bootIntent) {
    retire();
    root.classList.remove('entry');
    host = await install(next, prepared, bootIntent);
    stopWatching();
    return host;
  }

  // Run the actual handoff under the router's same-entry lock. Navigation
  // stays available while the first fight is downloading.
  async function start(job) {
    const seedText = local.seed;
    const { principal } = local.loadout;
    if (!validWorldSeed(seedText.trim()) || !Number.isInteger(principal) ||
        principal < 0 || principal > Math.min(200, STARTING_GOLD)) {
      message.textContent = t('请检查种子和本金', 'Check the seed and principal.');
      return;
    }
    const token = sequence(), turn = epoch;
    const current = () => turn === epoch && !scope.signal.aborted && !document.hidden &&
      location.href === route.href && history.state?.routeKey === route.routeKey;
    const request = intent = Object.freeze({
      job, seedText, value: seedText.trim() || crypto.getRandomValues(new Uint32Array(1))[0],
      loadout: Object.freeze({ ...local.loadout }), advanced: local.advanced,
      routeToken: route.routeKey, generation, intentId: crypto.getRandomValues(new Uint32Array(4)).join('-'),
      isCurrent: current, signal: scope.signal,
    });
    main.setAttribute('aria-busy', 'true');
    settings.disabled = true;
    for (const node of main.querySelectorAll('button,input')) node.disabled = true;
    message.textContent = t('进入首战…', 'Entering first fight…');
    try {
      const prepared = await preload();
      if (intent !== request || signal.aborted) return;
      const check = await admit(storage, signal, { requireCoordinator: true });
      if (intent !== request) return;
      if (!current() || token !== sequence() || !check.empty || check.generation !== generation) return recovery();
      handoff = { prepared, request };
      if (!await navigate(route.href, { replace: true }) && !signal.aborted) recovery();
    } catch {
      if (!signal.aborted && intent === request) recovery();
    }
  }
  listen(main, 'input', ({ target }) => {
    const action = panel?.actions[target.dataset.arcAction];
    if (action?.id === 'seed') local.seed = target.value;
    if (action?.id === 'principal') local.loadout.principal = Number(target.value);
  });
  listen(main, 'click', event => {
    const control = event.target.closest('button');
    if (!control || root.inert || intent || document.hidden) return;
    if (control.hasAttribute('data-retry')) return void navigate(route.href, { replace: true });
    const action = panel?.actions[control.dataset.arcAction];
    if (action?.kind === 'start') void start(action.job);
    if (action?.id === 'advanced') {
      local.advanced = !local.advanced;
      render();
      main.querySelector('[data-arc-action=advanced]').focus({ preventScroll: true });
    }
  });
  const stopWatching = scope.listen(window, 'storage', ({ key }) => {
    if (key === null || key === WORLDS_SAVE_KEY || key.startsWith(WORLDS_SAVE_KEY + '.')) {
      if (signal.aborted) epoch++;
      else recovery();
    }
  });
  const suspend = () => { if (intent) recovery(); };
  listen(document, 'visibilitychange', () => { if (document.hidden) suspend(); });
  listen(document, 'freeze', suspend);
  listen(window, 'pagehide', suspend);
  listen(window, 'pageshow', event => { if (event.persisted) suspend(); });

  async function refresh(next, flags) {
    if (host) return host.refresh(next, flags);
    if (handoff && !flags?.persisted && next.routeKey === route.routeKey && next.href === route.href) {
      const { prepared, request } = handoff;
      handoff = null;
      if (request === intent && request.isCurrent()) return promote(next, prepared, request);
    }
    invalidate();
    if (next.hash && next.hash !== '#start') return promote(next, await (loading ?? prepare()));
    route = next;
    const turn = epoch;
    try {
      const read = await admit(storage, signal);
      if (turn !== epoch) return;
      if (!read.empty) return promote(next, await (loading ?? prepare()));
      if (!next.hash) {
        const start = new URL(next.href);
        start.hash = '#start';
        return navigate(start.href, { replace: true });
      }
      generation = read.generation;
      render();
      // Let the class picker paint first. A click can still start loading immediately.
      shell.raf(() => shell.raf(() => {
        if (!signal.aborted && !intent && panel && turn === epoch) void preload().catch(() => {});
      }));
    } catch (error) {
      if (signal.aborted) throw error;
      recovery();
    }
  }
  label();
  await refresh(route);
  return {
    snapshotUI: () => host ? host.snapshotUI() : { scrollByPanel: { entry: main.scrollTop } },
    canLeave: next => {
      if (host) return host.canLeave(next);
      if (intent && (!handoff || next.href !== route.href || next.routeKey !== route.routeKey)) invalidate();
      return true;
    },
    safeForUpdate: () => host?.safeForUpdate() ?? false,
    refresh,
    dispose: () => host?.dispose(),
  };
}
