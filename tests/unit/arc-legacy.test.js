import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyIntent, legacyModel } from '../../src/ui/arc-legacy.js';
import { arcPublic, arcTower, createArc, quoteArc, stepArc } from '../../src/engine/arc-run.js';
import { joinHeld, splitHeld } from '../../src/engine/arc-custody.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';
import { eventVerb } from '../fixtures/tower-policy.js';

const { init, commands } = campaignCase('legacy', { job: 'warrior', seed: '0' });
const floor = commands.reduce((s, command) => stepArc(s, command).state, createArc(init));
const intent = pairs => ({ type: 'ARC', op: 'legacy', pairs });
const pair = (id, slot) => ({ id: 'card-' + id, slotId: 'card-' + slot });
const ids = cards => cards.map(card => card.id);
const allow = () => ({ allowed: true });

function input(state = floor, chosenIds = [], replacements = []) {
  const { campaignId, revision, legacy, pending } = arcPublic(state);
  const stamp = { campaignId, revision, from: pending.from, to: pending.to };
  return { legacy: { ...legacy, pending, stamp }, core: arcTower(state).base.core,
    draft: { stamp, chosenIds, replacements, page: 0 }, locale: 'en',
    quote: pairs => quoteArc(state, intent(pairs)) };
}

function edit(options, kind, key, desired) {
  const action = { kind, key, desired };
  const model = legacyModel(options);
  const before = structuredClone(options.draft);
  const draft = legacyIntent(options.draft, action, model);
  assert.deepEqual(options.draft, before);
  assert.equal(legacyIntent(draft, action, model), draft);
  const next = { ...options, draft };
  assert.equal(legacyIntent(draft, action, legacyModel(next)), draft);
  return next;
}

test('empty draft ignores the sample, pages persist, one and two complete pairs quote, third keep stays disabled', () => {
  let options = input();
  const empty = legacyModel({ ...options, quote: assert.fail });
  assert.equal(options.legacy.pairs.length, 2);
  assert.deepEqual(empty.pairs, []);
  assert.equal(empty.canSubmit, false);
  assert.equal(empty.pageCount, 3);
  assert.deepEqual(empty.pageGroups.map(g => g.face.id), ['card-12', 'card-13']);
  assert.deepEqual(empty.slots.map(g => [g.key, g.count]), [['strike', 5], ['defend', 4]]);
  const [grit, twin, third] = empty.groups;
  options = edit(options, 'keep', grit.key, 1);
  assert.equal(legacyModel({ ...options, quote: assert.fail }).reason, 'Replace 1 more');
  options = edit(options, 'add-slot', 'defend', 1);
  assert.equal(legacyModel(options).canSubmit, true);
  options = edit(options, 'page', null, 90);
  assert.equal(options.draft.page, 2);
  assert.deepEqual(legacyModel(options).pairs, [pair(12, 6)]);
  options = edit(options, 'page', null, -1);
  assert.equal(options.draft.page, 0);
  options = edit(options, 'keep', twin.key, 1);
  const partial = legacyModel({ ...options, locale: 'zh', quote: assert.fail });
  assert.equal(partial.reason, '还需替换 1 张');
  assert.equal(partial.composition.defense.delta, -1);
  assert.equal(partial.composition.note, '基础配置，不含额外借出');
  assert.equal(partial.canSubmit, false);
  options = edit(options, 'add-slot', 'strike', 1);
  assert.deepEqual(legacyModel(options).pairs, [pair(12, 6), pair(13, 1)]);
  assert.match(legacyModel(options).groups[2].reason, /full/);
  assert.equal(edit(options, 'keep', third.key, 1).draft, options.draft);
  assert.equal(edit(options, 'add-slot', 'strike', 2).draft, options.draft);
  options = edit(options, 'remove-slot', 'defend', 0);
  assert.deepEqual(legacyModel(options).pairs, [pair(12, 1)]);
  options = edit(options, 'reset');
  assert.deepEqual(options.draft, input().draft);
});

