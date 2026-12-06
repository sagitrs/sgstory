import { createCustomRun, currentCustomEvent, dispatchCustom, previewCustomPlay, resolveCustomDiscovery, resolveCustomOp } from '../engine/custom-run.js';
import { CUSTOM_SAVE_KEY, openCoordinatedCustomSlot, readCustomSlot } from './custom-storage.js';
import { deriveCombatImpact } from './combat-impact.js';
import { mountCombatImpact } from './combat-impact-view.js';
import { mountInspector } from './components/inspector.js';
import { cardDetail, esc, modeLinks } from './components/primitives.js';
import { customTranslator } from './custom-copy.js';
import { customForecast, customMarkup, customModel, customPicker, customSetup, deliveryText, setupSummary } from './custom-view.js';
import { floorPackButton, floorPackMarkup, floorPackTitle } from './floor-pack-view.js';
import { loadLocale, saveLocale } from './i18n.js';
import { bindInteraction, dropStates } from './interaction.js';
import { mountTargetingArrow } from './overlay-arrow.js';
import { eraCombatPreview, paintDelta } from './worlds-era-view.js';
import { eraText } from './worlds-era-story.js';
import { button, combatContext } from './worlds-view.js';

const root = document.querySelector('#game');
let storage;
try { storage = window.localStorage; } catch { /* Report unavailable saving. */ }
const boot = readCustomSlot(storage);
let { state, recovery = false } = boot.run;
let failed = boot.raw === undefined, saving = false, setup = !state, slot;
let locale = loadLocale(storage, navigator), t = customTranslator(locale);
let ids = ['f21-3'], hero = 'warrior', seed = '', page = 0, group = false;
let vm, selected, confirm, picker, opener, narrative, previewCache = new Map();

root.innerHTML = `<div class="bands"></div><p class="notice" role="status" hidden></p>
  <p class="sr-only" data-testid="story-live" role="status" aria-live="polite"></p>
  <dialog class="drawer worlds-sheet" aria-labelledby="worlds-sheet-title"></dialog>
  <dialog class="inspector" aria-labelledby="inspector-title"></dialog>
  <dialog class="drawer save-conflict" aria-labelledby="save-conflict-title"></dialog>`;
const bands = root.querySelector('.bands');
const modal = root.querySelector('.worlds-sheet');
const conflict = root.querySelector('.save-conflict');
const notice = root.querySelector('.notice');
const live = root.querySelector('[data-testid="story-live"]');
const control = id => bands.querySelector(`[data-control="${id}"]`);
const impacts = mountCombatImpact(root);
const arrow = mountTargetingArrow(root);
const inspector = mountInspector(root.querySelector('.inspector'), () => vm, id => control(id)?.focus({ preventScroll: true }));
const p = value => `<p>${esc(value)}</p>`;
const blocked = () => saving || conflict.open;

