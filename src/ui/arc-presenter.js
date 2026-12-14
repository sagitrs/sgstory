import { towerMap } from '../engine/tower-run.js';
import { storyFace, draftHint, effectiveFaceKey, upgradeComparison } from './arc-faces.js';
import { DEPLOY_GAME, detectDeploymentTrigger, projectDeploymentChoice, renderDeploymentTrigger } from './deployment-view.js';
import { arcTableLabel, eventLine, shopDelta, routeStrip, routeSummary } from './arc-route-copy.js';
import { legacyIntent, legacyModel } from './arc-legacy.js';
import { cardVisual } from './components/card-visual.js';
import * as relicFormat from './relic-format.js';
import { COMBAT_PHASES, deepFreeze, sameData } from '../engine/types.js';
import { arcBackdrop, arcEnemy } from './arc-art.js';
import { arcPanel, arcText, localeOf } from './arc-panels.js';
import { arcStage, arcStageText } from './arc-stage.js';
import { esc } from './components/primitives.js';
import { minigameText } from './minigame-view.js';
import { towerTranslator } from './tower-copy.js';
import { eraText } from './worlds-era-story.js';
import { towerMarkup, towerModel } from './tower-view.js';

// One mounted Story screen. A repaint (even at the same revision) retires
// the previous registry. Never use the DOM to reconstruct an intent.
let current;
const locals = Object.freeze(['pause', 'resume', 'cancel', 'camp', 'sandbox', 'tavern', 'advanced', 'seed', 'principal',
  'journey', 'recall', 'keep', 'drop', 'more', 'select-card', 'select-slot', 'unpair',
  'draft-select', 'draft-take', 'draft-detail', 'relic-detail', 'legacy-edit', 'memory-open', 'memory-close']);

function publish({ html, actions, vm, flow = {}, ...bindings }) {
  for (const [key, action] of Object.entries(actions)) {
    if (action.kind === 'local' && !locals.includes(action.id)) delete actions[key];
  }
  current = Object.freeze({ html, vm, actions: deepFreeze(actions), flow: deepFreeze(flow), ...bindings });
  return current;
}

export function readArcAction(screen, key) {
  return screen && screen === current && typeof key === 'string' && Object.hasOwn(screen.actions, key)
    ? screen.actions[key] : null;
}

const canJourney = view => view.recall && !['minigame', 'clear'].includes(view.scene);

function controls(actions, view, locale, choice, label) {
  const button = (key, label, extra = '') => `<button type="button" class="arc-control arc-secondary"
    data-control="arc-${key}" data-arc-action="${key}" data-arc-focus-key="${key}" ${extra}>${esc(label)}</button>`;
  const local = id => {
    actions[id] = { kind: 'local', id };
    return button(id, arcText(id, locale), 'aria-haspopup="dialog"');
  };
  let guard = '';
  if (choice) {
    if (choice.enabled) actions['escort-guard'] = { kind: 'choice', key: choice.key };
    guard = button('escort-guard', `${arcStageText('guard', locale)} · ${choice.cost.energy} ⚡`,
      `data-arc-stage="escort" aria-label="${esc(label)}" ${choice.enabled ? '' : 'disabled'}`);
  }
  return guard + local('pause') + (canJourney(view) ? local('journey') : '');
}

const scroll = body => `<div style="grid-row:1/-1;min-height:0;overflow:auto">${body}</div>`;
function nav(body, decision = null) {
  const attr = ['endpoint', 'shop', 'draft', 'event', 'doors', 'rest', 'legacy'].includes(decision) ? ` data-arc-decision="${decision}"` : '';
  return `<nav class="arc-actions"${attr} style="padding:8px 14px 0">${body}</nav>`;
}

