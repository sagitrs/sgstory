import { isCupGameId, resolveCupVersion } from '../engine/cup-version.js';
import { cupTier, KILN_CUP_DUEL_V2 } from '../engine/pantheon-cup-duel.js';
import { tavernRules } from '../engine/tavern.js';
import { ARCHIVED_TAVERN_TABLES, PRACTICE_JOBS, TAVERN_TABLES } from '../worlds/tavern-tables.js';
import { GAME_SOUND_KEY, mountGameAudio } from './audio-bus.js';
import { button, esc } from './components/primitives.js';
import { COMBAT_PACE_KEY, combatPaceMarkup, mountCombatPace, paintCombatPacePreferences } from './combat-pace.js';
import { LOCALE_KEY, loadLocale, saveLocale } from './i18n.js';
import { MINIGAME_VIEWS, handleMinigameControl, minigameAnnouncement, minigameControl,
  minigameMarkup, minigameText, miningFocus, minigameReceiptText, minigameRules } from './minigame-view.js';
import { digDelta } from './dig-stage.js';
import { createOfflineRun } from './offline-run.js';
import { validateManifest, validateRelease } from './release-schema.js';
import { decodeJson, deploymentRoot, fetchEntity } from './version-probe.js';
import { mountTablePresentation } from './table-motion.js';
import { CINEMA_PACKAGE_KEY, tablePackageForGame, tavernTablePackages } from './table-packages.js';
import { tavernBadgesProjection, tableResult } from './table-result.js';
import { lobbyJobFor, lobbyJobPrompt, lobbyLegacyLabel, lobbyTableFor, lobbyText,
  renderJobPrompt, renderTavernLobby } from './tavern-lobby.js';
import { assertFreshTavernTable, beginRetry } from './tavern-retry.js';
import { CAMP_HREF, TAVERN_HREF } from './portal-routes.js';
import { tavernText } from './tavern-copy.js';
import { TAVERN_KEY, openTavernSlot, randomTable, readTavern } from './tavern-storage.js';
import { appearanceMarkup, jobName, paintTravelerPreferences, travelerTranslator } from './traveler-copy.js';
import { TRAVELER_PERSONA_KEY, mountTravelerPersona } from './traveler-persona.js';

import { contextModel } from './context-model.js';
import { mountPresentationLife } from './presentation-life.js';
import { releasePanelModel, renderReleasePanel } from './release-panel.js';

export const HOST_MODE = 'tavern';
export const HOST_STYLES = ['./src/ui/styles/main.css', './src/ui/styles/worlds.css', './src/ui/styles/minigame.css',
  './src/ui/styles/tavern.css', './src/ui/styles/lifecycle.css', './src/ui/styles/context.css'];

export function createHostTemplate() {
  return `<div id="tavern-page"></div>
    <dialog id="tavern-sheet" aria-labelledby="tavern-sheet-title"></dialog>
    <p class="tavern-live" aria-live="polite"></p>`;
}

// The legacy Pantheon mute preference is a read-only fallback for the shared sound key.
function preferences(storage, scope) {
  const writable = new Set([TRAVELER_PERSONA_KEY, COMBAT_PACE_KEY, GAME_SOUND_KEY]);
  const readable = new Set([...writable, 'sgstory.pantheon.sound.v1']);
  const listeners = new Set();
  const prefs = storage && {
    getItem: key => readable.has(key) ? storage.getItem(key) : null,
    setItem(key, value) { if (writable.has(key)) storage.setItem(key, value); },
  };
  scope.listen(window, 'storage', event => {
    if (event.storageArea && event.storageArea !== storage) return;
    const { key } = event;
    if (key !== null && !readable.has(key)) return;
    for (const notify of listeners) notify({ key, storageArea: prefs });
  });
  const events = {
    document,
    addEventListener(type, fn) {
      if (type === 'storage') listeners.add(fn);
      else window.addEventListener(type, fn);
    },
    removeEventListener(type, fn) {
      if (type === 'storage') listeners.delete(fn);
      else window.removeEventListener(type, fn);
    },
  };
  return { storage: prefs, events };
}

const catalog = [...TAVERN_TABLES, ...ARCHIVED_TAVERN_TABLES];
const byId = new Map(catalog.map(table => {
  if (!MINIGAME_VIEWS.includes(table.gameId)) throw new TypeError('Missing Tavern table view');
  if (isCupGameId(table.gameId)) {
    const { gameId, printingId } = table;
    resolveCupVersion({ host: HOST_MODE, rules: { schema: 'tavern/1', rules: 'starter/1', cupGameId: null },
      opening: ARCHIVED_TAVERN_TABLES.includes(table) ? { gameId, printingId } : null, sourceId: 'tavern/' + printingId });
  }
  return [table.gameId, table];
}));

