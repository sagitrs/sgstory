import test from 'node:test';
import assert from 'node:assert/strict';
import { custodyPorts, custodyBefore, custodyAfter, custodyPending, joinHeld, splitHeld, legacyView } from '../../src/engine/arc-custody.js';
import { travelerTowerView as view, resolveTravelerVerb } from '../../src/engine/traveler-run.js';
import { withArcPorts, withoutArcPorts, quoteReturn } from '../../src/engine/tower-run.js';
import { CLASP, ORDINARY_ERA_RELICS } from '../../src/worlds/era-items.js';
import { start, step } from '../fixtures/traveler-policy.js';
import { eventVerb, policy, verb } from '../fixtures/tower-policy.js';

const depth = n => `tower:${n}`;
const card = (n, cardId = 'grit', upgraded = false) => ({ id: `card-${n}`, cardId, upgraded });
const pair = (n, slot = 1) => ({ id: `card-${n}`, slotId: `card-${slot}` });
const legacy = pairs => ({ type: 'ARC', op: 'legacy', pairs, confirmed: true });
const embark = (n, loadout = {}) => verb('embark', depth(n), { loadout });
const runtime = s => withArcPorts(joinHeld(s), custodyPorts(s));
const ctx = (state, intent) => ({ state, intent, tower: view(runtime(state)), node: null, routeKey: null });
const receipt = (kind, data) => ({ source: 'custody', kind, data });
function fresh(n = 21, job = 'warrior', seed = 0) {
  const actor = structuredClone(start(seed, job));
  if (n > 21) {
    actor.kilnBranch = 'duel';
    actor.unlockedDepths.push(depth(n));
  }
  return { actor, meta: { act: null, job: null, nextDepth: depth(n), pending: null, held: [], pairs: [], kitId: null } };
}

// Exercise the same join -> Traveler -> patch -> split boundary for every action.
function run(s, intent) {
  const before = ctx(s, intent);
  const pre = custodyBefore(before);
  const native = intent.type !== 'ARC';
  const actor = native ? withoutArcPorts(step(runtime(s), intent)) : joinHeld(s);
  const entries = native ? actor.ledgerHead.pendingEntries.at(-1).receipts : [];
  const post = custodyAfter({ before, actor, entries });
  const meta = { ...s.meta, ...pre.patch, ...post.patch, pending: null };
  const split = splitHeld({ meta }, actor);
  const state = { actor: { ...split.actor, ledgerHead: start().ledgerHead },
    meta: { ...meta, held: split.held, pairs: split.pairs } };
  assert.ok(!state.actor.base.vaultCards.some(c => state.meta.held.some(h => h.id === c.id)));
  const leg = s.actor.activeLeg;
  const closed = entries.find(e => e.kind === 'return');
  const lastClose = closed && { from: leg.depthId, to: meta.nextDepth, reason: closed.reason,
    deckIds: leg.deck.map(c => c.id), finalId: entries.find(e => e.spoil?.sourceKind === 'draft')?.spoil.card.id ?? null };
  state.meta.pending = custodyPending(state, view(state.actor), lastClose ?? null);
  return { ...state, entries, receipts: [...pre.receipts, ...post.receipts] };
}

test('first kit is a pure preview, a single loan and a stable re-entry ID, rogue retains both signatures', () => {
  const s = fresh();
  const original = structuredClone(s);
  for (let i = 0; i < 2; i++) assert.ok(resolveTravelerVerb(runtime(s), 'embark', depth(21)).allowed);
  const first = run(s, embark(21));
  assert.deepEqual(s, original);
  assert.deepEqual(first.meta.held, [card(11, 'twin-cut')]);
  assert.deepEqual(first.receipts, [receipt('kit', pair(11))]);
  assert.equal(first.actor.base.nextId, 12);
  assert.equal(first.actor.activeLeg.deck.length, 10);
  assert.deepEqual(first.actor.base.core, s.actor.base.core);
  assert.equal(first.actor.activeLeg.deck[0].id, first.meta.kitId);
  assert.deepEqual(first.entries[0].ownedLoans, first.actor.activeLeg.ownedLoans);
  const camp = run(first, verb('recall'));
  assert.deepEqual(camp.meta, first.meta);
  const again = run(camp, embark(21));
  assert.deepEqual(again.actor.activeLeg.deck, first.actor.activeLeg.deck);
  assert.equal(again.actor.base.nextId, 12);
  assert.deepEqual(again.receipts, []);
  const rogue = run(fresh(21, 'rogue'), embark(21));
  assert.deepEqual(rogue.actor.activeLeg.deck, rogue.actor.base.core);
  assert.ok(['neutralize', 'smoke-step'].every(id => rogue.actor.activeLeg.deck.some(c => c.cardId === id)));
  assert.deepEqual(rogue.meta.held, []);
});

