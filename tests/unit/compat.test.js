import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRun, dispatch, getRunCardDefinitions } from '../../src/engine/run.js';
import { deserializeState, serializeState } from '../../src/engine/serialize.js';
import { tray } from '../../src/ui/components/screens.js';
import { emptyFeedback } from '../../src/ui/feedback.js';
import { loadRun, openCoordinatedSlot, openRunSlot, SAVE_KEY } from '../../src/ui/storage.js';
import { buildViewModel } from '../../src/ui/viewmodel.js';
import { historicalCombat, historicSaves, largeHand, rulesDigest } from '../fixtures/compat.js';

function memory(data = null) {
  return { getItem(key) { assert.equal(key, SAVE_KEY); return data; },
    setItem(key, next) { assert.equal(key, SAVE_KEY); data = next; } };
}

// One FIFO exclusive store, with metadata staged until commit. localStorage
// is deliberately outside its rollback boundary.
function coordinator() {
  let meta, tail = Promise.resolve();
  const store = { abort: null, read: () => meta };
  store.exclusive = operate => {
    const turn = tail.then(() => {
      if (store.abort === 'before') throw Error('aborted before admission');
      let staged = meta;
      const result = operate(meta, value => { staged = value; });
      if (store.abort === 'after') throw Error('aborted after operation');
      meta = staged;
      return result;
    });
    tail = turn.catch(() => {});
    return turn;
  };
  return store;
}

for (const { file, raw, initialSeed, phase, heroId, stateDigest, nextAction, nextStateDigest } of historicSaves) {
  test(`resumes genuine ${file} with writer-equivalent rules and next action`, () => {
    const envelope = JSON.parse(raw);
    const { state, history, feedback, recovery } = loadRun(memory(raw));
    assert.equal(recovery, undefined);
    assert.equal(state.phase, phase);
    assert.equal(state.heroId, heroId);
    assert.equal(state.seed, initialSeed);
    assert.equal(rulesDigest(state), stateDigest);
    assert.deepEqual(history, envelope.history);
    if (history.length) assert.deepEqual(state.lastReceipt, history[0]);
    if (envelope.feedbackV1?.recent.length) {
      const { snapshotKey, ...expected } = envelope.feedbackV1;
      assert.deepEqual(feedback, expected);
    }
    if (file.includes('temporary')) {
      assert.ok(state.combat.drawPile.some(card => card.id === 'temp-1' && card.cardId === 'cinder-burn'));
      assert.equal(state.combat.enemies[0].definition.art, './assets/art/enemies/furnace-warden.webp');
    }
    if (file.includes('picker')) assert.equal(state.scene.mode, 'smith');
    assert.equal(rulesDigest(dispatch(state, nextAction)), nextStateDigest);
  });
}

const oldCombat = () => JSON.parse(JSON.parse(historicalCombat.raw).snapshot);
const staleArt = './obsolete.webp';

test('refreshes art from the live catalogs without changing historical combat rules', () => {
  const saved = oldCombat();
  const world = saved.registry.find(pack => pack.floor === 21);
  const card = saved.combat.cards.find(def => def.id === 'neutralize');
  card.art = card.upgrade.art = staleArt;
  saved.combat.enemies[0].definition.art = staleArt;
  saved.combat.modifiers[0].art = staleArt;
  saved.registry[0].topology.nodes[0].art = staleArt;
  world.targets = { player: { art: staleArt } };
  const state = deserializeState(serializeState(saved));
  assert.equal(rulesDigest(state), historicalCombat.stateDigest);
  const resumed = state.combat.cards.find(def => def.id === 'neutralize');
  assert.equal(resumed.art, './assets/art/cards/neutralize.webp');
  assert.equal(resumed.upgrade.art, undefined);
  assert.equal(state.combat.cards.find(def => def.id === 'kiln-brand').art, './assets/art/cards/kiln-brand.webp');
  assert.equal(state.combat.enemies[0].definition.art, undefined, 'no live art exists for the Valve Keeper');
  assert.equal(state.combat.modifiers[0].art, undefined);
  assert.equal(state.registry[0].topology.nodes[0].art, undefined);
  assert.equal(state.registry[1].targets, undefined);
  assert.equal(state.registry[1].pools.relics[0].art, './assets/art/relics/lodged-rivet.webp');
  assert.equal(state.registry[1].theme.art, './assets/art/worlds/f21-kiln.webp');
  assert.equal(buildViewModel(state, 'en').player.artPath, './assets/art/heroes/rogue.webp');
  assert.deepEqual(state.combat.cards, getRunCardDefinitions(state.registry, state.heroId));
});

