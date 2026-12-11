import { isDigCellAction } from '../engine/dwarven-vein-dig.js';
import { FORGE_OVERHEAT } from '../engine/forge-overheat.js';
import { KILN_CUP_DUEL } from '../engine/kiln-cup-duel.js';
import { waitForSaveTurn } from './storage.js';
import { handleMinigameControl, hasMinigameJournal, minigameAnnouncement, minigameControl, miningFocus, minigameRules, minigameText } from './minigame-view.js';
import { rewardDetailCopy, rewardDetailMarkup } from './reward-detail.js';
import { resolveWorldVerb, worldLore } from '../engine/world-v3.js';
import { resolveClimbVerb } from '../engine/world-climb.js';
import { resolveEraVerb } from '../engine/world-era.js';
import { previewHamletPlay, resolveHamletVerb } from '../engine/hamlet-run.js';
import { validateEmbarkLoadout } from '../engine/hamlet-base.js';
import { createTraveler, dispatchTraveler, previewJobSwitch, resolveTravelerVerb, travelerTowerView, TRAVELER_MODE } from '../engine/traveler-run.js';
import { projectTravelerCarry } from '../engine/traveler-serialize.js';
import { resolveTowerVerb, towerCupPrize, towerMinigameEntry, towerMinigameUpgrades } from '../engine/tower-run.js';
import { dispatchWorldsV7Session, projectSafeBridge6 } from '../engine/tower-serialize.js';
import { deriveCombatImpact } from './combat-impact.js';
import { aimBattleStage, mountBattleTiles, paintBattleForecast } from './battle-stage-view.js';
import { mountCombatImpact } from './combat-impact-view.js';
import { mountInspector } from './components/inspector.js';
import { cardDetail, esc, icon } from './components/primitives.js';
import { LOCALE_KEY, loadLocale, saveLocale } from './i18n.js';
import { bindInteraction, dropStates, idleGesture } from './interaction.js';
import { mountTargetingArrow } from './overlay-arrow.js';
import { describeConnectionPreview } from './viewmodel.js';
import { worldsTranslator } from './worlds-copy.js';
import { echo, endpointConfirm, framing, storyText } from './worlds-story.js';
import { attackDetails, boundCount, button, combatContext, forecast, idleForecast, isCombat,
  storyLocale, targetName, travelerChoices, worldsMarkup, worldsModel } from './worlds-view.js';
import { towerPageKey } from './tower-storage.js';
import { openWorldsTravelerSlot, travelerCarryKey, worldsTravelerCodec, WORLDS_SAVE_KEY } from './traveler-storage.js';
import { syncTravelerStandees } from './battle-standees.js';
import { mountTravelerPersona } from './traveler-persona.js';
import { combatPaceMarkup, mountCombatPace, paintCombatPacePreferences } from './combat-pace.js';
import { appearanceMarkup, paintTravelerPreferences, travelerIdentity, travelerTranslator } from './traveler-copy.js';
import { jobLockLabel, travelerJobSheet } from './traveler-view.js';
import { towerTranslator } from './tower-copy.js';
import { embarkQuote, towerCombatPreview, towerDestinationMarkup, towerForecast, towerLoadoutMarkup, towerMarkup, towerModel,
  towerOutcome, towerPackMarkup, towerPicker, towerRecallSheet, towerVaultMarkup } from './tower-view.js';
import { hamletTranslator } from './hamlet-copy.js';
import { buildingSheet, destinationMarkup, hamletForecast, hamletMarkup, hamletModel, hamletOutcome, hamletPackInfo,
  hamletPicker, hamletScene, loadoutMarkup, newLoadout, principalMax, recallSheet, toggleLoadout, vaultMarkup } from './hamlet-view.js';
import { climbForecast, climbMarkup, climbModel, pickerOptions } from './worlds-climb-view.js';
import { eraCombatPreview, eraForecast, eraMarkup, eraModel, eraPickerOptions, paintDelta } from './worlds-era-view.js';
import { eraDiscovery, eraOutcome } from './worlds-era-story.js';
import { eraTranslator } from './worlds-era-copy.js';
import { floorPackButton, floorPackMarkup, floorPackTitle, storyPackInfo } from './floor-pack-view.js';

import { CUSTOM_SAVE_KEY, customCodec } from './custom-storage.js';
import { portalTranslator } from './portal-copy.js';
import { CAMP_HREF, PORTAL_HREFS, WORLDS_HREF, resolveWorldsEntry } from './portal-routes.js';
import { campBuildingSheetMarkup, campMarkup, portalMarkup, returnsSheetMarkup } from './portal-view.js';

const root = document.querySelector('#game');
let storage;
try { storage = window.localStorage; } catch { /* Report unavailable storage below. */ }
function readBytes(key = WORLDS_SAVE_KEY) {
  try { return storage?.getItem(key); } catch { return undefined; }
}
// Track the root and only its referenced ledger pages. Discovery and
// re-verification never open the writer or repair storage.
let storyRaw, storyParts = new Map(), snapshot, slot, recovery, migration;
let publishedRoot;
const stagedParts = new Map();
const writerStorage = storage && {
  getItem: key => storage.getItem(key),
  setItem(key, bytes) {
    storage.setItem(key, bytes);
    if (key === WORLDS_SAVE_KEY) publishedRoot = bytes;
    else stagedParts.set(key, bytes);
  },
};
let entry, renderedHash, customRaw, customReceipt;
function readStory() {
  storyRaw = readBytes();
  storyParts.clear();
  const { run } = worldsTravelerCodec({ getItem(key) {
    const bytes = readBytes(key);
    storyParts.set(key, bytes);
    return bytes;
  } }).decode(storyRaw);
  ({ recovery = false, migration } = run);
  try { snapshot = projectStory(run.state, storyRaw); }
  catch { snapshot = null; recovery = true; }
  slot = undefined;
}
const isTraveler = value => value?.mode === TRAVELER_MODE;
// Project safe camps without promoting the root. Unsafe legs and commissions
// keep their pinned reducer until the action that actually brings them home.
const projectStory = (value, raw) => !value || isTraveler(value) ? value :
  projectTravelerCarry(value, raw) ?? projectSafeBridge6(value);
readStory();
const storyChanged = () => storyRaw !== readBytes() ||
  [...storyParts].some(([key, bytes]) => bytes !== readBytes(key));
const baseSession = value => isTraveler(value) ? travelerTowerView(value) : value?.mode === 'bridge6' ? value.v6 : value;
const hasCamp = value => ['tower', 'hamlet'].includes(value?.mode);
const presented = value => value?.mode === 'bridge5' ? presented(value.v5) : value?.mode === 'bridge4' ? presented(value.v4) :
  value?.mode === 'bridge' ? value.v3 : hasCamp(value) ? hamletScene(value) : value;
let session = baseSession(snapshot), state = presented(session);
const tower = () => session?.mode === 'tower';
const hamlet = () => hasCamp(session);
const era = () => hamlet() || state?.mode === 'eras';
const native = () => era() || state?.mode === 'climb';
const resolveModern = (verb, id, selection) => isTraveler(snapshot) ?
  resolveTravelerVerb(snapshot, verb, id, selection) : hamlet() ?
    (tower() ? resolveTowerVerb : resolveHamletVerb)(session, verb, id, selection) : resolveEraVerb(state, verb, id, selection);
const resolveVerb = () => era() ? (_, ...args) => resolveModern(...args) : native() ? resolveClimbVerb : resolveWorldVerb;
const forecastModern = (verb, result) => hamlet() ?
  (tower() ? towerForecast : hamletForecast)(session, vm, verb, result) : eraForecast(state, locale, verb, result);
let subhand, dismissed;
let locale = loadLocale(storage, navigator);
let t;
let vm, page = 0, seed = '', saving = false, failed = storyRaw === undefined;
let offer, opener, selectedCard, message, departure;
let lastEcho, announced, described;
const echoText = lang => [storyText(lastEcho?.key, lang, lastEcho?.healed), lastEcho?.eraText?.[lang],
  ...(lastEcho?.announcements ?? []).map(key => eraTranslator(lang === 'zh-CN' ? 'zh' : 'en')(key))].filter(Boolean).join(' ');
const previews = new Map();

