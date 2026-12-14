import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getEventListeners } from 'node:events';
import { mountTablePresentation } from '../../src/ui/table-motion.js';
import { mountPresentationLife } from '../../src/ui/presentation-life.js';
import { dwarvenSaboteurDuel as mine } from '../../src/engine/dwarven-saboteur-duel.js';
import { saboteurDeal } from '../fixtures/saboteur-policy.js';
import { SABOTEUR_DIG_PRINTING } from '../../src/worlds/minigame-printings.js';

const forge = 'forge-overheat/1', cup = 'kiln-cup-duel/2', dig = 'dwarven-vein-dig/2';
const tray = ['hermes', 'zeus', 'ares'];
const beforeCup = { tray, phase: 'tray', round: 1, handCap: 3, hand: [], cups: [], trialIds: [],
  playerTipsy: 0, keeperTipsy: 0, playerMaxTipsy: 13 };
const afterCup = { ...beforeCup, phase: 'play', cups: tray.map((_, slot) => ({ slot, id: null, value: null })) };
const tick = () => new Promise(resolve => setImmediate(resolve));
function fire(target, type, props) {
  const event = Object.assign(new Event(type, { cancelable: true }), props);
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

function fixture(t, { kind = 'story', reduced = false, inject = false, live = {}, setup, ...options } = {}) {
  const events = new EventTarget(), motion = Object.assign(new EventTarget(), { matches: reduced });
  const doc = Object.assign(new EventTarget(), { defaultView: events });
  events.matchMedia = () => motion;
  events.document = doc;
  const animations = [], sounds = [], stops = [], plans = [], finishes = [];
  const audio = { play: (id, opts) => sounds.push({ id, ...opts }), stop: tag => stops.push(tag) };
  const signal = new AbortController();
  const root = Object.assign(new EventTarget(), {
    ownerDocument: doc, dataset: {}, clientWidth: 360, clientHeight: 640, isConnected: true,
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 360, height: 640 }),
    querySelector: () => root, querySelectorAll: () => [],
    animate(frames, timing) {
      const animation = { timing, cancel() { this.cancelled = true; } };
      animations.push(animation);
      return animation;
    },
  });
  setup?.(root, events);
  const host = { kind, current: () => live, onPlan: p => plans.push(p), onFinish: p => finishes.push(p) };
  const life = inject ? mountPresentationLife({ root }) : undefined;
  const api = mountTablePresentation({ root, host, audio, life, signal: signal.signal, ...options });
  t.after(() => { api.dispose(); life?.dispose(); });
  function turn(gameId = forge, action = ['mg-coal'], before = { temperature: 14 }, after = { temperature: 21 },
    revision = 10) {
    const sceneId = 'scene', beforePublic = { gameId, view: before, revision };
    const token = api.capture(beforePublic, { action, sceneId });
    return { sceneId, revision: revision + 1, action, beforePublic, afterPublic: { gameId, view: after }, token };
  }
  const lock = () => ({ ...turn(cup, ['mg-cup-lock'], beforeCup, afterCup), cinemaAllowed: true });
  return { ...api, turn, lock, root, signal, events, motion, doc, animations, sounds, stops, plans, finishes, life };
}

