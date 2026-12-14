import { LEGACY_DIG_PRINTING, minigamePrinting, SABOTEUR_DIG_PRINTING } from '../worlds/minigame-printings.js';
import { createRng } from './rng.js';
import { array, check, deepFreeze, shape, unique } from './types.js';
import { validWorldSeed } from './world-expedition.js';
import { ENCOUNTER_CATALOG_VERSION, ENCOUNTER_KINDS, encounterEndpoint, encounterPrinting,
  resolveEncounterPrinting } from '../worlds/encounter-catalog.js';
import { encounterPreset } from '../worlds/encounter-presets.js';

export const SANDBOX_SCHEMA = 'custom/3';
export const SANDBOX_DEAL_RULES = 'sandbox-deal/1';
export const SANDBOX_SCHEMA_V2 = 'custom/5';
export const SANDBOX_DEAL_RULES_V2 = 'sandbox-deal/2';
export const isSandboxDealSchema = schema => schema === SANDBOX_SCHEMA || schema === SANDBOX_SCHEMA_V2;
const path = 'sandbox deal';
const need = (ok, reason) => check(ok, path, reason);

export function instantPlaytestPrinting(pool) {
  if (!pool || typeof pool !== 'object' || Reflect.ownKeys(pool).length !== ENCOUNTER_KINDS.length ||
      !ENCOUNTER_KINDS.every(kind => Object.hasOwn(pool, kind) && Array.isArray(pool[kind]) &&
        pool[kind].length === Number(kind === 'event'))) return null;
  return minigamePrinting(pool.event[0]) ?? null;
}

export function normalizeSandboxPool(pool, { canonical = false, instantPlaytest = false } = {}) {
  shape(pool, ENCOUNTER_KINDS, [], path);
  need(!(Array.isArray(pool.event) && pool.event.includes(LEGACY_DIG_PRINTING) &&
    pool.event.includes(SABOTEUR_DIG_PRINTING)), 'multiple mining versions');
  const instant = instantPlaytest && instantPlaytestPrinting(pool);
  need(!instantPlaytest || instant, 'invalid instant playtest pool');
  return deepFreeze(Object.fromEntries(ENCOUNTER_KINDS.map(kind => {
    const ids = pool[kind];
    array(ids, path, !instant && (kind === 'normal' || kind === 'boss') ? 1 : 0);
    need(Reflect.ownKeys(ids).length === ids.length + 1, 'unexpected pool array field');
    unique(ids, path);
    need(ids.every(id => encounterPrinting(id)?.kind === kind), 'unknown or wrong-kind printing');
    need(!canonical || ids.every((id, i) => i === 0 || ids[i - 1] < id), 'noncanonical printing order');
    return [kind, canonical ? [...ids] : [...ids].sort()];
  })));
}

export function sandboxPoolFromPreset(id) {
  const preset = encounterPreset(id);
  need(preset, 'unknown floor preset');
  return deepFreeze(Object.fromEntries(ENCOUNTER_KINDS.map(kind =>
    [kind, preset.printingIds.filter(id => encounterPrinting(id).kind === kind).sort()])));
}

// The release rules change independently of the original deal stream.
export function sandboxRng(seed) {
  need(validWorldSeed(seed), 'invalid seed');
  return (...domain) => createRng(JSON.stringify([SANDBOX_DEAL_RULES, ENCOUNTER_CATALOG_VERSION, seed, ...domain]));
}

// Keep ordering independent of how many sources supply a given face. In
// particular, adding another printing of a face does not move its ticket.
function faceTickets(ids) {
  const byFace = new Map();
  for (const id of ids) {
    const printing = encounterPrinting(id);
    if (!byFace.has(printing.faceId)) byFace.set(printing.faceId, []);
    byFace.get(printing.faceId).push(printing);
  }
  return [...byFace.keys()].sort().map(faceId => ({ faceId, printings: byFace.get(faceId) }));
}

function bag(tickets, rng, domain) {
  let cards = [], index = 0, offset = 0;
  return () => {
    if (offset === cards.length) {
      cards = rng(domain, index++).shuffle(tickets);
      offset = 0;
    }
    return cards[offset++];
  };
}

const oneStarFaces = new Set(sandboxPoolFromPreset('f21-1').event.map(id => encounterPrinting(id).faceId));
function splitDoors(tickets, rng) {
  const deck = rng('doors');
  if (tickets.length !== oneStarFaces.size || !tickets.every(ticket => oneStarFaces.has(ticket.faceId))) {
    const cards = deck.shuffle(tickets).slice(0, 4);
    return cards.length === 2 ? [cards.slice(0, 1), cards.slice(1)] : [cards.slice(0, 2), cards.slice(2)];
  }
  const event = id => tickets.find(ticket => resolveEncounterPrinting(ticket.printings[0]).id === id);
  const [daughter, ironback] = deck.shuffle([event('two-wanderers'), event('monument-of-patches')]);
  const [bardin, mira] = deck.shuffle([event('last-manual'), event('orphan-hearth')]);
  return [deck.shuffle([daughter, bardin]), deck.shuffle([ironback, mira])];
}

const quiet = deepFreeze({ en: 'Quiet passage', 'zh-CN': '平静路段' });
const hiddenDoor = deepFreeze({ en: '?', 'zh-CN': '?' });

export function dealSandbox(pool, seed) {
  pool = normalizeSandboxPool(pool);
  const rng = sandboxRng(seed);
  const resolve = ({ faceId, printings }, kind, r, col) => rng('printing', kind, r, col, faceId).pick(printings);
  const boss = resolve(rng('boss').pick(faceTickets(pool.boss)), 'boss', 11, 0);
  const contract = encounterEndpoint(boss);
  const normal = bag(faceTickets(pool.normal), rng, 'normal-bag');
  const elite = bag(faceTickets(pool.elite), rng, 'elite-bag');
  const [doorsA, doorsB] = splitDoors(faceTickets(pool.event), rng);
  const encounter = (kind, ticket) => [kind, ticket];
  const fork = () => [encounter('normal', normal()), ...(pool.elite.length ? [encounter('elite', elite())] : [])];
  const events = doors => doors.length ? doors.map(ticket => encounter('event', ticket)) : [['move']];
  const layout = [[encounter('normal', normal())], fork(), events(doorsA), [['shop']], [encounter('normal', normal())],
    events(doorsB), fork(), [['rest']], [encounter('normal', normal())], [['rest']], [['endpoint']]];
  const id = (r, col) => `sandbox:${r}:${col}`;
  const rows = layout.map((row, index) => row.map(([type, ticket], col) => {
    const r = index + 1;
    return { id: id(r, col), r, col, type, card: type === 'endpoint' ? boss : ticket ? resolve(ticket, type, r, col) : null,
      next: layout[index + 1]?.map((_, i) => id(r + 1, i)) ?? [],
      ...(type === 'move' && { title: quiet }) };
  }));
  const visible = rows.map(row => row.map(node => {
    if (node.type !== 'event') return node;
    const { card, ...door } = node;
    return { ...door, title: hiddenDoor };
  }));
  const delivery = { itemId: contract.itemId, price: contract.price, tributeBase: contract.tribute };
  return deepFreeze({ rules: SANDBOX_DEAL_RULES, pool, boss, contract, delivery,
    internal: { rows, nodes: rows.flat() }, playerVisible: { rows: visible, nodes: visible.flat(), boss, contract } });
}