root.innerHTML = `<p class="hamlet-bridge" data-testid="legacy-bridge" hidden></p><div class="bands"></div>
  <p class="notice" hidden></p>
  <p class="sr-only" data-testid="story-live" role="status" aria-live="polite" aria-atomic="true"></p>
  <dialog class="drawer worlds-sheet" aria-labelledby="worlds-sheet-title"></dialog>
  <dialog class="inspector" aria-labelledby="inspector-title"></dialog>
  <dialog class="drawer save-conflict" aria-labelledby="save-conflict-title"></dialog>
  <svg class="targeting-arrow climb-aim" aria-hidden="true" hidden>
    <defs><marker id="climb-aim-tip" viewBox="0 0 8 8" markerWidth="4" markerHeight="4" refX="7" refY="4" orient="auto">
      <path class="arrow-tip" d="M0 0 L8 4 L0 8 L2 4 Z"/></marker></defs>
    <path class="arrow-curve" marker-end="url(#climb-aim-tip)"/>
  </svg>`;
const bands = root.querySelector('.bands');
const notice = root.querySelector('.notice');
const storyLive = root.querySelector('[data-testid="story-live"]');
const modal = root.querySelector('.worlds-sheet');
const conflict = root.querySelector('.save-conflict');
const pace = mountCombatPace(storage, window, () => paintCombatPacePreferences(root, pace, locale));
const impacts = mountCombatImpact(root, { getPace: () => pace.pace });
const arrow = mountTargetingArrow(root);
const climbAim = root.querySelector('.climb-aim');
const control = id => bands.querySelector(`[data-control="${id}"]`);
let battlePointer = false, deferredPersona = false;
const appearance = mountTravelerPersona(storage, window, () => {
  paintTravelerPreferences(root, appearance, locale);
  syncTravelerStandees(root, appearance.persona, { deferBattle: battlePointer });
  deferredPersona = battlePointer;
});
const inspector = mountInspector(root.querySelector('.inspector'), () => vm, id => {
  // The native dialog may already be closed before its queued close event.
  // Don't steal keyboard focus if the player has since returned to the board.
  if (!document.activeElement?.matches('.battle-tray [data-card-id], .battle-stage .actor')) {
    control(id)?.focus({ preventScroll: true });
  }
});

const storyFacts = () => ({
  hasStory: Boolean(snapshot), storyRecovery: recovery || storyRaw === undefined,
  storyAway: session?.activeLeg != null,
  // Native Hamlet camp is a safe base for its own writer even when an open
  // commission defers promotion to Tower.
  legacyBridge: snapshot?.mode === 'bridge6' && !hamlet(),
});
const currentJobId = () => session?.activeLeg?.jobId ?? session?.heroId ?? state?.heroId;
const jobBadge = () => travelerIdentity(currentJobId(), locale);
const campOptions = () => ({ ...storyFacts(), storyState: session, locale, jobBadge: jobBadge(),
  jobId: currentJobId(), persona: appearance.persona });
const switchContext = () => ({ registered: Boolean(snapshot), recovery: recovery || storyRaw === undefined,
  atCamp: entry?.kind === 'camp' && entry.identity === 'ready' && session?.activeLeg === null });
let awaitingPublication = false;
const blocked = () => awaitingPublication || saving || conflict.open;
function readReturns() {
  customRaw = readBytes(CUSTOM_SAVE_KEY);
  customReceipt = customCodec.decode(customRaw).run.state;
  return { ...campOptions(), requestedReturn: entry?.requestedReturn, customReceipt };
}
function storyPortal() {
  const { section, identity } = entry, pt = portalTranslator(locale);
  const body = identity === 'ready' ? (tower() ? towerDestinationMarkup : destinationMarkup)(session, locale, section) :
    identity === 'away' ? paragraph(pt('away')) + button('resume-story', esc(pt('resumeStory'))) :
    identity === 'recovery' ? paragraph(pt('recoverReplace')) + button('camp-recovery', esc(pt('recoverStory')), 'aria-haspopup="dialog"') :
    `<section class="portal-registration"><h2>${esc(pt('registerTraveler'))}</h2>${paragraph(pt('noTraveler'))}
      ${travelerChoices(pt, locale, { seed, registering: true, persona: appearance.persona })}</section>`;
  return portalMarkup({ activeSection: section, locale, body, headerMeta: jobBadge() });
}

function render() {
  if (vm) input.clear();
  arrow.hide();
  climbAim.setAttribute('hidden', '');
  impacts.clear();
  previews.clear();
  t = (tower() ? towerTranslator : hamlet() ? hamletTranslator : era() ? eraTranslator : worldsTranslator)(locale);
  renderedHash = location.hash;
  entry = resolveWorldsEntry({ hash: renderedHash, ...storyFacts() });
  const upstairs = entry.kind === 'resume-story';
  const shellVM = { locale, phase: 'base', palette: 'base', band: entry.kind === 'portal' ? 'portal-entry' : 'hamlet-base', cards: [], entities: [] };
  vm = !upstairs && (entry.identity !== 'ready' || !hamlet()) ? shellVM :
    hamlet() ? (tower() ? towerModel : hamletModel)(session, locale, { subhand, dismissed }) : native() ?
    (era() ? eraModel : climbModel)(state, locale, { subhand, dismissed }) : worldsModel(state, locale);
  root.toggleAttribute('data-era', era());
  root.toggleAttribute('data-hamlet', hamlet());
  const bridge = root.querySelector('.hamlet-bridge');
  root.toggleAttribute('data-tower', tower());
  bridge.hidden = snapshot?.mode !== 'bridge6' || (!upstairs && entry.identity !== 'ready');
  if (!bridge.hidden) bridge.textContent = hamlet() ? towerTranslator(locale)('bridge6') : hamletTranslator(locale)('priorRules');
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  document.title = `SGStory — ${eraTranslator(locale)('storyMode')}`;
  root.dataset.phase = bands.dataset.phase = vm.phase;
  root.dataset.world = vm.palette;
  root.toggleAttribute('data-act3', Boolean(vm.act3));
  bands.dataset.band = vm.band;
  bands.toggleAttribute('data-f20-entry', !upstairs);
  const options = { seed, page, recovery, narrative: echoText(storyLocale(locale)), persona: appearance.persona };
  bands.innerHTML = entry.kind === 'camp' ? campMarkup(entry.requestedReturn ? readReturns() : campOptions()) :
    entry.kind === 'portal' ? storyPortal() :
    hamlet() ? (tower() ? towerMarkup : hamletMarkup)(session, vm, options) :
    (era() ? eraMarkup : native() ? climbMarkup : worldsMarkup)(state, vm, options);
  mountBattleTiles(bands, vm);
  syncTravelerStandees(bands, appearance.persona);
  renderNotice();
}

function reverify({ force = false, localeChanged = false } = {}) {
  if (blocked()) return;
  const changed = storyChanged();
  const returnsOpen = modal.open && modal.dataset.sheet === 'camp-returns';
  const receiptChanged = (returnsOpen || entry?.requestedReturn) && customRaw !== readBytes(CUSTOM_SAVE_KEY);
  if (!force && !changed && !receiptChanged && !localeChanged && renderedHash === location.hash) return;
  const keepReturns = returnsOpen && renderedHash === location.hash;
  const focus = (modal.open ? opener : document.activeElement)?.dataset.control;
  modal.close();
  root.querySelector('.inspector').close();
  offer = opener = null;
  if (changed) {
    readStory();
    session = baseSession(snapshot);
    state = presented(session);
    failed = storyRaw === undefined;
    lastEcho = departure = message = subhand = dismissed = undefined;
    storyLive.textContent = '';
    page = 0;
  }
  if (localeChanged) locale = loadLocale(storage, navigator);
  render();
  if (keepReturns && entry.kind === 'camp') openReturns(control('camp-returns'));
  else focusHeading(control(focus));
}

function visit(href) {
  history.pushState(null, '', href);
  void refreshExternal({ force: true });
}

function openReturns(origin) {
  const { title, body } = returnsSheetMarkup(readReturns());
  sheet('camp-returns', title, body, closeButton(), origin);
}

