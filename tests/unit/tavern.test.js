import assert from 'node:assert/strict';
import test from 'node:test';
import { createTavernRules, tavernRules } from '../../src/engine/tavern.js';
import { DWARVEN_VEIN_DIG_V2 as dig } from '../../src/engine/dwarven-vein-dig.js';
import { KILN_CUP_DUEL as legacyCup } from '../../src/engine/kiln-cup-duel.js';
import { tavernCodec } from '../../src/ui/tavern-storage.js';
import { ARCHIVED_TAVERN_TABLES, TAVERN_TABLES, TAVERN_V1_GAME_IDS, buildTavernCatalog } from '../../src/worlds/tavern-tables.js';
import { campMarkup } from '../../src/ui/portal-view.js';
import { advance, cup, forge, forgeSeed, perfectForge, table } from '../fixtures/tavern.js';
import { cupReplay } from '../fixtures/pantheon-cup.js';

const opening = (...args) => tavernRules.open(null, table(...args));
const cold = state => tavernRules.validate(JSON.parse(JSON.stringify(state)));
const view = state => tavernRules.replay(state.active).scene.view;
const receipt = state => tavernRules.replay(state.last).receipt;

test('Tavern catalog is immutable and its starter contexts use stable individual card IDs', () => {
  assert.deepEqual(TAVERN_TABLES.map(t => t.gameId), [forge, cup, dig]);
  assert.ok(Object.isFrozen(TAVERN_TABLES[0].metricLabels));
  for (const [job, count] of [['warrior', 10], ['rogue', 12]]) {
    const forgeTable = opening(forge, 0, job);
    const cards = view(forgeTable).upgrades;
    assert.deepEqual(cards.map(card => card.instanceId), Array.from({ length: count }, (_, n) => `practice-${n}`));
    assert.ok(new Set(cards.map(card => card.before.id)).size < count);
    const context = TAVERN_TABLES[1].practiceContext(job);
    assert.equal(new Set(context.classCards.filter(c => c.rarity === 'common').map(c => c.id)).size, 9);
    assert.equal(view(opening(cup, 0, job)).prize.heroId, job);
  }
  for (const options of [{}, { storyState: null, storyAway: true }, { storyRecovery: true }]) {
    assert.match(campMarkup({ locale: 'en', ...options }), /href="\.\/tavern\.html"[\s\S]*?3 tables<\/span>/);
  }
});

test('Forge cold-replays each step and settles upgrades, skip, overheat and forfeits once', () => {
  let state = opening(forge, forgeSeed);
  assert.equal(state.revision, 0);
  for (const [index, command] of perfectForge.entries()) {
    state = advance(state, command);
    assert.equal(state.revision, index + 1);
    assert.deepEqual(view(cold(state)), view(state));
  }
  assert.equal(view(state).phase, 'claim');
  for (const choice of ['practice-0', 'skip']) {
    const done = cold(advance(state, ['mg-claim', choice]));
    const ledger = { played: 1, finished: 1, abandoned: 0, wins: 1, perfects: 1, bests: { bestGold: 9, bestTemp: 21 } };
    assert.deepEqual(done.ledger[forge], ledger);
    assert.equal(receipt(done).upgrade, choice === 'skip' ? undefined : choice);
    assert.equal(receipt(done).temperature, 21);
    assert.throws(() => advance(done, ['mg-claim', choice]));
    assert.deepEqual(cold(done).ledger[forge], ledger);
    const next = tavernRules.open(done, table(forge, forgeSeed + 1, 'rogue'));
    let overheated = next;
    while (overheated.active && view(overheated).phase === 'play') {
      const v = view(overheated);
      overheated = advance(overheated, v.temperature === 21 && v.legal.includes('mg-stoker') ? ['mg-stoker'] : ['mg-coal']);
    }
    if (overheated.active) {
      // Find a fresh seed where unassisted coals overshoot instead of landing on 21°.
      for (let seed = forgeSeed + 2; overheated.active; seed++) {
        overheated = tavernRules.open(done, table(forge, seed));
        while (overheated.active && view(overheated).phase === 'play') overheated = advance(overheated, ['mg-coal']);
      }
    }
    assert.equal(receipt(overheated).outcome, 'overheat');
    assert.deepEqual(cold(overheated).ledger[forge].bests, { bestGold: 9, bestTemp: 21 });
    assert.deepEqual(advance(tavernRules.open(null, { ...overheated.last, commands: [] }),
      ...overheated.last.commands).ledger[forge].bests, { bestGold: 2, bestTemp: null });
  }
  for (const prior of [opening(), state]) {
    const abandoned = cold(advance(prior, ['mg-forfeit']));
    assert.equal(receipt(abandoned).outcome, 'forfeit');
    assert.equal(abandoned.ledger[forge].abandoned, 1);
    assert.deepEqual(abandoned.ledger[forge].bests, { bestGold: null, bestTemp: null });
  }
  const [descriptor] = TAVERN_TABLES;
  const noUpgrades = createTavernRules([{ ...descriptor, practiceContext: () => ({ upgrades: [] }) }]);
  const result = perfectForge.reduce(noUpgrades.advance, noUpgrades.open(null, table(forge, forgeSeed)));
  assert.equal(noUpgrades.replay(result.last).receipt.gold, 17);
});

