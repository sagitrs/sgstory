import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import test from 'node:test';
import { createCustomRun, createSandboxRun, currentCustomNode, customDraft, customMap, customQuotes, customStock,
  dispatchCustom as step, formatLabSummary, previewCustomPlay, resolveCustomOp, summarizeLabRun } from '../../src/engine/custom-run.js';
import { deserializeCustom, isCustomSuccessor, serializeCustom } from '../../src/engine/custom-serialize.js';
import { canAcquire, canEmbark, canOffer, classifyCard } from '../../src/engine/job-policy.js';
import { dealSandbox, sandboxPoolFromPreset } from '../../src/engine/sandbox-deal.js';
import { encounterPrinting, encounterRewardProfile } from '../../src/worlds/encounter-catalog.js';
import { labPack } from '../../src/worlds/lab-catalog.js';
import { TRAVELER_JOBS } from '../../src/worlds/traveler-jobs.js';
import { customModel } from '../../src/ui/custom-view.js';
import { sandboxCombatPreview } from '../../src/ui/sandbox-run-view.js';
import { at, bell, policy, poolFor, start, until, verdict } from '../fixtures/sandbox-policy.js';

const jobs = Object.fromEntries(TRAVELER_JOBS.map(job => [job.id, job]));
const jobIds = ['rogue', 'warrior'];
const config = { schema: 'custom/4', rules: 'sandbox-job-mix/1', jobCatalog: 'traveler-jobs/1', loot: { jobIds, includeLocal: false } };
const mix = (seed, overrides) => start(seed, { ...config, ...overrides });
const to = (state, kind, r, override) => until(state, s => at(s, kind, r), {}, override);
const noDraft = state => at(state, 'reward') && !state.scene.cache.length ? ['draft', null] : policy(state);
const wire = state => JSON.parse(serializeCustom(state));
function cold(state) {
  const bytes = serializeCustom(state);
  const replay = deserializeCustom(bytes, { cache: false });
  assert.deepEqual(replay, state);
  assert.equal(serializeCustom(replay), bytes);
  return replay;
}

const invalid = [
  w => { w.schema = 'custom/5'; }, w => { w.rules = 'sandbox-deal/1'; },
  w => { w.catalog = 'encounter-catalog/2'; }, w => { w.jobCatalog = 'traveler-jobs/2'; },
  w => { w.heroId = 'wizard'; }, w => { w.labCatalog = 'lab-cards/1'; },
  w => { w.packIds = ['f21-3']; }, w => { delete w.loot; }, w => { w.loot = []; }, w => { w.loot = null; },
  w => { w.loot.order = 'anything'; }, w => { delete w.loot.includeLocal; }, w => { w.loot.includeLocal = 1; },
  ...[[], ['warrior', 'warrior'], ['warrior', 'rogue'], ['Wizard'], [1], 'rogue', [null]].map(jobIds =>
    w => { w.loot.jobIds = jobIds; }),
];

test('custom/4 validates the identity before replay or warm-cache reuse', () => {
  const initial = mix(2);
  assert.deepEqual(wire(initial), { ...config, catalog: 'encounter-catalog/1', labCatalog: null,
    runId: 'custom', heroId: 'warrior', seed: 2, pool: poolFor(), lab: null, revision: 0, commands: [] });
  const first = step(initial, ['node', 1, 0]);
  const next = step(first, ['end']);
  assert.strictEqual(deserializeCustom(serializeCustom(first)), first);
  assert.equal(isCustomSuccessor(first, next), true);
  cold(next);
  for (const mutate of invalid) {
    const input = { ...structuredClone(config), catalog: 'encounter-catalog/1', labCatalog: null };
    mutate(input);
    for (const create of [createSandboxRun, createCustomRun]) assert.throws(() => create(input), TypeError);
    const data = wire(first);
    mutate(data);
    for (const cache of [true, false]) assert.throws(() => deserializeCustom(JSON.stringify(data), { cache }), TypeError);
  }
  for (const mutate of [
    w => { w.commands[0] = ['node', 2, 0]; }, w => { w.revision++; }, w => { w.commands = []; },
    w => { w.lab = { ...verdict, mechanicIds: ['verdict', 'cadence'] }; w.labCatalog = 'lab-cards/1'; },
    w => { w.pool.boss = []; }, w => { w.pool.event = ['bogus']; }, w => { w.deck = []; },
  ]) {
    const data = wire(first);
    mutate(data);
    assert.throws(() => deserializeCustom(JSON.stringify(data)), TypeError);
  }
  for (const loot of [{ jobIds, includeLocal: true }, { jobIds: ['rogue'], includeLocal: false }]) {
    const next = step(step(mix(2, { loot }), ['node', 1, 0]), ['end']);
    assert.equal(isCustomSuccessor(first, next), false);
    assert.deepEqual(deserializeCustom(JSON.stringify(wire(next))), cold(next));
  }
  const reordered = wire(first);
  reordered.loot = { includeLocal: false, jobIds };
  assert.strictEqual(deserializeCustom(JSON.stringify(reordered)), first);
  const decorated = structuredClone(config);
  decorated.loot.jobIds.extra = true;
  assert.throws(() => createCustomRun(decorated), /array field/);
});

