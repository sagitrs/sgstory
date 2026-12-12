import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { setImmediate as settled } from 'node:timers/promises';
import { START_HREF, resolveArcEntry, resolveWorldsEntry } from '../../src/ui/portal-routes.js';
import { createTraveler, travelerTowerView } from '../../src/engine/traveler-run.js';
import { worldsTowerCodec, WORLDS_SAVE_KEY } from '../../src/ui/tower-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
export { WORLDS_SAVE_KEY, travelerCarryKey, worldsTravelerCodec } from '../../src/ui/traveler-storage.js';
import { start, embark, select } from '../fixtures/tower-policy.js';

test('only start and empty fragments opt into quick start or pending resume', () => {
  assert.equal(START_HREF, './worlds.html#start');
  for (const identity of ['no-traveler', 'ready', 'away', 'recovery']) for (const pending of [true, false]) {
    for (const hash of ['', '#start', '#camp', '#camp/return/a-1/4', '#portal/chronicle', '#portal/echo', '#start/', '#sandbox']) {
      const original = resolveWorldsEntry({ hash, storyRecovery: identity === 'recovery',
        storyAway: identity === 'away', hasStory: identity === 'ready' });
      const start = !hash || hash === '#start';
      const expected = start && identity === 'no-traveler' ? { kind: 'start' } :
        start && pending && identity === 'ready' ? { kind: 'resume-story' } : original;
      assert.deepEqual(resolveArcEntry({ hash, identity, pending }), expected);
    }
  }
});

