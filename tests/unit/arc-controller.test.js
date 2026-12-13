import test from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../src/engine/arc-run.js';
import { presentArc, readArcAction } from '../../src/ui/arc-presenter.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';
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
const guardKey = 'sgstory.endTurnGuard.v1';
let serial = 0;
export let observeCommit;
function campaign(n, name = 'legacy') {
  const { init, commands } = campaignCase(name);
  return commands.slice(0, n).reduce((state, cmd) => engine.stepArc(state, cmd).state, engine.createArc(init));
}
async function mount(t, { raw = null, pending = null, enabled = true, coordinator = true, legacy = false, real, preference = null } = {}) {
  const writes = [], commits = [], quotes = [];
  const projections = [];
  observeCommit = event => projections.push(event);
  if (real) raw = arcRoot;
  const elements = new Map();
  const doc = new EventTarget();
  function element() {
    return Object.assign(new EventTarget(), {
      ownerDocument: doc, textContent: '', style: {}, dataset: {}, classList: { add() {} }, open: false,
      append() {}, attrs: new Map(), setAttribute(k, v) { this.attrs.set(k, v); },
      getAttribute(k) { return this.attrs.get(k) ?? null; }, removeAttribute(k) { this.attrs.delete(k); },
      toggleAttribute() {}, focus() { doc.activeElement = this; },
      close() { this.open = false; }, showModal() { this.open = true; },
      querySelector: key => elements.get(key) ?? null, querySelectorAll: () => [], contains: () => true,
      matches: () => false, closest(selector) {
        if (selector === '[data-card-id]' && this.dataset.cardId) return this;
        if (selector === '[data-target-id]' && this.dataset.targetId) return this;
        if (selector === '[data-arc-action]' && this.dataset.arcAction) return this;
        if (selector === '[data-control]' && this.dataset.control) return this;
        return null;
      },
    });
  }
  for (const id of ['#game', '.bands', '.notice', '.climb-aim', '.inspector', '.worlds-sheet', '.save-conflict',
    '.hamlet-bridge', '[data-testid="story-live"]']) elements.set(id, element());
  const root = elements.get('#game'), bands = elements.get('.bands');
  for (const key of ['.battle-forecast', '[data-stage-forecast]', '[data-forecast-lane="mechanics"]',
    '.battle-actions [data-control="details"]', '[data-guard-status]', 'h1', '[data-arc-recall-scroll]',
    '[data-control="arc-journey"]', '[data-arc-action="endpoint-deliver"]']) elements.set(key, element());
  const end = element();
  end.dataset.control = 'end-turn';
  end.textContent = 'End turn';
  elements.set('[data-control="end-turn"]', end);
  const location = { hash: '#start' };
  let locale = 'en';
  function install(bytes, lang = locale) {
    raw = bytes;
    locale = lang;
    window.dispatchEvent(Object.assign(new Event('storage'), { key: null }));
  }
  const storage = {
    getItem: key => key === WORLDS_SAVE_KEY ? raw : key === LOCALE_KEY ? locale : key === guardKey ? preference : null,
    setItem(key, data) {
      if (stats.denyPreference && key === guardKey) throw Error('unavailable');
      writes.push(key);
      if (key === guardKey) preference = data;
      else raw = data;
    },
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
    'confirm-recall': { kind: 'local', id: 'recall' },
    'cancel-recall': { kind: 'local', id: 'cancel' },
    ...Object.fromEntries(['pause', 'resume', 'journey', 'recall'].map(id => [id, { kind: 'local', id }])),
    keep: { kind: 'local', id: 'keep', value: 'loot' }, fake: { kind: 'local', id: 'keep', value: 'forged' },
    submit: { kind: 'submit', intent: { type: 'ARC', op: 'legacy', pairs: [] } },
    end: { kind: 'submit', intent: { type: 'END_TURN' } },
  };
  arc = enabled ? {
    api: real ? { ...engine, quoteArc(s, intent) { quotes.push(intent); return engine.quoteArc(s, intent); } } : api,
    presentArc: real ? presentArc : ({ state, local }) => ({ html: local.dialog ?? (state ? 'saved-' + state.revision : 'start'), actions, vm: null }),
    readArcAction: real ? readArcAction : (screen, key) => screen.actions[key],
    createArcStore(writer) {
      function publish(state, receipts = []) {
        if (stats.fail) return { status: 'failed' };
        writer.setItem(WORLDS_SAVE_KEY, String(state.revision));
        return { status: 'saved', state, facts: [], receipts };
      }
      return {
        invalidate() {},
        inspect(bytes) {
          stats.reads++;
          const tower = legacy && bytes !== null && bytes !== arcRoot;
          return { kind: tower ? 'legacy' : bytes === null ? 'empty' : 'arc', refs: new Map(),
            state: tower ? start() : bytes === null ? null : real ?? makeState() };
        },
        async open(admission) {
          stats.opens++;
          assert.deepEqual(admission, { raw, generation: stats.generation });
          return { generation: stats.generation,
            start(init, opts) { commits.push({ init, opts }); return publish(makeState(init.campaignId, 0)); },
            commit(cmd) {
              commits.push(cmd);
              if (!real) return publish(makeState(cmd.campaignId, cmd.revision + 1));
              const result = engine.stepArc(real, cmd);
              if (!stats.fail) real = result.state;
              return publish(result.state, result.receipts);
            } };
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
  // Observe the private, page-local consumer without adding a production event channel.
  const hook = registerHooks({ load(url, context, next) {
    const result = next(url, context);
    if (!url.includes('/worlds-app.js?')) return result;
    return { ...result, source: result.source + `\nimport { observeCommit } from '${import.meta.url}';
      const consume = onArcCommit;
      onArcCommit = event => { observeCommit(event); return consume(event); };` };
  }, resolve(specifier, context, next) {
    if (context.parentURL?.includes('/worlds-app.js?') && ['./arc-link.js', './storage.js', './traveler-storage.js'].includes(specifier)) {
      return { url: import.meta.url, shortCircuit: true };
    }
    return next(specifier, context);
  } });
  try { await import('../../src/ui/worlds-app.js?test=' + ++serial); }
  finally { hook.deregister(); }
  await settled();
  function click(id, control = false, detail = 1, target = control && id === 'end-turn' ? end : element()) {
    target.dataset[control ? 'control' : 'arcAction'] = id;
    const event = new Event('click', { cancelable: true });
    Object.defineProperties(event, { target: { value: target }, detail: { value: detail } });
    root.dispatchEvent(event);
    return target;
  }
  return { install, click, stats, writes, commits, quotes, bands, location, elements, projections, end, element,
    preference: () => preference,
    sync(value) {
      preference = value;
      window.dispatchEvent(Object.assign(new Event('storage'), { key: guardKey }));
    },
    card(id) {
      const target = element();
      target.dataset.cardId = id;
      click('', false, 0, target);
    },
  };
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
  p.click('confirm-recall');
  p.click('journey');
  p.click('recall');
  p.click('fake');
  p.click('keep');
  assert.equal(p.bands.innerHTML, 'recall');
  assert.deepEqual(p.writes, []);
  p.click('confirm-recall');
  p.click('confirm-recall');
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

const escape = () => document.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' }));

test('real unused turn arms in place, ignores repeats, then submits exactly once at 300ms', async t => {
  const p = await mount(t, { real: campaign(0) });
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  const end = (detail = 0) => p.click('end-turn', true, detail);
  end();
  assert.equal(p.end.textContent, 'End anyway\nTake 8');
  assert.equal(p.end.getAttribute('aria-label'), 'End anyway · Take 8');
  assert.equal(document.activeElement, p.end);
  assert.equal(p.elements.get('[data-testid="story-live"]').textContent, 'End anyway · Take 8');
  escape();
  assert.equal(p.end.textContent, 'End turn');
  assert.equal(p.end.getAttribute('aria-label'), null);
  end();
  now += 299;
  end();
  now++;
  end(2);
  assert.deepEqual([p.quotes, p.writes, p.commits, p.projections], [[], [], [], []]);
  end();
  end();
  await settled();
  assert.deepEqual(p.quotes, [{ type: 'END_TURN' }]);
  assert.deepEqual(p.commits, [{ type: 'END_TURN', revision: 0, campaignId: 'arc-fixture' }]);
  assert.deepEqual(p.writes, [WORLDS_SAVE_KEY]);
  assert.equal(p.projections.length, 1);
  const event = p.projections[0];
  assert.equal(event.beforePublic.revision, 0);
  assert.equal(event.afterPublic.revision, 1);
  assert.equal(event.revision, 1);
  assert.deepEqual(event.facts, []);
  assert.ok(Object.isFrozen(event) && Object.isFrozen(event.action) && Object.isFrozen(event.facts));
  assert.equal(event.signal.aborted, false);
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(event.signal.aborted, true);
});

test('after a play, selection survives arming and reselection or blur disarms', async t => {
  const p = await mount(t, { real: campaign(1) });
  const end = () => p.click('end-turn', true, 0);
  p.card('card-9');
  end();
  assert.equal(p.end.dataset.endArmed, '');
  p.card('card-5');
  assert.equal(p.end.dataset.endArmed, undefined);
  end();
  window.dispatchEvent(new Event('blur'));
  assert.equal(p.end.dataset.endArmed, undefined);
  end();
  assert.equal(p.end.dataset.endArmed, '');
  escape();
  assert.deepEqual(p.quotes, []);
  end();
  await settled();
  assert.equal(p.commits.length, 1);
  assert.equal(p.commits[0].revision, 1);
});

test('guard preference is Arc-only, strictly parsed, synced and page-local on failure', async t => {
  const legacy = await mount(t, { legacy: true, raw: worldsTowerCodec().encode(start()) });
  legacy.click('settings', true);
  assert.doesNotMatch(legacy.elements.get('.worlds-sheet').innerHTML, /end-turn-guard/);
  const p = await mount(t, { real: campaign(0), preference: 'false' });
  p.click('end-turn', true);
  assert.equal(p.end.dataset.endArmed, '');
  p.sync('0');
  assert.equal(p.end.dataset.endArmed, undefined);
  p.click('settings', true);
  assert.match(p.elements.get('.worlds-sheet').innerHTML, /end-turn-guard[^>]*aria-pressed="false"/);
  assert.deepEqual(p.writes, []);
  p.click('end-turn-guard', true);
  assert.equal(p.preference(), '1');
  p.click('end-turn-guard', true);
  assert.equal(p.preference(), '0');
  p.stats.denyPreference = true;
  const toggle = p.click('end-turn-guard', true);
  assert.equal(toggle.getAttribute('aria-pressed'), 'true');
  assert.match(p.elements.get('[data-guard-status]').textContent, /only on this page/);
  assert.deepEqual(p.writes, [guardKey, guardKey]);
  p.click('close-sheet', true);
  p.click('end-turn', true);
  assert.equal(p.end.dataset.endArmed, '');
  assert.deepEqual(p.commits, []);
});

test('disabled guard ends once, failed and stale admissions project nothing', async t => {
  for (const failure of ['fail', 'stale', null]) {
    const p = await mount(t, { real: campaign(0), preference: '0' });
    if (failure === 'fail') p.stats.fail = true;
    if (failure === 'stale') p.stats.generation = 3;
    p.click('end-turn', true);
    await settled();
    assert.equal(p.end.dataset.endArmed, undefined);
    assert.equal(p.projections.length, failure ? 0 : 1);
    assert.equal(p.writes.length, failure ? 0 : 1);
    assert.equal(p.commits.length, failure === 'stale' ? 0 : 1);
  }
});

test('R1 settings, cancel and Escape are local, explicit keep/drop persist only the final IDs', async t => {
  const p = await mount(t, { real: campaign(33) });
  p.click('settings', true);
  p.click('hamlet-recall', true);
  assert.match(p.bands.innerHTML, /data-arc="journey"/);
  p.click('recall');
  assert.equal(document.activeElement, p.elements.get('h1'));
  p.click('cancel-recall');
  assert.equal(document.activeElement, p.elements.get('[data-control="arc-journey"]'));
  p.click('journey');
  escape();
  assert.equal(document.activeElement, p.elements.get('[data-control="arc-journey"]'));
  p.click('journey');
  p.click('recall');
  const scroll = p.elements.get('[data-arc-recall-scroll]');
  scroll.scrollTop = 95;
  const keep = p.element();
  keep.dataset.arcAction = 'keep-0';
  p.bands.querySelectorAll = selector => selector === '[data-arc-action]' ? [keep] : [];
  for (const key of ['discard-0', 'discard-0', 'keep-0', 'keep-0']) p.click(key);
  assert.equal(document.activeElement, keep);
  assert.equal(scroll.scrollTop, 95);
  p.click('keep-1');
  assert.match(p.bands.innerHTML, /Full. Drop Slag Apron/);
  assert.deepEqual(p.writes, []);
  p.click('confirm-recall');
  p.click('confirm-recall');
  await settled();
  assert.equal(p.commits.length, 1);
  assert.deepEqual(p.commits[0].keptIds, ['leg-1:spoil:1']);
  assert.equal(p.projections.length, 1);
  assert.deepEqual(p.projections[0].facts.find(f => f.kind === 'return').keptIds, p.commits[0].keptIds);
});

test('F0 cancel retires confirmation, purchase focuses delivery and each commit has its own lifetime', async t => {
  const p = await mount(t, { real: campaign(50) });
  p.click('more');
  for (const [key, lore] of [['endpoint-talk', /lead the rebels/], ['endpoint-observe', /core socket/]]) {
    p.click(key);
    const sheet = p.elements.get('.worlds-sheet');
    assert.equal(sheet.dataset.sheet, 'story-reader');
    assert.match(sheet.innerHTML, lore);
    p.click('close-sheet', true);
  }
  assert.deepEqual(p.projections, []);
  p.click('endpoint-freight');
  p.click('close-sheet', true);
  p.click('confirm-verb', true);
  assert.deepEqual(p.commits, []);
  p.click('endpoint-freight');
  p.click('confirm-verb', true);
  await settled();
  assert.equal(document.activeElement, p.elements.get('[data-arc-action="endpoint-deliver"]'));
  assert.doesNotMatch(p.bands.innerHTML, /endpoint-freight/);
  p.click('confirm-verb', true);
  p.click('endpoint-deliver');
  assert.equal(p.commits.length, 1);
  assert.deepEqual(p.projections[0].facts, [{ kind: 'gold', amount: -30 }, { kind: 'freight', itemId: 'sealed-forge-core' }]);
  p.click('confirm-verb', true);
  await settled();
  assert.deepEqual(p.commits.map(c => c.verbId), ['freight', 'deliver']);
  assert.deepEqual(p.projections.map(e => e.revision), [51, 52]);
  assert.equal(p.projections[0].signal.aborted, true);
});

test('old End Turn nodes, held keys and modal clicks cannot advance a real fight', async t => {
  const p = await mount(t, { real: campaign(0) });
  p.click('end-turn', true, 0, p.element());
  assert.equal(p.end.dataset.endArmed, undefined);
  p.click('end-turn', true);
  for (const key of ['Enter', ' ']) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key, repeat: true });
    Object.defineProperty(event, 'target', { value: p.end });
    document.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
  }
  p.click('settings', true);
  p.click('end-turn', true);
  assert.equal(p.end.dataset.endArmed, undefined);
  assert.deepEqual([p.quotes, p.writes, p.commits], [[], [], []]);
});

test('pause and stale or failed recall confirmations leave no reusable preview', async t => {
  const p = await mount(t, { real: campaign(33) });
  p.click('pause');
  p.click('confirm-recall');
  p.click('pause');
  p.click('journey');
  p.click('recall');
  p.install(arcRoot);
  await settled();
  p.click('confirm-recall');
  assert.deepEqual(p.commits, []);
  p.click('journey');
  p.click('recall');
  p.stats.fail = true;
  p.click('confirm-recall');
  await settled();
  p.click('confirm-recall');
  assert.equal(p.commits.length, 1);
  assert.deepEqual(p.writes, []);
  assert.deepEqual(p.projections, []);
});

test('shop leave commits the current pass without a confirmation in either fold', async t => {
  for (const expanded of [false, true]) {
    const p = await mount(t, { real: campaign(22, 'shop') });
    if (expanded) p.click('more');
    p.click('shop-leave');
    await settled();
    assert.equal(p.elements.get('.worlds-sheet').open, false);
    assert.deepEqual(p.commits.map(c => c.verbId), ['pass']);
    assert.equal(p.projections[0].revision, 23);
  }
});

test('rapid End Turn repeats are suppressed only until another command commits', async t => {
  const p = await mount(t, { real: campaign(0), preference: '0' });
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  p.click('end-turn', true, 0);
  await settled();
  now += 100;
  p.click('end-turn', true, 0);
  await settled();
  assert.deepEqual(p.commits.map(c => c.type), ['END_TURN']);
  p.card('card-3');
  const enemy = p.element();
  enemy.dataset.targetId = 'enemy-1';
  p.click('', false, 0, enemy);
  await settled();
  now += 170;
  p.click('end-turn', true, 0);
  await settled();
  assert.deepEqual(p.commits.map(c => c.type), ['END_TURN', 'PLAY_CARD', 'END_TURN']);
  assert.equal(p.writes.length, 3);
});

test('hiding disarms End Turn and allows only unguarded direct commits', async t => {
  const p = await mount(t, { real: campaign(0) });
  p.click('end-turn', true);
  assert.equal(p.end.dataset.endArmed, '');
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(p.end.dataset.endArmed, undefined);
  assert.equal(p.end.textContent, 'End turn');
  p.click('end-turn', true);
  assert.equal(p.end.dataset.endArmed, undefined);
  assert.deepEqual(p.quotes, []);
  p.sync('0');
  p.click('end-turn', true);
  await settled();
  assert.deepEqual(p.commits.map(c => c.type), ['END_TURN']);
  assert.deepEqual(p.writes, [WORLDS_SAVE_KEY]);
  assert.deepEqual(p.projections, []);
});
