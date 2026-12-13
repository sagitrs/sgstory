import { DWARVEN_VEIN_DIG_V2 } from '../engine/dwarven-vein-dig.js';
import { KILN_CUP_DUEL } from '../engine/kiln-cup-duel.js';
import { cupText } from './kiln-cup-view.js';
import { MINIGAME_PRINTINGS } from '../worlds/minigame-printings.js';
import { minigameControl, minigameRules, minigameText } from './minigame-view.js';
import { sandboxPoolFromPreset } from '../engine/sandbox-deal.js';
import { sandboxLabWarning } from '../engine/sandbox-policy.js';
import { ENCOUNTER_CATALOG, ENCOUNTER_KINDS, encounterEndpoint, encounterPrinting, resolveEncounterPrinting } from '../worlds/encounter-catalog.js';
import { DEFAULT_ENCOUNTER_PRESET_ID, FLOOR_PRESETS, FLOOR_PRESET_GROUPS, encounterPreset } from '../worlds/encounter-presets.js';
import { getTravelerJob, TRAVELER_JOBS } from '../worlds/traveler-jobs.js';
import { esc } from './components/primitives.js';
import { printingBadge } from './floor-pack-view.js';
import { labTranslator } from './lab-copy.js';
import { portalTranslator } from './portal-copy.js';
import { endpointTargetName, sandboxName, sandboxText, sandboxTranslator } from './sandbox-pool-copy.js';
import { towerTranslator } from './tower-copy.js';
import { button } from './worlds-view.js';

