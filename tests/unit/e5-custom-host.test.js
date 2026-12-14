import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { G1c, G2c, P1, P2 } from '../../src/engine/cup-version.js';
import { createSandboxRun, dispatchCustom } from '../../src/engine/custom-run.js';
import { serializeCustom } from '../../src/engine/custom-serialize.js';
import { mountHost } from '../../src/ui/custom-app.js';
import { customMarkup, customModel } from '../../src/ui/custom-view.js';
import { CUSTOM_SAVE_KEY as v1, CUSTOM_SAVE_KEY_V2 as v2, openCustomSlot, readCustomSlot } from '../../src/ui/custom-storage.js';
import { createMountScope } from '../../src/ui/mount-scope.js';
import { mountSandboxTable } from '../../src/ui/sandbox-table.js';
import { sandboxRunPackages } from '../../src/ui/table-packages.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const bytes = state => JSON.stringify({ revision: '0-1-2-3', snapshot: serializeCustom(state) });
function trial(ticket = P1, identity = {}) {
  const pool = { normal: [], elite: [], event: [ticket], boss: [] };
  return createSandboxRun({ seed: 0, pool, ...identity }, { instantPlaytest: true });
}
const modern = () => trial(P2, { schema: 'custom/5', rules: 'sandbox-deal/2', cupGameId: G2c });

