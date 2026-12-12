import test from 'node:test';
import assert from 'node:assert/strict';
import { act, embark, start, step, until } from '../fixtures/traveler-policy.js';
import { policy, verb } from '../fixtures/tower-policy.js';
import { travelerTowerView } from '../../src/engine/traveler-run.js';
import { applyArcEffect, currentTowerNode, resolveTowerVerb, towerMap, towerQuotes, towerStock,
  withArcPorts, withoutArcPorts } from '../../src/engine/tower-run.js';
import { escortAfter, escortBefore, escortPending, escortPorts, escortView } from '../../src/engine/arc-escort.js';
import { ARC_ECONOMY } from '../../src/worlds/arc-economy.js';

const guard = { type: 'ARC', op: 'guard' };
const work = { type: 'ARC', op: 'work', confirmed: true };
const smith = id => ({ type: 'ARC', op: 'smith', id, confirmed: true });
const contract = accept => ({ type: 'ARC', op: 'contract', accept });
const base = actor => ({ actor, meta: { contracts: {}, pending: null, pairs: [], kitId: null } });
const towerOf = s => withArcPorts(travelerTowerView(s.actor), escortPorts(s));
const leg = s => s.actor.activeLeg;
const view = s => escortView(s, towerOf(s));
const current = s => s.meta.contracts[leg(s).routeKey];
const patch = (s, fields) => ({ ...s, actor: { ...s.actor, activeLeg: { ...leg(s), ...fields } } });
const signed = (s, fields = {}) => ({ ...s, meta: { ...s.meta, contracts: { ...s.meta.contracts, [leg(s).routeKey]: {
  acceptedAt: 3, offered: [3], stamps: [], guardFight: null, builtWith: null, chosenUpgrades: [],
  smithUsed: false, workUsed: false, fulfilled: false, ...fields,
} } } });
function at(row) {
  const s = base(start());
  const actor = embark(withArcPorts(s.actor, escortPorts(s)), { principal: 60 });
  return base(withoutArcPorts(until(actor, a => a.activeLeg.scene.r === row,
    a => policy(travelerTowerView(a), { shop: false }))));
}
function context(s, intent) {
  const tower = towerOf(s);
  return { state: s, tower, intent, node: currentTowerNode(tower), routeKey: leg(s)?.routeKey ?? null };
}
const plan = (s, intent) => escortBefore(context(s, intent));
function run(s, intent) {
  const before = context(s, intent);
  const first = escortBefore(before);
  let actor = s.actor, entries = [];
  if (intent.type !== 'ARC') {
    actor = withoutArcPorts(step(withArcPorts(actor, escortPorts(s)), intent));
    entries = actor.ledgerHead.pendingEntries.at(-1).receipts;
  } else if (first.effects.length) {
    const result = applyArcEffect(before.tower, first.effects[0]);
    actor = { ...actor, activeLeg: result.tower.activeLeg, chronicleLedger: result.tower.chronicleLedger,
      openCommission: result.tower.openCommission };
    entries = result.entries;
  }
  const after = escortAfter({ before, actor, entries });
  const meta = { ...s.meta, ...first.patch, ...after.patch, pending: null };
  return { actor, meta, receipts: [...first.receipts, ...after.receipts], entries };
}
function choose(s, accept) {
  const pending = escortPending(s, towerOf(s));
  assert.equal(pending?.kind, 'contract');
  return run({ ...s, meta: { ...s.meta, pending } }, contract(accept));
}
function finishFight(s) {
  while (leg(s)?.scene.kind === 'fight') s = run(s, policy(towerOf(s)));
  return s;
}

test('frozen prices and deterministic payout preserve elite, endpoint and side income', () => {
  assert.ok(Object.isFrozen(ARC_ECONOMY) && Object.values(ARC_ECONOMY).every(Object.isFrozen));
  const s = at(1), tower = towerOf(s);
  const { payout } = escortPorts(s);
  for (const r of [1, 2, 5, 7, 9]) {
    assert.deepEqual(Array.from({ length: 7 }, (_, i) => payout(tower, { type: 'normal', r }, 18 + i)),
      [14, 14, 15, 16, 16, 17, 18]);
  }
  for (const [type, r, amount] of [['elite', 7, 38], ['elite', 2, 50], ['endpoint', 11, 48], ['endpoint', 11, 64]])
    assert.equal(payout(tower, { type, r }, amount), amount);
  const old = until(s.actor, a => a.activeLeg.scene.kind === 'reward');
  const next = finishFight(s);
  assert.deepEqual(leg(next).scene.draft, old.activeLeg.scene.draft);
  assert.equal(leg(next).earnedLeft, payout(tower, currentTowerNode(tower), old.activeLeg.earnedLeft));
});

