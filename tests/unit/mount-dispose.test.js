import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { bindInteraction } from '../../src/ui/interaction.js';
import { mountCombatImpact } from '../../src/ui/combat-impact-view.js';
import { mountCombatPace } from '../../src/ui/combat-pace.js';
import { mountTravelerPersona, activeTravelerPersona } from '../../src/ui/traveler-persona.js';

class Target extends EventTarget {
  types = new Set();
  addEventListener(type, ...args) {
    this.types.add(type);
    super.addEventListener(type, ...args);
  }
  get count() {
    return [...this.types].reduce((n, type) => n + getEventListeners(this, type).length, 0);
  }
  emit(type, props) { this.dispatchEvent(Object.assign(new Event(type), props)); }
}

function empty(...targets) {
  for (const target of targets) {
    if (target instanceof Target) assert.equal(target.count, 0, [...target.types].join(', '));
    else assert.equal(getEventListeners(target, 'abort').length, 0);
  }
}

const cycles = ['abort', 'dispose', 'abort', 'dispose', 'manual', 'expired'];
function scope(mode) {
  const controller = new AbortController();
  const { signal } = controller;
  if (mode === 'expired') controller.abort();
  return {
    signal: mode === 'manual' ? undefined : signal,
    retire(...mounts) {
      if (mode === 'abort') controller.abort();
      else for (const mount of mounts) mount.dispose();
      empty(signal);
      return () => {
        controller.abort();
        for (const mount of mounts) mount.dispose();
      };
    },
  };
}

test('interaction releases live capture silently and removes document, window and root handlers', () => {
  const win = new Target();
  const doc = Object.assign(new Target(), { defaultView: win });
  let pointer, released = 0, calls = 0;
  const root = Object.assign(new Target(), {
    ownerDocument: doc, dataset: { cardId: 'card' },
    closest: selector => selector === '[data-card-id]' ? root : null,
    setPointerCapture(id) { pointer = id; },
    hasPointerCapture: id => id === pointer,
    releasePointerCapture(id) { assert.equal(id, 7); pointer = null; released++; },
  });
  const press = () => root.emit('pointerdown', { isPrimary: true, button: 0, pointerId: 7, clientX: 5, clientY: 10 });
  for (const mode of cycles) {
    const { signal, retire } = scope(mode);
    const live = !signal?.aborted;
    const before = released;
    const input = bindInteraction(root, { signal, getQuickTarget: () => null,
      getContext: () => ({ cards: [{ id: 'card' }] }),
      onChange() { calls++; }, onAction: assert.fail });
    assert.equal(doc.count, live ? 11 : 0);
    assert.equal(root.count, live ? 5 : 0);
    assert.equal(win.count, live ? 1 : 0);
    press();
    if (live) assert.equal(pointer, 7);
    const snapshot = calls;
    const again = retire(input);
    empty(root, doc, win);
    again();
    assert.equal(released, before + Number(live));
    press();
    doc.emit('freeze');
    win.emit('blur');
    input.clear();
    input.cancelCapture();
    assert.equal(calls, snapshot);
  }
});

test('preference listeners stop reading storage and stale selections cannot change the active persona', () => {
  const events = new Target();
  let reads = 0, writes = 0, changes = 0;
  const storage = { getItem() { reads++; }, setItem() { writes++; } };
  const changed = () => changes++;
  function refresh() {
    events.emit('storage', { key: null, storageArea: storage });
    events.emit('pageshow', { persisted: true });
  }
  for (const mode of cycles) {
    const { signal, retire } = scope(mode);
    const live = !signal?.aborted;
    const before = reads;
    const traveler = mountTravelerPersona(storage, events, changed, { signal });
    const pace = mountCombatPace(storage, events, changed, { signal });
    assert.equal(events.count, live ? 4 : 0);
    refresh();
    assert.equal(reads, before + (live ? 6 : 0));
    const snapshot = [reads, writes, changes, activeTravelerPersona()];
    const again = retire(traveler, pace);
    empty(events);
    again();
    refresh();
    traveler.select('female');
    pace.select('fast');
    assert.deepEqual([reads, writes, changes, activeTravelerPersona()], snapshot);
  }
});

