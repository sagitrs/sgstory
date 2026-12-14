import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dwarvenSaboteurDuel as mine } from '../../src/engine/dwarven-saboteur-duel.js';
import { SABOTEUR_DIG_PRINTING } from '../../src/worlds/minigame-printings.js';
import { saboteurDeal } from '../fixtures/saboteur-policy.js';
import {
  digDelta, digDirections, digPreview, digRecap, digTile, planDigTransition, playDigTimeline,
} from '../../src/ui/dig-stage.js';

const deal = seed => saboteurDeal(seed, 'tavern/' + SABOTEUR_DIG_PRINTING);
const place = (slot, cell, rot = 0) => ['mg-place', slot, cell, rot];
const fixture = [place(0, 8), ['mg-survey', 2, 11], place(1, 9), ['mg-blast', 0, 10],
  ['mg-survey', 2, 5], place(2, 10, 3), place(0, 16)];

function commit(game, action) {
  const before = mine.publicView(game);
  const next = mine.step(game, action);
  const after = next.phase === 'terminal' ? mine.settle(next).receipt : mine.publicView(next);
  const original = structuredClone({ before, action, after });
  const delta = digDelta(before, action, after);
  const plan = planDigTransition(delta);
  assert.deepEqual({ before, action, after }, original);
  return { before, after, delta, plan, next };
}

const disconnected = () => commit(mine.step(deal(5), place(0, 8)), place(1, 9));

test('Tavern seed 0, seven accepted actions through the receipt-only gold connection', () => {
  let game = deal(0);
  const turns = fixture.map(action => {
    const result = commit(game, action);
    game = result.next;
    return result;
  });
  const [start, survey, plug, blast, deduce, tee, gold] = turns;
  assert.deepEqual(start.delta.enemy, { card: 'rockfall', reason: 'no-target' });
  assert.match(digRecap(start.delta), /Rockfall No legal target/);
  assert.equal(survey.after.cells[11].vein, 'cave-in');
  assert.deepEqual(plug.delta.enemy, { card: 'dead-end', cell: 10, rot: 3 });
  assert.deepEqual(plug.delta.broken, [10]);
  assert.deepEqual(plug.plan.cues.map(c => c.id), ['dig.join', 'dig.plug']);
  assert.match(digTile(plug.after.cells[10], 10, plug), /dig-stage-card/);
  assert.match(digRecap(plug.delta, 'zh'), /岩塞 E2/);
  assert.deepEqual(blast.after.cells[10], { kind: 'empty' });
  assert.deepEqual(blast.delta.broken, [10]);
  assert.deepEqual(deduce.after.cells[17], { kind: 'goal', vein: 'gold-vein', deduced: true });
  for (const tool of [survey, blast, deduce]) {
    assert.deepEqual(tool.before.saboteur, tool.after.saboteur);
    assert.equal(tool.delta.enemy, null);
    assert.ok(!tool.plan.steps.some(s => s.kind === 'reveal'));
  }
  assert.equal(tee.after.cells[10].mask, 13);
  assert.deepEqual(tee.delta.enemy, { card: 'stumble', reason: 'stumble' });
  for (const miss of [start, tee]) {
    assert.deepEqual(miss.delta.broken, []);
    assert.deepEqual(miss.delta.unlit, []);
    assert.deepEqual(miss.plan.steps.map(s => s.kind), ['join', 'reveal']);
    assert.deepEqual(miss.plan.cues, [{ id: 'dig.join', delayMs: 0 }]);
  }
  assert.deepEqual(gold.after, { outcome: 'gold-vein', gold: 22 });
  assert.deepEqual(gold.delta, { joined: [16, 17], enemy: null, broken: [], unlit: [],
    goal: { cell: 17, outcome: 'gold-vein' } });
});

test('Tavern seed 5, rockfall after D2 lights preserves the broken C2 outline and dark D2 lamp', () => {
  const turn = disconnected();
  const { delta, after } = turn;
  assert.deepEqual(after.cells[9], { kind: 'tunnel', mask: 10, connected: false });
  assert.deepEqual(delta, { joined: [9], enemy: { card: 'rockfall', cell: 8 },
    broken: [8], unlit: [8, 9], goal: null });
  const tile = digTile(after.cells[8], 8, turn);
  assert.match(tile, /data-removed="true"/);
  assert.match(tile, /M32 32V0 M32 32H64 M32 32H0/);
  assert.match(tile, /dig-stage-impact/);
  assert.match(digTile(after.cells[9], 9, turn), /data-dark="true"/);
  assert.match(digRecap(delta), /Rockfall C2.*Lights out C2 · D2/);
});