function withCards(cards) {
  const options = input();
  options.legacy.cards = cards;
  options.legacy.pending = { ...options.legacy.pending, ids: ids(cards) };
  return { ...options, quote: allow };
}

test('identical originals use pending order, separate variants, upgrades, ranks and rivets, and drop by instance', () => {
  const card = (id, fields) => ({ cardId: 'twin-cut', id, ...fields });
  let options = withCards([card('z'), card('a'), card('b', { upgraded: true }), card('c', { forgeRank: 2 }),
    card('d'), card('e'), card('f', { variant: 'alternate' })]);
  options.legacy.cards.reverse();
  options.rivets = { d: 'ready', e: 'spent' };
  const { groups } = legacyModel(options);
  assert.deepEqual(groups.map(group => group.ids), [['z', 'a'], ['b'], ['c'], ['d'], ['e'], ['f']]);
  assert.deepEqual(groups.map(g => g.descriptor), ['', 'Upgraded', 'Forge rank 2', 'Rivet ready', 'Rivet spent', 'alternate']);
  const key = groups[0].key;
  options = edit(options, 'keep', key, 1);
  options = edit(options, 'keep', key, 2);
  assert.equal(legacyModel(options).groups[0].selected, 2);
  options = edit(options, 'add-slot', 'strike', 1);
  options = edit(options, 'add-slot', 'defend', 1);
  options = edit(options, 'drop', 'z', 1);
  assert.deepEqual(options.draft.chosenIds, ['a']);
  assert.deepEqual(options.draft.replacements, ['defend']);
  assert.deepEqual(legacyModel(options).pairs, [{ id: 'a', slotId: 'card-6' }]);
  options = edit(options, 'drop', key, 0);
  assert.deepEqual(options.draft, input().draft);
});

for (const [key, first] of [['strike', 1], ['defend', 6]]) {
  test(`two ${key} replacements allocate unique prefixes again after drop`, () => {
    let options = input(floor, ['card-11', 'card-12']);
    assert.equal(legacyModel(options).reason, 'Replace 2 more');
    options = edit(options, 'add-slot', key, 1);
    options = edit(options, 'add-slot', key, 2);
    assert.deepEqual(legacyModel(options).pairs, [pair(11, first), pair(12, first + 1)]);
    assert.equal(legacyModel(options).canSubmit, true);
    options = edit(options, 'drop', 'card-11', 0);
    assert.deepEqual(legacyModel(options).pairs, [pair(12, first)]);
  });
}

test('slot order comes from the public faces, dual attack and Block count independently', () => {
  const options = withCards([{ id: 'dual', cardId: 'sound-the-shallows' }]);
  options.legacy.slots = options.legacy.slots.toReversed();
  options.draft = { ...options.draft, chosenIds: ['dual'], replacements: ['strike'], page: 3 };
  const model = legacyModel(options);
  assert.equal(model.page, 0);
  assert.deepEqual(model.slots.map(s => s.key), ['defend', 'strike']);
  assert.equal(model.pairs[0].slotId, 'card-5');
  assert.equal(model.composition.attack.delta, 0);
  assert.equal(model.composition.defense.signed, '+1');
  assert.match(model.composition.dualNote, /both/);
  assert.equal(model.groups[0].remaining, 0);
  assert.equal(model.canSubmit, true);
  assert.equal(legacyModel(withCards([])).canSubmit, false);
});

