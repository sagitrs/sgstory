import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as settle } from 'node:timers/promises';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { G1c, G2c } from '../../src/engine/cup-version.js';
import { arc } from '../../src/ui/arc-link.js';
import { arcPanel } from '../../src/ui/arc-panels.js';
import { mountEntryShell } from '../../src/ui/entry-shell.js';
import { createMountScope } from '../../src/ui/mount-scope.js';
import { consumeStoryBoot } from '../../src/ui/story-host.js';
import { WORLDS_SAVE_KEY as v1, WORLDS_SAVE_KEY_V2 as v2 } from '../../src/ui/story-envelope.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';

const route = { routeKey: 'entry', href: 'https://example.org/worlds.html#start', hash: '#start' };

// Exercise the real dual-turn reader, including transaction completion.
async function mount(t, entries = []) {
  const roots = new Map(entries), generations = new Map([[v1, 2], [v2, 7]]);
  const reads = [], writes = [], installs = [];
  const scope = createMountScope();
  const globals = {
    location: new URL(route.href), history: { state: route }, window: new EventTarget(),
    document: Object.assign(new EventTarget(), { documentElement: {}, hidden: false }),
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    indexedDB: { open() {
      const request = { result: { close() {}, transaction() {
        const tx = { objectStore: () => ({ get(key) {
          reads.push(key);
          return { result: { generation: generations.get(key) } };
        } }) };
        queueMicrotask(() => tx.oncomplete());
        return tx;
      } } };
      queueMicrotask(() => request.onsuccess());
      return request;
    } },
  };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.assign(globalThis, globals);
  const restore = () => {
    scope.abort();
    for (const key of Object.keys(globals)) {
      if (previous.get(key)) Object.defineProperty(globalThis, key, previous.get(key));
      else delete globalThis[key];
    }
  };
  let restored = false;
  function cleanup() {
    if (!restored) restore();
    restored = true;
  }
  t.after(cleanup);
  const main = Object.assign(new EventTarget(), {
    querySelectorAll: () => [], querySelector: () => ({ focus() {} }),
    setAttribute() {}, removeAttribute() {},
  });
  const root = { classList: { add() {}, remove() {} }, querySelector: key => key === 'main' ? main : new EventTarget() };
  const shell = await mountEntryShell({
    root, scope, route, sequence: () => 1, prepare: async () => ({}),
    storage: { getItem: key => roots.get(key) ?? null, setItem: (...args) => writes.push(args) },
    life: { setCovered() {} }, contextRails: { setModal() {} }, publishContext() {},
    async navigate() { await shell.refresh(route); return true; },
    async install(next, prepared, intent) { installs.push(intent); return {}; },
  });
  async function click(arcAction) {
    assert.ok(main.innerHTML.includes(`data-arc-action="${arcAction}"`));
    const event = new Event('click');
    Object.defineProperty(event, 'target', { value: { closest: () => ({
      dataset: { arcAction }, hasAttribute: () => false,
    }) } });
    main.dispatchEvent(event);
    await settle();
  }
  return { roots, generations, reads, writes, installs, main, cleanup, click };
}

for (const entries of [[[v1, 'legacy']], [[v2, '']], [[v2, '{']], [[v2, '{"schema":"worlds/11"}']],
  [[v1, 'legacy'], [v2, 'bad']]]) {
  test('occupied slot promotes without a boot request ' + JSON.stringify(entries), async t => {
    const p = await mount(t, entries);
    assert.deepEqual(p.installs, [undefined]);
    assert.equal(p.main.innerHTML, undefined);
    assert.deepEqual(p.writes, []);
  });
}

for (const key of [v1, v2]) for (const change of ['root', 'generation']) {
  test(`second admission revokes a changed ${key} ${change}`, async t => {
    const p = await mount(t);
    if (change === 'root') p.roots.set(key, '');
    else p.generations.set(key, 9);
    await p.click('job-warrior');
    assert.deepEqual(p.reads, [v1, v2, v1, v2]);
    assert.match(p.main.innerHTML, /data-retry/);
    assert.deepEqual(p.installs, []);
    assert.deepEqual(p.writes, []);
  });
}

for (const key of [null, v1, v2, v1 + '.arc10.page']) {
  test('storage invalidation for ' + key, async t => {
    const p = await mount(t);
    window.dispatchEvent(Object.assign(new Event('storage'), { key }));
    assert.match(p.main.innerHTML, /data-retry/);
    assert.deepEqual(p.installs, []);
  });
}

