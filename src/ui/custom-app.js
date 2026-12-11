import { LEGACY_DIG_PRINTING, SABOTEUR_DIG_PRINTING } from '../worlds/minigame-printings.js';
import { FORGE_OVERHEAT } from '../engine/forge-overheat.js';
import { KILN_CUP_DUEL } from '../engine/kiln-cup-duel.js';
import { waitForSaveTurn } from './storage.js';
import { handleMinigameControl, hasMinigameJournal, minigameAnnouncement, minigameControl, miningFocus, minigameRules, minigameReceiptText, minigameText } from './minigame-view.js';
import { rewardDetailCopy, rewardDetailMarkup } from './reward-detail.js';
import { createCustomRun, currentCustomEvent, customCupPrize, customMinigameEntry, customMinigameUpgrades, customStock, dispatchCustom,
  formatLabSummary, isInstantPlaytest, previewCustomPlay, resolveCustomDiscovery, resolveCustomOp,
  SANDBOX_MIX_SCHEMA, SANDBOX_MIX_RULES, summarizeLabRun } from '../engine/custom-run.js';
import { encounterPrinting } from '../worlds/encounter-catalog.js';
import { LAB_CATALOG } from '../worlds/lab-catalog.js';
import { TRAVELER_JOBS, TRAVELER_JOB_CATALOG } from '../worlds/traveler-jobs.js';
import { CUSTOM_SAVE_KEY, openCoordinatedCustomSlot, readCustomSlot } from './custom-storage.js';
import { deriveCombatImpact } from './combat-impact.js';
import { aimBattleStage, mountBattleTiles, paintBattleForecast } from './battle-stage-view.js';
import { syncTravelerStandees } from './battle-standees.js';
import { mountTravelerPersona } from './traveler-persona.js';
import { combatPaceMarkup, mountCombatPace, paintCombatPacePreferences } from './combat-pace.js';
import { appearanceMarkup, paintTravelerPreferences, travelerTranslator } from './traveler-copy.js';
import { mountCombatImpact } from './combat-impact-view.js';
import { mountInspector } from './components/inspector.js';
import { cardDetail, esc } from './components/primitives.js';
import { customTranslator } from './custom-copy.js';
import { customForecast, customMarkup, customModel, customPicker, customSetup, deliveryText } from './custom-view.js';
import { floorPackButton, floorPackMarkup, floorPackTitle } from './floor-pack-view.js';
import { LOCALE_KEY, loadLocale, saveLocale } from './i18n.js';
import { labLanguage, labTranslator } from './lab-copy.js';
import { copyLabText, labCombatPreview, labToggleText, paintLabDoom, paintLabHeld } from './lab-view.js';
import { applyPreset, canStartMix, canStartSandbox, encounterDetails, filterPool, initialPool, runPoolButton, runPoolMarkup, syncPool } from './sandbox-pool-view.js';
import { sandboxText, sandboxTranslator } from './sandbox-pool-copy.js';
import { isSandboxRun, sandboxCombatPreview } from './sandbox-run-view.js';
import { bindInteraction, dropStates } from './interaction.js';
import { mountTargetingArrow } from './overlay-arrow.js';
import { eraCombatPreview, paintDelta } from './worlds-era-view.js';
import { eraText } from './worlds-era-story.js';
import { button, combatContext } from './worlds-view.js';

import { portalTranslator } from './portal-copy.js';
import { CAMP_HREF, CUSTOM_HREF, SANDBOX_HREF, campReturnHref, resolveCustomEntry } from './portal-routes.js';