test('Cup win claims and all non-winning outcomes aggregate the public receipt only', () => {
  for (const [seed, outcome] of [[6, 'win'], [3, 'draw'], [221, 'points-loss'], [0, 'passout']]) {
    const { commands } = cupReplay({ seed }, true);
    const state = advance(opening(cup, seed), ...commands.filter(([verb]) => verb !== 'mg-claim'));
    for (const choice of outcome === 'win' ? ['gold', view(state).prize.id] : [null]) {
      const done = cold(choice ? advance(state, ['mg-claim', choice]) : state);
      const result = receipt(done), ledger = done.ledger[cup];
      assert.equal(result.outcome, outcome);
      assert.equal(result.gold, choice === 'gold' ? 12 : outcome === 'draw' ? 4 : 0);
      assert.equal(result.cardId, choice && choice !== 'gold' ? choice : undefined);
      assert.equal(result.curse, undefined);
      assert.deepEqual(ledger, {
        played: 1, finished: 1, abandoned: 0, wins: Number(outcome === 'win'),
        perfects: 0, toleranceXP: result.playerTipsy,
        bests: { bestGold: result.gold, bestOver: outcome === 'win' ? Math.max(0, result.keeperTipsy - 15) : null },
      });
    }
  }
  const claim = advance(opening(cup, 6), ...cupReplay({ seed: 6 }, true).commands.slice(0, -1));
  assert.equal(cold(advance(claim, ['mg-forfeit'])).ledger[cup].abandoned, 1);
});

test('Cold load rejects unknown, malformed and impossible snapshots', () => {
  const active = opening();
  for (const invalid of [
    { ...active, schema: 'tavern/2' }, { ...active, revision: Infinity },
    { ...active, revision: -1 }, { ...active, junk: true }, { ...active, last: active.active },
    { ...active, active: null }, { ...active, ledger: { ...active.ledger, extra: {} } },
    { ...active, ledger: { ...active.ledger, [forge]: { ...active.ledger[forge], wins: 1 } } },
  ]) assert.throws(() => cold(invalid));
  for (const change of [
    { gameId: 'forge-overheat/2' }, { seed: 2 ** 32 }, { tableId: 15 }, { practiceJobId: 'classic' },
    { practiceRules: 'starter/2' }, { commands: [['mg-forfeit']] }, { commands: Array(33).fill(['mg-coal']) },
    { commands: [['mg-forfeit'], ['mg-peek']] }, { commands: [['mg-peek', 'extra']] }, { commands: [['mg-claim', 'skip']] },
    { commands: [['mg-start', forge]] }, { commands: [['mg-drink', 'keeper']] },
  ]) assert.throws(() => cold({ ...active, active: { ...active.active, ...change } }));
  assert.throws(() => advance(advance(opening(forge, forgeSeed), ...perfectForge), ['mg-claim', 'foreign']));
});

