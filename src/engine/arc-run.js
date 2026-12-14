import { createTraveler, dispatchTraveler, previewJobSwitch, travelerTowerView } from './traveler-run.js';
import { applyArcEffect, currentTowerNode, resolveTowerVerb, towerReachable, withArcPorts, withoutArcPorts } from './tower-run.js';
import { G2c, isCupGameId, resolveCupVersion } from './cup-version.js';
import { isDigCellAction } from './dwarven-vein-dig.js';
import { inspectTowerPlay } from './tower-combat.js';
import { custodyAfter, custodyBefore, custodyPending, custodyPorts, joinHeld, splitHeld } from './arc-custody.js';
import { escortAfter, escortBefore, escortPending, escortPorts } from './arc-escort.js';
import { storyAfter, storyBefore, storyPending, storyPorts } from './arc-story.js';
import { deepFreeze, integer, shape } from './types.js';
import { validCampaignId, validWorldSeed, MAX_WORLD_REVISION } from './world-expedition.js';
import { TOWER_DEPTHS } from '../worlds/tower-catalog.js';
import { getTravelerJob } from '../worlds/traveler-jobs.js';
export { arcPublic, storyCopy } from './arc-read.js';

const need = (ok, reason = 'wrongScene') => { if (!ok) throw Error(reason); };
const v2 = { schema: 'worlds/10', rules: 'arc/2' };
const kilnDepth = id => ['tower:21', 'tower:22', 'tower:23'].includes(id);
const jobs = ['warrior', 'rogue'];
const owners = [
  [custodyBefore, custodyAfter, ['act', 'job', 'nextDepth', 'held', 'pairs', 'kitId']],
  [escortBefore, escortAfter, ['contracts']],
  [storyBefore, storyAfter, ['flags', 'deployment', 'spent', 'plays', 'letters', 'gains', 'notice', 'toleranceXP']],
];
const stamp = (s, intent) => ({ ...intent, campaignId: s.campaignId, revision: s.revision });
const main = leg => leg?.routeKind === 'chronicle' && !leg.peaceful && !leg.transit && /^tower:2[1-9]$/.test(leg.depthId);

// The journal accepts only plain data. Check before destructuring or cloning so
// that accessors, hidden fields and sparse arrays cannot change a replay.
function plain(value, depth = 0) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string' || Number.isSafeInteger(value)) return;
  need(depth < 8 && typeof value === 'object', 'invalidSelection');
  const list = Array.isArray(value);
  need(Object.getPrototypeOf(value) === (list ? Array.prototype : Object.prototype));
  const keys = Object.keys(value);
  need(Reflect.ownKeys(value).length === keys.length + Number(list) && (!list || keys.length === value.length));
  for (const key of keys) {
    need(key !== '__proto__' && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
    plain(value[key], depth + 1);
  }
}

