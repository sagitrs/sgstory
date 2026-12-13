import { dispatchWithOutcome } from '../engine/run.js';
import { deriveCombatImpact } from './combat-impact.js';
import { mountCombatImpact } from './combat-impact-view.js';
import { mountDrawer } from './drawer.js';
import { resetRunSession } from './session.js';
import { arrivesAt, commitFeedback, emptyFeedback, pendingReveal } from './feedback.js';
import { outcomePresenter } from './outcome-view.js';
import { recentResults, revealBody } from './components/outcome.js';
import { bindInteraction, dropStates, idleGesture } from './interaction.js';
import { mountTargetingArrow } from './overlay-arrow.js';
import { buildViewModel, describeConnectionPreview } from './viewmodel.js';
import { loadLocale, otherLocale, saveLocale, translateReason, translator } from './i18n.js';
import { mountLegacyShell } from './legacy-shell.js';
import { SAVE_KEY, openRunSlot } from './storage.js';
import { art, esc } from './components/primitives.js';
import { actorDetail, relicDetail, selectedCardDetail } from './components/details.js';
import { mountInspector } from './components/inspector.js';
import { HAND_PAGE_SIZE, historyList, hud, localeToggle, mapGraph, MAX_UNPAGED_HAND, stage, tray } from './components/screens.js';

const root = document.querySelector('#game');
let storage;
try { storage = window.localStorage; } catch { /* Play remains available without storage. */ }
const slot = await openRunSlot(storage);
let { state, history, feedback: results = emptyFeedback(), recovery = false } = slot.run;
let replacementStarted = false;
let slotGroup;
let slotTimer;
let outcomeSlot;
let locale = loadLocale(storage, navigator);
let t = translator(locale);
let vm = buildViewModel(state, locale);
let pagedHand = false;
let storageFailed = slot.unavailable;
let savePending = false;
let dispatchError = null;
let page = 0;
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
const saveConflict = document.createElement('dialog');
saveConflict.className = 'drawer save-conflict';
saveConflict.setAttribute('aria-labelledby', 'save-conflict-title');
saveConflict.setAttribute('aria-describedby', 'save-conflict-body');
saveConflict.addEventListener('cancel', event => event.preventDefault());
saveConflict.addEventListener('click', event => {
  if (event.target.closest('[data-reload-save]')) window.location.reload();
});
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
root.replaceChildren(visible, notice, status, dialog, inspectorDialog, outcomeDialog, saveConflict);
const legacy = mountLegacyShell({
  root, bands: visible, settings: dialog, host: 'classic',
  closeSettings: () => drawer.close(),
  read: () => ({ locale, revision: state.revision, hint: t(vm.phase === 'map' ? 'mapHint' : 'gestureHint'),
    clean: ['base', 'victory', 'defeat'].includes(state.phase) && !savePending && !storageFailed &&
      !recovery && !pendingReveal(results) && gesture.mode === 'idle' && !gesture.selectedId,
    current: () => storage.getItem(SAVE_KEY) === slot.raw, generation: slot.generation }),
});
const impacts = mountCombatImpact(root);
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

// A purchase stays visible beside the sold shelf until a newer outcome or
// a different scene. Restore it visually, but don't re-announce on reload.
function shopPurchase() {
  const group = results.recent.at(-1);
  return vm.phase === 'shop' && group && arrivesAt(group, state) &&
    ['BUY_CARD', 'BUY_RELIC'].includes(group.action.type) ? group : null;
}

function paintOutcomeSlot() {
  const group = shopPurchase() ?? slotGroup;
  const summary = group && outcomePresenter(state, locale).slotSummary(group);
  outcomeSlot.textContent = summary?.text ?? '';
  outcomeSlot.dataset.tone = summary?.tone ?? 'normal';
  outcomeSlot.hidden = !summary?.text || !!dispatchError || storageFailed || recovery;
}

