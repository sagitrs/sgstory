import assert from 'node:assert/strict';
import test from 'node:test';
import { currentCustomEvent, currentCustomNode, customDraft, customMap, customQuotes, customStock,
  dispatchCustom, previewCustomEndTurn, previewCustomPlay, resolveCustomDiscovery, resolveCustomOp } from '../../src/engine/custom-run.js';
import { dealSandbox } from '../../src/engine/sandbox-deal.js';
import { deserializeCustom, serializeCustom } from '../../src/engine/custom-serialize.js';
import { getEnemyIntent } from '../../src/engine/effects.js';
import { eventPlan } from '../../src/engine/pack-event-plan.js';
import { sandboxEventContext } from '../../src/engine/sandbox-events.js';
import { sandboxCardPools, sandboxLabWarning, sandboxSkill } from '../../src/engine/sandbox-policy.js';
import { encounterPrinting } from '../../src/worlds/encounter-catalog.js';
import { labPack } from '../../src/worlds/lab-catalog.js';
import { at, bell, bossPrintings, choose, finish, poolFor, policy, root, start, until, verdict } from '../fixtures/sandbox-policy.js';

const step = (state, op, record) => {
  assert.ok(resolveCustomOp(state, op).allowed, `illegal ${JSON.stringify(op)} at ${state.scene.kind} ${state.scene.r}`);
  return dispatchCustom(state, op, record);
};
const cold = state => {
  const bytes = serializeCustom(state);
  const replay = deserializeCustom(bytes, { cache: false });
  assert.deepEqual(replay, state);
  assert.equal(serializeCustom(replay), bytes);
  return replay;
};
const to = (state, kind, r, options) => until(state, s => at(s, kind, r), options);
const shop = s => to(s, 'shop', 4);
const endpoint = s => to(s, 'endpoint', 11);
const native = new Set(['overheat', 'pain', 'doubt']);
const injections = s => s.scene.combat.enemies.flatMap(e => e.definition.intents.flatMap(intent => intent.effects))
  .filter(effect => effect.type === 'add-card').map(effect => effect.cardId);
const mkEvent = (pack, name) => `tower/${pack}/event/${name}/base`;
const hasCard = (s, id) => s.deck.some(c => c.cardId === id);

