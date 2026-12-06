import { composePacks, CUSTOM_DEAL_RULES, dealFloorFromPacks, resolveFloorCard, storyRngForFloor } from './floor-pack-deal.js';
import { createHamletBase } from './hamlet-base.js';
import { createHamlet, dispatchHamlet, replayHamletFight, resolveHamletVerb } from './hamlet-run.js';
import { array, check, COMBAT_PHASES, deepFreeze, integer, sameData, shape, unique } from './types.js';
import { eraWorldCleared, legalEraSelection } from './world-era.js';
import { decodeWorldsV5Snapshot, deserializeEra, dispatchWorldsV5, serializeEra, validateEra } from './world-era-serialize.js';
import { eraNodeRng } from './world-era-map.js';
import { floorSkill, MAX_WORLD_REVISION, validCampaignId, validWorldSeed } from './world-expedition.js';
import { BOX, ERA_COUNTDOWN_CURSES, FREQUENCY_JAM } from '../worlds/era-items.js';
import { DELIVERY_GOODS, DISTRICT_ADDRESSES, ERA_PRICES, ERA_ROWS, ERA_RULES, ERA_SCHEMA, ERA_WORLDS, FIRST_KILN_PAY, MAX_ERA_INPUTS, TIERS } from '../worlds/era-rules.js';
import { floorCardPack, storyPackId } from '../worlds/floor-card-packs.js';
import { commissionNodeId, commissionRng } from '../worlds/hamlet-commission-cards.js';
import { ACTIVE_KEEPSAKES, CARD_SALVAGE_PRICES, classifyHamletCard, classifyHamletRelic, EMERGENCY_PENALTY_PP, FIRST_AID_RATIO, HAMLET_KEEPSAKES,
  hamletCardDefinition, HAMLET_MODE, HAMLET_RULES, HAMLET_SCHEMA, HAMLET_TRACKS, INFIRMARY_HEAL_COST,
  MAX_EMBARK_PRINCIPAL, MAX_TRACK_LEVEL, RELIC_SALVAGE_PRICES, retreatSpoilCap, ROUTE_FREIGHT_IDS, safeRetentionRate } from '../worlds/hamlet-rules.js';
import { getHeroClass } from '../worlds/heroes.js';

export const HAMLET_SNAPSHOT_LIMIT = 1024 * 1024;
export const HAMLET_LEDGER_SCHEMA = 'worlds/6-ledger';
export const HAMLET_LEDGER_PAGE_LIMIT = 64 * 1024;

// The same UTF-8 bytes feed the size checks and SHA-256. Lone surrogates
// encode as U+FFFD, matching the standard UTF-8 encoder.
function utf8(text, put = () => {}) {
  let n = 0;
  for (const char of text) {
    let cp = char.codePointAt(0);
    if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
    if (cp < 0x80) { put(cp); n++; }
    else if (cp < 0x800) { put(0xc0 | cp >> 6); put(0x80 | cp & 63); n += 2; }
    else if (cp < 0x10000) { put(0xe0 | cp >> 12); put(0x80 | cp >> 6 & 63); put(0x80 | cp & 63); n += 3; }
    else { put(0xf0 | cp >> 18); put(0x80 | cp >> 12 & 63); put(0x80 | cp >> 6 & 63); put(0x80 | cp & 63); n += 4; }
  }
  return n;
}
const SHA_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const rotate = (n, bits) => (n >>> bits) | (n << (32 - bits));
export function sha256Hex(text) {
  if (typeof text !== 'string') throw new TypeError('SHA-256 requires text');
  const hash = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  function block() {
    for (let j = 16; j < 64; j++) {
      const x = w[j - 15], y = w[j - 2];
      w[j] = w[j - 16] + (rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3)) + w[j - 7] + (rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10));
    }
    let [a, b, c, d, e, f, g, h] = hash;
    for (let j = 0; j < 64; j++) {
      const t = h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + SHA_K[j] + w[j];
      const u = (rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
      h = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + u) | 0;
    }
    hash[0] += a; hash[1] += b; hash[2] += c; hash[3] += d;
    hash[4] += e; hash[5] += f; hash[6] += g; hash[7] += h;
  }
  let i = 0;
  function put(byte) {
    const word = i >>> 2;
    w[word] = (i % 4 === 0 ? 0 : w[word]) << 8 | byte;
    if (++i === 64) { block(); i = 0; }
  }
  const bits = utf8(text, put) * 8;
  put(0x80);
  while (i !== 56) put(0);
  for (const word of [Math.floor(bits / 0x100000000), bits >>> 0]) {
    for (let shift = 24; shift >= 0; shift -= 8) put(word >>> shift & 255);
  }
  return Array.from(hash, n => n.toString(16).padStart(8, '0')).join('');
}

const path = 'hamlet snapshot';
const need = (ok, why) => check(ok, path, why);
const fields = (value, keys, optional = []) => shape(value, keys.split(' ').filter(Boolean), optional, path);
const num = (value, min = 0, max = Number.MAX_SAFE_INTEGER) => integer(value, path, min, max);
const list = (value, min = 0, max = Infinity) => array(value, path, min, max);
const oneOf = (value, choices) => need(choices.includes(value), 'unexpected value');
const flag = value => need(typeof value === 'boolean', 'expected a boolean');
const plain = value => value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const digestOK = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const revision = value => num(value, 0, MAX_WORLD_REVISION);
const id = value => need(typeof value === 'string' && /^[a-z0-9]+(?:[-:][a-z0-9]+)*$/.test(value) && value.length <= 128,
  'invalid ID');
const legNumber = value => {
  need(typeof value === 'string' && /^leg-[1-9]\d*$/.test(value), 'invalid leg ID');
  const n = Number(value.slice(4));
  revision(n);
  return n;
};
const ids = (value, max) => { list(value, 0, max); value.forEach(id); unique(value, path); };
const nullable = (value, validate) => { if (value !== null) validate(value); };
const pageLimit = value => { num(value, 1, HAMLET_LEDGER_PAGE_LIMIT); return value; };
function sized(text, limit) {
  need(typeof text === 'string' && text.length <= limit && utf8(text) <= limit, `expected text within ${limit} UTF-8 bytes`);
  return text;
}

// Check descriptors before reading values. JSON must not erase hidden keys,
// invoke accessors, coerce foreign prototypes, or fill holes with nulls.
function data(value, depth = 0) {
  need(depth < 64, 'excess nesting or a cycle');
  if (value === null || ['boolean', 'string'].includes(typeof value)) return;
  if (typeof value === 'number') { need(Number.isFinite(value), 'invalid number'); return; }
  const seq = Array.isArray(value);
  need(seq ? Object.getPrototypeOf(value) === Array.prototype : plain(value), 'expected plain data');
  const keys = Reflect.ownKeys(value);
  need(!seq || keys.length === value.length + 1, 'sparse array or extra array key');
  for (const key of keys) {
    if (seq && key === 'length') continue;
    const d = Object.getOwnPropertyDescriptor(value, key);
    need(d.enumerable && Object.hasOwn(d, 'value') && typeof key === 'string' &&
      !['__proto__', 'constructor', 'prototype'].includes(key) &&
      (!seq || (/^(0|[1-9]\d*)$/.test(key) && Number(key) < value.length)), 'invalid data key');
    data(d.value, depth + 1);
  }
}

// Canonical page JSON fixes member order recursively; array order is history.
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (!plain(value)) return JSON.stringify(value);
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}

