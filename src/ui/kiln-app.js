import { createKiln, dispatchKiln, isTrial, kilnCardDefinitions, resolveVerb } from '../engine/kiln-contract.js';
import { CARGO, ENTITIES } from '../worlds/kiln-contract-data.js';
import { assetUrl } from './asset-url.js';
import { mountLegacyShell } from './legacy-shell.js';
import { KILN_SAVE_KEY, openKilnSlot } from './kiln-storage.js';
import { button, entityAttitude, forecast, idleVerbForecast, kilnMarkup, kilnModel, verbConnectionPreview } from './kiln-view.js';
import { kilnTranslator } from './kiln-copy.js';
import { cardDetail, esc, icon, modeLinks } from './components/primitives.js';
import { mountInspector } from './components/inspector.js';
import { describeConnectionPreview, smithDiff } from './viewmodel.js';
import { idleGesture, bindInteraction, dropStates } from './interaction.js';
import { deriveCombatImpact } from './combat-impact.js';
import { mountCombatImpact } from './combat-impact-view.js';
import { mountTargetingArrow } from './overlay-arrow.js';
import { loadLocale, saveLocale, worldCopy } from './i18n.js';

const center = ({ left, right, top, bottom }) => ({ x: (left + right) / 2, y: (top + bottom) / 2 });

const root = document.querySelector('#game');
// Kiln's archived document keeps its original stylesheet; share the public mode-link layout.
const modeStyles = document.createElement('link');
modeStyles.rel = 'stylesheet';
const worldsCss = assetUrl('./src/ui/styles/worlds.css', 'kiln');
if (worldsCss) modeStyles.href = worldsCss;
const stylesReady = new Promise(resolve => {
  if (!worldsCss) return resolve();
  modeStyles.onload = modeStyles.onerror = resolve;
  document.head.append(modeStyles);
});
let storage;
try { storage = window.localStorage; } catch { /* Play without persistence. */ }
const [slot] = await Promise.all([openKilnSlot(storage), stylesReady]);
let { state, recovery = false } = slot.run;
let locale = loadLocale(storage, navigator);
let t = kilnTranslator(locale);
let vm, page = 0, seed = '', newTrial = false, saving = false, failed = slot.unavailable;
let offer = null, message = '', selectedCard, readingOrigin;
const previews = new Map();
const bands = document.createElement('div');
bands.className = 'bands';
const modal = document.createElement('dialog');
modal.className = 'drawer kiln-sheet';
modal.setAttribute('aria-labelledby', 'kiln-sheet-title');
const conflict = document.createElement('dialog');
conflict.className = 'drawer save-conflict';
conflict.setAttribute('aria-labelledby', 'save-conflict-title');
const notice = document.createElement('p');
notice.className = 'notice';
notice.setAttribute('role', 'alert');
const inspection = document.createElement('dialog');
inspection.className = 'inspector';
inspection.setAttribute('aria-labelledby', 'inspector-title');
root.replaceChildren(bands, modal, notice, inspection, conflict);
const legacy = mountLegacyShell({
  root, bands, settings: modal, host: 'kiln',
  closeSettings: () => modal.close(),
  read: () => ({ locale, revision: state?.revision,
    scene: !state || newTrial ? t('twoVisits') : isTrial(state) ? t('trial') : t('visitNumber', state.visit),
    hint: vm?.phase === 'brief' ? t('chooseHero') : t('gesture'),
    clean: (!state || state.phase === 'terminal') && !saving && !failed && !recovery &&
      !newTrial && !seed && !selectedCard,
    current: () => storage.getItem(KILN_SAVE_KEY) === slot.raw, generation: slot.generation }),
});
const impacts = mountCombatImpact(root);
const arrow = mountTargetingArrow(root);
const inspector = mountInspector(inspection, () => vm, id => bands.querySelector(`[data-control="${id}"]`)?.focus());

function render(verbPage) {
  if (vm) input.clear();
  arrow.hide();
  impacts.clear();
  previews.clear();
  const visibleState = newTrial ? null : state;
  vm = kilnModel(visibleState, locale, vm?.phase === visibleState?.phase ? verbPage ?? vm?.verbPage : undefined);
  page = Math.max(0, Math.min(page, vm.cards.length - 1));
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  document.title = t('kilnContract');
  bands.dataset.band = vm.band;
  bands.toggleAttribute('data-discovery-room', !!vm.verbPage);
  bands.dataset.phase = root.dataset.phase = vm.phase;
  bands.innerHTML = kilnMarkup(visibleState, vm, { page, seed, cannotReplace: failed && (!!state || recovery) });
  legacy.refresh();
  paint();
  renderNotice();
}