function renderNotice() {
  notice.textContent = [migration?.onwardTravelPay > 0 && t('migrationPay', migration.onwardTravelPay),
    departure?.count && t('purge', departure.count), departure?.defeat && t('defeatReturn'),
    lastEcho?.announcements?.length && lastEcho.announcements.map(key => t(key)).join(' '),
    message && t(message), failed && t('saveFailed')].filter(Boolean).join(' ');
  notice.toggleAttribute('data-announcement', Boolean(lastEcho?.announcements?.length));
  notice.hidden = !notice.textContent;
}

function showConflict() {
  input.clear();
  modal.close();
  conflict.innerHTML = `<header><h2 id="save-conflict-title">${esc(t('saveConflictTitle'))}</h2></header>
    <p id="save-conflict-body">${esc(t('saveConflictBody'))}</p><footer>${button('reload-save', esc(t('reloadSave')), 'data-reload-save autofocus')}</footer>`;
  conflict.showModal();
}
conflict.addEventListener('cancel', event => event.preventDefault());
conflict.addEventListener('keydown', event => { if (event.key === 'Escape') event.preventDefault(); });

// While awaiting durable publication, do not queue input from an older revision.
for (const type of ['pointerdown', 'click', 'keydown', 'cancel']) root.addEventListener(type, event => {
  if (!saving && !(type === 'pointerdown' && !event.isPrimary && modal.open)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);

async function persist(nextSnapshot, { replacing = false, action, facts = [], old } = {}) {
  if (saving || conflict.open) return;
  if (storyChanged()) return showConflict();
  const before = state;
  saving = true;
  root.setAttribute('data-save-pending', '');
  try {
    if (!slot) {
      if (storyChanged()) return showConflict();
      const opened = await openWorldsTravelerSlot(writerStorage);
      if (storyChanged()) return showConflict();
      slot = opened;
    }
    stagedParts.clear();
    const result = await slot.commit(nextSnapshot, undefined, undefined, { replace: replacing });
    if (result === 'stale') return showConflict();
    if (result !== 'saved') {
      failed = true;
      if (replacing) message = 'resetDenied';
      if (modal.open) modal.close();
      renderNotice();
      return;
    }
    failed = false;
    // The writer may have sealed the ledger. Keep its published head, and
    // project a newly safe legacy boundary without rewriting that legacy root.
    const published = projectStory(slot.run.state, publishedRoot);
    const nextSession = baseSession(published), next = presented(nextSession);
    const wasCombat = before && isCombat(before.scene.kind);
    const combatAction = wasCombat && (action?.type === 'PLAY_CARD' || action?.type === 'END_TURN');
    const leftCombat = wasCombat && !isCombat(next.scene.kind);
    const defeat = combatAction && leftCombat && next.scene.kind === 'base' && (hasCamp(nextSession) ?
      nextSession.lastReturn?.reason === 'defeat' : !facts.some(fact => fact.key === 'eraInputLimitRetreat'));
    const victory = combatAction && leftCombat && (['stop', 'reward', 'map', 'junction', 'district', 'clear'].includes(next.scene.kind) ||
      (before.scene.kind === 'sceneCombat' && ['room', 'endpoint'].includes(next.scene.kind)));
    const count = replacing ? 0 : boundCount(state) - boundCount(next);
    departure = { count: Math.max(0, count), defeat };
    const impact = old && deriveCombatImpact(combatContext(state), leftCombat ? {
      phase: defeat ? 'defeat' : victory ? 'victory' : 'base', player: { hp: defeat ? 0 : next.hp },
    } : combatContext(next), { action, facts });
    const focused = (modal.open ? opener : document.activeElement)?.dataset;
    opener = null;
    modal.close();
    recovery = false;
    message = null;
    page = 0;
    migration = null;
    // Reconstruct persistent room prose separately from announcements, which
    // belong only to the just-published revision (never to a reload).
    const outcome = action?.verbId !== 'address' && (hasCamp(nextSession) ?
      (nextSession.mode === 'tower' ? towerOutcome : hamletOutcome)(nextSession) : next.mode === 'eras' && eraOutcome(next));
    lastEcho = replacing ? null : { key: native() ? null : echo(before, action, next), eraText: outcome?.text,
      healed: action?.verbId === 'sealed-tin' ? next.hp - before.hp : undefined,
      announcements: facts.filter(fact => fact.operation === 'announcement' &&
        ['hungoverCleared', 'noUnownedRelic', 'eraCurseCleared', 'eraInputLimitRetreat'].includes(fact.key)).map(fact => fact.key) };
    if (action?.verbId !== 'buy') subhand = null;
    dismissed = null;
    snapshot = published;
    session = nextSession;
    state = next;
    storyRaw = publishedRoot;
    const parts = new Map();
    const remember = key => parts.set(key, stagedParts.get(key) ?? storyParts.get(key) ?? readBytes(key));
    const saved = slot.run.state;
    const head = isTraveler(saved) ? saved.ledgerHead : baseSession(saved)?.ledgerHead;
    for (let i = 0; i < (head?.pageCount ?? 0); i++) remember(towerPageKey(session.campaignId, i));
    if (isTraveler(saved) && saved.origin.kind === 'carry') {
      const { rootDigest, chunkCount } = saved.origin;
      for (let i = 0; i < chunkCount; i++) remember(travelerCarryKey(rootDigest, i));
    }
    storyParts = parts;
    if (entry.kind === 'portal' && renderedHash === location.hash && storyFacts().storyAway) {
      history.replaceState(null, '', WORLDS_HREF);
    }
    render();
    const same = [...bands.querySelectorAll('[data-control], [data-target-id], [data-card-id]')].find(node =>
      ['control', 'targetId', 'cardId'].some(key => focused?.[key] && focused[key] === node.dataset[key]));
    const miningControl = miningFocus(action?.verbId, action?.entityId, action?.selection?.cell);
    const miningTarget = miningControl && bands.querySelector(`[data-control="${miningControl}"]`);
    focusHeading(miningTarget || (same?.getAttribute('aria-disabled') === 'true' ? null : same));
    announceEcho();
    if (impact) impacts.play(impact, old, t, action.targetId);
  } finally {
    saving = false;
    root.removeAttribute('data-save-pending');
    void refreshExternal({ localeChanged: locale !== loadLocale(storage, navigator) });
  }
}

function focusHeading(focus = null) {
  const heading = bands.querySelector('h1');
  if (heading) heading.tabIndex = -1;
  (focus ?? heading)?.focus({ preventScroll: true });
}

function announceEcho() {
  if (session?.activeLeg?.scene.kind === 'minigame') {
    storyLive.lang = storyLocale(locale);
    storyLive.textContent = minigameAnnouncement(session.activeLeg.scene, locale);
    return;
  }
  if (!lastEcho?.key && !lastEcho?.eraText && !lastEcho?.announcements.length) {
    storyLive.textContent = '';
    return;
  }
  const { campaignId, revision } = state;
  if (announced?.campaignId === campaignId && announced.revision === revision) return;
  announced = { campaignId, revision };
  storyLive.lang = storyLocale(locale);
  storyLive.textContent = echoText(storyLive.lang);
}

function commit(action) {
  if (saving || conflict.open) return;
  const facts = [];
  let next;
  const record = fact => facts.push(fact);
  const combatAction = state && isCombat(state.scene.kind) && ['PLAY_CARD', 'END_TURN'].includes(action.type);
  const old = combatAction ? impacts.capture(action.cardInstanceId) : null;
  try {
    next = isTraveler(snapshot) ? dispatchTraveler(snapshot, action, record, switchContext()) :
      dispatchWorldsV7Session(snapshot, action, record);
  }
  catch { message = 'changed'; renderNotice(); return; }
  void persist(next, { action, facts, old });
}

const closeButton = (key = 'close') => button('close-sheet', esc(t(key)), 'autofocus');
const confirmButton = (disabled = false) => button('confirm-verb', esc(t('confirm')), disabled ? 'disabled' : '');
const paragraph = content => `<p>${esc(content)}</p>`;
function sheet(id, title, content, footer, origin) {
  if (!modal.open) opener = origin ?? document.activeElement;
  input.clear();
  modal.dataset.sheet = id;
  modal.innerHTML = `<header><h2 id="worlds-sheet-title">${esc(title)}</h2></header>
    <div class="drawer-content">${content}</div><footer>${footer}</footer>`;
  if (!modal.open) modal.showModal();
  else modal.querySelector('[autofocus]')?.focus({ preventScroll: true });
  syncTravelerStandees(modal, appearance.persona);
}
modal.addEventListener('keydown', event => {
  if (modal.dataset.sheet !== 'story-reader' || event.key !== 'Tab') return;
  const first = modal.querySelector('.climb-reader');
  const last = modal.querySelector('[data-control="close-sheet"]');
  if (document.activeElement !== (event.shiftKey ? first : last)) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus({ preventScroll: true });
});
modal.addEventListener('close', () => {
  if (modal.open) return;
  if (!conflict.open) {
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    else if (opener?.dataset.control) control(opener.dataset.control)?.focus({ preventScroll: true });
    // The sheet cleared input on entry. A delayed close event must not
    // clear a new selection already made on the board.
  }
  opener = offer = null;
});

function settings() {
  sheet('preferences', t('settings'), `<div><h3>${esc(travelerTranslator(locale)('language'))}</h3>
    <div class="settings-languages">${['zh', 'en'].map(id => button(
    `lang-${id}`, id === 'zh' ? '中文' : 'English', `lang="${id === 'zh' ? 'zh-CN' : 'en'}" aria-pressed="${locale === id}"`)).join('')}</div></div>
    ${appearanceMarkup(appearance, locale)}
    ${combatPaceMarkup(pace, locale)}
    ${paragraph(state ? t('seedLabel', state.seed) : t('noSeed'))}${floorPackButton(locale)}
    ${state || recovery ? button('new-campaign', esc(t('newCampaign')), failed ? 'disabled' : '') : ''}
    ${entry.kind === 'resume-story' && !hamlet() && ['sceneCombat', 'fight'].includes(state?.scene.kind) ? paragraph(t('allyExtract') + t('carryCap', state.scene.entryHP)) : ''}
    ${entry.kind === 'resume-story' && hamlet() && session?.activeLeg ? button('hamlet-recall', esc(t(session.activeLeg.scene.kind === 'clear' ? 'finishReturn' : 'recallTitle')), 'aria-haspopup="dialog"') : ''}
    ${entry.kind === 'resume-story' && !hamlet() && state && (vm.phase === 'combat' || resolveVerb()(state, 'extract').allowed) ?
      button('extract-combat', esc(portalTranslator(locale)('recallStory')), 'aria-haspopup="dialog"') : ''}
    ${entry.kind === 'resume-story' ? button('suspend-story', esc(portalTranslator(locale)('suspendStory'))) : ''}`, closeButton(), control('settings'));
}

const verbNode = id => bands.querySelector(`[data-card-id="${id}"]`);
const displayedTarget = id => native() ? vm.entities.find(entity => entity.id === id)?.name : targetName(state, id, t, locale);
const entityTitle = id => !native() && id === 'researcher' ? t('researcherTitle') : displayedTarget(id);
const forecastTarget = card => card && card.verb !== 'attack' && card.targetIds?.length === 1 ? card.targetIds[0] : null;

function confirmation(verb, entityId, result) {
  const fight = attackDetails(state, result.params.plan, t, locale);
  if (fight) return [fight.roster, ...fight.mechanics].map(paragraph).join('');
  const preface = state.scene.kind === 'endpoint' && storyText(endpointConfirm(state.scene.world, result.params.side), storyLocale(locale));
  return (preface ? paragraph(preface) : '') + paragraph(forecast(state, verb, entityId, result, t, locale)) +
    (result.params.plan?.kind === 'duel' ? paragraph(t('noAlly')) : '');
}

function inspectReward(verb, result, origin, selection) {
  const stock = verb === 'buy' ? result.params.offer : { id: selection, kind: 'card' };
  const { id, kind, price } = stock;
  const view = kind === 'card' ? vm.print({ id, cardId: id }) : vm.item(id);
  const copy = rewardDetailCopy(verb, locale);
  offer = { command: result.command };
  sheet(verb, copy.title, rewardDetailMarkup(view, { kind, locale, price, gold: vm.view?.gold ?? state.gold }),
    closeButton('cancel') + button('confirm-verb', esc(copy.confirm)), origin);
}

function connectClimb(verb, entityId, origin, selection, title) {
  const result = resolveClimbVerb(state, verb, entityId, selection);
  if (!result.allowed) return;
  if (verb === 'buy' || (verb === 'draft' && selection != null)) return inspectReward(verb, result, origin, selection);
  const lore = result.lore?.[storyLocale(locale)];
  if (result.readOnly) {
    if (lore) sheet('lore', entityTitle(entityId), paragraph(lore), closeButton(), origin);
  } else if (result.requiresConfirm) {
    offer = { command: result.command };
    sheet(verb, title ?? t(verb), climbForecast(state, locale, verb, result).map(paragraph).join(''), closeButton('cancel') + confirmButton(), origin);
  } else if (result.command) commit(result.command);
}

function climbPicker(card, origin) {
  const { verb, entityId } = card.picker;
  const picks = pickerOptions(state, locale, verb, entityId);
  if (!picks.options.length) return;
  offer = { climbPicker: { verb, entityId, title: card.name } };
  sheet('climb-picker', t(picks.kind === 'relic' ? 'chooseSacrifice' : 'chooseUpgrade'), `<div class="worlds-picks climb-picks">${
    picks.options.map(({ id, name, detail }, index) => button(`climb-pick-${id}`,
      `<strong>${esc(name)}</strong><span>${esc(detail)}</span>`, index === 0 ? 'autofocus' : '')).join('')}</div>`, closeButton('cancel'), origin);
}

function reader(title, lines, origin) {
  return sheet('story-reader', title, `<div class="climb-reader" role="region" aria-label="${esc(title)}" tabindex="0" autofocus>${
    lines.map(paragraph).join('')}</div>`, button('close-sheet', esc(t('close'))), origin);
}

function connectEra(verb, entityId, origin, selection, title) {
  if (hamlet() && verb === 'next-floor') return openRecall(origin);
  const result = resolveModern(verb, entityId, selection);
  if (!result.allowed) return;
  if (verb === 'buy' || (verb === 'draft' && selection != null)) return inspectReward(verb, result, origin, selection);
  if (result.readOnly) return reader(entityTitle(entityId), eraDiscovery(result, locale), origin);
  if (result.requiresConfirm) {
    offer = { command: result.command };
    const nextStop = result.params.nextStop?.[storyLocale(locale)];
    const lines = forecastModern(verb, result).map(line => nextStop && line === nextStop ?
      `<p class="tower-boundary tower-branch-lock">${esc(line)}</p>` : paragraph(line));
    return sheet(verb, title ?? t(verb), lines.join(''), closeButton('cancel') + confirmButton(), origin);
  }
  if (result.command) commit(result.command);
}

function eraPicker(picker, origin, selection) {
  const { verb, entityId, title } = picker;
  const picks = hamlet() ? (tower() ? towerPicker : hamletPicker)(session, locale, verb, entityId, selection) :
    eraPickerOptions(state, locale, verb, entityId, selection);
  if (!picks.options.length && !picks.canConfirm) return connectEra(verb, entityId, origin, selection, title);
  offer = { eraPicker: picker, options: picks.options, selection };
  sheet('era-picker', picks.title, `${selection && picks.canConfirm ? forecastModern(verb,
    resolveModern(verb, entityId, selection)).map(paragraph).join('') : ''}<div class="worlds-picks climb-picks">${
    picks.options.map(({ id, name, detail }, index) => button(`era-pick-${id}`,
      `<strong>${esc(name)}</strong><span>${esc(detail)}</span>`, index === 0 ? 'autofocus' : '')).join('')}</div>`,
  button('close-sheet', esc(t('cancel'))) + (picks.canConfirm ? button('era-pick-done', esc(t('finishRemoval'))) : ''), origin);
}

function connect(verb, entityId, origin) {
  if (native()) return (era() ? connectEra : connectClimb)(verb, entityId, origin, undefined,
    vm.cards.find(card => card.verb === verb)?.name ?? origin?.textContent.trim());
  const result = resolveWorldVerb(state, verb, entityId);
  if (!result.allowed) return;
  if (result.loreKey) {
    const lore = worldLore(state, entityId)?.[storyLocale(locale)];
    if (lore) sheet('lore', entityTitle(entityId), paragraph(lore), closeButton(), origin);
  } else if (result.requiresConfirm) {
    offer = { command: result.command };
    sheet(verb, t(verb), confirmation(verb, entityId, result), closeButton('cancel') + confirmButton(), origin);
  } else if (result.command) {
    commit(result.command);
  } else if (verb === 'decrypt') {
    offer = { verb, entityId };
    decryptSheet(origin);
  } else if (verb === 'upgrade') {
    offer = { verb, entityId };
    upgradeSheet(result, origin);
  } else if (result.params.sides) {
    // World definitions can offer the same challenge on both sides.
    offer = { verb, entityId };
    sheet('faction', t(verb), `<div class="worlds-picks">${result.params.sides.map(side =>
      button(`faction-${side}`, esc(t(side)))).join('')}</div>`, closeButton('cancel'), origin);
  }
}

const stripPatterns = Object.freeze({ 'short-short-long': '··—', 'long-short-short': '—··' });
function decryptSheet(origin, selection, result) {
  offer.command = result?.command;
  const hint = result?.reasonKey;
  const picks = Object.entries(stripPatterns).map(([pattern, marks]) => button(`pattern-${pattern}`,
    `<span class="strip-marks" aria-hidden="true">${marks}</span>${esc(t(pattern))}`,
    `aria-pressed="${selection === pattern}" aria-describedby="strip-prompt${hint && selection === pattern ? ' strip-hint' : ''}"
    ${(selection ?? 'short-short-long') === pattern ? 'autofocus' : ''}`));
  const prompt = state.deal?.layout === 'pool' ? 'cipherPrompt' : 'decryptPrompt';
  sheet('decrypt', t('researcherTitle'), `<p id="strip-prompt">${esc(t(prompt))}</p>
    <div class="worlds-picks">${picks.join('')}</div>${hint ? `<p id="strip-hint">${esc(t(hint))}</p>` : ''}`,
  button('close-sheet', esc(t('cancel'))) + button('print-strip', esc(t('printStrip')), offer.command ? '' : 'disabled'), origin);
}

function upgradeSheet(result, origin, selection) {
  const { verb, entityId } = offer;
  const picks = result.params.eligible.map(id => button(`pick-${id}`, esc(vm.print(state.deck.find(card => card.id === id)).name),
    `aria-pressed="${id === selection}"`));
  const card = selection && vm.print({ ...state.deck.find(card => card.id === selection), upgraded: true });
  sheet('upgrade', t(verb), `${paragraph(forecast(state, verb, entityId, result, t, locale))}<div class="worlds-picks">${picks.join('')}</div>
    ${card ? paragraph(`${card.name} · ${t('energyAmount', card.cost)} · ${card.rules}`) : ''}`,
  closeButton('cancel') + confirmButton(!selection), origin);
  if (selection) modal.querySelector(`[data-control="pick-${selection}"]`).focus({ preventScroll: true });
}

function combatPreview(card, targetId) {
  if (!card?.playable || targetId == null) return null;
  const key = `${card.id}:${card.targetMode === 'all-enemies' ? '*' : targetId}`;
  if (!previews.has(key)) previews.set(key, tower() ? towerCombatPreview(session, vm, card, targetId) : era() ? eraCombatPreview(state, card, targetId, locale,
    hamlet() ? (_, id, target) => previewHamletPlay(session, id, target) : undefined) :
    describeConnectionPreview(combatContext(state), card.id, targetId, locale));
  return previews.get(key);
}

const center = ({ left, right, top, bottom }) => ({ x: (left + right) / 2, y: (top + bottom) / 2 });
function paintArrow(gesture, origin, active, preview) {
  climbAim.setAttribute('hidden', '');
  if (!origin || gesture.mode !== 'dragging') return arrow.hide();
  if (native()) {
    arrow.hide();
    if (!active) return;
    // Route through the outer gutter and the two fixed 6px gaps. The arrow
    // points at the target's lower edge without painting on prose or controls.
    const bounds = root.getBoundingClientRect();
    const from = origin.getBoundingClientRect();
    const to = active.getBoundingClientRect();
    const dock = bands.querySelector('.worlds-forecast').getBoundingClientRect();
    const x = center(from).x - bounds.left, y = dock.bottom - bounds.top + 3;
    const tx = center(to).x - bounds.left, ty = dock.top - bounds.top - 3;
    const left = x + tx < bounds.width;
    const rail = (left ? dock.left - 6 : dock.right + 6) - bounds.left;
    const bend = left ? 2 : -2;
    climbAim.querySelector('.arrow-curve').setAttribute('d', `M ${x} ${y} H ${rail + bend}
      C ${rail} ${y}, ${rail} ${y - 3}, ${rail} ${y - 6} V ${ty + 6}
      C ${rail} ${ty + 3}, ${rail} ${ty}, ${rail + bend} ${ty} H ${tx}`);
    climbAim.removeAttribute('hidden');
    return;
  }
  const { x, y } = gesture.point;
  const thumb = { left: x - 26, right: x + 26, top: y - 26, bottom: y + 26 };
  const labels = [...bands.querySelectorAll(
    '.worlds-target :is(strong, small), .worlds-kicker, .scene-heading, .worlds-rating, .worlds-arrival, .worlds-forecast [data-forecast-lane]'
  )].filter(node => !node.hidden);
  const rects = labels.map(node => node.getBoundingClientRect());
  const ink = labels.flatMap((node, i) => {
    if (!node.matches('.worlds-arrival, .worlds-forecast [data-forecast-lane]')) return rects[i];
    const range = document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()];
  });
  arrow.show(center(origin.getBoundingClientRect()), active ? center(active.getBoundingClientRect()) : gesture.point,
    active ? preview : null, bands.querySelector('.stage').getBoundingClientRect(), [thumb, ...rects], ink);
}

function towerCostText(card, preview) {
  if (!card) return '';
  if (card.hpForecast) return preview?.costLine || preview?.lineText || [card.hpForecast,
    card.playable && card.targetMode === 'single-enemy' && t('aimForEffects')].filter(Boolean).join(' · ');
  if (card.tidalMode === 'stance' || card.scaled) return preview?.lineText || card.scaled;
  return '';
}



function paint(gesture = idleGesture()) {
  const combat = vm.phase === 'combat';
  const dragging = gesture.mode === 'dragging';
  const card = vm.cards.find(card => card.id === (dragging || ((!combat || vm.costDock) && gesture.mode === 'pressed') ? gesture.cardId : gesture.selectedId));
  selectedCard = gesture.mode === 'idle' ? card : null;
  const drops = dropStates(gesture, vm);
  const activeId = dragging ? gesture.activeId : null;
  const single = card?.legalTargets.length === 1 || card?.targetMode === 'all-enemies';
  let preview = combat ? combatPreview(card, dragging && !card?.temper && !card?.tidalMode && !card?.scaled ? activeId : activeId ?? (single ? card.legalTargets[0] : null)) : null;
  if (!combat && activeId) {
    preview = { lineText: `${card.name} → ${displayedTarget(activeId)}`, tone: card.verb === 'attack' ? 'danger' : 'neutral' };
  }
  let active;
  for (const node of bands.querySelectorAll('[data-target-id]')) {
    const id = node.dataset.targetId;
    node.dataset.dropState = drops[id] ?? 'idle';
    if (id === activeId) active = node;
    if (combat) {
      const delta = preview?.targetDeltas[id];
      paintDelta(node, delta);
      if (tower()) {
        if (delta?.badgeText) node.setAttribute('aria-description', delta.badgeText);
        else node.removeAttribute('aria-description');
      }
    }
  }
  let origin;
  for (const node of bands.querySelectorAll('[data-card-id]')) {
    const selected = node.dataset.cardId === card?.id;
    if (selected) origin = node;
    const armed = selected && dragging && gesture.armed;
    node.dataset.cardState = !selected ? 'idle' : armed ? 'armed' : dragging ? 'dragging' : 'selected';
    if (armed) node.dataset.armed = 'true';
    else delete node.dataset.armed;
    node.setAttribute('aria-pressed', String(selected));
    if (tower() && combat) {
      const temper = preview?.temperTargets?.includes(node.dataset.cardId);
      node.toggleAttribute('data-temper-target', Boolean(temper));
      const description = temper ? t('temperTarget') : selected && (preview?.lineText || towerCostText(card, preview) || card.disabledReason);
      if (description) node.setAttribute('aria-description', description);
      else node.removeAttribute('aria-description');
    }
  }
  if (vm.entities.length) paintRoomForecast(card, gesture.hoveredId ?? forecastTarget(card));
  if (combat) {
    const cost = towerCostText(card, preview);
    paintBattleForecast(bands, { card, preview, cost, details: selectedCard, armed: gesture.armed,
      tone: card?.tidalMode === 'lethal' ? 'danger' : preview?.tone });
    aimBattleStage(bands, arrow, gesture, origin, active, cost ? null : preview);
  } else paintArrow(gesture, origin, active, preview);
}

function paintRoomForecast(card, entityId, origin) {
  if (!vm.entities.length) return;
  const climb = native();
  const result = card && entityId != null ? resolveVerb()(state, card.verb, entityId) : null;
  const plan = result?.params?.[climb ? 'attack' : 'plan'];
  const fight = climb ? null : attackDetails(state, plan, t, locale);
  const lang = storyLocale(locale);
  const beat = card ? climb ? card.name : storyText(framing(state, card.verb, entityId, result), lang) : echoText(lang);
  const lines = climb && result ? era() ? forecastModern(card.verb, result) : climbForecast(state, locale, card.verb, result) : null;
  const narrative = fight?.roster ?? (plan && lines ? lines[0] : plan?.kind === 'duel' ? `${beat} · ${t('noAlly')}` : beat);
  const mechanics = lines ? lines.slice(plan ? 1 : 0).join(' · ') : fight ? fight.mechanics.join('\n') :
    result ? forecast(state, card.verb, entityId, result, t, locale) : card ?
      card.disabledReason || card.forecast?.join(' · ') || card.micro || t('aimTarget') : vm.stillness ? t('restHint') : idleForecast(vm, t);
  bands.querySelector('.worlds-forecast').toggleAttribute('data-fight', !!fight);
  for (const node of bands.querySelectorAll('.worlds-target')) {
    const id = node.dataset.targetId;
    if (plan?.ally?.id === id) node.dataset.attackRole = 'ally';
    else if ((plan?.encounter?.enemies ?? plan?.enemies)?.some(enemy => enemy.id === id) || plan?.kind === 'duel' && plan.targetId === id) node.dataset.attackRole = 'enemy';
    else delete node.dataset.attackRole;
  }
  for (const [lane, text] of [['narrative', narrative], ['mechanics', mechanics]]) {
    const node = bands.querySelector(`[data-forecast-lane="${lane}"]`);
    if (node.textContent !== text) node.textContent = text;
  }
  const focused = bands.contains(document.activeElement) &&
    document.activeElement.closest('[data-card-id], [data-target-id]');
  const node = card && (origin || focused || verbNode(card.id));
  if (described && described.node !== node) {
    const { node, prior } = described;
    if (prior === null) node.removeAttribute('aria-description');
    else node.setAttribute('aria-description', prior);
    described = null;
  }
  if (node) {
    const description = [narrative, mechanics].filter(Boolean).join(' ');
    const prior = node.getAttribute('aria-description');
    described ??= { node, prior };
    if (prior !== description) node.setAttribute('aria-description', description);
  }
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
  onAction(action) {
    if (vm.phase === 'combat') commit({ ...action, campaignId: state.campaignId, revision: state.revision });
    else {
      const card = vm.cards.find(card => card.id === action.cardInstanceId);
      connect(card.verb, action.targetId, verbNode(card.id));
    }
  },
  onUnavailableTarget(id, entityId) { paintRoomForecast(vm.cards.find(card => card.id === id), entityId); },
  onInspectActor(id) {
    if (vm.phase === 'combat') {
      const { name, hp, maxHp, block, intent, statuses } = [vm.player, ...vm.enemies].find(actor => actor.id === id);
      sheet('entity', name, paragraph(`${t('healthLabel', hp, maxHp)} · ${t('blockAmount', block)}`) +
        (intent ? `<p>${icon(intent.icon)} ${esc(intent.compact)}</p>` : '') +
        (intent?.original ? paragraph(t('originalIntent', `${intent.original.name} · ${intent.original.label}`)) : '') +
        statuses.map(({ id, label, amount }) => paragraph(id === 'morning-rite' ? `☀ ${label} ${amount} · ${t('riteRule')}` :
          `${label} ${amount}`)).join('') +
        (id === 'player' ? (vm.statusCue?.detail ?? []).map(paragraph).join('') : ''), closeButton());
    } else {
      const entity = vm.entities.find(entity => entity.id === id);
      sheet('entity', entityTitle(id), paragraph(t(entity.entityKind)) + paragraph(t('inspectTarget')), closeButton());
    }
  },
});

