import assert from 'node:assert/strict';
import { test } from 'node:test';
import { travelerTowerView } from '../../src/engine/traveler-run.js';
import { towerStock } from '../../src/engine/tower-run.js';
import { arcPublic, arcTower, createArc, quoteArc, stepArc } from '../../src/engine/arc-run.js';
import { resolveTowerCardDef } from '../../src/engine/tower-combat.js';
import { inspectorMarkup } from '../../src/ui/components/inspector.js';
import { forgeText } from '../../src/ui/tower-copy.js';
import { queryInspector } from '../../src/ui/viewmodel.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';
import { towerInspectorZone, towerMarkup, towerModel } from '../../src/ui/tower-view.js';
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

function campaign(name) {
  const { init, commands } = campaignCase(name);
  return commands.reduce((state, command) => stepArc(state, command).state, createArc(init));
}
const quick = campaign('quick'), shop = campaign('shop');
const storyModel = (state, locale = 'en', tower = arcTower(state), options = {}) =>
  towerModel(tower, locale, { arcView: arcPublic(state), ...options });
const zones = ['run', 'drawPile', 'discardPile', 'items', 'exhaustPile'];
const grid = (vm, query) => inspectorMarkup(queryInspector(vm.inspectorZones.filter(z => z.available !== false),
  query, vm.locale), vm.locale, 'grid', null, vm.story);

