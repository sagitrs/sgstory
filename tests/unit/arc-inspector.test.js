import assert from 'node:assert/strict';
import { test } from 'node:test';
import { travelerTowerView } from '../../src/engine/traveler-run.js';
import { towerStock } from '../../src/engine/tower-run.js';
import { towerInspectorZone, towerModel } from '../../src/ui/tower-view.js';
import { at, chisel, MASTERWORK, policy, verb } from '../fixtures/tower-policy.js';
import { act, embark, start, until } from '../fixtures/traveler-policy.js';

const model = (state, locale = 'en') => towerModel(travelerTowerView(state), locale);
const zoneOf = (vm, id) => vm.inspectorZones.find(zone => zone.id === id);
const sum = zone => zone.stacks.reduce((total, stack) => total + stack.count, 0);
const instance = (id, cardId, extra = {}) => ({ id, cardId, upgraded: false, ...extra });
const copies = (prefix, cardId, count, extra = {}) =>
  Array.from({ length: count }, (_, index) => instance(`${prefix}-${index + 1}`, cardId, extra));

function staged(state, { deck, drawPile, discardPile, exhaustPile, hand }) {
  const { activeLeg } = state;
  const combat = activeLeg.scene.combat;
  return { ...state, activeLeg: { ...activeLeg, ...(deck && { deck }),
    scene: { ...activeLeg.scene, combat: { ...combat, ...(drawPile && { drawPile }), ...(discardPile && { discardPile }),
      ...(exhaustPile && { exhaustPile }), ...(hand && { hand }) } } } };
}

function checkZone(vm, id, raw) {
  const zone = zoneOf(vm, id);
  assert.ok(zone, `missing ${id}`);
  assert.equal(zone.count, raw.length, `${id} count`);
  assert.equal(sum(zone), raw.length, `${id} stack counts`);
  return zone;
}

function fightState(seed, job) {
  return until(embark(start(seed, job)), state => at(state, 'fight'));
}

// A real v8 fight whose vault Masterwork keeps its printed forge rank: the
// instruction track must be tier 3 before the loaned face is rank-preserving.
function rankFight() {
  let camp = start(29, 'warrior');
  camp = until(embark(camp), state => !state.activeLeg, state => {
    const view = travelerTowerView(state);
    const { deck, scene, principalLeft, earnedLeft } = state.activeLeg;
    if (scene.kind === 'reward' && scene.draft.includes(MASTERWORK)) return verb('draft', null, MASTERWORK);
    const stock = towerStock(view).find(offer => offer.id === MASTERWORK && !offer.unavailable && !offer.sold);
    if (stock && stock.price <= principalLeft + earnedLeft) return verb('buy', stock.slot);
    if (scene.kind === 'rest' && chisel(deck)) return verb('rest', null, chisel(deck).id);
    return policy(view, { deliver: true });
  });
  for (let i = 0; i < 3; i++) camp = act(camp, 'upgrade-track', 'instruction');
  const forged = chisel(camp.base.vaultCards);
  assert.equal(forged.forgeRank, 2);
  return until(embark(camp, { principal: 0, vaultCardIds: [forged.id] }, 'tower:22'), state => at(state, 'fight'));
}

const warrior = fightState(0, 'warrior');
const rogue = fightState(0, 'rogue');
const forged = rankFight();

test('real v8 Warrior and Rogue decks aggregate each zone exactly once', () => {
  for (const [state, deckSize, types] of [[warrior, 10, 3], [rogue, 12, 4]]) {
    const { activeLeg } = state, combat = activeLeg.scene.combat;
    assert.equal(activeLeg.deck.length, deckSize);
    assert.equal(new Set(activeLeg.deck.map(card => card.cardId)).size, types);
    for (const locale of ['en', 'zh']) {
      const vm = model(state, locale);
      const run = checkZone(vm, 'run', activeLeg.deck);
      checkZone(vm, 'drawPile', combat.drawPile);
      checkZone(vm, 'discardPile', combat.discardPile);
      checkZone(vm, 'exhaustPile', combat.exhaustPile);
      assert.deepEqual(vm.piles.map(pile => pile.count), [combat.drawPile.length, combat.discardPile.length,
        combat.exhaustPile.length]);
      assert.equal(run.stacks.find(stack => stack.definitionId === 'strike').count, 5);
      assert.equal(run.stacks.find(stack => stack.definitionId === 'defend').count,
        deckSize === 10 ? 4 : 5);
      assert.ok(run.stacks.every(stack => stack.stackKey.startsWith('["normal-card"')));
    }
  }
});

test('all-duplicate normal cards keep one counted stack and never lose copies', () => {
  const deck = copies('dup', 'strike', 10);
  const draw = copies('draw', 'defend', 7);
  const state = staged(warrior, { deck, drawPile: draw, discardPile: [], exhaustPile: [] });
  const vm = model(state);
  const run = checkZone(vm, 'run', deck);
  assert.equal(run.stacks.length, 1);
  assert.equal(run.stacks[0].count, 10);
  assert.equal(run.stacks[0].definitionId, 'strike');
  const pile = checkZone(vm, 'drawPile', draw);
  assert.equal(pile.stacks.length, 1);
  assert.equal(pile.stacks[0].count, 7);
  assert.equal(vm.piles[0].count, 7);
});

