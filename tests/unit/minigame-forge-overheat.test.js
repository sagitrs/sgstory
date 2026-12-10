import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createCustomRun, createSandboxRun, customMinigameEntry, customSandboxUpgrade, dispatchCustom,
  resolveCustomOp, SANDBOX_MIX_RULES, SANDBOX_MIX_SCHEMA } from '../../src/engine/custom-run.js';
import { deserializeCustom, serializeCustom } from '../../src/engine/custom-serialize.js';
import { FORGE_OVERHEAT, forgeBand, forgeOverheat } from '../../src/engine/forge-overheat.js';
import { quoteReturn, resolveTowerVerb, towerMinigameEntry, towerMinigameUpgrades, towerReachable } from '../../src/engine/tower-run.js';
import { resolveTravelerVerb, travelerTowerView } from '../../src/engine/traveler-run.js';
import { deserializeTraveler, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { FLOOR_PRESETS } from '../../src/worlds/encounter-presets.js';
import { ERA_EVENTS } from '../../src/worlds/era-rules.js';
import { FLOOR_CARD_PACKS } from '../../src/worlds/floor-card-packs.js';
import { ACT2_FLOORS } from '../../src/worlds/tower-act2.js';
import { ACT3_FLOORS } from '../../src/worlds/tower-act3.js';
import { TRAVELER_JOB_CATALOG } from '../../src/worlds/traveler-jobs.js';
import { act, embark, step } from '../fixtures/traveler-policy.js';
import { crownDoor, charcoal, decisionSeed, gameAction, instantPool, printing, recallCommand } from '../fixtures/forge-overheat.js';
import { at, poolFor, until } from '../fixtures/sandbox-policy.js';

const emptyEconomy = { upgrade: () => null };
function* permutations(items) {
  if (!items.length) { yield []; return; }
  for (const item of items) {
    for (const rest of permutations(items.filter(other => other !== item))) yield [item, ...rest];
  }
}

test('each of 720 charcoal permutations across every reachable technique state', () => {
  const outcomes = new Set();
  let decks = 0, states = 0;
  for (const order of permutations([2, 3, 4, 5, 6, 7])) {
    decks++;
    const initial = forgeOverheat.deal({ rng: () => ({ shuffle: () => order }), upgrades: [] });
    const stack = [initial], seen = new Set();
    while (stack.length) {
      const state = stack.pop();
      const { phase, temperature, draws, peek, stoker, used, outcome } = state;
      const key = JSON.stringify([phase, temperature, draws, peek, stoker, [...used].sort(), outcome]);
      if (seen.has(key)) continue;
      seen.add(key);
      states++;
      const view = forgeOverheat.publicView(state);
      assert.deepEqual(view.remaining, order.slice(draws).sort((a, b) => a - b));
      assert.equal('order' in view, false);
      if (state.order.length > 1) {
        const swap = peek === null ? [...state.order].reverse() : [peek, ...state.order.slice(1).reverse()];
        assert.deepEqual(forgeOverheat.publicView({ ...state, order: swap }), view);
      }
      if (phase === 'terminal') {
        outcomes.add(outcome);
        const result = forgeOverheat.settle(state, undefined, emptyEconomy);
        assert.equal(result.receipt.gold, { forfeit: 0, unbaked: 0, rough: 4, tempered: 9, perfect: 17, overheat: 2 }[outcome]);
        assert.equal(view.legal.length, 0);
        continue;
      }
      assert.equal(phase, 'play');
      assert.ok(state.order.length && temperature <= 21);
      assert.equal(view.legal.includes('mg-peek'), state.order.length > 1 && !used.includes('mg-peek'));
      assert.equal(view.legal.includes('mg-quench'), draws > 0 && !used.includes('mg-quench'));
      assert.equal(view.legal.includes('mg-vent'), temperature > 0 && !used.includes('mg-vent'));
      for (const verb of view.legal) {
        const next = forgeOverheat.step(state, [verb]);
        if (verb === 'mg-vent') assert.deepEqual([next.temperature, next.peek, next.stoker], [Math.max(0, temperature - 6), peek, stoker]);
        if (verb === 'mg-stoker') assert.deepEqual([next.temperature, next.peek, next.stoker], [temperature, peek, true]);
        if (verb === 'mg-peek') assert.deepEqual([next.temperature, next.draws, next.peek], [temperature, draws, order[draws]]);
        if (verb === 'mg-quench' || verb === 'mg-coal') {
          const delta = order[draws] + (stoker ? 2 : 0) - (verb === 'mg-quench' ? 2 : 0);
          assert.deepEqual([next.temperature, next.stoker, next.peek], [temperature + delta, false, null]);
          const finishes = verb === 'mg-quench' || draws === 5 || next.temperature > 21;
          assert.equal(next.phase, finishes ? 'terminal' : 'play');
          if (finishes) assert.equal(next.outcome, forgeBand(next.temperature));
        }
        stack.push(next);
      }
    }
  }
  assert.equal(decks, 720);
  assert.ok(states > 200_000);
  assert.deepEqual([...outcomes].sort(), ['forfeit', 'overheat', 'perfect', 'rough', 'tempered', 'unbaked']);
  assert.notDeepEqual(charcoal(7), charcoal('7'));
});

const draw = (state, times) => {
  for (let i = 0; i < times; i++) state = dispatchCustom(state, ['mg-coal']);
  return state;
};
const cold = state => deserializeCustom(serializeCustom(state), { cache: false });
const mixed = { schema: SANDBOX_MIX_SCHEMA, rules: SANDBOX_MIX_RULES, jobCatalog: TRAVELER_JOB_CATALOG,
  loot: { jobIds: ['rogue', 'warrior'], includeLocal: false } };
test('instant revision zero discriminator, cold replay, and single atomic Perfect claim', () => {
  for (const config of [{}, mixed]) {
    const start = createCustomRun({ seed: decisionSeed, pool: instantPool, ...config }, { instantPlaytest: true });
    assert.deepEqual([start.revision, start.route, start.scene.r, start.scene.col], [0, [], 1, 0]);
    assert.deepEqual(JSON.parse(serializeCustom(start)).commands, []);
    assert.deepEqual(cold(start), start);
    assert.deepEqual(resolveCustomOp(start, ['mg-coal']).params, {});
    const twentyOne = draw(start, 5);
    assert.deepEqual([twentyOne.scene.phase, twentyOne.scene.view.temperature, twentyOne.gold], ['play', 21, start.gold]);
    const claim = dispatchCustom(twentyOne, ['mg-take-out']);
    assert.equal(claim.scene.phase, 'claim');
    assert.equal(claim.gold, start.gold);
    assert.deepEqual(cold(claim), claim);
    assert.equal(resolveCustomOp(claim, ['mg-claim', 'unknown']).allowed, false);
    assert.equal(resolveCustomOp(claim, ['mg-coal']).allowed, false);
    const id = claim.scene.view.upgrades[0].instanceId;
    const won = dispatchCustom(cold(claim), ['mg-claim', id]);
    assert.equal(won.gold, start.gold + 9);
    assert.equal(won.deck.find(card => card.id === id).upgraded, true);
    assert.equal(won.minigameReceipt.upgrade, id);
    assert.deepEqual(cold(won), won);
    assert.throws(() => dispatchCustom(won, ['mg-claim', id]), /runEnded/);
    const skip = dispatchCustom(claim, ['mg-claim', 'skip']);
    assert.equal(skip.gold, won.gold);
    assert.deepEqual(skip.deck, start.deck);
    const lost = dispatchCustom(claim, ['mg-forfeit']);
    assert.equal(lost.gold, start.gold);
    assert.equal(lost.minigameReceipt.outcome, 'forfeit');
  }
  assert.throws(() => createSandboxRun({ pool: instantPool }), /expected an array/);
  for (const pool of [{ ...instantPool, event: [] },
    { ...instantPool, event: [printing, printing] },
    { ...instantPool, event: FLOOR_PRESETS[0].printingIds.filter(id => id.startsWith('era/event')).slice(0, 1) },
    { ...instantPool, normal: poolFor().normal }]) {
    assert.throws(() => createSandboxRun({ pool }, { instantPlaytest: true }), /invalid instant playtest pool/);
  }
  const start = createSandboxRun({ pool: instantPool }, { instantPlaytest: true });
  for (const malformed of [['mg-coal', null], ['mg-claim'], ['mg-start', printing], ['mg-peek', {}]]) {
    assert.throws(() => dispatchCustom(start, malformed));
  }
});

test('ordinary Sandbox node can pass or start and reconstructs its receipt after cold replay', () => {
  const open = until(createSandboxRun({ seed: 0, pool: poolFor(undefined, { event: [printing] }) }), s => at(s, 'event', 3));
  assert.equal(customMinigameEntry(open), FORGE_OVERHEAT);
  assert.equal(resolveCustomOp(open, ['attack', 'anyone']).allowed, false);
  assert.equal(dispatchCustom(open, ['pass']).scene.r, 4);
  const playing = dispatchCustom(open, ['mg-start', FORGE_OVERHEAT]);
  assert.equal(resolveCustomOp(playing, ['pass']).allowed, false);
  const lost = dispatchCustom(playing, ['mg-forfeit']);
  assert.equal(lost.scene.r, 4);
  assert.equal(lost.minigameReceipt.outcome, 'forfeit');
  assert.deepEqual(cold(lost), lost);
});

const crown = crownDoor(false, 3);
test('Story restricts the door and seals on direct RETURN, recall and return from play or claim', () => {
  const { map, door, col } = crown;
  const other = towerReachable(travelerTowerView(map))[1 - col];
  assert.equal(towerMinigameEntry(travelerTowerView(act(map, 'select-node', other.id))), null);
  assert.equal(towerMinigameEntry(travelerTowerView(crownDoor().door)), FORGE_OVERHEAT);
  assert.equal(towerMinigameEntry(travelerTowerView(door)), FORGE_OVERHEAT);
  assert.equal(resolveTravelerVerb(door, 'mg-start', FORGE_OVERHEAT, null).allowed, false);
  assert.throws(() => step(door, { ...resolveTravelerVerb(door, 'mg-start', FORGE_OVERHEAT).command, confirmed: true }));
  const open = gameAction(door, 'mg-start', FORGE_OVERHEAT);
  assert.equal(resolveTravelerVerb(open, 'pass').allowed, false);
  assert.equal(resolveTravelerVerb(open, 'attack', 'challenger').allowed, false);
  assert.equal(resolveTravelerVerb(open, 'mg-start', FORGE_OVERHEAT).allowed, false);
  assert.deepEqual(resolveTravelerVerb(open, 'mg-peek').params, {});
  let finish = open;
  for (let i = 0; i < 5; i++) finish = gameAction(finish, 'mg-coal');
  finish = gameAction(finish, 'mg-take-out');
  assert.equal(finish.activeLeg.scene.phase, 'claim');
  for (const state of [open, finish]) {
    const quote = quoteReturn(travelerTowerView(state));
    for (const recalled of [step(state, recallCommand(state)), act(state, 'recall'), act(state, 'return')]) {
      const route = recalled.chronicleLedger.routes[state.activeLeg.routeKey];
      assert.equal(recalled.revision, state.revision + 1);
      assert.equal(recalled.lastReturn.earnedReturned, quote.earnedReturned);
      assert.equal(route.rows.at(-1).done, true);
      assert.equal(route.rows.at(-1).receipt[1].outcome, 'forfeit');
      assert.equal(recalled.ledgerHead.pendingEntries.at(-1).receipts.filter(r => r.kind === 'minigame').length, 1);
      const resumed = embark(recalled, {}, 'tower:23');
      assert.equal(towerReachable(travelerTowerView(resumed))[0].r, 7);
    }
  }
  const won = gameAction(finish, 'mg-claim', 'skip');
  assert.equal(won.activeLeg.earnedLeft, finish.activeLeg.earnedLeft + 9);
  assert.equal(won.activeLeg.scheduledWinsThisLeg, finish.activeLeg.scheduledWinsThisLeg);
  assert.equal(won.activeLeg.hp, finish.activeLeg.hp);
  assert.equal(won.base.treasury, finish.base.treasury);
  assert.equal(resolveTravelerVerb(won, 'mg-claim', 'skip').allowed, false);
  assert.deepEqual(deserializeTraveler(serializeTraveler(won)).activeLeg, won.activeLeg);
});

test('upgrade targets use job, Lab and Masterwork faces and exclude training copies', () => {
  const masterwork = { id: 'card-100', cardId: 'thousand-forge-chisel', upgraded: true, forgeRank: 3 };
  const story = travelerTowerView(crown.door);
  const deck = [...story.activeLeg.deck, masterwork, { ...masterwork, id: 'training-100', temporary: true }];
  const options = towerMinigameUpgrades({ ...story, activeLeg: { ...story.activeLeg, deck } });
  assert.equal(options.find(card => card.instanceId === masterwork.id).forgeRankAfter, 4);
  assert.ok(!options.some(card => card.instanceId === 'training-100'));
  const custom = createCustomRun({ ...mixed, pool: instantPool,
    lab: { mechanicIds: ['verdict'], openingSamples: true, curseStress: false } }, { instantPlaytest: true });
  const crossJob = { id: 'card-101', cardId: 'blade-dance', upgraded: false };
  const withCards = { ...custom, deck: [...custom.deck, masterwork, crossJob] };
  assert.ok(customSandboxUpgrade(withCards, crossJob.id)?.after.flags.upgraded);
  assert.equal(customSandboxUpgrade(withCards, masterwork.id).instance.forgeRank, 4);
  assert.ok(custom.scene.view.upgrades.some(card => card.before.id === 'lv-writ'));
});

test('pinned legacy reducers cannot open a minigame', () => {
  for (const config of [{}, { lab: { mechanicIds: ['verdict'], openingSamples: true, curseStress: false } }]) {
    const legacy = createCustomRun(config);
    assert.equal(resolveCustomOp(cold(legacy), ['mg-start', FORGE_OVERHEAT]).allowed, false);
    assert.ok(!Object.hasOwn(JSON.parse(serializeCustom(legacy)), 'pool'));
  }
  const { equippedJobId, ...tower } = travelerTowerView(crown.door);
  const { jobId, ...activeLeg } = tower.activeLeg;
  assert.equal(resolveTowerVerb({ ...tower, activeLeg }, 'mg-start', FORGE_OVERHEAT).allowed, false);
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