test('Blast disconnects before the reaction phase, a new tee relights islands in BFS order', () => {
  const game = { ...deal(0), faceUp: null, hand: ['blast', 'tee', 'survey'] };
  game.board[8] = 11;
  game.board[2] = 6;
  game.board[3] = 9;
  game.board[9] = 10;
  const blast = commit(game, ['mg-blast', 0, 8]);
  assert.deepEqual(blast.delta, { joined: [], enemy: null, broken: [8], unlit: [2, 3, 8, 9], goal: null });
  assert.deepEqual(blast.plan.cues.map(c => c.id), ['dig.collapse']);
  const reconnect = commit(blast.next, place(1, 8));
  assert.deepEqual(reconnect.delta.joined, [8, 2, 9, 3]);
  assert.deepEqual(reconnect.plan.steps.map(s => s.delayMs), [0, 60, 120, 180]);
  assert.deepEqual(reconnect.delta.unlit, []);
});

test('No-target tools, stale recap and a discard that consumes a fresh enemy card', () => {
  const game = { ...deal(0), hand: ['blast', 'survey', 'tee'], revealed: [5, 11] };
  const view = mine.publicView(game);
  assert.deepEqual(view.targets.slice(0, 2), [[[]], [[]]]);
  assert.equal(mine.allows(view, ['mg-blast', 0, 8]), false);
  assert.equal(mine.allows(view, ['mg-survey', 1, 17]), false);
  const { before, after, delta } = commit(game, ['mg-discard', 0]);
  assert.equal(delta.enemy.reason, 'no-target');
  for (const count of [0, 2]) {
    after.saboteur.recap = Array(count).fill(delta.enemy);
    assert.equal(digDelta(before, ['mg-discard', 0], after).enemy, null);
  }
  after.saboteur.recap = [delta.enemy];
  after.last.reacted = false;
  assert.equal(digDelta(before, ['mg-discard', 0], after).enemy, null);
});

test('Empty hand, deep cashout, forfeit and unconnected receipts never reveal a goal', () => {
  const game = { ...deal(0), hand: ['tee', null, null], deck: [] };
  const empty = commit(game, ['mg-discard', 0]);
  assert.deepEqual(empty.after, { outcome: 'cashout', gold: 0 });
  assert.equal(empty.delta.enemy, null);
  const deep = commit(game, place(0, 8));
  assert.deepEqual(deep.after, { outcome: 'deep-cashout', gold: 4 });
  assert.deepEqual(deep.delta, { joined: [8], enemy: null, broken: [], unlit: [], goal: null });
  const live = mine.step(deal(0), place(0, 8));
  assert.deepEqual(commit(live, ['mg-cashout']).after, deep.after);
  assert.deepEqual(commit(live, ['mg-forfeit']).after, { outcome: 'forfeit', gold: 0 });
  assert.equal(digDelta(deep.before, place(0, 8), { outcome: 'cave-in' }).goal, null);
});

test('Only an actual connection discloses cave-in or ore, even with a face-up enemy card', () => {
  const game = fixture.slice(0, 4).reduce(mine.step, deal(0));
  for (const [outcome, gold] of [['cave-in', 0], ['minor-ore', 9]]) {
    const veins = [...game.veins];
    const i = veins.indexOf(outcome);
    [veins[1], veins[i]] = [veins[i], veins[1]];
    const turn = commit({ ...game, veins }, place(1, 10));
    assert.deepEqual(turn.after, { outcome, gold });
    assert.deepEqual(turn.delta.goal, { cell: 11, outcome });
    assert.equal(turn.delta.enemy, null);
  }
});

test('Swapping hidden goals cannot change public deltas or sensory plans', () => {
  const game = deal(5);
  const other = { ...game, veins: [...game.veins].reverse() };
  assert.notDeepEqual(game.veins, other.veins);
  const project = initial => {
    const { before, after, delta, plan } = commit(mine.step(initial, place(0, 8)), place(1, 9));
    return { before, after, delta, plan };
  };
  assert.deepEqual(project(game), project(other));
});

test('Preview shows only the requested ports and does not introduce a control', () => {
  assert.equal(digDirections(13), 'Up·Down·Left');
  assert.equal(digDirections(13, 'zh'), '上下左');
  assert.match(digPreview(13), /M32 32V0 M32 32V64 M32 32H0/);
  assert.doesNotMatch(digPreview(13), /H64|button|tabindex/);
  assert.equal(digPreview(0), '');
});

