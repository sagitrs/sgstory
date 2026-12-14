import assert from 'node:assert/strict';
import test from 'node:test';
import { receiptHash } from '../../src/engine/arc-journal-v2.js';
import { CUP_V1, CUP_V2, G1c, G2c, P1 } from '../../src/engine/cup-version.js';
import { canAcquire, canOffer } from '../../src/engine/job-policy.js';
import { cupPrize } from '../../src/engine/kiln-cup-duel.js';
import { minigameRng } from '../../src/engine/minigames.js';
import { towerCupPrize, towerMinigameEntry, withArcPorts, withoutArcPorts } from '../../src/engine/tower-run.js';
import { dispatchTraveler, resolveTravelerVerb, travelerTowerView } from '../../src/engine/traveler-run.js';
import { countEraCurses } from '../../src/worlds/era-items.js';
import { getTravelerJob } from '../../src/worlds/traveler-jobs.js';
import { recallCommand } from '../fixtures/forge-overheat.js';
import { mouthDoor } from '../fixtures/kiln-cup-duel.js';
import { step } from '../fixtures/traveler-policy.js';

const bind = (actor, pair = CUP_V2, xpStart = 0) => withArcPorts(actor,
  Object.freeze({ rules: 'arc/2', cup: Object.freeze({ ...pair, xpStart }) }));
const scene = state => state.activeLeg.scene;
const receipts = state => state.ledgerHead.pendingEntries.at(-1).receipts;
const command = ({ campaignId, revision }, verbId, entityId = null) =>
  ({ campaignId, revision, type: 'VERB', verbId, entityId });

function play(actor, verb, entity = null) {
  const quote = resolveTravelerVerb(actor, verb, entity);
  assert.equal(quote.allowed, true, quote.reasonKey);
  assert.deepEqual(quote.command, command(actor, verb, entity));
  return dispatchTraveler(actor, quote.command);
}

function reject(actor, verb, entity = null) {
  assert.equal(resolveTravelerVerb(actor, verb, entity).allowed, false);
  assert.throws(() => dispatchTraveler(actor, command(actor, verb, entity)));
}

const open = seed => play(bind(mouthDoor(seed).door), 'mg-start', G2c);
function rounds(state, count) {
  for (let i = 0; i < count; i++) state = play(play(state, 'mg-cup-lock'), 'mg-cup-take', '0');
  return state;
}

test('both versions use the classic F21 door salt and only their own prize salt', () => {
  const { door } = mouthDoor(0);
  const source = 'kiln:year0', r = 6;
  const job = getTravelerJob(door.equippedJobId);
  const cards = job.jobCards.filter(card => canOffer(job.id, { kind: 'event', worldId: 'kiln' }, card));
  for (let seed = 0; seed < 32; seed++) {
    const expected = minigameRng(G1c, { seed, source, r, col: 0 }, 'door').nextInt(0, 1);
    for (const col of [0, 1]) {
      const actor = { ...door, seed, activeLeg: { ...door.activeLeg, scene: { ...scene(door), col } } };
      for (const [state, gameId] of [[actor, G1c], [withArcPorts(actor, {}), G1c], [bind(actor, CUP_V1), G1c], [bind(actor), G2c]]) {
        const tower = travelerTowerView(state);
        assert.equal(towerMinigameEntry(tower), col === expected ? gameId : null);
        if (col === expected) assert.deepEqual(towerCupPrize(tower),
          cupPrize(cards, minigameRng(gameId, { seed, source, r, col }, 'reward/class')));
      }
    }
  }
  for (const patch of [{ peaceful: true }, { transit: true }, { routeKind: 'commission' }, { routeId: 'kiln:year10' }]) {
    assert.equal(towerMinigameEntry(bind({ ...door, activeLeg: { ...door.activeLeg, ...patch } })), null);
  }
});

