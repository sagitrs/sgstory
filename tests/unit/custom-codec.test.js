import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCustomRun, customDraft, customQuotes, dispatchCustom as step, MAX_CUSTOM_COMMANDS,
  previewCustomPlay, resolveCustomDiscovery } from '../../src/engine/custom-run.js';
import { CUSTOM_SNAPSHOT_LIMIT, deserializeCustom, serializeCustom } from '../../src/engine/custom-serialize.js';
import { CUSTOM_SAVE_KEY, customCodec, openCoordinatedCustomSlot, readCustomSlot } from '../../src/ui/custom-storage.js';
import { CLASP, FREQUENCY_JAM, HEAVY_MEMORY } from '../../src/worlds/era-items.js';
import { at, boxRoute, choice, constructFight, crossMix, halfClaspFight, inHand, jamFight, memoryRoute,
  mixedAidFight, mixedRival, resultOf, serve, start, until } from '../fixtures/custom-policy.js';

const wire = state => JSON.parse(serializeCustom(state));
function reject(state, mutate, reason) {
  const data = wire(state);
  mutate(data);
  for (const cache of [true, false]) assert.throws(() => deserializeCustom(JSON.stringify(data), { cache }), reason);
}
function rejectOp(state, op, reason) {
  reject(state, data => { data.commands.push(op); data.revision++; }, reason);
}
function reload(state) {
  const bytes = serializeCustom(state);
  for (const cache of [true, false]) {
    const saved = deserializeCustom(bytes, { cache });
    assert.deepEqual(saved, state);
    assert.equal(serializeCustom(saved), bytes);
  }
  return deserializeCustom(bytes, { cache: false });
}
const shopWithPrism = () => until(start(19, ['f21-1', 'f22-3']), s => at(s, 4, 'shop'));
const labRoom = () => serve(boxRoute(), 6, 'central-lab');

let outcomes;
function finishes() {
  if (outcomes) return outcomes;
  const duel = until(start(0, crossMix), s => at(s, 11, 'reward'), { shop: true, engage: true });
  const deliver = until(start(19, ['f21-1', 'f22-3']), s => at(s, 11, 'endpoint'), { deliver: true });
  const died = until(step(start(0), ['node', 1, 0]), s => resultOf(s), {}, () => ['end']);
  outcomes = [step(duel, ['draft', null]), step(deliver, ['deliver']), died, step(start(0), ['abandon'])];
  assert.deepEqual(outcomes.map(resultOf), ['victory-duel', 'victory-deliver', 'defeat', 'abandoned']);
  return outcomes;
}

test('wire has only identity and op journal; seed, packs and command reachability are validated', () => {
  const fresh = start(10);
  assert.deepEqual(wire(fresh), { schema: 'custom/1', rules: 'custom-deal/1', catalog: 'floor-pack/1', runId: 'custom',
    heroId: 'warrior', seed: 10, packIds: ['f21-0', 'f21-1'], revision: 0, commands: [] });
  const s = boxRoute();
  reject(s, saved => { saved.seed = 0; }, /custom run/);
  reject(s, saved => { saved.packIds = ['f21-3', 'f22-3']; }, /custom run/);
  for (const ids of [['f21-1', 'f21-0'], ['f21-0'], [], ['f21-1', 'f21-1'], ['f23-1'], ['f21-6'], ['f22-0', 'f21-3']]) {
    reject(s, saved => { saved.packIds = ids; }, /pack selection|expected an array/);
  }
  for (const [key, value, reason] of [
    ['revision', s.revision - 1, /revision does not match/], ['revision', s.revision + 1, /revision does not match/],
    ['heroId', 'fighter', /invalid hero/], ['runId', 'a'.repeat(81), /invalid hero/],
    ['seed', Number.MAX_SAFE_INTEGER + 1, /invalid hero/], ['seed', null, /invalid hero/],
    ['schema', 'worlds/5', /unknown schema/], ['rules', 'w5.0', /unknown schema/], ['catalog', 'floor-pack/2', /unknown schema/],
  ]) reject(s, saved => { saved[key] = value; }, reason);
  reject(fresh, saved => { delete saved.revision; }, /required field missing/);
  for (const key of ['gold', 'hp', 'deck', 'door', 'reward', 'items', 'combat', 'roster', 'sidecar', '__proto__']) {
    reject(fresh, saved => { Object.defineProperty(saved, key, { value: 1, enumerable: true }); }, /unknown field/);
  }
  for (const seed of [0, '', '界'.repeat(128), -Number.MAX_SAFE_INTEGER]) reload(start(seed));
  assert.throws(() => serializeCustom({ ...fresh, gold: 999 }), /immutable Custom reducer state/);
});

