import test from 'node:test';
import assert from 'node:assert/strict';
import { storyPorts, storyBefore, storyAfter, storyPending, storyRelics } from '../../src/engine/arc-story.js';
import { ARC_STORY_COPY as copy } from '../../src/worlds/arc-story-content.js';
import { ERA_RELICS } from '../../src/worlds/era-items.js';
import { ACT2_RELICS } from '../../src/worlds/tower-act2.js';
import { ACT3_RELICS } from '../../src/worlds/tower-act3.js';
import { TOWER_RELICS } from '../../src/worlds/tower-keywords.js';
import { DWARVEN_VEIN_DIG_V2 as dig, DWARVEN_VEIN_DIG as old } from '../../src/engine/dwarven-vein-dig.js';
import { canOffer, canAcquire, storyCardDefinition } from '../../src/engine/job-policy.js';
import { travelerTowerView as view } from '../../src/engine/traveler-run.js';
import { currentTowerNode, currentTowerEvent, towerMap, towerMinigameEntry, withArcPorts as bind,
  previewTowerPlay, replayTowerFight } from '../../src/engine/tower-run.js';
import { act, embark, scene, select, start, step, until } from '../fixtures/traveler-policy.js';
import { loadoutFor, policy, verb } from '../fixtures/tower-policy.js';
import { bellyDoor } from '../fixtures/dwarven-vein-dig.js';
import { chooseMiningAction } from '../fixtures/saboteur-policy.js';

const flags = { helpedBardin: false, refitId: null, refitDone: false };
const empty = { flags, plays: {}, letters: [], spent: [], deployment: null, gains: [], notice: null,
  pairs: [], held: [], pending: null };
const none = { patch: {}, effects: [], receipts: [] };
const ports = storyPorts({ meta: empty });
const context = (actor, meta, intent) => ({ state: { actor, meta }, tower: view(actor), intent,
  node: currentTowerNode(view(actor)), routeKey: actor.activeLeg?.routeKey ?? null });
function run(prior, meta, intent) {
  const before = context(bind(prior, storyPorts({ meta })), meta, intent);
  assert.deepEqual(storyBefore(before), none);
  const actor = step(before.state.actor, intent);
  const entries = actor.ledgerHead.pendingEntries.at(-1).receipts;
  const result = storyAfter({ before, actor, entries });
  assert.equal('pending' in result.patch, false);
  return { actor, entries, before, ...result, meta: { ...meta, ...result.patch } };
}
const choose = (actor, meta, intent) => storyBefore(context(actor, meta, { type: 'ARC', ...intent }));
const cards = (...ids) => ids.map((cardId, i) => ({ cardId, id: 'card-' + (11 + i), upgraded: true }));

for (const job of ['warrior', 'rogue']) test(job + ' first rewards across nine floors retain legal slots and allow skipping', () => {
  const state = embark(bind(start(0, job), ports));
  const ready = until(state, s => scene(s) === 'fight' && step(s, policy(view(s))).activeLeg?.scene.kind === 'reward');
  const reward = run(ready, empty, policy(view(ready)));
  assert.equal(reward.patch.notice, 'synergy-' + job);
  assert.ok(reward.actor.activeLeg.scene.draft.includes(job === 'warrior' ? 'grit' : 'venom-blade'));
  assert.equal(scene(act(reward.actor, 'draft', null, null)), 'map');
  assert.ok(reward.patch.gains.length);
  for (let depth = 21; depth <= 29; depth++) {
    const world = depth < 24 ? 'kiln' : depth < 27 ? 'act2' : 'act3';
    const local = { kiln: 'scale-fold', act2: 'canopy-ebb', act3: 'relay-step' }[world];
    const ids = job === 'warrior' ? ['brace', local, 'cleave'] : ['caltrops', local, 'quick-shiv'];
    const node = { r: 1, world };
    for (const matched of [true, false]) {
      const deck = job === 'warrior' ? cards(matched ? 'blade-flurry' : 'strike') :
        matched ? cards('deadly-flask', 'neutralize') : cards('venom-blade');
      const leg = { ...state.activeLeg, depthId: 'tower:' + depth, deck };
      const tower = { ...view(state), activeLeg: leg };
      const expected = job === 'warrior' ? (depth === 21 || matched ? 'grit' : 'twin-cut') :
        (depth === 21 || matched ? 'venom-blade' : 'leg-sweep');
      const offer = ports.draft(tower, node, ids);
      assert.deepEqual(offer, [expected, local, ids[2]]);
      assert.equal(new Set(offer).size, 3);
      const source = { kind: 'draft', worldId: world };
      const defs = offer.map(storyCardDefinition);
      assert.ok(defs.every(def => canOffer(job, source, def) && canAcquire(job, source, def)));
      assert.ok(defs.filter(def => def.heavy).length <= 1);
      if (world === 'act3') assert.ok(!defs[1].selfHpCost && defs[1].effects.some(e => e.type === 'block'));
      const present = [ids[0], local, expected];
      assert.equal(ports.draft(tower, node, present), present);
      assert.equal(ports.draft(tower, { ...node, r: 2 }, ids), ids);
      assert.equal(ports.draft({ ...tower, activeLeg: { ...leg, routeKind: 'commission' } }, node, ids), ids);
    }
  }
});

