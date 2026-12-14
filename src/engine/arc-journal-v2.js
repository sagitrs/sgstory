import { HAMLET_SNAPSHOT_LIMIT, sha256Hex } from './hamlet-serialize.js';
import { array, deepFreeze, integer, shape } from './types.js';
import { MAX_WORLD_REVISION, validCampaignId, validWorldSeed } from './world-expedition.js';

const WORLDS_SAVE_KEY = 'sgstory.worlds.v1';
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

function boundary(state, root, revision) {
  const { campaignId } = root.init;
  if (root.schema === 'worlds/10') need(state.schema === root.schema && state.rules === root.rules, 'wrong state version');
  need(state.campaignId === campaignId && state.revision === revision, 'invalid state stamp');
  return deepFreeze(state);
}

function stamp(command, campaignId, revision) {
  need(command?.campaignId === campaignId && command.revision === revision, 'stale command');
}

function validateEntries(entries, root, offset) {
  const { campaignId } = root.init;
  entries.forEach((entry, i) => {
    shape(entry, ['revision', 'command', 'receiptDigest'], [], 'entry');
    need(entry.revision === offset + i + 1 && digest(entry.receiptDigest), 'invalid entry');
    stamp(entry.command, campaignId, offset + i);
    if (root.schema === 'worlds/9') need(!Object.hasOwn(entry.command, 'cupGameId'), 'unexpected cup');
    else if (Object.hasOwn(entry.command, 'cupGameId') || (root.base && entry.revision === baseRevision(root) + 1)) {
      validateEmbark(entry.command);
    }
    sized(canonical(entry), ENTRY_LIMIT);
  });
}

function receiptHash(receipts) {
  array(receipts, 'receipts');
  return sha256Hex(canonical(receipts));
}

export const baseKey = (id, hash) => `${WORLDS_SAVE_KEY}.arc10.${id}.base.${hash}`;
export const pageKey = (id, index, hash) => `${WORLDS_SAVE_KEY}.arc10.${id}.${index}.${hash}`;
const cup = id => ['kiln-cup-duel/1', 'kiln-cup-duel/2'].includes(id);
const target = cmd => cmd.type === 'VERB' && cmd.verbId === 'embark' &&
  ['tower:21', 'tower:22', 'tower:23'].includes(cmd.entityId) &&
  [undefined, 'chronicle'].includes(cmd.selection?.routeKind);

function validateEmbark(cmd) {
  shape(cmd, ['type', 'verbId', 'entityId', 'selection', 'confirmed', 'campaignId', 'revision', 'cupGameId'], [], 'embark');
  need(target(cmd) && cmd.confirmed === true && cup(cmd.cupGameId), 'invalid cup embark');
  shape(cmd.selection ?? {}, [], ['routeKind', 'loadout', 'principal'], 'selection');
  if (cmd.selection?.loadout !== undefined) {
    shape(cmd.selection.loadout, [], ['upgradedStarterIds', 'vaultCardIds', 'relicIds', 'activeKeepsake', 'principal'], 'loadout');
  }
}

// Completed floors may still be visited peacefully. Only a main departure selects a cup.
function checkDeparture(state, command) {
  const main = target(command) && (state.meta?.nextDepth === undefined || state.meta.nextDepth === command.entityId);
  if (main || Object.hasOwn(command, 'cupGameId')) {
    need(main && state.actor?.activeLeg === null, 'invalid departure');
    validateEmbark(command);
  }
}

function validateStartCup(init, base, startCup) {
  need(base === null && init.start === 'quick' ? cup(startCup) : startCup === null, 'invalid start cup');
}

function root10(init, startCup, base = null, revision = 0) {
  validateStartCup(init, base, startCup);
  return { schema: 'worlds/10', rules: 'arc/2', mode: 'arc', init, base, startCup, revision, count: 0, head: null, tail: [] };
}

const baseRevision = root => root.revision - PAGE_SIZE * root.count - root.tail.length;

// Structural inspection only. An engine replay is required to authenticate receipts.
export function inspectArcSnapshot(snapshot) {
  const root = deepFreeze(parse(snapshot, HAMLET_SNAPSHOT_LIMIT));
  const v2 = root?.schema === 'worlds/10';
  need(v2 || root?.schema === 'worlds/9', 'unknown format');
  const fields = ['schema', 'rules', 'mode', 'init', 'revision', 'count', 'head', 'tail'];
  if (v2) fields.push('base', 'startCup');
  shape(root, fields, [], 'root');
  need(root.rules === (v2 ? 'arc/2' : 'arc/1') && root.mode === 'arc', 'unknown format');
  validateInit(root.init);
  integer(root.revision, 'revision', 0, MAX_WORLD_REVISION);
  integer(root.count, 'count', 0, Math.floor(root.revision / PAGE_SIZE));
  array(root.tail, 'tail', 0, PAGE_SIZE - 1);
  need(root.count ? digest(root.head) : root.head === null, 'invalid head');
  const b = baseRevision(root);
  if (v2) {
    need(root.base === null || digest(root.base), 'invalid base');
    validateStartCup(root.init, root.base, root.startCup);
  }
  need(v2 && root.base !== null ? b >= 0 && b < root.revision : b === 0, 'wrong revision');
  validateEntries(root.tail, root, root.revision - root.tail.length);
  return root;
}