test('bounds reject excess UTF-8 bytes, journal entries, seed and identifier length', () => {
  assert.throws(() => deserializeCustom(' '.repeat(CUSTOM_SNAPSHOT_LIMIT + 1)), /1 MiB/);
  const multibyte = JSON.stringify({ fake: '界'.repeat(Math.ceil(CUSTOM_SNAPSHOT_LIMIT / 3)) });
  assert.ok(multibyte.length < CUSTOM_SNAPSHOT_LIMIT);
  assert.throws(() => deserializeCustom(multibyte), /1 MiB/);
  const s = start(0);
  reject(s, saved => { saved.commands = Array.from({ length: MAX_CUSTOM_COMMANDS + 1 }, () => ['end']); saved.revision = saved.commands.length; }, /8320 entries/);
  reject(s, saved => { saved.seed = 'a'.repeat(129); }, /invalid hero/);
  rejectOp(s, ['play', 'a'.repeat(129), null], /invalid ID length/);
});

test('replay rejects malformed commands, out-of-pool prizes and unreachable nodes', () => {
  const s = start(0);
  for (const op of [['end', null], ['node', 1], ['play', 'card-1'], ['choice', 'take-box', 'daughter'],
    ['cache'], ['draft', null, null], ['buy', 'good', 1], ['rest'], ['pass', 'now'], ['deliver', 'cut-prism'],
    ['abandon', false], ['talk', 'torg'], ['observe', 'radio'], ['__proto__'], { type: 'node', r: 1, col: 0 }]) {
    rejectOp(s, op, /command or arity|expected an array/);
  }
  rejectOp(s, ['node', 2, 0], /wrongScene/);
  rejectOp(s, ['node', 1, 1], /unreachableNode/);
  rejectOp(step(s, ['node', 1, 0]), ['node', 1, 0], /fightPending/);
  const cache = until(s, s => at(s, 1, 'reward'));
  rejectOp(cache, ['cache', 'last-bearing'], /pendingCache/);
  rejectOp(cache, ['draft', null], /pendingCache/);
  const draft = step(cache, ['cache', null]);
  assert.ok(!customDraft(draft).includes('venom-flask'));
  rejectOp(draft, ['draft', 'venom-flask'], /invalidDraft/);
  rejectOp(draft, ['draft', 'frequency-jam'], /invalidDraft/);
  rejectOp(draft, ['cache', null], /invalidDraft/);
});

test('replay rejects wrong boss good, forged prices/slots, repeat prizes and delivery without custody', () => {
  const shop = shopWithPrism();
  assert.equal(customQuotes(shop).deliver.itemId, 'cut-prism');
  rejectOp(shop, ['buy', 'sealed-forge-core'], /unavailableStock/);
  rejectOp(shop, ['buy', 'fourth-prize'], /unavailableStock/);
  rejectOp(shop, ['buy', 'good', 1], /command or arity/);
  const part = step(shop, ['buy', 'good']);
  rejectOp(part, ['buy', 'good'], /unavailableStock/);
  const other = step(shop, ['buy', 'class-card']);
  rejectOp(other, ['buy', 'class-card'], /unavailableStock/);
  const endpoint = until(shop, s => at(s, 11, 'endpoint'));
  rejectOp(endpoint, ['deliver'], /missingItem/);
  rejectOp(endpoint, ['attack', 'colossus'], /wrongTarget/);
});