const relicKind = (id, allowed) => oneOf(classifyHamletRelic(id).kind, allowed);
const combatRelic = value => relicKind(value, ['ordinary', 'story-rare']);
const cardKinds = ['starter', 'ordinary', 'jam', 'countdown-curse', 'floor-bound', 'training'];
function card(item, heroId, kinds, nextId = Infinity) {
  const kind = classifyHamletCard(item, heroId);
  oneOf(kind, kinds);
  fields(item, `id cardId upgraded${kind === 'training' ? ' temporary' : kind === 'countdown-curse' ? ' combatsRemaining lastCountedNode' : ''}`);
  id(item.id); flag(item.upgraded);
  const serial = /^card-([1-9]\d*)$/.exec(item.id);
  need(!serial || Number(serial[1]) < nextId, 'instance beyond card allocator');
  if (kind === 'training') {
    need(item.temporary === true && /^train-[1-5]$/.test(item.id), 'invalid training loan');
    oneOf(item.cardId, ['strike', 'defend']);
  }
  if (kind === 'countdown-curse') {
    num(item.combatsRemaining, 1, ERA_COUNTDOWN_CURSES.find(c => c.id === item.cardId).combatsRemaining);
    nullable(item.lastCountedNode, id);
  }
  need(!item.upgraded || ['starter', 'ordinary'].includes(kind) && hamletCardDefinition(item.cardId, heroId)?.upgrade, 'illegal upgrade');
}
function loans(value) {
  fields(value, 'cardIds relicIds keepsakeIds linkedJamId');
  ids(value.cardIds, 17); ids(value.relicIds, 4); ids(value.keepsakeIds, 4); nullable(value.linkedJamId, id);
  value.relicIds.forEach(combatRelic);
  value.keepsakeIds.forEach(item => oneOf(item, HAMLET_KEEPSAKES));
  need(value.keepsakeIds.includes(BOX) === (value.linkedJamId !== null), 'broken BOX/Jam loan');
  unique([...value.cardIds, ...value.relicIds, ...value.keepsakeIds, ...(value.linkedJamId === null ? [] : [value.linkedJamId])], path);
}
function consumed(value) {
  list(value);
  for (const entry of value) {
    fields(entry, 'kind id'); id(entry.id);
    oneOf(entry.kind, ['card', 'relic', 'keepsake']);
    if (entry.kind === 'relic') combatRelic(entry.id);
    if (entry.kind === 'keepsake') oneOf(entry.id, HAMLET_KEEPSAKES);
  }
  unique(value.map(entry => entry.id), path);
}
const spoilSources = ['event', 'shop', 'combat', 'draft', 'smith', 'commission-clear'];
function spoil(value, legId, heroId, nextId) {
  const extra = { card: 'card', relic: 'relicId', upgradeDelta: 'instanceId' };
  need(Object.hasOwn(extra, value?.kind), 'unknown spoil');
  fields(value, `kind id sourceNodeId sourceKind ${extra[value.kind]}`);
  id(value.id); id(value.sourceNodeId); oneOf(value.sourceKind, spoilSources);
  need(value.id.startsWith(`${legId}:spoil:`) && /^[1-9]\d*$/.test(value.id.slice(`${legId}:spoil:`.length)) ||
    (value.kind === 'card' && value.sourceKind === 'draft' && value.id === `${legId}:draft:${value.sourceNodeId}`) ||
    (value.kind === 'relic' && value.sourceKind === 'commission-clear' && value.id === `${legId}:clear-relic`), 'invalid spoil provenance');
  if (value.kind === 'card') card(value.card, heroId, ['ordinary'], nextId);
  else if (value.kind === 'upgradeDelta') { id(value.instanceId); oneOf(value.sourceKind, ['event', 'smith']); }
  else relicKind(value.relicId, ['ordinary']);
}

const clearReasons = ['duel-win', 'deliver'];
const recallReasons = ['safe-recall', 'emergency-recall'];
const returnFields = 'legId reason d rate principalReturned earnedReturned keptIds lostIds consumedIds hpBeforeAid hpAfterAid firstKilnPay';
function returnData(value, maxHP, tracks) {
  const { legId, reason, d, rate, principalReturned, earnedReturned, keptIds, lostIds, consumedIds, hpBeforeAid, hpAfterAid, firstKilnPay } = value;
  const all = [...clearReasons, 'peaceful-return'].includes(reason);
  legNumber(legId); oneOf(reason, [...clearReasons, ...recallReasons, 'defeat', 'peaceful-return']);
  num(d, 0, 5); num(principalReturned, 0, MAX_EMBARK_PRINCIPAL); num(earnedReturned);
  ids(keptIds); ids(lostIds); ids(consumedIds); unique([...keptIds, ...lostIds, ...consumedIds], path);
  need([...keptIds, ...lostIds].every(id => id.startsWith(`${legId}:`)), 'foreign return spoil');
  const emergency = reason === 'emergency-recall';
  oneOf(rate, all ? [100] : reason === 'defeat' ? [0] :
    Array.from({ length: (tracks?.seal ?? 3) + 1 }, (_, level) => Math.max(0, safeRetentionRate(d, level) - (emergency ? EMERGENCY_PENALTY_PP : 0))));
  need(rate !== 0 || earnedReturned === 0, 'zero-rate return claimed gold');
  need(all ? lostIds.length === 0 : keptIds.length <= (reason === 'defeat' ? 0 : retreatSpoilCap(d, tracks?.packs ?? 3, emergency)),
    'invalid retained spoils');
  num(hpBeforeAid); num(hpAfterAid, hpBeforeAid, maxHP);
  need(reason !== 'defeat' || hpBeforeAid === 0, 'invalid defeat HP');
  need(!clearReasons.includes(reason) || hpAfterAid === hpBeforeAid, 'invalid clear HP');
  oneOf(firstKilnPay, [0, FIRST_KILN_PAY]);
  need(!firstKilnPay || clearReasons.includes(reason) && earnedReturned >= firstKilnPay, 'invalid first pay');
}

const goldSources = ['event', 'shop', 'combat', 'service', 'freight', 'deliver'];
function auditEntry(e) {
  const keys = (extra, hasLeg = true) => fields(e, `kind revision ${hasLeg ? 'legId ' : ''}${extra}`);
  switch (e?.kind) {
    case 'loan': keys('ownedLoans principal treasuryAfter'); loans(e.ownedLoans); num(e.principal, 0, MAX_EMBARK_PRINCIPAL); break;
    case 'consume': {
      keys(`consumed sourceNodeId${Object.hasOwn(e, 'spoilId') ? ' spoilId' : ''}`);
      consumed(e.consumed); need(e.consumed.length > 0, 'empty consumption');
      if (Object.hasOwn(e, 'spoilId')) id(e.spoilId);
      break;
    }
    case 'loot':
      if (Object.hasOwn(e, 'guaranteed')) {
        keys('spoil guaranteed sourceNodeId sourceKind'); need(e.guaranteed === true && e.sourceKind === 'event', 'invalid story loot');
        const { kind, relicId } = e.spoil;
        fields(e.spoil, `kind relicId${relicId === BOX ? ' linkedJamId' : ''}`);
        oneOf(kind, ['keepsake', 'relic']); relicKind(relicId, [kind === 'keepsake' ? 'keepsake' : 'story-rare']);
        if (relicId === BOX) id(e.spoil.linkedJamId);
      } else { keys('spoil'); spoil(e.spoil, e.legId); }
      break;
    case 'win':
      keys('nodeId nodeKind routeKind packId'); id(e.nodeId);
      oneOf(e.nodeKind, ['normal', 'elite', 'event', 'endpoint']); oneOf(e.routeKind, ['commission', 'chronicle']); contestedPack(e.packId);
      break;
    case 'return': {
      fields(e, `kind revision ${returnFields} principalSpent earnedLost treasuryAfter`);
      returnData(e); num(e.principalSpent, 0, MAX_EMBARK_PRINCIPAL - e.principalReturned); num(e.earnedLost);
      const earned = e.earnedReturned - e.firstKilnPay + e.earnedLost;
      num(earned);
      need(e.earnedReturned - e.firstKilnPay === Math.floor(earned * e.rate / 100) &&
        e.treasuryAfter >= e.principalReturned + e.earnedReturned, 'return arithmetic mismatch');
      break;
    }
    case 'salvage': {
      const isCard = e.itemKind === 'card';
      keys(`itemKind id ${isCard ? 'cardId' : 'relicId'} gold treasuryAfter`, false);
      id(e.id); oneOf(e.itemKind, ['card', 'relic']);
      const rarity = isCard ? hamletCardDefinition(e.cardId)?.rarity : classifyHamletRelic(e.relicId).rarity;
      need(e.gold === (isCard ? CARD_SALVAGE_PRICES : RELIC_SALVAGE_PRICES)[rarity] && Number.isInteger(e.gold) &&
        (isCard ? classifyHamletCard({ cardId: e.cardId }) === 'ordinary' : e.id === e.relicId && classifyHamletRelic(e.relicId).kind === 'ordinary'),
      'invalid salvage');
      break;
    }
    case 'upgrade':
      if (Object.hasOwn(e, 'trackId')) {
        keys('trackId fromLevel toLevel cost treasuryAfter', false);
        num(e.fromLevel, 0, 2);
        need(Object.hasOwn(HAMLET_TRACKS, e.trackId) && e.toLevel === e.fromLevel + 1 &&
          e.cost === HAMLET_TRACKS[e.trackId].costs[e.fromLevel], 'invalid track upgrade');
      } else { keys('instanceId sourceNodeId sourceKind'); id(e.instanceId); oneOf(e.sourceKind, ['event', 'smith']); }
      break;
    case 'aid':
      if (Object.hasOwn(e, 'world')) { keys('cost heal world'); oneOf(e.world, ERA_WORLDS); num(e.cost, 1); num(e.heal, 1); }
      else { keys('cost heal treasuryAfter', false); need(e.cost === INFIRMARY_HEAL_COST, 'bad infirmary cost'); num(e.heal, 1, 15); }
      break;
    case 'commission-clear':
      keys('commissionNo packId outcome'); num(e.commissionNo, 1, MAX_WORLD_REVISION); contestedPack(e.packId); oneOf(e.outcome, clearReasons); break;
    case 'gold': {
      keys('amount fromPrincipal fromEarned sourceNodeId sourceKind'); oneOf(e.sourceKind, goldSources);
      num(e.amount, -Number.MAX_SAFE_INTEGER); num(e.fromPrincipal, 0, MAX_EMBARK_PRINCIPAL); num(e.fromEarned);
      need(e.amount !== 0 && e.fromPrincipal + e.fromEarned === Math.max(0, -e.amount), 'invalid gold flow');
      break;
    }
    case 'freight': keys('sourceNodeId itemId'); oneOf(e.itemId, [null, ...ROUTE_FREIGHT_IDS]); break;
    default: need(false, 'unknown audit entry');
  }
  num(e.revision, 1, MAX_WORLD_REVISION);
  if (Object.hasOwn(e, 'treasuryAfter')) num(e.treasuryAfter);
  if (Object.hasOwn(e, 'sourceNodeId')) id(e.sourceNodeId);
  if (Object.hasOwn(e, 'legId')) need(legNumber(e.legId) <= e.revision && (e.kind !== 'loan' || legNumber(e.legId) === e.revision), 'invalid audit revision');
}

