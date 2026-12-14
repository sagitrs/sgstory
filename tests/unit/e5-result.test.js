import assert from 'node:assert/strict';
import test from 'node:test';
import { DWARVEN_VEIN_DIG_V2 as dig } from '../../src/engine/dwarven-vein-dig.js';
import { FORGE_OVERHEAT as forge } from '../../src/engine/forge-overheat.js';
import { KILN_CUP_DUEL as legacyCup } from '../../src/engine/kiln-cup-duel.js';
import { KILN_CUP_DUEL_V2 as cup } from '../../src/engine/pantheon-cup-duel.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { tavernBadgesProjection, tableResult } from '../../src/ui/table-result.js';
import { PANTHEON_CUP_PRINTING, SABOTEUR_DIG_PRINTING, minigamePrinting } from '../../src/worlds/minigame-printings.js';

// Reference fixtures from the designer's E5 pack, pinned verbatim.
const doneFixture = {"schema":"tavern/1","revision":16,"ledger":{"forge-overheat/1":{"played":0,"finished":0,"abandoned":0,"wins":0,"perfects":0,"bests":{"bestGold":null,"bestTemp":null}},"kiln-cup-duel/2":{"played":1,"finished":1,"abandoned":0,"wins":1,"perfects":1,"toleranceXP":8,"bests":{"bestGold":18,"bestOver":7}},"dwarven-vein-dig/2":{"played":0,"finished":0,"abandoned":0,"wins":0,"perfects":0,"bests":{"bestGold":null}},"kiln-cup-duel/1":{"played":0,"finished":0,"abandoned":0,"wins":0,"perfects":0,"bests":{"bestGold":null,"bestMargin":null}},"dwarven-vein-dig/1":{"played":0,"finished":0,"abandoned":0,"wins":0,"perfects":0,"bests":{"bestGold":null}}},"active":null,"last":{"tableId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","gameId":"kiln-cup-duel/2","seed":499,"practiceJobId":"warrior","practiceRules":"starter/1","commands":[["mg-cup-lock"],["mg-cup-take","0"],["mg-cup-lock"],["mg-cup-take","0"],["mg-cup-lock"],["mg-cup-card","2-x"],["mg-cup-take","0"],["mg-cup-lock"],["mg-cup-take","0"],["mg-cup-reroll"],["mg-cup-lock"],["mg-cup-card","0-x"],["mg-cup-card","1-2"],["mg-cup-card","0-x"],["mg-cup-take","2"],["mg-claim","gold"]],"xpStart":0}};
const pendingFixture = {"schema":"tavern/1","revision":15,"ledger":{"forge-overheat/1":{"played":0,"finished":0,"abandoned":0,"wins":0,"perfects":0,"bests":{"bestGold":null,"bestTemp":null}},"kiln-cup-duel/2":{"played":1,"finished":0,"abandoned":0,"wins":0,"perfects":0,"toleranceXP":0,"bests":{"bestGold":null,"bestOver":null}},"dwarven-vein-dig/2":{"played":0,"finished":0,"abandoned":0,"wins":0,"perfects":0,"bests":{"bestGold":null}},"kiln-cup-duel/1":{"played":0,"finished":0,"abandoned":0,"wins":0,"perfects":0,"bests":{"bestGold":null,"bestMargin":null}},"dwarven-vein-dig/1":{"played":0,"finished":0,"abandoned":0,"wins":0,"perfects":0,"bests":{"bestGold":null}}},"active":{"tableId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","gameId":"kiln-cup-duel/2","seed":499,"practiceJobId":"warrior","practiceRules":"starter/1","commands":[["mg-cup-lock"],["mg-cup-take","0"],["mg-cup-lock"],["mg-cup-take","0"],["mg-cup-lock"],["mg-cup-card","2-x"],["mg-cup-take","0"],["mg-cup-lock"],["mg-cup-take","0"],["mg-cup-reroll"],["mg-cup-lock"],["mg-cup-card","0-x"],["mg-cup-card","1-2"],["mg-cup-card","0-x"],["mg-cup-take","2"]],"xpStart":0},"last":null};

const printings = [minigamePrinting(PANTHEON_CUP_PRINTING), minigamePrinting(SABOTEUR_DIG_PRINTING),
  minigamePrinting('minigame/forge-overheat/v1')];