test('the Sandbox entry chain has no static cinema or media imports', async () => {
  for (const file of ['custom-app', 'custom-view', 'sandbox-table']) {
    const source = await readFile(new URL('../../src/ui/' + file + '.js', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /(?:import|export)\s+(?:[^;]*?from\s+)?['"][^'"]*(?:table-cinema|pantheon-(?:art|audio|fx))\.js/);
  }
});

class Element extends EventTarget {
  dataset = {};
  style = {};
  classList = { add() {} };
  open = false;
  nodes = new Map();
  querySelector(key) { return this.nodes.get(key) ?? null; }
  querySelectorAll() { return []; }
  append() {}
  remove() {}
  setAttribute() {}
  removeAttribute() {}
  toggleAttribute() {}
  getAttribute() { return null; }
  focus() {}
  contains() { return true; }
  showModal() { this.open = true; }
  close() { this.open = false; }
}

function surface() {
  const win = Object.assign(new Element(), { matchMedia: () => new Element() });
  const doc = win.document = Object.assign(new Element(), { defaultView: win, documentElement: {},
    createElement: () => new Element(), createElementNS: () => new Element() });
  return { win, doc, root: Object.assign(new Element(), { ownerDocument: doc }) };
}

// Simulate only the asynchronous IDB boundary. Both keys share one transaction.
function coordinator() {
  const slots = new Map();
  const db = {
    close() {},
    transaction() {
      const requests = [];
      const tx = { abort() { this.aborted = true; }, objectStore: () => ({
        get(key) {
          const request = { result: slots.get(key) };
          requests.push(request);
          return request;
        },
        put(value, key) { slots.set(key, value); },
      }) };
      queueMicrotask(() => {
        for (const request of requests) request.onsuccess?.();
        if (tx.aborted) tx.onabort();
        else tx.oncomplete();
      });
      return tx;
    },
  };
  return { open() {
    const request = { result: db };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
}

async function harness(t, initial = {}, hash = '#sandbox') {
  const { win, doc, root } = surface();
  const data = new Map(Object.entries(initial)), writes = [], packages = [], covers = [];
  const storage = win.localStorage = {
    getItem: key => data.get(key) ?? null,
    setItem(key, value) { data.set(key, value); writes.push(key); },
  };
  const globals = { window: win, document: doc, indexedDB: coordinator() };
  const scope = createMountScope();
  for (const [name, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
  }
  t.after(scope.abort);
  for (const key of ['.bands', '.notice', '.inspector', '.save-conflict', '.worlds-sheet', '[data-testid="story-live"]']) {
    root.nodes.set(key, Object.assign(new Element(), { ownerDocument: doc }));
  }
  const bands = root.querySelector('.bands'), modal = root.querySelector('.worlds-sheet');
  for (const id of ['try-deck', 'practice-encounter', 'build-route']) bands.nodes.set('[data-control="play-' + id + '"]', new Element());
  modal.nodes.set('[autofocus]', new Element());
  const host = await mountHost({ root, scope, route: { hash, routeKey: 'custom' + hash }, navigate() {},
    release: { offline: { setRun(keys) { packages.push(keys); } } }, contextRails: { setModal(value) { covers.push(value); } } });
  function click(control, extra = {}) {
    const target = Object.assign(new Element(), { dataset: { control, ...extra }, closest: () => target });
    const event = new Event('click');
    Object.defineProperty(event, 'target', { value: target });
    root.dispatchEvent(event);
  }
  function choose(value) {
    const event = new Event('change');
    Object.defineProperty(event, 'target', { value: { value, matches: selector => selector === '[data-cup-version]' } });
    root.dispatchEvent(event);
  }
  return { host, data, writes, packages, covers, storage, win, bands, modal, click, choose, state: () => readCustomSlot(storage).run.state };
}

for (const [game, ticket] of [[G2c, P2], [G1c, P1]]) test('confirmed trial creates custom/5 for ' + game, async t => {
  const prior = bytes(trial());
  const h = await harness(t, { [v1]: prior });
  if (game === G1c) h.choose(game);
  h.click('play-now', { playPrinting: ticket });
  assert.equal(h.modal.dataset.sheet, 'replace-custom');
  assert.equal(h.covers.at(-1), true);
  assert.deepEqual(h.writes, []);
  h.click('confirm-custom');
  await tick();
  const state = h.state();
  assert.deepEqual([state.schema, state.cupGameId, state.scene.gameId], ['custom/5', game, game]);
  assert.deepEqual(h.writes, [v2]);
  assert.equal(h.data.get(v1), prior);
  assert.deepEqual(h.packages.at(-1), ['sandbox-editor', ...sandboxRunPackages(state)]);
  const count = h.packages.length;
  h.data.set(v1, 'independent legacy write');
  h.win.dispatchEvent(Object.assign(new Event('storage'), { key: v1 }));
  await tick();
  h.click(game === G1c ? 'cup-serve' : 'pantheon-lock');
  await tick();
  assert.equal(h.state().revision, 1);
  assert.equal(h.packages.length, count);
  assert.deepEqual(h.writes, [v2, v2]);
  assert.equal(h.host.safeForUpdate(), false);
});

for (const mix of [false, true]) test('continues custom/' + (mix ? 4 : 3) + ' without migration', async t => {
  const state = trial(P1, mix ? { schema: 'custom/4', rules: 'sandbox-job-mix/1', jobCatalog: 'traveler-jobs/1',
    loot: { jobIds: ['warrior'], includeLocal: false } } : {});
  const h = await harness(t, { [v1]: bytes(state) }, '');
  assert.deepEqual(h.packages, [['sandbox-editor', 'table-cup-v1']]);
  assert.deepEqual(h.writes, []);
  h.click('cup-serve');
  await tick();
  assert.deepEqual(h.writes, [v1]);
  assert.deepEqual(h.state(), dispatchCustom(state, ['mg-drink', 'keeper']));
  h.data.set(v2, bytes(modern()));
  await h.host.refresh(undefined, { persisted: true });
  assert.match(h.bands.innerHTML, /pantheon-table/);
  assert.deepEqual(h.packages.at(-1), ['sandbox-editor', 'table-kiln-cup-duel']);
});

for (const bad of ['{', bytes(modern()).replace('custom/5', 'custom/7')]) test('protected v2 refuses replacement ' + bad.slice(0, 5), async t => {
  const h = await harness(t, { [v1]: bytes(trial()), [v2]: bad });
  assert.match(h.bands.innerHTML, /protected from replacement/);
  h.click('start-custom');
  h.click('confirm-custom');
  assert.equal(h.modal.open, false);
  const slot = await openCustomSlot(h.storage);
  assert.equal(await slot.commit(modern(), null, null, { replace: true }), 'recovery');
  assert.deepEqual(h.writes, []);
});

test('clean Settings allows updates but blocks leaving, edited drafts block both updates and auto-leave', async t => {
  const h = await harness(t);
  h.click('settings');
  assert.equal(h.host.safeForUpdate(), true);
  assert.equal(h.host.canLeave(), false);
  h.click('close-sheet');
  assert.equal(h.covers.at(-1), false);
  h.choose(G1c);
  assert.equal(h.host.safeForUpdate(), false);
  assert.deepEqual(h.writes, []);
});

test('only a known damaged v1 journal offers a confirmed recovery', async t => {
  const prior = bytes(trial()).replace('0-1-2-3', 'invalid');
  const h = await harness(t, { [v1]: prior });
  h.click('start-custom');
  assert.equal(h.modal.dataset.sheet, 'replace-custom');
  assert.deepEqual(h.writes, []);
  h.click('confirm-custom');
  await tick();
  assert.equal(h.state().schema, 'custom/5');
  assert.deepEqual(h.writes, [v2]);
  assert.equal(h.data.get(v1), prior);
});

test('a mixed playtest restarts with the original version and a fresh identity', async t => {
  const h = await harness(t);
  h.choose(G1c);
  h.click('mix-enabled', { mixSetting: 'enabled' });
  h.click('play-now', { playPrinting: P1 });
  await tick();
  const before = h.state();
  assert.equal(before.schema, 'custom/6');
  h.click('mg-forfeit');
  h.click('cup-confirm-leave');
  await tick();
  assert.match(h.bands.innerHTML, /cup-again/);
  h.click('cup-again');
  h.click('confirm-custom');
  await tick();
  const after = h.state();
  assert.notEqual(after.runId, before.runId);
  assert.notEqual(after.seed, before.seed);
  assert.deepEqual([after.schema, after.cupGameId, after.revision, after.loot], ['custom/6', G1c, 0, before.loot]);
  assert.deepEqual(h.writes, [v2, v2, v2]);
});

function presentation(t, overrides = {}) {
  const { root } = surface();
  const scope = createMountScope();
  let route = 'custom', cancelled = 0, disposed = 0;
  const calls = [];
  const table = mountSandboxTable({ root, signal: scope.signal, locale: () => 'en', route: () => route,
    mount({ host, audio }) {
      assert.equal(host.kind, 'sandbox');
      assert.equal(typeof audio.play, 'function');
      return {
        capture: () => Symbol('capture'),
        async publish(publication) { calls.push(publication); return true; },
        cancel() { cancelled++; }, dispose() { disposed++; },
      };
    }, ...overrides });
  scope.own(table.dispose);
  t.after(scope.abort);
  return { table, calls, leave() { route = 'camp'; }, dispose: scope.abort, counts: () => [cancelled, disposed] };
}

for (const gameId of ['forge-overheat/1', 'dwarven-vein-dig/1', 'dwarven-vein-dig/2', G1c, G2c]) {
  test(gameId + ' uses Sandbox context and publishes only the saved public result', t => {
    const { table, calls } = presentation(t);
    const state = gameId === G2c ? modern() : trial('minigame/' + gameId.replace('/', '/v'));
    const host = table.context(state);
    assert.equal(host.kind, 'sandbox');
    assert.equal(host.printing.gameId, gameId);
    assert.equal(!!host.cinema, gameId === G2c);
    const action = ['mg-forfeit'], next = dispatchCustom(state, action);
    const html = customMarkup(next, customModel(next, 'en'), { page: 0, host });
    assert.match(html, /-again"/);
    assert.match(html, /-picker"/);
    assert.doesNotMatch(html, /simulated prizes/i);
    for (const status of ['failed', 'stale', 'recovery']) {
      table.publish(next, table.capture(state, action), status);
    }
    const turn = table.capture(state, action);
    assert.deepEqual(calls, []);
    table.publish(next, turn, 'saved', []);
    table.publish(next, turn, 'saved', []);
    assert.equal(calls.length, 1);
    const [event] = calls;
    assert.equal(event.revision, 1);
    assert.equal(event.cinemaAllowed, gameId === G2c);
    assert.equal(event.beforePublic.view, state.scene.view);
    assert.equal(event.afterPublic.receipt, next.minigameReceipt);
    assert.equal(event.afterPublic.deck, undefined);
  });
}

test('mismatched run, revision, route and disposed turns never publish', t => {
  const h = presentation(t), state = modern(), action = ['mg-cup-lock'];
  const next = dispatchCustom(state, action);
  for (const change of [{ runId: 'other' }, { revision: 2 }]) {
    h.table.publish({ ...next, ...change }, h.table.capture(state, action), 'saved');
  }
  const turn = h.table.capture(state, action);
  h.leave();
  h.table.publish(next, turn, 'saved');
  h.dispose();
  h.table.publish(next, turn, 'saved');
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.counts(), [4, 1]);
});

test('failed optional import falls back to a playable three-cup board without replay', async t => {
  let imports = 0, fallback = 0;
  const { table } = presentation(t, { mount: undefined,
    loadCinema: async () => { imports++; throw new Error('offline'); },
    fallback: () => { fallback++; } });
  table.cold(trial());
  assert.equal(imports, 0);
  const state = modern();
  table.cold(state);
  await tick();
  assert.deepEqual([imports, fallback], [1, 1]);
  const host = table.context(state);
  const html = customMarkup(state, customModel(state, 'en'), { page: 0, host });
  assert.doesNotMatch(html, /data-cinema/);
  assert.match(html, /pantheon-lock/);
  assert.match(html, /No XP/);
});

test('failed Pantheon save leaves the old view playable and retries one command', async t => {
  const state = modern();
  const h = await harness(t, { [v2]: bytes(state) }, '');
  const write = h.storage.setItem;
  h.storage.setItem = () => { throw new Error('quota'); };
  h.click('pantheon-lock');
  await tick();
  assert.match(h.bands.innerHTML, /pantheon-lock/);
  assert.equal(h.data.get(v2), bytes(state));
  h.storage.setItem = write;
  h.click('pantheon-lock');
  await tick();
  assert.deepEqual(h.writes, [v2]);
  assert.deepEqual(h.state(), dispatchCustom(state, ['mg-cup-lock']));
});

test('a new nonce invalidates a confirmation even when the snapshot is unchanged', async t => {
  const prior = bytes(trial());
  const h = await harness(t, { [v1]: prior });
  h.click('start-custom');
  assert.equal(h.modal.open, true);
  h.data.set(v1, prior.replace('0-1-2-3', '1-2-3-4'));
  h.win.dispatchEvent(Object.assign(new Event('storage'), { key: v1 }));
  await tick();
  assert.equal(h.modal.open, false);
  h.click('confirm-custom');
  assert.deepEqual(h.writes, []);
});

test('a protected v2 arriving during confirmation takes precedence and clears the dialog', async t => {
  const h = await harness(t, { [v1]: bytes(trial()) });
  h.click('start-custom');
  h.data.set(v2, '');
  h.win.dispatchEvent(Object.assign(new Event('storage'), { key: v2 }));
  await tick();
  assert.equal(h.modal.open, false);
  assert.match(h.bands.innerHTML, /protected from replacement/);
  h.click('start-custom');
  h.click('confirm-custom');
  assert.deepEqual(h.writes, []);
  h.data.delete(v2);
  h.win.dispatchEvent(Object.assign(new Event('storage'), { key: null }));
  await tick();
  assert.match(h.bands.innerHTML, /resume-custom/);
});

test('practice picker, pool and translated lane use the same creation ticket', async t => {
  const h = await harness(t);
  h.click('select-practice-encounter', { selectLane: 'practice-encounter' });
  await h.host.refresh(undefined, { ui: { expandedKeys: ['expert'] } });
  assert.ok(h.bands.innerHTML.includes('data-play-printing="' + P2 + '"'));
  assert.ok(h.bands.innerHTML.includes('<option value="' + P2 + '"'));
  h.click('encounter-details', { encounterDetails: P2 });
  assert.match(h.modal.innerHTML, /No XP/);
  assert.doesNotMatch(h.modal.innerHTML, /Earn XP/);
  h.click('close-sheet');
  h.choose(G1c);
  assert.deepEqual(h.writes, []);
  h.click('settings');
  h.click('lang-zh');
  assert.ok(h.bands.innerHTML.includes('data-play-printing="' + P1 + '"'));
  assert.ok(h.bands.innerHTML.includes('<option value="' + P1 + '"'));
  assert.equal(h.bands.innerHTML.includes(P2), false);
  assert.deepEqual(h.packages, [['sandbox-editor']]);
  assert.equal(h.data.has(v2), false);
});

test('empty Sandbox discovery skips the coordinator, persisted refresh still opens it', async t => {
  const opens = [];
  const win = Object.assign(new Element(), {
    matchMedia: () => new Element(), localStorage: { getItem: () => null },
  });
  const doc = win.document = Object.assign(new Element(), { defaultView: win, documentElement: {},
    createElement: () => new Element(), createElementNS: () => new Element() });
  const indexedDB = { open(name) { opens.push(name); throw new Error('Coordinator unavailable'); } };
  for (const [name, value] of Object.entries({ window: win, document: doc, indexedDB })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
  }
  const scope = createMountScope();
  t.after(scope.abort);
  const root = Object.assign(new Element(), { ownerDocument: doc });
  for (const key of ['.bands', '.notice', '.inspector', '.save-conflict', '.worlds-sheet', '[data-testid="story-live"]']) {
    root.nodes.set(key, Object.assign(new Element(), { ownerDocument: doc }));
  }
  for (const id of ['try-deck', 'practice-encounter', 'build-route']) {
    root.querySelector('.bands').nodes.set('[data-control="play-' + id + '"]', new Element());
  }
  const route = { hash: '#sandbox', routeKey: 'custom#sandbox' };
  const host = await mountHost({ root, scope, route, navigate() {} });
  assert.deepEqual(opens, []);
  await host.refresh(route, { persisted: true });
  assert.deepEqual(opens, ['sgstory.save-coordinator']);
});

test('Pantheon table context follows the current Sandbox pool and locale', t => {
  const scope = createMountScope();
  t.after(scope.abort);
  let lang = 'en';
  const root = { ownerDocument: { defaultView: new EventTarget() } };
  const table = mountSandboxTable({ root, signal: scope.signal, locale: () => lang,
    mount: () => ({ cancel() {}, dispose() {} }) });
  scope.own(table.dispose);
  const state = { scene: { gameId: G2c }, pool: { normal: [], elite: [], event: [P2], boss: [] } };
  assert.equal(table.context(state).poolLine, 'Current pool · Normal 0 · Elite 0 · Event 1 · Boss 0');
  lang = 'zh';
  assert.equal(table.context(state).poolLine, '当前池 · 普通 0 · 精英 0 · 事件 1 · 首领 0');
});
