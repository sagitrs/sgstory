import assert from 'node:assert/strict';
import test from 'node:test';
import { createMountScope } from '../../src/ui/mount-scope.js';
import { releasePanelModel } from '../../src/ui/release-panel.js';
import { GAME_SOUND_KEY } from '../../src/ui/audio-bus.js';
import { COMBAT_PACE_KEY } from '../../src/ui/combat-pace.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { PANTHEON_SOUND_KEY } from '../../src/ui/pantheon-audio.js';
import { TAVERN_KEY } from '../../src/ui/tavern-storage.js';
import { TRAVELER_PERSONA_KEY } from '../../src/ui/traveler-persona.js';

const allowed = new Set([TAVERN_KEY, LOCALE_KEY, GAME_SOUND_KEY, PANTHEON_SOUND_KEY, TRAVELER_PERSONA_KEY, COMBAT_PACE_KEY]);
const foreign = ['worlds', 'custom', 'run', 'kiln', 'worlds.shard'].map(name => `sgstory.${name}.v1`);
const turn = () => new Promise(resolve => setImmediate(resolve));

class Element {
  get firstChild() { return this.innerHTML ? this : null; }
  dataset = {};
  style = {};
  listeners = new Map();
  open = false;
  innerHTML = '';
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  emit(type, event = {}) {
    for (const fn of [...this.listeners.get(type) ?? []]) fn(event);
  }
  get count() { return [...this.listeners.values()].reduce((n, set) => n + set.size, 0); }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { x: 0, y: 0, width: 60, height: 60 }; }
  setAttribute() {}
  removeAttribute() {}
  getAttribute() { return null; }
  hasAttribute(key) { return key === 'data-checking' && 'checking' in this.dataset; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  replaceChildren() { this.innerHTML = ''; }
  appendChild() {}
  remove() {}
  focus() {}
  contains() { return true; }
  animate() { return { cancel() {} }; }
}

// Exercise the real Tavern codec, admission and save logic. The asynchronous
// request and transaction boundaries are the only simulated IDB behavior.
function coordinator(log, onRead) {
  let meta;
  const db = {
    close() {},
    transaction() {
      const tx = { objectStore: () => ({
        get(key) {
          log.push(key);
          onRead();
          const request = { result: meta };
          queueMicrotask(() => { request.onsuccess?.(); tx.oncomplete(); });
          return request;
        },
        put(next, key) { log.push(key); meta = next; },
      }) };
      return tx;
    },
  };
  return { open() {
    const request = { result: db };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
}

export function harness(t) {
  const log = [], writes = [], timers = new Set(), data = new Map(), contexts = [], audio = [];
  const win = new Element(), doc = new Element(), motion = new Element();
  const root = new Element(), page = new Element(), modal = new Element(), main = new Element(), live = new Element();
  const targets = [win, doc, motion, root, modal];
  const storage = {
    getItem(key) { log.push(key); return data.get(key) ?? null; },
    setItem(key, value) { log.push(key); writes.push(key); data.set(key, value); },
  };
  Object.assign(win, { localStorage: storage, document: doc, matchMedia: () => motion });
  Object.assign(doc, { documentElement: {}, defaultView: win,
    createElement: () => Object.assign(new Element(), { ownerDocument: doc }) });
  root.ownerDocument = doc;
  modal.querySelector = selector => selector === 'button' ? new Element() : null;
  const rail = new Element();
  rail.getBoundingClientRect = () => ({ x: 0, y: 600, width: 350, height: 90 });
  root.querySelector = selector => selector.includes('rail') || selector.includes('tarot') ? rail : ({ '#tavern-page': page, '#tavern-sheet': modal, '.tavern-live': live })[selector] ?? main;
  page.querySelector = selector => selector === 'main' ||
    (selector === '[data-pantheon][data-cinema]' && page.innerHTML.includes('data-cinema')) ? main : null;
  main.dataset.keeperPose = 'calm';
  main.querySelector = () => new Element();
  class AudioContext {
    constructor() { audio.push('open'); }
    createGain() { return { gain: {}, connect() {}, disconnect() {} }; }
    createDynamicsCompressor() {
      return { threshold: {}, knee: {}, ratio: {}, attack: {}, release: {}, connect() {}, disconnect() {} };
    }
    resume() { this.state = 'running'; }
    close() { audio.push('close'); }
  }
  const scope = createMountScope();
  t.after(() => scope.abort());
  let readStarted;
  const globals = { window: win, document: doc, matchMedia: win.matchMedia, AudioContext,
    indexedDB: coordinator(log, () => readStarted?.()), setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); } };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
  const click = (control, dataset = {}) => {
    const target = Object.assign(new Element(), { dataset: { control, ...dataset }, closest: s => s === '[data-control]' ? target : null });
    root.emit('click', { target, isTrusted: true });
  };
  const route = { mode: 'tavern', hash: '', routeKey: 'entry' };
  const options = { root, scope, route, publishContext: model => contexts.push(model) };
  async function mount(overrides = {}) {
    const { mountHost } = await import('../../src/ui/tavern-app.js');
    const navigate = href => host.refresh({ ...route, hash: new URL(href, 'https://example.org').hash });
    const host = await mountHost({ ...options, navigate, ...overrides });
    return host;
  }
  function clean() {
    for (const target of targets) assert.equal(target.count, 0);
    assert.equal(timers.size, 0);
    assert.ok(!writes.includes(PANTHEON_SOUND_KEY));
    assert.deepEqual(log.filter(key => !allowed.has(key)), []);
  }
  const nextRequest = () => new Promise(resolve => { readStarted = resolve; });
  return { writes, mount, nextRequest, win, doc, root, modal, page, scope, audio, timers, log, contexts, click, clean, data };
}