function headShape(head) {
  fields(head, 'pageCount headPageIndex headDigest pendingEntries');
  const { pageCount, headPageIndex, headDigest } = head;
  num(pageCount, 0, MAX_WORLD_REVISION);
  need(pageCount === 0 ? headPageIndex === null && headDigest === null :
    headPageIndex === pageCount - 1 && digestOK(headDigest), 'inconsistent ledger head');
  entryList(head.pendingEntries);
}
function entryList(entries, min = 0) {
  list(entries, min);
  let prior = 0;
  for (const e of entries) {
    auditEntry(e);
    need(e.revision >= prior, 'unordered audit entries');
    prior = e.revision;
  }
}
const pageHeader = (campaignId, pageIndex, prevDigest) => ({ schema: HAMLET_LEDGER_SCHEMA, campaignId, pageIndex, prevDigest });
const dummyDigest = '0'.repeat(64);
const overhead = header => utf8(JSON.stringify({ ...header, entries: [], digest: dummyDigest }));
export function sealLedgerPages(state, { maxPageBytes = HAMLET_LEDGER_PAGE_LIMIT } = {}) {
  pageLimit(maxPageBytes);
  const { campaignId, ledgerHead } = state;
  need(validCampaignId(campaignId), 'invalid ledger campaign');
  data(ledgerHead); headShape(ledgerHead);
  const { pendingEntries } = ledgerHead;
  let { pageCount, headDigest } = ledgerHead;
  let header = pageHeader(campaignId, pageCount, headDigest);
  const sizes = pendingEntries.map(e => utf8(JSON.stringify(e)));
  if (overhead(header) + sizes.reduce((sum, n) => sum + n, Math.max(0, sizes.length - 1)) <= maxPageBytes || !sizes.length) {
    return { state, sealedPages: [] };
  }
  const sealedPages = [];
  let entries = [], bytes = overhead(header);
  function seal() {
    need(pageCount < MAX_WORLD_REVISION, 'ledger exhausted');
    // Copy before freezing: the caller may own mutable reducer-shaped data.
    const body = { ...header, entries: structuredClone(entries) };
    headDigest = sha256Hex(canonical(body));
    sealedPages.push(deepFreeze({ ...body, digest: headDigest }));
    header = pageHeader(campaignId, ++pageCount, headDigest);
    entries = []; bytes = overhead(header);
  }
  for (const [i, size] of sizes.entries()) {
    if (entries.length && bytes + 1 + size > maxPageBytes) seal();
    need(bytes + Number(entries.length > 0) + size <= maxPageBytes, 'single audit entry exceeds page limit');
    bytes += Number(entries.length > 0) + size;
    entries.push(pendingEntries[i]);
  }
  seal();
  return { state: { ...state, ledgerHead: deepFreeze({ pageCount, headPageIndex: pageCount - 1, headDigest, pendingEntries: [] }) },
    sealedPages: Object.freeze(sealedPages) };
}

// Accept raw page bytes as well as plain objects. For raw bytes the actual
// storage representation, including whitespace, must also fit the limit.
export function verifyLedgerPage(value, { campaignId, expectedIndex, expectedPrevDigest, maxPageBytes = HAMLET_LEDGER_PAGE_LIMIT }) {
  pageLimit(maxPageBytes);
  const page = typeof value === 'string' ? JSON.parse(sized(value, maxPageBytes)) : value;
  data(page);
  fields(page, 'schema campaignId pageIndex prevDigest entries digest');
  const { digest, ...body } = page;
  num(page.pageIndex, 0, MAX_WORLD_REVISION - 1);
  need(page.schema === HAMLET_LEDGER_SCHEMA && validCampaignId(campaignId) && page.campaignId === campaignId &&
    page.pageIndex === expectedIndex && page.prevDigest === expectedPrevDigest &&
    (page.pageIndex === 0 ? page.prevDigest === null : digestOK(page.prevDigest)) && digestOK(digest), 'wrong ledger page identity');
  sized(JSON.stringify(page), maxPageBytes);
  entryList(page.entries, 1);
  need(sha256Hex(canonical(body)) === digest, 'ledger page digest mismatch');
  return page;
}
function readChain(head, campaignId, readPage, maxPageBytes, visit) {
  pageLimit(maxPageBytes); data(head); headShape(head);
  let prev = null;
  let priorRevision = 0;
  for (let i = 0; i < head.pageCount; i++) {
    need(typeof readPage === 'function', 'missing ledger page reader');
    const page = verifyLedgerPage(readPage(campaignId, i), { campaignId, expectedIndex: i, expectedPrevDigest: prev, maxPageBytes });
    need(page.entries[0].revision >= priorRevision, 'unordered ledger chain');
    priorRevision = page.entries.at(-1).revision;
    for (const e of page.entries) visit?.(e);
    prev = page.digest;
  }
  need(prev === head.headDigest && (!head.pendingEntries.length || head.pendingEntries[0].revision >= priorRevision), 'ledger head mismatch');
  // Read only referenced indices. Crash-orphans are not part of the chain.
  for (const e of head.pendingEntries) visit?.(e);
  return true;
}
export function verifyLedgerChain(head, campaignId, readPage, { maxPageBytes = HAMLET_LEDGER_PAGE_LIMIT } = {}) {
  need(validCampaignId(campaignId), 'invalid ledger campaign');
  return readChain(head, campaignId, readPage, maxPageBytes);
}

const safeScenes = ['base', 'junction', 'district', 'previewBoundary'];
const terminal = visit => visit.rows.at(-1).ops.find(([op]) => op === 'win' || op === 'deliver')?.[0];
const safeEra = state => state?.schema === ERA_SCHEMA && state.rules === ERA_RULES && state.mode === 'eras' &&
  safeScenes.includes(state.scene?.kind) && state.visits.every(visit => {
    if (!['route', 'transit'].includes(visit.kind)) return true;
    const row = visit.rows.at(-1);
    return row.r === 11 && (terminal(visit) === 'deliver' || terminal(visit) === 'win' &&
      (visit.kind === 'transit' || row.ops.some(([op]) => op === 'draft')));
  });

export function isSafeHamletCarry(state) {
  try {
    data(state);
    if (!safeEra(state)) return false;
    validateEra(state);
    return true;
  } catch { return false; }
}