test('Bardin trades only the two event faces, and only a paid upgrade counts', () => {
  for (let seed = 0; seed < 12; seed++) {
    const s = embark(start(seed));
    let original, changed;
    const map = towerMap(bind(view(s), { floor(t, f) {
      original = structuredClone(f);
      changed = ports.floor(t, f);
      assert.deepEqual(f, original);
      return changed;
    } }));
    assert.deepEqual(map, towerMap(view(s)));
    const source = original.rows.flat().find(n => n.event?.id === 'patchwork-repairman');
    const target = original.rows[2][0];
    for (const n of original.rows.flat()) {
      const face = n === target ? source : n === source ? target : n;
      assert.deepEqual(changed.rows[n.r - 1][n.col], { ...n, event: face.event, card: face.card });
    }
  }
  const s = until(embark(bind(start(1), ports)), a => a.activeLeg.scene.r === 3);
  assert.equal(currentTowerEvent(view(s)).id, 'patchwork-repairman');
  const help = verb('lend-a-hand', 'bardin', { upgrade: [s.activeLeg.deck[0].id] });
  assert.deepEqual(storyBefore(context(s, empty, help)), none);
  const result = run(s, empty, help);
  assert.equal(s.activeLeg.hp - result.actor.activeLeg.hp, 7);
  assert.equal(result.patch.flags.helpedBardin, true);
  assert.deepEqual(result.receipts, [{ source: 'story', kind: 'help', data: { personId: 'bardin' } }]);
  assert.deepEqual(storyAfter({ ...result, actor: s }), none);
  assert.deepEqual(storyAfter({ ...result, entries: [] }), none);
  assert.deepEqual(run(s, empty, verb('pass')).receipts, []);
  assert.deepEqual(run(s, empty, verb('attack', 'bardin')).receipts, []);
});

for (const deliver of [true, false]) test('Rivets on ' + (deliver ? 'rebel1' : 'year10') + ' attach only to a selected original', () => {
  const camp = until(embark(start(), { principal: 50 }), s => !s.activeLeg, s => policy(view(s), { deliver, shop: false }));
  const held = cards('twin-cut', 'twin-cut');
  const meta = { ...empty, held, pairs: held.map(({ id }, i) => ({ id, slotId: 'card-' + (i + 1) })),
    flags: { ...flags, helpedBardin: true } };
  const plain = run(camp, meta, verb('embark', 'tower:22', { routeKind: 'chronicle', loadout: {} }));
  assert.equal(plain.patch.flags.refitDone, true);
  assert.equal(plain.patch.notice, 'recognition');
  assert.equal(storyPending(plain, view(plain.actor), null), null);
  const actor = embark(bind(camp, { loans(t, params) {
    const { loans } = params;
    return { ...params, loans: { ...loans, deck: [...held, ...loans.deck.slice(2)] } };
  } }), {}, 'tower:22');
  assert.equal(actor.activeLeg.routeId, deliver ? 'kiln:rebel1' : 'kiln:year10');
  assert.equal(storyPending({ meta: { ...meta, flags } }, view(actor), null), null);
  const pending = storyPending({ meta }, view(actor), null);
  assert.deepEqual(pending, { kind: 'refit', ids: ['card-11', 'card-12'] });
  const prompt = { ...meta, pending };
  const refit = id => choose(actor, prompt, { op: 'refit', id });
  assert.throws(() => refit('card-3'));
  assert.equal(storyPending({ meta: { ...prompt, ...refit(null).patch } }, view(actor), null), null);
  const id = held[1].id;
  const result = refit(id);
  assert.deepEqual(result.receipts, [{ source: 'story', kind: 'refit', data: { id } }]);
  const fitted = { ...prompt, ...result.patch };
  assert.throws(() => choose(actor, fitted, { op: 'refit', id }));
  const fight = select(bind(actor, storyPorts({ meta: fitted })));
  assert.equal(fight.activeLeg.scene.origin.opening.refitId, id);
  assert.deepEqual(fight.activeLeg.deck.slice(0, 2), held);
  for (const card of held) {
    const turn = until(fight, s => s.activeLeg.scene.combat.hand.some(c => c.id === card.id), () => ({ type: 'END_TURN' }));
    assert.equal(previewTowerPlay(view(turn), card.id, 'enemy-1').blockGain, card.id === id ? 3 : 0);
  }
  const before = context(actor, fitted, verb('pass'));
  const consumed = { activeLeg: { ...actor.activeLeg, deck: held.slice(0, 1) } };
  assert.equal(storyAfter({ before, actor: consumed, entries: [] }).patch.flags.refitId, null);
  for (const reason of ['duel-win', 'deliver', 'safe-recall']) {
    const entries = [{ kind: 'return', legId: actor.activeLeg.legId, reason }];
    const { patch } = storyAfter({ before, actor: camp, entries });
    assert.equal(({ ...fitted, ...patch }).flags.refitId, reason === 'safe-recall' ? id : null);
  }
});