const root = document.querySelector('#game');
let storage;
try { storage = window.localStorage; } catch { /* Report unavailable saving. */ }
let { raw: initialBytes, run: { state, recovery = false } } = readCustomSlot(storage);
let failed = initialBytes === undefined, saving = false, departing = false, setup, slot, renderedHash, closingToSettings;
let locale = loadLocale(storage, navigator), t = customTranslator(locale), pt = portalTranslator(locale);
let pool = initialPool(), hero = 'warrior', seed = '', page = 0, group = false;
const mix = { enabled: false, jobIds: TRAVELER_JOBS.map(job => job.id).sort(), includeLocal: true };
const lab = { mechanicIds: [], openingSamples: false, curseStress: false };
let drawerOpen = false;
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
let battlePointer = false, deferredPersona = false;
const appearance = mountTravelerPersona(storage, window, () => {
  paintTravelerPreferences(root, appearance, locale);
  syncTravelerStandees(root, appearance.persona, { deferBattle: battlePointer });
  deferredPersona = battlePointer;
});
const pace = mountCombatPace(storage, window, () => paintCombatPacePreferences(root, pace, locale));
const impacts = mountCombatImpact(root, { getPace: () => pace.pace });
const arrow = mountTargetingArrow(root);
const inspector = mountInspector(root.querySelector('.inspector'), () => vm, id => control(id)?.focus({ preventScroll: true }));
const p = value => `<p>${esc(value)}</p>`;
let awaitingPublication = false;
const blocked = () => awaitingPublication || saving || departing || conflict.open;
const readBytes = () => {
  try { return storage?.getItem(CUSTOM_SAVE_KEY); } catch { return undefined; }
};
const route = () => resolveCustomEntry({
  hash: location.hash, runId: state?.runId, revision: state?.revision,
  customStatus: recovery || initialBytes === undefined ? 'corrupt' :
    state?.scene.kind === 'result' ? (isInstantPlaytest(state) ? 'playtest-receipt' : 'terminal') : state ? 'active' : 'empty',
});

function reverify({ localeChanged = false } = {}) {
  if (blocked()) return;
  const changed = readBytes() !== initialBytes;
  if (!changed && !localeChanged && renderedHash === location.hash) return;
  const focus = (modal.open ? opener : document.activeElement)?.dataset.control;
  closingToSettings = false;
  modal.close();
  root.querySelector('.inspector').close();
  confirm = picker = opener = null;
  if (changed) {
    ({ raw: initialBytes, run: { state, recovery = false } } = readCustomSlot(storage));
    failed = initialBytes === undefined;
    slot = undefined;
    page = 0;
    group = false;
    narrative = undefined;
    live.textContent = '';
  }
  if (localeChanged) locale = loadLocale(storage, navigator);
  render();
  focusBoard(focus);
}

function resume() {
  history.replaceState(null, '', CUSTOM_HREF);
  render();
  focusBoard();
}