const worlds = ERA_WORLDS;
const routeRecord = packId => ({ packId, rows: [], routeFreight: null, aids: [], clear: null });
function projectEra(state) {
  const boundary = structuredClone(state);
  const { campaignId, seed, heroId, revision, stars, hp, maxHP, gold, deck, items, nextCardId } = boundary;
  const base = { ...createHamletBase({ heroId }), hp, maxHP, treasury: gold, nextId: nextCardId,
    core: [], vaultCards: [], vaultRelics: [], keepsakes: [], curses: [], linkedJamId: null };
  const routes = {}, services = {}, districtUses = {};
  const cleared = Object.fromEntries(worlds.map(world => [world, eraWorldCleared(boundary, world)]));
  const unlocked = new Set(['f21-3']);
  const reach = (world, star) => { if (star >= 1 && star <= 5) unlocked.add(storyPackId(world, star)); };
  const legacy = boundary.origin.kind === 'carry4' ? boundary.origin.boundary : null;
  if (legacy) {
    for (const world of worlds) {
      if (legacy.chaosByWorld[world] !== 3) {
        const pack = storyPackId(world, 3);
        // The older floors used a different deal. Preserve their full rows
        // in the boundary and mark their original tier cleared for transit.
        routes[pack] = { ...routeRecord(pack), clear: legacy.chaosByWorld[world] < 3 ? 'duel-win' : 'deliver' };
        reach(world, 3);
      }
      if (legacy.floors[world].stopServiceUsed) services[world] = true;
      if (legacy.floors[world].entered || world === 'marsh' && legacy.chaosByWorld.kiln !== 3) reach(world, legacy.chaosByWorld[world]);
    }
  }
  for (const visit of boundary.visits) {
    const { world, star, kind, rows, address } = visit;
    if (kind === 'service') { services[world] = true; continue; }
    if (kind === 'district') { districtUses[address] = rows[0].ops[0]; continue; }
    const outcome = terminal(visit) === 'deliver' ? 'deliver' : 'duel-win';
    reach(world, star);
    reach(world, star + (outcome === 'deliver' ? 1 : -1));
    if (kind === 'transit') continue; // the underlying route was already cleared
    const key = storyPackId(world, star);
    routes[key] = { ...routeRecord(key), clear: outcome, rows: rows.map(({ r, col, ops, firstTerminal }) => {
      const op = type => ops.find(entry => entry[0] === type);
      const won = Boolean(op('win'));
      const receipt = op('event') ?? op('pass') ?? op('rest') ?? op('deliver') ??
        (won && r === 11 ? ['duel-win'] : won && [3, 6].includes(r) ? ['event-win', op('attack')[1]] : op('draft'));
      const sold = ops.filter(([type]) => type === 'buy').map(([, slot]) => slot);
      return { r, col, firstTerminal, done: true, won, attack: op('attack')?.[1] ?? null, receipt,
        ...(op('draft') && r === 11 && { draft: op('draft')[1] }), ...(sold.length && { sold }) };
    }) };
  }
  reach('kiln', stars.kiln);
  if (cleared.kiln) reach('marsh', stars.marsh);
  for (const item of deck) {
    switch (classifyHamletCard(item, heroId)) {
      case 'starter': base.core.push(item); break;
      case 'ordinary': base.vaultCards.push(item); break;
      case 'countdown-curse': base.curses.push(item); break;
      case 'jam': need(base.linkedJamId === null, 'duplicate Jam'); base.linkedJamId = item.id; break;
      default: need(false, 'unsupported safe-boundary card');
    }
  }
  for (const item of items) {
    switch (classifyHamletRelic(item).kind) {
      case 'keepsake': base.keepsakes.push(item); break;
      case 'story-rare': case 'ordinary': base.vaultRelics.push(item); break;
      case 'freight': {
        // At a safe stop there is no unfinished route. Assign legacy goods
        // to that world's current address, never to an Echo or another world.
        const world = worlds.find(world => DELIVERY_GOODS[world].id === item);
        const pack = storyPackId(world, stars[world]);
        routes[pack] = { ...(routes[pack] ?? routeRecord(pack)), routeFreight: item };
        break;
      }
      default: need(false, 'unsupported safe-boundary item');
    }
  }
  need(base.keepsakes.includes(BOX) === (base.linkedJamId !== null), 'broken carried BOX/Jam');
  return { schema: HAMLET_SCHEMA, rules: HAMLET_RULES, mode: HAMLET_MODE, origin: { kind: 'carry5', boundary },
    campaignId, seed, heroId, revision, stars, base, chronicleLedger: { routes, services, cleared, unlockedPacks: [...unlocked] },
    districtUses, firstPay: cleared.kiln, nextCommissionNo: 1, openCommission: null, activeLeg: null, lastReturn: null,
    ledgerHead: { pageCount: 0, headPageIndex: null, headDigest: null, pendingEntries: [] } };
}

export function carryHamlet(state) {
  need(isSafeHamletCarry(state), 'carry requires a validated safe w5 boundary');
  return freezeCarry(projectEra(state));
}
const wrap = v5 => ({ schema: v5.schema, mode: 'bridge5', v5 });
export function projectSafeBridge5(state) {
  return state?.mode === 'bridge5' && isSafeHamletCarry(state.v5) ? freezeCarry(projectEra(state.v5)) : state;
}
export function dispatchWorldsV6Session(state, command, record) {
  const projected = projectSafeBridge5(state);
  // Return the legacy writer's state even when its action is what made carry
  // possible. Presentation can project that state without publishing it.
  return projected.mode === 'bridge5' ? wrap(dispatchWorldsV5(projected.v5, command, undefined, record)) :
    dispatchHamlet(projected, command, record);
}
export function serializeWorldsV6Session(state) {
  if (state?.mode !== 'bridge5') return serializeHamlet(state);
  fields(state, 'schema mode v5');
  need(state.schema === state.v5.schema, 'wrong bridge schema');
  return serializeEra(state.v5);
}

function contestedPack(value) {
  need(floorCardPack(value)?.layout === 'climb11', 'unknown contested pack');
}
function baseData(base, hero) {
  fields(base, 'treasury hp maxHP tracks core vaultCards vaultRelics keepsakes linkedJamId curses nextId');
  num(base.treasury); num(base.maxHP, hero.maxHp, hero.maxHp + 24); num(base.hp, 0, base.maxHP);
  fields(base.tracks, Object.keys(HAMLET_TRACKS).join(' '));
  for (const level of Object.values(base.tracks)) num(level, 0, MAX_TRACK_LEVEL);
  num(base.nextId, hero.starterDeck.length + 1);
  list(base.core, 0, hero.starterDeck.length);
  for (const item of base.core) {
    card(item, hero.id, ['starter'], base.nextId);
    need(hero.starterDeck.some(s => s.id === item.id && s.cardId === item.cardId), 'not an original starter');
  }
  list(base.vaultCards); base.vaultCards.forEach(item => card(item, hero.id, ['ordinary'], base.nextId));
  list(base.curses); base.curses.forEach(item => card(item, hero.id, ['countdown-curse'], base.nextId));
  ids(base.vaultRelics); base.vaultRelics.forEach(combatRelic);
  ids(base.keepsakes); base.keepsakes.forEach(k => oneOf(k, HAMLET_KEEPSAKES));
  nullable(base.linkedJamId, value => card({ id: value, cardId: FREQUENCY_JAM.id, upgraded: false }, hero.id, ['jam'], base.nextId));
  need(base.keepsakes.includes(BOX) === (base.linkedJamId !== null), 'broken BOX/Jam');
  unique([...base.core, ...base.vaultCards, ...base.curses].map(card => card.id).concat(base.vaultRelics, base.keepsakes,
    base.linkedJamId === null ? [] : [base.linkedJamId]), path);
}