// Import the actual entrypoint with a minimal event surface and module
// doubles. No test hooks are installed in the controller or connector.
export let arc, waitForSaveTurn, openWorldsTravelerSlot;
const arcRoot = JSON.stringify({ snapshot: JSON.stringify({ schema: 'worlds/9' }) });
let serial = 0;
async function mount(t, { raw = null, pending = null, enabled = true, coordinator = true, legacy = false } = {}) {
  const writes = [], commits = [], quotes = [];
  const elements = new Map();
  const doc = new EventTarget();
  function element() {
    return Object.assign(new EventTarget(), {
      ownerDocument: doc, textContent: '', style: {}, dataset: {}, classList: { add() {} }, open: false,
      append() {}, setAttribute() {}, removeAttribute() {}, toggleAttribute() {}, focus() {},
      close() { this.open = false; }, showModal() { this.open = true; },
      querySelector: key => elements.get(key) ?? null, querySelectorAll: () => [], contains: () => true,
      matches: () => false, closest(selector) {
        if (selector === '[data-arc-action]' && this.dataset.arcAction) return this;
        if (selector === '[data-control]' && this.dataset.control) return this;
        return null;
      },
    });
  }
  for (const id of ['#game', '.bands', '.notice', '.climb-aim', '.inspector', '.worlds-sheet', '.save-conflict',
    '.hamlet-bridge', '[data-testid="story-live"]']) elements.set(id, element());
  const root = elements.get('#game'), bands = elements.get('.bands');
  const location = { hash: '#start' };
  let locale = 'en';
  function install(bytes, lang = locale) {
    raw = bytes;
    locale = lang;
    window.dispatchEvent(Object.assign(new Event('storage'), { key: null }));
  }
  const storage = {
    getItem: key => key === WORLDS_SAVE_KEY ? raw : key === LOCALE_KEY ? locale : null,
    setItem(key, data) { writes.push(key); raw = data; },
  };
  const window = Object.assign(new EventTarget(), { localStorage: storage, indexedDB: {}, matchMedia: () => new EventTarget() });
  Object.assign(doc, { defaultView: window, documentElement: {}, createElement: element,
    createElementNS: element, querySelector: root.querySelector });
  const history = { replaceState(a, b, url) { location.hash = new URL(url, 'https://example.org').hash; } };
  Object.assign(globalThis, { location, history, document: doc, window });
  t.after(() => { for (const k of ['location', 'history', 'document', 'window']) delete globalThis[k]; });
  const makeState = (campaignId = 'arc-fixture', revision = 12) => ({
    schema: 'worlds/9', mode: 'arc', campaignId, revision, meta: { pending }, actor: createTraveler({ campaignId }),
  });
  const stats = { coordinator, legacy: [], turns: 0, opens: 0, reads: 0, fail: false, generation: null };
  const api = {
    arcTower(s) {
      const tower = travelerTowerView(s.actor);
      return { ...tower, revision: s.revision, activeLeg: pending ? null : select(embark(start())).activeLeg };
    },
    arcPublic: s => ({ campaignId: s.campaignId, revision: s.revision, pending, choices: [],
      recall: { legId: 'leg-1', reason: 'emergency-recall', keepCap: 1, eligibleIds: ['loot'] } }),
    quoteArc(s, intent) {
      quotes.push(intent);
      return { allowed: true, requiresConfirm: intent.type !== 'END_TURN',
        command: { ...intent, campaignId: s.campaignId, revision: s.revision } };
    },
  };
  const actions = {
    start: { kind: 'start', job: 'rogue' },
    ...Object.fromEntries(['pause', 'resume', 'recall'].map(id => [id, { kind: 'local', id }])),
    keep: { kind: 'local', id: 'keep', value: 'loot' }, fake: { kind: 'local', id: 'keep', value: 'forged' },
    submit: { kind: 'submit', intent: { type: 'ARC', op: 'legacy', pairs: [] } },
    end: { kind: 'submit', intent: { type: 'END_TURN' } },
  };
  arc = enabled ? {
    api, presentArc: ({ state, local }) => ({ html: local.dialog ?? (state ? 'saved-' + state.revision : 'start'), actions, vm: null }),
    readArcAction: (screen, key) => screen.actions[key],
    createArcStore(writer) {
      function publish(state) {
        if (stats.fail) return { status: 'failed' };
        writer.setItem(WORLDS_SAVE_KEY, String(state.revision));
        return { status: 'saved', state, facts: [] };
      }
      return {
        invalidate() {},
        inspect(bytes) {
          stats.reads++;
          const tower = legacy && bytes !== null && bytes !== arcRoot;
          return { kind: tower ? 'legacy' : bytes === null ? 'empty' : 'arc', refs: new Map(),
            state: tower ? start() : bytes === null ? null : makeState() };
        },
        async open(admission) {
          stats.opens++;
          assert.deepEqual(admission, { raw, generation: stats.generation });
          return { generation: stats.generation,
            start(init, opts) { commits.push({ init, opts }); return publish(makeState(init.campaignId, 0)); },
            commit(cmd) { commits.push(cmd); return publish(makeState(cmd.campaignId, cmd.revision + 1)); } };
        },
      };
    },
  } : null;
  waitForSaveTurn = async (key, options) => {
    stats.turns++;
    assert.equal(key, WORLDS_SAVE_KEY);
    assert.deepEqual(options, { requireCoordinator: true });
    return { status: stats.coordinator ? 'ready' : 'failed', generation: stats.generation };
  };
  openWorldsTravelerSlot = async () => {
    stats.legacy.push('open');
    return { generation: 0, run: {}, commit() {
      stats.legacy.push('commit');
      return 'stale';
    } };
  };
  const hook = registerHooks({ resolve(specifier, context, next) {
    if (context.parentURL?.includes('/worlds-app.js?') && ['./arc-link.js', './storage.js', './traveler-storage.js'].includes(specifier)) {
      return { url: import.meta.url, shortCircuit: true };
    }
    return next(specifier, context);
  } });
  try { await import('../../src/ui/worlds-app.js?test=' + ++serial); }
  finally { hook.deregister(); }
  await settled();
  function click(id, control = false) {
    const target = element();
    target.dataset[control ? 'control' : 'arcAction'] = id;
    const event = new Event('click', { cancelable: true });
    Object.defineProperties(event, { target: { value: target }, detail: { value: 1 } });
    root.dispatchEvent(event);
  }
  return { install, click, stats, writes, commits, quotes, bands, location, elements };
}

