import { cupPairForGameId, G1c, G2c, isCupGameId, isCupPrintingId, replaceCupInPrintings } from '../engine/cup-version.js';
import { DWARVEN_VEIN_DIG_V2 } from '../engine/dwarven-vein-dig.js';
import { KILN_CUP_DUEL } from '../engine/kiln-cup-duel.js';
import { cupText } from './kiln-cup-view.js';
import { LEGACY_DIG_PRINTING, MINIGAME_PRINTINGS, minigamePrinting, SABOTEUR_DIG_PRINTING } from '../worlds/minigame-printings.js';
import { minigameControl, minigameRules, minigameText } from './minigame-view.js';
import { sandboxPoolFromPreset } from '../engine/sandbox-deal.js';
import { sandboxLabWarning } from '../engine/sandbox-policy.js';
import { ENCOUNTER_CATALOG, ENCOUNTER_KINDS, encounterEndpoint, encounterPrinting, resolveEncounterPrinting } from '../worlds/encounter-catalog.js';
import { DEFAULT_ENCOUNTER_PRESET_ID, FLOOR_PRESETS, FLOOR_PRESET_GROUPS } from '../worlds/encounter-presets.js';
import { getTravelerJob, TRAVELER_JOBS } from '../worlds/traveler-jobs.js';
import { esc } from './components/primitives.js';
import { formatSourceLine, sourceLabel } from './sandbox-source.js';
import { endpointTargetName, sandboxName, sandboxText, sandboxTranslator } from './sandbox-pool-copy.js';
import { cupRuleOptionCopy } from './table-labels.js';
import { towerTranslator } from './tower-copy.js';
import { button } from './worlds-view.js';

const catalog = ENCOUNTER_CATALOG.printings;
const faces = new Map();
for (const { faceId } of catalog) faces.set(faceId, (faces.get(faceId) ?? 0) + 1);
const sourceId = ({ source }) => source.routeId ?? source.sourcePackId;
const presetTitle = (preset, locale) => {
  const printing = preset.printingIds.map(encounterPrinting).find(p => sourceId(p) === preset.id);
  const { floor } = sourceLabel(printing, locale);
  return (floor ? `${floor} · ` : '') + sandboxText(preset.title, locale);
};

// Expert rows put the pack numbers on their own line below the origin.
function sourceLines(printing, locale, expert) {
  const lines = [formatSourceLine(printing, locale)];
  if (expert) {
    const { packCodes } = sourceLabel(printing, locale);
    const label = locale === 'zh' || locale === 'zh-CN' ? '来源包编号' : 'Source packs';
    if (packCodes.length) lines.push(`${label} ${packCodes.join(' / ')}`);
  }
  return lines;
}
const paragraph = (text, attrs = '') => `<p ${attrs}>${esc(text)}</p>`;
const counts = pool => Object.fromEntries(ENCOUNTER_KINDS.map(kind => [kind, new Set(pool[kind].map(id => encounterPrinting(id).faceId)).size]));
export function poolSummary(pool, locale) {
  const t = sandboxTranslator(locale), n = counts(pool);
  return { n, line: ENCOUNTER_KINDS.map(kind => `${t(kind === 'normal' ? 'normalShort' : kind)} ${n[kind]}`).join(' · '),
    refusal: n.normal && n.boss ? '' : t(n.normal ? 'needBoss' : n.boss ? 'needNormal' : 'needBoth'), quiet: n.event ? '' : t('quiet') };
}
export const initialPool = () => sandboxPoolFromPreset(DEFAULT_ENCOUNTER_PRESET_ID);
export const canStartSandbox = pool => pool.normal.length > 0 && pool.boss.length > 0;
export function applyPreset(pool, id, union = false) {
  const next = sandboxPoolFromPreset(id);
  return union ? Object.fromEntries(ENCOUNTER_KINDS.map(kind => [kind, [...new Set([...pool[kind], ...next[kind]])]])) : next;
}

