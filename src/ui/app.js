import { createRun, dispatch } from '../engine/run.js';
import { bindInteraction, dropStates, idleGesture } from './interaction.js';
import { mountTargetingArrow } from './overlay-arrow.js';
import { buildViewModel, describeConnectionPreview } from './viewmodel.js';
import { loadLocale, otherLocale, saveLocale, translateReason, translator } from './i18n.js';
import { loadRun, saveRun } from './storage.js';
import { art, cardAttributes, cardDetail, esc, tag } from './components/primitives.js';
import { historyList, hud, localeToggle, mapGraph, stage, tray } from './components/screens.js';

const root = document.querySelector('#game');
let storage;
try { storage = window.localStorage; } catch { /* Play remains available without storage. */ }
let { state, history } = loadRun(storage);
let locale = loadLocale(storage, navigator);
let t = translator(locale);
let vm = buildViewModel(state, locale);
let drawerId;
let storageFailed = false;
let dispatchError = null;
let page = 0;
let feedback = {};
let gesture = idleGesture();
let paintKey;
let targetViews;
let cardTiles;
let detail;
let playerVitals;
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
notice.setAttribute('role', 'status');
root.replaceChildren(visible, notice, dialog);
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

function render() {
  visible.dataset.phase = vm.phase;
  root.dataset.phase = vm.phase;
  for (const [css, color] of Object.entries({ bg: vm.theme.background, surface: vm.theme.surface,
    accent: vm.theme.accent, text: vm.theme.text })) root.style.setProperty(`--${css}`, color);
  document.querySelector('meta[name="theme-color"]').content = vm.theme.background;
  const phase = vm.phase;
  visible.innerHTML = `${hud(vm)}<main class="stage" data-testid="stage">
    ${art(vm.theme, 'backdrop')}<div class="stage-content">${stage(vm, feedback)}</div></main>
    <section class="tray" aria-label="${esc(t('cardTray'))}" data-testid="tray">${tray(vm, page)}</section>`;
  targetViews = [...visible.querySelectorAll('[data-target-id]')].map(button => ({
    button, id: button.dataset.targetId, badge: button.querySelector('[data-preview]'), ghost: button.querySelector('[data-hp-ghost]'),
  }));
  cardTiles = new Map([...visible.querySelectorAll('[data-card-id]')].map(tile => [tile.dataset.cardId, tile]));
  detail = visible.querySelector('.detail');
  playerVitals = [...visible.querySelectorAll('.hero :is(.vitals, .hp-bar, [data-preview])')];
  paintKey = undefined;
  previews.clear();
  paint(gesture);
}

function paint(next) {
  gesture = next;
  const dragging = next.mode === 'dragging';
  const id = dragging ? next.cardId : next.selectedId;
  const card = vm.cards.find(item => item.id === id);
  const allEnemies = card?.targetMode === 'all-enemies';
  const unambiguous = card?.legalTargets.length === 1 || allEnemies;
  const targetId = dragging ? next.activeId : unambiguous ? card.legalTargets[0] : null;
  let forecast;
  if (card?.playable && targetId != null) {
    const key = `${id}:${allEnemies ? '*' : targetId}`;
    if (!previews.has(key)) previews.set(key, describeConnectionPreview(state, id, targetId, locale));
    forecast = previews.get(key);
  }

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
      if (!badge.hidden) {
        badge.textContent = delta.badgeText;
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
    const hint = next.armed ? `<span class="armed-prompt">${esc(t('release'))}</span> ` : '';
    const outcome = forecast?.lineText ?
      `<span class="detail-preview" data-tone="${esc(forecast.tone)}">${esc(forecast.lineText)}</span>` : '';
    detail.innerHTML = card ? `<div${cardAttributes(card, 'detail')}>${hint}${outcome}${cardDetail(card)}</div>` :
      `<span class="gesture-hint">${esc(t(vm.phase === 'map' ? 'mapHint' : 'gestureHint'))}</span>`;
    detail.scrollTop = 0;
  }
  const origin = cardTiles.get(id);
  const active = dragging ? targetViews.find(target => target.id === next.activeId)?.button : null;
  if (!dragging || !origin) {
    arrow.hide();
    return;
  }
  const avoid = [];
  if (active) {
    // Keep the snap preview clear of the thumb, and don't cover the player's
    // own vitals when showing a projected Block change or Thorns recoil.
    const { x, y } = next.point;
    avoid.push({ left: x - 25, right: x + 25, top: y - 25, bottom: y + 25 });
    if (forecast?.targetDeltas.player?.badgeText) {
      avoid.push(...playerVitals.filter(node => !node.hidden).map(node => node.getBoundingClientRect()));
    }
  }
  arrow.show(center(origin.getBoundingClientRect()), active ? center(active.getBoundingClientRect()) : next.point,
    active ? forecast : null, avoid);
}

function renderNotice() {
  notice.textContent = dispatchError ? translateReason(locale, dispatchError) : storageFailed ? t('saveUnavailable') : '';
}

function persist() {
  storageFailed = !saveRun(storage, state, history);
  renderNotice();
}

function update(next) {
  const focused = document.activeElement?.dataset;
  const oldActors = [...(vm.enemies ?? []), ...(vm.player ? [vm.player] : [])];
  const previous = vm.phase;
  const mode = vm.mode;
  interaction.clear();
  state = next;
  dispatchError = null;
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
  render();
  persist();
  if (focused) {
    const same = [...visible.querySelectorAll('[data-card-id], [data-target-id], [data-control]')].find(node =>
      (focused.cardId && node.dataset.cardId === focused.cardId) ||
      (focused.targetId && node.dataset.targetId === focused.targetId) ||
      (focused.control && node.dataset.control === focused.control));
    const heading = visible.querySelector('h1');
    heading.tabIndex = -1;
    (same ?? heading).focus({ preventScroll: true });
  }
}

