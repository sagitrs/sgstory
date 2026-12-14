import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CUP_V1, CUP_V2, G1c, G2c, P1, P2, cupPairForGameId, cupPairForPrintingId,
  isCupGameId, isCupPrintingId, replaceCupInPrintings, resolveCupVersion,
} from '../../src/engine/cup-version.js';
import { LEGACY_DIG_PRINTING, MINIGAME_PRINTINGS, minigamePrinting } from '../../src/worlds/minigame-printings.js';

const rejects = fn => assert.throws(fn, { name: 'TypeError', message: 'cupVersionConflict' });
const kiln = 'kiln:year0';
const tavern1 = 'tavern/' + P1, tavern2 = 'tavern/' + P2;
const pairs = [CUP_V1, CUP_V2];

test('canonical frozen pairs and strict lookups agree with both catalog entries', () => {
  assert.deepEqual([G1c, P1, G2c, P2], [
    'kiln-cup-duel/1', 'minigame/kiln-cup-duel/v1', 'kiln-cup-duel/2', 'minigame/kiln-cup-duel/v2',
  ]);
  assert.deepEqual(pairs, [{ gameId: G1c, printingId: P1 }, { gameId: G2c, printingId: P2 }]);
  for (const pair of pairs) {
    const { gameId, printingId } = pair;
    assert.ok(Object.isFrozen(pair));
    assert.equal(minigamePrinting(printingId).gameId, gameId);
    assert.equal(cupPairForGameId(gameId), pair);
    assert.equal(cupPairForPrintingId(printingId), pair);
    assert.equal(isCupGameId(gameId), true);
    assert.equal(isCupPrintingId(printingId), true);
  }
  const invalid = [null, undefined, {}, Symbol(), 'kiln-cup-duel/3', 'toString', [G1c], [P1]];
  for (const id of [...invalid, P1, P2]) {
    assert.equal(isCupGameId(id), false);
    rejects(() => cupPairForGameId(id));
  }
  for (const id of [...invalid, G1c, G2c]) {
    assert.equal(isCupPrintingId(id), false);
    rejects(() => cupPairForPrintingId(id));
  }
});

// Enumerate accepted (cupGameId, opening, sourceId, result) tuples independently
// of the resolver. Every other combination in the matrix must fail closed.
const story1 = [[null, null, kiln, CUP_V1], [null, CUP_V1, kiln, CUP_V1]];
const story2 = pairs.flatMap(pair => [[pair.gameId, null, kiln, pair], [pair.gameId, pair, kiln, pair]]);
const sandbox1 = [[null, null, null, CUP_V1], [null, null, P1, CUP_V1], [null, CUP_V1, P1, CUP_V1]];
const sandbox2 = pairs.flatMap(pair => [
  [pair.gameId, null, null, pair], [pair.gameId, null, pair.printingId, pair],
  [pair.gameId, pair, pair.printingId, pair],
]);
const tavern = [[null, null, tavern2, CUP_V2], [null, CUP_V1, tavern1, CUP_V1], [null, CUP_V2, tavern2, CUP_V2]];
const rows = [
  ['story', 'worlds/8', 'traveler-jobs/1', story1],
  ['story', 'worlds/9', 'arc/1', story1],
  ['story', 'worlds/10', 'arc/2', story2],
  ['sandbox', 'custom/3', 'sandbox-deal/1', sandbox1],
  ['sandbox', 'custom/4', 'sandbox-job-mix/1', sandbox1],
  ['sandbox', 'custom/5', 'sandbox-deal/2', sandbox2],
  ['sandbox', 'custom/6', 'sandbox-job-mix/2', sandbox2],
  ['tavern', 'tavern/1', 'starter/1', tavern],
];
const openings = [null, ...pairs, { gameId: G1c, printingId: P2 }, { gameId: G2c, printingId: P1 },
  { gameId: 'unknown', printingId: P1 }, { gameId: G2c, printingId: 'unknown' }];
for (const [host, schema, rules, accepted] of rows) {
  test(`${host} ${schema} ${rules} accepts exactly ${accepted.length} combinations`, () => {
    let count = 0;
    for (const cupGameId of [null, G1c, G2c, 'unknown']) {
      for (const opening of openings) {
        for (const sourceId of [null, kiln, P1, P2, tavern1, tavern2, 'kiln:year20', tavern1 + '/', '']) {
          const input = { host, rules: { schema, rules, cupGameId }, opening: opening && { ...opening }, sourceId };
          const expected = accepted.find(([g, o, s]) => g === cupGameId && o === opening && s === sourceId);
          if (expected) {
            assert.equal(resolveCupVersion(input), expected[3]);
            count++;
          } else rejects(() => resolveCupVersion(input));
        }
      }
    }
    assert.equal(count, accepted.length);
  });
}