// Creation-boundary Cup table choice. The catalog stays untouched: every
// projection maps the second printing and leaves Forge/Dig in their slots.
export const DEFAULT_CUP_GAME_ID = G2c;
const cupVersionTitle = { en: 'Cup table version', 'zh-CN': '酒桌版本' };
export const cupVersionOptions = locale => [G2c, G1c].map(gameId => cupRuleOptionCopy(gameId, locale));
export const minigamePrintingsFor = (cupGameId = DEFAULT_CUP_GAME_ID) =>
  replaceCupInPrintings(MINIGAME_PRINTINGS, cupGameId);

export function cupVersionPicker(cupGameId, locale) {
  const current = isCupGameId(cupGameId) ? cupGameId : DEFAULT_CUP_GAME_ID;
  const options = cupVersionOptions(locale).map(option => `<label class="sandbox-cup-option" data-cup-option="${option.gameId}">
      <input type="radio" name="sandbox-cup-version" data-cup-version="${option.gameId}" value="${option.gameId}"${option.gameId === current ? ' checked' : ''}>
      <span><strong>${esc(option.name)}</strong><small>${esc(option.badge)}</small><small>${esc(option.blurb)}</small></span></label>`);
  return `<fieldset class="sandbox-cup-version" data-cup-version-picker>
    <legend>${esc(sandboxText(cupVersionTitle, locale))}</legend>${options.join('')}</fieldset>`;
}

export function poolCupPrintingId(pool) {
  const ids = pool?.event;
  return Array.isArray(ids) ? ids.find(id => isCupPrintingId(id)) ?? null : null;
}

// A draft may only hold plain, dense ticket lists with at most one cup and one
// mining version. Accessors and hidden entries are rejected without reading them.
export function poolCupIssue(pool) {
  if (!pool || typeof pool !== 'object' || Array.isArray(pool) || Reflect.ownKeys(pool).length !== ENCOUNTER_KINDS.length) return 'pool';
  const seen = new Set();
  let cups = 0, mines = 0;
  for (const kind of ENCOUNTER_KINDS) {
    const ids = pool[kind];
    if (!Array.isArray(ids) || Reflect.ownKeys(ids).length !== ids.length + 1) return 'pool';
    for (let i = 0; i < ids.length; i++) {
      const descriptor = Object.getOwnPropertyDescriptor(ids, i);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value') || typeof descriptor.value !== 'string') return 'ticket';
      const id = descriptor.value;
      if (seen.has(id)) return 'duplicate';
      seen.add(id);
      const printing = encounterPrinting(id);
      if (!printing || printing.kind !== kind) return 'ticket';
      if (kind !== 'event') continue;
      if (isCupPrintingId(id) && ++cups > 1) return 'cups';
      if ((id === LEGACY_DIG_PRINTING || id === SABOTEUR_DIG_PRINTING) && ++mines > 1) return 'mines';
    }
  }
  return null;
}

// Replace the one existing cup ticket in place; never insert a cup into a pool
// that does not already contain one. The event list stays in canonical order.
export function applyCupVersion(pool, cupGameId) {
  cupPairForGameId(cupGameId);
  if (poolCupIssue(pool)) throw new TypeError('cupVersionConflict');
  const event = pool.event.map(id => isCupPrintingId(id) ?
    replaceCupInPrintings([minigamePrinting(id)], cupGameId)[0].id : id);
  event.sort();
  return { ...pool, event };
}

function printingMeta(printing, locale, expert = true) {
  const t = sandboxTranslator(locale);
  return `${sourceLines(printing, locale, expert).map(line => `<small>${esc(line)}</small>`).join('')}
    <small>${esc([printing.gameId ? '' : t(printing.variant), printing.site === 'peaceful' ? t('peaceful') : ''].filter(Boolean).join(' · '))}</small>
    ${faces.get(printing.faceId) > 1 ? `<small class="sandbox-shared">${esc(t('shared'))}</small>` : ''}`;
}
function printingRow(printing, locale, checked) {
  const t = sandboxTranslator(locale);
  const id = esc(printing.id), name = esc(sandboxText(printing.title, locale));
  return `<li class="sandbox-printing" data-pool-source="${esc(sourceId(printing))}">
    <label><input type="checkbox" data-printing="${id}"${checked ? ' checked' : ''}><span><strong>${name}</strong>${printingMeta(printing, locale)}</span></label>
    ${button('encounter-details', esc(t('details')), `data-encounter-details="${id}" aria-label="${esc(t('details'))} · ${name}" aria-haspopup="dialog"`)}</li>`;
}

