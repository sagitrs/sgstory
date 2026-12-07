import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canAcquire, canEmbark, canOffer, classifyCard, classifyCardInstance } from '../../src/engine/job-policy.js';
import { eventPlan } from '../../src/engine/pack-event-plan.js';
import { createRng } from '../../src/engine/rng.js';
import { currentTowerEvent, quoteReturn, towerMap, towerStock } from '../../src/engine/tower-run.js';
import { resolveTravelerVerb, travelerTowerView } from '../../src/engine/traveler-run.js';
import { ACT2_FLOORS } from '../../src/worlds/tower-act2.js';
import { ACT3_FLOORS } from '../../src/worlds/tower-act3.js';
import { towerLocalCards } from '../../src/worlds/tower-catalog.js';
import { TRAVELER_JOBS, getTravelerJob } from '../../src/worlds/traveler-jobs.js';
import { act, embark, eventLearning, other, scene, select, start, step, swap } from '../fixtures/traveler-policy.js';
import { policy as act2Policy } from '../fixtures/tower-act2-policy.js';
import { policy as act3Policy } from '../fixtures/tower-act3-policy.js';
import { policy, verb } from '../fixtures/tower-policy.js';

const kiln = kind => ({ kind, worldId: 'kiln' });
const def = id => ({ id });
const card = (cardId, extra) => ({ id: 'card-99', cardId, upgraded: false, ...extra });

test('versioned catalog is recursively frozen; Story policy trusts definitions by ID, not metadata', () => {
  assert.deepEqual(TRAVELER_JOBS.map(j => [j.id, j.maxHp, j.starterDeck.length, j.jobCards.length]), [
    ['warrior', 80, 10, 18], ['rogue', 70, 12, 18],
  ]);
  function frozen(value) {
    if (value && typeof value === 'object') {
      assert.ok(Object.isFrozen(value));
      Object.values(value).forEach(frozen);
    }
  }
  frozen(TRAVELER_JOBS);
  for (const job of TRAVELER_JOBS) {
    for (const own of job.jobCards) {
      const forged = { ...own, heroId: other(job.id), type: 'status' };
      assert.equal(classifyCard(forged).category, `job:${job.id}`);
      for (const source of ['draft', 'shop', 'event', 'settlement']) {
        assert.ok(canOffer(job, kiln(source), forged));
        assert.ok(canAcquire(job, kiln(source), forged));
        assert.ok(!canOffer(other(job.id), kiln(source), forged));
        assert.ok(!canAcquire(other(job.id), kiln(source), forged));
      }
      assert.ok(canEmbark(job, card(own.id)));
      assert.ok(!canEmbark(other(job.id), card(own.id, { id: 'train-1', temporary: true }), { training: true }));
    }
  }
  for (const [id, category, role] of [['strike', 'neutral', 'starter'], ['neutralize', 'job:rogue', 'starter'],
    ['scale-fold', 'world:kiln', 'ordinary'], ['frequency-jam', 'neutral', 'linked'],
    ['hungover', 'curse', 'countdown'], ['overheat', 'curse', 'combat-only'], ['dazed', 'status', 'combat-only']]) {
    assert.equal(classifyCard(def(id)).category, category, id);
    assert.equal(classifyCard(def(id)).role, role, id);
  }
  assert.equal(classifyCardInstance(card('strike', { id: 'train-1', temporary: true })).role, 'training');
  assert.ok(canEmbark('warrior', card('strike', { id: 'train-1', temporary: true }), { training: true }));
  assert.ok(!canEmbark('warrior', card('strike', { id: 'train-1', temporary: true }), { core: true }));
  assert.ok(canEmbark('warrior', card('scale-fold'), { worldId: 'act2' })); // world-loot travels; floor aids do not
  assert.ok(!canOffer('warrior', { kind: 'shop', worldId: 'act2' }, def('scale-fold')));
  assert.ok(!canAcquire('warrior', kiln('event'), def('strike')));
  assert.ok(canAcquire('warrior', { kind: 'starter' }, def('strike')));
  assert.ok(canAcquire('rogue', { kind: 'curse' }, def('hungover')));
  assert.ok(!canAcquire('rogue', kiln('shop'), def('frequency-jam')));
  assert.ok(!canAcquire('rogue', { kind: 'curse' }, def('overheat')));
  assert.ok(!canEmbark('rogue', { cardId: 'frequency-jam' }));
  assert.ok(!canEmbark('rogue', card('frequency-jam'), { linkedJamId: 'card-98' }));
  assert.ok(canEmbark('rogue', card('frequency-jam'), { linkedJamId: 'card-99' }));
  assert.ok(!canEmbark('rogue', card('dazed')));
  assert.ok(!canAcquire('rogue', kiln('event'), { id: 'constructor', role: 'ordinary' }));
});