function selection(value) {
  need(legalEraSelection(value), 'invalid event selection');
  if (value) {
    for (const entry of Object.values(value)) Array.isArray(entry) ? ids(entry, 2) : id(entry);
  }
}
function receipt(value, heroId, type) {
  list(value, 1, 3);
  const [op, arg, pick] = value;
  const kinds = { pass: ['event', 'shop', 'rest'], event: ['event'], 'event-win': ['event'], rest: ['rest'],
    draft: ['normal', 'elite'], 'duel-win': ['endpoint'], deliver: ['endpoint'] };
  need(Object.hasOwn(kinds, op) && kinds[op].includes(type), 'bad route receipt');
  need(value.length === (op === 'event' ? 3 : ['pass', 'duel-win', 'deliver'].includes(op) ? 1 : 2), 'bad receipt arity');
  if (op === 'event') { id(arg); selection(pick); }
  if (op === 'event-win') id(arg);
  if (op === 'rest') nullable(arg, id);
  if (op === 'draft') nullable(arg, arg => need(classifyHamletCard({ cardId: arg }, heroId) === 'ordinary', 'unknown drafted card'));
}
const shopSlots = ['good', 'class-card', 'local-card', 'relic-a', 'relic-b'];
function stock(value, heroId, world) {
  list(value, 5, 5);
  for (const [i, offer] of value.entries()) {
    const kind = i === 0 ? 'good' : i < 3 ? 'card' : 'relic';
    fields(offer, `slot kind id price${i ? ' tier' : ''}`);
    need(offer.slot === shopSlots[i] && offer.kind === kind, 'invalid shop slot');
    if (!i) need(offer.id === DELIVERY_GOODS[world].id && offer.price === DELIVERY_GOODS[world].price, 'invalid shop freight');
    else {
      oneOf(offer.tier, TIERS);
      if (kind === 'card') need(hamletCardDefinition(offer.id, heroId)?.rarity === offer.tier, 'unknown stock card');
      else if (offer.id !== null) need(classifyHamletRelic(offer.id).kind === 'ordinary' &&
        classifyHamletRelic(offer.id).rarity === offer.tier, 'unknown stock relic');
      if (offer.id === null) need(kind === 'relic' && offer.price === null, 'inconsistent empty stock');
      else need(offer.price === ERA_PRICES[kind][TIERS.indexOf(offer.tier)], 'invalid stock price');
    }
  }
}

const rowType = (r, col) => ERA_ROWS[r - 1]?.[col];
function routeData(route, key, state, echo, migrated) {
  fields(route, `packId rows routeFreight aids clear${echo ? ' commissionNo' : ''}`);
  need(route.packId === key && floorCardPack(key), 'invalid route pack');
  const { world, layout } = floorCardPack(key);
  const freight = DELIVERY_GOODS[world].id;
  oneOf(route.routeFreight, [null, freight]);
  oneOf(route.clear, [null, ...clearReasons]);
  if (echo) need(route.commissionNo === state.nextCommissionNo && layout === 'climb11' &&
    state.chronicleLedger.unlockedPacks.includes(key), 'invalid open commission');
  list(route.aids, 0, 2);
  for (const item of route.aids) {
    card(item, state.heroId, ['floor-bound']);
    need(floorSkill(item.cardId)?.ownerWorld === world, 'aid from another floor');
  }
  unique(route.aids.map(item => item.id), path);
  list(route.rows, 0, layout === 'climb11' ? 11 : 0);
  for (const [i, row] of route.rows.entries()) {
    fields(row, 'r col done won firstTerminal attack', ['stock', 'sold', 'receipt', 'draft']);
    need(row.r === i + 1, 'noncontiguous route');
    num(row.col, 0, ERA_ROWS[i].length - 1);
    flag(row.done); flag(row.won); nullable(row.attack, id);
    oneOf(row.firstTerminal, [null, 'win', 'defeat']);
    const type = rowType(row.r, row.col);
    const has = key => Object.hasOwn(row, key);
    need((i === route.rows.length - 1 || row.done) && (row.attack === null || ['event', 'endpoint'].includes(type)) &&
      (row.won ? row.firstTerminal !== null && ['normal', 'elite', 'event', 'endpoint'].includes(type) : row.firstTerminal !== 'win'),
    'invalid route progress');
    const recalledDraft = has('draft') && ['normal', 'elite'].includes(type);
    need(row.done === (has('receipt') || recalledDraft), 'missing or premature route receipt');
    if (has('receipt')) receipt(row.receipt, state.heroId, type);
    if (has('draft')) {
      need((type === 'endpoint' || recalledDraft) && row.won && row.done, 'invalid draft receipt');
      receipt(['draft', row.draft], state.heroId, 'normal');
    }
    if (type === 'shop') {
      if (has('stock')) stock(row.stock, state.heroId, world);
      else need(migrated, 'missing shop stock');
      if (has('sold')) { ids(row.sold, 5); row.sold.forEach(slot => oneOf(slot, shopSlots)); }
      else need(migrated, 'missing shop receipt');
    } else need(!has('stock') && !has('sold'), 'unexpected shop fields');
  }
  const endpoint = route.rows.at(-1);
  need(route.clear === null ? endpoint?.r !== 11 || !endpoint.done :
    (endpoint?.r === 11 && endpoint.done && endpoint.receipt[0] === route.clear || migrated && !route.rows.length), 'invalid route clear');
}

function chronicleData(state, baseline) {
  fields(state.chronicleLedger, 'routes cleared services unlockedPacks');
  const { chronicleLedger: { routes, services, cleared, unlockedPacks }, districtUses } = state;
  fields(cleared, worlds.join(' ')); worlds.forEach(world => flag(cleared[world]));
  need(!cleared.marsh || cleared.kiln, 'Marsh before Kiln');
  fields(services, '', worlds); Object.values(services).forEach(used => need(used === true, 'invalid service receipt'));
  fields(districtUses, '', DISTRICT_ADDRESSES); Object.values(districtUses).forEach(e => {
    receipt(e, state.heroId, 'event'); need(e[0] === 'event', 'invalid district receipt');
  });
  ids(unlockedPacks, 10); unlockedPacks.forEach(contestedPack);
  need(unlockedPacks.includes('f21-3'), 'missing initial Echo pack');
  fields(routes, '', worlds.flatMap(world => Array.from({ length: 7 }, (_, star) => storyPackId(world, star))));
  for (const [key, route] of Object.entries(routes)) {
    routeData(route, key, state, false, !!baseline?.chronicleLedger.routes[key]?.clear);
    if (route.clear) need(cleared[floorCardPack(key).world], 'clear missing from Chronicle');
  }
  if (baseline) {
    const old = baseline.chronicleLedger;
    need(old.unlockedPacks.every(id => unlockedPacks.includes(id)) && worlds.every(world =>
      (!old.cleared[world] || cleared[world]) && (!old.services[world] || services[world])) &&
      Object.entries(baseline.districtUses).every(([key, value]) => sameData(value, districtUses[key])) &&
      Object.entries(old.routes).every(([key, route]) => !route.clear || routes[key]?.clear === route.clear && sameData(route.rows, routes[key].rows)),
    'dropped carried Chronicle history');
  }
  if (state.openCommission !== null) routeData(state.openCommission, state.openCommission.packId, state, true, false);
}