function mine(deliver, seed, strategy) {
  const { door, otherDoor } = bellyDoor(deliver, seed);
  assert.equal(towerMinigameEntry(view(door)), dig);
  const open = { type: 'VERB', verbId: 'mg-start', entityId: dig };
  assert.throws(() => storyBefore(context(otherDoor, empty, open)));
  let result = run(door, empty, open);
  while (scene(result.actor) === 'minigame') {
    const game = result.actor.activeLeg.scene.view;
    const [verbId, slot, cell, rot] = strategy === 'empty' ? ['mg-discard', game.hand.findIndex(Boolean)] :
      strategy.startsWith('mg-') ? [strategy] : chooseMiningAction(game, strategy);
    result = run(result.actor, empty, { type: 'VERB', verbId, entityId: slot == null ? null : String(slot),
      ...(cell != null && { selection: { cell, ...(rot != null && { rot }) } }) });
  }
  return result;
}

for (const [deliver, seed, strategy, outcome, gold, pick] of [
  [true, 1, 'straight', 'gold-vein', 22, 'block'],
  [false, 0, 'tactical', 'minor-ore', 9, 'energy'],
  [true, 2, 'straight', 'cave-in', 0],
  [true, 0, 'empty', 'cashout', 0],
  [true, 0, 'mg-cashout', 'cashout', 0],
  [false, 0, 'straight', 'deep-cashout', 4],
  [true, 0, 'mg-forfeit', 'forfeit', 0],
]) test('Dig settlement ' + outcome + ' via ' + strategy, () => {
  const result = mine(deliver, seed, strategy);
  const { actor, before, entries } = result;
  const entry = entries.find(e => e.kind === 'minigame');
  assert.equal(entry.outcome, outcome);
  assert.equal(actor.activeLeg.earnedLeft - before.tower.activeLeg.earnedLeft, gold);
  const pending = storyPending(result, view(actor), null);
  if (!pick) return assert.equal(pending, null);
  for (const gameId of [old, 'kiln-cup-duel/1', 'forge-overheat/1']) {
    assert.deepEqual(storyAfter({ before, actor, entries: [{ ...entry, gameId }] }), none);
  }
  assert.deepEqual(storyAfter({ before: { ...before, tower: { activeLeg: null } }, actor, entries }), none);
  const key = actor.activeLeg.routeKey + '/' + entry.sourceNodeId + '/' + dig;
  assert.deepEqual(pending, { kind: 'deploy', key });
  const prompt = { ...result.meta, pending };
  assert.throws(() => choose(actor, prompt, { op: 'deploy', pick: 'gold' }));
  assert.throws(() => choose(actor, prompt, { op: 'deploy', pick, key }));
  const chosen = choose(actor, prompt, { op: 'deploy', pick });
  assert.deepEqual(chosen.receipts, [{ source: 'story', kind: 'deploy', data: { key, pick } }]);
  const meta = structuredClone({ ...prompt, ...chosen.patch });
  assert.deepEqual(meta.spent, [key]);
  assert.throws(() => choose(actor, meta, { op: 'deploy', pick }));
  assert.equal(run(actor, meta, verb('recall')).patch.deployment, null);
  let prior = actor, active = { ...meta, pending: null };
  for (let i = 0; i < 10; i++) {
    const command = policy(view(prior));
    const next = run(prior, active, command);
    if (scene(next.actor) === 'fight') {
      const actual = next.actor.activeLeg.scene;
      const baseline = run(prior, empty, command).actor.activeLeg.scene.combat.player;
      assert.equal(actual.combat.player.block - baseline.block, pick === 'block' ? 6 : 0);
      assert.equal(actual.combat.player.energy - baseline.energy, pick === 'energy' ? 1 : 0);
      assert.deepEqual(next.receipts, [{ source: 'story', kind: 'deployed', data: { key, nodeId: actual.origin.nodeId } }]);
      assert.equal(next.meta.deployment, null);
      assert.deepEqual(replayTowerFight(view(next.actor)), actual);
      assert.deepEqual(storyPorts(next).opening(view(next.actor)), { energy: 0, block: 0, refitId: null });
      return;
    }
    assert.deepEqual(next.meta.deployment, { key, pick });
    prior = next.actor;
    active = next.meta;
  }
  assert.fail('No next combat');
});

