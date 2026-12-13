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
import { GAME_SOUND_KEY } from '../../src/ui/audio-bus.js';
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
async function mount(t, { raw = null, pending = null, enabled = true, coordinator = true, legacy = false,
  real, fresh = false, preference = null, sound = null, unknownRisk = false } = {}) {
  const writes = [], commits = [], quotes = [];
  const projections = [], batches = [], sounds = [];
  observeCommit = event => projections.push(event);
  if (real) raw = arcRoot;
  const elements = new Map();
  const doc = new EventTarget();
  function element() {
    return Object.assign(new EventTarget(), {
      ownerDocument: doc, isConnected: true, textContent: '', style: {}, dataset: {}, classList: { add() {} }, open: false,
      append() {}, attrs: new Map(), setAttribute(k, v) { this.attrs.set(k, v); },
      getAttribute(k) { return this.attrs.get(k) ?? null; }, removeAttribute(k) { this.attrs.delete(k); },
      toggleAttribute() {}, focus() { doc.activeElement = this; },
      close() { this.open = false; }, showModal() { this.open = true; },
      querySelector: key => elements.get(key) ?? null, querySelectorAll: () => [], contains: () => true,
      matches: () => false, closest(selector) {
        if (selector === '[data-control="confirm-target"]' && this.dataset.control === 'confirm-target') return this;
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
  for (const key of ['[data-story-risk]', '[data-story-confirm]', '[data-forecast-lane="narrative"]',
    '[data-control="combat-sound"]', '[data-control="game-sound"]', '[data-sound-status]']) elements.set(key, element());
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
    getItem: key => key === WORLDS_SAVE_KEY ? raw : key === LOCALE_KEY ? locale : key === guardKey ? preference : key === GAME_SOUND_KEY ? sound : null,
    setItem(key, data) {
      if (stats.denyPreference && [guardKey, GAME_SOUND_KEY].includes(key)) throw Error('unavailable');
      writes.push(key);
      if (key === guardKey) preference = data;
      else if (key === GAME_SOUND_KEY) sound = data;
      else raw = data;
    },
  };
  const window = Object.assign(new EventTarget(), { localStorage: storage, indexedDB: {}, matchMedia: () => new EventTarget() });
  window.document = doc;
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
    api: real || fresh ? { ...engine, quoteArc(s, intent) { quotes.push(intent); return engine.quoteArc(s, intent); } } : api,
    presentArc: real || fresh ? presentArc : ({ state, local }) => ({ html: local.dialog ?? (state ? 'saved-' + state.revision : 'start'), actions, vm: null }),
    readArcAction: real || fresh ? readArcAction : (screen, key) => screen.actions[key],
    createArcStore(writer) {
      function publish(state, receipts = [], facts = []) {
        if (stats.fail) return { status: 'failed' };
        writer.setItem(WORLDS_SAVE_KEY, String(state.revision));
        return { status: 'saved', state, facts, receipts };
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
            start(init, opts) {
              commits.push({ init, opts });
              if (!fresh) return publish(makeState(init.campaignId, 0));
              real = engine.createArc({ ...init, seed: 0 });
              return publish(real);
            },
            commit(cmd) {
              commits.push(cmd);
              if (!real) return publish(makeState(cmd.campaignId, cmd.revision + 1));
              const facts = [];
              const result = engine.stepArc(real, cmd, f => facts.push(f));
              if (stats.extraFact) facts.push(stats.extraFact);
              if (!stats.fail) real = result.state;
              return publish(result.state, result.receipts, facts);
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
  let host;
  const hook = registerHooks({ load(url, context, next) {
    if (url.endsWith('/tower-view.js?unknown-risk')) {
      return { format: 'module', shortCircuit: true, source: `
        export * from './tower-view.js';
        import { endRisk as original } from './tower-view.js';
        export function endRisk(input) {
          window.guardCandidate = input.candidate ?? null;
          return window.fallback = original({ ...input, candidate: {} });
        }` };
    }
    const result = next(url, context);
    if (!url.includes('/worlds-app.js?')) return result;
    return { ...result, source: result.source + `\nimport { observeCommit } from '${import.meta.url}';
      const consume = onArcCommit;
      onArcCommit = (event, ...rest) => { observeCommit(event); return consume(event, ...rest); };
      export const host = { commit, impacts, audio, render, get vm() { return vm; },
        trace(fn) {
          const settle = settledEvidence;
          settledEvidence = (...args) => {
            const evidence = settle(...args);
            fn(evidence);
            return evidence;
          };
        } };` };
  }, resolve(specifier, context, next) {
    if (unknownRisk && context.parentURL?.includes('/worlds-app.js?') && specifier === './tower-view.js') {
      return next('./tower-view.js?unknown-risk', context);
    }
    if (context.parentURL?.includes('/worlds-app.js?') && ['./arc-link.js', './storage.js', './traveler-storage.js'].includes(specifier)) {
      return { url: import.meta.url, shortCircuit: true };
    }
    return next(specifier, context);
  } });
  try { ({ host } = await import('../../src/ui/worlds-app.js?test=' + ++serial)); }
  finally { hook.deregister(); }
  await settled();
  host.trace(evidence => batches.push(evidence));
  const play = host.audio.play;
  host.audio.play = (id, options) => { sounds.push({ id, ...options }); return play(id, options); };
  function click(id, control = false, detail = 1, target = control && id === 'end-turn' ? end : element()) {
    target.dataset[control ? 'control' : 'arcAction'] = id;
    const event = new Event('click', { cancelable: true });
    Object.defineProperties(event, { target: { value: target }, detail: { value: detail } });
    root.dispatchEvent(event);
    return target;
  }
  return { install, click, stats, host, batches, sounds, writes, commits, quotes, bands, location,
    elements, projections, end, element,
    syncSound(value) {
      sound = value;
      window.dispatchEvent(Object.assign(new Event('storage'), { key: GAME_SOUND_KEY }));
    },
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
  assert.deepEqual([p.writes, p.projections, p.sounds], [[], [], []]);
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

test('End Turn asks tower-view for current risk and announces an unsupported projection without saving', async t => {
  const p = await mount(t, { real: campaign(0), unknownRisk: true });
  for (const [language, label] of [['en', 'Risk varies'], ['zh-CN', '受伤不定']]) {
    p.install(arcRoot, language);
    await settled();
    p.card('card-9');
    assert.equal(window.fallback, undefined);
    p.click('end-turn', true, 0);
    assert.deepEqual(window.fallback, { kind: 'unknown', hpLoss: null, min: null, max: null, blocked: null,
      remainingBlock: null, reason: 'candidate-unsupported' });
    assert.equal(window.guardCandidate, null);
    assert.equal(p.end.dataset.endArmed, '');
    assert.ok(p.end.textContent.includes(label));
    assert.ok(p.end.getAttribute('aria-label').includes(label));
    assert.equal(p.elements.get('[data-testid="story-live"]').textContent, p.end.getAttribute('aria-label'));
    escape();
    delete window.fallback;
  }
  assert.deepEqual([p.quotes, p.commits, p.writes, p.projections, p.sounds], [[], [], [], [], []]);
});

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
    if (failure) assert.deepEqual([p.batches, p.sounds], [[], []]);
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

const summary = p => p.elements.get('[data-stage-forecast]').textContent;
const confirmTarget = (p, id, token = p.host.vm.storyBattle.token) => {
  const target = p.element();
  Object.assign(target.dataset, { confirmCard: id, confirmTarget: 'enemy-1', confirmToken: token });
  p.click('confirm-target', true, 0, target);
};

test('Story confirm requires the selected instance and revision, plays just the committed segment once', async t => {
  const p = await mount(t, { real: campaign(0), preference: '0' });
  const old = {}, calls = [], captures = [];
  p.host.impacts.capture = id => { captures.push(id); return old; };
  p.host.impacts.play = (...args) => calls.push(args);
  p.card('card-11');
  confirmTarget(p, 'card-11', 'arc-fixture:9');
  confirmTarget(p, 'card-4');
  assert.deepEqual([p.projections, p.writes, calls, p.sounds], [[], [], [], []]);
  confirmTarget(p, 'card-11');
  confirmTarget(p, 'card-11');
  await settled();
  assert.deepEqual(captures, ['card-11']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], old);
  assert.equal(calls[0][3], 'enemy-1');
  assert.equal(calls[0][4].signal, p.projections[0].signal);
  assert.deepEqual(calls[0][4].plan.sounds.map(s => s.id), ['combat.play', 'combat.cut1', 'combat.cut2']);
  assert.equal(p.batches[0].verified, true);
  assert.deepEqual(p.batches[0].contacts.map(c => c.hp1), [29, 25]);
  p.click('end-turn', true, 0);
  await settled();
  assert.equal(p.projections[0].signal.aborted, true);
  assert.equal(p.projections[1].signal.aborted, false);
  assert.deepEqual(p.batches[1].contacts.map(c => c.targetId), ['player']);
  assert.equal(calls.length, 2);
  assert.deepEqual(p.sounds, []);
  window.dispatchEvent(new Event('resize'));
  assert.equal(p.projections[1].signal.aborted, true);
  p.host.render();
  p.syncSound('0');
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  await settled();
  assert.equal(p.projections.length, 2);
  assert.equal(calls.length, 2);
});

test('string seed 0 publishes one batch per real command, with distinct arrival, purchase, guard and draft evidence', async t => {
  const { init, commands } = campaignCase('legacy', { seed: '0' });
  const p = await mount(t, { real: engine.createArc(init) });
  const byStep = new Map();
  for (const [i, command] of commands.entries()) {
    const start = p.sounds.length;
    p.host.commit(command, command.confirmed);
    await settled();
    assert.equal(p.batches.length, i + 1, JSON.stringify(command));
    const batch = p.sounds.slice(start);
    assert.ok(batch.every(s => s.signal === p.projections[i].signal && !s.signal.aborted));
    byStep.set(i + 1, batch.map(s => s.id));
    if (i === 6) assert.equal(batch[0].act, 1);
  }
  assert.deepEqual(byStep.get(6), ['reward.take']);
  assert.deepEqual(byStep.get(7), ['map.door', 'combat.draw']);
  assert.deepEqual(byStep.get(18), ['shop.pay']);
  assert.deepEqual(byStep.get(19), ['map.door', 'combat.draw']);
  assert.deepEqual(byStep.get(20), ['combat.block']);
  assert.deepEqual(byStep.get(46), ['shop.pay']);
  assert.deepEqual(p.batches[19].changes[0], { targetId: 'player', hp0: 70, hp1: 70, b0: 5, b1: 9 });
  assert.equal(p.batches[4].verified, true);
  const reward = commands.slice(0, 5).reduce((s, c) => engine.stepArc(s, c).state, engine.createArc(init));
  const skip = await mount(t, { real: reward });
  skip.host.commit({ ...commands[5], selection: null }, true);
  await settled();
  assert.equal(skip.projections.length, 1);
  assert.deepEqual(skip.sounds, []);
});

test('settings and Story HUD share sound, repaint in place and expose denied persistence', async t => {
  const p = await mount(t, { real: campaign(0), sound: '0' });
  const hud = p.elements.get('[data-control="combat-sound"]');
  const toggle = p.elements.get('[data-control="game-sound"]');
  const vm = p.host.vm;
  const unlock = t.mock.method(p.host.audio, 'unlock');
  assert.equal(hud.getAttribute('aria-pressed'), 'false');
  p.click('combat-sound', true, 0, hud);
  for (const type of ['pointerdown', 'pointerup', 'keydown']) {
    document.dispatchEvent(Object.assign(new Event(type), { isPrimary: true, button: 0, key: 'Enter' }));
  }
  assert.equal(unlock.mock.callCount(), 0);
  p.click('settings', true);
  assert.match(p.elements.get('.worlds-sheet').innerHTML, /game-sound[^>]*aria-pressed="true"/);
  p.syncSound('0');
  assert.equal(hud.getAttribute('aria-pressed'), 'false');
  assert.equal(toggle.textContent, 'Sound off');
  p.stats.denyPreference = true;
  p.click('game-sound', true, 0, toggle);
  assert.equal(hud.getAttribute('aria-pressed'), 'true');
  assert.equal(toggle.getAttribute('aria-pressed'), 'true');
  assert.equal(p.elements.get('[data-sound-status]').textContent, 'This page only');
  assert.equal(p.host.vm, vm);
  assert.deepEqual(p.writes, [GAME_SOUND_KEY]);
  assert.deepEqual([p.batches, p.sounds], [[], []]);
});

test('combat details restore the invoking control, actor inspection yields to a selected attack', async t => {
  const p = await mount(t, { real: campaign(0) });
  const modal = p.elements.get('.worlds-sheet');
  const actor = p.element();
  actor.dataset.targetId = 'enemy-1';
  actor.matches = key => key === '.actor';
  p.elements.set('[data-target-id="enemy-1"]', actor);
  for (const origin of [actor, p.element()]) {
    if (origin === actor) p.click('', false, 0, actor);
    else {
      p.card('card-11');
      p.click('combat-info', true, 0, origin);
    }
    assert.equal(modal.open, true);
    assert.match(modal.innerHTML, /data-combat-details/);
    p.click('close-sheet', true);
    modal.dispatchEvent(new Event('close'));
    assert.equal(document.activeElement, origin);
  }
  assert.deepEqual([p.writes, p.commits, p.projections], [[], [], []]);
  p.card('card-11');
  p.click('', false, 0, actor);
  await settled();
  assert.equal(modal.open, false);
  assert.equal(p.commits.length, 1);
});

test('fresh quick guidance is consumed by switch, cancel or panel, Smoke Step echoes only after save', async t => {
  for (const stop of ['switch', 'cancel', 'panel', 'play']) {
    const p = await mount(t, { fresh: true });
    p.click('job-rogue');
    await settled();
    assert.deepEqual([p.sounds, p.projections], [[], []]);
    if (stop === 'panel') {
      p.click('pause');
      p.click('pause');
    }
    p.card('card-12');
    assert.equal(summary(p) === 'Tap portrait or drag to target', stop !== 'panel', stop);
    assert.match(p.elements.get('[data-story-risk]').textContent, /8 → 0 · 1 Block left/);
    if (stop === 'cancel') escape();
    if (stop === 'switch') p.card('card-7');
    if (stop === 'play') {
      confirmTarget(p, 'card-12');
      await settled();
      assert.equal(summary(p), 'Weak −2 · Block 6');
      assert.deepEqual(p.batches[0].contacts.map(c => c.kind), ['block']);
      assert.deepEqual(p.sounds.map(s => s.id), ['combat.play', 'combat.evade', 'combat.block']);
      p.card('card-3');
      assert.doesNotMatch(summary(p), /Weak −2/);
    } else p.card('card-12');
    assert.doesNotMatch(summary(p), /Tap portrait/);
    assert.deepEqual(p.writes, Array(stop === 'play' ? 2 : 1).fill(WORLDS_SAVE_KEY));
  }
  const resumed = await mount(t, { real: campaign(0) });
  resumed.card('card-11');
  assert.doesNotMatch(summary(resumed), /Tap portrait/);
});

test('a loaded F21 campaign echoes Grit on Twin Cut+ only once across verified combos', async t => {
  const p = await mount(t, { real: campaign(24) });
  const source = '+2 STR on both hits';
  p.card('card-13');
  p.card('card-13');
  await settled();
  assert.equal(p.host.vm.player.statuses.find(s => s.id === 'strength')?.amount, 2);
  async function twinCut() {
    p.card('card-11');
    assert.doesNotMatch(summary(p), /Tap portrait/);
    confirmTarget(p, 'card-11');
    await settled();
    assert.equal(p.batches.at(-1).combo, source);
    assert.deepEqual(p.batches.at(-1).contacts.map(c => c.raw), [8, 8]);
  }
  await twinCut();
  assert.equal(p.host.vm.enemies[0].hp, 14);
  assert.equal(summary(p), source);
  p.card('card-4');
  assert.notEqual(summary(p), source);
  escape();
  // Wait for a redraw against 7 Block so both hits land and the fight stays open.
  for (let i = 0; i < 5; i++) {
    p.host.commit({ type: 'END_TURN' });
    await settled();
  }
  await twinCut();
  assert.equal(p.host.vm.phase, 'combat');
  assert.notEqual(summary(p), source);
  assert.deepEqual(p.writes, Array(8).fill(WORLDS_SAVE_KEY));
});

test('later acts close both enemy chains, Rite, Doubt and two actual Horn Vigil contacts', async t => {
  for (const [floor, damage] of [['f24', [5, 7]], ['f27', [0, 9]], ['f29', [0, 10]]]) {
    const { init, commands } = campaignCase(floor);
    const real = commands.slice(0, -1).reduce((s, cmd) => engine.stepArc(s, cmd).state, engine.createArc(init));
    const p = await mount(t, { real });
    p.location.hash = '#portal/chronicle';
    window.dispatchEvent(new Event('hashchange'));
    await settled();
    p.host.commit(commands.at(-1), true);
    await settled();
    assert.deepEqual(p.sounds.map(s => s.id), ['map.door', 'combat.draw']);
    assert.equal(p.sounds[0].act, floor === 'f24' ? 2 : 3);
    for (const loss of damage) {
      p.host.commit({ type: 'END_TURN' });
      await settled();
      const batch = p.batches.at(-1);
      assert.equal(batch.verified, true, floor);
      const { hp0, hp1 } = batch.changes[0];
      assert.equal(hp0 - hp1, loss);
    }
    if (floor === 'f24') assert.deepEqual(p.batches[1].contacts.map(c => c.kind), ['block', 'attack']);
    if (floor === 'f29') {
      assert.deepEqual(p.batches[1].cues.find(c => c.operation === 'inject'), {
        operation: 'inject', cardId: 'doubt', cardInstanceId: 'temp-1', pile: 'discardPile',
        source: { kind: 'enemy', id: 'horn-vigil', enemyInstanceId: 'enemy-1' },
      });
      assert.deepEqual(p.sounds.filter(s => s.id === 'combat.bell').map(s => s.delayMs), [135, 235]);
      assert.equal(p.sounds.some(s => s.id.startsWith('combat.cut')), false);
    }
    assert.doesNotMatch(JSON.stringify(p.batches), /drawPile|rng|newCargo|hand/);
  }
});

test('a contradictory HP fact gives only the public net change, no inferred hits', async t => {
  const p = await mount(t, { real: campaign(0) });
  p.stats.extraFact = { operation: 'enemy-hp', targetId: 'enemy-1', before: 33, after: 22 };
  p.card('card-11');
  confirmTarget(p, 'card-11');
  await settled();
  assert.equal(p.batches[0].verified, false);
  assert.deepEqual(p.batches[0].contacts, []);
  assert.deepEqual(p.sounds.map(s => s.id), ['combat.play']);
  assert.match(p.elements.get('[data-testid="story-live"]').textContent, /HP 33 → 25/);
});

test('advanced starts and invalidated in-flight saves never replay guidance or feedback', async t => {
  const p = await mount(t, { fresh: true });
  p.click('advanced');
  p.click('job-warrior');
  await settled();
  p.card('card-11');
  assert.doesNotMatch(summary(p), /Tap portrait/);
  confirmTarget(p, 'card-11');
  window.dispatchEvent(new Event('pagehide'));
  await settled();
  assert.equal(p.writes.length, 2);
  assert.deepEqual([p.projections, p.batches, p.sounds], [[], [], []]);
});

test('a quoted shop purchase and cancellation are silent until the actual deduction', async t => {
  const real = campaign(22, 'shop');
  const p = await mount(t, { real });
  const { intent } = engine.arcPublic(real).choices.find(c => c.enabled && c.intent?.verbId === 'buy');
  p.host.commit(intent);
  assert.equal(p.elements.get('.worlds-sheet').open, true);
  p.click('close-sheet', true);
  assert.deepEqual([p.writes, p.sounds, p.batches], [[], [], []]);
  p.host.commit(intent);
  p.click('confirm-verb', true);
  await settled();
  assert.deepEqual(p.sounds.map(s => s.id), ['shop.pay']);
  assert.equal(p.projections.length, 1);
});

test('Guard captures the battlefield and publishes a single block plan with its own lifetime', async t => {
  const { init, commands } = campaignCase('legacy', { seed: '0' });
  const real = commands.slice(0, 19).reduce((s, cmd) => engine.stepArc(s, cmd).state, engine.createArc(init));
  const p = await mount(t, { real });
  const old = {}, plans = [];
  p.host.impacts.capture = () => old;
  p.host.impacts.play = (_, geometry, t, id, options) => plans.push({ geometry, ...options });
  p.click('escort-guard');
  await settled();
  assert.equal(plans.length, 1);
  assert.equal(plans[0].geometry, old);
  assert.deepEqual(plans[0].plan.sounds.map(s => s.id), ['combat.block']);
  assert.equal(plans[0].signal.aborted, false);
  assert.deepEqual(p.sounds, []);
  p.card(p.host.vm.cards[0].id);
  assert.equal(plans[0].signal.aborted, true);
});