function panelLabels(name, view, vm, leg) {
  const cardName = card => card && vm.print(card).name;
  const instance = id => leg.deck.find(card => card.id === id);
  const names = (ids, resolve) => Object.fromEntries(ids.map(id => [id, resolve(id)]));
  if (name === 'legacy') {
    const faces = list => Object.fromEntries(list.map(face => [face.id, cardName(face)]));
    return { cards: faces(view.legacy.cards), slots: faces(view.legacy.slots) };
  }
  if (name === 'refit') return { cards: names(view.pending.ids, id => cardName(instance(id))) };
  if (name === 'recall') {
    const cargo = [...leg.newCargo, ...leg.upgradeDeltas];
    const spoils = names(view.recall.eligibleIds, id => {
      const spoil = cargo.find(entry => entry.id === id);
      if (spoil?.relicId) return vm.item(spoil.relicId).name;
      return cardName(spoil?.card ?? instance(spoil?.instanceId));
    });
    return { spoils, stored: names(view.recall.autoIds, id => vm.item(id).name) };
  }
}

function panelScreen(name, view, local, locale, persona, vm, leg, flow, bindings = {}) {
  if (name === 'legacy') local = { ...local, pairs: flow.legacy.pairs };
  const panel = arcPanel({ name, view, local, locale, persona, flow: deepFreeze(flow), labels: panelLabels(name, view, vm, leg) });
  const actions = { ...panel.actions };
  // The controller restores focus by matching the key on the next paint.
  if (name === 'pause') {
    actions.pause = actions.resume;
    delete actions.resume;
    panel.html = panel.html.replace('data-arc-action="resume"', 'data-arc-action="pause"');
  }
  if (name === 'legacy') {
    const submit = pairs => ({ kind: 'submit', intent: { type: 'ARC', op: 'legacy', pairs } });
    if (flow.legacy.canSubmit && actions['legacy-submit']) actions['legacy-submit'] = submit(flow.legacy.pairs);
    else delete actions['legacy-submit'];
    if (actions['legacy-skip']) actions['legacy-skip'] = submit([]);
  }
  const pending = ['legacy', 'letter', 'refit'].includes(name);
  const html = pending ? `<section data-arc="pending" style="padding:0;grid-row:1/-1;min-height:0">
    ${nav(controls(actions, view, locale), name)}${panel.html}</section>` : panel.html;
  // Retire combat targets while a replacement panel owns the screen.
  const panelVM = vm && { ...vm, phase: 'panel', band: 'arc-panel', cards: [], entities: [] };
  return publish({ html: pending || ['journey', 'recall'].includes(name) ? html : scroll(html), actions, vm: panelVM, flow, ...bindings });
}

// Public9 leaves copy keys empty for native verbs. Resolve only display
// text here. The original choice key still belongs to the controller.
function nativeCopy(choice, vm, view) {
  const { locale, event } = vm, t = towerTranslator(locale);
  const [verb, entity, option] = choice.key.split('/');
  const { args } = choice;
  const local = (en, zh) => locale === 'zh' ? zh : en;
  const card = cardId => {
    const face = vm.print({ id: choice.key, cardId });
    return [face.name, face.rules];
  };
  const authored = event?.choices.find(c => c.id === verb);
  if (authored) return [eraText(authored.label, locale)];
  switch (verb) {
    case 'contract': return choice.intent?.accept ?? (option === 'true')
      ? [local('Accept the escort', '签下护送契约'), local('Guard the convoy in two fights and bring the act material.', '在两场战斗中保护车队，并备好本幕材料。')]
      : [local('Decline the escort', '暂不签约')];
    case 'draft': return args.cardId ? card(args.cardId) : [t('skipDraft')];
    case 'smith': return [t('smith'), t('upgrade')];
    case 'work': return [local('Work for the act material', '代工取得本幕材料')];
    case 'buy': {
      if (!args.id) return [t('soldStockSlot')];
      if (args.kind === 'card') return card(args.id);
      const item = vm.item(args.id);
      return [item.name, relicFormat.formatRelicRules(item, locale)];
    }
    case 'rest': return choice.picker ? [t('upgrade')] : [t('rest'), t('healed', args.heal)];
    case 'pass': return [t('leaveNode')];
    case 'mg-start': {
      const table = arcTableLabel(view.depth, view.row, choice.intent?.entityId, locale);
      return [table ? local('Play ', '进入') + table : minigameText('enter', locale, entity)];
    }
    case 'return': return [t('finishReturn')];
    case 'next-floor': return [t('onwardCamp')];
    case 'freight': return [t('freight'), vm.item(entity).name];
    case 'talk': case 'observe': case 'attack': {
      const target = [...(event?.cast ?? []), ...(event?.fixtures ?? [])].find(e => e.id === entity);
      return [t(verb), eraText(target?.name, locale)];
    }
    case 'stillness': case 'heal': case 'embark': return [t(verb)];
    case 'infirmary-aid': return [t('heal')];
    case 'salvage-card': case 'salvage-relic': return [t('salvage')];
    case 'upgrade-track': return [t('upgrade')];
    case 'SWITCH_JOB': return [arcText(entity, locale)];
    case 'address': return [entity === '-' ? t('back') : t('reconstruction')];
    default: return [];
  }
}