const trialNotice = locale => locale === 'zh' ? '沙盘试桌，使用沙盘存档' : 'Sandbox trial using Sandbox save';

export function encounterPicker(pool, locale, cupGameId = DEFAULT_CUP_GAME_ID) {
  const t = sandboxTranslator(locale), n = counts(pool);
  const printings = minigamePrintingsFor(isCupGameId(cupGameId) ? cupGameId : DEFAULT_CUP_GAME_ID);
  return `<section class="sandbox-picker" aria-labelledby="sandbox-pool-heading"><h2 id="sandbox-pool-heading">${esc(t('pool'))}</h2>
    ${cupVersionPicker(cupGameId, locale)}
    <section class="sandbox-minigames" aria-labelledby="sandbox-minigames-title">
      <h3 id="sandbox-minigames-title">${esc(minigameText('group', locale))}</h3>
      ${printings.map(printing => `<div><strong>${esc(sandboxText(printing.title, locale))}</strong>
        ${printingMeta(printing, locale)}${paragraph(minigameText('intro', locale, printing.gameId))}
        ${paragraph(printing.gameId === KILN_CUP_DUEL || printing.gameId === G2c ? cupText('prize', locale) :
          printing.gameId === DWARVEN_VEIN_DIG_V2 ? minigameText('prize', locale, printing.gameId) : locale === 'zh' ? '0–17 金 · 完美出炉可升级' : '0–17G · Perfect can upgrade a card')}
        ${paragraph(trialNotice(locale))}
        <label><input type="checkbox" data-printing="${printing.id}">${esc(minigameText('include', locale))}</label>
        <div class="sandbox-actions">${button('encounter-details', esc(minigameText('rules', locale)),
          `data-encounter-details="${printing.id}" aria-haspopup="dialog"`)}
          ${button(minigameControl(printing.gameId, 'play-now'), esc(minigameText('now', locale)), `data-play-printing="${printing.id}"`)}</div></div>`).join('')}
    </section>
    <h3>${esc(t('presets'))}</h3><p class="sandbox-preset-current" data-current-preset></p>
    <div class="sandbox-folds">${Object.entries(FLOOR_PRESET_GROUPS).map(([group, title]) =>
      `<details data-preset-group="${group}"><summary>${esc(sandboxText(title, locale))}</summary><ul>${FLOOR_PRESETS.filter(p => p.group === group).map(preset =>
        `<li class="sandbox-preset"><strong>${esc(presetTitle(preset, locale))}</strong><div class="sandbox-actions">
          ${['use', 'add'].map(action => button(`${action}-${preset.id}`, esc(t(action)), `data-preset="${preset.id}" data-preset-action="${action}" aria-label="${esc(`${t(action)} · ${presetTitle(preset, locale)}`)}"`)).join('')}
        </div></li>`).join('')}</ul></details>`).join('')}</div>
    <h3>${esc(t('edit'))}</h3><div class="sandbox-folds">${ENCOUNTER_KINDS.map(kind => {
      const rows = catalog.filter(p => p.kind === kind);
      const sources = new Map(rows.map(p => [sourceId(p), formatSourceLine(p, locale, { expert: true })]));
      return `<details data-pool-kind="${kind}"><summary><span>${esc(t(kind))}</span><strong data-face-count="${kind}">${n[kind]}</strong></summary>
        <div class="sandbox-tools"><label>${esc(t('source'))}<select data-source-filter="${kind}">
          <option value="">${esc(t('all'))}</option>${[...sources].map(([id, title]) => `<option value="${esc(id)}">${esc(title)}</option>`).join('')}
        </select></label><div class="sandbox-actions">${button('pool-select', esc(t('select')))}${button('pool-clear', esc(t('clear')))}</div></div>
        <ul>${rows.map(printing => printingRow(printing, locale, pool[kind].includes(printing.id))).join('')}</ul></details>`;
    }).join('')}</div></section>`;
}