test('mixed normal and Tower cards concatenate two already-merged namespaces', () => {
  const deck = [
    ...copies('n1', 'strike', 4),
    ...copies('n2', 'defend', 3),
    ...copies('t1', 'scale-fold', 2),
    instance('c1', 'hungover', { combatsRemaining: 3 }),
    instance('t2', MASTERWORK, { forgeRank: 0 }),
  ];
  const state = staged(warrior, { deck });
  const vm = model(state);
  const run = checkZone(vm, 'run', deck);
  const namespaced = key => JSON.parse(key)[0];
  assert.deepEqual(new Set(run.stacks.map(stack => namespaced(stack.stackKey))), new Set(['normal-card', 'tower-card']));
  assert.equal(run.stacks.find(stack => stack.definitionId === 'strike').count, 4);
  assert.equal(run.stacks.find(stack => stack.definitionId === 'defend').count, 3);
  assert.equal(run.stacks.find(stack => stack.definitionId === 'scale-fold').count, 2);
  assert.equal(run.stacks.find(stack => stack.definitionId === MASTERWORK).count, 1);
  assert.equal(run.stacks.find(stack => stack.definitionId === 'hungover').count, 1);
  // Normal and Tower faces may share a display name but can never collapse:
  // the namespace is the first stack-key segment, not the printed name.
  const tower = run.stacks.filter(stack => namespaced(stack.stackKey) === 'tower-card');
  assert.ok(tower.every(stack => JSON.parse(stack.stackKey)[1] === stack.definitionId));
});

test('normal and upgraded copies of the same card stay in separate stacks', () => {
  const deck = [...copies('plain', 'strike', 2), instance('up', 'strike', { upgraded: true }),
    instance('uw', 'breaching-blow', { upgraded: true })];
  const vm = model(staged(warrior, { deck }));
  const run = checkZone(vm, 'run', deck);
  const strikes = run.stacks.filter(stack => stack.definitionId === 'strike');
  assert.equal(strikes.length, 2);
  assert.deepEqual(strikes.map(stack => stack.count).sort(), [1, 2]);
  assert.deepEqual(strikes.map(stack => stack.upgraded).sort(), [false, true]);
  assert.equal(run.stacks.find(stack => stack.definitionId === 'breaching-blow').upgraded, true);
});

test('two forge ranks remain distinct stacks and preserve their printed rank', () => {
  const deck = [instance('r0', MASTERWORK, { forgeRank: 0 }), instance('r2a', MASTERWORK, { forgeRank: 2 }),
    instance('r2b', MASTERWORK, { forgeRank: 2 })];
  const vm = model(staged(warrior, { deck }));
  const run = checkZone(vm, 'run', deck);
  const ranks = run.stacks.map(stack => ({ key: JSON.parse(stack.stackKey), count: stack.count, name: stack.name }))
    .sort((a, b) => a.key[3] - b.key[3]);
  assert.deepEqual(ranks.map(rank => rank.key), [['tower-card', MASTERWORK, false, 0], ['tower-card', MASTERWORK, false, 2]]);
  assert.deepEqual(ranks.map(rank => rank.count), [1, 2]);
  assert.match(ranks[0].name, /\+0$/);
  assert.match(ranks[1].name, /\+2$/);
});

test('remaining curse fights remain independent countdown stacks', () => {
  const deck = [instance('h1', 'hungover', { combatsRemaining: 2 }), instance('h2', 'hungover', { combatsRemaining: 2 }),
    instance('h3', 'hungover', { combatsRemaining: 1 })];
  const vm = model(staged(warrior, { deck }));
  const run = checkZone(vm, 'run', deck);
  const curses = run.stacks.filter(stack => stack.definitionId === 'hungover');
  assert.equal(curses.length, 2);
  assert.deepEqual(curses.map(stack => stack.count).sort(), [1, 2]);
  assert.deepEqual(curses.map(stack => stack.stackKey).sort(), [...new Set(curses.map(stack => stack.stackKey))].sort());
  assert.ok(curses.some(stack => /2 fights left/.test(stack.micro)));
  assert.ok(curses.some(stack => /1 fight left/.test(stack.micro)));
});

test('empty deck and empty piles stay at zero without inventing stacks', () => {
  const state = staged(warrior, { deck: [], drawPile: [], discardPile: [], exhaustPile: [] });
  const vm = model(state);
  for (const id of ['run', 'drawPile', 'discardPile', 'exhaustPile']) {
    const zone = checkZone(vm, id, []);
    assert.deepEqual(zone.stacks, []);
  }
  assert.deepEqual(vm.piles.map(pile => pile.count), [0, 0, 0]);
});

