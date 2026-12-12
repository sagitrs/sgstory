import assert from 'node:assert/strict';
import test from 'node:test';
import { waitForSaveTurn } from '../../src/ui/storage.js';
import { TAVERN_KEY, openCoordinatedTavernSlot, randomTable, readTavern, tavernCodec } from '../../src/ui/tavern-storage.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { DWARVEN_VEIN_DIG_V2 } from '../../src/engine/dwarven-vein-dig.js';
import { claim } from '../fixtures/pantheon-cup.js';
import { cup, forge, openCup, table } from '../fixtures/tavern.js';

function harness(initial = null) {
  let raw = initial, meta, queue = Promise.resolve();
  const log = [], set = [];
  const storage = {
    getItem(key) { log.push(key); return raw; },
    setItem(key, value) { log.push(key); set.push(value); raw = value; },
  };
  const exclusive = operate => {
    const turn = queue.then(() => {
      let after = meta;
      const result = operate(meta, next => { after = next; });
      if (storage.abort && after !== meta) throw new Error('aborted');
      meta = after;
      return result;
    });
    queue = turn.catch(() => {});
    return turn;
  };
  return {
    storage, exclusive, log, set,
    get raw() { return raw; }, set raw(value) { raw = value; },
    barrier: async key => { log.push(key); await queue; return { status: 'ready', generation: meta?.generation ?? null }; },
    read() { return readTavern(storage, this.barrier); },
    attach(pinned) { return openCoordinatedTavernSlot(storage, exclusive, pinned); },
    hold() { let release; queue = queue.then(() => new Promise(resolve => { release = resolve; })); return async () => { await Promise.resolve(); release(); }; },
  };
}
const action = (state, data) => ({ revision: state?.revision ?? null, tableId: state?.active?.tableId ?? null,
  commandCount: state?.active?.commands.length ?? null, ...data });
const open = seed => action(null, { kind: 'open', table: table(forge, seed) });
const peek = state => action(state, { kind: 'command', command: ['mg-peek'] });

test('Tavern uses only its own key, even for recovery and cold replay', async () => {
  const h = harness();
  const initial = await h.read();
  assert.deepEqual(initial, { status: 'ready', generation: null, raw: null, state: null });
  const result = await (await h.attach(initial)).commit(open(0));
  assert.equal(result.status, 'saved');
  const loaded = await h.read();
  assert.equal(loaded.state.revision, 0);
  const next = await (await h.attach(loaded)).commit(peek(loaded.state));
  assert.deepEqual(next.state.active.commands, [['mg-peek']]);
  assert.deepEqual((await h.read()).state, next.state);
  assert.deepEqual([...new Set(h.log)], [TAVERN_KEY]);
  assert.equal(h.set.length, 2);
  for (const raw of ['corrupt', '{}', JSON.stringify({ revision: 'a'.repeat(32), snapshot: '{"schema":"tavern/2"}' })]) {
    h.raw = raw;
    const pinned = await h.read();
    assert.equal(pinned.recovery, true);
    assert.equal((await (await h.attach(pinned)).commit(open(1))).status, 'recovery');
    assert.equal(h.raw, raw);
  }
  assert.equal(h.set.length, 2);
});

test('CAS rejects invalid predecessor, unauthorized journal, stale bytes and ABA', async () => {
  const h = harness(), empty = await h.read();
  const captured = await h.attach(empty);
  const first = await captured.commit(open(0));
  const pinned = await h.read();
  const pinnedRaw = h.raw;
  assert.equal((await (await h.attach(empty)).commit(open(1))).status, 'stale');
  const bad = { ...peek(first.state), commandCount: 1 };
  assert.equal((await (await h.attach(pinned)).commit(bad)).status, 'stale');
  const invalid = { ...peek(first.state), command: ['mg-peek', 'hidden'] };
  assert.equal((await (await h.attach(pinned)).commit(invalid)).status, 'failed');
  assert.equal(h.set.length, 1);
  const next = await (await h.attach(pinned)).commit(peek(first.state));
  assert.equal(next.status, 'saved');
  h.raw = pinnedRaw;
  assert.equal((await (await h.attach(pinned)).commit(peek(first.state))).status, 'stale');
  assert.equal(h.set.length, 2);
});

