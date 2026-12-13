import { KILN_CUP_DUEL } from '../engine/kiln-cup-duel.js';
import { cupTier, KILN_CUP_DUEL_V2 } from '../engine/pantheon-cup-duel.js';
import { tavernRules } from '../engine/tavern.js';
import { ARCHIVED_TAVERN_TABLES, PRACTICE_JOBS, TAVERN_TABLES } from '../worlds/tavern-tables.js';
import { button, esc } from './components/primitives.js';
import { combatPaceMarkup, mountCombatPace, paintCombatPacePreferences } from './combat-pace.js';
import { LOCALE_KEY, loadLocale, saveLocale } from './i18n.js';
import { MINIGAME_VIEWS, handleMinigameControl, minigameAnnouncement, minigameControl,
  minigameMarkup, miningFocus, minigameReceiptText, minigameRules } from './minigame-view.js';
import { mountPantheonArt, paintPantheonArt } from './pantheon-art.js';
import { mountPantheonAudio } from './pantheon-audio.js';
import { capturePantheon, playPantheon } from './pantheon-fx.js';
import { CAMP_HREF } from './portal-routes.js';
import { tavernText } from './tavern-copy.js';
import { TAVERN_KEY, openTavernSlot, randomTable, readTavern } from './tavern-storage.js';
import { appearanceMarkup, jobName, paintTravelerPreferences, travelerTranslator } from './traveler-copy.js';
import { mountTravelerPersona } from './traveler-persona.js';

const visibleArchives = ARCHIVED_TAVERN_TABLES.filter(table => table.gameId !== KILN_CUP_DUEL);
const byId = new Map([...TAVERN_TABLES, ...visibleArchives].map(table => {
  if (!MINIGAME_VIEWS.includes(table.gameId)) throw new TypeError('Missing Tavern table view');
  return [table.gameId, table];
}));

const root = document.querySelector('#game');
const page = document.querySelector('#tavern-page');
const modal = document.querySelector('#tavern-sheet');
const live = root.querySelector('.tavern-live');
const control = id => [...root.querySelectorAll('[data-control]')].find(element => element.dataset.control === id);
const dialog = 'aria-haspopup="dialog"';
let storage;
try { storage = window.localStorage; } catch { /* The catalog remains available. */ }
let locale = loadLocale(storage, navigator);
let practiceJob = 'warrior', published, projection, notice = 'checking', focusReturn;
let pending = false, readId = 0, suspended = false, refreshPending = false;
let audio = null, mountAbort = null;
let presenting = false, cinemaFlow = null, cinemaAbort = null, cinemaToken = 0;
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const reducedMotion = () => motion.matches;
const cinemaScene = () => page.querySelector('[data-pantheon][data-cinema]');
const isCinemaActive = () => !notice && !suspended && !page.inert && !page.hasAttribute('data-checking') &&
  projection?.table.gameId === KILN_CUP_DUEL_V2 && !!cinemaScene();
const appearance = mountTravelerPersona(storage, window, () => paintTravelerPreferences(modal, appearance, locale));
const pace = mountCombatPace(storage, window, () => {
  cancelCinema();
  const scene = cinemaScene();
  if (scene) scene.dataset.pace = pace.pace;
  paintCombatPacePreferences(modal, pace, locale);
});

const t = key => tavernText(locale)(key);
const localized = pair => pair[locale === 'zh' ? 1 : 0];
const lang = () => locale === 'zh' ? 'zh-CN' : 'en';
const label = (id, key, attrs) => button(id, esc(t(key)), attrs);
const paragraph = text => `<p>${esc(text)}</p>`;
const title = table => table.lobbyTitle ? localized(table.lobbyTitle) : table.printing.title[lang()];
const route = () => ['#table', '#receipt'].includes(location.hash) ? location.hash.slice(1) : '';
const settingsButton = () => button('settings', '<span aria-hidden="true">⚙</span>',
  `${dialog} aria-label="${esc(t('settings'))}"`);