test('C4 has a single literal cinema edge and M0 stays behind it', () => {
  const source = file => readFileSync(new URL('../../src/ui/' + file + '.js', import.meta.url), 'utf8');
  const motion = source('table-motion');
  assert.doesNotMatch(motion, /(?:from|import)\s*['"][^'"]*(?:pantheon-|table-cinema)/);
  assert.equal(motion.split("import('./table-cinema.js')").length, 2);
  for (const part of ['art', 'audio', 'fx']) assert.ok(source('table-cinema').includes("./pantheon-" + part + '.js'));
});

for (const kind of ['story', 'sandbox', 'tavern']) {
  test(kind + ' captures before save and consumes one host revision, with no command-count assumption', async t => {
    const f = fixture(t, { kind });
    f.events.localStorage = { getItem: key => key === 'sgstory.combat.pace.v1' ? 'fast' : null };
    const failed = f.turn();
    assert.equal(await f.publish({ ...failed, saved: false }), false);
    assert.equal(f.getState().pending, false);
    assert.equal(await f.publish(failed), false);
    const p = f.turn();
    p.beforePublic.view.temperature = 99;
    assert.equal(f.getState().pending, true);
    assert.equal(f.animations.length, 0);
    assert.equal(await f.publish({ ...p, revision: 18 }), true);
    assert.equal(f.plans[0].plan.from, 14);
    assert.equal(f.plans[0].plan.durationMs, 272);
    assert.deepEqual(f.sounds.map(x => x.id), ['forge.drop', 'forge.hammer', 'forge.steam']);
    assert.equal(await f.publish(p), false);
    const next = f.turn(forge, ['mg-vent'], { temperature: 10 }, { temperature: 4 }, 18);
    assert.ok(f.animations.every(a => a.cancelled));
    assert.ok(f.sounds.every(s => s.signal.aborted));
    assert.equal(await f.publish(next), true);
    f.cancel();
    f.cancel();
    assert.equal(f.getState().playing, false);
    f.signal.abort();
    f.dispose();
    assert.equal(f.getState().disposed, true);
    assert.equal(getEventListeners(f.root, 'keydown').length, 0);
    assert.equal(f.turn().token, null);
  });
}

test('rejects wrong action, identity, revision, route, locale and stale token before loading', async t => {
  let loads = 0;
  const live = { route: 'table', runId: 'run', tableId: 'one', campaignId: 'campaign', revision: 10 };
  const f = fixture(t, { live, loadCinema: () => { loads++; } });
  assert.equal(f.capture(beforeCup, { action: 'cancel' }), null);
  assert.equal(f.capture({ legal: [] }, { action: ['mg-coal'] }), null);
  const stale = f.lock(), p = f.lock();
  assert.equal(await f.publish(stale), false);
  for (const mismatch of [{ action: ['mg-cup-take', '0'] }, { sceneId: 'other' }, { revision: 10 },
    { route: 'camp' }, { locale: 'zh' }, { tableId: 'two' }, { campaignId: 'next' }, { runId: 'new' },
    { afterPublic: { gameId: forge } }]) {
    assert.equal(await f.publish({ ...p, ...mismatch }), false);
  }
  live.revision = 11;
  live.route = 'camp';
  assert.equal(await f.publish(p), false);
  assert.equal(loads, 0);
});

test('skip swallows only the matching release and click, and cancels batch audio', async t => {
  const f = fixture(t);
  await f.publish(f.turn());
  assert.ok(fire(f.root, 'pointerdown', { pointerId: 7 }));
  assert.equal(f.getState().playing, false);
  assert.ok(f.sounds[0].signal.aborted);
  f.setCovered('sheet', true);
  assert.equal(fire(f.events, 'pointerup', { pointerId: 6 }), false);
  assert.ok(fire(f.events, 'pointerup', { pointerId: 7 }));
  assert.ok(fire(f.events, 'click', { pointerId: 7, detail: 1 }));
  assert.equal(fire(f.events, 'click', { pointerId: 7, detail: 1 }), false);
});

test('Dig reuses actual public delta, no collapse on miss, reduced stays static', async t => {
  const game = saboteurDeal(0, 'tavern/' + SABOTEUR_DIG_PRINTING);
  const action = ['mg-place', 0, 8, 0];
  for (const reduced of [true, false]) {
    const f = fixture(t, { reduced });
    await f.publish(f.turn(dig, action, mine.publicView(game), mine.publicView(mine.step(game, action))));
    assert.equal(f.plans[0].delta.enemy.reason, 'no-target');
    assert.deepEqual(f.sounds.map(s => s.id), ['dig.join']);
    assert.equal(f.animations.length === 0, reduced);
    assert.equal(f.getState().playing, !reduced);
  }
});

test('only matched Story deployment, applied opening and fresh receipt produce dig.deploy', async t => {
  for (const kind of ['story', 'sandbox', 'tavern']) {
    const f = fixture(t, { kind });
    for (const [i, key] of ['other', 'mine'].entries()) {
      const p = f.turn(dig, ['fight'], { deployment: { key: 'mine', pick: 'energy' } },
        { origin: { nodeId: 'fight', opening: { block: 0, energy: 1 } } }, i);
      p.facts = [{ source: 'story', kind: 'deployed', data: { key, nodeId: 'fight' } }];
      await f.publish(p);
      assert.deepEqual(f.sounds.map(s => s.id), kind === 'story' && i ? ['dig.deploy'] : []);
    }
  }
});

test('injected life retains independent covers, idle, freeze and hidden do not replay', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const f = fixture(t, { inject: true });
  await f.publish(f.turn());
  f.setCovered('modal', true);
  f.setCovered('sheet', true);
  f.setCovered('modal', false);
  assert.equal(f.getState().state, 'covered');
  assert.ok(f.sounds[0].signal.aborted);
  f.setCovered('sheet', false);
  const pending = f.turn();
  t.mock.timers.tick(30000);
  assert.equal(f.getState().state, 'idle');
  assert.equal(await f.publish(pending), false);
  f.life.activity();
  fire(f.doc, 'freeze');
  assert.equal(f.getState().state, 'hidden');
  fire(f.doc, 'resume');
  f.doc.hidden = true;
  fire(f.doc, 'visibilitychange');
  assert.equal(f.getState().state, 'hidden');
  f.doc.hidden = false;
  fire(f.doc, 'visibilitychange');
  f.dispose();
  assert.equal(f.life.getState().state, 'active');
});

test('publication abort, BFCache, resize, language, reduced and pace changes invalidate work', async t => {
  for (const reason of ['abort', 'pagehide', 'resize', 'locale', 'motion', 'pace']) {
    let locale = 'en';
    const pace = { pace: 'standard' };
    const f = fixture(t, { locale: () => locale, pace });
    const controller = new AbortController();
    await f.publish({ ...f.turn(), signal: controller.signal });
    if (reason === 'abort') controller.abort();
    else if (reason === 'locale') locale = 'zh';
    else if (reason === 'pace') pace.pace = 'fast';
    else if (reason === 'motion') fire(f.motion, 'change');
    else fire(f.events, reason);
    assert.equal(f.getState().playing, false);
    assert.ok(f.sounds[0].signal.aborted);
    fire(f.events, 'pageshow');
    assert.equal(f.getState().playing, false);
  }
});

test('cinema requires authorized G2c, fails open offline and ignores late module resolution', async t => {
  let loads = 0;
  const f = fixture(t, { loadCinema() { loads++; throw Error('offline'); } });
  assert.equal(await f.publish({ ...f.lock(), routeCommitted: false }), false);
  await f.publish({ ...f.lock(), cinemaAllowed: false });
  await f.publish({ ...f.turn('kiln-cup-duel/1', ['mg-cup-lock'], beforeCup, afterCup, 11), cinemaAllowed: true });
  assert.equal(loads, 0);
  await f.publish({ ...f.lock(), revision: 13 });
  assert.equal(loads, 1);
  assert.equal(f.getState().playing, false);
  const pending = Promise.withResolvers();
  const g = fixture(t, { loadCinema: () => pending.promise });
  const loading = g.publish(g.lock());
  await g.publish({ ...g.turn(), revision: 12 });
  let calls = 0;
  pending.resolve({ playCinema() { calls++; }, mountCinemaArt() { calls++; } });
  assert.equal(await loading, false);
  assert.equal(calls, 0);
  assert.equal(g.getState().playing, true);
});

test('M0 uses untouched geometry, static reduced lock and at most one tap even with denied audio', async t => {
  for (const kind of ['tavern', 'sandbox', 'story']) {
    const calls = [];
    const f = fixture(t, { kind, reduced: true, audio: {
      stop() {}, play(id) { calls.push(id); throw Error('denied'); },
    } });
    const p = f.lock();
    f.root.querySelector = () => null;
    f.root.getBoundingClientRect = () => { throw Error('new board'); };
    assert.equal(await f.publish(p), true);
    assert.deepEqual(calls, ['deal']);
    assert.equal(f.animations.length, 0);
    assert.equal(f.getState().playing, false);
  }
});

test('real M0 queue limits claim/receipt, preserves public order and rejects stale decodes', async t => {
  const previous = globalThis.Image;
  const requests = [], jobs = [];
  t.after(() => {
    if (previous) globalThis.Image = previous;
    else delete globalThis.Image;
  });
  globalThis.Image = class {
    style = {};
    naturalWidth = 100;
    naturalHeight = 100;
    setAttribute() {}
    cloneNode() { return this; }
    decode() {
      requests.push(this.src.split('/').pop().split('.')[0]);
      const job = Promise.withResolvers();
      jobs.push(job);
      return job.promise;
    }
  };
  const f = fixture(t);
  const box = dataset => ({ dataset, style: {}, isConnected: true, setAttribute() {},
    replaceChildren(image) { this.image = image; } });
  const bg = box({}), keeper = box({}), hidden = box({ artBox: '0' });
  const scene = { isConnected: true,
    querySelector: key => ({ '.pantheon-bg': bg, '.pantheon-keeper-art': keeper })[key],
    querySelectorAll: key => key === '[data-art-box]' ? [hidden] : [],
  };
  f.root.querySelector = key => key === '[data-cinema]' ? scene : null;
  const mount = (revision, data) => f.publish({ sceneId: 'table', cinemaAllowed: true, revision,
    afterPublic: { gameId: cup, ...data } });
  for (const data of [{ view: { ...afterCup, phase: 'claim' } }, { receipt: afterCup }]) {
    await mount(requests.length, data);
    assert.deepEqual(requests.slice(-2), ['table-backdrop', 'keeper-calm']);
    jobs.shift().reject(Error('404'));
    jobs.shift().reject(Error('corrupt'));
    await tick();
    assert.equal(jobs.length, 0);
    assert.match(bg.innerHTML, /^<svg/);
    assert.ok(!bg.image);
  }
  assert.equal(requests.length, 4);
  requests.length = 0;
  await mount(5, { view: { ...afterCup, hand: [{ slot: 1, id: 'cupid' }, { slot: 0, id: 'hecate' }] } });
  assert.deepEqual(requests, ['table-backdrop', 'keeper-calm', 'cup-cloche']);
  assert.equal(hidden.dataset.artKey, 'cup-cloche');
  while (requests.length < 12) {
    assert.equal(jobs.length, 3);
    jobs.pop().resolve();
    await tick();
  }
  assert.deepEqual(requests.slice(3), ['brew-hermes', 'brew-zeus', 'brew-ares', 'tarot-hecate',
    'tarot-cupid', 'tarot-back', 'tarot-hermes', 'tarot-zeus', 'tarot-ares']);
  await f.publish(f.turn());
  for (const job of jobs) job.resolve();
  await tick();
  assert.ok(!bg.image && !keeper.image);
  assert.equal(requests.length, 12);
});

test('cold and completed cinema boards paint only the public tray, cups and hand', async t => {
  const { mountCinemaArt } = await import('../../src/ui/table-cinema.js');
  const hand = [{ slot: 2, id: 'hecate' }];
  const pick = { ...afterCup, phase: 'pick', cups: [
    { slot: 2, id: 'hermes' }, { slot: 0, id: null }, { slot: 1, id: 'ares' },
  ] };
  for (const [phase, view, keys] of [
    ['tray', { ...afterCup, phase: 'tray' }, ['brew-hermes', 'brew-zeus', 'brew-ares']],
    ['play', afterCup, Array(3).fill('cup-cloche')],
    ['pick', pick, ['cup-cloche', 'brew-ares', 'brew-hermes']],
    ['claim', { ...pick, phase: 'claim' }, []],
    ['receipt', pick, []],
  ]) {
    const f = fixture(t, { loadCinema: async () => ({ mountCinemaArt, playCinema: flow => flow.onFinish() }) });
    const data = { ...view, hand, keeperTipsy: 6 };
    const afterPublic = { gameId: cup, [phase === 'receipt' ? 'receipt' : 'view']: data };
    for (const action of [false, true]) {
      const box = dataset => ({ dataset, style: {}, setAttribute() {} });
      const cups = tray.map((_, slot) => box({ artBox: String(slot) }));
      const card = box({ tarotArtSlot: '2' }), keeper = box({});
      const scene = {
        querySelector: key => key === '.pantheon-keeper-art' ? keeper : null,
        querySelectorAll: key => key === '[data-art-box]' ? cups : key === '[data-tarot-art-slot]' ? [card] : [],
      };
      f.root.querySelector = key => key === '[data-cinema]' ? scene : null;
      const frame = action ? f.lock() : { sceneId: 'scene', cinemaAllowed: true, revision: 10 };
      assert.ok(await f.publish({ ...frame, afterPublic }));
      assert.equal(keeper.dataset.artKey, 'keeper-flushed');
      assert.deepEqual(cups.map(c => c.dataset.artKey), keys.length ? keys : Array(3).fill(undefined));
      assert.equal(card.dataset.artKey, keys.length ? 'tarot-hecate' : undefined);
    }
  }
});

test('Tavern waits for the replacement view after restore and fails open if publish is cancelled', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let replaced, scene, loads = 0;
  const page = { querySelector: () => scene };
  const f = fixture(t, {
    kind: 'tavern',
    setup(root, events) {
      root.querySelector = key => key === '#tavern-page' ? page : null;
      events.MutationObserver = class {
        constructor(callback) { this.callback = callback; }
        observe(target) { if (target === page) replaced = this.callback; }
        disconnect() {}
      };
    },
    async loadCinema() {
      loads++;
      return { mountCinemaArt(_, view) { scene.phase = view.phase; } };
    },
  });
  const render = () => {
    scene = { style: { visibility: '' }, querySelector: () => ({}) };
    replaced();
    assert.equal(scene.style.visibility, 'hidden');
    assert.equal(scene.phase, undefined);
  };
  const publish = view => f.publish({ sceneId: 'scene', revision: 10, cinemaAllowed: true,
    afterPublic: { gameId: cup, view } });
  render();
  assert.equal(loads, 0);
  await publish(beforeCup);
  assert.deepEqual([scene.style.visibility, scene.phase], ['', 'tray']);
  fire(f.events, 'pagehide');
  fire(f.events, 'pageshow');
  render();
  t.mock.timers.tick(100);
  assert.equal(scene.style.visibility, 'hidden');
  await publish(afterCup);
  assert.deepEqual([scene.style.visibility, scene.phase, loads], ['', 'play', 1]);
  f.cancel();
  render();
  t.mock.timers.tick(200);
  assert.equal(scene.style.visibility, '');
});