test('rejects changed mechanics even alongside legitimate cosmetic differences', () => {
  const cardChanges = {
    id: card => { card.id += '-other'; }, name: card => { card.name += '!'; }, type: card => { card.type = 'skill'; },
    rarity: card => { card.rarity = 'rare'; }, cost: card => { card.cost++; }, damage: card => { card.effects[0].amount++; },
    target: card => { card.targetMode = 'all-enemies'; }, effects: card => { card.effects = []; },
    flags: card => { card.flags = { exhaust: true }; }, upgrade: card => { card.upgrade.effects[0].amount++; },
    'missing upgrade': card => { delete card.upgrade; }, pool: card => { card.pool = 'class'; },
    heroId: card => { card.heroId = 'warrior'; }, 'unknown effect property': card => { card.effects[0].art = staleArt; },
  };
  const cases = Object.entries(cardChanges).map(([name, edit]) => [name, combat => edit(combat.cards.find(card => card.id === 'neutralize'))]);
  cases.push(['endTurnInHand', c => c.cards.find(card => card.id === 'cinder-burn').endTurnInHand[0].amount++],
    ['modifier hooks', c => c.modifiers[0].hooks.onCombatStart[0].amount++],
    ['modifier scope', c => { c.modifiers[0].scope = 'run'; }],
    ['enemy max HP', c => { c.enemies[0].definition.maxHp++; c.enemies[0].maxHp++; }],
    ['enemy HP out of bounds', c => { c.enemies[0].hp = c.enemies[0].maxHp + 1; }],
    ['enemy intents', c => c.enemies[0].definition.intents[0].effects[0].amount++],
    ['nested intent art', c => { c.enemies[0].definition.intents[0].art = staleArt; }]);
  for (const [name, change] of cases) {
    const saved = oldCombat();
    saved.combat.cards[0].art = staleArt;
    change(saved.combat);
    assert.throws(() => deserializeState(serializeState(saved)), /Invalid snapshot: combat/, name);
  }
});

test('unreadable raw slot survives until an explicit replacement saves', async () => {
  const state = createRun({ seed: '001' });
  for (const raw of ['{lost', JSON.stringify({ snapshot: '{}' }), 'null', '']) {
    const storage = memory(raw);
    const slot = await openCoordinatedSlot(storage, coordinator().exclusive);
    assert.equal(slot.run.recovery, true);
    assert.equal(slot.repair, undefined);
    assert.equal(await slot.commit(state, [], emptyFeedback()), 'recovery');
    assert.equal(storage.getItem(SAVE_KEY), raw);
    assert.equal(await slot.commit(state, [], emptyFeedback(), { replace: true }), 'saved');
    assert.equal(loadRun(storage).state.seed, '001');
  }
});

test('outer revision upgrades legacy slots, isolates partial corruption and rejects stale writes', async () => {
  const { raw } = historicSaves.find(entry => entry.file.includes('history'));
  const legacy = JSON.parse(raw);
  legacy.feedbackV1 = { recent: '<b>bad</b>' };
  legacy.history.push(null, { seed: 'bad' });
  const storage = memory(JSON.stringify(legacy));
  const { exclusive } = coordinator();
  const writer = await openCoordinatedSlot(storage, exclusive);
  const stale = await openCoordinatedSlot(storage, exclusive);
  assert.equal(writer.run.recovery, undefined);
  assert.equal(writer.run.history.length, 1);
  assert.equal(writer.run.feedback, undefined);
  assert.equal(writer.repair, true);
  const next = createRun({ seed: -123 });
  assert.deepEqual(await Promise.all([
    writer.commit(next, writer.run.history, emptyFeedback()),
    stale.commit(stale.run.state, stale.run.history, emptyFeedback(), { replace: true }),
  ]), ['saved', 'stale']);
  const written = storage.getItem(SAVE_KEY);
  assert.equal(typeof JSON.parse(written).revision, 'string');
  assert.equal(JSON.parse(JSON.parse(written).snapshot).revision, undefined);
  assert.equal(await stale.commit(stale.run.state, stale.run.history, emptyFeedback(), { replace: true }), 'stale');
  assert.equal(storage.getItem(SAVE_KEY), written);
  // Identical payload still advances the revision; deletion is a conflict too.
  assert.equal(await writer.commit(next, writer.run.history, emptyFeedback()), 'saved');
  assert.notEqual(JSON.parse(storage.getItem(SAVE_KEY)).revision, JSON.parse(written).revision);
  storage.setItem(SAVE_KEY, null);
  assert.equal(await writer.commit(next, [], emptyFeedback()), 'stale');
});

