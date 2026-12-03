import { getHeroClass } from '../../worlds/index.js';
import { label, translator, worldCopy } from '../i18n.js';
import { isFinished, runActions } from '../session.js';
import { esc } from './primitives.js';

const actionLabels = { retry: 'retryRun', abandon: 'abandonRun', return: 'returnToBase', new: 'newRun' };
const confirmLabels = { retry: 'confirmRetry', abandon: 'confirmAbandon', return: 'returnToBase', new: 'confirmNew' };
const heroName = (state, locale) => worldCopy(locale, getHeroClass(state.heroId));
const row = (id, text, arrow = false) => `<button type="button" class="settings-row" data-setting="${id}">${esc(text)}${
  arrow ? '<span aria-hidden="true">›</span>' : ''}</button>`;
const button = (id, text, className = '') => `<button type="button" class="${className}" data-setting="${id}">${esc(text)}</button>`;

export function settingsRoot(state, locale) {
  const t = translator(locale);
  return `<div class="settings-sections">
    <section aria-labelledby="settings-language"><h3 id="settings-language">${esc(t('language'))}</h3>
      <div class="settings-languages">${[['zh', 'zh-CN', '简体中文'], ['en', 'en', 'English']].map(([id, lang, name]) =>
        `<button type="button" lang="${lang}" data-setting="language-${id}" aria-pressed="${locale === id}">${name}</button>`).join('')}</div></section>
    <section aria-labelledby="settings-run"><h3 id="settings-run">${esc(t('currentRun'))}</h3>
      <dl class="settings-run"><div><dt>${esc(t('floor'))}</dt><dd>${state.floor}</dd></div>
        <div><dt>${esc(t('runPhase'))}</dt><dd>${esc(label(locale, 'phase', state.phase))}</dd></div>
        <div><dt>${esc(t('originClass'))}</dt><dd>${esc(state.phase === 'base' ? t('chooseClass') : heroName(state, locale))}</dd></div></dl>
      <div class="settings-seed"><span id="seed-label">${esc(t('runSeed'))}</span>
        <code id="current-seed" aria-labelledby="seed-label" tabindex="0">${esc(state.seed)}</code>
        ${button('copy', t('copySeed'))}<span class="seed-status" role="status"></span></div>
      <div class="settings-rows">${runActions(state.phase).map(action => row(action,
        t(actionLabels[action]) + (['abandon', 'new'].includes(action) ? '…' : ''))).join('')}</div></section>
    <section aria-labelledby="settings-records"><h3 id="settings-records">${esc(t('records'))}</h3>
      <div class="settings-rows">${row('history', t('runHistory'), true)}${row('recent-results', t('recentResults'), true)}</div></section>
    </div>`;
}

export function seedEditor(locale, draft) {
  const t = translator(locale);
  return {
    title: t('newRun'),
    content: `<form id="new-run" class="seed-form"><label for="seed">${esc(t('runSeed'))}</label>
      <input id="seed" name="seed" data-testid="seed" value="${esc(draft)}" placeholder="${esc(t('randomSeed'))}"
        aria-describedby="seed-hint" maxlength="64" autocomplete="off" autocapitalize="off" spellcheck="false">
      <p id="seed-hint">${esc(t('randomSeed'))}</p></form>`,
    // The review button is on the opposite side from the eventual confirmation.
    footer: `<button type="submit" form="new-run" class="settings-primary"
      data-testid="new-run">${esc(t('reviewNewRun'))}</button>${button('back', t('back'))}`,
  };
}

export function replacementPrompt(state, locale, action, seed, failed) {
  const t = translator(locale);
  const finished = isFinished(state.phase);
  const hero = heroName(state, locale);
  const active = !finished && state.phase !== 'base';
  const showsSeed = ['new', 'retry', 'abandon'].includes(action);
  const shownSeed = action === 'new' ? seed : state.seed;
  const destination = { retry: t('retryDestination', hero), abandon: t('abandonDestination'),
    return: t('returnToBase'), new: t('newDestination') }[action];
  return {
    title: t(confirmLabels[action]),
    content: `<div class="replacement-copy"><p>${esc(active ? t('loseRun', hero, state.floor) :
      finished ? t('fileReceipt') : t('replaceBase'))}</p><p>${esc(destination)}</p>
      ${active ? `<p class="replacement-note">${esc(t('unfinishedHistory'))}</p>` : ''}
      ${showsSeed ? `<p class="replacement-note">${shownSeed === null ? esc(t('randomSeed')) :
        `<span>${esc(t('runSeed'))}</span> <code>${esc(shownSeed)}</code>`}</p>` : ''}
      <p class="reset-error" role="alert"${failed ? '' : ' hidden'}>${failed ? esc(t('resetSaveError')) : ''}</p></div>`,
    footer: `${button('keep', t('keepPlaying'))}${button('confirm', t(confirmLabels[action]), 'settings-primary')}`,
  };
}
