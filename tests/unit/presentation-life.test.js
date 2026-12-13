import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { mountPresentationLife } from '../../src/ui/presentation-life.js';
import { mountGameAudio } from '../../src/ui/audio-bus.js';

function fixture(t, reduced = false) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const view = new EventTarget(), doc = new EventTarget(), motion = new EventTarget();
  view.document = doc;
  doc.defaultView = view;
  view.matchMedia = query => {
    assert.equal(query, '(prefers-reduced-motion: reduce)');
    return motion;
  };
  motion.matches = reduced;
  const root = Object.assign(new EventTarget(), { ownerDocument: doc, dataset: {} });
  const controller = new AbortController();
  const signal = controller.signal;
  t.after(() => controller.abort());
  function input(type, isTrusted = true) {
    for (const listener of getEventListeners(root, type)) listener({ type, isTrusted });
  }
  const gates = [];
  const mount = (audio = { setAmbientSuspended: value => gates.push(value) }) =>
    mountPresentationLife({ root, signal, audio, now: () => Date.now() });
  return { view, doc, motion, root, controller, signal, input, gates, mount,
    tick: ms => t.mock.timers.tick(ms) };
}

test('one 30s deadline ignores noise, synthetic input and redraws until real activity', t => {
  const { root, input, tick, mount, gates } = fixture(t);
  const life = mount();
  assert.deepEqual(life.getState(), {
    state: 'active', visual: 'active', reduced: false, reasons: [], deadline: 30000,
  });
  tick(29900);
  for (const type of ['mousemove', 'pointermove', 'load', 'message']) input(type);
  for (const type of ['keydown', 'pointerdown', 'scroll']) input(type, false);
  life.setCovered('drawer', false);
  assert.equal(root.dataset.lifeVisual, 'active');
  tick(100);
  assert.equal(root.dataset.lifeVisual, 'idle');
  tick(1000);
  input('mousemove');
  tick(29000);
  assert.deepEqual(gates, [false, true]);
  for (const type of ['pointerdown', 'keydown', 'scroll']) {
    input(type);
    assert.equal(root.dataset.lifeState, 'active');
    tick(30000);
    assert.equal(root.dataset.lifeState, 'idle');
  }
  life.activity();
  tick(29900);
  input('keydown');
  tick(100);
  assert.equal(root.dataset.lifeState, 'active');
  tick(29900);
  assert.equal(root.dataset.lifeState, 'idle');
});

test('cover reasons are independent and closing the last one never renews the deadline', t => {
  const { tick, mount, gates } = fixture(t);
  const life = mount();
  for (const reason of ['inspector', 'dialog', 'dialog', 'transition']) life.setCovered(reason, true);
  life.setCovered('dialog', false);
  life.setCovered('transition', false);
  assert.deepEqual(life.getState().reasons, ['inspector']);
  tick(29900);
  assert.equal(life.getState().state, 'covered');
  life.setCovered('inspector', false);
  assert.equal(life.getState().state, 'active');
  life.setCovered('sheet', true);
  tick(1100);
  life.setCovered('sheet', false);
  assert.equal(life.getState().state, 'idle');
  assert.deepEqual(gates, [false, true, false, true, true]);
});

test('visibility, freeze and BFCache independently block until restored, without catch-up', t => {
  const { doc, view, tick, mount, root, input } = fixture(t);
  const life = mount();
  const visible = value => {
    doc.hidden = !value;
    doc.dispatchEvent(new Event('visibilitychange'));
  };
  visible(false);
  assert.equal(root.dataset.lifeState, 'hidden');
  tick(10000);
  visible(true);
  assert.equal(root.dataset.lifeState, 'active');
  doc.dispatchEvent(new Event('freeze'));
  assert.equal(root.dataset.lifeState, 'hidden');
  view.dispatchEvent(new Event('pagehide'));
  doc.dispatchEvent(new Event('resume'));
  assert.equal(root.dataset.lifeState, 'hidden');
  tick(19900);
  input('keydown');
  view.dispatchEvent(new Event('pageshow'));
  assert.equal(root.dataset.lifeState, 'active');
  visible(false);
  tick(1100);
  visible(true);
  assert.equal(root.dataset.lifeState, 'idle');
  assert.equal(life.getState().deadline, 30000);
});