function renderNotice() {
  notice.textContent = [message, failed ? t('memory') : recovery ? t('recovery') : ''].filter(Boolean).join(' ');
  notice.hidden = !notice.textContent;
}

function showConflict() {
  input.clear();
  modal.close();
  conflict.innerHTML = `<header><h2 id="save-conflict-title">${esc(t('saveConflictTitle'))}</h2></header>
    <p>${esc(t('saveConflictBody'))}</p><footer><button type="button" data-reload-save data-control="reload-save" autofocus>${esc(t('reloadSave'))}</button></footer>`;
  conflict.showModal();
}
conflict.addEventListener('cancel', event => event.preventDefault());

// Do not queue input from a UI reflecting an older durable revision.
for (const type of ['pointerdown', 'click', 'keydown', 'submit', 'cancel']) root.addEventListener(type, event => {
  if (!saving && !(type === 'pointerdown' && !event.isPrimary && modal.open)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);

async function persist(next, { replacing = false, action, facts = [] } = {}) {
  if (saving || conflict.open) return;
  saving = true;
  root.setAttribute('data-save-pending', '');
  try {
    const result = await slot.commit(next, undefined, undefined, { replace: replacing });
    if (result === 'stale') return showConflict();
    failed = result !== 'saved';
    if (failed && replacing) {
      message = t('resetDenied');
      render();
      return;
    }
    recovery = false;
    message = '';
    const before = state;
    const old = vm.phase === 'combat' ? impacts.capture() : null;
    const focused = document.activeElement?.dataset;
    modal.close();
    if (!state || newTrial) legacy.newRun();
    state = next;
    newTrial = false;
    render();
    const same = [...bands.querySelectorAll('[data-control], [data-target-id], [data-card-id]')].find(node =>
      ['control', 'targetId', 'cardId'].some(key => focused?.[key] && focused[key] === node.dataset[key]));
    const heading = bands.querySelector('h1');
    heading.tabIndex = -1;
    (same ?? heading).focus({ preventScroll: true });
    if (old) impacts.play(deriveCombatImpact(before, { ...next,
      ...(next.receipt?.outcome === 'defeat' && { phase: 'defeat' }) }, { action, facts }), old, t);
  } finally {
    saving = false;
    root.removeAttribute('data-save-pending');
  }
}

function command(action) {
  if (saving || conflict.open) return;
  const facts = [];
  const bound = { contractId: state.contractId, revision: state.revision, ...action };
  let next;
  try { next = dispatchKiln(state, bound, fact => facts.push(fact)); }
  catch { message = t('changed'); renderNotice(); return; }
  void persist(next, { action, facts });
}

function sheet(id, title, content, footer) {
  input.clear();
  modal.dataset.sheet = id;
  modal.innerHTML = `<header><h2 id="kiln-sheet-title">${esc(title)}</h2></header>
    <div class="drawer-content">${content}</div><footer>${footer}</footer>`;
  if (!modal.open) modal.showModal();
}
modal.addEventListener('close', () => {
  if (!modal.open && modal.dataset.sheet === 'kiln-settings') bands.querySelector('[data-control="settings"]')?.focus({ preventScroll: true });
  else readingOrigin?.focus({ preventScroll: true });
  readingOrigin = null;
});
const closeButton = (key = 'back') => button('close-kiln-sheet', esc(t(key)), 'autofocus');
const confirmButton = (key, disabled = false) => button('confirm-verb', esc(t(key)), disabled ? 'disabled' : '');
function settings() {
  sheet('kiln-settings', t('settings'), `<div class="settings-languages">${button('lang-zh', '中文', `lang="zh-CN" aria-pressed="${locale === 'zh'}"`)}
    ${button('lang-en', 'English', `lang="en" aria-pressed="${locale === 'en'}"`)}</div>
    ${state ? `<p>${esc(t('seedLabel', state.seed))}</p>` : ''}${modeLinks(locale)}`, closeButton('close'));
}

function connect(verbId, entityId) {
  const result = resolveVerb(state, verbId, entityId);
  if (!result.allowed) return;
  if (result.loreKey) {
    offer = null;
    readingOrigin = bands.querySelector(`[data-card-id="${verbId}"]`);
    sheet('lore', t(ENTITIES[entityId].nameKey), `<p>${esc(t(result.loreKey))}</p>`, closeButton('close'));
  } else if (result.requiresConfirm) {
    const title = { rob: 'confirmRob', pledge: 'confirmPledge', forfeit: 'confirmForfeit' }[verbId];
    offer = { verbId, entityId, command: result.command };
    sheet(verbId, t(title), `<p>${esc(forecast(t, result))}</p>`, closeButton('cancel') + confirmButton('confirm'));
  } else if (result.command) {
    command(result.command);
  } else if (verbId === 'trade') {
    const buy = resolveVerb(state, verbId, entityId, CARGO.id);
    offer = { verbId, entityId, command: buy.command };
    sheet('trade', t('trade'), `<p>${icon(CARGO.icon)} <strong>${esc(t(CARGO.nameKey))} · ${esc(t('cargo'))}</strong></p>
      <p>${esc(forecast(t, buy))}</p>`, closeButton() + confirmButton('buy', !buy.allowed));
  } else {
    offer = { verbId, entityId, revision: state.revision, contractId: state.contractId, command: null };
    commission(result);
  }
}

function commission(result, selection) {
  const defs = kilnCardDefinitions(state);
  const definition = id => defs.find(spec => spec.id === state.deck.find(card => card.id === id)?.cardId);
  const eligible = result.params.eligible;
  sheet('commission', t(offer.verbId), `<p>${esc(forecast(t, result))}</p>
    <div class="kiln-picks">${eligible.map(id => button(`pick-${id}`,
      esc(worldCopy(locale, definition(id))), `aria-pressed="${id === selection}"`)).join('')}</div>
    <p data-testid="upgrade-preview">${selection ? esc(smithDiff(definition(selection), defs, locale)) : ''}</p>`,
  closeButton() + confirmButton('confirm', !selection));
  if (selection) modal.querySelector(`[data-control="pick-${selection}"]`).focus({ preventScroll: true });
}

function combatPreview(card, targetId) {
  if (!card?.playable || targetId == null) return null;
  const key = `${card.id}:${card.targetMode === 'all-enemies' ? '*' : targetId}`;
  if (!previews.has(key)) previews.set(key, describeConnectionPreview(state, card.id, targetId, locale));
  return previews.get(key);
}

function paintDelta(node, delta) {
  const badge = node.querySelector('[data-preview]');
  const ghost = node.querySelector('[data-hp-ghost]');
  badge.hidden = !delta?.badgeText;
  node.toggleAttribute('data-forecast', !badge.hidden);
  if (!badge.hidden) {
    const parts = delta.badgeText.split(' · ');
    const text = node.dataset.targetId === 'player' && delta.lethal ? parts.slice(0, 2).join(' ') : parts[0];
    if (badge.textContent !== text) badge.textContent = text;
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

function paintToolbar(toolbar, card, dragging, armed, preview) {
  const summary = toolbar.querySelector('.toolbar-summary');
  toolbar.querySelector('.toolbar-idle').hidden = !!card;
  toolbar.querySelector('.armed-prompt').hidden = !armed;
  toolbar.querySelector('[data-control="details"]').hidden = summary.hidden = !card || dragging;
  if (!summary.hidden) summary.innerHTML = `<span>${esc(card.disabledReason || card.rules)}</span>${
    preview?.lineText ? `<span class="forecast-text" data-tone="${esc(preview.tone)}">${esc(preview.compactText || preview.lineText)}</span>` : ''}`;
}

function dockForecast(toolbar, preview, thumb) {
  const trayDock = toolbar.querySelector('[data-forecast-dock="toolbar"]');
  const hudDock = bands.querySelector('[data-forecast-dock="hud"]');
  const dock = preview?.lineText && (thumb && overlaps(thumb, toolbar.getBoundingClientRect()) ? hudDock : trayDock);
  for (const slot of [trayDock, hudDock]) {
    slot.hidden = slot !== dock;
    if (slot === dock) {
      const text = preview.compactText || preview.lineText;
      if (slot.textContent !== text) slot.textContent = text;
      slot.dataset.tone = preview.tone;
    }
  }
}

const overlaps = (a, b) => a.bottom > b.top && a.top < b.bottom && a.right > b.left && a.left < b.right;

function paintArrow(gesture, origin, active, preview, combat) {
  if (!origin || gesture.mode !== 'dragging') {
    arrow.hide();
    return;
  }
  const { x, y } = gesture.point;
  const thumb = { left: x - 26, right: x + 26, top: y - 26, bottom: y + 26 };
  const labels = [...bands.querySelectorAll(combat ?
    '.actor :is(.intent, .actor-name, .vitals, .hp-bar, .hp-ghost, .preview, .chip), .energy, .piles, .armed-prompt' :
    '.kiln-entity :is(strong, small), .kiln-kicker, .scene-heading, .kiln-scene-note, .kiln-forecast'
  )].filter(node => !node.hidden);
  const rects = labels.map(node => node.getBoundingClientRect());
  const ink = labels.flatMap((node, index) => {
    if (!node.matches('.preview, .kiln-scene-note, .kiln-forecast')) return rects[index];
    // The badge and forecast panel are larger than the text that needs protection.
    const range = document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()];
  });
  const placed = arrow.show(center(origin.getBoundingClientRect()), active ? center(active.getBoundingClientRect()) : gesture.point,
    active ? preview : null, bands.querySelector('.stage').getBoundingClientRect(), [thumb, ...rects], ink);
  return { placed, thumb };
}

function paint(gesture = idleGesture()) {
  const combat = vm.phase === 'combat';
  const dragging = gesture.mode === 'dragging';
  const id = dragging ? gesture.cardId : gesture.selectedId;
  const card = vm.cards.find(card => card.id === id);
  selectedCard = dragging ? null : card;
  const drops = dropStates(gesture, vm);
  const activeId = dragging ? gesture.activeId : null;
  const singlePreview = card?.legalTargets.length === 1 || card?.targetMode === 'all-enemies';
  const preview = combat ? combatPreview(card, dragging ? activeId : singlePreview ? card.legalTargets[0] : null) :
    activeId ? verbConnectionPreview(t, card, activeId) : null;
  let active, origin;
  for (const node of bands.querySelectorAll('[data-target-id]')) {
    const targetId = node.dataset.targetId;
    if (targetId === activeId) active = node;
    const status = drops[targetId];
    node.dataset.dropState = status ?? 'idle';
    if (status) node.dataset.kilnDrop = status;
    else delete node.dataset.kilnDrop;
    if (combat) paintDelta(node, preview?.targetDeltas[targetId]);
  }
  for (const node of bands.querySelectorAll('[data-card-id]')) {
    const selected = node.dataset.cardId === id;
    if (selected) origin = node;
    const armed = selected && dragging && gesture.armed;
    node.dataset.cardState = selected ? (dragging ? (armed ? 'armed' : 'dragging') : 'selected') : 'idle';
    if (armed) node.dataset.armed = 'true';
    else delete node.dataset.armed;
    node.setAttribute('aria-pressed', String(selected));
  }
  const dock = bands.querySelector('.kiln-forecast');
  if (dock) {
    const hit = gesture.hoveredId;
    const text = card ? forecast(t, hit ? resolveVerb(state, card.id, hit) : card.result) : t(idleVerbForecast(vm));
    if (dock.textContent !== text) dock.textContent = text;
  }
  legacy.inspect(card, dock?.textContent ?? preview?.lineText, tile => {
    const item = vm.cards.find(entry => entry.id === tile.dataset.cardId);
    return item?.result ? { ...item, rules: forecast(t, item.result) } : item;
  });
  const toolbar = combat ? bands.querySelector('.tray-toolbar') : null;
  if (toolbar) paintToolbar(toolbar, card, dragging, gesture.armed, preview);
  const { placed, thumb } = paintArrow(gesture, origin, active, preview, combat) ?? {};
  if (toolbar) dockForecast(toolbar, !placed && dragging ? preview : null, thumb);
}

const input = bindInteraction(root, {
  getContext: () => vm, onChange: paint, inputBlocked: () => saving,
  cancelOnSecondContact: true,
  onAction(action) {
    if (vm.phase === 'combat') command(action);
    else connect(action.cardInstanceId, action.targetId);
  },
  onUnavailableTarget(verbId, id) {
    bands.querySelector('.kiln-forecast').textContent = forecast(t, resolveVerb(state, verbId, id));
  },
  onInspectActor(id) {
    if (vm.targets.includes(id)) {
      const def = ENTITIES[id];
      sheet('entity', t(def.nameKey), `<p>${icon(def.icon)} ${esc(entityAttitude(state, id, t))}</p>`, closeButton('close'));
    } else if (vm.phase === 'combat') {
      const actor = [vm.player, ...vm.enemies].find(view => view.id === id);
      sheet('entity', actor.name, `<p>${esc(t('healthLabel', actor.hp, actor.maxHp))} · ${esc(t('blockAmount', actor.block))}</p>
        ${actor.intent ? `<p>${icon(actor.intent.icon)} ${esc(actor.intent.compact)}</p>` : ''}
        ${actor.statuses.map(status => `<p>${esc(status.label)} ${status.amount}</p>`).join('')}`, closeButton('close'));
    }
  },
});

window.addEventListener('resize', input.cancelCapture);
bands.addEventListener('input', event => { if (event.target.id === 'kiln-seed') seed = event.target.value; });
root.addEventListener('click', event => {
  if (event.target.closest('[data-reload-save]')) return window.location.reload();
  const clicked = event.target.closest('[data-control]');
  const id = clicked?.dataset.control;
  if (!id) return;
  if (id.startsWith('embark-')) {
    if (vm.phase !== 'brief' || (failed && (state || recovery))) return;
    const contractId = crypto.getRandomValues(new Uint32Array(4)).join('-');
    void persist(createKiln({ heroId: id.slice(7), seed: seed.trim() || crypto.getRandomValues(new Uint32Array(1))[0], contractId }),
      { replacing: !!state || recovery });
  } else if (clicked.dataset.verbPage) {
    const verbPage = clicked.dataset.verbPage;
    input.clear();
    if (vm.verbPage !== verbPage) {
      render(verbPage);
      bands.querySelector(`[data-verb-page="${verbPage}"]`).focus({ preventScroll: true });
    }
  } else if (clicked.dataset.kilnFixed) {
    connect(clicked.dataset.kilnFixed, null);
  } else if (id.startsWith('draft-') || id === 'skip-draft') {
    command({ type: 'CLAIM_REWARD', selection: id === 'skip-draft' ? null : id.slice(6) });
  } else if (id.startsWith('pick-') && modal.open && modal.dataset.sheet === 'commission') {
    const selection = id.slice(5);
    const result = resolveVerb(state, offer.verbId, offer.entityId, selection);
    if (result.allowed) {
      offer.command = { ...result.command, revision: offer.revision, contractId: offer.contractId };
      commission(result, selection);
    }
  } else switch (id) {
    case 'settings': settings(); break;
    case 'details': {
      const card = selectedCard;
      if (!card || vm.phase !== 'combat') break;
      const targets = card.targetMode === 'all-enemies' ? card.legalTargets.slice(0, 1) : card.legalTargets;
      const lines = targets.map(targetId => {
        const preview = combatPreview(card, targetId);
        const name = targets.length > 1 ? vm.enemies.find(enemy => enemy.id === targetId)?.name : null;
        return `<p class="forecast-text" data-tone="${esc(preview.tone)}">${name ? `${esc(name)} — ` : ''}${esc(preview.lineText)}</p>`;
      });
      sheet('details', t('cardDetails'), `<p>${cardDetail(card)}</p>${lines.join('')}`, closeButton('close'));
      break;
    }
    case 'locale': case 'lang-zh': case 'lang-en':
      locale = id === 'locale' ? (locale === 'zh' ? 'en' : 'zh') : id.slice(5);
      saveLocale(storage, locale);
      t = kilnTranslator(locale);
      message = '';
      render();
      if (inspection.open) inspector.refreshLocale();
      else settings();
      break;
    case 'close-kiln-sheet': modal.close(); break;
    case 'confirm-verb': if (modal.open && offer?.command) command(offer.command); break;
    case 'deck': case 'items': case 'drawPile': case 'discardPile': case 'exhaustPile':
      input.clear();
      inspector.open(id);
      break;
    case 'end-turn': command({ type: 'END_TURN' }); break;
    case 'claim': command({ type: 'CLAIM_REWARD' }); break;
    case 'prev': case 'next': page += id === 'next' ? 1 : -1; render(); break;
    case 'new-contract':
      if (!failed && state.phase === 'terminal') { newTrial = true; seed = ''; render(); }
      break;
  }
});
render();