function stage(t) {
  const frames = new Map(), animations = [], observers = new Set();
  const motion = new Target();
  const win = Object.assign(new Target(), {
    visualViewport: new Target(), matchMedia: () => motion,
    requestAnimationFrame(fn) { frames.set(0, fn); return 0; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  class Node {
    children = [];
    isConnected = true;
    dataset = {};
    style = {};
    offsetWidth = 80;
    setAttribute() {}
    toggleAttribute() {}
    append(child) { child.parent = this; this.children.push(child); }
    remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
    replaceChildren() { this.children = []; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 300, height: 400 }; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    animate() {
      const handle = { cancellations: 0, cancel() { this.cancellations++; } };
      animations.push(handle);
      return handle;
    }
  }
  class Observer {
    observe() { observers.add(this); }
    disconnect() { observers.delete(this); }
  }
  const doc = Object.assign(new Target(), { timeline: { currentTime: 10 }, createElement: () => new Node() });
  for (const [key, value] of Object.entries({ document: doc, window: win, MutationObserver: Observer })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    globalThis[key] = value;
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  const rect = { left: 0, top: 0, right: 300, bottom: 400, width: 300, height: 400 };
  return { root: new Node(), doc, win, motion, frames, animations, observers, rect };
}

test('impact teardown cancels pending story frames, batch listeners, observer and audio', t => {
  const { root, doc, win, motion, frames, animations, observers, rect } = stage(t);
  // worlds-app owns viewport resize. Only the host can retire that listener.
  const viewport = win.visualViewport;
  let resizes = 0;
  const resize = () => resizes++;
  viewport.addEventListener('resize', resize);
  let plays = 0, stops = 0;
  const audio = { play() { plays++; }, stop() { stops++; } };
  const plan = { sounds: [{ id: 'combat.play', ms: 0 }], durationMs: 375,
    frames: [{ kind: 'rivet', targetId: 'hero', ms: 0, durationMs: 160, label: '+3' }] };
  const old = { rect, actors: new Map([['hero', { rect }]]), playedCard: { rect } };
  for (const mode of cycles) {
    const { signal, retire } = scope(mode);
    const live = !signal?.aborted;
    const batch = new AbortController();
    const before = stops;
    const view = mountCombatImpact(root, { signal, audio });
    const play = () => view.play(null, old, null, 'hero', { plan, signal: batch.signal });
    assert.equal(root.children.length, Number(live));
    assert.equal(doc.count, Number(live));
    assert.equal(motion.count, Number(live));
    play();
    assert.equal(getEventListeners(batch.signal, 'abort').length, Number(live));
    assert.equal(frames.size, Number(live));
    assert.equal(observers.size, Number(live));
    const stale = frames.get(0);
    const snapshot = plays;
    const again = retire(view);
    empty(doc, win, motion, batch.signal);
    assert.deepEqual(getEventListeners(viewport, 'resize'), [resize]);
    assert.equal(frames.size, 0);
    assert.equal(observers.size, 0);
    assert.equal(root.children.length, 0);
    again();
    batch.abort();
    stale?.();
    view.play(null, old, null, 'hero', { plan });
    motion.emit('change');
    doc.emit('visibilitychange');
    viewport.emit('resize');
    assert.equal(frames.size, 0);
    assert.equal(plays, snapshot);
    assert.equal(stops, before + Number(live));
  }
  assert.equal(resizes, cycles.length);
  viewport.removeEventListener('resize', resize);
  empty(viewport);
  assert.equal(animations.length, cycles.length - 1);
  for (const handle of animations) assert.equal(handle.cancellations, 1);
});

test('legacy impact disposal unhooks animation events before cancellation', t => {
  const { root, rect, animations, doc, motion } = stage(t);
  const view = mountCombatImpact(root);
  const actors = new Map([['hero', { rect }]]);
  view.play({ pills: [], pulses: [{ id: 'hero', kind: 'damage', delay: 0 }], lunges: [], fallen: ['hero'] }, { actors, rect });
  const [handle] = animations;
  assert.equal(typeof handle.onfinish, 'function');
  view.dispose();
  view.dispose();
  assert.equal(handle.onfinish, null);
  assert.equal(handle.oncancel, null);
  assert.equal(handle.cancellations, 1);
  assert.equal(root.children.length, 0);
  empty(doc, motion);
});
