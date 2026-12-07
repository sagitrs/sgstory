import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCustomRun, customMap, customStock, dispatchCustom } from '../../src/engine/custom-run.js';
import { resolveLabCardDef } from '../../src/engine/lab-combat.js';
import { labExtraCards, labOpeningSamples, makeLabDraft, makeLabShop } from '../../src/engine/lab-run-policy.js';
import { eraRemovable, eraUpgrade, eventPlan, validDeck } from '../../src/engine/pack-event-plan.js';
import { createRng } from '../../src/engine/rng.js';
import { BOX, FREQUENCY_JAM } from '../../src/worlds/era-items.js';
import { labCard, labPack, LAB_MECHANIC_IDS } from '../../src/worlds/lab-catalog.js';
import { chassis, heroes, labPolicy, simulateLab, subsets } from '../fixtures/lab-policy.js';

const config = (mechanicIds = LAB_MECHANIC_IDS, openingSamples = true, curseStress = false) => ({ mechanicIds, openingSamples, curseStress });

test('opening samples use normal instances and a stable five-slot opening, not innate', () => {
  assert.deepEqual(labOpeningSamples(['cadence']), ['lc-last-beat', 'lc-step-dial', 'lc-fold-guard']);
  assert.deepEqual(labOpeningSamples(['margins', 'cadence']), ['lc-last-beat', 'lm-edge', 'lc-step-dial']);
  assert.deepEqual(labOpeningSamples(LAB_MECHANIC_IDS), ['lc-last-beat', 'lv-writ', 'lm-edge']);
  for (const curseStress of [false, true]) {
    const state = createCustomRun({ lab: config(LAB_MECHANIC_IDS, true, curseStress) });
    const samples = state.deck.slice(-3);
    assert.deepEqual(samples.map(card => card.id), ['card-11', 'card-12', 'card-13']);
    const opening = dispatchCustom(state, ['node', 1, 0]);
    const { combat } = opening.scene;
    assert.deepEqual(combat.hand.slice(0, 3), [samples[2], samples[0], samples[1]]);
    assert.equal(combat.hand.length, 5);
    assert.equal(combat.hand.at(-1).cardId === 'lc-missed-beat', curseStress);
    assert.ok(samples.every(card => !resolveLabCardDef(opening.scene, card).flags.innate));
    const next = dispatchCustom(opening, ['end']);
    assert.equal(next.scene.combat.turn, 2);
    assert.ok(next.scene.combat.hand.every(instance => !samples.some(sample => sample.id === instance.id)));
    assert.equal(next.fightCount, 1);
  }
});

test('Lab rewards select distinct cards only from the chosen pool, with independent toggle RNG', () => {
  for (const mechanicIds of subsets) {
    const states = [false, true].flatMap(samples => [false, true].map(stress => createCustomRun({ seed: 13,
      packIds: chassis[2], lab: config(mechanicIds, samples, stress) })));
    const pool = new Set(labExtraCards(mechanicIds).map(card => card.id));
    const [first] = states;
    const shop = makeLabShop(first);
    assert.deepEqual(shop.map(entry => entry.slot), ['class-card', 'local-card']);
    assert.equal(new Set(shop.map(entry => entry.id)).size, 2);
    for (const entry of shop) {
      assert.ok(pool.has(entry.id));
      assert.equal(entry.price, { common: 50, uncommon: 75, rare: 140 }[entry.tier]);
    }
    for (const node of [{ r: 1, col: 0, type: 'normal' }, { r: 7, col: 1, type: 'elite' }, { r: 11, col: 0, type: 'endpoint' }]) {
      const draft = makeLabDraft(first, node);
      assert.equal(new Set(draft).size, 3);
      assert.ok(draft.every(id => pool.has(id)));
      if (node.type === 'endpoint' && mechanicIds.length === 1) {
        assert.deepEqual(draft.map(id => labCard(id).rarity), ['rare', 'uncommon', 'uncommon']);
      }
      for (const state of states) {
        assert.deepEqual(customMap(state), customMap(first));
        assert.deepEqual(makeLabDraft(state, node), draft);
        assert.deepEqual(makeLabShop(state), shop);
      }
    }
    let state = first;
    while (state.scene.kind !== 'shop' && state.scene.kind !== 'result') state = dispatchCustom(state, labPolicy(state));
    assert.equal(state.scene.kind, 'shop');
    assert.deepEqual(customStock(state).slice(1, 3), shop);
    const after = dispatchCustom(state, ['buy', 'class-card']);
    assert.equal(after.deck.at(-1).cardId, shop[0].id);
    assert.equal(after.gold, state.gold - shop[0].price);
  }
});