for (const deliver of [false, true]) test(`live F21 ${deliver ? 'automatic delivery' : 'duel and final draft'}`, () => {
  let s = run(fresh(), embark(21, { principal: 60 }));
  let finalId = null;
  for (let i = 0; i < 500 && s.actor.activeLeg; i++) {
    const { scene } = s.actor.activeLeg;
    if (scene.kind === 'clear') {
      assert.equal(s.meta.nextDepth, depth(21));
      assert.equal(s.meta.pending, null);
      assert.equal(deliver, false);
      finalId = scene.draftInstanceId;
      s = run(s, verb('draft', null, scene.draft[0]));
    } else s = run(s, policy(view(runtime(s)), { deliver }));
  }
  assert.equal(s.actor.lastReturn?.reason, deliver ? 'deliver' : 'duel-win');
  assert.equal(s.entries.filter(e => e.kind === 'return').length, 1);
  assert.equal(s.meta.pending.kind, 'legacy');
  if (!deliver) assert.ok(finalId && s.meta.pending.ids.includes(finalId));
  assert.ok(s.meta.pending.ids.includes(s.meta.kitId));
  assert.throws(() => run(s, verb('next-floor')), /pendingChoice/);
  assert.throws(() => run(s, embark(22)), /pendingChoice/);
  const skipped = run(s, legacy([]));
  assert.deepEqual(skipped.receipts, [receipt('hold', { act: 1, pairs: [] })]);
  assert.throws(() => run(skipped, legacy([])), /invalidLegacy/);
  const next = run(skipped, embark(22));
  assert.ok(!next.actor.activeLeg.deck.some(c => c.id === skipped.meta.kitId));
});

// Seed only the floor and clear scene. The loans, final claim, ownership
// reconciliation and return receipts all pass through the native reducer.
function finish(s, outcome = 'duel-win') {
  const actor = structuredClone(s.actor);
  const leg = actor.activeLeg;
  const draft = outcome === 'duel-win' ? ['grit'] : [];
  leg.scene = { kind: 'clear', nodeId: 'end', outcome, draft, commissionRelics: [],
    draftInstanceId: draft.length ? `card-${actor.base.nextId++}` : null };
  return run({ ...s, actor }, { type: 'RETURN', legId: leg.legId, reason: outcome, confirmed: true,
    finalDraftCardId: draft[0] ?? null });
}

for (let n = 21; n <= 29; n++) test(`F${n} custody boundary`, () => {
  const act = 1 + Math.floor((n - 21) / 3);
  const s = fresh(n);
  s.actor.base.vaultCards = [card(11), card(12)];
  s.actor.base.nextId = 13;
  if (n % 3 === 2) Object.assign(s.meta, { act, job: 'warrior', held: [card(14), card(15)], pairs: [pair(14)] });
  if (s.meta.held.length) s.actor.base.nextId = 16;
  const open = run(s, embark(n, { vaultCardIds: ['card-11'] }));
  assert.equal(open.meta.act, act);
  const closed = finish(open);
  assert.equal(closed.meta.nextDepth, n === 29 ? null : depth(n + 1));
  assert.throws(() => custodyAfter({ before: ctx(closed, verb('return')), actor: closed.actor, entries: closed.entries }));
  assert.throws(() => run(closed, verb('return')));
  if (n % 3 === 2) {
    assert.deepEqual(closed.receipts, [receipt('release', { act, ids: ['card-14', 'card-15'] })]);
    assert.equal(closed.meta.pending, null);
    assert.deepEqual(closed.meta.held, []);
    assert.equal(closed.meta.act, null);
    assert.equal(closed.meta.job, null);
    assert.equal(closed.actor.base.vaultCards.length, 5);
    assert.equal(run(closed, { type: 'SWITCH_JOB', jobId: 'rogue', confirmed: true }).actor.equippedJobId, 'rogue');
  } else {
    const { cards, slots, pairs } = legacyView(closed);
    assert.ok(cards.some(c => c.id === 'card-11') && !cards.some(c => c.id === 'card-12'));
    assert.equal(slots.length, 9);
    assert.equal(pairs.length, 2);
    for (const count of [0, 1, 2]) {
      const picks = pairs.slice(0, count);
      const locked = run(closed, legacy(picks));
      assert.deepEqual(locked.receipts, [receipt('hold', { act, pairs: picks })]);
      assert.deepEqual(locked.meta.pairs, picks);
      assert.equal(locked.meta.pending, null);
      assert.equal(locked.meta.held.length, count + Number(n === 21));
    }
  }
});