const abandonText = () => t(published?.state?.active?.gameId === KILN_CUP_DUEL_V2 ? 'abandonCup' : 'abandonText');
const host = table => ({
  ...(table?.gameId === KILN_CUP_DUEL_V2 && !notice && { cinema: { soundOn: audio.enabled } }),
  kind: 'tavern',
  settings: settingsButton(), practice: t('practice'), back: t('back'), prize: t('prize'), upgrade: t('upgrade'),
  againDisabled: Boolean(published?.state?.active), awardUpgrade: t('awardUpgrade'), hungover: t('hungover'), abandon: t('abandon'), abandonText: abandonText(),
});

function ledgerText(table) {
  const entry = published?.state?.ledger[table.gameId];
  const xp = entry?.toleranceXP ?? 0;
  const summary = table.gameId === KILN_CUP_DUEL_V2 ? `${t('tolerance')} Lv${cupTier(xp).level} · ${xp}/100 XP` : '';
  if (!entry?.played) return summary || '—';
  const counts = ['played', 'finished', 'abandoned', 'wins', 'perfects'].map(key => `${t(key)} ${entry[key]}`);
  const bests = Object.entries(table.metricLabels).map(([key, words]) => {
    const value = entry.bests[key], unit = table.metricFormats?.[key];
    const display = value === null ? '—' : unit === '+' ? `+${value}` : `${value}${unit ?? ''}`;
    return `${localized(words)} ${display}`;
  });
  return [summary, ...counts, ...bests].filter(Boolean).join(' · ');
}

function lobby() {
  const { active, last } = published?.state ?? {};
  const locked = Boolean(active || notice);
  const archivedReceipt = visibleArchives.some(table => table.gameId === last?.gameId);
  return `<header class="tavern-header"><h1>${t('title')}</h1>
    <a href="${CAMP_HREF}">${t('camp')}</a>${settingsButton()}</header>
    <main class="tavern-lobby">
      <p class="tavern-note">${t('note')}</p>
      <fieldset><legend>${t('job')}</legend><div class="tavern-pair">${PRACTICE_JOBS.map(id =>
        button(`practice-${id}`, esc(jobName(id, locale)), `aria-pressed="${id === practiceJob}"`)).join('')}</div></fieldset>
      ${notice ? `<section class="tavern-notice" role="status">${paragraph(t(notice))}
        ${notice === 'checking' ? '' : label('tavern-reload', 'reload')}</section>` : ''}
      ${active?.gameId === KILN_CUP_DUEL ? label('tavern-abandon', 'abandon', dialog) : active ? `<section class="tavern-resume"><h2>${esc(title(byId.get(active.gameId)))} · ${esc(jobName(active.practiceJobId, locale))}</h2>
        <p>${t('locked')}</p><div class="tavern-pair">${label('tavern-resume', 'resume')}${label('tavern-abandon', 'abandon', dialog)}</div></section>` : ''}
      ${archivedReceipt ? label('tavern-last', 'lastResult') : ''}
      ${TAVERN_TABLES.map(table => {
        const { source, sourceTitle } = table.printing;
        const origin = `${sourceTitle[lang()].split(' · ')[0]} · F${source.depthId.split(':').at(-1)}`;
        return `<article class="tavern-card"><header><h2>${esc(title(table))}</h2><small>${esc(origin)}</small></header>
          ${paragraph(localized(table.hook))}<p class="tavern-record">${esc(ledgerText(table))}</p>
          <div class="tavern-pair">${label(`rules-${table.order}`, 'rules', dialog)}
          ${label(`play-${table.order}`, 'play', `aria-disabled="${locked}"`)}</div></article>`;
      }).join('')}
    </main>`;
}