const doneReceipt = tavernRules.replay(doneFixture.last).receipt;
const pendingScene = tavernRules.replay(pendingFixture.active).scene;
const pendingReceipt = { gameId: cup, xpStart: 0, playerTipsy: pendingScene.view.playerTipsy, last: pendingScene.view.last };
const lastOf = (overrides = {}) => ({ round: 5, faces: [{ id: 'hermes', value: 2 }, { id: 'ares', value: 1 }, { id: 'zeus', value: 6 }],
  mine: [0], opponent: 2, smashed: null, tax: 0, transfer: 0, saved: false, received: ['hermes'], discarded: [],
  playerTipsy: 8, keeperTipsy: 22, ...overrides });
const cupReceipt = (overrides = {}) => ({ gameId: cup, outcome: 'win', round: 9, playerTipsy: 8, keeperTipsy: 22,
  overkill: true, gold: 18, xpStart: 0, xpGain: 8, xpEnd: 8, last: lastOf(), ...overrides });

test('fixture 499 projects the decisive toast, 0→8 XP, 12 to Lv1 and 18 practice gold', () => {
  assert.equal(doneFixture.ledger[cup].toleranceXP, 8);
  const result = tableResult({ host: 'tavern', receipt: doneReceipt, ledger: doneFixture.ledger,
    printing: printings[0], locale: 'en' });
  assert.equal(result.gameId, cup);
  assert.equal(result.last.outcome, 'win');
  for (const text of ['Round 5 · 8 : 22', 'Hecate -2', 'Ares +1', 'Zeus +12', 'You drank', 'Keeper drank',
    'Received: Hecate, Ares', 'Keeper over limit by 7', 'Result: Victory']) {
    assert(result.last.lines.some(line => line.includes(text)), text);
  }
  assert.deepEqual(result.xp.tierBefore, { level: 0, playerMaxTipsy: 13, handCap: 3 });
  assert.deepEqual(result.xp.tierAfter, result.xp.tierBefore);
  assert.equal(result.xp.status, 'settled');
  assert.equal(result.xp.xpStart, 0);
  assert.equal(result.xp.xpEnd, 8);
  assert.equal(result.xp.gain, 8);
  assert.equal(result.xp.nextThreshold, 20);
  assert.equal(result.xp.toNext, 12);
  assert.equal(result.xp.maxLevel, false);
  assert.deepEqual(result.xp.unlocks, []);
  assert(result.xp.lines.some(line => line.includes('12 to Lv1')));
  assert.equal(result.prize.practice, true);
  assert.equal(result.prize.real, false);
  assert.equal(result.prize.kept, 0);
  assert.equal(result.prize.gold, 18);
  assert(result.prize.lines.some(line => line.includes('Practice · 18 simulated gold')));
  assert.equal(result.details.origin.floor, 'F21');
  assert.equal(result.details.actions.replayLast, true);
  assert(Object.isFrozen(result) && Object.isFrozen(result.xp) && Object.isFrozen(result.last));
});

test('pending claim stays unsettled and the ledger keeps toleranceXP at zero', () => {
  assert.equal(pendingFixture.ledger[cup].toleranceXP, 0);
  const result = tableResult({ host: 'tavern', receipt: pendingReceipt, ledger: pendingFixture.ledger,
    printing: printings[0], locale: 'en' });
  assert.equal(result.xp.status, 'pending');
  assert.equal(result.xp.potentialGain, 8);
  assert.equal(result.xp.xpEnd, 0);
  assert.equal(result.xp.gain, 0);
  assert.equal(result.xp.toNext, 20);
  assert(result.xp.lines.some(line => line === 'Pending: XP 0 → 8 (+8)'));
  assert(result.xp.lines.some(line => line.includes('Abandoning forfeits 8 XP')));
  assert.equal(result.prize.pending, true);
  assert.equal(result.prize.kept, 0);
  assert(result.prize.lines.some(line => line.includes('Pending')));
  assert(result.last.lines.some(line => line.includes('Round 5')));
  assert(!result.last.lines.some(line => line.includes('Result')));
  assert.equal(pendingReceipt.last, pendingScene.view.last);
});

