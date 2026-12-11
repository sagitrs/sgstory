import { HAMLET_LEDGER_PAGE_LIMIT, HAMLET_SNAPSHOT_LIMIT, sha256Hex } from './hamlet-serialize.js';
import { projectSafeBridge6 } from './tower-serialize.js';
import { createTraveler, dispatchTraveler, inheritTraveler, TRAVELER_MODE, TRAVELER_RULES, TRAVELER_SCHEMA } from './traveler-run.js';
import { array, check, deepFreeze, integer, sameData, shape } from './types.js';
import { MAX_WORLD_REVISION, validCampaignId, validWorldSeed } from './world-expedition.js';
import { TOWER_MODE } from '../worlds/tower-catalog.js';
import { getTravelerJob, TRAVELER_JOB_CATALOG } from '../worlds/traveler-jobs.js';

export const TRAVELER_CARRY_CHUNK_LIMIT = 64 * 1024;
export const TRAVELER_LEDGER_SCHEMA = 'worlds/8-ledger';
// Even escaped legacy envelopes fit within this bound (legacy snapshots are capped at 1 MiB).
const MAX_CARRY_CHUNKS = 128;
const path = 'traveler snapshot';
const need = (ok, why) => check(ok, path, why);
const fields = (value, ...keys) => shape(value, keys, [], path);
const digestOK = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const encoder = new TextEncoder();
const bytes = text => encoder.encode(text).length;
const bounded = (text, limit) => {
  need(typeof text === 'string' && text.length <= limit && bytes(text) <= limit, `expected text within ${limit} UTF-8 bytes`);
  return text;
};

export function splitTravelerCarry(raw) {
  need(typeof raw === 'string' && raw.length && raw.length <= MAX_CARRY_CHUNKS * TRAVELER_CARRY_CHUNK_LIMIT && raw.isWellFormed(),
    'invalid carry text');
  const chunks = [];
  let start = 0, end = 0, size = 0;
  for (const char of raw) {
    const code = char.codePointAt(0);
    const width = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (size + width > TRAVELER_CARRY_CHUNK_LIMIT) {
      chunks.push(raw.slice(start, end));
      start = end;
      size = 0;
    }
    end += char.length;
    size += width;
  }
  chunks.push(raw.slice(start));
  need(chunks.length <= MAX_CARRY_CHUNKS, 'carry too large');
  return chunks;
}

export function projectTravelerCarry(legacy, raw) {
  const camp = projectSafeBridge6(legacy);
  if (camp?.mode !== TOWER_MODE || camp.activeLeg !== null || camp.openCommission !== null) return null;
  const chunks = splitTravelerCarry(raw);
  return inheritTraveler(camp, sha256Hex(raw), chunks.length);
}

function readCarry(origin, { readChunk, decodeLegacyRoot, readPage }) {
  const { rootDigest, chunkCount } = origin;
  fields(origin, 'kind', 'rootDigest', 'chunkCount');
  need(digestOK(rootDigest), 'invalid carry digest');
  integer(chunkCount, path, 1, MAX_CARRY_CHUNKS);
  need(typeof readChunk === 'function' && typeof decodeLegacyRoot === 'function', 'missing carry reader');
  const chunks = Array.from({ length: chunkCount }, (_, index) => {
    const chunk = readChunk(rootDigest, index);
    need(typeof chunk === 'string' && chunk.length && chunk.isWellFormed(), 'missing or invalid carry chunk');
    return bounded(chunk, TRAVELER_CARRY_CHUNK_LIMIT);
  });
  const raw = chunks.join('');
  need(sha256Hex(raw) === rootDigest && sameData(splitTravelerCarry(raw), chunks), 'carry SHA-256 or chunk boundary mismatch');
  const legacy = decodeLegacyRoot(raw, readPage).state;
  const camp = projectSafeBridge6(legacy);
  return inheritTraveler(camp, rootDigest, chunkCount);
}

const header = (campaignId, pageIndex, prevDigest) => ({ schema: TRAVELER_LEDGER_SCHEMA, campaignId, pageIndex, prevDigest });
const pageLimit = limit => { integer(limit, path, 1, HAMLET_LEDGER_PAGE_LIMIT); return limit; };
const overhead = h => bytes(JSON.stringify({ ...h, entries: [], digest: '0'.repeat(64) }));
const payloadLength = entries => entries.reduce((sum, entry) => sum + bytes(JSON.stringify(entry)), Math.max(0, entries.length - 1));

