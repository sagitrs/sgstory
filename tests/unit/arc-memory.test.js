import test from 'node:test';
import assert from 'node:assert/strict';
import { storyAfter } from '../../src/engine/arc-story.js';
import { deepFreeze } from '../../src/engine/types.js';
import * as raw from '../../src/engine/arc-run.js';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { inspectTowerPlay } from '../../src/engine/tower-combat.js';
import { attackDamage, getEnemyIntent } from '../../src/engine/effects.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';
import { choose } from '../../tools/overhaul/policies.mjs';
import { arc } from '../../src/ui/arc-link.js';
import { readKeepsakes, withArcMemory } from '../../src/ui/arc-memory.js';
import { towerEnvelopeFor } from '../../src/ui/tower-storage.js';
import { memorySlot } from '../fixtures/traveler-policy.js';

const { init } = campaignCase('quick');

// Match arc-campaigns' combat observation, but keep one policy through all nine floors.
function commandFor(state, policy) {
  const v = raw.arcPublic(state);
  const leg = raw.arcTower(state).activeLeg;
  const scene = leg?.scene;
  const combat = scene?.combat, player = combat?.player;
  const targets = combat?.enemies.filter(e => e.hp > 0).map(e => ({
    id: e.id, hp: e.hp, block: e.block, statuses: e.statuses,
    incoming: e.id === scene.sidecar.stunTarget ? 0 : getEnemyIntent(e).effects.reduce((n, effect) =>
      n + (effect.type === 'attack' ? attackDamage(effect.amount, e, player) * (effect.hits ?? 1) : 0), 0),
  }));
  const intent = choose(policy, { view: v, hand: combat?.hand, targets, offers: {
    deck: leg?.deck, draft: scene?.draft, guarded: scene?.inputs?.some(([op]) => op === 'arc-guard'),
    gold: leg && leg.principalLeft + leg.earnedLeft,
  }, inspect(id, target) {
    const { targetMode, reason, card, mode, cost, claspBlock, hpCostBreakdown, temperTargets } =
      inspectTowerPlay(scene, id, target, leg.combatItems);
    return { targetMode, reason, card, mode, cost, claspBlock, hpCostBreakdown, player, temperCount: temperTargets.length };
  } });
  const quote = raw.quoteArc(state, intent);
  assert.ok(quote.command, quote.reasonKey);
  return quote.command;
}

const endings = {
  duel: [[263, 'kiln-order', 38], [457, 'tide-gate', 41], [674, 'bell-watch', 38]],
  escort: [[180, 'kiln-supply', 26], [329, 'tide-ferry', 26], [492, 'bell-answer', 24]],
};

for (const [policy, expected] of Object.entries(endings)) test(policy + ' letters survive archive and one verified replay', async t => {
  const outcome = policy === 'duel' ? 'duel-win' : 'deliver';
  const journal = makeArcJournal(arc.api), control = makeArcJournal(raw);
  const pages = new Map(), facts = [], originalFacts = [];
  let live = journal.begin(init), plain = control.begin(init);
  assert.deepEqual(live, plain);
  let lastStrike;
  for (const [index, [revision, changeId, count]] of expected.entries()) {
    while (live.state.revision < revision) {
      const { state } = live;
      const command = commandFor(state, policy);
      if (command.type === 'PLAY_CARD') {
        const card = state.actor.activeLeg.scene.combat.hand.find(c => c.id === command.cardInstanceId);
        if (card.cardId === 'strike') lastStrike = { ...card, revision: state.revision };
      }
      live = journal.append(live.verified, command, e => facts.push(e));
      plain = control.append(plain.verified, command, e => originalFacts.push(e));
      // Includes canonical root/tail, page bytes, commands and every receiptDigest.
      assert.equal(live.snapshot, plain.snapshot);
      assert.deepEqual(live.pages, plain.pages);
      assert.deepEqual(live.receipts, plain.receipts);
      assert.deepEqual(live.state, plain.state);
      assert.equal(facts.length, originalFacts.length);
      for (const page of live.pages) pages.set(page.key, page.bytes);
    }
    const letter = { act: index + 1, personId: ['bardin', 'ilen', 'lim'][index], cardId: 'strike', changeId, outcome };
    assert.deepEqual(live.state.meta.plays, {});
    assert.deepEqual(raw.arcPublic(live.state).letter, letter);
    const all = arc.readKeepsakes(live.state);
    assert.equal(all.length, index + 1);
    const memory = all.at(-1);
    assert.deepEqual(memory, { letter, choice: outcome, changeId,
      played: { ...lastStrike, job: 'warrior', forgeRank: undefined, kindOnly: false, count } });
    for (const part of [all, memory, memory.letter, memory.played]) assert.ok(Object.isFrozen(part));
    assert.deepEqual(readKeepsakes(plain.state), []);
    assert.deepEqual(readKeepsakes({ ...live.state }), []);
  }
  assert.ok(facts.length);
  assert.deepEqual(facts, originalFacts);
  const memories = readKeepsakes(live.state);
  let starts = 0, steps = 0, reads = 0;
  const counted = withArcMemory({ ...raw,
    createArc(...args) { starts++; return raw.createArc(...args); },
    stepArc(...args) { steps++; return raw.stepArc(...args); },
  });
  const start = performance.now();
  const restored = makeArcJournal(counted).restore(live.snapshot, key => { reads++; return pages.get(key); });
  t.diagnostic('Cold replay ' + Math.round(performance.now() - start) + ' ms');
  assert.deepEqual(readKeepsakes(restored.state), memories);
  assert.deepEqual([starts, steps, reads], [1, live.state.revision, pages.size]);
  assert.ok(pages.size > 1);

  const slot = memorySlot(towerEnvelopeFor(live.snapshot));
  for (const [key, bytes] of pages) slot.values.set(key, bytes);
  const store = arc.createArcStore(slot.storage, arc.api, slot);
  const root = JSON.parse(live.snapshot);
  const corrupt = live.snapshot.replace(root.tail.at(-1).receiptDigest, '0'.repeat(64));
  assert.throws(() => journal.restore(corrupt, key => pages.get(key)), /receipt mismatch/);
  const failed = store.inspect(towerEnvelopeFor(corrupt));
  assert.equal(failed.kind, 'recovery');
  assert.deepEqual(readKeepsakes(failed.state), []);
  assert.deepEqual(slot.writes, []);
  const opening = performance.now();
  const session = await store.open({ raw: slot.raw, generation: null });
  t.diagnostic('First store open ' + Math.round(performance.now() - opening) + ' ms');
  assert.deepEqual(readKeepsakes(session.state), memories);
  for (const intent of [{ type: 'ARC', op: 'letter', act: 3 }, { type: 'SWITCH_JOB', jobId: 'rogue' }]) {
    const result = await session.commit(raw.quoteArc(session.state, intent).command);
    assert.equal(result.status, 'saved');
    assert.deepEqual(readKeepsakes(result.state), memories);
  }
  assert.equal(session.state.actor.equippedJobId, 'rogue');
  assert.deepEqual(readKeepsakes(store.inspect(slot.raw).state), memories);
});

