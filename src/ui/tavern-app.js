import { KILN_CUP_DUEL } from '../engine/kiln-cup-duel.js';
import { cupTier, KILN_CUP_DUEL_V2 } from '../engine/pantheon-cup-duel.js';
import { tavernRules } from '../engine/tavern.js';
import { ARCHIVED_TAVERN_TABLES, PRACTICE_JOBS, TAVERN_TABLES } from '../worlds/tavern-tables.js';
import { button, esc } from './components/primitives.js';
import { combatPaceMarkup, mountCombatPace, paintCombatPacePreferences } from './combat-pace.js';
import { LOCALE_KEY, loadLocale, saveLocale } from './i18n.js';
import { MINIGAME_VIEWS, handleMinigameControl, minigameAnnouncement, minigameControl,
  minigameMarkup, miningFocus, minigameReceiptText, minigameRules } from './minigame-view.js';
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
const appearance = mountTravelerPersona(storage, window, () => paintTravelerPreferences(modal, appearance, locale));
const pace = mountCombatPace(storage, window, () => paintCombatPacePreferences(modal, pace, locale));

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
const host = () => ({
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

function render(focus = document.activeElement?.dataset.control) {
  const previousScroll = page.querySelector('main')?.scrollTop ?? 0;
  document.documentElement.lang = lang();
  document.title = `SGStory · ${t('title')}`;
  const state = published?.state, target = route();
  const table = target === 'table' ? state?.active : target === 'receipt' ? state?.last : null;
  projection = byId.has(table?.gameId) && !notice ? tavernRules.replay(table) : null;
  page.innerHTML = projection ? minigameMarkup(projection.scene?.view, locale,
    { gameId: table.gameId, receipt: projection.receipt, host: host() }) : lobby();
  page.querySelector('main').scrollTop = previousScroll;
  if (!modal.open && focus) control(focus)?.focus({ preventScroll: true });
}

function navigate(target, focus, replace = false) {
  live.textContent = '';
  const hash = target ? `#${target}` : '';
  if (location.hash !== hash) history[replace ? 'replaceState' : 'pushState'](null, '', location.pathname + location.search + hash);
  render(focus);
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
    <div class="tavern-pair">${projection ? label('tavern-back', 'back') : ''}<a href="${CAMP_HREF}">${t('camp')}</a></div>`,
  '', trigger);
  if (focus) control(focus)?.focus({ preventScroll: true });
}

function changeLocale(next) {
  if (locale === next) return;
  const focus = document.activeElement?.dataset.control;
  locale = next;
  render(focus);
  if (modal.dataset.sheet === 'preferences') settings(null, focus);
}

async function refresh({ watch = false, forceConflict = false } = {}) {
  if (suspended) return;
  if (pending) { refreshPending = true; return; }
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

async function commit(action) {
  if (pending || notice || !published || page.inert || suspended) return;
  const baseline = published, prior = baseline.state, table = prior?.active;
  const focus = document.activeElement?.dataset.control;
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
    if (notice || published?.raw !== result.raw) return;
  }
  if (action.kind === 'open') navigate('table', 'settings');
  else if (!result.state.active) navigate('receipt', minigameControl(table.gameId, 'again'), true);
  else render(miningFocus(...action.command) ?? (closedSheet ? focusReturn : focus));
  if (projection) live.textContent = projection.receipt ? minigameReceiptText(projection.receipt, locale, host()) :
    minigameAnnouncement(projection.scene, locale);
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
  if (!clicked || pending || page.inert || suspended || clicked.getAttribute('aria-disabled') === 'true') return;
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
  closeSheet(false);
  if (page.inert) return;
  if (published && ((route() === 'table' && !published.state?.active) ||
      (route() === 'receipt' && !published.state?.last))) navigate('', undefined, true);
  else render();
});
window.addEventListener('storage', event => {
  if (event.storageArea && event.storageArea !== storage) return;
  if (event.key === TAVERN_KEY || event.key === null) void refresh({ watch: true });
  if (event.key === LOCALE_KEY || event.key === null) changeLocale(loadLocale(storage, navigator));
});
window.addEventListener('pagehide', () => {
  suspended = true;
  readId++;
  root.dataset.suspended = '';
  root.inert = true;
  live.textContent = '';
});
window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  suspended = false;
  page.dataset.checking = '';
  if (modal.open) modal.dataset.checking = '';
  changeLocale(loadLocale(storage, navigator));
  delete root.dataset.suspended;
  root.inert = false;
  void refresh({ watch: true });
});

render();
void refresh();