function lockedCamp() {
  const s = fresh(22);
  const chisel = { ...card(12, 'thousand-forge-chisel'), forgeRank: 7 };
  Object.assign(s.meta, { act: 1, job: 'warrior', held: [card(11, 'grit', true), chisel], pairs: [pair(11, 6), pair(12, 2)] });
  Object.assign(s.actor.base, { nextId: 15, vaultCards: [card(13), card(14, 'grit', true)] });
  return s;
}

test('pairs occupy exact core positions at minimum Instruction and preserve the original loan ledger', () => {
  let s = lockedCamp();
  const relic = ORDINARY_ERA_RELICS.find(r => r.rarity === 'common').id;
  Object.assign(s.actor.base, { keepsakes: [CLASP], vaultRelics: [relic] });
  const loadout = { relicIds: [relic], activeKeepsake: CLASP };
  const open = run(s, embark(22, loadout));
  const leg = open.actor.activeLeg;
  assert.deepEqual(leg.deck[5], s.meta.held[0]);
  assert.deepEqual(leg.deck[1], s.meta.held[1]);
  assert.deepEqual(open.actor.base.core, s.actor.base.core);
  assert.deepEqual(leg.ownedLoans.cardIds, leg.deck.map(c => c.id));
  assert.deepEqual(open.entries[0].ownedLoans, leg.ownedLoans);
  assert.deepEqual(leg.combatItems, [relic, CLASP]);
  assert.throws(() => quoteReturn(view(runtime(open)), 'safe-recall', { finalDraftCardId: 'thousand-forge-chisel' }), /duplicate Masterwork/);
  const camp = run(open, verb('recall'));
  assert.deepEqual(camp.meta, s.meta);
  assert.deepEqual(run(camp, embark(22, loadout)).actor.activeLeg.combatItems, [relic, CLASP]);
  assert.throws(() => run(s, embark(22, { vaultCardIds: ['card-13'] })), /cardCaseCapacity/);
  assert.throws(() => run(s, embark(22, { vaultCardIds: ['card-14'] })), /instructionTier/);
  assert.throws(() => run(s, embark(22, { relicIds: [relic, relic] })), /invalidSelection/);
  s = structuredClone(s);
  s.actor.base.tracks.instruction = 1;
  s.actor.base.core[5].upgraded = true;
  assert.throws(() => run(s, embark(22, { upgradedStarterIds: ['card-6'] })), /cardCaseCapacity/);
  s.actor.base.tracks['card-case'] = 1;
  assert.throws(() => run(s, embark(22, { upgradedStarterIds: ['card-6'] })), /invalidLegacy/);
  assert.equal(run(s, embark(22, { vaultCardIds: ['card-13'] })).actor.activeLeg.deck.length, 11);
});

test('unpaired originals stay locked, including against direct joined loan quotes and salvage', () => {
  const closed = finish(run(lockedCamp(), embark(22)), 'deliver');
  const camp = run(closed, legacy([pair(11)]));
  assert.equal(camp.meta.held.length, 2);
  assert.equal(camp.actor.base.vaultCards.length, 2);
  assert.throws(() => run(camp, verb('salvage-card', 'card-12')), /invalidLegacy/);
  const loadout = { vaultCardIds: ['card-12'] };
  assert.throws(() => run(camp, embark(23, loadout)), /invalidLegacy/);
  const high = structuredClone(camp);
  high.actor.base.tracks.instruction = 3;
  high.actor.unlockedDepths.push(depth(23));
  assert.match(resolveTravelerVerb(runtime(high), 'embark', depth(23), { loadout }).reasonKey, /invalidLegacy/);
  const again = run(high, embark(23));
  assert.ok(!again.actor.activeLeg.deck.some(c => c.id === 'card-12'));
  const released = finish(again);
  assert.deepEqual(released.actor.base.vaultCards.filter(c => camp.meta.held.some(h => c.id === h.id)), camp.meta.held);
  assert.deepEqual(released.receipts, [receipt('release', { act: 1, ids: ['card-11', 'card-12'] })]);
});