for (const [label, lab] of [['off', null], ['Verdict + stress', verdict], ['Verdict without stress', { ...verdict, curseStress: false }]]) {
  test(`real F24 Root Lane → F29 Bell Yoke, Lab ${label}: preview/commit, draft, shop, native curses and cold Duel/Deliver`, () => {
    const initial = start(0, { lab });
    assert.equal(customMap(initial).boss.id, bell);
    assert.equal(customMap(initial).contract.itemId, 'bell-clapper');
    assert.equal(customMap(initial).contract.formation.enemies[0].id, 'bell-arbiter');
    assert.equal(Boolean(sandboxLabWarning(initial.pool, lab)), Boolean(lab));
    assert.equal(customQuotes(initial).duel.hp, 148);
    assert.ok([3, 6].every(r => customMap(initial).rows[r - 1][0].type === 'move'));
    const eligible = new Set(labPack('verdict').orderedCards.map(card => card.id));
    const fight = step(initial, ['node', 1, 0]);
    assert.equal(currentCustomNode(fight).card.id, root);
    assert.ok(fight.scene.tower);
    const { combat } = fight.scene;
    const card = combat.hand.find(c => c.cardId === (lab ? 'lv-writ' : 'strike'));
    const op = ['play', card.id, combat.enemies[0].id];
    const p = previewCustomPlay(fight, card.id, op[2]);
    assert.equal(p.playable, true);
    const afterPlay = step(fight, op);
    assert.equal(afterPlay.scene.combat.enemies[0].hp, p.targets.find(t => t.id === op[2]).hpAfter);
    const end = previewCustomEndTurn(afterPlay);
    const after = step(afterPlay, ['end']);
    assert.equal(after.hp, end.hpAfter);
    assert.equal(after.scene.tower.hpLossCount, end.hpLossCountAfter);
    if (lab) {
      const draft = to(initial, 'reward', 1);
      assert.ok(customDraft(draft).every(id => eligible.has(id)));
    }
    const supply = shop(initial);
    const stock = customStock(supply);
    assert.deepEqual(stock[0], { slot: 'good', kind: 'good', id: 'bell-clapper', price: 30, sold: false });
    if (lab) assert.ok(stock.filter(offer => offer.kind === 'card').every(offer => eligible.has(offer.id)));
    assert.equal(supply.gold >= 135, true);
    const bought = step(supply, ['buy', 'good']);
    assert.equal(bought.gold, supply.gold - 30);
    assert.equal(resolveCustomOp(bought, ['buy', 'good']).allowed, false);
    const last = endpoint(bought);
    assert.equal(last.gold >= 159, true);
    // The endpoint contract always names the duel character first and the
    // delivery object second; the boss title never replaces either slot.
    assert.deepEqual(customMap(last).contract.targets.map(target => [target.id, target.entityKind]),
      [['bell-arbiter', 'character'], ['final-bell-seat', 'object']]);
    const quotes = customQuotes(last);
    assert.deepEqual([quotes.duel.championId, quotes.deliver.facilityId], ['bell-arbiter', 'final-bell-seat']);
    assert.ok(resolveCustomDiscovery(last, 'talk', 'bell-arbiter').allowed);
    assert.ok(resolveCustomDiscovery(last, 'observe', 'final-bell-seat').allowed);
    assert.equal(resolveCustomOp(last, ['attack', 'final-bell-seat']).allowed, false);
    const delivered = step(last, ['deliver']);
    assert.equal(delivered.gold, last.gold - 45);
    assert.ok(!delivered.items.includes('bell-clapper'));
    assert.equal(cold(delivered).scene.result, 'victory-deliver');
    const adv = endpoint(step(supply, ['pass']));
    assert.equal(resolveCustomOp(adv, ['deliver']).reasonKey, 'missingItem');
    let duel = step(adv, ['attack', 'bell-arbiter']);
    assert.equal(injections(duel).some(id => native.has(id)), !lab);
    if (lab) {
      assert.deepEqual(getEnemyIntent(duel.scene.combat.enemies[0]),
        { type: 'wait', name: 'Wait', nameZh: '等待', effects: [] });
      assert.ok(duel.scene.combat.enemies[0].definition.intents.every(intent => !/doubt|pain|疑虑|疼痛/i.test(intent.name + intent.nameZh)));
      assert.ok(duel.scene.combat.enemies[0].definition.intents.some(intent => intent.effects.some(e => e.type === 'attack')));
    }
    const facts = [];
    let stressForecast = false;
    for (let i = 0; i < 3; i++) {
      const forecast = previewCustomEndTurn(duel);
      stressForecast ||= Boolean(forecast.stressInjection || forecast.stressCurses?.length);
      const next = step(duel, ['end'], fact => facts.push(fact));
      assert.equal(next.hp, forecast.hpAfter);
      duel = next;
    }
    const pileIds = s => ['hand', 'drawPile', 'discardPile', 'exhaustPile'].flatMap(p => s.scene.combat[p].map(c => c.cardId));
    assert.equal(pileIds(duel).some(id => native.has(id)), !lab);
    assert.equal(pileIds(duel).includes('lv-unsigned') || facts.some(f => JSON.stringify(f).includes('lv-unsigned')), !!lab?.curseStress);
    assert.equal(stressForecast, !!lab?.curseStress);
    assert.ok(duel.deck.every(c => !native.has(c.cardId) && c.cardId !== 'lv-unsigned'));
    assert.equal(cold(finish(adv, { deliver: false })).scene.result, 'victory-duel');
  });
}

test('late event settlement reuses atomic plans (explicit card, relic sell and authored event fight)', () => {
  const sell = mkEvent('act2:f24', 'orchard-receipts');
  let event = to(start(0, { pool: poolFor(bell, { event: [sell] }) }), 'event', 3);
  const held = event.items[0];
  const sale = choose(event, 'sell-counterweight', { give: held });
  const quote = resolveCustomOp(event, sale);
  assert.equal(quote.params.bargain.forecast[0].gold, 12);
  assert.ok(event.items.includes(held));
  const sold = step(event, sale);
  assert.equal(sold.gold, event.gold + 12);
  assert.ok(!sold.items.includes(held));
  cold(sold);

  const grant = mkEvent('act2:f24', 'silt-promissory');
  event = to(start(0, { pool: poolFor(bell, { event: [grant] }), lab: verdict }), 'event', 3);
  const learned = step(event, choose(event, 'pay-for-cut'));
  assert.equal(learned.gold, event.gold - 28);
  assert.ok(hasCard(learned, 'shoal-cut'));
  const nextFight = to(learned, 'fight', 5);
  assert.ok(nextFight.scene.combat.cards.some(card => card.id === 'shoal-cut'));
  assert.ok(nextFight.scene.combat.cards.every((def, i, defs) => defs.findIndex(d => d.id === def.id) === i));
  cold(nextFight);

  const hoist = mkEvent('act2:f25', 'double-hoist');
  const room = to(start(0, { pool: poolFor(bell, { event: [hoist] }) }), 'event', 3);
  const attack = step(room, ['attack', 'rook-of-the-lift']);
  assert.equal(attack.scene.combat.enemies[0].definition.id, 'rook-of-the-lift');
  const settled = to(attack, 'map', 4);
  assert.equal(customQuotes(settled).aid, 1);
  assert.ok(hasCard(settled, 'root-tether'));
  cold(settled);
});

