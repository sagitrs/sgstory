import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import * as api from '../../src/engine/arc-run.js';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { storyAfter } from '../../src/engine/arc-story.js';
import { deepFreeze } from '../../src/engine/types.js';
import { attackDamage, getEnemyIntent } from '../../src/engine/effects.js';
import { inspectTowerPlay } from '../../src/engine/tower-combat.js';
import { towerEnvelopeFor } from '../../src/ui/tower-storage.js';
import { choose } from '../../tools/overhaul/policies.mjs';
import { campaignCase } from './arc-campaigns.js';
import { eventVerb } from './tower-policy.js';
import { ENDINGS } from './arc-build-flow.mjs';
import { unpack } from './arc-journeys.mjs';

export { ENDINGS };

// campaignCase uses mixed for letter3. Keep its combat observation identical
// when continuing the same policy across all three acts.
function decision(state, policy) {
  const leg = api.arcTower(state).activeLeg;
  const scene = leg?.scene, combat = scene?.combat, player = combat?.player;
  const targets = combat?.enemies.filter(e => e.hp > 0).map(e => ({
    id: e.id, hp: e.hp, block: e.block, statuses: e.statuses,
    incoming: e.id === scene.sidecar.stunTarget ? 0 : getEnemyIntent(e).effects.reduce((n, effect) =>
      n + (effect.type === 'attack' ? attackDamage(effect.amount, e, player) * (effect.hits ?? 1) : 0), 0),
  }));
  return choose(policy, { view: api.arcPublic(state), hand: combat?.hand, targets, offers: {
    deck: leg?.deck, draft: scene?.draft, guarded: scene?.inputs?.some(([op]) => op === 'arc-guard'),
    gold: leg && leg.principalLeft + leg.earnedLeft,
  }, inspect(id, target) {
    const { targetMode, reason, card, mode, cost, claspBlock, hpCostBreakdown, temperTargets } =
      inspectTowerPlay(scene, id, target, leg.combatItems);
    return { targetMode, reason, card, mode, cost, claspBlock, hpCostBreakdown, player, temperCount: temperTargets.length };
  } });
}

function observer(memory) {
  const calls = { begins: 0, steps: 0, reads: 0 };
  const counted = {
    ...api,
    createArc(init) { calls.begins++; return api.createArc(init); },
    stepArc(...args) { calls.steps++; return api.stepArc(...args); },
  };
  const engine = memory ? memory.withArcMemory(counted) : counted;
  return { calls, journal: makeArcJournal(engine), facts: [], parts: new Map() };
}

function compare(raw, wrapped) {
  const a = raw.live, b = wrapped.live;
  assert.equal(b.snapshot, a.snapshot);
  assert.deepEqual(b.pages, a.pages);
  assert.equal(JSON.stringify(b.state), JSON.stringify(a.state));
  assert.deepEqual(b.receipts, a.receipts);
  assert.deepEqual(wrapped.facts, raw.facts);
  assert.deepEqual(wrapped.calls, raw.calls);
}

function bytes(run) {
  return { root: towerEnvelopeFor(run.live.snapshot), parts: [...run.parts].sort() };
}

function coldOpen(run, memory, expected) {
  const { snapshot, state } = run.live;
  const { journal, calls } = observer(memory);
  const started = performance.now();
  const restored = journal.restore(snapshot, key => {
    calls.reads++;
    return run.parts.get(key);
  });
  if (memory) assert.deepEqual(memory.readKeepsakes(restored.state), expected);
  const firstOpenMs = performance.now() - started;
  assert.deepEqual(calls, { begins: 1, steps: state.revision, reads: run.parts.size });
  assert.equal(restored.snapshot, snapshot);
  assert.equal(JSON.stringify(restored.state), JSON.stringify(state));
  assert.ok(calls.reads > 1);
  const root = JSON.parse(snapshot);
  root.tail.at(-1).receiptDigest = '0'.repeat(64);
  assert.throws(() => journal.restore(JSON.stringify(root), key => run.parts.get(key)), /receipt mismatch/);
  assert.throws(() => journal.restore(snapshot, key => run.parts.get(key) + ' '), /page digest mismatch/);
  return firstOpenMs;
}