test('cinema retries rejected imports and starts warm rituals synchronously across cancellation', async t => {
  let loads = 0, plays = 0;
  const f = fixture(t, { async loadCinema() {
    if (++loads === 1) throw Error('offline');
    return { mountCinemaArt() {}, playCinema(flow) { plays++; flow.onFinish(); } };
  } });
  const cold = { sceneId: 'scene', revision: 10, cinemaAllowed: true, afterPublic: { gameId: cup, view: beforeCup } };
  await f.publish(cold);
  await f.publish(cold);
  assert.equal(loads, 2);
  f.cancel();
  const result = f.publish(f.lock());
  assert.deepEqual([loads, plays], [2, 1]);
  assert.ok(await result);
  await f.publish({ ...f.lock(), revision: 12, cinemaAllowed: false });
  assert.deepEqual([loads, plays], [2, 1]);
});

test('same-command receipt supplies the terminal frame across Story automatic steps', async t => {
  const f = fixture(t);
  const beforePublic = { gameId: forge, revision: 8, sourceNodeId: 'kiln', view: { temperature: 14 } };
  const action = ['mg-coal'], sceneId = 'original';
  const token = f.capture(beforePublic, { action, sceneId });
  const entry = sourceNodeId => ({ source: 'tower', kind: 'minigame',
    data: { gameId: forge, sourceNodeId, temperature: 22 } });
  const p = { sceneId, token, beforePublic, action, revision: 11,
    afterPublic: { scene: { gameId: dig, view: { temperature: 1 } }, receipts: [entry('other')] } };
  assert.equal(await f.publish(p), false);
  p.afterPublic.receipts.push(entry('kiln'));
  assert.equal(await f.publish(p), true);
  assert.equal(f.plans[0].plan.to, 22);
  assert.equal(f.plans[0].plan.raw, null);
});