function syncSoundUi() {
  const toggle = page.querySelector('[data-control="pantheon-sound"]');
  if (!toggle || !audio) return;
  toggle.setAttribute('aria-pressed', String(audio.enabled));
  toggle.querySelector('svg path:last-child').setAttribute('d', audio.enabled ? 'M16 9q3 3 0 6M19 6q6 6 0 12' : 'M4 3l16 18');
}

function mountSceneArt(cold = false) {
  if (pending || presenting || !isCinemaActive()) return;
  const view = projection.receipt ?? projection.scene.view;
  const artData = { keeperTipsy: view.keeperTipsy };
  if (!projection.receipt && ['tray', 'play', 'pick'].includes(view.phase)) {
    artData.hand = view.hand.map(({ slot, id }) => ({ slot, id }));
    artData.tray = [...view.tray];
    artData.cups = view.cups.map(({ slot, id }) => ({ slot, id }));
  }
  const scene = cinemaScene();
  mountAbort = new AbortController();
  const { signal } = mountAbort;
  const mount = () => mountPantheonArt(scene, artData, signal);
  if (!cold) return mount();

  // Paint a complete cold scene immediately. Coalesce rapid initial navigation
  // and commands before spending network work on a short-lived board.
  paintPantheonArt('table-backdrop', scene.querySelector('.pantheon-bg'), signal, true);
  paintPantheonArt('keeper-' + scene.dataset.keeperPose, scene.querySelector('.pantheon-keeper-art'), signal, true);
  for (const box of scene.querySelectorAll('[data-art-box]')) {
    const slot = Number(box.dataset.artBox);
    const id = artData.cups.length ? artData.cups.find(cup => cup.slot === slot)?.id : artData.tray[slot];
    paintPantheonArt(id ? 'brew-' + id : 'cup-cloche', box, signal, true);
  }
  for (const box of scene.querySelectorAll('[data-tarot-art-slot]')) {
    const card = artData.hand?.find(card => card.slot === Number(box.dataset.tarotArtSlot));
    if (card) paintPantheonArt('tarot-' + card.id, box, signal, true);
  }
  const load = setTimeout(mount, 100);
  signal.addEventListener('abort', () => clearTimeout(load), { once: true });
}

function unmaskCinema() {
  presenting = false;
  cinemaFlow = cinemaAbort = null;
  delete page.dataset.cinemaMasked;
  if (!suspended && !page.hasAttribute('data-checking')) page.inert = false;
}

function cancelCinema(replacing = false) {
  // Invalidate pending captures too, even if the original settings return before publication.
  if (replacing || !presenting) cinemaToken++;
  const controller = cinemaAbort;
  cinemaFlow?.cancel();
  controller?.abort();
  cinemaAbort = null;
  // A replacement owns its own focus, announcement and art.
  if (presenting) unmaskCinema();
}

function render(focus = document.activeElement?.dataset.control, replay) {
  mountAbort?.abort();
  mountAbort = null;
  if (suspended || page.hasAttribute('data-checking')) return;
  const previousScroll = page.querySelector('main')?.scrollTop ?? 0;
  document.documentElement.lang = lang();
  document.title = `SGStory · ${t('title')}`;
  const state = published?.state, target = route();
  const table = target === 'table' ? state?.active : target === 'receipt' ? state?.last : null;
  projection = byId.has(table?.gameId) && !notice ? replay ?? tavernRules.replay(table) : null;
  const cold = projection?.table.gameId === KILN_CUP_DUEL_V2 && !audio;
  if (cold) {
    audio = mountPantheonAudio({ storage, events: window, onChange: syncSoundUi });
  }
  page.innerHTML = projection ? minigameMarkup(projection.scene?.view, locale,
    { gameId: table.gameId, receipt: projection.receipt, host: host(table) }) : lobby();
  const main = page.querySelector('main');
  if (main) main.scrollTop = previousScroll;
  const scene = cinemaScene();
  if (scene) scene.dataset.pace = pace.pace;
  if (presenting) return;
  mountSceneArt(cold);
  if (!modal.open && focus) control(focus)?.focus({ preventScroll: true });
}