function validate(s) {
  const { actor, meta, revision } = s;
  const leg = actor.activeLeg;
  if (s.rules === v2.rules) {
    need(s.schema === v2.schema);
    integer(meta.toleranceXP, 'toleranceXP', 0, 100);
    need(main(leg) && kilnDepth(leg.depthId) ? isCupGameId(meta.cupGameId) : meta.cupGameId === null, 'cupVersionConflict');
  } else need(s.schema === 'worlds/9' && s.rules === 'arc/1' &&
    !Object.hasOwn(meta, 'cupGameId') && !Object.hasOwn(meta, 'toleranceXP'));
  need(s.mode === 'arc' && validCampaignId(s.campaignId) &&
    actor.campaignId === s.campaignId && actor.revision === revision && actor.seed === s.seed &&
    actor.initialJobId === s.initialJobId && jobs.includes(actor.equippedJobId) && !actor.ledgerHead.pendingEntries.length);
  integer(revision, 'revision', 0, MAX_WORLD_REVISION - 1);
  need(validWorldSeed(s.seed) && actor.schema === 'worlds/8' && actor.mode === 'traveler');
  const last = actor.milestones.at(-1);
  const count = actor.milestones.length - Number(main(leg) && leg.scene.kind === 'clear');
  need(meta.nextDepth === (count === 9 ? null : 'tower:' + (21 + count)));
  if (meta.act === null) need(meta.job === null && !main(leg) && !meta.held.length && !meta.pairs.length);
  else need(meta.job === actor.equippedJobId && meta.act === TOWER_DEPTHS[meta.nextDepth]?.act &&
    (!leg || main(leg) && leg.depthId === meta.nextDepth));
  const p = meta.pending;
  need(p === null || ['contract', 'deploy', 'refit', 'letter', 'legacy'].includes(p.kind), 'pendingChoice');
  if (p?.kind === 'legacy') need(!leg && meta.act && p.from === last?.depthId && p.to === meta.nextDepth &&
    actor.lastReturn?.reason === last.outcome && new Set(p.ids).size === p.ids.length &&
    new Set(p.slots).size === p.slots.length);
  else {
    const tower = travelerTowerView(actor);
    const expected = storyPending(s, tower) ?? escortPending(s, tower);
    need(expected?.kind === p?.kind && expected?.row === p?.row && expected?.act === p?.act && expected?.key === p?.key &&
      (p?.kind !== 'refit' || expected.ids.length === p.ids.length && expected.ids.every((id, i) => p.ids[i] === id)),
      'pendingChoice');
  }
}

function bind(s, actor, display = false) {
  const ports = { ...custodyPorts(s), ...escortPorts(s), ...storyPorts(s) };
  // Only F21's event faces change. Avoid cloning a whole deal for each
  // combat input when no event face can be consulted.
  const leg = actor.activeLeg;
  if (leg?.depthId !== 'tower:21' || !display && leg.scene.kind !== 'event' &&
      !(leg.scene.kind === 'fight' && leg.scene.origin.targetId)) delete ports.floor;
  return withArcPorts(actor, Object.freeze(ports));
}

export function arcTower(s) {
  return deepFreeze(travelerTowerView(bind(s, s.actor, true)));
}

export function cupDeparture(s, intent) {
  return intent.type === 'VERB' && intent.verbId === 'embark' && s.actor.activeLeg === null &&
    kilnDepth(intent.entityId) && intent.entityId === s.meta.nextDepth &&
    (intent.selection?.routeKind ?? 'chronicle') === 'chronicle';
}