test('same seed/pool preserves maps, both sealed door rows, boss and freight on v3 and v4', () => {
  const pool = sandboxPoolFromPreset('act2:f24');
  for (let seed = 0; seed < 8; seed++) {
    const heroId = jobIds[seed % 2];
    let ordinary = start(seed, { heroId, pool }), mixed = mix(seed, { heroId, pool });
    const deal = dealSandbox(pool, seed);
    assert.deepEqual(customMap(mixed), customMap(ordinary));
    assert.deepEqual(customMap(mixed), deal.playerVisible);
    assert.deepEqual([mixed.deck, mixed.hp], [ordinary.deck, ordinary.hp]);
    for (const r of [3, 6, 11]) {
      ordinary = to(ordinary, 'map', r, noDraft);
      mixed = to(mixed, 'map', r, noDraft);
      for (const node of customMap(mixed).rows[r - 1]) {
        if (r !== 11) assert.equal(Object.hasOwn(node, 'card'), false);
        const op = ['node', r, node.col];
        assert.deepEqual(currentCustomNode(step(mixed, op)), currentCustomNode(step(ordinary, op)));
        assert.deepEqual(currentCustomNode(step(mixed, op)), deal.internal.rows[r - 1][node.col]);
      }
      assert.deepEqual(customQuotes(mixed), customQuotes(ordinary));
    }
    assert.deepEqual(customStock(to(mix(seed, { heroId, pool }), 'shop', 4)).filter(entry => entry.kind !== 'card'),
      customStock(to(start(seed, { heroId, pool }), 'shop', 4)).filter(entry => entry.kind !== 'card'));
  }
});

test('mixed drafts and both shop slots draw only the allowed union across configurations and seeds', () => {
  for (const selected of [jobIds, ['rogue'], ['warrior']]) for (const includeLocal of [false, true]) for (const lab of [null, verdict]) {
    const pool = poolFor(bell);
    const locals = new Set(Object.values(pool).flat().flatMap(id => encounterRewardProfile(encounterPrinting(id)).cardIds));
    const labIds = new Set(lab ? labPack('verdict').orderedCards.map(card => card.id) : []);
    const allowed = new Set([...selected.flatMap(id => jobs[id].jobCards.map(card => card.id)),
      ...(includeLocal ? locals : []), ...labIds]);
    const draftSeen = new Set(), shopSeen = new Set();
    for (let seed = 0; seed < 12; seed++) {
      const base = mix(seed, { heroId: selected.length === 1 ? jobIds.find(id => id !== selected[0]) : jobIds[seed % 2],
        pool, lab, loot: { jobIds: selected, includeLocal } });
      const first = to(base, 'reward', 1);
      const draft = step(first, ['cache', null]);
      for (const invalid of ['neutralize', 'breaching-blow', 'pain', 'dazed', 'lv-unsigned', 'assist-two-wanderers-daughter']) {
        assert.equal(resolveCustomOp(draft, ['draft', invalid]).allowed, false);
      }
      const shop = to(first, 'shop', 4);
      for (const [ids, count, seen] of [[customDraft(draft), 3, draftSeen],
        [customStock(shop).filter(offer => offer.kind === 'card').map(offer => offer.id), 2, shopSeen]]) {
        assert.equal(new Set(ids).size, count);
        for (const id of ids) {
          assert.ok(allowed.has(id), `forbidden offer ${id}`);
          assert.ok(labIds.has(id) || classifyCard({ id })?.role === 'ordinary', id);
          seen.add(id);
        }
      }
    }
    for (const seen of [draftSeen, shopSeen]) {
      for (const id of selected) assert.ok(jobs[id].jobCards.some(def => seen.has(def.id)));
      if (lab) assert.ok([...labIds].some(id => seen.has(id)));
      if (includeLocal) assert.ok([...locals].some(id => seen.has(id)));
    }
  }
});