const catalog = ENCOUNTER_CATALOG.printings;
const faces = new Map();
for (const { faceId } of catalog) faces.set(faceId, (faces.get(faceId) ?? 0) + 1);
const sourceId = ({ source }) => source.routeId ?? source.sourcePackId;
const presetTitle = (preset, locale) => {
  const badge = printingBadge(preset.printingIds.map(encounterPrinting).find(printing => sourceId(printing) === preset.id));
  return ['original', 'marsh'].includes(preset.group) ? sandboxText(preset.title, locale) : `${badge} · ${sandboxText(preset.title, locale)}`;
};
const sourceTitle = (printing, locale) => printing.sourceTitle ? sandboxText(printing.sourceTitle, locale) : presetTitle(encounterPreset(sourceId(printing)), locale);
const paragraph = (text, attrs = '') => `<p ${attrs}>${esc(text)}</p>`;
const counts = pool => Object.fromEntries(ENCOUNTER_KINDS.map(kind => [kind, new Set(pool[kind].map(id => encounterPrinting(id).faceId)).size]));
function summary(pool, locale) {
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

function printingMeta(printing, locale) {
  const t = sandboxTranslator(locale);
  if (printing.gameId) return `<small>${esc(sourceTitle(printing, locale))} · ${esc(t('peaceful'))}</small>`;
  return `<small>${esc(`${printingBadge(printing)} · ${t(printing.variant)}${printing.site === 'peaceful' ? ` · ${t('peaceful')}` : ''}`)}</small>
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

export function encounterPicker(pool, locale) {
  const t = sandboxTranslator(locale), n = counts(pool);
  return `<section class="sandbox-picker" aria-labelledby="sandbox-pool-heading"><h2 id="sandbox-pool-heading">${esc(t('pool'))}</h2>
    <section class="sandbox-minigames" aria-labelledby="sandbox-minigames-title">
      <h3 id="sandbox-minigames-title">${esc(minigameText('group', locale))}</h3>
      ${MINIGAME_PRINTINGS.map(printing => `<div><strong>${esc(sandboxText(printing.title, locale))}</strong>
        ${printingMeta(printing, locale)}${paragraph(minigameText('intro', locale, printing.gameId))}
        ${paragraph(printing.gameId === KILN_CUP_DUEL ? cupText('prize', locale) :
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
      const sources = new Map(rows.map(p => [sourceId(p), sourceTitle(p, locale)]));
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

export function poolFooter(locale) {
  const t = sandboxTranslator(locale);
  return `<div class="portal-custom-summary sandbox-footer" data-testid="setup-footer">
    <strong data-testid="available-counts" aria-live="polite"></strong>
    <div id="sandbox-setup-notes" aria-live="polite"><p id="setup-refusal" data-testid="setup-refusal" role="status" hidden></p>
      <p data-pool-quiet hidden></p><p data-pool-warning hidden></p></div>
    ${paragraph(t('layers'), 'class="sandbox-layers"')}
    ${button('start-custom', '', 'aria-describedby="sandbox-setup-notes"')}</div>`;
}

export function syncPool(scope, pool, lab, locale, failed, mix) {
  const { n, line, refusal, quiet } = summary(pool, locale);
  const write = (selector, value) => {
    const node = scope.querySelector(selector);
    if (node.textContent !== value) node.textContent = value;
    node.hidden = !value;
  };
  // An exact preset match is a label, not another piece of draft state.
  const ids = new Set(Object.values(pool).flat());
  const match = FLOOR_PRESETS.find(p => p.printingIds.length === ids.size && p.printingIds.every(id => ids.has(id)));
  write('[data-current-preset]', match ? presetTitle(match, locale) : '');
  for (const kind of ENCOUNTER_KINDS) write(`[data-face-count="${kind}"]`, String(n[kind]));
  write('[data-testid="available-counts"]', line);
  const mixRefusal = canStartMix(mix) ? '' : sandboxTranslator(locale)('needJob');
  write('[data-testid="setup-refusal"]', [refusal, mixRefusal].filter(Boolean).join(' '));
  scope.querySelector('#sandbox-mix-options').hidden = !mix.enabled;
  for (const toggle of scope.querySelectorAll('[data-mix-setting]')) {
    const key = toggle.dataset.mixSetting;
    toggle.setAttribute('aria-pressed', String(Object.hasOwn(mix, key) ? mix[key] : mix.jobIds.includes(key)));
  }
  write('[data-pool-quiet]', quiet);
  write('[data-pool-warning]', sandboxText(sandboxLabWarning(pool, lab), locale) ?? '');
  for (const input of scope.querySelectorAll('[data-printing]')) input.checked = ids.has(input.dataset.printing);
  const start = scope.querySelector('[data-control="start-custom"]');
  for (const play of scope.querySelectorAll('[data-play-printing]')) play.disabled = failed || Boolean(mixRefusal);
  start.disabled = failed || Boolean(refusal || mixRefusal);
  start.textContent = lab.mechanicIds.length ? labTranslator(locale)('start') : portalTranslator(locale)('startExpedition');
}

export function filterPool(select) {
  for (const row of select.closest('[data-pool-kind]').querySelectorAll('[data-pool-source]')) {
    row.hidden = Boolean(select.value && row.dataset.poolSource !== select.value);
  }
}

export function encounterDetails(printing, locale) {
  if (printing.gameId) return paragraph(sourceTitle(printing, locale)) + paragraph(trialNotice(locale)) + minigameRules(printing.gameId, locale);
  const t = sandboxTranslator(locale), tt = towerTranslator(locale);
  const def = resolveEncounterPrinting(printing), endpoint = encounterEndpoint(printing);
  const names = list => list.map(person => sandboxName(person, locale)).join(locale === 'zh' ? '、' : ', ');
  const line = (key, text) => paragraph(`${t(key)}: ${text}`);
  return `${line('source', sourceTitle(printing, locale))}${line('variant', t(printing.variant))}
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
  const t = sandboxTranslator(locale), { n, line } = summary(pool, locale);
  // Only the saved selections are passed in; never use even the public map here.
  const mix = loot ? `<section class="sandbox-mix-summary"><h3>${esc(t('mix'))}</h3>
    ${paragraph(`${t('lootJobs')}: ${loot.jobIds.map(id => sandboxText(getTravelerJob(id).name, locale)).join(' / ')}`)}
    ${paragraph(`${t('includeLocal')}: ${t(loot.includeLocal ? 'on' : 'off')}`)}</section>` : '';
  return `${paragraph(line)}${paragraph(t('readOnly'))}${mix}<div class="sandbox-folds sandbox-run-list">${ENCOUNTER_KINDS.map(kind =>
    `<details><summary><span>${esc(t(kind))}</span><strong>${n[kind]}</strong></summary>${pool[kind].length ?
      `<ul>${pool[kind].map(encounterPrinting).map(printing => `<li><strong>${esc(sandboxText(printing.title, locale))}</strong>${printingMeta(printing, locale)}</li>`).join('')}</ul>` : paragraph(t('empty'))}</details>`).join('')}</div>`;
}
