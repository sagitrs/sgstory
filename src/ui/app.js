import { createRun, dispatch } from '../engine/run.js';
import { bindInteraction, dropStates, idleGesture } from './interaction.js';
import { mountTargetingArrow } from './overlay-arrow.js';
import { buildViewModel, getLivePreview, titleCase } from './viewmodel.js';
import { loadRun, saveRun } from './storage.js';
import { art, cardDetail, esc, tag } from './components/primitives.js';
import { hud, mapGraph, receiptSummary, stage, tray } from './components/screens.js';

const root = document.querySelector('#game');
let storage;
try { storage = window.localStorage; } catch { /* Play remains available without storage. */ }
let { state, history } = loadRun(storage);
let vm = buildViewModel(state);
let page = 0;
let feedback = {};
let gesture = idleGesture();
let textKey;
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

function render() {
  visible.dataset.phase = vm.phase;
  root.dataset.phase = vm.phase;
  for (const [css, color] of Object.entries({ bg: vm.theme.background, surface: vm.theme.surface,
    accent: vm.theme.accent, text: vm.theme.text })) root.style.setProperty(`--${css}`, color);
  document.querySelector('meta[name="theme-color"]').content = vm.theme.background;
  const phase = vm.phase;
  visible.innerHTML = `${hud(vm)}<main class="stage" data-testid="stage">
    ${art(vm.theme, 'backdrop')}<div class="stage-content">${stage(vm, feedback)}</div></main>
    <section class="tray" aria-label="Card tray" data-testid="tray">${tray(vm, page)}</section>`;
  textKey = undefined;
  previews.clear();
  paint(gesture);
}

function paint(next) {
  gesture = next;
  const dragging = next.mode === 'dragging';
  const id = dragging ? next.cardId : next.selectedId;
  const card = vm.cards.find(item => item.id === id);
  const highlights = dropStates(next, context());
  const selectedTargets = dragging ? [next.activeId].filter(Boolean) : card?.legalTargets ?? [];
  const badges = {};
  for (const targetId of selectedTargets) {
    const key = `${id}:${targetId}`;
    if (!previews.has(key)) previews.set(key, getLivePreview(state, card, targetId));
    Object.assign(badges, previews.get(key).targets);
  }
  let active;
  for (const target of visible.querySelectorAll('[data-target-id]')) {
    const targetId = target.dataset.targetId;
    target.dataset.dropState = highlights[targetId] ?? 'idle';
    if (targetId === next.activeId) active = target;
    const badge = target.querySelector('[data-preview]');
    if (badge) {
      const copy = badges[targetId];
      const show = !!copy && (vm.phase === 'combat' || target === active);
      badge.hidden = !show;
      if (show && badge.textContent !== copy) badge.textContent = copy;
    }
  }
  let origin;
  for (const tile of visible.querySelectorAll('[data-card-id]')) {
    const selected = id === tile.dataset.cardId;
    tile.dataset.cardState = selected ? (dragging ? 'dragging' : 'selected') : 'idle';
    tile.setAttribute('aria-pressed', String(selected));
    if (selected) origin = tile;
  }
  const key = `${id ?? ''}:${dragging ? next.activeId ?? '' : 'tap'}`;
  if (key !== textKey) {
    textKey = key;
    const detail = visible.querySelector('.detail');
    detail.innerHTML = card ? cardDetail(card) : `<span class="gesture-hint">${vm.phase === 'map' ?
      'Tap a reachable node, or drag Advance onto it.' : 'Drag a card onto a target, or tap to select.'}</span>`;
  }
  if (dragging && origin) arrow.show(center(origin.getBoundingClientRect()), active ?
    center(active.getBoundingClientRect()) : next.point, !!active);
  else arrow.hide();
}

function persist() {
  notice.textContent = saveRun(storage, state, history) ? '' : 'Local saving is unavailable.';
}

function update(next) {
  const focused = document.activeElement?.dataset;
  const oldActors = [...(vm.enemies ?? []), ...(vm.player ? [vm.player] : [])];
  const previous = vm.phase;
  const mode = vm.mode;
  interaction.clear();
  state = next;
  vm = buildViewModel(next);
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
    notice.textContent = error.message;
    return;
  }
  if (vm.receipt && next.phase === 'base') history = [next.lastReceipt, ...history].slice(0, 50);
  update(next);
}

const interaction = bindInteraction(root, { getContext: context, onChange: paint, onAction: execute });

function inspect(title, content) {
  dialog.innerHTML = `<header><h2 id="drawer-title">${esc(title)}</h2>
    <form method="dialog"><button aria-label="Close inspection" data-testid="close-drawer" autofocus>Close</button></form></header>
    <div class="drawer-content">${content}</div>`;
  dialog.showModal();
}

const empty = copy => `<p class="empty">${copy}</p>`;
function listCards(cards) {
  return cards.length ? `<ul class="inspect-list">${cards.map(card => `<li>${art(card)}<div>
    ${cardDetail(card)}${card.cost != null ? tag(`${card.cost} Energy`) : ''}</div></li>`).join('')}</ul>` : empty('No cards here.');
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
    case 'map': inspect(`Floor ${vm.floor} map`, mapGraph(vm.map)); break;
    case 'deck': inspect(`Run deck · ${vm.deck.length}`, listCards(vm.deck)); break;
    case 'relics': inspect('Relics & blessings', vm.modifiers.length ? `<ul class="inspect-list">${vm.modifiers.map(mod =>
      `<li>${art(mod)}<div><strong>${esc(mod.name)}</strong> ${tag(mod.scope ? 'Blessing' : 'Relic')}
      <p>${esc(mod.description)}</p></div></li>`).join('')}</ul>` : empty('No relics or blessings yet.')); break;
    case 'history': inspect('Run History', history.length ? `<ol class="history">${history.map(receipt => `<li>
      <strong>${titleCase(receipt.outcome)}</strong> <span>Seed: ${esc(receipt.seed)}</span>${receiptSummary(receipt)}</li>`).join('')}</ol>` :
      empty('Completed runs will appear here.')); break;
    default: {
      const pile = vm.piles?.find(pile => pile.id === id);
      if (pile) {
        // An inspection reveals which cards are in a pile, not their draw order.
        const cards = [...pile.cards].sort((a, b) => a.name.localeCompare(b.name));
        inspect(`${pile.name} pile · ${cards.length}`, listCards(cards));
      }
    }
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
render();
persist();
