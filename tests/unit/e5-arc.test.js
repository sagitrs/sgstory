import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../../src/engine/arc-run.js';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { receiptHash } from '../../src/engine/arc-journal-v2.js';
import { storyAfter, storyPorts } from '../../src/engine/arc-story.js';
import { G1c, G2c, P1, P2 } from '../../src/engine/cup-version.js';
import { minigameRng } from '../../src/engine/minigames.js';
import { currentTowerNode, towerMinigameEntry, withArcPorts, withoutArcPorts } from '../../src/engine/tower-run.js';
import { readKeepsakes, withArcMemory } from '../../src/ui/arc-memory.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';

const { createArc, arcTower, quoteArc, arcPublic, stepArc } = api;
const { init, commands } = campaignCase('cup-live');
const options = { rules: 'arc/2', startCup: G2c };
const verb = (verbId, entityId = null) => ({ type: 'VERB', verbId, entityId });
const embark = { ...verb('embark', 'tower:21'), selection: { routeKind: 'chronicle' } };
const modern = { ...embark, cupGameId: G2c };
const command = (state, intent) => {
  const q = quoteArc(state, intent);
  assert.equal(q.allowed, true, q.reasonKey);
  return q.command;
};
const play = (state, intent) => stepArc(state, command(state, intent)).state;
function reject(state, intent) {
  assert.equal(quoteArc(state, intent).allowed, false);
  assert.throws(() => stepArc(state, { ...intent, revision: state.revision, campaignId: state.campaignId }));
}
function prefix(startCup = G2c, seed = 0) {
  const run = seed ? campaignCase('cup-live', { seed }) : { init, commands };
  const journal = makeArcJournal(withArcMemory(api));
  let live = journal.begin(run.init, { ...options, startCup });
  const pages = new Map();
  for (const cmd of run.commands.slice(0, -3)) {
    live = journal.append(live.verified, cmd);
    for (const { key, bytes } of live.pages) pages.set(key, bytes);
  }
  return { journal, live, pages };
}

function finish() {
  const { journal, live, pages } = prefix();
  assert.equal(JSON.parse(live.snapshot).head, '0207746dfaeb7a41bec002209fa63ab8ec5bc223c013ab66a27c0380c62c4e57');
  let current = live;
  for (const intent of [verb('select-node', 'kiln:3:6:1'), verb('mg-start', G2c),
    ...Array(3).fill([verb('mg-cup-lock'), verb('mg-cup-take', '0')]).flat()]) {
    const choices = arcPublic(current.state).choices;
    assert.ok(choices.some(c => c.enabled && c.intent?.verbId === intent.verbId && c.intent.entityId === intent.entityId));
    current = journal.append(current.verified, command(current.state, intent));
    assert.equal(current.state.meta.toleranceXP, 0);
    assert.deepEqual(current.receipts, []);
  }
  const claim = current.state;
  const cmd = command(claim, verb('mg-claim', 'gold'));
  return { journal, pages, claim, cmd, done: journal.append(current.verified, cmd) };
}