function render() {
  if (vm) input.clear();
  previewCache.clear();
  impacts.clear();
  arrow.hide();
  t = customTranslator(locale);
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  document.title = `SGStory — ${t('campaign')}`;
  vm = customModel(setup ? null : state, locale, group);
  root.dataset.phase = bands.dataset.phase = vm.phase;
  bands.dataset.band = vm.band;
  root.dataset.world = vm.palette;
  const scroller = setup ? '.custom-setup' : vm.phase === 'shop' ? '.climb-story' : null;
  const scroll = scroller && bands.querySelector(scroller)?.scrollTop;
  bands.innerHTML = setup ? customSetup(locale, { ids, hero, seed, recovery, resumable: !!state, failed }) :
    customMarkup(state, vm, { page, narrative: narrative?.(t, locale) });
  if (scroll != null) bands.querySelector(scroller).scrollTop = scroll;
  bands.querySelector('[data-testid="card-detail"]')?.removeAttribute('aria-live');
  notice.textContent = failed ? t('saveFailed') : '';
  notice.hidden = !failed;
}
function focusBoard(id) {
  const heading = bands.querySelector('h1, .battle-heading');
  if (heading) heading.tabIndex = -1;
  (id && control(id) && !control(id).disabled ? control(id) : heading)?.focus({ preventScroll: true });
}
function sheet(id, title, content, foot = '', origin) {
  if (!modal.open) opener = origin ?? document.activeElement;
  input.clear();
  modal.dataset.sheet = id;
  modal.innerHTML = `<header><h2 id="worlds-sheet-title">${esc(title)}</h2></header><div class="drawer-content">${content}</div>
    <footer>${button('close-sheet', esc(t(foot ? 'cancel' : 'close')), 'autofocus')}${foot}</footer>`;
  if (!modal.open) modal.showModal();
  else modal.querySelector('[autofocus]').focus({ preventScroll: true });
}
modal.addEventListener('close', () => {
  if (modal.open) return;
  if (!conflict.open && opener?.isConnected) opener.focus({ preventScroll: true });
  opener = confirm = picker = null;
});
const ask = (id, title, content, act, origin) => {
  confirm = act;
  sheet(id, title, content, button('confirm-custom', esc(t('confirm'))), origin);
};
function showConflict() {
  input.clear();
  modal.close();
  conflict.innerHTML = `<header><h2 id="save-conflict-title">${esc(t('saveConflictTitle'))}</h2></header>
    <p id="save-conflict-body">${esc(t('saveConflictBody'))}</p><footer>${button('reload-save', esc(t('reloadSave')), 'data-reload-save autofocus')}</footer>`;
  conflict.showModal();
}
conflict.addEventListener('cancel', event => event.preventDefault());
conflict.addEventListener('keydown', event => { if (event.key === 'Escape') event.preventDefault(); });
for (const type of ['pointerdown', 'click', 'keydown', 'cancel']) root.addEventListener(type, event => {
  if (!saving) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);

// The keyed slot owns the generation/nonce checks. Admission is lazy, so even
// repair of coordinator metadata cannot occur when discovering or reading a run.
function exclusive(operate) {
  return (database ??= openDatabase()).then(db => new Promise((resolve, reject) => {
    const tx = db.transaction('slots', 'readwrite', { durability: 'strict' });
    const slots = tx.objectStore('slots');
    const request = slots.get(CUSTOM_SAVE_KEY);
    let result, error;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(error ?? tx.error ?? new Error('Save coordinator aborted'));
    request.onsuccess = () => {
      try { result = operate(request.result, meta => slots.put(meta, CUSTOM_SAVE_KEY)); }
      catch (cause) { error = cause; tx.abort(); }
    };
  }));
}
let database;
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('sgstory.save-coordinator', 1);
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new Error('Save coordinator blocked')); };
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => blocked ? request.transaction.abort() : request.result.createObjectStore('slots');
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) return db.close();
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

