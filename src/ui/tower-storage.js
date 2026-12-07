import { sealLedgerPages, sha256Hex } from '../engine/hamlet-serialize.js';
import { decodeWorldsV7Snapshot, encodeTowerSnapshot, projectSafeBridge6, sealTowerLedgerPages, serializeWorldsV7Session } from '../engine/tower-serialize.js';
import { dispatchTower } from '../engine/tower-run.js';
import { sameData } from '../engine/types.js';
import { HAMLET_MODE, HAMLET_SCHEMA } from '../worlds/hamlet-rules.js';
import { TOWER_MODE, TOWER_SCHEMA } from '../worlds/tower-catalog.js';
import { hamletPageKey, WORLDS_SAVE_KEY } from './hamlet-storage.js';
import { openKeyedCoordinatedSlot, openKeyedSlot } from './storage.js';

export { WORLDS_SAVE_KEY };
// Both schemas occupy one monotonic chain, including the inherited keys.
export const towerPageKey = hamletPageKey;
const BUNDLE_SCHEMA = 'worlds/7-bundle';
const need = (ok, why) => { if (!ok) throw new TypeError(`tower storage: ${why}`); };
const nonce = snapshot => sha256Hex(snapshot).slice(0, 32).match(/.{8}/g).map(word => parseInt(word, 16)).join('-');
const validNonce = value => typeof value === 'string' && /^\d{1,10}(-\d{1,10}){3}$/.test(value) &&
  value.split('-').every(part => Number(part) <= 0xffffffff);
export const towerEnvelopeFor = snapshot => JSON.stringify({ revision: nonce(snapshot), snapshot });
export function decodeTowerRoot(raw, options) {
  need(typeof raw === 'string', 'missing root');
  const envelope = JSON.parse(raw);
  need(envelope && Object.getPrototypeOf(envelope) === Object.prototype && Object.keys(envelope).length === 2 &&
    Object.hasOwn(envelope, 'revision') && Object.hasOwn(envelope, 'snapshot') && validNonce(envelope.revision) &&
    typeof envelope.snapshot === 'string', 'invalid envelope');
  const { revision, snapshot } = envelope;
  const run = decodeWorldsV7Snapshot(snapshot, options);
  if ([TOWER_SCHEMA, HAMLET_SCHEMA].includes(run.state.schema)) need(revision === nonce(snapshot), 'root checksum mismatch');
  return run;
}
const optionsFor = (storage, options) => ({ ...options, readPage: (id, i) => storage.getItem(towerPageKey(id, i)) });
export function worldsTowerCodec(storage, options) {
  return Object.freeze({
    decode(raw) {
      if (typeof raw !== 'string') return { run: { state: null } };
      try { return { run: decodeTowerRoot(raw, optionsFor(storage, options)) }; }
      catch { return { run: { state: null, recovery: true } }; }
    },
    encode(state) { return towerEnvelopeFor(serializeWorldsV7Session(state, optionsFor(storage, options))); },
  });
}

function campaign(state) {
  switch (state?.mode) {
    case 'bridge6': return campaign(state.v6);
    case 'bridge5': return campaign(state.v5);
    case 'bridge4': return campaign(state.v4);
    case 'bridge': return state.v3;
    default: return state;
  }
}
function continuation(prior, next) {
  if (!prior) return;
  const old = campaign(prior), live = campaign(next);
  need(live.campaignId === old.campaignId && live.revision === old.revision + 1, 'not the next revision');
  const projected = projectSafeBridge6(prior);
  if (next.mode === TOWER_MODE) {
    need(projected.mode === TOWER_MODE, 'cannot carry an expedition or open commission');
    const last = next.ledgerHead.pendingEntries.at(-1);
    need(last?.kind === 'action' && sameData(next, dispatchTower(projected, last.command)), 'not an action on the saved boundary');
  } else {
    need(projected.mode === 'bridge6' && next.mode === 'bridge6', 'cannot downgrade or skip a tower carry');
    if (old.schema === HAMLET_SCHEMA) {
      need(live.schema === HAMLET_SCHEMA && live.seed === old.seed && live.heroId === old.heroId && sameData(live.origin, old.origin), 'changed campaign identity');
      const before = old.ledgerHead, after = live.ledgerHead;
      need(after.pageCount === before.pageCount && after.headDigest === before.headDigest &&
        before.pendingEntries.every((e, i) => sameData(e, after.pendingEntries[i])), 'changed inherited ledger');
    }
  }
}