test('quick and camp starts select a cup per main departure and keep legacy states intact', () => {
  const legacy = createArc(init);
  assert.deepEqual(legacy, createArc(init, { rules: 'arc/1' }));
  assert.equal(legacy.schema, 'worlds/9');
  const quick = createArc(init, { rules: 'arc/2' });
  assert.equal(quick.schema, 'worlds/10');
  assert.deepEqual(quick.meta, { ...legacy.meta, cupGameId: G2c, toleranceXP: 0 });
  assert.deepEqual(quick.actor, legacy.actor);
  const camp = createArc({ ...init, start: 'camp' }, { ...options, startCup: null });
  assert.equal(camp.meta.cupGameId, null);
  assert.ok(arcPublic(camp).choices.some(c => c.intent?.cupGameId === G2c && c.enabled));
  for (const cupGameId of [G1c, G2c]) {
    const q = command(camp, { ...embark, cupGameId });
    assert.equal(q.cupGameId, cupGameId);
    assert.deepEqual(q.selection, embark.selection);
    assert.equal(q.confirmed, true);
    const state = stepArc(camp, q).state;
    assert.equal(state.meta.cupGameId, cupGameId);
    assert.equal(createArc(init, { ...options, startCup: cupGameId }).meta.cupGameId, cupGameId);
    reject(state, { ...verb('recall'), confirmed: true, cupGameId });
  }
  for (const startCup of [null, 'bad', P2]) assert.throws(() => createArc(init, { ...options, startCup }));
  assert.throws(() => createArc({ ...init, start: 'camp' }, options));
  for (const intent of [embark, { ...modern, cupGameId: P1 }, { ...modern, entityId: 'tower:24' },
    { ...verb('embark', 'tower:21'), cupGameId: G2c }, { ...verb('infirmary-aid'), cupGameId: G2c },
    { type: 'SWITCH_JOB', jobId: 'rogue', cupGameId: G2c }]) reject(camp, { ...intent, confirmed: true });
  const old = createArc({ ...init, start: 'camp' });
  const commission = arcPublic(old).choices.find(c => c.intent?.selection?.routeKind === 'commission').intent;
  for (const s of [old, camp]) {
    reject(s, { ...commission, cupGameId: G2c });
    assert.equal(play(s, commission).schema, s.schema);
  }
});

test('verified returned camp bridges on the quoted command and replays the original base', () => {
  const journal = makeArcJournal(withArcMemory(api));
  const quick = journal.begin(init);
  const returned = journal.append(quick.verified, command(quick.state, verb('recall')));
  const before = journal.restore(returned.snapshot);
  const old = journal.append(before.verified, command(before.state, embark));
  assert.equal(old.state.rules, 'arc/1');
  const cmd = command(before.state, modern);
  const bridge = journal.append(before.verified, cmd);
  const root = JSON.parse(bridge.snapshot);
  assert.equal(root.base, 'c64d56a36159f68e4ce8d237668fdb62de92c5fabca001ccbdbbd0c292f54629');
  assert.equal(bridge.pages[0].bytes, returned.snapshot);
  assert.deepEqual(root.tail[0].command, cmd);
  assert.equal(root.tail[0].receiptDigest, '3a237acd6447ba998bf68b192bbb90a2b07361a9c149cb9e815eda04185e545e');
  assert.deepEqual(bridge.state.meta, { ...old.state.meta, cupGameId: G2c, toleranceXP: 0 });
  assert.deepEqual(bridge.state.actor, old.state.actor);
  assert.deepEqual(journal.restore(bridge.snapshot, () => returned.snapshot).state, bridge.state);
});

test('both R6 coordinates follow the classic door salt and expose only the resolved game', () => {
  for (const seed of [0, 2]) for (const id of [G1c, G2c]) {
    const { live: { state } } = prefix(id, seed);
    const col = minigameRng(G1c, { seed, source: 'kiln:year0', r: 6, col: 0 }, 'door').nextInt(0, 1);
    assert.equal(col, seed === 0 ? 1 : 0);
    const { doors, choices } = arcPublic(state);
    assert.equal(doors.length, 2);
    for (const [i, door] of doors.entries()) {
      const choice = choices.find(c => c.intent?.entityId === door.id);
      assert.equal(door.type, i === col ? 'minigame' : 'event');
      assert.equal(choice.args.gameId, i === col ? id : undefined);
      const event = play(state, choice.intent);
      assert.equal(towerMinigameEntry(arcTower(event)), i === col ? id : null);
    }
  }
});