test('all authored floor pools, including Tower keyword cards, retain their own world classification', () => {
  for (const { world, depthId, cardIds } of [...ACT2_FLOORS, ...ACT3_FLOORS]) {
    const defs = towerLocalCards(world, depthId);
    assert.deepEqual(defs.map(def => def.id), cardIds);
    for (const def of defs) {
      assert.equal(classifyCard(def).category, `world:${world}`);
      assert.ok(canOffer('rogue', { kind: 'draft', worldId: world }, def));
      assert.ok(!canOffer('rogue', kiln('draft'), def));
    }
  }
  assert.ok(canAcquire('rogue', { kind: 'aid', worldId: 'act2' }, def('root-tether')));
  assert.ok(!canEmbark('rogue', card('root-tether'), { worldId: 'act3', aidIds: ['card-99'] }));
  assert.ok(canEmbark('rogue', card('root-tether'), { worldId: 'act2', aidIds: ['card-99'] }));
});

test('event candidates are filtered before RNG and independent acquisition checks fail an ordered exchange atomically', () => {
  const job = getTravelerJob('rogue'), warrior = getTravelerJob('warrior');
  const tier = 'common', wrong = warrior.jobCards.find(def => def.rarity === tier).id;
  const initial = { heroId: job.id, hp: 50, maxHP: 70, gold: 40, nextCardId: 100, deck: [], items: [] };
  const context = { sourceWorld: 'kiln', rng: () => createRng(55), policy: {
    classCards: [...warrior.jobCards, ...job.jobCards],
    canOfferCard: id => canOffer(job, kiln('event'), def(id)),
    canAcquireCard: (kind, id) => canAcquire(job, kiln(kind), def(id)),
  } };
  const offer = { id: 'trade', cost: [{ type: 'gold', amount: -30 }], effects: [{ type: 'card-offer', tier, choose: true }] };
  const preview = eventPlan(initial, context, offer, null);
  assert.equal(preview.offers.length, 3);
  assert.deepEqual(preview.offers.map(c => c.id), createRng(55).shuffle(job.jobCards.filter(c => c.rarity === tier)).slice(0, 3).map(c => c.id));
  assert.ok(!eventPlan(initial, context, offer, null, { pick: wrong }).allowed);
  const id = preview.offers[0].id;
  assert.ok(!eventPlan(initial, { ...context, policy: { ...context.policy, canAcquireCard: () => false } }, offer, null, { pick: id }).allowed);
  const accepted = eventPlan(initial, context, offer, null, { pick: id });
  assert.deepEqual(accepted.economy.deck, [card(id, { id: 'card-100' })]);
  assert.equal(accepted.economy.gold, 10);
  const exchange = { ...offer, effects: [{ type: 'card', cardId: wrong }] };
  assert.ok(!eventPlan(initial, context, exchange, null).allowed);
  const chance = { ...offer, effects: [{ type: 'heal-roll', outcomes: [{ heal: 1 }, { heal: 10, cardId: wrong }] }] };
  assert.deepEqual(eventPlan(initial, context, chance, null).forecast[1].outcomes, [{ heal: 1, probability: 1 }]);
  assert.deepEqual(initial, { heroId: job.id, hp: 50, maxHP: 70, gold: 40, nextCardId: 100, deck: [], items: [] });
});

test('authored Story events can actually grant same-world learning in Acts II and III', () => {
  for (const [depth, world, jobId, driver] of [['tower:24', 'act2', 'warrior', act2Policy],
    ['tower:27', 'act3', 'rogue', act3Policy]]) {
    let grant;
    for (let seed = 0; seed < 20 && !grant; seed++) {
      const camp = start(seed, jobId);
      // Unit admission at these floors skips the already-tested Tower unlock chain.
      let s = embark({ ...camp, unlockedDepths: [depth] }, { principal: 99 }, depth);
      for (let i = 0; s.activeLeg && !grant && i < 500; i++) {
        const view = travelerTowerView(s);
        const event = currentTowerEvent(view);
        const choice = event?.choices.find(choice => choice.effects.some(effect => effect.type === 'card') &&
          resolveTravelerVerb(s, choice.id, choice.target ?? null).allowed);
        s = step(s, choice ? verb(choice.id, choice.target ?? null) : driver(view));
        if (choice) grant = s.ledgerHead.pendingEntries.at(-1).receipts.find(e => e.kind === 'loot' && e.spoil?.card)?.spoil.card;
      }
    }
    assert.ok(grant, world);
    assert.ok(canAcquire(jobId, { kind: 'event', worldId: world }, def(grant.cardId)));
    assert.equal(classifyCard(def(grant.cardId)).category, `world:${world}`);
  }
});