test('Story HUD counts relics separately from cargo in and out of combat, with five discoverable zones', () => {
  for (const state of [quick, shop]) for (const locale of ['en', 'zh-CN']) {
    const base = arcTower(state);
    const tower = { ...base, activeLeg: { ...base.activeLeg, combatItems: ['slag-apron'], routeFreight: 'sealed-forge-core' } };
    const vm = storyModel(state, locale, tower);
    assert.deepEqual(vm.inspectorZones.map(z => z.id), zones);
    const items = zoneOf(vm, 'items');
    assert.equal(items.primary, 'relics');
    assert.equal(items.count, 2);
    const result = queryInspector(vm.inspectorZones, { zone: 'items', primary: items.primary }, vm.locale);
    assert.deepEqual(result.chips.map(c => [c.id, c.count]), [['items', 2], ['cargo', 1], ['relics', 1]]);
    assert.equal(result.stacks[0].definitionId, 'slag-apron');
    assert.equal(vm.relicCount, 1);
    const html = towerMarkup(tower, vm, { arcStage: '', page: 0 });
    assert.ok(html.includes(locale === 'en' ? '◈ Relics 1' : '◈ 遗物 1'));
    const markup = grid(vm, { zone: 'run' });
    assert.deepEqual([...markup.matchAll(/data-inspector-action="zone" data-value="([^"]+)"/g)].map(m => m[1]), zones);
    if (state === shop) {
      assert.equal((markup.match(/aria-pressed="false" disabled/g) ?? []).length, 3);
      for (const id of ['drawPile', 'discardPile', 'exhaustPile']) {
        const zone = zoneOf(vm, id);
        assert.equal(zone.available, false);
        assert.equal(zone.disabledReason, locale === 'en' ? 'Combat only' : '仅战斗中');
        assert.equal(zone.count, undefined);
      }
    } else assert.deepEqual(vm.inspectorZones.map(z => z.count), [10, 5, 0, 2, 0]);
  }
});

test('Story C3 cards distinguish payment, variant, attachment, permanent and temporary upgrades', () => {
  const deck = [{}, {}, { cost: 0 }, { cost: null }, { cost: undefined }, { bloodCost: 3 }, { hpCost: 3 },
    { variant: 'foil' }, { attached: 'plate' }, { micro: 'alt' }, { rules: 'alt' }, { keywords: ['alt'] },
    { upgraded: true }, {}].map((extra, i) => instance('copy-' + i, 'strike', extra));
  deck.push(...copies('tower', 'scale-fold', 2), instance('forge-a', MASTERWORK, { forgeRank: 2 }),
    instance('forge-b', MASTERWORK, { forgeRank: 3 }));
  const tower = staged(arcTower(quick), { deck, drawPile: [], discardPile: [], exhaustPile: [] });
  const scene = tower.activeLeg.scene;
  scene.tower = { ...scene.tower, temperUpgrades: ['copy-13'] };
  const vm = storyModel(quick, 'en', tower);
  const { stacks } = checkZone(vm, 'run', deck);
  assert.equal(stacks.length, deck.length - 2);
  assert.equal(stacks.filter(s => s.upgraded).length, 2);
  assert.deepEqual(new Set(stacks.map(s => JSON.parse(s.stackKey)[0])), new Set(['normal-card', 'tower-card']));
  for (const id of ['drawPile', 'discardPile', 'exhaustPile']) assert.deepEqual(checkZone(vm, id, []).stacks, []);
  const html = grid(vm, { zone: 'run' });
  assert.equal(html.match(/data-surface="inspector"/g).length, stacks.length);
  assert.match(html, /data-cost="0"/);
  assert.match(html, /data-unplayable/);
  assert.match(html, /data-hp-cost-kind="bloodCost"/);
  assert.match(html, /data-hp-cost-kind="hpCost"/);
  const absent = stacks.find(stack => stack.cost === undefined);
  assert.doesNotMatch(vm.story.renderFace(absent, { surface: 'inspector' }), /class="cost/);
  assert.deepEqual(zoneOf(storyModel(quick, 'zh', tower), 'run').stacks.map(s => s.stackKey), stacks.map(s => s.stackKey));
});

test('permuting hidden instances leaves the entire public VM, filters, focus order and HTML byte-identical', () => {
  const draw = [...copies('secret', 'strike', 3), instance('secret-4', 'strike', { upgraded: true }),
    instance('secret-5', 'defend'), instance('secret-6', 'strike', { cost: 0 }),
    instance('secret-7', 'scale-fold'), instance('secret-8', MASTERWORK, { forgeRank: 4 })];
  const render = drawPile => {
    const tower = staged(arcTower(quick), { drawPile });
    const vm = storyModel(quick, 'en', tower);
    const zone = checkZone(vm, 'drawPile', drawPile);
    const keys = zone.stacks.map(stack => stack.stackKey);
    assert.deepEqual(keys, [...keys].sort());
    assert.ok(zone.stacks.every(stack => !Object.hasOwn(stack, 'id')));
    const queries = [{}, { sort: 'energy' }, { sort: 'copies', primary: 'attack' }, { upgraded: true }];
    const output = JSON.stringify([vm, towerMarkup(tower, vm, { page: 0 }), ...queries.map(query => {
      const q = { ...query, zone: 'drawPile' };
      return [queryInspector(vm.inspectorZones, q), grid(vm, q)];
    })]);
    assert.doesNotMatch(output, /secret-|topCard|instanceIds/);
    return output;
  };
  const expected = render(draw);
  assert.equal(render([...draw].reverse()), expected);
  assert.equal(render([2, 6, 0, 3, 5, 7, 4, 1].map(i => draw[i])), expected);
});

test('installed original alone carries the rivet across hand, deck, spent state and next fight', () => {
  const pending = campaign('refit');
  const step = (state, intent) => stepArc(state, quoteArc(state, intent).command).state;
  const id = 'card-11';
  const ready = step(pending, { type: 'ARC', op: 'refit', id });
  const tower = arcTower(ready), leg = tower.activeLeg;
  const deck = [...leg.deck, { ...leg.deck.find(c => c.id === id), id: 'uninstalled' }];
  const outside = { ...tower, activeLeg: { ...leg, deck, scene: { kind: 'junction' } } };
  const storyInspector = { key: 'revision', refitId: id };
  const out = options => storyModel(ready, 'en', outside, options);
  const lit = vm => zoneOf(vm, 'run').stacks.filter(s => s.rivet !== 'none').map(s => [s.rivet, s.count]);
  assert.deepEqual(lit(out({ storyInspector })), [['ready', 1]]);
  assert.deepEqual(lit(out({})), []);
  assert.deepEqual(lit(out({ storyInspector, arcView: arcPublic(pending) })), []);
  assert.deepEqual(lit(out({ storyInspector, arcView: { ...arcPublic(ready), legacy: { pairs: [], cards: [] } } })), []);
  const end = state => step(state, { type: 'END_TURN' });
  const hand = end(ready);
  const spent = end(end(step(hand, { type: 'PLAY_CARD', cardInstanceId: id, targetId: 'enemy-1' })));
  for (const [state, expected] of [[hand, 'ready'], [spent, 'spent']]) {
    const vm = storyModel(state);
    assert.deepEqual(lit(vm), [[expected, 1]]);
    assert.equal(vm.cards.find(c => c.id === id).rivet, expected);
    for (const html of [grid(vm, { zone: 'run' }), towerMarkup(arcTower(state), vm, { page: 0 })]) {
      assert.deepEqual([...html.matchAll(/data-rivet="(\w+)"/g)].map(m => m[1]), [expected]);
    }
  }
  assert.deepEqual(lit(storyModel(ready)), [['ready', 1]]);
});

test('Chisel preview advances only rank, ordinary preview advances only upgraded', () => {
  const vm = storyModel(shop);
  for (const card of [instance('ordinary', 'strike'), instance('chisel', MASTERWORK, { forgeRank: 3 })]) {
    const next = vm.previewUpgrade(card);
    // Compatibility with the pre-E3 host's dual-field cardPicker request.
    assert.deepEqual(vm.print({ ...card, upgraded: true, forgeRank: (card.forgeRank ?? 0) + 1 }), next);
    if (card.cardId === MASTERWORK) {
      assert.equal(next.upgraded, false);
      assert.equal(next.forgeRank, 4);
      assert.equal(next.name, 'Thousand-Forge Chisel +4');
      assert.equal(next.rules, 'First 4 plays 17 each, then 11');
    } else {
      assert.equal(next.upgraded, true);
      assert.equal(Object.hasOwn(next, 'forgeRank'), false);
      assert.equal(next.name, 'Strike+');
    }
    assert.equal(card.upgraded, false);
  }
});

test('Chisel numeric copy matches resolved damage at every rank, remaining charge and temporary temper', () => {
  const tower = travelerTowerView(forged);
  const original = chisel(tower.activeLeg.deck);
  const cards = [0, 1, 2, 3, 4, 7].map(forgeRank => ({ ...original, forgeRank, id: 'rank-' + forgeRank }));
  const tempered = { ...cards[2], id: 'tempered' };
  const spent = { ...cards[3], id: 'spent' };
  const deck = [...cards, tempered, spent];
  const fight = staged(tower, { deck, drawPile: deck, hand: [] });
  const scene = fight.activeLeg.scene;
  scene.tower = { ...scene.tower, temperUpgrades: [tempered.id], masterworkChargesUsed: { tempered: 1, spent: 3 } };
  for (const locale of ['en', 'zh']) {
    const vm = storyModel(quick, locale, fight);
    const stacks = checkZone(vm, 'drawPile', deck).stacks;
    assert.equal(stacks.length, deck.length);
    for (const card of cards) {
      const rank = card.forgeRank, hit = [11, 13, 15][rank] ?? 17;
      const def = resolveTowerCardDef(scene, card);
      assert.equal(def.effects[0].amount, hit);
      assert.equal(def.masterworkRemaining, rank);
      const face = vm.print(card);
      assert.equal(face.cost, 2);
      const copy = forgeText({ rank, nextRank: rank + 1, damage: 11, locale });
      assert.equal(face.rules, copy.rules);
      assert.equal(face.micro, copy.micro);
      assert.equal(face.next, copy.next);
      assert.ok(face.rules.includes(String(hit)));
      const stack = stacks.find(s => s.forgeRank === rank && s.masterworkRemaining === rank && s.effectiveRank === rank);
      assert.equal(stack.rules, forgeText({ rank, remaining: rank, damage: 11, locale }).rules);
      assert.doesNotMatch([face.rules, face.next, face.micro, stack.rules, stack.micro].join(' '), /\br\b|min\(|undefined|NaN/);
    }
    const strong = stacks.find(s => s.effectiveRank === 3 && s.masterworkRemaining === 2);
    const exhausted = stacks.find(s => s.effectiveRank === 3 && s.masterworkRemaining === 0);
    assert.equal(resolveTowerCardDef(scene, tempered).effects[0].amount, 17);
    assert.equal(resolveTowerCardDef(scene, spent).effects[0].amount, 11);
    assert.equal(strong.rules, locale === 'zh' ? '本战还剩 2 次 17，之后 11' : '2 plays at 17 left, then 11');
    assert.equal(exhausted.rules, locale === 'zh' ? '仅 11' : '11 only');
    const inHand = staged(fight, { hand: [tempered, spent], drawPile: cards });
    assert.deepEqual(storyModel(quick, locale, inHand).cards.map(c => c.rules), [strong.rules, exhausted.rules]);
  }
});

test('Story combat uses only public route metadata, preserving the original non-Arc host', () => {
  const tower = arcTower(quick);
  const routeStrip = { position: 'F21 R3/11', seals: '0/2 seals', material: 'No core', landmarks: ['Shop', '<Fight>'] };
  const options = { routeStrip, storyInspector: { key: 'test-key' } };
  const vm = storyModel(quick, 'en', tower, options);
  assert.equal(vm.story.key, 'test-key');
  assert.equal(vm.storyBattle.routeStrip, routeStrip);
  const html = towerMarkup(tower, vm, { page: 0 });
  assert.match(html, /F21 R3\/11[\s\S]*data-route-strip>0\/2 seals · No core[\s\S]*Shop → &lt;Fight&gt;/);
  assert.deepEqual(storyModel(quick).routeStrip, {
    position: 'F21 R1/11', seals: 'Unsigned', material: 'No core', landmarks: ['Fight/Elite', 'Event'],
  });
  assert.deepEqual(storyModel(shop).routeStrip.landmarks, ['Fight', 'Event']);
  for (const state of [quick, shop]) {
    const base = arcTower(state);
    const host = { ...base, activeLeg: { ...base.activeLeg, combatItems: ['slag-apron'], routeFreight: 'sealed-forge-core' } };
    const plain = towerModel(host, 'en');
    const ignored = towerModel(host, 'en', options);
    const original = towerMarkup(host, plain, { page: 0 });
    assert.equal(towerMarkup(host, ignored, { page: 0 }), original);
    assert.equal(JSON.stringify(ignored), JSON.stringify(plain));
    assert.match(original, /data-control="items"[^>]*>◈ 2</);
    assert.doesNotMatch(original, /data-story-hud|data-route-strip|◈ Relics/);
  }
});