function navigate(target, focus, replace = false, replay) {
  if (!presenting) live.textContent = '';
  const hash = target ? `#${target}` : '';
  if (location.hash !== hash) history[replace ? 'replaceState' : 'pushState'](null, '', location.pathname + location.search + hash);
  render(focus, replay);
}

function closeSheet(restore = true) {
  if (!modal.open) return;
  modal.close();
  modal.replaceChildren();
  delete modal.dataset.sheet;
  if (restore) control(focusReturn)?.focus({ preventScroll: true });
}

function sheet(id, heading, body, footer, trigger) {
  const open = modal.open;
  if (!open) focusReturn = trigger?.dataset.control;
  modal.dataset.sheet = id;
  modal.innerHTML = `<header><h2 id="tavern-sheet-title">${esc(heading)}</h2></header>
    <div class="drawer-content">${body}</div>
    <footer>${label('tavern-close', id.endsWith('leave') ? 'cancel' : 'close')}${footer}</footer>`;
  if (!open) modal.showModal();
  else modal.querySelector('button').focus();
}

function settings(trigger, focus) {
  const language = travelerTranslator(locale)('language');
  sheet('preferences', t('settings'), `<fieldset><legend>${esc(language)}</legend><div class="tavern-pair">${['zh', 'en'].map(id =>
    button(`lang-${id}`, id === 'zh' ? '中文' : 'English', `lang="${id === 'zh' ? 'zh-CN' : 'en'}" aria-pressed="${locale === id}"`)).join('')}</div></fieldset>
    ${appearanceMarkup(appearance, locale)}${combatPaceMarkup(pace, locale)}
    <p class="tavern-pace-note">${esc(locale === 'zh' ? '同样控制酒桌演出' : 'Also controls table effects')}</p>
    <div class="tavern-pair">${projection ? label('tavern-back', 'back') : ''}<a href="${CAMP_HREF}">${t('camp')}</a></div>`,
  '', trigger);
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
  mountAbort?.abort();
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
  const next = await readTavern(storage);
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
    navigate('', focus, true);
  } else render(focus);
}

const cinemaCommands = new Set(['mg-cup-lock', 'mg-cup-reroll', 'mg-cup-card', 'mg-cup-take']);
let startWidth, startHeight;

function captureTurn(action, prior, table) {
  if (action.kind !== 'command' || !cinemaCommands.has(action.command[0]) ||
      table?.gameId !== KILN_CUP_DUEL_V2 || route() !== 'table' || !isCinemaActive() ||
      projection.table !== table || modal.open) return null;
  const shot = capturePantheon(root, projection.scene.view, action.command, locale);
  if (!shot) return null;
  startWidth = root.clientWidth;
  startHeight = root.clientHeight;
  return { shot, token: cinemaToken, scene: projection, startRoute: route(), startLocale: locale,
    startPace: pace.pace, startWidth, startHeight, startHidden: document.hidden, startReduced: reducedMotion(),
    startTableId: table.tableId, startCommandCount: table.commands.length, startRevision: prior.revision,
    startAction: shot.command };
}

