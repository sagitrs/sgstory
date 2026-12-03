import { label, translator } from '../i18n.js';
import { art, cardAttributes, cardDetail, esc, icon } from './primitives.js';

export function selectedCardDetail(card, forecasts, locale) {
  const t = translator(locale);
  return `<div class="selected-card-detail"${cardAttributes(card, 'detail')}>
    ${art(card)}<div>${cardDetail(card)}</div>
    ${card.keywordDetails?.length ? `<section><h3>${esc(t('inspectorKeywords'))}</h3>
      <dl>${card.keywordDetails.map(({ name, text }) => `<dt>${esc(name)}</dt><dd>${esc(text)}</dd>`).join('')}</dl></section>` : ''}
    ${forecasts.length ? `<section><h3>${esc(t('liveForecast'))}</h3>${forecasts.map(forecast =>
      `<p class="forecast-text" data-tone="${esc(forecast.tone)}">${forecast.name ? `<strong>${esc(forecast.name)} — </strong>` : ''}${esc(forecast.lineText)}</p>`).join('')}</section>` : ''}</div>`;
}

export function actorDetail(actor, locale) {
  const t = translator(locale);
  const { name, intent, hp, maxHp, block, statuses } = actor;
  return `<div class="actor-detail"><h3>${esc(name)}</h3>
    <p>${esc(t('health', hp, maxHp))} · ${esc(t('blockAmount', block))}</p>
    <section><h3>${esc(t('actorIntent'))}</h3>
    ${intent ? `<p class="actor-intent-name">${icon(intent.icon)} <strong>${esc(intent.name)}</strong> · ${esc(label(locale, 'intent', intent.icon))}</p>
      <p>${esc(intent.label)}</p>` : `<p>${esc(t('noIntent'))}</p>`}</section>
    <section><h3>${esc(t('actorStatuses'))}</h3>
    ${statuses.length ? `<dl>${statuses.map(status => `<dt>${esc(status.label)} · ${status.amount}</dt>
      <dd>${esc(label(locale, 'statusHelp', status.id))}</dd>`).join('')}</dl>` : `<p>${esc(t('noStatuses'))}</p>`}</section></div>`;
}

export function relicDetail(relic) {
  return `<div class="relic-prize">${art(relic)}<div><h3>${esc(relic.name)}</h3><p>${esc(relic.description)}</p></div></div>`;
}