function execute(action) {
  let next;
  try { next = dispatch(state, action); }
  catch (error) {
    dispatchError = error.message;
    renderNotice();
    return;
  }
  if (vm.receipt && next.phase === 'base') history = [next.lastReceipt, ...history].slice(0, 50);
  update(next);
}

const interaction = bindInteraction(root, {
  getContext: context, onChange: paint, onAction: execute,
  onReject: id => {
    const tile = cardTiles.get(id);
    if (!tile) return;
    // Restart the CSS animation on every rejected gesture.
    tile.removeAttribute('data-rejected');
    void tile.offsetWidth;
    tile.setAttribute('data-rejected', '');
  },
});
const refreshArrow = () => { if (gesture.mode === 'dragging') paint(gesture); };
window.addEventListener('resize', refreshArrow);
visible.addEventListener('scroll', event => {
  if (event.target.matches('.stage-content')) refreshArrow();
}, true);

const empty = copy => `<p class="empty">${esc(copy)}</p>`;
function listCards(cards) {
  return cards.length ? `<ul class="inspect-list">${cards.map(card => `<li${cardAttributes(card, 'detail')}>${art(card)}<div>
    ${cardDetail(card, true, card.cost != null ? tag(t('energyAmount', card.cost)) : '')}</div></li>`).join('')}</ul>` : empty(t('noCards'));
}

function drawerCopy(id) {
  switch (id) {
    case 'map': return [t('mapTitle', vm.floor), mapGraph(vm.map, false, locale)];
    case 'deck': return [t('deckTitle', vm.deck.length), listCards(vm.deck)];
    case 'relics': return [t('relicsAndBlessings'), vm.modifiers.length ? `<ul class="inspect-list">${vm.modifiers.map(mod =>
      `<li>${art(mod)}<div><strong>${esc(mod.name)}</strong> ${tag(t(mod.scope ? 'blessing' : 'relic'))}
      <p>${esc(mod.description)}</p></div></li>`).join('')}</ul>` : empty(t('noModifiers'))];
    case 'history': return [t('runHistory'), historyList(history, locale)];
    default: {
      const pile = vm.piles?.find(pile => pile.id === id);
      if (!pile) return null;
      // An inspection reveals which cards are in a pile, not their draw order.
      const cards = [...pile.cards].sort((a, b) => a.name.localeCompare(b.name, locale));
      return [t('pileTitle', pile.name, cards.length), listCards(cards)];
    }
  }
}

function inspect(id) {
  const copy = drawerCopy(id);
  if (!copy) return;
  const [title, content] = copy;
  drawerId = id;
  // A modal makes the underlying HUD inert, so mirror its locale control here.
  dialog.innerHTML = `<header><h2 id="drawer-title">${esc(title)}</h2><div class="drawer-actions">${localeToggle(locale, true)}
    <form method="dialog"><button aria-label="${esc(t('closeInspection'))}" data-testid="close-drawer" autofocus>${esc(t('close'))}</button></form>
    </div></header><div class="drawer-content">${content}</div>`;
  if (!dialog.open) dialog.showModal();
}

dialog.addEventListener('close', () => {
  // The original opener may have been replaced by a locale render.
  visible.querySelector(`[data-control="${drawerId}"]`)?.focus({ preventScroll: true });
});

function switchLocale() {
  if (gesture.mode !== 'idle') interaction.clear();
  const seedDraft = visible.querySelector('#seed')?.value;
  const stageScroll = visible.querySelector('.stage-content').scrollTop;
  const drawerScroll = dialog.scrollTop;
  locale = otherLocale(locale);
  t = translator(locale);
  saveLocale(storage, locale);
  updateDocumentLocale();
  vm = buildViewModel(state, locale);
  render();
  if (seedDraft !== undefined) visible.querySelector('#seed').value = seedDraft;
  visible.querySelector('.stage-content').scrollTop = stageScroll;
  renderNotice();
  if (dialog.open) {
    inspect(drawerId);
    dialog.scrollTop = drawerScroll;
    dialog.querySelector('[data-control="locale"]').focus({ preventScroll: true });
  } else visible.querySelector('[data-control="locale"]').focus({ preventScroll: true });
}
root.addEventListener('click', event => {
  const control = event.target.closest('[data-control]');
  if (!control) return;
  const id = control.dataset.control;
  switch (id) {
    case 'end-turn': execute({ type: 'END_TURN' }); break;
    case 'prev': case 'next': {
      interaction.clear();
      page += id === 'next' ? 1 : -1;
      render();
      (visible.querySelector(`.pager button[data-control="${id}"]:enabled`) ??
        visible.querySelector('.pager button:enabled'))?.focus();
      break;
    }
    case 'locale': switchLocale(); break;
    default: inspect(id);
  }
});
root.addEventListener('submit', event => {
  if (event.target.id !== 'new-run') return;
  event.preventDefault();
  const draft = new FormData(event.target).get('seed').trim();
  const number = Number(draft);
  const seed = Number.isSafeInteger(number) && String(number) === draft ? number : draft || crypto.randomUUID();
  update(createRun({ seed }));
});
updateDocumentLocale();
render();
persist();
