import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import * as api from '../../src/engine/arc-run.js';
import { previewTowerEndTurn } from '../../src/engine/tower-combat.js';
import { createArcStore } from '../../src/ui/arc-storage.js';
import { campaignCase } from './arc-campaigns.js';
import { key, project, rootOf, unpack } from './arc-journeys.mjs';

export const core = 'sealed-forge-core';
export const spoils = [1, 2, 3, 4].map(n => 'leg-1:spoil:' + n);
export const leg = state => api.arcTower(state).activeLeg;
export const gold = state => leg(state).principalLeft + leg(state).earnedLeft;
export const route = () => campaignCase('legacy', { job: 'warrior', seed: '0' });

// Same admission protocol as arc-story.build. Only a committed prefix can
// supply the expected revision, including when the journal seals page 0.
async function replay({ init, commands }, n = commands.length, purchase = false) {
  const data = new Map();
  let meta, lock = Promise.resolve();
  const exclusive = operation => lock = lock.then(() => operation(meta, next => { meta = next; }));
  const store = createArcStore({ getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }, api, { exclusive });
  const session = await store.open({ raw: null, generation: null });
  assert.equal((await session.start(init, { replace: false })).status, 'saved');
  async function commit(command) {
    assert.equal(session.state.revision, command.revision);
    assert.equal((await session.commit(command)).status, 'saved');
    assert.equal(session.state.revision, command.revision + 1);
  }
  for (const command of commands.slice(0, n)) {
    if (init.seed === '0' && command.verbId === 'freight') assert.equal(gold(session.state), 50);
    await commit(command);
    if (init.seed === '0' && command.verbId === 'freight') assert.equal(gold(session.state), 20);
  }
  assert.equal(session.state.revision, n);
  if (purchase) {
    const freight = api.arcPublic(session.state).choices.find(c => c.enabled && c.key === 'freight/' + core + '/-');
    await commit(api.quoteArc(session.state, freight.intent).command);
  }
  const root = data.get(key);
  assert.equal(root, session.raw);
  data.delete(key);
  const bytes = { root, parts: [...data].sort() };
  const { view, state } = project(api, bytes);
  assert.equal(view.revision, n + Number(purchase));
  assert.deepEqual(unpack(bytes).map(e => e.command), commands.slice(0, view.revision));
  assert.equal(rootOf(bytes).init.seed, init.seed);
  return { ...bytes, state, view, seed: init.seed, seedType: typeof init.seed };
}

export async function fixtures() {
  const legacy = campaignCase('legacy', { job: 'warrior', seed: 0 });
  const R1 = await replay(legacy, 33), R0 = await replay(campaignCase('recall'));
  const J = await replay(campaignCase('quick'), 0);
  const F0 = await replay(legacy, 50), F1 = await replay(legacy, 50, true);
  const denied = await replay(campaignCase('endpoint-denied'));
  // A real F23 retry reaches the counter with no gold and no material.
  const poor = await replay(campaignCase('letter2'), 218);
  const offer = poor.view.choices.find(c => c.key === 'freight/' + core + '/-');
  assert.deepEqual([poor.view.depth, poor.view.row, gold(poor.state), offer.enabled, offer.reasonKey, offer.args.shortfall],
    ['tower:23', 11, 0, false, 'notEnoughGold', 30]);
  const S0 = await replay(campaignCase('shop')), E3 = await replay(route());
  for (const [f, row, scene, revision] of [[R1, 6, 'map', 33], [R0, 5, 'fight', 24], [J, 1, 'fight', 0],
    [F0, 11, 'endpoint', 50], [F1, 11, 'endpoint', 51], [denied, 11, 'endpoint', 52], [S0, 4, 'shop', 22]]) {
    const v = f.view;
    assert.deepEqual([f.seed, v.job, v.depth, v.row, v.scene, v.revision], [0, 'warrior', 'tower:21', row, scene, revision]);
  }
  for (const { view: v } of [R1, R0]) {
    const safe = v.row === 6;
    assert.deepEqual(v.recall, { legId: 'leg-1', reason: safe ? 'safe-recall' : 'emergency-recall', hp: 77,
      eligibleIds: spoils, autoIds: [], principal: 0, earned: safe ? 10 : 0, lostGold: safe ? 11 : 5, keepCap: +safe,
      next: (safe ? [0, 1] : [0]).map(col => ({ depth: v.depth, row: v.row, col })) });
  }
  const cargo = leg(R1.state);
  assert.equal(cargo.hp, 77);
  assert.deepEqual([...cargo.newCargo, ...cargo.upgradeDeltas].map(c => c.id), spoils);
  assert.deepEqual(cargo.newCargo.map(c => c.relicId ?? c.card.cardId), ['slag-apron', 'grit', 'grit']);
  assert.equal(cargo.upgradeDeltas[0].instanceId, 'card-11');
  assert.ok(cargo.deck.some(c => c.id === 'card-11' && c.cardId === 'twin-cut' && c.upgraded));
  const fight = leg(J.state).scene, { player, hand, enemies } = fight.combat;
  assert.deepEqual([player.hp, player.energy, enemies[0].hp, previewTowerEndTurn(fight).hpAfter], [80, 3, 33, 72]);
  assert.ok(hand.some(c => c.id === 'card-11' && c.cardId === 'twin-cut'));
  for (const f of [F0, F1, denied]) {
    const { contract, choices } = f.view;
    assert.deepEqual(contract, { itemId: core, accepted: f !== denied, stamps: f === denied ? [] : [5, 7],
      required: 2, material: f !== F0, canDeliver: f === F1, buildReady: true });
    assert.equal(choices.find(c => c.key === 'duel/colossus/-' && c.enabled).args.hp, 78);
    assert.equal(choices.find(c => c.key === 'deliver/crown-anvil/-').enabled, f === F1);
    assert.deepEqual(choices.filter(c => c.key.startsWith('freight/')).map(c => [c.enabled, c.cost.gold]),
      f === F0 ? [[true, 30]] : []);
  }
  assert.deepEqual([gold(F0.state), gold(F1.state), gold(S0.state)], [53, 23, 30]);
  assert.deepEqual(S0.view.choices.map(c => [c.key, c.cost.gold]), [['smith/-/-', 25], ['buy/good/-', 30],
    ['buy/class-card/-', 50], ['buy/local-card/-', 50], ['buy/relic-a/-', 125], ['buy/relic-b/-', 200],
    ['pass/-/-', 0], ['observe/shop-counter/-', 0]]);
  assert.deepEqual([E3.seed, E3.view.revision, E3.state.actor.kilnBranch, E3.view.depth, E3.view.pending.kind],
    ['0', 47, 'deliver', 'tower:22', 'legacy']);
  return { R1, R0, J, G: J, F0, 'F+': F0, F1, 'F−': denied, poor, S0, 'S+': S0, E3,
    zero: await replay(campaignCase('quick', { job: 'rogue', seed: '0' })) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [id, { seed, seedType, view }] of Object.entries(await fixtures())) {
    console.log(id, seedType, seed, view.revision, view.depth, view.row, view.scene);
  }
}
