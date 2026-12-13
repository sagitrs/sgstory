import { translator } from '../i18n.js';
import { inspectorEntry, queryInspector } from '../viewmodel.js';
import { art, cardAttributes, esc, printedName, rarityGem, tag } from './primitives.js';
import { localeToggle } from './screens.js';

const button = (action, content, { value = '', pressed, className = '' } = {}) =>
  `<button type="button" class="${className}" data-inspector-action="${action}" data-value="${esc(value)}"${
    pressed === undefined ? '' : ` aria-pressed="${pressed}"`}>${content}</button>`;
const timings = stack => [stack.pickup, ...(stack.hooks ?? [])].filter(Boolean);

function tile(stack, t, tangible, story, locale) {
  const passive = stack.category !== 'card';
  const sections = timings(stack);
  const cargo = tangible && stack.category === 'cargo';
  const count = stack.count > 1 ? `<span class="inspector-count">×${stack.count}</span>` : '';
  const cost = cargo ? tag(stack.typeLabel, 'type-pill') : passive ? (stack.costLabel ? `<span class="auto-badge">${esc(stack.costLabel)}</span>` :
    stack.scopeLabel && tag(stack.scopeLabel, 'scope-pill')) :
    `<span class="cost"${stack.unplayable ? ' data-unplayable' : ''}>${stack.cost ?? '×'}</span>`;
  const label = [stack.name, stack.rarityType ?? stack.typeLabel, t(tangible ? 'inspectorItemCount' : 'inspectorCopies', stack.count)];
  const attrs = story ? ` data-stack-key="${esc(stack.stackKey)}"${stack.disabled ? ' disabled' : ''}` : '';
  if (story && !passive) label.push(...[stack.unplayable, stack.rules, stack.disabledReason].filter(Boolean));
  const open = `<button type="button" class="card inspector-tile" data-inspector-stack="${esc(stack.stackKey)}"${cardAttributes(stack, 'inspector', tangible)}${attrs}
    aria-label="${esc(label.join(' · '))}">`;
  const face = !passive && story?.renderFace?.(stack, { locale, surface: 'inspector' });
  if (typeof face === 'string') return `${open}${count}${face}</button>`;
  return `${open}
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

function grid(model, t, story, locale) {
  if (model.empty) return `<div class="inspector-empty"><p>${esc(model.empty.text)}</p>
    ${model.empty.filtered ? button('clear', esc(t('clearFilters')), { className: 'inspector-emphasis' }) : ''}</div>`;
  return `<div class="inspector-grid">${model.stacks.map(stack => tile(stack, t, model.query.zone === 'items', story, locale)).join('')}</div>`;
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

const storyZones = {
  run: ['Deck', '牌组'], drawPile: ['Draw', '抽牌'], discardPile: ['Discard', '弃牌'],
  items: ['Relics', '遗物'], exhaustPile: ['Exhaust', '消耗'],
};

function zoneTabs(model, locale) {
  const zh = locale === 'zh';
  return Object.entries(storyZones).map(([id, names]) => {
    const zone = model.zones.find(zone => zone.id === id);
    const available = zone && zone.available !== false;
    const reason = zone?.disabledReason ?? (zh ? '仅战斗中' : 'Combat only');
    const note = available ? '' : `<br><small style="font-size: 12px">${esc(reason)}</small>`;
    return `<button type="button" data-inspector-action="zone" data-value="${id}" aria-pressed="${model.query.zone === id}"${available ? '' : ' disabled'}
      style="flex:1 1 0;min-width:0;padding-inline:1px;white-space:normal;overflow-wrap:anywhere">${names[zh ? 1 : 0]}${note}</button>`;
  }).join('');
}

export function inspectorMarkup(model, locale, panel = 'grid', stackKey, story = null) {
  const t = translator(locale);
  const { query } = model;
  const tangible = query.zone === 'items';
  const sortName = model.options.sort.find(({ id }) => id === query.sort).name;
  const stack = panel === 'detail' && model.stacks.find(stack => stack.stackKey === stackKey);
  return `<div class="inspector-shell">
    <header class="inspector-header"><h2 id="inspector-title">${esc(t(tangible ? 'items' : 'inspectorTitle'))}</h2>
      <div class="inspector-actions">${localeToggle(locale)}<form method="dialog"><button data-testid="close-drawer"
        aria-label="${esc(t('closeInspection'))}">${esc(t('close'))}</button></form></div></header>
    <div class="inspector-zones" role="group" aria-label="${esc(t('inspectorZone'))}">${story ? zoneTabs(model, locale) : model.zones.map(({ id, name }) =>
      button('zone', esc(name), { value: id, pressed: query.zone === id })).join('')}</div>
    <div class="inspector-chips" role="group" aria-label="${esc(t('inspectorCategory'))}">${model.chips.map(({ id, name, count }) => {
      const all = story && tangible && id === 'items';
      const title = all ? (locale === 'zh' ? '全部' : 'All') : name;
      return button('primary', `${esc(title)} <b>${count}</b>`, { value: all ? 'all' : id, pressed: query.primary === id });
    }).join('')}</div>
    <div class="inspector-summary"><span>${esc(t(tangible ? 'inspectorItemResults' : 'inspectorResults', model.count, model.total))}</span>
      ${model.orderHidden ? tag(t('orderHidden'), 'order-hidden') : ''}
      ${model.filters.length ? `<span class="inspector-active">${model.filters.map(text => tag(text)).join('')}</span>` : ''}</div>
    <div class="inspector-body" data-panel="${panel}">${stack ? detail(stack, t, tangible) : panel === 'filters' ? filters(model, t) :
      panel === 'sort' ? sortPanel(model, t) : grid(model, t, story, locale)}</div>
    <footer class="inspector-footer">${panel === 'grid' ? `${button('filters', `${esc(t('filters'))}${model.filters.length ?
      ` <b>${model.filters.length}</b>` : ''}`)}${button('sort', `${esc(t('sort'))} <span>${esc(sortName)}</span>`)}` :
      button('back', esc(t(panel === 'detail' ? 'back' : 'done')), { className: 'inspector-emphasis' })}</footer>
  </div>`;
}

// A rebuilt grid owns its own decode callbacks. Ignore retired grids and
// leave the user's newer scroll position alone if decoding finishes late.
function restoreGrid(grid, scroll) {
  for (const art of grid.querySelectorAll('.inspector-tile .art')) {
    const height = art.closest('[data-card-category="relic"]') ? '62px' : '105px';
    art.style.flex = `0 0 ${height}`;
    art.style.height = height;
  }
  const clamp = () => Math.max(0, Math.min(scroll, grid.scrollHeight - grid.clientHeight));
  grid.scrollTop = clamp();
  if (!scroll) return;
  const initial = grid.scrollTop;
  const bounds = grid.getBoundingClientRect();
  const visible = [...grid.querySelectorAll('img')].filter(image => {
    const rect = image.getBoundingClientRect();
    return image.decode && rect.bottom > bounds.top && rect.top < bounds.bottom;
  });
  if (visible.length) Promise.allSettled(visible.map(image => image.decode())).then(() => {
    if (grid.isConnected && Math.abs(grid.scrollTop - initial) <= 1) grid.scrollTop = clamp();
  });
}

export function mountInspector(dialog, getViewModel, restoreOpener, options = {}) {
  const saved = new Map();
  let story, revision, trigger;
  const storyFor = vm => vm.story ?? options.story;
  const zonesFor = vm => story ? vm.inspectorZones.filter(zone =>
    zone.available !== false && (!vm.phase || vm.phase === 'combat' || ['run', 'items'].includes(zone.id))) : vm.inspectorZones;
  let model, opener, stackKey, gridScroll, returnFocus;
  let panel = 'grid';
  const body = () => dialog.querySelector('.inspector-body');
  const chips = () => dialog.querySelector('.inspector-chips');
  const focus = selector => dialog.querySelector(selector)?.focus({ preventScroll: true });
  const focusAction = (action, value = '') => focus(`[data-inspector-action="${action}"][data-value="${value}"]`);
  const focusTile = key => [...dialog.querySelectorAll('[data-inspector-stack]')]
    .find(tile => tile.dataset.inspectorStack === key)?.focus({ preventScroll: true });
  const clear = { origin: 'any', rarity: 'any', upgraded: false };

  function saveGrid(focusKey) {
    if (!story || panel !== 'grid') return;
    saved.set(model.query.zone, { query: model.query, scrollTop: body().scrollTop,
      chipLeft: chips().scrollLeft, focusKey: focusKey ?? dialog.ownerDocument.activeElement?.dataset?.inspectorStack });
  }

  function render(query, { scroll = 0, chipScroll = chips()?.scrollLeft ?? 0, opening = false } = {}) {
    const vm = getViewModel();
    story = storyFor(vm);
    const available = zonesFor(vm);
    model = queryInspector(available, query, vm.locale);
    // The filter and sort panels edit the query while the grid is unmounted.
    if (story && panel !== 'grid') saved.get(query.zone).query = model.query;
    if (story && panel === 'detail' && !model.stacks.some(stack => stack.stackKey === stackKey)) {
      panel = 'grid';
      stackKey = null;
      scroll = saved.get(model.query.zone)?.scrollTop ?? 0;
    }
    // Keep disabled reasons in the tab strip without making those zones selectable.
    const display = story ? { ...model, zones: vm.inspectorZones.map(zone => ({
      id: zone.id, available: available.includes(zone), disabledReason: zone.disabledReason,
    })) } : model;
    dialog.innerHTML = inspectorMarkup(display, vm.locale, panel, stackKey, story);
    // A closed dialog has no layout metrics.
    if (opening && story) dialog.showModal();
    if (story && panel === 'grid') restoreGrid(body(), scroll);
    else body().scrollTop = scroll;
    chips().scrollLeft = chipScroll;
    if (opening && !story) dialog.showModal();
  }

  function visit(entry, opening = false) {
    const state = story && saved.get(entry.zone);
    const query = story && entry.zone === 'items' ? { ...entry, primary: 'relics' } : entry;
    panel = 'grid';
    stackKey = null;
    render(state?.query ?? query, { scroll: state?.scrollTop, chipScroll: state?.chipLeft ?? 0, opening });
  }

  // Never interpret a control from a previous campaign, revision or leg.
  function retired() {
    if (!story) return false;
    const vm = getViewModel();
    const current = storyFor(vm);
    if (current && current.key === revision) {
      if (zonesFor(vm).some(zone => zone.id === model.query.zone)) return false;
      visit({ zone: 'run' });
      focusAction('zone', 'run');
      return true;
    }
    saved.clear();
    story = current;
    revision = story?.key;
    if (!story || !vm.inspectorZones?.length) dialog.close();
    else {
      visit(inspectorEntry(zonesFor(vm), opener) ?? { zone: 'run' });
      focus('[data-testid="close-drawer"]');
    }
    return true;
  }

  function back() {
    panel = 'grid';
    const state = story && saved.get(model.query.zone);
    render(model.query, { scroll: state?.scrollTop ?? gridScroll, chipScroll: state?.chipLeft });
    if (stackKey) focusTile(state?.focusKey ?? stackKey);
    else focusAction(returnFocus);
    stackKey = null;
  }

  function enterPanel(next, key = null) {
    saveGrid(key);
    gridScroll = body().scrollTop;
    returnFocus = next;
    panel = next;
    stackKey = key;
    render(model.query);
    focus('[data-inspector-heading]');
  }

  dialog.addEventListener('click', event => {
    if (retired()) return;
    const tile = event.target.closest('[data-inspector-stack]');
    if (story && tile?.disabled) return;
    if (tile) return enterPanel('detail', tile.dataset.inspectorStack);
    const control = event.target.closest('[data-inspector-action]');
    if (!control) {
      if (story && event.target.closest('[data-testid="close-drawer"]')) saveGrid();
      return;
    }
    if (story && control.disabled) return;
    const { inspectorAction: action, value } = control.dataset;
    switch (action) {
      case 'zone':
        if (value === model.query.zone) break;
        if (story && !model.zones.some(zone => zone.id === value)) break;
        saveGrid();
        visit({ zone: value });
        focusAction(action, value);
        break;
      case 'primary': {
        const primary = story && model.query.zone === 'items' && value === 'all' ? 'items' : value;
        if (primary === model.query.primary) break;
        saveGrid();
        if (panel !== 'grid') {
          gridScroll = 0;
          if (story) saved.get(model.query.zone).scrollTop = 0;
        }
        if (panel === 'detail') { panel = 'grid'; stackKey = null; }
        render({ ...model.query, primary });
        focusAction(action, value);
        break;
      }
      case 'back': back(); break;
      case 'filters': case 'sort': enterPanel(action); break;
      case 'sort-by':
        render({ ...model.query, sort: value }, { scroll: body().scrollTop });
        focusAction(action, value);
        break;
      case 'clear':
        saveGrid();
        render({ ...model.query, ...clear }, { scroll: panel === 'filters' ? body().scrollTop : 0 });
        if (panel === 'filters') focusAction('clear');
        else focusAction('filters');
        break;
    }
  });
  dialog.addEventListener('change', event => {
    const { inspectorField: field } = event.target.dataset;
    if (!field || retired()) return;
    const value = field === 'upgraded' ? event.target.checked : event.target.value;
    render({ ...model.query, [field]: value }, { scroll: body().scrollTop });
    focus(`[data-inspector-field="${field}"]`);
  });
  dialog.addEventListener('keydown', event => {
    // Chromium can issue a non-cancelable close request if Esc is pressed
    // repeatedly without fresh user activation. Handle inline navigation first.
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (panel === 'grid' && !event.repeat && !story) return;
    event.preventDefault();
    if (event.repeat || retired()) return;
    if (panel !== 'grid') back();
    else { saveGrid(); dialog.close(); }
  });
  dialog.addEventListener('cancel', event => {
    if (!event.cancelable) return;
    if (panel === 'grid') return saveGrid();
    event.preventDefault();
    if (!retired()) back();
  });
  dialog.addEventListener('close', () => {
    if (!story) return restoreOpener(opener);
    if (dialog.open) return;
    const doc = dialog.ownerDocument;
    const control = id => doc.querySelector(`[data-control="${id}"]:not(:disabled)`);
    const replacement = trigger?.isConnected && !trigger.disabled ? trigger :
      control(opener) ?? (opener === 'items' ? null : control('deck'));
    const target = replacement ?? doc.querySelector(':is(h1, h2, [role="heading"]):not(dialog *)');
    if (!target) return restoreOpener(opener);
    if (!replacement && !target.hasAttribute('tabindex')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  });

  return {
    open(control) {
      const vm = getViewModel();
      story = storyFor(vm);
      if (!story || revision !== story.key) saved.clear();
      revision = story?.key;
      const entry = inspectorEntry(zonesFor(vm), control);
      if (!entry) return;
      opener = control;
      if (story) {
        const doc = dialog.ownerDocument;
        trigger = doc.activeElement?.dataset.control === control ? doc.activeElement :
          doc.querySelector(`[data-control="${control}"]`);
      }
      visit(entry, true);
      focus('[data-testid="close-drawer"]');
    },
    refreshLocale() {
      if (retired()) return;
      saveGrid();
      render(model.query, { scroll: body().scrollTop });
      focus('[data-control="locale"]');
    },
  };
}