test('dark start remains F20 and a missing coordinator offers retry without a start', async t => {
  const darkPage = await mount(t, { enabled: false });
  assert.match(darkPage.bands.innerHTML, /data-portal-camp="no-traveler"/);
  const offline = await mount(t, { raw: arcRoot, coordinator: false });
  assert.match(offline.bands.innerHTML, /reload-save/);
  assert.equal(offline.stats.reads, 0);
  assert.deepEqual(offline.writes, []);
});

test('empty and legacy discovery and passive restores defer coordination until admission', async t => {
  for (const raw of [null, worldsTowerCodec().encode(start())]) {
    const p = await mount(t, { raw, legacy: raw !== null });
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
    await settled();
    assert.equal(p.stats.turns, 0);
    assert.deepEqual(p.writes, []);
    if (raw === null) {
      p.stats.generation = 7;
      p.click('start');
      await settled();
      assert.equal(p.stats.turns, 1);
      assert.equal(p.stats.opens, 1);
      assert.equal(p.commits.length, 1);
    } else {
      p.click('camp-outfitter', true);
      p.click('traveler-review', true);
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
      await settled();
      assert.equal(p.stats.turns, 0);
      assert.equal(p.elements.get('.worlds-sheet').open, true);
      assert.equal(p.elements.get('.worlds-sheet').dataset.sheet, 'traveler-confirm');
      assert.deepEqual(p.writes, []);
    }
  }
});

test('v9 coordinates discovery once, then revalidates on restore, visibility, storage and commit', async t => {
  const p = await mount(t, { raw: arcRoot });
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
  await settled();
  assert.equal(p.stats.turns, 1);
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  await settled();
  document.dispatchEvent(new Event('visibilitychange'));
  await settled();
  window.dispatchEvent(Object.assign(new Event('storage'), { key: WORLDS_SAVE_KEY }));
  await settled();
  assert.equal(p.stats.turns, 4);
  p.click('end');
  await settled();
  assert.equal(p.stats.turns, 5);
  assert.equal(p.commits.length, 1);
});

test('empty discovery cannot register without a coordinator', async t => {
  const p = await mount(t, { coordinator: false });
  p.click('start');
  await settled();
  assert.match(p.bands.innerHTML, /reload-save/);
  assert.equal(p.stats.opens, 0);
  assert.deepEqual(p.writes, []);
});

test('one durable quick start, pause and resume are local, failed commits retain the hot screen', async t => {
  const p = await mount(t);
  assert.equal(p.bands.innerHTML, 'start');
  assert.equal(p.stats.opens, 0);
  p.click('start');
  p.click('start');
  assert.equal(p.bands.innerHTML, 'start');
  await settled();
  assert.equal(p.commits.length, 1);
  assert.equal(p.commits[0].init.start, 'quick');
  assert.equal(p.commits[0].init.initialJobId, 'rogue');
  assert.deepEqual(p.commits[0].opts, { replace: false });
  p.click('pause');
  assert.equal(p.bands.innerHTML, 'pause');
  p.click('resume');
  p.stats.fail = true;
  p.click('end');
  await settled();
  assert.equal(p.bands.innerHTML, 'saved-0');
  assert.equal(p.writes.length, 1);
  p.stats.fail = false;
  p.click('end');
  await settled();
  assert.equal(p.bands.innerHTML, 'saved-1');
  assert.equal(p.stats.reads, 1);
  assert.equal(p.stats.opens, 1);
});

test('pending choice blocks normal commands and confirm re-quotes', async t => {
  const p = await mount(t, { raw: arcRoot, pending: { kind: 'legacy' } });
  assert.equal(p.location.hash, '');
  p.click('end');
  p.click('submit');
  assert.equal(p.quotes.length, 1);
  assert.equal(p.commits.length, 0);
  p.click('confirm-verb', true);
  await settled();
  assert.equal(p.quotes.length, 2);
  assert.equal(p.commits[0].confirmed, true);
  assert.equal(p.commits[0].revision, 12);
});