// Exercise short histories the full campaigns cannot produce. Use real combat
// commands and the production story reducer, simulating just the F23 close.
function shortAct({ play = [], job = 'warrior', seed = 0, edit = () => {}, corrupt = () => {} } = {}) {
  let combatState;
  const atEndpoint = state => {
    combatState = state;
    const activeLeg = { ...state.actor.activeLeg, depthId: 'tower:23' };
    return deepFreeze({ ...state, actor: { ...state.actor, activeLeg } });
  };
  const journal = makeArcJournal(withArcMemory({
    createArc(input) {
      const state = structuredClone(raw.createArc(input));
      edit(state.actor.activeLeg);
      return atEndpoint(deepFreeze(state));
    },
    stepArc(before, command) {
      const combat = raw.stepArc(combatState, command);
      if (before.revision + 1 < play.length) return { ...combat, state: atEndpoint(combat.state) };
      const { activeLeg } = before.actor;
      const actor = { ...before.actor, activeLeg: null };
      const close = { kind: 'return', reason: 'duel-win', legId: activeLeg.legId };
      const { patch, receipts } = storyAfter({ before: { state: before, tower: { activeLeg }, intent: command },
        actor, entries: [close] });
      const result = structuredClone({
        state: { ...before, actor, revision: before.revision + 1, meta: { ...before.meta, ...patch } },
        receipts: [{ source: 'tower', kind: 'return', data: close }, ...receipts],
      });
      corrupt(result);
      return deepFreeze(result);
    },
  }));
  let live = journal.begin({ ...init, initialJobId: job, seed });
  for (const id of play.length ? play : [null]) {
    const { state } = live;
    const { combat } = state.actor.activeLeg.scene;
    const card = combat.hand.find(c => c.cardId === id);
    const intent = id ? { type: 'PLAY_CARD', cardInstanceId: card.id,
      ...(id !== 'defend' && { targetId: combat.enemies[0].id }) } : { type: 'END_TURN' };
    const { command } = raw.quoteArc(combatState, intent);
    assert.ok(command);
    live = journal.append(live.verified, command);
  }
  return live;
}

test('both fallback IDs need an actual play, including the sealing command', () => {
  for (const [job, seed, cardId] of [['warrior', 1, 'breaching-blow'], ['rogue', 5, 'neutralize']]) {
    const played = shortAct({ job, seed, play: [cardId] });
    const skipped = shortAct({ job, seed });
    assert.equal(played.state.revision, skipped.state.revision);
    const [yes] = readKeepsakes(played.state), [no] = readKeepsakes(skipped.state);
    assert.deepEqual(yes.letter, no.letter);
    assert.equal(yes.letter.cardId, cardId);
    assert.equal(yes.played.cardId, cardId);
    assert.equal(yes.played.job, job);
    assert.equal(yes.played.count, 1);
    assert.equal(no.played, null);
    assert.equal(no.choice, null);
  }
});