test('reduced first paint affects visuals only, hidden wins, abort tears down all listeners', t => {
  const { motion, root, doc, view, controller, mount, gates, tick } = fixture(t, true);
  const life = mount();
  assert.deepEqual(root.dataset, { lifeState: 'active', lifeVisual: 'reduced', lifeReduced: 'true' });
  assert.deepEqual(gates, [false]);
  life.setCovered('dialog', true);
  assert.equal(root.dataset.lifeVisual, 'reduced');
  assert.equal(gates.at(-1), true);
  view.dispatchEvent(new Event('pagehide'));
  assert.equal(root.dataset.lifeVisual, 'hidden');
  view.dispatchEvent(new Event('pageshow'));
  motion.matches = false;
  motion.dispatchEvent(new Event('change'));
  assert.equal(root.dataset.lifeVisual, 'covered');
  life.setCovered('dialog', false);
  controller.abort();
  life.dispose();
  life.activity();
  life.setCovered('dialog', true);
  tick(60000);
  assert.equal(root.dataset.lifeVisual, 'disposed');
  assert.equal(gates.at(-1), true);
  for (const [target, types] of [[root, ['pointerdown', 'keydown', 'scroll']], [motion, ['change']],
    [view, ['pagehide', 'pageshow']], [doc, ['freeze', 'resume', 'visibilitychange']]]) {
    for (const type of types) assert.equal(getEventListeners(target, type).length, 0);
  }
});

function device(events, signal) {
  const sources = [];
  let opens = 0;
  const param = () => ({ setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = fields => ({ ...fields, connect(to) { this.next = to; }, disconnect() { this.next = null; } });
  const source = () => node({
    frequency: param(), start(at) { this.at = at; sources.push(this); }, stop(end) { this.end = end; },
  });
  const ctx = {
    currentTime: 1, sampleRate: 8000, destination: {},
    resume() { this.state = 'running'; }, suspend() { this.state = 'suspended'; }, close() { this.state = 'closed'; },
    createGain: () => node({ gain: param() }),
    createDynamicsCompressor: () => node({ threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }),
    createOscillator: source, createBufferSource: source,
    createBuffer: (_, n) => ({ getChannelData: () => new Float32Array(n) }),
    createBiquadFilter: () => node({ frequency: param(), Q: {} }),
  };
  const audio = mountGameAudio({ events, signal, createContext() { opens++; return ctx; } });
  audio.unlock({ isTrusted: true });
  return { audio, ctx, sources, opens: () => opens };
}

test('cover releases only tagged sources including delayed ones, idle allows all valid one-shots', t => {
  const { view, signal, controller, mount, tick, input } = fixture(t);
  const { audio, sources, ctx, opens } = device(view, signal);
  const life = mount(audio);
  assert.equal(audio.ambientSources, 0);
  const batch = new AbortController().signal;
  audio.play('orbit', { ambient: true, signal: batch });
  audio.play('confirm', { ambient: true, delayMs: 400, signal: batch });
  assert.equal(audio.ambientSources, 4);
  audio.play('rest.fire');
  audio.play('legacy.rivet');
  life.setCovered('drawer', true);
  assert.equal(audio.ambientSources, 0);
  assert.equal(getEventListeners(batch, 'abort').length, 0);
  assert.ok(sources.slice(0, 4).every(s => !s.next && !s.onended && s.end === 1));
  audio.play('confirm', { ambient: true });
  audio.play('confirm');
  assert.equal(sources.length, 9);
  assert.ok(sources.slice(4).every(s => s.next && s.end > 1));
  ctx.currentTime = 2;
  life.setCovered('drawer', false);
  assert.equal(sources.length, 9);
  audio.play('confirm', { ambient: true, signal: batch });
  assert.equal(sources[9].at, 2);
  tick(30000);
  assert.equal(audio.ambientSources, 0);
  assert.equal(sources[9].next, null);
  audio.play('reward.take');
  audio.play('combat.bell');
  audio.play('confirm', { ambient: true });
  assert.equal(sources.length, 14);
  input('pointerdown');
  assert.equal(sources.length, 14);
  assert.equal(opens(), 1);
  controller.abort();
  assert.equal(ctx.state, 'closed');
  assert.ok(sources.every(s => !s.next));
});

test('ambient yields to eight foreground voices and freeze requires a fresh trusted unlock', t => {
  const { view, doc, signal, mount } = fixture(t);
  const { audio, sources, ctx, opens } = device(view, signal);
  mount(audio);
  audio.play('confirm', { ambient: true });
  for (let i = 0; i < 8; i++) audio.play('confirm');
  audio.play('bell', { ambient: true });
  assert.equal(audio.ambientSources, 0);
  assert.equal(sources.filter(s => s.next).length, 8);
  doc.dispatchEvent(new Event('freeze'));
  assert.equal(ctx.state, 'suspended');
  assert.ok(sources.every(s => !s.next));
  audio.unlock({ isTrusted: true });
  doc.dispatchEvent(new Event('resume'));
  audio.play('confirm');
  assert.equal(sources.length, 9);
  audio.unlock({ isTrusted: true });
  audio.play('confirm');
  assert.equal(sources.length, 10);
  assert.equal(opens(), 1);
});
