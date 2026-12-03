import { createRun, dispatchWithOutcome } from '../engine/run.js';
import { arrivesAt, commitFeedback, emptyFeedback, pendingReveal } from './feedback.js';
import { outcomePresenter } from './outcome-view.js';
import { recentResults, revealBody } from './components/outcome.js';
import { bindInteraction, dropStates, idleGesture } from './interaction.js';
import { mountTargetingArrow } from './overlay-arrow.js';
import { buildViewModel, describeConnectionPreview } from './viewmodel.js';
import { loadLocale, otherLocale, saveLocale, translateReason, translator } from './i18n.js';
import { loadRun, saveRun } from './storage.js';
import { art, esc } from './components/primitives.js';
import { actorDetail, relicDetail, selectedCardDetail } from './components/details.js';
import { mountInspector } from './components/inspector.js';
import { historyList, hud, localeToggle, mapGraph, seedForm, stage, tray } from './components/screens.js';

const root = document.querySelector('#game');
let storage;
try { storage = window.localStorage; } catch { /* Play remains available without storage. */ }
let { state, history, feedback: results = emptyFeedback() } = loadRun(storage);
let slotGroup;
let slotTimer;
let outcomeSlot;
let locale = loadLocale(storage, navigator);
let t = translator(locale);
let vm = buildViewModel(state, locale);
let drawerId;
let drawerSubject;
let seedDraft = String(vm.seed);
let pagedHand = false;
let storageFailed = false;
let dispatchError = null;
let page = 0;
let feedback = {};
let gesture = idleGesture();
let paintKey;
let targetViews;
let cardTiles;
let toolbar;
let hudDock;
let trayView;
const previews = new Map();
const center = rect => ({ x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 });
const context = () => ({ cards: vm.cards, directNodes: vm.phase === 'map' ? vm.targets.map(target => target.id) : [] });
const visible = document.createElement('div');
visible.className = 'bands';
const dialog = document.createElement('dialog');
dialog.className = 'drawer';
dialog.setAttribute('aria-labelledby', 'drawer-title');
const notice = document.createElement('p');
notice.className = 'notice';
notice.setAttribute('role', 'alert');
const status = document.createElement('p');
status.className = 'outcome-status';
status.setAttribute('role', 'status');
status.setAttribute('aria-live', 'polite');
status.setAttribute('aria-atomic', 'true');
const outcomeDialog = document.createElement('dialog');
outcomeDialog.className = 'outcome-sheet';
outcomeDialog.setAttribute('aria-labelledby', 'outcome-title');
outcomeDialog.setAttribute('aria-describedby', 'outcome-announcement');
const inspectorDialog = document.createElement('dialog');
inspectorDialog.className = 'inspector';
inspectorDialog.setAttribute('aria-labelledby', 'inspector-title');
const restoreOpener = id => [...visible.querySelectorAll('[data-control]')]
  .find(control => control.dataset.control === id)?.focus({ preventScroll: true });
const inspector = mountInspector(inspectorDialog, () => vm, restoreOpener);
root.replaceChildren(visible, notice, status, dialog, inspectorDialog, outcomeDialog);
const arrow = mountTargetingArrow(root);

function imageStatus(image, loaded) {
  image.closest('.art')?.setAttribute('data-has-art', String(loaded));
  image.hidden = !loaded;
}
root.addEventListener('error', event => {
  if (event.target.tagName === 'IMG') imageStatus(event.target, false);
}, true);

function updateDocumentLocale() {
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  document.title = t('documentTitle');
  document.querySelector('meta[name="description"]').content = t('documentDescription');
}

function currentResult() {
  const group = results.recent.at(-1);
  if (!group || !arrivesAt(group, state)) return {};
  const view = outcomePresenter(state, locale);
  switch (vm.phase) {
    case 'defeat': return { defeat: view.defeat(group) };
    case 'reward': return { combat: view.compactCombat(group) };
    case 'blessing': return group.facts.some(fact => fact.operation === 'floor-recovery') ?
      { arrival: group.facts.map(fact => view.factText(fact, group)) } : {};
    default: return {};
  }
}

function paintOutcomeSlot() {
  const summary = slotGroup && outcomePresenter(state, locale).slotSummary(slotGroup);
  outcomeSlot.textContent = summary?.text ?? '';
  outcomeSlot.dataset.tone = summary?.tone ?? 'normal';
  outcomeSlot.hidden = !summary?.text || !!dispatchError || storageFailed;
}