test('cross-source aid adjusts a single locked contract and is purged at settlement', () => {
  const event = [mkEvent('act2:f24', 'silt-promissory'), mkEvent('act3:f27', 'seam-under-seam')];
  let s = start(1, { pool: poolFor(bell, { event }) });
  for (const row of [3, 6]) {
    s = to(s, 'event', row);
    const option = currentCustomEvent(s).choices.find(choice => choice.effects.some(effect => effect.type === 'aid'));
    const action = choose(s, option.id);
    const { before, after, side } = resolveCustomOp(s, action).params.bargain.forecast.find(effect => effect.type === 'aid');
    const sign = side === 'order' ? 1 : -1;
    assert.equal(after.duel.hp, before.duel.hp - 6 * sign);
    assert.equal(after.deliver.gold, before.deliver.gold + 5 * sign);
    s = step(s, action);
    assert.deepEqual(customQuotes(s), after);
  }
  assert.equal(s.deck.filter(c => sandboxSkill(c.cardId)).length, 2);
  const thirdDeal = dealSandbox(poolFor(bell, { event: ['era/f21-5/event/two-hands'] }), s.seed);
  const third = thirdDeal.internal.rows[2][0];
  const context = sandboxEventContext(s, { ...third, r: 7 }, {
    deal: thirdDeal, cardPools: sandboxCardPools(thirdDeal.pool, s.heroId),
  });
  const extraAid = eventPlan(s, context, { id: 'aid', effects: [{ type: 'aid', side: 'chaos' }] }, null, null);
  assert.deepEqual(extraAid, { allowed: false, reasonKey: 'unavailableAid' });
  const last = endpoint(s);
  assert.equal(customQuotes(last).deliver.facilityId, 'final-bell-seat');
  const end = step(last, ['deliver']);
  assert.ok(end.deck.every(c => !sandboxSkill(c.cardId)));
  cold(end);
});

test('peaceful district cannot be attacked and base repeat draws never change intents', () => {
  const peaceful = 'era/f21-0/event/central-lab';
  const pool = poolFor(bell, { event: [peaceful] });
  const deal = dealSandbox(pool, 0);
  assert.equal(deal.internal.nodes.filter(node => node.type === 'normal').length, 5);
  let s = start(0, { pool });
  const open = to(s, 'fight', 1);
  const room = to(open, 'event', 3);
  assert.equal(currentCustomEvent(room).id, 'central-lab');
  assert.equal(resolveCustomOp(room, ['attack', 'old-researcher']).reasonKey, 'peacefulStop');
  s = to(room, 'fight', 9);
  assert.deepEqual(getEnemyIntent(s.scene.combat.enemies[0]), getEnemyIntent(open.scene.combat.enemies[0]));
  assert.equal(encounterPrinting(root).variant, 'base');
});

test('native Charge/Overload/Blood Pact, Morning Rite and per-hit loss are forecast by the dispatcher', () => {
  const enter = id => step(start(0, { pool: poolFor(bell, { normal: [id] }) }), ['node', 1, 0]);
  const end = state => {
    const p = previewCustomEndTurn(state);
    const next = step(state, ['end']);
    const { scene } = next;
    assert.equal(next.hp, p.hpAfter);
    assert.equal(scene.combat.player.energy, p.nextTurnEnergy);
    assert.equal(scene.tower.hpLossCount, p.hpLossCountAfter);
    return { next, p };
  };

  const energized = end(end(enter(root)).next);
  assert.equal(energized.p.energized, 1);
  assert.equal(energized.p.nextTurnEnergy, 4);

  const debt = end(enter('tower/act2:f25/normal/upward-ferry/base'));
  assert.equal(debt.p.overload, 1);
  assert.equal(debt.p.nextTurnEnergy, 2);

  const { next: blood } = end(enter('tower/act2:f26/normal/deep-steps/base'));
  const strike = blood.scene.combat.hand.find(c => c.cardId === 'strike');
  const target = blood.scene.combat.enemies[0].id;
  const forecast = previewCustomPlay(blood, strike.id, target);
  assert.equal(forecast.hpCostBreakdown.bloodHp, 3);
  assert.equal(forecast.cost, 0);
  const paid = step(blood, ['play', strike.id, target]);
  assert.equal(paid.hp, blood.hp - 3);
  assert.equal(paid.scene.tower.hpLossCount, 1);
  cold(paid);

  const chant = end(enter('tower/act3:f27/normal/seam-walk/base'));
  assert.equal(chant.next.scene.combat.enemies[0].statuses['morning-rite'], 1);
  const swing = end(chant.next);
  assert.equal(swing.next.scene.combat.enemies[0].statuses.strength, 1);
  assert.equal(swing.next.hp, chant.next.hp - 9);

  const two = end(enter('tower/act3:f28/normal/shutter-stair/base'));
  assert.equal(two.p.hpLossCountAfter, 2);
  assert.equal(two.next.hp, two.next.maxHP - 8);
  cold(two.next);
});

