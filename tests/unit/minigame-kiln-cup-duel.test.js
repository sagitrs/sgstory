import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createCustomRun, createSandboxRun, dispatchCustom, resolveCustomOp, SANDBOX_MIX_RULES, SANDBOX_MIX_SCHEMA } from '../../src/engine/custom-run.js';
import { deserializeCustom, serializeCustom } from '../../src/engine/custom-serialize.js';
import { canAcquire, canOffer } from '../../src/engine/job-policy.js';
import { CUP_TYPES, cupPrize, keeperChoice, KILN_CUP_DUEL, kilnCupDuel } from '../../src/engine/kiln-cup-duel.js';
import { createRng } from '../../src/engine/rng.js';
import { resolveTowerVerb, towerCupPrize, towerMinigameEntry, towerReachable } from '../../src/engine/tower-run.js';
import { resolveTravelerVerb, travelerTowerView } from '../../src/engine/traveler-run.js';
import { deserializeTraveler, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { countEraCurses } from '../../src/worlds/era-items.js';
import { ERA_EVENTS } from '../../src/worlds/era-rules.js';
import { FLOOR_PRESETS } from '../../src/worlds/encounter-presets.js';
import { FLOOR_CARD_PACKS } from '../../src/worlds/floor-card-packs.js';
import { getHeroClass } from '../../src/worlds/heroes.js';
import { ACT2_FLOORS } from '../../src/worlds/tower-act2.js';
import { ACT3_FLOORS } from '../../src/worlds/tower-act3.js';
import { getTravelerJob, TRAVELER_JOB_CATALOG } from '../../src/worlds/traveler-jobs.js';
import { gameAction, recallCommand } from '../fixtures/forge-overheat.js';
import { cupDeal, cupPath, customContext, instant, instantPool, mouthDoor, printing } from '../fixtures/kiln-cup-duel.js';
import { at, poolFor, until } from '../fixtures/sandbox-policy.js';
import { act, embark, step } from '../fixtures/traveler-policy.js';

const { step: play, publicView, settle } = kilnCupDuel;
const pour = (game, target = 'self') => play(game, ['mg-drink', target]);
const trick = (game, id) => play(game, ['mg-trick', id]);
const cold = state => deserializeCustom(serializeCustom(state), { cache: false });
const cupOrder = ['water', 'water', 'amber', 'kiln-red', 'kiln-red'];
function* permutations(items) {
  if (!items.length) yield [];
  for (const item of new Set(items)) {
    const remaining = items.toSpliced(items.indexOf(item), 1);
    for (const tail of permutations(remaining)) yield [item, ...tail];
  }
}

test('all 30 × 30 round orders preserve counts, bounds, reveal order and action budget', () => {
  const orders = [...permutations(cupOrder)];
  assert.equal(orders.length, 30);
  const reachedRoundTwo = new Set(), outcomes = new Set();
  for (const first of orders) for (const second of orders) {
    for (const strategy of [0, 1, 2, 3]) {
      let game = { ...cupDeal(customContext(2)), queue: first, secondRound: second };
      const seenCups = [], played = new Set(), thresholds = new Set();
      let decisions = 0;
      while (game.phase === 'play') {
        const view = publicView(game);
        assert.equal(game.actor, 'player');
        assert.equal(Object.values(view.remaining).reduce((a, b) => a + b), game.queue.length);
        assert.deepEqual(CUP_TYPES.map(type => view.remaining[type]), CUP_TYPES.map(type => game.queue.filter(c => c === type).length));
        assert.equal(Object.hasOwn(view, 'queue'), false);
        for (const seat of [view.player, view.keeper]) {
          assert.ok(seat.tipsy >= 0 && seat.tipsy < 5);
          assert.ok(seat.hand.length <= 2);
          assert.equal(Object.hasOwn(seat, 'deck'), false);
        }
        const usable = view.choices['mg-trick'][0];
        const action = strategy >= 2 && usable ? ['mg-trick', usable] :
          ['mg-drink', (strategy + seenCups.length) % 2 ? 'self' : 'keeper'];
        if (action[0] === 'mg-drink') decisions++;
        game = play(game, action);
        const events = [...game.last, ...(action[0] === 'mg-drink' ? game.recap : [])];
        for (const event of events) {
          if (event.threshold) {
            const key = `${event.drinker}/${event.threshold}`;
            assert.ok(!thresholds.has(key));
            thresholds.add(key);
          } else if (event.trick) {
            const key = `${event.actor}/${event.trick}`;
            assert.ok(!played.has(key));
            played.add(key);
          } else if (event.cup) seenCups.push(event.cup);
        }
        assert.ok(seenCups.length <= 10 && played.size <= 6 && decisions <= 10);
      }
      if (game.round === 2) reachedRoundTwo.add(second.join());
      outcomes.add(game.outcome);
      assert.deepEqual(seenCups, [...first, ...second].slice(0, seenCups.length));
    }
  }
  assert.equal(reachedRoundTwo.size, 30);
  assert.deepEqual(outcomes, new Set(['win', 'passout', 'draw', 'points-loss']));
});

test('self water resets the trick limit; Tin Lid survives water, absorbs alcohol and clears at the boundary', () => {
  const game = cupDeal(customContext(2));
  game.queue = cupOrder;
  game.seats.player.hand = ['tin-lid', 'nose'];
  const lid = trick(game, 'tin-lid');
  assert.throws(() => trick(lid, 'nose'), /invalidMinigameAction/);
  const dry = pour(lid);
  assert.equal(dry.actor, 'player');
  assert.equal(dry.seats.player.lid, true);
  assert.equal(dry.seats.player.tipsy, 0);
  const peeked = trick(dry, 'nose');
  assert.equal(publicView(peeked).known, 'water');
  const next = pour(peeked);
  assert.equal(next.peek, null);
  assert.equal(next.seats.player.lid, true);
  const amber = pour(next);
  assert.equal(amber.last[0].shielded, true);
  assert.equal(amber.last[0].tipsy, 0);
  assert.equal(amber.seats.player.lid, false);
  const boundary = { ...lid, queue: ['water'] };
  boundary.seats.keeper.hand = [];
  boundary.seats.keeper.lid = true;
  const roundTwo = pour(boundary);
  assert.equal(roundTwo.round, 2);
  assert.equal(roundTwo.last.at(-1).round, 2);
  assert.equal(roundTwo.recap[0].actor, 'keeper');
  assert.equal(roundTwo.seats.player.lid, false);
  assert.equal(roundTwo.seats.keeper.lid, false);
});

test('threshold draws are single-use, discard in public with a full hand and stop on pass-out', () => {
  const game = cupDeal(customContext(2));
  game.seats.keeper.hand = [];
  game.seats.player = { hand: ['nose'], deck: ['tin-lid', 'cool-rag'], crossed: [], tipsy: 0, lid: false };
  game.queue = ['amber', 'water', 'kiln-red', 'water', 'kiln-red'];
  const first = pour(game);
  assert.deepEqual(first.last[1], { drinker: 'player', trick: 'tin-lid', threshold: 1, discarded: false });
  // Re-crossing 1 after the Keeper's pour or a cooling effect does not consume a card.
  const low = structuredClone(first);
  low.seats.player.tipsy = 0;
  low.queue = ['amber', 'kiln-red', 'water'];
  const again = pour(low);
  assert.equal(again.last.length, 1);
  assert.ok(again.seats.player.crossed.includes(1));
  const high = structuredClone(game);
  high.seats.player.hand = ['nose', 'tin-lid'];
  high.seats.player.deck = ['cool-rag'];
  high.seats.player.crossed = [1];
  high.queue = ['kiln-red', 'water'];
  high.seats.player.tipsy = 1;
  const full = pour(high);
  assert.deepEqual(full.last[1], { drinker: 'player', trick: 'cool-rag', threshold: 3, discarded: true });
  assert.deepEqual(full.seats.player.hand, ['nose', 'tin-lid']);
  const danger = structuredClone(high);
  danger.seats.player.tipsy = 4;
  const passedOut = pour(danger);
  assert.equal(passedOut.outcome, 'passout');
  assert.equal(passedOut.last[0].tipsy, 5);
  assert.equal(passedOut.last.length, 1);
  assert.deepEqual(passedOut.recap, []);
  assert.deepEqual(passedOut.seats.player.deck, ['cool-rag']);
  assert.deepEqual(settle(passedOut).effects, [{ type: 'curse', cardId: 'hungover' }]);
});

test('Keeper priority and target depend only on public composition, including tied water odds', () => {
  const rules = { remaining: { water: 2, amber: 1, 'kiln-red': 1 }, known: null, tipsy: 3, lid: false,
    legalTricks: ['tin-lid', 'nose', 'cool-rag'] };
  assert.deepEqual(keeperChoice(rules), { trick: 'cool-rag', drinker: 'keeper' });
  assert.deepEqual(keeperChoice({ ...rules, tipsy: 2 }), { trick: 'nose', drinker: 'keeper' });
  assert.deepEqual(keeperChoice({ ...rules, tipsy: 2, known: 'kiln-red' }), { trick: 'tin-lid', drinker: 'player' });
  assert.deepEqual(keeperChoice({ ...rules, known: 'water', lid: true, legalTricks: ['tin-lid'] }), { trick: undefined, drinker: 'keeper' });
  const a = cupDeal(customContext(2));
  a.queue = ['amber', 'water', 'kiln-red', 'kiln-red', 'water'];
  a.seats.keeper.hand = ['tin-lid'];
  a.seats.keeper.deck = ['cool-rag'];
  a.seats.keeper.crossed = [1];
  a.seats.keeper.tipsy = 1;
  const b = { ...a, queue: ['amber', 'kiln-red', 'water', 'water', 'kiln-red'], secondRound: [...a.secondRound].reverse() };
  assert.deepEqual(publicView(a), publicView(b));
  const [x, y] = [pour(a, 'keeper'), pour(b, 'keeper')];
  assert.deepEqual(x.last, y.last);
  assert.deepEqual(x.recap[0], y.recap[0]);
  assert.equal(x.recap[1].drinker, y.recap[1].drinker);
  assert.notEqual(x.recap[1].cup, y.recap[1].cup);
});

test('class draw is ASCII sorted, deduplicated and supports an empty class pool', () => {
  const common = id => ({ id, rarity: 'common' });
  const rng = { pick(ids) { assert.deepEqual(ids, ['A', 'a', 'z']); return ids[1]; } };
  assert.equal(cupPrize([common('z'), common('a'), common('A'), common('z'), { id: 'B', rarity: 'rare' }], rng).id, 'a');
  assert.equal(cupPrize([], rng), null);
  const context = { ...customContext(2), classCards: [] };
  const game = cupPath(context, game => game.phase === 'claim').reduce(play, cupDeal(context));
  assert.deepEqual(publicView(game).choices['mg-claim'], ['gold']);
  assert.equal(settle(play(game, ['mg-claim', 'gold']), 'gold').receipt.gold, 12);
  assert.notDeepEqual(createRng(JSON.stringify([7])).serialize(), createRng(JSON.stringify(['7'])).serialize());
});

test('both Sandbox schemas cold-replay the disclosed card, gold, draw, points loss, pass-out and forfeit', () => {
  const paths = Object.fromEntries(['win', 'draw', 'points-loss', 'passout'].map(outcome =>
    [outcome, cupPath(customContext(2), game => game.outcome === outcome)]));
  const mixed = { schema: SANDBOX_MIX_SCHEMA, rules: SANDBOX_MIX_RULES, jobCatalog: TRAVELER_JOB_CATALOG };
  for (const config of [{}, ...[true, false].map(includeLocal => ({ ...mixed, loot: { jobIds: ['rogue'], includeLocal } }))]) {
    const start = instant(2, config);
    assert.deepEqual([start.revision, start.route, start.scene.r, start.scene.col], [0, [], 1, 0]);
    assert.deepEqual(JSON.parse(serializeCustom(start)).commands, []);
    assert.deepEqual(cold(start), start);
    assert.deepEqual(resolveCustomOp(start, ['mg-drink', 'keeper']).params, {});
    for (const op of [['mg-drink'], ['mg-drink', 'player'], ['mg-trick', null], ['mg-trick', 'nose', null],
      ['mg-forfeit', null], ['mg-start', printing]]) assert.throws(() => dispatchCustom(start, op));
    const prize = start.scene.view.prize;
    const eligible = config.loot ? getTravelerJob('rogue').jobCards : getHeroClass('warrior').classCards;
    assert.ok(eligible.some(card => card.id === prize.id && card.rarity === 'common'));
    for (const [outcome, path] of Object.entries(paths)) {
      const settled = path.reduce((state, op) => cold(dispatchCustom(state, op)), start);
      assert.equal(settled.hp, start.hp);
      if (outcome === 'win') {
        assert.equal(settled.scene.phase, 'claim');
        assert.deepEqual(settled.scene.view.prize, prize);
        assert.equal(resolveCustomOp(settled, ['mg-claim', 'some-other-card']).allowed, false);
        const awarded = dispatchCustom(settled, ['mg-claim', prize.id]);
        assert.equal(awarded.deck.at(-1).cardId, prize.id);
        assert.equal(awarded.minigameReceipt.cardId, prize.id);
        assert.equal(awarded.gold, start.gold);
        assert.deepEqual(cold(awarded), awarded);
        assert.throws(() => dispatchCustom(awarded, ['mg-claim', prize.id]), /runEnded/);
        assert.equal(dispatchCustom(settled, ['mg-claim', 'gold']).gold, start.gold + 12);
        assert.equal(dispatchCustom(settled, ['mg-forfeit']).gold, start.gold);
      } else {
        assert.equal(settled.minigameReceipt.outcome, outcome);
        assert.equal(settled.gold, start.gold + (outcome === 'draw' ? 4 : 0));
        assert.equal(settled.deck.filter(card => card.cardId === 'hungover').length, outcome === 'passout' ? 1 : 0);
      }
    }
  }
  assert.throws(() => createSandboxRun({ pool: instantPool }));
  const regular = until(createSandboxRun({ pool: poolFor(undefined, { event: [printing] }) }), s => at(s, 'event', 3));
  assert.equal(dispatchCustom(regular, ['pass']).scene.r, 4);
  const started = dispatchCustom(regular, ['mg-start', KILN_CUP_DUEL]);
  const forfeited = dispatchCustom(started, ['mg-forfeit']);
  assert.equal(forfeited.scene.r, 4);
  assert.equal(cold(forfeited).minigameReceipt.outcome, 'forfeit');
});

test('only one Story Row-6 door opens, using the locked job for its prize and sealing in one revision', () => {
  const { map, door, col, context } = mouthDoor();
  const opposite = towerReachable(travelerTowerView(map))[1 - col];
  assert.equal(towerMinigameEntry(travelerTowerView(act(map, 'select-node', opposite.id))), null);
  const projected = travelerTowerView(door);
  assert.equal(towerMinigameEntry(projected), KILN_CUP_DUEL);
  assert.equal(towerMinigameEntry({ ...projected, activeLeg: { ...projected.activeLeg, depthId: 'tower:22' } }), null);
  assert.equal(towerMinigameEntry({ ...projected, activeLeg: { ...projected.activeLeg, routeKind: 'commission' } }), null);
  const open = gameAction(door, 'mg-start', KILN_CUP_DUEL);
  const prize = towerCupPrize(projected);
  assert.deepEqual(open.activeLeg.scene.view.prize, prize);
  for (const policy of [canOffer, canAcquire]) assert.ok(policy(open.activeLeg.jobId, { kind: 'event', worldId: 'kiln' }, prize));
  for (const [verb, entity] of [['mg-drink', 'player'], ['mg-trick', 'invalid'], ['mg-start', KILN_CUP_DUEL], ['pass', null]]) {
    assert.equal(resolveTravelerVerb(open, verb, entity).allowed, false);
  }
  const run = goal => cupPath(context, goal).reduce((state, [verb, entity]) => gameAction(state, verb, entity), open);
  const claim = run(game => game.phase === 'claim');
  const wrongJob = getTravelerJob('rogue').jobCards.find(card => card.rarity === 'common');
  assert.equal(resolveTravelerVerb(claim, 'mg-claim', wrongJob.id).allowed, false);
  const won = gameAction(claim, 'mg-claim', prize.id);
  assert.equal(won.activeLeg.newCargo.at(-1).card.cardId, prize.id);
  assert.equal(won.activeLeg.scheduledWinsThisLeg, open.activeLeg.scheduledWinsThisLeg);
  assert.equal(won.base.treasury, open.base.treasury);
  assert.equal(gameAction(claim, 'mg-claim', 'gold').activeLeg.earnedLeft, open.activeLeg.earnedLeft + 12);
  assert.deepEqual(deserializeTraveler(serializeTraveler(won)).activeLeg, won.activeLeg);

  for (const state of [open, claim]) {
    for (const next of [step(state, recallCommand(state)), act(state, 'recall'), act(state, 'return'), gameAction(state, 'mg-forfeit')]) {
      assert.equal(next.revision, state.revision + 1);
      const row = next.chronicleLedger.routes[state.activeLeg.routeKey].rows.at(-1);
      assert.equal(row.done, true);
      assert.equal(row.receipt[1].outcome, 'forfeit');
      assert.equal(row.receipt[1].gold, 0);
      assert.deepEqual(next.base.curses, []);
      assert.equal(next.ledgerHead.pendingEntries.at(-1).receipts.filter(r => r.kind === 'minigame').length, 1);
    }
  }

  const passedOut = run(game => game.outcome === 'passout');
  const [curse] = passedOut.base.curses;
  assert.deepEqual([curse.cardId, curse.combatsRemaining], ['hungover', 2]);
  assert.equal(passedOut.activeLeg.hp, open.activeLeg.hp);
  assert.equal(passedOut.activeLeg.earnedLeft, open.activeLeg.earnedLeft);
  assert.equal(passedOut.activeLeg.deck.filter(card => card.cardId === curse.cardId).length, 1);
  const recalled = step(passedOut, recallCommand(passedOut));
  const restored = embark(deserializeTraveler(serializeTraveler(recalled)));
  assert.deepEqual(restored.base.curses, [curse]);
  assert.ok(restored.activeLeg.deck.some(card => card.id === curse.id));
  assert.ok(!restored.base.vaultCards.some(card => card.cardId === curse.cardId));
  assert.equal(towerReachable(travelerTowerView(restored))[0].r, 7);
  const first = countEraCurses(restored.activeLeg.deck, 'combat-1').deck;
  assert.equal(first.find(card => card.id === curse.id).combatsRemaining, 1);
  assert.deepEqual(countEraCurses(first, 'combat-1').deck, first);
  assert.deepEqual(countEraCurses(first, 'combat-2').cleared, [curse.id]);
});

test('legacy Custom and legacy Tower projections reject duel commands', () => {
  for (const config of [{}, { lab: { mechanicIds: ['verdict'], openingSamples: true, curseStress: false } }]) {
    const legacy = cold(createCustomRun(config));
    assert.equal(resolveCustomOp(legacy, ['mg-start', KILN_CUP_DUEL]).allowed, false);
    assert.equal(resolveCustomOp(legacy, ['mg-drink', 'keeper']).allowed, false);
  }
  const { equippedJobId, ...legacy } = travelerTowerView(mouthDoor().door);
  const { jobId, ...activeLeg } = legacy.activeLeg;
  for (const schema of ['worlds/6', 'worlds/7']) {
    assert.equal(resolveTowerVerb({ ...legacy, schema, activeLeg }, 'mg-start', KILN_CUP_DUEL).allowed, false);
  }
});
test('all four locked floor and event SHA-256 hashes stay byte-identical', () => {
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const floors = [...ACT2_FLOORS, ...ACT3_FLOORS];
  assert.equal(sha(readFileSync(new URL('../fixtures/floor-packs/w50-oracle.json', import.meta.url))),
    '77c0a989d558478be8c5b87eb22f586922c1fb89d2af96aedf98798555036d62');
  assert.equal(sha(JSON.stringify([FLOOR_CARD_PACKS.map(p => [p.id, p.eventCards.map(e => e.sourceId)]),
    floors.map(p => [p.id, p.events.map(e => e.id)])])), '6281775f58bc81ce3f4f5be1c1ff39bbd77c3962fc7bcd150c7c150ff3228e1a');
  assert.equal(sha(JSON.stringify(FLOOR_PRESETS.map(p => [p.id, p.printingIds]))),
    '8922cbd19479ba016459d2744a2d9329f6096205b33f0a6f19427e4fbd01df01');
  assert.equal(sha(JSON.stringify([ERA_EVENTS, ...floors.map(p => [p.id, p.events])])),
    '3a377981f33c8198dee2166a7af8a20b721887ad1b71708567c0681f11b8363c');
});
