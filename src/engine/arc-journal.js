import { HAMLET_SNAPSHOT_LIMIT, sha256Hex } from './hamlet-serialize.js';
import { array, deepFreeze, integer, shape } from './types.js';
import { MAX_WORLD_REVISION, validCampaignId, validWorldSeed } from './world-expedition.js';
import { WORLDS_SAVE_KEY } from '../ui/worlds-storage.js';

const PAGE_SIZE = 32, ENTRY_LIMIT = 8192, PAGE_LIMIT = 272 * 1024;
const encoder = new TextEncoder();
const need = (ok, why) => { if (!ok) throw new TypeError(`arc journal: ${why}`); };
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const arcPageKey = (id, index, hash) => `${WORLDS_SAVE_KEY}.arc9.${id}.${index}.${hash}`;

function sized(bytes, limit) {
  need(typeof bytes === 'string' && bytes.length <= limit && encoder.encode(bytes).length <= limit, 'missing or oversized data');
  return bytes;
}

// Emit keys directly. JSON.stringify on a sorted object would reorder integer-like keys.
function canonical(value) {
  if (value === null || typeof value !== 'object') {
    need(value === null || ['string', 'boolean'].includes(typeof value) || Number.isSafeInteger(value), 'invalid scalar');
    return JSON.stringify(value);
  }
  const list = Array.isArray(value);
  need(Object.getPrototypeOf(value) === (list ? Array.prototype : Object.prototype), 'invalid prototype');
  const keys = Object.keys(value);
  need(Reflect.ownKeys(value).length === keys.length + Number(list), 'hidden fields');
  if (list) need(keys.length === value.length, 'sparse array');
  else keys.sort();
  const parts = keys.map((key, i) => {
    const field = Object.getOwnPropertyDescriptor(value, key);
    need(Object.hasOwn(field, 'value') && (!list || key === String(i)), 'invalid property');
    return (list ? '' : JSON.stringify(key) + ':') + canonical(field.value);
  });
  return list ? '[' + parts.join(',') + ']' : '{' + parts.join(',') + '}';
}

function parse(bytes, limit) {
  const data = JSON.parse(sized(bytes, limit));
  need(canonical(data) === bytes, 'noncanonical JSON');
  return data;
}

function validateInit(init) {
  shape(init, ['campaignId', 'seed', 'initialJobId', 'start', 'loadout'], [], 'init');
  need(validCampaignId(init.campaignId) && validWorldSeed(init.seed) &&
    ['warrior', 'rogue'].includes(init.initialJobId) && ['quick', 'camp'].includes(init.start), 'invalid init');
  const lists = ['upgradedStarterIds', 'vaultCardIds', 'relicIds'];
  const kit = init.loadout;
  shape(kit, [...lists, 'activeKeepsake', 'principal'], [], 'loadout');
  integer(kit.principal, 'principal', 0, 200);
  need(kit.activeKeepsake === null || typeof kit.activeKeepsake === 'string', 'invalid keepsake');
  for (const key of lists) {
    array(kit[key], key);
    need(kit[key].every(id => typeof id === 'string') && new Set(kit[key]).size === kit[key].length, 'invalid ids');
  }
  if (init.start === 'camp') need(!kit.principal && kit.activeKeepsake === null && lists.every(k => !kit[k].length), 'camp loadout');
}

function boundary(state, campaignId, revision) {
  need(state.campaignId === campaignId && state.revision === revision, 'invalid state stamp');
  return deepFreeze(state);
}

function stamp(command, campaignId, revision) {
  need(command?.campaignId === campaignId && command.revision === revision, 'stale command');
}

function validateEntries(entries, campaignId, offset) {
  entries.forEach((entry, i) => {
    shape(entry, ['revision', 'command', 'receiptDigest'], [], 'entry');
    need(entry.revision === offset + i + 1 && digest(entry.receiptDigest), 'invalid entry');
    stamp(entry.command, campaignId, offset + i);
    sized(canonical(entry), ENTRY_LIMIT);
  });
}

function receiptHash(receipts) {
  array(receipts, 'receipts');
  return sha256Hex(canonical(receipts));
}