test('arc/2 requires a matching pair, valid opening XP and consistent accepted opening', () => {
  const { door } = mouthDoor(0);
  const cup = { ...CUP_V2, xpStart: 0 };
  for (const ports of [{ rules: 'arc/2' }, { rules: 'arc/1', cup }, { cup: null }, { cup: CUP_V2 },
    { cup: { ...cup, printingId: P1 } }, { cup: { ...cup, extra: true } },
    ...[null, -1, 1.5, 101].map(xpStart => ({ cup: { ...cup, xpStart } }))]) {
    const actor = withArcPorts(door, ports);
    assert.throws(() => towerMinigameEntry(travelerTowerView(actor)), /cupVersionConflict/);
    reject(actor, 'mg-start', G2c);
  }
  const actor = play(withArcPorts(door, { cup: { ...cup, xpStart: 40 } }), 'mg-start', G2c);
  assert.equal(scene(actor).view.playerMaxTipsy, 17);
  const plain = withoutArcPorts(actor);
  assert.deepEqual(Object.getOwnPropertySymbols(plain), []);
  assert.equal(Object.hasOwn(plain, 'cup'), false);
  for (const invalid of [plain, bind(plain, CUP_V1), bind(plain, CUP_V2, 41)]) {
    reject(invalid, 'mg-cup-lock');
    reject(invalid, 'mg-forfeit');
    assert.throws(() => step(invalid, recallCommand(invalid)));
  }
  assert.equal(scene(play(bind(plain, CUP_V2, 40), 'mg-cup-lock')).phase, 'play');
});

test('arc10-done r34–42 matches the locked gold then minigame receipt digest', () => {
  const { door, col } = mouthDoor(0);
  assert.equal(col, 1);
  // Match the Arc command clock at the event. Traveler alone counts automatic steps.
  const actor = bind({ ...door, campaignId: 'arc-fixture', revision: 34 });
  const before = actor.activeLeg.earnedLeft;
  const table = play(actor, 'mg-start', G2c);
  assert.deepEqual(scene(table).view.prize, towerCupPrize(travelerTowerView(actor)));
  const claim = rounds(table, 3);
  const { playerTipsy, keeperTipsy, prize, choices } = scene(claim).view;
  assert.deepEqual([scene(claim).phase, playerTipsy, keeperTipsy], ['claim', 2, 17]);
  assert.deepEqual(choices['mg-claim'], [prize.id, 'gold']);
  assert.equal(claim.activeLeg.earnedLeft, before);
  assert.deepEqual(receipts(claim), []);
  const wrong = getTravelerJob('rogue').jobCards.find(card => card.rarity === 'common');
  assert.equal(canAcquire('warrior', { kind: 'event', worldId: 'kiln' }, wrong), false);
  for (const id of [wrong.id, 'skip', 'card-1', null]) reject(claim, 'mg-claim', id);
  const done = play(claim, 'mg-claim', 'gold');
  assert.equal(done.activeLeg.earnedLeft, before + 12);
  const entries = receipts(done).map(data => ({ source: 'tower', kind: data.kind, data }));
  assert.deepEqual(entries.map(entry => entry.kind), ['gold', 'minigame']);
  assert.equal(entries[1].data.xpGain, 2);
  assert.equal(receiptHash(entries), 'e0d9d42c0d543b00e59a9f0eef14340dfa12cc0911f6f4f292194d2f9633e641');
  reject(done, 'mg-claim', 'gold');
});