test('stale or inconsistent inputs fail before a quote and obsolete edits are ignored', () => {
  const options = input(floor, ['card-11'], ['strike']);
  const { legacy, draft, core } = options;
  const { pending, cards, slots } = legacy;
  const stale = { ...draft.stamp, revision: draft.stamp.revision + 1 };
  const invalid = [
    { chosenIds: ['absent'] }, { chosenIds: ['card-11', 'card-11'] },
    { chosenIds: ['card-11', 'card-12', 'card-13'] }, { replacements: ['card-10'] },
    { replacements: ['strike', 'strike'] }, { stamp: stale },
  ].map(change => ({ draft: { ...draft, ...change } }));
  for (const change of [
    { pending: null }, { pending: { ...pending, kind: 'letter' } },
    { pending: { ...pending, to: 'tower:23' } }, { pending: { ...pending, ids: [] } },
    { pending: { ...pending, slots: pending.slots.slice(1) } },
    { cards: [...cards, cards[0]] }, { slots: [...slots, slots[0]] },
    { slots: [core.at(-1), ...slots.slice(1)] }, { slots: [{ ...slots[0], cardId: 'defend' }, ...slots.slice(1)] },
  ]) invalid.push({ legacy: { ...legacy, ...change } });
  invalid.push({ core: [...core, core[0]] }, { core: core.slice(1) });
  for (const change of invalid) {
    const model = legacyModel({ ...options, ...change, quote: assert.fail });
    assert.equal(model.canSubmit, false);
    assert.match(model.reason, /stale/);
  }
  const old = { ...draft, stamp: stale };
  assert.equal(legacyIntent(old, { kind: 'reset' }, legacyModel(options)), old);
  for (const quote of [undefined, () => ({ allowed: 1 }), () => null]) {
    assert.equal(legacyModel({ ...options, quote }).canSubmit, false);
  }
});

test('real custody rejects a spoofed ordinary card, duplicate and illegal slots', () => {
  const fake = structuredClone(floor);
  fake.actor.base.vaultCards.find(c => c.id === 'card-12').cardId = 'overheat';
  const options = input(floor, ['card-12'], ['strike']);
  const model = legacyModel({ ...options, quote: pairs => quoteArc(fake, intent(pairs)) });
  assert.equal(model.canSubmit, false);
  assert.equal(model.reason, 'invalidLegacy');
  for (const pairs of [[pair(11, 1), pair(12, 1)], [pair(11, 10)], [pair(11, 99)], [pair(11, 1), pair(11, 2)]]) {
    assert.equal(quoteArc(floor, intent(pairs)).reasonKey, 'invalidLegacy');
  }
});

test('a competing Skip invalidates a previously quoted single pair and its local draft', () => {
  const options = input(floor, ['card-12'], ['defend']);
  const model = legacyModel(options);
  assert.equal(model.canSubmit, true);
  const keep = options.quote(model.pairs);
  assert.equal(keep.requiresConfirm, true);
  const skipped = commit(floor, intent([])).state;
  assert.throws(() => stepArc(skipped, keep.command), /staleRevision/);
  const view = arcPublic(skipped);
  const legacy = { ...view.legacy, pending: view.pending, revision: view.revision };
  assert.equal(legacyModel({ ...options, legacy, quote: assert.fail }).canSubmit, false);
  const locked = stepArc(floor, keep.command).state;
  assert.deepEqual(locked.meta.pairs, [pair(12, 6)]);
  assert.deepEqual(commit(locked, embark).state.actor.activeLeg.deck,
    options.core.with(5, floor.actor.base.vaultCards.find(c => c.id === 'card-12')));
});

test('last damage rejection is recoverable by adding a second original, incomplete pairs never quote', () => {
  const state = structuredClone(floor);
  state.actor.coreByJob.warrior = state.actor.base.core = state.actor.base.core.filter((c, i) => !i || c.cardId === 'defend');
  state.meta.pending.slots = ids(state.actor.base.core);
  let options = input(state, ['card-12'], ['strike']);
  const denied = legacyModel(options);
  assert.equal(denied.reason, 'invalidLegacy');
  assert.equal(denied.canSubmit, false);
  const twin = denied.groups.find(g => g.face.id === 'card-11');
  assert.equal(twin.remaining, 1);
  options = edit(options, 'keep', twin.key, 1);
  assert.equal(legacyModel({ ...options, quote: assert.fail }).reason, 'Replace 1 more');
  assert.equal(legacyModel({ ...options, draft: { ...options.draft, replacements: ['strike', 'strike'] } }).valid, false);
  options = edit(options, 'add-slot', 'defend', 1);
  assert.equal(legacyModel(options).canSubmit, true);
});

