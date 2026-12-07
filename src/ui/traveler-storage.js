import { HAMLET_SNAPSHOT_LIMIT } from '../engine/hamlet-serialize.js';
import { dispatchWorldsV7Session } from '../engine/tower-serialize.js';
import { dispatchTraveler, TRAVELER_MODE, TRAVELER_SCHEMA } from '../engine/traveler-run.js';
import { deserializeTraveler, encodeTravelerSnapshot, projectTravelerCarry, sealTravelerLedgerPages,
  splitTravelerCarry } from '../engine/traveler-serialize.js';
import { check, sameData, shape } from '../engine/types.js';
import { decodeTowerRoot, openCoordinatedWorldsTowerSlot, openWorldsTowerSlot, towerEnvelopeFor, towerPageKey,
  WORLDS_SAVE_KEY } from './tower-storage.js';

export { WORLDS_SAVE_KEY };
export const travelerCarryKey = (rootDigest, i) => `${WORLDS_SAVE_KEY}.carry8.${rootDigest}.${i}`;
const need = (ok, why) => check(ok, 'traveler storage', why);
const legacyOptions = (options, readPage) => ({ ...options,
  maxPageBytes: options.legacyTowerMaxPageBytes, readPage });

function readOptions(read, options) {
  return { ...options, requireSealed: true, readPage: (id, i) => read(towerPageKey(id, i)),
    readChunk: (digest, i) => read(travelerCarryKey(digest, i)),
    decodeLegacyRoot: (raw, readPage) => decodeTowerRoot(raw, legacyOptions(options, readPage)) };
}

export function worldsTravelerCodec(storage, options = {}) {
  return Object.freeze({ decode(raw) {
    if (raw === null) return { run: { state: null } };
    try {
      need(typeof raw === 'string', 'missing root');
      const envelope = JSON.parse(raw);
      shape(envelope, ['revision', 'snapshot'], [], 'traveler envelope');
      const { snapshot, revision } = envelope;
      need(typeof snapshot === 'string' && snapshot.length <= HAMLET_SNAPSHOT_LIMIT, 'invalid snapshot');
      const readers = readOptions(key => storage.getItem(key), options);
      if (JSON.parse(snapshot)?.schema !== TRAVELER_SCHEMA) return { run: readers.decodeLegacyRoot(raw, readers.readPage) };
      need(JSON.parse(towerEnvelopeFor(snapshot)).revision === revision, 'root checksum mismatch');
      return { run: { state: deserializeTraveler(snapshot, readers) } };
    } catch { return { run: { state: null, recovery: true } }; }
  } });
}

// The existing slot supplies the exact bytes admitted to the coordinator.
// Legacy continuations still go through its pinned writer, unchanged.
function extension(storage, options) {
  return { decode: worldsTravelerCodec(storage, options).decode, stage({ state, prior, priorRaw, replace, recovery }) {
    need(!recovery || replace, 'cannot write a Traveler slot in recovery');
    const carry = !replace && prior && prior.mode !== TRAVELER_MODE ? projectTravelerCarry(prior, priorRaw) : null;
    if (state?.mode !== TRAVELER_MODE) {
      need(!replace && !carry && prior?.mode !== TRAVELER_MODE, 'cannot skip Traveler carry or downgrade');
      return null;
    }
    // The explicit New Campaign / recovery flow starts a new identity, not
    // a continuation or a rewrite of an existing journal.
    if (replace) need(state.origin?.kind === 'fresh' && state.revision === 0 &&
      state.campaignId !== prior?.campaignId, 'replacement must be a new Traveler');
    const baseline = replace ? null : prior?.mode === TRAVELER_MODE ? prior : carry;
    if (baseline) {
      const last = state.ledgerHead.pendingEntries.at(-1);
      need(last && sameData(state, dispatchTraveler(baseline, last.command, undefined, options)), 'not an action on the saved boundary');
    } else need(replace || !prior && priorRaw === null && state.origin?.kind === 'fresh', 'not a safe legacy boundary');

    const { state: final, pages: sealedPages } = sealTravelerLedgerPages(state, { ...options, force: Boolean(carry) });
    const pages = carry ? splitTravelerCarry(priorRaw).map((bytes, i) => ({ key: travelerCarryKey(carry.origin.rootDigest, i),
      bytes, immutable: true })) : [];
    const protectedCount = baseline?.ledgerHead.pageCount ?? 0;
    for (const page of sealedPages) pages.push({ key: towerPageKey(page.campaignId, page.pageIndex), bytes: JSON.stringify(page),
      referenced: page.pageIndex < protectedCount });
    const staged = new Map(pages.map(page => [page.key, page.bytes]));
    const referenced = new Map();
    const readers = readOptions(key => {
      if (staged.has(key)) return staged.get(key);
      if (!referenced.has(key)) referenced.set(key, storage.getItem(key));
      return referenced.get(key);
    }, options);
    const { snapshot, state: verified } = encodeTravelerSnapshot(final, readers);
    return { state: final, verified, root: towerEnvelopeFor(snapshot), pages, referenced,
      sameCampaign: Boolean(baseline), recovery };
  } };
}

async function openTraveler(storage, open, options) {
  const legacy = { ...options, maxPageBytes: options.legacyTowerMaxPageBytes };
  const { readBaseline, ...slot } = await open(legacy, extension(storage, options));
  let projectedRaw, projected;
  function project() {
    const { state, recovery } = slot.run;
    if (recovery || !state || state.mode === TRAVELER_MODE) return state;
    const raw = readBaseline();
    if (raw !== projectedRaw) {
      projected = projectTravelerCarry(state, raw) ?? state;
      projectedRaw = raw;
    }
    return projected;
  }
  return { ...slot, project, dispatch(command, record) {
    const state = project();
    need(state && !slot.run.recovery, 'no playable campaign');
    return state.mode === TRAVELER_MODE ? dispatchTraveler(state, command, record, options) :
      dispatchWorldsV7Session(state, command, record, options);
  } };
}

export const openWorldsTravelerSlot = (storage, options = {}) =>
  openTraveler(storage, (legacy, ext) => openWorldsTowerSlot(storage, legacy, ext), options);
export const openCoordinatedWorldsTravelerSlot = (storage, exclusive, options = {}) =>
  openTraveler(storage, (legacy, ext) => openCoordinatedWorldsTowerSlot(storage, exclusive, legacy, ext), options);
