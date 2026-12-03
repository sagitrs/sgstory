import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createRun, createRunReceipt, dispatch, dispatchWithOutcome } from '../../src/engine/run.js';
import { deserializeState, serializeState, validateState } from '../../src/engine/serialize.js';
import { getReachableNodeIds } from '../../src/engine/topology.js';
import { describeConnectionPreview } from '../../src/ui/viewmodel.js';
import { chooseAction } from '../../tests/fixtures/climb-policy.js';
import { aggregateEpisodes } from '../balance/metrics.mjs';
import { parseArgsForArena, runArena } from '../balance/run.mjs';
import { evidenceDir, identity, sha256, writeJson } from './evidence.mjs';
import { auditCorners, auditPrintings } from './g2-printings.mjs';

const out = await evidenceDir();
const meta = identity();
const report = { ...meta, streams: [], printings: [], corners: {} };
const heroes = ['warrior', 'rogue'];
const seeds = [0, ...Array.from({ length: 15 }, (_, i) => i + 1), ...Array.from({ length: 8 }, (_, i) => -1 - i),
  ...Array.from({ length: 8 }, (_, i) => `00${i}`)];
const isTerminal = s => s.phase === 'defeat' || s.phase === 'victory';
const embarkCommand = heroId => ({ type: 'EMBARK', heroId, nodeId: 'portal-f21' });
const encode = serializeState;
const bounds = (n, hi) => assert.ok(Number.isSafeInteger(n) && n >= 0 && n <= hi, `${n} outside [0, ${hi}]`);

function step(state, action, before = encode(state)) {
  const { state: next, outcome } = dispatchWithOutcome(state, action);
  assert.equal(encode(dispatch(state, action)), encode(next), 'traced/untraced state or RNG diverged');
  assert.equal(encode(state), before, 'dispatch changed its input');
  assert.deepEqual(outcome.destination, { floor: next.floor, nodeId: next.currentNodeId, phase: next.phase });
  return { next, outcome };
}

function invariants(state, index) {
  // Strict canonical validation includes reachable historical paths, scene
  // payload/phase consistency, registered definitions and legal RNG encoding.
  validateState(state);
  bounds(state.player.hp, state.player.maxHp);
  bounds(state.player.gold, 100_000);
  const c = state.combat;
  if (!c) return;
  assert.deepEqual(c.rng, state.rng);
  assert.equal(c.player.hp, state.player.hp);
  bounds(c.player.energy, c.player.maxEnergy + 32 * (index + 1)); // generation may legally exceed maxEnergy
  assert.ok(c.hand.length <= c.player.maxHandSize);
  for (const e of c.enemies) bounds(e.hp, e.maxHp);
  const cards = [...c.hand, ...c.drawPile, ...c.discardPile, ...c.exhaustPile, ...c.powers];
  assert.equal(new Set(cards.map(c => c.id)).size, cards.length);
  assert.deepEqual(cards.filter(c => !c.id.startsWith('temp-')).sort((a, b) => a.id.localeCompare(b.id)),
    [...state.deck].sort((a, b) => a.id.localeCompare(b.id)));
  for (const card of cards.filter(c => c.id.startsWith('temp-'))) {
    assert.equal(card.upgraded, false);
    assert.ok(c.cards.some(def => def.id === card.cardId));
    assert.ok(Number(card.id.slice(5)) < c.nextTempId);
  }
}