for (const [actNo, depthId, personId, duel, deliver] of [
  [1, 'tower:23', 'bardin', 'kiln-order', 'kiln-supply'],
  [2, 'tower:26', 'ilen', 'tide-gate', 'tide-ferry'],
  [3, 'tower:29', 'lim', 'bell-watch', 'bell-answer'],
]) for (const outcome of ['duel-win', 'deliver']) test(depthId + ' letter on ' + outcome, () => {
  const camp = start();
  const active = embark(camp);
  const leg = { ...active.activeLeg, depthId };
  const tower = { ...view(active), activeLeg: leg, kilnBranch: outcome === 'deliver' ? 'duel' : 'deliver',
    milestones: [{ depthId, outcome }], stars: { kiln: 6 } };
  const meta = { ...empty, plays: { 'venom-blade': 99, 'heavy-memory': 10, 'twin-cut': 5, grit: 5, strike: 2 } };
  const before = { tower, state: { meta }, intent: outcome === 'deliver' ? verb('deliver') : verb('draft') };
  const entry = { kind: 'return', reason: outcome, legId: leg.legId };
  const after = { before, actor: camp, entries: [entry] };
  assert.deepEqual(storyAfter({ ...after, actor: active }), none);
  assert.deepEqual(storyAfter({ ...after, entries: [] }), none);
  assert.deepEqual(storyAfter({ ...after, entries: [{ ...entry, reason: 'defeat' }] }), none);
  assert.deepEqual(storyAfter({ ...after, entries: [{ ...entry, legId: 'old' }] }), none);
  const changeId = outcome === 'deliver' ? deliver : duel;
  const letter = { act: actNo, personId, cardId: 'grit', changeId, outcome };
  const result = storyAfter(after);
  assert.deepEqual(result.patch, { letters: [letter], plays: {}, notice: changeId });
  assert.deepEqual(result.receipts, [{ source: 'story', kind: 'letter', data: letter }]);
  const state = { meta: { ...meta, ...result.patch } };
  assert.throws(() => storyAfter({ ...after, before: { ...before, state } }));
  const pending = storyPending(state, view(camp), { from: depthId, reason: outcome });
  assert.deepEqual(pending, { kind: 'letter', act: actNo });
  const prompt = { ...state.meta, pending };
  assert.throws(() => choose(camp, prompt, { op: 'letter', act: actNo + 1 }));
  const closed = choose(camp, prompt, { op: 'letter', act: actNo });
  assert.deepEqual(closed, { ...none, patch: { notice: null } });
  const done = { ...prompt, ...closed.patch };
  assert.equal(storyPending({ meta: done }, view(camp), null), null);
  assert.throws(() => choose(camp, done, { op: 'letter', act: actNo }));
  assert.equal(done.letters[0].changeId, changeId);
  assert.deepEqual(tower.stars, { kiln: 6 });
  assert.equal(copy[changeId].en.match(/\./g).length, 3);
  assert.equal(copy[changeId]['zh-CN'].match(/。/g).length, 3);
  assert.doesNotMatch(copy[changeId].en, /helped|your help/i);
  assert.equal(storyAfter({ ...after, before: { ...before, state: { meta: empty } } }).patch.letters[0].cardId, 'breaching-blow');
});

test('plays use actual permanent instance IDs, including the final play', () => {
  const fight = select(embark(start()));
  const cmd = policy(view(fight));
  const card = fight.activeLeg.deck.find(c => c.id === cmd.cardInstanceId);
  assert.deepEqual(run(fight, empty, cmd).patch.plays, { [card.cardId]: 1 });
  const before = context(fight, empty, cmd);
  const leg = { ...before.tower.activeLeg, depthId: 'tower:29' };
  const close = { kind: 'return', legId: leg.legId, reason: 'deliver' };
  const terminal = storyAfter({ before: { ...before, tower: { activeLeg: leg } }, actor: start(), entries: [close] });
  assert.equal(terminal.patch.letters[0].cardId, card.cardId);
  const training = { ...card, temporary: true, id: 'train-1', cardId: 'strike' };
  assert.deepEqual(storyAfter({ before: { ...before, tower: { activeLeg: { ...leg, deck: [training] } },
    intent: { ...cmd, cardInstanceId: training.id } }, actor: fight, entries: [] }), none);
  assert.throws(() => choose(fight, empty, { op: 'unknown' }));
});