function prepare(s, input) {
  const intent = { ...input };
  const { type, op, verbId, entityId, selection } = intent;
  const selectsCup = Object.hasOwn(intent, 'cupGameId');
  const departure = cupDeparture(s, intent);
  if (selectsCup || departure && s.rules === v2.rules) {
    need(departure && selectsCup && Object.hasOwn(intent, 'selection') && isCupGameId(intent.cupGameId),
      'cupVersionConflict');
  }
  const p = s.meta.pending;
  const recall = type === 'RETURN' || type === 'VERB' && ['recall', 'return'].includes(verbId);
  if (p) need(type === 'ARC' && op === p.kind || recall && ['contract', 'deploy'].includes(p.kind), 'pendingChoice');
  const actor = bind(s, joinHeld(s));
  const tower = travelerTowerView(actor);
  const leg = actor.activeLeg;
  let confirm = false, params = {}, readOnly = false;
  if (type === 'ARC') {
    need(['guard', 'smith', 'work', 'contract', 'refit', 'deploy', 'letter', 'legacy'].includes(op));
    confirm = ['legacy', 'smith', 'work'].includes(op);
    if (confirm) {
      need(!Object.hasOwn(intent, 'confirmed') || intent.confirmed === true);
      intent.confirmed = true;
    }
  } else if (type === 'VERB') {
    shape(intent, ['type', 'verbId', 'entityId'], ['selection', 'confirmed', 'cupGameId'], 'verb');
    need(typeof verbId === 'string' && (entityId === null || typeof entityId === 'string'));
    if (verbId.startsWith('mg-')) need(!Object.hasOwn(intent, 'confirmed') &&
      (selection === undefined || isDigCellAction(verbId)), 'invalidSelection');
  } else if (type === 'RETURN') {
    shape(intent, ['type', 'legId', 'reason'], ['confirmed', 'keptIds', 'commissionRelicId', 'finalDraftCardId'], 'return');
    confirm = true;
  } else if (type === 'SWITCH_JOB') {
    shape(intent, ['type', 'jobId'], ['confirmed'], 'switch');
    confirm = true;
  } else {
    need(leg?.scene.kind === 'fight');
    if (type === 'PLAY_CARD') {
      shape(intent, ['type', 'cardInstanceId'], ['targetId'], 'play');
      const plan = inspectTowerPlay(leg.scene, intent.cardInstanceId, intent.targetId, leg.combatItems);
      need(!plan.reason, plan.reason);
      params = { cost: plan.cost, hpCostBreakdown: plan.hpCostBreakdown };
    } else {
      need(type === 'END_TURN');
      shape(intent, ['type'], [], 'turn');
    }
  }
  need(!Object.hasOwn(intent, 'confirmed') || intent.confirmed === true, 'confirmationRequired');
  const before = { state: s, intent, tower, routeKey: leg?.routeKey ?? null, node: currentTowerNode(withoutArcPorts(tower)) };
  const deltas = owners.map(([fn]) => fn(before));
  if (type === 'VERB' || type === 'SWITCH_JOB') {
    const q = type === 'VERB' ? resolveTowerVerb(tower, verbId, entityId, selection) : previewJobSwitch(actor, intent.jobId);
    if (!q.allowed && q.offers) throw Object.assign(Error(q.reasonKey), { offers: q.offers.map(card => card.id) });
    need(q.allowed, q.reasonKey);
    // F22 and F23 record the selection but have no cup source or port.
    if (selectsCup && entityId === 'tower:21') {
      resolveCupVersion({ host: 'story', rules: { ...v2, cupGameId: intent.cupGameId },
        opening: null, sourceId: q.params.routeId });
    }
    confirm = !!q.requiresConfirm;
    readOnly = !!q.readOnly;
    if (type === 'SWITCH_JOB') {
      const { command, allowed, requiresConfirm, ...comparison } = q;
      params = comparison;
    } else params = readOnly ? { lore: q.lore, hostility: q.hostility, hostilityLore: q.hostilityLore } : q.params;
  }
  if (type === 'ARC') params = deltas.flatMap(d => d.effects)[0] ?? {};
  const command = readOnly ? null : stamp(s, confirm ? { ...intent, confirmed: true } : intent);
  return { actor, before, deltas, quote: { allowed: true, reasonKey: null, requiresConfirm: confirm, readOnly, command, params } };
}

export function quoteArc(s, intent) {
  try {
    validate(s);
    plain(intent);
    const { actor, quote } = prepare(s, intent);
    if (intent.type === 'RETURN') quote.params = { ...dispatchTraveler(actor, structuredClone(quote.command)).lastReturn };
    return deepFreeze({ ...quote, command: quote.command && structuredClone(quote.command) });
  } catch (e) {
    return deepFreeze({ allowed: false, reasonKey: e.message.split(': ').at(-1), requiresConfirm: false,
      readOnly: false, command: null, params: e.offers ? { offers: e.offers } : {} });
  }
}