export function makeArcJournal(api) {
  const boundaries = new WeakMap();
  function issue(root, state, receipts = [], pages = []) {
    const snapshot = sized(canonical(root), HAMLET_SNAPSHOT_LIMIT);
    const verified = Object.freeze({});
    boundaries.set(verified, { root, state });
    return deepFreeze({ verified, state, receipts, snapshot, pages });
  }

  function begin(input) {
    const init = deepFreeze(JSON.parse(sized(canonical(input), HAMLET_SNAPSHOT_LIMIT)));
    validateInit(init);
    const root = { schema: 'worlds/9', rules: 'arc/1', mode: 'arc', init, revision: 0, count: 0, head: null, tail: [] };
    return issue(root, boundary(api.createArc(init), init.campaignId, 0));
  }

  function restore(snapshot, read) {
    const root = deepFreeze(parse(snapshot, HAMLET_SNAPSHOT_LIMIT));
    shape(root, ['schema', 'rules', 'mode', 'init', 'revision', 'count', 'head', 'tail'], [], 'root');
    need(root.schema === 'worlds/9' && root.rules === 'arc/1' && root.mode === 'arc', 'unknown format');
    validateInit(root.init);
    const { campaignId } = root.init;
    integer(root.revision, 'revision', 0, MAX_WORLD_REVISION);
    integer(root.count, 'count');
    array(root.tail, 'tail', 0, PAGE_SIZE - 1);
    need(root.revision === PAGE_SIZE * root.count + root.tail.length, 'wrong revision');
    validateEntries(root.tail, campaignId, PAGE_SIZE * root.count);

    // Walk backwards from the authenticated head. Allocate only for pages actually read.
    const groups = [root.tail];
    let hash = root.head;
    for (let index = root.count - 1; index >= 0; index--) {
      need(digest(hash), 'invalid head');
      const bytes = sized(read(arcPageKey(campaignId, index, hash)), PAGE_LIMIT);
      need(sha256Hex(bytes) === hash, 'page digest mismatch');
      const page = deepFreeze(parse(bytes, PAGE_LIMIT));
      shape(page, ['schema', 'campaignId', 'index', 'prev', 'entries'], [], 'page');
      need(page.schema === 'arc-page/1' && page.campaignId === campaignId && page.index === index, 'wrong page');
      array(page.entries, 'entries', PAGE_SIZE, PAGE_SIZE);
      validateEntries(page.entries, campaignId, index * PAGE_SIZE);
      groups.push(page.entries);
      hash = page.prev;
    }
    need(hash === null, 'unexpected predecessor');

    let state = boundary(api.createArc(root.init), campaignId, 0);
    for (const entries of groups.reverse()) for (const entry of entries) {
      const result = api.stepArc(state, entry.command);
      need(receiptHash(result.receipts) === entry.receiptDigest, 'receipt mismatch');
      state = boundary(result.state, campaignId, entry.revision);
    }
    return issue(root, state);
  }

  function append(verified, input, record) {
    need(boundaries.has(verified), 'unverified boundary');
    const { root, state } = boundaries.get(verified);
    need(root.revision < MAX_WORLD_REVISION, 'revision exhausted');
    const { campaignId } = root.init;
    const command = deepFreeze(JSON.parse(sized(canonical(input), ENTRY_LIMIT)));
    stamp(command, campaignId, root.revision);
    const revision = root.revision + 1;
    const result = api.stepArc(state, command, record);
    const entry = { revision, command, receiptDigest: receiptHash(result.receipts) };
    sized(canonical(entry), ENTRY_LIMIT);
    const next = { ...root, revision, tail: [...root.tail, entry] };
    const pages = [];
    if (next.tail.length === PAGE_SIZE) {
      const bytes = sized(canonical({ schema: 'arc-page/1', campaignId, index: root.count,
        prev: root.head, entries: next.tail }), PAGE_LIMIT);
      next.head = sha256Hex(bytes);
      pages.push({ key: arcPageKey(campaignId, root.count, next.head), bytes });
      next.count++;
      next.tail = [];
    }
    return issue(next, boundary(result.state, campaignId, revision), result.receipts, pages);
  }

  return Object.freeze({ begin, restore, append });
}