function showSummary(group, { inStage = false } = {}) {
  const summary = group && outcomePresenter(state, locale).summary(group);
  clearTimeout(slotTimer);
  slotGroup = summary?.text && !inStage ? group : null;
  paintOutcomeSlot();
  if (!summary?.text) return;
  // Mutate this one persistent region once per commit, even for identical
  // messages on successive turns. Repainting the visual slot never writes here.
  status.lang = document.documentElement.lang;
  status.replaceChildren(document.createTextNode(summary.text));
  if (slotGroup) slotTimer = setTimeout(() => {
    slotGroup = null;
    paintOutcomeSlot();
  }, 5000);
}

function render() {
  visible.dataset.band = vm.band;
  visible.dataset.phase = vm.phase;
  root.dataset.phase = vm.phase;
  for (const [css, color] of Object.entries({ bg: vm.theme.background, surface: vm.theme.surface,
    accent: vm.theme.accent, text: vm.theme.text })) root.style.setProperty(`--${css}`, color);
  document.querySelector('meta[name="theme-color"]').content = vm.theme.background;
  visible.innerHTML = `${hud(vm)}<main class="stage" data-testid="stage">
    ${art(vm.theme, 'backdrop')}<div class="stage-content">${stage(vm, feedback, currentResult())}</div></main>
    <section class="tray" aria-label="${esc(t('cardTray'))}" data-testid="tray">${tray(vm, page, pagedHand)}</section>`;
  trayView = visible.querySelector('.tray');
  const needsPages = needsHandPages();
  if (pagedHand !== needsPages) {
    pagedHand = needsPages;
    page = 0;
    trayView.innerHTML = tray(vm, page, pagedHand);
  }
  outcomeSlot = document.createElement('div');
  outcomeSlot.className = 'outcome-slot';
  outcomeSlot.setAttribute('aria-hidden', 'true');
  trayView.append(outcomeSlot);
  paintOutcomeSlot();
  targetViews = [...visible.querySelectorAll('[data-target-id]')].map(button => ({
    button, id: button.dataset.targetId, badge: button.querySelector('[data-preview]'), ghost: button.querySelector('[data-hp-ghost]'),
  }));
  cardTiles = new Map([...visible.querySelectorAll('[data-card-id]')].map(tile => [tile.dataset.cardId, tile]));
  toolbar = visible.querySelector('.tray-toolbar');
  hudDock = visible.querySelector('[data-forecast-dock="hud"]');
  paintKey = undefined;
  previews.clear();
  paint(gesture);
}

// 44px toolbar, 4px separation, two 6px gutters and the tray's 20px foot.
const needsHandPages = () => vm.band === 'combat' && vm.cards.length >= 9 && trayView.getBoundingClientRect().height < 380;

function forecastFor(card, targetId) {
  if (!card?.playable || targetId == null) return null;
  const key = `${card.id}:${card.targetMode === 'all-enemies' ? '*' : targetId}`;
  if (!previews.has(key)) previews.set(key, describeConnectionPreview(state, card.id, targetId, locale));
  return previews.get(key);
}

function dockForecast(preview, thumb) {
  const trayDock = toolbar.querySelector('.forecast-dock');
  const bounds = toolbar.getBoundingClientRect();
  const overToolbar = thumb && thumb.bottom > bounds.top && thumb.top < bounds.bottom &&
    thumb.right > bounds.left && thumb.left < bounds.right;
  const dock = preview && (overToolbar ? hudDock : trayDock);
  for (const slot of [trayDock, hudDock]) {
    slot.hidden = slot !== dock;
    if (slot === dock) {
      const text = preview.compactText || preview.lineText;
      if (slot.textContent !== text) slot.textContent = text;
      slot.dataset.tone = preview.tone;
    }
  }
}