function reconcile(previous, actor, entries) {
  const wallet = leg => leg ? leg.principalLeft + leg.earnedLeft : 0;
  let gold = wallet(previous.activeLeg), treasury = previous.base.treasury;
  for (const e of entries) {
    need(e.revision === previous.revision + 1 && typeof e.kind === 'string' && e.kind !== 'action', 'invalid receipt');
    if (e.kind === 'loan') { treasury -= e.principal; gold += e.principal; }
    if (e.kind === 'gold') gold += e.amount;
    if (e.kind === 'first-pay') treasury += e.amount;
    if (e.kind === 'return') {
      const amount = e.principalReturned + e.earnedReturned - e.firstKilnPay;
      gold -= amount + e.earnedLost;
      treasury += amount;
    }
    if (!previous.activeLeg && e.kind !== 'loan') treasury += e.gold ?? -e.cost;
    if (e.treasuryAfter !== undefined) need(e.treasuryAfter === treasury, 'invalid treasury receipt');
  }
  need(gold >= 0 && gold === wallet(actor.activeLeg) && treasury >= 0 && treasury === actor.base.treasury, 'invalid balance');
  const originals = [...Object.values(actor.coreByJob).flat(), ...actor.base.vaultCards].map(c => c.id);
  need(new Set(originals).size === originals.length, 'duplicate original');
  const ids = actor.activeLeg?.deck.map(c => c.id) ?? [];
  need(new Set(ids).size === ids.length, 'duplicate card');
}

function substep(s, input, receipts, record) {
  const prepared = prepare(s, input);
  const { before, deltas, quote } = prepared;
  need(!quote.readOnly && (!quote.requiresConfirm || input.confirmed === true), 'confirmationRequired');
  let actor = prepared.actor, entries = [];
  const meta = { ...s.meta, pending: null };
  function merge(delta, i) {
    need(Object.keys(delta.patch).every(key => owners[i][2].includes(key)), 'invalid meta patch');
    Object.assign(meta, delta.patch);
    receipts.push(...delta.receipts);
  }
  deltas.forEach(merge);
  if (input.type === 'ARC') {
    for (const effect of deltas.flatMap(d => d.effects)) {
      const result = applyArcEffect(travelerTowerView(actor), effect, record);
      const { schema, rules, mode, heroId, ledgerHead, ...changes } = result.tower;
      need(heroId === actor.equippedJobId);
      actor = { ...actor, ...changes, maxHPBonus: changes.base.maxHP - getTravelerJob(heroId).maxHp,
        coreByJob: { ...actor.coreByJob, [heroId]: changes.base.core } };
      entries.push(...result.entries);
    }
  } else {
    // The outer journal owns the selection. Traveler still accepts worlds/8 commands only.
    const { cupGameId, ...command } = quote.command;
    actor = dispatchTraveler(actor, command, record);
    if (cupGameId !== undefined) {
      need(main(actor.activeLeg) && actor.activeLeg.depthId === command.entityId, 'cupVersionConflict');
      meta.cupGameId = cupGameId;
      if (s.rules === 'arc/1') meta.toleranceXP = 0;
    }
    if (!actor.activeLeg && s.rules === v2.rules) meta.cupGameId = null;
    entries = actor.ledgerHead.pendingEntries.at(-1).receipts;
  }
  actor = { ...withoutArcPorts(actor), revision: s.revision, ledgerHead: s.actor.ledgerHead };
  reconcile(s.actor, actor, entries);
  for (const data of entries) receipts.push({ source: 'tower', kind: data.kind, data });
  owners.forEach(([, after], i) => merge(after({ before, actor, entries }), i));
  const leg = s.actor.activeLeg;
  const close = entries.find(e => e.kind === 'return');
  let witness = null;
  if (main(leg) && !actor.activeLeg && ['duel-win', 'deliver'].includes(close?.reason)) {
    witness = { from: leg.depthId, to: meta.nextDepth, reason: close.reason, deckIds: leg.deck.map(c => c.id),
      finalId: entries.find(e => e.kind === 'loot' && e.spoil.sourceKind === 'draft')?.spoil.card.id ?? null };
  }
  const ledger = actor.chronicleLedger;
  const route = ledger.routes[leg?.routeKey];
  if (route?.clear === 'duel-win' && route.routeFreight) {
    actor.chronicleLedger = { ...ledger, routes: { ...ledger.routes, [leg.routeKey]: { ...route, routeFreight: null } } };
    if (actor.activeLeg) actor.activeLeg = { ...actor.activeLeg, routeFreight: null };
  }
  const split = splitHeld({ meta }, actor);
  Object.assign(meta, { held: split.held, pairs: split.pairs });
  const state = { ...s, actor: split.actor, meta };
  if (Object.hasOwn(input, 'cupGameId')) Object.assign(state, v2);
  const tower = travelerTowerView(split.actor);
  const story = storyPending(state, tower, witness);
  meta.pending = (witness && (story?.kind === 'letter' ? story : custodyPending(state, tower, witness))) ??
    (story?.kind !== 'letter' ? story : null) ?? escortPending(state, tower);
  return state;
}

