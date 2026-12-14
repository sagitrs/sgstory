import { LEGACY_DIG_PRINTING, SABOTEUR_DIG_PRINTING, minigamePrinting } from '../worlds/minigame-printings.js';

export const G1c = 'kiln-cup-duel/1';
export const P1 = 'minigame/kiln-cup-duel/v1';
export const G2c = 'kiln-cup-duel/2';
export const P2 = 'minigame/kiln-cup-duel/v2';

function conflict() {
  throw new TypeError('cupVersionConflict');
}

function verifiedPair(gameId, printingId) {
  const printing = minigamePrinting(printingId);
  if (printing?.id !== printingId || printing.gameId !== gameId) conflict();
  return Object.freeze({ gameId, printingId });
}

export const CUP_V1 = verifiedPair(G1c, P1);
export const CUP_V2 = verifiedPair(G2c, P2);
const cups = [CUP_V1, CUP_V2];

export const isCupGameId = id => id === G1c || id === G2c;
export const isCupPrintingId = id => id === P1 || id === P2;
export const cupPairForGameId = gameId => cups.find(pair => pair.gameId === gameId) ?? conflict();
export const cupPairForPrintingId = printingId => cups.find(pair => pair.printingId === printingId) ?? conflict();

// Read descriptors only, so a caller's getter cannot supply or change a field.
function field(record, key) {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value') || descriptor.value === undefined) conflict();
  return descriptor.value;
}

function fields(record, keys) {
  if (!record || typeof record !== 'object') conflict();
  try {
    const proto = Object.getPrototypeOf(record);
    if (Array.isArray(record) || (proto !== null && proto !== Object.prototype) ||
        Reflect.ownKeys(record).length !== keys.length) conflict();
    return keys.map(key => field(record, key));
  } catch {
    // Reflection itself can fail for a revoked proxy or a throwing trap.
    conflict();
  }
}

// Preserve catalog or subset order. Never add a ticket to a cup-free pool.
export function replaceCupInPrintings(printings, gameId) {
  const replacement = minigamePrinting(cupPairForGameId(gameId).printingId);
  if (!Array.isArray(printings) || Reflect.ownKeys(printings).length !== printings.length + 1) conflict();
  const seen = new Set(), result = [];
  for (let i = 0; i < printings.length; i++) {
    const printing = field(printings, i);
    if (!printing || typeof printing !== 'object') conflict();
    const id = field(printing, 'id');
    if (minigamePrinting(id) !== printing || printing.kind !== 'event') conflict();
    const cup = isCupPrintingId(id);
    const slot = cup ? P1 : id === LEGACY_DIG_PRINTING ? SABOTEUR_DIG_PRINTING : id;
    if (seen.has(slot)) conflict();
    seen.add(slot);
    result.push(cup ? replacement : printing);
  }
  return result;
}

function candidates(host, schema, rules, cupGameId, opening) {
  if (host === 'story') {
    if ((schema === 'worlds/8' && rules === 'traveler-jobs/1') ||
        (schema === 'worlds/9' && rules === 'arc/1')) return cupGameId === null ? [CUP_V1] : conflict();
    if (schema === 'worlds/10' && rules === 'arc/2') return [cupPairForGameId(cupGameId)];
  }
  if (host === 'sandbox') {
    if ((schema === 'custom/3' && rules === 'sandbox-deal/1') ||
        (schema === 'custom/4' && rules === 'sandbox-job-mix/1')) return cupGameId === null ? [CUP_V1] : conflict();
    if ((schema === 'custom/5' && rules === 'sandbox-deal/2') ||
        (schema === 'custom/6' && rules === 'sandbox-job-mix/2')) return [cupPairForGameId(cupGameId)];
  }
  if (host === 'tavern' && schema === 'tavern/1' && rules === 'starter/1' && cupGameId === null) {
    return opening === null ? [CUP_V2] : cups;
  }
  conflict();
}

export function resolveCupVersion(input) {
  const [host, root, opening, sourceId] = fields(input, ['host', 'rules', 'opening', 'sourceId']);
  const [schema, rules, cupGameId] = fields(root, ['schema', 'rules', 'cupGameId']);
  let matches = candidates(host, schema, rules, cupGameId, opening);
  if (opening !== null) {
    const [gameId, printingId] = fields(opening, ['gameId', 'printingId']);
    matches = matches.filter(pair => pair.gameId === gameId && pair.printingId === printingId);
  }
  matches = matches.filter(({ printingId }) => {
    if (host === 'story') return sourceId === 'kiln:year0';
    if (host === 'sandbox') return sourceId === printingId || (sourceId === null && opening === null);
    return sourceId === `tavern/${printingId}`;
  });
  if (matches.length !== 1) conflict();
  return matches[0];
}