// Hover and keyboard focus preview room actions without selecting or committing them.
for (const type of ['pointerover', 'pointerout', 'focusin', 'focusout']) bands.addEventListener(type, event => {
  if (!vm?.entities.length || blocked() || modal.open || (event.pointerType && event.pointerType !== 'mouse') || event.buttons) return;
  const node = event.target.closest(era() ? '[data-card-id], [data-target-id], .worlds-hand [data-control]' : '[data-card-id], [data-target-id]');
  if (!node || node.contains(event.relatedTarget)) return;
  const entering = type === 'pointerover' || type === 'focusin';
  const card = entering && vm.cards.find(card => card.id === (node.dataset.cardId ?? node.dataset.control)) || selectedCard;
  paintRoomForecast(card, (entering && node.dataset.targetId) || forecastTarget(card), entering ? node : undefined);
});

function details() {
  const card = selectedCard;
  if (!card || vm.phase !== 'combat') return;
  const targets = card.targetMode === 'all-enemies' ? card.legalTargets.slice(0, 1) : card.legalTargets;
  const lines = targets.map(id => {
    const preview = combatPreview(card, id);
    const name = targets.length > 1 ? vm.enemies.find(enemy => enemy.id === id)?.name : null;
    return `<p class="forecast-text" data-tone="${esc(preview.tone)}">${name ? `${esc(name)} — ` : ''}${esc(preview.lineText)}</p>`;
  });
  sheet('details', t('cardDetails'), `<div class="selected-card-detail">${cardDetail(card)}${era() && card.unplayable ? '' : paragraph(card.unplayable ?? t('energyAmount', card.cost))}
    <dl>${card.keywordDetails.map(({ name, text }) => `<dt>${esc(name)}</dt><dd>${esc(text)}</dd>`).join('')}</dl>
    ${lines.length ? lines.join('') : card.hpForecast ? paragraph(card.hpForecast) : ''}</div>`, closeButton(), verbNode(card.id));
}

