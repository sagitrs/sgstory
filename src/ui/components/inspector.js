import { translator } from '../i18n.js';
import { inspectorEntry, queryInspector } from '../viewmodel.js';
import { art, cardAttributes, esc, printedName, rarityGem, tag } from './primitives.js';
import { localeToggle } from './screens.js';

const button = (action, content, { value = '', pressed, className = '' } = {}) =>
  `<button type="button" class="${className}" data-inspector-action="${action}" data-value="${esc(value)}"${
    pressed === undefined ? '' : ` aria-pressed="${pressed}"`}>${content}</button>`;
const timings = stack => [stack.pickup, ...(stack.hooks ?? [])].filter(Boolean);

function tile(stack, t, tangible) {
  const passive = stack.category !== 'card';
  const sections = timings(stack);
  const cargo = tangible && stack.category === 'cargo';
  const count = stack.count > 1 ? `<span class="inspector-count">×${stack.count}</span>` : '';
  const cost = cargo ? tag(stack.typeLabel, 'type-pill') : passive ? (stack.costLabel ? `<span class="auto-badge">${esc(stack.costLabel)}</span>` :
    stack.scopeLabel && tag(stack.scopeLabel, 'scope-pill')) :
    `<span class="cost"${stack.unplayable ? ' data-unplayable' : ''}>${stack.cost ?? '×'}</span>`;
  return `<button type="button" class="card inspector-tile" data-inspector-stack="${esc(stack.stackKey)}"${cardAttributes(stack, 'inspector', tangible)}
    aria-label="${esc([stack.name, stack.rarityType ?? stack.typeLabel, t(tangible ? 'inspectorItemCount' : 'inspectorCopies', stack.count)].join(' · '))}">
    <span class="card-head">${cost || ''}${count}</span>
    ${art(stack)}
    <span class="card-name">${printedName(stack)}</span>
    ${cargo && stack.origin ? tag(stack.origin.full, 'origin-pill') : ''}
    ${passive ? `<span class="inspector-timings">${sections.length ? sections.map(({ label, effects }) =>
      `<span><strong>${esc(label)}</strong><span>${esc(effects.join(' · '))}</span></span>`).join('') : esc(stack.description ?? '')}</span>
      ${stack.scopeLabel && stack.costLabel ? tag(stack.scopeLabel, 'scope-pill') : ''}` :
    `<span class="inspector-rarity">${rarityGem(stack)}${esc(stack.rarityType)}</span>
      ${tag(stack.micro || stack.unplayable || t('seeRules'), 'inspector-micro')}`}
  </button>`;
}

function grid(model, t) {
  if (model.empty) return `<div class="inspector-empty"><p>${esc(model.empty.text)}</p>
    ${model.empty.filtered ? button('clear', esc(t('clearFilters')), { className: 'inspector-emphasis' }) : ''}</div>`;
  return `<div class="inspector-grid">${model.stacks.map(stack => tile(stack, t, model.query.zone === 'items')).join('')}</div>`;
}

function detail(stack, t, tangible) {
  const card = stack.category === 'card';
  const sections = timings(stack);
  const cost = card ? stack.unplayable ?? t('energyAmount', stack.cost) : stack.costLabel;
  return `<article class="inspector-detail"${cardAttributes(stack, 'detail', tangible)}>
    <div class="inspector-detail-art">${art(stack)}</div>
    <h3 class="card-title" data-inspector-heading tabindex="-1">${printedName(stack)}</h3>
    <p class="inspector-detail-count">${esc(t(tangible ? 'inspectorItemCount' : 'inspectorCopies', stack.count))}</p>
    <div class="inspector-pills">${[
      card && tag(stack.rarityLabel ?? t('noRarity'), 'rarity-pill'), tag(stack.typeLabel, 'type-pill'),
      !card && (stack.scopeLabel ? tag(stack.scopeLabel, 'scope-pill') : cost && tag(cost, 'auto-badge')),
      tag(stack.origin?.full ?? t('noOrigin'), 'origin-pill'),
    ].filter(Boolean).join('')}</div>
    ${card ? `<dl class="inspector-facts"><div><dt>${esc(t('inspectorCost'))}</dt><dd>${esc(cost)}</dd></div>
      <div><dt>${esc(t('upgradeState'))}</dt><dd>${esc(t(stack.upgraded ? 'upgraded' : 'notUpgraded'))}</dd></div></dl>
      <section><h4>${esc(t('inspectorRules'))}</h4><p>${esc(stack.rules)}</p></section>
      ${stack.keywordDetails.length ? `<section><h4>${esc(t('inspectorKeywords'))}</h4><dl class="inspector-keywords">${
        stack.keywordDetails.map(({ name, text }) => `<dt>${esc(name)}</dt><dd>${esc(text)}</dd>`).join('')}</dl></section>` : ''}` :
    `${stack.scopeLabel && cost ? `<p>${tag(cost, 'auto-badge')}</p>` : ''}${sections.length ? sections.map(({ label, effects }) =>
      `<section class="inspector-hook"><h4>${esc(label)}</h4><ul>${effects.map(effect => `<li>${esc(effect)}</li>`).join('')}</ul></section>`).join('') : stack.description ? `<p class="inspector-item-description">${esc(stack.description)}</p>` : ''}`}
  </article>`;
}