test('strict candidate intersection, public faces, pending and pair validation', () => {
  const s = lockedCamp();
  const base = s.actor.base;
  base.vaultCards.push(card(15, 'venom-blade'), card(16, 'overheat'), { ...card(17), temporary: true },
    { ...card(18, 'strike'), temporary: true, id: 'train-1' }, card(19, 'scale-fold'), card(20, 'assist-fake'),
    card(21, 'hungover'), card(22, 'strike'));
  s.actor.lastReturn = { reason: 'deliver' };
  const close = { from: depth(21), to: depth(22), reason: 'deliver',
    deckIds: ['card-11', 'card-12', 'card-99', ...base.vaultCards.slice(2).map(c => c.id)], finalId: 'card-13' };
  const pending = custodyPending(s, view(s.actor), close);
  assert.deepEqual(pending.ids, ['card-19', 'card-11', 'card-12']);
  assert.equal(custodyPending(s, view(s.actor), null), null);
  assert.equal(custodyPending(s, view(s.actor), { ...close, from: depth(20) }), null);
  s.meta.pending = pending;
  const { cards } = legacyView(s);
  assert.deepEqual(cards[2], s.meta.held[1]);
  assert.deepEqual(cards[1], { ...s.meta.held[0], forgeRank: 0 });
  for (const picks of [[pair(11), pair(11, 2)], [pair(11), pair(12)], [pair(11, 10)], [pair(11, 99)],
    [pair(13)], [pair(15)], [pair(11), pair(12, 2), pair(19, 3)], [{ ...pair(11), upgraded: true }],
    [Object.create(pair(11))], Array(1)]) assert.throws(() => run(s, legacy(picks)), /invalidLegacy/);
  base.core = base.core.slice(-1);
  assert.deepEqual(legacyView(s).pairs, []);
  assert.throws(() => run(s, legacy([pair(11)])), /invalidLegacy/);
  assert.deepEqual(run(s, legacy([])).meta.pairs, []);
});

test('camp supplies remain available but job, commissions, floor and movement are locked', () => {
  const s = lockedCamp();
  for (const intent of [{ type: 'SWITCH_JOB', jobId: 'rogue', confirmed: true }, embark(21), embark(23),
    verb('next-floor'), verb('embark', 'side:marsh'), verb('embark', depth(22), { routeKind: 'commission' })]) {
    assert.throws(() => run(s, intent), /wrongScene/);
  }
  assert.deepEqual(run(s, verb('upgrade-track', 'card-case')).meta, s.meta);
  assert.throws(() => run(run(s, embark(22)), verb('next-floor')), /wrongScene/);
  const free = fresh(24);
  assert.deepEqual(custodyBefore(ctx(free, verb('embark', 'echo', { routeKind: 'commission' }))).patch, {});
  assert.throws(() => run(free, embark(26)), /wrongScene/);
});

test('defeat and re-entry preserve choices and the current floor without a prompt', () => {
  const s = lockedCamp();
  let open = run(s, embark(22));
  open = run(open, policy(view(open.actor)));
  for (let i = 0; i < 100 && open.actor.activeLeg; i++) open = run(open, { type: 'END_TURN' });
  assert.equal(open.actor.lastReturn.reason, 'defeat');
  assert.deepEqual(open.meta, s.meta);
  assert.deepEqual(run(open, embark(22)).actor.activeLeg.deck[1], s.meta.held[1]);
});

test('only settled upgrade deltas change held faces, recall loses unclaimed ranks', () => {
  const s = lockedCamp();
  s.meta.held[0].upgraded = false;
  const open = structuredClone(run(s, embark(22)));
  const leg = open.actor.activeLeg;
  leg.deck[5].upgraded = true;
  leg.deck[1].forgeRank++;
  leg.upgradeDeltas = [{ kind: 'upgradeDelta', id: 'plus', instanceId: 'card-11' },
    { kind: 'upgradeDelta', id: 'rank', instanceId: 'card-12', forgeRankDelta: 1 }];
  const lost = run(open, verb('recall'));
  assert.deepEqual(lost.meta.held, s.meta.held);
  assert.deepEqual(lost.actor.lastReturn.lostIds, ['plus', 'rank']);
  const kept = finish(open, 'deliver');
  assert.equal(kept.meta.held[0].upgraded, true);
  assert.equal(kept.meta.held[1].forgeRank, 8);
});