export async function mountHost({ root, route: initialRoute, pin, scope, navigate: routerNavigate,
  publishContext, release, contextRails, life, loadCinema = () => import('./table-cinema.js') }) {
  const { signal } = scope;
  signal.throwIfAborted();
  let currentRoute = initialRoute ?? { hash: location.hash };
  const pointers = new Set();
  let frozen = false, panelBinding, localChange;
  life ??= mountPresentationLife({ root, signal });
  const page = root.querySelector('#tavern-page');
  const modal = root.querySelector('#tavern-sheet');
  const live = root.querySelector('.tavern-live');
  const control = id => [...root.querySelectorAll('[data-control]')].find(element => element.dataset.control === id);
  const dialog = 'aria-haspopup="dialog"';
  let storage;
  try { storage = window.localStorage; } catch { /* The catalog remains available. */ }
  const prefs = preferences(storage, scope);
  // A coordinator request can outlive its host. Guard the actual storage
  // boundary, leaving a write already issued in its transaction to complete.
  const slotStorage = {
    getItem(key) { signal.throwIfAborted(); return storage.getItem(key); },
    setItem(key, value) { signal.throwIfAborted(); storage.setItem(key, value); },
  };
  let locale = loadLocale(storage, navigator);
  let practiceJob = 'warrior', published, projection, notice = 'checking', focusReturn;
  let pending = false, readId = 0, suspended = false, refreshPending = false;
  let offlineTableId;
  const downloads = new Set();
  let retry, jobTable, board, finishTurn;
  let presenting = false, cinemaFailed = false, cinemaToken = 0;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const cinemaScene = () => page.querySelector('[data-pantheon][data-cinema]');
  const audio = mountGameAudio({ ...prefs, signal, onChange: syncSoundUi });
  // Only actual table controls unlock sound. Capture listeners on the shared
  // root also see the lobby, dialogs and the gesture that opens a table.
  const presentation = mountTablePresentation({
    root, life, signal, pace: () => pace.pace, locale: () => locale,
    audio: { play: audio.play, stop: audio.stop, unlock() {} },
    host: {
      kind: HOST_MODE, onFinish: () => finishTurn?.(),
      onPlan({ plan, delta }) {
        // WAAPI starts on the next frame. Let the last frame finish before
        // the shared wall-clock cleanup cancels the animation handles.
        if (!delta && plan.durationMs) plan.durationMs += 50;
      },
    },
    async loadCinema() {
      const owner = board;
      try { return await loadCinema(); }
      catch (error) {
        if (owner === board && !owner.signal.aborted && !pending && !suspended && cinemaScene()) {
          cinemaFailed = true;
          cancelCinema();
          render();
        }
        throw error;
      }
    },
  });
  const appearance = mountTravelerPersona(prefs.storage, prefs.events,
    () => paintTravelerPreferences(modal, appearance, locale), { signal });
  const pace = mountCombatPace(prefs.storage, prefs.events, () => {
    cancelCinema();
    const scene = cinemaScene();
    if (scene) scene.dataset.pace = pace.pace;
    paintCombatPacePreferences(modal, pace, locale);
  }, { signal });

  const t = key => tavernText(locale)(key);
  const localized = pair => pair[locale === 'zh' ? 1 : 0];
  const lang = () => locale === 'zh' ? 'zh-CN' : 'en';
  const label = (id, key, attrs) => button(id, esc(t(key)), attrs);
  const paragraph = text => `<p>${esc(text)}</p>`;
  const title = table => table.lobbyTitle ? localized(table.lobbyTitle) : table.printing.title[lang()];
  const route = () => ['#table', '#receipt'].includes(currentRoute.hash) ? currentRoute.hash.slice(1) : '';
  const settingsButton = () => button('settings', '<span aria-hidden="true">⚙</span>',
    `${dialog} aria-label="${esc(t('settings'))}"`);
  const abandonText = () => t(published?.state?.active?.gameId === KILN_CUP_DUEL_V2 ? 'abandonCup' : 'abandonText');
  const host = table => ({
    ...(table?.gameId === KILN_CUP_DUEL_V2 && !notice && !retry && !cinemaFailed && { cinema: { soundOn: audio.enabled } }),
    kind: HOST_MODE, retry: !!retry, ledger: published?.state?.ledger, printing: byId.get(table?.gameId)?.printing,
    settings: retry ? button('tavern-exit-retry', esc(t('back'))) : settingsButton(),
    practice: lobbyLegacyLabel(table?.gameId, locale)
      ? [lobbyLegacyLabel(table.gameId, locale), jobName(table.practiceJobId, locale), retry?.read().badge].filter(Boolean).join(' · ')
      : retry ? retry.read().badge : t('practice'),
    back: t('back'), prize: t('prize'), upgrade: t('upgrade'),
    againDisabled: Boolean(published?.state?.active), awardUpgrade: t('awardUpgrade'), hungover: t('hungover'), abandon: t('abandon'), abandonText: abandonText(),
  });

  function ledgerText(table) {
    const entry = published?.state?.ledger[table.gameId];
    if (!entry?.played) return '—';
    const counts = ['played', 'finished', 'abandoned', 'wins', 'perfects'].map(key => `${t(key)} ${entry[key]}`);
    const bests = Object.entries(table.metricLabels).map(([key, words]) => {
      const value = entry.bests[key], unit = table.metricFormats?.[key];
      const display = value === null ? '—' : unit === '+' ? `+${value}` : `${value}${unit ?? ''}`;
      return `${localized(words)} ${display}`;
    });
    return [...counts, ...bests].join(' · ');
  }

  function lobby() {
    const html = renderTavernLobby({ state: published?.state, locale, checking: !!notice });
    if (!notice || notice === 'checking') return html;
    return html.replace(/<p class="tavern-checking".*?<\/p>/,
      `<section class="tavern-notice" role="status">${paragraph(t(notice))}${label('tavern-reload', 'reload')}</section>`);
  }

  function records(trigger) {
    const { ledger = {}, last, active } = published.state ?? {};
    const model = tavernBadgesProjection({ ledger, last, printings: catalog.map(row => row.printing), locale: lang() });
    const recent = last ? `<section><h3>${esc(model.last.title)} · ${esc(jobName(last.practiceJobId, locale))}</h3>
      ${label('tavern-last', 'lastResult')}${active ? '' : button('tavern-retry', esc(model.last.label))}</section>` : '';
    const rows = model.tables.map(({ gameId, title, origin, medals, bests }) => {
      const marks = [['finished', medals.firstFinished], ['wins', medals.firstWin], ['perfects', medals.perfect]]
        .map(([key, earned]) => `${earned ? '★' : '☆'} ${t(key)}`).join(' · ');
      const scores = Object.values(bests).map(item => item.display).join(' · ');
      const xp = ledger[gameId]?.toleranceXP ?? 0;
      const tolerance = gameId === KILN_CUP_DUEL_V2 ? paragraph(`${t('tolerance')} Lv${cupTier(xp).level} · ${xp}/100 XP`) : '';
      return `<section><h3>${esc(title)} · ${esc(scores)}</h3>
        ${paragraph([origin.label, origin.sourceTitle, origin.sourcePackId].join(' · '))}
        ${paragraph(marks)}${tolerance}</section>`;
    });
    const legacy = ARCHIVED_TAVERN_TABLES.filter(row => ledger[row.gameId]?.played)
      .map(row => `<h3>${esc(lobbyLegacyLabel(row.gameId, locale))}</h3>${paragraph(ledgerText(row))}`);
    sheet('records', lobbyText(locale, 'recordLabel'), recent + rows.join('') + legacy.join(''), '', trigger);
  }

  function syncSoundUi() {
    const toggle = page.querySelector('[data-control="pantheon-sound"]');
    if (!toggle) return;
    toggle.setAttribute('aria-pressed', String(audio.enabled));
    toggle.querySelector('svg path:last-child').setAttribute('d', audio.enabled ? 'M16 9q3 3 0 6M19 6q6 6 0 12' : 'M4 3l16 18');
  }

  function unmaskCinema() {
    presenting = false;
    delete page.dataset.cinemaMasked;
    if (!suspended && !page.hasAttribute('data-checking')) page.inert = false;
  }

  function cancelCinema(replacing = false) {
    cinemaToken++;
    presentation.cancel();
    if (!replacing) finishTurn?.();
    finishTurn = null;
    if (presenting) unmaskCinema();
  }

  function discardRetry() {
    if (!retry) return;
    retry.dispose();
    retry = null;
    board?.abort();
    closeSheet(false);
  }

  function publish() {
    if (retry || !publishContext || signal.aborted || suspended || presenting) return;
    const { table, scene, receipt } = projection ?? {};
    const descriptor = byId.get(table?.gameId);
    const word = key => minigameText(key, locale, table.gameId);
    const hints = [];
    if (receipt) hints.push(minigameReceiptText(receipt, locale, host()));
    else if (scene) {
      const view = scene.view;
      if (table.gameId === KILN_CUP_DUEL_V2) {
        // Only the public meters and announced trials. Never enumerate cup slots.
        hints.push(`${word('player')} ${view.playerTipsy}/${view.playerMaxTipsy} · ${word('keeper')} ${view.keeperTipsy}/15`,
          ...view.trialIds.map(word));
        if (view.outcome) hints.push(word(view.outcome));
        if (view.last) hints.push(`${word('recap')} · ${word('player')} ${view.last.playerTipsy} · ${word('keeper')} ${view.last.keeperTipsy}`);
      } else {
        hints.push(word('risk'));
        if (view.saboteur) hints.push(`${word('intent')} · ${word(view.saboteur.faceUp ?? 'spent')}`);
        hints.push(minigameAnnouncement(scene, locale));
      }
    }
    const last = published?.state?.last;
    if (!projection && !published?.state?.active && !notice && byId.has(last?.gameId)) {
      const result = tavernRules.replay(last).receipt;
      hints.push(`${t('lastResult')} · ${title(byId.get(last.gameId))}`, minigameReceiptText(result, locale, host()));
    }
    const line = (kind, text) => ({ public: true, kind, text });
    publishContext(contextModel({ host: HOST_MODE, locale, revision: published?.state?.revision ?? 0,
      scene: line('scene', table ? `${t('job')} · ${jobName(table.practiceJobId, locale)}` : t('title')),
      objective: descriptor && line('objective', `${title(descriptor)} · ${word('intro')}`),
      publicRoute: line('route', t('note')), hints: hints.map(text => line('hint', text)) }));
  }

  function publicFrame() {
    const { table, receipt, scene } = projection;
    return { sceneId: table.tableId, tableId: table.tableId, gameId: table.gameId,
      revision: published.state.revision, cinemaAllowed: !!host(table).cinema,
      afterPublic: receipt ? { receipt } : { view: scene.view }, signal: board.signal };
  }

  function boardMarkup(table, effect) {
    const { scene, receipt } = projection;
    const gameId = table.gameId;
    const before = effect?.beforePublic;
    const delta = before?.saboteur ? digDelta(before, effect.action, receipt ?? scene.view) : undefined;
    const markup = minigameMarkup(scene?.view, locale, { gameId, receipt, host: host(table),
      before, delta, action: effect?.action });
    const legacy = lobbyLegacyLabel(gameId, locale);
    const badge = legacy ? paragraph(legacy + ' · ' + jobName(table.practiceJobId, locale)) : '';
    const recap = retry && receipt ? tableResult({ host: HOST_MODE, receipt, locale: lang(), retry: true })
      .last.lines.map(paragraph).join('') : '';
    if (receipt) {
      const extra = badge + (retry ? paragraph(retry.read().badge) + recap : '');
      return extra ? markup.replace('<nav>', extra + '<nav>') : markup;
    }
    if (retry && scene.view.saboteur) {
      return markup.replace('</h1>', `<small>${esc(localized(['Replay · Unscored', '复盘 · 不计分']))}</small></h1>`);
    }
    return markup;
  }

  function render(focus = document.activeElement?.dataset.control, effect) {
    if (suspended || page.hasAttribute('data-checking')) return;
    if (!effect) cancelCinema(true);
    board?.abort();
    board = new AbortController();
    const mask = effect?.cinemaAllowed && !motion.matches;
    if (mask) {
      presenting = true;
      page.dataset.cinemaMasked = '';
      page.inert = true;
    }
    const previousScroll = page.querySelector('main')?.scrollTop ?? 0;
    document.documentElement.lang = lang();
    document.title = `SGStory · ${t('title')}`;
    const state = published?.state, target = route();
    const replay = retry?.read();
    const table = replay?.table ?? (target === 'table' ? state?.active : target === 'receipt' ? state?.last : null);
    projection = replay ? { table, receipt: replay.receipt, scene: { gameId: table.gameId, view: replay.view } } :
      byId.has(table?.gameId) && !notice ? tavernRules.replay(table) : null;
    const active = state?.active;
    const tableId = active?.tableId ?? null;
    if (offlineTableId !== tableId) {
      offlineTableId = tableId;
      release?.offline?.setRun?.(['tavern', 'tavern-lobby', ...tavernTablePackages({ activeGameId: active?.gameId })]);
    }
    // The first-play hint disappears on reroll. Reserve its space so
    // the two tray actions stay under the same fingers.
    const trayHeight = effect?.action[0] === 'mg-cup-reroll' &&
      page.querySelector('[data-trial]')?.getBoundingClientRect().height;
    page.innerHTML = projection ? boardMarkup(table, effect) : lobby();
    // Keep translated controls in fixed slots, including the text menu
    // which shares the compact board icon's selector.
    if (!projection) {
      for (const item of page.querySelectorAll('.tavern-header a, .tavern-header button, .tavern-subheader button, .tavern-row button')) {
        item.style.minHeight = '46px';
        item.style.fontSize = '14px';
        item.style.paddingInline = '6px';
        item.style.flex = '0 0 72px';
      }
    }
    if (trayHeight) page.querySelector('[data-trial]').style.minHeight = trayHeight + 'px';
    const main = page.querySelector('main');
    if (main) {
      main.dataset.panelKey = 'tavern';
      main.scrollTop = previousScroll;
    }
    publish();
    const scene = cinemaScene();
    if (scene) scene.dataset.pace = pace.pace;
    if (presenting) return;
    if (!effect) paintRestingBoard(scene);
    if (!modal.open && focus) control(focus)?.focus({ preventScroll: true });
  }

  async function paintRestingBoard(scene = cinemaScene()) {
    if (!scene || retry || modal.open || pending || suspended) return;
    // Publish inline art immediately. Track bitmap replacements separately from
    // slot writes, with a bounded fallback for missing or slow images.
    scene.dataset.pending = 'art';
    try {
      await presentation.publish(publicFrame());
    } finally {
      const settle = frames => {
        if (frames && scene.isConnected && scene.querySelector('[data-art-key] > svg')) {
          scope.raf(() => settle(frames - 1));
        } else delete scene.dataset.pending;
      };
      settle(12);
    }
  }

  async function navigate(target, focus, replace = false, effect) {
    const hash = target ? `#${target}` : '';
    const paint = () => {
      live.textContent = '';
      render(focus, effect);
    };
    // The router calls refresh before resolving navigation. Paint the saved
    // projection there, without a second slot read or a second history entry.
    if (hash !== currentRoute.hash && routerNavigate) {
      localChange = { hash, paint };
      try {
        const accepted = await routerNavigate(TAVERN_HREF + hash, { replace });
        if (signal.aborted || suspended) return;
        if (accepted === false) return render();
        if (!localChange) {
          if (!presenting && focus) control(focus)?.focus({ preventScroll: true });
          return;
        }
      } finally { localChange = null; }
    } else if (!routerNavigate && hash !== location.hash) {
      history[replace ? 'replaceState' : 'pushState'](history.state, '', location.pathname + location.search + hash);
    }
    currentRoute = { ...currentRoute, hash };
    paint();
  }

  function cover(open) {
    life.setCovered('tavern-sheet', open);
    contextRails?.setModal(open);
  }

  function releaseBinding() {
    if (typeof panelBinding === 'function') panelBinding();
    else panelBinding?.dispose?.();
    panelBinding = null;
  }

  function closeSheet(restore = true) {
    if (!modal.open) return;
    releaseBinding();
    jobTable = null;
    modal.close();
    cover(false);
    modal.replaceChildren();
    delete modal.dataset.sheet;
    if (restore) paintRestingBoard();
    if (restore) control(focusReturn)?.focus({ preventScroll: true });
  }

  function sheet(id, heading, body, footer, trigger) {
    cancelCinema();
    const open = modal.open;
    if (!open) focusReturn = trigger?.dataset.control;
    modal.dataset.sheet = id;
    modal.innerHTML = `<header><h2 id="tavern-sheet-title">${esc(heading)}</h2></header>
      <div class="drawer-content">${body}</div>
      <footer>${label('tavern-close', id.endsWith('leave') ? 'cancel' : 'close')}${footer}</footer>`;
    if (!open) {
      modal.showModal();
      cover(true);
    } else modal.querySelector('button').focus();
  }

  // The release controller owns the run and optional cinema. A table
  // download must verify the lobby and one minimum together without changing
  // the current run. Read only pinned metadata on an explicit download.
  async function downloadTable(key, target) {
    const { offline } = release;
    const activeId = offlineTableId;
    const valid = () => !signal.aborted && !suspended && activeId === offlineTableId;
    if (downloads.has(key)) return;
    downloads.add(key);
    let disposeClient, ok = false;
    target.disabled = true;
    target.textContent = localized(['Downloading', '下载中']);
    try {
      const base = deploymentRoot(pin.base);
      const read = path => fetchEntity(base + path, { signal });
      const version = validateRelease(decodeJson(await read('r/' + pin.buildId + '/version.json')), pin.buildId);
      const bytes = await read(version.manifestUrl);
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== version.manifestSha256) return;
      const manifest = validateManifest(decodeJson(bytes), pin.buildId);
      if (!valid()) return;
      const options = { packageKeys: ['tavern-lobby', key] };
      let transaction = offline.table(key, manifest, options);
      // The two-argument launcher adapter only exposes single-key selections.
      // Use the same pinned C4 implementation for this joint transaction.
      if (!transaction.packageKeys.includes('tavern-lobby')) {
        const client = createOfflineRun({ built: true, root: base, entryKey: HOST_MODE,
          buildId: pin.buildId, manifestSha256: version.manifestSha256, packageKeys: offline.packageKeys });
        disposeClient = scope.own(client.dispose);
        await client.afterPaint();
        transaction = client.table(key, manifest, options);
      }
      if (valid()) ok = await transaction.download();
    } catch { /* A failed joint transaction never qualifies the run. */ }
    finally {
      downloads.delete(key);
      disposeClient?.();
      if (valid()) {
        target.disabled = ok;
        target.textContent = ok ? localized(['Downloaded', '已下载']) : localized(['Retry', '重试']);
      }
    }
  }

  scope.listen(modal, 'click', event => {
    const target = event.target.closest('[data-release-action="download"]');
    if (!target || !release?.offline?.table || !pin || modal.dataset.sheet !== 'preferences') return;
    const key = target.dataset.releaseValue;
    if (key === CINEMA_PACKAGE_KEY) return;
    event.stopImmediatePropagation();
    if (!target.disabled && (TAVERN_TABLES.some(row => tablePackageForGame(row.gameId) === key) ||
        (published?.state?.active && tablePackageForGame(published.state.active.gameId) === key))) {
      void downloadTable(key, target);
    }
  }, true);

  function settings(trigger, focus) {
    releaseBinding();
    const options = { locale, buildId: release ? pin?.buildId : undefined, safe: safeForUpdate(),
      tables: [...TAVERN_TABLES, ...ARCHIVED_TAVERN_TABLES.filter(row => row.gameId === published?.state?.active?.gameId)]
        .map(table => ({ key: tablePackageForGame(table.gameId), name: title(table) }))
        .concat({ key: CINEMA_PACKAGE_KEY, name: localized(['Optional cinema', '可选影院']) }) };
    const panel = release?.panelModel?.(options);
    const model = panel?.actions ? panel : releasePanelModel({ ...options, ...panel });
    const language = travelerTranslator(locale)('language');
    sheet('preferences', t('settings'), `<fieldset><legend>${esc(language)}</legend><div class="tavern-pair">${['zh', 'en'].map(id =>
      button(`lang-${id}`, id === 'zh' ? '中文' : 'English', `lang="${id === 'zh' ? 'zh-CN' : 'en'}" aria-pressed="${locale === id}"`)).join('')}</div></fieldset>
      ${appearanceMarkup(appearance, locale)}${combatPaceMarkup(pace, locale)}
      <p class="tavern-pace-note">${esc(locale === 'zh' ? '同样控制酒桌演出' : 'Also controls table effects')}</p>
      ${renderReleasePanel(model)}
      <div class="tavern-pair">${projection ? label('tavern-back', 'back') : ''}<a data-focus-key="camp" href="${CAMP_HREF}">${t('camp')}</a></div>`,
    '', trigger);
    panelBinding = release?.bindPanel?.(modal, { ...options, signal, opener: trigger, close: closeSheet, safeForUpdate });
    if (focus) control(focus)?.focus({ preventScroll: true });
  }

  function changeLocale(next) {
    if (locale === next) return;
    const focus = document.activeElement?.dataset.control;
    cancelCinema(true);
    locale = next;
    render(focus);
    if (modal.dataset.sheet === 'preferences') settings(null, focus);
  }

  async function refresh({ watch = false, forceConflict = false } = {}) {
    if (suspended) return;
    if (pending) { refreshPending = true; return; }
    discardRetry();
    board?.abort();
    refreshPending = false;
    const token = ++readId, previous = published;
    const hold = forceConflict || notice === 'conflict' || (watch && (route() === 'table' || modal.open));
    const focus = document.activeElement?.dataset.control;
    // Keep live announcements and the old board out of the document while the
    // reader waits behind a potentially unpublished localStorage write.
    live.textContent = '';
    page.inert = true;
    page.dataset.checking = '';
    if (modal.open) modal.dataset.checking = '';
    cancelCinema(true);
    const next = await readTavern(slotStorage);
    if (token !== readId || suspended) return;
    const changed = previous && (previous.raw !== next.raw || previous.generation !== next.generation);
    delete page.dataset.checking;
    delete modal.dataset.checking;
    page.inert = false;
    if (next.status !== 'ready' || next.recovery || forceConflict || (hold && (changed || notice === 'conflict'))) {
      notice = next.status !== 'ready' ? 'failed' : next.recovery ? 'recovery' : 'conflict';
      published = undefined;
      closeSheet(false);
      render('tavern-reload');
      return;
    }
    published = next;
    notice = null;
    if ((route() === 'table' && !next.state?.active) || (route() === 'receipt' && !next.state?.last)) {
      await navigate('', focus, true);
    } else render(focus);
  }

  function captureTurn(action, prior, table) {
    if (action.kind !== 'command' || route() !== 'table' || !projection?.scene ||
        (table?.gameId === KILN_CUP_DUEL_V2 && !action.command[0].startsWith('mg-cup-')) ||
        projection.table !== table || modal.open || document.hidden) return;
    const beforePublic = projection.scene.view;
    const meta = { sceneId: table.tableId, tableId: table.tableId, gameId: table.gameId,
      action: action.command, revision: prior.revision, expectedRevision: prior.revision + 1 };
    const token = presentation.capture(beforePublic, meta);
    if (token) return { ...meta, token, beforePublic, epoch: cinemaToken, scene: projection };
  }

  function publishedTurn(turn, result) {
    if (!turn || turn.epoch !== cinemaToken || turn.scene !== projection || route() !== 'table' ||
        turn.expectedRevision !== result.state.revision || !presentation.getState().pending) return;
    const table = result.state.active ?? result.state.last;
    const command = table.commands.at(-1);
    if (table.tableId !== turn.tableId || table.gameId !== turn.gameId ||
        table.commands.length !== turn.scene.table.commands.length + 1 ||
        command.length !== turn.action.length || command.some((v, i) => v !== turn.action[i])) return;
    return { token: turn.token, beforePublic: turn.beforePublic, action: command,
      cinemaAllowed: !!host(table).cinema };
  }

  async function commit(action) {
    if (retry || presenting || pending || notice || !published || page.inert || suspended) return;
    const baseline = published, prior = baseline.state, table = prior?.active;
    const focus = document.activeElement?.dataset.control;
    const turn = captureTurn(action, prior, table);
    pending = true;
    root.setAttribute('aria-busy', 'true');
    root.dataset.pending = '';
    let slot, result;
    try {
      slot = await openTavernSlot(slotStorage, baseline);
      if (signal.aborted) return;
      result = await slot.commit({ ...action, revision: prior?.revision ?? null,
        tableId: table?.tableId ?? null, commandCount: table?.commands.length ?? null });
    } catch { result = { status: 'failed' }; }
    finally {
      slot?.close?.();
      pending = false;
      if (!signal.aborted) {
        delete root.dataset.pending;
        root.removeAttribute('aria-busy');
      }
    }
    if (suspended) return;
    if (page.hasAttribute('data-checking') && result.status !== 'saved') return refresh({ forceConflict: true });
    if (result.status === 'stale') return refresh({ forceConflict: true });
    if (result.status !== 'saved') {
      notice = result.status === 'recovery' ? 'recovery' : 'failed';
      published = undefined;
      closeSheet(false);
      return render('tavern-reload');
    }

    published = { ...result, status: 'ready' };
    const closedSheet = modal.open;
    closeSheet(false);
    if (refreshPending) {
      refreshPending = false;
      await refresh({ watch: true });
      if (suspended || notice || published?.raw !== result.raw || published.generation !== result.generation) return;
    }
    const effect = publishedTurn(turn, result);
    const desiredFocus = action.kind === 'open' ? 'settings' : !result.state.active ? minigameControl(table.gameId, 'again') :
      miningFocus(...action.command) ?? (closedSheet ? focusReturn : focus);
    if (action.kind === 'open') await navigate('table', desiredFocus);
    else if (!result.state.active) await navigate('receipt', desiredFocus, true, effect);
    else render(desiredFocus, effect);
    if (!projection || suspended || published?.raw !== result.raw) return;
    const desiredLive = projection.receipt ? minigameReceiptText(projection.receipt, locale, host()) :
      minigameAnnouncement(projection.scene, locale);
    if (!presenting) live.textContent = desiredLive;
    if (!effect || cinemaToken !== turn.epoch) return;
    if (presenting) finishTurn = () => {
      finishTurn = null;
      unmaskCinema();
      publish();
      live.textContent = desiredLive;
      if (!modal.open && desiredFocus) control(desiredFocus)?.focus({ preventScroll: true });
    };
    const accepted = await presentation.publish({ ...publicFrame(), ...effect });
    if (!accepted && cinemaToken === turn.epoch) cancelCinema();
  }

  function submit(...command) {
    if (!retry) return commit({ kind: 'command', command });
    retry.step(command);
    closeSheet(false);
    render(miningFocus(...command) ?? document.activeElement?.dataset.control);
  }

  function start(table, job) {
    if (retry || notice || pending || !published || published.state?.active || !TAVERN_TABLES.includes(table)) return;
    const last = published.state?.last;
    try {
      const next = assertFreshTavernTable(randomTable(table.gameId, job, last), last);
      void commit({ kind: 'open', table: next });
    } catch {
      closeSheet(false);
      notice = 'failed';
      render('tavern-reload');
    }
  }

  function chooseJob(table, trigger, job) {
    const prompt = lobbyJobPrompt(table.order, locale, job);
    if (!prompt) return start(table, lobbyJobFor(table.order));
    jobTable = table;
    practiceJob = prompt.job;
    sheet('job', title(table), renderJobPrompt(prompt), '', trigger);
    control('job-' + practiceJob)?.focus({ preventScroll: true });
  }

  function rules(table, trigger) {
    const { upgrades } = table.practiceContext(projection?.table.practiceJobId ?? published?.state?.active?.practiceJobId ?? 'warrior');
    const metrics = Object.values(table.metricRules ?? {}).map(copy => paragraph(localized(copy))).join('');
    sheet('tavern-rules', title(table), minigameRules(table.gameId, locale,
      { upgrades: upgrades?.length, prize: projection?.scene?.view.prize, host: host() }) + metrics, '', trigger);
  }

  scope.listen(root, 'click', event => {
    const link = event.target.closest('a[href]');
    if (routerNavigate && link?.getAttribute('href') === CAMP_HREF && !event.defaultPrevented &&
        event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
        (!link.target || link.target === '_self') && !link.hasAttribute('download')) {
      event.preventDefault();
      if (modal.dataset.sheet === 'preferences') closeSheet();
      if (canLeave()) {
        discardRetry();
        void routerNavigate(CAMP_HREF, { returnToCamp: true });
      }
      return;
    }
    const clicked = event.target.closest('[data-control]'), id = clicked?.dataset.control;
    if (presenting || pending || localChange || page.inert || suspended) return;
    if (event.isTrusted && !retry && !modal.open && projection && (!projection.receipt || id === 'pantheon-sound') &&
        !lobbyLegacyLabel(projection.table.gameId, locale) && id && id !== 'settings' && !id.endsWith('-rules')) {
      if (id === 'pantheon-sound') {
        const next = !audio.enabled;
        audio.setEnabled(next);
        if (next) audio.unlock(event);
        if (audio.pageOnly) live.textContent = locale === 'zh' ? '仅本页生效' : 'This page only';
        return;
      }
      audio.unlock(event);
    }
    if (retry && (id === 'settings' || id?.startsWith('lang-') || clicked?.dataset.personaChoice || clicked?.dataset.paceChoice)) return;
    if (!clicked || id === 'pantheon-sound' || clicked.getAttribute('aria-disabled') === 'true') return;
    if (id === 'settings') return settings(clicked);
    if (id === 'tavern-close') return closeSheet();
    if (id === 'tavern-reload') {
      notice = 'checking';
      return void refresh();
    }
    if (clicked.dataset.personaChoice) return appearance.select(clicked.dataset.personaChoice);
    if (clicked.dataset.paceChoice) return pace.select(clicked.dataset.paceChoice);
    if (id === 'lang-zh' || id === 'lang-en') {
      const next = id.slice(5);
      if (next !== locale) { saveLocale(storage, next); changeLocale(next); }
      return;
    }
    if (id === 'tavern-back' || id === 'tavern-exit-retry') {
      const order = byId.get(projection?.table.gameId)?.order;
      discardRetry();
      closeSheet(false);
      return navigate('', order && `play-${order}`);
    }
    if (notice || !published) return;
    const { active, last } = published.state ?? {};
    if (jobTable) {
      if (id === 'job-back') return closeSheet();
      if (id === 'job-confirm') return start(jobTable, practiceJob);
      if (id.startsWith('job-') && PRACTICE_JOBS.includes(id.slice(4))) return chooseJob(jobTable, clicked, id.slice(4));
      return;
    }
    if (id === 'tavern-resume' && active && !projection && !modal.open) {
      event.preventDefault?.();
      return navigate('table', 'settings');
    }
    if (!projection && id === 'tavern-record') return records(clicked);
    if (id === 'tavern-last' && last) {
      closeSheet(false);
      return navigate('receipt', minigameControl(last.gameId, 'rules'));
    }
    if (id === 'tavern-retry' && !active && last && !retry) {
      closeSheet(false);
      retry = beginRetry(last, { active, signal });
      return render('tavern-exit-retry');
    }
    const table = TAVERN_TABLES.find(row => [`rules-${row.order}`, `play-${row.order}`, `leave-${row.order}`].includes(id));
    if (table && !projection && !modal.open) {
      const current = byId.get(active?.gameId);
      const resume = current?.order === table.order;
      if (id.startsWith('rules-')) return rules(resume ? current : table, clicked);
      if (!active && id.startsWith('play-')) return chooseJob(table, clicked);
      if (!resume) return;
      if (id.startsWith('play-')) return navigate('table', 'settings');
      return sheet('tavern-leave', t('abandon'), paragraph(abandonText()),
        label('tavern-confirm-leave', 'abandon'), clicked);
    }
    if (!projection && modal.dataset.sheet === 'tavern-leave' && id === 'tavern-confirm-leave') return void submit('mg-forfeit');
    if (!projection) return;
    const { table: current, receipt, scene } = projection;
    const gameId = current.gameId;
    if (id === minigameControl(gameId, 'rules')) return rules(byId.get(gameId), clicked);
    if (receipt && id === minigameControl(gameId, 'again')) {
      if (active || retry) return;
      const version = lobbyTableFor(gameId);
      return version.legacy ? chooseJob(version.table, clicked) : start(version.table, current.practiceJobId);
    }
    if (receipt && id === minigameControl(gameId, 'picker')) {
      discardRetry();
      return navigate('', `play-${byId.get(gameId).order}`);
    }
    handleMinigameControl(clicked, gameId, { view: scene?.view, receipt, locale, modal, sheet, submit, signal: board.signal, host: host(current) });
  });

  scope.listen(modal, 'cancel', event => {
    event.preventDefault();
    if (!pending) closeSheet();
  });
  if (!routerNavigate) scope.listen(window, 'hashchange', () => {
    discardRetry();
    currentRoute = { hash: location.hash };
    if (suspended) return;
    cancelCinema(true);
    closeSheet(false);
    if (page.inert) return;
    if (published && ((route() === 'table' && !published.state?.active) ||
        (route() === 'receipt' && !published.state?.last))) navigate('', undefined, true);
    else render();
  });
  scope.listen(window, 'storage', event => {
    if (event.storageArea && event.storageArea !== storage) return;
    if (retry && event.key && event.key !== TAVERN_KEY) {
      discardRetry();
      render('tavern-record');
    }
    if (event.key === TAVERN_KEY || event.key === null) void refresh({ watch: true });
    if (event.key === COMBAT_PACE_KEY) cancelCinema();
    if (event.key === LOCALE_KEY || event.key === null) {
      const next = loadLocale(storage, navigator);
      if (next === locale) cancelCinema();
      else changeLocale(next);
    }
  });
  function suspend() {
    pointers.clear();
    suspended = true;
    readId++;
    root.dataset.suspended = '';
    root.inert = true;
    discardRetry();
    board?.abort();
    cancelCinema(true);
    audio.stop();
    live.textContent = '';
  }
  scope.listen(window, 'pagehide', suspend);
  function resume() {
    suspended = false;
    page.inert = true;
    page.dataset.checking = '';
    cancelCinema(true);
    if (modal.open) modal.dataset.checking = '';
    changeLocale(loadLocale(storage, navigator));
    delete root.dataset.suspended;
    if (!routerNavigate) root.inert = false;
  }
  if (!routerNavigate) scope.listen(window, 'pageshow', event => {
    if (!event.persisted) return;
    resume();
    void refresh({ watch: true });
  });

  scope.listen(document, 'visibilitychange', () => {
    if (document.hidden) {
      pointers.clear();
      cancelCinema();
    }
  });
  for (const type of ['resize', 'popstate', 'hashchange']) {
    scope.listen(window, type, () => cancelCinema());
  }
  scope.listen(motion, 'change', () => cancelCinema());

  scope.listen(root, 'pointerdown', event => {
    pointers.add(event.pointerId);
    if (!presenting && projection?.table.gameId === TAVERN_TABLES[0].gameId && presentation.getState().playing &&
        !page.getAnimations?.({ subtree: true }).some(animation => animation.effect.target?.dataset.forgeFx)) {
      presentation.cancel();
    }
  }, true);
  for (const type of ['pointerup', 'pointercancel']) {
    scope.listen(window, type, event => pointers.delete(event.pointerId), true);
  }
  scope.listen(window, 'blur', () => { pointers.clear(); cancelCinema(); });
  scope.listen(document, 'freeze', () => {
    frozen = true;
    pointers.clear();
    cancelCinema();
  });
  scope.listen(document, 'resume', () => { frozen = false; });

  function interactionsSettled(allowCinemaInterrupt = false) {
    if (signal.aborted || suspended || frozen || pointers.size || pending || page.hasAttribute('data-checking')) return false;
    if (allowCinemaInterrupt) return true;
    return !presenting && !presentation.getState().playing &&
      !page.querySelector('[data-control="pantheon-cancel"][aria-disabled="false"]');
  }

  function canLeave(target) {
    // A Tavern route refresh cancels the current cinema before rebuilding the view.
    return !modal.open && interactionsSettled(target?.mode === HOST_MODE);
  }

  function safeForUpdate() {
    const preferencesOpen = modal.open && modal.dataset.sheet === 'preferences';
    if (modal.open && !preferencesOpen) return false;
    const { lifeState } = root.dataset;
    if (lifeState === 'covered' && (!preferencesOpen ||
        life.getState?.().reasons?.some(reason => reason !== 'tavern-sheet'))) return false;
    return interactionsSettled() && !root.inert && !localChange && !notice &&
      !document.hidden && document.visibilityState !== 'hidden' && lifeState !== 'hidden' && lifeState !== 'disposed' &&
      !retry && !projection && !published?.state?.active && !route();
  }

  function snapshotUI() {
    const active = document.activeElement;
    return { routeKey: currentRoute.routeKey, focusKey: modal.open ? focusReturn :
      active?.dataset?.focusKey ?? active?.dataset?.control ?? null,
      scrollByPanel: { tavern: page.querySelector('main')?.scrollTop ?? 0 }, expandedKeys: [] };
  }

  async function refreshRoute(next = currentRoute, { persisted = false } = {}) {
    if (signal.aborted) return;
    currentRoute = next;
    if (!persisted && localChange?.hash === next.hash) {
      localChange.paint();
      localChange = null;
      return;
    }
    if (persisted) resume();
    await refresh({ watch: persisted });
  }

  scope.own(() => {
    suspended = true;
    readId++;
    delete root.dataset.pending;
    root.removeAttribute('aria-busy');
    discardRetry();
    board?.abort();
    cancelCinema(true);
    closeSheet(false);
    audio.stop();
  });
  render();
  await refresh();
  return { snapshotUI, canLeave, safeForUpdate, refresh: refreshRoute, dispose: () => scope.abort() };
}