for (const job of ['warrior', 'rogue']) for (const [depth, id, price] of [
  [21, 'sealed-forge-core', 30], [24, 'tide-flask', 25], [27, 'bell-clapper', 30],
]) test(job + ' F' + depth + ' both doors, early and rescue contracts, missing R5, low HP, zero gold', () => {
  const destination = 'tower:' + depth;
  const s = base(embark({ ...start(0, job), unlockedDepths: [destination] }, {}, destination));
  const event = (s, r, col) => patch(s, { hp: 1, scene: { kind: 'event', r, col } });
  const q = towerQuotes(towerOf(s)).deliver;
  assert.deepEqual([q.itemId, q.gold, q.freight, q.total], [id, 0, price, price]);
  const shop = towerMap(towerOf(s))[3][0];
  assert.equal(escortPorts(s).stock(towerOf(s), shop, [])[1].price, price);
  for (const col of [0, 1]) {
    const a = event(s, 3, col);
    const accepted = choose(a, true);
    assert.equal(accepted.actor, a.actor);
    assert.deepEqual(accepted.receipts, [{ source: 'escort', kind: 'contract',
      data: { routeKey: leg(a).routeKey, row: 3, accept: true } }]);
    assert.equal(escortPending(accepted, towerOf(accepted)), null);
    assert.throws(() => plan(accepted, contract(true)));
    const late = choose(event(choose(a, false), 6, col), true);
    assert.equal(current(late).acceptedAt, 6);
    assert.equal(escortPending(late, towerOf(late)), null);
    const declined = choose(event(accepted, 6, col), false);
    assert.equal(current(declined).acceptedAt, 3);
    assert.deepEqual(current(declined).offered, [3, 6]);
    const won = event(signed(a, { stamps: [5] }), 6, col);
    assert.equal(escortPending(won, towerOf(won)), null);
  }
});

test('directed smith and material compete, rechecking price, target, confirmation and sold slots', () => {
  const shop = patch(at(4), { hp: 1, principalLeft: 25, earnedLeft: 0 });
  const id = leg(shop).deck[0].id;
  const tower = towerOf(shop);
  assert.deepEqual(towerStock(tower).slice(0, 2).map(o => [o.slot, o.price]), [['arc-smith', 25], ['good', 30]]);
  assert.equal(resolveTowerVerb(tower, 'buy', 'arc-smith').allowed, false);
  assert.throws(() => plan(shop, smith('missing')), /invalidUpgrade/);
  assert.throws(() => plan(shop, { ...smith(id), confirmed: false }));
  const [effect] = plan(shop, smith(id)).effects;
  assert.throws(() => applyArcEffect(towerOf(patch(shop, { principalLeft: 24 })), effect), /notEnoughGold/);
  const next = run(shop, smith(id));
  assert.deepEqual(next.receipts, [{ source: 'escort', kind: 'smith', data: { routeKey: leg(shop).routeKey, id, cost: 25 } }]);
  assert.deepEqual(current(next).chosenUpgrades, [id]);
  assert.equal(leg(next).upgradeDeltas[0].instanceId, id);
  assert.equal(leg(next).deck[0].upgraded, true);
  assert.deepEqual([leg(next).scene.kind, leg(next).principalLeft, leg(next).hp], ['shop', 0, 1]);
  assert.equal(towerStock(towerOf(next))[0].sold, true);
  assert.throws(() => run(next, smith('card-2')), /alreadyUsed/);
  assert.throws(() => run(next, verb('buy', 'good')), /notEnoughGold/);
  const bought = run(at(4), verb('buy', 'good'));
  assert.equal(view(bought).material, true);
  assert.equal(view(bought).accepted, false);
  assert.throws(() => run(bought, verb('buy', 'good')), /unavailableStock/);
});

