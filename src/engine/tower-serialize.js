import { decodeWorldsV6Snapshot, HAMLET_LEDGER_PAGE_LIMIT, HAMLET_SNAPSHOT_LIMIT, projectSafeBridge5, serializeHamlet,
  serializeWorldsV6Session, dispatchWorldsV6Session, sha256Hex, validateHamlet } from './hamlet-serialize.js';
import { createTower, dispatchTower, projectTowerBoundary } from './tower-run.js';
import { check, deepFreeze, integer, sameData, shape } from './types.js';
import { MAX_WORLD_REVISION, validCampaignId, validWorldSeed } from './world-expedition.js';
import { HAMLET_MODE, HAMLET_SCHEMA } from '../worlds/hamlet-rules.js';
import { getHeroClass } from '../worlds/heroes.js';
import { TOWER_LEDGER_SCHEMA, TOWER_MODE, TOWER_RULES, TOWER_SCHEMA } from '../worlds/tower-catalog.js';

export const TOWER_SNAPSHOT_LIMIT = HAMLET_SNAPSHOT_LIMIT;
export const TOWER_LEDGER_PAGE_LIMIT = HAMLET_LEDGER_PAGE_LIMIT;
export { TOWER_LEDGER_SCHEMA };
const path = 'tower snapshot';
const need = (ok, reason) => check(ok, path, reason);
const num = (value, min, max) => integer(value, path, min, max);
const fields = (value, ...keys) => shape(value, keys, [], path);
const plain = value => value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const digestOK = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const bytes = value => {
  let size = 0;
  for (const char of value) {
    const cp = char.codePointAt(0);
    size += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return size;
};
function bounded(text, limit) {
  need(typeof text === 'string' && text.length <= limit && bytes(text) <= limit, `expected text within ${limit} UTF-8 bytes`);
  return text;
}
function data(value, depth = 0) {
  need(depth < 64, 'excess nesting or a cycle');
  if (value === null || ['string', 'boolean'].includes(typeof value)) return;
  if (typeof value === 'number') { need(Number.isFinite(value), 'non-finite number'); return; }
  const seq = Array.isArray(value);
  need(seq ? Object.getPrototypeOf(value) === Array.prototype : plain(value), 'expected plain data');
  const keys = Reflect.ownKeys(value);
  need(!seq || keys.length === value.length + 1, 'sparse array or extra array key');
  for (const key of keys) {
    if (seq && key === 'length') continue;
    const desc = Object.getOwnPropertyDescriptor(value, key);
    need(desc.enumerable && Object.hasOwn(desc, 'value') && typeof key === 'string' &&
      !['__proto__', 'constructor', 'prototype'].includes(key) &&
      (!seq || (/^(0|[1-9]\d*)$/.test(key) && Number(key) < value.length)), 'invalid data key');
    data(desc.value, depth + 1);
  }
}
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : !plain(value) ? JSON.stringify(value) :
  `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
const header = (campaignId, pageIndex, prevDigest) => ({ schema: TOWER_LEDGER_SCHEMA, campaignId, pageIndex, prevDigest });
const dummy = '0'.repeat(64);
const pageLimit = limit => num(limit, 1, TOWER_LEDGER_PAGE_LIMIT);
const overhead = h => bytes(JSON.stringify({ ...h, entries: [], digest: dummy }));
const pendingSize = (h, entries) => overhead(h) + entries.reduce((n, e) => n + bytes(JSON.stringify(e)), Math.max(0, entries.length - 1));
function headData(head, revision) {
  fields(head, 'pageCount', 'headPageIndex', 'headDigest', 'pendingEntries');
  num(head.pageCount, 0, Math.min(MAX_WORLD_REVISION, revision * 64));
  need(Array.isArray(head.pendingEntries) && (head.pageCount === 0 ? head.headPageIndex === null && head.headDigest === null :
    head.headPageIndex === head.pageCount - 1 && digestOK(head.headDigest)), 'invalid ledger head');
}

// New pages share the historical key space and monotonic page indices; no
// old bytes are synthesized. Unpaged v6 receipts stay an exact first prefix.
export function sealTowerLedgerPages(state, { maxPageBytes = TOWER_LEDGER_PAGE_LIMIT } = {}) {
  pageLimit(maxPageBytes);
  need(state.schema === TOWER_SCHEMA && validCampaignId(state.campaignId), 'wrong ledger schema or campaign');
  const { ledgerHead, campaignId } = state;
  data(ledgerHead); headData(ledgerHead, state.revision);
  let { pageCount, headDigest } = ledgerHead;
  const { pendingEntries } = ledgerHead;
  let h = header(campaignId, pageCount, headDigest);
  if (!pendingEntries.length || pendingSize(h, pendingEntries) <= maxPageBytes) return { state, sealedPages: [] };
  const sealedPages = [];
  let entries = [], size = overhead(h);
  const seal = () => {
    need(pageCount < MAX_WORLD_REVISION, 'ledger exhausted');
    const body = { ...h, entries: structuredClone(entries) };
    headDigest = sha256Hex(canonical(body));
    sealedPages.push(deepFreeze({ ...body, digest: headDigest }));
    h = header(campaignId, ++pageCount, headDigest);
    entries = []; size = overhead(h);
  };
  for (const entry of pendingEntries) {
    const length = bytes(JSON.stringify(entry));
    if (entries.length && size + 1 + length > maxPageBytes) seal();
    need(size + Number(entries.length > 0) + length <= maxPageBytes, 'single ledger entry exceeds page limit');
    size += Number(entries.length > 0) + length;
    entries.push(entry);
  }
  seal();
  return { state: deepFreeze({ ...state, ledgerHead: { pageCount, headPageIndex: pageCount - 1, headDigest, pendingEntries: [] } }),
    sealedPages: Object.freeze(sealedPages) };
}
function readTowerPage(value, h, limit) {
  const page = typeof value === 'string' ? JSON.parse(bounded(value, limit)) : value;
  data(page);
  fields(page, 'schema', 'campaignId', 'pageIndex', 'prevDigest', 'entries', 'digest');
  const { digest, ...body } = page;
  need(Object.keys(h).every(key => h[key] === page[key]) && digestOK(digest), 'wrong tower ledger page identity');
  bounded(JSON.stringify(page), limit);
  need(Array.isArray(page.entries) && page.entries.length > 0 && sha256Hex(canonical(body)) === digest, 'tower ledger digest mismatch');
  return page;
}

const safe6 = state => state?.schema === HAMLET_SCHEMA && state.mode === HAMLET_MODE && state.activeLeg === null && state.openCommission === null;
const checked6 = new WeakSet();
export function isSafeTowerCarry(state, options = {}) {
  try {
    if (!safe6(state)) return false;
    if (options.readPage) return carryTower(state, options).mode === TOWER_MODE;
    return checked6.has(state) || validateHamlet(state) === state;
  } catch { return false; }
}
const projections = new WeakMap();
export function carryTower(state, options = {}) {
  need(safe6(state), 'carry requires a safe worlds/6 camp');
  if (projections.has(state) && !options.readPage) return projections.get(state);
  let boundary = state;
  if (!checked6.has(state) || options.readPage) {
    const snapshot = serializeHamlet(state);
    boundary = decodeWorldsV6Snapshot(snapshot, { readPage: options.readPage, maxPageBytes: options.legacyMaxPageBytes }).state;
    checked6.add(boundary);
  }
  const projected = projectTowerBoundary(boundary);
  if (checked6.has(state)) projections.set(state, projected);
  return projected;
}

const wrap = v6 => deepFreeze({ schema: v6.schema, mode: 'bridge6', v6 });
export function projectSafeBridge6(state) {
  if (state?.mode !== 'bridge6') return state;
  const v6 = projectSafeBridge5(state.v6);
  if (!safe6(v6)) return state;
  return carryTower(v6);
}
export function dispatchWorldsV7Session(state, command, record, options) {
  const projected = projectSafeBridge6(state);
  if (projected.mode !== 'bridge6') return dispatchTower(projected, command, record, options);
  const prior = projected.v6;
  const v6 = dispatchWorldsV6Session(prior, command, record);
  // An action reaching camp belongs to the old writer. Only its successor
  // sees the projected Tower state. Sealing is left to the storage turn.
  if (v6.mode === HAMLET_MODE && checked6.has(prior)) checked6.add(v6);
  return wrap(v6);
}

// Native saves keep the initial boundary and a receipt/command journal, not
// two independently trusted snapshots of the same custody and live combat.
// Replay also derives Act III milestones, the first-Rest choice, the pending
// curse ward and the in-progress fight (including whether the ward fired).
const wire = ({ schema, rules, mode, campaignId, seed, heroId, revision, origin, ledgerHead }) =>
  ({ schema, rules, mode, campaignId, seed, heroId, revision, origin, ledgerHead });
function readOrigin(root, { readPage, legacyMaxPageBytes }) {
  const { origin } = root;
  if (origin?.kind === 'carry6') {
    fields(origin, 'kind', 'boundary');
    const decoded = decodeWorldsV6Snapshot(JSON.stringify(origin.boundary), { readPage, maxPageBytes: legacyMaxPageBytes }).state;
    need(safe6(decoded) && ['campaignId', 'seed', 'heroId'].every(key => decoded[key] === root[key]) &&
      decoded.revision <= root.revision, 'invalid carry origin');
    return projectTowerBoundary(decoded);
  }
  fields(origin, 'kind'); need(origin.kind === 'fresh', 'invalid genesis');
  return createTower(root);
}

// Replay uses the caller's act gate, never a permission in the wire payload.
function rebuild(root, { readPage, maxPageBytes = TOWER_LEDGER_PAGE_LIMIT, legacyMaxPageBytes, requireSealed = false, maxAct = 2 } = {}) {
  data(root); pageLimit(maxPageBytes);
  num(maxAct, 1, 3);
  fields(root, 'schema', 'rules', 'mode', 'origin', 'campaignId', 'seed', 'heroId', 'revision', 'ledgerHead');
  const { campaignId, revision, ledgerHead: head } = root;
  need(root.schema === TOWER_SCHEMA && root.rules === TOWER_RULES && root.mode === TOWER_MODE && validCampaignId(campaignId) &&
    validWorldSeed(root.seed) && getHeroClass(root.heroId), 'invalid tower identity');
  num(revision, 0, MAX_WORLD_REVISION);
  headData(head, revision);
  let state = readOrigin(root, { readPage, legacyMaxPageBytes });
  const inherited = state.ledgerHead;
  need(head.pageCount >= inherited.pageCount, 'dropped inherited pages');
  let prev = inherited.headDigest;
  let legacyIndex = 0, receipts = [];
  function apply(entry) {
    if (legacyIndex < inherited.pendingEntries.length) {
      need(sameData(entry, inherited.pendingEntries[legacyIndex++]), 'changed inherited receipts');
    } else if (entry?.kind === 'action') {
      fields(entry, 'kind', 'revision', 'command');
      need(entry.revision === state.revision + 1 && entry.revision <= revision, 'journal revision is not contiguous');
      const replay = dispatchTower({ ...state, ledgerHead: { ...state.ledgerHead, pendingEntries: [] } }, entry.command, undefined, { maxAct });
      need(sameData([...receipts, entry], replay.ledgerHead.pendingEntries), 'receipts differ from journal replay');
      receipts = [];
      state = replay;
    } else receipts.push(entry);
  }
  for (let i = inherited.pageCount; i < head.pageCount; i++) {
    need(typeof readPage === 'function', 'missing ledger page reader');
    const raw = readPage(campaignId, i);
    const page = readTowerPage(raw, header(campaignId, i, prev), maxPageBytes);
    page.entries.forEach(apply);
    prev = page.digest;
  }
  need(prev === head.headDigest, 'ledger head mismatch');
  if (requireSealed && head.pendingEntries.length) need(pendingSize(header(campaignId, head.pageCount, prev), head.pendingEntries) <=
    maxPageBytes, 'unsealed pending ledger');
  head.pendingEntries.forEach(apply);
  need(legacyIndex === inherited.pendingEntries.length && receipts.length === 0 && state.revision === revision, 'truncated ledger');
  return deepFreeze({ ...state, ledgerHead: head });
}

export function verifyTowerLedgerChain(state, readPage, options = {}) {
  validateTower(state, { ...options, readPage, requireSealed: true });
  return true;
}
export function encodeTowerSnapshot(state, options = {}) {
  data(state);
  const snapshot = bounded(JSON.stringify(wire(state)), TOWER_SNAPSHOT_LIMIT);
  const verified = rebuild(JSON.parse(snapshot), options);
  need(sameData(state, verified), 'runtime projection differs from journal');
  return { snapshot, state: verified };
}
export const serializeTower = (state, options) => encodeTowerSnapshot(state, options).snapshot;
export const validateTower = (state, options) => { serializeTower(state, options); return state; };
export function deserializeTower(snapshot, options) {
  return rebuild(JSON.parse(bounded(snapshot, TOWER_SNAPSHOT_LIMIT)), options);
}
export function decodeWorldsV7Snapshot(snapshot, { readPage, maxPageBytes, legacyMaxPageBytes, maxAct = 2 } = {}) {
  const raw = JSON.parse(bounded(snapshot, TOWER_SNAPSHOT_LIMIT));
  if (raw?.schema === TOWER_SCHEMA) return { state: rebuild(raw, { readPage, maxPageBytes, legacyMaxPageBytes, requireSealed: true, maxAct }) };
  const { state, ...rest } = decodeWorldsV6Snapshot(snapshot, { readPage, maxPageBytes: legacyMaxPageBytes });
  if (state.mode === HAMLET_MODE) checked6.add(state);
  return { state: wrap(state), ...rest };
}
export function serializeWorldsV7Session(state, options) {
  if (state?.mode !== 'bridge6') return serializeTower(state, options);
  fields(state, 'schema', 'mode', 'v6');
  need(state.schema === state.v6.schema, 'invalid bridge identity');
  return serializeWorldsV6Session(state.v6);
}
