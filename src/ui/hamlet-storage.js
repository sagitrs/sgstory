import { HAMLET_LEDGER_PAGE_LIMIT, decodeWorldsV6Snapshot, sealLedgerPages, serializeWorldsV6Session,
  sha256Hex } from '../engine/hamlet-serialize.js';
import { HAMLET_SCHEMA } from '../worlds/hamlet-rules.js';
import { sameData } from '../engine/types.js';
import { openKeyedCoordinatedSlot, openKeyedSlot } from './storage.js';
import { WORLDS_SAVE_KEY } from './worlds-storage.js';

export { WORLDS_SAVE_KEY };
export const hamletPageKey = (campaignId, pageIndex) => `${WORLDS_SAVE_KEY}.page.${campaignId}.${pageIndex}`;
const bundleSchema = 'worlds/6-bundle';
const validNonce = value => typeof value === 'string' && /^\d{1,10}(-\d{1,10}){3}$/.test(value) &&
  value.split('-').every(part => Number(part) <= 0xffffffff);
// Preserve the four-word envelope format. For native roots the words bind the
// exact snapshot bytes (including the head and unsealed entries). This is an
// integrity check, not authentication; the coordinator owns CAS generations.
const nonce = snapshot => sha256Hex(snapshot).slice(0, 32).match(/.{8}/g).map(word => parseInt(word, 16)).join('-');
const need = (ok, why) => { if (!ok) throw new TypeError(`hamlet storage: ${why}`); };
function decodeRoot(raw, { readPage, maxPageBytes }) {
  need(typeof raw === 'string', 'missing root');
  const envelope = JSON.parse(raw);
  need(envelope && !Array.isArray(envelope) && Object.keys(envelope).length === 2 && Object.hasOwn(envelope, 'revision') &&
    Object.hasOwn(envelope, 'snapshot') && validNonce(envelope.revision) && typeof envelope.snapshot === 'string', 'invalid envelope');
  const run = decodeWorldsV6Snapshot(envelope.snapshot, { readPage, maxPageBytes });
  if (run.state.schema === HAMLET_SCHEMA) need(envelope.revision === nonce(envelope.snapshot), 'root checksum mismatch');
  return run;
}

export function worldsHamletCodec(storage, { maxPageBytes = HAMLET_LEDGER_PAGE_LIMIT } = {}) {
  return Object.freeze({
    decode(raw) {
      if (typeof raw !== 'string') return { run: { state: null } };
      try {
        return { run: decodeRoot(raw, { maxPageBytes, readPage: (id, i) => storage.getItem(hamletPageKey(id, i)) }) };
      } catch { return { run: { state: null, recovery: true } }; }
    },
    encode(state) {
      const snapshot = serializeWorldsV6Session(state);
      return JSON.stringify({ revision: nonce(snapshot), snapshot });
    },
  });
}

const campaign = state => state?.mode === 'bridge5' ? campaign(state.v5) : state?.mode === 'bridge4' ? campaign(state.v4) :
  state?.mode === 'bridge' ? state.v3 : state;
