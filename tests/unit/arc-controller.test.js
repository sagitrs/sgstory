import { createMountScope } from '../../src/ui/mount-scope.js';
import { getEventListeners } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../src/engine/arc-run.js';
import { readKeepsakes, withArcMemory } from '../../src/ui/arc-memory.js';
import { presentArc, readArcAction } from '../../src/ui/arc-presenter.js';
import { arc as connector } from '../../src/ui/arc-link.js';
import { locked, deployment } from '../fixtures/e5-story.mjs';
import { storySnapshot } from '../fixtures/arc-journeys.mjs';
import { campaignCase } from '../fixtures/arc-campaigns.js';
import { registerHooks } from 'node:module';
import { setImmediate as settled } from 'node:timers/promises';
import { START_HREF, resolveArcEntry, resolveWorldsEntry } from '../../src/ui/portal-routes.js';
import { createTraveler, travelerTowerView } from '../../src/engine/traveler-run.js';
import { serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { openCoordinatedWorldsTravelerSlot } from '../../src/ui/traveler-storage.js';
import { memorySlot } from '../fixtures/traveler-policy.js';
import { towerEnvelopeFor, worldsTowerCodec, WORLDS_SAVE_KEY } from '../../src/ui/tower-storage.js';
import { WORLDS_SAVE_KEY_V2 } from '../../src/ui/story-envelope.js';
import * as storyCup from '../../src/ui/story-cup.js';
import { embarkCupPanel } from '../../src/ui/arc-panels.js';
import { GAME_SOUND_KEY } from '../../src/ui/audio-bus.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
export { WORLDS_SAVE_KEY, travelerCarryKey, worldsTravelerCodec } from '../../src/ui/traveler-storage.js';
import { start, embark, select, stamp, verb } from '../fixtures/tower-policy.js';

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
export let arc, waitForDualSaveTurn, openWorldsTravelerSlot;
const arcRoot = JSON.stringify({ snapshot: JSON.stringify({ schema: 'worlds/9', rules: 'arc/1', init: { campaignId: 'fixture' } }) });
const guardKey = 'sgstory.endTurnGuard.v1';
let serial = 0;
export let observeCommit;
function campaign(n, name = 'legacy') {
  const { init, commands } = campaignCase(name);
  return commands.slice(0, n).reduce((state, cmd) => engine.stepArc(state, cmd).state, engine.createArc(init));
}
async function mount(t, { raw = null, v2 = null, disk, pending = null, recovery = false, enabled = true, coordinator = true, legacy = false,
  real, legacyState, options = {}, hash = '#start', memories = readKeepsakes, keepsakeMarkup, fresh = false, preference = null, sound = null, unknownRisk = false } = {}) {
  const writes = [], commits = [], quotes = [], reads = [];
  const projections = [], batches = [], sounds = [];
  observeCommit = event => projections.push(event);
  if (real?.schema === 'worlds/10') v2 = towerEnvelopeFor(JSON.stringify({ schema: real.schema, rules: real.rules }));
  else if (real) raw = arcRoot;
  const elements = new Map();
  const doc = new EventTarget();
  function element() {
    return Object.assign(new EventTarget(), {
      ownerDocument: doc, isConnected: true, textContent: '', style: {}, dataset: {}, classList: { add() {} }, open: false,
      remove() {}, append() {}, insertAdjacentHTML(_, html) { this.innerHTML = (this.innerHTML ?? '') + html; }, attrs: new Map(), setAttribute(k, v) { this.attrs.set(k, v); },
      getAttribute(k) { return this.attrs.get(k) ?? null; }, removeAttribute(k) { this.attrs.delete(k); },
      toggleAttribute() {}, focus() { doc.activeElement = this; },
      close() { this.open = false; }, showModal() { this.open = true; },
      querySelector: key => elements.get(key) ?? null, querySelectorAll: () => [], contains: () => true,
      matches: () => false, closest(selector) {
        if (selector === '[data-control="confirm-target"]' && this.dataset.control === 'confirm-target') return this;
        if (selector === '[data-card-id]' && this.dataset.cardId) return this;
        if (selector === '[data-target-id]' && this.dataset.targetId) return this;
        if (selector === '[data-arc-local]' && this.dataset.arcLocal) return this;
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
  const location = { hash };
  let locale = 'en';
  function install(bytes, lang = locale) {
    raw = bytes;
    locale = lang;
    window.dispatchEvent(Object.assign(new Event('storage'), { key: null }));
  }
  const storage = {
    getItem(key) {
      reads.push(key);
      if (disk && key.startsWith('sgstory.worlds.')) return disk[key] ?? null;
      return key === WORLDS_SAVE_KEY ? raw : key === WORLDS_SAVE_KEY_V2 ? v2 :
        key === LOCALE_KEY ? locale : key === guardKey ? preference : key === GAME_SOUND_KEY ? sound : null;
    },
    setItem(key, data) {
      if (stats.denyPreference && [guardKey, GAME_SOUND_KEY].includes(key)) throw Error('unavailable');
      writes.push(key);
      if (disk && key.startsWith('sgstory.worlds.')) {
        disk[key] = data;
        return;
      }
      if (key === guardKey) preference = data;
      else if (key === GAME_SOUND_KEY) sound = data;
      else if (key === WORLDS_SAVE_KEY_V2) v2 = data;
      else raw = data;
    },
  };
  const motion = new EventTarget();
  const window = Object.assign(new EventTarget(), { localStorage: storage, indexedDB: {},
    visualViewport: new EventTarget(), matchMedia: () => motion });
  window.document = doc;
  Object.assign(doc, { defaultView: window, documentElement: {}, createElement: element,
    createElementNS: element, querySelector: root.querySelector });
  const history = { pushState(...args) { this.replaceState(...args); }, replaceState(a, b, url) { location.hash = new URL(url, 'https://example.org').hash; } };
  Object.assign(globalThis, { location, history, document: doc, window });
  t.after(() => { for (const k of ['location', 'history', 'document', 'window']) delete globalThis[k]; });
  const makeState = (campaignId = 'arc-fixture', revision = 12) => ({
    schema: 'worlds/9', rules: 'arc/1', mode: 'arc', campaignId, revision, meta: { pending }, actor: createTraveler({ campaignId }),
  });
  const stats = { coordinator, legacy: [], requirements: [], turns: 0, opens: 0, reads: 0, fail: false, generation: null };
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
    ...storyCup, embarkCupPanel,
    readKeepsakes: memories, keepsakeMarkup,
    api: real || fresh ? { ...engine, quoteArc(s, intent) {
      quotes.push(intent);
      const result = engine.quoteArc(s, intent);
      return stats.quote ? stats.quote(result) : result;
    } } : api,
    presentArc: real || fresh ? presentArc : ({ state, local }) => ({ html: local.dialog ?? (state ? 'saved-' + state.revision : 'start'), actions, vm: null }),
    readArcAction: real || fresh ? readArcAction : (screen, key) => screen.actions[key],
    createArcStore(writer) {
      function publish(state, receipts = [], facts = []) {
        if (stats.fail) return { status: 'failed' };
        writer.setItem(state.schema === 'worlds/10' ? WORLDS_SAVE_KEY_V2 : WORLDS_SAVE_KEY, String(state.revision));
        return { status: 'saved', state, facts, receipts };
      }
      return {
        invalidate() {},
        inspect(roots) {
          const bytes = roots.v2 ?? roots.v1;
          stats.reads++;
          if (recovery) return { kind: 'recovery', refs: new Map(), state: null };
          const tower = legacy && bytes !== null && bytes !== arcRoot;
          return { kind: tower ? 'legacy' : bytes === null ? 'empty' : 'arc', refs: new Map(),
            state: tower ? legacyState ?? start() : bytes === null ? null : real ?? makeState() };
        },
        async open(admission) {
          stats.opens++;
          assert.deepEqual(admission, { v1: { raw, generation: stats.generation }, v2: { raw: v2, generation: null } });
          return { generations: { v1: stats.generation, v2: null },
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
              const result = withArcMemory(engine).stepArc(real, Object.freeze(cmd), f => facts.push(f));
              if (stats.extraFact) facts.push(stats.extraFact);
              if (!stats.fail) real = result.state;
              return publish(result.state, result.receipts, facts);
            } };
        },
      };
    },
  } : null;
  const metas = {};
  if (disk) {
    const exclusiveDual = operate => operate(metas, {
      putV1(value) { metas.v1 = value; }, putV2(value) { metas.v2 = value; },
    });
    arc = { ...connector, createArcStore: (writer, api, opts) =>
      connector.createArcStore(writer, api, { ...opts, exclusiveDual }) };
  }
  waitForDualSaveTurn = async (key, nextKey, options) => {
    stats.turns++;
    assert.equal(key, WORLDS_SAVE_KEY);
    assert.equal(nextKey, WORLDS_SAVE_KEY_V2);
    stats.requirements.push(options.requireCoordinator);
    return { status: stats.coordinator ? 'ready' : 'failed',
      generations: { v1: metas.v1?.generation ?? stats.generation, v2: metas.v2?.generation ?? null } };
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
    return { ...result, source: `import { observeCommit } from '${import.meta.url}';\n` + String(result.source).replace('return {\n  snapshotUI:', `
      const consume = onArcCommit;
      onArcCommit = (event, ...rest) => { observeCommit(event); return consume(event, ...rest); };
      return { commit, impacts, audio, render, inspectorModel, get priority() { return priority; }, get screen() { return screen; }, get vm() { return vm; },
        trace(fn) {
          const settle = settledEvidence;
          settledEvidence = (...args) => {
            const evidence = settle(...args);
            fn(evidence);
            return evidence;
          };
        }, snapshotUI:`) };
  }, resolve(specifier, context, next) {
    if (specifier === './story-legacy.js' && context.parentURL?.includes('/worlds-app.js?')) {
      return next('./story-legacy.js?test=' + serial, context);
    }
    if (specifier === './traveler-storage.js' && context.parentURL?.includes('/story-legacy.js?')) {
      return { url: import.meta.url, shortCircuit: true };
    }
    if (unknownRisk && context.parentURL?.includes('/worlds-app.js?') && specifier === './tower-view.js') {
      return next('./tower-view.js?unknown-risk', context);
    }
    if (context.parentURL?.includes('/worlds-app.js?') && ['./arc-link.js', './storage.js', './traveler-storage.js'].includes(specifier)) {
      return { url: import.meta.url, shortCircuit: true };
    }
    return next(specifier, context);
  } });
  try {
    const module = await import('../../src/ui/worlds-app.js?test=' + ++serial);
    host = await module.mountHost({ root, scope: createMountScope(), ...options });
    t.after(host.dispose);
  }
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
  return { install, click, stats, host, batches, sounds, reads, writes, commits, quotes, bands, location,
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
      assert.deepEqual(p.stats.requirements, [true]);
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

test('a v9 root without init offers recovery without opening the coordinator', async t => {
  const raw = towerEnvelopeFor(JSON.stringify({ schema: 'worlds/9', rules: 'arc/1' }));
  const p = await mount(t, { disk: { [WORLDS_SAVE_KEY]: raw }, hash: '#camp' });
  assert.match(p.bands.innerHTML, /data-control="camp-recovery"/);
  assert.equal(p.stats.turns, 0);
  assert.deepEqual(p.writes, []);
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
  assert.deepEqual(p.stats.requirements, [false, false, false, false, true]);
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
  assert.deepEqual(p.commits[0].opts, { replace: false, rules: 'arc/2', startCup: 'kiln-cup-duel/2' });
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
  assert.deepEqual(p.commits[0].opts, { replace: true, rules: 'arc/2', startCup: null });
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
    if (i === 5) assert.equal(batch[0].act, 1);
    const from = p.projections[i].beforePublic.row, to = p.projections[i].afterPublic.row;
    const step = to === from + 1;
    assert.equal(batch.filter(s => s.id === 'map.door').length, Number(step), 'door at step ' + (i + 1));
    if (step) {
      assert.deepEqual(p.host.screen.flow.route.motion, { from, to, pace: 'standard' });
      p.host.render();
      assert.equal(p.host.screen.flow.route.motion, undefined);
      assert.equal(p.sounds.length, start + batch.length);
    }
  }
  assert.deepEqual(byStep.get(6), ['map.door', 'reward.take']);
  assert.deepEqual(byStep.get(7), ['combat.draw']);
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
  assert.deepEqual(skip.sounds.map(s => s.id), ['map.door']);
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
    // Embarking starts a new leg. There is no verified +1 step yet.
    assert.deepEqual(p.sounds.map(s => s.id), ['combat.draw']);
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

function prefix(n, name = 'legacy', api = engine) {
  const { init, commands } = campaignCase(name, name === 'legacy' ? { seed: '0' } : {});
  return commands.slice(0, n).reduce((s, cmd) => api.stepArc(s, cmd).state, api.createArc(Object.freeze(init)));
}

function clickChoice(p, key) {
  const find = () => Object.entries(p.host.screen.actions).find(([, action]) =>
    action.key === key || action.id === 'draft-select' && action.value === key);
  if (!find()) p.click('more');
  assert.ok(find(), key);
  return p.click(find()[0]);
}

test('draft switching, detail and Escape are local, only a fresh Take confirms once', async t => {
  const p = await mount(t, { real: prefix(5) });
  const modal = p.elements.get('.worlds-sheet');
  clickChoice(p, 'draft/-/grit');
  clickChoice(p, 'draft/-/grit');
  assert.equal(p.host.screen.flow.selectedKey, 'draft/-/grit');
  clickChoice(p, 'draft/-/kiln-tap');
  assert.equal(p.host.screen.flow.selectedKey, 'draft/-/kiln-tap');
  const opener = p.click('draft-detail');
  assert.equal(modal.dataset.sheet, 'draft-detail');
  assert.doesNotMatch(modal.innerHTML, /confirm-verb/);
  p.click('draft-take');
  modal.close();
  modal.dispatchEvent(new Event('close'));
  assert.equal(document.activeElement, opener);
  document.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  assert.equal(p.host.screen.flow.selectedKey, null);
  p.click('draft-take');
  assert.deepEqual([p.commits, p.writes, p.sounds], [[], [], []]);
  clickChoice(p, 'draft/-/twin-cut');
  p.click('draft-take');
  p.click('draft-take');
  await settled();
  assert.deepEqual(p.commits.map(c => [c.verbId, c.selection, c.confirmed]), [['draft', 'twin-cut', true]]);
  assert.equal(p.writes.length, 1);
  assert.equal(p.sounds.filter(s => s.id === 'reward.take').length, 1);
});

test('Skip never inherits the selected card, and clear still requires one settlement confirmation', async t => {
  const p = await mount(t, { real: prefix(5) });
  clickChoice(p, 'draft/-/grit');
  clickChoice(p, 'draft/-/-');
  await settled();
  assert.equal(p.commits[0].selection, null);
  assert.equal(p.commits[0].confirmed, undefined);
  assert.ok(!p.sounds.some(s => s.id === 'reward.take'));
  const clear = await mount(t, { real: prefix(Infinity, 'clear-draft') });
  clickChoice(clear, 'draft/-/shield-wall');
  clear.click('draft-take');
  assert.equal(clear.elements.get('.worlds-sheet').open, true);
  assert.equal(clear.commits.length, 0);
  clear.click('confirm-verb', true);
  await settled();
  assert.deepEqual(clear.commits.map(c => [c.verbId, c.confirmed]), [['draft', true]]);
});

test('pure rest confirms in one press and plays one fire at persisted arrival, including zero healing', async t => {
  for (const n of [37, 44]) {
    const p = await mount(t, { real: prefix(n) });
    clickChoice(p, 'rest/-/-');
    assert.deepEqual(p.sounds, []);
    assert.equal(p.elements.get('.worlds-sheet').open, false);
    await settled();
    assert.deepEqual(p.commits.map(c => [c.verbId, c.confirmed]), [['rest', true]]);
    assert.equal(p.host.vm.view.hp, 80);
    const fires = () => p.sounds.filter(s => s.id === 'rest.fire');
    assert.equal(fires().length, 1);
    assert.equal(fires()[0].signal, p.projections[0].signal);
    assert.equal(fires()[0].delayMs, 0);
    p.host.render();
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await settled();
    assert.equal(fires().length, 1);
  }
});

test('changed rest quote, failed write, work and upgrade cannot publish fire', async t => {
  for (const mode of ['changed', 'failed', 'work', 'upgrade']) {
    const p = await mount(t, { real: prefix(44) });
    if (mode === 'changed') p.stats.quote = q => ({ ...q, params: { heal: 5 } });
    p.stats.fail = mode === 'failed';
    const service = mode === 'work' || mode === 'upgrade';
    clickChoice(p, mode === 'work' ? 'work/-/-' : mode === 'upgrade' ? 'rest/-/upgrade' : 'rest/-/-');
    if (service) {
      if (mode === 'upgrade') p.click('arc-card-0', true);
      assert.equal(p.elements.get('.worlds-sheet').open, true);
      assert.deepEqual(p.commits, []);
      p.click('confirm-verb', true);
    }
    await settled();
    assert.equal(p.writes.length, Number(service), mode);
    assert.equal(p.sounds.some(s => s.id === 'rest.fire'), false);
    if (mode === 'changed') {
      assert.deepEqual(p.commits, []);
      assert.equal(p.elements.get('.notice').hidden, false);
    }
  }
});

test('legacy controls use absolute counts and a live quote, cancel keeps picks and BFCache retires them', async t => {
  for (const submit of [true, false]) {
    const p = await mount(t, { real: prefix(47) });
    const edit = (kind, key, desired) => {
      const node = p.element();
      Object.assign(node.dataset, { arcLocal: 'legacy-edit', legacyKind: kind, legacyKey: key, legacyDesired: String(desired) });
      return node;
    };
    const keep = edit('keep', 'group:card-11', 1), slot = edit('add-slot', 'strike', 1);
    p.bands.querySelectorAll = selector => selector.includes('[data-arc-local') ? [keep, slot] : [];
    p.host.render();
    p.click(undefined, false, 0, keep);
    p.click(undefined, false, 0, keep);
    assert.deepEqual(p.host.screen.legacyDraft.chosenIds, ['card-11']);
    assert.equal(p.host.screen.actions['legacy-submit'], undefined);
    assert.deepEqual(p.quotes, []);
    p.click(undefined, false, 0, slot);
    const pairs = [{ id: 'card-11', slotId: 'card-1' }];
    assert.deepEqual(p.quotes, [{ type: 'ARC', op: 'legacy', pairs }]);
    p.click('legacy-submit');
    assert.equal(p.elements.get('.worlds-sheet').open, true);
    p.click('close-sheet', true);
    assert.deepEqual(p.host.screen.flow.legacy.pairs, pairs);
    assert.deepEqual(p.writes, []);
    if (!submit) {
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
      await settled();
      assert.deepEqual(p.host.screen.legacyDraft.chosenIds, []);
      assert.equal(p.host.screen.actions['legacy-submit'], undefined);
    }
    p.click(submit ? 'legacy-submit' : 'legacy-skip');
    assert.deepEqual(p.commits, []);
    p.click('confirm-verb', true);
    await settled();
    assert.deepEqual(p.commits.map(c => [c.op, c.pairs, c.confirmed]), [['legacy', submit ? pairs : [], true]]);
  }
});

test('F22 refit survives a broken preview and a lethal play without duplicating the block sound', async t => {
  const play = id => ({ type: 'PLAY_CARD', cardInstanceId: id, targetId: id === 'card-12' ? null : 'enemy-1' });
  for (const lethal of [false, true]) {
    let state = prefix(Infinity, 'refit');
    const step = intent => { state = engine.stepArc(state, engine.quoteArc(state, intent).command).state; };
    step({ type: 'ARC', op: 'refit', id: 'card-11' });
    const sequence = lethal ? [3, 4, null, 10, 5, null, 5, 3, 12, null] : [null];
    for (const n of sequence) step(n ? play('card-' + n) : { type: 'END_TURN' });
    const p = await mount(t, { real: state });
    if (!lethal) p.stats.extraFact = { operation: 'lose-hp', before: 1000, after: 1 };
    p.host.commit(play('card-11'));
    await settled();
    const evidence = p.batches[0];
    assert.equal(evidence.terminal, lethal);
    if (lethal) {
      const drawer = p.host.inspectorModel();
      assert.equal(drawer.story, p.host.screen.story);
      assert.equal(drawer.inspectorZones, p.host.inspectorModel().inspectorZones);
      if (p.host.vm.story) {
        const run = drawer.inspectorZones.find(z => z.id === 'run');
        assert.deepEqual(run.stacks.filter(s => s.rivet === 'ready').map(s => s.count), [1]);
      }
    }
    if (!lethal) assert.equal(evidence.verified, false);
    assert.deepEqual(evidence.cues.filter(c => c.kind === 'rivet'),
      [{ kind: 'rivet', amount: 3, targetId: 'player', cardInstanceId: 'card-11' }]);
    assert.deepEqual(p.sounds.map(s => s.id).filter(id => ['legacy.rivet', 'combat.block'].includes(id)), ['legacy.rivet']);
    p.host.render();
    assert.equal(p.sounds.filter(s => s.id === 'legacy.rivet').length, 1);
  }
});

test('verified letter reaches camp and next departure, review and fallback never archive twice', async t => {
  const letter = prefix(Infinity, 'letter1', withArcMemory(engine));
  const [memory] = readKeepsakes(letter);
  assert.ok(memory.played);
  const reviews = [];
  const p = await mount(t, { real: letter, keepsakeMarkup(record, options) {
    reviews.push([record, options.review, typeof options.print]);
    return '<article>Reviewed</article>';
  } });
  assert.equal(p.host.screen.flow.memory, memory);
  p.click('letter-close');
  await settled();
  assert.equal(p.commits[0].op, 'letter');
  assert.match(p.bands.innerHTML, /camp-portal.*data-arc-local="memory-open".*weekly coal cart/s);
  const modal = p.elements.get('.worlds-sheet');
  const opener = p.click('memory-open', true);
  assert.deepEqual(reviews, [[memory, true, 'function']]);
  assert.match(modal.innerHTML, /Reviewed.*data-arc-local="memory-close"/s);
  assert.doesNotMatch(modal.innerHTML, /letter-close|confirm-verb/);
  p.click('memory-close', true);
  modal.dispatchEvent(new Event('close'));
  assert.equal(document.activeElement, opener);
  p.location.hash = '#portal/chronicle';
  window.dispatchEvent(new Event('hashchange'));
  await settled();
  const target = p.element();
  Object.assign(target.dataset, { hamletDestination: 'chronicle', destination: 'tower:24' });
  p.click('destination', true, 0, target);
  assert.match(modal.innerHTML, /data-arc-memory-brief.*weekly coal cart/s);
  assert.equal(p.writes.length, 1);
  assert.deepEqual(p.sounds, []);
  const camp = withArcMemory(engine).stepArc(letter, Object.freeze(p.commits[0])).state;
  const fallback = await mount(t, { real: camp });
  fallback.click('memory-open', true);
  assert.match(fallback.elements.get('.worlds-sheet').innerHTML, /weekly coal cart/);
  assert.deepEqual(fallback.writes, []);
  const broken = await mount(t, { real: camp, memories() { throw Error('missing evidence'); } });
  assert.match(broken.bands.innerHTML, /camp-portal/);
  assert.doesNotMatch(broken.bands.innerHTML, /memory-open|weekly coal cart/);
  assert.deepEqual(broken.writes, []);
});

test('a Story press cannot survive dragging out, cancellation, blur, multitouch or a repaint', async t => {
  const p = await mount(t, { real: prefix(37) });
  const root = p.elements.get('#game');
  const node = p.element();
  const key = Object.keys(p.host.screen.actions).find(k => p.host.screen.actions[k].key === 'rest/-/-');
  assert.ok(key);
  node.dataset.arcAction = key;
  node.dataset.arcChoiceKey = 'rest/-/-';
  node.contains = other => other === node;
  const closest = node.closest.bind(node);
  node.closest = selector => selector.startsWith('button') ? node : closest(selector);
  node.click = () => p.click(key, false, 0, node);
  let mounted = [node];
  p.bands.querySelectorAll = selector => selector.startsWith('button[') ? mounted : [];
  p.host.render();
  function pointer(type, target = node, pointerId = 1) {
    const event = Object.assign(new Event(type), { pointerId, isPrimary: pointerId === 1, button: 0, clientX: 10, clientY: 10 });
    Object.defineProperty(event, 'target', { value: target });
    document.dispatchEvent(event);
    root.dispatchEvent(event);
  }
  for (const cancel of [
    () => pointer('pointermove', p.element()), () => pointer('pointercancel'),
    () => window.dispatchEvent(new Event('blur')), () => pointer('pointerdown', p.element(), 2),
    () => { document.hidden = true; document.dispatchEvent(new Event('visibilitychange')); document.hidden = false; },
    () => p.host.render(),
  ]) {
    pointer('pointerdown');
    cancel();
    pointer('pointerup');
    await settled();
    assert.deepEqual(p.commits, []);
  }
  mounted = [];
  p.host.render();
  node.click();
  assert.deepEqual(p.commits, []);
  mounted = [node];
  p.host.render();
  pointer('pointerdown');
  pointer('pointerup');
  await settled();
  assert.deepEqual(p.commits.map(c => c.verbId), ['rest']);
});

test('a frozen local detail action can only open a newly gained relic and restores its opener', async t => {
  const p = await mount(t, { real: prefix(5) });
  const modal = p.elements.get('.worlds-sheet');
  const action = Object.entries(p.host.screen.actions).find(([, a]) => a.id === 'relic-detail');
  assert.ok(action && Object.isFrozen(action[1]));
  p.click('relic-detail-lodged-rivet');
  assert.equal(modal.open, false);
  const opener = p.click(action[0]);
  assert.equal(modal.dataset.sheet, 'relic-detail');
  assert.match(modal.innerHTML, /Slag Apron/);
  assert.doesNotMatch(modal.innerHTML, /confirm-verb/);
  modal.close();
  modal.dispatchEvent(new Event('close'));
  assert.equal(document.activeElement, opener);
  assert.deepEqual([p.writes, p.sounds], [[], []]);
});

test('cancelling Work restores the initiating button even when the press did not focus it', async t => {
  const p = await mount(t, { real: prefix(44) });
  const modal = p.elements.get('.worlds-sheet');
  p.elements.get('h1').focus();
  const work = clickChoice(p, 'work/-/-');
  assert.equal(modal.dataset.sheet, 'arc-confirm');
  assert.equal(modal.open, true);
  modal.focus();
  p.click('close-sheet', true);
  assert.equal(modal.open, false);
  modal.dispatchEvent(new Event('close'));
  assert.equal(document.activeElement, work);
  assert.deepEqual([p.commits, p.writes], [[], []]);
});

test('a failed art image reveals its emblem without changing the image source', async t => {
  const p = await mount(t, { real: prefix(5) });
  const frame = p.element();
  frame.dataset.hasArt = 'true';
  const image = Object.assign(p.element(), { tagName: 'IMG', hidden: false, src: 'broken.webp',
    closest: selector => selector === '.art[data-has-art="true"]' ? frame : null });
  const error = new Event('error');
  Object.defineProperty(error, 'target', { value: image });
  p.elements.get('#game').dispatchEvent(error);
  assert.equal(frame.dataset.hasArt, 'false');
  assert.equal(image.hidden, true);
  assert.equal(image.src, 'broken.webp');
});

test('hidden Story tabs can preview Journey and Recall but cannot confirm, edit or submit', async t => {
  const p = await mount(t, { real: prefix(19) });
  document.hidden = true;
  p.click('escort-guard');
  p.click('journey');
  assert.ok(p.host.screen.actions.recall);
  p.click('recall');
  assert.equal(p.host.screen.actions['confirm-recall'].id, 'recall');
  p.click('confirm-recall');
  await settled();
  assert.deepEqual([p.quotes, p.commits, p.writes], [[], [], []]);

  const draft = await mount(t, { real: prefix(5) });
  clickChoice(draft, 'draft/-/grit');
  document.hidden = true;
  clickChoice(draft, 'draft/-/kiln-tap');
  draft.click('draft-take');
  assert.equal(draft.host.screen.flow.selectedKey, 'draft/-/grit');
  assert.deepEqual([draft.quotes, draft.writes], [[], []]);

  const legacy = await mount(t, { real: prefix(47) });
  const keep = legacy.element();
  Object.assign(keep.dataset, { arcLocal: 'legacy-edit', legacyKind: 'keep', legacyKey: 'group:card-11', legacyDesired: '1' });
  legacy.bands.querySelectorAll = selector => selector.includes('[data-arc-local') ? [keep] : [];
  legacy.host.render();
  document.hidden = true;
  legacy.click(undefined, false, 0, keep);
  legacy.click('legacy-skip');
  assert.deepEqual(legacy.host.screen.legacyDraft.chosenIds, []);
  assert.deepEqual(legacy.quotes, []);
  document.hidden = false;
  legacy.click('legacy-skip');
  assert.equal(legacy.elements.get('.worlds-sheet').open, true);
  document.hidden = true;
  legacy.click('confirm-verb', true);
  await settled();
  assert.deepEqual([legacy.commits, legacy.writes, draft.commits], [[], [], []]);
});

test('a cancelled decision consumes one trailing trusted click but Guard accepts a click without pointer events', async t => {
  const p = await mount(t, { real: prefix(19) });
  const root = p.elements.get('#game'), guard = p.element();
  guard.dataset.arcAction = 'escort-guard';
  guard.matches = selector => selector === 'button';
  guard.contains = target => target === guard;
  const closest = guard.closest.bind(guard);
  guard.closest = selector => selector.startsWith('button') ? guard : closest(selector);
  function pointer(type, target = guard) {
    const event = Object.assign(new Event(type), { pointerId: 1, isPrimary: true, button: 0, clientX: 10, clientY: 10 });
    Object.defineProperty(event, 'target', { value: target });
    document.dispatchEvent(event);
    root.dispatchEvent(event);
  }
  function trustedClick() {
    const event = new Event('click', { cancelable: true });
    Object.defineProperties(event, { target: { value: guard }, isTrusted: { value: true }, detail: { value: 1 } });
    root.dispatchEvent(event);
  }
  pointer('pointerdown');
  pointer('pointermove', p.element());
  pointer('pointermove');
  pointer('pointerup');
  trustedClick();
  await settled();
  assert.deepEqual([p.quotes, p.writes], [[], []]);
  trustedClick();
  await settled();
  assert.deepEqual(p.commits.map(c => c.op), ['guard']);
  assert.deepEqual(p.writes, [WORLDS_SAVE_KEY]);
});

test('Story lifetime releases global listeners and stops reading on disposal', async t => {
  const { host, reads } = await mount(t, { raw: arcRoot });
  assert.equal(host.canLeave(), false);
  assert.equal(host.safeForUpdate(), false);
  assert.equal(getEventListeners(window.visualViewport, 'resize').length, 1);
  host.dispose();
  host.dispose();
  const count = reads.length;
  assert.equal(getEventListeners(window.matchMedia(), 'change').length, 0);
  for (const target of [window, document, window.visualViewport]) {
    for (const type of ['storage', 'pageshow', 'pagehide', 'resize', 'visibilitychange', 'hashchange',
      'freeze', 'pointerdown', 'pointerup', 'pointermove', 'pointercancel', 'keydown', 'click', 'blur']) {
      assert.equal(getEventListeners(target, type).length, 0, type);
      target.dispatchEvent(new Event(type));
    }
  }
  await settled();
  assert.equal(reads.length, count);
});

test('host import is inert with only declared stylesheet and template contracts', async () => {
  const module = await import('../../src/ui/worlds-app.js');
  assert.equal(module.HOST_MODE, 'worlds');
  assert.equal(module.HOST_STYLES.length, 9);
  assert.match(module.createHostTemplate(), /class="inspector"/);
  for (const file of ['worlds-app', 'story-host']) {
    const source = await readFile(new URL('../../src/ui/' + file + '.js', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /from ['"][^'"]*\/(?:tavern-app|pantheon-[^'"]*|traveler-storage|custom-storage|custom-view|app)\.js['"]/);
  }
});

test('boot consumes the current empty admission once and preserves seed type', async t => {
  const route = { routeKey: 'launch' };
  const bootIntent = Object.freeze({ routeToken: 'launch', generation: null, job: 'rogue', seed: '0',
    singleUse: true, rules: 'arc/2', cupGameId: 'kiln-cup-duel/2', generations: Object.freeze({ v1: null, v2: null }),
    signal: new AbortController().signal, intentId: 'launch', isCurrent: () => true });
  for (const seed of ['0', 0]) {
    const p = await mount(t, { options: { route, bootIntent: Object.freeze({ ...bootIntent, seed, intentId: typeof seed }) } });
    assert.equal(p.commits.length, 1);
    assert.deepEqual(p.stats.requirements, [true, true]);
    assert.equal(p.commits[0].init.seed, seed);
    assert.equal(p.commits[0].init.initialJobId, 'rogue');
    assert.equal(p.commits[0].init.start, 'quick');
    await p.host.refresh(route);
    assert.equal(p.commits.length, 1);
  }
  for (const override of [{ generation: 1 }, { routeToken: 'stale' }, { isCurrent: () => false }]) {
    const p = await mount(t, { options: { route, bootIntent: Object.freeze({ ...bootIntent, ...override }) } });
    assert.deepEqual(p.writes, []);
  }
  const occupied = await mount(t, { raw: arcRoot, options: { route, bootIntent } });
  assert.deepEqual(occupied.writes, []);
});

function idleCamp() {
  return engine.createArc({ ...campaignCase('legacy').init, start: 'camp' });
}

test('active Story prepares its offline packages once even if preparation fails and the board repaints', async t => {
  const calls = [];
  const offline = {
    setRun(keys) { calls.push([...keys]); },
    async prepare(options) { calls.push(options); throw new Error('offline'); },
  };
  const p = await mount(t, { real: campaign(0), hash: '', options: { release: { offline } } });
  const packages = ['worlds', 'story-quick', 'story-current',
    'table-cup-v1'];
  assert.deepEqual(calls, [packages, { auto: true }]);
  p.host.render();
  p.host.render();
  await settled();
  assert.deepEqual(calls, [packages, { auto: true }]);
});

test('Camp opens preferences and restores focus to the current Settings control', async t => {
  const p = await mount(t, { real: idleCamp(), hash: '#camp' });
  const dialog = p.elements.get('.worlds-sheet');
  const topBar = p.element(), fallback = p.element();
  p.elements.set('[data-control="open-settings"]', topBar);
  p.elements.set('[data-control="settings"]', fallback);
  for (const [id, button] of [['open-settings', topBar], ['settings', fallback]]) {
    p.click(id, true, 0, button);
    assert.equal(dialog.open, true);
    assert.equal(dialog.dataset.sheet, 'preferences');
    dialog.focus();
    p.click('close-sheet', true);
    assert.equal(dialog.open, false);
    dialog.dispatchEvent(new Event('close'));
    assert.equal(document.activeElement, button);
    p.elements.delete('[data-control="open-settings"]');
  }
  assert.deepEqual(p.writes, []);
});

test('idle Camp gates Settings, coverage, pointer activity, freeze and update safety', async t => {
  const packages = [], covers = [], bound = [];
  const release = {
    offline: { setRun: keys => packages.push(keys) },
    panelModel: () => ({}), bindPanel: dialog => bound.push(dialog),
  };
  const p = await mount(t, { real: idleCamp(), hash: '#camp', options: {
    release, contextRails: { setModal: value => covers.push(value) },
  } });
  const root = p.elements.get('#game');
  assert.equal(p.host.safeForUpdate(), true);
  assert.deepEqual(packages, [['worlds', 'story-quick', 'story-current']]);
  root.dispatchEvent(new Event('pointerdown'));
  assert.equal(p.host.canLeave(), false);
  document.dispatchEvent(new Event('pointercancel'));
  p.click('settings', true);
  assert.equal(p.host.canLeave(), false);
  assert.equal(p.host.safeForUpdate(), true);
  assert.equal(bound[0], p.elements.get('.worlds-sheet'));
  assert.match(bound[0].innerHTML, /data-release-panel="dev"/);
  p.click('close-sheet', true);
  assert.deepEqual(covers, [true, false]);
  assert.equal(p.host.safeForUpdate(), true);
  document.dispatchEvent(new Event('freeze'));
  assert.equal(p.host.canLeave(), false);
  document.dispatchEvent(new Event('resume'));
  assert.equal(p.host.safeForUpdate(), true);
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(p.host.safeForUpdate(), false);
});

test('only preferences permits updates on idle Camp and still blocks navigation', async t => {
  const p = await mount(t, { real: idleCamp(), hash: '#camp' });
  const sheet = p.elements.get('.worlds-sheet');
  const inspector = p.elements.get('.inspector');
  p.click('open-settings', true);
  assert.equal(sheet.open, true);
  assert.equal(sheet.dataset.sheet, 'preferences');
  assert.equal(p.host.safeForUpdate(), true);
  assert.equal(p.host.canLeave(), false);
  assert.equal(p.host.canLeave({ mode: 'tavern' }), false);
  inspector.showModal();
  assert.equal(p.host.safeForUpdate(), false);
  inspector.close();
  p.click('close-sheet', true);
  for (const id of ['hamlet-building-hearth-infirmary', 'hamlet-vault']) {
    p.click(id, true);
    assert.equal(sheet.open, true);
    assert.notEqual(sheet.dataset.sheet, 'preferences');
    assert.equal(p.host.safeForUpdate(), false);
    p.click('close-sheet', true);
  }
  assert.deepEqual(p.writes, []);
});

test('Camp recommendation rechecks the public track and opens the original confirmation path', async t => {
  const p = await mount(t, { real: idleCamp(), hash: '#camp' });
  const { kind, suggestion } = p.host.priority;
  assert.equal(kind, 'idle');
  assert.equal(suggestion.kind, 'upgrade');
  const { trackId, buildingId } = suggestion;
  const link = p.element(), upgrade = p.element();
  Object.assign(link.dataset, { buildingId, trackId: 'unknown' });
  p.click('camp-suggestion-upgrade', true, 1, link);
  const dialog = p.elements.get('.worlds-sheet');
  assert.equal(dialog.open, false);
  link.dataset.trackId = trackId;
  const id = 'hamlet-upgrade-' + trackId;
  p.elements.set('[data-control="' + id + '"]', upgrade);
  p.click('camp-suggestion-upgrade', true, 1, link);
  assert.equal(dialog.dataset.sheet, 'hamlet-building');
  assert.equal(document.activeElement, upgrade);
  assert.match(dialog.innerHTML, new RegExp(id));
  Object.assign(upgrade.dataset, { worldFixed: 'upgrade-track', eraEntity: trackId });
  p.click(id, true, 1, upgrade);
  assert.equal(dialog.dataset.sheet, 'upgrade-track');
  assert.deepEqual(p.writes, []);
  assert.equal(p.quotes.at(-1).entityId, trackId);
  p.click('confirm-verb', true);
  p.click('confirm-verb', true);
  assert.equal(p.host.safeForUpdate(), false);
  await settled();
  assert.equal(p.commits.length, 1);
  assert.equal(p.commits[0].entityId, trackId);
  assert.equal(p.quotes.at(-1).confirmed, true);
});

test('rails inspect only current public hand, prioritize selection and omit private data', async t => {
  const published = [];
  const real = campaign(0);
  const p = await mount(t, { real, options: { publishContext: model => published.push(model) } });
  const [first, second] = p.host.vm.cards;
  function point(type, id) {
    const target = p.element();
    target.dataset.cardId = id;
    target.textContent = 'private hidden draw';
    const event = new Event(type);
    Object.defineProperty(event, 'target', { value: target });
    p.bands.dispatchEvent(event);
  }
  point('pointerover', 'unknown');
  assert.equal(published.at(-1).right.source, 'static');
  point('pointerover', first.id);
  assert.equal(published.at(-1).right.source, 'hover');
  point('focusin', second.id);
  assert.equal(published.at(-1).right.source, 'focus');
  p.card(first.id);
  const model = published.at(-1);
  assert.equal(model.right.source, 'selected');
  assert.equal(model.right.lines[0], first.name);
  assert.ok(model.right.lines.includes('Cost ' + first.cost));
  assert.doesNotMatch(JSON.stringify(published), /private hidden draw|arc-fixture|drawPile|futureDrops|hiddenCups|veins/);
  assert.equal(p.host.canLeave(), false);
  assert.equal(p.host.safeForUpdate(), false);
});

const campDestinations = [
  { mode: 'tavern', href: './tavern.html' },
  { mode: 'custom', href: './custom.html#sandbox' },
];

test('idle Camp allows Tavern and Sandbox visits while away, pending or recovering, but blocks updates', async t => {
  for (const save of [{ real: campaign(0) }, { pending: { kind: 'letter' } }, { recovery: true }]) {
    const p = await mount(t, { raw: arcRoot, hash: '#camp', ...save });
    for (const target of campDestinations) assert.equal(p.host.canLeave(target), true, target.mode);
    assert.equal(p.host.safeForUpdate(), false);
    p.click('settings', true);
    assert.equal(p.elements.get('.worlds-sheet').open, true);
    assert.equal(p.elements.get('.worlds-sheet').dataset.sheet, 'preferences');
    assert.equal(p.host.safeForUpdate(), false);
    for (const target of campDestinations) assert.equal(p.host.canLeave(target), false, target.mode);
    assert.deepEqual(p.writes, []);
  }
});

test('pending and active Camp use verified resume without a new write', async t => {
  for (const pending of [null, { kind: 'refit' }, { kind: 'letter' }, { kind: 'legacy' }, { kind: 'deploy' }, { kind: 'contract' }]) {
    const p = await mount(t, { pending, raw: arcRoot, hash: '#camp' });
    assert.equal(p.host.priority.kind, pending ? 'pending' : 'active');
    assert.equal(p.host.priority.primary.control, 'resume-story');
    assert.equal(p.host.canLeave(), false);
    assert.equal(p.host.safeForUpdate(), false);
    p.click('resume-story', true);
    await settled();
    assert.equal(p.location.hash, '');
    assert.deepEqual(p.writes, []);
    assert.equal(p.stats.reads, 1);
  }
});

test('ordinary Camp and malformed return links never touch Custom storage', async t => {
  for (const hash of ['#camp', '#camp/return/demo/01', '#camp/return/demo/1']) {
    const p = await mount(t, { real: idleCamp(), hash });
    const valid = hash.endsWith('/1');
    assert.equal(p.reads.includes('sgstory.custom.v1'), valid);
    if (valid) assert.ok(p.host.priority.returnLine);
    if (hash === '#camp') {
      p.click('camp-returns', true);
      for (let i = 0; i < 20 && !p.elements.get('.worlds-sheet').open; ++i) await settled();
      assert.equal(p.elements.get('.worlds-sheet').dataset.sheet, 'camp-returns');
      assert.equal(p.reads.includes('sgstory.custom.v1'), true);
    }
    assert.deepEqual(p.writes, []);
  }
});

async function mountRouted(t, hash, save = {}) {
  const route = { mode: 'worlds', routeKey: 'a', hash };
  const visits = [];
  async function navigate(href) {
    const next = { ...route, hash: new URL(href, 'https://example.org').hash };
    if (!p.host.canLeave(next)) return false;
    visits.push(next.hash);
    p.location.hash = next.hash;
    await p.host.refresh(next);
    return true;
  }
  const p = await mount(t, { ...save, hash, options: { route, navigate } });
  return { ...p, visits, navigate };
}

test('routed legacy Camp reads worlds/7 and worlds/8 without opening the coordinator', async t => {
  for (const raw of [worldsTowerCodec().encode(start()), towerEnvelopeFor(serializeTraveler(createTraveler()))]) {
    const legacyState = memorySlot(raw).codec.decode(raw).run.state;
    const p = await mountRouted(t, '#camp', { raw, legacy: true, legacyState });
    assert.equal(p.host.priority.kind, 'idle');
    assert.equal(p.stats.turns, 0);
    assert.equal(p.stats.opens, 0);
    assert.deepEqual(p.stats.legacy, []);
    assert.deepEqual(p.writes, []);
  }
});

test('routed legacy embark renders the saved expedition without Arc metadata', async t => {
  const legacyState = createTraveler();
  const raw = towerEnvelopeFor(serializeTraveler(legacyState));
  const p = await mountRouted(t, '#portal/chronicle', { raw, legacy: true, legacyState });
  const { exclusive } = memorySlot();
  openWorldsTravelerSlot = writer => openCoordinatedWorldsTravelerSlot(writer, exclusive);
  p.host.commit(stamp(legacyState, verb('embark', 'tower:21', { routeKind: 'chronicle', loadout: {} })));
  await settled();
  assert.deepEqual(p.visits, ['']);
  assert.equal(p.host.vm.phase, 'junction');
  assert.match(p.bands.innerHTML, /data-node-id=/);
  assert.equal(p.writes.filter(key => key === WORLDS_SAVE_KEY).length, 1);
});

test('Camp registration closes the building sheet before visiting Chronicle', async t => {
  const p = await mountRouted(t, '#camp');
  const sheet = p.elements.get('.worlds-sheet');
  p.click('hamlet-building-hearth-infirmary', true);
  assert.equal(sheet.open, true);
  assert.match(sheet.innerHTML, /data-control="camp-register"/);
  document.hidden = true;
  assert.equal(p.host.canLeave({ mode: 'tavern' }), false);
  p.click('camp-register', true);
  await settled();
  assert.deepEqual(p.visits, ['#portal/chronicle']);
  assert.equal(sheet.open, false);
  assert.deepEqual(p.writes, []);
});

test('worlds/7 suspend closes Settings before returning to Camp', async t => {
  const legacyState = select(embark(start()));
  const p = await mountRouted(t, '', { raw: worldsTowerCodec().encode(legacyState), legacy: true, legacyState });
  const sheet = p.elements.get('.worlds-sheet');
  p.click('settings', true);
  assert.equal(sheet.open, true);
  assert.match(sheet.innerHTML, /data-control="suspend-story"/);
  p.click('suspend-story', true);
  await settled();
  assert.deepEqual(p.visits, ['#camp']);
  assert.equal(sheet.open, false);
  assert.equal(p.host.safeForUpdate(), false);
  assert.deepEqual(p.writes, []);
});

test('away Camp allows Story archive and return views without authorizing an update', async t => {
  const p = await mountRouted(t, '#camp', { real: campaign(0) });
  for (const hash of ['#portal/echo', '#portal/chronicle', '#start', '#camp/return/demo/1']) {
    assert.equal(p.host.canLeave({ mode: 'worlds', hash }), true, hash);
  }
  assert.equal(p.host.safeForUpdate(), false);
  await p.navigate('./worlds.html#portal/echo');
  assert.deepEqual(p.visits, ['#portal/echo']);
  assert.equal(p.host.safeForUpdate(), false);
  assert.deepEqual(p.writes, []);
});

test('router retains Story ownership across pause, Camp and resume with the same public hand', async t => {
  const p = await mountRouted(t, '', { real: campaign(0) });
  const { visits } = p;
  const hand = () => p.host.vm.cards.map(c => c.id);
  const before = hand();
  p.click('pause');
  assert.equal(p.host.canLeave({ mode: 'tavern' }), false);
  p.click('camp');
  await settled();
  assert.equal(p.host.priority.kind, 'paused');
  for (const target of campDestinations) assert.equal(p.host.canLeave(target), true, target.mode);
  assert.equal(p.host.safeForUpdate(), false);
  p.click('open-settings', true);
  assert.equal(p.elements.get('.worlds-sheet').open, true);
  assert.equal(p.host.safeForUpdate(), false);
  p.click('close-sheet', true);
  p.click('resume-story', true);
  await settled();
  assert.deepEqual(visits, ['#camp', '']);
  assert.deepEqual(hand(), before);
  assert.deepEqual(p.writes, []);
  assert.equal(p.stats.reads, 1);
});

test('frozen Story boot creates one v2 identity and cannot be consumed by another mount', async t => {
  const route = { routeKey: 'launch' };
  const bootIntent = Object.freeze({ routeToken: 'launch', generation: null, job: 'rogue', value: 0,
    singleUse: true, rules: 'arc/2', cupGameId: 'kiln-cup-duel/1', generations: Object.freeze({ v1: null, v2: null }),
    signal: new AbortController().signal, intentId: 'launch', isCurrent: () => true });
  const disk = {};
  const p = await mount(t, { disk, options: { route, bootIntent } });
  assert.deepEqual(p.writes, [WORLDS_SAVE_KEY_V2]);
  const root = JSON.parse(JSON.parse(disk[WORLDS_SAVE_KEY_V2]).snapshot);
  assert.deepEqual([root.schema, root.rules, root.startCup, root.init.seed], ['worlds/10', 'arc/2', bootIntent.cupGameId, 0]);
  const duplicate = await mount(t, { disk: {}, options: { route, bootIntent } });
  assert.deepEqual(duplicate.writes, []);
});

test('camp embark selects Classic without writes and bridges the original v1 campaign', async t => {
  const disk = storySnapshot(locked('9-returned')), original = disk[WORLDS_SAVE_KEY];
  const p = await mount(t, { disk, hash: '#portal/chronicle' });
  const target = p.element();
  Object.assign(target.dataset, { hamletDestination: 'chronicle', destination: 'tower:21' });
  p.click('depart', true, 1, target);
  const modal = p.elements.get('.worlds-sheet');
  assert.match(modal.innerHTML, /cup-pantheon"[^>]+aria-pressed="true"/);
  p.click('hamlet-review', true);
  p.click('cup-classic');
  assert.deepEqual(p.writes, []);
  p.click('hamlet-depart', true);
  await settled();
  assert.equal(disk[WORLDS_SAVE_KEY], original);
  assert.equal(p.writes.length, 2);
  assert.match(p.writes[0], /\.v1\.arc10\..+\.base\./);
  assert.equal(p.writes[1], WORLDS_SAVE_KEY_V2);
  const root = JSON.parse(JSON.parse(disk[WORLDS_SAVE_KEY_V2]).snapshot);
  assert.equal(root.schema, 'worlds/10');
  assert.equal(root.tail[0].command.cupGameId, 'kiln-cup-duel/1');
});

test('v2 ignores retained root mutations and rechecks referenced pages on persisted restore', async t => {
  const disk = storySnapshot(locked('10-bridge'));
  const p = await mount(t, { disk, hash: '' });
  const screen = p.host.screen;
  disk[WORLDS_SAVE_KEY] = locked('9-quick').root;
  for (const key of [WORLDS_SAVE_KEY, WORLDS_SAVE_KEY + '.arc9.unrelated'])
    window.dispatchEvent(Object.assign(new Event('storage'), { key }));
  await settled();
  assert.equal(p.host.screen, screen);
  p.host.commit({ type: 'END_TURN' });
  await settled();
  assert.deepEqual(p.writes, [WORLDS_SAVE_KEY_V2]);
  delete disk[Object.keys(disk).find(key => key.includes('.base.'))];
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  await settled();
  assert.match(p.bands.innerHTML, /data-portal-camp="recovery"/);
  assert.match(p.bands.innerHTML, /data-control="camp-recovery"/);
});

test('a protected Story portal only offers retry', async t => {
  const p = await mount(t, { disk: { [WORLDS_SAVE_KEY]: 'corrupt' }, hash: '#portal/chronicle' });
  assert.match(p.bands.innerHTML, /data-control="reload-save"/);
  assert.doesNotMatch(p.bands.innerHTML, /camp-recovery|replace-|new-campaign|start-warrior/);
  assert.deepEqual(p.writes, []);
});

test('corrupt or future roots have no replacement path even through settings', async t => {
  const future = towerEnvelopeFor(JSON.stringify({ schema: 'worlds/11' }));
  for (const disk of [{ [WORLDS_SAVE_KEY]: '{broken' }, { [WORLDS_SAVE_KEY]: future }, { [WORLDS_SAVE_KEY_V2]: future },
    { [WORLDS_SAVE_KEY]: locked('9-quick').root, [WORLDS_SAVE_KEY_V2]: '' }]) {
    const p = await mount(t, { disk, hash: '#camp' });
    assert.match(p.bands.innerHTML, /data-portal-camp="recovery"/);
    assert.match(p.bands.innerHTML, /camp-tavern-badge/);
    assert.match(p.bands.innerHTML, /data-control="camp-recovery"/);
    assert.doesNotMatch(p.bands.innerHTML, /data-control="replace-/);
    p.click('camp-recovery', true);
    const sheet = p.elements.get('.worlds-sheet');
    assert.equal(sheet.open, true);
    assert.match(sheet.innerHTML, /data-control="reload-save"/);
    assert.doesNotMatch(sheet.innerHTML, /replace-|new-campaign/);
    p.click('new-campaign', true);
    p.click('replace-warrior', true);
    assert.equal(sheet.dataset.sheet, 'new-campaign');
    assert.deepEqual(p.writes, []);
  }
});

test('F22 deployment persists an armed badge and cues exactly the next saved opening', async t => {
  const bytes = deployment(true);
  for (const pick of ['block', 'energy']) {
    const disk = storySnapshot(bytes);
    const p = await mount(t, { disk, hash: '' });
    assert.match(p.bands.innerHTML, /data-deployment-choice/);
    p.click('deploy-' + pick);
    await settled();
    assert.match(p.bands.innerHTML, /data-deployment-badge/);
    assert.equal(p.sounds.some(s => s.id === 'dig.deploy'), false);
    p.click('door-kiln:2:7:0');
    await settled();
    assert.match(p.elements.get('.notice').innerHTML, new RegExp('data-deployment-pick="' + pick + '"'));
    assert.equal(p.sounds.filter(s => s.id === 'dig.deploy').length, 1);
    assert.deepEqual(p.writes, [WORLDS_SAVE_KEY_V2, WORLDS_SAVE_KEY_V2]);
    p.host.render();
    await p.host.refresh({ hash: '' }, { persisted: true });
    assert.equal(p.sounds.filter(s => s.id === 'dig.deploy').length, 1);
  }
});

test('versioned run packages stay stable through v2 play, claim and ordinary repaints', async t => {
  for (const [stage, key] of [['10-quick', 'table-kiln-cup-duel'], ['10-claim', 'table-kiln-cup-duel'],
    ['9-claim', 'table-cup-v1']]) {
    const calls = [];
    const offline = { setRun: keys => calls.push(keys), async prepare(options) { calls.push(options); } };
    const p = await mount(t, { disk: storySnapshot(locked(stage)), hash: '', options: { release: { offline } } });
    p.host.render();
    p.host.render();
    await settled();
    assert.deepEqual(calls, [['worlds', 'story-quick', 'story-current', key], { auto: true }]);
  }
});