function publishedTurn(turn, result) {
  if (!turn || result.status !== 'saved' || suspended || notice || turn.token !== cinemaToken ||
      turn.scene !== projection || published?.raw !== result.raw || published.generation !== result.generation ||
      turn.startRoute !== 'table' || route() !== 'table' || document.hidden || turn.startHidden ||
      locale !== turn.startLocale || pace.pace !== turn.startPace || reducedMotion() !== turn.startReduced ||
      root.clientWidth !== turn.startWidth || root.clientHeight !== turn.startHeight) return null;
  const nextTable = result.state.active ?? result.state.last;
  if (nextTable?.tableId !== turn.startTableId || nextTable.commands.length !== turn.startCommandCount + 1 ||
      result.state.revision !== turn.startRevision + 1) return null;
  const command = nextTable.commands.at(-1);
  if (command.length !== turn.startAction.length || command.some((v, i) => v !== turn.startAction[i])) return null;

  // Replay once for both the page and the public effects snapshot.
  const replay = tavernRules.replay(nextTable);
  const { phase = 'terminal', round, playerTipsy, keeperTipsy, playerMaxTipsy, xpStart, hand, handCap,
    tray, cups, trialIds, finisher, outcome, overkill, last, choices, rerolled } = replay.receipt ?? replay.scene.view;
  if (command[0] === 'mg-cup-take' && last?.round !== turn.shot.before.round) return null;
  const after = structuredClone({ phase, round, playerTipsy, keeperTipsy, playerMaxTipsy, xpStart, hand, handCap,
    tray, cups, trialIds, finisher, outcome, overkill, last, choices, rerolled });
  return { replay, shot: turn.shot, after, reduced: turn.startReduced };
}

