// Pure E5.1 Tavern lobby projection. It reads only the Tavern snapshot and
// static table metadata, so Wave 5 T2 can paint the lobby before any table
// package (or M0 art, cinema or audio module) is requested. Every helper is
// deterministic and side-effect free; the host owns storage and dialogs.
import { ARCHIVED_TAVERN_TABLES, PRACTICE_JOBS, TAVERN_TABLES } from '../worlds/tavern-tables.js';
import { esc } from './components/primitives.js';
import { CAMP_HREF } from './portal-routes.js';
import { jobName } from './traveler-copy.js';

export const TAVERN_LOBBY_TABLE_COUNT = TAVERN_TABLES.length;
export const LOBBY_STATES = Object.freeze({ CHECKING: 'checking', IDLE: 'idle', ACTIVE: 'active' });
export const LOBBY_FIXED_DIG_JOB = 'warrior';
export const LOBBY_JOB_DEFAULTS = Object.freeze({ 1: 'warrior', 2: 'warrior', 3: LOBBY_FIXED_DIG_JOB });

// [en, zh-CN]. Keep the copy in this module so the lobby never imports a table
// view (and therefore never warms its art or audio path) just to label a row.
const copy = {
  title: ['Tavern', '营地酒馆'],
  camp: ['Camp', '回营'],
  settings: ['Menu', '设置'],
  note: ['Practice · Simulated prizes', '练习桌 · 奖品仅模拟'],
  badges: ['Bests', '勋章'],
  recordLabel: ['Badges / Recent', '勋章 / 最近'],
  checking: ['Checking Tavern records…', '正在核对酒馆记录…'],
  locked: ['Another table is active', '另一桌进行中'],
  rules: ['Rules', '规则'],
  play: ['Play', '开桌'],
  resume: ['Resume', '继续'],
  leave: ['Leave', '离桌'],
  best: ['Best', '最佳'],
  jobTitle: ['Choose practice job', '选择练习职业'],
  jobNote: ['The job changes upgrades and class cards.', '职业影响升级或职业牌。'],
  confirm: ['Play', '开桌'],
  back: ['Back', '返回'],
  unknownJob: ['Unknown job', '未知职业'],
};
const rowsCopy = {
  1: { title: ['Forge Overheat', '炉温淬火'], action: ['Draw coal. Aim for 21°.', '逐块添炭，冲到 21°'], metric: 'bestTemp' },
  2: { title: ['Pantheon Cup', '诸神酒桌'], action: ['Pick a cup. Play Tarot.', '选杯，打出塔罗'], metric: 'bestOver' },
  3: { title: ['Saboteur Duel', '破坏者对抗'], action: ['Dig past the saboteur.', '铺路，挡住破坏者'], metric: 'bestGold' },
};
const legacyCopy = {
  'kiln-cup-duel/1': ['Classic Cup Passing', '递杯旧玩法'],
  'dwarven-vein-dig/1': ['Classic Vein Dig', '旧版掘金'],
};

export const lobbyLanguage = locale => locale === 'zh' || locale === 'zh-CN' ? 'zh' : 'en';
const localized = (pair, locale) => pair[lobbyLanguage(locale) === 'zh' ? 1 : 0];
export const lobbyText = (locale, key) => localized(copy[key] ?? [key, key], locale);

// Rules read-only drawer; the host attaches the existing sheet and restores
// focus after close. No row is a link or a button, so entries stay flat.
export function lobbyOrigin(table) {
  const depth = table?.printing?.source?.depthId;
  return typeof depth === 'string' && /^tower:\d+$/.test(depth) ? `F${depth.slice(6)}` : '—';
}

export function lobbyOriginName(table, locale) {
  const printed = table?.printing?.sourceTitle?.[lobbyLanguage(locale) === 'zh' ? 'zh-CN' : 'en'];
  return typeof printed === 'string' ? printed.split(' · ')[0] : '';
}

export function lobbyBestMetric(table) {
  const preferred = rowsCopy[table?.order]?.metric ?? 'bestGold';
  return table?.metricLabels && Object.hasOwn(table.metricLabels, preferred) ? preferred : 'bestGold';
}

// Lobby rows show one headline record: finished temperature, winning margin,
// then simulated gold. Missing records stay an explicit em dash.
export function lobbyBest(table, entry) {
  const metric = lobbyBestMetric(table);
  const value = entry?.bests?.[metric];
  if (!Number.isSafeInteger(value) || value < 0) return '—';
  if (metric === 'bestGold') return `${value} G`;
  const unit = table.metricFormats?.[metric];
  return unit === '+' ? `+${value}` : `${value}${unit ?? ''}`;
}

export function lobbyLegacyLabel(gameId, locale) {
  const words = legacyCopy[gameId];
  return words ? localized(words, locale) : null;
}