test('slow cinema never replays after the static board is exposed, and aligns facts once', async t => {
  const frames = new Map();
  let id = 0;
  const raf = globalThis.requestAnimationFrame, cancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = cb => { frames.set(++id, cb); return id; };
  globalThis.cancelAnimationFrame = key => frames.delete(key);
  t.after(() => {
    if (raf) globalThis.requestAnimationFrame = raf;
    else delete globalThis.requestAnimationFrame;
    if (cancel) globalThis.cancelAnimationFrame = cancel;
    else delete globalThis.cancelAnimationFrame;
  });
  const pending = Promise.withResolvers();
  const f = fixture(t, { loadCinema: () => pending.promise });
  const p = f.lock();
  const scene = { style: { visibility: '' }, inert: false };
  f.root.querySelector = () => scene;
  const publishing = f.publish(p);
  assert.ok(scene.inert);
  frames.get(1)();
  assert.equal(scene.inert, false);
  assert.equal(scene.style.visibility, '');
  let plays = 0, paints = 0;
  pending.resolve({ playCinema() { plays++; }, mountCinemaArt() { paints++; } });
  await publishing;
  frames.get(2)();
  assert.deepEqual([plays, paints, f.finishes.length], [0, 1, 1]);
  assert.equal(f.finishes[0].revision, p.revision);
});