function verifyRelease(before, live, letter) {
  const { meta, actor } = live.state;
  assert.deepEqual(api.arcPublic(live.state).letter, letter);
  assert.equal(meta.pending.kind, 'letter');
  assert.deepEqual([meta.held, meta.pairs, meta.plays], [[], [], {}]);
  const released = live.receipts.filter(r => r.source === 'custody' && r.kind === 'release');
  const ids = before.meta.held.map(c => c.id);
  assert.deepEqual(released.map(r => r.data), [{ act: letter.act, ids }]);
  const vault = actor.base.vaultCards.map(c => c.id);
  assert.equal(vault.length, new Set(vault).size);
  for (const id of ids) assert.ok(vault.includes(id));
}

// One continuous policy run per branch. Save immutable journal prefixes at
// each pending letter, without starting over at F24 or F27.
export function verifyEndings(memory) {
  const result = [];
  for (const policy of ['duel', 'escort']) {
    const { init } = campaignCase('quick', { seed: 0, job: 'warrior' });
    const raw = observer(), wrapped = memory && observer(memory);
    const runs = wrapped ? [raw, wrapped] : [raw];
    for (const run of runs) run.live = run.journal.begin(init);
    if (wrapped) compare(raw, wrapped);
    const commands = [];
    for (const target of ENDINGS.filter(e => e.policy === policy)) {
      const { revision, letter } = target;
      const plays = [];
      while (commands.length < revision) {
        const before = raw.live.state;
        const quote = api.quoteArc(before, decision(before, policy));
        assert.ok(quote.allowed && quote.command, policy + ' ' + commands.length + ' ' + quote.reasonKey);
        const { command } = quote;
        if (command.type === 'PLAY_CARD') {
          const leg = before.actor.activeLeg;
          const hand = leg.scene.combat.hand.find(c => c.id === command.cardInstanceId);
          if (hand?.cardId === letter.cardId && leg.deck.some(c => c.id === hand.id && c.cardId === hand.cardId))
            plays.push({ id: hand.id, revision: command.revision });
        }
        commands.push(command);
        for (const run of runs) {
          run.live = run.journal.append(run.live.verified, command, fact => run.facts.push(fact));
          for (const page of run.live.pages) run.parts.set(page.key, page.bytes);
        }
        if (wrapped) compare(raw, wrapped);
        if (commands.length === revision) verifyRelease(before, raw.live, letter);
      }
      assert.equal(letter.cardId, 'strike');
      assert.ok(plays.length);
      const saved = bytes(raw), entries = unpack(saved);
      assert.deepEqual(entries.map(e => e.command), commands);
      if (wrapped) {
        const other = bytes(wrapped);
        assert.deepEqual(other, saved);
        assert.deepEqual(unpack(other).map(e => e.receiptDigest), entries.map(e => e.receiptDigest));
        const records = memory.readKeepsakes(wrapped.live.state);
        assert.deepEqual(records.map(r => r.letter), raw.live.state.meta.letters);
        const { played, choice, changeId } = records.at(-1);
        assert.deepEqual([choice, changeId, played.cardId, played.job, played.count],
          [letter.outcome, letter.changeId, 'strike', 'warrior', plays.length]);
        assert.ok(plays.some(p => p.revision === played.revision && p.id === played.id));
        assert.deepEqual(memory.readKeepsakes(raw.live.state), []);
      }
      assert.deepEqual(raw.calls, { begins: 1, steps: revision, reads: 0 });
      result.push({ ...target, ...saved, init, seed: 0, seedType: 'number', job: 'warrior',
        commands: commands.slice(), facts: raw.facts.length, strikes: plays.length });
    }
    const last = result.at(-1);
    last.rawOpenMs = coldOpen(raw);
    if (wrapped) last.wrappedOpenMs = coldOpen(wrapped, memory, memory.readKeepsakes(wrapped.live.state));
  }
  return result;
}