export function sealTravelerLedgerPages(state, { maxPageBytes = HAMLET_LEDGER_PAGE_LIMIT, force = false } = {}) {
  pageLimit(maxPageBytes);
  need(state.schema === TRAVELER_SCHEMA && validCampaignId(state.campaignId), 'invalid ledger identity');
  const { campaignId, ledgerHead } = state;
  let { pageCount, headDigest } = ledgerHead;
  const { pendingEntries } = ledgerHead;
  let h = header(campaignId, pageCount, headDigest);
  const pages = [];
  if (!pendingEntries.length || !force && overhead(h) + payloadLength(pendingEntries) <= maxPageBytes) return { state, pages };
  let entries = [], size = overhead(h);
  const flush = () => {
    const body = { ...h, entries };
    headDigest = sha256Hex(JSON.stringify(body));
    pages.push(deepFreeze({ ...body, digest: headDigest }));
    h = header(campaignId, ++pageCount, headDigest);
    entries = [];
    size = overhead(h);
  };
  for (const entry of pendingEntries) {
    const length = bytes(JSON.stringify(entry));
    if (entries.length && size + 1 + length > maxPageBytes) flush();
    need(size + Number(entries.length > 0) + length <= maxPageBytes, 'ledger action exceeds page limit');
    size += Number(entries.length > 0) + length;
    entries.push(entry);
  }
  flush();
  return { state: deepFreeze({ ...state, ledgerHead: { pageCount, headPageIndex: pageCount - 1, headDigest, pendingEntries: [] } }), pages };
}

const wire = ({ schema, rules, mode, jobCatalog, campaignId, seed, initialJobId, revision, origin, ledgerHead }) =>
  ({ schema, rules, mode, jobCatalog, campaignId, seed, initialJobId, revision, origin, ledgerHead });

export function deserializeTraveler(snapshot, options = {}) {
  const { readPage, maxAct, requireSealed = false, maxPageBytes = HAMLET_LEDGER_PAGE_LIMIT } = options;
  pageLimit(maxPageBytes);
  const root = JSON.parse(bounded(snapshot, HAMLET_SNAPSHOT_LIMIT));
  fields(root, 'schema', 'rules', 'mode', 'jobCatalog', 'campaignId', 'seed', 'initialJobId', 'revision', 'origin', 'ledgerHead');
  const { campaignId, origin, revision, ledgerHead } = root;
  need(root.schema === TRAVELER_SCHEMA && root.rules === TRAVELER_RULES && root.mode === TRAVELER_MODE &&
    root.jobCatalog === TRAVELER_JOB_CATALOG && validCampaignId(campaignId) && validWorldSeed(root.seed) &&
    getTravelerJob(root.initialJobId), 'invalid traveler identity');
  integer(revision, path, 0, MAX_WORLD_REVISION);
  let state;
  if (origin?.kind === 'carry') {
    state = readCarry(origin, options);
    need(revision > state.revision && ['campaignId', 'seed', 'initialJobId'].every(key => state[key] === root[key]),
      'invalid inherited identity or missing first action');
  } else {
    fields(origin, 'kind');
    need(origin.kind === 'fresh', 'invalid origin');
    state = createTraveler(root);
  }
  const baselineHead = state.ledgerHead;
  fields(ledgerHead, 'pageCount', 'headPageIndex', 'headDigest', 'pendingEntries');
  const { pageCount, headPageIndex, headDigest, pendingEntries } = ledgerHead;
  integer(pageCount, path, baselineHead.pageCount, Math.min(MAX_WORLD_REVISION, revision * 64));
  need(pageCount === 0 ? headPageIndex === null && headDigest === null : headPageIndex === pageCount - 1 && digestOK(headDigest),
    'invalid ledger head');
  array(pendingEntries, path, 0, revision - state.revision);
  const apply = entry => {
    fields(entry, 'revision', 'jobId', 'command', 'receipts');
    need(entry.revision === state.revision + 1 && entry.revision <= revision && entry.jobId === state.equippedJobId,
      'wrong action order or job');
    state = dispatchTraveler(state, entry.command, undefined, { maxAct, replayingJournal: true });
    need(sameData(state.ledgerHead.pendingEntries[0], entry), 'action or receipts differ from replay');
    state = { ...state, ledgerHead: baselineHead };
  };
  let prev = baselineHead.headDigest;
  for (let i = baselineHead.pageCount; i < pageCount; i++) {
    const h = header(campaignId, i, prev);
    const page = JSON.parse(bounded(readPage?.(campaignId, i), maxPageBytes));
    fields(page, 'schema', 'campaignId', 'pageIndex', 'prevDigest', 'entries', 'digest');
    need(Object.keys(h).every(key => h[key] === page[key]) && digestOK(page.digest), 'invalid traveler ledger page');
    array(page.entries, path, 1, revision - state.revision);
    need(sha256Hex(JSON.stringify({ ...h, entries: page.entries })) === page.digest, 'ledger SHA-256 mismatch');
    page.entries.forEach(apply);
    prev = page.digest;
  }
  need(prev === headDigest, 'ledger head mismatch');
  if (requireSealed && pendingEntries.length) need(overhead(header(campaignId, pageCount, prev)) + payloadLength(pendingEntries) <= maxPageBytes,
    'unsealed pending ledger');
  pendingEntries.forEach(apply);
  need(state.revision === revision, 'truncated ledger');
  return deepFreeze({ ...state, ledgerHead });
}

export function encodeTravelerSnapshot(state, options) {
  const snapshot = JSON.stringify(wire(state));
  const verified = deserializeTraveler(snapshot, options);
  need(sameData(verified, state), 'runtime projection differs from journal');
  return { snapshot, state: verified };
}
export const serializeTraveler = (state, options) => encodeTravelerSnapshot(state, options).snapshot;