function openJobSheet(origin, confirming = false, targetJobId = currentJobId() === 'rogue' ? 'warrior' : 'rogue') {
  const context = switchContext();
  const preview = previewJobSwitch(snapshot, targetJobId, context);
  // Unsafe legacy roots keep their original writer. Do not present them
  // as unregistered, or claim a job switch is possible at this boundary.
  const legacy = !isTraveler(snapshot) && context.registered && !context.recovery;
  const result = legacy ? { ...preview, reasonKey: storyFacts().storyAway ? 'notAtCamp' :
    session?.openCommission ? 'openCommission' : 'unsafeBoundary' } : preview;
  const jt = travelerTranslator(locale);
  offer = { targetJobId };
  const job = travelerJobSheet({ state: snapshot, currentJobId: context.recovery ? undefined : currentJobId(),
    result, print: vm.print, locale, confirming, persona: appearance.persona });
  sheet(confirming ? 'traveler-confirm' : 'traveler-job', jt('outfitter'), appearanceMarkup(appearance, locale) +
    `<section class="traveler-job-group"><h3>${esc(jt('job'))}</h3>${job}</section>`,
    closeButton('cancel') + button(confirming ? 'traveler-confirm' : 'traveler-review', esc(jt(confirming ? 'confirm' : 'review')),
      result.allowed ? '' : 'disabled aria-describedby="traveler-job-reason"'), origin);
}