async function commit(action) {
  if (presenting || pending || notice || !published || page.inert || suspended) return;
  const baseline = published, prior = baseline.state, table = prior?.active;
  const focus = document.activeElement?.dataset.control;
  const turn = captureTurn(action, prior, table);
  mountAbort?.abort();
  pending = true;
  root.setAttribute('aria-busy', 'true');
  root.dataset.pending = '';
  let slot, result;
  try {
    slot = await openTavernSlot(storage, baseline);
    result = await slot.commit({ ...action, revision: prior?.revision ?? null,
      tableId: table?.tableId ?? null, commandCount: table?.commands.length ?? null });
  } catch { result = { status: 'failed' }; }
  finally {
    slot?.close?.();
    pending = false;
    delete root.dataset.pending;
    root.removeAttribute('aria-busy');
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
  if (effect && !effect.reduced) {
    presenting = true;
    page.dataset.cinemaMasked = '';
    page.inert = true;
  }
  const myToken = ++cinemaToken;
  if (action.kind === 'open') navigate('table', desiredFocus);
  else if (!result.state.active) navigate('receipt', desiredFocus, true, effect?.replay);
  else render(desiredFocus, effect?.replay);
  if (!projection) return;
  const desiredLive = projection.receipt ? minigameReceiptText(projection.receipt, locale, host()) :
    minigameAnnouncement(projection.scene, locale);
  if (!presenting) live.textContent = desiredLive;
  if (!effect) return;

  cinemaAbort = new AbortController();
  const flow = playPantheon({ shot: effect.shot, after: effect.after, overlay: root, pace: pace.pace,
    reduced: effect.reduced, audio, signal: cinemaAbort.signal, onFinish() {
      if (cinemaToken !== myToken || effect.reduced) return;
      unmaskCinema();
      mountSceneArt();
      if (!modal.open && !suspended && !page.inert && desiredFocus) control(desiredFocus)?.focus({ preventScroll: true });
      if (!suspended && !page.hasAttribute('data-checking') && !notice) live.textContent = desiredLive;
    } });
  // Reduced motion and unavailable animation APIs can finish synchronously.
  if (flow.active) cinemaFlow = flow;
}

const submit = (...command) => commit({ kind: 'command', command });
function start(gameId, job) {
  if (notice || !published || published.state?.active) return;
  void commit({ kind: 'open', table: randomTable(gameId, job, published.state?.last) });
}

function rules(table, trigger) {
  const { upgrades } = table.practiceContext(projection?.table.practiceJobId ?? practiceJob);
  const metrics = Object.values(table.metricRules ?? {}).map(copy => paragraph(localized(copy))).join('');
  const legacy = visibleArchives.find(entry => entry.order === table.order);
  const legacyRecord = legacy ? `<h3>${t('legacyRecord')}</h3>${paragraph(ledgerText(legacy))}` : '';
  sheet('tavern-rules', title(table), minigameRules(table.gameId, locale,
    { upgrades: upgrades?.length, prize: projection?.scene?.view.prize, host: host() }) + metrics + legacyRecord, '', trigger);
}

root.addEventListener('click', event => {
  const clicked = event.target.closest('[data-control]'), id = clicked?.dataset.control;
  if (presenting || pending || page.inert || suspended) return;
  if (event.isTrusted && isCinemaActive() && cinemaScene().contains(event.target)) {
    if (id === 'pantheon-sound') {
      const next = !audio.enabled;
      audio.setEnabled(next);
      if (next) audio.unlock(event);
      if (audio.pageOnly) live.textContent = locale === 'zh' ? '仅本页生效' : 'This page only';
      return;
    }
    audio.unlock(event);
  }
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
  if (id === 'tavern-back') {
    closeSheet(false);
    return navigate('', 'tavern-resume');
  }
  if (id.startsWith('practice-') && PRACTICE_JOBS.includes(id.slice(9))) {
    practiceJob = id.slice(9);
    return render(id);
  }
  const table = TAVERN_TABLES.find(table => id === `rules-${table.order}` || id === `play-${table.order}`);
  if (table) return id.startsWith('rules-') ? rules(table, clicked) : start(table.gameId, practiceJob);
  if (id === 'tavern-last') return navigate('receipt', minigameControl(published.state.last.gameId, 'rules'));
  if (id === 'tavern-resume') return navigate('table', 'settings');
  if (id === 'tavern-abandon') return sheet('tavern-leave', t('abandon'), paragraph(abandonText()),
    label('tavern-confirm-leave', 'abandon'), clicked);
  if (!projection && modal.dataset.sheet === 'tavern-leave' && id === 'tavern-confirm-leave') return void submit('mg-forfeit');
  if (!projection) return;
  const { table: current, receipt, scene } = projection;
  const gameId = current.gameId;
  if (id === minigameControl(gameId, 'rules')) return rules(byId.get(gameId), clicked);
  if (receipt && id === minigameControl(gameId, 'again')) {
    const currentVersion = TAVERN_TABLES.find(table => table.order === byId.get(gameId).order);
    return start(currentVersion.gameId, current.practiceJobId);
  }
  if (receipt && id === minigameControl(gameId, 'picker')) return navigate('', `play-${byId.get(gameId).order}`);
  handleMinigameControl(clicked, gameId, { view: scene?.view, receipt, locale, modal, sheet, submit, host: host() });
});

modal.addEventListener('cancel', event => {
  event.preventDefault();
  if (!pending) closeSheet();
});
window.addEventListener('hashchange', () => {
  if (suspended) return;
  cancelCinema(true);
  closeSheet(false);
  if (page.inert) return;
  if (published && ((route() === 'table' && !published.state?.active) ||
      (route() === 'receipt' && !published.state?.last))) navigate('', undefined, true);
  else render();
});
window.addEventListener('storage', event => {
  if (event.storageArea && event.storageArea !== storage) return;
  if (event.key === TAVERN_KEY || event.key === null) void refresh({ watch: true });
  if (event.key === LOCALE_KEY || event.key === null) {
    const next = loadLocale(storage, navigator);
    if (next === locale) cancelCinema();
    else changeLocale(next);
  }
});
window.addEventListener('pagehide', () => {
  suspended = true;
  readId++;
  root.dataset.suspended = '';
  root.inert = true;
  mountAbort?.abort();
  cancelCinema(true);
  audio?.dispose();
  audio = null;
  live.textContent = '';
});
window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  suspended = false;
  page.inert = true;
  page.dataset.checking = '';
  cancelCinema(true);
  if (modal.open) modal.dataset.checking = '';
  changeLocale(loadLocale(storage, navigator));
  delete root.dataset.suspended;
  root.inert = false;
  void refresh({ watch: true });
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) cancelCinema();
});
window.addEventListener('resize', () => {
  if (root.clientWidth !== startWidth || root.clientHeight !== startHeight) cancelCinema();
});
motion.addEventListener('change', () => cancelCinema());

render();
void refresh();
