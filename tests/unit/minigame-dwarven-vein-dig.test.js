import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCustomRun, createSandboxRun, dispatchCustom, resolveCustomOp, SANDBOX_MIX_RULES, SANDBOX_MIX_SCHEMA } from '../../src/engine/custom-run.js';
import { deserializeCustom, serializeCustom } from '../../src/engine/custom-serialize.js';
import { DWARVEN_VEIN_DIG as dig, DWARVEN_VEIN_DIG_V2 as duel, dwarvenVeinDig as kernel, MINE_GOALS, tunnelOrientations } from '../../src/engine/dwarven-vein-dig.js';
import { createHamlet } from '../../src/engine/hamlet-run.js';
import { decodeWorldsV6Snapshot, dispatchWorldsV6Session, serializeWorldsV6Session } from '../../src/engine/hamlet-serialize.js';
import { createTavernRules, tavernRules } from '../../src/engine/tavern.js';
import { createTower, resolveTowerVerb, towerMinigameEntry, towerReachable } from '../../src/engine/tower-run.js';
import { decodeWorldsV7Snapshot, dispatchWorldsV7Session, serializeTower } from '../../src/engine/tower-serialize.js';
import { resolveTravelerVerb, travelerTowerView } from '../../src/engine/traveler-run.js';
import { deserializeTraveler, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { FLOOR_PRESETS } from '../../src/worlds/encounter-presets.js';
import { ARCHIVED_TAVERN_TABLES, TAVERN_TABLES } from '../../src/worlds/tavern-tables.js';
import { TRAVELER_JOB_CATALOG } from '../../src/worlds/traveler-jobs.js';
import { tavernCodec } from '../../src/ui/tavern-storage.js';
import { bellyDoor, instant, instantPool, middle, mineDeal, pathToTool, printing } from '../fixtures/dwarven-vein-dig.js';
import { recallCommand } from '../fixtures/forge-overheat.js';
import { at, poolFor, until } from '../fixtures/sandbox-policy.js';
import { advance, table } from '../fixtures/tavern.js';
import { embark, step } from '../fixtures/traveler-policy.js';

const cold = state => deserializeCustom(serializeCustom(state), { cache: false });
const golds = { 'gold-vein': 22, 'minor-ore': 9, 'cave-in': 0 };
const payout = game => kernel.settle(game).receipt;
function storyAction(state, ...args) {
  const { command, reasonKey } = resolveTravelerVerb(state, ...args);
  assert.ok(command, reasonKey);
  return step(state, command);
}
const place = (slot, cell, rot = 0) => ['mg-place', slot, cell, rot];
const allows = (game, command) => kernel.allows(kernel.publicView(game), command);

test('Mine deals all six permutations independently, with three guaranteed opening straights', () => {
  const orders = new Set();
  for (let seed = 0; seed < 96; seed++) {
    const game = mineDeal(seed);
    orders.add(game.veins.join('/'));
    assert.deepEqual(game.hand, ['straight', 'bend', 'survey']);
    assert.deepEqual(game.deck.slice(0, 2), ['straight', 'straight']);
    assert.deepEqual([...game.deck, ...game.hand].sort(), ['bend', 'bend', 'bend', 'blast', 'cross',
      'straight', 'straight', 'straight', 'survey', 'survey', 'tee', 'tee']);
    assert.deepEqual(kernel.publicView({ ...game, veins: [...game.veins].reverse() }), kernel.publicView(game));
    const surveyed = kernel.step(game, ['mg-survey', 2, 4]);
    assert.equal(kernel.publicView(surveyed).cells[4].vein, game.veins[0]);
    assert.equal(kernel.publicView(surveyed).cells[9].vein, null);
    assert.throws(() => kernel.step(surveyed, ['mg-survey', 2, 4]));
    const done = middle.reduce(kernel.step, game);
    assert.deepEqual(done.revealed, [9]);
    assert.deepEqual(payout(done), { outcome: game.veins[1], gold: golds[game.veins[1]] });
    assert.throws(() => kernel.step(done, ['mg-cashout']));
  }
  assert.equal(orders.size, 6);
  assert.notDeepEqual(mineDeal(7), mineDeal('7'));
});

test('Canonical rotations, sealed borders and bedrock, and mutual ports on every normal shared edge', () => {
  const expected = { straight: [10, 5], bend: [3, 6, 12, 9], tee: [11, 7, 14, 13], cross: [15] };
  for (const [card, masks] of Object.entries(expected)) {
    assert.deepEqual(tunnelOrientations(card), masks);
    const game = { ...mineDeal(0), hand: [card, 'bend', 'survey'] };
    for (const cell of [-1, ...Array.from({ length: 21 }, (_, i) => i)]) {
      for (let rot = -1; rot <= 4; rot++) {
        const ok = cell === 6 && Boolean(masks[rot] & 8);
        assert.equal(allows(game, place(0, cell, rot)), ok, `${card} ${cell} ${rot}`);
      }
    }
  }
  let game = kernel.step(mineDeal(0), place(1, 6, 3)); // W/N
  assert.equal(allows(game, place(0, 1, 0)), false); // S side must match.
  game = kernel.step(game, place(0, 1, 1)); // N into the board border stays sealed.
  assert.equal(kernel.publicView(game).cells[1].connected, true);
  assert.equal(allows(game, place(0, 2, 0)), false);

  game = mineDeal(0);
  game = { ...game, hand: ['cross', 'bend', 'tee'] };
  game = kernel.step(game, place(0, 6));
  game = kernel.step(game, place(1, 11, 0)); // N/E
  assert.equal(allows(game, place(2, 7, 0)), true); // W matches, S closed.
  assert.equal(allows(game, place(2, 7, 2)), true); // S opens toward an existing south neighbor.
  const joined = kernel.step(game, place(2, 12, 3)); // N/S/W
  assert.equal(allows(joined, place(2, 7, 0)), false); // Existing C3 N requires C2 S.
  assert.equal(allows(joined, place(2, 7, 1)), false); // Existing B2 E requires C2 W.

  const nearWall = { ...mineDeal(0), hand: ['straight', 'bend', 'cross'] };
  const top = kernel.step(kernel.step(nearWall, place(1, 6, 3)), place(2, 1));
  assert.equal(kernel.publicView(top).cells[0].kind, 'bedrock'); // Open W against bedrock is sealed.
  assert.equal(kernel.publicView(top).cells[1].connected, true);
});

test('Blast cuts the graph, ignores islands for gold, and permits reconnection', () => {
  const initial = middle.slice(0, 2).reduce(kernel.step, mineDeal(0));
  const { game, slot } = pathToTool(initial, 'blast');
  for (const target of [4, 5, 9, 14, 0, 19, 8]) assert.equal(allows(game, ['mg-blast', slot, target]), false);
  const cut = kernel.step(game, ['mg-blast', slot, 6]);
  assert.deepEqual(kernel.publicView(cut).cells[7], { kind: 'tunnel', mask: 10, connected: false });
  assert.equal(allows(cut, place(0, 8)), false);
  assert.equal(payout(kernel.step(cut, ['mg-cashout'])).gold, 0);
  assert.equal(payout(kernel.step(cut, ['mg-forfeit'])).gold, 0);
  const rejoined = kernel.step(cut, place(0, 6));
  assert.equal(kernel.publicView(rejoined).cells[7].connected, true);
  assert.equal(payout(kernel.step(rejoined, ['mg-cashout'])).gold, 4);
});

test('Discard remains available with no legal placements; the last card checks the vein before exhaustion', () => {
  let game = { ...mineDeal(0), hand: ['straight', null, null], deck: [] };
  game = { ...game, board: kernel.step(mineDeal(0), place(1, 6, 3)).board };
  const stuck = { ...game, hand: [null, null, 'survey'], revealed: [...MINE_GOALS] };
  assert.deepEqual(kernel.publicView(stuck).legal, ['mg-cashout', 'mg-forfeit', 'mg-discard']);
  assert.equal(payout(kernel.step(stuck, ['mg-discard', 2])).gold, 0);
  assert.equal(payout(kernel.step(stuck, ['mg-cashout'])).gold, 0);

  let ready = middle.slice(0, 2).reduce(kernel.step, mineDeal(0));
  let used = 2;
  for (const slot of [1, 2]) {
    while (ready.hand[slot]) {
      ready = kernel.step(ready, ['mg-discard', slot]);
      used++;
    }
  }
  assert.equal(used, 11);
  assert.equal(payout(kernel.step(ready, ['mg-discard', 0])).gold, 4);
  const hit = kernel.step(ready, middle[2]);
  assert.deepEqual(hit.hand, [null, null, null]);
  assert.equal(hit.outcome, ready.veins[1]);
  assert.deepEqual(hit.revealed, [9]);

  const corrupt = { ...ready, board: [...ready.board] };
  corrupt.board[3] = 6;
  corrupt.board[8] = 0; // A tee into D2 would reconnect a forbidden port already facing E1.
  corrupt.hand = ['tee', null, null];
  assert.throws(() => kernel.step(corrupt, place(0, 8)), /multipleConnectedVeins/);
});

test('Story opens only the selected Row 6 door on both Belly branches and seals once on return', () => {
  for (const deliver of [true, false]) {
    const { map, door, otherDoor } = bellyDoor(deliver);
    assert.equal(map.activeLeg.routeId, deliver ? 'kiln:rebel1' : 'kiln:year10');
    assert.equal(towerMinigameEntry(travelerTowerView(map)), null);
    assert.equal(towerMinigameEntry(travelerTowerView(otherDoor)), null);
    assert.equal(towerMinigameEntry(travelerTowerView(door)), duel);
    assert.equal(resolveTravelerVerb(door, 'mg-start', dig).allowed, false);
    const active = storyAction(door, 'mg-start', duel);
    for (const [slot, selection] of [[0, { cell: 8, rot: 0 }], ['00', { cell: 8, rot: 0 }], ['0', { cell: 8 }],
      ['0', { cell: 8, rot: 4 }], ['0', { cell: 7, rot: 0 }], ['0', { cell: 8, rot: 0, extra: 1 }]]) {
      assert.equal(resolveTravelerVerb(active, 'mg-place', slot, selection).allowed, false);
      assert.throws(() => step(active, { type: 'VERB', verbId: 'mg-place', entityId: slot, selection }));
    }
    assert.equal(resolveTravelerVerb(active, 'mg-start', duel).allowed, false);
    assert.equal(resolveTravelerVerb(active, 'pass').allowed, false);
    const deep = storyAction(active, 'mg-place', '0', { cell: 8, rot: 0 });
    assert.equal(deep.revision, active.revision + 1);
    assert.deepEqual(deserializeTraveler(serializeTraveler(deep)).activeLeg.scene, deep.activeLeg.scene);
    const done = storyAction(deep, 'mg-cashout');
    assert.equal(done.activeLeg.earnedLeft, deep.activeLeg.earnedLeft + 4);
    assert.equal(done.activeLeg.scheduledWinsThisLeg, deep.activeLeg.scheduledWinsThisLeg);
    for (const returned of [step(deep, recallCommand(deep)), step(deep, { ...resolveTravelerVerb(deep, 'recall').command, confirmed: true })]) {
      assert.equal(returned.revision, deep.revision + 1);
      assert.equal(returned.lastReturn.minigameReceipt.outcome, 'forfeit');
      assert.equal(returned.lastReturn.minigameReceipt.gold, 0);
      const resumed = embark(returned, { principal: 50 }, 'tower:22');
      assert.equal(towerReachable(travelerTowerView(resumed))[0].r, 7);
    }
    // Legacy Tower projections use the same route logic but cannot open a table.
    const { equippedJobId, ...legacy } = travelerTowerView(door);
    assert.equal(resolveTowerVerb(legacy, 'mg-start', dig).allowed, false);
  }
});

test('Cold-loaded worlds/6 and worlds/7 reject every mining verb', () => {
  for (const [state, dispatch] of [
    [decodeWorldsV6Snapshot(serializeWorldsV6Session(createHamlet())).state, dispatchWorldsV6Session],
    [decodeWorldsV7Snapshot(serializeTower(createTower())).state, dispatchWorldsV7Session],
  ]) {
    const stamp = { type: 'VERB', campaignId: state.campaignId, revision: state.revision };
    for (const [verbId, entityId, selection] of [
      ['mg-start', dig], ['mg-place', '0', { cell: 6, rot: 0 }], ['mg-survey', '2', { cell: 4 }],
      ['mg-blast', '1', { cell: 6 }], ['mg-discard', '0'], ['mg-cashout', null], ['mg-forfeit', null],
    ]) {
      assert.throws(() => dispatch(state, { ...stamp, verbId, entityId, ...(selection && { selection }) }));
    }
    assert.equal(state.revision, 0);
  }
});

test('Sandbox normal pools and both revision-zero schemas replay exact mining tuples', () => {
  const config = { schema: SANDBOX_MIX_SCHEMA, rules: SANDBOX_MIX_RULES, jobCatalog: TRAVELER_JOB_CATALOG, loot: { jobIds: ['rogue', 'warrior'], includeLocal: true } };
  for (const options of [{}, config]) {
    const start = instant(0, options);
    assert.deepEqual([start.revision, start.route, start.scene.r, start.scene.col], [0, [], 1, 0]);
    assert.deepEqual(cold(start), start);
    for (const command of [['mg-place', '0', 6, 0], ['mg-place', 0, 6], ['mg-place', 0, 6, 0, 0],
      ['mg-survey', 2, 6], ['mg-blast', 1, 5], ['mg-discard', 3], ['mg-cashout', null]]) {
      assert.throws(() => dispatchCustom(start, command));
    }
    assert.equal(resolveCustomOp(start, place(0, 6, 2)).allowed, false);
    assert.deepEqual(resolveCustomOp(start, place(0, 6)).params, {});
    const end = middle.reduce((state, command) => cold(dispatchCustom(state, command)), start);
    assert.equal(end.scene.result, 'minigame');
    assert.equal(end.gold, start.gold + end.minigameReceipt.gold);
    assert.equal(end.hp, start.hp);
  }
  assert.throws(() => createSandboxRun({ pool: instantPool }));
  const regular = until(createSandboxRun({ seed: 0, pool: poolFor(undefined, { event: [printing] }) }), s => at(s, 'map', 3));
  const node = dispatchCustom(regular, ['node', 3, 0]);
  const opened = dispatchCustom(node, ['mg-start', dig]);
  const settled = dispatchCustom(opened, ['mg-cashout']);
  assert.equal(settled.scene.r, 4);
  assert.deepEqual(cold(settled), settled);
  for (const options of [{}, { lab: { mechanicIds: ['verdict'], openingSamples: true, curseStress: false } }]) {
    const prior = cold(createCustomRun(options));
    for (const command of [['mg-start', dig], place(0, 6), ['mg-cashout']]) assert.throws(() => dispatchCustom(prior, command));
  }
  assert.equal(FLOOR_PRESETS.length, 22);
  assert.ok(FLOOR_PRESETS.every(preset => !preset.printingIds.includes(printing)));
});

test('Tavern Table 3 cold replay validates typed arguments and records gold, ore, cave-in and forfeit', () => {
  assert.equal(TAVERN_TABLES[2].gameId, duel);
  const archived = createTavernRules(ARCHIVED_TAVERN_TABLES);
  assert.throws(() => tavernRules.open(null, table(dig)));
  const enterLegacy = seed => {
    const prior = archived.open(null, table(dig, seed));
    const ledger = { ...prior.ledger, ...Object.fromEntries(TAVERN_TABLES.slice(0, 2).map(entry => [entry.gameId,
      { played: 0, finished: 0, abandoned: 0, wins: 0, perfects: 0,
        bests: Object.fromEntries(Object.keys(entry.metricLabels).map(key => [key, null])) }])) };
    return tavernRules.validate({ ...prior, ledger });
  };
  assert.equal(TAVERN_TABLES[2].order, 3);
  const seedFor = outcome => Array.from({ length: 64 }, (_, seed) => seed)
    .find(seed => mineDeal(seed, `tavern/${printing}`).veins[1] === outcome);
  for (const outcome of Object.keys(golds)) {
    const started = enterLegacy(seedFor(outcome));
    for (const invalid of [['mg-place', '0', 6, 0], ['mg-place', 0, '6', 0], ['mg-place', 0, 6, 2],
      ['mg-place', 0, 6], ['mg-place', 0, 6, '0'], ['mg-discard', '0'], ['mg-survey', 2, 9, 0], ['mg-drink', 'self']]) {
      assert.throws(() => advance(started, invalid));
    }
    const settled = advance(started, ...middle);
    const decoded = tavernCodec.decode(tavernCodec.encode(settled)).run.state;
    assert.equal(tavernRules.replay(decoded.last).receipt.outcome, outcome);
    assert.deepEqual(decoded.ledger[dig], {
      played: 1, finished: 1, abandoned: 0, wins: Number(outcome !== 'cave-in'),
      perfects: Number(outcome === 'gold-vein'), bests: { bestGold: golds[outcome] },
    });
    assert.throws(() => advance(decoded, ['mg-cashout']));
    assert.equal(advance(started, ['mg-forfeit']).ledger[dig].abandoned, 1);
  }
});