function publicRoute(leg, tower, { depth, row, contract, doors, choices }, locale) {
  if (leg?.routeKind !== 'chronicle' || leg.peaceful || leg.transit || !/^tower:2[1-9]$/.test(leg.depthId)) return null;
  const rows = Number.isInteger(row) ? towerMap(tower).slice(row, row + 2).map(nodes =>
    ({ row: nodes[0]?.r, types: nodes.map(node => node.type) })) : [];
  const table = row === 6 && /^tower:2[123]$/.test(depth) && choices.find(c => c.args?.gameId &&
    doors.some(d => d.type === 'minigame' && d.id === c.intent?.entityId));
  return { depth, row, contract, rows, locale, gameId: table?.args?.gameId };
}

function transition({ pending, depth }, locale) {
  const position = depth => routeStrip({ depth, locale }).position;
  return pending?.from && pending.to ? position(pending.from) + ' → ' + position(pending.to) : position(depth);
}

const restIntent = Object.freeze({ type: 'VERB', verbId: 'rest', entityId: null });
// New branches or costs must go through review until proved safe.
const restFields = new Set(['key', 'titleKey', 'bodyKey', 'args', 'cost', 'enabled', 'reasonKey', 'confirm', 'intent', 'picker']);
const quoteFields = new Set(['allowed', 'reasonKey', 'requiresConfirm', 'readOnly', 'command', 'params']);
function pureRest(view, choice, before, maxHP, result) {
  if (view.pending || view.scene !== 'rest' || !choice?.enabled || choice.key !== 'rest/-/-' ||
      choice.picker || !choice.intent || !sameData(choice.cost, { gold: 0, hp: 0, energy: 0 }) ||
      !result?.allowed || result.readOnly || !result.command) return false;
  const { confirmed, stamp, ...intent } = choice.intent;
  const { campaignId, revision, confirmed: ignored, ...command } = result.command;
  const heal = choice.args?.heal;
  return campaignId === view.campaignId && revision === view.revision && sameData(intent, restIntent) &&
    sameData(command, restIntent) && sameData(choice.args, { heal }) && sameData(result.params, { heal }) &&
    Number.isSafeInteger(heal) && heal >= 0 && Number.isSafeInteger(before) && before + heal <= maxHP &&
    Object.keys(choice).every(k => restFields.has(k)) && Object.keys(result).every(k => quoteFields.has(k));
}