test('replay rejects peaceful Attack, wrong rivals, Jam vs constructs, and forged linked removal', () => {
  const lab = labRoom();
  rejectOp(lab, ['attack', 'old-researcher'], /peacefulStop/);
  rejectOp(lab, choice(lab, 'decode', { remove: ['card-1'] }), /unusedSelection/);
  rejectOp(lab, choice(lab, 'decode', { remove: ['card-1', 'card-1'] }), /invalid selection/);
  rejectOp(lab, choice(lab, 'decode', { linkedRemoval: 'card-1' }), /invalid selection/);
  rejectOp(lab, ['choice', 'decode', null, null], /wrongTarget/);
  const rival = mixedRival();
  rejectOp(rival, ['attack', 'reedkeeper'], /wrongTarget/);
  const attacked = step(rival, ['attack', 'court-pilot']);
  rejectOp(attacked, ['play', 'assist-two-timetables-court-pilot', null], /not in hand/);
  const construct = constructFight();
  assert.equal(construct.scene.combat.enemies[0].definition.id, 'alchemist-construct');
  rejectOp(construct, ['play', inHand(construct, FREQUENCY_JAM.id).id, construct.scene.combat.enemies[0].id], /No unstunned Furnace-kin target/);
});

test('live reload preserves mixed aid, slot-zero assist, pending choices, stun, Clasp, curse and shop', () => {
  const mixed = reload(mixedAidFight());
  const reed = inHand(mixed, 'marsh-reed-stance');
  const played = reload(step(mixed, ['play', reed.id, null]));
  assert.ok(played.scene.combat.exhaustPile.some(card => card.id === reed.id));

  const assisted = reload(step(mixedRival(), ['attack', 'court-pilot']));
  assert.equal(assisted.scene.combat.hand[0].id, 'assist-two-timetables-ferryman');
  reload(step(assisted, ['play', assisted.scene.combat.hand[0].id, null]));

  const cache = reload(until(start(0), s => at(s, 1, 'reward')));
  assert.equal(cache.scene.cache.length, 2);
  const draft = reload(step(cache, ['cache', cache.scene.cache[1]]));
  assert.equal(draft.scene.cache.length, 0);
  assert.equal(draft.scene.draft.length, 3);
  reload(step(draft, ['draft', draft.scene.draft[0]]));

  const j = jamFight();
  const target = j.scene.combat.enemies[0].id;
  const jammed = reload(step(j, ['play', inHand(j, FREQUENCY_JAM.id).id, target]));
  assert.equal(jammed.scene.sidecar.stunTarget, target);
  assert.equal(reload(step(jammed, ['end'])).scene.sidecar.stunTarget, null);

  const clasp = reload(halfClaspFight());
  const enemy = clasp.scene.combat.enemies[0].id;
  const attack = clasp.scene.combat.hand.find(card => previewCustomPlay(clasp, card.id, enemy).claspBlock === 8);
  assert.ok(clasp.items.includes(CLASP) && attack);
  assert.equal(reload(step(clasp, ['play', attack.id, enemy])).scene.sidecar.firstAttackUsed, true);

  const junk = reload(serve(memoryRoute(), 6, 'junk-shop'));
  const honored = reload(step(junk, choice(junk, 'return-ring')));
  const memory = honored.deck.find(card => card.cardId === HEAVY_MEMORY.id);
  assert.equal(memory.combatsRemaining, 1);
  assert.equal(memory.lastCountedNode, 'custom:5:0');

  const shop = reload(step(shopWithPrism(), ['buy', 'good']));
  assert.ok(shop.scene.stock[0].sold && shop.scene.stock.slice(1).every(entry => !entry.sold));
  reload(step(shop, ['buy', 'class-card']));
});

test('terminal outcomes reload with no transitions left; Duel spoils settle before its required draft', () => {
  for (const state of finishes()) {
    reload(state);
    assert.deepEqual(customDraft(state), []);
    rejectOp(state, ['abandon'], /runEnded/);
    rejectOp(state, ['node', 1, 0], /runEnded/);
  }
  const duel = wire(finishes()[0]);
  duel.commands.pop();
  duel.revision--;
  const reward = reload(deserializeCustom(JSON.stringify(duel)));
  assert.ok(at(reward, 11, 'reward'));
  assert.equal(reward.scene.draft.length, 3);
  assert.deepEqual(reward.items, finishes()[0].items);
  assert.equal(reward.gold, finishes()[0].gold);
  assert.equal(resultOf(step(reward, ['draft', reward.scene.draft[0]])), 'victory-duel');
});