test('Rockfall phases scale with pace, reduced motion leaves one immediate cue', () => {
  const { delta, plan } = disconnected();
  assert.equal(plan.durationMs, 640);
  assert.deepEqual(plan.steps.map(s => [s.kind, s.delayMs, s.durationMs]), [
    ['join', 0, 240], ['reveal', 240, 220], ['collapse', 460, 180], ['dim', 460, 180], ['dim', 460, 180],
  ]);
  const fast = planDigTransition(delta, { pace: 'fast' });
  assert.equal(fast.durationMs, 256);
  assert.deepEqual(fast.steps, plan.steps.map(s => ({ ...s, delayMs: s.delayMs * .4, durationMs: s.durationMs * .4 })));
  assert.deepEqual(fast.cues.map(c => c.delayMs), [0, 184]);
  assert.deepEqual(planDigTransition(delta, { reduced: true }), {
    reduced: true, durationMs: 0, steps: [], cues: [{ id: 'dig.collapse', delayMs: 0 }],
  });
});

test('WAAPI uses only visual layers, travels from the forecast and cancels with the C2 signal', async () => {
  const { plan } = disconnected();
  const controller = new AbortController();
  const calls = [], sounds = [];
  const layer = {
    querySelector: () => layer,
    getBoundingClientRect: () => ({ left: 50, top: 150, width: 50, height: 50 }),
    animate(frames, options) {
      const { promise, reject } = Promise.withResolvers();
      const call = { frames, options, cancelled: 0 };
      calls.push(call);
      return { finished: promise, cancel() { call.cancelled++; reject(new Error('cancelled')); } };
    },
  };
  const root = { querySelector: selector => selector === '[data-dig-forecast]' ?
    { getBoundingClientRect: () => ({ left: 100, top: 10, width: 20, height: 20 }) } : layer };
  const args = { root, plan, signal: controller.signal, audio: { play: (id, options) => sounds.push({ id, options }) } };
  const pending = playDigTimeline(args);
  assert.deepEqual(calls.map(c => c.options.delay), [0, 240, 460, 460, 460]);
  assert.match(calls[1].frames[0].transform, /translate\(35px,-155px\)/);
  for (const { frames } of calls) for (const frame of frames) {
    assert.ok(Object.keys(frame).every(k => ['transform', 'opacity', 'offset'].includes(k)));
  }
  assert.deepEqual(sounds.map(s => s.options.delayMs), [0, 460]);
  controller.abort();
  await pending;
  assert.ok(sounds.every(s => s.options.signal === controller.signal && s.options.signal.aborted));
  assert.ok(calls.every(c => c.cancelled === 1));
  await playDigTimeline(args);
  assert.equal(calls.length, 5);
  assert.equal(sounds.length, 2);
});

test('Reduced motion from the document skips animation and missing WAAPI leaves static markup intact', async () => {
  const { plan } = disconnected();
  const sounds = [];
  const audio = { play: (id, options) => sounds.push([id, options.delayMs]) };
  const root = { ownerDocument: { defaultView: { matchMedia: () => ({ matches: true }) } } };
  await playDigTimeline({ root, plan, audio });
  assert.deepEqual(sounds, [['dig.collapse', 0]]);
  await playDigTimeline({ root: { querySelector: () => null }, plan });
});

test('Stage source fits the combined byte budget and only imports the two mining modules', () => {
  const source = name => readFileSync(new URL('../../src/ui/' + name, import.meta.url), 'utf8');
  const js = source('dig-stage.js'), css = source('styles/dig-stage.css');
  assert.ok(Buffer.byteLength(js + css) <= 32768);
  assert.doesNotMatch(js + css, /@import|url\s*\(|pantheon|table-cinema|requestAnimationFrame|data:image|<image|@font-face/i);
  assert.deepEqual([...js.matchAll(/from ['"]([^'"]+)['"]/g)].map(match => match[1]),
    ['../engine/dwarven-saboteur-duel.js', '../engine/dwarven-vein-dig.js']);
  assert.match(css, /prefers-reduced-motion/);
});

test('A neighboring single-port plug stays dark even when its port faces a live tunnel', () => {
  const game = fixture.slice(0, 3).reduce(mine.step, deal(0));
  assert.equal(game.board[10], 8);
  const { delta } = commit(game, ['mg-cashout']);
  assert.deepEqual(delta.joined, []);
  assert.deepEqual(delta.unlit, []);
  assert.equal(delta.goal, null);
});

test('Last-card blast reconstructs only the public disconnect on a cashout receipt', () => {
  const game = { ...deal(5), hand: ['blast', null, null], deck: [] };
  game.board[8] = game.board[9] = 10;
  const { after, delta } = commit(game, ['mg-blast', 0, 8]);
  assert.deepEqual(after, { outcome: 'cashout', gold: 0 });
  assert.deepEqual(delta, { joined: [], enemy: null, broken: [8], unlit: [8, 9], goal: null });
});