const embark = { type: 'VERB', verbId: 'embark', entityId: 'tower:22',
  selection: { routeKind: 'chronicle', loadout: init.loadout } };
const recall = { type: 'VERB', verbId: 'recall', entityId: null };

function commit(state, action) {
  const quote = quoteArc(state, action);
  assert.equal(quote.allowed, true, quote.reasonKey);
  const result = stepArc(state, quote.command);
  assert.throws(() => stepArc(result.state, quote.command), /staleRevision/);
  return result;
}

function checkOwnership(state, held, pairs, vault) {
  const { actor, meta } = state;
  assert.deepEqual(meta.held, held);
  assert.deepEqual(meta.pairs, pairs);
  assert.deepEqual(actor.base.vaultCards, vault);
  const joined = joinHeld(state);
  const all = ids([...actor.base.core, ...vault, ...held]);
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(joined.base.vaultCards, [...vault, ...held]);
  assert.deepEqual(splitHeld(state, joined), { actor, held, pairs });
}

test('string 0 F21 → F22 preserves both originals through quotation, checkout, return and re-entry', () => {
  let options = input();
  const model = legacyModel(options);
  assert.deepEqual(model.groups.map(g => g.face.id), ['card-12', 'card-13', 'card-14', 'card-15', 'card-16', 'card-11']);
  assert.deepEqual(model.groups.filter(g => g.face.cardId === 'twin-cut').map(g => g.face.upgraded), [false, true]);
  options = edit(options, 'keep', model.groups[5].key, 1);
  options = edit(options, 'keep', model.groups[0].key, 1);
  options = edit(options, 'add-slot', 'strike', 1);
  options = edit(options, 'add-slot', 'defend', 1);
  const { pairs, composition, canSubmit } = legacyModel(options);
  assert.equal(canSubmit, true);
  assert.deepEqual(pairs, [pair(11, 1), pair(12, 6)]);
  assert.deepEqual(composition.attack, { before: 6, after: 6, delta: 0, signed: '0' });
  assert.deepEqual(composition.defense, { before: 4, after: 3, delta: -1, signed: '-1' });
  assert.deepEqual(composition.other, { before: 0, after: 1, delta: 1, signed: '+1' });
  assert.deepEqual(composition.total, { before: 10, after: 10, delta: 0, signed: '0' });
  assert.equal(composition.note, 'Base deck, excluding extra loans');
  const twin = { id: 'card-11', cardId: 'twin-cut', upgraded: true };
  const grit = { id: 'card-12', cardId: 'grit', upgraded: false };
  const vault = floor.actor.base.vaultCards.filter(c => c.id !== grit.id);
  const held = [grit, twin];
  const deck = options.core.with(0, twin).with(5, grit);
  const lock = commit(floor, intent(pairs));
  assert.deepEqual(lock.receipts, [{ source: 'custody', kind: 'hold', data: { act: 1, pairs } }]);
  let camp = lock.state;
  assert.equal(quoteArc(camp, intent(pairs)).allowed, false);
  assert.equal(quoteArc(camp, { ...embark, selection: { loadout: { vaultCardIds: [grit.id] } } }).allowed, false);
  for (let visit = 0; visit < 2; visit++) {
    checkOwnership(camp, held, pairs, vault);
    const open = commit(camp, embark);
    checkOwnership(open.state, held, pairs, vault);
    const leg = open.state.actor.activeLeg;
    assert.equal(leg.depthId, 'tower:22');
    assert.deepEqual(leg.deck, deck);
    assert.deepEqual(leg.ownedLoans.cardIds, ids(deck));
    assert.deepEqual(leg.consumedLoans, []);
    assert.deepEqual(open.receipts.filter(r => r.kind === 'loan').map(r => r.data.ownedLoans), [leg.ownedLoans]);
    const closed = commit(open.state, recall);
    assert.equal(closed.receipts.filter(r => r.kind === 'return').length, 1);
    camp = closed.state;
    assert.equal(camp.actor.activeLeg, null);
    assert.equal(camp.meta.pending, null);
    assert.deepEqual(camp.actor.base.core, options.core);
    checkOwnership(camp, held, pairs, vault);
  }
  const skipped = commit(floor, intent([])).state;
  checkOwnership(skipped, [twin], [], floor.actor.base.vaultCards);
  assert.deepEqual(commit(skipped, embark).state.actor.activeLeg.deck, options.core);
});

