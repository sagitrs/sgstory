import { createTower, dispatchTower, resolveTowerVerb } from './tower-run.js';
import { check, deepFreeze, integer, shape } from './types.js';
import { MAX_WORLD_REVISION, validCampaignId } from './world-expedition.js';
import { vaultJobLock } from './job-policy.js';
import { TOWER_MODE, TOWER_RULES, TOWER_SCHEMA } from '../worlds/tower-catalog.js';
import { getTravelerJob, TRAVELER_JOBS, TRAVELER_JOB_CATALOG, TRAVELER_MAX_HP_BONUS } from '../worlds/traveler-jobs.js';

export const TRAVELER_SCHEMA = 'worlds/8';
export const TRAVELER_MODE = 'traveler';
export const TRAVELER_RULES = TRAVELER_JOB_CATALOG;
const path = 'traveler run';
const need = (ok, reason) => check(ok, path, reason);
const deny = reasonKey => ({ allowed: false, reasonKey, command: null });
const stamped = (state, fields) => ({ ...fields, campaignId: state.campaignId, revision: state.revision });
const emptyHead = (pageCount = 0, headDigest = null) => ({ pageCount, headPageIndex: pageCount ? pageCount - 1 : null,
  headDigest, pendingEntries: [] });
const isTraveler = state => state?.schema === TRAVELER_SCHEMA && state.rules === TRAVELER_RULES &&
  state.mode === TRAVELER_MODE && state.protagonistId === 'traveler';

function allocateCore(job, nextId) {
  integer(nextId + job.starterDeck.length, path, 1);
  const core = job.starterDeck.map(cardId => ({ id: `card-${nextId++}`, cardId, upgraded: false }));
  return { core, nextId };
}

function fromTower(tower, origin) {
  const { heroId, ledgerHead: legacyHead, ...camp } = tower;
  const job = getTravelerJob(heroId);
  need(job && tower.mode === TOWER_MODE && tower.activeLeg === null && tower.openCommission === null, 'not a safe camp');
  const maxHPBonus = camp.base.maxHP - job.maxHp;
  integer(maxHPBonus, path, 0, TRAVELER_MAX_HP_BONUS);
  return deepFreeze({ ...camp, schema: TRAVELER_SCHEMA, rules: TRAVELER_RULES, mode: TRAVELER_MODE,
    jobCatalog: TRAVELER_JOB_CATALOG, origin, protagonistId: 'traveler', initialJobId: heroId, equippedJobId: heroId,
    unlockedJobIds: TRAVELER_JOBS.filter(def => def.initiallyUnlocked || def.id === heroId).map(def => def.id),
    maxHPBonus, coreByJob: { [heroId]: camp.base.core },
    // Old receipts keep their original interpreter and job. The new journal
    // begins after the inherited page prefix, with its own pending tail.
    legacyLedgerHead: origin.kind === 'carry' ? legacyHead : null,
    ledgerHead: emptyHead(legacyHead.pageCount, legacyHead.headDigest) });
}

export function createTraveler({ seed = 0, initialJobId = 'warrior', campaignId = 'campaign' } = {}) {
  const job = getTravelerJob(initialJobId);
  need(job, 'unknown starting job');
  const tower = createTower({ seed, heroId: job.id, campaignId });
  return fromTower({ ...tower, base: { ...tower.base, hp: job.maxHp, maxHP: job.maxHp, ...allocateCore(job, 1) } }, { kind: 'fresh' });
}

// Only the codec calls this with an interpreted, verified legacy boundary.
export const inheritTraveler = (tower, rootDigest, chunkCount) => fromTower(tower, { kind: 'carry', rootDigest, chunkCount });