test('story tie selects defend over strike, temper stays separate from print', () => {
  const { state } = shortAct({ play: ['strike', 'defend'], edit(leg) {
    leg.scene.tower.temperUpgrades.push('card-9');
  } });
  const [memory] = readKeepsakes(state);
  assert.equal(memory.letter.cardId, 'defend');
  assert.deepEqual(memory.played, { id: 'card-9', cardId: 'defend', upgraded: false, forgeRank: undefined,
    job: 'warrior', revision: 1, kindOnly: true, count: 1 });
  assert.equal(memory.choice, null);
});

test('mismatched story receipt or return cannot certify a letter', () => {
  for (const corrupt of [
    r => { r.receipts[0].data.legId = 'other'; },
    r => { r.receipts[1].source = 'tower'; },
    r => { r.receipts[1].kind = 'other'; },
    ...['act', 'cardId', 'personId', 'changeId', 'outcome'].map(key => r => {
      r.receipts[1].data = { ...r.receipts[1].data, [key]: 'other' };
    }),
  ]) assert.deepEqual(readKeepsakes(shortAct({ corrupt }).state), []);
});

test('forward arguments, return references and errors unchanged even with broken side evidence', () => {
  const state = Object.freeze({ campaignId: 'test', revision: 0 });
  const result = { state: { ...state, revision: 1 }, receipts: [] };
  const error = Error('engine failure'), command = {}, record = () => {};
  let starts = 0, steps = 0;
  const api = withArcMemory({ ...raw,
    createArc(...args) { starts++; assert.equal(args[0], init); return state; },
    stepArc(...args) {
      steps++;
      if (args.length === 2) throw error;
      assert.equal(args.length, 3);
      assert.equal(args[0], state);
      assert.equal(args[1], command);
      assert.equal(args[2], record);
      return result;
    },
  });
  assert.equal(api.quoteArc, raw.quoteArc);
  assert.equal(api.createArc(init), state);
  assert.equal(api.stepArc(state, command, record), result);
  assert.throws(() => api.stepArc(state, command), e => e === error);
  assert.deepEqual([starts, steps], [1, 2]);
  assert.deepEqual(readKeepsakes(result.state), []);
  assert.ok(Object.isFrozen(readKeepsakes(null)));
  assert.equal(arc.readKeepsakes, readKeepsakes);
  assert.equal(typeof arc.keepsakeMarkup, 'function');
});

test('hand and deck must agree on the exact instance and card kind', () => {
  for (const edit of [
    leg => { leg.deck.find(c => c.id === 'card-9').cardId = 'strike'; },
    leg => { leg.deck.find(c => c.id === 'card-9').id = 'other'; },
    leg => { leg.deck.find(c => c.id === 'card-9').temporary = true; },
  ]) {
    const { state } = shortAct({ play: ['defend'], edit });
    assert.equal(readKeepsakes(state)[0].played, null);
  }
});

test('only a continuous endpoint attempt can witness an attack as a duel', () => {
  const closed = shortAct();
  const attack = { type: 'VERB', verbId: 'attack', entityId: 'champion' };
  function choice({ start = 'endpoint', action = attack, interrupt = {} } = {}) {
    const site = { routeKind: 'chronicle', depthId: 'tower:23', legId: closed.receipts[0].data.legId };
    const scene = { kind: 'fight', r: 11, col: 0, origin: { nodeId: 'end', targetId: 'champion' } };
    const state = (revision, activeLeg) => deepFreeze({ campaignId: init.campaignId, revision,
      actor: { activeLeg }, meta: { letters: [], plays: {} } });
    const journal = makeArcJournal(withArcMemory({
      createArc: () => state(0, { ...site, scene: { ...scene, kind: start } }),
      stepArc(before) {
        const revision = before.revision + 1;
        if (revision === 4) return { state: deepFreeze({ ...closed.state, revision }), receipts: closed.receipts };
        return { state: state(revision, { ...site, scene, ...(revision === 2 && interrupt) }), receipts: [] };
      },
    }));
    let live = journal.begin(init);
    for (const cmd of [action, ...Array(3).fill({ type: 'END_TURN' })]) {
      live = journal.append(live.verified, { ...cmd, revision: live.state.revision, campaignId: init.campaignId });
    }
    return readKeepsakes(live.state)[0].choice;
  }
  assert.equal(choice(), 'duel-win');
  assert.equal(choice({ start: 'event' }), null);
  for (const op of ['contract', 'guard']) assert.equal(choice({ action: { type: 'ARC', op } }), null);
  for (const interrupt of [{ legId: 'retry' }, { depthId: 'tower:26' }, { scene: { kind: 'endpoint' } },
    { scene: { kind: 'fight', r: 11, col: 0, origin: { nodeId: 'other' } } }]) {
    assert.equal(choice({ interrupt }), null);
  }
});