test('a legal Tower-only Masterwork draft and rest use forge rank without duplicating definitions', () => {
  const normal = 'tower/kiln:year10/normal/slag-runner-patrol/depth';
  const id = 'thousand-forge-chisel';
  let s = to(start(93, { pool: poolFor(bell, { normal: [normal] }) }), 'reward', 1);
  assert.ok(customDraft(s).includes(id));
  s = step(s, ['cache', s.scene.cache[0]]);
  s = step(s, ['draft', id]);
  const chisel = s.deck.find(card => card.cardId === id);
  s = to(s, 'rest', 8);
  const hone = ['rest', chisel.id];
  const { upgrade } = resolveCustomOp(s, hone).params;
  assert.deepEqual([upgrade.forgeRankBefore, upgrade.forgeRankAfter], [0, 1]);
  s = to(step(s, hone), 'fight', 9);
  const draw = state => state.scene.combat.hand.find(card => card.id === chisel.id);
  s = until(s, state => Boolean(draw(state)), {}, () => ['end']);
  const p = previewCustomPlay(s, chisel.id, s.scene.combat.enemies[0].id);
  assert.ok(p.playable);
  assert.deepEqual([p.masterworkRemaining, p.masterworkRemainingAfter], [1, 0]);
  assert.equal(s.scene.combat.cards.filter(card => card.id === id).length, 1);
  cold(step(s, ['play', chisel.id, s.scene.combat.enemies[0].id]));
});

test('200-seed economy and both endpoint witness paths (set SANDBOX_SIM_SEEDS=200 for full sweep)', t => {
  const n = Number(process.env.SANDBOX_SIM_SEEDS ?? 3);
  assert.ok(Number.isInteger(n) && n >= 1);
  let preShop = Infinity, preEndpoint = Infinity, deliver = 0, duel = 0, minWinHP = Infinity, attempts = 0;
  for (const printing of bossPrintings) {
    let duelWitness = null, deliveryWitness = null;
    for (let seed = 0; seed < n; seed++) {
      const heroId = seed % 2 ? 'rogue' : 'warrior';
      const initial = start(seed, { heroId, pool: poolFor(printing.id) });
      const supply = shop(initial);
      preShop = Math.min(preShop, supply.gold);
      const last = endpoint(supply);
      preEndpoint = Math.min(preEndpoint, last.gold);
      assert.equal(customMap(last).boss.id, printing.id);
      const targets = customMap(last).contract.targets;
      assert.deepEqual(targets.map(target => target.entityKind), ['character', 'object'], printing.id);
      assert.equal(targets[0].id, customQuotes(last).duel.championId, printing.id);
      assert.equal(targets[1].id, customQuotes(last).deliver.facilityId, printing.id);
      assert.ok(resolveCustomOp(last, ['deliver']).allowed, `${printing.id} seed=${seed} insolvent`);
      const delivered = step(last, ['deliver']);
      assert.equal(delivered.scene.result, 'victory-deliver');
      deliver++;
      deliveryWitness ??= delivered;
      const cleared = finish(supply, { deliver: false });
      attempts++;
      if (cleared.scene.result === 'victory-duel') {
        duel++;
        minWinHP = Math.min(minWinHP, cleared.hp);
        duelWitness ??= cleared;
      }
    }
    assert.ok(duelWitness, `missing Duel win: ${printing.id}`);
    assert.equal(cold(duelWitness).scene.result, 'victory-duel');
    assert.equal(cold(deliveryWitness).scene.result, 'victory-deliver');
  }
  assert.equal(deliver, n * bossPrintings.length);
  assert.ok(preShop >= 135, preShop);
  assert.ok(preEndpoint >= 159, preEndpoint);
  t.diagnostic(JSON.stringify({ seeds: n, bossPrintings: bossPrintings.length, preShop, preEndpoint,
    deliveryWins: deliver, deliverSolvency: deliver / attempts, duelWins: duel, duelAttempts: attempts, minWinHP,
    coldDuelWitnesses: bossPrintings.length, coldDeliverWitnesses: bossPrintings.length }));
});