function auditStream(heroId, seed) {
  let state = createRun({ seed, heroId });
  const actions = [], snapshots = [], factDigests = [];
  let midCombat;
  try {
    for (;;) {
      const before = encode(state);
      snapshots.push(before);
      invariants(state, actions.length);
      if (state.combat?.turn >= 2 && midCombat === undefined) midCombat = actions.length;
      if (state.phase === 'base' && state.lastReceipt) break;
      assert.ok(actions.length < 1000 && (state.combat?.turn ?? 0) < 70, 'run exceeded action/turn budget');
      const illegal = { type: 'PLAY_CARD', cardInstanceId: 'not-in-hand', targetId: 'not-a-target' };
      for (const send of [dispatch, dispatchWithOutcome]) assert.throws(() => send(state, illegal), /hand|action card/);
      const action = state.phase === 'base' ? embarkCommand(heroId) : isTerminal(state) ? { type: 'RETURN_TO_BASE' } : chooseAction(state);
      const cardId = action.cardInstanceId ?? (state.phase === 'base' ? `embark-${heroId}` : state.combat?.hand[0]?.id ?? 'not-in-hand');
      const hit = action.targetId ?? (state.phase === 'base' ? 'portal-f21' : 'player');
      for (const [id, target] of [[cardId, hit], [illegal.cardInstanceId, illegal.targetId]]) {
        const preview = describeConnectionPreview(state, id, target);
        assert.equal(Object.hasOwn(preview, 'facts'), false);
        assert.deepEqual(describeConnectionPreview(state, id, target), preview);
      }
      assert.equal(encode(state), before, 'illegal action/preview mutated state or RNG');
      if (action.type === 'SELECT_NODE') assert.ok(getReachableNodeIds(state.graph, state.currentNodeId, state.visitedNodeIds).includes(action.nodeId));
      actions.push(action);
      const { next, outcome } = step(state, action, before);
      if (isTerminal(state)) assert.deepEqual(next, { ...createRun({ seed, heroId }), lastReceipt: createRunReceipt(state) });
      factDigests.push(sha256(JSON.stringify(outcome)));
      state = next;
    }
    assert.ok(Number.isInteger(midCombat), 'missing mid-combat checkpoint');
    const midpoint = Math.floor(actions.length / 2);
    for (const checkpoint of [midpoint, midCombat]) {
      let copy = deserializeState(snapshots[checkpoint]);
      assert.equal(encode(copy), snapshots[checkpoint]);
      for (let i = checkpoint; i < actions.length; i++) {
        const { next, outcome } = step(copy, actions[i]);
        assert.equal(encode(next), snapshots[i + 1], `replay diverged at step ${i + 1} from ${checkpoint}`);
        assert.equal(sha256(JSON.stringify(outcome)), factDigests[i], `ordered outcome facts diverged at step ${i + 1}`);
        copy = next;
      }
    }
    return { heroId, seed, seedType: typeof seed, steps: actions.length, midpoint, midCombat,
      terminal: state.lastReceipt.outcome, floor: state.lastReceipt.floor, snapshotSha256: sha256(encode(state)) };
  } catch (error) {
    report.reproducer = { heroId, seed, actions, phase: state.phase, floor: state.floor, node: state.currentNodeId };
    throw error;
  }
}

try {
  const arenaArgs = ['--seeds', '200', '--start-seed', '0', '--heroes', 'warrior,rogue', '--bots', 'all', '--format', 'json', '--out', join(out, 'G2-arena.json')];
  const config = parseArgsForArena(arenaArgs);
  const episodes = runArena(config);
  const arena = aggregateEpisodes(episodes);
  const baseReturnFailures = episodes.filter(e => !e.returnedToBase).map(({ heroId, seed, botId, outcome }) => ({ heroId, seed, botId, outcome }));
  await writeJson(out, 'G2-arena.json', { ...meta, arenaArgs, seedRange: { startSeed: config.startSeed, seeds: config.seeds },
    ...arena, baseReturns: episodes.length - baseReturnFailures.length, baseReturnFailures });
  assert.equal(arena.winRateMatrix.length, 8);
  assert.ok(arena.winRateMatrix.every(pair => pair.attempts === 200));
  assert.equal(arena.totals.attempts, 1600);
  assert.equal(arena.totals.wins + arena.totals.defeats, 1600);
  assert.equal(arena.totals.crashes, 0);
  assert.equal(arena.totals.softlocks, 0);
  assert.deepEqual(baseReturnFailures, []);
  console.log('G2 arena:', JSON.stringify(arena.totals));
  report.printings = auditPrintings();
  report.corners = auditCorners();
  for (const heroId of heroes) {
    for (const seed of seeds) report.streams.push(auditStream(heroId, seed));
    console.log(`G2 ${heroId}: ${seeds.length} streams, both replays identical`);
  }
  report.steps = report.streams.reduce((sum, s) => sum + s.steps, 0);
} catch (error) {
  report.failure = error.stack;
  throw error;
} finally { await writeJson(out, 'G2-invariants.json', report); }