test('a generation change rejects a stale reader even when exact raw bytes are restored', async () => {
  const storage = memory();
  const { exclusive } = coordinator();
  const a = await openCoordinatedSlot(storage, exclusive);
  const b = await openCoordinatedSlot(storage, exclusive);
  assert.equal(await a.commit(createRun(), [], emptyFeedback()), 'saved');
  storage.setItem(SAVE_KEY, null); // out-of-band restore to exactly b's expectation
  await openCoordinatedSlot(storage, exclusive);
  assert.equal(await b.commit(createRun(), [], emptyFeedback()), 'stale');
  assert.equal(storage.getItem(SAVE_KEY), null);
});

test('abort after localStorage write halts both readers and reconciles a single terminal receipt', async () => {
  const start = historicSaves.find(entry => entry.file.includes('terminal'));
  const storage = memory(start.raw);
  const c = coordinator();
  const a = await openCoordinatedSlot(storage, c.exclusive);
  const b = await openCoordinatedSlot(storage, c.exclusive);
  const terminal = dispatch(a.run.state, { type: 'RETURN_TO_BASE' });
  const apply = slot => slot.commit(terminal, [terminal.lastReceipt], emptyFeedback(), { replace: true });
  const before = c.read();
  c.abort = 'after';
  assert.equal(await apply(a), 'stale');
  const durable = storage.getItem(SAVE_KEY);
  assert.notEqual(durable, start.raw);
  assert.equal(c.read(), before, 'IDB update rolled back, but the slot did not');
  c.abort = null;
  assert.equal(await apply(b), 'stale');
  assert.equal(await apply(a), 'stale');
  assert.equal(storage.getItem(SAVE_KEY), durable);
  const reload = await openCoordinatedSlot(storage, c.exclusive);
  assert.equal(c.read().generation, before.generation + 1);
  assert.equal(reload.run.state.phase, 'base');
  assert.deepEqual(reload.run.history, [terminal.lastReceipt]);
  assert.equal(await reload.commit(createRun(), reload.run.history, emptyFeedback()), 'saved');
  assert.equal(loadRun(storage).history.length, 1);
});

test('missing IndexedDB and aborted admission fail closed, including replacement', async () => {
  const storage = memory(historicalCombat.raw);
  const c = coordinator();
  const missing = await openRunSlot(storage); // Node has no IndexedDB.
  const active = await openCoordinatedSlot(storage, c.exclusive);
  c.abort = 'before';
  assert.equal(missing.unavailable, true);
  for (const slot of [missing, active]) for (const replace of [false, true]) {
    assert.equal(await slot.commit(createRun(), [], emptyFeedback(), { replace }), 'failed');
    assert.equal(storage.getItem(SAVE_KEY), historicalCombat.raw);
  }
  c.abort = null;
  assert.equal(await active.commit(createRun(), [], emptyFeedback()), 'saved');
  assert.equal(await missing.commit(createRun(), [], emptyFeedback()), 'stale', 'stale loser cannot publish memory-only');
});

test('every accepted 11–15 card hand pages safely without duplicating or hiding cards', () => {
  for (let count = 11; count <= 15; count++) {
    const state = deserializeState(JSON.parse(largeHand(count)).snapshot);
    const vm = buildViewModel(state, 'en');
    assert.equal(state.player.maxHandSize, 15);
    let seen = [];
    for (let page = 0; page < 3; page++) {
      const html = tray(vm, page);
      assert.match(html, /data-pages="3"/);
      const ids = [...html.matchAll(/data-card-id="(card-\d+)"/g)].map(match => match[1]);
      assert.equal(ids.length, Math.min(5, count - page * 5));
      seen.push(...ids);
    }
    assert.deepEqual(seen, state.combat.hand.map(card => card.id));
  }
});