// Current and archived IDs share one order row. Archives are resumable, but
// never become a fourth lobby row or a new-table candidate.
export function lobbyTableFor(gameId) {
  const current = TAVERN_TABLES.find(table => table.gameId === gameId);
  if (current) return { order: current.order, table: current, activeTable: current, legacy: false };
  const archived = ARCHIVED_TAVERN_TABLES.find(table => table.gameId === gameId);
  if (!archived) return null;
  const table = TAVERN_TABLES.find(entry => entry.order === archived.order) ?? archived;
  return { order: archived.order, table, activeTable: archived, legacy: true };
}

// Forge and Cup confirm warrior/rogue before opening; Dig opens directly with
// the legacy fixed practiceJobId. Back performs zero writes; Confirm is the
// only control that leads to randomTable/open in T2.
export function lobbyJobFor(order, choice) {
  if (order === 3) return LOBBY_FIXED_DIG_JOB;
  return PRACTICE_JOBS.includes(choice) ? choice : LOBBY_JOB_DEFAULTS[order] ?? LOBBY_FIXED_DIG_JOB;
}

export function lobbyJobPrompt(order, locale = 'en', job) {
  if (order !== 1 && order !== 2) return null;
  const defaultJob = LOBBY_JOB_DEFAULTS[order];
  const selected = lobbyJobFor(order, job);
  const label = id => jobName(id, locale) ?? id;
  return {
    order, defaultJob, job: selected,
    title: lobbyText(locale, 'jobTitle'), note: lobbyText(locale, 'jobNote'),
    choices: PRACTICE_JOBS.map(id => ({ id, label: label(id), control: `job-${id}`,
      action: 'job', pressed: id === selected })),
    back: { control: 'job-back', action: 'job-back', label: lobbyText(locale, 'back') },
    confirm: { control: 'job-confirm', action: 'job-confirm', label: lobbyText(locale, 'confirm'), job: selected },
  };
}

const vignettes = {
  // Forge: flame over an anvil.
  1: '<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false"><circle cx="32" cy="32" r="30" fill="#2a1712" stroke="#c07a44" stroke-width="2"/><circle cx="32" cy="32" r="24" fill="#59281c"/><path d="M22 40h20l-2-6H24z" fill="#e9a35f"/><path d="M27 33c-5-5-2-11 2-14 0 4 3 5 2 9 4-2 5-6 3-10 6 5 8 11 3 15-3 3-8 3-10 0z" fill="#ff8a3c"/><path d="M14 46h36" stroke="#c07a44" stroke-width="2" stroke-linecap="round"/></svg>',
  // Cup: goblet with wine and a spark.
  2: '<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false"><circle cx="32" cy="32" r="30" fill="#2a1712" stroke="#c07a44" stroke-width="2"/><circle cx="32" cy="32" r="24" fill="#59281c"/><path d="M23 19h18v9a9 9 0 0 1-18 0z" fill="#ffd08a"/><path d="M23 22h18v3a9 9 0 0 1-18 0z" fill="#b8412f"/><path d="M32 37v8M26 47h12" stroke="#ffd08a" stroke-width="2" stroke-linecap="round"/><path d="M46 15l1.6 3.4L51 20l-3.4 1.6L46 25l-1.6-3.4L41 20l3.4-1.6z" fill="#ffce83"/></svg>',
  // Dig: tunnel arch with a gold vein.
  3: '<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false"><circle cx="32" cy="32" r="30" fill="#2a1712" stroke="#c07a44" stroke-width="2"/><circle cx="32" cy="32" r="24" fill="#59281c"/><path d="M18 45V32a14 14 0 0 1 28 0v13" fill="none" stroke="#d9a06a" stroke-width="3"/><path d="M26 45V32a6 6 0 0 1 12 0v13" fill="none" stroke="#f2b36b" stroke-width="2"/><path d="M32 36l4 6-4 6-4-6z" fill="#ffd34d"/><path d="M13 47h38" stroke="#c07a44" stroke-width="2" stroke-linecap="round"/></svg>',
};
export const lobbyVignette = order => vignettes[order] ?? vignettes[1];

function jobBadge(id, locale) {
  const name = jobName(id, locale);
  return { id: typeof id === 'string' ? id : '',
    label: name ?? (typeof id === 'string' && id ? id : lobbyText(locale, 'unknownJob')) };
}