test('R10 work spends the entire rest with no healing, money or upgrades', () => {
  const rest = patch(at(10), { hp: 1, principalLeft: 0, earnedLeft: 0 });
  assert.throws(() => plan(rest, work), /contractRequired/);
  assert.throws(() => plan(signed(at(8)), work));
  assert.throws(() => plan(signed(rest), { ...work, confirmed: false }));
  const next = run(signed(rest), work);
  assert.deepEqual(next.receipts, [{ source: 'escort', kind: 'work',
    data: { routeKey: leg(rest).routeKey, itemId: view(rest).itemId } }]);
  assert.deepEqual(leg(next).deck, leg(rest).deck);
  assert.deepEqual([leg(next).hp, leg(next).earnedLeft, leg(next).scene.kind], [1, 0, 'map']);
  assert.equal(next.actor.chronicleLedger.routes[leg(next).routeKey].rows.at(-1).done, true);
  assert.ok(current(next).workUsed && view(next).material);
  assert.throws(() => run(next, work));
});

test('guard charges once, waits for a matching win, then stamps even after a prior defeat', () => {
  const initial = at(5);
  assert.throws(() => plan(initial, guard), /contractRequired/);
  const s = signed(patch(initial, { newCargo: [] }));
  const combat = leg(s).scene.combat;
  const energy = combat.player.energy;
  const exhausted = patch(s, { scene: { ...leg(s).scene, combat: { ...combat, player: { ...combat.player, energy: 0 } } } });
  assert.throws(() => plan(exhausted, guard), /insufficientEnergy/);
  for (const phase of ['defeat', 'victory']) assert.throws(() => plan(patch(s, {
    scene: { ...leg(s).scene, combat: { ...combat, phase } },
  }), guard));
  const guarded = run(s, guard);
  const { routeKey, legId } = leg(s);
  assert.deepEqual(guarded.receipts, [{ source: 'escort', kind: 'guard', data: { routeKey, row: 5, legId } }]);
  assert.equal(leg(guarded).scene.combat.player.energy, energy - 1);
  assert.equal(leg(guarded).scene.combat.player.block, combat.player.block + 4);
  assert.deepEqual(current(guarded).stamps, []);
  assert.throws(() => run(guarded, guard), /alreadyUsed/);
  const retry = structuredClone(guarded);
  retry.actor.chronicleLedger.routes[routeKey].rows.at(-1).firstTerminal = 'defeat';
  const won = finishFight(retry);
  assert.deepEqual(won.receipts, [{ source: 'escort', kind: 'stamp', data: { routeKey, row: 5, builtWith: null } }]);
  assert.equal(current(won).guardFight, null);
  for (const entries of [[], [{ ...won.entries.find(e => e.kind === 'win'), legId: 'leg-99' }]]) {
    const delta = escortAfter({ before: context(guarded, { type: 'END_TURN' }), actor: won.actor, entries });
    assert.deepEqual(delta.patch.contracts[routeKey].stamps, []);
  }
});

test('second stamp needs a live chosen instance, never kit, training, gifts or same-name substitutes', () => {
  const seven = at(7);
  const deck = leg(seven).deck.slice(0, 10);
  const card = { id: 'card-40', cardId: 'twin-cut', upgraded: false };
  const draft = { kind: 'card', sourceKind: 'draft', card };
  const s = signed(patch(seven, { deck, newCargo: [draft] }), { stamps: [5] });
  const energy = leg(s).scene.combat.player.energy;
  const bare = patch(s, { deck: [...deck, { ...card, id: 'card-41' }] });
  const kit = patch(s, { deck: [...deck, card], newCargo: [] });
  kit.meta = { ...kit.meta, kitId: card.id };
  const gift = patch(s, { deck: [...deck, card], newCargo: [{ ...draft, sourceKind: 'event' }] });
  for (const invalid of [s, bare, kit, gift, patch(s, { deck: [...deck,
    { ...card, temporary: true }, { id: 'train-1', cardId: 'strike', temporary: true }] })]) {
    assert.throws(() => plan(invalid, guard), /buildRequired/);
    assert.equal(leg(invalid).scene.combat.player.energy, energy);
    assert.equal(view(invalid).buildReady, false);
  }
  const upgraded = { ...card, upgraded: true };
  const paired = patch(kit, { deck: [card, ...deck.slice(1)] });
  paired.meta = { ...paired.meta, pairs: [{ id: card.id, slotId: deck[0].id }] };
  const locked = leg(s).lockedLoadout;
  for (const valid of [paired, patch(s, { deck: [...deck, card] }),
    signed(patch(kit, { deck: [...deck, upgraded] }), { chosenUpgrades: [card.id], stamps: [5] }),
    patch(gift, { lockedLoadout: { ...locked, vaultCardIds: [card.id] } }),
    patch(s, { deck: [{ ...deck[0], upgraded: true }, ...deck.slice(1)],
      lockedLoadout: { ...locked, upgradedStarterIds: [deck[0].id] } })]) {
    assert.equal(view(valid).buildReady, true);
    assert.equal(plan(valid, guard).effects[0].kind, 'guard');
  }
  const won = finishFight(run(signed(seven, { stamps: [5] }), guard));
  const first = leg(seven).deck.find(card => leg(seven).newCargo.some(x => x.sourceKind === 'draft' && x.card.id === card.id));
  assert.equal(current(won).builtWith, first.id);
  assert.deepEqual(current(won).stamps, [5, 7]);
  assert.equal(view(patch(won, { deck: [], newCargo: [] })).buildReady, true);
});