test('Held admission and post-write abort publish no optimistic result', async () => {
  const h = harness(), pinned = await h.read();
  const release = h.hold();
  const start = h.attach(pinned).then(slot => slot.commit(open(0)));
  assert.equal(h.raw, null);
  await release();
  const first = await start;
  assert.equal(first.status, 'saved');
  const slot = await h.attach(await h.read());
  const releaseStep = h.hold();
  let completed = false;
  const staged = slot.commit(peek(first.state)).finally(() => { completed = true; });
  await Promise.resolve();
  assert.equal(completed, false);
  assert.equal(h.raw, first.raw);
  h.storage.abort = true;
  await releaseStep();
  assert.deepEqual(await staged, { status: 'stale' });
  assert.notEqual(h.raw, first.raw);
  assert.equal(h.set.length, 2);
  h.storage.abort = false;
  const actual = await h.read();
  assert.deepEqual(actual.state.active.commands, [['mg-peek']]);
  const resume = await h.attach(actual);
  const next = await resume.commit(action(actual.state, { kind: 'command', command: ['mg-coal'] }));
  assert.equal(next.status, 'saved');
  assert.equal(next.state.revision, 2);
  assert.equal(h.set.length, 3);
});

test('Failed coordinator and failed localStorage writes expose an unavailable save and preserve bytes', async () => {
  const h = harness(tavernCodec.encode(tavernRules.open(null, table())));
  assert.deepEqual(await readTavern(h.storage, async () => ({ status: 'failed' })), { status: 'failed', state: null });
  assert.deepEqual(await waitForSaveTurn(TAVERN_KEY), { status: 'failed' });
  const pinned = await h.read();
  const unreachable = await openCoordinatedTavernSlot(h.storage, async () => { throw new Error('offline'); }, pinned);
  assert.deepEqual(await unreachable.commit(peek(pinned.state)), { status: 'failed' });
  h.storage.setItem = () => { throw new Error('quota'); };
  assert.deepEqual(await (await h.attach(pinned)).commit(peek(pinned.state)), { status: 'failed' });
  assert.equal(h.raw, pinned.raw);
});

test('Random opening uses four identity words and re-draws the previous seed', () => {
  const draws = [[0xabcdef, 0x12345678, 0, 0xffffffff], [7], [0xffffffff]];
  assert.deepEqual(randomTable(forge, 'rogue', { seed: 7 }, words => { words.set(draws.shift()); return words; }),
    { ...table(forge, 0xffffffff, 'rogue'), tableId: '00abcdef1234567800000000ffffffff' });
  assert.deepEqual(draws, []);
});

test('Mine commits numeric tuples through the same keyed slot and cold-replays a survey', async () => {
  const h = harness();
  const opened = await (await h.attach(await h.read())).commit(action(null, { kind: 'open', table: table(DWARVEN_VEIN_DIG_V2) }));
  assert.equal(opened.status, 'saved');
  const pinned = await h.read();
  const slot = await h.attach(pinned);
  const move = command => slot.commit(action(pinned.state, { kind: 'command', command }));
  assert.equal((await move(['mg-survey', '2', 5])).status, 'failed');
  assert.equal(h.raw, pinned.raw);
  const turned = await move(['mg-survey', 2, 5]);
  assert.equal(turned.status, 'saved');
  const loaded = (await h.read()).state;
  assert.deepEqual(loaded.active.commands, [['mg-survey', 2, 5]]);
  assert.equal(tavernRules.replay(loaded.active).scene.view.cells[5].vein !== null, true);
  assert.equal(h.set.length, 2);
  assert.deepEqual([...new Set(h.log)], [TAVERN_KEY]);
});

test('A quota failure at claim preserves XP until a single successful retry', async () => {
  const h = harness(tavernCodec.encode(openCup(claim)));
  const pinned = await h.read();
  const slot = await h.attach(pinned);
  const command = action(pinned.state, { kind: 'command', command: ['mg-claim', 'gold'] });
  const write = h.storage.setItem;
  h.storage.setItem = () => { throw new Error('quota'); };
  assert.equal((await slot.commit(command)).status, 'failed');
  assert.equal(h.raw, pinned.raw);
  assert.equal((await h.read()).state.ledger[cup].toleranceXP, 0);
  h.storage.setItem = write;
  assert.equal((await (await h.attach(await h.read())).commit(command)).status, 'saved');
  assert.equal((await slot.commit(command)).status, 'stale');
  assert.equal((await h.read()).state.ledger[cup].toleranceXP, 8);
  assert.equal(h.set.length, 1);
});