function paint(next) {
  gesture = next;
  const dragging = next.mode === 'dragging';
  const id = dragging ? next.cardId : next.selectedId;
  const card = vm.cards.find(item => item.id === id);
  const allEnemies = card?.targetMode === 'all-enemies';
  const unambiguous = card?.legalTargets.length === 1 || allEnemies;
  const targetId = dragging ? next.activeId : unambiguous ? card.legalTargets[0] : null;
  const forecast = forecastFor(card, targetId);

  // The pointer moves much more often than the play being previewed changes.
  const key = `${dragging ? 'drag' : 'tap'}:${id ?? ''}:${targetId ?? ''}`;
  if (key !== paintKey) {
    paintKey = key;
    const highlights = dropStates(next, context());
    for (const { button, id: actorId, badge, ghost } of targetViews) {
      button.dataset.dropState = highlights[actorId] ?? 'idle';
      if (!ghost) continue;
      const delta = forecast?.targetDeltas[actorId];
      badge.hidden = !delta?.badgeText;
      button.toggleAttribute('data-forecast', !badge.hidden);
      if (!badge.hidden) {
        const parts = delta.badgeText.split(' · ');
        badge.textContent = actorId === 'player' && delta.lethal ? parts.slice(0, 2).join(' ') : parts[0];
        badge.title = delta.badgeText;
        badge.dataset.tone = delta.tone;
      }
      ghost.hidden = !delta || delta.hpAfter >= delta.hpBefore;
      if (!ghost.hidden) {
        const maxHp = Number(ghost.dataset.maxHp);
        ghost.style.setProperty('--hp-after', `${delta.hpAfter / maxHp * 100}%`);
        ghost.style.setProperty('--hp-loss', `${(delta.hpBefore - delta.hpAfter) / maxHp * 100}%`);
        ghost.dataset.tone = delta.tone;
      }
    }
    for (const [tileId, tile] of cardTiles) {
      const selected = id === tileId;
      const armed = selected && dragging && next.armed;
      tile.dataset.cardState = selected ? (dragging ? (armed ? 'armed' : 'dragging') : 'selected') : 'idle';
      if (armed) tile.dataset.armed = 'true';
      else delete tile.dataset.armed;
      tile.setAttribute('aria-pressed', String(selected));
    }
    const summary = toolbar.querySelector('.toolbar-summary');
    toolbar.querySelector('.toolbar-idle').hidden = !!card;
    toolbar.querySelector('.armed-prompt').hidden = !next.armed;
    toolbar.querySelector('[data-control="details"]').hidden = !card || dragging;
    summary.hidden = !card || dragging;
    if (card && !dragging) {
      summary.innerHTML = `<span>${esc(card.disabledReason || card.rules)}</span>${
        forecast?.lineText ? `<span class="forecast-text" data-tone="${esc(forecast.tone)}">${esc(forecast.compactText || forecast.lineText)}</span>` : ''}`;
    }
  }
  const origin = cardTiles.get(id);
  const active = dragging ? targetViews.find(target => target.id === next.activeId)?.button : null;
  if (!dragging || !origin) {
    arrow.hide();
    dockForecast(null);
    return;
  }
  const { x, y } = next.point;
  const thumb = { left: x - 26, right: x + 26, top: y - 26, bottom: y + 26 };
  const labels = [...visible.querySelectorAll(
    '.actor :is(.intent, .actor-name, .vitals, .hp-bar, .hp-ghost, .preview, .chip), .armed-prompt',
  )].filter(node => !node.hidden);
  const rects = labels.map(node => node.getBoundingClientRect());
  const ink = labels.map((node, index) => {
    if (!node.matches('.preview')) return rects[index];
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getBoundingClientRect();
  });
  const placed = arrow.show(center(origin.getBoundingClientRect()), active ? center(active.getBoundingClientRect()) : next.point,
    active ? forecast : null, visible.querySelector('.stage').getBoundingClientRect(), [thumb, ...rects], ink);
  dockForecast(placed ? null : forecast, thumb);
}

function renderNotice() {
  notice.textContent = dispatchError ? translateReason(locale, dispatchError) : storageFailed ? t('saveUnavailable') : '';
  if (outcomeSlot) paintOutcomeSlot();
}

function persist() {
  storageFailed = !saveRun(storage, state, history, results);
  renderNotice();
}