test('rest upgrades require matching Tower receipt and intent, then clear on recall', () => {
  const rest = signed(at(8), { stamps: [5] });
  const id = leg(rest).deck.find(card => !card.upgraded).id;
  const next = run(rest, verb('rest', null, id));
  assert.deepEqual(current(next).chosenUpgrades, [id]);
  for (const intent of [verb('rest'), verb('rest', null, 'card-99')]) {
    assert.deepEqual(escortAfter({ before: context(rest, intent), actor: next.actor, entries: next.entries }),
      { patch: {}, effects: [], receipts: [] });
  }
  const camp = run(next, verb('recall'));
  assert.deepEqual(camp.meta.contracts[leg(rest).routeKey].chosenUpgrades, []);
});

test('emergency return and actual defeat cancel only the pending guard, preserving route progress', () => {
  const s = signed(at(7), { stamps: [5] });
  const guarded = run(s, guard);
  const key = leg(s).routeKey;
  const camp = run(guarded, verb('recall'));
  let lost = guarded;
  for (let i = 0; leg(lost) && i < 100; i++) lost = run(lost, { type: 'END_TURN' });
  assert.equal(lost.actor.lastReturn.reason, 'defeat');
  for (const result of [camp, lost]) {
    assert.equal(result.meta.contracts[key].guardFight, null);
    assert.deepEqual(result.meta.contracts[key].stamps, [5]);
    assert.equal(view(result), null);
  }
});

test('R11 freight and fulfillment require independent transactions, stamps and persisted evidence', () => {
  const endpoint = at(11);
  const { routeKey, legId } = leg(endpoint);
  const itemId = view(endpoint).itemId;
  const buy = verb('freight', itemId);
  const deliver = verb('deliver', 'crown-anvil');
  const ready = signed(endpoint, { stamps: [5, 9], builtWith: 'card-11' });
  assert.equal(resolveTowerVerb(towerOf(endpoint), 'duel', 'colossus').allowed, true);
  assert.throws(() => run(ready, deliver), /missingMaterial/);
  assert.throws(() => run(patch(ready, { routeFreight: 'tide-flask' }), deliver), /missingMaterial/);
  assert.throws(() => run(ready, { type: 'RETURN', reason: 'deliver', legId, confirmed: true }), /reason does not match scene/);
  assert.equal(resolveTowerVerb(towerOf(ready), 'freight', itemId).requiresConfirm, true);
  assert.throws(() => run(patch(ready, { earnedLeft: 0, principalLeft: 29 }), buy), /notEnoughGold/);
  const holding = run(ready, buy);
  assert.equal(holding.receipts.length, 0);
  assert.throws(() => run(holding, buy));
  const quote = towerQuotes(towerOf(holding)).deliver;
  assert.deepEqual([quote.gold, quote.freight, quote.total], [0, 0, 0]);
  for (const fields of [{ acceptedAt: null }, { builtWith: null }, { builtWith: 'train-1' }, { builtWith: 'card-999' }, { fulfilled: true },
    ...[[], [5], [5, 5], [3, 7], [5, 6, 9]].map(stamps => ({ stamps }))]) {
    const bad = signed(holding, { ...current(holding), ...fields });
    assert.equal(view(bad).canDeliver, false);
    assert.throws(() => run(bad, deliver));
  }
  assert.equal(view(holding).canDeliver, true);
  const result = run(holding, deliver);
  assert.deepEqual(result.receipts, [{ source: 'escort', kind: 'fulfilled', data: { routeKey, itemId, stamps: [5, 9] } }]);
  assert.equal(result.actor.activeLeg, null);
  assert.equal(result.actor.chronicleLedger.routes[routeKey].routeFreight, null);
  assert.equal(result.meta.contracts[routeKey].fulfilled, true);
  assert.throws(() => run(result, deliver));
});

