import { allOwnedRelicIds, applyFreeFirstAid, reconcileReturnedLoans } from './hamlet-base.js';
import { check, COMBAT_PHASES, deepFreeze, shape } from './types.js';
import { MAX_WORLD_REVISION } from './world-expedition.js';
import { FIRST_KILN_PAY, MAX_ERA_INPUTS } from '../worlds/era-rules.js';
import { EMERGENCY_PENALTY_PP, HAMLET_MODE, HAMLET_RULES, HAMLET_SCHEMA, retreatSpoilCap, safeRetentionRate } from '../worlds/hamlet-rules.js';

const path = 'hamlet return';
const need = (ok, reason) => check(ok, path, reason);
const isClear = reason => reason === 'duel-win' || reason === 'deliver';
const keepsAll = reason => isClear(reason) || reason === 'peaceful-return';

export function returnReason(state) {
  const leg = state.activeLeg;
  need(leg, 'no active leg');
  const { scene } = leg;
  if (scene.kind === 'fight') {
    if (scene.combat.phase === COMBAT_PHASES.DEFEAT ||
        (scene.combat.phase === COMBAT_PHASES.PLAYER && scene.inputs.length >= MAX_ERA_INPUTS)) return 'defeat';
    return 'emergency-recall';
  }
  if (scene.kind === 'clear') return scene.outcome;
  return leg.peaceful ? 'peaceful-return' : 'safe-recall';
}

function draftSpoil(leg, cardId) {
  if (cardId === null) return null;
  const { scene } = leg;
  need(['reward', 'clear'].includes(scene.kind) && scene.draft.includes(cardId), 'invalid draft pick');
  return { id: `${leg.legId}:draft:${scene.nodeId}`, kind: 'card', sourceNodeId: scene.nodeId,
    sourceKind: 'draft', card: { id: scene.draftInstanceId, cardId, upgraded: false } };
}

// The draft candidate has the same identity in every preview. Previewing it
// neither claims an ID nor affects the original reward scene.
export function quoteReturn(state, reason = returnReason(state), { finalDraftCardId = null } = {}) {
  const { activeLeg: leg, base } = state;
  need(returnReason(state) === reason, 'return reason does not match scene');
  const { legId, scene, principalLeft, earnedLeft, scheduledWinsThisLeg: d } = leg;
  const emergency = reason === 'emergency-recall';
  const all = keepsAll(reason);
  const draft = draftSpoil(leg, finalDraftCardId);
  const eligibleSpoils = [...leg.newCargo, ...leg.upgradeDeltas, ...(draft ? [draft] : [])];
  const rate = all ? 100 : reason === 'defeat' ? 0 :
    Math.max(0, safeRetentionRate(d, base.tracks.seal) - (emergency ? EMERGENCY_PENALTY_PP : 0));
  const firstKilnPay = isClear(reason) && leg.routeKind === 'chronicle' && leg.world === 'kiln' &&
    scene.firstKilnClear && !state.firstPay ? FIRST_KILN_PAY : 0;
  const hpBeforeAid = isClear(reason) ? base.maxHP : reason === 'defeat' ? 0 :
    emergency ? Math.min(scene.entryHP, scene.combat.player.hp) : leg.hp;
  const { hpAfterAid } = applyFreeFirstAid(base, hpBeforeAid);
  return deepFreeze({ legId, reason, d, rate, principalReturned: principalLeft,
    earnedReturned: Math.floor(earnedLeft * rate / 100) + firstKilnPay, firstKilnPay,
    keepCap: all ? eligibleSpoils.length : reason === 'defeat' ? 0 : retreatSpoilCap(d, base.tracks.packs, emergency),
    eligibleSpoils: structuredClone(eligibleSpoils), autoVaultedStoryRares: [...leg.autoVaultedStoryRares],
    hpBeforeAid, hpAfterAid, draft: [...(scene.draft ?? [])], commissionRelics: [...(scene.commissionRelics ?? [])] });
}