function execute(s, intent, revision, record) {
  const receipts = [], events = [], seen = new Set();
  const capture = record && (event => events.push(event));
  let state = substep(s, intent, receipts, capture);
  while (!state.meta.pending && main(state.actor.activeLeg) && ['junction', 'map'].includes(state.actor.activeLeg.scene.kind)) {
    const doors = towerReachable(travelerTowerView(bind(state, state.actor)));
    if (doors.length !== 1) break;
    const entityId = doors[0].id;
    need(seen.size < 11 && !seen.has(entityId), 'door cycle');
    seen.add(entityId);
    state = substep(state, { type: 'VERB', verbId: 'select-node', entityId }, receipts, capture);
  }
  const result = deepFreeze({ state: { ...state, revision, actor: { ...state.actor, revision } }, receipts });
  for (const event of events) record(event);
  return result;
}

export function stepArc(s, cmd, record) {
  validate(s);
  plain(cmd);
  const { campaignId, revision, ...intent } = cmd;
  need(campaignId === s.campaignId && revision === s.revision, 'staleRevision');
  return execute(s, intent, revision + 1, record);
}

export function createArc(init, options = {}) {
  plain(options);
  shape(options, [], ['rules', 'startCup'], 'arc options');
  const { rules = 'arc/1' } = options;
  const modern = rules === v2.rules;
  need(modern || rules === 'arc/1' && !Object.hasOwn(options, 'startCup'), 'cupVersionConflict');
  plain(init);
  shape(init, ['campaignId', 'seed', 'initialJobId', 'start', 'loadout'], [], 'init');
  const { campaignId, seed, initialJobId, start, loadout } = init;
  need(validCampaignId(campaignId) && validWorldSeed(seed) && jobs.includes(initialJobId) && ['camp', 'quick'].includes(start));
  const lists = ['upgradedStarterIds', 'vaultCardIds', 'relicIds'];
  shape(loadout, [...lists, 'activeKeepsake', 'principal'], [], 'loadout');
  need(lists.every(key => Array.isArray(loadout[key])));
  const actor = createTraveler({ campaignId, seed, initialJobId });
  const meta = { act: null, job: null, nextDepth: 'tower:21', pending: null, contracts: {}, held: [], pairs: [], kitId: null,
    flags: { helpedBardin: false, refitDone: false, refitId: null }, deployment: null, spent: [], plays: {}, letters: [], gains: [], notice: null };
  const state = { schema: 'worlds/9', rules: 'arc/1', mode: 'arc', campaignId, seed, initialJobId, actor, meta, revision: 0 };
  const { startCup = start === 'quick' ? G2c : null } = options;
  if (modern) {
    need(start === 'camp' ? startCup === null : isCupGameId(startCup), 'cupVersionConflict');
    Object.assign(state, v2);
    Object.assign(meta, { cupGameId: null, toleranceXP: 0 });
  }
  if (start === 'camp') {
    need(loadout.principal === 0 && loadout.activeKeepsake === null && lists.every(key => !loadout[key].length));
    return deepFreeze(state);
  }
  return execute(state, { type: 'VERB', verbId: 'embark', entityId: 'tower:21', confirmed: true,
    ...(modern && { cupGameId: startCup }), selection: { routeKind: 'chronicle', loadout } }, 0).state;
}