async function checkedSlot(storage, open, options = {}, extension) {
  let prepared = null, priorRaw;
  const txStorage = {
    getItem: key => storage.getItem(key),
    setItem(key, root) {
      need(key === WORLDS_SAVE_KEY && prepared?.root === root, 'unexpected write');
      // This callback runs *inside* the root slot exclusive turn, and only
      // after its raw-bytes + generation CAS. Validate all keys before writes.
      for (const [pageKey, bytes] of prepared.referenced) {
        need(storage.getItem(pageKey) === bytes, 'referenced page changed during commit');
      }
      const pending = prepared.pages.filter(({ key: pageKey, bytes, referenced, immutable }) => {
        const live = storage.getItem(pageKey);
        if (live === bytes) return false;
        // A page staged by either writer before a failed root write is
        // reclaimable only in the same verified campaign's unreferenced tail.
        need(!referenced && (live === null || !immutable && !prepared.recovery && prepared.sameCampaign),
          'cannot overwrite a referenced or unverified page');
        return true;
      });
      for (const page of pending) storage.setItem(page.key, page.bytes);
      storage.setItem(key, root);
    },
  };
  const codec = worldsTowerCodec(storage, options);
  const slot = await open(txStorage, { decode(raw) {
    if (!extension) return codec.decode(raw);
    priorRaw = raw;
    return extension.decode(raw);
  }, encode(state) {
    need(prepared?.state === state, 'commit was not staged');
    return prepared.root;
  } });
  let prior = slot.run.state, busy = false;
  async function publish(state, verified, history, feedback, commitOptions) {
    const result = await slot.commit(state, history, feedback, commitOptions);
    if (result === 'saved') {
      prior = verified;
      if (extension) priorRaw = prepared.root;
      slot.run.state = prior;
      delete slot.run.recovery;
      delete slot.run.migration;
    }
    return result;
  }
  return { ...slot, ...(extension && { readBaseline: () => priorRaw }), async commit(state, history, feedback, commitOptions) {
    if (busy || slot.unavailable) return 'failed';
    const replace = commitOptions?.replace === true;
    if (slot.run.recovery && !replace) return 'recovery';
    busy = true;
    try {
      const extended = extension?.stage({ state, prior, priorRaw, replace, recovery: slot.run.recovery });
      if (extended) {
        prepared = extended;
        return await publish(extended.state, extended.verified, history, feedback, commitOptions);
      }
      need(campaign(state), 'missing state');
      if (!replace) continuation(prior, state);
      const current = campaign(state), old = campaign(prior);
      let sealed = { state: current, sealedPages: [] };
      if (current.mode === TOWER_MODE) sealed = sealTowerLedgerPages(current, options);
      if (current.mode === HAMLET_MODE) sealed = sealLedgerPages(current, { maxPageBytes: options.legacyMaxPageBytes });
      const final = state.mode === 'bridge6' && state.v6.mode === HAMLET_MODE ? { ...state, v6: sealed.state } :
        current.mode === TOWER_MODE ? sealed.state : state;
      const sameCampaign = old?.campaignId === current.campaignId;
      const protectedCount = sameCampaign ? old.ledgerHead?.pageCount ?? 0 : 0;
      const pages = sealed.sealedPages.map(page => ({ key: towerPageKey(page.campaignId, page.pageIndex),
        referenced: page.pageIndex < protectedCount, bytes: JSON.stringify(page) }));
      const staged = new Map(pages.map(page => [page.key, page.bytes]));
      const referenced = new Map();
      const readOptions = { ...options, readPage(id, i) {
        const key = towerPageKey(id, i);
        if (staged.has(key)) return staged.get(key);
        if (!referenced.has(key)) referenced.set(key, storage.getItem(key));
        return referenced.get(key);
      } };
      // Use a verified, immutable copy even if a caller owns a mutable input.
      // The pinned legacy writer needs a separate session read for its pages.
      const { snapshot, state: verified } = final.mode === TOWER_MODE ?
        encodeTowerSnapshot(final, { ...readOptions, requireSealed: true }) : (() => {
          const snapshot = serializeWorldsV7Session(final);
          return { snapshot, state: decodeWorldsV7Snapshot(snapshot, readOptions).state };
        })();
      prepared = { state: final, root: towerEnvelopeFor(snapshot), pages, referenced, sameCampaign, recovery: slot.run.recovery };
      return await publish(final, verified, history, feedback, commitOptions);
    } catch { return 'failed'; }
    finally { busy = false; prepared = null; }
  } };
}

// The live UI should decode read-only and open the guarded slot only for a commit.
export const openWorldsTowerSlot = (storage, options, extension) =>
  checkedSlot(storage, (txStorage, codec) => openKeyedSlot(txStorage, WORLDS_SAVE_KEY, codec), options, extension);
export const openCoordinatedWorldsTowerSlot = (storage, exclusive, options, extension) =>
  checkedSlot(storage, (txStorage, codec) => openKeyedCoordinatedSlot(txStorage, exclusive, WORLDS_SAVE_KEY, codec), options, extension);

export function exportTowerBundle(storage, options) {
  const root = storage.getItem(WORLDS_SAVE_KEY), pages = [];
  const { state } = decodeTowerRoot(root, { ...options, readPage(id, i) {
    need(i === pages.length, 'out of order page read');
    const raw = storage.getItem(towerPageKey(id, i));
    need(typeof raw === 'string', 'missing ledger page');
    pages.push(raw);
    return raw;
  } });
  need(state.mode === TOWER_MODE, 'bundle requires a native root');
  return { schema: BUNDLE_SCHEMA, rootKey: WORLDS_SAVE_KEY, root, pages };
}
export function verifyTowerBundle(bundle, options) {
  need(bundle && Object.getPrototypeOf(bundle) === Object.prototype && Reflect.ownKeys(bundle).length === 4 &&
    ['schema', 'rootKey', 'root', 'pages'].every(key => Object.hasOwn(bundle, key)) && bundle.schema === BUNDLE_SCHEMA &&
    bundle.rootKey === WORLDS_SAVE_KEY && Array.isArray(bundle.pages) && Reflect.ownKeys(bundle.pages).length === bundle.pages.length + 1,
  'invalid bundle');
  const { state } = decodeTowerRoot(bundle.root, { ...options, readPage(_, i) {
    need(Object.hasOwn(bundle.pages, i) && typeof bundle.pages[i] === 'string', 'missing bundle page');
    return bundle.pages[i];
  } });
  need(state.mode === TOWER_MODE && bundle.pages.length === state.ledgerHead.pageCount, 'wrong bundle page count');
  return true;
}