test('only legal string commands advance each table, including targeted and untargeted cards', () => {
  const { door } = mouthDoor(0);
  reject(door, 'mg-start', G2c);
  reject(bind(door), 'mg-start', G1c);
  const classic = play(door, 'mg-start', G1c);
  assert.deepEqual(scene(play(bind(door, CUP_V1, 100), 'mg-start', G1c)), scene(classic));
  for (const [verb, id] of [['mg-cup-lock'], ['mg-cup-reroll'], ['mg-cup-card', '0-x'], ['mg-cup-take', '0']]) {
    reject(classic, verb, id);
  }
  play(classic, 'mg-drink', 'keeper');
  const table = open(0);
  for (const [verb, id] of [['mg-start', G2c], ['mg-drink', 'keeper'], ['mg-trick', 'nose'], ['mg-cup-lock', '0'],
    ['mg-cup-take', '0'], ['mg-claim', 'gold'], ['mg-forfeit', 'x']]) reject(table, verb, id);
  const rerolled = play(table, 'mg-cup-reroll');
  assert.equal(scene(rerolled).view.rerolled, true);
  reject(rerolled, 'mg-cup-reroll');
  const lock = command(table, 'mg-cup-lock');
  assert.throws(() => dispatchTraveler(rerolled, lock), /stale/);
  for (const patch of [{ selection: {} }, { selection: undefined }, { confirmed: false }, { confirmed: true }]) {
    assert.throws(() => dispatchTraveler(table, { ...lock, ...patch }));
  }
  let reads = 0;
  assert.throws(() => dispatchTraveler(table, { ...lock, get entityId() { reads++; return null; } }));
  assert.equal(reads, 0);
  const locked = play(rounds(table, 1), 'mg-cup-lock');
  for (const slot of [0, 1, 2, '3', '00', null]) reject(locked, 'mg-cup-take', slot);
  for (const target of ['0-x', '4-1', '5-0', '0-3', '0', 0]) reject(locked, 'mg-cup-card', target);
  assert.equal(scene(play(locked, 'mg-cup-card', '0-0')).view.cups[0].mark, 'moon');
  assert.equal(scene(play(locked, 'mg-cup-card', '1-x')).phase, 'pick');
});

test('keeper 19 pays the six gold bonus on either choice, with one actual common on card claim', () => {
  const claim = rounds(open(63), 5);
  const { prize, keeperTipsy } = scene(claim).view;
  assert.equal(keeperTipsy, 19);
  assert.equal(prize.rarity, 'common');
  for (const [id, gold, cards] of [['gold', 18, 0], [prize.id, 6, 1]]) {
    const done = play(claim, 'mg-claim', id);
    assert.equal(done.activeLeg.earnedLeft, claim.activeLeg.earnedLeft + gold);
    assert.equal(done.activeLeg.deck.length, claim.activeLeg.deck.length + cards);
    assert.equal(done.activeLeg.newCargo.length, claim.activeLeg.newCargo.length + cards);
    if (cards) assert.equal(done.activeLeg.newCargo.at(-1).card.cardId, prize.id);
    assert.equal(receipts(done).at(-1).gold, gold);
    assert.equal(receipts(done).filter(entry => entry.kind === 'minigame').length, 1);
  }
});

test('draw, points loss and passout settle automatically, hungover counts distinct fights', () => {
  for (const [seed, count, outcome, gold] of [[14, 5, 'draw', 4], [647, 9, 'points-loss', 0], [1, 4, 'passout', 0]]) {
    const table = open(seed);
    const done = rounds(table, count);
    assert.equal(scene(done).kind, 'map');
    assert.equal(done.activeLeg.earnedLeft, table.activeLeg.earnedLeft + gold);
    assert.equal(receipts(done).at(-1).outcome, outcome);
    if (outcome !== 'passout') {
      assert.deepEqual(done.base.curses, table.base.curses);
      continue;
    }
    const [curse] = done.base.curses;
    assert.deepEqual([curse.cardId, curse.combatsRemaining], ['hungover', 2]);
    const first = countEraCurses(done.activeLeg.deck, 'fight-1').deck;
    assert.equal(first.find(card => card.id === curse.id).combatsRemaining, 1);
    assert.deepEqual(countEraCurses(first, 'fight-1').deck, first);
    assert.equal(countEraCurses(first, 'fight-2').deck.some(card => card.id === curse.id), false);
  }
});

test('forfeit and recall before or after winning settle once without gold, XP or curse', () => {
  const table = open(0);
  for (const state of [rounds(table, 1), rounds(table, 3)]) {
    for (const done of [play(state, 'mg-forfeit'), step(state, recallCommand(state))]) {
      const entries = receipts(done).filter(entry => entry.kind === 'minigame');
      assert.equal(entries.length, 1);
      const [{ outcome, gold, xpGain }] = entries;
      assert.deepEqual([outcome, gold, xpGain], ['forfeit', 0, 0]);
      assert.deepEqual(done.base.curses, []);
    }
  }
});