function showSummary(group, { persistent = false } = {}) {
  const summary = group && outcomePresenter(state, locale).summary(group);
  clearTimeout(slotTimer);
  slotGroup = summary?.text && !persistent ? group : null;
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
  impacts.clear();
  visible.dataset.band = vm.band;
  visible.dataset.phase = vm.phase;
  root.dataset.phase = vm.phase;
  for (const [css, color] of Object.entries({ bg: vm.theme.background, surface: vm.theme.surface,
    accent: vm.theme.accent, text: vm.theme.text })) root.style.setProperty(`--${css}`, color);
  document.querySelector('meta[name="theme-color"]').content = vm.theme.background;
  if (vm.band === 'combat') page = Math.min(page, Math.max(0, Math.ceil(vm.cards.length / HAND_PAGE_SIZE) - 1));
  visible.innerHTML = `${hud(vm)}<main class="stage" data-testid="stage">
    ${art(vm.theme, 'backdrop')}<div class="stage-content">${stage(vm, currentResult())}</div></main>
    <section class="tray" aria-label="${esc(t('cardTray'))}" data-testid="tray">${tray(vm, page, pagedHand)}</section>`;
  legacy.refresh();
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

// Hands over ten always page. Nine and ten keep the existing tray-height
// threshold (toolbar, separation, gutters and tray foot).
const needsHandPages = () => vm.band === 'combat' && (vm.cards.length > MAX_UNPAGED_HAND ||
  (vm.cards.length >= 9 && trayView.getBoundingClientRect().height < 380));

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
    legacy.inspect(card, forecast?.lineText, tile => vm.cards.find(item => item.id === tile.dataset.cardId));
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
    '.actor :is(.intent, .actor-name, .vitals, .hp-bar, .hp-ghost, .preview, .chip), .energy, .piles, .armed-prompt',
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
  notice.toggleAttribute('data-recovery', recovery);
  notice.textContent = recovery ? t('saveRecovery') + (storageFailed ? ` ${t('saveUnavailable')}` : '') :
    dispatchError ? translateReason(locale, dispatchError) : storageFailed ? t('saveUnavailable') : '';
  if (outcomeSlot) paintOutcomeSlot();
}

function showSaveConflict() {
  impacts.clear();
  interaction.clear();
  saveConflict.innerHTML = `<header><h2 id="save-conflict-title">${esc(t('saveConflictTitle'))}</h2></header>
    <p id="save-conflict-body">${esc(t('saveConflictBody'))}</p>
    <footer><button type="button" data-reload-save autofocus>${esc(t('reloadSave'))}</button></footer>`;
  saveConflict.showModal();
}