test('injected event catalog recognizes Lab upgrades and removals without changing explicit grants', () => {
  const extraCards = labExtraCards(['margins']);
  const state = createCustomRun({ lab: config(['margins']) });
  const id = state.deck.at(-1).id;
  assert.equal(eraUpgrade(state, id), null);
  assert.equal(eraUpgrade(state, id, extraCards).after.names.en, 'Double Needle+');
  assert.ok(eraRemovable(state, 'ordinary', extraCards).some(card => card.id === id));
  assert.ok(!eraRemovable(state, 'starter-or-curse', extraCards).some(card => card.id === id));
  const labOnly = { ...state, deck: [...state.deck.slice(-3), ...state.deck.slice(-3, -1).map((card, i) => ({ ...card, id: `card-${20 + i}` }))] };
  assert.equal(validDeck(labOnly), false);
  assert.equal(validDeck(labOnly, extraCards), true);
  const context = { extraCards, eventId: 'fixture', rng: () => createRng(0) };
  const plan = (effects, selection, eventId = context.eventId, from = state) => eventPlan(from,
    { ...context, eventId }, { id: 'test', effects }, null, selection);
  const upgraded = plan([{ type: 'upgrade' }, { type: 'remove' }], { upgrade: [id], remove: ['card-1'] });
  assert.ok(upgraded.allowed);
  assert.ok(upgraded.economy.deck.at(-1).upgraded);
  assert.equal(upgraded.economy.deck.some(card => card.id === 'card-1'), false);
  assert.equal(plan([{ type: 'remove' }], { remove: [id] }, 'fixture', labOnly).reasonKey, 'unsafeRemainingDeck');
  const withBox = plan([{ type: 'linked', itemId: BOX }], null, 'two-wanderers');
  assert.equal(withBox.economy.deck.at(-1).cardId, FREQUENCY_JAM.id);
  const decoded = plan([{ type: 'linked', itemId: 'decode' }], null, 'central-lab', { ...state, ...withBox.economy });
  assert.ok(decoded.allowed);
  assert.deepEqual(decoded.economy.deck, state.deck);
  assert.ok(decoded.economy.items.includes('furnace-cipher-log'));
});

const seeds = Number(process.env.LAB_SIM_SEEDS ?? 12);
const observer = { plays: new Set(), stress: new Set() };

test('zero-retry Lab survival sweep, paired by hero, chassis, subset and seed', t => {
  assert.ok(Number.isInteger(seeds) && seeds > 0);
  const cells = [];
  const paired = { samplesWonOnly: 0, controlWonOnly: 0, unstressedWonOnly: 0, stressedWonOnly: 0 };
  for (const heroId of heroes) for (const packIds of chassis) for (const mechanicIds of subsets) {
    const cell = { heroId, packIds, mechanicIds, main: 0, stress: 0, control: 0 };
    for (let seed = 0; seed < seeds; seed++) {
      const won = {};
      for (const [cohort, samples, stress] of [['main', true, false], ['stress', true, true], ['control', false, false]]) {
        const { state } = simulateLab({ seed, heroId, packIds, lab: config(mechanicIds, samples, stress) }, {}, observer);
        assert.ok(['victory-duel', 'defeat'].includes(state.scene.result), JSON.stringify({ cell, seed, cohort, result: state.scene.result }));
        won[cohort] = state.scene.result === 'victory-duel';
        cell[cohort] += Number(won[cohort]);
      }
      paired.samplesWonOnly += Number(won.main && !won.control);
      paired.controlWonOnly += Number(won.control && !won.main);
      paired.unstressedWonOnly += Number(won.main && !won.stress);
      paired.stressedWonOnly += Number(won.stress && !won.main);
    }
    cells.push(cell);
  }
  const totals = Object.fromEntries(['main', 'stress', 'control'].map(cohort => {
    const results = cells.map(cell => cell[cohort]);
    return [cohort, { min: Math.min(...results), max: Math.max(...results), total: results.reduce((a, b) => a + b, 0) }];
  }));
  t.diagnostic(JSON.stringify({ seeds, cells: cells.length, totals, paired, weakCells: cells.filter(cell => cell.main < seeds / 4 || cell.stress < seeds * 0.15) }));
  if (seeds === 200) {
    assert.ok(totals.main.min >= 50, JSON.stringify(cells.filter(cell => cell.main < 50)));
    assert.ok(totals.stress.min >= 30, JSON.stringify(cells.filter(cell => cell.stress < 30)));
  }
});