test('F21 port is immutable, stripped at the actor boundary and checked against opening and XP', () => {
  const event = play(prefix().live.state, verb('select-node', 'kiln:3:6:1'));
  const tower = arcTower(event);
  const ports = tower[Object.getOwnPropertySymbols(tower)[0]];
  assert.equal(ports.rules, 'arc/2');
  assert.deepEqual(ports.cup, { gameId: G2c, printingId: P2, xpStart: 0 });
  assert.ok(Object.isFrozen(ports) && Object.isFrozen(ports.cup));
  const bare = withoutArcPorts(tower);
  assert.deepEqual(Object.getOwnPropertySymbols(bare), []);
  for (const cup of [null, { ...ports.cup, printingId: P1 }]) {
    const invalid = withArcPorts(bare, { rules: 'arc/2', ...(cup && { cup }) });
    assert.throws(() => towerMinigameEntry(invalid), /cupVersionConflict/);
  }
  reject(event, verb('mg-start', G1c));
  const open = play(event, verb('mg-start', G2c));
  for (const state of [event, open]) {
    assert.equal(state.actor.schema, 'worlds/8');
    assert.deepEqual(Object.getOwnPropertySymbols(state.actor), []);
    assert.equal('cup' in state.actor, false);
  }
  for (const change of [{ cupGameId: null }, { cupGameId: G1c }, { toleranceXP: 1 }, { toleranceXP: 101 }]) {
    reject({ ...open, meta: { ...open.meta, ...change } }, verb('mg-cup-lock'));
  }
  const higher = play({ ...event, meta: { ...event.meta, toleranceXP: 40 } }, verb('mg-start', G2c));
  assert.equal(higher.actor.activeLeg.scene.view.playerMaxTipsy, 17);
});

test('locked seed 0 r42 folds XP once with exactly gold then minigame, including cold restore', () => {
  const { journal, pages, claim, cmd, done } = finish();
  assert.equal(claim.revision, 41);
  assert.equal(done.state.revision, 42);
  assert.deepEqual(done.receipts.map(r => r.kind), ['gold', 'minigame']);
  assert.equal(receiptHash(done.receipts), 'e0d9d42c0d543b00e59a9f0eef14340dfa12cc0911f6f4f292194d2f9633e641');
  const { col, playerTipsy, keeperTipsy, gold, xpStart, xpEnd } = done.receipts[1].data;
  assert.deepEqual([col, playerTipsy, keeperTipsy, gold, xpStart, xpEnd], [1, 2, 17, 12, 0, 2]);
  assert.equal(done.state.meta.toleranceXP, 2);
  assert.throws(() => stepArc(done.state, cmd), /staleRevision/);
  assert.deepEqual(journal.restore(done.snapshot, key => pages.get(key)).state, done.state);
  const returned = play(done.state, verb('recall'));
  assert.equal(returned.meta.cupGameId, null);
  assert.equal(returned.meta.toleranceXP, 2);
  const resumed = play(returned, modern);
  assert.equal(storyPorts(resumed).cup.xpStart, 2);
  assert.ok(arcPublic(resumed).row > 6);
  assert.equal(createArc({ ...init, campaignId: 'fresh' }, options).meta.toleranceXP, 0);
});

test('only one fresh matching settlement can update tolerance', () => {
  const { claim, cmd, done } = finish();
  const tower = arcTower(claim);
  const before = { state: claim, intent: cmd, tower, node: currentTowerNode(tower) };
  const audit = done.receipts[1].data;
  const fold = entries => storyAfter({ before, actor: done.state.actor, entries }).patch;
  assert.equal(fold([]).toleranceXP, undefined);
  assert.equal(fold([audit]).toleranceXP, 2);
  assert.throws(() => fold([audit, audit]), /invalid cup settlement/);
  for (const change of [{ revision: 41 }, { sourceNodeId: 'other' }, { legId: 'leg-2' }, { gameId: G1c },
    { r: 5 }, { col: 0 }, { xpStart: 1 }, { xpGain: 3, xpEnd: 3 }, { xpEnd: 101 }]) {
    assert.throws(() => fold([{ ...audit, ...change }]), /invalid cup settlement/);
  }
});