function stageFlow(flow, view, vm, local, api, state) {
  const { print, locale, event, view: { deck, gold, hp, maxHP } } = vm;
  const { choices, contract, scene } = view;
  const offers = choices.filter(c => c.key.startsWith('draft/'));
  const draft = offers.filter(c => c.args.cardId);
  if (offers.length || scene === 'shop') {
    const cards = [...draft, ...choices.filter(c => c.key.startsWith('buy/') && c.args.kind === 'card' && c.args.id)];
    flow.faces = Object.fromEntries(cards.map(({ key, args }) =>
      [key, storyFace({ id: key, cardId: args.cardId ?? args.id }, print)]));
  }
  if (offers.length) {
    // Only a count leaves the presenter. No instance list or pile order.
    for (const face of Object.values(flow.faces)) {
      const signature = effectiveFaceKey(face);
      face.copies = deck.filter(card => card.cardId === face.cardId && state.meta?.flags?.refitId !== card.id &&
        effectiveFaceKey(storyFace(card, print)) === signature).length;
    }
    const selected = local.draft;
    flow.selectedKey = selected?.campaignId === view.campaignId && selected?.revision === view.revision &&
      draft.some(c => c.enabled && c.key === selected?.key) ? selected.key : null;
    flow.hintByKey = {};
    const partners = { grit: 'twin-cut', 'twin-cut': 'grit', 'venom-blade': 'neutralize', neutralize: 'venom-blade' };
    const preferred = c => deck.some(card => card.cardId === partners[c.args.cardId]);
    for (const c of draft.filter(c => c.enabled).sort((a, b) => preferred(b) - preferred(a))) {
      const hint = draftHint({ candidate: c.args, deck, locale });
      if (hint) { flow.hintByKey[c.key] = hint; break; }
    }
  }
  flow.relicLines = [...new Map(view.relics.map(r => [r.id, r])).values()].map(relic => {
    const { id } = relic, item = vm.item(id), stored = relic.synergyKey?.startsWith('stored-') ?? false;
    const rules = relicFormat.formatRelicRules(item, locale);
    const text = relicFormat.relicLine?.({ id, item, stored, locale }) ?? [item.name, rules].filter(Boolean).join(' · ');
    return { ...relic, name: item.name, stored, rules, text };
  });
  if (scene === 'shop') {
    const materialId = contract?.itemId;
    const core = choices.find(c => c.enabled && c.key === 'buy/good/-' && c.args.id === materialId);
    flow.stakes = {};
    for (const { key, cost, args, enabled, reasonKey } of choices) {
      const action = key.split('/')[0];
      if (!['smith', 'buy'].includes(action) || (!enabled && reasonKey !== 'notEnoughGold')) continue;
      flow.stakes[key] = shopDelta({ gold, price: cost.gold, locale, action, owned: contract?.material,
        materialId, buyId: args.id, materialPrice: action === 'smith' ? core?.cost.gold : undefined }).text;
    }
  } else if (event && !view.pending && scene === 'event') {
    flow.stakes = { situation: eventLine({ eventId: event.id, locale }) };
    for (const c of choices) {
      const choiceId = c.key.split('/')[0];
      const line = eventLine({ eventId: event.id, choiceId, stake: c.cost, locale });
      if (line) flow.stakes[c.key] = line;
    }
  } else if (scene === 'rest' && !view.pending) {
    const key = 'rest/-/-', choice = choices.find(c => c.key === key);
    const upgrade = choices.find(c => c.enabled && c.key === 'rest/-/upgrade');
    const best = upgradeComparison({ deck, eligibleIds: upgrade?.picker?.ids ?? [], print, locale });
    const result = choice?.enabled && api.quoteArc?.(state, restIntent);
    const direct = pureRest(view, choice, hp, maxHP, result);
    const heal = result?.params?.heal ?? choice?.args.heal;
    const alternatives = choices.filter(c => c.enabled && c.key !== key && !/^(pass|observe)\//.test(c.key)).map(c => c.key);
    flow.rest = { before: hp, after: Number.isInteger(heal) ? Math.min(maxHP, hp + heal) : null,
      heal, key, best, alternatives, direct };
    flow.comparison = best;
  }
}

function stageScreen(view, local, vm, copy, flow) {
  const { locale } = vm;
  const formatItem = id => {
    const item = vm.item(id);
    return { name: item.name, rules: relicFormat.formatRelicRules(item, locale) };
  };
  const labels = new Map();
  const choices = view.choices.map(choice => {
    if (choice.reasonKey === 'notEnoughGold' && choice.cost.gold === 0 && vm.event) {
      const authored = vm.event.choices.find(c => c.id === choice.key.split('/')[0]);
      const gold = -authored?.cost?.find(cost => cost.type === 'gold')?.amount;
      if (gold > 0) choice = { ...choice, cost: { ...choice.cost, gold },
        args: { ...choice.args, shortfall: Math.max(0, gold - vm.view.gold) } };
    }
    if (choice.titleKey) return choice;
    const [title, body] = nativeCopy(choice, vm, view);
    if (!title) return choice;
    const titleKey = choice.key.startsWith('pass/') ? 'leave' : 'title/' + choice.key;
    const bodyKey = choice.bodyKey || (body ? 'body/' + choice.key : '');
    labels.set(titleKey, title);
    if (!choice.bodyKey && body) labels.set(bodyKey, body);
    return { ...choice, titleKey, bodyKey };
  });
  const deploy = view.pending?.kind === 'deploy';
  const doors = view.pending ? [] : view.doors;
  const draft = choices.some(choice => choice.key.startsWith('draft/'));
  const list = !deploy && !doors.length && choices.length && !draft;
  const scene = deploy ? 'reward' : list && !['shop', 'rest', 'district', 'revisit', 'endpoint'].includes(view.scene)
    ? 'event' : view.scene;
  const endpoint = !view.pending && !draft && !doors.length &&
    (scene === 'endpoint' || view.row === 11 && choices.some(c => c.key.startsWith('deliver/')));
  const primary = endpoint && choices.some(c => c.intent?.verbId === 'duel')
    ? choices.filter(c => c.intent?.verbId !== 'attack') : choices;
  const notice = local.dismissed || (draft && view.notice?.startsWith('synergy-')) ? null : view.notice;
  const stage = arcStage({
    flow: deepFreeze(flow),
    view: { ...view, doors, scene, choices: primary, notice, relics: flow.relicLines ?? [] },
    local, locale, copy: (key, lang) => labels.get(key) ?? copy(key, lang), formatItem, balance: vm.view.gold,
  });
  // Older stages expose draft choices only. Keep their registry usable until
  // the stage owns the Take footer and the gain summary.
  if (draft && !stage.decision && flow.selectedKey && !stage.actions['draft-take']) {
    const control = (id, label) => {
      stage.actions[id] = { kind: 'local', id, value: flow.selectedKey };
      return `<button type="button" data-arc-action="${id}">${esc(label)}</button>`;
    };
    stage.html += control('draft-detail', flow.faces[flow.selectedKey].name) +
      control('draft-take', locale === 'zh' ? '拿取' : 'Take');
  }
  if (!stage.decision && flow.relicLines.length && !Object.values(stage.actions).some(a => a.id === 'relic-detail')) {
    // Older reward markup already contains the gain. Reuse that heading.
    for (const [i, relic] of flow.relicLines.entries()) {
      const key = 'relic-detail-' + i;
      stage.actions[key] = { kind: 'local', id: 'relic-detail', value: relic.id };
      const label = esc(relic.name);
      const button = `<button type="button" data-arc-action="${key}">${label}</button>`;
      const heading = `<h3 class="arc-stage-relic-name">${label}</h3>`;
      if (stage.html.includes(heading)) stage.html = stage.html.replace(heading, () => button);
      else stage.html += `<article data-arc-relic="${esc(relic.id)}">${button} · ${esc(arcStageText('relicRules', locale))}${esc(relic.rules)}</article>`;
    }
  }
  if (!stage.decision && notice) {
    stage.actions.dismiss = { kind: 'local', id: 'cancel' };
    stage.html += `<button type="button" class="arc-control arc-secondary" data-arc-action="dismiss">${esc(arcText('cancel', locale))}</button>`;
  }
  for (const [key, action] of Object.entries(stage.actions)) {
    if (action.kind === 'choice' && !view.choices.some(c => c.key === action.key && c.enabled)) delete stage.actions[key];
  }
  return stage;
}

// W3 retains this callback from the armed screen until the matching commit.
// A restored combat screen has no callback and cannot replay an opening.
function openingHook({ campaignId, revision }, leg, deployment, locale) {
  let used = false;
  return ({ state, receipts, signal, replay = false }) => {
    if (used || signal?.aborted || replay || state?.campaignId !== campaignId ||
        state.revision !== revision + 1 || state.meta.deployment !== null) return null;
    const next = state.actor.activeLeg, fight = next?.scene;
    if (next?.legId !== leg.legId || next.depthId !== leg.depthId || next.routeKey !== leg.routeKey ||
        fight.kind !== 'fight' || fight.combat.phase !== COMBAT_PHASES.PLAYER ||
        fight.combat.turn !== 1 || fight.inputs.length) return null;
    const trigger = detectDeploymentTrigger({ deployment, receipts, fight, locale });
    if (!trigger) return null;
    used = true;
    return deepFreeze({ ...trigger, html: renderDeploymentTrigger(trigger) });
  };
}

function deploymentFlow(flow, bindings, view, tower, meta, locale, receipts) {
  if (view.pending?.kind === 'deploy') flow.deploymentChoice = null;
  const leg = tower.activeLeg;
  if (view.depth !== 'tower:22' || leg?.depthId !== view.depth || leg.routeKind !== 'chronicle' ||
      leg.peaceful || leg.transit || !['kiln:year10', 'kiln:rebel1'].includes(leg.routeId)) return;
  const rows = tower.chronicleLedger.routes[leg.routeKey].rows;
  const audit = view.pending?.kind === 'deploy' ? rows.at(-1) : rows.find(row => row.r === 6);
  if (!audit?.done || audit.r !== 6 || audit.gameId !== DEPLOY_GAME || audit.receipt?.[0] !== 'minigame') return;
  const entry = audit.receipt[1];
  if (entry?.gameId !== DEPLOY_GAME || !['gold-vein', 'minor-ore'].includes(entry.outcome) ||
      entry.r !== audit.r || entry.col !== audit.col) return;
  const node = towerMap(tower)[5][audit.col];
  if (!node || (entry.sourceNodeId != null && entry.sourceNodeId !== node.id)) return;
  const key = [leg.routeKey, node.id, DEPLOY_GAME].join('/');
  if (view.pending?.key === key && meta.pending?.kind === 'deploy' && meta.pending.key === key &&
      meta.notice === 'deploy' && view.notice === 'deploy') {
    flow.deploymentChoice = projectDeploymentChoice({ locale, leg, audit, pending: view.pending,
      deployment: meta.deployment, spent: meta.spent, notice: meta.notice });
  }
  const armed = Object.hasOwn(meta, 'deployment') ? meta.deployment :
    receipts.find(r => r.source === 'story' && r.kind === 'deploy')?.data;
  if (armed?.key === key && meta.spent.includes(key)) {
    const deployment = { key, pick: armed.pick };
    flow.deploymentBadge = deployment;
    bindings.takeDeploymentTrigger = openingHook(view, leg, deployment, locale);
  }
}

export function presentArc({ api, state, local = {}, locale = 'zh', persona, page = 0, narrative = '', subhand, story,
  memories = [], receipts = [], routeMotion = null, publicView, towerView }) {
  locale = localeOf(locale);
  if (state === null) return panelScreen('start', null, local, locale, persona, null, null, { memories });
  const view = publicView ?? api.arcPublic(state), tower = towerView ?? api.arcTower(state);
  const leg = tower.activeLeg;
  const path = publicRoute(leg, tower, view, locale);
  const route = path && { ...routeStrip(path), ...(routeMotion && { motion: routeMotion }) };
  const refitId = state.meta?.flags?.refitId;
  const options = { subhand, dismissed: local.dismissed, arcView: view, routeStrip: route };
  const vm = towerModel(tower, locale, { ...options, storyInspector: true });
  const bindings = {
    legId: leg?.legId,
    routeText: path ? routeSummary(path) : '',
    inspectHand(id) {
      if (vm.phase !== 'combat' || view.pending || local.dialog) return;
      const card = vm.cards.find(c => c.id === id);
      if (!card) return;
      const face = storyFace(card, card);
      return { public: true, kind: 'card', key: id, name: face.name, cost: face.cost, forge: face.forgeRank,
        loaned: leg.ownedLoans?.cardIds.includes(id), detail: face.rules, reason: card.playable ? '' : card.disabledReason };
    },
    story: { key: `${view.campaignId}/${view.revision}/${leg?.legId ?? ''}`,
      renderFace: (stack, { locale, surface }) => cardVisual(storyFace(stack), { locale, surface, rivet: stack.rivet }) },
  };
  // Outside combat there is no opening hook. Supply the installed identity
  // only to the drawer's grouping pass, lazily, once per mounted screen.
  if (refitId && leg && !leg.scene.combat && !view.pending) {
    let zones;
    bindings.inspectorZones = () => zones ??= towerModel(tower, locale, {
      ...options, storyInspector: { ...bindings.story, refitId },
    }).inspectorZones;
  }
  const review = view.recall && view.scene !== 'clear' && ['journey', 'recall'].includes(local.dialog);
  const name = local.dialog === 'pause' || review ? local.dialog : view.pending?.kind;
  if (['pause', 'journey', 'recall', 'letter', 'refit', 'legacy'].includes(name)) {
    const flow = { route: path ? routeSummary(path) : transition(view, locale) };
    if (name === 'letter') {
      flow.memories = memories;
      const letter = view.pending.letter ?? view.letter;
      flow.memory = memories.findLast(m => m?.letter && m.letter.act === view.pending.act && sameData(m.letter, letter)) ?? null;
      flow.print = vm.print;
    }
    if (name === 'legacy' || name === 'refit') {
      const cards = name === 'legacy' ? [...view.legacy.cards, ...view.legacy.slots] :
        leg.deck.filter(c => view.pending.ids.includes(c.id));
      flow.faces = Object.fromEntries(cards.map(c => [c.id, storyFace(c, vm.print)]));
      if (name === 'legacy') {
        const { campaignId, revision, pending } = view;
        const stamp = { campaignId, revision, from: pending.from, to: pending.to };
        const draft = sameData(local.legacyDraft?.stamp, stamp) ? local.legacyDraft :
          { stamp, chosenIds: [], replacements: [], page: 0 };
        const quote = pairs => api.quoteArc?.(state, { type: 'ARC', op: 'legacy', pairs });
        const rivets = refitId ? { [refitId]: 'ready' } : {};
        flow.legacy = legacyModel({ legacy: { ...view.legacy, pending, stamp }, core: tower.base.core, rivets, draft, quote, locale });
        for (const group of [...flow.legacy.groups, ...flow.legacy.slots]) flow.faces[group.key] = flow.faces[group.face.id];
        bindings.legacyDraft = deepFreeze(draft);
        bindings.editLegacy = action => legacyIntent(draft, action, flow.legacy);
      }
    }
    return panelScreen(name, view, local, locale, persona, vm, leg, flow, bindings);
  }
  const combat = vm.phase === 'combat';
  const native = !view.pending && (combat || vm.phase === 'minigame');
  const flow = { route };
  if (!native) {
    stageFlow(flow, view, vm, local, api, state);
    if (state.meta && (view.pending?.kind === 'deploy' || state.meta.deployment || receipts.length))
      deploymentFlow(flow, bindings, view, tower, state.meta, locale, receipts);
  }
  if (flow.rest) bindings.verifyRest = (choice, result) => flow.rest.direct &&
    pureRest(view, choice, flow.rest.before, vm.view.maxHP, result) && result.params.heal === flow.rest.heal;
  const stage = native ? { html: '', actions: {} } : stageScreen(view, local, vm, api.storyCopy, flow);
  let guard;
  if (native && combat && view.contract?.accepted) {
    const { stamps, required } = view.contract;
    guard = view.choices.find(c => c.intent?.op === 'guard' || c.key.split('/').includes('guard'));
    narrative = guard ? arcStageText('escortLine', locale, stamps.length, required, guard.cost.energy)
      : arcStageText('escortSpent', locale, stamps.length, required);
  }
  const toolbar = controls(stage.actions, view, locale, guard, narrative);
  const body = native ? toolbar : nav(toolbar, stage.decision) + stage.html;
  const arcArt = { depth: view.depth, enemy: arcEnemy, backdrop: arcBackdrop };
  if (!tower.activeLeg || (!native && (combat || vm.phase === 'minigame'))) {
    const section = `<section data-arc="interlude" style="padding:0;grid-row:1/-1;min-height:0">${body}</section>`;
    const html = stage.decision ? section : scroll(section);
    return publish({ html, vm: { ...vm, phase: 'panel', band: 'arc-panel', cards: [] }, actions: stage.actions, flow, ...bindings });
  }
  const html = towerMarkup(tower, { ...vm, persona }, { page, narrative, arcStage: body, arcArt, story });
  return publish({ html, vm, actions: stage.actions, flow, ...bindings });
}