async function persist(next, { replace = false, op, facts = [], text } = {}) {
  if (blocked()) return;
  saving = true;
  root.setAttribute('data-save-pending', '');
  try {
    slot ??= await openCoordinatedCustomSlot(storage, exclusive, boot.raw);
    const saved = await slot.commit(next, undefined, undefined, { replace });
    if (saved === 'stale') return showConflict();
    if (saved !== 'saved') {
      failed = true;
      notice.textContent = t('saveFailed');
      notice.hidden = false;
      return;
    }
    const wasCombat = state?.scene.kind === 'fight' && ['play', 'end'].includes(op?.[0]);
    const old = wasCombat && impacts.capture();
    const action = op?.[0] === 'end' ? { type: 'END_TURN' } : { type: 'PLAY_CARD', cardInstanceId: op?.[1], targetId: op?.[2] };
    const impact = old && deriveCombatImpact(combatContext(state), next.scene.kind === 'fight' ? combatContext(next) : {
      phase: next.scene.result === 'defeat' ? 'defeat' : next.scene.result === 'withdrawn' ? 'result' : 'victory', player: { hp: next.hp },
    }, { action, facts });
    const focus = modal.open ? opener : document.activeElement;
    modal.close();
    opener = null;
    state = next;
    setup = recovery = failed = group = false;
    page = 0;
    narrative = text;
    render();
    focusBoard(focus?.dataset.control);
    live.textContent = [text?.(t, locale), ...facts.filter(f => f.key === 'eraCurseCleared').map(f => t(f.key))].filter(Boolean).join(' ');
    if (impact) impacts.play(impact, old, t);
  } finally {
    saving = false;
    root.removeAttribute('data-save-pending');
  }
}
function commit(op) {
  if (blocked() || setup || !state) return;
  const result = resolveCustomOp(state, op);
  if (!result.allowed) return;
  const event = currentCustomEvent(state);
  const outcome = event?.outcomes[op[0] === 'pass' ? 'pass' : result.params.bargain?.outcomeKey]?.text;
  const text = op[0] === 'choice' && op[1] === 'decode' ? lang => lang('localDecode') :
    outcome && ((_t, locale) => eraText(outcome, locale));
  const facts = [];
  void persist(dispatchCustom(state, result.command, fact => facts.push(fact)), { op, facts, text });
}
function start(origin) {
  if (!setup || failed || setupSummary(ids, locale).refusal) return;
  const begin = () => {
    // Resolve exactly once, after any replacement confirmation.
    const runId = crypto.getRandomValues(new Uint32Array(4)).join('-');
    const typed = seed.trim();
    const number = Number(typed);
    const resolved = typed ? (/^(?:0|-?[1-9]\d*)$/.test(typed) && Number.isSafeInteger(number) ? number : typed) : crypto.getRandomValues(new Uint32Array(1))[0];
    void persist(createCustomRun({ runId, heroId: hero, seed: resolved, packIds: ids }), { replace: !!state || recovery });
  };
  if (state || recovery) ask('replace-custom', t('replaceRun'), p(t('replaceBody')), begin, origin);
  else begin();
}
function settings(origin) {
  const languages = `<div class="settings-languages">${['zh', 'en'].map(id => button(`lang-${id}`, id === 'zh' ? '中文' : 'EN',
    `lang="${id === 'zh' ? 'zh-CN' : 'en'}" aria-pressed="${id === locale}"`)).join('')}</div>`;
  sheet('preferences', t('settings'), languages + p(state ? t('seedLabel', state.seed) : t('noSeed')) + modeLinks(locale, 'custom') +
    floorPackButton(locale) + (!setup ? button('new-custom', esc(t('newRun'))) : '') +
    (!setup && state.scene.kind !== 'result' ? button('abandon', esc(t('abandon'))) : ''), '', origin);
}
function floorPack(origin) {
  const info = setup ? { ids, ...(ids.length === 1 && ids[0] === 'f21-0' && { services: 4 }) } :
    { ids: state.packIds, from: state.scene.kind === 'result' ? 12 : state.scene.r + Number(state.scene.kind === 'reward') };
  sheet('floor-pack', floorPackTitle(locale), floorPackMarkup(locale, info), '', origin);
}
function choose(spec, selection, origin) {
  const { verb, entity, title } = spec;
  const picks = customPicker(state, locale, verb, entity, selection);
  const op = verb === 'rest' ? ['rest', selection] : ['choice', verb, entity, selection];
  if (!picks.options.length && !picks.canConfirm) return propose(op, title, origin);
  picker = { spec, options: picks.options, op };
  sheet('custom-picker', picks.title, `<div class="worlds-picks climb-picks">${picks.options.map(({ name, detail }, i) =>
    button(`pick-${i}`, `<strong>${esc(name)}</strong><span>${esc(detail)}</span>`)).join('')}</div>`,
  picks.canConfirm ? button('pick-done', esc(t('finishRemoval'))) : '', origin);
}
function propose(op, title, origin) {
  const result = resolveCustomOp(state, op);
  if (!result.allowed) return;
  ask(op[1] === 'decode' ? 'decode' : op[0], title, customForecast(state, locale, op, result).map(p).join(''), () => commit(op), origin);
}