test('every tier boundary reports the real next delta and next-table unlocks', () => {
  const cases = [
    [19, 8, 27, 40, 13, [{ type: 'max-tipsy', amount: 2 }]],
    [39, 8, 47, 70, 23, [{ type: 'max-tipsy', amount: 2 }, { type: 'hand-cap', amount: 1 }]],
    [69, 8, 77, 100, 23, [{ type: 'max-tipsy', amount: 2 }]],
    [99, 8, 100, null, null, [{ type: 'max-tipsy', amount: 2 }, { type: 'hand-cap', amount: 1 }]],
  ];
  for (const [xpStart, playerTipsy, xpEnd, nextThreshold, toNext, unlocks] of cases) {
    assert.equal(xpEnd, Math.min(100, xpStart + playerTipsy));
    const result = tableResult({ host: 'story', locale: 'en',
      receipt: cupReceipt({ xpStart, xpEnd, xpGain: xpEnd - xpStart, playerTipsy, last: lastOf() }) });
    const xp = result.xp;
    assert.equal(xp.xpStart, xpStart);
    assert.equal(xp.xpEnd, xpEnd);
    assert.equal(xp.nextThreshold, nextThreshold);
    assert.equal(xp.toNext, toNext);
    assert.equal(xp.maxLevel, nextThreshold === null);
    assert.deepEqual(xp.unlocks.map(({ type, amount }) => ({ type, amount })), unlocks);
    assert(xp.unlocks.every(unlock => unlock.note === 'Takes effect next table'));
    assert.equal(xp.tierAfter.level, [19, 39, 69, 99].indexOf(xpStart) + 1);
    assert.equal(xp.tierBefore.level, [19, 39, 69, 99].indexOf(xpStart));
  }
});

test('max level never invents a remaining gap and five-cup play has no XP section', () => {
  const maxed = tableResult({ host: 'story', locale: 'en',
    receipt: cupReceipt({ xpStart: 100, playerTipsy: 30, xpEnd: 100, xpGain: 0 }) });
  assert.equal(maxed.xp.maxLevel, true);
  assert.equal(maxed.xp.toNext, null);
  assert.equal(maxed.xp.nextThreshold, null);
  assert.equal(maxed.xp.tierAfter.level, 4);
  assert.equal(maxed.xp.tierAfter.playerMaxTipsy, 21);
  assert.equal(maxed.xp.gain, 0);
  assert(maxed.xp.lines.includes('Max level'));
  assert(!maxed.xp.lines.some(line => line.includes('to Lv')));

  const classic = tableResult({ host: 'tavern', locale: 'en', receipt: { gameId: legacyCup, outcome: 'win',
    gold: 12, playerTipsy: 4, keeperTipsy: 15, last: lastOf() } });
  assert.equal(classic.xp, null);
  assert.equal(classic.prize.practice, true);
  assert.equal(classic.prize.gold, 12);
});

test('forfeit yields zero XP and reports cleanly with or without a last fact', () => {
  const withLast = tableResult({ host: 'story', locale: 'en',
    receipt: cupReceipt({ outcome: 'forfeit', gold: 0, xpGain: 0, xpEnd: 0, overkill: false }) });
  assert.equal(withLast.xp.status, 'forfeit');
  assert.equal(withLast.xp.gain, 0);
  assert.equal(withLast.xp.xpEnd, 0);
  assert.equal(withLast.prize.real, false);
  assert.equal(withLast.prize.kept, 0);
  assert(withLast.last.lines.some(line => line.includes('forfeited')));

  const bare = tableResult({ host: 'story', locale: 'en',
    receipt: { gameId: cup, outcome: 'forfeit', gold: 0, xpStart: 0, xpGain: 0, xpEnd: 0 } });
  assert.equal(bare.last.last, null);
  assert.equal(bare.last.outcome, 'forfeit');
  assert.equal(bare.last.lines.length, 1);
  assert(bare.last.lines[0].includes('Forfeited'));
  assert.equal(bare.xp.toNext, 20);
});

test('sandbox is always 0 / 0 / 0 XP with real prizes and no Tavern controls', () => {
  const result = tableResult({ host: 'sandbox', locale: 'en', printing: printings[0],
    receipt: cupReceipt({ xpStart: 0, xpEnd: 0, xpGain: 0 }) });
  assert.equal(result.xp.status, 'sandbox');
  assert.equal(result.xp.xpStart, 0);
  assert.equal(result.xp.xpEnd, 0);
  assert.equal(result.xp.gain, 0);
  assert.deepEqual(result.xp.unlocks, []);
  assert(result.xp.lines.some(line => line.includes('0 / 0 / 0')));
  assert.equal(result.prize.practice, false);
  assert.equal(result.prize.real, true);
  assert.equal(result.prize.kept, 18);
  assert.equal(result.details.actions.replayLast, false);
  assert.equal(result.details.actions.playAgain, false);
  assert.equal(result.details.actions.leaveSandbox, true);
  assert.equal(result.details.actions.returnToStory, false);
});

