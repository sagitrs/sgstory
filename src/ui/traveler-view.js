import { vaultJobLock } from '../engine/job-policy.js';
import { getTravelerJob, TRAVELER_JOBS } from '../worlds/traveler-jobs.js';
import { standee } from './battle-standees.js';
import { esc } from './components/primitives.js';
import { jobName, travelerLanguage, travelerTranslator } from './traveler-copy.js';

export function jobLockLabel(jobId, card, locale) {
  return vaultJobLock(jobId, card)?.label[travelerLanguage(locale)] ?? '';
}

function coreNames(cards, print, locale) {
  const counts = new Map();
  for (const card of cards) {
    const name = print(card).name;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, n]) => n === 1 ? name : `${name} ×${n}`).join(locale === 'zh' ? '、' : ', ');
}

export function travelerJobSheet({ state, currentJobId, result, print, locale, confirming, persona }) {
  const t = travelerTranslator(locale);
  const portrait = (jobId, stats, core, count, first = false) => `<section class="traveler-outfit" data-job="${esc(jobId)}">
    <span class="traveler-portrait">${standee({}, jobId, persona)}</span>
    <h3>${esc(jobName(jobId, locale))}</h3>
    <small>${esc(jobId === currentJobId ? t('equipped') : t(stats ? 'preview' : 'outfitPreview'))}</small>
    ${stats ? `<dl><div><dt>${esc(t('currentHP'))}</dt><dd data-job-hp>${stats.hp}</dd></div>
      <div><dt>${esc(t('maxHP'))}</dt><dd data-job-max>${stats.max}</dd></div></dl>
      <strong data-job-core-count="${count}">${esc(t('core', count))}</strong>
      <small>${esc(t(first ? 'starterCore' : 'savedCore'))}</small>
      <p class="traveler-core">${esc(coreNames(core, print, locale) || t('emptyCore'))}</p>` : ''}</section>`;
  const intro = `<p class="traveler-intro">${esc(t('intro'))}</p>`;
  if (!result.allowed) return intro + `<p class="traveler-warning" role="status" id="traveler-job-reason" data-job-reason>${esc(t(result.reasonKey))}</p>
    <div class="traveler-outfits">${TRAVELER_JOBS.map(job => portrait(job.id)).join('')}</div>`;

  const { fromJobId, toJobId, oldHP, oldMax, newHP, newMax, excessHP, coreCount, lockedVaultIds } = result;
  const saved = state.coreByJob[toJobId];
  const candidate = saved ?? getTravelerJob(toJobId).starterDeck.map(cardId => ({ id: cardId, cardId, upgraded: false }));
  const locked = new Set(lockedVaultIds);
  const changes = (key, shouldLock) => {
    const cards = state.base.vaultCards.filter(card => locked.has(card.id) === shouldLock &&
      Boolean(vaultJobLock(fromJobId, card)) !== shouldLock);
    return cards.length ? `<p data-job-vault-diff="${key}"><strong>${esc(t(key))}:</strong> ${esc(coreNames(cards, print, locale))}</p>` : '';
  };
  const vault = changes('locks', true) + changes('unlocks', false);
  return intro + (confirming && excessHP > 0 ? `<p class="traveler-warning" role="status" data-job-hp-warning>${esc(t('excessHP', excessHP))}</p>` : '') +
    `<div class="traveler-outfits">
      ${portrait(fromJobId, { hp: oldHP, max: oldMax }, state.coreByJob[fromJobId], state.coreByJob[fromJobId].length)}
      ${portrait(toJobId, { hp: newHP, max: newMax }, candidate, coreCount, !saved)}
    </div><section class="traveler-vault-diff"><h3>${esc(t('vault'))}</h3>${vault || `<p>${esc(t('noVaultChange'))}</p>`}</section>`;
}