function activeData(state) {
  const { activeLeg: leg, base, heroId } = state;
  fields(leg, 'legId routeKind routeKey packId world peaceful transit lockedLoadout ownedLoans consumedLoans newCargo upgradeDeltas autoVaultedStoryRares nextSpoil principalLeft earnedLeft scheduledWinsThisLeg routeFreight hp deck combatItems scene');
  need(legNumber(leg.legId) <= state.revision, 'future active leg');
  oneOf(leg.routeKind, ['chronicle', 'commission']);
  const echo = leg.routeKind === 'commission';
  const pack = floorCardPack(leg.packId);
  const route = echo ? state.openCommission : state.chronicleLedger.routes[leg.routeKey];
  if (leg.packId === null) need(!echo && leg.routeKey === 'preview' && leg.world === 'preview' &&
    state.chronicleLedger.cleared.marsh && !route, 'invalid preview leg');
  else need(pack && route?.packId === pack.id && pack.world === leg.world &&
    leg.routeKey === (echo ? `echo:${route.commissionNo}:${pack.id}` : pack.id), 'missing active route');
  flag(leg.peaceful); flag(leg.transit);
  need(leg.peaceful === (pack?.layout !== 'climb11') && (!leg.transit || !echo && !leg.peaceful && route.clear) &&
    (!route?.clear || leg.transit || leg.scene?.kind === 'clear'), 'invalid route admission');
  if (!echo && pack && leg.scene?.kind !== 'clear') need(state.stars[leg.world] === pack.star, 'leg not at current star');
  need(leg.routeFreight === (route?.routeFreight ?? null), 'foreign route freight');
  num(leg.hp, 1, base.maxHP);
  num(leg.scheduledWinsThisLeg, 0, 5);
  const { lockedLoadout: load, ownedLoans, consumedLoans } = leg;
  fields(load, 'upgradedStarterIds vaultCardIds relicIds activeKeepsake principal');
  const extraCap = HAMLET_TRACKS['card-case'].levels[base.tracks['card-case']];
  ids(load.upgradedStarterIds, extraCap); ids(load.vaultCardIds, extraCap);
  ids(load.relicIds, HAMLET_TRACKS.rack.levels[base.tracks.rack]);
  need(load.upgradedStarterIds.length + load.vaultCardIds.length <= extraCap, 'loadout exceeds extra card capacity');
  unique([...load.upgradedStarterIds, ...load.vaultCardIds], path);
  oneOf(load.activeKeepsake, [null, ...ACTIVE_KEEPSAKES]);
  num(load.principal, 0, MAX_EMBARK_PRINCIPAL); num(leg.principalLeft, 0, load.principal);
  num(leg.earnedLeft, 0, Number.MAX_SAFE_INTEGER - leg.principalLeft);
  loans(ownedLoans); consumed(consumedLoans);
  need(sameData(load.relicIds, ownedLoans.relicIds) && [...load.upgradedStarterIds, ...load.vaultCardIds].every(id => ownedLoans.cardIds.includes(id)) &&
    (load.activeKeepsake === null || ownedLoans.keepsakeIds.includes(load.activeKeepsake)) &&
    [...base.core, ...base.vaultCards.filter(card => load.vaultCardIds.includes(card.id))].every(card => ownedLoans.cardIds.includes(card.id)),
  'loadout does not match loans');
  list(leg.newCargo); list(leg.upgradeDeltas); num(leg.nextSpoil, 1);
  const cargo = [...leg.newCargo, ...leg.upgradeDeltas];
  for (const item of cargo) {
    spoil(item, leg.legId, heroId, base.nextId);
    const suffix = `${leg.legId}:spoil:`;
    need(item.id.startsWith(suffix) && Number(item.id.slice(suffix.length)) < leg.nextSpoil &&
      (item.kind === 'upgradeDelta') === leg.upgradeDeltas.includes(item), 'wrong active spoil kind or serial');
    need(!leg.peaceful ? route.rows.some(({ r, col }) => item.sourceNodeId === routeNodeId(leg, pack, route, r, col)) :
      leg.scene.kind === 'district' && item.sourceNodeId.startsWith('kiln:0:0:'), 'spoils from another route');
  }
  const ownedCards = [...base.core, ...base.vaultCards];
  unique([...ownedCards, ...base.curses].map(card => card.id).concat(base.vaultRelics, base.keepsakes,
    base.linkedJamId === null ? [] : [base.linkedJamId], cargo.map(item => item.id),
    leg.newCargo.map(item => item.card?.id ?? item.relicId)), path);
  unique(leg.upgradeDeltas.map(item => item.instanceId), path);
  leg.upgradeDeltas.forEach(item => need(ownedLoans.cardIds.includes(item.instanceId) &&
    ownedCards.some(card => card.id === item.instanceId && !card.upgraded), 'upgrade not on an unupgraded loan'));
  ids(leg.autoVaultedStoryRares);
  leg.autoVaultedStoryRares.forEach(id => {
    relicKind(id, ['story-rare']); need(base.vaultRelics.includes(id), 'missing vaulted rare');
  });
  const removed = new Set(consumedLoans.map(item => item.id));
  const keptLoanCards = ownedLoans.cardIds.filter(id => !removed.has(id));
  need(keptLoanCards.every(id => ownedCards.some(card => card.id === id)) && ownedLoans.cardIds.every(id =>
    !removed.has(id) || !ownedCards.some(card => card.id === id)), 'loaned card custody mismatch');
  for (const item of consumedLoans) {
    if (item.kind === 'card') need(!ownedCards.some(card => card.id === item.id) &&
      (ownedLoans.cardIds.includes(item.id) || removed.has(BOX) && item.id !== base.linkedJamId), 'invalid consumed card');
    if (item.kind === 'relic') need(ownedLoans.relicIds.includes(item.id) && !base.vaultRelics.includes(item.id), 'invalid consumed relic');
    if (item.kind === 'keepsake') need(!base.keepsakes.includes(item.id), 'consumed keepsake still owned');
  }
  need(ownedLoans.keepsakeIds.every(id => base.keepsakes.includes(id) || removed.has(id)) &&
    (ownedLoans.linkedJamId === null || ownedLoans.linkedJamId === base.linkedJamId || removed.has(ownedLoans.linkedJamId)), 'lost loaned keepsake');
  list(leg.deck);
  leg.deck.forEach(item => card(item, heroId, cardKinds, base.nextId));
  ids(leg.deck.map(item => item.id));
  const required = [...keptLoanCards.map(id => {
    const item = ownedCards.find(card => card.id === id);
    const starter = base.core.includes(item);
    return { ...item, upgraded: leg.upgradeDeltas.some(delta => delta.instanceId === id) ||
      (starter ? load.upgradedStarterIds.includes(id) || item.upgraded && leg.deck.some(card => card.id === id && card.upgraded) : item.upgraded) };
  }), ...base.curses, ...leg.newCargo.filter(item => item.kind === 'card').map(item => item.card),
  ...(base.linkedJamId === null ? [] : [{ id: base.linkedJamId, cardId: FREQUENCY_JAM.id, upgraded: false }])];
  const training = leg.deck.filter(card => classifyHamletCard(card, heroId) === 'training');
  list(training, 0, 5);
  // A fresh clear purges route aids, but the finishing deck can still hold
  // them until the final draft is settled.
  const transientAids = leg.scene.kind === 'clear' ? leg.deck.filter(item => classifyHamletCard(item, heroId) === 'floor-bound') :
    leg.transit ? [] : route?.aids ?? [];
  const deck = new Map(leg.deck.map(card => [card.id, card]));
  const expected = [...required, ...training, ...transientAids];
  need(expected.length === deck.size && new Set(expected.map(card => card.id)).size === deck.size &&
    expected.every(card => sameData(card, deck.get(card.id))), 'expedition deck custody mismatch');
  ids(leg.combatItems);
  const passive = leg.combatItems.filter(id => ACTIVE_KEEPSAKES.includes(id));
  need(passive.length <= 1 && passive.every(id => base.keepsakes.includes(id)), 'invalid active keepsake');
  const relics = ownedLoans.relicIds.filter(id => !removed.has(id));
  need(relics.every(id => base.vaultRelics.includes(id)), 'missing original relic');
  const items = [...relics, ...leg.autoVaultedStoryRares, ...leg.newCargo.filter(item => item.kind === 'relic').map(item => item.relicId), ...passive];
  need(items.length === leg.combatItems.length && items.every(item => leg.combatItems.includes(item)), 'combat relic custody mismatch');
  return { route, pack, echo };
}

const routeNodeId = (leg, pack, route, r, col) => leg.routeKind === 'commission' ?
  commissionNodeId(route.commissionNo, pack.id, r, col) : `${pack.world}:${pack.star}:${r}:${col}`;