const center = rect => ({ x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 });
function preview(card, id) {
  if (!card?.playable || id == null) return null;
  const key = `${card.id}:${id}`;
  if (!previewCache.has(key)) previewCache.set(key, eraCombatPreview(state, card, id, locale, previewCustomPlay));
  return previewCache.get(key);
}
function roomForecast(card, id) {
  if (!card) return t('gesture');
  if (card.verb === 'attack' && id) return customForecast(state, locale, ['attack', id]).join(' · ');
  return card.disabledReason || card.forecast?.join(' · ') || (id && `${card.name} → ${vm.entities.find(entity => entity.id === id)?.name}`) || card.micro || t('aimTarget');
}
function paint(gesture) {
  const combat = vm.phase === 'combat', dragging = gesture.mode === 'dragging';
  const card = vm.cards.find(card => card.id === (dragging ? gesture.cardId : gesture.selectedId));
  selected = gesture.mode === 'idle' ? card : null;
  const drops = dropStates(gesture, vm);
  const activeId = dragging ? gesture.activeId : null;
  const focus = document.activeElement?.dataset.targetId;
  const aimed = card?.legalTargets?.includes(focus) ? focus : card?.legalTargets?.length === 1 ? card.legalTargets[0] : null;
  const quote = combat && preview(card, dragging ? activeId : aimed);
  let active, origin;
  for (const node of bands.querySelectorAll('[data-target-id]')) {
    const id = node.dataset.targetId;
    node.dataset.dropState = drops[id] ?? 'idle';
    if (id === activeId) active = node;
    if (combat) paintDelta(node, quote?.targetDeltas[id]);
  }
  for (const node of bands.querySelectorAll('[data-card-id]')) {
    const match = node.dataset.cardId === card?.id;
    if (match) origin = node;
    node.setAttribute('aria-pressed', String(match));
    node.dataset.cardState = !match ? 'idle' : gesture.armed ? 'armed' : dragging ? 'dragging' : 'selected';
    if (match && gesture.armed) node.dataset.armed = 'true';
    else delete node.dataset.armed;
  }
  const lane = bands.querySelector('[data-forecast-lane="mechanics"]');
  if (lane) lane.textContent = combat ? quote?.lineText || card?.disabledReason || card?.rules || t('aimTarget') : roomForecast(card, activeId ?? gesture.hoveredId);
  if (combat) {
    const toolbar = bands.querySelector('.tray-toolbar');
    toolbar.querySelector('.armed-prompt').hidden = !gesture.armed;
    toolbar.querySelector('.toolbar-idle').hidden = !!card;
    toolbar.querySelector('[data-control="details"]').hidden = !selected;
  }
  if (!dragging || !origin) return arrow.hide();
  const bounds = bands.querySelector('.stage').getBoundingClientRect();
  const labels = [...bands.querySelectorAll('.actor :is(.intent,.actor-name,.vitals,.hp-bar,.preview,strong,small), .energy, .piles, .worlds-arrival, .climb-story, [data-forecast-lane]')]
    .filter(node => !node.hidden);
  const avoid = labels.map(node => node.getBoundingClientRect());
  const ink = labels.flatMap((node, i) => {
    if (!node.matches('.preview, [data-forecast-lane]')) return avoid[i];
    const range = document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()];
  });
  const { x, y } = gesture.point;
  arrow.show(center(origin.getBoundingClientRect()), active ? center(active.getBoundingClientRect()) : gesture.point,
    active && quote, bounds, [...avoid, { left: x - 26, right: x + 26, top: y - 26, bottom: y + 26 }], ink);
}
const input = bindInteraction(root, {
  getContext: () => vm, onChange: paint, inputBlocked: blocked, cancelOnSecondContact: true,
  onAction({ cardInstanceId, targetId }) {
    if (vm.phase === 'combat') return commit(['play', cardInstanceId, targetId]);
    const entity = vm.entities.find(entity => entity.id === targetId);
    const origin = bands.querySelector(`[data-card-id="${cardInstanceId}"]`);
    if (cardInstanceId === 'attack') return propose(['attack', targetId], t('attack'), origin);
    const result = resolveCustomDiscovery(state, cardInstanceId, targetId);
    if (result.allowed) sheet('discovery', entity.name, `<div class="climb-reader" tabindex="0">${p(eraText(result.lore, locale))}</div>`, '', origin);
  },
  onUnavailableTarget(id, entity) {
    const lane = bands.querySelector('[data-forecast-lane="mechanics"]');
    if (lane) lane.textContent = vm.phase === 'combat' ? preview(vm.cards.find(card => card.id === id), entity)?.lineText ?? '' :
      roomForecast(vm.cards.find(card => card.id === id), entity);
  },
  onInspectActor(id) {
    const actor = vm.phase === 'combat' ? [vm.player, ...vm.enemies].find(actor => actor.id === id) : vm.entities.find(entity => entity.id === id);
    if (!actor) return;
    sheet('entity', actor.name, vm.phase === 'combat' ? p(t('healthLabel', actor.hp, actor.maxHp)) + p(t('blockAmount', actor.block)) +
      (actor.intent ? p(actor.intent.label ?? actor.intent.name) : '') + (actor.intent?.original ? p(t('originalIntent', actor.intent.original.name)) : '') +
      actor.statuses.map(({ label, amount }) => p(`${label} ${amount}`)).join('') : p(t('inspectTarget')));
  },
});
for (const type of ['focusin', 'pointerover']) bands.addEventListener(type, event => {
  if (blocked() || modal.open || event.buttons) return;
  const target = event.target.closest('[data-target-id]');
  if (vm.phase === 'combat' && target && selected) {
    paint({ mode: 'idle', selectedId: selected.id });
    return;
  }
  if (!vm.entities.length) return;
  const tile = event.target.closest('.worlds-hand [data-card-id], .worlds-hand [data-control]');
  const card = tile && vm.cards.find(card => card.id === (tile.dataset.cardId ?? tile.dataset.control));
  if (card) bands.querySelector('[data-forecast-lane="mechanics"]').textContent = roomForecast(card, card.legalTargets?.[0]);
});