export const canStartMix = mix => !mix.enabled || mix.jobIds.length > 0;
export function mixPicker(mix, locale) {
  const t = sandboxTranslator(locale);
  const toggle = (setting, text, active) => button(`mix-${setting}`, esc(text),
    `data-mix-setting="${setting}" aria-pressed="${active}"${setting === 'enabled' ? ' aria-controls="sandbox-mix-options"' : ''}`);
  return `<section class="sandbox-mix" aria-label="${esc(t('mix'))}">
    ${toggle('enabled', t('mix'), mix.enabled)}
    <fieldset id="sandbox-mix-options"${mix.enabled ? '' : ' hidden'}>
      <legend>${esc(t('lootJobs'))}</legend>
      <div class="sandbox-mix-jobs">${TRAVELER_JOBS.map(job =>
        toggle(job.id, sandboxText(job.name, locale), mix.jobIds.includes(job.id))).join('')}</div>
      ${toggle('includeLocal', t('includeLocal'), mix.includeLocal)}
    </fieldset></section>`;
}

export function poolFooter() {
  return `<div class="portal-custom-summary sandbox-footer" data-testid="setup-footer">
    <strong data-testid="available-counts"></strong>
    <div id="sandbox-setup-notes"><p id="setup-refusal" data-testid="setup-refusal" role="status" aria-live="polite"></p>
      <p data-pool-quiet hidden></p><p data-pool-warning hidden></p></div>
    ${button('start-custom', '', 'aria-describedby="sandbox-setup-notes"')}</div>`;
}

export function syncPool(scope, draft, locale, projection, title, failed) {
  if (locale === 'zh-CN') locale = 'zh';
  const { pool, lab, mix } = draft;
  const { n, line, quiet } = poolSummary(pool, locale);
  const write = (selector, value) => {
    const node = scope.querySelector(selector);
    if (!node) return;
    if (node.textContent !== value) node.textContent = value;
    node.hidden = !value;
  };
  const practice = projection.instantPlaytest;
  write('[data-testid="available-counts"]', practice ? sandboxText(minigamePrinting(draft.printingId)?.title, locale) : line);
  write('[data-testid="setup-refusal"]', sandboxText(projection.disabledReason, locale) ?? '');
  write('[data-pool-quiet]', practice ? '' : quiet);
  const warning = practice ? '' : sandboxText(sandboxLabWarning(pool, lab), locale) ?? '';
  write('[data-pool-warning]', locale === 'zh' ? warning.replace(/ *Card Lab/g, '试牌设置') : warning);
  const start = scope.querySelector('[data-control="start-custom"]');
  if (start) {
    start.disabled = !projection.canStart;
    start.textContent = (locale === 'zh' ? '开玩：' : 'Play: ') + title;
  }
  if (scope.querySelector('.sandbox-picker')) syncExpert(scope, pool, mix, locale, n, write, failed, draft.cupGameId);
}

function syncExpert(scope, pool, mix, locale, n, write, failed, cupGameId) {
  // An exact preset match is a label, not another piece of draft state.
  const ids = new Set(Object.values(pool).flat());
  const match = FLOOR_PRESETS.find(p => p.printingIds.length === ids.size && p.printingIds.every(id => ids.has(id)));
  write('[data-current-preset]', match ? presetTitle(match, locale) : '');
  for (const kind of ENCOUNTER_KINDS) write(`[data-face-count="${kind}"]`, String(n[kind]));
  const options = scope.querySelector('#sandbox-mix-options');
  if (options) options.hidden = !mix.enabled;
  for (const toggle of scope.querySelectorAll('[data-mix-setting]')) {
    const key = toggle.dataset.mixSetting;
    toggle.setAttribute('aria-pressed', String(Object.hasOwn(mix, key) ? mix[key] : mix.jobIds.includes(key)));
  }
  const currentCup = isCupGameId(cupGameId) ? cupGameId : DEFAULT_CUP_GAME_ID;
  for (const input of scope.querySelectorAll('[data-cup-version]')) input.checked = input.dataset.cupVersion === currentCup;
  for (const input of scope.querySelectorAll('[data-printing]')) input.checked = ids.has(input.dataset.printing);
  for (const play of scope.querySelectorAll('[data-play-printing]')) play.disabled = failed || !canStartMix(mix);
}