const position = 'r col';
const fightFields = `kind ${position} visit entryHP startRng inputs origin`;
function sceneData(state, { route, pack, echo }, runtime) {
  const { activeLeg: leg, base, heroId } = state;
  const { scene } = leg;
  const tail = route?.rows.at(-1);
  const kind = scene?.kind;
  switch (kind) {
    case 'previewBoundary': fields(scene, 'kind'); need(!pack, 'invalid preview scene'); return scene;
    case 'district': fields(scene, 'kind address');
      need(pack?.layout === 'district4', 'invalid district scene'); oneOf(scene.address, [null, ...DISTRICT_ADDRESSES]); return scene;
    case 'junction': fields(scene, 'kind');
      need(pack && pack.layout !== 'district4' && (leg.transit || !tail), 'invalid junction'); return scene;
    case 'map': fields(scene, 'kind'); need(!leg.peaceful && !leg.transit && tail, 'map without active route'); return scene;
    case 'event': case 'rest': case 'shop': case 'endpoint': fields(scene, `kind ${position}`); break;
    case 'reward': fields(scene, `kind ${position} nodeId draft draftInstanceId`); break;
    case 'clear': fields(scene, `kind ${position} outcome nodeId draft draftInstanceId commissionRelics firstKilnClear`); break;
    case 'fight': fields(scene, `${fightFields}${runtime ? ' combat sidecar' : ''}`); break;
    default: need(false, 'unknown expedition scene');
  }
  need(!leg.peaceful && (leg.transit ? scene.r === 11 && scene.col === 0 : tail && scene.r === tail.r && scene.col === tail.col), 'scene not on selected node');
  const type = rowType(scene.r, scene.col);
  const nodeId = routeNodeId(leg, pack, route, scene.r, scene.col);
  if (kind === 'reward' || kind === 'clear') {
    need(scene.nodeId === nodeId, 'wrong draft node');
    ids(scene.draft, 3);
    for (const cardId of scene.draft) need(classifyHamletCard({ cardId }, heroId) === 'ordinary', 'unknown draft card');
    if (scene.draft.length) {
      const n = base.nextId - 1;
      need(scene.draft.length === 3 && scene.draftInstanceId === `card-${n}` && !leg.deck.some(card => card.id === scene.draftInstanceId) &&
        !base.vaultCards.some(card => card.id === scene.draftInstanceId), 'invalid draft allocation');
    } else need(scene.draftInstanceId === null, 'empty draft allocation');
    if (kind === 'reward') need(['normal', 'elite'].includes(type) && tail.won && !tail.done && scene.draft.length === 3, 'invalid pending draft');
    else {
      oneOf(scene.outcome, clearReasons); ids(scene.commissionRelics, 2); flag(scene.firstKilnClear);
      need(type === 'endpoint' && (leg.transit || route.clear === scene.outcome) && !(!echo && scene.commissionRelics.length) &&
        (!scene.firstKilnClear || !echo && leg.world === 'kiln' && !state.firstPay) &&
        (scene.draft.length > 0 || scene.commissionRelics.length > 0), 'invalid clear scene');
      for (const id of scene.commissionRelics) need(classifyHamletRelic(id).kind === 'ordinary' &&
        classifyHamletRelic(id).rarity === 'common' && !base.vaultRelics.includes(id) && !leg.combatItems.includes(id), 'invalid Echo clear offer');
    }
  } else if (kind === 'fight') {
    need((leg.transit || !tail.done && !tail.won) && scene.visit === leg.routeKey && scene.entryHP === leg.hp, 'invalid combat origin position');
    return fightData(state, route, pack, echo, nodeId, type, runtime);
  } else need(kind === type && !leg.transit && !tail.done && !tail.won && ['event', 'shop', 'rest', 'endpoint'].includes(type), 'invalid node scene');
  return scene;
}

function fightData(state, route, pack, echo, nodeId, type, runtime) {
  const { activeLeg: leg, seed } = state;
  const { scene } = leg;
  fields(scene.origin, runtime ? 'nodeId targetId encounter assistDef' : 'nodeId targetId');
  const { targetId } = scene.origin;
  need(scene.origin.nodeId === nodeId, 'wrong fight node');
  nullable(targetId, id);
  const node = { world: pack.world, star: pack.star, r: scene.r, col: scene.col };
  const rng = echo ? (...args) => commissionRng(seed, route.commissionNo, pack.id, ...args) : storyRngForFloor(seed, pack.world, pack.star);
  const expectedRng = (echo ? rng('combat', node.r, node.col, targetId) : eraNodeRng(state, node, 'combat', targetId)).serialize();
  fields(scene.startRng, 'state');
  need(sameData(scene.startRng, expectedRng), 'wrong fight RNG');
  let encounter, assistDef = null;
  if (type === 'normal' || type === 'elite') {
    need(targetId === null, 'scheduled fight with event target');
    const rules = echo ? CUSTOM_DEAL_RULES : ERA_RULES;
    const { internal } = dealFloorFromPacks(composePacks([pack.id], rules), rng, rules);
    encounter = resolveFloorCard(internal.rows[node.r - 1][node.col].card);
  } else {
    need((type === 'event' || type === 'endpoint') && targetId !== null && (leg.transit || targetId === route.rows.at(-1).attack), 'wrong attack target');
    const before = { ...state, activeLeg: { ...leg, scene: leg.transit ? { kind: 'junction' } : { kind: type, r: node.r, col: node.col } } };
    const plan = resolveHamletVerb(before, 'attack', targetId);
    need(plan.allowed, 'unreachable attack origin');
    ({ encounter, assistDef = null } = plan.params.attack);
  }
  const origin = { nodeId, targetId, encounter, assistDef };
  if (runtime) need(sameData(scene.origin, origin), 'changed combat origin');
  list(scene.inputs, 0, Math.min(MAX_ERA_INPUTS - 1, state.revision - legNumber(leg.legId)));
  for (const input of scene.inputs) {
    list(input, 1, 3);
    need(input[0] === 'end' && input.length === 1 || input[0] === 'play' && input.length === 3, 'invalid combat input');
    if (input[0] === 'play') { id(input[1]); nullable(input[2], id); }
  }
  const fight = replayHamletFight({ ...state, activeLeg: { ...leg, scene: { ...scene, origin } } });
  need(fight.combat.phase === COMBAT_PHASES.PLAYER, 'finished combat prefix');
  if (runtime) need(sameData(scene, fight), 'runtime fight differs from replay');
  return fight;
}

// All current claims are checked against their receipts. With an externally
// paged history, wire-only callers can check structure; the session reader
// requires the complete chain and checks provenance across page boundaries.
function auditVisitor(state, baseline, complete) {
  const { activeLeg, lastReturn, base } = state;
  let last, leg, pay = baseline.firstPay, commissionNo = 1;
  let treasury = baseline.base.treasury, campHP = baseline.base.hp;
  const tracks = { ...baseline.base.tracks };
  const guardedTreasury = next => {
    num(next);
    treasury = next;
  };
  function entry(e) {
    need(e.revision > baseline.revision && e.revision <= state.revision, 'audit revision outside campaign');
    if (e.kind === 'loan') {
      need(!leg, 'overlapping or repeated loan');
      leg = { id: e.legId, loans: e.ownedLoans, principal: e.principal, initialPrincipal: e.principal, earned: 0,
        spoils: new Map(), consumed: [], wins: new Set(), commissionClear: null, rares: [] };
      if (complete) { guardedTreasury(treasury - e.principal); need(e.treasuryAfter === treasury, 'loan treasury mismatch'); }
      return;
    }
    if (!Object.hasOwn(e, 'legId')) {
      need(!leg, 'camp receipt during active loan');
      if (complete) {
        guardedTreasury(treasury + (e.kind === 'salvage' ? e.gold : -e.cost));
        need(e.treasuryAfter === treasury, 'camp treasury mismatch');
        if (e.kind === 'aid') campHP += e.heal;
        if (e.kind === 'upgrade') {
          need(e.fromLevel === tracks[e.trackId], 'track upgrade mismatch');
          tracks[e.trackId] = e.toLevel;
        }
      }
      return;
    }
    need(leg ? e.legId === leg.id : !complete, 'receipt outside its leg');
    if (e.kind === 'return') last = e;
    if (!leg) return; // The loan may be on an unavailable sealed page.
    if (e.kind === 'gold') {
      const cost = Math.max(0, -e.amount);
      need(e.fromPrincipal === Math.min(leg.principal, cost) && e.fromEarned <= leg.earned, 'wallet flow mismatch');
      leg.principal -= e.fromPrincipal;
      leg.earned += Math.max(0, e.amount) - e.fromEarned;
      num(leg.earned);
    } else if (e.kind === 'loot') {
      if (e.guaranteed) { if (e.spoil.kind === 'relic') leg.rares.push(e.spoil.relicId); }
      else {
        need(!leg.spoils.has(e.spoil.id), 'reused audit spoil ID');
        leg.spoils.set(e.spoil.id, e.spoil);
      }
    } else if (e.kind === 'consume') {
      if (e.spoilId) {
        need(leg.spoils.delete(e.spoilId), 'consumed unknown spoil');
      } else {
        leg.consumed.push(...e.consumed);
        for (const [key, spoil] of leg.spoils) if (e.consumed.some(item => item.kind === 'card' && spoil.instanceId === item.id)) leg.spoils.delete(key);
      }
    } else if (e.kind === 'upgrade' && e.instanceId) {
      for (const [key, spoil] of leg.spoils) if (spoil.card?.id === e.instanceId) {
        leg.spoils.set(key, { ...spoil, card: { ...spoil.card, upgraded: true } });
      }
    } else if (e.kind === 'win' && ['normal', 'elite'].includes(e.nodeKind)) {
      need(!leg.wins.has(e.nodeId), 'repeated scheduled win');
      leg.wins.add(e.nodeId);
    } else if (e.kind === 'commission-clear') {
      need(!leg.commissionClear && (!complete || e.commissionNo === commissionNo), 'invalid commission sequence');
      leg.commissionClear = e.outcome;
    } else if (e.kind === 'return') {
      const claims = [...e.keptIds, ...e.lostIds];
      need(e.d === leg.wins.size && e.principalReturned === leg.principal && e.principalSpent === leg.initialPrincipal - leg.principal &&
        e.earnedLost + e.earnedReturned - e.firstKilnPay === leg.earned && claims.length === leg.spoils.size &&
        claims.every(id => leg.spoils.has(id)) && sameData(e.consumedIds, leg.consumed.map(item => item.id)), 'return claims mismatch');
      need(!leg.commissionClear || e.reason === leg.commissionClear && e.firstKilnPay === 0, 'invalid commission return');
      if (complete) {
        const emergency = e.reason === 'emergency-recall';
        if (recallReasons.includes(e.reason)) need(e.rate === Math.max(0, safeRetentionRate(e.d, tracks.seal) - (emergency ? EMERGENCY_PENALTY_PP : 0)) &&
          e.keptIds.length <= retreatSpoilCap(e.d, tracks.packs, emergency), 'return exceeds building limits');
        if (e.firstKilnPay) need(!pay, 'repeated first pay');
        pay ||= e.firstKilnPay > 0;
        guardedTreasury(treasury + e.principalReturned + e.earnedReturned);
        campHP = e.hpAfterAid;
        need(e.treasuryAfter === treasury, 'settlement treasury mismatch');
        commissionNo += Number(!!leg.commissionClear);
      }
      leg = undefined;
    }
  }
  function finish() {
    if (complete) {
      need(pay === state.firstPay && commissionNo === state.nextCommissionNo && treasury === base.treasury &&
        campHP === base.hp && sameData(tracks, base.tracks), 'root economy differs from audit');
      need(Boolean(last) === Boolean(lastReturn) && Boolean(leg) === Boolean(activeLeg), 'audit missing active loan or return');
    }
    if (leg) {
      const remaining = [...activeLeg.newCargo, ...activeLeg.upgradeDeltas];
      need(leg.id === activeLeg.legId && sameData(leg.loans, activeLeg.ownedLoans) && leg.initialPrincipal === activeLeg.lockedLoadout.principal &&
        leg.principal === activeLeg.principalLeft && leg.earned === activeLeg.earnedLeft && leg.wins.size === activeLeg.scheduledWinsThisLeg &&
        sameData(leg.consumed, activeLeg.consumedLoans) && sameData(leg.rares, activeLeg.autoVaultedStoryRares) && leg.spoils.size === remaining.length &&
        remaining.every(spoil => sameData(spoil, leg.spoils.get(spoil.id))), 'active claim differs from audit');
    }
    if (last) {
      const { kind, revision, principalSpent, earnedLost, treasuryAfter, ...claim } = last;
      need(sameData(claim, lastReturn), 'lastReturn differs from audit');
      if (complete && !activeLeg) {
        const beforeAid = clearReasons.includes(lastReturn.reason) ? base.maxHP : lastReturn.hpBeforeAid;
        need(lastReturn.hpBeforeAid === beforeAid && lastReturn.hpAfterAid ===
          Math.max(beforeAid, Math.ceil(base.maxHP * FIRST_AID_RATIO)), 'lastReturn HP differs from settlement rules');
      }
    }
  }
  return { entry, finish };
}

