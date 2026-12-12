import assert from 'node:assert/strict';
import test from 'node:test';
import { tavernRules } from '../../src/engine/tavern.js';
import { TAVERN_KEY, openTavernSlot, randomTable, readTavern, tavernCodec } from '../../src/ui/tavern-storage.js';
import { claim, double, trial, trialSeeds, trialXP } from '../fixtures/pantheon-cup.js';
import { advance, cup, finishCup, forge, openCup, readCup, table } from '../fixtures/tavern.js';

const cold = state => tavernCodec.decode(tavernCodec.encode(state)).run.state;
const view = state => tavernRules.replay(state.active).scene.view;
const receipt = state => tavernRules.replay(state.last).receipt;
const forfeit = ['mg-forfeit'];

test('Tavern training credits only the terminal receipt and locks level and hand until the next opening', () => {
  let state = null;
  for (const seed of trialSeeds) {
    state = cold(finishCup(state, seed, seed % 2 ? 'rogue' : 'warrior'));
    const { xpStart, xpEnd, xpGain, playerTipsy } = receipt(state);
    assert.equal(xpStart, trialXP[seed - 1] ?? 0);
    assert.equal(xpEnd, trialXP[seed]);
    assert.equal(xpGain, Math.min(playerTipsy, 100 - xpStart));
    assert.equal(state.ledger[cup].toleranceXP, xpEnd);
    const opening = tavernRules.replay({ ...state.last, commands: [] }).scene.view;
    assert.equal(opening.level, [0, 0, 1, 2, 2, 3][seed]);
  }
  assert.equal(receipt(state).playerTipsy, 23);
  const ready = cold(openCup(trial, state));
  const v = view(ready);
  assert.deepEqual([v.level, v.playerMaxTipsy, v.handCap, v.round, v.playerTipsy, v.keeperTipsy], [4, 21, 5, 6, 16, 10]);
  assert.deepEqual(v.trialIds.toSorted(), ['seal', 'ward']);
  assert.deepEqual(v.hand.map(c => c.id), ['hermes', 'zeus', 'hermes', 'heracles', 'ares']);
  assert.deepEqual(v.hand.filter(c => !c.locked).map(c => c.slot), [0]);
  assert.equal(view(cold(advance(ready, ['mg-cup-card', '0-0']))).hand.every(c => c.locked), true);
  assert.equal(receipt(finishCup(state, 6)).xpGain, 0);
});

test('Seed 499 cold-replays through World, Strength and Fool, then awards one simulated branch', () => {
  let state = openCup({ seed: double.seed });
  for (const command of double.commands) state = cold(advance(state, command));
  assert.deepEqual(view(state).cups.map(c => c.value), [-2, 1, 12]);
  assert.equal(view(state).finisher, 'dionysus');
  const pending = cold(advance(state, ['mg-cup-take', '2']));
  const { prize, overkill, keeperTipsy, phase } = view(pending);
  assert.deepEqual([phase, overkill, keeperTipsy, pending.ledger[cup].toleranceXP], ['claim', true, 22, 0]);
  for (const choice of [prize.id, 'gold']) {
    const command = ['mg-claim', choice];
    const done = cold(advance(pending, command)), r = receipt(done);
    const gold = choice === 'gold' ? 18 : 6;
    assert.deepEqual([r.gold, r.cardId, r.xpGain, r.xpEnd, r.keeperTipsy], [gold, gold === 6 ? choice : undefined, 8, 8, 22]);
    assert.equal(done.active, null);
    assert.deepEqual(done.ledger[cup], { played: 1, finished: 1, abandoned: 0, wins: 1, perfects: 1,
      toleranceXP: 8, bests: { bestGold: gold, bestOver: 7 } });
    assert.throws(() => advance(done, command));
    const other = cold(advance(tavernRules.open(done, table(forge, 20)), forfeit));
    const retry = cold(openCup(readCup, other, 'rogue'));
    assert.equal(view(retry).xpStart, 8);
    assert.equal(view(retry).prize.heroId, 'rogue');
    const left = cold(advance(retry, forfeit));
    assert.deepEqual([receipt(left).xpGain, left.ledger[cup].toleranceXP], [0, 8]);
    assert.deepEqual(left.ledger[cup].bests, done.ledger[cup].bests);
  }
  const abandoned = cold(advance(pending, forfeit));
  assert.deepEqual([receipt(abandoned).gold, receipt(abandoned).xpGain, abandoned.ledger[cup].abandoned], [0, 0, 1]);
  assert.equal(abandoned.ledger[cup].perfects, 0);
});

