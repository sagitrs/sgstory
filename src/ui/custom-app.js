import { LEGACY_DIG_PRINTING, SABOTEUR_DIG_PRINTING } from '../worlds/minigame-printings.js';
import { FORGE_OVERHEAT } from '../engine/forge-overheat.js';
import { G1c, isCupGameId, P2 } from '../engine/cup-version.js';
import { SANDBOX_SCHEMA_V2, SANDBOX_DEAL_RULES_V2 } from '../engine/sandbox-deal.js';
import { mountSandboxTable } from './sandbox-table.js';
import { sandboxRunPackages } from './table-packages.js';
import { waitForDualSaveTurn } from './storage.js';
import { handleMinigameControl, minigameAnnouncement, minigameControl, miningFocus, minigameRules, minigameReceiptText, minigameText } from './minigame-view.js';
import { rewardDetailCopy, rewardDetailMarkup } from './reward-detail.js';
import { createCustomRun, currentCustomEvent, customCupPrize, customMinigameEntry, customMinigameUpgrades, customStock, dispatchCustom,
  formatLabSummary, isInstantPlaytest, previewCustomPlay, resolveCustomDiscovery, resolveCustomOp,
  isMix, isSandboxV2, renewCustomRun, SANDBOX_MIX_SCHEMA_V2, SANDBOX_MIX_RULES_V2, summarizeLabRun } from '../engine/custom-run.js';
import { encounterPrinting } from '../worlds/encounter-catalog.js';
import { LAB_CATALOG } from '../worlds/lab-catalog.js';
import { getTravelerJob, TRAVELER_JOB_CATALOG } from '../worlds/traveler-jobs.js';
import { CUSTOM_SAVE_KEY, CUSTOM_SAVE_KEY_V2, openCustomSlot, readCustomSlot } from './custom-storage.js';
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
import { customForecast, customMarkup, customModel, customPicker, customSetup, deliveryText, expertMarkup, separateSave } from './custom-view.js';
import { floorPackButton, floorPackMarkup, floorPackTitle } from './floor-pack-view.js';
import { LOCALE_KEY, loadLocale, saveLocale } from './i18n.js';
import { labLanguage, labTranslator } from './lab-copy.js';
import { copyLabText, labCombatPreview, labConfigText, labToggleText, paintLabDoom, paintLabHeld } from './lab-view.js';
import { applyPreset, encounterDetails, filterPool, poolSummary, runPoolButton, runPoolMarkup, syncPool } from './sandbox-pool-view.js';
import { formatSourceLine } from './sandbox-source.js';
import { sandboxText, sandboxTranslator } from './sandbox-pool-copy.js';
import { isSandboxRun, sandboxCombatPreview } from './sandbox-run-view.js';
import { bindInteraction, dropStates } from './interaction.js';
import { mountTargetingArrow } from './overlay-arrow.js';
import { eraCombatPreview, paintDelta } from './worlds-era-view.js';
import { eraText } from './worlds-era-story.js';
import { button, combatContext } from './worlds-view.js';
import { portalTranslator } from './portal-copy.js';
import { CAMP_HREF, CUSTOM_HREF, SANDBOX_HREF, campReturnHref, resolveCustomEntry } from './portal-routes.js';
import { SANDBOX_LANES, createLaneDrafts, projectStart, setCupVersion } from './sandbox-lanes.js';
import { contextModel } from './context-model.js';
import { mountPresentationLife } from './presentation-life.js';
import { releasePanelModel, renderReleasePanel } from './release-panel.js';

export const HOST_MODE = 'custom';
export const HOST_STYLES = [
  './src/ui/styles/main.css', './src/ui/styles/worlds.css', './src/ui/styles/battle-stage.css',
  './src/ui/styles/minigame.css', './src/ui/styles/sandbox-entry.css', './src/ui/styles/lifecycle.css',
  './src/ui/styles/context.css',
];

export function createHostTemplate() {
  return `<div class="bands"></div><p class="notice" role="status" hidden></p>
  <p class="sr-only" data-testid="story-live" role="status" aria-live="polite"></p>
  <dialog class="drawer worlds-sheet" aria-labelledby="worlds-sheet-title"></dialog>
  <dialog class="inspector" aria-labelledby="inspector-title"></dialog>
  <dialog class="drawer save-conflict" aria-labelledby="save-conflict-title"></dialog>`;
}

// The inspector predates AbortSignal support. Bind its dialog listeners to this mount.
function scopedDialog(dialog, scope) {
  return {
    addEventListener: (...args) => scope.listen(dialog, ...args),
    querySelector: selector => dialog.querySelector(selector),
    querySelectorAll: selector => dialog.querySelectorAll(selector),
    get ownerDocument() { return dialog.ownerDocument; },
    get open() { return dialog.open; },
    set innerHTML(html) { dialog.innerHTML = html; },
    showModal: () => dialog.showModal(),
    close: () => dialog.close(),
  };
}