const knownCarries = new WeakMap();
function freezeCarry(state) {
  deepFreeze(state);
  knownCarries.set(state.origin.boundary, state);
  return state;
}
function originData(state) {
  if (state.origin?.kind === 'carry5') {
    fields(state.origin, 'kind boundary');
    const { boundary } = state.origin;
    need(safeEra(boundary) && ['campaignId', 'seed', 'heroId'].every(key => boundary[key] === state[key]) &&
      boundary.revision <= state.revision, 'invalid carry origin');
    return knownCarries.get(boundary) ?? freezeCarry(projectEra(deserializeEra(JSON.stringify(boundary))));
  }
  fields(state.origin, 'kind'); need(state.origin.kind === 'fresh', 'unknown origin');
  return createHamlet(state);
}
function native(state, runtime, { readPage, maxPageBytes = HAMLET_LEDGER_PAGE_LIMIT, chain = false } = {}) {
  fields(state, 'schema rules mode origin campaignId seed heroId revision stars base chronicleLedger districtUses firstPay nextCommissionNo openCommission activeLeg lastReturn ledgerHead');
  need(state.schema === HAMLET_SCHEMA && state.rules === HAMLET_RULES && state.mode === HAMLET_MODE, 'wrong schema, rules or mode');
  const hero = getHeroClass(state.heroId);
  need(hero && validCampaignId(state.campaignId) && validWorldSeed(state.seed), 'invalid campaign identity');
  revision(state.revision);
  const baseline = originData(state);
  fields(state.stars, worlds.join(' ')); worlds.forEach(world => num(state.stars[world], 0, 6));
  baseData(state.base, hero);
  need(state.base.maxHP >= baseline.base.maxHP, 'lost maximum HP');
  flag(state.firstPay);
  num(state.nextCommissionNo, 1, state.revision + 1);
  chronicleData(state, baseline);
  const { ledgerHead: head, lastReturn, base, activeLeg } = state;
  headShape(head);
  num(head.pageCount, 0, state.revision * 64);
  if (lastReturn !== null) {
    fields(lastReturn, returnFields);
    returnData(lastReturn, base.maxHP, base.tracks);
    need(legNumber(lastReturn.legId) < state.revision && (!activeLeg || legNumber(lastReturn.legId) < legNumber(activeLeg.legId)) &&
      (!lastReturn.firstKilnPay || state.firstPay), 'invalid last return order');
  }
  const audit = auditVisitor(state, baseline, chain || !head.pageCount);
  if (chain) {
    need(!head.pendingEntries.length || utf8(JSON.stringify({ ...pageHeader(state.campaignId, head.pageCount, head.headDigest),
      entries: head.pendingEntries, digest: dummyDigest })) <= maxPageBytes, 'unsealed pending ledger');
    readChain(head, state.campaignId, readPage, maxPageBytes, audit.entry);
  } else head.pendingEntries.forEach(audit.entry);
  audit.finish();
  if (state.revision === baseline.revision) need(sameData(state, baseline), 'changed initial campaign');
  if (!activeLeg) return state;
  const scene = sceneData(state, activeData(state), runtime);
  return runtime || scene.kind !== 'fight' ? state : { ...state, activeLeg: { ...activeLeg, scene } };
}

function snapshotOf(state) {
  if (state.activeLeg?.scene?.kind !== 'fight') return JSON.stringify(state);
  const { combat, sidecar, origin, ...scene } = state.activeLeg.scene;
  const { nodeId, targetId } = origin;
  return JSON.stringify({ ...state, activeLeg: { ...state.activeLeg, scene: { ...scene, origin: { nodeId, targetId } } } });
}
function checkedSnapshot(state) {
  data(state);
  const snapshot = sized(snapshotOf(state), HAMLET_SNAPSHOT_LIMIT);
  native(state, true);
  return snapshot;
}
export function validateHamlet(state) {
  checkedSnapshot(state);
  return state;
}
export const serializeHamlet = checkedSnapshot;
function loadHamlet(raw, options) {
  data(raw);
  const state = deepFreeze(native(raw, false, options));
  // Only validated, deeply immutable boundaries are retained across commands.
  if (state.origin.kind === 'carry5' && !knownCarries.has(state.origin.boundary)) {
    knownCarries.set(state.origin.boundary, deepFreeze(projectEra(state.origin.boundary)));
  }
  return state;
}
export function deserializeHamlet(snapshot) {
  return loadHamlet(JSON.parse(sized(snapshot, HAMLET_SNAPSHOT_LIMIT)));
}
export function decodeWorldsV6Snapshot(snapshot, { readPage, maxPageBytes } = {}) {
  const raw = JSON.parse(sized(snapshot, HAMLET_SNAPSHOT_LIMIT));
  if (raw?.schema === HAMLET_SCHEMA) return { state: loadHamlet(raw, { readPage, maxPageBytes, chain: true }) };
  data(raw);
  const { state, ...rest } = decodeWorldsV5Snapshot(snapshot);
  return { state: wrap(state), ...rest };
}