export function previewJobSwitch(state, targetJobId, { registered = true, atCamp = true, recovery = false } = {}) {
  if (recovery || state?.recovery) return deny('recovery');
  if (!registered || !isTraveler(state) || !validCampaignId(state.campaignId)) return deny('notRegistered');
  if (!atCamp || state.activeLeg !== null) return deny('notAtCamp');
  if (state.openCommission !== null) return deny('openCommission');
  const job = getTravelerJob(targetJobId);
  if (!job || !state.unlockedJobIds.includes(job.id)) return deny('lockedJob');
  const newMax = job.maxHp + state.maxHPBonus;
  const oldHP = state.base.hp;
  const comparison = { fromJobId: state.equippedJobId, toJobId: job.id, oldHP, oldMax: state.base.maxHP,
    newHP: Math.min(oldHP, newMax), newMax, excessHP: Math.max(0, oldHP - newMax),
    coreCount: state.coreByJob[job.id]?.length ?? job.starterDeck.length,
    lockedVaultIds: state.base.vaultCards.filter(card => vaultJobLock(job, card)).map(card => card.id) };
  if (job.id === state.equippedJobId) return { ...deny('alreadyEquipped'), ...comparison };
  return { allowed: true, requiresConfirm: true, ...comparison, command: stamped(state, { type: 'SWITCH_JOB', jobId: job.id }) };
}

export function travelerVault(state) {
  return state.base.vaultCards.map(card => ({ ...card, jobLock: vaultJobLock(state.equippedJobId, card) }));
}

// The pinned Tower reducer supplies Story mechanics and receipts. It sees the
// locked leg job, not a mutable global registry or the historical starting job.
export function travelerTowerView(state) {
  need(isTraveler(state) && (!state.activeLeg || state.activeLeg.jobId === state.equippedJobId), 'invalid leg job');
  return { ...state, schema: TOWER_SCHEMA, rules: TOWER_RULES, mode: TOWER_MODE,
    heroId: state.equippedJobId, ledgerHead: emptyHead() };
}

export function resolveTravelerVerb(state, verbId, entityId, selection, options) {
  return verbId === 'switch-job' ? previewJobSwitch(state, entityId, options) :
    resolveTowerVerb(travelerTowerView(state), verbId, entityId, selection, options);
}

export function dispatchTraveler(state, command, record, options) {
  need(isTraveler(state) && !state.recovery, 'wrong schema or recovery');
  need(command?.campaignId === state.campaignId && command.revision === state.revision, 'stale revision');
  need(state.revision < MAX_WORLD_REVISION, 'revision exhausted');
  let changes, receipts, accepted;
  if (command.type === 'SWITCH_JOB') {
    shape(command, ['type', 'campaignId', 'revision', 'jobId', 'confirmed'], [], path);
    need(command.confirmed === true, 'confirmation required');
    const preview = previewJobSwitch(state, command.jobId, options);
    need(preview.allowed, preview.reasonKey);
    const job = getTravelerJob(command.jobId);
    const saved = state.coreByJob[job.id];
    const { core, nextId } = saved === undefined ? allocateCore(job, state.base.nextId) : { core: saved, nextId: state.base.nextId };
    changes = { equippedJobId: job.id, coreByJob: saved === undefined ? { ...state.coreByJob, [job.id]: core } : state.coreByJob,
      base: { ...state.base, core, nextId, maxHP: preview.newMax, hp: preview.newHP }, revision: state.revision + 1 };
    // Clamping isn't damage, Recall, treatment, or a combat record.
    receipts = [];
    accepted = { ...command };
  } else {
    const { schema, rules, mode, heroId, ledgerHead, ...next } = dispatchTower(travelerTowerView(state), command, record, options);
    const maxHPBonus = next.base.maxHP - getTravelerJob(state.equippedJobId).maxHp;
    integer(maxHPBonus, path, 0, TRAVELER_MAX_HP_BONUS);
    changes = { ...next, maxHPBonus, coreByJob: { ...state.coreByJob, [state.equippedJobId]: next.base.core } };
    receipts = ledgerHead.pendingEntries.slice(0, -1);
    accepted = ledgerHead.pendingEntries.at(-1).command;
  }
  const action = { revision: changes.revision, jobId: state.equippedJobId, command: accepted, receipts };
  return deepFreeze({ ...state, ...changes, ledgerHead: { ...state.ledgerHead,
    pendingEntries: [...state.ledgerHead.pendingEntries, action] } });
}