function openLoadout(route, confirming = false, origin) {
  offer = { route };
  const allowed = tower() ? embarkQuote(session, route).allowed : validateEmbarkLoadout(session.base, session.heroId, route.loadout).allowed;
  sheet(confirming ? 'hamlet-confirm' : 'hamlet-loadout', t(confirming ? 'confirmEmbark' : 'loadout'),
    (tower() ? towerLoadoutMarkup : loadoutMarkup)(session, vm, route, confirming), closeButton('cancel') + (confirming ? button('hamlet-edit', esc(t('back'))) : '') +
    button(confirming ? 'hamlet-depart' : 'hamlet-review', esc(t(confirming ? 'embark' : 'confirmEmbark')), allowed ? '' : 'disabled'), origin);
}

function readPrincipal() {
  const node = modal.querySelector('#hamlet-principal');
  const { route } = offer;
  if (node) route.loadout = { ...route.loadout, principal: Math.max(0, Math.min(principalMax(session), Math.trunc(Number(node.value) || 0))) };
}

function openRecall(origin, picks = {}) {
  const preview = (tower() ? towerRecallSheet : recallSheet)(session, vm, picks);
  offer = { recall: picks, quote: preview.quote };
  const warning = session.activeLeg.scene.kind === 'minigame' ? paragraph(minigameText('loss', locale, session.activeLeg.scene.gameId)) : '';
  sheet('hamlet-recall', preview.title, warning + preview.body, closeButton('cancel') +
    (preview.normalDraft ? button('hamlet-pick-first', esc(t('pickFirst'))) : '') +
    button('hamlet-confirm-return', esc(preview.label)), origin);
}