function projectRow(table, { locale, active, activeEntry, ledger, locked, checking }) {
  const isActive = Boolean(activeEntry && activeEntry.order === table.order && active);
  const legacy = isActive && activeEntry.legacy;
  // An archived run keeps its own metric shape (the old cup records margin,
  // not over-limit), so read the legacy entry with the legacy descriptor.
  const bestTable = legacy ? activeEntry.activeTable : table;
  const entry = (legacy ? ledger[activeEntry.activeTable.gameId] : ledger[table.gameId]) ??
    (legacy ? ledger[table.gameId] : null) ?? null;
  const status = checking ? LOBBY_STATES.CHECKING : isActive ? LOBBY_STATES.ACTIVE :
    locked ? 'locked' : LOBBY_STATES.IDLE;
  const words = rowsCopy[table.order] ?? {};
  const title = words.title ? localized(words.title, locale) : table.lobbyTitle ?
    localized(table.lobbyTitle, locale) : table.printing.title[lobbyLanguage(locale) === 'zh' ? 'zh-CN' : 'en'];
  const action = words.action ? localized(words.action, locale) : localized(table.hook, locale);
  const reason = status === 'locked' ? lobbyText(locale, 'locked') : null;
  const best = lobbyBest(bestTable, entry);
  const controls = {
    rules: { id: `rules-${table.order}`, action: 'rules', label: lobbyText(locale, 'rules'), dialog: true },
    primary: status === LOBBY_STATES.ACTIVE ?
      { id: `play-${table.order}`, action: 'resume', label: lobbyText(locale, 'resume') } :
      { id: `play-${table.order}`, action: 'play', label: lobbyText(locale, 'play'),
        disabled: status !== LOBBY_STATES.IDLE,
        reason: status === LOBBY_STATES.CHECKING ? 'checking' : status === 'locked' ? 'active-table' : null },
    leave: status === LOBBY_STATES.ACTIVE ?
      { id: `leave-${table.order}`, action: 'leave', label: lobbyText(locale, 'leave'), dialog: true } : null,
  };
  return {
    order: table.order, gameId: table.gameId, title, action,
    origin: lobbyOrigin(table), originName: lobbyOriginName(table, locale),
    best, bestText: `${lobbyText(locale, 'best')} ${best}`,
    bestMetric: lobbyBestMetric(bestTable), status,
    active: isActive, locked: status === 'locked', checking: status === LOBBY_STATES.CHECKING,
    lockReason: reason, legacy, legacyGameId: legacy ? activeEntry.activeTable.gameId : null,
    legacyLabel: legacy ? lobbyLegacyLabel(activeEntry.activeTable.gameId, locale) : null,
    job: isActive ? jobBadge(active.practiceJobId, locale) : null,
    start: { gameId: table.gameId, job: lobbyJobFor(table.order), confirm: table.order !== 3 },
    controls, vignette: lobbyVignette(table.order),
  };
}

export function renderJobPrompt(prompt) {
  if (!prompt) return '';
  const choice = item => `<button type="button" data-control="${esc(item.control)}" data-action="${esc(item.action)}"` +
    ` data-job="${esc(item.id)}" data-testid="${esc(item.control)}" aria-pressed="${item.pressed}">${esc(item.label)}</button>`;
  const action = (item, extra = '') => `<button type="button" data-control="${esc(item.control)}"` +
    ` data-action="${esc(item.action)}" data-testid="${esc(item.control)}"${extra}>${esc(item.label)}</button>`;
  return `<section class="tavern-job-prompt" role="dialog" aria-labelledby="tavern-job-title" data-order="${prompt.order}" data-job="${esc(prompt.job)}">
    <h2 id="tavern-job-title">${esc(prompt.title)}</h2>
    <p>${esc(prompt.note)}</p>
    <div class="tavern-pair">${prompt.choices.map(choice).join('')}</div>
    <div class="tavern-pair">${action(prompt.back, ` data-order="${prompt.order}"`)}${action(prompt.confirm,
      ` data-order="${prompt.order}" data-job="${esc(prompt.confirm.job)}"`)}</div>
  </section>`;
}

function control(item, extra = '') {
  return `<button type="button" data-control="${esc(item.id)}" data-action="${esc(item.action)}"` +
    ` data-testid="${esc(item.id)}"${item.dialog ? ' aria-haspopup="dialog"' : ''}` +
    `${item.disabled ? ' aria-disabled="true"' : ''}${extra}>${esc(item.label)}</button>`;
}

