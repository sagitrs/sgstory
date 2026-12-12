import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { act, embark, scene, select, start, step, until } from '../fixtures/traveler-policy.js';
import { policy, stamp, verb } from '../fixtures/tower-policy.js';
import { resolveTravelerVerb, travelerTowerView as view } from '../../src/engine/traveler-run.js';
import { deserializeTraveler, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { applyArcEffect, dispatchTower, previewTowerPlay, replayTowerFight, resolveTowerVerb,
  towerMap, towerQuotes, towerStock, withArcPorts as bind, withoutArcPorts as strip } from '../../src/engine/tower-run.js';

const guard = { kind: 'guard', energy: 1, block: 4 };
const permit = { effect: () => null };
const atRow = (n, ports = permit) => until(embark(bind(start(), ports), { principal: 60 }),
  s => s.activeLeg?.scene.r === n, s => policy(view(s), { shop: false }));
const fightOf = s => s.activeLeg.scene;
const play = id => ({ type: 'PLAY_CARD', cardInstanceId: id, targetId: 'enemy-1' });
const execute = (tower, command, record) => dispatchTower(tower, stamp(tower, command), record);

// SHA-256 over every post-action runtime from main@f869d6e, including receipts.
for (const [job, expected] of Object.entries({
  warrior: '675d2932131697958df2453835d83b3aab54518c6883486ffcf3ea949e65d98a',
  rogue: 'c058b9c2977160d87f5e96564ac90e6c12c730f3883aa7c9a734b0c4dc4d129c',
})) test(job + ' interleaved default and empty ports match the original journey', () => {
  const hash = createHash('sha256');
  let a = embark(start(0, job), { principal: 60 });
  let b = embark(bind(start(0, job), {}), { principal: 60 });
  for (;;) {
    assert.deepEqual(strip(b), a);
    assert.equal(JSON.stringify(b), JSON.stringify(a));
    hash.update(JSON.stringify(a));
    if (!a.activeLeg) break;
    const command = policy(view(a), { deliver: true });
    b = step(b, command);
    a = step(a, command);
  }
  assert.equal(hash.digest('hex'), expected);
});

test('validated loan params reach preview and commit, binding stays outside commands and receipts', () => {
  let calls = 0;
  const s = bind(start(), { loans(tower, params) {
    calls++;
    assert.equal(tower.heroId, 'warrior');
    assert.equal(params.depthId, 'tower:21');
    const { loans } = params;
    const deck = loans.deck.slice().reverse();
    const ownedLoans = { ...loans.ownedLoans, cardIds: loans.ownedLoans.cardIds.slice().reverse() };
    return { ...params, loans: { ...loans, deck, ownedLoans, entry: { ...loans.entry, ownedLoans } } };
  } });
  assert.equal(resolveTravelerVerb(s, 'embark', 'tower:21', { principal: -1 }).allowed, false);
  assert.equal(calls, 0);
  const quote = resolveTravelerVerb(s, 'embark', 'tower:21');
  assert.equal(calls, 1);
  assert.deepEqual(quote, structuredClone(quote));
  const next = step(s, { ...quote.command, confirmed: true });
  assert.equal(calls, 2);
  assert.equal(next.activeLeg.deck[0].id, s.base.core.at(-1).id);
  assert.deepEqual(next.ledgerHead.pendingEntries[0].receipts[0].ownedLoans, next.activeLeg.ownedLoans);
  assert.deepEqual(strip(next), structuredClone(strip(next)));
  assert.equal(Object.getOwnPropertySymbols(view(next)).length, 1);
});

test('floor copies isolate cached routes, payout and draft transform the original offer once', () => {
  const a = embark(start());
  const map = towerMap(view(a));
  const b = bind(a, { floor(s, floor) {
    floor.rows[0][0].next.push('copy');
    return floor;
  } });
  for (let i = 0; i < 2; i++) assert.deepEqual(towerMap(view(b))[0][0].next, [...map[0][0].next, 'copy']);
  assert.deepEqual(towerMap(view(a)), map);
  const win = s => until(s, x => scene(x) === 'reward');
  const original = win(a);
  let payouts = 0, drafts = 0;
  const changed = win(bind(a, {
    payout(s, node, gold) {
      payouts++;
      assert.equal(gold, original.activeLeg.earnedLeft);
      return 14;
    },
    draft(s, node, ids) {
      drafts++;
      assert.deepEqual(ids, fightOf(original).draft);
      return ids.slice().reverse();
    },
  }));
  assert.deepEqual([payouts, drafts, changed.activeLeg.earnedLeft], [1, 1, 14]);
  assert.deepEqual(fightOf(changed).draft, fightOf(original).draft.slice().reverse());
});

test('stock, material quotes, both delivery checks and direct return agree', () => {
  const shop = atRow(4, {
    stock: (s, node, offers) => offers.map(o => o.kind === 'good' ? { ...o, price: 25 } : o),
    quotes: (s, q) => ({ ...q, deliver: { ...q.deliver, freight: 25, gold: 0, total: 25 } }),
  });
  assert.equal(towerStock(view(shop))[0].price, 25);
  assert.equal(towerQuotes(view(shop)).deliver.total, 25);
  assert.equal(act(shop, 'buy', 'good').activeLeg.principalLeft, shop.activeLeg.principalLeft - 25);
  const endpoint = view(atRow(11));
  const denied = bind(endpoint, { deliver: () => 'missingStamps' });
  assert.equal(resolveTowerVerb(denied, 'deliver', 'crown-anvil').reasonKey, 'missingStamps');
  assert.throws(() => execute(denied, verb('deliver', 'crown-anvil')), /missingStamps/);
  assert.throws(() => execute(denied, { type: 'RETURN', confirmed: true, reason: 'deliver',
    legId: endpoint.activeLeg.legId }), /reason does not match scene/);
  let checks = 0;
  const ready = bind(endpoint, { deliver() { checks++; return null; } });
  assert.equal(execute(ready, verb('deliver', 'crown-anvil')).activeLeg, null);
  assert.equal(checks, 2);
});

test('shop smith costs exactly 25 once, records the real upgrade and preserves revision and HP', () => {
  const shop = view(atRow(4));
  const { deck, hp, principalLeft } = shop.activeLeg;
  const smith = { kind: 'smith', cost: 25, id: deck[0].id };
  for (const effect of [{ ...smith, cost: -1 }, { ...smith, id: 'missing' }, { ...smith, gold: 9 }, { kind: 'gold' }, guard])
    assert.throws(() => applyArcEffect(shop, effect));
  assert.throws(() => applyArcEffect({ ...shop, activeLeg: { ...shop.activeLeg, principalLeft: 0, earnedLeft: 24 } }, smith));
  const { tower, entries } = applyArcEffect(shop, smith);
  assert.equal(tower.revision, shop.revision);
  assert.equal(scene(tower), 'shop');
  assert.equal(tower.activeLeg.hp, hp);
  assert.equal(tower.activeLeg.principalLeft, principalLeft - 25);
  assert.equal(tower.activeLeg.deck[0].upgraded, true);
  assert.equal(entries[0].amount, -25);
  assert.equal(tower.activeLeg.upgradeDeltas[0].instanceId, smith.id);
  assert.throws(() => applyArcEffect(tower, { ...smith, id: deck[1].id }));
});

test('work takes the entire R10 rest and only supplies matching freight', () => {
  const rest = view(atRow(10));
  const itemId = towerQuotes(rest).deliver.itemId;
  const work = { kind: 'work', itemId };
  assert.throws(() => applyArcEffect(rest, { ...work, itemId: 'wrong' }));
  assert.throws(() => applyArcEffect(view(atRow(8)), work));
  const { tower, entries } = applyArcEffect(rest, work);
  assert.equal(scene(tower), 'map');
  assert.equal(tower.activeLeg.hp, rest.activeLeg.hp);
  assert.equal(tower.activeLeg.routeFreight, itemId);
  assert.deepEqual(entries.map(e => e.kind), ['freight']);
  assert.throws(() => applyArcEffect(tower, work));
});

test('opening, guard, play and turn rebuild exactly, including the block events', () => {
  let initialBlock;
  const s = atRow(5, { ...permit, opening(s, node) {
    assert.equal(fightOf(s).combat.turn, 1);
    initialBlock = fightOf(s).combat.player.block;
    return { energy: 1, block: 6, refitId: fightOf(s).combat.hand[0].id };
  } });
  const base = view(s);
  const before = fightOf(s).combat.player;
  assert.equal(before.block, initialBlock + 6);
  assert.equal(before.energy, 4);
  const events = [];
  const { tower, entries } = applyArcEffect(base, guard, e => events.push(e));
  assert.deepEqual(entries, []);
  assert.equal(fightOf(tower).combat.player.block, before.block + 4);
  assert.equal(fightOf(tower).combat.player.energy, 3);
  assert.equal(before.energy, 4);
  assert.deepEqual(fightOf(tower).inputs, [['arc-guard']]);
  assert.throws(() => applyArcEffect(tower, guard));
  const id = fightOf(tower).origin.opening.refitId;
  const preview = previewTowerPlay(tower, id, 'enemy-1');
  const played = execute(tower, play(id), e => events.push(e));
  assert.equal(preview.player.blockAfter, fightOf(played).combat.player.block);
  assert.equal(preview.blockGain, 3);
  const ended = execute(played, { type: 'END_TURN' });
  const rebuilt = [];
  assert.deepEqual(replayTowerFight(ended, e => rebuilt.push(e)), fightOf(ended));
  assert.deepEqual(rebuilt.filter(e => ['guard', 'refit'].includes(e.source?.id)), events);
  assert.throws(() => replayTowerFight(strip(ended)));
  assert.throws(() => serializeTraveler(strip(s)));
});

test('guard rejects unbound, forged, denied, targeted, unpaid and terminal attempts', () => {
  const tower = view(atRow(5));
  const forged = JSON.parse(JSON.stringify({ ...tower, arcPorts: { effect: null } }));
  for (const s of [forged, strip(tower), bind(tower, {}), atRow(5)]) assert.throws(() => applyArcEffect(s, guard));
  assert.throws(() => applyArcEffect(bind(tower, { effect: () => 'unsigned' }), guard), /unsigned/);
  for (const extra of [{ targetId: 'enemy-1' }, { energy: -1 }, { block: 5 }])
    assert.throws(() => applyArcEffect(tower, { ...guard, ...extra }));
  for (const patch of [{ energy: 0 }, { energy: -1 }, { phase: 'victory' }, { phase: 'defeat' }]) {
    const copy = structuredClone(strip(tower));
    const { combat } = fightOf(copy);
    Object.assign(patch.phase ? combat : combat.player, patch);
    assert.throws(() => applyArcEffect(bind(copy, permit), guard));
  }
  const legacy = select(embark(start()));
  const wire = JSON.parse(serializeTraveler(legacy));
  wire.ledgerHead.pendingEntries.at(-1).command.inputs = [['arc-guard']];
  assert.throws(() => deserializeTraveler(JSON.stringify(wire)));
  const input = structuredClone(view(legacy));
  fightOf(input).inputs.push(['arc-guard']);
  assert.throws(() => replayTowerFight(input));
});

test('refit matches one instance, persists after redraw and fires on a final blow', () => {
  const open = refitId => select(embark(bind(start(), { opening: () => ({ energy: 0, block: 0, refitId }) })));
  let s = open('card-4');
  assert.equal(previewTowerPlay(view(s), 'card-5', 'enemy-1').blockGain, 0);
  s = step(s, play('card-4'));
  assert.equal(fightOf(s).tower.refitUsed, true);
  s = until(s, x => fightOf(x).combat.hand.some(c => c.id === 'card-4'), () => ({ type: 'END_TURN' }));
  assert.equal(previewTowerPlay(view(s), 'card-4', 'enemy-1').blockGain, 0);
  assert.deepEqual(replayTowerFight(view(s)), fightOf(s));
  s = open('card-2');
  s = until(s, x => policy(view(x)).cardInstanceId === 'card-2');
  const preview = previewTowerPlay(view(s), 'card-2', 'enemy-1');
  assert.equal(preview.targets[0].lethal, true);
  assert.equal(preview.blockGain, 3);
  const events = [];
  s = step(s, play('card-2'), e => events.push(e));
  assert.equal(scene(s), 'reward');
  assert.equal(events.filter(e => e.source?.id === 'refit').length, 1);
});

test('commission payout also replaces exactly one combat credit', () => {
  const camp = act(embark(start()), 'recall');
  let calls = 0;
  const echo = embark(bind(camp, { payout(s, node, oldGold) {
    assert.equal(s.activeLeg.routeKind, 'commission');
    assert.ok(oldGold >= 18);
    calls++;
    return 15;
  } }), {}, 'f21-3', 'commission');
  const won = until(echo, s => scene(s) === 'reward');
  assert.equal(calls, 1);
  assert.deepEqual(won.ledgerHead.pendingEntries.at(-1).receipts.filter(e => e.kind === 'gold').map(e => e.amount), [15]);
});