function refreshHamletSheet(redraw, field) {
  const content = modal.querySelector('.drawer-content');
  const top = content.scrollTop;
  const focus = [...content.querySelectorAll('input')].indexOf(field);
  redraw();
  const next = modal.querySelector('.drawer-content');
  next.scrollTop = top;
  next.querySelectorAll('input')[focus]?.focus({ preventScroll: true });
}

root.addEventListener('input', event => { if (event.target.id === 'worlds-seed') seed = event.target.value; });
modal.addEventListener('change', event => {
  if (!hamlet() || saving) return;
  const field = event.target;
  const { name, value } = field;
  if (modal.dataset.sheet === 'hamlet-loadout' && offer?.route) {
    readPrincipal();
    if (!name) { field.value = offer.route.loadout.principal; return; }
    const { route } = offer;
    if (!Object.hasOwn(route.loadout, name)) return;
    route.loadout = toggleLoadout(route.loadout, name, value);
    refreshHamletSheet(() => openLoadout(route), field);
  } else if (modal.dataset.sheet === 'hamlet-recall' && offer?.recall) {
    const { recall } = offer;
    const kept = recall.keptIds ?? [];
    const picks = name === 'keptIds' ? { ...recall, keptIds: field.checked ? [...kept, value] : kept.filter(id => id !== value) } :
      { ...recall, [name]: value || null };
    refreshHamletSheet(() => openRecall(null, picks), field);
  }
});
root.addEventListener('click', event => {
  const clicked = event.target.closest('[data-control]');
  const id = clicked?.dataset.control;
  if (!id) return;
  if (id === 'reload-save') return location.reload();
  if (blocked()) return;
  if (clicked.dataset.paceChoice && modal.open && modal.contains(clicked)) {
    return pace.select(clicked.dataset.paceChoice);
  }
  if (clicked.dataset.personaChoice && modal.open && modal.contains(clicked)) {
    return appearance.select(clicked.dataset.personaChoice);
  }
  if (renderedHash !== location.hash) return void refreshExternal();
  if (storyChanged()) return showConflict();
  if (entry.kind === 'resume-story' && isTraveler(snapshot)) {
    const scene = session.activeLeg?.scene;
    const gameId = towerMinigameEntry(session);
    const submit = (verb, target = null, cell, rot) => {
      const slot = Number.isInteger(target) ? String(target) : target;
      const selection = isDigCellAction(verb) ? (verb === 'mg-place' ? { cell, rot } : { cell }) : undefined;
      const result = resolveModern(verb, slot, selection);
      if (result.allowed) commit(result.command);
    };
    const entrySheet = minigameControl(gameId, 'entry');
    const startId = minigameControl(gameId, 'start');
    if (gameId && id === minigameControl(gameId, 'enter') && !modal.open) {
      const details = gameId === KILN_CUP_DUEL ? { prize: towerCupPrize(session) } :
        gameId === FORGE_OVERHEAT ? { upgrades: towerMinigameUpgrades(session).length } : {};
      return sheet(entrySheet, minigameText('title', locale, gameId), minigameRules(gameId, locale, details),
        closeButton('cancel') + button(startId, esc(minigameText('start', locale, gameId))), clicked);
    }
    if (gameId && id === startId && modal.open && modal.dataset.sheet === entrySheet) return submit('mg-start', gameId);
    if (id === 'forge-confirm-leave' && modal.open && modal.dataset.sheet === 'forge-leave') return submit('mg-forfeit');
    if (handleMinigameControl(clicked, scene?.gameId, { view: scene?.view, modal, locale, submit,
      sheet: (key, title, content, foot, origin) => sheet(key, title, content, closeButton() + foot, origin) })) return;
  }
  const ready = entry.identity === 'ready' && hamlet();
  if (clicked.dataset.worldFixed) return connect(clicked.dataset.worldFixed, clicked.dataset.eraEntity ?? null, clicked);
  if (id.startsWith('start-') || id.startsWith('replace-')) {
    const [kind, heroId] = id.split('-');
    const replacing = kind === 'replace';
    if (replacing ? modal.dataset.sheet !== 'new-campaign' || !modal.open || failed : entry.kind !== 'portal' || entry.identity !== 'no-traveler') return;
    const campaignId = crypto.getRandomValues(new Uint32Array(4)).join('-');
    const inputSeed = replacing ? modal.querySelector('#replacement-seed').value : seed;
    void persist(createTraveler({ initialJobId: heroId, seed: inputSeed.trim() || crypto.getRandomValues(new Uint32Array(1))[0], campaignId }),
      { replacing: replacing && (!!state || recovery) });
    return;
  }
  if (ready && entry.kind === 'portal' && clicked.dataset.hamletDestination && !modal.open) {
    return openLoadout({ kind: clicked.dataset.hamletDestination, id: clicked.dataset.destination, loadout: newLoadout() }, false, clicked);
  }
  if (entry.kind === 'camp' && !modal.open && id.startsWith('hamlet-building-')) {
    const buildingId = id.slice('hamlet-building-'.length);
    const building = campBuildingSheetMarkup({ ...campOptions(), buildingId,
      upgrades: ready ? buildingSheet(session, locale, buildingId)?.body : '' });
    if (building) return sheet('hamlet-building', building.title, building.body, closeButton(), clicked);
  }
  if (entry.kind === 'resume-story' && native() && modal.open && offer?.climbPicker && id.startsWith('climb-pick-')) {
    const { verb, entityId, title } = offer.climbPicker;
    return connectClimb(verb, entityId, clicked, id.slice('climb-pick-'.length), title);
  }
  if (era() && modal.open && offer?.eraPicker && id.startsWith('era-pick-')) {
    const { eraPicker: picker, options, selection } = offer;
    if (id === 'era-pick-done') return connectEra(picker.verb, picker.entityId, clicked, selection, picker.title);
    const chosen = options.find(option => `era-pick-${option.id}` === id);
    if (chosen) return eraPicker(picker, clicked, chosen.selection);
  }
  if (entry.kind === 'resume-story' && native() && !modal.open) {
    const connectNative = era() ? connectEra : connectClimb;
    const direct = vm.cards.find(card => card.direct && card.id === id);
    if (direct) {
      if (!direct.playable) {
        const lane = bands.querySelector('[data-forecast-lane="mechanics"]');
        if (lane) lane.textContent = direct.disabledReason;
        return;
      }
      if (direct.group !== undefined) {
        const previous = subhand;
        subhand = direct.group;
        render();
        const openerId = { parts: 'offer-parts', choices: 'event-choices' }[previous] ?? previous;
        return focusHeading(control(subhand ? 'back' : openerId));
      }
      if (direct.picker) return era() ? eraPicker({ ...direct.picker, title: direct.name }, clicked) : climbPicker(direct, clicked);
      const { verb, entityId, selection } = direct.command;
      return connectNative(verb, entityId, clicked, selection, direct.name);
    }
    if (clicked.dataset.nodeId) return connectNative('select-node', clicked.dataset.nodeId, clicked);
    if (id === 'skip-draft') return connectNative('draft', null, clicked, null);
    if (id === 'continue-outcome') {
      dismissed = state.revision;
      render();
      return focusHeading(bands.querySelector('[data-node-status="reachable"]'));
    }
    if (id === 'read-story') {
      const title = `${vm.title} · ${t(vm.outcome ? 'readOutcome' : 'readStory')}`;
      return reader(title, [...vm.paragraphs, ...vm.quotes], clicked);
    }
  }
  if (modal.open && modal.dataset.sheet === 'decrypt' && offer?.verb === 'decrypt' && id.startsWith('pattern-')) {
    const selection = id.slice('pattern-'.length);
    if (Object.hasOwn(stripPatterns, selection)) {
      decryptSheet(null, selection, resolveWorldVerb(state, offer.verb, offer.entityId, selection));
    }
    return;
  }
  if (modal.open && offer && (id.startsWith('pick-') || id.startsWith('faction-'))) {
    const { verb, entityId } = offer;
    const selection = id.slice(id.indexOf('-') + 1);
    const result = resolveWorldVerb(state, verb, entityId, selection);
    if (result.allowed && result.command) {
      offer.command = result.command;
      if (verb === 'upgrade') upgradeSheet(result, null, selection);
      else sheet(verb, t(verb), confirmation(verb, entityId, result), closeButton('cancel') + confirmButton());
    } else {
      sheet(verb, t(verb), paragraph(t(result.reasonKey)), closeButton());
    }
    return;
  }
  switch (id) {
    case 'settings': settings(); break;
    case 'floor-pack': sheet('floor-pack', floorPackTitle(locale), tower() ? towerPackMarkup(session, locale) :
      floorPackMarkup(locale, hamlet() ? hamletPackInfo(session) : storyPackInfo(state, vm)), closeButton(), clicked); break;
    case 'camp-portal': case 'camp-register': visit(PORTAL_HREFS.chronicle); break;
    case 'resume-story': if (entry.identity === 'away') visit(WORLDS_HREF); break;
    case 'suspend-story': visit(CAMP_HREF); break;
    case 'camp-returns': openReturns(clicked); break;
    case 'camp-outfitter':
      if (entry.kind === 'camp' && !modal.open) openJobSheet(clicked);
      break;
    case 'traveler-review':
      if (modal.open && modal.dataset.sheet === 'traveler-job' && offer?.targetJobId) openJobSheet(clicked, true, offer.targetJobId);
      break;
    case 'traveler-confirm':
      if (modal.open && modal.dataset.sheet === 'traveler-confirm' && offer?.targetJobId) {
        const result = previewJobSwitch(snapshot, offer.targetJobId, switchContext());
        if (result.allowed) commit({ ...result.command, confirmed: true });
      }
      break;
    case 'hamlet-vault':
      sheet('hamlet-vault', portalTranslator(locale)('vault'), ready ? (tower() ? towerVaultMarkup : vaultMarkup)(session, vm) :
        paragraph(portalTranslator(locale)('noVault')), closeButton(), clicked);
      break;
    case 'vault-card-inspect': {
      if (!ready || !modal.open || modal.dataset.sheet !== 'hamlet-vault') break;
      const card = session.base.vaultCards.find(card => card.id === clicked.dataset.instance);
      if (!card) break;
      const face = vm.print(card), lock = jobLockLabel(currentJobId(), card, locale);
      sheet('hamlet-vault-card', face.name, `<div class="selected-card-detail">${cardDetail(face)}
        ${lock ? `<strong class="traveler-lock">${esc(lock)}</strong>` : ''}</div>`,
      closeButton() + button('hamlet-vault', esc(t('back'))));
      break;
    }
    case 'hamlet-aid': if (ready && modal.dataset.sheet === 'hamlet-building') connectEra('infirmary-aid', null, clicked, undefined, t('aidTitle')); break;
    case 'hamlet-review':
      if (offer?.route) { readPrincipal(); openLoadout(offer.route, true); }
      break;
    case 'hamlet-edit': if (offer?.route) openLoadout(offer.route); break;
    case 'hamlet-depart': {
      if (!offer?.route || modal.dataset.sheet !== 'hamlet-confirm') break;
      const { id, kind, loadout } = offer.route;
      const result = resolveModern('embark', id, { routeKind: kind, loadout });
      if (result.allowed) commit({ ...result.command, confirmed: true });
      break;
    }
    case 'hamlet-recall': if (session.activeLeg) openRecall(clicked); break;
    case 'hamlet-pick-first': {
      modal.close();
      bands.querySelector('.worlds-hand button')?.focus({ preventScroll: true });
      opener = null;
      break;
    }
    case 'hamlet-confirm-return':
      if (offer?.recall && modal.dataset.sheet === 'hamlet-recall') commit({ type: 'RETURN',
        campaignId: session.campaignId, revision: session.revision, legId: offer.quote.legId,
        reason: offer.quote.reason, ...offer.recall, confirmed: true });
      break;
    case 'close-sheet': modal.close(); break;
    case 'camp-recovery': case 'new-campaign':
      if (!failed) sheet('new-campaign', t('newCampaign'), paragraph(t(recovery ? 'recoverReplace' : 'replace')) +
        travelerChoices(t, locale, { replacing: true, persona: appearance.persona }), closeButton('cancel'), clicked);
      break;
    case 'extract-combat': connect('extract', null, clicked); break;
    case 'confirm-verb':
      if (offer?.command && modal.open && modal.dataset.sheet !== 'decrypt') commit({ ...offer.command, confirmed: true });
      break;
    case 'print-strip':
      if (offer?.command && modal.open && modal.dataset.sheet === 'decrypt') commit({ ...offer.command, confirmed: true });
      break;
    case 'deck': case 'items': case 'drawPile': case 'discardPile': case 'exhaustPile':
      input.clear(); inspector.open(id); break;
    case 'details': details(); break;
    case 'lang-zh': case 'lang-en': case 'locale':
      locale = id === 'locale' ? (locale === 'zh' ? 'en' : 'zh') : id.slice(5);
      saveLocale(storage, locale);
      render();
      if (root.querySelector('.inspector').open) inspector.refreshLocale();
      else settings();
      break;
    case 'end-turn': commit({ type: 'END_TURN', campaignId: state.campaignId, revision: state.revision }); break;
    case 'prev': case 'next': page += id === 'next' ? 1 : -1; render(); break;
  }
});
const revealSensitive = () => session?.activeLeg?.scene.kind === 'minigame' || Boolean(session?.lastReturn?.minigameReceipt) ||
  (tower() && Boolean(towerOutcome(session)?.minigame));
async function refreshExternal(options, incoming) {
  if (blocked()) return;
  const next = readBytes();
  if (storyChanged() && (revealSensitive() || hasMinigameJournal(incoming) || hasMinigameJournal(next))) {
    await waitForSaveTurn(WORLDS_SAVE_KEY);
    if (next !== readBytes()) return refreshExternal(options);
  }
  reverify(options);
}

window.addEventListener('storage', ({ key, newValue }) => {
  if (key === null || key === WORLDS_SAVE_KEY || key === CUSTOM_SAVE_KEY || key === LOCALE_KEY || storyParts.has(key)) {
    void refreshExternal({ localeChanged: key === LOCALE_KEY || key === null }, newValue);
  }
});
window.addEventListener('hashchange', () => void refreshExternal());
window.addEventListener('pageshow', ({ persisted }) => void refreshExternal({
  localeChanged: persisted && locale !== loadLocale(storage, navigator),
}));
if (revealSensitive()) {
  awaitingPublication = true;
  void waitForSaveTurn(WORLDS_SAVE_KEY).then(() => {
    awaitingPublication = false;
    if (storyChanged()) void refreshExternal();
    else render();
  });
} else render();