function filters(model, t) {
  const { query, options, deckCards } = model;
  const select = id => `<label class="inspector-field">${esc(t(id))}<select data-inspector-field="${id}">${
    options[id].map(({ id: value, name }) => `<option value="${value}"${value === query[id] ? ' selected' : ''}>${esc(name)}</option>`).join('')}
    </select></label>`;
  return `<section class="inspector-panel"><h3 data-inspector-heading tabindex="-1">${esc(t('filters'))}</h3>
    ${select('origin')}${deckCards ? `${select('rarity')}<label class="inspector-field inspector-check">
    <input type="checkbox" data-inspector-field="upgraded"${query.upgraded ? ' checked' : ''}>${esc(t('upgradedOnly'))}</label>` : ''}
    ${button('clear', esc(t('clearFilters')))}</section>`;
}

function sortPanel(model, t) {
  return `<section class="inspector-panel"><h3 data-inspector-heading tabindex="-1">${esc(t('sort'))}</h3>
    ${model.options.sort.map(({ id, name }) => button('sort-by', esc(name), { value: id, pressed: model.query.sort === id })).join('')}</section>`;
}

export function inspectorMarkup(model, locale, panel = 'grid', stackKey) {
  const t = translator(locale);
  const { query } = model;
  const tangible = query.zone === 'items';
  const sortName = model.options.sort.find(({ id }) => id === query.sort).name;
  const stack = panel === 'detail' && model.stacks.find(stack => stack.stackKey === stackKey);
  return `<div class="inspector-shell">
    <header class="inspector-header"><h2 id="inspector-title">${esc(t(tangible ? 'items' : 'inspectorTitle'))}</h2>
      <div class="inspector-actions">${localeToggle(locale)}<form method="dialog"><button data-testid="close-drawer"
        aria-label="${esc(t('closeInspection'))}">${esc(t('close'))}</button></form></div></header>
    <div class="inspector-zones" role="group" aria-label="${esc(t('inspectorZone'))}">${model.zones.map(({ id, name }) =>
      button('zone', esc(name), { value: id, pressed: query.zone === id })).join('')}</div>
    <div class="inspector-chips" role="group" aria-label="${esc(t('inspectorCategory'))}">${model.chips.map(({ id, name, count }) =>
      button('primary', `${esc(name)} <b>${count}</b>`, { value: id, pressed: query.primary === id })).join('')}</div>
    <div class="inspector-summary"><span>${esc(t(tangible ? 'inspectorItemResults' : 'inspectorResults', model.count, model.total))}</span>
      ${model.orderHidden ? tag(t('orderHidden'), 'order-hidden') : ''}
      ${model.filters.length ? `<span class="inspector-active">${model.filters.map(text => tag(text)).join('')}</span>` : ''}</div>
    <div class="inspector-body" data-panel="${panel}">${stack ? detail(stack, t, tangible) : panel === 'filters' ? filters(model, t) :
      panel === 'sort' ? sortPanel(model, t) : grid(model, t)}</div>
    <footer class="inspector-footer">${panel === 'grid' ? `${button('filters', `${esc(t('filters'))}${model.filters.length ?
      ` <b>${model.filters.length}</b>` : ''}`)}${button('sort', `${esc(t('sort'))} <span>${esc(sortName)}</span>`)}` :
      button('back', esc(t(panel === 'detail' ? 'back' : 'done')), { className: 'inspector-emphasis' })}</footer>
  </div>`;
}