test('story keeps the real prize, class card and the +6 overkill bonus', () => {
  const gold = tableResult({ host: 'story', locale: 'en', receipt: cupReceipt({ gold: 18 }) });
  assert.equal(gold.prize.real, true);
  assert.equal(gold.prize.kept, 18);
  assert.equal(gold.prize.offeredCardId, null);
  assert(gold.prize.lines.some(line => line === 'Gold +18'));

  const card = tableResult({ host: 'story', locale: 'en',
    receipt: cupReceipt({ gold: 6, cardId: 'brace' }) });
  assert.equal(card.prize.offeredCardId, 'brace');
  assert.equal(card.prize.kept, 6);
  assert.equal(card.prize.real, true);
  assert(card.prize.lines.some(line => line === 'Gold +6'));
  assert(card.prize.lines.some(line => line.includes('Class card: brace')));
  assert.equal(card.details.actions.returnToStory, true);
  assert.equal(card.details.actions.replayLast, false);

  const cursed = tableResult({ host: 'story', locale: 'en',
    receipt: cupReceipt({ outcome: 'passout', gold: 0, curse: 'hungover', overkill: false }) });
  assert.equal(cursed.prize.curse, 'hungover');
  assert(cursed.prize.lines.some(line => line.includes('Hungover')));
});

test('retry replays are explicitly unscored with zero real gain', () => {
  const result = tableResult({ host: 'story', locale: 'en', retry: true, receipt: cupReceipt({ gold: 18 }) });
  assert.equal(result.retry, true);
  assert.equal(result.prize.retry, true);
  assert.equal(result.prize.kept, 0);
  assert.equal(result.prize.real, false);
  assert(result.prize.lines.some(line => line === 'Replay · Unscored (0 kept)'));
});

test('forge and dig results repeat only confirmed public facts', () => {
  const forgeResult = tableResult({ host: 'tavern', locale: 'en', printing: printings[2],
    receipt: { gameId: forge, outcome: 'perfect', gold: 9, temperature: 21, last: { verb: 'mg-take-out' } } });
  assert.equal(forgeResult.xp, null);
  assert.equal(forgeResult.details.origin.floor, 'F23');
  assert.equal(forgeResult.details.origin.label, 'F23 Kiln Crown');
  assert(forgeResult.last.lines.some(line => line.includes('21°')));
  assert(forgeResult.last.lines.some(line => line.includes('Perfect')));

  const digResult = tableResult({ host: 'story', locale: 'en', receipt: { gameId: dig, outcome: 'gold-vein', gold: 12 } });
  assert.equal(digResult.xp, null);
  assert.equal(digResult.last.last, null);
  assert(digResult.last.lines[0].includes('Gold vein'));
});

test('round nine compares remaining margin instead of inventing a next round', () => {
  const result = tableResult({ host: 'story', locale: 'en',
    receipt: cupReceipt({ round: 9, playerTipsy: 4, keeperTipsy: 3, last: lastOf({ round: 9, playerTipsy: 4, keeperTipsy: 3, mine: [], received: [] }) }) });
  // Equal seat maxima 13 and 15: (13-4) - (15-3) = -3.
  assert(result.last.lines.some(line => line === 'Round-nine margin: -3 (loss)'));
});

