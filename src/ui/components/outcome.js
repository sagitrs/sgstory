import { art, cardAttributes, cardTile, esc, tag } from './primitives.js';

export function relicResult(relic, gained, description) {
  return `<article class="relic-prize" data-relic-result${cardAttributes(relic, 'result')}>
    ${art(relic)}<div><h3>${esc(relic.name)}</h3>
    <div class="relic-result-badges">${tag(relic.costLabel, 'auto-badge')}${tag(relic.origin.full, 'origin-pill')}${tag(gained, 'result-stamp')}</div>
    ${description ? `<p>${esc(description)}</p>` : ''}
    ${relic.hooks.map(hook => `<div class="relic-result-hook"><strong>${esc(hook.label)}</strong> · ${esc(hook.effects.join(' · '))}</div>`).join('')}</div>
  </article>`;
}

export function revealBody(group, view, locale) {
  const row = (card, label, kind) => `<section class="outcome-row" data-result="${kind}">
    <h3>${esc(label)}</h3>${cardTile(card, { locale, lod: 'draft', staticRow: true })}</section>`;
  return group.facts.map(fact => {
    switch (fact.operation) {
      case 'upgrade': return `<div class="outcome-compare">${row(view.card(fact), view.t('outcomeBefore'), 'before')}
        ${row(view.card({ ...fact, upgraded: fact.afterUpgraded }), view.t('outcomeAfter'), 'after')}
        <p class="outcome-diff" data-tone="positive">${esc(view.diff(fact))}</p></div>`;
      case 'remove': return row(view.card(fact), view.t('outcomeRemoved'), 'removed');
      case 'card': return row(view.card(fact), view.t('outcomeGained'), 'gained');
      case 'relic': return relicResult(view.relic(fact), view.gainedRelic(fact.count));
      default: {
        const line = view.factText(fact, group);
        return `<p class="outcome-delta" data-tone="${line.tone}">${esc(line.text)}</p>`;
      }
    }
  }).join('');
}

export function recentResults(groups, view) {
  if (!groups.length) return `<p class="empty">${esc(view.t('noRecentResults'))}</p>`;
  return `<ol class="recent-results">${groups.toReversed().map(group => `<li>
    <h3>${esc(view.title(group))}</h3>
    ${group.destination.phase === 'defeat' ? `<p class="outcome-delta" data-tone="danger">${esc(view.summary(group).text)}</p>` : ''}
    <ul>${view.displayFacts(group).map(fact => {
      const { text, tone } = view.factText(fact, group);
      return `<li data-tone="${tone}">${esc(text)}</li>`;
    }).join('')}</ul></li>`).join('')}</ol>`;
}