test('classic, explicit forfeit and recall at claim never award XP', () => {
  const { claim } = finish();
  for (const verbId of ['mg-forfeit', 'recall']) {
    const result = stepArc(claim, command(claim, verb(verbId)));
    assert.equal(result.state.meta.toleranceXP, 0);
    assert.equal(result.receipts.some(r => r.kind === 'gold'), false);
  }
  let classic = prefix(G1c).live.state;
  for (const cmd of commands.slice(-3)) classic = stepArc(classic, cmd).state;
  assert.equal(classic.actor.activeLeg.scene.gameId, G1c);
  for (let turn = 0; turn < 30 && classic.actor.activeLeg.scene.kind === 'minigame'; turn++) {
    const claimGold = classic.actor.activeLeg.scene.view.phase === 'claim';
    classic = play(classic, claimGold ? verb('mg-claim', 'gold') : verb('mg-drink', 'keeper'));
  }
  assert.notEqual(classic.actor.activeLeg.scene.kind, 'minigame');
  assert.equal(classic.meta.toleranceXP, 0);
});

test('F22 bridge preserves F21 witnessed plays through the first letter and cold replay', () => {
  const journal = makeArcJournal(withArcMemory(api));
  const pages = new Map();
  let live = journal.begin(init);
  for (const cmd of campaignCase('f24').commands) {
    const select = cmd.verbId === 'embark' && cmd.entityId !== 'tower:24';
    if (select && live.state.rules === 'arc/2') assert.throws(() => journal.append(live.verified, cmd));
    live = journal.append(live.verified, select ? { ...cmd, cupGameId: G2c } : cmd);
    for (const { key, bytes } of live.pages) pages.set(key, bytes);
    if (select) {
      assert.equal(live.state.meta.cupGameId, G2c);
      assert.equal(storyPorts(live.state).cup, undefined);
    }
  }
  assert.equal(live.state.meta.cupGameId, null);
  const memory = readKeepsakes(live.state);
  assert.equal(memory.length, 1);
  assert.equal(memory[0].played.cardId, 'strike');
  assert.equal(memory[0].played.count, 34);
  assert.deepEqual(readKeepsakes(journal.restore(live.snapshot, key => pages.get(key)).state), memory);
});

test('earned XP survives the first legal job change and F24 remains outside cup selection', () => {
  let state = finish().done.state;
  const route = campaignCase('f24').commands;
  const row7 = route.findIndex(c => c.entityId === 'kiln:3:7:0');
  assert.ok(row7 > 0);
  for (const { revision, campaignId, ...intent } of route.slice(row7, -1)) {
    if (intent.verbId === 'embark') intent.cupGameId = G1c;
    state = play(state, intent);
  }
  const switched = play(state, { type: 'SWITCH_JOB', jobId: 'rogue' });
  assert.equal(switched.actor.equippedJobId, 'rogue');
  assert.equal(switched.meta.toleranceXP, 2);
  const { revision, campaignId, ...departure } = route.at(-1);
  assert.equal(departure.entityId, 'tower:24');
  reject(state, { ...departure, cupGameId: G2c });
  const next = play(state, departure);
  assert.equal(next.meta.cupGameId, null);
  assert.equal(next.meta.toleranceXP, 2);
  assert.equal(storyPorts(next).cup, undefined);
});

test('F22 deployment is still armed only by the fresh dig and spent at the next fight', () => {
  let state = createArc(init, options);
  for (const cmd of campaignCase('dig-choice').commands) {
    state = stepArc(state, cmd.verbId === 'embark' ? { ...cmd, cupGameId: G2c } : cmd).state;
  }
  const key = 'f21-2/kiln:2:6:0/dwarven-vein-dig/2';
  assert.deepEqual(state.meta.pending, { kind: 'deploy', key });
  for (const pick of ['block', 'energy']) {
    const armed = play(state, { type: 'ARC', op: 'deploy', pick });
    assert.deepEqual(armed.meta.deployment, { key, pick });
    const nodeId = 'kiln:2:7:0';
    const result = stepArc(armed, command(armed, verb('select-node', nodeId)));
    assert.equal(result.state.meta.deployment, null);
    assert.deepEqual(result.state.meta.spent, [key]);
    assert.deepEqual(result.receipts.filter(r => r.kind === 'deployed'), [
      { source: 'story', kind: 'deployed', data: { key, nodeId } },
    ]);
  }
});