test('An original two-table tavern/1 cold-decodes and seeds an unopened third record', () => {
  assert.deepEqual(TAVERN_V1_GAME_IDS, [forge, legacyCup]);
  const oldRules = createTavernRules([...TAVERN_TABLES, ...ARCHIVED_TAVERN_TABLES]
    .filter(entry => TAVERN_V1_GAME_IDS.includes(entry.gameId)));
  const original = oldRules.advance(oldRules.open(null, table()), ['mg-coal']);
  const raw = JSON.stringify({ revision: 'a'.repeat(32), snapshot: JSON.stringify(original) });
  assert.deepEqual(Object.keys(JSON.parse(JSON.parse(raw).snapshot).ledger), [forge, legacyCup]);
  const decoded = tavernCodec.decode(raw).run.state;
  assert.deepEqual(decoded.active, original.active);
  assert.deepEqual(decoded.ledger[forge], original.ledger[forge]);
  assert.deepEqual(decoded.ledger[legacyCup], original.ledger[legacyCup]);
  assert.equal(decoded.ledger[cup].toleranceXP, 0);
  assert.equal(Object.hasOwn(JSON.parse(JSON.stringify(decoded.ledger)), cup), false);
  const opened = tavernRules.open(oldRules.advance(original, ['mg-forfeit']), table(cup, 1));
  assert.equal(opened.active.xpStart, 0);
  assert.equal(JSON.parse(JSON.stringify(opened.ledger))[cup].toleranceXP, 0);
  assert.throws(() => opening(legacyCup));
  assert.deepEqual(decoded.ledger[dig], { played: 0, finished: 0, abandoned: 0, wins: 0, perfects: 0, bests: { bestGold: null } });
  assert.deepEqual(tavernRules.replay(decoded.active).scene.view, oldRules.replay(original.active).scene.view);
});

test('A fourth descriptor participates in catalog order, replay and record aggregation', () => {
  const gameId = 'test-table/1', printingId = 'test-printing';
  const [first, second, third] = TAVERN_TABLES;
  const catalog = buildTavernCatalog([second, third, first, {
    gameId, printingId, order: 4, practiceContext: () => ({}), hook: ['Test', '测试'],
    recordFromReceipt: ({ gold }) => ({ win: true, perfect: true, bests: { bestGold: gold, bestScore: 15 } }),
    metricLabels: { bestGold: ['Gold', '金'], bestScore: ['Score', '分'] }, maxCommands: 32,
  }], {
    printingFor: id => ({ [first.printingId]: first.printing, [second.printingId]: second.printing, [third.printingId]: third.printing, [printingId]: { gameId } })[id],
    kernels: { [forge]: {}, [cup]: {}, [dig]: {}, [gameId]: {} },
  });
  assert.deepEqual(catalog.map(entry => entry.gameId), [forge, cup, dig, gameId]);
  const rules = createTavernRules(catalog, {
    minigameArity: { 'mg-test': 1 }, openMinigame: () => ({ phase: 'play' }),
    allowsMinigameAction: (_, [verb]) => verb === 'mg-test',
    playMinigame: () => ({ plan: { receipt: { gold: 3, outcome: 'win' } } }),
  });
  const old = rules.validate(rules.open(null, table()));
  assert.equal(old.ledger[gameId].played, 0);
  const state = rules.validate(JSON.parse(JSON.stringify(rules.open(null, table(gameId)))));
  assert.equal(rules.replay(state.active).scene.phase, 'play');
  assert.deepEqual(rules.validate(rules.advance(state, ['mg-test'])).ledger[gameId], {
    played: 1, finished: 1, abandoned: 0, wins: 1, perfects: 1, bests: { bestGold: 3, bestScore: 15 },
  });
});