test('recall previews without publishing, then returns only eligible spoils', async t => {
  const p = await mount(t, { raw: arcRoot });
  p.click('recall');
  p.click('fake');
  p.click('keep');
  assert.equal(p.bands.innerHTML, 'recall');
  assert.deepEqual(p.writes, []);
  p.click('recall');
  await settled();
  assert.deepEqual(p.commits, [{ type: 'RETURN', campaignId: 'arc-fixture', revision: 12, legId: 'leg-1',
    reason: 'emergency-recall', keptIds: ['loot'], confirmed: true }]);
});

test('legacy safe boundary projects at camp with no promotion write', async t => {
  const p = await mount(t, { raw: worldsTowerCodec().encode(start()), legacy: true });
  assert.equal(p.location.hash, '#camp');
  assert.match(p.bands.innerHTML, /data-portal-camp="ready"/);
  assert.equal(p.stats.opens, 0);
  assert.deepEqual(p.writes, []);
});

test('changed generation refuses admission even with identical root bytes', async t => {
  const p = await mount(t, { raw: arcRoot });
  p.stats.generation = 5;
  p.click('end');
  await settled();
  assert.equal(p.elements.get('.save-conflict').open, true);
  assert.equal(p.stats.opens, 0);
  assert.deepEqual(p.writes, []);
});

test('warm legacy discovery updates camp and locale without coordinator access', async t => {
  const p = await mount(t, { legacy: true });
  assert.equal(p.bands.innerHTML, 'start');
  p.install(worldsTowerCodec().encode(start()), 'zh-CN');
  await settled();
  assert.equal(document.documentElement.lang, 'zh-CN');
  assert.match(p.bands.innerHTML, /data-portal-camp="ready"/);
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('hashchange'));
  await settled();
  assert.equal(p.stats.turns, 0);
  assert.equal(p.stats.opens, 0);
  assert.deepEqual(p.stats.legacy, []);
  assert.deepEqual(p.writes, []);
});

test('legacy job switch reaches slot commit directly and surfaces its conflict', async t => {
  const p = await mount(t, { raw: worldsTowerCodec().encode(start()), legacy: true });
  for (const id of ['camp-outfitter', 'traveler-review', 'traveler-confirm']) p.click(id, true);
  await settled();
  assert.deepEqual(p.stats.legacy, ['open', 'commit']);
  assert.equal(p.stats.turns, 0);
  assert.equal(p.elements.get('.save-conflict').open, true);
});

test('both transitions across v9 and recovery from coordinator failure require admission', async t => {
  const legacy = worldsTowerCodec().encode(start());
  const p = await mount(t, { raw: legacy, legacy: true });
  p.install(arcRoot);
  await settled();
  assert.equal(p.stats.turns, 1);
  p.stats.coordinator = false;
  p.install(legacy);
  await settled();
  assert.equal(p.stats.turns, 2);
  assert.match(p.bands.innerHTML, /reload-save/);
  p.stats.coordinator = true;
  document.dispatchEvent(new Event('visibilitychange'));
  await settled();
  assert.equal(p.stats.turns, 3);
  assert.match(p.bands.innerHTML, /data-portal-camp="ready"/);
});

test('replacing a legacy camp requires v9 admission before start', async t => {
  const p = await mount(t, { raw: worldsTowerCodec().encode(start()), legacy: true });
  p.stats.generation = 6;
  p.elements.set('#replacement-seed', { value: '' });
  p.click('new-campaign', true);
  p.click('replace-warrior', true);
  await settled();
  assert.equal(p.stats.turns, 1);
  assert.equal(p.stats.opens, 1);
  assert.deepEqual(p.commits[0].opts, { replace: true });
});

test('incoming v9 and minigame events keep the barrier even if storage has already cleared', async t => {
  const p = await mount(t);
  for (const newValue of [arcRoot, '"mg-start"']) {
    window.dispatchEvent(Object.assign(new Event('storage'), { key: WORLDS_SAVE_KEY, newValue }));
    await settled();
  }
  assert.equal(p.stats.turns, 2);
  assert.deepEqual(p.writes, []);
});