test('cached append matches fresh replay bytes and state; divergent or corrupt branches are not trusted', () => {
  const shop = shopWithPrism();
  const good = step(shop, ['buy', 'good']);
  const card = step(shop, ['buy', 'class-card']);
  const goodBytes = serializeCustom(good);
  const cardBytes = serializeCustom(card);
  for (const [parent, suffix] of [[good, ['pass']], [card, ['pass']]]) {
    const prefix = parent === good ? goodBytes : cardBytes;
    const liveAppend = step(parent, suffix);
    const { commands, ...metadata } = JSON.parse(prefix);
    assert.strictEqual(deserializeCustom(serializeCustom(parent)), parent);
    const data = JSON.stringify({ ...metadata, revision: metadata.revision + 1, commands: [...commands, suffix] });
    const cached = deserializeCustom(data);
    assert.strictEqual(cached.deck, parent.deck, 'an append shares the validated prefix state');
    const cold = deserializeCustom(data, { cache: false });
    assert.deepEqual(cached, cold);
    assert.notStrictEqual(cold.deck, parent.deck);
    assert.equal(serializeCustom(cached), serializeCustom(liveAppend));
  }
  reject(shop, raw => { raw.commands[0] = ['node', 1, 1]; }, /unreachableNode/);
  assert.deepEqual(deserializeCustom(goodBytes), good);
});

const envelope = (state, revision = '1-2-3-4') => JSON.stringify({ revision, snapshot: serializeCustom(state) });
function coordinated(initial = null) {
  let raw = initial, meta, writes = 0, admissions = 0, puts = 0, abort = false, before, queue = Promise.resolve();
  const baselines = new Map([['sgstory.run.v1', 'classic'], ['sgstory.kiln.v1', 'kiln'], ['sgstory.worlds.v1', 'story'], ['sgstory.locale.v1', 'en']]);
  const storage = {
    getItem(key) { assert.equal(key, CUSTOM_SAVE_KEY); return raw; },
    setItem(key, data) { assert.equal(key, CUSTOM_SAVE_KEY); raw = data; writes++; },
  };
  const exclusive = task => {
    admissions++;
    const turn = queue.then(() => {
      if (before) { raw = before; before = undefined; }
      let next = meta;
      const result = task(meta, update => { puts++; next = update; });
      if (abort) { abort = false; throw new Error('abort after local write'); }
      meta = next;
      return result;
    });
    queue = turn.catch(() => {});
    return turn;
  };
  return { read: () => readCustomSlot(storage), open: pinned => openCoordinatedCustomSlot(storage, exclusive, pinned),
    get raw() { return raw; }, get calls() { return { writes, admissions, puts }; }, baselines,
    external(bytes) { raw = bytes; }, duringAdmission(bytes) { before = bytes; }, abortTurn() { abort = true; } };
}