test('consumption removes only the matching original and never reissues the kit', () => {
  for (const n of [21, 22]) {
    const open = run(n === 21 ? fresh() : lockedCamp(), embark(n));
    const actor = structuredClone(joinHeld(open));
    const id = 'card-11';
    const consumed = [{ kind: 'card', id }];
    actor.base.vaultCards = actor.base.vaultCards.filter(c => c.id !== id);
    actor.activeLeg.deck = actor.activeLeg.deck.filter(c => c.id !== id);
    actor.activeLeg.consumedLoans = consumed;
    const after = custodyAfter({ before: ctx(open, verb('give')), actor, entries: [{ kind: 'consume', consumed }] });
    assert.deepEqual(after.receipts, [receipt('consume', { id })]);
    const { actor: next, held, pairs } = splitHeld(open, actor);
    assert.deepEqual(held, open.meta.held.slice(1));
    assert.deepEqual(pairs, open.meta.pairs.slice(1));
    const camp = run({ actor: next, meta: { ...open.meta, ...after.patch } }, verb('recall'));
    const again = run(camp, embark(n));
    assert.equal(again.actor.base.nextId, open.actor.base.nextId);
    assert.deepEqual(again.receipts, []);
    assert.ok(!again.actor.activeLeg.deck.some(c => c.id === id || c.cardId === 'twin-cut'));
  }
});

test('duplicate ownership, repeated returns, missing slots and loss of the last damage source fail closed', () => {
  const s = lockedCamp();
  assert.throws(() => joinHeld({ ...s, actor: joinHeld(s) }), /invalidLegacy/);
  const duplicate = joinHeld(s);
  duplicate.base.vaultCards.push({ ...s.meta.held[1], id: 'card-90' });
  assert.throws(() => splitHeld(s, duplicate), /invalidLegacy/);
  const open = run(s, embark(22));
  const closed = finish(open);
  assert.throws(() => custodyAfter({ before: ctx(open, verb('return')), actor: joinHeld(closed),
    entries: [...closed.entries, ...closed.entries] }), /invalidLegacy/);
  assert.throws(() => custodyAfter({ before: ctx(open, verb('return')), actor: joinHeld(closed), entries: [] }), /invalidLegacy/);
  s.actor.base.core = [s.actor.base.core[0], ...s.actor.base.core.slice(5, 9)];
  assert.throws(() => run(s, embark(22)), /invalidLegacy/);
  s.meta.pairs = [pair(11)];
  assert.throws(() => run(s, embark(22)), /invalidLegacy/);
});

test('live Ironback scrap consumes the entrusted instance once across recall and re-entry', () => {
  let s = run(fresh(), embark(21));
  for (let i = 0; i < 300; i++) {
    const tower = view(runtime(s));
    const scrap = eventVerb(tower, 'scrap', { remove: [s.meta.kitId] });
    if (scrap) {
      s = run(s, scrap);
      break;
    }
    s = run(s, policy(tower));
  }
  assert.deepEqual(s.receipts, [receipt('consume', { id: 'card-11' })]);
  assert.deepEqual(s.meta.held, []);
  const camp = run(s, verb('recall'));
  const open = run(camp, embark(21));
  assert.deepEqual(open.receipts, []);
  assert.equal(open.actor.base.nextId, camp.actor.base.nextId);
  assert.ok(!open.actor.activeLeg.deck.some(c => c.id === 'card-11'));
});

test('kit skips an equipped upgrade and permits exactly the normal card case capacity', () => {
  const s = fresh();
  s.actor.base.core[0].upgraded = true;
  s.actor.base.tracks.instruction = 1;
  s.actor.base.vaultCards = [card(11), card(12)];
  s.actor.base.nextId = 13;
  const loadout = { upgradedStarterIds: ['card-1'], vaultCardIds: ['card-11'] };
  const open = run(s, embark(21, loadout));
  assert.deepEqual(open.receipts, [receipt('kit', pair(13, 2))]);
  assert.deepEqual(open.actor.activeLeg.deck[0], s.actor.base.core[0]);
  assert.equal(open.actor.activeLeg.deck.length, 11);
  assert.throws(() => run(s, embark(21, { ...loadout, vaultCardIds: ['card-11', 'card-12'] })), /cardCaseCapacity/);
});

test('final claim cannot be replaced by an unrelated same-name vault ID', () => {
  const s = lockedCamp();
  const closed = finish(run(s, embark(22)));
  const witness = { from: depth(22), to: depth(23), reason: 'duel-win', deckIds: [], finalId: 'card-13' };
  assert.deepEqual(custodyPending(closed, view(closed.actor), witness).ids, []);
  assert.deepEqual(custodyPending(closed, view(closed.actor), { ...witness, finalId: 'card-15' }).ids, ['card-15']);
});