export function mountInspector(dialog, getViewModel, restoreOpener) {
  let model, opener, stackKey, gridScroll, returnFocus;
  let panel = 'grid';
  const body = () => dialog.querySelector('.inspector-body');
  const chips = () => dialog.querySelector('.inspector-chips');
  const focus = selector => dialog.querySelector(selector)?.focus({ preventScroll: true });
  const focusAction = (action, value = '') => focus(`[data-inspector-action="${action}"][data-value="${value}"]`);
  const focusTile = key => [...dialog.querySelectorAll('[data-inspector-stack]')]
    .find(tile => tile.dataset.inspectorStack === key)?.focus({ preventScroll: true });
  const clear = { origin: 'any', rarity: 'any', upgraded: false };

  function render(query, { scroll = 0, chipScroll = chips()?.scrollLeft ?? 0 } = {}) {
    const { inspectorZones, locale } = getViewModel();
    model = queryInspector(inspectorZones, query, locale);
    dialog.innerHTML = inspectorMarkup(model, locale, panel, stackKey);
    body().scrollTop = scroll;
    chips().scrollLeft = chipScroll;
  }

  function back() {
    panel = 'grid';
    render(model.query, { scroll: gridScroll });
    if (stackKey) focusTile(stackKey);
    else focusAction(returnFocus);
    stackKey = null;
  }

  function enterPanel(next, key = null) {
    gridScroll = body().scrollTop;
    returnFocus = next;
    panel = next;
    stackKey = key;
    render(model.query);
    focus('[data-inspector-heading]');
  }

  dialog.addEventListener('click', event => {
    const tile = event.target.closest('[data-inspector-stack]');
    if (tile) return enterPanel('detail', tile.dataset.inspectorStack);
    const control = event.target.closest('[data-inspector-action]');
    if (!control) return;
    const { inspectorAction: action, value } = control.dataset;
    switch (action) {
      case 'zone':
        if (value === model.query.zone) break;
        panel = 'grid';
        stackKey = null;
        render({ zone: value }, { chipScroll: 0 });
        focusAction(action, value);
        break;
      case 'primary':
        if (value === model.query.primary) break;
        if (panel !== 'grid') gridScroll = 0;
        if (panel === 'detail') { panel = 'grid'; stackKey = null; }
        render({ ...model.query, primary: value });
        focusAction(action, value);
        break;
      case 'back': back(); break;
      case 'filters': case 'sort': enterPanel(action); break;
      case 'sort-by':
        render({ ...model.query, sort: value }, { scroll: body().scrollTop });
        focusAction(action, value);
        break;
      case 'clear':
        render({ ...model.query, ...clear }, { scroll: panel === 'filters' ? body().scrollTop : 0 });
        if (panel === 'filters') focusAction('clear');
        else focusAction('filters');
        break;
    }
  });
  dialog.addEventListener('change', event => {
    const { inspectorField: field } = event.target.dataset;
    if (!field) return;
    const value = field === 'upgraded' ? event.target.checked : event.target.value;
    render({ ...model.query, [field]: value }, { scroll: body().scrollTop });
    focus(`[data-inspector-field="${field}"]`);
  });
  dialog.addEventListener('keydown', event => {
    // Chromium can issue a non-cancelable close request if Esc is pressed
    // repeatedly without fresh user activation. Handle inline navigation first.
    if (event.key !== 'Escape' || event.defaultPrevented || (panel === 'grid' && !event.repeat)) return;
    event.preventDefault();
    if (!event.repeat) back();
  });
  dialog.addEventListener('cancel', event => {
    if (panel === 'grid' || !event.cancelable) return;
    event.preventDefault();
    back();
  });
  dialog.addEventListener('close', () => restoreOpener(opener));

  return {
    open(control) {
      const entry = inspectorEntry(getViewModel().inspectorZones, control);
      if (!entry) return;
      opener = control;
      panel = 'grid';
      stackKey = null;
      render(entry, { chipScroll: 0 });
      dialog.showModal();
      focus('[data-testid="close-drawer"]');
    },
    refreshLocale() {
      render(model.query, { scroll: body().scrollTop });
      focus('[data-control="locale"]');
    },
  };
}
