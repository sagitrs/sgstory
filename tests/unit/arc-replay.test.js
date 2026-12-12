import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../../src/engine/arc-run.js';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { createTraveler, dispatchTraveler } from '../../src/engine/traveler-run.js';
import { deserializeTraveler, sealTravelerLedgerPages, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';

const names = ['quick', 'fork', 'bardin', 'shop', 'rescue', 'dig-live', 'dig-choice', 'cup-live', 'forge-live',
  'recall', 'endpoint-denied', 'endpoint-ready', 'clear-draft', 'legacy', 'refit', 'letter1', 'letter2', 'letter3',
  'f24', 'f27', 'f28', 'f29'];

function run(name, job) {
  const { init, commands, expected } = campaignCase(name, { job });
  const pages = new Map(), journal = makeArcJournal(api);
  let live = journal.begin(init);
  const history = [];
  for (const cmd of commands) {
    const { revision, campaignId, ...intent } = cmd;
    const q = api.quoteArc(live.state, intent);
    assert.deepEqual(q.command, cmd);
    live = journal.append(live.verified, cmd);
    for (const page of live.pages) pages.set(page.key, page.bytes);
    history.push({ state: live.state, receipts: live.receipts, q });
  }
  const cold = makeArcJournal({ ...api, stepArc(s, cmd) {
    const { revision, campaignId, ...intent } = cmd;
    const result = api.stepArc(s, cmd);
    const checkpoint = history[revision];
    assert.deepEqual(api.quoteArc(s, intent), checkpoint.q);
    assert.deepEqual(result.receipts, checkpoint.receipts);
    assert.deepEqual(result.state, checkpoint.state);
    return result;
  } });
  const restored = cold.restore(live.snapshot, key => pages.get(key));
  assert.deepEqual(restored.state, live.state);
  const v = api.arcPublic(restored.state);
  assert.deepEqual(v, api.arcPublic(live.state));
  const tail = JSON.parse(live.pages[0]?.bytes ?? live.snapshot);
  assert.deepEqual({ revision: v.revision, depth: v.depth, row: v.row, scene: v.scene, pendingKind: v.pending?.kind ?? null,
    receiptDigest: (tail.entries ?? tail.tail).at(-1)?.receiptDigest ?? null }, expected);
  assert.equal(new Set(v.choices.map(c => c.key)).size, v.choices.length);
  assert.ok(v.choices.every(c => !(c.intent && c.picker) && (c.enabled || c.reasonKey)));
  assert.doesNotMatch(JSON.stringify(v), /"(?:rng|enemyDeck|veins|drawPile|order|seed)":/);
  return { v, live, journal, restored, pages, history };
}

for (const name of names) test('cold parity at ' + name, () => {
  const { v, live, journal, restored, pages } = run(name, 'warrior');
  if (name.endsWith('-live')) {
    const action = v.choices.find(c => c.intent?.verbId === 'mg-forfeit').intent;
    assert.equal(api.quoteArc(live.state, { ...action, confirmed: true }).allowed, false);
    assert.equal(api.quoteArc(live.state, { ...action, selection: {} }).allowed, false);
    const cmd = api.quoteArc(live.state, action).command;
    const next = journal.append(live.verified, cmd);
    const resumed = api.stepArc(restored.state, cmd);
    assert.deepEqual(resumed.state, next.state);
    assert.deepEqual(resumed.receipts, next.receipts);
    assert.equal(resumed.state.meta.pending, null);
    assert.equal(resumed.receipts.find(r => r.kind === 'minigame').data.gameId, live.state.actor.activeLeg.scene.gameId);
  }
  if (name === 'dig-choice') {
    assert.ok(pages.size >= 3);
    assert.throws(() => journal.restore(live.snapshot, () => null));
    assert.throws(() => journal.restore(live.snapshot, key => pages.get(key) + ' '));
  }
});

test('both mixed handoffs and the last letter remain locked through pause and resume', () => {
  const { history, restored } = run('letter3', 'rogue');
  const receipts = history.flatMap(step => step.receipts);
  assert.equal(receipts.filter(r => r.kind === 'first-pay').length, 1);
  assert.equal(receipts.filter(r => r.kind === 'release').length, 3);
  assert.equal(receipts.filter(r => r.kind === 'hold').length, 6);
  assert.deepEqual(receipts.filter(r => r.kind === 'return' && r.data.reason !== 'defeat').map(r => r.data.reason),
    Array.from({ length: 9 }, (_, i) => i % 2 ? 'deliver' : 'duel-win'));
  for (const { state } of history.filter(h => h.state.meta.pending?.kind === 'letter')) {
    assert.equal(api.quoteArc(state, { type: 'SWITCH_JOB', jobId: 'warrior' }).allowed, false);
    assert.equal(api.quoteArc(state, { type: 'VERB', verbId: 'embark', entityId: state.meta.nextDepth }).allowed, false);
    assert.deepEqual(state.meta.held, []);
  }
  const s = restored.state;
  const q = api.quoteArc(s, { type: 'ARC', op: 'letter', act: 3 });
  const ended = api.stepArc(s, q.command).state;
  assert.equal(ended.meta.nextDepth, null);
  assert.equal(ended.meta.pending, null);
  assert.equal(ended.actor.act3Complete, true);
  assert.deepEqual(api.arcPublic(ended).changes, ['kiln-order', 'tide-ferry', 'bell-watch']);
  assert.throws(() => api.stepArc(ended, q.command));
  assert.ok(api.quoteArc(ended, { type: 'SWITCH_JOB', jobId: 'warrior' }).allowed);
});

test('sealed worlds/8 pages still restore and continue with their own writer', () => {
  const old = createTraveler({ campaignId: 'old', seed: 0, initialJobId: 'rogue' });
  const started = dispatchTraveler(old, { type: 'VERB', verbId: 'embark', entityId: 'tower:21',
    campaignId: 'old', revision: 0, confirmed: true });
  const { state, pages } = sealTravelerLedgerPages(started, { force: true });
  const options = { readPage: (_, i) => JSON.stringify(pages[i]), requireSealed: true };
  const restored = deserializeTraveler(serializeTraveler(state, options), options);
  assert.deepEqual(restored, state);
  const back = dispatchTraveler(restored, { type: 'VERB', verbId: 'recall', entityId: null, campaignId: 'old',
    revision: state.revision, confirmed: true });
  assert.equal(back.activeLeg, null);
  assert.equal(back.schema, 'worlds/8');
});