test('missing coordinator on click revokes an initially empty slot', async t => {
  const p = await mount(t);
  delete globalThis.indexedDB;
  await p.click('job-rogue');
  assert.match(p.main.innerHTML, /data-retry/);
  assert.deepEqual(p.installs, []);
  assert.deepEqual(p.writes, []);
});

test('advanced selection is local, frozen at handoff and reset on the next mount', async t => {
  for (const cupGameId of [G1c, G2c]) {
    const p = await mount(t);
    assert.doesNotMatch(p.main.innerHTML, /cup-classic/);
    if (cupGameId === G1c) {
      await p.click('advanced');
      await p.click('cup-classic');
      assert.match(p.main.innerHTML, /cup-classic"[^>]*aria-pressed="true"/);
    }
    await p.click('job-rogue');
    assert.deepEqual(p.writes, []);
    assert.equal(p.installs.length, 1);
    const [intent] = p.installs;
    assert.ok(Object.isFrozen(intent) && Object.isFrozen(intent.generations));
    assert.equal(intent.job, 'rogue');
    assert.equal(intent.cupGameId, cupGameId);
    assert.equal(intent.rules, 'arc/2');
    assert.equal(intent.generation, 2);
    assert.deepEqual(intent.generations, { v1: 2, v2: 7 });
    assert.equal(consumeStoryBoot(intent, {}, intent.generations), false);
    assert.equal(consumeStoryBoot(intent, route, { v1: 2, v2: 8 }), false);
    for (const override of [{ intentId: '' }, { cupGameId: 'bad' }, { isCurrent: () => false },
      { signal: AbortSignal.abort() }, { generations: Object.freeze({ v1: 2 }) }]) {
      assert.equal(arc.consumeBootIntent(Object.freeze({ ...intent, ...override })), false);
    }
    assert.equal(consumeStoryBoot(intent, route, intent.generations), true);
    assert.equal(arc.consumeBootIntent(intent), false);
    assert.equal(arc.consumeBootIntent(Object.freeze({ ...intent })), false);
    assert.equal(intent.isCurrent(), true);
    p.cleanup();
    assert.equal(intent.isCurrent(), false);
  }
});

for (const [locale, labels] of [['en', ['Pantheon Cup', 'Classic Cup Passing']], ['zh-CN', ['诸神酒桌', '递杯旧玩法']]]) {
  test('creation and camp controls in ' + locale, () => {
    const start = arcPanel({ name: 'start', locale, local: { advanced: true } });
    assert.deepEqual(Object.values(start.actions).filter(a => a.kind === 'start').map(a => a.job), ['warrior', 'rogue']);
    const camp = arc.embarkCupPanel({ locale, cupGameId: G1c });
    for (const panel of [start, camp]) {
      for (const label of labels) assert.ok(panel.html.includes(label));
      assert.equal(panel.actions['cup-classic'].value, G1c);
      assert.equal(panel.actions['cup-pantheon'].value, G2c);
    }
    assert.match(start.html, /cup-pantheon"[^>]*aria-pressed="true"/);
    assert.match(camp.html, /cup-classic"[^>]*aria-pressed="true"/);
  });
}

const { init } = campaignCase('cup-live');
const embark = { type: 'VERB', verbId: 'embark', entityId: 'tower:21', selection: { routeKind: 'chronicle' } };
test('arc link keeps legacy creation and selects only on quick start or main departure', () => {
  const { createArc, arcPublic, quoteArc, stepArc } = arc.api;
  assert.equal(createArc(init).schema, 'worlds/9');
  assert.deepEqual(arc.buildStoryStartOptions(init), { rules: 'arc/2', startCup: G2c });
  for (const cupGameId of [G1c, G2c]) {
    const quick = createArc(init, arc.buildStoryStartOptions({ start: 'quick', cupGameId }));
    assert.equal(quick.meta.cupGameId, cupGameId);
    const camp = createArc({ ...init, start: 'camp' }, arc.buildStoryStartOptions({ start: 'camp', cupGameId }));
    assert.equal(camp.schema, 'worlds/10');
    assert.equal(camp.meta.cupGameId, null);
    assert.equal(arc.isEligibleBridgeEmbark(quick, embark), false);
    const recall = quoteArc(createArc(init), { type: 'VERB', verbId: 'recall', entityId: null });
    const returned = stepArc(createArc(init), recall.command).state;
    for (const state of [camp, returned]) {
      assert.ok(arc.isEligibleBridgeEmbark(state, embark));
      const draft = arc.attachEmbarkCupGameId(embark, cupGameId);
      assert.equal(draft.selection, embark.selection);
      const { command } = quoteArc(state, draft);
      assert.equal(command.cupGameId, cupGameId);
      const next = stepArc(state, command).state;
      assert.equal(next.schema, 'worlds/10');
      assert.equal(next.meta.cupGameId, cupGameId);
    }
    const commission = arcPublic(camp).choices.find(c => c.intent?.selection?.routeKind === 'commission').intent;
    for (const cmd of [commission, { type: 'RETURN' }, { ...embark, verbId: 'recall' },
      ...Array.from({ length: 6 }, (_, i) => ({ ...embark, entityId: 'tower:' + (24 + i) }))]) {
      assert.equal(arc.isEligibleBridgeEmbark(camp, cmd), false);
      assert.equal(arc.attachEmbarkCupGameId(cmd, cupGameId), cmd);
      assert.throws(() => arc.attachEmbarkCupGameId({ ...cmd, cupGameId }, cupGameId));
    }
  }
});

test('real dual store publishes quick, camp and returned legacy departures to v2 only', async () => {
  for (const start of ['quick', 'camp', 'legacy']) {
    const roots = new Map(), meta = {};
    const storage = { getItem: key => roots.get(key) ?? null, setItem: (key, raw) => roots.set(key, raw) };
    const store = arc.createArcStore(storage, arc.api, {
      exclusiveDual: fn => fn(meta, { putV1: m => { meta.v1 = m; }, putV2: m => { meta.v2 = m; } }),
    });
    const empty = { raw: null, generation: null };
    const session = await store.open({ v1: empty, v2: empty });
    const legacy = start === 'legacy';
    const options = legacy ? {} : arc.buildStoryStartOptions({ start, cupGameId: G1c });
    assert.equal((await session.start(legacy ? init : { ...init, start }, { ...options, replace: false })).status, 'saved');
    if (legacy) {
      const recall = arc.api.quoteArc(session.state, { type: 'VERB', verbId: 'recall', entityId: null });
      assert.equal((await session.commit(recall.command)).status, 'saved');
    }
    const original = storage.getItem(v1);
    assert.equal(original !== null, legacy);
    if (start !== 'quick') {
      const draft = arc.attachEmbarkCupGameId(embark, G1c);
      const quote = arc.api.quoteArc(session.state, draft);
      assert.equal((await session.commit(quote.command)).status, 'saved');
    }
    assert.equal(storage.getItem(v1), original);
    assert.equal(session.activeKey, 'v2');
    const restored = store.inspect();
    assert.equal(restored.state.schema, 'worlds/10');
    assert.equal(restored.state.meta.cupGameId, G1c);
    assert.deepEqual(restored.state, session.state);
  }
});

test('F22 bridge through arc link retains witnessed F21 plays in the first keepsake', () => {
  const journal = makeArcJournal(arc.api);
  let live = journal.begin(init);
  const selected = [];
  for (const cmd of campaignCase('f24').commands) {
    const eligible = arc.isEligibleBridgeEmbark(live.state, cmd);
    if (eligible) selected.push(cmd.entityId);
    live = journal.append(live.verified, eligible ? arc.attachEmbarkCupGameId(cmd, G2c) : cmd);
  }
  assert.deepEqual(selected, ['tower:22', 'tower:23', 'tower:23']);
  assert.equal(live.state.meta.cupGameId, null);
  assert.equal(arc.readKeepsakes(live.state)[0].played.count, 34);
});

test('cold start has no static edge to the host, legacy codecs or cinema', () => {
  const seen = new Set();
  function visit(file) {
    if (seen.has(file.href)) return;
    seen.add(file.href);
    assert.doesNotMatch(file.pathname, /\/(worlds-app|arc-storage|traveler-storage|table-cinema|pantheon-(art|fx|audio))\.js$/);
    const source = readFileSync(file, 'utf8');
    for (const [, path] of source.matchAll(/^(?:import|export)\s+(?:[^;'"]*?\sfrom\s*)?['"](\.[^'"]+)['"]/gm)) {
      visit(new URL(path, file));
    }
  }
  for (const name of ['entry-shell', 'story-cup']) visit(new URL('../../src/ui/' + name + '.js', import.meta.url));
  assert.ok(seen.size > 2);
});