if (import.meta.main) {
test('Tavern module import and trusted template preparation leave the document and storage alone', async t => {
  const h = harness(t);
  const app = await import('../../src/ui/tavern-app.js');
  assert.equal(app.HOST_MODE, 'tavern');
  assert.deepEqual(app.HOST_STYLES, ['main', 'worlds', 'minigame', 'tavern', 'lifecycle', 'context']
    .map(name => './src/ui/styles/' + name + '.css'));
  assert.match(app.createHostTemplate(), /tavern-page[\s\S]+tavern-sheet[\s\S]+tavern-live/);
  assert.deepEqual(h.log, []);
  assert.deepEqual(h.audio, []);
  h.clean();
});

test('Tavern shares canonical preferences and ignores other games’ storage events', async t => {
  const h = harness(t);
  const host = await h.mount();
  h.click('settings');
  h.click('pace-fast', { paceChoice: 'fast' });
  h.click('persona-female', { personaChoice: 'female' });
  h.click('lang-zh');
  assert.equal(h.data.get(COMBAT_PACE_KEY), 'fast');
  assert.equal(h.data.get(TRAVELER_PERSONA_KEY), 'female');
  assert.equal(h.data.get(LOCALE_KEY), 'zh');
  h.click('tavern-close');
  h.click('play-2');
  h.click('job-confirm');
  await turn();
  h.click('pantheon-sound');
  assert.equal(h.data.get(GAME_SOUND_KEY), '0');
  const count = h.log.length;
  for (const key of foreign) h.win.emit('storage', { key, storageArea: h.win.localStorage });
  assert.equal(h.log.length, count);
  for (const key of [COMBAT_PACE_KEY, TRAVELER_PERSONA_KEY, GAME_SOUND_KEY]) {
    h.win.emit('storage', { key, storageArea: h.win.localStorage });
  }
  assert.deepEqual(h.log.slice(count), [COMBAT_PACE_KEY, TRAVELER_PERSONA_KEY, GAME_SOUND_KEY]);
  host.dispose();
  h.clean();
});

test('Pantheon honors legacy mute until the player sets the shared sound preference', async t => {
  const h = harness(t);
  h.data.set(PANTHEON_SOUND_KEY, '0');
  const host = await h.mount();
  h.click('play-2');
  h.click('job-confirm');
  await turn();
  assert.match(h.page.innerHTML, /data-control="pantheon-sound"[^>]*aria-pressed="false"/);
  assert.equal(h.data.has(GAME_SOUND_KEY), false);
  const notify = () => h.win.emit('storage', { key: PANTHEON_SOUND_KEY, storageArea: h.win.localStorage });
  let count = h.log.length;
  notify();
  assert.deepEqual(h.log.slice(count), [GAME_SOUND_KEY, PANTHEON_SOUND_KEY]);
  h.click('pantheon-sound');
  assert.equal(h.data.get(GAME_SOUND_KEY), '1');
  assert.equal(h.data.get(PANTHEON_SOUND_KEY), '0');
  count = h.log.length;
  notify();
  assert.deepEqual(h.log.slice(count), [GAME_SOUND_KEY]);
  host.dispose();
  h.clean();
});

test('Tavern registers offline packages on mount and when entering or leaving a table', async t => {
  const h = harness(t), runs = [];
  const host = await h.mount({ release: { offline: { setRun: keys => runs.push(keys) } } });
  const lobby = ['tavern', 'tavern-lobby'];
  assert.deepEqual(runs, [lobby]);
  h.click('play-1');
  h.click('job-rogue');
  h.click('job-confirm');
  await turn();
  const forge = [...lobby, 'table-forge-overheat'];
  assert.deepEqual(runs, [lobby, forge]);
  h.click('settings');
  h.click('tavern-back');
  await turn();
  assert.deepEqual(runs, [lobby, forge], 'a saved active table still needs its package');
  h.click('play-1');
  await turn();
  h.click('mg-forfeit');
  h.click('forge-confirm-leave');
  await turn();
  assert.deepEqual(runs, [lobby, forge, lobby]);
  host.dispose();
  h.clean();
});

test('only Settings over the idle lobby permits updates while still blocking navigation', async t => {
  const h = harness(t);
  const { mountPresentationLife } = await import('../../src/ui/presentation-life.js');
  const life = mountPresentationLife({ root: h.root, signal: h.scope.signal });
  const host = await h.mount({ life });
  h.click('settings');
  assert.equal(h.modal.dataset.sheet, 'preferences');
  assert.equal(host.canLeave(), false);
  assert.equal(host.safeForUpdate(), true);
  life.setCovered('transition', true);
  assert.equal(host.safeForUpdate(), false);
  life.setCovered('transition', false);
  assert.equal(host.safeForUpdate(), true);
  h.click('tavern-close');
  h.click('rules-1');
  assert.equal(h.modal.dataset.sheet, 'tavern-rules');
  assert.equal(host.safeForUpdate(), false);
  h.click('tavern-close');
  h.click('play-1');
  h.click('job-confirm');
  await turn();
  assert.equal(host.safeForUpdate(), false);
  h.click('settings');
  assert.equal(h.modal.dataset.sheet, 'preferences');
  assert.equal(host.safeForUpdate(), false);
  host.dispose();
  h.clean();
});

test('lobby safety, release packages, modal coverage and Camp interception follow mount lifetime', async t => {
  const h = harness(t), routes = [], bindings = [];
  const release = {
    panelModel(options) {
      return releasePanelModel({ ...options, buildId: 'a'.repeat(40) + '-' + 'b'.repeat(64),
        tables: options.tables.map(row => ({ ...row, state: 'missing', bytes: 123 })) });
    },
    bindPanel(element, { signal }) {
      assert.equal(element, h.modal);
      assert.equal(signal, h.scope.signal);
      bindings.push('open');
      return { dispose: () => bindings.push('close') };
    },
  };
  const host = await h.mount({ release, navigate: (...args) => routes.push(args) });
  assert.equal(host.snapshotUI().routeKey, 'entry');
  assert.equal(host.safeForUpdate(), true);
  h.root.emit('pointerdown', { pointerId: 1 });
  assert.equal(host.canLeave(), false);
  assert.equal(host.safeForUpdate(), false);
  h.win.emit('pointerup', { pointerId: 1 });
  h.doc.hidden = true;
  assert.equal(host.safeForUpdate(), false);
  h.doc.hidden = false;
  h.click('settings');
  assert.equal(h.root.dataset.lifeState, 'covered');
  assert.equal(host.canLeave(), false);
  assert.equal(host.safeForUpdate(), true);
  for (const name of ['forge-overheat', 'kiln-cup-duel', 'dwarven-vein-dig']) {
    assert.ok(h.modal.innerHTML.includes('table-' + name));
  }
  const link = { getAttribute: () => './worlds.html#camp', hasAttribute: () => false };
  const event = { button: 0, target: { closest: s => s === 'a[href]' ? link : null }, preventDefault() {} };
  h.root.emit('click', { ...event, ctrlKey: true });
  assert.equal(routes.length, 0);
  h.root.emit('click', event);
  assert.deepEqual(routes, [['./worlds.html#camp', { returnToCamp: true }]]);
  assert.deepEqual(bindings, ['open', 'close']);
  assert.equal(h.root.dataset.lifeState, 'active');
  assert.equal(host.safeForUpdate(), true);
  h.click('play-1');
  h.click('job-confirm');
  assert.equal(host.canLeave(), false);
  await turn();
  assert.ok(h.data.has(TAVERN_KEY));
  assert.equal(host.canLeave(), true);
  assert.equal(host.safeForUpdate(), false);
  h.click('mg-forfeit');
  assert.equal(host.canLeave(), false);
  h.click('tavern-close');
  h.click('settings');
  h.click('tavern-back');
  await turn();
  assert.equal(host.safeForUpdate(), false, 'a resumable table still blocks updates');
  const started = h.nextRequest();
  const read = host.refresh();
  // Dispose between the coordinator request and the slot reread.
  await started;
  host.dispose();
  const count = h.log.length;
  await read;
  assert.equal(h.log.length, count);
  h.clean();
});

test('only Tavern navigation can interrupt a published Pantheon cinematic', async t => {
  const h = harness(t);
  await import('../../src/ui/table-cinema.js');
  const host = await h.mount();
  const lobby = { mode: 'tavern', hash: '' };
  const camp = { mode: 'worlds', hash: '#camp' };
  function checkGates(allowLobby) {
    assert.equal(host.canLeave(lobby), allowLobby);
    assert.equal(host.canLeave(camp), false);
    assert.equal(host.canLeave(), false);
    assert.equal(host.safeForUpdate(), false);
  }
  h.click('play-2');
  h.click('job-confirm');
  await turn();
  h.click('settings');
  checkGates(false);
  h.click('tavern-close');
  h.click('pantheon-lock');
  checkGates(false);
  await turn();
  assert.ok('cinemaMasked' in h.page.dataset);
  checkGates(true);
  h.root.emit('pointerdown', { pointerId: 1 });
  checkGates(false);
  h.win.emit('pointerup', { pointerId: 1 });
  checkGates(true);
  await host.refresh(lobby);
  assert.ok(!('cinemaMasked' in h.page.dataset));
  assert.match(h.page.innerHTML, /data-action="resume"/);
  host.dispose();
  h.clean();
});

test('Pantheon keeps hidden cups out of context and releases choreography, timers and audio on abort', async t => {
  const h = harness(t);
  const host = await h.mount();
  h.click('play-2');
  h.click('job-confirm');
  await turn();
  assert.equal(h.timers.size, 1, 'only the idle deadline remains');
  const before = h.contexts.at(-1);
  assert.deepEqual(before.right.lines, ['Traveler 0/13 · Keeper 0/15']);
  h.click('pantheon-lock');
  assert.equal(host.canLeave(), false);
  await turn();
  assert.ok('cinemaMasked' in h.page.dataset);
  assert.equal(host.canLeave(), false);
  assert.equal(host.safeForUpdate(), false);
  assert.equal(h.contexts.at(-1), before);
  assert.deepEqual(h.audio, ['open']);
  const count = h.log.length;
  for (const key of foreign) h.win.emit('storage', { key });
  assert.equal(h.log.length, count);
  h.scope.abort();
  host.dispose();
  host.dispose();
  h.win.emit('storage', { key: null });
  h.win.emit('pageshow', { persisted: true });
  await host.refresh();
  assert.equal(h.log.length, count);
  assert.deepEqual(h.audio, ['open', 'close']);
  h.clean();
});

test('a cold #table replay shows the revealed round while the new cups remain covered', async t => {
  const h = harness(t);
  const { openCup } = await import('../fixtures/tavern.js');
  const { tavernCodec } = await import('../../src/ui/tavern-storage.js');
  h.data.set(TAVERN_KEY, tavernCodec.encode(openCup({ seed: 0,
    commands: [['mg-cup-lock'], ['mg-cup-take', '0'], ['mg-cup-lock']] })));
  const host = await h.mount({ route: { mode: 'tavern', hash: '#table', routeKey: 'resume' } });
  const model = h.contexts.at(-1);
  assert.deepEqual(model.right.lines, ['Traveler 1/13 · Keeper 6/15', 'Recap · Traveler 1 · Keeper 6']);
  assert.doesNotMatch(JSON.stringify(model), /slot|tray|seed|tableId|commands|faces|ares/i);
  assert.equal(host.safeForUpdate(), false);
  host.dispose();
  h.clean();
});

test('Saboteur context contains face-up intent and feedback without hidden veins', async t => {
  const h = harness(t);
  const host = await h.mount();
  h.click('play-3');
  await turn();
  const model = h.contexts.at(-1);
  assert.equal(model.host, 'tavern');
  assert.match(model.left.lines.join(' '), /Practice job.*Saboteur Duel.*Only Tavern records/);
  assert.match(model.right.lines[1], /^Enemy Intent · /);
  assert.doesNotMatch(JSON.stringify(model), /Gold Vein|Minor Ore|Cave-in|seed|tableId|cells|commands/);
  const count = h.log.length;
  for (const key of foreign) h.win.emit('storage', { key });
  assert.equal(h.log.length, count);
  host.dispose();
  h.clean();
});
}