test('isolated slot: load/discovery do not coordinate or write, corrupt bytes persist until explicit replacement', async () => {
  assert.equal(CUSTOM_SAVE_KEY, 'sgstory.custom.v1');
  const room = labRoom();
  const h = coordinated(envelope(room));
  const pinned = h.read();
  assert.equal(resolveCustomDiscovery(pinned.run.state, 'talk', 'old-researcher').command, null);
  assert.deepEqual(h.calls, { writes: 0, admissions: 0, puts: 0 });
  const slot = await h.open(pinned.raw);
  assert.equal(h.calls.writes, 0);
  const next = step(room, choice(room, 'decode'));
  assert.equal(await slot.commit(next), 'saved');
  assert.equal(h.calls.writes, 1);
  assert.deepEqual(h.read().run.state, next);
  assert.deepEqual([...h.baselines.values()], ['classic', 'kiln', 'story', 'en']);

  const fresh = coordinated();
  assert.deepEqual(fresh.read().run, { state: null });
  const empty = await fresh.open();
  assert.equal(await empty.commit(start(0)), 'saved');
  assert.equal(fresh.calls.writes, 1);

  for (const damaged of ['{', '{}', envelope(room, '4294967296-0-1-2'), envelope(room).replace('{', '{"extra":true,')]) {
    const corrupt = coordinated(damaged);
    const run = { state: null, recovery: true };
    assert.deepEqual(corrupt.read().run, run);
    assert.deepEqual(corrupt.calls, { writes: 0, admissions: 0, puts: 0 });
    const recovery = await corrupt.open(damaged);
    assert.deepEqual(recovery.run, run);
    assert.equal(await recovery.commit(start(1)), 'recovery');
    assert.equal(corrupt.raw, damaged);
    assert.equal(await recovery.commit(start(1), undefined, undefined, { replace: true }), 'saved');
    assert.equal(corrupt.calls.writes, 1);
    assert.equal(corrupt.read().run.state.seed, 1);
  }
});

test('two tabs race a purchase and a Lab surrender; exactly one durable result per race', async () => {
  const shop = shopWithPrism();
  const lab = labRoom();
  for (const [state, command, alternative] of [
    [shop, ['buy', 'good'], ['buy', 'class-card']], [lab, choice(lab, 'decode'), ['pass']],
  ]) {
    const h = coordinated(envelope(state));
    const left = h.read(), right = h.read();
    assert.equal(h.calls.admissions, 0);
    const [a, b] = await Promise.all([h.open(left.raw), h.open(right.raw)]);
    assert.equal(h.calls.writes, 0);
    const bought = step(a.run.state, command);
    const raced = step(b.run.state, alternative);
    assert.deepEqual(await Promise.all([a.commit(bought), b.commit(raced)]), ['saved', 'stale']);
    assert.equal(h.calls.writes, 1);
    assert.deepEqual(h.read().run.state, bought);
    assert.equal(await b.commit(raced, undefined, undefined, { replace: true }), 'stale');
  }
});

test('monotonic identity, pinned admissions, and post-write abort stop publication without retries', async () => {
  const shop = shopWithPrism();
  const bytes = envelope(shop);
  const h = coordinated(bytes);
  const slot = await h.open(bytes);
  const next = step(shop, ['buy', 'good']);
  assert.equal(await slot.commit(shop), 'failed');
  assert.equal(await slot.commit(step(next, ['pass'])), 'failed');
  const replacement = createCustomRun({ runId: 'new' });
  assert.equal(await slot.commit(replacement), 'failed');
  assert.equal(await slot.commit(replacement, undefined, undefined, { replace: 1 }), 'failed');
  assert.equal(await slot.commit(next), 'saved');
  // Right revision and identity, but not an append to the prize already saved.
  assert.equal(await slot.commit(step(step(shop, ['buy', 'class-card']), ['pass'])), 'failed');
  assert.equal(await slot.commit(replacement, undefined, undefined, { replace: true }), 'saved');
  assert.equal(customCodec.decode(h.raw).run.state.runId, 'new');

  const now = envelope(next, '8-7-6-5');
  const staleBefore = coordinated(bytes);
  const pinned = staleBefore.read();
  staleBefore.external(now);
  const stale = await staleBefore.open(pinned.raw);
  assert.equal(await stale.commit(next), 'stale');
  assert.equal(staleBefore.calls.admissions, 0);
  const staleDuring = coordinated(bytes);
  staleDuring.duringAdmission(now);
  assert.equal(await (await staleDuring.open(bytes)).commit(next), 'stale');
  assert.equal(staleDuring.calls.writes, 0);

  const aborted = coordinated(bytes);
  const opened = await aborted.open(bytes);
  aborted.abortTurn();
  assert.equal(await opened.commit(next), 'stale');
  assert.equal(await opened.commit(next), 'stale');
  assert.equal(aborted.calls.writes, 1);
  assert.deepEqual(aborted.read().run.state, next);
  const live = await aborted.open();
  assert.equal(await live.commit(step(live.run.state, ['pass'])), 'saved');
});