test('finished cinema retains its release guard across turn cancellation until disposal', async t => {
  for (const cover of [true, false]) {
    let flow;
    const f = fixture(t, { loadCinema: () => ({ playCinema(args) { flow = args; }, mountCinemaArt() {} }) });
    await f.publish(f.lock());
    assert.equal(f.getState().playing, true);
    flow.onFinish();
    assert.equal(f.getState().playing, false);
    if (cover) f.setCovered('sheet', true);
    else f.cancel();
    assert.equal(f.getState().revision, undefined);
    assert.equal(flow.signal.aborted, false);
    f.dispose();
    assert.equal(flow.signal.aborted, true);
  }
});

test('cancel during cinema restores the board and aborts the original flow without a focus callback', async t => {
  let flow;
  const f = fixture(t, { loadCinema: () => ({ playCinema(args) { flow = args; } }) });
  const p = f.lock();
  const scene = { style: { visibility: 'visible' }, inert: false };
  f.root.querySelector = () => scene;
  await f.publish(p);
  assert.equal(scene.style.visibility, 'hidden');
  assert.equal(f.getState().playing, true);
  f.cancel();
  assert.ok(flow.signal.aborted);
  assert.equal(scene.style.visibility, 'visible');
  assert.equal(scene.inert, false);
  flow.onFinish();
  await tick();
  assert.deepEqual(f.finishes, []);
});