function renderRow(row) {
  const { controls } = row;
  const meta = [
    `<span class="tavern-row-origin">${esc(row.origin)}</span>`,
    row.legacyLabel && `<span class="tavern-row-legacy">${esc(row.legacyLabel)}</span>`,
    row.job && `<span class="tavern-row-job">${esc(row.job.label)}</span>`,
    row.lockReason && `<span class="tavern-row-lock" id="tavern-lock-${row.order}">${esc(row.lockReason)}</span>`,
  ].filter(Boolean).join('');
  return `<article class="tavern-row" data-order="${row.order}" data-state="${row.status}" data-game-id="${esc(row.gameId)}" aria-labelledby="tavern-row-title-${row.order}">
    ${row.vignette}
    <div class="tavern-row-copy">
      <h2 id="tavern-row-title-${row.order}">${esc(row.title)}</h2>
      <p class="tavern-row-action">${esc(row.action)}</p>
      <p class="tavern-row-meta">${meta}</p>
    </div>
    <div class="tavern-row-foot">
      <span class="tavern-row-best">${esc(row.bestText)}</span>
      <div class="tavern-row-actions">${control(controls.rules)}${control(controls.primary,
        ` class="play-${row.order}" data-order="${row.order}" data-game-id="${esc(row.gameId)}"`)}${
        controls.leave ? control(controls.leave, ` data-order="${row.order}"`) : ''}</div>
    </div>
  </article>`;
}

// state is the published Tavern snapshot. While checking, controls stay inert
// and a status line replaces any ready/active claim.
export function projectTavernLobby({ state = null, locale = 'en', checking = false,
  pendingJobOrder = null, active, last, ledger } = {}) {
  const isChecking = checking === true;
  const current = active !== undefined ? active : state?.active ?? null;
  const previous = last !== undefined ? last : state?.last ?? null;
  const books = ledger ?? state?.ledger ?? {};
  const activeEntry = !isChecking && current ? lobbyTableFor(current.gameId) : null;
  const locked = !isChecking && Boolean(current);
  const rows = [...TAVERN_TABLES].sort((a, b) => a.order - b.order)
    .map(table => projectRow(table, { locale, active: current, activeEntry, ledger: books, locked, checking: isChecking }));
  // A pending confirmation only belongs to a ready idle lobby; checking or an
  // active table must never expose a fresh open path.
  const jobOrder = !isChecking && !locked && [1, 2].includes(pendingJobOrder) ? pendingJobOrder : null;
  return {
    state: isChecking ? LOBBY_STATES.CHECKING : locked ? LOBBY_STATES.ACTIVE : LOBBY_STATES.IDLE,
    checking: isChecking, locale: lobbyLanguage(locale), tableCount: rows.length,
    title: lobbyText(locale, 'title'), note: lobbyText(locale, 'note'),
    header: {
      title: lobbyText(locale, 'title'),
      back: { label: lobbyText(locale, 'camp'), href: CAMP_HREF, action: 'back' },
      settings: { control: 'settings', action: 'settings', label: lobbyText(locale, 'settings') },
    },
    record: { control: 'tavern-record', action: 'record', label: lobbyText(locale, 'badges'),
      ariaLabel: lobbyText(locale, 'recordLabel'), hasLast: Boolean(previous), disabled: isChecking },
    checkingText: lobbyText(locale, 'checking'),
    rows, activeOrder: activeEntry?.order ?? null, jobPrompt: jobOrder ? lobbyJobPrompt(jobOrder, locale) : null,
  };
}

export const tavernLobbyRows = input => projectTavernLobby(input).rows;

// The host routes play-N clicks and owns the checks for resuming a table.
// Forward the shortcut to that same row, including for archived games.
if (typeof document !== 'undefined') {
  document.addEventListener('click', event => {
    const shortcut = event.target.closest?.('#tavern-page .tavern-subheader [data-control="tavern-resume"]');
    if (!shortcut || event.defaultPrevented) return;
    shortcut.closest('#tavern-page').querySelector('.tavern-row [data-action="resume"]')?.click();
  });
}

export function renderTavernLobby(input = {}) {
  const model = projectTavernLobby(input);
  const record = model.record;
  const resume = model.state === LOBBY_STATES.ACTIVE
    ? control({ id: 'tavern-resume', action: 'resume-active', label: lobbyText(model.locale, 'resume') })
    : '';
  return `<header class="tavern-header">
      <h1>${esc(model.header.title)}</h1>
      <a data-focus-key="camp" data-action="back" href="${esc(model.header.back.href)}">${esc(model.header.back.label)}</a>
      ${control({ id: 'settings', action: 'settings', label: model.header.settings.label })}
    </header>
    <div class="tavern-subheader">
      <p class="tavern-note">${esc(model.note)}</p>
      ${resume}<button type="button" data-control="${esc(record.control)}" data-action="${esc(record.action)}" data-testid="${esc(record.control)}" aria-label="${esc(record.ariaLabel)}"${record.disabled ? ' aria-disabled="true"' : ''}>${esc(record.label)}</button>
    </div>
    <main class="tavern-lobby" data-state="${model.state}" data-table-count="${model.tableCount}" aria-busy="${model.checking}">
      ${model.checking ? `<p class="tavern-checking" role="status">${esc(model.checkingText)}</p>` : ''}
      ${model.rows.map(renderRow).join('')}
      ${renderJobPrompt(model.jobPrompt)}
    </main>`;
}