test('live F22 Ironback trade consumes one paired loan once and re-entry restores just its starter', () => {
  const run = campaignCase('letter1', { seed: 1 });
  let state = createArc(run.init);
  let trade;
  for (const command of run.commands) {
    if (state.meta.nextDepth === 'tower:22' && !state.meta.pending) {
      trade = eventVerb(arcTower(state), 'trade-upgraded', { remove: ['card-12'] });
      if (trade) break;
    }
    state = stepArc(state, command).state;
  }
  assert.ok(trade);
  assert.deepEqual(state.meta.pairs, [pair(12, 1), pair(11, 2)]);
  const { ownedLoans } = state.actor.activeLeg;
  const { state: after, receipts } = commit(state, trade);
  const held = state.meta.held.filter(c => c.id !== 'card-12');
  const vault = state.actor.base.vaultCards;
  checkOwnership(after, held, [pair(11, 2)], vault);
  assert.deepEqual(receipts.filter(r => r.source === 'custody'), [
    { source: 'custody', kind: 'consume', data: { id: 'card-12' } },
  ]);
  assert.deepEqual(after.actor.activeLeg.consumedLoans, [{ kind: 'card', id: 'card-12' }]);
  assert.deepEqual(after.actor.activeLeg.ownedLoans, ownedLoans);
  assert.ok(!ids(after.actor.activeLeg.deck).includes('card-12'));
  const camp = commit(after, recall).state;
  checkOwnership(camp, held, [pair(11, 2)], vault);
  const again = commit(camp, embark).state;
  checkOwnership(again, held, [pair(11, 2)], vault);
  const leg = again.actor.activeLeg;
  assert.deepEqual(leg.deck, camp.actor.base.core.with(1, held[0]));
  assert.deepEqual(leg.ownedLoans.cardIds, ids(leg.deck));
  assert.deepEqual(leg.consumedLoans, []);
});

test('real three-act replay releases held originals once to camp at F23, F26 and F29', () => {
  const run = campaignCase('letter3');
  let state = createArc(run.init);
  const endings = [];
  const transitions = [];
  for (const command of run.commands) {
    if (command.op === 'legacy') {
      let options = input(state);
      for (const { id, slotId } of command.pairs) {
        const { groups, slots } = legacyModel(options);
        const group = groups.find(g => g.ids.includes(id));
        const slot = slots.find(g => g.ids.includes(slotId));
        options = edit(options, 'keep', group.key, group.selected + 1);
        options = edit(options, 'add-slot', slot.key, slot.selected + 1);
      }
      const model = legacyModel(options);
      assert.equal(model.canSubmit, true);
      assert.deepEqual(model.pairs, command.pairs);
      transitions.push(state.meta.pending.from);
    }
    const { state: next, receipts } = stepArc(state, command);
    const releases = receipts.filter(r => r.source === 'custody' && r.kind === 'release');
    if (releases.length) {
      endings.push(state.actor.activeLeg.depthId);
      const originals = ids(state.meta.held);
      assert.ok(originals.length);
      assert.deepEqual(releases.map(r => r.data), [{ act: state.meta.act, ids: originals }]);
      assert.equal(next.meta.pending.kind, 'letter');
      assert.equal(next.meta.act, null);
      assert.equal(next.actor.activeLeg, null);
      const vault = next.actor.base.vaultCards;
      checkOwnership(next, [], [], vault);
      assert.deepEqual(ids(vault).filter(id => originals.includes(id)), originals);
    }
    state = next;
  }
  assert.deepEqual(endings, ['tower:23', 'tower:26', 'tower:29']);
  assert.deepEqual(transitions, ['tower:21', 'tower:22', 'tower:24', 'tower:25', 'tower:27', 'tower:28']);
});