test('10-card three-type deck and 5-card two-type draw pile match raw groups', () => {
  const deck = [...copies('a', 'strike', 4), ...copies('b', 'defend', 3), ...copies('c', 'breaching-blow', 3)];
  const draw = [...copies('d', 'strike', 3), instance('e1', 'defend'), instance('e2', 'defend')];
  const discard = [instance('p1', 'breaching-blow')];
  const state = staged(warrior, { deck, drawPile: draw, discardPile: discard, exhaustPile: [] });
  const vm = model(state);
  const run = checkZone(vm, 'run', deck);
  assert.equal(run.stacks.length, 3);
  assert.deepEqual(run.stacks.map(stack => stack.count).sort((a, b) => a - b), [3, 3, 4]);
  const pile = checkZone(vm, 'drawPile', draw);
  assert.equal(pile.stacks.length, 2);
  assert.deepEqual(pile.stacks.map(stack => stack.count).sort((a, b) => a - b), [2, 3]);
  checkZone(vm, 'discardPile', discard);
  assert.equal(vm.piles[0].count, 5);
  assert.equal(vm.piles[1].count, 1);
});

test('Draw pile projection is independent of draw order and leaks no instance data', () => {
  const draw = [...copies('a', 'strike', 4), ...copies('b', 'defend', 3), ...copies('c', 'scale-fold', 2),
    instance('d', MASTERWORK, { forgeRank: 2 })];
  const orders = [draw, [...draw].reverse(), [...draw.slice(3), ...draw.slice(0, 3)]];
  const projections = orders.map(order => {
    const vm = model(staged(warrior, { deck: draw, drawPile: order, discardPile: [], exhaustPile: [] }));
    return { zone: zoneOf(vm, 'drawPile'), pile: vm.piles[0] };
  });
  const serialized = projections.map(projection => JSON.stringify(projection));
  assert.equal(new Set(serialized).size, 1);
  const [projection] = projections;
  assert.equal(projection.zone.count, draw.length);
  assert.equal(sum(projection.zone), draw.length);
  assert.deepEqual(projection.zone.stacks.map(stack => stack.stackKey),
    [...projection.zone.stacks.map(stack => stack.stackKey)].sort());
  assert.ok(projection.zone.stacks.every(stack => !Object.hasOwn(stack, 'id')));
  assert.doesNotMatch(serialized[0], /"instanceId":|(?:card|train)-\d+/);
  assert.doesNotMatch(serialized[0], /"order"/);
});

test('combat transitions move instances between zones without changing totals', () => {
  const camp = model(start(0, 'warrior'));
  assert.deepEqual(camp.inspectorZones.map(zone => zone.id), ['run', 'items']);
  checkZone(camp, 'run', travelerTowerView(start(0, 'warrior')).base.core);
  const { activeLeg } = warrior, combat = activeLeg.scene.combat;
  const played = combat.drawPile[0];
  const after = staged(warrior, { drawPile: combat.drawPile.slice(1), discardPile: [...combat.discardPile, played],
    hand: combat.hand.slice(1) });
  const vm = model(after);
  assert.deepEqual(vm.inspectorZones.map(zone => zone.id), ['run', 'items', 'drawPile', 'discardPile', 'exhaustPile']);
  assert.equal(zoneOf(vm, 'drawPile').count, combat.drawPile.length - 1);
  assert.equal(zoneOf(vm, 'discardPile').count, 1);
  assert.equal(sum(zoneOf(vm, 'drawPile')) + sum(zoneOf(vm, 'discardPile')), combat.drawPile.length);
});

test('helper invokes the ordinary printer once with only ordinary instances', () => {
  const normal = [instance('n1', 'strike'), instance('n2', 'strike'), instance('n3', 'defend')];
  const local = [instance('t1', 'scale-fold'), instance('t2', 'scale-fold')];
  const calls = [];
  const printed = towerInspectorZone('run', [...normal, ...local], {
    name: 'Run',
    print: card => ({ id: card.id, name: card.cardId, category: 'card' }),
    zone: (id, instances) => {
      calls.push(instances);
      return { id, name: 'Run', count: instances.length, stacks: [{ stackKey: 'shared', count: instances.length }] };
    },
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], normal);
  assert.equal(printed.count, 5);
  assert.equal(sum(printed), 5);
  assert.equal(printed.stacks.length, 2);
  assert.equal(printed.stacks[0].stackKey, JSON.stringify(['normal-card', 'shared']));
  assert.doesNotMatch(JSON.stringify(printed.stacks[1]), /"id":|t1|t2/);
});

test('a real forged loan stays rank 2 in the fight projection', () => {
  const vm = model(forged);
  const run = checkZone(vm, 'run', forged.activeLeg.deck);
  const ranks = run.stacks.filter(stack => stack.definitionId === MASTERWORK).map(stack => JSON.parse(stack.stackKey)[3]);
  assert.deepEqual(ranks, [2]);
  assert.ok(run.stacks.every(stack => !Object.hasOwn(stack, 'id')));
});