test('terminal and guaranteed loot, gear state, real trigger amounts and missing synergies', () => {
  const actor = embark(start());
  const before = context(actor, empty, verb('draft'));
  const loot = (relicId, guaranteed = false) => ({ kind: 'loot', guaranteed, spoil: { kind: 'relic', relicId } });
  const entries = [loot('thin-anvil-plate'), loot('master-blueprint', true), loot('master-blueprint', true),
    { kind: 'loot', spoil: { kind: 'card' } }, { kind: 'return', legId: actor.activeLeg.legId, reason: 'duel-win' }];
  const { patch } = storyAfter({ before, actor: start(), entries });
  assert.deepEqual(patch.gains, ['thin-anvil-plate', 'master-blueprint']);
  const meta = { ...empty, ...patch };
  const [plate, blueprint] = storyRelics({ actor: start(), meta });
  assert.equal(plate.synergyKey, 'stored-need-temper');
  assert.match(copy[plate.effectKey].en, /3 Block/);
  assert.match(copy[blueprint.effectKey].en, /Draw 2.*1 Energy/);
  assert.deepEqual(storyAfter({ before: context(actor, meta, verb('pass')), actor, entries: [] }).patch.gains, []);
  const defs = [...ERA_RELICS, ...TOWER_RELICS, ...ACT2_RELICS, ...ACT3_RELICS];
  const gains = [...new Set(defs.map(d => d.id))];
  const deck = cards('twin-cut', 'proofing-hammer', 'dew-reservoir', 'snatch-the-tide');
  const noTarget = { ...actor, activeLeg: { ...actor.activeLeg, deck } };
  assert.equal(storyRelics({ actor: noTarget, meta })[0].synergyKey, 'stored-need-target');
  deck.push({ id: 'card-15', cardId: 'strike', upgraded: false });
  const equipped = { ...actor, activeLeg: { ...actor.activeLeg, deck, combatItems: gains } };
  const items = storyRelics({ actor: equipped, meta: { ...meta, gains } });
  const item = id => items.find(i => i.id === id);
  assert.equal(item('thin-anvil-plate').synergyKey, 'active-temper');
  assert.equal(item('twin-chamber-pod').synergyKey, 'active-offset');
  assert.equal(item('archive-hammer').synergyKey, 'active-multi');
  assert.match(copy[item('cork-bracer').triggerKey].en, /enemy attack/);
  assert.match(copy[item('steam-clasp').effectKey].en, /4 Block.*8/);
  assert.match(copy[item('return-spring').triggerKey].en, /Combat start.*turn start/);
  for (const { triggerKey, effectKey, synergyKey } of items) {
    for (const key of [triggerKey, effectKey, synergyKey]) assert.ok(copy[key]?.en && copy[key]['zh-CN']);
  }
  assert.ok(Object.isFrozen(copy) && Object.values(copy).every(Object.isFrozen));
});

for (const deliver of [true, false]) test('mixed Kiln route closes by ' + (deliver ? 'delivery' : 'duel'), () => {
  let actor = start(deliver ? 0 : 1), meta = empty;
  for (let depth = 21; depth <= 23; depth++) {
    const loadout = loadoutFor(view(actor));
    ({ actor, meta } = run(actor, meta, verb('embark', 'tower:' + depth, { routeKind: 'chronicle', loadout })));
    while (actor.activeLeg) {
      const command = policy(view(actor), { deliver: depth === 23 ? deliver : !deliver, shop: false });
      const result = run(actor, meta, command);
      if (scene(result.actor) === 'clear') {
        assert.equal(result.meta.letters.length, 0);
        assert.ok(result.meta.gains.length);
        assert.ok(storyRelics(result).length);
      }
      ({ actor, meta } = result);
    }
  }
  assert.equal(actor.kilnBranch, deliver ? 'duel' : 'deliver');
  assert.equal(actor.stars.kiln, deliver ? 0 : 6);
  assert.equal(meta.letters.length, 1);
  assert.equal(meta.letters[0].changeId, deliver ? 'kiln-supply' : 'kiln-order');
  assert.equal(meta.letters[0].outcome, actor.lastReturn.reason);
  assert.deepEqual(storyPending({ meta }, view(actor), null), { kind: 'letter', act: 1 });
});