test('200 seeds per job audit real Story offers, acquisitions, loans and unfinished shop roundtrips', t => {
  const count = { legs: 0, normal: 0, elite: 0, boss: 0, shop: 0, event: 0, grants: 0, embarked: 0, preserved: 0 };
  function checkEntry(s) {
    const leg = s.activeLeg;
    assert.equal(leg.jobId, s.equippedJobId);
    assert.ok(leg.deck.every(instance => canEmbark(leg.jobId, instance, { core: true,
      linkedJamId: s.base.linkedJamId, training: true })));
    count.legs++;
    count.embarked += leg.deck.length;
  }
  for (const { id: job } of TRAVELER_JOBS) for (let seed = 0; seed < 200; seed++) {
    let s = embark(start(seed, job), { principal: 99 });
    checkEntry(s);
    let opened = false;
    for (let i = 0; s.activeLeg; i++) {
      assert.ok(i < 2000, `${seed}/${job} did not finish`);
      const view = travelerTowerView(s), kind = scene(s), leg = s.activeLeg;
      const source = type => ({ kind: type, worldId: leg.world });
      let command;
      if (kind === 'reward' || kind === 'clear' && leg.scene.draft.length) {
        const { draft, r, col } = leg.scene;
        const node = towerMap(view)[r - 1][col];
        const group = node.type === 'endpoint' ? 'boss' : node.type;
        assert.ok(['normal', 'elite', 'boss'].includes(group));
        count[group] += draft.length;
        assert.ok(draft.every(id => canOffer(job, source('draft'), def(id))));
        const wrong = getTravelerJob(other(job)).jobCards[0].id;
        if (kind === 'clear') {
          assert.throws(() => quoteReturn(view, undefined, { finalDraftCardId: wrong }), /invalidJobGrant/);
          command = { type: 'RETURN', legId: leg.legId, confirmed: true, reason: leg.scene.outcome, finalDraftCardId: draft[0] };
        } else {
          assert.ok(!resolveTravelerVerb(s, 'draft', null, wrong).allowed);
          command = verb('draft', null, draft[0]);
        }
      } else if (kind === 'shop' && !opened) {
        opened = true;
        const stock = towerStock(view).filter(x => x.kind === 'card');
        assert.equal(stock.length, 2);
        assert.ok(stock.every(x => canOffer(job, source('shop'), def(x.id))));
        count.shop += stock.length;
        const paused = act(s, 'recall');
        const changed = swap(paused, other(job));
        const reopened = select(embark(changed, { principal: Math.min(99, changed.base.treasury) }));
        checkEntry(reopened);
        const different = towerStock(travelerTowerView(reopened)).filter(x => x.kind === 'card');
        assert.equal(different[0].id, stock[0].id);
        assert.equal(different[0].price, stock[0].price);
        assert.equal(different[0].sold, false);
        assert.equal(different[0].unavailableReason.en, 'Not available to this job');
        assert.deepEqual(different[1], stock[1]);
        assert.throws(() => act(reopened, 'buy', different[0].slot), /unavailableStock/);
        const restored = swap(act(reopened, 'recall'), job);
        s = select(embark(restored, { principal: Math.min(99, restored.base.treasury) }));
        checkEntry(s);
        assert.deepEqual(towerStock(travelerTowerView(s)).filter(x => x.kind === 'card'), stock);
        count.preserved++;
        continue;
      } else if (kind === 'event') command = eventLearning(s);
      s = step(s, command ?? policy(view, { elite: seed % 2 === 0 }));
      for (const entry of s.ledgerHead.pendingEntries.at(-1).receipts) {
        const id = entry.spoil?.card?.cardId;
        if (!id || entry.kind !== 'loot') continue;
        const kind = entry.sourceKind ?? entry.spoil.sourceKind;
        assert.ok(canAcquire(job, source(kind), def(id)), `${job} acquired ${id} from ${kind}`);
        count.grants++;
        if (kind === 'event') count.event++;
      }
    }
  }
  assert.ok(Object.values(count).every(n => n > 0), JSON.stringify(count));
  t.diagnostic(JSON.stringify({ seeds: 200, jobs: 2, ...count, crossJobOffers: 0, crossJobAcquisitions: 0, crossJobEmbarks: 0 }));
});