async function checkedSlot(storage, open, { maxPageBytes = HAMLET_LEDGER_PAGE_LIMIT } = {}) {
  let stagedPages = [];
  const txStorage = {
    getItem: key => storage.getItem(key),
    setItem(key, root) {
      // The root slot calls this only after its raw-bytes + generation CAS.
      // Pages still reach durable storage before the root. A failed write
      // leaves the old root and its referenced prefix untouched; a later
      // live commit may reuse keys that were never published by that root.
      for (const { pageKey, bytes, referenced, recovery } of stagedPages) {
        const live = storage.getItem(pageKey);
        if (live === bytes) continue;
        need(!referenced && (!recovery || live === null), 'cannot overwrite a referenced or unverified page');
        storage.setItem(pageKey, bytes);
      }
      storage.setItem(key, root);
    },
  };
  const slot = await open(txStorage, worldsHamletCodec(storage, { maxPageBytes }));
  let priorState = slot.run.state;
  let prior = campaign(priorState);
  let busy = false;
  return { ...slot, async commit(state, history, feedback, options) {
    if (busy || slot.unavailable) return 'failed';
    const replace = options?.replace === true;
    const next = campaign(state);
    if (!next || prior && !replace && (next.campaignId !== prior.campaignId || next.revision !== prior.revision + 1)) return 'failed';
    if (slot.run.recovery && !replace) return 'recovery';
    busy = true;
    try {
      let prepared = state;
      if (state.mode === 'hamlet') {
        if (!replace && priorState?.mode === 'bridge5') {
          need(state.origin?.kind === 'carry5' && sameData(state.origin.boundary, priorState.v5), 'not a carry of the saved boundary');
        }
        if (!replace && priorState?.mode === 'hamlet') {
          need(state.seed === priorState.seed && state.heroId === priorState.heroId && sameData(state.origin, priorState.origin),
            'changed campaign identity');
        }
        const old = priorState?.ledgerHead;
        const head = state.ledgerHead;
        if (!replace) need(old ? head.pageCount === old.pageCount && head.headPageIndex === old.headPageIndex &&
          head.headDigest === old.headDigest && old.pendingEntries.every((entry, i) => sameData(entry, head.pendingEntries[i])) :
          head.pageCount === 0, 'not a continuation of the saved ledger');
        const { state: sealed, sealedPages } = sealLedgerPages(state, { maxPageBytes });
        const protectedCount = prior?.campaignId === next.campaignId ? old?.pageCount ?? 0 : 0;
        const pages = sealedPages.map(page => ({ pageKey: hamletPageKey(page.campaignId, page.pageIndex),
          bytes: JSON.stringify(page), referenced: page.pageIndex < protectedCount, recovery: slot.run.recovery }));
        const staged = new Map(pages.map(({ pageKey, bytes }) => [pageKey, bytes]));
        // Reject bad root/claims before any part of this commit can reach storage.
        const snapshot = serializeWorldsV6Session(sealed);
        decodeWorldsV6Snapshot(snapshot, { maxPageBytes, readPage(id, i) {
          const key = hamletPageKey(id, i);
          return staged.get(key) ?? storage.getItem(key);
        } });
        stagedPages = pages;
        prepared = sealed;
      } else need(replace || priorState?.mode !== 'hamlet', 'cannot downgrade a native save');
      const result = await slot.commit(prepared, history, feedback, options);
      if (result === 'saved') {
        priorState = prepared;
        prior = campaign(prepared);
        slot.run.state = prepared;
        delete slot.run.recovery;
        delete slot.run.migration;
      }
      return result;
    } catch { return 'failed'; }
    finally { stagedPages = []; busy = false; }
  } };
}

// Like the legacy slot, open only at the first committed action, not on load.
export const openWorldsHamletSlot = (storage, options) =>
  checkedSlot(storage, (txStorage, codec) => openKeyedSlot(txStorage, WORLDS_SAVE_KEY, codec), options);
export const openCoordinatedWorldsHamletSlot = (storage, exclusive, options) =>
  checkedSlot(storage, (txStorage, codec) => openKeyedCoordinatedSlot(txStorage, exclusive, WORLDS_SAVE_KEY, codec), options);

export function exportHamletBundle(storage, { maxPageBytes } = {}) {
  const root = storage.getItem(WORLDS_SAVE_KEY);
  const pages = [];
  const { state } = decodeRoot(root, { maxPageBytes, readPage(id, i) {
    const raw = storage.getItem(hamletPageKey(id, i));
    need(typeof raw === 'string', 'missing ledger page');
    pages.push(raw);
    return raw;
  } });
  need(state.schema === HAMLET_SCHEMA, 'bundle requires a native root');
  return { schema: bundleSchema, rootKey: WORLDS_SAVE_KEY, root, pages };
}
export function verifyHamletBundle(bundle, { maxPageBytes } = {}) {
  need(bundle && Object.getPrototypeOf(bundle) === Object.prototype && Reflect.ownKeys(bundle).length === 4 &&
    ['schema', 'rootKey', 'root', 'pages'].every(key => Object.hasOwn(bundle, key)) && bundle.schema === bundleSchema &&
    bundle.rootKey === WORLDS_SAVE_KEY && Array.isArray(bundle.pages), 'invalid bundle');
  const { root, pages } = bundle;
  need(Reflect.ownKeys(pages).length === pages.length + 1, 'invalid bundle pages');
  const { state } = decodeRoot(root, { maxPageBytes, readPage(id, i) {
    need(Object.hasOwn(pages, i) && typeof pages[i] === 'string', 'missing bundle page');
    return pages[i];
  } });
  need(state.schema === HAMLET_SCHEMA && state.ledgerHead.pageCount === pages.length, 'wrong bundle page count');
  return true;
}