// Boundary vectors only. No short act is ever installed in a browser. An
// ordinary opening combat supplies real hand, deck, quotes and play results.
// Combine its final step with a return to exercise storyAfter's atomic seal.
export function verifyEvidence(memory) {
  for (const [job, seed, cards, expected] of [
    ['warrior', 0, ['strike', 'defend'], 'defend'],
    ['warrior', 0, ['defend'], 'defend'],
    ['warrior', 1, ['breaching-blow'], 'breaching-blow'],
    ['warrior', 1, [], 'breaching-blow'],
    ['rogue', 5, ['neutralize'], 'neutralize'],
    ['rogue', 5, [], 'neutralize'],
  ]) {
    const { init } = campaignCase('quick', { job, seed });
    let combat = api.createArc(init);
    const site = () => deepFreeze({ ...combat, actor: { ...combat.actor,
      activeLeg: { ...combat.actor.activeLeg, depthId: 'tower:23' } } });
    const engine = {
      createArc: site,
      stepArc(before, command) {
        const result = api.stepArc(combat, command);
        combat = result.state;
        if (combat.revision < cards.length) return { ...result, state: site() };
        const actor = { ...before.actor, activeLeg: null };
        const close = { kind: 'return', reason: 'duel-win', legId: before.actor.activeLeg.legId };
        const { patch, receipts } = storyAfter({ before: { state: before, tower: before.actor, intent: command },
          actor, entries: [close] });
        return deepFreeze({ state: { ...combat, actor, meta: { ...before.meta, ...patch } },
          receipts: [{ source: 'tower', kind: 'return', data: close }, ...receipts] });
      },
    };
    const journal = makeArcJournal(memory ? memory.withArcMemory(engine) : engine);
    let live = journal.begin(init);
    for (const cardId of cards.length ? cards : [null]) {
      const { hand, enemies } = combat.actor.activeLeg.scene.combat;
      const intent = cardId ? { type: 'PLAY_CARD', cardInstanceId: hand.find(c => c.cardId === cardId).id,
        ...(cardId !== 'defend' && { targetId: enemies[0].id }) } : { type: 'END_TURN' };
      const { command } = api.quoteArc(combat, intent);
      assert.ok(command);
      live = journal.append(live.verified, command);
    }
    assert.equal(live.state.meta.letters[0].cardId, expected);
    assert.deepEqual(live.state.meta.plays, {});
    if (memory) {
      const [record] = memory.readKeepsakes(live.state);
      assert.equal(record.choice, null);
      if (!cards.length) assert.equal(record.played, null);
      else assert.deepEqual([record.played.cardId, record.played.job, record.played.revision, record.played.count],
        [expected, job, cards.length - 1, 1]);
    }
  }
}

export function nextFight(state) {
  const row = api.arcPublic(state).row;
  const intents = [];
  for (let i = 0; i < 40; i++) {
    const leg = state.actor.activeLeg;
    assert.equal(leg.depthId, 'tower:22');
    if (leg.scene.kind === 'fight' && leg.scene.r !== row &&
        leg.scene.combat.hand.some(c => c.id === 'card-12')) {
      assert.equal(leg.scene.origin.opening.refitId, 'card-12');
      assert.ok(!leg.scene.tower.refitUsed);
      return intents;
    }
    const intent = decision(state, 'escort');
    const { command } = api.quoteArc(state, intent);
    assert.ok(command);
    state = api.stepArc(state, command).state;
    intents.push(intent);
  }
  assert.fail('Grit did not return in a later F22 fight');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Wave 1's runner baseline precedes the W merge.
  const url = new URL('../../src/ui/arc-memory.js', import.meta.url);
  const memory = await import(url).catch(error => {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || error.url !== url.href) throw error;
    console.log('Raw journal only (arc-memory pending integration)');
  });
  verifyEvidence(memory);
  console.table(verifyEndings(memory).map(({ floor, revision, letter, strikes, facts, rawOpenMs, wrappedOpenMs }) =>
    ({ floor, revision, ...letter, strikes, facts, rawOpenMs, wrappedOpenMs })));
}

export const pair = (id, slot) => ({ id: 'card-' + id, slotId: 'card-' + slot });
export const legacy = pairs => ({ type: 'ARC', op: 'legacy', pairs });
export const embark = loadout => ({ type: 'VERB', verbId: 'embark', entityId: 'tower:22',
  selection: { routeKind: 'chronicle', loadout } });
const ids = cards => cards.map(c => c.id);
const move = (state, intent) => {
  const q = api.quoteArc(state, intent);
  assert.ok(q.allowed && q.command, q.reasonKey);
  return api.stepArc(state, q.command);
};