// Reject input during the exclusive turn instead of queuing commands from
// controls whose rendered baseline may be replaced by the pending command.
async function runCommand(command) {
  if (savePending || saveConflict.open) return 'blocked';
  savePending = true;
  root.setAttribute('data-save-pending', '');
  try { return await command(); }
  finally {
    savePending = false;
    root.removeAttribute('data-save-pending');
  }
}
for (const type of ['pointerdown', 'click', 'keydown', 'submit', 'cancel']) {
  root.addEventListener(type, event => {
    if (!savePending) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}

async function persist(next, nextHistory, nextResults, { reset = false, replace = false } = {}) {
  const result = await slot.commit(next, nextHistory, nextResults, { replace });
  if (result === 'stale') showSaveConflict();
  else if (result === 'saved') recovery = storageFailed = false;
  else if (!reset) storageFailed = result === 'failed';
  return result;
}

function focusHeading() {
  const heading = visible.querySelector('h1');
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

async function update(next, outcome) {
  const nextResults = outcome ? commitFeedback(results, outcome) : emptyFeedback();
  // Commit the snapshot and unread reveal together before publishing. Ordinary
  // I/O failures allow memory-only play, unlike a stale writer conflict.
  replacementStarted ||= recovery && state.phase === 'base' && next.phase === 'blessing';
  if (await persist(next, history, nextResults, { replace: replacementStarted }) === 'stale') return;
  const focused = document.activeElement?.dataset;
  const before = state;
  const previous = vm.phase;
  const mode = vm.mode;
  interaction.clear();
  const oldBattlefield = previous === 'combat' ? impacts.capture() : null;
  state = next;
  if (previous === 'base') legacy.newRun();
  dispatchError = null;
  results = nextResults;
  if (['base', 'reward', 'defeat', 'victory'].includes(next.phase) || pendingReveal(results)) {
    clearTimeout(slotTimer);
    slotGroup = null;
  }
  vm = buildViewModel(next, locale);
  if (previous !== vm.phase || mode !== vm.mode) page = 0;
  render();
  renderNotice();
  if (pendingReveal(results)) {
    openOutcome();
    return;
  }
  if (outcome?.facts.length) showSummary(results.recent.at(-1), { persistent: ['defeat', 'reward'].includes(vm.phase) || !!shopPurchase() });
  if (focused) {
    const same = [...visible.querySelectorAll('[data-card-id], [data-target-id], [data-control]')].find(node =>
      (focused.cardId && node.dataset.cardId === focused.cardId) ||
      (focused.targetId && node.dataset.targetId === focused.targetId) ||
      (focused.control && node.dataset.control === focused.control));
    if (same) same.focus({ preventScroll: true });
    else focusHeading();
  }
  if (oldBattlefield) impacts.play(deriveCombatImpact(before, next, outcome), oldBattlefield, t);
}

const resetSession = resetRunSession({
  read: () => ({ state, history, feedback: results }),
  save: async (next, nextHistory, nextResults) => await persist(next, nextHistory, nextResults, { reset: true, replace: true }) === 'saved',
  publish(next, nextHistory, nextResults) {
    interaction.clear();
    drawer.close(false);
    drawer.clearDraft();
    state = next;
    legacy.newRun();
    history = nextHistory;
    results = nextResults;
    clearTimeout(slotTimer);
    slotGroup = null;
    status.replaceChildren();
    page = 0;
    dispatchError = null;
    replacementStarted = false;
    vm = buildViewModel(state, locale);
    render();
    renderNotice();
    focusHeading();
  },
});

function reset(...args) {
  return runCommand(async () => {
    impacts.clear();
    const result = await resetSession(...args);
    return saveConflict.open ? 'blocked' : result;
  });
}

async function execute(action) {
  if (savePending || saveConflict.open || pendingReveal(results) || dialog.open || inspectorDialog.open) return;
  impacts.clear();
  if (action.type === 'PLAY_CARD' && action.cardInstanceId === 'return-to-base' && vm.receipt && action.targetId === 'base') {
    if (await reset(state, 'return') === 'failed') drawer.returnFailed();
    return;
  }
  let next, outcome;
  try { ({ state: next, outcome } = dispatchWithOutcome(state, action)); }
  catch (error) {
    dispatchError = error.message;
    renderNotice();
    return;
  }
  await runCommand(() => update(next, outcome));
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
    ${localeToggle(locale)}</header>
    <div class="outcome-body" tabindex="0">${revealBody(group, view, locale)}</div>
    <footer>${storageFailed ? `<p class="outcome-save-warning">${esc(t('saveUnavailable'))}</p>` : ''}
    <button type="button" data-control="outcome-continue" autofocus>${esc(t('outcomeContinue'))}</button></footer>
    </div>`;
  if (!outcomeDialog.open) {
    impacts.clear();
    interaction.clear();
    outcomeDialog.showModal();
    outcomeDialog.querySelector('[data-control="outcome-continue"]').focus({ preventScroll: true });
  } else outcomeDialog.querySelector('[data-control="locale"]').focus({ preventScroll: true });
  outcomeDialog.querySelector('.outcome-body').scrollTop = scroll;
}

function acknowledgeOutcome() {
  if (!outcomeDialog.open || !pendingReveal(results)) return;
  return runCommand(async () => {
    const nextResults = { ...results, pendingId: null };
    if (await persist(state, history, nextResults) === 'stale') return;
    results = nextResults;
    renderNotice();
    outcomeDialog.close();
    focusHeading();
  });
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
  getContext: context, onChange: paint, onAction: execute, inputBlocked: () => savePending,
  onInspectActor: id => { if (!saveConflict.open && !pendingReveal(results) && !inspectorDialog.open) drawer.open('actor-detail', id); },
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
  impacts.clear();
  interaction.cancelCapture();
  if (pagedHand !== needsHandPages()) {
    interaction.clear();
    render();
  }
}
window.addEventListener('resize', refreshLayout);
new ResizeObserver(refreshLayout).observe(root);
visible.addEventListener('scroll', event => {
  if (!event.target.matches('.stage-content')) return;
  impacts.clear();
  if (gesture.mode === 'dragging') paint(gesture);
}, true);

function drawerContent(id, subject) {
  let title, content;
  switch (id) {
    case 'map': [title, content] = [t('mapTitle', vm.floor), mapGraph(vm.map, false, locale)]; break;
    case 'recent-results': [title, content] = [t('recentResults'), recentResults(results.recent, outcomePresenter(state, locale))]; break;
    case 'history': [title, content] = [t('runHistory'), historyList(history, locale)]; break;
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
  if (title) return { title, content };
}

const drawer = mountDrawer(dialog, root, {
  read: () => ({ state, locale }),
  content: drawerContent,
  prepare: id => {
    impacts.clear();
    if (id === 'settings') interaction.clear();
  },
  restore(id, subject) {
    if (id === 'actor-detail') targetViews.find(target => target.id === subject)?.button.focus({ preventScroll: true });
    else if (id === 'return-card') focusHeading();
    else restoreOpener(id);
  },
  switchLocale,
  reset,
});

function switchLocale(next = otherLocale(locale), source) {
  if (next === locale) return;
  if (gesture.mode !== 'idle') interaction.clear();
  const stageScroll = visible.querySelector('.stage-content').scrollTop;
  locale = next;
  t = translator(locale);
  saveLocale(storage, locale);
  updateDocumentLocale();
  vm = buildViewModel(state, locale);
  render();
  visible.querySelector('.stage-content').scrollTop = stageScroll;
  renderNotice();
  if (outcomeDialog.open) openOutcome();
  else if (inspectorDialog.open) inspector.refreshLocale();
  else if (dialog.open) drawer.refreshLocale(source);
}
root.addEventListener('click', event => {
  const control = event.target.closest('[data-control]');
  if (!control || saveConflict.open || gesture.mode !== 'idle') return;
  const id = control.dataset.control;
  // Native dialogs make the HUD inert for real input; keep programmatic
  // activations under the same priority rules (including during reload).
  if (pendingReveal(results)) {
    if (!outcomeDialog.contains(control)) return;
  } else {
    const modal = dialog.open ? dialog : inspectorDialog.open ? inspectorDialog : null;
    if (modal && !modal.contains(control)) return;
  }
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
    case 'locale': switchLocale(otherLocale(locale), control); break;
    case 'outcome-continue': acknowledgeOutcome(); break;
    case 'settings': case 'map': case 'reward-relic': case 'recent-results': drawer.open(id); break;
    case 'details': drawer.open(id, gesture.selectedId); break;
    default:
      inspector.open(id);
      if (inspectorDialog.open) impacts.clear();
  }
});
updateDocumentLocale();
// Preserve the legacy feedback/history cleanup for valid snapshots only.
// Never rewrite an unreadable snapshot or advance a complete save on boot.
render();
await runCommand(async () => {
  if (slot.repair) await persist(state, history, results);
  renderNotice();
  if (pendingReveal(results) && !saveConflict.open) openOutcome();
});