function focusHeading() {
  const heading = visible.querySelector('h1');
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

function update(next, outcome) {
  const focused = document.activeElement?.dataset;
  const oldActors = [...(vm.enemies ?? []), ...(vm.player ? [vm.player] : [])];
  const previous = vm.phase;
  const mode = vm.mode;
  interaction.clear();
  state = next;
  dispatchError = null;
  results = outcome ? commitFeedback(results, outcome) : emptyFeedback();
  if (['base', 'reward', 'defeat', 'victory'].includes(next.phase) || pendingReveal(results)) {
    clearTimeout(slotTimer);
    slotGroup = null;
  }
  vm = buildViewModel(next, locale);
  if (previous !== vm.phase || mode !== vm.mode) page = 0;
  feedback = {};
  if (vm.phase === 'combat' && previous === 'combat') {
    for (const actor of [...vm.enemies, vm.player]) {
      const old = oldActors.find(item => item.id === actor.id);
      if (old && actor.hp < old.hp) feedback[actor.id] = 'hit';
      else if (old && actor.block !== old.block) feedback[actor.id] = 'block';
    }
  }
  // Commit the destination snapshot and the unread reveal together before
  // replacing any destination controls. A write failure does not undo play.
  persist();
  render();
  if (pendingReveal(results)) {
    openOutcome();
    return;
  }
  if (outcome?.facts.length) showSummary(results.recent.at(-1), { inStage: ['defeat', 'reward'].includes(vm.phase) });
  if (focused) {
    const same = [...visible.querySelectorAll('[data-card-id], [data-target-id], [data-control]')].find(node =>
      (focused.cardId && node.dataset.cardId === focused.cardId) ||
      (focused.targetId && node.dataset.targetId === focused.targetId) ||
      (focused.control && node.dataset.control === focused.control));
    if (same) same.focus({ preventScroll: true });
    else focusHeading();
  }
}

function execute(action) {
  if (pendingReveal(results)) return;
  let next, outcome;
  try { ({ state: next, outcome } = dispatchWithOutcome(state, action)); }
  catch (error) {
    dispatchError = error.message;
    renderNotice();
    return;
  }
  if (vm.receipt && next.phase === 'base') history = [next.lastReceipt, ...history].slice(0, 50);
  update(next, outcome);
}

function openOutcome() {
  const group = pendingReveal(results);
  if (!group) return;
  const view = outcomePresenter(state, locale);
  const scroll = outcomeDialog.querySelector('.outcome-body')?.scrollTop ?? 0;
  outcomeDialog.innerHTML = `<div class="outcome-shell">
    <header><div><h2 id="outcome-title">${esc(t('outcome'))}</h2>
    <p id="outcome-source">${esc(view.eventName(group))} · <strong>${esc(view.choiceName(group))}</strong></p>
    <p id="outcome-announcement" hidden>${esc(view.choiceName(group))} · ${esc(view.summary(group).text)}</p></div>
    ${localeToggle(locale, true)}</header>
    <div class="outcome-body" tabindex="0">${revealBody(group, view, locale)}</div>
    <footer>${storageFailed ? `<p class="outcome-save-warning">${esc(t('saveUnavailable'))}</p>` : ''}
    <button type="button" data-control="outcome-continue" autofocus>${esc(t('outcomeContinue'))}</button></footer>
    </div>`;
  if (!outcomeDialog.open) {
    interaction.clear();
    outcomeDialog.showModal();
    outcomeDialog.querySelector('[data-control="outcome-continue"]').focus({ preventScroll: true });
  } else outcomeDialog.querySelector('[data-control="locale"]').focus({ preventScroll: true });
  outcomeDialog.querySelector('.outcome-body').scrollTop = scroll;
}

function acknowledgeOutcome() {
  if (!outcomeDialog.open || !pendingReveal(results)) return;
  results = { ...results, pendingId: null };
  persist();
  outcomeDialog.close();
  focusHeading();
}
outcomeDialog.addEventListener('cancel', event => {
  event.preventDefault();
  acknowledgeOutcome();
});
outcomeDialog.addEventListener('keydown', event => {
  if (event.key !== 'Escape' && !(event.key === 'Enter' && event.target.dataset.control === 'outcome-continue')) return;
  event.preventDefault();
  if (!event.repeat) acknowledgeOutcome();
});

const interaction = bindInteraction(root, {
  getContext: context, onChange: paint, onAction: execute,
  onInspectActor: id => openDrawer('actor-detail', id),
  onReject: id => {
    const tile = cardTiles.get(id);
    if (!tile) return;
    // Restart the CSS animation on every rejected gesture.
    tile.removeAttribute('data-rejected');
    void tile.offsetWidth;
    tile.setAttribute('data-rejected', '');
  },
});
function refreshLayout() {
  interaction.cancelCapture();
  if (pagedHand !== needsHandPages()) {
    interaction.clear();
    render();
  }
}
window.addEventListener('resize', refreshLayout);
new ResizeObserver(refreshLayout).observe(root);
visible.addEventListener('scroll', event => {
  if (event.target.matches('.stage-content') && gesture.mode === 'dragging') paint(gesture);
}, true);

function sizeSetup() {
  if (drawerId !== 'run-setup' || !dialog.open) return;
  const viewport = window.visualViewport;
  dialog.style.setProperty('--visual-height', `${viewport?.height ?? window.innerHeight}px`);
  dialog.style.setProperty('--visual-top', `${viewport?.offsetTop ?? 0}px`);
}
window.visualViewport?.addEventListener('resize', sizeSetup);
window.visualViewport?.addEventListener('scroll', sizeSetup);

function openDrawer(id, subject) {
  let title, content;
  switch (id) {
    case 'map': [title, content] = [t('mapTitle', vm.floor), mapGraph(vm.map, false, locale)]; break;
    case 'recent-results': [title, content] = [t('recentResults'), recentResults(results.recent, outcomePresenter(state, locale))]; break;
    case 'history': [title, content] = [t('runHistory'), historyList(history, locale)]; break;
    case 'run-setup':
      if (!dialog.open) root.style.setProperty('--setup-height', `${root.getBoundingClientRect().height}px`);
      [title, content] = [t('runSetup'), seedForm(vm, seedDraft)];
      break;
    case 'details': {
      const card = vm.cards.find(card => card.id === subject);
      if (!card) return;
      const forecasts = card.targetMode === 'all-enemies' ? card.legalTargets.slice(0, 1) : card.legalTargets;
      [title, content] = [t('cardDetails'), selectedCardDetail(card, forecasts.map(target => ({
        ...forecastFor(card, target), name: forecasts.length > 1 ? vm.targets.find(item => item.id === target)?.name : null,
      })), locale)];
      break;
    }
    case 'actor-detail':
      [title, content] = [t('actorDetails'), actorDetail(vm.targets.find(actor => actor.id === subject), locale)];
      break;
    case 'reward-relic': [title, content] = [t('relic'), relicDetail(vm.reward.relic)]; break;
  }
  drawerId = id;
  drawerSubject = subject;
  dialog.dataset.sheet = id;
  // A modal makes the underlying HUD inert, so mirror its locale control here.
  dialog.innerHTML = `<header><h2 id="drawer-title">${esc(title)}</h2><div class="drawer-actions">${localeToggle(locale, true)}
    <form method="dialog"><button aria-label="${esc(t('closeInspection'))}" data-testid="close-drawer" autofocus>${esc(t('close'))}</button></form>
    </div></header><div class="drawer-content">${content}</div>`;
  if (!dialog.open) dialog.showModal();
  sizeSetup();
}

dialog.addEventListener('input', event => {
  if (event.target.id === 'seed') seedDraft = event.target.value;
});
dialog.addEventListener('close', () => {
  root.style.removeProperty('--setup-height');
  if (drawerId === 'actor-detail') targetViews.find(target => target.id === drawerSubject)?.button.focus({ preventScroll: true });
  else restoreOpener(drawerId);
});

function switchLocale() {
  if (gesture.mode !== 'idle') interaction.clear();
  const stageScroll = visible.querySelector('.stage-content').scrollTop;
  const drawerScroll = dialog.scrollTop;
  locale = otherLocale(locale);
  t = translator(locale);
  saveLocale(storage, locale);
  updateDocumentLocale();
  vm = buildViewModel(state, locale);
  render();
  visible.querySelector('.stage-content').scrollTop = stageScroll;
  renderNotice();
  if (outcomeDialog.open) openOutcome();
  else if (inspectorDialog.open) inspector.refreshLocale();
  else if (dialog.open) {
    openDrawer(drawerId, drawerSubject);
    dialog.scrollTop = drawerScroll;
    dialog.querySelector('[data-control="locale"]').focus({ preventScroll: true });
  } else visible.querySelector('[data-control="locale"]').focus({ preventScroll: true });
}
root.addEventListener('click', event => {
  const control = event.target.closest('[data-control]');
  if (!control || gesture.mode !== 'idle') return;
  const id = control.dataset.control;
  switch (id) {
    case 'end-turn': execute({ type: 'END_TURN' }); break;
    case 'prev': case 'next': {
      if (control.disabled) break;
      interaction.clear();
      page += id === 'next' ? 1 : -1;
      render();
      (visible.querySelector(`.pager button[data-control="${id}"]:enabled`) ??
        visible.querySelector('.pager button:enabled'))?.focus();
      break;
    }
    case 'locale': switchLocale(); break;
    case 'outcome-continue': acknowledgeOutcome(); break;
    case 'map': case 'history': case 'run-setup': case 'reward-relic': case 'recent-results': openDrawer(id); break;
    case 'details': openDrawer(id, gesture.selectedId); break;
    default: inspector.open(id);
  }
});
root.addEventListener('submit', event => {
  if (event.target.id !== 'new-run') return;
  event.preventDefault();
  const draft = new FormData(event.target).get('seed').trim();
  const number = Number(draft);
  const seed = Number.isSafeInteger(number) && String(number) === draft ? number : draft || crypto.randomUUID();
  seedDraft = String(seed);
  dialog.close();
  update(createRun({ seed }));
});
updateDocumentLocale();
persist();
render();
if (pendingReveal(results)) openOutcome();
