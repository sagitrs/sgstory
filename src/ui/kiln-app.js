import { createKiln, dispatchKiln, kilnCardDefinitions, resolveVerb } from '../engine/kiln-contract.js';
import { CARGO, ENTITIES } from '../worlds/kiln-contract-data.js';
import { openKilnSlot } from './kiln-storage.js';
import { button, entityAttitude, forecast, kilnMarkup, kilnModel } from './kiln-view.js';
import { kilnTranslator } from './kiln-copy.js';
import { esc, icon } from './components/primitives.js';
import { mountInspector } from './components/inspector.js';
import { describeConnectionPreview, smithDiff } from './viewmodel.js';
import { idleGesture, bindInteraction, dropStates } from './interaction.js';
import { deriveCombatImpact } from './combat-impact.js';
import { mountCombatImpact } from './combat-impact-view.js';
import { loadLocale, saveLocale, worldCopy } from './i18n.js';

const root = document.querySelector('#game');
let storage;
try { storage = window.localStorage; } catch { /* Play without persistence. */ }
const slot = await openKilnSlot(storage);
let { state, recovery = false } = slot.run;
let locale = loadLocale(storage, navigator);
let t = kilnTranslator(locale);
let vm, page = 0, seed = '', newTrial = false, saving = false, failed = slot.unavailable;
let offer = null, message = '';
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
root.append(bands, modal, notice, inspection, conflict);
const impacts = mountCombatImpact(root);
const inspector = mountInspector(inspection, () => vm, id => bands.querySelector(`[data-control="${id}"]`)?.focus());

function render() {
  impacts.clear();
  const visibleState = newTrial ? null : state;
  vm = kilnModel(visibleState, locale);
  page = Math.max(0, Math.min(page, vm.cards.length - 1));
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  document.title = t('kilnContract');
  bands.dataset.band = vm.band;
  bands.dataset.phase = root.dataset.phase = vm.phase;
  bands.innerHTML = kilnMarkup(visibleState, vm, { page, seed, cannotReplace: failed && (!!state || recovery) });
  renderNotice();
}

function renderNotice() {
  notice.textContent = [message, failed ? t('memory') : recovery ? t('recovery') : ''].filter(Boolean).join(' ');
  notice.hidden = !notice.textContent;
}

function showConflict() {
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
    input.clear();
    modal.close();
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
  modal.dataset.sheet = id;
  modal.innerHTML = `<header><h2 id="kiln-sheet-title">${esc(title)}</h2></header>
    <div class="drawer-content">${content}</div><footer>${footer}</footer>`;
  if (!modal.open) modal.showModal();
}
const closeButton = (key = 'back') => button('close-kiln-sheet', esc(t(key)), 'autofocus');
const confirmButton = (key, disabled = false) => button('confirm-verb', esc(t(key)), disabled ? 'disabled' : '');
function settings() {
  sheet('kiln-settings', t('settings'), `<div class="settings-languages">${button('lang-zh', '中文', `lang="zh-CN" aria-pressed="${locale === 'zh'}"`)}
    ${button('lang-en', 'English', `lang="en" aria-pressed="${locale === 'en'}"`)}</div>
    ${state ? `<p>${esc(t('seedLabel', state.seed))}</p>` : ''}<a href="./index.html">${esc(t('classicClimb'))}</a>`, closeButton('close'));
}

function connect(verbId, entityId) {
  const result = resolveVerb(state, verbId, entityId);
  if (!result.allowed) return;
  if (result.requiresConfirm) {
    const title = { rob: 'confirmRob', pledge: 'confirmPledge', forfeit: 'confirmForfeit' }[verbId];
    offer = { verbId, entityId, command: result.command };
    sheet(verbId, t(title), `<p>${esc(forecast(t, result))}</p>`, closeButton('cancel') + confirmButton('confirm'));
  } else if (result.command) {
    command(result.command);
  } else if (verbId === 'trade') {
    const buy = resolveVerb(state, verbId, entityId, CARGO.id);
    offer = { verbId, entityId, command: buy.command };
    sheet('trade', t('trade'), `<p>${icon(CARGO.icon)} <strong>${esc(t(CARGO.nameKey))} · ${esc(t('cargo'))}</strong></p>
      <p>${esc(forecast(t, buy))}</p><p>${esc(t('cargoRules'))}</p>`, closeButton() + confirmButton('buy', !buy.allowed));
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

function paint(gesture = idleGesture()) {
  const drops = dropStates(gesture, vm);
  for (const node of bands.querySelectorAll('[data-target-id]')) {
    const status = drops[node.dataset.targetId];
    if (status) node.dataset.kilnDrop = status;
    else delete node.dataset.kilnDrop;
  }
  const selected = vm.cards.find(card => card.id === (gesture.mode === 'dragging' ? gesture.cardId : gesture.selectedId));
  for (const node of bands.querySelectorAll('[data-card-id]')) node.setAttribute('aria-pressed', String(node.dataset.cardId === selected?.id));
  const dock = bands.querySelector('.kiln-forecast');
  if (dock) {
    const hit = gesture.hoveredId;
    dock.textContent = selected ? forecast(t, hit ? resolveVerb(state, selected.id, hit) : selected.result) : t('gesture');
  }
  const combatDock = bands.querySelector('.hud');
  if (vm.phase === 'combat' && combatDock) {
    let preview = combatDock.querySelector('.forecast-dock');
    if (!preview) {
      preview = document.createElement('div');
      preview.className = 'forecast-dock';
      combatDock.append(preview);
    }
    const target = gesture.activeId ?? (selected?.legalTargets.length === 1 ? selected.legalTargets[0] : null);
    preview.textContent = selected ? selected.disabledReason || (target ? describeConnectionPreview(state, selected.id, target, locale).lineText : selected.rules) : '';
    preview.hidden = !preview.textContent;
  }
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
    case 'settings': input.clear(); settings(); break;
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
    case 'deck': case 'relics': case 'drawPile': case 'discardPile': case 'exhaustPile':
      input.clear();
      inspector.open(id);
      break;
    case 'end-turn': command({ type: 'END_TURN' }); break;
    case 'claim': command({ type: 'CLAIM_REWARD' }); break;
    case 'prev': case 'next': input.clear(); page += id === 'next' ? 1 : -1; render(); break;
    case 'new-contract':
      if (!failed && state.phase === 'terminal') { newTrial = true; seed = ''; render(); }
      break;
  }
});
render();