test('true command witnesses for both faces and stress outcomes', t => {
  const expected = labExtraCards(LAB_MECHANIC_IDS).flatMap(card => [card.id, `${card.id}+`]);
  // Predeclared acquisition/upgrade priorities—not save edits or illegal actions.
  // The witness grid complements the unchanged first-attempt survival policy.
  for (const [i, id] of expected.entries()) {
    if (observer.plays.has(id)) continue;
    const focus = id.replace(/\+$/, '');
    const mechanicIds = LAB_MECHANIC_IDS.filter(key => labPack(key).orderedCards.some(card => card.id === focus));
    for (let seed = 0; seed < 48 && !observer.plays.has(id); seed++) {
      simulateLab({ seed, heroId: heroes[i % 2], packIds: chassis[0], lab: config(mechanicIds) }, { focus }, observer);
    }
  }
  const stress = LAB_MECHANIC_IDS.flatMap(key => ['penalties', 'avoided'].map(trigger => `${labPack(key).stressCard.id}:${trigger}`));
  t.diagnostic(`${observer.plays.size} card faces and ${observer.stress.size} stress outcomes`);
  assert.deepEqual(expected.filter(id => !observer.plays.has(id)), []);
  assert.deepEqual(stress.filter(key => !observer.stress.has(key)), []);
});

test('separate no-spending economy cohort funds matching Deliver routes and wins real elites', t => {
  const economy = { shopMin: Infinity, endpointMin: Infinity, endpointMax: 0, after30GMin: Infinity, reached: 0, delivered: 0, heroes: {} };
  for (const heroId of heroes) {
    const witness = economy.heroes[heroId] = { eliteWins: 0, kiln: 0, marsh: 0 };
    for (const packIds of chassis) for (let seed = 0; seed < seeds; seed++) {
      const result = simulateLab({ seed, heroId, packIds, lab: config() }, { economy: true });
      if (result.shopGold !== null) economy.shopMin = Math.min(economy.shopMin, result.shopGold);
      witness.eliteWins += result.eliteWins;
      if (result.endpointGold === null) continue;
      economy.reached++;
      economy.endpointMin = Math.min(economy.endpointMin, result.endpointGold);
      economy.endpointMax = Math.max(economy.endpointMax, result.endpointGold);
      if (result.freight === 30) economy.after30GMin = Math.min(economy.after30GMin, result.endpointGold);
      assert.equal(result.state.scene.result, 'victory-deliver');
      economy.delivered++;
      witness[result.sourceWorld]++;
    }
    assert.ok(witness.eliteWins > 0 && witness.kiln > 0 && witness.marsh > 0, JSON.stringify(witness));
  }
  t.diagnostic(JSON.stringify(economy));
  assert.ok(economy.shopMin >= 135 && economy.endpointMin >= 159);
  assert.ok(Number.isFinite(economy.after30GMin) && economy.after30GMin >= 159);
  assert.equal(economy.reached, economy.delivered);
});
