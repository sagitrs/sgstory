import { arc } from './arc-link.js';
import { setRecallIntent } from './arc-panels.js';
import { COMBAT_PHASES, deepFreeze, sameData } from '../engine/types.js';
import { isMasterworkCard, TOWER_DEPTHS } from '../worlds/tower-catalog.js';
import { STARTING_GOLD } from '../worlds/climb-rules.js';
import { validWorldSeed } from '../engine/world-expedition.js';
import { isDigCellAction } from '../engine/dwarven-vein-dig.js';
import { FORGE_OVERHEAT } from '../engine/forge-overheat.js';
import { isCupGameId } from '../engine/cup-version.js';
import { mountStoryTable, storyTableTransition } from './story-table.js';
import { waitForDualSaveTurn } from './storage.js';
import { handleMinigameControl, hasMinigameJournal, minigameAnnouncement, minigameControl, miningFocus, minigameRules, minigameText } from './minigame-view.js';
import { rewardDetailCopy, rewardDetailMarkup } from './reward-detail.js';
import { HAMLET_BUILDINGS } from '../worlds/hamlet-rules.js';
import { campPriority } from './camp-priority.js';
import { quoteUpgradeTrack, validateEmbarkLoadout } from '../engine/hamlet-base.js';
import { previewJobSwitch, TRAVELER_MODE } from '../engine/traveler-run.js';
import { currentTowerNode, towerCupPrize, towerMinigameEntry, towerMinigameUpgrades } from '../engine/tower-run.js';
import { GAME_SOUND_KEY, mountGameAudio } from './audio-bus.js';
import { storyCopy } from './battle-stage-copy.js';
import { deriveCombatImpact, deriveStoryImpact } from './combat-impact.js';
import { aimBattleStage, combatInfoMarkup, mountBattleTiles, paintBattleForecast, paintCombatSound, quickTarget } from './battle-stage-view.js';
import { mountCombatImpact } from './combat-impact-view.js';
import { mountInspector } from './components/inspector.js';
import { cardDetail, esc, icon } from './components/primitives.js';
import { LOCALE_KEY, loadLocale, saveLocale } from './i18n.js';
import { bindInteraction, DRAG_THRESHOLD, dropStates, idleGesture } from './interaction.js';
import { mountTargetingArrow } from './overlay-arrow.js';
import { describeConnectionPreview } from './viewmodel.js';
import { worldsTranslator } from './worlds-copy.js';
import { echo, framing, storyText } from './worlds-story.js';
import { attackDetails, boundCount, button, combatContext, forecast, idleForecast, isCombat,
  storyLocale, targetName, travelerChoices } from './worlds-view.js';
import { syncTravelerStandees } from './battle-standees.js';
import { mountTravelerPersona } from './traveler-persona.js';
import { combatPaceMarkup, mountCombatPace, paintCombatPacePreferences } from './combat-pace.js';
import { jobName, appearanceMarkup, paintTravelerPreferences, travelerIdentity, travelerTranslator } from './traveler-copy.js';
import { jobLockLabel, travelerJobSheet } from './traveler-view.js';
import { towerTranslator } from './tower-copy.js';
import { embarkQuote, endGuardCopy, endRisk, needsEndGuard, storyForecast, towerCombatPreview, towerDestinationMarkup, towerForecast, towerLoadoutMarkup, towerMarkup, towerModel,
  towerOutcome, towerPackMarkup, towerPicker, towerRecallSheet, towerVaultMarkup } from './tower-view.js';
import { hamletTranslator } from './hamlet-copy.js';
import { buildingSheet, destinationMarkup, hamletForecast, hamletMarkup, hamletModel, hamletOutcome, hamletPackInfo,
  hamletPicker, hamletScene, loadoutMarkup, newLoadout, principalMax, recallSheet, toggleLoadout, vaultMarkup } from './hamlet-view.js';
import { paintDelta } from './worlds-era-view.js';
import { eraDiscovery, eraOutcome } from './worlds-era-story.js';
import { eraTranslator } from './worlds-era-copy.js';
import { floorPackButton, floorPackMarkup, floorPackTitle, storyPackInfo } from './floor-pack-view.js';

import { HAMLET_SNAPSHOT_LIMIT, WORLDS_SAVE_KEY, WORLDS_SAVE_KEY_V2 } from './story-envelope.js';
import { storyRunPackages } from './table-packages.js';
import { loadStory, prepareStory } from './story-lazy.js';
import { portalTranslator } from './portal-copy.js';
import { CAMP_HREF, PORTAL_HREFS, SANDBOX_HREF, TAVERN_HREF, WORLDS_HREF, START_HREF, parsePortalHash, campIdentity, resolveArcEntry, resolveWorldsEntry } from './portal-routes.js';
import { campBuildingSheetMarkup, campMarkup, portalMarkup, projectCampState, projectReturnsView, returnsSheetMarkup } from './portal-view.js';

import { contextModel } from './context-model.js';
import { releasePanelModel, renderReleasePanel, bindReleasePanel } from './release-panel.js';
import { consumeStoryBoot, mountStoryHost, snapshotStoryUI, mountCovers, inspectableChoices } from './story-host.js';
import { mountPresentationLife } from './presentation-life.js';
export { HOST_MODE, HOST_STYLES, createHostTemplate } from './story-host.js';

export async function mountHost(options) {
  return mountStoryHost(options, mountController);
}