test('Opening, advancing and decoding reject supplied XP, impossible histories and forged bests', () => {
  const fresh = randomTable(cup, 'warrior');
  assert.deepEqual(Object.keys(fresh).sort(), Object.keys(table(cup)).sort());
  for (const xpStart of [undefined, null, 0, 100, -1, 101, 1.5, '0']) {
    assert.throws(() => tavernRules.open(null, { ...fresh, xpStart }));
  }
  const first = openCup(readCup);
  const done = advance(openCup(claim), ['mg-claim', 'gold']);
  const next = openCup({ seed: 9 }, done);
  const other = advance(tavernRules.open(done, table(forge, 10)), forfeit);
  const reject = (source, mutate) => {
    const state = structuredClone(source);
    mutate(state, state.ledger[cup]);
    assert.throws(() => tavernRules.validate(state));
    const raw = JSON.stringify({ revision: '0'.repeat(32), snapshot: JSON.stringify(state) });
    assert.equal(tavernCodec.decode(raw).run.recovery, true);
  };
  for (const value of [null, '1', 1.25, -1, 101, 1]) {
    reject(first, (_, e) => { e.toleranceXP = value; });
    reject(next, s => { s.active.xpStart = value; });
    reject(done, s => { s.last.xpStart = value; });
  }
  reject(next, s => { delete s.active.xpStart; });
  reject(done, s => { delete s.last.xpStart; });
  reject(other, (_, e) => { delete e.toleranceXP; });
  reject(other, (_, e) => { e.toleranceXP = 43; });
  reject(next, (s, e) => { s.active.xpStart = e.toleranceXP = 9; });
  reject(next, s => { s.active.xpEnd = 100; });
  reject(other, s => { s.ledger[forge].toleranceXP = 0; });
  reject(done, (_, e) => { e.xpStart = 0; });
  reject(done, (_, e) => { e.perfects = 0; });
  for (const bestOver of [null, -1, 6, 8, 22]) reject(done, (_, e) => { e.bests.bestOver = bestOver; });
  reject(done, (_, e) => { e.bests.bestGold = 19; });
  assert.throws(() => advance({ ...next, active: { ...next.active, xpStart: 100 } }, forfeit));
  assert.throws(() => advance(first, ['mg-cup-take', '0', { xpStart: 100 }]));
  assert.throws(() => tavernRules.open(done, table(cup, claim.seed)));
});

// Exercise the production coordinator API, including the read barrier and admission metadata.
test('Two readers race one claim with zero Storage or IDB access outside Tavern', async t => {
  const protectedKeys = ['sgstory.worlds.v1', 'sgstory.custom.v1', 'sgstory.run.v1', 'sgstory.kiln.v1'];
  const bytes = new Map(protectedKeys.map(key => [key, 'protected:' + key]));
  bytes.set(TAVERN_KEY, tavernCodec.encode(openCup(claim)));
  const log = [];
  const storage = {
    getItem(key) { log.push(['read', key]); return bytes.get(key) ?? null; },
    setItem(key, value) { log.push(['write', key]); bytes.set(key, value); },
    removeItem(key) { log.push(['remove', key]); },
    key() { log.push(['enumerate']); },
    clear() { log.push(['clear']); },
  };
  let meta, queue = Promise.resolve();
  const db = {
    close() {},
    transaction(store) {
      assert.equal(store, 'slots');
      const tx = { objectStore: () => ({
        get(key) {
          log.push(['get', key]);
          const request = {};
          queue = queue.then(() => {
            request.result = meta;
            request.onsuccess?.();
            tx.oncomplete();
          });
          return request;
        },
        put(value, key) { log.push(['put', key]); meta = value; },
      }) };
      return tx;
    },
  };
  const previous = globalThis.indexedDB;
  t.after(() => { if (previous) globalThis.indexedDB = previous; else delete globalThis.indexedDB; });
  globalThis.indexedDB = { open(name) {
    assert.equal(name, 'sgstory.save-coordinator');
    const request = { result: db };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
  // First admission reconciles a preinstalled snapshot before the race.
  (await openTavernSlot(storage, await readTavern(storage))).close();
  const pinned = await readTavern(storage);
  const slots = await Promise.all([openTavernSlot(storage, pinned), openTavernSlot(storage, pinned)]);
  const { active, revision } = pinned.state;
  const outcomes = await Promise.all(slots.map((slot, i) => slot.commit({ kind: 'command', revision,
    tableId: active.tableId, commandCount: active.commands.length,
    command: ['mg-claim', i ? view(pinned.state).prize.id : 'gold'] })));
  slots.forEach(slot => slot.close());
  assert.deepEqual(outcomes.map(r => r.status).sort(), ['saved', 'stale']);
  assert.equal((await readTavern(storage)).state.ledger[cup].toleranceXP, 8);
  assert.equal(log.filter(([op]) => op === 'write').length, 1);
  assert.deepEqual(new Set(log.map(([op]) => op)), new Set(['get', 'put', 'read', 'write']));
  assert.deepEqual([...new Set(log.map(([, key]) => key))], [TAVERN_KEY]);
  for (const key of protectedKeys) assert.equal(bytes.get(key), 'protected:' + key);
});