export async function mountHost({ root, route, pin, scope, navigate, publishContext, release, contextRails, life }) {
  const { signal } = scope;
  signal.throwIfAborted();
  root.classList.add('worlds', 'custom');
  root.dataset.era = '';
  if (!root.querySelector('.bands')) root.innerHTML = createHostTemplate();
  life ??= mountPresentationLife({ root, signal });
  let current = route;
  let binding, savedTurn, runSignature, previewLife;
  let frozen = false;
  const changes = [];
  let contextFrame, aimed, hover;
  const drafts = createLaneDrafts();
  const defaults = JSON.stringify(drafts);
  let draft = drafts[SANDBOX_LANES[0].id], expertOpen = false;
  let page = 0, group = false;
  let storage;
  try { storage = window.localStorage; } catch { /* Report unavailable saving. */ }
  let baseline = readCustomSlot(storage);
  let { state, recovery = false, blockReplace = false } = baseline.run;
  let failed = baseline.raw === undefined, saving = false, departing = false, setup, slot, renderedHash, closingToSettings;
  let locale = loadLocale(storage, navigator), t = customTranslator(locale), pt = portalTranslator(locale);
  let drawerOpen = false;
  let vm, selected, confirm, picker, opener, narrative, previewCache = new Map();

  const bands = root.querySelector('.bands');
  const modal = root.querySelector('.worlds-sheet');
  const conflict = root.querySelector('.save-conflict');
  const notice = root.querySelector('.notice');
  const live = root.querySelector('[data-testid="story-live"]');
  const control = id => bands.querySelector(`[data-control="${id}"]`);
  let gestureActive = false, battlePointer = false, deferredPersona = false;
  const appearance = mountTravelerPersona(storage, window, () => {
    paintTravelerPreferences(root, appearance, locale);
    syncTravelerStandees(root, appearance.persona, { deferBattle: battlePointer });
    deferredPersona = battlePointer;
  }, { signal });
  const pace = mountCombatPace(storage, window, () => paintCombatPacePreferences(root, pace, locale), { signal });
  const table = mountSandboxTable({ root, storage, life, pace, signal, locale: () => locale,
    route: () => current.routeKey, fallback: () => render() });
  scope.own(table.dispose);
  const impacts = mountCombatImpact(root, { signal, getPace: () => pace.pace });
  const arrow = mountTargetingArrow(root);
  const inspectorDialog = root.querySelector('.inspector');
  const inspector = mountInspector(scopedDialog(inspectorDialog, scope), () => vm, id => control(id)?.focus({ preventScroll: true }));
  const dialogs = [modal, inspectorDialog, conflict];
  function coverage() {
    life.setCovered('worlds-sheet', modal.open);
    life.setCovered('inspector', inspectorDialog.open);
    life.setCovered('save-conflict', conflict.open);
    contextRails?.setModal(dialogs.some(dialog => dialog.open));
  }
  for (const dialog of dialogs) scope.listen(dialog, 'close', coverage);
  scope.own(() => {
    binding?.dispose?.();
    for (const dialog of dialogs) dialog.close();
    coverage();
    arrow.hide();
    root.querySelectorAll('.targeting-arrow, [data-line-preview]').forEach(node => node.remove());
    previewLife?.abort();
    slot?.close?.();
  });
  const p = value => `<p>${esc(value)}</p>`;
  let awaitingPublication = false;
  const blocked = () => signal.aborted || awaitingPublication || saving || departing || conflict.open;
  // Once v2 exists, changes to v1 are independent of this admission.
  const matches = (next = readCustomSlot(storage)) =>
    baseline !== null && next.activeKey === baseline.activeKey && next.raw === baseline.raw;
  const resolveEntry = () => resolveCustomEntry({
    hash: current.hash, runId: state?.runId, revision: state?.revision,
    customStatus: recovery || baseline?.raw === undefined ? 'corrupt' :
      state?.scene.kind === 'result' ? (isInstantPlaytest(state) ? 'playtest-receipt' : 'terminal') : state ? 'active' : 'empty',
  });

  function reverify(next, { localeChanged = false } = {}) {
    if (blocked()) return;
    const changed = !matches(next);
    if (vm && !changed && !localeChanged && renderedHash === current.hash) return;
    const focus = (modal.open ? opener : document.activeElement)?.dataset.control;
    closingToSettings = false;
    modal.close();
    root.querySelector('.inspector').close();
    coverage();
    confirm = picker = opener = null;
    if (changed) {
      slot?.close?.();
      baseline = next;
      ({ state, recovery = false, blockReplace = false } = next.run);
      failed = baseline.raw === undefined;
      slot = undefined;
      page = 0;
      group = false;
      narrative = undefined;
      live.textContent = '';
    }
    if (changed || localeChanged) changes.length = 0;
    if (localeChanged) locale = loadLocale(storage, navigator);
    render();
    focusBoard(focus);
  }

  function syncRun() {
    if (!release?.offline?.setRun) return;
    const activeGameId = state?.scene.gameId ?? state?.minigameReceipt?.gameId;
    // Old hand-authored pools may contain a Pantheon ticket that cannot open.
    let pool = state?.pool;
    if (pool && !isSandboxV2(state) && pool.event.includes(P2)) {
      pool = { ...pool, event: pool.event.filter(id => id !== P2) };
    }
    const packages = pool ? sandboxRunPackages({ schema: state.schema, pool, activeGameId }) : [];
    const signature = JSON.stringify([state?.runId, state?.schema, state?.cupGameId, packages]);
    if (signature === runSignature) return;
    runSignature = signature;
    release.offline.setRun(['sandbox-editor', ...packages]);
  }

  function render(turn) {
    if (!turn) table.cancel();
    previewLife?.abort();
    previewLife = new AbortController();
    syncRun();
    const entry = resolveEntry();
    if (entry.kind === 'redirect') {
      bands.innerHTML = `<h1>${locale === 'zh' ? '回营' : 'Back to Camp'}</h1>`;
      return redirect(entry.href);
    }
    setup = entry.kind === 'sandbox';
    // Bare entry uses the building URL only when there is no run to resume or receipt to show.
    if (setup && !current.hash) void navigate(SANDBOX_HREF, { replace: true });
    renderedHash = current.hash;
    if (vm) input.clear();
    aimed = hover = selected = null;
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
    root.toggleAttribute('data-sandbox-mix', !setup && isMix(state));
    const scroller = setup ? '.portal-body' : vm.phase === 'shop' ? '.climb-story' : null;
    const scroll = scroller && bands.querySelector(scroller)?.scrollTop;
    const filterState = [...bands.querySelectorAll('[data-source-filter]')].map(select => select.value);
    const folds = [...bands.querySelectorAll('.sandbox-picker details')].map(detail => detail.open);
    bands.innerHTML = setup ? customSetup(locale, { draft, practice: drafts['practice-encounter'], panel: entry.panel, state, failed, blockReplace, expertOpen, drawerOpen }) :
      customMarkup(state, vm, { page, host: table.context(state), before: turn?.beforePublic.view, action: turn?.action, narrative: narrative?.(t, locale) });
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
    notice.textContent = failed && !setup ? t('saveFailed') : '';
    notice.hidden = setup || !failed;
    if (!setup && !turn && !frozen && vm.phase === 'minigame') table.cold(state);
    if (!setup && !turn) publish();
  }
  function focusBoard(id) {
    const heading = bands.querySelector('h1, .battle-heading');
    if (heading) heading.tabIndex = -1;
    (id && control(id) && !control(id).disabled ? control(id) : heading)?.focus({ preventScroll: true });
  }
  function sheet(id, title, content, foot = '', origin, cancelLabel = t(foot ? 'cancel' : 'close')) {
    if (!modal.open) opener = origin ?? document.activeElement;
    input.clear();
    if (id !== 'preferences') {
      binding?.dispose?.();
      binding = null;
    }
    modal.dataset.sheet = id;
    modal.innerHTML = `<header><h2 id="worlds-sheet-title">${esc(title)}</h2></header><div class="drawer-content">${content}</div>
      <footer>${button('close-sheet', esc(cancelLabel), 'autofocus')}${foot}</footer>`;
    if (!modal.open) { modal.showModal(); coverage(); }
    else modal.querySelector('[autofocus]').focus({ preventScroll: true });
  }
  scope.listen(modal, 'close', () => {
    if (modal.open) return;
    binding?.dispose?.();
    binding = null;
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
    coverage();
  }
  scope.listen(conflict, 'cancel', event => event.preventDefault());
  scope.listen(conflict, 'keydown', event => { if (event.key === 'Escape') event.preventDefault(); });
  for (const type of ['pointerdown', 'click', 'keydown', 'cancel']) scope.listen(root, type, event => {
    if (!saving && !departing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);

  async function persist(next, { replace = false, op, facts = [], text, old } = {}) {
    if (blocked() || blockReplace) return;
    if (!matches()) return showConflict();
    if (state?.scene.kind === 'minigame' && op && modal.open) {
      modal.close();
      coverage();
    }
    const turn = op && table.capture(state, op);
    saving = true;
    let finish;
    savedTurn = new Promise(resolve => { finish = resolve; });
    root.setAttribute('data-save-pending', '');
    try {
      slot ??= await openCustomSlot(storage, baseline);
      if (signal.aborted) return slot.close?.();
      if (slot.blockReplace) {
        table.cancel();
        slot.close?.();
        slot = undefined;
        baseline = null;
        return;
      }
      const saved = await slot.commit(next, undefined, undefined, { replace });
      if (signal.aborted) return;
      if (saved !== 'saved') table.cancel();
      if (saved === 'stale') return showConflict();
      if (saved !== 'saved') {
        if (setup) {
          confirm = null;
          modal.close();
        }
        failed = true;
        notice.textContent = t('saveFailed');
        notice.hidden = setup;
        if (setup) updatePool();
        return;
      }
      baseline = { activeKey: slot.activeKey, raws: slot.raws, raw: slot.raw };
      if (!matches()) {
        // A later writer won the next turn before our completion callback.
        table.cancel();
        baseline = null;
        return;
      }
      if (next.scene.kind === 'result' && !isInstantPlaytest(next)) {
        state = next;
        closingToSettings = false;
        modal.close();
        confirm = picker = null;
        return redirect(campReturnHref(next.runId, next.revision));
      }
      const action = op?.[0] === 'end' ? { type: 'END_TURN' } : { type: 'PLAY_CARD', cardInstanceId: op?.[1], targetId: op?.[2] };
      const impact = old && deriveCombatImpact(combatContext(state), next.scene.kind === 'fight' ? combatContext(next) : {
        phase: next.scene.result === 'defeat' ? 'defeat' : next.scene.result === 'withdrawn' ? 'result' : 'victory', player: { hp: next.hp },
      }, { action, facts });
      const focus = modal.open ? opener : document.activeElement;
      closingToSettings = false;
      modal.close();
      coverage();
      opener = null;
      const hpChange = old && next.hp !== state.hp ? `HP ${state.hp} → ${next.hp}` : '';
      if (state?.runId !== next.runId) changes.length = 0;
      state = next;
      const started = setup;
      if (started) current = { ...current, hash: '' };
      recovery = failed = group = false;
      page = 0;
      narrative = text;
      confirm = picker = null;
      render(turn);
      if (started) void navigate(CUSTOM_HREF, { replace: true });
      const align = () => {
        if (signal.aborted || state !== next || frozen || departing) return;
        focusBoard(miningFocus(...(op ?? [])) ?? focus?.dataset.control);
        live.textContent = next.scene.kind === 'minigame' ? minigameAnnouncement(next.scene, locale) :
          next.minigameReceipt ? minigameReceiptText(next.minigameReceipt, locale, table.context(next)) : [text?.(t, locale), ...facts.filter(f => f.key === 'eraCurseCleared').map(f => t(f.key))].filter(Boolean).join(' ');
        const change = [live.textContent, hpChange].filter(Boolean).join(' · ');
        if (change) {
          changes.push({ ...info('change', change), runId: next.runId, revision: next.revision,
            eventId: next.revision, verified: true, committed: true });
          if (changes.length > 5) changes.shift();
          publish();
        }
      };
      if (!turn) align();
      else table.publish(next, turn, saved, facts, align);
      if (impact) impacts.play(impact, old, t, action.targetId);
    } finally {
      saving = false;
      finish();
      if (!signal.aborted) {
        root.removeAttribute('data-save-pending');
        void refreshExternal({ localeChanged: locale !== loadLocale(storage, navigator) });
      }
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
    return persist(dispatchCustom(state, result.command, fact => facts.push(fact)), { op, facts, text, old });
  }
  function project(candidate) {
    return projectStart(candidate, { state, recovery, failed: failed || blockReplace });
  }
  function start(origin, candidate = draft) {
    const plan = project(candidate);
    if (!setup || !plan.canStart || blocked() || modal.open) return;
    const { hero, seedText, mix, pool, lab, instantPlaytest, needsReplaceConfirm, schema, rules, cupGameId } = plan;
    const begin = () => {
      // Resolve exactly once, after any replacement confirmation.
      const runId = crypto.getRandomValues(new Uint32Array(4)).join('-');
      const typed = seedText.trim();
      const number = Number(typed);
      const resolved = typed ? (/^(?:0|-?[1-9]\d*)$/.test(typed) && Number.isSafeInteger(number) ? number : typed) : crypto.getRandomValues(new Uint32Array(1))[0];
      const { jobIds, includeLocal } = mix;
      const mixed = mix.enabled ? { jobCatalog: TRAVELER_JOB_CATALOG, loot: { jobIds, includeLocal } } : {};
      void persist(createCustomRun({ runId, heroId: hero, seed: resolved, pool, lab, schema, rules, cupGameId, ...mixed },
        { instantPlaytest }), { replace: needsReplaceConfirm });
    };
    if (needsReplaceConfirm) ask('replace-custom', pt('replaceCustomTitle'), p(pt('replaceCustom')), begin, origin);
    else begin();
  }
  function settings(origin) {
    binding?.dispose?.();
    const options = { locale, signal, opener: origin ?? opener, safe: safeForUpdate() };
    const panel = release?.panelModel?.(options) ?? releasePanelModel({ locale, buildId: pin?.buildId });
    const languages = `<div><h3>${esc(travelerTranslator(locale)('language'))}</h3>
      <div class="settings-languages">${['zh', 'en'].map(id => button(`lang-${id}`, id === 'zh' ? '中文' : 'EN',
      `lang="${id === 'zh' ? 'zh-CN' : 'en'}" aria-pressed="${id === locale}"`)).join('')}</div></div>`;
    const preferences = appearanceMarkup(appearance, locale) + combatPaceMarkup(pace, locale);
    sheet('preferences', t('settings'), languages + preferences + renderReleasePanel(panel) + p(state ? t('seedLabel', state.seed) : t('noSeed')) +
      (!setup ? (isSandboxRun(state) ? runPoolButton(locale) : floorPackButton(locale)) + (state.lab ? button('lab-summary', esc(labTranslator(locale)('summary')), 'aria-haspopup="dialog"') : '') +
        button('suspend-custom', esc(pt('suspendCustom'))) + button('abandon', esc(pt('abandonCustom')), 'aria-haspopup="dialog"') : ''), '', origin);
    binding = release?.bindPanel?.(modal, options);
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
    if (!signal.aborted) status.textContent = lt(copied ? 'copied' : 'copyFailed');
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
    const aimTarget = source?.legalTargets?.includes(focus) ? focus : isLab || source?.legalTargets?.length === 1 ? source?.legalTargets?.[0] : null;
    const quote = combat && preview(source, dragging ? activeId : aimTarget);
    aimed = card ? { card, line: combat ? quote?.lineText : roomForecast(card, activeId ?? gesture.hoveredId) } : null;
    queueContext();
    const reactions = isLab && (quote ?? preview(source, aimTarget))?.handReactions;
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
    signal, getContext: () => vm, inputBlocked: blocked, cancelOnSecondContact: true,
    onChange(gesture) {
      gestureActive = gesture.mode !== 'idle';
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
  for (const type of ['focusin', 'pointerover']) scope.listen(bands, type, event => {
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

  for (const type of ['focusout', 'pointerout']) scope.listen(bands, type, event => {
    if (vm?.phase !== 'combat' || !(state.lab || vm.sandbox) || blocked() || modal.open || event.buttons || selected) return;
    const tile = event.target.closest('.hand [data-card-id]');
    if (tile && !tile.contains(event.relatedTarget)) paint({ mode: 'idle' });
  });
  function updatePool() {
    for (const lane of SANDBOX_LANES) {
      control(`play-${lane.id}`).disabled = !project(drafts[lane.id]).canStart;
    }
    const lane = SANDBOX_LANES.find(item => item.id === draft.lane);
    syncPool(bands, draft, locale, project(draft), sandboxText(lane.title, locale), failed || blockReplace);
    publish();
  }
  function updatePrintings(kind, ids, enabled) {
    const { pool } = draft;
    draft.pool = { ...pool, [kind]: enabled ? [...new Set([...pool[kind], ...ids])] : pool[kind].filter(id => !ids.includes(id)) };
    updatePool();
  }
  scope.listen(root, 'input', event => { if (setup && !blocked() && event.target.id === 'custom-seed') draft.seedText = event.target.value; });
  scope.listen(root, 'change', event => {
    if (!setup || blocked()) return;
    const { lab } = draft;
    if (event.target.id === 'custom-seed') draft.seedText = event.target.value;
    if (event.target.id === 'custom-hero') { draft.hero = event.target.value; publish(); }
    if (event.target.matches('[data-cup-version]')) {
      setCupVersion(draft, event.target.value);
      render();
      return bands.querySelector('[data-cup-version]:checked')?.focus({ preventScroll: true });
    }
    if (event.target.id === 'custom-printing') {
      draft.printingId = event.target.value;
      render();
      return bands.querySelector('#custom-printing').focus({ preventScroll: true });
    }
    const { labSetting, sourceFilter, printing } = event.target.dataset;
    if (Object.hasOwn(lab, labSetting)) {
      lab[labSetting] = event.target.checked;
      updatePool();
    }
    if (sourceFilter) filterPool(event.target);
    if (printing) updatePrintings(encounterPrinting(printing).kind, [printing], event.target.checked);
  });
  scope.listen(bands, 'toggle', event => {
    if (event.target.matches('.sandbox-expert')) {
      expertOpen = event.target.open;
      if (expertOpen && !event.target.querySelector('.portal-custom-form')) {
        event.target.insertAdjacentHTML('beforeend', expertMarkup(locale, draft, drawerOpen));
        updatePool();
      }
    }
    if (event.target.matches('.lab-drawer')) drawerOpen = event.target.open;
  }, true);
  scope.listen(root, 'click', event => {
    const clicked = event.target.closest('[data-control]'), id = clicked?.dataset.control;
    if (!id) return;
    if (id === 'reload-save') return location.reload();
    if (!vm || blocked() || frozen) return;
    if (clicked.dataset.paceChoice && modal.open && modal.contains(clicked)) {
      return pace.select(clicked.dataset.paceChoice);
    }
    if (clicked.dataset.personaChoice && modal.open && modal.contains(clicked)) {
      return appearance.select(clicked.dataset.personaChoice);
    }
    if (renderedHash !== current.hash) return;
    if (!matches()) return showConflict();
    if (id.startsWith('lang-')) {
      changes.length = 0;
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
        const details = isCupGameId(gameId) ? { prize: customCupPrize(state), host: table.context(state) } :
          gameId === FORGE_OVERHEAT ? { upgrades: customMinigameUpgrades(state).length } : {};
        return sheet(entrySheet, minigameText('title', locale, gameId), minigameRules(gameId, locale, details),
          button(startId, esc(minigameText('start', locale, gameId))), clicked);
      }
      if (gameId && id === startId && modal.open && modal.dataset.sheet === entrySheet) return submit('mg-start', gameId);
      if (id === 'forge-confirm-leave' && modal.open && modal.dataset.sheet === 'forge-leave') return submit('mg-forfeit');
      if (id === 'pantheon-sound' && table.context(state).cinema) return table.toggleSound();
      if (handleMinigameControl(clicked, state.scene.gameId ?? state.minigameReceipt?.gameId, {
        view: state.scene.view, receipt: state.minigameReceipt, locale, modal, sheet, submit,
        signal: previewLife.signal, host: table.context(state),
      })) return;
      if (isInstantPlaytest(state) && state.scene.kind === 'result' && !modal.open) {
        if (id === minigameControl(state.minigameReceipt.gameId, 'picker')) {
          return navigate(SANDBOX_HREF, { replace: true });
        }
        if (id === minigameControl(state.minigameReceipt.gameId, 'again')) return ask('replace-custom', pt('replaceCustomTitle'), p(pt('replaceCustom')), () => {
          let nextSeed, runId;
          do { [nextSeed] = crypto.getRandomValues(new Uint32Array(1)); } while (nextSeed === state.seed);
          do { runId = crypto.getRandomValues(new Uint32Array(4)).join('-'); } while (runId === state.runId);
          if (isSandboxV2(state)) return persist(renewCustomRun(state, { runId, seed: nextSeed }), { replace: true });
          const { heroId, lab, jobCatalog, loot } = state;
          const pool = { ...state.pool, event: state.pool.event.map(id => id === LEGACY_DIG_PRINTING ? SABOTEUR_DIG_PRINTING : id) };
          const identity = isMix(state) ? { schema: SANDBOX_MIX_SCHEMA_V2, rules: SANDBOX_MIX_RULES_V2, jobCatalog, loot } :
            { schema: SANDBOX_SCHEMA_V2, rules: SANDBOX_DEAL_RULES_V2 };
          return persist(createCustomRun({ runId, heroId, seed: nextSeed, pool, lab, cupGameId: G1c, ...identity },
            { instantPlaytest: true }), { replace: true });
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
    if (id === 'close-sheet') {
      confirm = picker = null;
      modal.close();
      return coverage();
    }
    if (id === 'confirm-custom' && modal.open) return confirm?.();
    if (id === 'pick-done' && modal.open && picker) return propose(picker.op, picker.spec.title, clicked);
    if (id.startsWith('pick-') && modal.open && picker) {
      const option = picker.options[Number(id.slice(5))];
      if (option) choose(picker.spec, option.selection, clicked);
      return;
    }
    if (id === 'suspend-custom' && !setup) {
      modal.close();
      return navigate(CAMP_HREF, { returnToCamp: true });
    }
    if (id === 'abandon' && !setup && modal.open && modal.dataset.sheet === 'preferences') {
      closingToSettings = 'abandon';
      confirm = () => commit(['abandon']);
      const warning = state.scene.kind === 'minigame' ? p(minigameText('loss', locale, state.scene.gameId)) : '';
      return sheet('abandon', pt('abandonCustom'), p(pt('abandonPrompt')) + warning,
        button('confirm-custom', esc(pt('confirmAbandon'))), clicked, pt('keepPlaying'));
    }
    if (setup) {
      if (id === 'resume-custom' && resolveEntry().panel === 'resume') return navigate(CUSTOM_HREF, { replace: true });
      const { selectLane, playLane, playPrinting } = clicked.dataset;
      if (selectLane) {
        draft = drafts[selectLane];
        render();
        return focusBoard(id);
      }
      if (playLane) return start(clicked, drafts[playLane]);
      const { mix, lab } = draft;
      if (id === 'start-custom') return start(clicked);
      if (playPrinting) return start(clicked, { ...draft, printingId: playPrinting });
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
        draft.pool = applyPreset(draft.pool, clicked.dataset.preset, clicked.dataset.presetAction === 'add');
        updatePool();
      }
      if (id === 'pool-select' || id === 'pool-clear') {
        const group = clicked.closest('[data-pool-kind]');
        const ids = [...group.querySelectorAll('[data-pool-source]:not([hidden]) [data-printing]')].map(input => input.dataset.printing);
        updatePrintings(group.dataset.poolKind, ids, id === 'pool-select');
      }
      if (id === 'encounter-details') {
        const printing = encounterPrinting(clicked.dataset.encounterDetails);
        const details = printing.id === P2 ?
          p(formatSourceLine(printing, locale, { expert: true })) + p(printing.id) +
          minigameRules(printing.gameId, locale, { host: { kind: 'sandbox' } }) : encounterDetails(printing, locale);
        return sheet(id, sandboxText(printing.title, locale), details, '', clicked);
      }
      return;
    }
    if (['deck', 'items', 'drawPile', 'discardPile', 'exhaustPile'].includes(id)) { input.clear(); inspector.open(id); return coverage(); }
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
  const revealSensitive = run => run?.scene.kind === 'minigame' || Boolean(run?.minigameReceipt);
  async function refreshExternal({ initial = false, verify = false, localeChanged = false } = {}) {
    if (blocked()) return;
    let next = readCustomSlot(storage);
    // Passive discovery must not open the coordinator before a run exists.
    if (initial ? revealSensitive(state) || revealSensitive(next.run.state) : verify || !matches(next)) {
      if (!matches(next)) table.cancel();
      awaitingPublication = true;
      do {
        const prior = next;
        await waitForDualSaveTurn(CUSTOM_SAVE_KEY, CUSTOM_SAVE_KEY_V2);
        if (signal.aborted) return;
        next = readCustomSlot(storage);
        if (next.activeKey === prior.activeKey && next.raw === prior.raw) break;
      } while (true);
      awaitingPublication = false;
      localeChanged ||= locale !== loadLocale(storage, navigator);
    }
    reverify(next, { localeChanged });
  }

  scope.listen(window, 'storage', ({ key }) => {
    if (key === null || key === CUSTOM_SAVE_KEY || key === CUSTOM_SAVE_KEY_V2 || key === LOCALE_KEY) {
      void refreshExternal({ verify: key !== LOCALE_KEY, localeChanged: key === LOCALE_KEY });
    }
  });

  function redirect(href) {
    departing = true;
    void navigate(href, { replace: true });
  }

  function info(kind, text) { return { kind, text, public: true }; }
  function publish() {
    if (!publishContext || signal.aborted || departing || !vm) return;
    const scene = { ...info('scene', separateSave(locale)), runId: setup ? null : state.runId };
    const lane = SANDBOX_LANES.find(item => item.id === draft.lane);
    const revision = setup ? 0 : state.revision;
    const pool = !setup && vm.sandbox && state.pool;
    const lab = setup ? draft.lab : state.lab;
    const describe = node => {
      const element = node?.closest?.('[data-card-id], [data-control], [data-target-id]');
      if (!element || !bands.contains(element)) return;
      const { cardId, control, targetId, rowPick } = element.dataset;
      const card = vm.cards.find(item => item.id === (cardId ?? control));
      if (card) return cardInfo(card);
      if (rowPick) return { public: true, kind: 'route', name: element.getAttribute('aria-label') };
      const entity = vm.entities.find(item => item.id === targetId);
      if (entity) return { public: true, kind: 'encounter', name: entity.name };
    };
    const cardInfo = card => ({
      public: true, kind: 'card', key: card.id, name: card.name, cost: card.cost,
      detail: card.rules || card.micro, reason: card.disabledReason,
      target: card.legalTargets?.map(id => [...vm.entities, ...(vm.enemies ?? [])].find(e => e.id === id)?.name).filter(Boolean).join(' / '),
    });
    const focus = describe(document.activeElement), over = describe(hover);
    const active = aimed?.card && cardInfo(aimed.card);
    const key = (active ?? focus ?? over)?.key;
    const inspected = key && vm.cards.find(card => card.id === key);
    const forecast = active ? aimed.line : inspected && (vm.phase === 'combat' ?
      preview(inspected, inspected.legalTargets?.[0])?.lineText : roomForecast(inspected, inspected.legalTargets?.[0]));
    const hints = setup ? [sandboxText(getTravelerJob(draft.hero).name, locale),
      bands.querySelector('#setup-refusal')?.textContent] :
      [vm.title, vm.card && sandboxText(vm.card.title, locale), vm.cards.map(c => c.name).join(' · '),
        vm.phase === 'minigame' && minigameText('title', locale, state.scene.gameId ?? state.minigameReceipt?.gameId)];
    if (lab) hints.push(labConfigText(lab, locale));
    publishContext(contextModel({
      host: HOST_MODE, locale, revision, scene,
      objective: info('objective', setup ? sandboxText(lane.title, locale) : vm.stop || t('campaign')),
      publicRoute: setup ? info('route', bands.querySelector('[data-testid="available-counts"]').textContent) :
        pool ? info('route', poolSummary(pool, locale).line) : [],
      selected: active, focus, hover: over, hints: hints.filter(Boolean).map(line => info('hint', line)),
      forecast: forecast ? { ...info('forecast', forecast), key, revision } : null,
      committedLog: changes,
    }));
  }
  function queueContext() {
    if (!contextFrame && publishContext) contextFrame = scope.raf(() => { contextFrame = null; publish(); });
  }
  for (const type of ['focusin', 'focusout', 'pointerover', 'pointerout']) scope.listen(bands, type, event => {
    if (type === 'pointerover') hover = event.target;
    if (type === 'pointerout') hover = null;
    queueContext();
  });
  function suspend() {
    frozen = true;
    previewLife?.abort();
    table.cancel();
    if (vm) input.clear();
    impacts.clear();
    arrow.hide();
  }
  scope.listen(window, 'pagehide', suspend);
  scope.listen(document, 'freeze', suspend);
  scope.listen(document, 'resume', () => { frozen = false; });

  function snapshotUI() {
    const node = modal.open ? opener : document.activeElement;
    return {
      routeKey: current.routeKey, focusKey: node?.dataset.focusKey ?? node?.dataset.control ?? null,
      scrollByPanel: Object.fromEntries([...bands.querySelectorAll('[data-panel-key]')].map(el => [el.dataset.panelKey, el.scrollTop])),
      expandedKeys: [...bands.querySelectorAll('details[open][data-expand-key]')].map(el => el.dataset.expandKey),
    };
  }
  function idle({ allowPreferences = false } = {}) {
    // Native close clears dialog.open before the queued close event clears the callbacks.
    return !signal.aborted && !saving && !awaitingPublication && !gestureActive &&
      !(modal.open && (confirm || picker)) &&
      !dialogs.some(dialog => dialog.open &&
        !(allowPreferences && dialog === modal && dialog.dataset.sheet === 'preferences'));
  }
  function safeForUpdate() {
    if (table.busy() || !idle({ allowPreferences: true }) || departing || failed || recovery || frozen || root.inert || document.hidden || !matches()) return false;
    return setup ? (!state || state.scene.kind === 'result') && JSON.stringify(drafts) === defaults :
      state?.scene.kind === 'result';
  }
  function canLeave(target) {
    if (saving && target) return savedTurn.then(() => idle());
    // Explicit navigation can suspend a saved run. Updating must also preserve unsaved setup edits.
    return target ? idle() : !modal.open && safeForUpdate();
  }
  async function refresh(next = current, { persisted = false, ui } = {}) {
    if (saving) await savedTurn;
    if (signal.aborted) return;
    // The router calls refresh with persisted after it verifies the BFCache pin.
    if (persisted || current.routeKey !== next.routeKey) {
      table.cancel();
      renderedHash = undefined;
    }
    current = next;
    if (persisted) frozen = departing = false;
    if (ui && expertOpen !== ui.expandedKeys.includes('expert')) {
      expertOpen = ui.expandedKeys.includes('expert');
      renderedHash = undefined;
    }
    await refreshExternal({ verify: persisted, localeChanged: locale !== loadLocale(storage, navigator) });
  }
  await refreshExternal({ initial: true });
  signal.throwIfAborted();
  return { snapshotUI, canLeave, safeForUpdate, refresh, dispose: () => scope.abort() };
}