test('badges read only the ledger row, exact counts, bests and origin labels', () => {
  const result = tavernBadgesProjection({ ledger: doneFixture.ledger, locale: 'en', printings,
    last: { gameId: cup, tableId: doneFixture.last.tableId, seed: 499 } });
  assert.equal(result.tables.length, 3);
  const [forgeRow, cupRow, digRow] = result.tables;
  assert.deepEqual(result.tables.map(row => row.order), [1, 2, 3]);
  assert.deepEqual(cupRow.counts, { played: 1, finished: 1, abandoned: 0, wins: 1, perfects: 1 });
  assert.deepEqual(cupRow.medals, { firstFinished: true, firstWin: true, perfect: true, perfects: 1 });
  assert.equal(cupRow.bests.bestGold.display, '18G');
  assert.equal(cupRow.bests.bestOver.display, '+7');
  assert.equal(cupRow.bests.bestTemp, undefined);
  assert.equal(cupRow.origin.floor, 'F21');
  assert.equal(cupRow.origin.label, 'F21 Kiln Mouth');
  assert.equal(forgeRow.medals.firstFinished, false);
  assert.equal(forgeRow.bests.bestGold.display, '—');
  assert.equal(forgeRow.bests.bestTemp.display, '—');
  assert.equal(forgeRow.origin.floor, 'F23');
  assert.equal(digRow.origin.floor, 'F22');
  assert.equal(digRow.bests.bestGold.display, '—');
  assert.deepEqual(result.last, { gameId: cup, tableId: doneFixture.last.tableId, seed: 499,
    title: 'Pantheon Cup Duel', label: 'Retry this table' });
});

test('empty ledgers show em dashes and there is no fabricated retry', () => {
  const empty = { [forge]: { played: 0, finished: 0, abandoned: 0, wins: 0, perfects: 0, bests: { bestGold: null, bestTemp: null } },
    [cup]: { played: 0, finished: 0, abandoned: 0, wins: 0, perfects: 0, toleranceXP: 0, bests: { bestGold: null, bestOver: null } },
    [dig]: { played: 0, finished: 0, abandoned: 0, wins: 0, perfects: 0, bests: { bestGold: null } } };
  const result = tavernBadgesProjection({ ledger: empty, locale: 'zh-CN', printings });
  assert.equal(result.last, null);
  for (const row of result.tables) {
    assert.equal(row.bests.bestGold.value, null);
    assert.equal(row.bests.bestGold.display, '—');
    assert.equal(row.medals.firstFinished, false);
    assert.equal(row.medals.firstWin, false);
    assert.equal(row.medals.perfect, false);
  }
  assert.equal(result.tables[1].bests.bestOver.display, '—');
  assert.equal(result.tables[0].bests.bestTemp.display, '—');
});

test('both locales localize the same facts without changing numbers', () => {
  const zh = tableResult({ host: 'tavern', locale: 'zh-CN', receipt: doneReceipt, ledger: doneFixture.ledger,
    printing: printings[0] });
  const en = tableResult({ host: 'tavern', locale: 'en', receipt: doneReceipt, ledger: doneFixture.ledger,
    printing: printings[0] });
  assert(zh.last.lines[0].includes('第 5 轮'));
  assert(zh.xp.lines.some(line => line.includes('经验 0 → 8')));
  assert(zh.xp.lines.some(line => line.includes('距 Lv1 还差 12')));
  assert(zh.prize.lines.some(line => line.includes('模拟金币 18')));
  assert.equal(zh.details.origin.label, 'F21 炉口');
  assert.deepEqual(zh.xp.unlocks, en.xp.unlocks);
  assert.equal(zh.xp.toNext, en.xp.toNext);
  assert.equal(zh.prize.gold, en.prize.gold);
  const zhBadges = tavernBadgesProjection({ ledger: doneFixture.ledger, locale: 'zh-CN', printings,
    last: { gameId: cup, tableId: doneFixture.last.tableId, seed: 499 } });
  assert.equal(zhBadges.tables[1].bests.bestGold.display, '18 金');
  assert.equal(zhBadges.tables[1].origin.label, 'F21 炉口');
  assert.equal(zhBadges.last.label, '重试该桌');
});

test('the projection is pure, frozen and rejects malformed inputs', () => {
  const receipt = cupReceipt();
  const before = JSON.stringify(receipt);
  const result = tableResult({ host: 'story', receipt, ledger: doneFixture.ledger, printing: printings[0], locale: 'en' });
  assert.equal(JSON.stringify(receipt), before);
  assert(Object.isFrozen(result) && Object.isFrozen(result.prize) && Object.isFrozen(result.details.origin));
  assert.throws(() => tableResult({ host: 'camp', receipt }), /Invalid table host/);
  assert.throws(() => tableResult({ host: 'story', locale: 'fr', receipt }), /Invalid table locale/);
  assert.throws(() => tableResult({ host: 'story', receipt: [] }), /Invalid table receipt/);
  assert.throws(() => tavernBadgesProjection({ ledger: null }), /Invalid Tavern ledger/);
  assert.throws(() => tavernBadgesProjection({ ledger: {}, locale: 'de' }), /Invalid table locale/);
});