for (const [heroId, seed, id, pile, lab] of [
  ['warrior', 2, 'viper-strike', 'discardPile', null], ['warrior', 2, 'blade-dance', 'exhaustPile', null],
  ['rogue', 5, 'riposte', 'discardPile', null], ['rogue', 5, 'opening', 'exhaustPile', verdict],
]) test(`${heroId} legally drafts and plays ${id} to ${pile}, with bilingual preview and cold replay`, () => {
  const draft = step(to(mix(seed, { heroId, lab }), 'reward', 1), ['cache', null]);
  const acquired = step(draft, ['draft', id]);
  const instance = acquired.deck.at(-1);
  const state = to(step(acquired, ['node', 2, 0]), 'fight', 2);
  const fight = until(state, s => s.scene.combat.hand.some(c => c.id === instance.id), {}, () => ['end']);
  const target = fight.scene.combat.enemies[0].id;
  const trace = previewCustomPlay(fight, instance.id, target);
  assert.ok(trace.playable);
  for (const locale of ['en', 'zh']) {
    const vm = customModel(cold(fight), locale);
    const card = vm.cards.find(c => c.id === instance.id);
    assert.ok(card.artPath && card.rules);
    const forecast = sandboxCombatPreview(fight, vm, card, target);
    assert.ok(forecast.lineText);
    assert.doesNotMatch(forecast.lineText, /undefined|NaN/);
  }
  const next = cold(step(fight, ['play', instance.id, target]));
  assert.deepEqual(next.scene.combat[pile].find(c => c.id === instance.id), instance);
  assert.equal(next.scene.combat.enemies[0].hp, trace.targets[0].hpAfter);
  if (lab) assert.match(formatLabSummary(summarizeLabRun(next)), /Jobs in the loot pool: Rogue \/ Warrior/);
  const rest = to(next, 'rest', 8);
  assert.ok(resolveCustomOp(rest, ['rest', instance.id]).allowed);
  assert.ok(cold(step(rest, ['rest', instance.id])).deck.find(c => c.id === instance.id).upgraded);
});

test('all 36 job faces print with real art and localized names; Story never grants the other job', async () => {
  const state = mix(0);
  for (const job of TRAVELER_JOBS) for (const def of job.jobCards) {
    const other = jobIds.find(id => id !== job.id);
    const instance = { id: 'card-101', cardId: def.id, upgraded: false };
    for (const kind of ['draft', 'shop', 'event', 'settlement']) {
      assert.equal(canOffer(other, { kind }, def), false);
      assert.equal(canAcquire(other, { kind }, def), false);
      assert.equal(canOffer(job, { kind }, def), true);
      assert.equal(canAcquire(job, { kind }, def), true);
    }
    assert.equal(canEmbark(other, instance, {}), false);
    assert.equal(canEmbark(job, instance, {}), true);
    const vm = locale => customModel(state, locale).print(instance);
    const en = vm('en'), zh = vm('zh');
    assert.equal(en.name, def.name);
    assert.match(zh.name, /\p{Script=Han}/u);
    for (const face of [en, zh]) {
      assert.ok(face.rules?.length && face.artPath, def.id);
      assert.doesNotMatch(face.rules, /(?:undefined|NaN)/);
      await access(new URL(`../../${face.artPath}`, import.meta.url));
    }
  }
});