test('host, schema and rules must belong to the same row', () => {
  for (const [host, schema, rules, accepted] of rows) {
    for (const [cupGameId, opening, sourceId] of accepted) {
      const input = { host, rules: { schema, rules, cupGameId }, opening, sourceId };
      for (const [otherHost, otherSchema, otherRules] of [...rows, ['other', 'worlds/7', 'unknown']]) {
        if (host !== otherHost) rejects(() => resolveCupVersion({ ...input, host: otherHost }));
        if (schema !== otherSchema) rejects(() => resolveCupVersion({ ...input, rules: { ...input.rules, schema: otherSchema } }));
        if (rules !== otherRules) rejects(() => resolveCupVersion({ ...input, rules: { ...input.rules, rules: otherRules } }));
      }
    }
  }
});

const valid = { host: 'sandbox', rules: { schema: 'custom/5', rules: 'sandbox-deal/2', cupGameId: G2c },
  opening: CUP_V2, sourceId: P2 };

test('accepts frozen null-prototype records without modifying them', () => {
  const record = data => Object.freeze(Object.assign(Object.create(null), data));
  assert.equal(resolveCupVersion(record({ ...valid, rules: record(valid.rules), opening: record(valid.opening) })), CUP_V2);
});

for (const level of ['input', 'rules', 'opening']) {
  test(`${level} requires exactly the enumerable own data fields and never invokes accessors`, () => {
    const original = level === 'input' ? valid : valid[level];
    const reject = value => rejects(() => resolveCupVersion(level === 'input' ? value : { ...valid, [level]: value }));
    let reads = 0;
    const get = () => { reads++; };
    for (const value of [undefined, false, 1, 'x', [], () => {}, Object.assign(Object.create({}), original),
      Object.assign(new Date(), original),
      new Proxy(original, { ownKeys() { throw new Error('unreadable'); } }), { ...original, extra: null }, { ...original, [Symbol()]: true },
      Object.defineProperty({ ...original }, 'hidden', { get })]) reject(value);
    if (level !== 'opening') reject(null);
    for (const key of Object.keys(original)) {
      const missing = { ...original };
      delete missing[key];
      reject(missing);
      for (const value of [undefined, 0, true, Symbol(), [original[key]], new String(original[key])]) {
        reject({ ...original, [key]: value });
      }
      reject(Object.defineProperty({ ...missing }, key, { value: original[key] }));
      reject(Object.defineProperty({ ...missing }, key, { enumerable: true, get }));
      reject(Object.defineProperty({ ...missing }, key, { enumerable: true, set() {} }));
    }
    assert.equal(reads, 0);
  });
}

test('replacement preserves catalog order, identity of other entries and cup-free subsets', () => {
  const [forge, classic, dig] = MINIGAME_PRINTINGS;
  const modern = minigamePrinting(P2);
  const updated = replaceCupInPrintings(MINIGAME_PRINTINGS, G2c);
  assert.notEqual(updated, MINIGAME_PRINTINGS);
  assert.equal(updated[0], forge);
  assert.equal(updated[1], modern);
  assert.equal(updated[2], dig);
  assert.deepEqual(replaceCupInPrintings(updated, G1c), [forge, classic, dig]);
  assert.deepEqual(updated, [forge, modern, dig]);
  for (const list of [[], [dig, forge], [modern, dig]]) {
    const result = replaceCupInPrintings(Object.freeze(list), G2c);
    assert.notEqual(result, list);
    assert.deepEqual(result, list);
  }
  assert.ok(Object.isFrozen(MINIGAME_PRINTINGS));
  assert.equal(MINIGAME_PRINTINGS[1], minigamePrinting(P1));
  assert.deepEqual(MINIGAME_PRINTINGS, [forge, classic, dig]);
});

test('replacement rejects duplicates, both versions of one game, malformed or hidden entries', () => {
  const [forge, classic, dig] = MINIGAME_PRINTINGS;
  for (const list of [null, {}, [forge, forge], [classic, classic], [classic, minigamePrinting(P2)],
    [dig, minigamePrinting(LEGACY_DIG_PRINTING)], [null], [P1], [{ ...classic, kind: 'enemy' }],
    [{ ...classic, gameId: G2c }], [{ ...forge, id: 'unknown' }], Array(1),
    Object.defineProperty([], '0', { value: classic }), Object.assign([classic], { extra: true }),
    Object.defineProperty([], '0', { enumerable: true, get() { assert.fail(); } })]) {
    rejects(() => replaceCupInPrintings(list, G2c));
  }
  rejects(() => replaceCupInPrintings([], P2));
});