root.addEventListener('input', event => { if (event.target.id === 'custom-seed') seed = event.target.value; });
root.addEventListener('change', event => { if (event.target.id === 'custom-hero') hero = event.target.value; });
root.addEventListener('click', event => {
  const clicked = event.target.closest('[data-control]'), id = clicked?.dataset.control;
  if (!id) return;
  if (id === 'reload-save') return location.reload();
  if (blocked()) return;
  if (id.startsWith('lang-')) {
    locale = id.slice(5);
    saveLocale(storage, locale);
    render();
    return settings();
  }
  if (id === 'settings') return settings(clicked);
  if (id === 'floor-pack') return floorPack(clicked);
  if (id === 'close-sheet') return modal.close();
  if (id === 'confirm-custom' && modal.open) return confirm?.();
  if (id === 'pick-done' && modal.open && picker) return propose(picker.op, picker.spec.title, clicked);
  if (id.startsWith('pick-') && modal.open && picker) {
    const option = picker.options[Number(id.slice(5))];
    if (option) choose(picker.spec, option.selection, clicked);
    return;
  }
  if (id === 'new-custom') {
    modal.close(); setup = true; ids = ['f21-3']; hero = state.heroId; seed = '';
    render(); return focusBoard('start-custom');
  }
  if (id === 'abandon') return ask('abandon', t('abandon'), p(t('abandonBody')), () => commit(['abandon']), clicked);
  if (setup) {
    if (id === 'resume-custom' && state) { setup = false; render(); focusBoard(); }
    if (id === 'start-custom') start(clicked);
    if (clicked.dataset.pack) {
      const pack = clicked.dataset.pack;
      ids = ids.includes(pack) ? ids.filter(id => id !== pack) : [...ids, pack];
      clicked.setAttribute('aria-pressed', String(ids.includes(pack)));
      const { counts, refusal } = setupSummary(ids, locale);
      bands.querySelector('[data-testid="available-counts"]').textContent = counts;
      bands.querySelector('[data-testid="setup-refusal"]').textContent = refusal;
      control('start-custom').disabled = failed || !!refusal;
    }
    return;
  }
  if (['deck', 'items', 'drawPile', 'discardPile', 'exhaustPile'].includes(id)) { input.clear(); return inspector.open(id); }
  if (id === 'details' && selected) {
    const card = selected;
    return sheet('details', t('cardDetails'), cardDetail(card) + card.keywordDetails.map(({ name, text }) => p(`${name}: ${text}`)).join('') +
      card.legalTargets.map(id => p(preview(card, id)?.lineText)).join(''), '', clicked);
  }
  if (id === 'end-turn') return commit(['end']);
  if (id === 'prev' || id === 'next') { page += id === 'prev' ? -1 : 1; render(); return focusBoard(id); }
  if (clicked.dataset.rowPick) return commit(['node', Number(clicked.dataset.rowPick), Number(clicked.dataset.col)]);
  if (id === 'pass') return propose(['pass'], t('pass'), clicked);
  if (id.startsWith('cache-') || id === 'skip-cache') return commit(['cache', id === 'skip-cache' ? null : id.slice(6)]);
  if (id.startsWith('draft-') || id === 'skip-draft') return commit(['draft', id === 'skip-draft' ? null : id.slice(6)]);
  if (clicked.dataset.stockSlot) return commit(['buy', clicked.dataset.stockSlot]);
  if (id === 'read-story') return sheet('story-reader', vm.title,
    `<div class="climb-reader" tabindex="0">${(vm.phase === 'shop' ? [...vm.paragraphs, deliveryText(state, t)] : vm.paragraphs).map(p).join('')}</div>`, '', clicked);
  const card = vm.cards.find(card => card.direct && card.id === id);
  if (!card?.playable) return;
  if (card.group !== undefined) { group = card.group; render(); return focusBoard(group ? 'back' : 'event-choices'); }
  if (card.picker) return choose({ ...card.picker, title: card.name }, null, clicked);
  if (card.op) return propose(card.op, card.name, clicked);
});
render();