test('side routes keep pack prices and rewards, commission numbers isolate contracts, transit closes delivery', () => {
  const camp = act(embark(start()), 'recall');
  const echo = base(embark(camp, {}, 'f21-3', 'commission'));
  const marsh = base(embark({ ...camp, unlockedDepths: ['side:marsh'] }, {}, 'side:marsh'));
  for (const [s, price] of [[echo, 30], [marsh, 20]]) {
    const ports = escortPorts(s);
    assert.equal(ports.payout(towerOf(s), { type: 'normal', r: 1 }, 24), 24);
    assert.equal(towerQuotes(towerOf(s)).deliver.total, price);
    const end = signed(patch(s, { scene: { kind: 'endpoint', r: 11, col: 0 }, routeFreight: view(s).itemId }),
      { stamps: [7, 9] });
    assert.equal(view(end).canDeliver, true);
    for (const fields of [{ peaceful: true }, { transit: true }]) {
      const closed = patch(end, fields);
      assert.equal(view(closed), null);
      assert.equal(escortPorts(closed).deliver(towerOf(closed)), 'wrongScene');
    }
    if (s === echo) {
      const other = patch(end, { routeKey: 'echo:2:f21-3', routeFreight: null });
      assert.equal(view(other).accepted, false);
      assert.deepEqual(view(other).stamps, []);
      assert.equal(view(other).material, false);
    }
  }
});

for (const job of ['warrior', 'rogue']) test(job + ' rescues at R6, drafts after R7, guards R9 and works for freight', () => {
  let s = base(embark(start(0, job)));
  for (let count = 0; count < 300 && leg(s); count++) {
    const { kind, r, draft, inputs } = leg(s).scene;
    if (escortPending(s, towerOf(s))) s = choose(s, r === 6);
    else if (kind === 'event' || kind === 'shop') s = run(s, verb('pass'));
    else if (kind === 'reward') s = run(s, verb('draft', null, r === 7 ? draft[0] : null));
    else if (kind === 'fight' && [7, 9].includes(r) && !inputs.length) s = run(s, guard);
    else if (kind === 'rest') s = run(s, r === 10 ? work : verb('rest'));
    else if (kind === 'endpoint') s = run(s, verb('deliver', 'crown-anvil'));
    else s = run(s, policy(towerOf(s)));
  }
  assert.equal(s.actor.lastReturn?.reason, 'deliver');
  const [result] = Object.values(s.meta.contracts);
  assert.deepEqual(result.stamps, [7, 9]);
  assert.ok(result.fulfilled && result.workUsed && result.builtWith);
});

test('confirmed recall abandons the pending offer, while bought goods survive retreat and re-entry', () => {
  const event = at(3);
  const pending = escortPending(event, towerOf(event));
  const declined = run({ ...event, meta: { ...event.meta, pending } }, verb('recall'));
  assert.deepEqual(declined.meta.contracts[leg(event).routeKey].offered, [3]);
  const shop = signed(at(4));
  const bought = run(shop, verb('buy', 'good'));
  const camp = run(bought, verb('recall'));
  const back = run(camp, verb('embark', 'tower:21', { routeKind: 'chronicle', loadout: {} }));
  assert.ok(view(back).accepted && view(back).material);
  assert.equal(towerQuotes(towerOf(back)).deliver.total, 0);
});

test('guard accepts an elite, rejects event attacks, boss fights, unknown actions and extra fields', () => {
  const seven = signed(at(7));
  const elite = towerMap(towerOf(seven))[6].find(node => node.type === 'elite');
  const scene = leg(seven).scene;
  const asFight = node => patch(seven, { scene: { ...scene, r: node.r, col: node.col,
    origin: { ...scene.origin, nodeId: node.id } } });
  assert.equal(plan(asFight(elite), guard).effects.length, 1);
  for (const row of [3, 6, 11]) assert.throws(() => plan(asFight(towerMap(towerOf(seven))[row - 1][0]), guard));
  assert.throws(() => plan(seven, { ...guard, block: 99 }));
  assert.throws(() => plan(seven, { ...guard, op: 'buy-stamp' }));
});