// Route progress (including a boss victory) is sealed when it happens. This
// transaction only finalizes the draft, releases the loans and settles cash.
export function commitReturn(state, claim) {
  need(state.schema === HAMLET_SCHEMA && state.rules === HAMLET_RULES && state.mode === HAMLET_MODE, 'wrong schema or rules');
  shape(claim, ['legId', 'revision', 'reason'], ['keptIds', 'finalDraftCardId', 'commissionRelicId'], path);
  const { legId, revision, reason, keptIds = [], finalDraftCardId = null, commissionRelicId = null } = claim;
  const { activeLeg: leg, base, ledgerHead } = state;
  need(leg && leg.legId === legId && state.revision === revision, 'stale leg or revision');
  need(revision < MAX_WORLD_REVISION, 'revision exhausted');
  const quote = quoteReturn(state, reason, { finalDraftCardId });
  const { eligibleSpoils, keepCap, hpAfterAid, principalReturned, earnedReturned, autoVaultedStoryRares } = quote;
  need(Array.isArray(keptIds) && Reflect.ownKeys(keptIds).length === keptIds.length + 1 &&
    new Set(keptIds).size === keptIds.length && keptIds.length <= keepCap,
    'invalid spoil selection');
  const eligibleIds = new Set(eligibleSpoils.map(spoil => spoil.id));
  need([...keptIds].every(id => eligibleIds.has(id)), 'unknown spoil');
  const kept = eligibleSpoils.filter(spoil => keepsAll(reason) || keptIds.includes(spoil.id));
  const lostIds = eligibleSpoils.filter(spoil => !kept.includes(spoil)).map(spoil => spoil.id);
  const commissionClear = leg.routeKind === 'commission' && isClear(reason);
  const entries = [];
  const draft = draftSpoil(leg, finalDraftCardId);
  if (draft) entries.push({ kind: 'loot', spoil: draft });
  if (commissionRelicId !== null) {
    need(commissionClear && quote.commissionRelics.includes(commissionRelicId) &&
      !allOwnedRelicIds(base, leg).includes(commissionRelicId), 'invalid commission relic');
    const spoil = { id: `${legId}:clear-relic`, kind: 'relic', relicId: commissionRelicId,
      sourceNodeId: leg.scene.nodeId, sourceKind: 'commission-clear' };
    kept.push(spoil);
    entries.push({ kind: 'loot', spoil });
  }
  if (commissionClear) entries.push({ kind: 'commission-clear', commissionNo: state.openCommission.commissionNo,
    packId: leg.packId, outcome: reason });
  const nextBase = reconcileReturnedLoans(base, { ownedLoans: leg.ownedLoans, consumedLoans: leg.consumedLoans,
    keptSpoils: kept.filter(spoil => spoil.kind !== 'upgradeDelta'),
    keptUpgradeDeltas: kept.filter(spoil => spoil.kind === 'upgradeDelta'),
    autoVaultedStoryRares, principalReturned, earnedReturned, hpAfterAid });
  const lastReturn = { legId, reason, d: quote.d, rate: quote.rate, principalReturned, earnedReturned,
    keptIds: kept.map(spoil => spoil.id), lostIds, consumedIds: leg.consumedLoans.map(item => item.id),
    hpBeforeAid: quote.hpBeforeAid, hpAfterAid, firstKilnPay: quote.firstKilnPay };
  entries.push({ kind: 'return', ...lastReturn, principalSpent: leg.lockedLoadout.principal - principalReturned,
    earnedLost: leg.earnedLeft - (earnedReturned - quote.firstKilnPay), treasuryAfter: nextBase.treasury });
  const { scene } = leg;
  const pending = scene.kind === 'reward' || (scene.kind === 'clear' && scene.draft.length > 0);
  let { chronicleLedger, openCommission } = state;
  if (pending && !commissionClear) {
    const echo = leg.routeKind === 'commission';
    const route = echo ? openCommission : chronicleLedger.routes[leg.routeKey];
    const row = { ...route.rows.at(-1), done: true, draft: finalDraftCardId };
    const settled = { ...route, rows: [...route.rows.slice(0, -1), row] };
    if (echo) openCommission = settled;
    else chronicleLedger = { ...chronicleLedger, routes: { ...chronicleLedger.routes, [leg.routeKey]: settled } };
  }
  return deepFreeze({ ...state, revision: revision + 1, base: nextBase, activeLeg: null, lastReturn, chronicleLedger,
    firstPay: state.firstPay || quote.firstKilnPay > 0, openCommission: commissionClear ? null : openCommission,
    nextCommissionNo: state.nextCommissionNo + Number(commissionClear),
    ledgerHead: { ...ledgerHead, pendingEntries: [...ledgerHead.pendingEntries,
      ...entries.map(entry => ({ ...entry, revision: revision + 1, legId }))] } });
}