function render() {
  const entry = route();
  if (entry.kind === 'redirect') {
    departing = true;
    return location.replace(entry.href);
  }
  setup = entry.kind === 'sandbox';
  // Bare entry uses the building URL only when there is no run to resume or receipt to show.
  if (setup && !location.hash) history.replaceState(null, '', SANDBOX_HREF);
  renderedHash = location.hash;
  if (vm) input.clear();
  previewCache.clear();
  impacts.clear();
  arrow.hide();
  t = customTranslator(locale);
  pt = portalTranslator(locale);
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  document.title = `SGStory — ${t('campaign')}`;
  vm = customModel(setup ? null : state, locale, group);
  root.dataset.phase = bands.dataset.phase = vm.phase;
  bands.dataset.band = vm.band;
  root.dataset.world = vm.palette;
  bands.toggleAttribute('data-f20-entry', setup);
  bands.toggleAttribute('data-card-lab', !setup && Boolean(state?.lab));
  root.toggleAttribute('data-sandbox-run', !setup && isSandboxRun(state));
  root.toggleAttribute('data-sandbox-mix', !setup && state?.schema === SANDBOX_MIX_SCHEMA);
  const scroller = setup ? '.portal-body' : vm.phase === 'shop' ? '.climb-story' : null;
  const scroll = scroller && bands.querySelector(scroller)?.scrollTop;
  const filterState = [...bands.querySelectorAll('[data-source-filter]')].map(select => select.value);
  const folds = [...bands.querySelectorAll('.sandbox-picker details')].map(detail => detail.open);
  bands.innerHTML = setup ? customSetup(locale, { pool, hero, seed, panel: entry.panel, state, failed, lab, drawerOpen, mix }) :
    customMarkup(state, vm, { page, narrative: narrative?.(t, locale) });
  if (setup) {
    bands.querySelectorAll('.sandbox-picker details').forEach((detail, i) => { detail.open = Boolean(folds[i]); });
    bands.querySelectorAll('[data-source-filter]').forEach((select, i) => {
      if (filterState[i]) { select.value = filterState[i]; filterPool(select); }
    });
    updatePool();
  }
  if (scroll != null) bands.querySelector(scroller).scrollTop = scroll;
  mountBattleTiles(bands, vm);
  syncTravelerStandees(bands, appearance.persona);
  notice.textContent = failed ? t('saveFailed') : '';
  notice.hidden = !failed;
}
function focusBoard(id) {
  const heading = bands.querySelector('h1, .battle-heading');
  if (heading) heading.tabIndex = -1;
  (id && control(id) && !control(id).disabled ? control(id) : heading)?.focus({ preventScroll: true });
}
function sheet(id, title, content, foot = '', origin, cancelLabel = t(foot ? 'cancel' : 'close')) {
  if (!modal.open) opener = origin ?? document.activeElement;
  input.clear();
  modal.dataset.sheet = id;
  modal.innerHTML = `<header><h2 id="worlds-sheet-title">${esc(title)}</h2></header><div class="drawer-content">${content}</div>
    <footer>${button('close-sheet', esc(cancelLabel), 'autofocus')}${foot}</footer>`;
  if (!modal.open) modal.showModal();
  else modal.querySelector('[autofocus]').focus({ preventScroll: true });
}
modal.addEventListener('close', () => {
  if (modal.open) return;
  const origin = opener;
  const restoreSettings = !conflict.open && closingToSettings;
  closingToSettings = false;
  opener = confirm = picker = null;
  if (restoreSettings) {
    settings(origin);
    modal.querySelector(`[data-control="${restoreSettings}"]`)?.focus({ preventScroll: true });
  } else if (!conflict.open) {
    if (origin?.isConnected) origin.focus({ preventScroll: true });
    else if (origin?.dataset.control) focusBoard(origin.dataset.control);
  }
});
const ask = (id, title, content, act, origin, label = t('confirm')) => {
  confirm = act;
  sheet(id, title, content, button('confirm-custom', esc(label)), origin);
};
function inspectReward(verb, selection, origin) {
  const op = [verb, selection];
  if (!resolveCustomOp(state, op).allowed) return;
  const stock = verb === 'buy' ? customStock(state).find(offer => offer.slot === selection) :
    { id: selection, kind: verb === 'draft' ? 'card' : 'relic' };
  const { id, kind, price } = stock;
  const view = kind === 'card' ? vm.print({ id, cardId: id }) : vm.item(id);
  const copy = rewardDetailCopy(verb, locale);
  ask(`${verb}-confirm`, copy.title, rewardDetailMarkup(view, { kind, locale, price, gold: state.gold }),
    () => commit(op), origin, copy.confirm);
}
function showConflict() {
  closingToSettings = false;
  input.clear();
  modal.close();
  conflict.innerHTML = `<header><h2 id="save-conflict-title">${esc(t('saveConflictTitle'))}</h2></header>
    <p id="save-conflict-body">${esc(t('saveConflictBody'))}</p><footer>${button('reload-save', esc(t('reloadSave')), 'data-reload-save autofocus')}</footer>`;
  conflict.showModal();
}
conflict.addEventListener('cancel', event => event.preventDefault());
conflict.addEventListener('keydown', event => { if (event.key === 'Escape') event.preventDefault(); });
for (const type of ['pointerdown', 'click', 'keydown', 'cancel']) root.addEventListener(type, event => {
  if (!saving && !departing) return;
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

// Capture the exact bytes accepted by our writer, not a subsequent tab's
// publication that might already be visible when its IDB turn completes.
let publishedBytes;
const writerStorage = storage && {
  getItem: key => storage.getItem(key),
  setItem(key, bytes) { storage.setItem(key, bytes); publishedBytes = bytes; },
};
async function persist(next, { replace = false, op, facts = [], text, old } = {}) {
  if (blocked()) return;
  if (readBytes() !== initialBytes) return showConflict();
  saving = true;
  root.setAttribute('data-save-pending', '');
  try {
    slot ??= await openCoordinatedCustomSlot(writerStorage, exclusive, initialBytes);
    const saved = await slot.commit(next, undefined, undefined, { replace });
    if (saved === 'stale') return showConflict();
    if (saved !== 'saved') {
      failed = true;
      notice.textContent = t('saveFailed');
      notice.hidden = false;
      if (setup) updatePool();
      return;
    }
    initialBytes = publishedBytes;
    if (next.scene.kind === 'result' && !isInstantPlaytest(next)) {
      state = next;
      departing = true;
      return location.replace(campReturnHref(next.runId, next.revision));
    }
    const action = op?.[0] === 'end' ? { type: 'END_TURN' } : { type: 'PLAY_CARD', cardInstanceId: op?.[1], targetId: op?.[2] };
    const impact = old && deriveCombatImpact(combatContext(state), next.scene.kind === 'fight' ? combatContext(next) : {
      phase: next.scene.result === 'defeat' ? 'defeat' : next.scene.result === 'withdrawn' ? 'result' : 'victory', player: { hp: next.hp },
    }, { action, facts });
    const focus = modal.open ? opener : document.activeElement;
    closingToSettings = false;
    modal.close();
    opener = null;
    state = next;
    if (setup) history.replaceState(null, '', CUSTOM_HREF);
    recovery = failed = group = false;
    page = 0;
    narrative = text;
    render();
    focusBoard(miningFocus(...(op ?? [])) ?? focus?.dataset.control);
    live.textContent = next.scene.kind === 'minigame' ? minigameAnnouncement(next.scene, locale) :
      next.minigameReceipt ? minigameReceiptText(next.minigameReceipt, locale) : [text?.(t, locale), ...facts.filter(f => f.key === 'eraCurseCleared').map(f => t(f.key))].filter(Boolean).join(' ');
    if (impact) impacts.play(impact, old, t, action.targetId);
  } finally {
    saving = false;
    root.removeAttribute('data-save-pending');
    void refreshExternal({ localeChanged: locale !== loadLocale(storage, navigator) });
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
  const combatAction = state.scene.kind === 'fight' && ['play', 'end'].includes(op[0]);
  const old = combatAction ? impacts.capture(op[0] === 'play' ? op[1] : null) : null;
  void persist(dispatchCustom(state, result.command, fact => facts.push(fact)), { op, facts, text, old });
}
function start(origin, printingId) {
  if (!setup || failed || (!printingId && !canStartSandbox(pool)) || !canStartMix(mix)) return;
  const begin = () => {
    // Resolve exactly once, after any replacement confirmation.
    const runId = crypto.getRandomValues(new Uint32Array(4)).join('-');
    const typed = seed.trim();
    const number = Number(typed);
    const resolved = typed ? (/^(?:0|-?[1-9]\d*)$/.test(typed) && Number.isSafeInteger(number) ? number : typed) : crypto.getRandomValues(new Uint32Array(1))[0];
    const { jobIds, includeLocal } = mix;
    const mixed = mix.enabled ? { schema: SANDBOX_MIX_SCHEMA, rules: SANDBOX_MIX_RULES,
      jobCatalog: TRAVELER_JOB_CATALOG, loot: { jobIds, includeLocal } } : {};
    const selection = printingId ? { normal: [], elite: [], event: [printingId], boss: [] } : pool;
    void persist(createCustomRun({ runId, heroId: hero, seed: resolved, pool: selection, lab, ...mixed },
      { instantPlaytest: Boolean(printingId) }), { replace: !!state || recovery });
  };
  if (state || recovery) ask('replace-custom', pt('replaceCustomTitle'), p(pt('replaceCustom')), begin, origin);
  else begin();
}
function settings(origin) {
  const languages = `<div><h3>${esc(travelerTranslator(locale)('language'))}</h3>
    <div class="settings-languages">${['zh', 'en'].map(id => button(`lang-${id}`, id === 'zh' ? '中文' : 'EN',
    `lang="${id === 'zh' ? 'zh-CN' : 'en'}" aria-pressed="${id === locale}"`)).join('')}</div></div>`;
  const preferences = appearanceMarkup(appearance, locale) + combatPaceMarkup(pace, locale);
  sheet('preferences', t('settings'), languages + preferences + p(state ? t('seedLabel', state.seed) : t('noSeed')) +
    (!setup ? (isSandboxRun(state) ? runPoolButton(locale) : floorPackButton(locale)) + (state.lab ? button('lab-summary', esc(labTranslator(locale)('summary')), 'aria-haspopup="dialog"') : '') +
      button('suspend-custom', esc(pt('suspendCustom'))) + button('abandon', esc(pt('abandonCustom')), 'aria-haspopup="dialog"') : ''), '', origin);
}
function labSummary(origin) {
  const title = labTranslator(locale)('summary');
  const summary = formatLabSummary(summarizeLabRun(state), labLanguage(locale));
  if (modal.dataset.sheet === 'preferences' && modal.open) closingToSettings = 'lab-summary';
  sheet('lab-summary', title, `<textarea class="lab-summary-text" aria-label="${esc(title)}" readonly>${esc(summary)}</textarea>
    <p data-lab-copy-status role="status"></p>`, button('copy-lab', esc(labTranslator(locale)('copy'))), origin, t('close'));
}
async function copySummary() {
  const status = modal.querySelector('[data-lab-copy-status]');
  const text = modal.querySelector('textarea').value;
  const lt = labTranslator(locale);
  const copied = await copyLabText(modal, text);
  status.textContent = lt(copied ? 'copied' : 'copyFailed');
}
function floorPack(origin) {
  const info = { ids: state.packIds, from: state.scene.kind === 'result' ? 12 : state.scene.r + Number(state.scene.kind === 'reward') };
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
  if (!previewCache.has(key)) previewCache.set(key, vm.sandbox ? sandboxCombatPreview(state, vm, card, id) : state.lab ? labCombatPreview(state, vm, card, id) :
    eraCombatPreview(state, card, id, locale, previewCustomPlay));
  return previewCache.get(key);
}
function roomForecast(card, id) {
  if (!card) return t('gesture');
  if (card.verb === 'attack' && id) return customForecast(state, locale, ['attack', id]).join(' · ');
  return card.disabledReason || card.forecast?.join(' · ') || (id && `${card.name} → ${vm.entities.find(entity => entity.id === id)?.name}`) || card.micro || t('aimTarget');
}
function paint(gesture, hoverCard, hoverTarget) {
  // Re-verification can clear input on the old combat DOM after the slot was deleted.
  const combat = vm.phase === 'combat', dragging = gesture.mode === 'dragging', isLab = combat && state?.lab;
  const card = vm.cards.find(card => card.id === (dragging ? gesture.cardId : gesture.selectedId));
  selected = gesture.mode === 'idle' ? card : null;
  const drops = dropStates(gesture, vm);
  const activeId = dragging ? gesture.activeId : null;
  const focus = hoverTarget ?? document.activeElement?.dataset.targetId;
  const source = card ?? hoverCard;
  const aimed = source?.legalTargets?.includes(focus) ? focus : isLab || source?.legalTargets?.length === 1 ? source?.legalTargets?.[0] : null;
  const quote = combat && preview(source, dragging ? activeId : aimed);
  const reactions = isLab && (quote ?? preview(source, aimed))?.handReactions;
  let active, origin;
  for (const node of bands.querySelectorAll('[data-target-id]')) {
    const id = node.dataset.targetId;
    node.dataset.dropState = drops[id] ?? 'idle';
    if (id === activeId) active = node;
    if (combat) paintDelta(node, quote?.targetDeltas[id]);
    if (isLab) paintLabDoom(node, vm.enemies.find(enemy => enemy.id === id), quote?.targetDeltas[id], locale);
  }
  for (const node of bands.querySelectorAll('[data-card-id]')) {
    const match = node.dataset.cardId === card?.id;
    if (match) origin = node;
    node.setAttribute('aria-pressed', String(match));
    node.dataset.cardState = !match ? 'idle' : gesture.armed ? 'armed' : dragging ? 'dragging' : 'selected';
    if (match && gesture.armed) node.dataset.armed = 'true';
    else delete node.dataset.armed;
    if (isLab) paintLabHeld(node, reactions?.find(reaction => reaction.instanceId === node.dataset.cardId));
  }
  if (combat) {
    paintBattleForecast(bands, { card: source, preview: quote, cost: quote?.costLine || source?.hpForecast,
      tone: quote?.tone, details: selected, armed: gesture.armed });
    return aimBattleStage(bands, arrow, gesture, origin, active, quote);
  }
  const lane = bands.querySelector('[data-forecast-lane="mechanics"]');
  if (lane) lane.textContent = roomForecast(card, activeId ?? gesture.hoveredId);
  if (!dragging || !origin) return arrow.hide();
  const bounds = bands.querySelector('.stage').getBoundingClientRect();
  const ink = [...bands.querySelectorAll('.worlds-arrival, .climb-story, [data-forecast-lane]')]
    .filter(node => !node.closest('[hidden]')).map(node => node.getBoundingClientRect());
  const { x, y } = gesture.point;
  const pointer = { left: x - 26, right: x + 26, top: y - 26, bottom: y + 26 };
  arrow.show(center(origin.getBoundingClientRect()), active ? center(active.getBoundingClientRect()) : gesture.point,
    null, bounds, [...ink, pointer], ink);
}
const input = bindInteraction(root, {
  getContext: () => vm, inputBlocked: blocked, cancelOnSecondContact: true,
  onChange(gesture) {
    if (vm?.phase === 'combat' && gesture.mode === 'dragging' &&
        bands.querySelector('.battle-stage .battlefield:not([data-stage-aiming])')) impacts.clear();
    battlePointer = vm.phase === 'combat' && gesture.mode !== 'idle';
    if (!battlePointer && deferredPersona) {
      deferredPersona = false;
      syncTravelerStandees(bands, appearance.persona);
    }
    paint(gesture);
  },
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
    const card = vm.cards.find(card => card.id === id);
    if (vm.phase === 'combat') paintBattleForecast(bands, { card, preview: preview(card, entity), details: selected });
    else if (lane) lane.textContent = roomForecast(card, entity);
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
  if (!vm || blocked() || modal.open || event.buttons) return;
  const target = event.target.closest('[data-target-id]');
  if (vm.phase === 'combat' && (state.lab || vm.sandbox)) {
    const tile = event.target.closest('.hand [data-card-id]');
    if (tile || target) paint({ mode: 'idle', selectedId: selected?.id },
      tile && vm.cards.find(card => card.id === tile.dataset.cardId), target?.dataset.targetId);
    return;
  }
  if (vm.phase === 'combat' && target && selected) {
    paint({ mode: 'idle', selectedId: selected.id });
    return;
  }
  if (!vm.entities.length) return;
  const tile = event.target.closest('.worlds-hand [data-card-id], .worlds-hand [data-control]');
  const card = tile && vm.cards.find(card => card.id === (tile.dataset.cardId ?? tile.dataset.control));
  if (card) bands.querySelector('[data-forecast-lane="mechanics"]').textContent = roomForecast(card, card.legalTargets?.[0]);
});

for (const type of ['focusout', 'pointerout']) bands.addEventListener(type, event => {
  if (vm?.phase !== 'combat' || !(state.lab || vm.sandbox) || blocked() || modal.open || event.buttons || selected) return;
  const tile = event.target.closest('.hand [data-card-id]');
  if (tile && !tile.contains(event.relatedTarget)) paint({ mode: 'idle' });
});
const updatePool = () => syncPool(bands, pool, lab, locale, failed, mix);
function updatePrintings(kind, ids, enabled) {
  pool = { ...pool, [kind]: enabled ? [...new Set([...pool[kind], ...ids])] : pool[kind].filter(id => !ids.includes(id)) };
  updatePool();
}
root.addEventListener('input', event => { if (event.target.id === 'custom-seed') seed = event.target.value; });
root.addEventListener('change', event => {
  if (event.target.id === 'custom-hero') hero = event.target.value;
  if (!setup || blocked()) return;
  const { labSetting, sourceFilter, printing } = event.target.dataset;
  if (Object.hasOwn(lab, labSetting)) {
    lab[labSetting] = event.target.checked;
    updatePool();
  }
  if (sourceFilter) filterPool(event.target);
  if (printing) updatePrintings(encounterPrinting(printing).kind, [printing], event.target.checked);
});
bands.addEventListener('toggle', event => {
  if (event.target.matches('.lab-drawer')) drawerOpen = event.target.open;
}, true);
root.addEventListener('click', event => {
  const clicked = event.target.closest('[data-control]'), id = clicked?.dataset.control;
  if (!id) return;
  if (id === 'reload-save') return location.reload();
  if (!vm || blocked()) return;
  if (clicked.dataset.paceChoice && modal.open && modal.contains(clicked)) {
    return pace.select(clicked.dataset.paceChoice);
  }
  if (clicked.dataset.personaChoice && modal.open && modal.contains(clicked)) {
    return appearance.select(clicked.dataset.personaChoice);
  }
  if (renderedHash !== location.hash) return void refreshExternal();
  if (readBytes() !== initialBytes) return showConflict();
  if (id.startsWith('lang-')) {
    locale = id.slice(5);
    saveLocale(storage, locale);
    render();
    return settings();
  }
  if (!setup && state) {
    const gameId = customMinigameEntry(state);
    const submit = (...action) => commit(action);
    const entrySheet = minigameControl(gameId, 'entry');
    const startId = minigameControl(gameId, 'start');
    if (gameId && id === minigameControl(gameId, 'enter') && !modal.open) {
      const details = gameId === KILN_CUP_DUEL ? { prize: customCupPrize(state) } :
        gameId === FORGE_OVERHEAT ? { upgrades: customMinigameUpgrades(state).length } : {};
      return sheet(entrySheet, minigameText('title', locale, gameId), minigameRules(gameId, locale, details),
        button(startId, esc(minigameText('start', locale, gameId))), clicked);
    }
    if (gameId && id === startId && modal.open && modal.dataset.sheet === entrySheet) return submit('mg-start', gameId);
    if (id === 'forge-confirm-leave' && modal.open && modal.dataset.sheet === 'forge-leave') return submit('mg-forfeit');
    if (handleMinigameControl(clicked, state.scene.gameId ?? state.minigameReceipt?.gameId, { view: state.scene.view, receipt: state.minigameReceipt, locale, modal, sheet, submit })) return;
    if (isInstantPlaytest(state) && state.scene.kind === 'result' && !modal.open) {
      if (id === minigameControl(state.minigameReceipt.gameId, 'picker')) {
        history.replaceState(null, '', SANDBOX_HREF);
        render();
        return focusBoard();
      }
      if (id === minigameControl(state.minigameReceipt.gameId, 'again')) return ask('replace-custom', pt('replaceCustomTitle'), p(pt('replaceCustom')), () => {
        const { heroId, lab, schema, rules, jobCatalog, loot } = state;
        const pool = { ...state.pool, event: state.pool.event.map(id => id === LEGACY_DIG_PRINTING ? SABOTEUR_DIG_PRINTING : id) };
        let nextSeed, runId;
        do { [nextSeed] = crypto.getRandomValues(new Uint32Array(1)); } while (nextSeed === state.seed);
        do { runId = crypto.getRandomValues(new Uint32Array(4)).join('-'); } while (runId === state.runId);
        const mixed = loot ? { schema, rules, jobCatalog, loot } : {};
        void persist(createCustomRun({ runId, heroId, seed: nextSeed, pool, lab, ...mixed }, { instantPlaytest: true }), { replace: true });
      }, clicked);
    }
  }
  if (id === 'settings') return settings(clicked);
  if (id === 'lab-summary' && state?.lab) return labSummary(clicked);
  if (id === 'copy-lab' && modal.open && modal.dataset.sheet === 'lab-summary') return void copySummary();
  if (id === 'floor-pack' && !setup && !vm.sandbox) return floorPack(clicked);
  if (id === 'run-encounter-pool' && !setup && vm.sandbox) {
    if (modal.open && modal.dataset.sheet === 'preferences') closingToSettings = id;
    return sheet(id, sandboxTranslator(locale)('runPool'), runPoolMarkup(state.pool, locale, state.loot), '', clicked);
  }
  if (id === 'close-sheet') return modal.close();
  if (id === 'confirm-custom' && modal.open) return confirm?.();
  if (id === 'pick-done' && modal.open && picker) return propose(picker.op, picker.spec.title, clicked);
  if (id.startsWith('pick-') && modal.open && picker) {
    const option = picker.options[Number(id.slice(5))];
    if (option) choose(picker.spec, option.selection, clicked);
    return;
  }
  if (id === 'suspend-custom' && !setup) return location.assign(CAMP_HREF);
  if (id === 'abandon' && !setup && modal.open && modal.dataset.sheet === 'preferences') {
    closingToSettings = 'abandon';
    confirm = () => commit(['abandon']);
    const warning = state.scene.kind === 'minigame' ? p(minigameText('loss', locale, state.scene.gameId)) : '';
    return sheet('abandon', pt('abandonCustom'), p(pt('abandonPrompt')) + warning,
      button('confirm-custom', esc(pt('confirmAbandon'))), clicked, pt('keepPlaying'));
  }
  if (setup) {
    if (id === 'resume-custom' && route().panel === 'resume') return resume();
    if (id === 'start-custom') return start(clicked);
    if (clicked.dataset.playPrinting) return start(clicked, clicked.dataset.playPrinting);
    if (clicked.dataset.mixSetting) {
      const key = clicked.dataset.mixSetting;
      if (key === 'enabled' || key === 'includeLocal') mix[key] = !mix[key];
      else mix.jobIds = mix.jobIds.includes(key) ? mix.jobIds.filter(id => id !== key) : [...mix.jobIds, key].sort();
      return updatePool();
    }
    if (clicked.dataset.mechanicPack) {
      const pack = clicked.dataset.mechanicPack;
      const selected = lab.mechanicIds.includes(pack);
      if (!lab.mechanicIds.length) {
        lab.openingSamples = true;
        bands.querySelector('[data-lab-setting="openingSamples"]').checked = true;
      }
      lab.mechanicIds = LAB_CATALOG.mechanicIds.filter(id => id === pack ? !selected : lab.mechanicIds.includes(id));
      clicked.setAttribute('aria-pressed', String(!selected));
      bands.querySelector('[data-lab-toggle]').textContent = labToggleText(lab, locale);
      updatePool();
    }
    if (clicked.dataset.preset) {
      pool = applyPreset(pool, clicked.dataset.preset, clicked.dataset.presetAction === 'add');
      updatePool();
    }
    if (id === 'pool-select' || id === 'pool-clear') {
      const group = clicked.closest('[data-pool-kind]');
      const ids = [...group.querySelectorAll('[data-pool-source]:not([hidden]) [data-printing]')].map(input => input.dataset.printing);
      updatePrintings(group.dataset.poolKind, ids, id === 'pool-select');
    }
    if (id === 'encounter-details') {
      const printing = encounterPrinting(clicked.dataset.encounterDetails);
      return sheet(id, sandboxText(printing.title, locale), encounterDetails(printing, locale), '', clicked);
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
  if (id === 'skip-cache' || id === 'skip-draft') return commit([id.slice(5), null]);
  if (id.startsWith('cache-')) return inspectReward('cache', id.slice(6), clicked);
  if (id.startsWith('draft-')) return inspectReward('draft', id.slice(6), clicked);
  if (clicked.dataset.stockSlot) return inspectReward('buy', clicked.dataset.stockSlot, clicked);
  if (id === 'read-story') return sheet('story-reader', vm.title,
    `<div class="climb-reader" tabindex="0">${(vm.sandbox && ['shop', 'endpoint'].includes(vm.phase) ? [...vm.paragraphs, ...vm.endpointLines] :
      vm.phase === 'shop' ? [...vm.paragraphs, deliveryText(state, t)] : vm.paragraphs).map(p).join('')}</div>`, '', clicked);
  const card = vm.cards.find(card => card.direct && card.id === id);
  if (!card?.playable) return;
  if (card.group !== undefined) { group = card.group; render(); return focusBoard(group ? 'back' : 'event-choices'); }
  if (card.picker) return choose({ ...card.picker, title: card.name }, null, clicked);
  if (card.op) return propose(card.op, card.name, clicked);
});
const revealSensitive = () => state?.scene.kind === 'minigame' || Boolean(state?.minigameReceipt);
async function refreshExternal(options) {
  if (blocked()) return;
  const next = readBytes();
  if (next !== initialBytes && (revealSensitive() || hasMinigameJournal(next))) {
    await waitForSaveTurn(CUSTOM_SAVE_KEY);
    if (next !== readBytes()) return refreshExternal(options);
  }
  reverify(options);
}

window.addEventListener('storage', ({ key }) => {
  if (key === null || key === CUSTOM_SAVE_KEY || key === LOCALE_KEY) void refreshExternal({ localeChanged: key !== CUSTOM_SAVE_KEY });
});
window.addEventListener('hashchange', () => void refreshExternal());
window.addEventListener('pageshow', ({ persisted }) => {
  if (persisted) departing = false;
  void refreshExternal({ localeChanged: persisted && locale !== loadLocale(storage, navigator) });
});
if (revealSensitive()) {
  awaitingPublication = true;
  void waitForSaveTurn(CUSTOM_SAVE_KEY).then(() => {
    awaitingPublication = false;
    if (readBytes() !== initialBytes) void refreshExternal();
    else render();
  });
} else render();