function readBase(root, read) {
  const bytes = sized(read(baseKey(root.init.campaignId, root.base)), HAMLET_SNAPSHOT_LIMIT);
  need(sha256Hex(bytes) === root.base, 'base digest mismatch');
  const prefix = inspectArcSnapshot(bytes);
  need(prefix.schema === 'worlds/9' && prefix.revision === baseRevision(root) &&
    canonical(prefix.init) === canonical(root.init), 'wrong base');
  return prefix;
}

// Walk backwards from the authenticated head. Allocate only for pages actually read.
function groupsFor(root, read) {
  const { campaignId } = root.init;
  const v2 = root.schema === 'worlds/10';
  const key = v2 ? pageKey : arcPageKey;
  const fields = ['schema', 'campaignId', 'index', 'prev', 'entries'];
  if (v2) fields.push('base');
  const groups = [root.tail];
  let hash = root.head;
  for (let index = root.count - 1; index >= 0; index--) {
    need(digest(hash), 'invalid head');
    const bytes = sized(read(key(campaignId, index, hash)), PAGE_LIMIT);
    need(sha256Hex(bytes) === hash, 'page digest mismatch');
    const page = deepFreeze(parse(bytes, PAGE_LIMIT));
    shape(page, fields, [], 'page');
    need(page.schema === (v2 ? 'arc-page/2' : 'arc-page/1') && page.campaignId === campaignId &&
      page.index === index && page.base === root.base, 'wrong page');
    array(page.entries, 'entries', PAGE_SIZE, PAGE_SIZE);
    validateEntries(page.entries, root, baseRevision(root) + index * PAGE_SIZE);
    groups.push(page.entries);
    hash = page.prev;
  }
  need(hash === null, 'unexpected predecessor');
  return groups.reverse();
}

// Return exact bytes for admission checks, including every page behind an immutable base.
export function listArcRefs(snapshot, read) {
  const refs = new Map();
  function collect(key) {
    const bytes = read(key);
    refs.set(key, bytes);
    return bytes;
  }
  const root = inspectArcSnapshot(snapshot);
  if (root.base) groupsFor(readBase(root, collect), collect);
  groupsFor(root, collect);
  return refs;
}

export function initialRoot(input, options = {}) {
  const init = deepFreeze(JSON.parse(sized(canonical(input), HAMLET_SNAPSHOT_LIMIT)));
  validateInit(init);
  canonical(options);
  shape(options, [], ['rules', 'startCup', 'replace'], 'options');
  if (!Object.hasOwn(options, 'rules')) {
    return { schema: 'worlds/9', rules: 'arc/1', mode: 'arc', init, revision: 0, count: 0, head: null, tail: [] };
  }
  need(options.rules === 'arc/2', 'unknown rules');
  return root10(init, options.startCup);
}

export function snapshotOf(root) {
  return sized(canonical(root), HAMLET_SNAPSHOT_LIMIT);
}

export function prepareAppend({ root, state, snapshot }, input) {
  need(root.revision < MAX_WORLD_REVISION, 'revision exhausted');
  const command = deepFreeze(JSON.parse(sized(canonical(input), ENTRY_LIMIT)));
  stamp(command, root.init.campaignId, root.revision);
  const bridge = root.schema === 'worlds/9' && Object.hasOwn(command, 'cupGameId');
  if (bridge || root.schema === 'worlds/10') checkDeparture(state, command);
  if (!bridge) return { root, command, pages: [] };

  const base = sha256Hex(snapshot);
  const pages = [{ key: baseKey(root.init.campaignId, base), bytes: snapshot }];
  return { root: root10(root.init, null, base, root.revision), command, pages };
}

export function appendEntry({ root, command, pages }, receipts) {
  const revision = root.revision + 1;
  const entry = { revision, command, receiptDigest: receiptHash(receipts) };
  sized(canonical(entry), ENTRY_LIMIT);
  const next = { ...root, revision, tail: [...root.tail, entry] };
  seal(next, pages);
  return next;
}

function seal(next, pages) {
  if (next.tail.length !== PAGE_SIZE) return;
  const { campaignId } = next.init;
  const v2 = next.schema === 'worlds/10';
  const page = { schema: v2 ? 'arc-page/2' : 'arc-page/1', campaignId, index: next.count,
    prev: next.head, entries: next.tail };
  if (v2) page.base = next.base;
  const bytes = sized(canonical(page), PAGE_LIMIT);
  next.head = sha256Hex(bytes);
  const key = v2 ? pageKey : arcPageKey;
  pages.push({ key: key(campaignId, next.count, next.head), bytes });
  next.count++;
  next.tail = [];
}

export { boundary, checkDeparture, groupsFor, need, readBase, receiptHash };
