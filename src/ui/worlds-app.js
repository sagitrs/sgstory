import { createCampaign, dispatchWorld, resolveWorldVerb, worldLore } from '../engine/world-v3.js';
import { deriveCombatImpact } from './combat-impact.js';
import { mountCombatImpact } from './combat-impact-view.js';
import { mountInspector } from './components/inspector.js';
import { cardDetail, esc, icon } from './components/primitives.js';
import { loadLocale, saveLocale } from './i18n.js';
import { bindInteraction, dropStates, idleGesture } from './interaction.js';
import { mountTargetingArrow } from './overlay-arrow.js';
import { describeConnectionPreview } from './viewmodel.js';
import { worldsTranslator } from './worlds-copy.js';
import { echo, endpointConfirm, framing, storyText } from './worlds-story.js';
import { attackDetails, boundCount, button, campaignLinks, combatContext, forecast, idleForecast, isCombat,
  storyLocale, targetName, travelerChoices, worldsMarkup, worldsModel } from './worlds-view.js';
import { openWorldsV3Slot } from './worlds-pool-storage.js';

const root = document.querySelector('#game');
let storage;
try { storage = window.localStorage; } catch { /* Fall back to memory-only play. */ }
const slot = await openWorldsV3Slot(storage);
let { state, recovery = false, migration } = slot.run;
let locale = loadLocale(storage, navigator);
let t = worldsTranslator(locale);
let vm, page = 0, seed = '', saving = false, failed = slot.unavailable;
let offer, opener, selectedCard, message, departure;
let lastEcho, announced, described;
const echoText = lang => storyText(lastEcho?.key, lang, lastEcho?.healed);
const previews = new Map();

root.innerHTML = `<div class="bands"></div>
  <p class="notice" hidden></p>
  <p class="sr-only" data-testid="story-live" role="status" aria-live="polite" aria-atomic="true"></p>
  <dialog class="drawer worlds-sheet" aria-labelledby="worlds-sheet-title"></dialog>
  <dialog class="inspector" aria-labelledby="inspector-title"></dialog>
  <dialog class="drawer save-conflict" aria-labelledby="save-conflict-title"></dialog>`;
const bands = root.querySelector('.bands');
const notice = root.querySelector('.notice');
const storyLive = root.querySelector('[data-testid="story-live"]');
const modal = root.querySelector('.worlds-sheet');
const conflict = root.querySelector('.save-conflict');
const impacts = mountCombatImpact(root);
const arrow = mountTargetingArrow(root);
const control = id => bands.querySelector(`[data-control="${id}"]`);
const inspector = mountInspector(root.querySelector('.inspector'), () => vm, id => control(id)?.focus({ preventScroll: true }));

function render() {
  if (vm) input.clear();
  arrow.hide();
  impacts.clear();
  previews.clear();
  vm = worldsModel(state, locale);
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  document.title = t('campaign');
  root.dataset.phase = bands.dataset.phase = vm.phase;
  root.dataset.world = vm.palette;
  bands.dataset.band = vm.band;
  bands.innerHTML = worldsMarkup(state, vm, { seed, page, recovery, narrative: echoText(storyLocale(locale)) });
  // The shared combat tray also has a live preview; Worlds reserves live output for saved story beats.
  bands.querySelector('[data-testid="card-detail"]')?.removeAttribute('aria-live');
  renderNotice();
}

function renderNotice() {
  notice.textContent = [migration?.onwardTravelPay > 0 && t('migrationPay', migration.onwardTravelPay),
    departure?.count && t('purge', departure.count), departure?.defeat && t('defeatReturn'),
    message && t(message), failed && t('memory'), recovery && t('recoverReplace')].filter(Boolean).join(' ');
  notice.hidden = !notice.textContent;
}

function showConflict() {
  input.clear();
  modal.close();
  conflict.innerHTML = `<header><h2 id="save-conflict-title">${esc(t('saveConflictTitle'))}</h2></header>
    <p>${esc(t('saveConflictBody'))}</p><footer>${button('reload-save', esc(t('reloadSave')), 'data-reload-save autofocus')}</footer>`;
  conflict.showModal();
}
conflict.addEventListener('cancel', event => event.preventDefault());