export function filterPool(select) {
  for (const row of select.closest('[data-pool-kind]').querySelectorAll('[data-pool-source]')) {
    row.hidden = Boolean(select.value && row.dataset.poolSource !== select.value);
  }
}

export function encounterDetails(printing, locale) {
  const provenance = sourceLines(printing, locale, true).map(line => paragraph(line)).join('') + paragraph(printing.id);
  if (printing.gameId) return provenance + paragraph(trialNotice(locale)) + minigameRules(printing.gameId, locale);
  const t = sandboxTranslator(locale), tt = towerTranslator(locale);
  const def = resolveEncounterPrinting(printing), endpoint = encounterEndpoint(printing);
  const names = list => list.map(person => sandboxName(person, locale)).join(locale === 'zh' ? '、' : ', ');
  const line = (key, text) => paragraph(`${t(key)}: ${text}`);
  return `${provenance}${line('variant', t(printing.variant))}
    ${printing.site === 'peaceful' ? paragraph(t('peaceful')) : ''}
    ${faces.get(printing.faceId) > 1 ? paragraph(t('shared')) : ''}
    ${def.enemies ? line('formation', def.enemies.map(enemy => `${sandboxName(enemy, locale)} (${enemy.maxHp} HP)`).join(' · ')) : ''}
    ${def.cast?.length ? line('cast', names(def.cast)) : ''}${def.fixtures?.length ? line('fixtures', names(def.fixtures)) : ''}
    ${endpoint ? `<h3>${esc(t('contract'))}</h3>${line('duel', `${endpointTargetName(endpoint.targets[0], locale)} · ${endpoint.hp} HP`)}
      ${line('deliver', endpointTargetName(endpoint.targets[1], locale))}${line('freight', `${tt(endpoint.itemId)} · ${t('shopPrice')} ${tt('goldShort', endpoint.price)}`)}
      ${line('tributeBase', tt('goldShort', endpoint.tribute))}` : ''}`;
}

export const runPoolButton = locale => button('run-encounter-pool', esc(sandboxTranslator(locale)('runPool')), 'aria-haspopup="dialog"');
export function runPoolMarkup(pool, locale, loot) {
  const t = sandboxTranslator(locale), { n, line } = poolSummary(pool, locale);
  // Only the saved selections are passed in; never use even the public map here.
  const mix = loot ? `<section class="sandbox-mix-summary"><h3>${esc(t('mix'))}</h3>
    ${paragraph(`${t('lootJobs')}: ${loot.jobIds.map(id => sandboxText(getTravelerJob(id).name, locale)).join(' / ')}`)}
    ${paragraph(`${t('includeLocal')}: ${t(loot.includeLocal ? 'on' : 'off')}`)}</section>` : '';
  return `${paragraph(line)}${paragraph(t('readOnly'))}${mix}<div class="sandbox-folds sandbox-run-list">${ENCOUNTER_KINDS.map(kind =>
    `<details><summary><span>${esc(t(kind))}</span><strong>${n[kind]}</strong></summary>${pool[kind].length ?
      `<ul>${pool[kind].map(encounterPrinting).map(printing => `<li><strong>${esc(sandboxText(printing.title, locale))}</strong>${printingMeta(printing, locale, false)}</li>`).join('')}</ul>` : paragraph(t('empty'))}</details>`).join('')}</div>`;
}