export function ownership(state, originals, pairs, consumed = []) {
  const { actor: { base, activeLeg: leg }, meta } = state;
  const available = [...base.vaultCards, ...meta.held];
  assert.deepEqual(ids(available).sort(), ids(originals).sort());
  assert.equal(new Set(ids([...base.core, ...available])).size, base.core.length + available.length);
  assert.deepEqual(meta.pairs, pairs);
  for (const { id } of pairs) assert.ok(ids(meta.held).includes(id));
  if (!leg) return;
  const loans = leg.ownedLoans.cardIds;
  assert.equal(new Set(loans).size, loans.length);
  assert.deepEqual(leg.consumedLoans, consumed.map(id => ({ kind: 'card', id })));
  assert.equal(new Set(ids(leg.deck)).size, leg.deck.length);
  for (const id of loans) assert.equal(ids(leg.deck).includes(id), !consumed.includes(id));
  for (const { id, slotId } of pairs) {
    assert.ok(loans.includes(id) && !loans.includes(slotId));
    assert.equal(leg.deck.find(c => c.id === id).cardId, meta.held.find(c => c.id === id).cardId);
  }
}

export function custodyVectors(floor, loadout, legacyModel) {
  for (const pairs of [[pair(12, 10)], [pair(1, 1)], [pair(12, 1), pair(12, 2)], [pair(11, 1), pair(12, 1)]])
    assert.equal(api.quoteArc(floor, legacy(pairs)).reasonKey, 'invalidLegacy');

  // Isolated model inputs for cases outside the reachable ten-card starter
  // set. Never patch a save or install these vectors in Chrome.
  const core = floor.actor.base.core.filter((c, i) => !i || c.cardId === 'defend');
  const small = { ...floor, actor: { ...floor.actor, base: { ...floor.actor.base, core },
    coreByJob: { ...floor.actor.coreByJob, warrior: core } },
    meta: { ...floor.meta, pending: { ...floor.meta.pending, slots: ids(core) } } };
  const { campaignId, revision, pending: { from, to } } = api.arcPublic(floor);
  const stamp = { campaignId, revision, from, to };
  const model = (state, chosenIds, replacements, extra = {}) => legacyModel({
    legacy: api.arcPublic(state).legacy, core: state.actor.base.core, locale: 'en',
    draft: { stamp, chosenIds, replacements, page: 0 }, quote: pairs => api.quoteArc(state, legacy(pairs)), ...extra });
  const denied = model(small, ['card-12'], ['strike']);
  assert.equal(denied.reason, 'invalidLegacy');
  assert.equal(denied.canSubmit, false);
  assert.ok(model(small, ['card-12', 'card-11'], ['strike', 'defend']).canSubmit);
  const view = api.arcPublic(floor).legacy;
  const cards = view.cards.map(({ id }, i) => ({ ...view.cards[1], id, upgraded: i === 2, forgeRank: i === 3 ? 2 : 0 }));
  const variants = model(floor, [], [], { legacy: { ...view, cards }, rivets: { 'card-16': 'ready', 'card-11': 'spent' } });
  assert.deepEqual(variants.groups.map(g => g.ids), [['card-12', 'card-13'], ['card-14'], ['card-15'], ['card-16'], ['card-11']]);
  assert.equal(model(floor, [], [], { legacy: { ...view, cards: [] } }).canSubmit, false);

  const recall = { type: 'VERB', verbId: 'recall', entityId: null };
  const { init, commands } = campaignCase('letter1', { seed: 1 });
  let state = api.createArc(init), trade;
  for (const command of commands) {
    if (state.meta.nextDepth === 'tower:22' && !state.meta.pending)
      trade = eventVerb(api.arcTower(state), 'trade-upgraded', { remove: ['card-12'] });
    if (trade) break;
    state = api.stepArc(state, command).state;
  }
  assert.ok(trade);
  const originals = [...state.actor.base.vaultCards, ...state.meta.held];
  ownership(state, originals, [pair(12, 1), pair(11, 2)]);
  const after = move(state, trade);
  assert.deepEqual(after.receipts.filter(r => r.source === 'custody'), [
    { source: 'custody', kind: 'consume', data: { id: 'card-12' } }]);
  const remaining = originals.filter(c => c.id !== 'card-12');
  ownership(after.state, remaining, [pair(11, 2)], ['card-12']);
  const camp = move(after.state, recall).state;
  ownership(camp, remaining, [pair(11, 2)]);
  const again = move(camp, embark(loadout)).state;
  ownership(again, remaining, [pair(11, 2)]);
  assert.deepEqual(again.actor.activeLeg.deck, camp.actor.base.core.with(1, camp.meta.held[0]));
}