async function mountController({ root, scope, route, navigate, life, publishContext, contextRails, release, bootIntent }) {
const { signal } = scope;
let bootCancelled = false;
const cancelBoot = () => { bootCancelled = true; };
const bootCurrent = () => !signal.aborted && !bootCancelled && !document.hidden && document.visibilityState !== 'hidden' &&
  !bootIntent.signal?.aborted && bootIntent.isCurrent?.() !== false && location.hash === '#start' &&
  bootIntent.routeToken != null && bootIntent.routeToken === (route?.routeToken ?? route?.routeKey) &&
  (bootIntent.generation === null || Number.isSafeInteger(bootIntent.generation)) &&
  (!history.state?.routeKey || history.state.routeKey === route?.routeKey);
if (bootIntent) {
  for (const type of ['pagehide', 'popstate', 'hashchange']) scope.listen(window, type, cancelBoot);
  for (const type of ['freeze', 'visibilitychange']) scope.listen(document, type, cancelBoot);
}
// Image errors do not bubble. Capture failures in the board and both drawers.
scope.listen(root, 'error', ({ target }) => {
  if (target?.tagName !== 'IMG') return;
  const frame = target.closest('.art[data-has-art="true"]');
  if (!frame) return;
  frame.dataset.hasArt = 'false';
  target.hidden = true;
}, { capture: true });
let storage;
try { storage = window.localStorage; } catch { /* Report unavailable storage below. */ }
function readBytes(key) {
  if (signal.aborted) return undefined;
  try { return storage?.getItem(key); } catch { return undefined; }
}
// Track the root and only its referenced ledger pages. Discovery and
// re-verification never open the writer or repair storage.
let storyRaw, storyParts = new Map(), snapshot, slot, recovery, migration;
let publishedRoot, generations, arcSession, unavailable = false, blockReplace = false;
const readRoots = () => ({ v2: readBytes(WORLDS_SAVE_KEY_V2), v1: readBytes(WORLDS_SAVE_KEY) });
const selectedRoot = roots => roots.v2 === null ? roots.v1 : roots.v2;
let roots;
function rootsChanged(before) {
  return !before || before.v2 !== readBytes(WORLDS_SAVE_KEY_V2) ||
    (before.v2 === null && before.v1 !== readBytes(WORLDS_SAVE_KEY));
}
function generationChanged(turn) {
  return generations && (generations.v2 !== turn.generations.v2 ||
    (roots.v2 === null && generations.v1 !== turn.generations.v1));
}
let discovering = false, screen, screenState, view;
function freshLocal() {
  return { advanced: false, expanded: false, dialog: null, pairs: [], keptIds: [], recallReason: null, dismissed: false,
    seed: '', cupGameId: arc?.DEFAULT_STORY_CUP, loadout: newLoadout(), selectedId: null };
}
let local = freshLocal(), recallContext;
const mountedActions = new WeakMap();
const stagedParts = new Map();
const writerStorage = storage && {
  getItem(key) {
    const bytes = readBytes(key);
    if (discovering) {
      storyParts.set(key, bytes);
      if (bytes === undefined) unavailable = true;
    } else if (saving && key.startsWith(WORLDS_SAVE_KEY + '.') && bytes !== null && !storyParts.has(key)) {
      // An immutable page from a previous failed publication can be reused.
      stagedParts.set(key, bytes);
    }
    if (bytes === undefined) throw new Error('Storage unavailable');
    return bytes;
  },
  setItem(key, bytes) {
    storage.setItem(key, bytes);
    if (key === WORLDS_SAVE_KEY || key === WORLDS_SAVE_KEY_V2) publishedRoot = bytes;
    else stagedParts.set(key, bytes);
  },
};
let entry, renderedHash, customRaw, customReceipt;
let arcStore, legacy, returns, loadingReturns = false;
async function prepareRoot(raw, ticket) {
  const prepared = selectedRoot(raw) === undefined ? {} : await prepareStory(raw, arcStore);
  if (signal.aborted || ticket !== request) return;
  if (prepared.decodeLegacy || !arc) legacy ??= await import('./story-legacy.js');
  if (signal.aborted || ticket !== request) return;
  arcStore = arc && storage && arc.createArcStore(writerStorage, arc.api, { signal, decodeLegacy: prepared.decodeLegacy });
}
async function prepareReturns() {
  if (parsePortalHash(location.hash).requestedReturn) returns ??= await loadStory('returns');
}
const isArc = value => arc && (value?.schema === 'worlds/9' || value?.schema === 'worlds/10' && value.rules === 'arc/2');
function readStory(turn, raw = readRoots()) {
  slot?.close?.();
  slot = arcSession = undefined;
  roots = raw;
  storyRaw = selectedRoot(roots);
  blockReplace = false;
  storyParts.clear();
  if (arc) {
    generations = turn.generations;
    arcStore?.invalidate();
    unavailable = turn.status !== 'ready' || storyRaw === undefined;
    migration = null;
    recovery = false;
    snapshot = null;
    if (unavailable) return;
    discovering = true;
    try {
      const found = arcStore.inspect(roots);
      recovery = found.kind === 'recovery';
      blockReplace = found.blockReplace === true;
      for (const [key, bytes] of found.refs) storyParts.set(key, bytes);
      if (!unavailable) snapshot = projectStory(found.state, storyRaw);
    } catch { recovery = blockReplace = true; }
    finally { discovering = false; }
    return;
  }
  const { run } = legacy.worldsTravelerCodec({ getItem(key) {
    const bytes = readBytes(key);
    storyParts.set(key, bytes);
    return bytes;
  } }).decode(storyRaw);
  ({ recovery = false, migration } = run);
  try { snapshot = projectStory(run.state, storyRaw); }
  catch { snapshot = null; recovery = true; }
}
const isTraveler = value => value?.mode === TRAVELER_MODE;
// Project safe camps without promoting the root. Unsafe legs and commissions
// keep their pinned reducer until the action that actually brings them home.
const projectStory = (value, raw) => !value || isArc(value) || isTraveler(value) ? value :
  legacy.projectTravelerCarry(value, raw) ?? legacy.projectSafeBridge6(value);

const storyChanged = () => rootsChanged(roots) ||
  [...storyParts].some(([key, bytes]) => bytes !== readBytes(key));
const baseSession = value => isArc(value) ? arc.api.arcTower(value) : isTraveler(value) ? legacy.travelerTowerView(value) : value?.mode === 'bridge6' ? value.v6 : value;
const hasCamp = value => ['tower', 'hamlet'].includes(value?.mode);
const presented = value => value?.mode === 'bridge5' ? presented(value.v5) : value?.mode === 'bridge4' ? presented(value.v4) :
  value?.mode === 'bridge' ? value.v3 : hasCamp(value) ? hamletScene(value) : value;
let session = baseSession(snapshot), state = presented(session);
const tower = () => session?.mode === 'tower';
const hamlet = () => hasCamp(session);
const era = () => hamlet() || state?.mode === 'eras';
const native = () => era() || state?.mode === 'climb';
const resolveModern = (verb, id, selection) => isArc(snapshot) ?
  quote({ type: 'VERB', verbId: verb, entityId: id ?? null, ...(selection !== undefined && { selection }) }) :
  isTraveler(snapshot) ?
  legacy.resolveTravelerVerb(snapshot, verb, id, selection) : hamlet() ?
    (tower() ? legacy.resolveTowerVerb : legacy.resolveHamletVerb)(session, verb, id, selection) : legacy.resolveEraVerb(state, verb, id, selection);
const resolveVerb = () => era() ? (_, ...args) => resolveModern(...args) : native() ? legacy.resolveClimbVerb : legacy.resolveWorldVerb;
const forecastModern = (verb, result) => hamlet() ?
  (tower() ? towerForecast : hamletForecast)(session, vm, verb, result) : legacy.eraForecast(state, locale, verb, result);
let subhand, dismissed;
let locale = loadLocale(storage, navigator);
let t;
let vm, page = 0, seed = '', saving = false, failed = storyRaw === undefined;
let offer, opener, selectedCard, message, departure;
let lastEcho, announced, described;
const echoText = lang => [storyText(lastEcho?.key, lang, lastEcho?.healed), lastEcho?.eraText?.[lang],
  ...(lastEcho?.announcements ?? []).map(key => eraTranslator(lang === 'zh-CN' ? 'zh' : 'en')(key))].filter(Boolean).join(' ');
const previews = new Map(), forecasts = new Map();
const shownCombo = new Set();
let firstCampaign, hintCard, comboEcho;
let seenStory = false;
function forecastFor(cardInstanceId, targetId = null) {
  if (!cardInstanceId) return vm.storyBattle.forecast;
  // This map lives for one rendering of one immutable tower revision.
  const key = JSON.stringify([cardInstanceId, targetId]);
  if (!forecasts.has(key)) forecasts.set(key, storyForecast({ tower: session, candidate: { cardInstanceId, targetId } }));
  return forecasts.get(key);
}

const bands = root.querySelector('.bands');
const notice = root.querySelector('.notice');
const storyLive = root.querySelector('[data-testid="story-live"]');
const modal = root.querySelector('.worlds-sheet');
const conflict = root.querySelector('.save-conflict');
const inspectorDialog = root.querySelector('.inspector');
const pace = mountCombatPace(storage, window, () => {
  retirePresentation();
  paintCombatPacePreferences(root, pace, locale);
}, { signal });
const audio = mountGameAudio({ signal, storage, events: window, onChange: paintSound });
life ??= mountPresentationLife({ root, signal, audio });
function tableFrame() {
  const leg = session?.activeLeg;
  if (entry?.kind !== 'resume-story' || leg?.scene.kind !== 'minigame' || local.dialog) return;
  const { gameId, view } = leg.scene;
  const sourceNodeId = currentTowerNode(session)?.id;
  return { campaignId: snapshot.campaignId, revision: snapshot.revision, sourceNodeId, gameId, view,
    sceneId: JSON.stringify([leg.legId, sourceNodeId, gameId]) };
}
const tableCurrent = () => ({ campaignId: snapshot?.campaignId, revision: snapshot?.revision,
  route: route?.routeKey, routeCommitted: !root.inert && !invalidated && !signal.aborted &&
    renderedHash === location.hash && (!route?.mode || route.mode === 'worlds') });
const tables = mountStoryTable({ root, signal, audio, life, pace, locale: () => locale, current: tableCurrent,
  fallback() { if (tableFrame() && tableCurrent().routeCommitted && !saving) render(); } });
function restoreTable() {
  const frame = tableFrame();
  if (!frame || !tables.options(frame.gameId).cinema) return;
  const restore = () => {
    if (tableCurrent().routeCommitted && !saving && tableFrame()?.view === frame.view)
      void tables.restore(frame);
  };
  if (root.inert && typeof requestAnimationFrame === 'function') scope.raf(restore);
  else restore();
}
const syncCovers = mountCovers({ scope, life, contextRails, modal, conflict, inspector: inspectorDialog });
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
scope.listen(motion, 'change', retirePresentation);
function resize() {
  if (vm) input.cancelCapture();
  retirePresentation();
}
scope.listen(window, 'resize', resize);
if (window.visualViewport) scope.listen(window.visualViewport, 'resize', resize);
const impacts = mountCombatImpact(root, { signal, getPace: () => pace.pace, audio });
const arrow = mountTargetingArrow(root);
const climbAim = root.querySelector('.climb-aim');
const control = id => bands.querySelector(`[data-control="${id}"]`);
const settingsControl = () => control('open-settings') ?? control('settings');
let battlePointer = false, deferredPersona = false;
const appearance = mountTravelerPersona(storage, window, () => {
  paintTravelerPreferences(root, appearance, locale);
  syncTravelerStandees(root, appearance.persona, { deferBattle: battlePointer });
  deferredPersona = battlePointer;
}, { signal });
function inspectorModel() {
  if (!screen?.story) return vm;
  return { ...vm, story: screen.story, inspectorZones: screen.inspectorZones?.() ?? vm.inspectorZones };
}
const inspector = mountInspector(root.querySelector('.inspector'), inspectorModel, id => {
  // The native dialog may already be closed before its queued close event.
  // Don't steal keyboard focus if the player has since returned to the board.
  if (!document.activeElement?.matches('.battle-tray [data-card-id], .battle-stage .actor')) {
    control(id)?.focus({ preventScroll: true });
  }
}, { get story() { return screen?.story; } });

const storyFacts = () => ({
  hasStory: Boolean(snapshot), storyRecovery: unavailable || recovery || storyRaw === undefined,
  storyAway: session?.activeLeg != null || Boolean(snapshot?.meta?.pending),
  // Native Hamlet camp is a safe base for its own writer even when an open
  // commission defers promotion to Tower.
  legacyBridge: snapshot?.mode === 'bridge6' && !hamlet(),
});
const currentJobId = () => session?.activeLeg?.jobId ?? session?.heroId ?? state?.heroId;
const jobBadge = () => travelerIdentity(currentJobId(), locale);
let priority, paused = false;
function campOptions(extra = {}) {
  const facts = storyFacts(), jobId = currentJobId();
  const options = { ...facts, storyState: session, locale, jobBadge: jobBadge(), jobId, persona: appearance.persona, ...extra };
  const camp = projectCampState(options);
  const tracks = [];
  if (camp.canUpgrade && hamlet() && (!view || (view.revision === snapshot.revision && view.campaignId === snapshot.campaignId))) {
    for (const building of HAMLET_BUILDINGS) for (const { id } of building.tracks) {
      const track = { ...quoteUpgradeTrack(session.base, id) };
      if (view) track.choice = view.choices.find(c => c.key === 'upgrade-track/' + id + '/-') ?? null;
      tracks.push(track);
    }
  }
  const leg = session?.activeLeg;
  const receipt = projectReturnsView(options);
  const identity = campIdentity(facts);
  options.priority = campPriority({
    identity, unavailable, jobLabel: (!view || view.job === jobId) && jobName(jobId, locale),
    location: { floor: TOWER_DEPTHS[view?.depth ?? leg?.depthId]?.floor, row: view?.row ?? leg?.scene.r },
    phase: { scene: view?.scene ?? leg?.scene.kind, pending: view?.pending }, paused,
    receipt: { ...receipt, lastReturn: session?.lastReturn }, treasury: camp.stats?.treasury, tracks, locale,
    next: { kind: 'goal', label: portalTranslator(locale)('portal') },
  });
  return options;
}
const switchContext = () => ({ registered: Boolean(snapshot), recovery: recovery || storyRaw === undefined,
  atCamp: entry?.kind === 'camp' && entry.identity === 'ready' && session?.activeLeg === null });
let awaitingPublication = false, preparing = false;
const blocked = () => preparing || awaitingPublication || saving || conflict.open;
function readReturns() {
  customRaw = readBytes(returns?.CUSTOM_SAVE_KEY);
  customReceipt = returns.customCodec.decode(customRaw).run.state;
  return campOptions({ requestedReturn: entry?.requestedReturn, customReceipt });
}
const protectedStoryMessage = () => paragraph(locale === 'zh' ?
  '无法验证故事存档。已保留原始数据，请重试或使用兼容版本。' :
  'Story save could not be verified. Your data is preserved. Retry or open a compatible version.');
const retryStoryButton = () => button('reload-save', locale === 'zh' ? '重试' : 'Retry');

function storyPortal(memories) {
  const { section, identity } = entry, pt = portalTranslator(locale);
  const body = identity === 'ready' ? (tower() ? towerDestinationMarkup : destinationMarkup)(session, locale, section) :
    identity === 'away' ? paragraph(pt('away')) + button('resume-story', esc(pt('resumeStory'))) :
    identity === 'recovery' ? paragraph(pt('recoverReplace')) + button('camp-recovery', esc(pt('recoverStory')), 'aria-haspopup="dialog"') :
    `<section class="portal-registration"><h2>${esc(pt('registerTraveler'))}</h2>${paragraph(pt('noTraveler'))}
      ${travelerChoices(pt, locale, { seed, registering: true, persona: appearance.persona })}</section>`;
  const brief = identity === 'ready' && section === 'chronicle' ? memoryBrief(memories) : '';
  return portalMarkup({ activeSection: section, locale, body: body + brief, headerMeta: jobBadge() });
}

function verifiedMemories() {
  if (!isArc(snapshot) || recovery || unavailable) return [];
  try {
    const list = arc.readKeepsakes?.(snapshot);
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

const memoryTitle = () => locale === 'zh' ? '纪念卡' : 'Keepsakes';
function memoryBrief(memories) {
  const latest = memories.at(-1);
  if (!latest) return '';
  // The last sentence is the change at F20, after the byline and outcome.
  const text = arc.api.storyCopy(latest.changeId, locale).trim().split(/(?<=[.。])\s*/).at(-1);
  return text ? `<p data-arc-memory-brief>${esc(text)}</p>` : '';
}

function storyCamp(options, memories) {
  priority = options.priority;
  const html = campMarkup(options);
  if (!memories.length || entry.identity !== 'ready') return html;
  const review = button('memory-open', esc(memoryTitle()), 'data-arc-local="memory-open" aria-haspopup="dialog"');
  return html.replace('<div class="hamlet-buildings">', match => review + memoryBrief(memories) + match);
}

function reviewMemories(node) {
  const memories = verifiedMemories();
  if (!memories.length || entry.kind !== 'camp' || entry.identity !== 'ready' || modal.open || !bands.contains(node)) return;
  const body = memories.map(memory => {
    const markup = arc.keepsakeMarkup?.(memory, { locale, print: vm.print, review: true });
    return markup || `<article>${memoryBrief([memory])}</article>`;
  }).join('');
  sheet('memory', memoryTitle(), body, button('memory-close', esc(t('close')), 'data-arc-local="memory-close" autofocus'), node);
}

let runId, offlineRun, hovered, focusedItem, choices, contextFrame;
let committedLog = [];
const publicLine = (kind, text) => ({ kind, public: true, text });
function updateContext() {
  contextFrame = null;
  if (!publishContext || signal.aborted || !vm) return;
  const camp = entry.kind === 'camp' && !unavailable && priority;
  const revision = view?.revision ?? snapshot?.revision;
  const selected = screen?.inspectHand?.(gestureState.cardId ?? gestureState.selectedId) ??
    (screen?.flow?.selectedKey ? choices?.get(choiceNode(screen.flow.selectedKey)) : null);
  const item = selected ?? focusedItem ?? hovered;
  let forecast;
  if (item?.kind === 'card') {
    const card = vm.cards.find(c => c.id === item.key);
    const target = gestureState.activeId ?? card?.legalTargets?.[0];
    const preview = combatPreview(card, target);
    const name = vm.enemies?.find(e => e.id === target)?.name;
    forecast = { ...publicLine('forecast', [name, preview?.lineText].filter(Boolean).join(' · ')), key: item.key, revision };
  }
  const scene = camp ? camp.title : screen?.routeText || vm.battle?.name || bands.querySelector('h1')?.textContent;
  const hints = camp ? [camp.suggestion?.detail] : screen && view?.pending ?
    [...bands.querySelectorAll('[data-arc-reason], [data-arc-cost]')].map(node => node.textContent) : [];
  publishContext(contextModel({ host: 'worlds', locale, revision,
    scene: { ...publicLine('scene', scene), runId }, objective: publicLine('objective', camp ? camp.detail : vm.title),
    publicRoute: publicLine('route', camp?.returnLine), selected, focus: focusedItem, hover: hovered,
    forecast, committedLog, hints: hints.map(text => publicLine('hint', text)) }));
}
function scheduleContext() {
  if (!publishContext || contextFrame || signal.aborted) return;
  if (typeof requestAnimationFrame === 'function') contextFrame = scope.raf(updateContext);
  else updateContext();
}
for (const type of ['focusin', 'focusout', 'pointerover', 'pointerout']) scope.listen(bands, type, event => {
  if (!publishContext || !screen || (event.pointerType && event.pointerType !== 'mouse')) return;
  const node = event.target.closest('[data-card-id]') ?? event.target.closest('[data-arc-choice-key]');
  if (!node || (event.relatedTarget && node.contains(event.relatedTarget))) return;
  const item = type.endsWith('out') ? null : choices?.get(node) ?? screen.inspectHand?.(node.dataset.cardId);
  if (type.startsWith('focus')) focusedItem = item;
  else hovered = item;
  scheduleContext();
});
let offlinePackageKey, pendingPrepare;
function syncRun() {
  const id = snapshot && JSON.stringify([snapshot.campaignId, session?.activeLeg?.legId]);
  if (runId !== id) committedLog = [];
  runId = id;
  const packages = ['worlds', 'story-quick', 'story-current'];
  if (snapshot && !view) packages.push('story-legacy');
  const leg = session?.activeLeg;
  const main = leg?.world === 'kiln' && leg.routeKind === 'chronicle' && !leg.peaceful && !leg.transit;
  const cupGameId = snapshot?.meta?.cupGameId;
  if (view || isTraveler(snapshot)) packages.push(...storyRunPackages({
    schema: snapshot.schema, rules: snapshot.rules, cupGameId, floor: main ? leg.depthId : null,
    activeGameId: leg?.scene.kind === 'minigame' ? leg.scene.gameId : null,
  }));
  const key = JSON.stringify([id, leg?.depthId, snapshot?.schema, snapshot?.rules, cupGameId, packages]);
  if (offlineRun !== key) {
    offlineRun = key;
    // Same-package restarts still revoke eligibility, but only a package change starts a download.
    const offline = release?.offline;
    offline?.setRun?.(packages);
    const packageKey = JSON.stringify(packages);
    if (offlinePackageKey === packageKey) return;
    offlinePackageKey = packageKey;
    pendingPrepare = null;
    if (!packages.length || typeof offline?.prepare !== 'function' || document.hidden) return;
    const prepare = () => {
      if (signal.aborted || pendingPrepare !== prepare || document.hidden) return;
      pendingPrepare = null;
      void offline.prepare({ auto: true }).catch(() => {});
    };
    pendingPrepare = prepare;
    if (typeof requestAnimationFrame === 'function') scope.raf(prepare);
    else queueMicrotask(prepare);
  }
}

function render(projection, receipts = [], pendingTable) {
  if (!saving) retirePresentation();
  firstCampaign = hintCard = comboEcho = undefined;
  if (isArc(snapshot) && guardEnabled === undefined) syncGuard();
  if (vm) input.clear();
  arrow.hide();
  climbAim.setAttribute('hidden', '');
  previews.clear();
  forecasts.clear();
  t = (tower() ? towerTranslator : hamlet() ? hamletTranslator : era() ? eraTranslator : worldsTranslator)(locale);
  renderedHash = location.hash;
  entry = arc ? resolveArcEntry({ hash: renderedHash, identity: campIdentity(storyFacts()),
    pending: Boolean(snapshot?.meta?.pending) }) : resolveWorldsEntry({ hash: renderedHash, ...storyFacts() });
  if (arc && renderedHash === '#start' && snapshot) {
    canonical(entry.kind === 'resume-story' ? WORLDS_HREF : CAMP_HREF);
    renderedHash = location.hash;
  }
  if (replacingRoute === WORLDS_HREF && entry.kind === 'portal' && storyFacts().storyAway) {
    entry = arc ? resolveArcEntry({ hash: '', identity: campIdentity(storyFacts()), pending: Boolean(snapshot?.meta?.pending) })
      : resolveWorldsEntry({ hash: '', ...storyFacts() });
  }
  const upstairs = entry.kind === 'resume-story';
  const shellVM = { locale, phase: 'base', palette: 'base', band: entry.kind === 'portal' ? 'portal-entry' : 'hamlet-base', cards: [], entities: [] };
  const options = { seed, page, recovery, narrative: echoText(storyLocale(locale)), persona: appearance.persona };
  screenState = snapshot;
  if (snapshot || recovery) seenStory = true;
  view = isArc(snapshot) ? arc.api.arcPublic(snapshot) : null;
  const memories = verifiedMemories();
  const routeMotion = verifiedStep(projection);
  const story = { soundEnabled: audio.enabled, table: tables.options(session?.activeLeg?.scene.gameId),
    transition: storyTableTransition(pendingTable, session?.activeLeg?.scene), toleranceXP: snapshot?.meta?.toleranceXP };
  screen = entry.kind === 'start' || (upstairs && view) ? arc.presentArc({
    api: arc.api, state: snapshot, publicView: view, towerView: session, local, locale, persona: appearance.persona, page, narrative: options.narrative, subhand,
    story, memories, routeMotion, receipts,
  }) : null;
  if (screen?.legacyDraft) local.legacyDraft = screen.legacyDraft;
  vm = screen ? screen.vm ?? shellVM : !upstairs && (entry.identity !== 'ready' || !hamlet()) ? shellVM :
    hamlet() ? (tower() ? towerModel : hamletModel)(session, locale, { subhand, dismissed }) : native() ?
    (era() ? legacy.eraModel : legacy.climbModel)(state, locale, { subhand, dismissed }) : legacy.worldsModel(state, locale);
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
  bands.toggleAttribute('data-f20-entry', !upstairs || Boolean(screen && !screen.vm));
  bands.style.overflowY = screen && !screen.vm ? 'auto' : '';
  bands.innerHTML = blockReplace && entry.kind !== 'camp' ? `<section data-portal-camp="recovery" role="alert">
    ${protectedStoryMessage()}${retryStoryButton()}</section>` : unavailable ? `<section role="alert">${paragraph(locale === 'zh' ?
    '暂时无法安全读取故事存档，请重试。' : 'Story storage is unavailable. Please retry.')}
    ${retryStoryButton()}</section>` :
    screen ? screen.html : entry.kind === 'camp' ? storyCamp(entry.requestedReturn ? readReturns() : campOptions(), memories) :
    entry.kind === 'portal' ? storyPortal(memories) :
    hamlet() ? (tower() ? towerMarkup : hamletMarkup)(session, vm, { ...options, story }) :
    (era() ? legacy.eraMarkup : native() ? legacy.climbMarkup : legacy.worldsMarkup)(state, vm, options);
  if (release && (entry.kind === 'start' || unavailable) && !settingsControl()) {
    (bands.querySelector('.arc-start-extras') ?? bands).insertAdjacentHTML?.('beforeend',
      button('settings', esc(t('settings')), 'class="arc-control arc-secondary" aria-haspopup="dialog"'));
  }
  if (screen && view?.pending && !local.dialog && !settingsControl() && !control('suspend-story') &&
      !Object.values(screen.actions).some(action => action.kind === 'local' && action.id === 'pause')) {
    bands.querySelector('[data-arc]')?.insertAdjacentHTML('afterbegin',
      button('suspend-story', locale === 'zh' ? '暂停' : 'Pause', 'class="arc-control"'));
  }
  if (local.dialog === 'recall' && view?.recall) {
    const warnings = bands.querySelector('[data-arc-recall-warning]');
    const warn = (kind, text) => {
      if (!warnings || warnings.querySelector(`[data-arc-warning="${kind}"]`)) return;
      warnings.insertAdjacentHTML('beforeend', `<p class="arc-warning" data-arc-warning="${kind}" role="alert">${esc(text)}</p>`);
    };
    if (view.scene === 'minigame') warn('minigame', minigameText('loss', locale, state.scene.gameId));
    if (view.pending || view.scene === 'reward') warn('pending', locale === 'zh' ?
      '召回将放弃当前未完成的选择。' : 'Recall abandons the unfinished choice.');
    if (view.contract?.accepted && view.scene === 'fight') warn('escort', locale === 'zh' ?
      '本战不会获得胜印。' : 'This fight earns no escort stamp.');
  }
  // Route every Story button through bindInteraction's matching press/up
  // adapter, including controls whose only public identity is an action key.
  if (screen) for (const node of bands.querySelectorAll('button[data-arc-action], button[data-arc-local]')) {
    const { arcAction: key, arcLocal, arcChoiceKey, legacyKind: kind, legacyKey, legacyDesired } = node.dataset;
    const edit = arcLocal === 'legacy-edit' && Object.freeze({ kind, key: legacyKey, desired: Number(legacyDesired) });
    mountedActions.set(node, Object.freeze({ screen, key, arcChoiceKey, edit }));
    node.dataset.control ??= 'arc-' + (key ?? arcLocal);
  }
  mountBattleTiles(bands, vm);
  syncTravelerStandees(bands, appearance.persona);
  renderNotice();
  if (vm.storyBattle) paintSound();
  bands.dataset.panelKey = 'story';
  const stage = bands.querySelector('.camp-stage');
  if (stage) stage.dataset.panelKey ??= 'camp';
  syncCovers(local.dialog);
  syncRun();
  if (!saving) restoreTable();
  focusedItem = hovered = null;
  if (publishContext) choices = inspectableChoices(bands, screen, view);
  scheduleContext();
}

function reverify({ force = false, localeChanged = false, turn, raw } = {}) {
  if (blocked()) return;
  const changed = Boolean(turn) || storyChanged();
  const returnsOpen = modal.open && modal.dataset.sheet === 'camp-returns';
  const receiptChanged = (returnsOpen || entry?.requestedReturn) && customRaw !== readBytes(returns?.CUSTOM_SAVE_KEY);
  if (!force && !changed && !receiptChanged && !localeChanged && renderedHash === location.hash) return;
  const keepReturns = returnsOpen && renderedHash === location.hash;
  const focused = (modal.open ? opener : document.activeElement)?.dataset;
  closeSheet();
  inspectorDialog.close();
  syncCovers();
  offer = opener = null;
  if (arc && (changed || renderedHash !== location.hash)) {
    if (renderedHash !== location.hash) bands.scrollTop = 0;
    local = freshLocal();
    recallContext = null;
  }
  if (changed) {
    paused = false;
    retirePresentation();
    readStory(turn, raw);
    if (snapshot?.campaignId !== screenState?.campaignId || snapshot?.revision !== screenState?.revision) lastEnd = -Infinity;
    session = baseSession(snapshot);
    state = presented(session);
    failed = !unavailable && storyRaw === undefined;
    lastEcho = departure = message = subhand = dismissed = undefined;
    storyLive.textContent = '';
    page = 0;
  }
  if (localeChanged) locale = loadLocale(storage, navigator);
  render();
  if (keepReturns && entry.kind === 'camp') openReturns(control('camp-returns'));
  else focusHeading(arcFocus(focused) ?? control(focused?.control));
}

let replacingRoute;
function canonical(href) {
  if (navigate) {
    replacingRoute = href;
    if (!saving) void navigate(href, { replace: true });
  }
  else history.replaceState(history.state, '', href);
}
let navigating = false;
async function resumeStory() {
  if (entry.identity !== 'away' || blocked() || navigating || document.hidden) return;
  const prior = entry;
  if (arc && (isArc(snapshot) || revealSensitive())) {
    awaitingPublication = true;
    const ticket = ++request;
    const turn = await admittedTurn();
    if (signal.aborted || ticket !== request) return;
    awaitingPublication = false;
    if (prior !== entry || document.hidden || renderedHash !== location.hash) return;
    if (turn?.status !== 'ready' || generationChanged(turn) || storyChanged()) {
      return refreshExternal({ invalidate: true });
    }
    generations = turn.generations;
  }
  paused = false;
  return visit(WORLDS_HREF);
}
function visit(href) {
  if (navigating) return;
  retirePresentation();
  if (navigate) {
    navigating = true;
    return Promise.resolve(navigate(href, { returnToCamp: href === CAMP_HREF })).finally(() => { navigating = false; });
  }
  history.pushState(null, '', href);
  void refreshExternal({ force: true });
}

async function openReturns(origin) {
  const previous = entry;
  if (!returns) {
    if (loadingReturns) return;
    loadingReturns = true;
    bands.setAttribute('aria-busy', 'true');
    try { returns = await loadStory('returns'); }
    catch {
      if (!signal.aborted && previous === entry && !modal.open) sheet('returns-failed', portalTranslator(locale)('camp'),
        paragraph(locale === 'zh' ? '载入失败，请重试。' : 'Unable to load. Please retry.'), closeButton(), origin);
      return;
    }
    finally {
      loadingReturns = false;
      if (!signal.aborted) bands.removeAttribute('aria-busy');
    }
    if (signal.aborted || previous !== entry || blocked() || modal.open || document.hidden || storyChanged()) return;
  }
  const { title, body } = returnsSheetMarkup(readReturns());
  sheet('camp-returns', title, body, closeButton(), origin);
}

function renderNotice() {
  notice.textContent = [migration?.onwardTravelPay > 0 && t('migrationPay', migration.onwardTravelPay),
    departure?.count && t('purge', departure.count), departure?.defeat && t('defeatReturn'),
    lastEcho?.announcements?.length && lastEcho.announcements.map(key => t(key)).join(' '),
    message && t(message), failed && t('saveFailed'), vm.storyBattle && soundStatus()].filter(Boolean).join(' ');
  notice.toggleAttribute('data-announcement', Boolean(lastEcho?.announcements?.length));
  notice.hidden = !notice.textContent;
}

function showConflict() {
  local = freshLocal();
  offer = recallContext = null;
  retirePresentation();
  input.clear();
  closeSheet();
  conflict.innerHTML = `<header><h2 id="save-conflict-title">${esc(t('saveConflictTitle'))}</h2></header>
    <p id="save-conflict-body">${esc(t('saveConflictBody'))}</p><footer>${button('reload-save', esc(t('reloadSave')), 'data-reload-save autofocus')}</footer>`;
  conflict.showModal();
  syncCovers();
}
scope.listen(conflict, 'cancel', event => event.preventDefault());
scope.listen(conflict, 'keydown', event => { if (event.key === 'Escape') event.preventDefault(); });

// While awaiting durable publication, do not queue input from an older revision.
for (const type of ['pointerdown', 'click', 'keydown', 'cancel']) scope.listen(root, type, event => {
  if (!saving && !navigating && !(type === 'pointerdown' && !event.isPrimary && modal.open)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}, { capture: true });

const guardKey = 'sgstory.endTurnGuard.v1';
let guardEnabled, pageOnly = false;
function syncGuard() {
  if (!isArc(snapshot) || pageOnly) return;
  guardEnabled = readBytes(guardKey) !== '0';
  modal.querySelector('[data-control="end-turn-guard"]')?.setAttribute('aria-pressed', String(guardEnabled));
}

function toggleGuard(node) {
  if (!isArc(snapshot) || !modal.open || modal.dataset.sheet !== 'preferences' || !modal.contains(node)) return;
  disarmEnd();
  guardEnabled = !guardEnabled;
  node.setAttribute('aria-pressed', String(guardEnabled));
  try {
    storage.setItem(guardKey, guardEnabled ? '1' : '0');
    pageOnly = false;
  } catch { pageOnly = true; }
  const failure = locale === 'zh' ? '设置无法保存，仅在本页生效。' : 'Could not save this setting. It applies only on this page.';
  modal.querySelector('[data-guard-status]').textContent = pageOnly ? failure : '';
}

let gestureState = idleGesture(), armedEnd, restoreEnd;
let lastEnd = -Infinity;
function disarmEnd() {
  if (!armedEnd) return;
  restoreEnd();
  armedEnd = restoreEnd = null;
}

function liveEnd(node) {
  const fight = session?.activeLeg?.scene;
  return screen && screenState === snapshot && view?.campaignId === snapshot.campaignId &&
    view.revision === snapshot.revision && view.scene === 'fight' && !view.pending && vm.phase === 'combat' &&
    fight?.kind === 'fight' && fight.combat?.phase === COMBAT_PHASES.PLAYER &&
    view.choices.some(c => c.enabled && c.intent?.type === 'END_TURN') &&
    node === control('end-turn') && bands.contains(node) && !node.matches(':disabled, [aria-disabled="true"]') &&
    gestureState.mode === 'idle' && !blocked() && !invalidated && !(document.hidden && (guardEnabled || armedEnd)) &&
    !modal.open && !root.querySelector('.inspector').open && renderedHash === location.hash;
}

// Interaction synthesizes a detail-zero click on matching pointer release and
// filters compatibility clicks at document capture. Decide before bubble clears the hand.
scope.listen(root, 'click', event => {
  if (!isArc(snapshot)) return;
  const node = event.target.closest('[data-control]');
  if (node?.dataset.control !== 'end-turn') return disarmEnd();
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.detail > 1 || event.repeat) return;
  if (renderedHash !== location.hash) {
    retirePresentation();
    return void refreshExternal();
  }
  if (!liveEnd(node)) return disarmEnd();
  if (storyChanged()) return showConflict();
  const now = performance.now();
  if (now - lastEnd < 300) return;
  const { campaignId, revision } = view;
  const { legId, scene: fight } = session.activeLeg;
  const { turn } = fight.combat;
  const selected = vm.cards.find(card => card.id === gestureState.selectedId && card.playable);
  const selectedId = selected?.id ?? null;
  const aimed = Boolean(selected && gestureState.armed && selected.legalTargets.includes(gestureState.activeId));
  if (armedEnd && (armedEnd.button !== node || armedEnd.campaignId !== campaignId || armedEnd.revision !== revision ||
      armedEnd.legId !== legId || armedEnd.turn !== turn || armedEnd.sceneIdentity !== fight ||
      armedEnd.selectedId !== selectedId)) return disarmEnd();
  // Ending the turn discards any selected card's hypothetical effects.
  const risk = !armedEnd && guardEnabled ? endRisk({ fight, candidate: null }) : null;
  if (!armedEnd && needsEndGuard({ fight, selectedId, aimed, enabled: guardEnabled, risk })) {
    armedEnd = { campaignId, revision, legId, turn, sceneIdentity: fight, selectedId, button: node, armedAt: now };
    const original = node.textContent, label = node.getAttribute('aria-label');
    const { text, ariaLabel } = endGuardCopy(risk, locale, fight);
    restoreEnd = () => {
      node.textContent = original;
      if (label === null) node.removeAttribute('aria-label');
      else node.setAttribute('aria-label', label);
      delete node.dataset.endArmed;
      if (storyLive.textContent === ariaLabel) storyLive.textContent = '';
    };
    node.textContent = text;
    node.setAttribute('aria-label', ariaLabel);
    node.dataset.endArmed = '';
    storyLive.lang = storyLocale(locale);
    storyLive.textContent = ariaLabel;
    node.focus({ preventScroll: true });
    return;
  }
  if (armedEnd && now - armedEnd.armedAt < 300) return;
  disarmEnd();
  input.clear();
  if (!liveEnd(node) || session.activeLeg.scene !== fight || snapshot.revision !== revision) return;
  // persist holds the shared saving guard until the commit settles.
  lastEnd = now;
  commit({ type: 'END_TURN', campaignId, revision });
}, { capture: true });

// bindInteraction owns activation. Cancel its press if the pointer ever
// leaves a decision, even if it later returns to the same button.
const contacts = new Set();
scope.listen(root, 'pointerdown', event => contacts.add(event.pointerId), { capture: true });
for (const type of ['pointercancel', 'pointerup', 'lostpointercapture']) {
  scope.listen(document, type, event => contacts.delete(event.pointerId), { capture: true });
}
let decisionPress, cancelledDecision = false;
scope.listen(document, 'pointerdown', event => {
  cancelledDecision = false;
  const button = event.target.closest?.('button[data-arc-action], button[data-arc-local], .worlds-sheet button[data-control]');
  decisionPress = view && button && event.isPrimary && event.button === 0 && !blocked() ?
    { button, screen, snapshot, pointerId: event.pointerId, x: event.clientX, y: event.clientY } : null;
}, { capture: true });
for (const type of ['pointermove', 'pointerup', 'pointercancel']) scope.listen(document, type, event => {
  const press = decisionPress;
  if (!press || event.pointerId !== press.pointerId) return;
  const hit = document.elementFromPoint?.(event.clientX, event.clientY) ?? event.target;
  if (type === 'pointercancel' || press.screen !== screen || press.snapshot !== snapshot || blocked() ||
      !press.button.contains(hit) || Math.hypot(event.clientX - press.x, event.clientY - press.y) > DRAG_THRESHOLD) {
    cancelledDecision = true;
    decisionPress = null;
    input.clear();
  } else if (type === 'pointerup') decisionPress = null;
}, { capture: true });

scope.listen(document, 'pointerdown', event => {
  if (armedEnd && (!event.isPrimary || event.target !== armedEnd.button)) disarmEnd();
}, { capture: true });
scope.listen(document, 'click', event => {
  if (armedEnd && !root.contains(event.target)) disarmEnd();
}, { capture: true });
scope.listen(document, 'keydown', event => {
  if (!isArc(snapshot)) return;
  if (event.repeat && ['Enter', ' '].includes(event.key) && root.contains(event.target)) event.preventDefault();
  if (event.key !== 'Escape') return;
  disarmEnd();
  if (!blocked() && !modal.open && !root.querySelector('.inspector').open && local.draft && !local.dialog) {
    event.preventDefault();
    const { key } = local.draft;
    local.draft = null;
    render();
    return focusHeading(choiceNode(key));
  }
  if (!blocked() && !modal.open && !root.querySelector('.inspector').open &&
      ['journey', 'recall'].includes(local.dialog) && renderedHash === location.hash) {
    event.preventDefault();
    changePanel(null);
  }
}, { capture: true });
scope.listen(window, 'blur', () => {
  contacts.clear();
  retirePresentation();
  forecasts.clear();
  previews.clear();
});

function writeFailed(replacing) {
  tables.cancel();
  disarmEnd();
  if (local.dialog === 'recall') changePanel(null);
  failed = true;
  if (replacing) message = 'resetDenied';
  closeSheet();
  renderNotice();
}

async function publish(nextSnapshot, action, init, replacing) {
  if (init || isArc(snapshot)) {
    const turn = await admittedTurn();
    if (signal.aborted || (init && booting && !bootCurrent()) || turn?.status !== 'ready') {
      if (!generations) unavailable = true;
      return { status: 'failed' };
    }
    // Passive discovery has no generation yet. Pin the first coordinated
    // admission, including null (no metadata), before opening the slot.
    if (!generations) generations = turn.generations;
    if (generationChanged(turn) || storyChanged() || renderedHash !== location.hash || invalidated) {
      return { status: 'stale' };
    }
    if (replacing && blockReplace) return { status: 'recovery' };
    arcSession ??= await arcStore.open({
      v1: { raw: roots.v2 === null ? roots.v1 : readBytes(WORLDS_SAVE_KEY), generation: turn.generations.v1 },
      v2: { raw: roots.v2, generation: turn.generations.v2 },
    });
    if (signal.aborted || (init && booting && !bootCurrent()) || arcSession.rejected || storyChanged() || invalidated || renderedHash !== location.hash) return { status: 'stale' };
    if (arcSession.unavailable) {
      arcSession = undefined;
      return { status: 'failed' };
    }
    generations = arcSession.generations;
    stagedParts.clear();
    const options = init && arc.buildStoryStartOptions({ rules: 'arc/2', start: init.start, cupGameId: local.cupGameId });
    const result = init ? await arcSession.start(init, { replace: replacing, ...options }) : await arcSession.commit(action);
    generations = arcSession.generations;
    return result;
  }
  if (!slot) {
    slot = await legacy.openWorldsTravelerSlot(writerStorage);
    if (signal.aborted) { slot.close?.(); return { status: 'stale' }; }
    if (arc) generations = { v1: slot.generation, v2: null };
  }
  if (signal.aborted || storyChanged() || (arc && (invalidated || renderedHash !== location.hash))) return { status: 'stale' };
  stagedParts.clear();
  const status = await slot.commit(nextSnapshot, undefined, undefined, { replace: replacing });
  // The legacy wrapper spreads the slot, freezing its opening generation.
  if (arc && status === 'saved') {
    generations.v1++;
    arcSession = undefined;
  }
  // Capture the accepted Traveler audit before a page seal can remove it
  // from the pending tail. Only a successful write can present this result.
  const entry = isTraveler(nextSnapshot) && nextSnapshot.ledgerHead.pendingEntries.at(-1);
  const receipts = entry && entry.revision === nextSnapshot.revision ?
    entry.receipts.filter(r => r.kind === 'minigame').map(data => ({ source: 'tower', kind: data.kind, data })) : [];
  return { status, state: slot.run.state, receipts };
}

// Page-local presentation lifetime. Aborting it never cancels a storage operation.
let presentation, pendingProjection, impactUntil = 0;
const projected = new Set(), steps = new Set();
function verifiedStep(pending) {
  if (!pending || pending !== pendingProjection || invalidated || document.hidden || !view ||
      renderedHash !== location.hash || storyChanged()) return null;
  const { beforePublic: before, leg } = pending;
  const next = session.activeLeg;
  if (!leg || leg.legId !== next?.legId || next.routeKind !== 'chronicle' || next.peaceful || next.transit ||
      before.campaignId !== view.campaignId || before.revision + 1 !== view.revision ||
      view.campaignId !== snapshot.campaignId || view.revision !== snapshot.revision ||
      !Number.isInteger(before.row) || view.row !== before.row + 1 || view.depth !== before.depth ||
      view.scene !== next.scene.kind || (next.scene.r != null && next.scene.r !== view.row)) return null;
  const key = JSON.stringify([view.campaignId, leg.legId, before.row, view.row]);
  if (steps.has(key)) return null;
  steps.add(key);
  pending.step = true;
  return { from: before.row, to: view.row, pace: motion.matches ? 'reduced' : pace.pace };
}
function retirePresentation() {
  tables.cancel();
  retireCombat();
}
function retireCombat() {
  if (decisionPress) cancelledDecision = true;
  decisionPress = null;
  disarmEnd();
  presentation?.abort();
  presentation = pendingProjection = null;
  impactUntil = 0;
  impacts.clear();
}

// Retain only public combat values across the asynchronous storage boundary.
function observeLeg(leg) {
  if (!leg) return null;
  const { scene, legId, principalLeft, earnedLeft } = leg;
  const actor = ({ id, hp, block, statuses, definition }) =>
    ({ id, hp, block, statuses, enemyId: definition?.id, name: [vm.player, ...vm.enemies].find(a => a.id === id)?.name });
  const combat = scene.kind === 'fight' && vm.storyBattle ? scene.combat : null;
  return { legId, gold: principalLeft + earnedLeft, cargo: leg.newCargo.map(item => item.id),
    row: scene.r, col: scene.col, node: scene.origin?.nodeId, inputs: scene.inputs?.length,
    combat: combat && { refitId: scene.tower && !scene.tower.refitUsed ? scene.origin?.opening?.refitId : null,
      turn: combat.turn, player: actor(combat.player), enemies: combat.enemies.map(actor),
      hand: combat.hand.map(({ id, cardId, upgraded }) => ({ id, cardId, upgraded })) } };
}

function beginProjection(action) {
  retirePresentation();
  if (!action || !isArc(snapshot) || !view || screenState !== snapshot || recovery ||
      action.campaignId !== view.campaignId || action.revision !== view.revision) return null;
  const leg = observeLeg(session.activeLeg);
  const sceneId = JSON.stringify([view.campaignId, leg?.legId, view.scene, leg?.row ?? view.row, leg?.col]);
  const battle = leg?.combat && vm.storyBattle;
  if (view.scene && (view.scene !== (session.activeLeg?.scene.kind ?? 'camp') ||
      (leg?.row != null && view.row !== leg.row))) return null;
  if (battle && battle.token !== `${view.campaignId}:${view.revision}`) return null;
  const forecast = battle && forecastFor(action.cardInstanceId, action.targetId);
  const segment = action.type === 'PLAY_CARD' ? forecast?.play : action.type === 'END_TURN' ? forecast?.end : null;
  const rest = screen?.flow?.rest;
  const fire = rest?.direct && action.verbId === 'rest' && action.entityId == null &&
    !Object.hasOwn(action, 'selection') && action.confirmed && rest.before === session.activeLeg?.hp;
  pendingProjection = { sceneId, action, takeDeploymentTrigger: screen?.takeDeploymentTrigger, beforePublic: view, leg, segment, rest: fire ? rest : null,
    old: battle && impacts.capture(action.cardInstanceId), threat: battle && battle.forecast.end };
  return pendingProjection;
}

// Only project player-visible fields from settled receipts. Engine event traces
// (including private draw information) stay on the existing impact path.
function publicFacts(receipts = []) {
  const fields = {
    gold: ['amount'], freight: ['itemId'], 'first-pay': ['amount'],
    return: ['reason', 'principalReturned', 'earnedReturned', 'earnedLost', 'keptIds', 'lostIds', 'hpAfterAid'],
  };
  return receipts.filter(r => r.source === 'tower' && Object.hasOwn(fields, r.kind) && r.data?.kind === r.kind)
    .map(({ kind, data }) => ({ kind, ...Object.fromEntries(fields[kind].filter(k => Object.hasOwn(data, k)).map(k => [k, data[k]])) }));
}

function finishProjection(pending, { receipts = [], facts = [] }) {
  if (!pending || pending !== pendingProjection || invalidated || document.hidden || !view ||
      screenState !== snapshot || renderedHash !== location.hash || storyChanged()) return;
  const { campaignId, revision } = view;
  if (campaignId !== pending.beforePublic.campaignId || revision !== pending.beforePublic.revision + 1 ||
      campaignId !== snapshot.campaignId || revision !== snapshot.revision) return;
  const { sceneId, action, beforePublic, leg } = pending;
  const next = session.activeLeg;
  if (leg && next && leg.legId !== next.legId) return;
  if (view.scene && (view.scene !== (next?.scene.kind ?? 'camp') ||
      (next?.scene.r != null && view.row !== next.scene.r))) return;
  if (leg?.combat && next?.scene.kind === 'fight' && (leg.node !== next.scene.origin.nodeId ||
      leg.row !== next.scene.r || leg.col !== next.scene.col)) return;
  if (vm.storyBattle && vm.storyBattle.token !== `${campaignId}:${revision}`) return;
  const key = JSON.stringify([campaignId, revision, sceneId]);
  if (projected.has(key)) return;
  projected.add(key);
  // Freeze the payload separately so AbortController can still update its signal.
  retireCombat();
  presentation = new AbortController();
  const { signal } = presentation;
  const payload = deepFreeze({ sceneId, revision, action, beforePublic, afterPublic: view, facts: publicFacts(receipts) });
  return onArcCommit(Object.freeze({ ...payload, signal }), pending, receipts, facts);
}

// Keep engine receipts and combat snapshots local. Only copy facts that are
// visible at this transition, never the contents or order of a hidden pile.
function arrivalCues({ action, afterPublic }, previous, receipts, step) {
  const next = session.activeLeg, cues = [];
  const scene = next?.scene;
  const arrived = scene?.r != null && (previous?.legId !== next.legId ||
    previous.row !== scene.r || previous.col !== scene.col);
  if (step) {
    const floor = Number(afterPublic.depth?.split(':')[1]);
    const act = floor >= 27 ? 3 : floor >= 24 ? 2 : afterPublic.act ?? 1;
    cues.push({ kind: 'map.door', act });
  }
  const hand = previous?.combat?.hand ?? [];
  if (vm.storyBattle && vm.phase === 'combat' && vm.cards.some(card => arrived || !hand.some(c => c.id === card.id))) {
    cues.push({ kind: 'combat.draw' });
  }
  const purchase = action.op === 'smith' ? 'smith' : action.verbId === 'buy' ? 'shop' :
    action.verbId === 'freight' ? 'freight' : null;
  if (purchase && previous && next && receipts.some(r => r.kind === 'gold' && r.sourceKind === purchase &&
      r.amount < 0 && next.principalLeft + next.earnedLeft - previous.gold === r.amount)) cues.push({ kind: 'shop.pay' });
  const draft = action.verbId === 'draft' ? action.selection : action.finalDraftCardId;
  if (!purchase && receipts.some(({ kind, spoil }) => {
    if (kind !== 'loot' || !spoil || spoil.sourceKind === 'shop') return false;
    if (spoil.kind === 'card' && draft && spoil.card.cardId === draft) {
      return (next?.newCargo ?? []).some(item => item.id === spoil.id && !previous.cargo.includes(item.id)) ||
        !next && session.base.vaultCards.some(card => card.id === spoil.card.id);
    }
    return spoil.kind === 'relic' && spoil.relicId === action.commissionRelicId &&
      session.base.vaultRelics.includes(spoil.relicId);
  })) cues.push({ kind: 'reward.take' });
  return cues;
}

function closesCombat(action, next, segment, changes, facts) {
  if (!segment || segment.hpAfter !== changes[0].hp1 || (next && segment.facts.blockAfter !== changes[0].b1)) return false;
  const end = action.type === 'END_TURN';
  if (end && next && !segment.facts.enemies.every(expected => next.enemies.some(enemy =>
    enemy.id === expected.id && enemy.hp === expected.hp && enemy.block === expected.block &&
    (enemy.statuses.strength ?? 0) === expected.strength && (enemy.statuses['morning-rite'] ?? 0) === expected.rite))) return false;
  const positions = new Map(changes.map(c => [c.targetId, { hp: c.hp0, block: end && c.targetId !== 'player' ? 0 : c.b0 }]));
  for (const hit of segment.contacts) {
    const actor = positions.get(hit.targetId);
    if (!actor || actor.hp !== hit.hp0 || actor.hp <= 0 || actor.block !== hit.b0 ||
        (hit.sourceId && !positions.has(hit.sourceId))) return false;
    if (hit.kind === 'attack' && !positions.get(hit.sourceId)?.hp) return false;
    if (hit.kind === 'attack' && (end ? hit.targetId !== 'player' :
      hit.sourceId !== 'player' || action.targetId && hit.targetId !== action.targetId)) return false;
    actor.hp = hit.hp1;
    actor.block = hit.b1;
  }
  // Ordinary hits can be absent from the log. Recorded losses must still
  // match the observed order, including costs, poison and interrupted hits.
  let index = 0;
  for (const f of facts) {
    if (!['lose-hp', 'enemy-hp'].includes(f.operation)) continue;
    const hit = segment.contacts.find((c, i) => i >= index && c.targetId === (f.targetId ?? 'player') &&
      c.hp0 === f.before && c.hp1 === f.after && (!f.cause || c.kind === f.cause));
    if (!hit) return false;
    index = hit.ordinal + 1;
  }
  return changes.every(({ targetId, hp1, b1 }) => {
    const actor = positions.get(targetId);
    if (actor.hp !== hp1) return false;
    // Player block resets at turn start, after the last observed contact.
    if (end && targetId === 'player') return true;
    return b1 == null ? !next : actor.block === b1;
  });
}

function battleCues(event, pending, next, facts, evidence) {
  const { action } = event, { contacts, cues } = evidence;
  const combat = pending.leg.combat;
  const card = combat.hand.find(c => c.id === action.cardInstanceId);
  for (const enemy of combat.enemies) {
    const sourceId = enemy.id;
    if (enemy.enemyId === 'horn-vigil' && contacts.some(c => c.sourceId === sourceId && c.kind === 'attack')) {
      cues.push({ kind: 'bell', sourceId });
    }
    const after = next?.enemies.find(e => e.id === sourceId);
    if (card && (after?.statuses.poison ?? 0) > (enemy.statuses.poison ?? 0)) cues.push({ kind: 'poison', targetId: sourceId });
    if (card?.cardId !== 'smoke-step' || sourceId !== action.targetId ||
        !(after?.statuses.weak > (enemy.statuses.weak ?? 0))) continue;
    const incoming = end => end?.contacts.find(c => c.sourceId === sourceId && c.kind === 'attack' && c.targetId === 'player')?.raw;
    const intent0 = incoming(pending.threat), intent1 = incoming(vm.storyBattle?.forecast.end);
    const risk = vm.storyBattle?.forecast.now;
    const projectedFull = risk?.hpLoss === 0 && risk.blocked > 0;
    cues.push({ cardId: card.cardId, intent0, intent1, projectedFull });
    if (projectedFull && intent0 > intent1 && intent1 === risk.blocked && contacts.some(c => c.kind === 'block')) {
      evidence.combo = locale === 'en' ? `Weak −${intent0 - intent1} · Block ${intent1}` :
        `虚弱降 ${intent0 - intent1} · 甲挡 ${intent1}`;
    }
  }
  for (const { operation, source, pile, cardId, cardInstanceId } of facts) {
    if (operation === 'inject' && pile === 'discardPile' && cardId === 'doubt' && cardInstanceId &&
        source?.kind === 'enemy' && combat.enemies.some(e => e.id === source.enemyInstanceId && e.enemyId === source.id)) {
      cues.push({ operation, source: { kind: source.kind, id: source.id, enemyInstanceId: source.enemyInstanceId },
        pile, cardId, cardInstanceId });
    }
  }
  const hits = contacts.filter(c => c.kind === 'attack' && c.sourceId === 'player');
  if (card?.cardId === 'twin-cut' && combat.player.statuses.strength === 2 && !combat.player.statuses.weak &&
      !combat.enemies.find(e => e.id === action.targetId)?.statuses.vulnerable && hits.length === 2 &&
      hits.every(c => c.raw === (card.upgraded ? 8 : 6))) {
    evidence.combo = locale === 'en' ? '+2 STR on both hits' : '力量 +2 × 两击';
  }
}

function settledEvidence(event, pending, receipts, facts) {
  const { action } = event, { leg, segment } = pending;
  const tower = receipts.filter(r => r.source === 'tower' && r.data?.kind === r.kind &&
    r.data.revision === event.revision && r.data.legId === leg?.legId).map(r => r.data);
  const cues = arrivalCues(event, leg, tower, pending.step);
  const evidence = { cues, verified: false, contacts: [], changes: [] };
  const combat = leg?.combat, scene = session.activeLeg?.scene;
  if (!combat || (!['PLAY_CARD', 'END_TURN'].includes(action.type) && action.op !== 'guard')) return evidence;
  if (action.type === 'PLAY_CARD' && combat.refitId && action.cardInstanceId === combat.refitId &&
      facts.some(f => f.operation === 'block' && f.source?.kind === 'arc' && f.source.id === 'refit' &&
        f.after - f.before === 3)) {
    cues.push({ kind: 'rivet', amount: 3, targetId: 'player', cardInstanceId: action.cardInstanceId });
  }
  const next = scene?.kind === 'fight' && scene.origin.nodeId === leg.node ? scene.combat : null;
  const won = tower.some(r => r.kind === 'win' && r.nodeId === leg.node);
  const lost = tower.some(r => r.kind === 'return' && r.reason === 'defeat');
  if (!next && !won && !lost) return evidence;
  evidence.terminal = won || lost;
  const changes = evidence.changes;
  for (const actor of [combat.player, ...combat.enemies]) {
    const hero = actor === combat.player;
    const after = next && (hero ? next.player : next.enemies.find(e => e.id === actor.id && e.definition.id === actor.enemyId));
    const hp1 = after?.hp ?? (hero ? lost ? 0 : session.activeLeg?.hp : won ? 0 : null);
    changes.push({ targetId: actor.id, hp0: actor.hp, b0: actor.block, hp1, b1: after?.block ?? null });
  }
  const end = action.type === 'END_TURN', guard = action.op === 'guard';
  const input = end ? ['end'] : guard ? ['arc-guard'] : ['play', action.cardInstanceId, action.targetId ?? null];
  if (next && (next.turn !== combat.turn + Number(end) || next.enemies.length !== combat.enemies.length ||
      scene.inputs.length !== leg.inputs + 1 || !sameData(scene.inputs.at(-1), input))) return evidence;
  if (guard) {
    evidence.verified = !!next && receipts.some(r => r.source === 'escort' && r.kind === 'guard' && r.data.legId === leg.legId) &&
      facts.some(f => f.operation === 'block' && f.source?.id === 'guard' && f.before === combat.player.block &&
        f.after === next.player.block && f.after > f.before) &&
      changes.every(c => c.hp0 === c.hp1 && (c.targetId === 'player' || c.b0 === c.b1));
    return evidence;
  }
  if (next && (won || lost)) return evidence;
  const outcome = won ? COMBAT_PHASES.VICTORY : lost ? COMBAT_PHASES.DEFEAT : next.phase;
  if (segment?.outcome !== outcome || !closesCombat(action, next, segment, changes, facts)) return evidence;
  evidence.verified = true;
  evidence.contacts = segment.contacts;
  battleCues(event, pending, next, facts, evidence);
  return evidence;
}

function onArcCommit(event, pending, receipts, facts) {
  const { action, beforePublic, afterPublic, signal } = event;
  const trigger = pending.takeDeploymentTrigger?.({ state: snapshot, receipts, signal });
  if (trigger) {
    notice.insertAdjacentHTML('beforeend', trigger.html);
    notice.hidden = false;
    signal.addEventListener('abort', () => {
      if (notice.querySelector('[data-deployment-triggered]')) renderNotice();
    }, { once: true });
    audio.play(trigger.cue.id, { delayMs: trigger.cue.delayMs, signal, reduced: motion.matches, short: pace.pace === 'fast' });
  }
  const evidence = settledEvidence(event, pending, receipts, facts);
  if (evidence.changes.length) {
    const { player, enemies } = pending.leg.combat;
    const totals = evidence.changes.map(({ targetId, hp0, hp1, b0, b1 }) => {
      const name = [player, ...enemies].find(a => a.id === targetId).name;
      const delta = [hp1 != null && hp1 !== hp0 && `HP ${hp0} → ${hp1}`,
        b1 != null && b1 !== b0 && `${locale === 'en' ? 'Block' : '甲'} ${b0} → ${b1}`].filter(Boolean);
      return delta.length && [name, ...delta].join(' ');
    });
    if (evidence.cues.some(c => c.operation === 'inject')) totals.push(storyCopy(locale).doubt);
    evidence.summary = totals.filter(Boolean).join(' · ');
  }
  const reduced = motion.matches;
  if (pending.rest && pending.rest.after === session.activeLeg?.hp && pending.leg.legId === session.activeLeg.legId) {
    audio.play('rest.fire', { delayMs: 0, pan: 0, signal, reduced, short: pace.pace === 'fast' });
  }
  const plan = deriveStoryImpact({ event, evidence, pace: pace.pace, reduced });
  if (plan.frames.length || plan.sounds.length) {
    impactUntil = performance.now() + Math.max(plan.durationMs, ...plan.sounds.map(s => s.ms)) + (pace.pace === 'fast' ? 240 : 460);
  }
  // A Story plan replaces the legacy impact calculation entirely.
  if (pending.old) impacts.play(null, pending.old, t, action.targetId, { plan, signal });
  else for (const { id, ms, pan, short, act } of plan.sounds) {
    audio.play(id, { delayMs: ms, signal, reduced, pan, short, act });
  }
  if (plan.summary) {
    lastEcho.combat = plan.summary;
    committedLog = [...committedLog, { ...publicLine('change', plan.summary), runId, eventId: afterPublic.revision,
      revision: afterPublic.revision, committed: true, verified: true }].slice(-5);
    scheduleContext();
  }
  if (evidence.combo && vm.storyBattle && !shownCombo.has(afterPublic.campaignId)) {
    shownCombo.add(afterPublic.campaignId);
    comboEcho = evidence.combo;
    paint(gestureState);
  }
  offer = recallContext = null;
  if (action.verbId !== 'freight' || beforePublic.scene !== 'endpoint' || afterPublic.scene !== 'endpoint') return;
  const deliver = bands.querySelector('[data-arc-action="endpoint-deliver"]');
  return deliver && !deliver.matches(':disabled, [aria-disabled="true"]') &&
    arc.readArcAction(screen, 'endpoint-deliver') ? deliver : bands.querySelector('[data-arc-focus-key="decision-title"]');
}

async function persist(nextSnapshot, { replacing = false, action, facts = [], old, init } = {}) {
  if (saving || conflict.open) return;
  if (storyChanged()) return showConflict();
  const before = state;
  const quickStart = init?.start === 'quick' && !seenStory && storyRaw === null && !replacing &&
    typeof init.seed === 'number' && !local.advanced && !local.expanded && sameData(init.loadout, newLoadout());
  const projection = beginProjection(action);
  if (modal.open && action?.verbId?.startsWith('mg-')) closeSheet();
  const table = tables.capture(tableFrame(), action);
  saving = true;
  root.setAttribute('data-save-pending', '');
  try {
    let result;
    try { result = await publish(nextSnapshot, action, init, replacing); }
    catch { if (!signal.aborted) return writeFailed(replacing); return; }
    if (signal.aborted) return;
    if (result.status === 'stale') return showConflict();
    if (result.status !== 'saved') return writeFailed(replacing);
    facts = result.facts ?? facts;
    failed = false;
    // The writer may have sealed the ledger. Keep its published head, and
    // project a newly safe legacy boundary without rewriting that legacy root.
    const published = projectStory(result.state, publishedRoot);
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
    offer = opener = null;
    closeSheet();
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
    if (action?.type !== 'END_TURN' || leftCombat) lastEnd = -Infinity;
    snapshot = published;
    session = nextSession;
    state = next;
    storyRaw = publishedRoot;
    roots = published.schema === 'worlds/10' ? { ...roots, v2: storyRaw } : { v1: storyRaw, v2: null };
    blockReplace = false;
    if (isArc(published)) {
      if (init) {
        slot?.close?.();
        slot = undefined;
        storyParts.clear();
      }
      for (const [key, bytes] of stagedParts) storyParts.set(key, bytes);
      local = freshLocal();
    } else {
      const parts = new Map();
      const remember = key => parts.set(key, stagedParts.get(key) ?? storyParts.get(key) ?? readBytes(key));
      const saved = slot.run.state;
      const head = isTraveler(saved) ? saved.ledgerHead : baseSession(saved)?.ledgerHead;
      for (let i = 0; i < (head?.pageCount ?? 0); i++) remember(legacy.towerPageKey(session.campaignId, i));
      if (isTraveler(saved) && saved.origin.kind === 'carry') {
        const { rootDigest, chunkCount } = saved.origin;
        for (let i = 0; i < chunkCount; i++) remember(legacy.travelerCarryKey(rootDigest, i));
      }
      storyParts = parts;
    }
    if (entry.kind === 'portal' && renderedHash === location.hash && storyFacts().storyAway) {
      canonical(WORLDS_HREF);
    }
    if (arc && invalidated) return;
    render(projection, result.receipts, table);
    if (quickStart && !document.hidden &&
        view?.campaignId === init.campaignId && view.revision === 0 && view.depth === 'tower:21' &&
        view.row === 1 && vm.storyBattle && !session.activeLeg.scene.inputs.length) {
      firstCampaign = init.campaignId;
    }
    const decisionFocus = finishProjection(projection, result);
    const same = focused?.arcAction ? arcFocus(focused) :
      [...bands.querySelectorAll('[data-control], [data-target-id], [data-card-id]')].find(node =>
      ['control', 'targetId', 'cardId'].some(key => focused?.[key] && focused[key] === node.dataset[key]));
    const miningControl = miningFocus(action?.verbId, action?.entityId, action?.selection?.cell);
    const miningTarget = miningControl && bands.querySelector(`[data-control="${miningControl}"]`);
    const align = () => {
      focusHeading(decisionFocus || miningTarget || (same?.getAttribute('aria-disabled') === 'true' ? null : same));
      announceEcho();
    };
    const frame = tableFrame();
    if ((table || frame) && tableCurrent().routeCommitted && !storyChanged() && (!isArc(snapshot) || presentation)) {
      const defer = table && tables.options(table.gameId).cinema && !motion.matches;
      void tables.publish(table, result, frame, presentation?.signal ?? signal, defer ? align : null);
      if (!defer) align();
    } else align();
    if (impact) impacts.play(impact, old, t, action.targetId);
  } finally {
    pendingProjection = null;
    saving = false;
    root.removeAttribute('data-save-pending');
    if (!signal.aborted) {
      if (replacingRoute) void navigate(replacingRoute, { replace: true });
      void refreshExternal({ localeChanged: locale !== loadLocale(storage, navigator) });
    }
  }
}

function arcFocus(previous) {
  if (!screen || !previous?.arcAction) return;
  return [...bands.querySelectorAll('[data-arc-action]')].find(({ dataset: next, disabled }) =>
    !disabled && ['arcAction', 'arcChoiceKey', 'arcValue', 'legacyKey', 'legacyKind'].every(k => previous[k] === next[k]));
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
  if (!lastEcho?.combat && !lastEcho?.key && !lastEcho?.eraText && !lastEcho?.announcements.length) {
    storyLive.textContent = '';
    return;
  }
  const { campaignId, revision } = state;
  if (announced?.campaignId === campaignId && announced.revision === revision) return;
  announced = { campaignId, revision };
  storyLive.lang = storyLocale(locale);
  storyLive.textContent = [lastEcho.combat, echoText(storyLive.lang)].filter(Boolean).join(' · ');
}

function quote(intent) {
  const denied = { allowed: false, command: null, reasonKey: 'pendingChoice', params: {} };
  if (!view || invalidated || screenState !== snapshot || view.revision !== snapshot.revision ||
      view.campaignId !== snapshot.campaignId || !sameData(view.pending, snapshot.meta.pending)) return denied;
  if (view.pending && !(intent.type === 'ARC' && intent.op === view.pending.kind) &&
      !(intent.type === 'RETURN' && session.activeLeg)) return denied;
  try {
    const result = arc.api.quoteArc(snapshot, intent);
    const cmd = result.command;
    if (cmd && (cmd.campaignId !== view.campaignId || cmd.revision !== view.revision)) return denied;
    return result;
  } catch { return denied; }
}

function commit(action, confirmed = false, label, origin) {
  if (!action || blocked() || location.hash !== renderedHash) return;
  if (isArc(snapshot)) {
    const { campaignId, revision, stamp, confirmed: ignored, ...intent } = action;
    if (campaignId !== undefined && (campaignId !== snapshot.campaignId || revision !== snapshot.revision)) return;
    const result = quote(confirmed ? { ...intent, confirmed: true } : intent);
    if (confirmed && intent.verbId === 'rest' && screen?.flow?.rest?.direct && !Object.hasOwn(intent, 'selection')) {
      const choice = view.choices.find(c => c.key === 'rest/-/-');
      if (!screen.verifyRest(choice, result)) {
        message = 'changed';
        return render();
      }
    }
    if (!result.allowed || result.readOnly || !result.command) return;
    if (confirmed && modal.open && offer?.command && offer.screen !== undefined &&
        (screen !== offer.screen || !sameData(offer.params, result.params) ||
         !sameData({ ...offer.command, confirmed: true }, { ...result.command, confirmed: true }))) {
      closeSheet();
      message = 'changed';
      return render();
    }
    if (intent.verbId === 'draft' && (result.command.verbId !== 'draft' || result.command.entityId != null ||
        result.command.selection !== intent.selection)) return;
    if (intent.op === 'legacy' && (result.command.op !== 'legacy' || !sameData(intent.pairs, result.command.pairs))) return;
    if (result.requiresConfirm && !confirmed) {
      offer = { command: result.command, screen, params: result.params };
      return sheet('arc-confirm', t('confirm'), paragraph(label || t('confirm')),
        closeButton('cancel') + confirmButton(), origin);
    }
    action = result.command;
    if (confirmed && !action.confirmed) action = { ...action, confirmed: true };
  }
  if (isArc(snapshot)) return persist(null, { action });
  const facts = [];
  let next;
  const record = fact => facts.push(fact);
  const combatAction = state && isCombat(state.scene.kind) && ['PLAY_CARD', 'END_TURN'].includes(action.type);
  const old = combatAction ? impacts.capture(action.cardInstanceId) : null;
  try {
    next = isTraveler(snapshot) ? legacy.dispatchTraveler(snapshot, action, record, switchContext()) :
      legacy.dispatchWorldsV7Session(snapshot, action, record);
  }
  catch { message = 'changed'; renderNotice(); return; }
  return persist(next, { action, facts, old });
}

const closeButton = (key = 'close') => button('close-sheet', esc(t(key)), 'autofocus');
const confirmButton = (disabled = false) => button('confirm-verb', esc(t('confirm')), disabled ? 'disabled' : '');
const paragraph = content => `<p>${esc(content)}</p>`;
let panelBinding;
function closeSheet() {
  modal.close();
  syncCovers();
}
function sheet(id, title, content, footer, origin) {
  panelBinding?.dispose?.();
  panelBinding = null;
  retirePresentation();
  firstCampaign = hintCard = comboEcho = undefined;
  if (!modal.open) opener = origin ?? document.activeElement;
  input.clear();
  modal.dataset.sheet = id;
  modal.innerHTML = `<header><h2 id="worlds-sheet-title">${esc(title)}</h2></header>
    <div class="drawer-content">${content}</div><footer>${footer}</footer>`;
  if (!modal.open) modal.showModal();
  else modal.querySelector('[autofocus]')?.focus({ preventScroll: true });
  syncCovers();
  syncTravelerStandees(modal, appearance.persona);
}
scope.listen(modal, 'keydown', event => {
  if (modal.dataset.sheet !== 'story-reader' || event.key !== 'Tab') return;
  const first = modal.querySelector('.climb-reader');
  const last = modal.querySelector('[data-control="close-sheet"]');
  if (document.activeElement !== (event.shiftKey ? first : last)) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus({ preventScroll: true });
});
scope.listen(modal, 'close', () => {
  if (modal.open) return;
  if (!conflict.open) {
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    else if (opener?.dataset.control) {
      const id = opener.dataset.control;
      const replacement = id === 'open-settings' || id === 'settings' ? settingsControl() : control(id);
      replacement?.focus({ preventScroll: true });
    }
    // The sheet cleared input on entry. A delayed close event must not
    // clear a new selection already made on the board.
  }
  opener = offer = null;
});

const soundControl = id => id === 'combat-sound' || id === 'game-sound' || id === 'pantheon-sound';
const soundStatus = () => audio.pageOnly ? (locale === 'zh' ? '仅本页生效' : 'This page only') : '';
function paintSound() {
  paintCombatSound(bands, audio.enabled, locale);
  const speaker = control('pantheon-sound');
  speaker?.setAttribute('aria-pressed', String(audio.enabled));
  speaker?.querySelector('path:last-child')?.setAttribute('d', audio.enabled ?
    'M16 9q3 3 0 6M19 6q6 6 0 12' : 'M4 3l16 18');
  const hud = control('combat-sound');
  if (hud) hud.title = [storyCopy(locale).sound(audio.enabled), soundStatus()].filter(Boolean).join(' · ');
  const toggle = modal.querySelector('[data-control="game-sound"]');
  if (toggle) {
    toggle.setAttribute('aria-pressed', String(audio.enabled));
    toggle.textContent = storyCopy(locale).sound(audio.enabled);
  }
  const status = modal.querySelector('[data-sound-status]');
  if (status) status.textContent = soundStatus();
  if (hud && vm?.storyBattle && (audio.pageOnly || notice.dataset.soundStatus)) renderNotice();
  notice.dataset.soundStatus = hud ? soundStatus() : '';
}

// The interaction adapter activates buttons synchronously inside pointerup.
// Capture unlocks ordinary gestures. Bubble catches an unmute on that same up.
function unlockSound(event) {
  if (event.isTrusted && event.isPrimary && event.button === 0 && audio.enabled) audio.unlock(event);
}
scope.listen(document, 'pointerdown', unlockSound, { capture: true });
scope.listen(document, 'pointerup', unlockSound, { capture: true });
scope.listen(document, 'pointerup', event => {
  if (soundControl(event.target.closest?.('[data-control]')?.dataset.control)) unlockSound(event);
});
scope.listen(document, 'keydown', event => {
  if (!event.isTrusted || event.repeat || !['Enter', ' '].includes(event.key)) return;
  if (soundControl(event.target.dataset?.control) && !blocked()) {
    event.preventDefault();
    event.target.click();
  }
  audio.unlock(event);
}, { capture: true });

function releaseInputs() {
  const panel = typeof release.panelModel === 'function' ? release.panelModel({ locale }) : release.panelModel;
  return { ...panel, locale };
}
function releaseMarkup() {
  if (!release) return '';
  const model = releaseInputs();
  return renderReleasePanel(model.actions ? model : releasePanelModel(model));
}
function settings() {
  sheet('preferences', t('settings'), `<div><h3>${esc(travelerTranslator(locale)('language'))}</h3>
    <div class="settings-languages">${['zh', 'en'].map(id => button(
    `lang-${id}`, id === 'zh' ? '中文' : 'English', `lang="${id === 'zh' ? 'zh-CN' : 'en'}" aria-pressed="${locale === id}"`)).join('')}</div></div>
    ${releaseMarkup()}
    ${appearanceMarkup(appearance, locale)}
    ${combatPaceMarkup(pace, locale)}
    ${button('game-sound', storyCopy(locale).sound(audio.enabled), `aria-pressed="${audio.enabled}"`)}
    <span data-sound-status role="status">${soundStatus()}</span>
    ${isArc(snapshot) ? button('end-turn-guard', locale === 'zh' ? '未行动或瞄准时提醒结束' :
      'Confirm ending an unused or aimed turn', `aria-pressed="${guardEnabled}"`) + '<span data-guard-status role="status"></span>' : ''}
    ${paragraph(state ? t('seedLabel', state.seed) : t('noSeed'))}${floorPackButton(locale)}
    ${entry.kind === 'resume-story' ? button('suspend-story', esc(portalTranslator(locale)('suspendStory'))) : ''}
    ${!blockReplace && (state || recovery) ? button('new-campaign', esc(t('newCampaign')), failed ? 'disabled' : '') : ''}
    ${entry.kind === 'resume-story' && !hamlet() && ['sceneCombat', 'fight'].includes(state?.scene.kind) ? paragraph(t('allyExtract') + t('carryCap', state.scene.entryHP)) : ''}
    ${entry.kind === 'resume-story' && hamlet() && session?.activeLeg && (!view || view.recall || view.scene === 'clear') ? button('hamlet-recall', esc(t(session.activeLeg.scene.kind === 'clear' ? 'finishReturn' : 'recallTitle')), 'aria-haspopup="dialog"') : ''}
    ${entry.kind === 'resume-story' && !hamlet() && state && (vm.phase === 'combat' || resolveVerb()(state, 'extract').allowed) ?
      button('extract-combat', esc(portalTranslator(locale)('recallStory')), 'aria-haspopup="dialog"') : ''}`, closeButton(), settingsControl());
  if (release) {
    const options = { locale, signal, opener, read: releaseInputs, onAction: (action, value) => release.onAction?.(action, value) };
    panelBinding = release.bindPanel ? release.bindPanel(modal, options) : bindReleasePanel(modal, options);
  }
}

const verbNode = id => bands.querySelector(`[data-card-id="${id}"]`);
const displayedTarget = id => native() ? vm.entities.find(entity => entity.id === id)?.name : targetName(state, id, t, locale);
const entityTitle = id => !native() && id === 'researcher' ? t('researcherTitle') : displayedTarget(id);
const forecastTarget = card => card && card.verb !== 'attack' && card.targetIds?.length === 1 ? card.targetIds[0] : null;

function inspectReward(verb, result, origin, selection) {
  const stock = verb === 'buy' ? result.params.offer : { id: selection, kind: 'card' };
  const { id, kind, price } = stock;
  const view = kind === 'card' ? vm.print({ id, cardId: id }) : vm.item(id);
  const copy = rewardDetailCopy(verb, locale);
  offer = { command: result.command, screen, params: result.params };
  sheet(verb, copy.title, rewardDetailMarkup(view, { kind, locale, price, gold: vm.view?.gold ?? state.gold }),
    closeButton('cancel') + button('confirm-verb', esc(copy.confirm)), origin);
}

function reader(title, lines, origin) {
  return sheet('story-reader', title, `<div class="climb-reader" role="region" aria-label="${esc(title)}" tabindex="0" autofocus>${
    lines.map(paragraph).join('')}</div>`, button('close-sheet', esc(t('close'))), origin);
}

function connectEra(verb, entityId, origin, selection, title) {
  if (hamlet() && (verb === 'next-floor' || (view && ['recall', 'return'].includes(verb)))) return openRecall(origin);
  const result = resolveModern(verb, entityId, selection);
  if (!result.allowed) return;
  if (verb === 'buy' || (verb === 'draft' && selection != null)) return inspectReward(verb, result, origin, selection);
  if (result.readOnly) {
    const heading = entityTitle(entityId) || (view ? title || t(verb) : undefined);
    return reader(heading, eraDiscovery(view ? result.params : result, locale), origin);
  }
  if (result.requiresConfirm) {
    offer = { command: result.command, screen, params: result.params };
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
    legacy.eraPickerOptions(state, locale, verb, entityId, selection);
  if (picker.ids?.length && !selection) {
    picks.options = picks.options.filter(option => picker.ids.includes(option.id));
    if (!picks.options.length) return;
  }
  if (!picks.options.length && !picks.canConfirm) return connectEra(verb, entityId, origin, selection, title);
  offer = { eraPicker: picker, options: picks.options, selection };
  sheet('era-picker', picks.title, `${selection && picks.canConfirm ? forecastModern(verb,
    resolveModern(verb, entityId, selection)).map(paragraph).join('') : ''}<div class="worlds-picks climb-picks">${
    picks.options.map(({ id, name, detail }, index) => button(`era-pick-${id}`,
      `<strong>${esc(name)}</strong><span>${esc(detail)}</span>`, index === 0 ? 'autofocus' : '')).join('')}</div>`,
  button('close-sheet', esc(t('cancel'))) + (picks.canConfirm ? button('era-pick-done', esc(t('finishRemoval'))) : ''), origin);
}

function legacyActions() {
  return legacy.legacyActions({ state, vm, locale, modal, t, paragraph, sheet, closeButton, confirmButton,
    inspectReward, commit, entityTitle, get offer() { return offer; }, set offer(value) { offer = value; } });
}
function connect(verb, entityId, origin) {
  if (native()) return (era() ? connectEra : legacyActions().connectClimb)(verb, entityId, origin, undefined,
    vm.cards.find(card => card.verb === verb)?.name ?? origin?.textContent.trim());
  return legacyActions().connect(verb, entityId, origin);
}

function combatPreview(card, targetId) {
  if (!card?.playable || targetId == null) return null;
  const key = `${card.id}:${card.targetMode === 'all-enemies' ? '*' : targetId}`;
  if (!previews.has(key)) previews.set(key, tower() ? towerCombatPreview(session, vm, card, targetId) : era() ? legacy.eraCombatPreview(state, card, targetId, locale,
    hamlet() ? (_, id, target) => legacy.previewHamletPlay(session, id, target) : undefined) :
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
  if (vm.entities.length && bands.querySelector('.worlds-forecast')) paintRoomForecast(card, gesture.hoveredId ?? forecastTarget(card));
  if (combat) {
    const cost = towerCostText(card, preview);
    const target = card?.targetMode === 'single-enemy' ? activeId ?? (single ? card.legalTargets[0] : null) :
      card?.targetMode === 'self' ? 'player' : null;
    const story = vm.storyBattle && { vm, gesture, forecast: forecastFor(card?.playable && card.id, target),
      hint: Boolean(hintCard && hintCard === card?.id), echo: comboEcho };
    paintBattleForecast(bands, { story, card, preview, cost, details: selectedCard, armed: gesture.armed,
      tone: card?.tidalMode === 'lethal' ? 'danger' : preview?.tone });
    aimBattleStage(bands, arrow, gesture, origin, active, cost ? null : preview);
  } else paintArrow(gesture, origin, active, preview);
}

function paintRoomForecast(card, entityId, origin) {
  if (!vm.entities.length || !bands.querySelector('.worlds-forecast')) return;
  const climb = native();
  const result = card && entityId != null ? resolveVerb()(state, card.verb, entityId) : null;
  const plan = result?.params?.[climb ? 'attack' : 'plan'];
  const fight = climb ? null : attackDetails(state, plan, t, locale);
  const lang = storyLocale(locale);
  const beat = card ? climb ? card.name : storyText(framing(state, card.verb, entityId, result), lang) : echoText(lang);
  const lines = climb && result ? era() ? forecastModern(card.verb, result) : legacy.climbForecast(state, locale, card.verb, result) : null;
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

function combatInfo(id, origin) {
  sheet('combat-info', storyCopy(locale).info, combatInfoMarkup(vm, id), closeButton(), origin);
}

const input = bindInteraction(root, { signal,
  ...(arc && {
    getQuickTarget: card => vm.phase === 'combat' && vm.storyBattle && !modal.open && !invalidated &&
      quickTarget(card, { story: vm.storyBattle, gesture: gestureState }),
    getRevisionToken: () => vm.storyBattle?.token ?? '',
  }),
  getContext: () => vm, inputBlocked: blocked, cancelOnSecondContact: true,
  onChange(gesture) {
    if (gesture.mode !== 'idle' || gesture.selectedId !== gestureState.selectedId) disarmEnd();
    if (vm.storyBattle) {
      const id = gesture.mode === 'idle' ? gesture.selectedId : gesture.cardId;
      if (id && (gesture.mode !== gestureState.mode || gesture.mode === 'idle' && id !== gestureState.selectedId)) {
        retirePresentation();
        comboEcho = undefined;
      }
      if (hintCard && id !== hintCard) firstCampaign = hintCard = undefined;
      if (firstCampaign && firstCampaign === view.campaignId && gesture.mode === 'idle' &&
          vm.cards.some(c => c.id === id && c.playable)) hintCard = id;
    } else if (vm.phase === 'combat' && gesture.mode === 'dragging' &&
        bands.querySelector('.battle-stage .battlefield:not([data-stage-aiming])')) impacts.clear();
    gestureState = gesture;
    battlePointer = vm.phase === 'combat' && gesture.mode !== 'idle';
    if (!battlePointer && deferredPersona) {
      deferredPersona = false;
      syncTravelerStandees(bands, appearance.persona);
    }
    paint(gesture);
    scheduleContext();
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
    if (vm.storyBattle) return combatInfo(id, bands.querySelector(`[data-target-id="${id}"]`));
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
for (const type of ['pointerover', 'pointerout', 'focusin', 'focusout']) scope.listen(bands, type, event => {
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
  const traveler = isArc(snapshot) ? snapshot.actor : snapshot;
  const preview = previewJobSwitch(traveler, targetJobId, context);
  if (view && preview.allowed && !quote({ type: 'SWITCH_JOB', jobId: targetJobId }).allowed) {
    return sheet('traveler-job', travelerTranslator(locale)('outfitter'), appearanceMarkup(appearance, locale) +
      paragraph(locale === 'zh' ? '本幕结束后可以更换职业。' : 'You can switch jobs after this act.'), closeButton(), origin);
  }
  // Unsafe legacy roots keep their original writer. Do not present them
  // as unregistered, or claim a job switch is possible at this boundary.
  const legacy = !isTraveler(traveler) && context.registered && !context.recovery;
  const result = legacy ? { ...preview, reasonKey: storyFacts().storyAway ? 'notAtCamp' :
    session?.openCommission ? 'openCommission' : 'unsafeBoundary' } : preview;
  const jt = travelerTranslator(locale);
  offer = { targetJobId };
  const job = travelerJobSheet({ state: traveler, currentJobId: context.recovery ? undefined : currentJobId(),
    result, print: vm.print, locale, confirming, persona: appearance.persona });
  sheet(confirming ? 'traveler-confirm' : 'traveler-job', jt('outfitter'), appearanceMarkup(appearance, locale) +
    `<section class="traveler-job-group"><h3>${esc(jt('job'))}</h3>${job}</section>`,
    closeButton('cancel') + button(confirming ? 'traveler-confirm' : 'traveler-review', esc(jt(confirming ? 'confirm' : 'review')),
      result.allowed ? '' : 'disabled aria-describedby="traveler-job-reason"'), origin);
}

function embarkIntent(route) {
  const intent = { type: 'VERB', verbId: 'embark', entityId: route.id,
    selection: { routeKind: route.kind, loadout: route.loadout } };
  return arc.isEligibleBridgeEmbark(snapshot, intent) ? arc.attachEmbarkCupGameId(intent, route.cupGameId) : intent;
}

function openLoadout(route, confirming = false, origin) {
  const intent = view && embarkIntent(route);
  const panel = intent?.cupGameId && arc.embarkCupPanel({ locale, cupGameId: intent.cupGameId });
  offer = { route, panel };
  const allowed = view ? quote(intent).allowed :
    tower() ? embarkQuote(session, route).allowed : validateEmbarkLoadout(session.base, session.heroId, route.loadout).allowed;
  sheet(confirming ? 'hamlet-confirm' : 'hamlet-loadout', t(confirming ? 'confirmEmbark' : 'loadout'),
    (tower() ? towerLoadoutMarkup : loadoutMarkup)(session, vm, route, confirming) + (panel?.html ?? '') +
    memoryBrief(verifiedMemories()), closeButton('cancel') + (confirming ? button('hamlet-edit', esc(t('back'))) : '') +
    button(confirming ? 'hamlet-depart' : 'hamlet-review', esc(t(confirming ? 'embark' : 'confirmEmbark')), allowed ? '' : 'disabled'), origin);
}

function readPrincipal() {
  const node = modal.querySelector('#hamlet-principal');
  const { route } = offer;
  if (node) route.loadout = { ...route.loadout, principal: Math.max(0, Math.min(principalMax(session), Math.trunc(Number(node.value) || 0))) };
}

function openRecall(origin, picks = {}) {
  if (view && session.activeLeg?.scene.kind !== 'clear') {
    if (!screen || !view.recall) return;
    const fromSettings = modal.open && modal.dataset.sheet === 'preferences';
    closeSheet();
    return changePanel(view.scene === 'minigame' && !fromSettings ? 'recall' : 'journey');
  }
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

function startArc(initialJobId, start, value, replacing = false) {
  if (blockReplace || unavailable || (!replacing && storyRaw !== null) || !['warrior', 'rogue'].includes(initialJobId)) return;
  const loadout = start === 'quick' ? local.loadout : newLoadout();
  if (!validWorldSeed(typeof value === 'string' ? value.trim() : value) || !Number.isInteger(loadout.principal) ||
      loadout.principal < 0 || loadout.principal > Math.min(200, STARTING_GOLD)) {
    message = 'invalidSelection';
    return renderNotice();
  }
  const init = { initialJobId, start, loadout, campaignId: crypto.getRandomValues(new Uint32Array(4)).join('-'),
    seed: typeof value === 'number' ? value : value.trim() || crypto.getRandomValues(new Uint32Array(1))[0] };
  return persist(null, { init, replacing });
}

function changePanel(dialog) {
  offer = opener = null;
  recallContext = dialog === 'recall' ? { campaignId: view.campaignId, revision: view.revision,
    legId: view.recall.legId, reason: view.recall.reason } : null;
  local = { ...local, dialog, keptIds: [], recallReason: null };
  render();
  focusHeading(dialog ? null : control('arc-journey') ?? control('hamlet-recall'));
}

const choiceNode = key => [...bands.querySelectorAll('[data-arc-choice-key]')].find(n => n.dataset.arcChoiceKey === key);
function draftChoice(key) {
  if (!view || view.pending || !['reward', 'clear'].includes(view.scene)) return;
  return view.choices.find(c => c.enabled && c.key === key && c.intent?.verbId === 'draft' &&
    c.intent.selection != null && c.intent.selection === c.args.cardId);
}

function selectDraft(key) {
  if (!draftChoice(key) || screen.flow.selectedKey === key) return;
  local.draft = { campaignId: view.campaignId, revision: view.revision, key };
  render();
  focusHeading(choiceNode(key));
}

function draftAction(id, key, node) {
  const choice = draftChoice(key);
  if (!choice) return;
  if (id === 'draft-select') return selectDraft(key);
  if (id === 'draft-detail') {
    const face = vm.print({ id: key, cardId: choice.args.cardId });
    return sheet(id, face.name, rewardDetailMarkup(face, { kind: 'card', locale }), closeButton(), choiceNode(key) ?? node);
  }
  if (screen.flow.selectedKey !== key || local.draft?.key !== key) return;
  if (view.scene === 'clear') return connectEra('draft', null, node, choice.intent.selection);
  commit(choice.intent, true);
}

function relicDetail(id, node) {
  const relic = screen.flow.relicLines?.find(r => r.id === id);
  if (!relic) return;
  const body = screen.flow.relicLines.map(entry => {
    const item = vm.item(entry.id);
    const lines = new Set([entry.triggerKey, entry.effectKey, entry.synergyKey].map(k => arc.api.storyCopy(k, locale)));
    const details = [...lines].filter(line => line && !entry.rules.includes(line)).map(paragraph).join('');
    return rewardDetailMarkup(item, { kind: 'relic', locale }) + details;
  }).join('');
  sheet('relic-detail', relic.name, body, closeButton(), node);
}

function editLegacy(edit, node) {
  if (view.pending?.kind !== 'legacy' || !screen.editLegacy || !edit) return;
  const draft = screen.editLegacy(edit);
  if (draft === screen.legacyDraft) return;
  local.legacyDraft = draft;
  render();
  focusHeading(arcFocus(node.dataset));
}

function localAction({ id, value, key: entity }, key, node) {
  const { pending, recall } = view ?? {};
  switch (id) {
    case 'draft-select': case 'draft-take': case 'draft-detail':
      return draftAction(id, value ?? entity ?? node.dataset.arcChoiceKey ?? screen.flow.selectedKey, node);
    case 'relic-detail': return relicDetail(value ?? entity ?? node.dataset.arcRelic, node);
    case 'legacy-edit': return editLegacy(value ?? mountedActions.get(node)?.edit, node);
    case 'camp':
      if (pending?.kind === 'letter' && !local.dialog) return commit({ type: 'ARC', op: 'letter', act: pending.act });
      paused = local.dialog === 'pause';
      return visit(CAMP_HREF);
    case 'sandbox': return navigate ? navigate(SANDBOX_HREF) : location.assign(SANDBOX_HREF);
    case 'tavern': return navigate ? navigate(TAVERN_HREF) : location.assign(TAVERN_HREF);
    case 'advanced':
      if (value) local.cupGameId = value;
      else local.advanced = !local.advanced;
      break;
    case 'more': local.expanded = !local.expanded; break;
    case 'pause': return changePanel('pause');
    case 'resume': case 'cancel':
      if (!local.dialog) local.dismissed = true;
      return changePanel(null);
    case 'journey':
      if (recall && !local.dialog && !['clear', 'minigame'].includes(view.scene)) return changePanel('journey');
      return;
    case 'recall': {
      if (!recall || !session.activeLeg || recall.legId !== session.activeLeg.legId) return;
      if (key === 'recall' && local.dialog === 'journey') return changePanel('recall');
      if (key !== 'confirm-recall' || local.dialog !== 'recall' || !recallContext ||
          recallContext.campaignId !== snapshot.campaignId || recallContext.revision !== snapshot.revision ||
          recallContext.legId !== recall.legId || recallContext.reason !== recall.reason) return;
      const { keptIds } = local;
      if (!Number.isSafeInteger(recall.keepCap) || keptIds.length > recall.keepCap ||
          new Set(keptIds).size !== keptIds.length || !keptIds.every(id => recall.eligibleIds.includes(id))) return;
      return commit({ type: 'RETURN', legId: recall.legId, reason: recall.reason, keptIds }, true);
    }
    case 'keep': case 'drop': {
      if (local.dialog !== 'recall' || !recall) return;
      const { keptIds, reason } = setRecallIntent(local.keptIds, recall.eligibleIds, recall.keepCap, value, id);
      if (reason !== 'ineligible' && sameData(keptIds, local.keptIds) && reason === local.recallReason) return;
      const top = bands.querySelector('[data-arc-recall-scroll]')?.scrollTop;
      local = { ...local, keptIds, recallReason: reason };
      render();
      const body = bands.querySelector('[data-arc-recall-scroll]');
      if (body && top != null) body.scrollTop = top;
      const next = [...bands.querySelectorAll('[data-arc-action]')].find(n =>
        n.dataset.arcAction === key && arcAction(n)?.value === value);
      return focusHeading(next);
    }
    case 'select-card':
      if (!pending?.ids?.includes(value) || local.pairs.some(pair => pair.id === value)) return;
      local.selectedId = value;
      break;
    case 'select-slot':
      if (!pending?.slots?.includes(value) || !pending.ids.includes(local.selectedId) ||
          local.pairs.length >= 2 || local.pairs.some(pair => pair.slotId === value)) return;
      local.pairs = [...local.pairs, { id: local.selectedId, slotId: value }];
      local.selectedId = null;
      break;
    case 'unpair': local.pairs = local.pairs.filter(pair => pair.id !== value); break;
    default: return;
  }
  if (screen.legacyDraft && ['select-slot', 'unpair'].includes(id)) {
    const { stamp } = screen.legacyDraft;
    local.legacyDraft = { stamp, page: 0, chosenIds: local.pairs.map(pair => pair.id),
      replacements: local.pairs.map(pair => screen.flow.legacy.slots.find(g => g.ids.includes(pair.slotId))?.key) };
  }
  render();
}

function arcAction(node) {
  if (!screen || invalidated || !bands.contains(node) || screenState !== snapshot || blocked() || modal.open || root.querySelector('.inspector').open ||
      renderedHash !== location.hash || node.matches(':disabled, [aria-disabled="true"]')) return null;
  if (view && (view.campaignId !== snapshot.campaignId || view.revision !== snapshot.revision ||
      !sameData(view.pending, snapshot.meta.pending) || (screen.story && screen.legId !== session.activeLeg?.legId))) return null;
  const bound = mountedActions.get(node);
  if (bound && (bound.screen !== screen || bound.key !== node.dataset.arcAction ||
      bound.arcChoiceKey !== node.dataset.arcChoiceKey)) return null;
  const action = arc.readArcAction(screen, node.dataset.arcAction) ??
    (!bound?.key && bound?.edit && screen.editLegacy ? { kind: 'local', id: 'legacy-edit', value: bound.edit } : null);
  // The preview and confirm-recall share the local ID "recall".
  if (document.hidden && !(action?.kind === 'local' && action.id === node.dataset.arcAction &&
      ['journey', 'recall'].includes(action.id))) return null;
  return action;
}

function cardPicker(choice, title, origin) {
  const options = state.deck.filter(card => choice.picker.ids.includes(card.id)).map(card => {
    const face = vm.print(card);
    let detail = face.rules;
    if (['smith', 'rest'].includes(choice.picker.verbId)) {
      const next = vm.print(isMasterworkCard(card.cardId) ?
        { ...card, forgeRank: (card.forgeRank ?? 0) + 1 } : { ...card, upgraded: true });
      detail += ` → ${next.name} · ${next.rules}`;
    }
    return { id: card.id, name: face.name, detail };
  });
  if (!options.length) return;
  offer = { choice, options, title };
  sheet('arc-card', title, `<div class="worlds-picks climb-picks">${options.map(({ name, detail }, i) =>
    button(`arc-card-${i}`, `<strong>${esc(name)}</strong><span>${esc(detail)}</span>`)).join('')}</div>`,
  closeButton('cancel'), origin);
}

function activateArc(node) {
  const action = arcAction(node);
  if (!action) return;
  if (storyChanged()) return showConflict();
  if (action.kind === 'start' && entry.kind === 'start') return startArc(action.job, 'quick', local.seed);
  if (action.kind === 'local') {
    const current = screen;
    localAction(action, node.dataset.arcAction, node);
    if (['draft-select', 'legacy-edit'].includes(action.id)) return;
    if (screen !== current && screen && !local.dialog && action.id !== 'cancel') {
      focusHeading(arcFocus(node.dataset));
    }
    return;
  }
  if (!view) return;
  const choice = action.kind === 'choice' && view.choices.find(item => item.key === action.key);
  if (action.kind === 'choice' && !choice?.enabled) return;
  const title = node.textContent.trim();
  if (choice?.intent?.verbId === 'draft' && choice.intent.selection != null) {
    if (node.dataset.arcAction === 'draft-take') return draftAction('draft-take', choice.key, node);
    return selectDraft(choice.key);
  }
  if (choice?.key === 'rest/-/-' && screen.flow?.rest?.direct) return commit(choice.intent, true);
  if (choice?.picker?.kind === 'card') return cardPicker(choice, title, node);
  if (choice?.picker) {
    const { verbId, entityId, ids } = choice.picker;
    return eraPicker({ verb: verbId, entityId, ids, title }, node);
  }
  const intent = action.kind === 'submit' ? action.intent : choice?.intent;
  if (!intent) return;
  if (intent.op === 'refit' && !view.choices.some(c => c.enabled && c.intent?.op === 'refit' && c.intent.id === intent.id)) return;
  if (intent.op === 'legacy' && !intent.pairs.length && screen.legacyDraft?.chosenIds.length) {
    return commit(intent, false, locale === 'zh' ? '跳过将放弃已选原件' : 'Skipping discards your selection', node);
  }
  if (intent.type === 'RETURN') return openRecall(node);
  if (intent.type === 'VERB') return connectEra(intent.verbId, intent.entityId, node, intent.selection, title);
  commit(intent, false, title, node);
}

scope.listen(bands, 'input', ({ target }) => {
  if (!target.dataset.arcAction) return;
  const action = arcAction(target);
  if (action?.kind !== 'local') return;
  if (action.id === 'seed') local.seed = target.value;
  if (action.id === 'principal') {
    const principal = target.value === '' ? 0 : Number(target.value);
    local.loadout = { ...local.loadout, principal };
  }
});
scope.listen(root, 'input', event => { if (event.target.id === 'worlds-seed') seed = event.target.value; });
scope.listen(modal, 'change', event => {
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
scope.listen(root, 'click', event => {
  const option = event.target.closest('[data-arc-action]');
  if (option && modal.open && offer?.panel && modal.contains(option)) {
    const choice = offer.panel.actions[option.dataset.arcAction];
    if (!blocked() && !invalidated && !document.hidden && choice?.id === 'advanced') {
      offer.route.cupGameId = choice.value;
      for (const node of modal.querySelectorAll('[data-arc-action]'))
        node.setAttribute('aria-pressed', String(node === option));
    }
    return;
  }
  const node = screen && (option ?? event.target.closest('[data-arc-local]'));
  if (node?.matches('a[href]') && (navigate || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)) return;
  if (node && !node.matches('input')) {
    event.preventDefault();
    if (cancelledDecision && event.isTrusted && event.detail === 1 && node.matches('button')) {
      cancelledDecision = false;
      return;
    }
    if (!event.repeat && event.detail < 2) activateArc(node);
    return;
  }
  const clicked = event.target.closest('[data-control]');
  const id = clicked?.dataset.control;
  if (!id) return;
  if (id === 'reload-save') return location.reload();
  if (unavailable && !['open-settings', 'settings', 'close-sheet', 'game-sound', 'lang-en', 'lang-zh'].includes(id)) return;
  if (blocked() || (view && (event.detail > 1 || event.repeat || invalidated ||
      clicked.matches(':disabled, [aria-disabled="true"]')))) return;
  if (view && (id === 'confirm-verb' || id.startsWith('arc-card-') || id.startsWith('era-pick-')) &&
      (document.hidden || !modal.open || !modal.contains(clicked) || root.querySelector('.inspector').open)) return;
  if (view && (id === 'memory-open' || id === 'memory-close')) {
    if (document.hidden || screenState !== snapshot || renderedHash !== location.hash || storyChanged() ||
        root.querySelector('.inspector').open) return;
    if (id === 'memory-open') return reviewMemories(clicked);
    if (modal.open && modal.dataset.sheet === 'memory' && modal.contains(clicked)) closeSheet();
    return;
  }
  if (view && modal.open && modal.dataset.sheet === 'memory') return;
  if (soundControl(id)) return audio.setEnabled(!audio.enabled);
  if (id === 'combat-info' && vm.storyBattle && vm.phase === 'combat') return combatInfo(null, clicked);
  if (clicked.dataset.paceChoice && modal.open && modal.contains(clicked)) {
    return pace.select(clicked.dataset.paceChoice);
  }
  if (clicked.dataset.personaChoice && modal.open && modal.contains(clicked)) {
    return appearance.select(clicked.dataset.personaChoice);
  }
  if (renderedHash !== location.hash) return void refreshExternal();
  if (storyChanged()) return showConflict();
  if (modal.open && modal.dataset.sheet === 'arc-card' && offer?.choice && id.startsWith('arc-card-')) {
    const chosen = offer.options.find((_, i) => id === `arc-card-${i}`);
    const choice = view.choices.find(item => item.key === offer.choice.key);
    if (!chosen || !choice?.enabled || !choice.picker?.ids.includes(chosen.id)) return;
    const { verbId, entityId } = choice.picker;
    if (verbId === 'smith') return commit({ type: 'ARC', op: 'smith', id: chosen.id }, false,
      [offer.title, chosen.name, chosen.detail, screen?.flow?.stakes?.[choice.key]].filter(Boolean).join(' · '));
    return connectEra(verbId, entityId, clicked, chosen.id, offer.title);
  }
  if (entry.kind === 'resume-story' && (view || isTraveler(snapshot))) {
    const scene = session.activeLeg?.scene;
    const gameId = towerMinigameEntry(session);
    const submit = async (verb, target = null, cell, rot) => {
      const slot = Number.isInteger(target) ? String(target) : target;
      const selection = isDigCellAction(verb) ? (verb === 'mg-place' ? { cell, rot } : { cell }) : undefined;
      const result = resolveModern(verb, slot, selection);
      if (result.allowed) return commit(result.command);
    };
    const entrySheet = minigameControl(gameId, 'entry');
    const startId = minigameControl(gameId, 'start');
    if (gameId && id === minigameControl(gameId, 'enter') && !modal.open) {
      const details = isCupGameId(gameId) ? { prize: towerCupPrize(session) } :
        gameId === FORGE_OVERHEAT ? { upgrades: towerMinigameUpgrades(session).length } : {};
      return sheet(entrySheet, minigameText('title', locale, gameId), minigameRules(gameId, locale, { ...details, host: tables.options(gameId) }),
        closeButton('cancel') + button(startId, esc(minigameText('start', locale, gameId))), clicked);
    }
    if (gameId && id === startId && modal.open && modal.dataset.sheet === entrySheet) return submit('mg-start', gameId);
    if (id === 'forge-confirm-leave' && modal.open && modal.dataset.sheet === 'forge-leave') return submit('mg-forfeit');
    if (handleMinigameControl(clicked, scene?.gameId, { view: scene?.view, modal, locale, submit,
      host: tables.options(scene?.gameId), signal, sceneToken: scene, version: scene?.gameId,
      sheet: (key, title, content, foot, origin) => sheet(key, title, content, closeButton() + foot, origin) })) return;
  }
  const ready = entry.identity === 'ready' && hamlet();
  if (clicked.dataset.worldFixed === 'upgrade-track' && (!ready || !modal.open || modal.dataset.sheet !== 'hamlet-building' ||
      !modal.contains(clicked) || (view && !view.choices.some(c => c.key === 'upgrade-track/' + clicked.dataset.eraEntity + '/-' && c.enabled)))) return;
  if (clicked.dataset.worldFixed) return connect(clicked.dataset.worldFixed, clicked.dataset.eraEntity ?? null, clicked);
  if (id === 'start-story') {
    if (entry.kind === 'camp' && entry.identity === 'no-traveler' && !modal.open) visit(START_HREF);
    return;
  }
  if (id.startsWith('start-') || id.startsWith('replace-')) {
    const [kind, heroId] = id.split('-');
    const replacing = kind === 'replace';
    if (replacing ? blockReplace || modal.dataset.sheet !== 'new-campaign' || !modal.open || failed : entry.kind !== 'portal' || entry.identity !== 'no-traveler') return;
    const chosenSeed = replacing ? modal.querySelector('#replacement-seed').value : seed;
    if (arc) return startArc(heroId, 'camp', chosenSeed, replacing);
    const campaignId = crypto.getRandomValues(new Uint32Array(4)).join('-');
    void persist(legacy.createTraveler({ initialJobId: heroId, seed: chosenSeed.trim() || crypto.getRandomValues(new Uint32Array(1))[0], campaignId }),
      { replacing: replacing && (!!state || recovery) });
    return;
  }
  if (ready && entry.kind === 'portal' && clicked.dataset.hamletDestination && !modal.open) {
    return openLoadout({ kind: clicked.dataset.hamletDestination, id: clicked.dataset.destination, loadout: newLoadout() }, false, clicked);
  }
  const suggested = id === 'camp-suggestion-upgrade';
  if (entry.kind === 'camp' && !modal.open && (suggested || id.startsWith('hamlet-building-'))) {
    const buildingId = suggested ? clicked.dataset.buildingId : id.slice('hamlet-building-'.length);
    const trackId = clicked.dataset.trackId;
    if (suggested) {
      const live = campOptions().priority.suggestion;
      if (!ready || live?.kind !== 'upgrade' || live.buildingId !== buildingId || live.trackId !== trackId ||
          !sameData(live, priority?.suggestion) || document.hidden) return;
    }
    const building = campBuildingSheetMarkup({ ...campOptions(), buildingId,
      upgrades: ready ? buildingSheet(session, locale, buildingId)?.body : '' });
    if (!building) return;
    sheet('hamlet-building', building.title, building.body, closeButton(), clicked);
    if (suggested) modal.querySelector(`[data-control="hamlet-upgrade-${trackId}"]`)?.focus();
    return;
  }
  if (entry.kind === 'resume-story' && native() && modal.open && offer?.climbPicker && id.startsWith('climb-pick-')) {
    const { verb, entityId, title } = offer.climbPicker;
    return legacyActions().connectClimb(verb, entityId, clicked, id.slice('climb-pick-'.length), title);
  }
  if (era() && modal.open && offer?.eraPicker && id.startsWith('era-pick-')) {
    const { eraPicker: picker, options, selection } = offer;
    if (id === 'era-pick-done') return connectEra(picker.verb, picker.entityId, clicked, selection, picker.title);
    const chosen = options.find(option => `era-pick-${option.id}` === id);
    if (chosen) return eraPicker(picker, clicked, chosen.selection);
  }
  if (entry.kind === 'resume-story' && native() && !modal.open) {
    const connectNative = era() ? connectEra : legacyActions().connectClimb;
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
      if (direct.picker) return era() ? eraPicker({ ...direct.picker, title: direct.name }, clicked) : legacyActions().climbPicker(direct, clicked);
      const { verb, entityId, selection } = direct.command;
      return connectNative(verb, entityId, clicked, selection, direct.name);
    }
    if (clicked.dataset.nodeId) return connectNative('select-node', clicked.dataset.nodeId, clicked);
    if (id === 'skip-draft') return connectNative('draft', null, clicked, null);
    if (id === 'continue-outcome') {
      dismissed = state.revision;
      local.dismissed = true;
      render();
      return focusHeading(bands.querySelector('[data-node-status="reachable"]'));
    }
    if (id === 'read-story') {
      const title = `${vm.title} · ${t(vm.outcome ? 'readOutcome' : 'readStory')}`;
      return reader(title, [...vm.paragraphs, ...vm.quotes], clicked);
    }
  }
  if (legacy && !view && modal.open && offer && /^(pattern|pick|faction)-/.test(id)) return legacyActions().pick(id);
  switch (id) {
    case 'open-settings': case 'settings': settings(); break;
    case 'end-turn-guard': toggleGuard(clicked); break;
    case 'floor-pack': sheet('floor-pack', floorPackTitle(locale), tower() ? towerPackMarkup(session, locale) :
      floorPackMarkup(locale, hamlet() ? hamletPackInfo(session) : storyPackInfo(state, vm)), closeButton(), clicked); break;
    case 'camp-portal': case 'camp-register':
      closeSheet();
      visit(PORTAL_HREFS.chronicle);
      break;
    case 'resume-story': void resumeStory(); break;
    case 'suspend-story':
      closeSheet();
      if (view) changePanel('pause');
      else visit(CAMP_HREF);
      break;
    case 'camp-returns': if (entry.kind === 'camp' && !modal.open) void openReturns(clicked); break;
    case 'camp-outfitter':
      if (entry.kind === 'camp' && !modal.open) openJobSheet(clicked);
      break;
    case 'traveler-review':
      if (modal.open && modal.dataset.sheet === 'traveler-job' && offer?.targetJobId) openJobSheet(clicked, true, offer.targetJobId);
      break;
    case 'traveler-confirm':
      if (modal.open && modal.dataset.sheet === 'traveler-confirm' && offer?.targetJobId) {
        const result = previewJobSwitch(view ? snapshot.actor : snapshot, offer.targetJobId, switchContext());
        if (result.allowed) commit({ ...result.command, confirmed: true }, true);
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
      if (view) return commit(embarkIntent(offer.route), true);
      const { id, kind, loadout } = offer.route;
      const result = resolveModern('embark', id, { routeKind: kind, loadout });
      if (result.allowed) commit({ ...result.command, confirmed: true }, true);
      break;
    }
    case 'hamlet-recall': if (session.activeLeg) openRecall(clicked); break;
    case 'hamlet-pick-first': {
      closeSheet();
      bands.querySelector('.worlds-hand button')?.focus({ preventScroll: true });
      opener = null;
      break;
    }
    case 'hamlet-confirm-return':
      if (offer?.recall && modal.dataset.sheet === 'hamlet-recall') commit({ type: 'RETURN',
        campaignId: session.campaignId, revision: session.revision, legId: offer.quote.legId,
        reason: offer.quote.reason, ...offer.recall, confirmed: true }, true);
      break;
    case 'close-sheet': closeSheet(); break;
    case 'camp-recovery': case 'new-campaign':
      if (blockReplace) {
        if (id === 'camp-recovery') sheet('new-campaign', portalTranslator(locale)('recoverStory'),
          protectedStoryMessage(), retryStoryButton(), clicked);
        break;
      }
      if (!failed) sheet('new-campaign', t('newCampaign'), paragraph(t(recovery ? 'recoverReplace' : 'replace')) +
        travelerChoices(t, locale, { replacing: true, persona: appearance.persona }), closeButton('cancel'), clicked);
      break;
    case 'extract-combat': connect('extract', null, clicked); break;
    case 'confirm-verb':
      if (offer?.command && modal.open && modal.dataset.sheet !== 'decrypt' && (!view || modal.contains(clicked))) commit({ ...offer.command, confirmed: true }, true);
      break;
    case 'print-strip':
      if (offer?.command && modal.open && modal.dataset.sheet === 'decrypt') commit({ ...offer.command, confirmed: true });
      break;
    case 'deck': case 'items': case 'drawPile': case 'discardPile': case 'exhaustPile':
      input.clear(); inspector.open(id); syncCovers(); break;
    case 'details': details(); break;
    case 'lang-zh': case 'lang-en': case 'locale':
      locale = id === 'locale' ? (locale === 'zh' ? 'en' : 'zh') : id.slice(5);
      saveLocale(storage, locale);
      render();
      if (root.querySelector('.inspector').open) inspector.refreshLocale();
      else settings();
      break;
    case 'end-turn': if (!isArc(snapshot)) commit({ type: 'END_TURN', campaignId: state.campaignId, revision: state.revision }); break;
    case 'prev': case 'next': page += id === 'next' ? 1 : -1; render(); break;
  }
});
// Peek only for routing. The store validates the snapshot and referenced
// pages after the v9 publication barrier.
function arcEnvelope(raw) {
  if (!raw) return false;
  try {
    const { snapshot } = JSON.parse(raw);
    if (typeof snapshot !== 'string' || snapshot.length > HAMLET_SNAPSHOT_LIMIT) return false;
    const root = JSON.parse(snapshot);
    // A v9 journal without init cannot be replayed. Let inspect classify
    // it for recovery without opening the coordinator on a passive read.
    return isArc(root) && (root.schema !== 'worlds/9' || !!root.init);
  } catch { return false; } // Let inspect classify malformed saves.
}

async function admittedTurn(requireCoordinator = true) {
  try {
    const turn = await waitForDualSaveTurn(WORLDS_SAVE_KEY, WORLDS_SAVE_KEY_V2, { requireCoordinator });
    if (turn?.status === 'ready' && ['v1', 'v2'].every(k => turn.generations?.[k] === null || Number.isSafeInteger(turn.generations?.[k]))) return turn;
  } catch { /* An unavailable coordinator cannot authorize a start. */ }
  return { status: 'failed' };
}

function passiveTurn() {
  let available = false;
  try { available = Boolean(window.indexedDB); } catch { /* Storage denied. */ }
  return { status: available ? 'ready' : 'failed' };
}

const revealSensitive = () => session?.activeLeg?.scene.kind === 'minigame' || Boolean(session?.lastReturn?.minigameReceipt) ||
  (tower() && Boolean(towerOutcome(session)?.minigame));
let invalidated = false, request = 0, booting = false;
async function refreshExternal(options = {}, incoming) {
  if (signal.aborted) return;
  if (!returns && parsePortalHash(location.hash).requestedReturn) {
    await prepareReturns();
    if (signal.aborted) return;
  }
  if (arc) {
    if (options.invalidate) {
      retirePresentation();
      invalidated = true;
      if (isArc(snapshot)) {
        local.draft = local.legacyDraft = null;
        offer = null;
      }
      arcStore?.invalidate();
    }
    if (saving || conflict.open) return;
    if (invalidated || awaitingPublication || unavailable || storyChanged()) {
      const ticket = ++request, raw = readRoots(), active = selectedRoot(raw);
      const coordinate = (bootIntent && !entry) || awaitingPublication || unavailable || arcSession ||
        isArc(snapshot) || raw.v2 !== null || roots?.v2 != null || arcEnvelope(raw.v1) ||
        (storyRaw !== active && arcEnvelope(storyRaw)) ||
        (incoming !== active && arcEnvelope(incoming)) ||
        revealSensitive() || hasMinigameJournal(incoming) || hasMinigameJournal(active);
      let turn;
      if (coordinate) {
        awaitingPublication = true;
        turn = await admittedTurn(Boolean(bootIntent && !entry));
        if (ticket !== request) return;
        if (rootsChanged(raw)) return refreshExternal(options);
      } else if (!options.persisted || storyChanged()) {
        // An unchanged legacy restore keeps the current sheet and its focus.
        turn = passiveTurn();
      }
      if (turn?.status === 'ready') {
        preparing = true;
        try { await prepareRoot(raw, ticket); }
        catch { turn = { status: 'failed' }; }
        if (signal.aborted || ticket !== request) return;
        if (rootsChanged(raw)) return refreshExternal(options);
      }
      preparing = awaitingPublication = invalidated = false;
      reverify({ ...options, turn, raw, localeChanged: locale !== loadLocale(storage, navigator) });
    } else reverify(options);
    return;
  }
  if (blocked()) return;
  const next = readRoots();
  if (storyChanged() && (revealSensitive() || hasMinigameJournal(incoming) || hasMinigameJournal(selectedRoot(next)))) {
    await admittedTurn(false);
    if (signal.aborted) return;
    if (rootsChanged(next)) return refreshExternal(options);
  }
  reverify(options);
}

scope.listen(window, 'storage', ({ key, newValue }) => {
  if (key === GAME_SOUND_KEY) return;
  if (roots?.v2 != null && (key === WORLDS_SAVE_KEY ||
      (key?.startsWith(WORLDS_SAVE_KEY + '.') && !storyParts.has(key)))) return;
  disarmEnd();
  if (key === guardKey || key === null) syncGuard();
  if (arc && (key === null || key === WORLDS_SAVE_KEY_V2 || key === WORLDS_SAVE_KEY || key?.startsWith(WORLDS_SAVE_KEY + '.'))) {
    void refreshExternal({ invalidate: true }, newValue);
  } else if (key === null || key === WORLDS_SAVE_KEY || key === returns?.CUSTOM_SAVE_KEY || key === LOCALE_KEY || storyParts.has(key)) {
    void refreshExternal({ localeChanged: key === LOCALE_KEY || key === null }, newValue);
  }
});
if (!navigate) scope.listen(window, 'hashchange', () => { retirePresentation(); void refreshExternal(); });
let away = false, frozen = false;
function suspend() {
  contacts.clear();
  if (vm) input.clear();
  retirePresentation();
}
scope.listen(window, 'pagehide', () => { away = true; suspend(); });
scope.listen(document, 'freeze', () => { frozen = true; suspend(); });
scope.listen(document, 'resume', () => { frozen = false; });
scope.listen(window, 'pageshow', ({ persisted }) => {
  away = false;
  retirePresentation();
  syncGuard();
  if (navigate || (arc && !persisted)) return;
  void refreshExternal({ persisted, invalidate: persisted, localeChanged: persisted && locale !== loadLocale(storage, navigator) });
});

async function discoverStory() {
  const raw = readRoots();
  if (navigate || bootIntent || raw.v2 !== null || arcEnvelope(raw.v1)) return refreshExternal({ invalidate: true });
  const ticket = ++request;
  awaitingPublication = true;
  await prepareRoot(raw, ticket);
  if (signal.aborted || ticket !== request) return;
  if (rootsChanged(raw)) return refreshExternal({ invalidate: true });
  awaitingPublication = false;
  readStory(passiveTurn(), raw);
  session = baseSession(snapshot);
  state = presented(session);
  failed = false;
  if (revealSensitive()) return refreshExternal({ invalidate: true });
  render();
}
scope.own(() => {
  ++request;
  invalidated = true;
  arcStore?.invalidate();
  slot?.close?.();
  retirePresentation();
  arrow.hide();
  climbAim.setAttribute('hidden', '');
  for (const node of root.querySelectorAll(':scope > .targeting-arrow:not(.climb-aim), :scope > [data-line-preview]')) node.remove();
  for (const dialog of [inspectorDialog, modal, conflict]) if (dialog.open) dialog.close();
  panelBinding?.dispose?.();
  life.dispose?.();
});

await prepareReturns();
signal.throwIfAborted();
if (!arc) {
  await prepareRoot(readRoots(), request);
  readStory();
  session = baseSession(snapshot);
  state = presented(session);
  failed = storyRaw === undefined;
}
if (arc) {
  scope.listen(document, 'visibilitychange', () => {
    retirePresentation();
    if (document.hidden) contacts.clear();
    else if (!away && !frozen) void refreshExternal({ invalidate: true });
  });
  await discoverStory();
  signal.throwIfAborted();
  if (bootIntent && bootCurrent() && entry?.kind === 'start' &&
      !blocked() && !unavailable && storyRaw === null && !storyChanged() &&
      consumeStoryBoot(bootIntent, route, generations)) {
    local.cupGameId = bootIntent.cupGameId;
    local.loadout = structuredClone(bootIntent.loadout ?? newLoadout());
    local.advanced = Boolean(bootIntent.advanced);
    booting = true;
    try { await startArc(bootIntent.job, 'quick', bootIntent.value ?? bootIntent.seed ?? ''); }
    finally { booting = false; }
  }
} else if (revealSensitive()) {
  awaitingPublication = true;
  await admittedTurn(false).then(() => {
    if (signal.aborted) return;
    awaitingPublication = false;
    if (storyChanged()) void refreshExternal();
    else render();
  });
} else render();

function canLeave(target) {
  return !modal.open && allowsTransition(target);
}

function allowsTransition(target) {
  // The router asks this same guard for in-place Camp/Story view changes.
  // Those preserve the live session and never authorize a host handoff.
  const sameHost = target?.mode === 'worlds';
  const canonicalView = sameHost && replacingRoute && target.hash === (replacingRoute === CAMP_HREF ? '#camp' : '');
  const atCamp = sameHost && entry?.kind === 'camp';
  const campTarget = atCamp && parsePortalHash(target.hash).kind;
  const campLocal = atCamp && (target.hash === '#start' || campTarget === 'portal' || campTarget === 'camp');
  // Registration only opens the in-place picker. It does not admit a start.
  const registration = campTarget === 'portal' && entry.identity === 'no-traveler';
  const localView = sameHost && (canonicalView || campLocal || target.hash === '#camp' ||
    (target.hash === '' && entry?.identity === 'away'));
  const idle = !signal.aborted && !blocked() && !invalidated &&
    !loadingReturns && !booting && !away && !frozen &&
    (registration || (!document.hidden && document.visibilityState !== 'hidden')) &&
    !inspectorDialog.open && !offer && !contacts.size && !decisionPress && !armedEnd &&
    gestureState.mode === 'idle' && !gestureState.selectedId && !pendingProjection && !storyChanged();
  if (!idle) return false;
  const campVisit = entry?.kind === 'camp' && (target?.mode === 'tavern' || target?.mode === 'custom');
  if (!campVisit && (unavailable || recovery || failed)) return false;
  if (localView) return !local.dialog || local.dialog === 'pause';
  if ((navigating && !sameHost) || replacingRoute || local.dialog || local.draft || local.legacyDraft ||
      performance.now() < impactUntil || root.querySelector('.impact-fx > *')) return false;
  // A visit from Camp leaves the saved Story intact. Updates never get this exception.
  return campVisit || storySettled();
}

function storySettled() {
  return !paused && !session?.activeLeg && !view?.pending && view?.scene !== 'reward' &&
    !['fight', 'minigame'].includes(view?.scene) && !['fight', 'reward', 'minigame'].includes(state?.scene?.kind) &&
    campIdentity(storyFacts()) !== 'away' && vm?.phase !== 'combat';
}

function safeForUpdate() {
  return !root.inert && renderedHash === location.hash &&
    (!modal.open || modal.dataset.sheet === 'preferences') && allowsTransition() &&
    (entry?.kind === 'camp' || view?.scene === 'finished');
}

return {
  snapshotUI: () => snapshotStoryUI(root, route),
  canLeave,
  safeForUpdate,
  refresh(next, { persisted = false } = {}) {
    route = next;
    const canonicalView = replacingRoute && next.hash === (replacingRoute === CAMP_HREF ? '#camp' : '');
    replacingRoute = null;
    if (!persisted && canonicalView && !signal.aborted && !storyChanged() && !invalidated) {
      renderedHash = next.hash;
      return;
    }
    return refreshExternal({ force: true, persisted, invalidate: persisted });
  },
  dispose: scope.abort,
};
}