// While awaiting durable publication, do not queue input from an older revision.
for (const type of ['pointerdown', 'click', 'keydown', 'cancel']) root.addEventListener(type, event => {
  if (!saving && !(type === 'pointerdown' && !event.isPrimary && modal.open)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);

async function persist(next, { replacing = false, action, facts = [] } = {}) {
  if (saving || conflict.open) return;
  const before = state;
  saving = true;
  root.setAttribute('data-save-pending', '');
  try {
    const result = await slot.commit(next, undefined, undefined, { replace: replacing });
    if (result === 'stale') return showConflict();
    failed = result !== 'saved';
    if (failed && replacing) {
      message = 'resetDenied';
      modal.close();
      renderNotice();
      return;
    }
    const wasCombat = before && isCombat(before.scene.kind);
    const combatAction = wasCombat && (action?.type === 'PLAY_CARD' || action?.type === 'END_TURN');
    const old = combatAction ? impacts.capture() : null;
    const leftCombat = wasCombat && !isCombat(next.scene.kind);
    const defeat = combatAction && leftCombat && next.scene.kind === 'base';
    const victory = combatAction && leftCombat && (next.scene.kind === 'stop' ||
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
    if (result === 'saved') {
      lastEcho = replacing ? null : { key: echo(before, action, next),
        healed: action?.verbId === 'sealed-tin' ? next.hp - before.hp : undefined };
    }
    state = next;
    render();
    const same = [...bands.querySelectorAll('[data-control], [data-target-id], [data-card-id]')].find(node =>
      ['control', 'targetId', 'cardId'].some(key => focused?.[key] && focused[key] === node.dataset[key]));
    const heading = bands.querySelector('h1');
    heading.tabIndex = -1;
    (same ?? heading).focus({ preventScroll: true });
    if (result === 'saved') announceEcho();
    if (impact) impacts.play(impact, old, t);
  } finally {
    saving = false;
    root.removeAttribute('data-save-pending');
  }
}

function announceEcho() {
  if (!lastEcho?.key) {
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
  try { next = dispatchWorld(state, action, fact => facts.push(fact)); }
  catch { message = 'changed'; renderNotice(); return; }
  void persist(next, { action, facts });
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
}
modal.addEventListener('close', () => {
  if (modal.open) return;
  if (!conflict.open) {
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    else if (opener?.dataset.control) control(opener.dataset.control)?.focus({ preventScroll: true });
    input.clear();
  }
  opener = offer = null;
});

function settings() {
  sheet('preferences', t('settings'), `<div class="settings-languages">${['zh', 'en'].map(id => button(
    `lang-${id}`, id === 'zh' ? '中文' : 'English', `lang="${id === 'zh' ? 'zh-CN' : 'en'}" aria-pressed="${locale === id}"`)).join('')}</div>
    ${paragraph(state ? t('seedLabel', state.seed) : t('noSeed'))}${campaignLinks(t)}
    ${state || recovery ? button('new-campaign', esc(t('newCampaign')), failed ? 'disabled' : '') : ''}
    ${state?.scene.kind === 'sceneCombat' ? paragraph(t('allyExtract') + t('carryCap', state.scene.entryHP)) : ''}
    ${vm.phase === 'combat' ? button('extract-combat', esc(t('extract'))) : ''}`, closeButton(), control('settings'));
}

const verbNode = id => bands.querySelector(`[data-card-id="${id}"]`);
const entityTitle = id => id === 'researcher' ? t('researcherTitle') : targetName(state, id, t, locale);
const forecastTarget = card => card && card.verb !== 'attack' && card.targetIds.length === 1 ? card.targetIds[0] : null;

function confirmation(verb, entityId, result) {
  const fight = attackDetails(state, result.params.plan, t, locale);
  if (fight) return [fight.roster, ...fight.mechanics].map(paragraph).join('');
  const preface = state.scene.kind === 'endpoint' && storyText(endpointConfirm(state.scene.world, result.params.side), storyLocale(locale));
  return (preface ? paragraph(preface) : '') + paragraph(forecast(state, verb, entityId, result, t, locale)) +
    (result.params.plan?.kind === 'duel' ? paragraph(t('noAlly')) : '');
}

function connect(verb, entityId, origin) {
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
  if (!previews.has(key)) previews.set(key, describeConnectionPreview(combatContext(state), card.id, targetId, locale));
  return previews.get(key);
}

function paintDelta(node, delta) {
  const badge = node.querySelector('[data-preview]');
  const ghost = node.querySelector('[data-hp-ghost]');
  badge.hidden = !delta?.badgeText;
  node.toggleAttribute('data-forecast', !badge.hidden);
  if (!badge.hidden) {
    const parts = delta.badgeText.split(' · ');
    badge.textContent = node.dataset.targetId === 'player' && delta.lethal ? parts.slice(0, 2).join(' ') : parts[0];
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

const center = ({ left, right, top, bottom }) => ({ x: (left + right) / 2, y: (top + bottom) / 2 });
const overlaps = (a, b) => a.bottom > b.top && a.top < b.bottom && a.right > b.left && a.left < b.right;
function paintArrow(gesture, origin, active, preview, combat) {
  if (!origin || gesture.mode !== 'dragging') return arrow.hide();
  const { x, y } = gesture.point;
  const thumb = { left: x - 26, right: x + 26, top: y - 26, bottom: y + 26 };
  const labels = [...bands.querySelectorAll(combat ?
    '.actor :is(.intent, .actor-name, .vitals, .hp-bar, .hp-ghost, .preview, .chip), .energy, .piles, .armed-prompt, .worlds-duel-rating' :
    '.worlds-target :is(strong, small), .worlds-kicker, .scene-heading, .worlds-rating, .worlds-arrival, .worlds-forecast [data-forecast-lane]'
  )].filter(node => !node.hidden);
  const rects = labels.map(node => node.getBoundingClientRect());
  const ink = labels.flatMap((node, i) => {
    if (!node.matches('.preview, .worlds-arrival, .worlds-forecast [data-forecast-lane]')) return rects[i];
    const range = document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()];
  });
  const placed = arrow.show(center(origin.getBoundingClientRect()), active ? center(active.getBoundingClientRect()) : gesture.point,
    active ? preview : null, bands.querySelector('.stage').getBoundingClientRect(), [thumb, ...rects], ink);
  return { placed, thumb };
}

function paintToolbar(card, dragging, armed, preview, arrowPlacement) {
  const toolbar = bands.querySelector('.tray-toolbar');
  const summary = toolbar.querySelector('.toolbar-summary');
  toolbar.querySelector('.toolbar-idle').hidden = !!card;
  toolbar.querySelector('.armed-prompt').hidden = !armed;
  toolbar.querySelector('[data-control="details"]').hidden = summary.hidden = !card || dragging;
  if (!summary.hidden) summary.innerHTML = `<span>${esc(card.disabledReason || card.rules)}</span>${preview?.lineText ?
    `<span class="forecast-text" data-tone="${esc(preview.tone)}">${esc(preview.compactText || preview.lineText)}</span>` : ''}`;
  const trayDock = toolbar.querySelector('[data-forecast-dock="toolbar"]');
  const hudDock = bands.querySelector('[data-forecast-dock="hud"]');
  const { placed, thumb } = arrowPlacement ?? {};
  const dock = !placed && dragging && preview?.lineText && (thumb && overlaps(thumb, toolbar.getBoundingClientRect()) ? hudDock : trayDock);
  for (const slot of [trayDock, hudDock]) {
    slot.hidden = slot !== dock;
    if (!slot.hidden) {
      slot.textContent = preview.compactText || preview.lineText;
      slot.dataset.tone = preview.tone;
    }
  }
}

function paint(gesture = idleGesture()) {
  const combat = vm.phase === 'combat';
  const dragging = gesture.mode === 'dragging';
  const card = vm.cards.find(card => card.id === (dragging || (!combat && gesture.mode === 'pressed') ? gesture.cardId : gesture.selectedId));
  selectedCard = gesture.mode === 'idle' ? card : null;
  const drops = dropStates(gesture, vm);
  const activeId = dragging ? gesture.activeId : null;
  const single = card?.legalTargets.length === 1 || card?.targetMode === 'all-enemies';
  let preview = combat ? combatPreview(card, dragging ? activeId : single ? card.legalTargets[0] : null) : null;
  if (!combat && activeId) {
    preview = { lineText: `${card.name} → ${targetName(state, activeId, t, locale)}`, tone: card.verb === 'attack' ? 'danger' : 'neutral' };
  }
  let active;
  for (const node of bands.querySelectorAll('[data-target-id]')) {
    const id = node.dataset.targetId;
    node.dataset.dropState = drops[id] ?? 'idle';
    if (id === activeId) active = node;
    if (combat) paintDelta(node, preview?.targetDeltas[id]);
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
  }
  if (vm.entities.length) paintRoomForecast(card, gesture.hoveredId ?? forecastTarget(card));
  // Show the prompt before measuring protected ink; neither forecast dock affects layout.
  if (combat) bands.querySelector('.armed-prompt').hidden = !gesture.armed;
  const placement = paintArrow(gesture, origin, active, preview, combat);
  if (combat) paintToolbar(card, dragging, gesture.armed, preview, placement);
}

function paintRoomForecast(card, entityId, origin) {
  const result = card && entityId != null ? resolveWorldVerb(state, card.verb, entityId) : null;
  const plan = result?.params.plan;
  const fight = attackDetails(state, plan, t, locale);
  const lang = storyLocale(locale);
  const beat = card ? storyText(framing(state, card.verb, entityId, result), lang) : echoText(lang);
  const narrative = fight?.roster ?? (plan?.kind === 'duel' ? `${beat} · ${t('noAlly')}` : beat);
  const mechanics = fight ? fight.mechanics.join('\n') : result ? forecast(state, card.verb, entityId, result, t, locale) :
    card ? card.disabledReason ?? t('aimTarget') : idleForecast(vm, t);
  bands.querySelector('.worlds-forecast').toggleAttribute('data-fight', !!fight);
  for (const node of bands.querySelectorAll('.worlds-target')) {
    const id = node.dataset.targetId;
    if (plan?.ally?.id === id) node.dataset.attackRole = 'ally';
    else if (plan?.enemies?.some(enemy => enemy.id === id) || plan?.kind === 'duel' && plan.targetId === id) node.dataset.attackRole = 'enemy';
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
  getContext: () => vm, onChange: paint, inputBlocked: () => saving, cancelOnSecondContact: true,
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
        statuses.map(({ label, amount }) => paragraph(`${label} ${amount}`)).join(''), closeButton());
    } else {
      const entity = vm.entities.find(entity => entity.id === id);
      sheet('entity', entityTitle(id), paragraph(t(entity.entityKind)) + paragraph(t('inspectTarget')), closeButton());
    }
  },
});

// Hover and keyboard focus preview room actions without selecting or committing them.
for (const type of ['pointerover', 'pointerout', 'focusin', 'focusout']) bands.addEventListener(type, event => {
  if (!vm.entities.length || saving || modal.open || (event.pointerType && event.pointerType !== 'mouse') || event.buttons) return;
  const node = event.target.closest('[data-card-id], [data-target-id]');
  if (!node || node.contains(event.relatedTarget)) return;
  const entering = type === 'pointerover' || type === 'focusin';
  const card = entering && vm.cards.find(card => card.id === node.dataset.cardId) || selectedCard;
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
  sheet('details', t('cardDetails'), `<div class="selected-card-detail">${cardDetail(card)}${paragraph(card.unplayable ?? t('energyAmount', card.cost))}
    <dl>${card.keywordDetails.map(({ name, text }) => `<dt>${esc(name)}</dt><dd>${esc(text)}</dd>`).join('')}</dl>
    ${lines.join('')}</div>`, closeButton(), verbNode(card.id));
}

root.addEventListener('input', event => { if (event.target.id === 'worlds-seed') seed = event.target.value; });
root.addEventListener('click', event => {
  const clicked = event.target.closest('[data-control]');
  const id = clicked?.dataset.control;
  if (!id) return;
  if (clicked.dataset.worldFixed) return connect(clicked.dataset.worldFixed, null, clicked);
  if (id.startsWith('start-') || id.startsWith('replace-')) {
    const [kind, heroId] = id.split('-');
    const replacing = kind === 'replace';
    if (replacing ? modal.dataset.sheet !== 'new-campaign' || !modal.open || failed : state || recovery) return;
    const campaignId = crypto.getRandomValues(new Uint32Array(4)).join('-');
    const inputSeed = replacing ? modal.querySelector('#replacement-seed').value : seed;
    void persist(createCampaign({ heroId, seed: inputSeed.trim() || crypto.getRandomValues(new Uint32Array(1))[0], campaignId }),
      { replacing: replacing && (!!state || recovery) });
    return;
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
    case 'close-sheet': modal.close(); break;
    case 'new-campaign':
      if (!failed) sheet('new-campaign', t('newCampaign'), paragraph(t(recovery ? 'recoverReplace' : 'replace')) +
        travelerChoices(t, locale, { replacing: true }), closeButton('cancel'), clicked);
      break;
    case 'extract-combat': connect('extract', null, clicked); break;
    case 'confirm-verb':
      if (offer?.command && modal.open && modal.dataset.sheet !== 'decrypt') commit({ ...offer.command, confirmed: true });
      break;
    case 'print-strip':
      if (offer?.command && modal.open && modal.dataset.sheet === 'decrypt') commit({ ...offer.command, confirmed: true });
      break;
    case 'reload-save': window.location.reload(); break;
    case 'deck': case 'items': case 'drawPile': case 'discardPile': case 'exhaustPile':
      input.clear(); inspector.open(id); break;
    case 'details': details(); break;
    case 'lang-zh': case 'lang-en': case 'locale':
      locale = id === 'locale' ? (locale === 'zh' ? 'en' : 'zh') : id.slice(5);
      saveLocale(storage, locale);
      t = worldsTranslator(locale);
      render();
      if (root.querySelector('.inspector').open) inspector.refreshLocale();
      else settings();
      break;
    case 'end-turn': commit({ type: 'END_TURN', campaignId: state.campaignId, revision: state.revision }); break;
    case 'prev': case 'next': page += id === 'next' ? 1 : -1; render(); break;
  }
});
render();
