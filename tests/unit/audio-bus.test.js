import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { GAME_SOUND_KEY as key, mountGameAudio } from '../../src/ui/audio-bus.js';
import { PANTHEON_SOUND_KEY as legacy, mountPantheonAudio } from '../../src/ui/pantheon-audio.js';

const trusted = { isTrusted: true };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const emit = (target, type, data) => target.dispatchEvent(Object.assign(new Event(type), data));

function preferences(current, old) {
  const values = new Map([[key, current], [legacy, old]]);
  const reads = [], writes = [], changes = [];
  const events = new EventTarget();
  const storage = {
    getItem(k) { reads.push(k); return values.get(k) ?? null; },
    setItem(k, v) { writes.push([k, v]); values.set(k, v); },
  };
  function sync(k, value) {
    if (k === null) values.clear();
    else values.set(k, value);
    emit(events, 'storage', { storageArea: storage, key: k, newValue: value });
  }
  return { values, reads, writes, changes, sync, events, storage };
}

test('read the legacy key only for a missing game key and persist explicit changes once', () => {
  assert.equal(key, 'sgstory.sound.v1');
  const inputs = ['0', '1', '', 'bad', 0, null];
  for (const current of inputs) for (const old of inputs) {
    const p = preferences(current, old);
    const audio = mountGameAudio(p);
    assert.deepEqual(p.reads, current === null ? [key, legacy] : [key]);
    assert.equal(audio.enabled, (current ?? old) !== '0');
    audio.setEnabled(audio.enabled);
    assert.deepEqual(p.writes, []);
    audio.setEnabled(!audio.enabled);
    audio.setEnabled(audio.enabled);
    assert.deepEqual(p.writes, [[key, audio.enabled ? '1' : '0']]);
    assert.equal(p.values.get(legacy), old);
    audio.dispose();
  }
});

test('pageshow skips cold-load reads and refreshes on BFCache restore or synthetic events', () => {
  const p = preferences();
  const audio = mountGameAudio(p);
  assert.deepEqual(p.reads, [key, legacy]);
  emit(p.events, 'pageshow', { persisted: false });
  assert.deepEqual(p.reads, [key, legacy]);

  p.values.set(legacy, '0');
  emit(p.events, 'pageshow', { persisted: true });
  assert.deepEqual(p.reads, [key, legacy, key, legacy]);
  assert.equal(audio.enabled, false);

  p.values.set(key, '1');
  emit(p.events, 'pageshow');
  assert.deepEqual(p.reads, [key, legacy, key, legacy, key]);
  assert.equal(audio.enabled, true);
  audio.dispose();
});

test('shared preference follows relevant storage changes, clear and BFCache restoration', () => {
  const p = preferences('1', '0');
  const a = mountGameAudio({ ...p, onChange: () => p.changes.push(a.enabled) });
  const b = mountPantheonAudio({ ...p, onChange: () => p.changes.push(b.enabled) });
  emit(p.events, 'storage', { storageArea: {}, key });
  emit(p.events, 'storage', { storageArea: p.storage, key: 'unrelated' });
  assert.deepEqual(p.reads, [key]);
  p.sync(legacy, '0');
  assert.deepEqual(p.reads, [key, key]);
  p.sync(key, null);
  assert.deepEqual(p.changes, [false, false]);
  p.sync(legacy, '1');
  assert.equal(a.enabled, true);
  p.sync(key, '0');
  p.sync(null);
  assert.equal(b.enabled, true);
  p.values.set(key, '0');
  emit(p.events, 'pageshow', { persisted: true });
  assert.equal(a.enabled, false);
  assert.deepEqual(p.reads, [key, key, key, legacy, key, legacy, key, key, legacy, key]);
  assert.deepEqual(p.writes, []);
  a.setEnabled(true);
  b.setEnabled(true);
  assert.equal(b.enabled, true);
  assert.deepEqual(p.writes, [[key, '1']]);
  assert.deepEqual(p.changes, Array(3).fill([false, false, true, true]).flat());
  a.dispose();
  b.dispose();
});

test('denied reads and writes preserve a shared page choice across pageshow', () => {
  const p = preferences('1');
  const deny = () => { throw Error('denied'); };
  const { getItem, setItem } = p.storage;
  p.storage.getItem = deny;
  const a = mountGameAudio(p);
  assert.ok(a.pageOnly && a.enabled);
  p.storage.getItem = getItem;
  p.storage.setItem = deny;
  a.setEnabled(false);
  const b = mountGameAudio(p);
  emit(p.events, 'pageshow');
  assert.ok(a.pageOnly && b.pageOnly && !a.enabled && !b.enabled);
  p.storage.setItem = setItem;
  b.setEnabled(true);
  assert.ok(a.enabled && !a.pageOnly);
  p.storage.getItem = deny;
  emit(p.events, 'pageshow');
  assert.ok(b.enabled && b.pageOnly);
  a.dispose();
  b.dispose();
});

function device() {
  const sources = [], buffers = [];
  function param() {
    const calls = [];
    return {
      calls, setValueAtTime: (v, t) => calls.push(['set', v, t]),
      linearRampToValueAtTime: (v, t) => calls.push(['linear', v, t]),
      exponentialRampToValueAtTime: (v, t) => calls.push(['exp', v, t]),
      cancelAndHoldAtTime() {},
    };
  }
  const node = props => ({ ...props, connect(n) { this.next = n; }, disconnect() { this.next = null; } });
  function source(kind) {
    return node({
      kind, frequency: param(),
      start(t) { this.at = t; sources.push(this); },
      stop(t) { this.end = t; },
    });
  }
  const ctx = {
    state: 'suspended', sampleRate: 44100, currentTime: 1, destination: {}, sources, buffers,
    advance(ms) {
      this.currentTime += ms / 1000;
      for (const s of sources) if (s.end <= this.currentTime) s.onended?.();
    },
    resume() { this.state = 'running'; },
    suspend() { this.state = 'suspended'; },
    close() { this.state = 'closed'; },
    createGain: () => node({ gain: param() }),
    createDynamicsCompressor: () => node({ threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }),
    createOscillator: () => source('tone'), createBufferSource: () => source('noise'),
    createStereoPanner: () => node({ pan: {} }),
    createBiquadFilter: () => node({ frequency: param(), Q: {} }),
    createBuffer(_, n) {
      const data = new Float32Array(n);
      buffers.push(data);
      return { getChannelData: () => data };
    },
  };
  const events = new EventTarget();
  events.document = new EventTarget();
  const opens = [];
  const options = { events, createContext() { opens.push(ctx); return ctx; }, now: () => 1000 * ctx.currentTime };
  return { ctx, sources, opens, options, events, doc: events.document, a: mountGameAudio(options) };
}

// First priority, then [frequency, duration, peak, offset, filter] per partial.
const recipes = {
  'combat.draw': [1, [[1500, 3200], 48, .05, 0, 'bandpass']],
  'combat.play': [1, [2100, 35, .05, 0, 'highpass'], [[330, 220], 38, .035]],
  'combat.cut1': [3, [[3900, 1100], 49, .09, 0, 'bandpass'], [[770, 360], 36, .055]],
  'combat.cut2': [4, [[2400, 680], 66, .1, 0, 'bandpass'], [[235, 98], 83, .095]],
  'combat.evade': [2, [[480, 2250], 90, .065, 0, 'bandpass']],
  'combat.poison': [3, [[730, 280], 72, .065], [860, 48, .03, 12, 'bandpass']],
  'combat.block': [3, [[570, 440], 82, .08], [1140, 40, .025]],
  'combat.break': [4, [2800, 62, .075, 0, 'highpass'], [[395, 120], 92, .085]],
  'combat.leak': [4, [[165, 72], 100, .105], [460, 54, .045, 0, 'lowpass']],
  'combat.bell': [4, [370, 128, .085], [746, 94, .04, 3]],
  'map.door': [2, [[380, 135], 110, .07, 0, 'lowpass'], [[196, 130], 72, .042, 14]],
  'shop.pay': [2, [1180, 55, .05], [1580, 62, .04, 38]],
  'reward.take': [2, [[523, 659], 86, .055], [784, 91, .045, 52]],
};

test('all Story recipes, door variants and fast envelopes preserve the contact time', () => {
  const { ctx, a, sources } = device();
  a.unlock(trusted);
  for (const [id, [, ...parts]] of Object.entries(recipes)) {
    for (const short of [false, true]) for (const act of [undefined, 1, 2, 3]) {
      const index = sources.length, scale = short ? .65 : 1;
      a.play(id, { short, act, delayMs: 74, pan: -2 });
      assert.equal(sources.length - index, parts.length, id);
      for (const [i, part] of parts.entries()) {
        let [hz, length, peak, offset = 0, filter] = part;
        if (id === 'map.door' && i === 1) {
          if (act === 2) hz = [392, 294];
          if (act === 3) { hz = [370, 330]; length = 110; }
        }
        const s = sources[index + i], env = s.next;
        near(s.at, ctx.currentTime + (74 + scale * offset) / 1000);
        near(s.end, s.at + scale * length / 1000);
        assert.equal(s.kind, filter ? 'noise' : 'tone');
        assert.equal((filter ? env.next : s).type, filter ?? 'sine');
        assert.equal((filter ? env.next.next : env.next).pan.value, -1);
        assert.deepEqual((filter ? env.next : s).frequency.calls,
          [hz].flat().map((v, j) => j ? ['linear', v, s.end] : ['set', v, s.at]));
        assert.deepEqual(env.gain.calls, [
          ['set', .0001, s.at], ['linear', peak, s.at + .005], ['exp', .0001, s.end],
        ]);
      }
      ctx.advance(300);
    }
  }
  assert.equal(ctx.buffers.length, 1);
  a.dispose();
});

test('each partial must meet the occupied pool priority, including secondary harmonics', () => {
  for (const [id, [priority, ...parts]] of Object.entries(recipes)) {
    for (const [i, filler] of ['combat.draw', 'combat.evade', 'combat.poison', 'combat.cut2'].entries()) {
      const { a, sources } = device();
      a.unlock(trusted);
      // Start the filler at the second onset so even the late reward harmonic overlaps.
      for (let j = 0; j < 8; j++) a.play(filler, { delayMs: parts[1]?.[3] ?? 0 });
      const index = sources.length;
      a.play(id);
      assert.equal(sources.length - index, parts.filter((_, j) => Math.max(1, priority - j) > i).length, id);
      a.dispose();
    }
  }
});

test('unknown and aborted cues are silent, reduced Story confirms once, then detaches', () => {
  const { a, ctx, sources } = device();
  a.unlock(trusted);
  const signal = new AbortController().signal;
  const opts = { reduced: true, signal };
  a.play('combat.unknown', opts);
  a.play('pulse', opts);
  a.play('combat.break', { signal: AbortSignal.abort() });
  assert.equal(sources.length, 0);
  for (const id of Object.keys(recipes)) a.play(id, opts);
  assert.equal(sources.length, 1);
  assert.deepEqual(sources[0].frequency.calls, [['set', 660, 1]]);
  assert.equal(getEventListeners(signal, 'abort').length, 1);
  ctx.advance(90);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  a.play('combat.leak', opts);
  a.play('combat.leak', { ...opts, signal: new AbortController().signal });
  assert.equal(sources.length, 2);
  a.dispose();
});

test('one document shares the graph across targets, stop isolates owners and last dispose closes', () => {
  const { a, ctx, sources, opens, events, doc, options } = device();
  const b = mountPantheonAudio({ ...options, events: Object.assign(new EventTarget(), { document: doc }) });
  const listeners = [[events, 'pageshow'], [events, 'storage'], [events, 'blur'], [events, 'pagehide'], [doc, 'visibilitychange']];
  assert.ok(listeners.every(([target, type]) => getEventListeners(target, type).length === 1));
  assert.equal(opens.length, 0);
  a.unlock(trusted);
  assert.equal(opens.length, 1);
  b.unlock(trusted);
  assert.equal(opens.length, 1);
  const signal = new AbortController().signal;
  a.play('combat.draw', { signal });
  a.play('combat.bell', { signal, delayMs: 500 });
  b.play('deal');
  assert.equal(ctx.buffers.length, 1);
  ctx.advance(3);
  a.stop();
  near(sources[0].end, ctx.currentTime + .012);
  assert.ok(sources.slice(1, 3).every(s => !s.next && s.end < s.at));
  near(sources[3].end, 1.046);
  ctx.advance(13);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  a.dispose();
  a.dispose();
  assert.equal(ctx.state, 'running');
  assert.ok(sources[3].next);
  b.dispose();
  assert.equal(ctx.state, 'closed');
  assert.ok(listeners.every(([target, type]) => getEventListeners(target, type).length === 0));
});

test('page transitions drop all active and future voices and never replay after restoration', () => {
  for (const action of ['mute', 'blur', 'pagehide', 'visibilitychange']) {
    const { a, options, events, doc, ctx, sources } = device();
    const b = mountPantheonAudio(options);
    a.unlock(trusted);
    a.play('combat.leak');
    b.play('gulp');
    b.play('bell', { delayMs: 700 });
    ctx.advance(9);
    if (action === 'mute') a.setEnabled(false);
    else if (action === 'visibilitychange') {
      doc.visibilityState = 'hidden';
      emit(doc, action);
    } else emit(events, action);
    assert.equal(b.enabled, action !== 'mute');
    assert.ok(sources.every(s => !s.next && s.end === ctx.currentTime));
    if (action === 'pagehide' || action === 'visibilitychange') {
      assert.equal(ctx.state, 'suspended');
      doc.visibilityState = 'visible';
      emit(events, 'pageshow');
      ctx.state = 'running';
      b.play('deal');
    }
    assert.equal(sources.length, 6);
    b.setEnabled(true);
    b.unlock(trusted);
    b.play('deal');
    assert.equal(sources.length, 7);
    b.dispose();
    a.dispose();
  }
});

test('only visible trusted gestures can retry absent, failing, rejected or suspended devices', async () => {
  const { a, ctx, doc, opens, sources, options } = device();
  for (const event of [undefined, {}, { isTrusted: 1 }, { isTrusted: false }]) a.unlock(event);
  doc.hidden = true;
  a.unlock(trusted);
  doc.hidden = false;
  a.setEnabled(false);
  a.unlock(trusted);
  a.setEnabled(true);
  assert.equal(opens.length, 0);
  for (const createContext of [() => null, () => { throw Error('offline'); }]) {
    const b = mountGameAudio({ ...options, createContext });
    b.unlock(trusted);
    b.dispose();
  }
  const resume = ctx.resume;
  for (const failure of [() => { throw Error(); }, async () => { throw Error(); }, async () => {}]) {
    ctx.resume = failure;
    a.unlock(trusted);
    await new Promise(resolve => setImmediate(resolve));
    a.play('combat.bell');
  }
  assert.equal(sources.length, 0);
  ctx.resume = resume;
  a.unlock(trusted);
  a.play('combat.bell');
  assert.equal(sources.length, 2);
  assert.equal(opens.length, 1);
  a.dispose();
});

test('late resume cannot resurrect a hidden page and pending close excludes a second context', async () => {
  const { a, ctx, options, events, sources, opens } = device();
  const pending = Promise.withResolvers(), closing = Promise.withResolvers();
  ctx.resume = () => pending.promise;
  ctx.close = () => closing.promise;
  a.unlock(trusted);
  emit(events, 'pagehide');
  ctx.state = 'running';
  pending.resolve();
  await pending.promise;
  emit(events, 'pageshow');
  a.play('combat.draw');
  assert.equal(sources.length, 0);
  a.dispose();
  const b = mountGameAudio(options);
  b.unlock(trusted);
  assert.equal(opens.length, 1);
  closing.resolve();
  await closing.promise;
  b.unlock(trusted);
  assert.equal(opens.length, 2);
  b.dispose();
});

test('unsignalled calls and distinct signals each start with a fresh clock', () => {
  const { ctx, a, sources } = device();
  a.unlock(trusted);
  const signal = new AbortController().signal;
  for (const batch of [signal, undefined, new AbortController().signal, undefined, signal]) {
    a.play('combat.draw', { signal: batch, delayMs: 200 });
    ctx.advance(20);
  }
  [1.2, 1.22, 1.24, 1.26, 1.2].forEach((at, i) => near(sources[i].at, at));
  a.dispose();
});

test('30 alternating batches share eight slots across owners without moving contact or partial offsets', t => {
  const { ctx, a, options, sources } = device();
  const b = mountPantheonAudio(options);
  a.unlock(trusted);
  const errors = [];
  for (let i = 0; i < 30; i++) {
    const short = i % 2 === 1;
    const first = short ? 32 : 135, second = short ? 74 : 235;
    const story = new AbortController(), tavern = new AbortController();
    const bases = new Map();
    function cue(owner, id, delayMs, offsets) {
      const signal = owner === a ? story.signal : tavern.signal;
      if (!bases.has(owner)) bases.set(owner, ctx.currentTime);
      const index = sources.length;
      owner.play(id, { delayMs, signal, short, overkill: true });
      const group = sources.slice(index);
      const expected = offsets ?? recipes[id].slice(1).map(p => (p[3] ?? 0) * (short ? .65 : 1));
      assert.equal(group.length, expected.length, id);
      group.forEach((s, j) => errors.push(Math.abs((s.at - bases.get(owner)) * 1000 - delayMs - expected[j])));
      ctx.advance(1);
      return group;
    }
    cue(a, 'combat.play', 0);
    cue(b, 'deal', 0, [0]);
    cue(a, 'combat.cut1', first);
    cue(b, 'gulp', first, [0]);
    for (let j = 0; j < 9; j++) cue(a, 'combat.draw', second);
    const hit = cue(a, 'combat.cut2', second);
    cue(a, 'combat.break', second);
    cue(a, 'combat.leak', second);
    assert.ok(hit.every(s => s.next));
    cue(b, 'flip', 340, [0, 13]);
    cue(a, 'combat.poison', 390);
    cue(b, 'condense', 450, [0, 60]);
    cue(a, 'combat.bell', 500);
    cue(b, 'bell', 650, [0, 0, 0, 48, 94, 140]);
    cue(a, 'shop.pay', 920);
    cue(a, 'reward.take', 1080);
    cue(a, 'map.door', 1250);
    const count = sources.length;
    b.play('pulse', { signal: tavern.signal, delayMs: 650 });
    assert.equal(sources.length, count);
    if (i % 3 === 0) {
      ctx.advance(2500); // include uninterrupted playback
    } else if (i % 3 === 1) {
      ctx.advance(first - 20);
      story.abort();
      b.stop();
      ctx.advance(3); // schedule the next batch during the release
    } else {
      a.setEnabled(false);
      assert.ok(sources.every(s => !s.next && s.end <= ctx.currentTime));
      a.setEnabled(true);
      b.unlock(trusted);
    }
    assert.equal(getEventListeners(story.signal, 'abort').length, 0);
  }
  const edges = [];
  for (const { at, end } of sources) {
    assert.ok(Number.isFinite(at) && Number.isFinite(end));
    if (end > at) edges.push([at, 1], [end, -1]);
  }
  let active = 0, peak = 0;
  for (const [, delta] of edges.sort(([x, a], [y, b]) => x - y || a - b)) {
    active += delta;
    peak = Math.max(peak, active);
  }
  assert.equal(active, 0);
  assert.equal(peak, 8);
  const max = Math.max(...errors), misses = errors.filter(ms => ms >= 8).length;
  t.diagnostic(JSON.stringify({ peak, scheduled: errors.length, maxErrorMs: max, misses }));
  assert.equal(misses, 0);
  a.dispose();
  b.dispose();
});

test('a shared signal anchors both owners and releases exact boundaries before the next onset', () => {
  const { a, sources, ctx, options } = device();
  const b = mountGameAudio(options);
  const controller = new AbortController(), signal = controller.signal;
  a.unlock(trusted);
  for (let i = 0; i < 8; i++) a.play('combat.draw', { signal, delayMs: 32 });
  ctx.advance(15);
  b.play('combat.bell', { signal, delayMs: 80 });
  near(sources[8].at, 1.08);
  assert.ok(sources.every(s => s.next));
  a.stop();
  assert.ok(sources[8].next);
  controller.abort();
  assert.ok(sources.every(s => !s.next));
  a.dispose();
  b.dispose();
});

test('fire and rivet use exact contact envelopes and only the primary in fast mode', () => {
  const { a, ctx, sources } = device();
  a.unlock(trusted);
  for (const short of [false, true]) {
    const base = ctx.currentTime, index = sources.length;
    a.play('rest.fire', { short, delayMs: 80 });
    a.play('legacy.rivet', { short, delayMs: 80 });
    const parts = sources.slice(index);
    assert.equal(parts.length, short ? 2 : 4);
    function check(type, hz, peak, offset, length) {
      const s = parts.shift(), env = s.next;
      near(s.at, base + (80 + offset) / 1000);
      near(s.end, s.at + length / 1000);
      const noise = type.endsWith('pass');
      assert.equal(s.kind, noise ? 'noise' : 'tone');
      const node = noise ? env.next : s;
      assert.equal(node.type, type);
      if (noise) {
        assert.equal(node.Q.value, .8);
        assert.equal(s.buffer, sources[0].buffer);
      }
      assert.deepEqual(node.frequency.calls, hz.map((v, i) =>
        i ? ['linear', v, s.end] : ['set', v, s.at]));
      assert.deepEqual(env.gain.calls, [
        ['set', 0, s.at], ['linear', peak, s.at + .002],
        ['exp', .0001, s.end - .001], ['linear', 0, s.end],
      ]);
    }
    check('bandpass', [760], .055, 0, short ? 75 : 145);
    if (!short) check('highpass', [1650], .025, 42, 36);
    check('triangle', [1320, 990], .075, 0, short ? 55 : 88);
    if (!short) check('sine', [1980], .025, 0, 48);
    ctx.advance(300);
  }
  assert.equal(ctx.buffers.length, 1);
  a.dispose();
});

test('either reduced cue confirms once across the whole combat batch', () => {
  const { a, ctx, sources } = device();
  a.unlock(trusted);
  for (const id of ['rest.fire', 'legacy.rivet']) {
    const opts = { signal: new AbortController().signal, reduced: true };
    const index = sources.length;
    a.play(id, opts);
    ctx.advance(100);
    for (const cue of ['legacy.rivet', 'rest.fire', 'combat.break']) a.play(cue, opts);
    assert.equal(sources.length, index + 1);
    const tap = sources[index];
    assert.deepEqual(tap.frequency.calls, [['set', 660, tap.at]]);
    near(tap.end, tap.at + .075);
  }
  a.dispose();
});

test('fire and rivet partials meet their exact priority thresholds', () => {
  for (const [id, priority] of [['rest.fire', 2], ['legacy.rivet', 3]]) {
    for (const [i, filler] of ['combat.draw', 'combat.evade', 'combat.poison', 'combat.cut2'].entries()) {
      const { a, sources } = device();
      a.unlock(trusted);
      for (let j = 0; j < 8; j++) a.play(filler, { delayMs: id === 'rest.fire' ? 42 : 0 });
      const index = sources.length;
      a.play(id);
      const parts = sources.slice(index);
      assert.equal(parts.length, Math.min(2, Math.max(0, priority - i)));
      if (parts.length) assert.equal(parts[0].kind === 'tone' ? parts[0].type : parts[0].next.next.type,
        id === 'rest.fire' ? 'bandpass' : 'triangle');
      a.dispose();
    }
  }
});

test('a full pool of rivets yields immediately to combat impacts', () => {
  const { a, sources } = device();
  a.unlock(trusted);
  for (let i = 0; i < 8; i++) a.play('legacy.rivet', { short: true });
  for (const id of ['combat.break', 'combat.leak', 'combat.cut2']) a.play(id);
  assert.equal(sources.filter(s => s.next).length, 8);
  assert.equal(sources.slice(0, 8).filter(s => s.next).length, 2);
  assert.ok(sources.slice(8).every(s => s.next && s.at === 1));
  a.dispose();
});

test('36 alternating batches preserve simultaneous combat contacts and clear active and queued cues', t => {
  let peak = 0, maxErrorMs = 0;
  for (let i = 0; i < 36; i++) {
    const { a, ctx, sources, events, doc } = device();
    a.unlock(trusted);
    const controller = new AbortController(), { signal } = controller;
    const short = i % 2 === 1, base = ctx.currentTime, contact = short ? 74 : 235;
    function play(id, delayMs = contact, offsets = [0, 0]) {
      const index = sources.length;
      a.play(id, { short, signal, delayMs });
      const group = sources.slice(index);
      assert.equal(group.length, offsets.length, id);
      group.forEach((s, j) => {
        maxErrorMs = Math.max(maxErrorMs, Math.abs((s.at - base) * 1000 - delayMs - offsets[j]));
      });
      const live = sources.filter(s => s.next);
      for (const { at } of live) peak = Math.max(peak, live.filter(s => s.at <= at && at < s.end).length);
      ctx.advance(1);
      return group;
    }
    const fireOffsets = short ? [0] : [0, 42], rivetOffsets = short ? [0] : [0, 0];
    play('rest.fire', 0, fireOffsets);
    const rivet = play('legacy.rivet', contact, rivetOffsets);
    const hits = [...play('combat.cut2'), ...play('combat.break'), ...play('combat.leak')];
    play('combat.evade', contact, [0]);
    if (!short) assert.equal(rivet[1].next, null);
    assert.ok([rivet[0], ...hits].every(s => s.next));
    play('rest.fire', 500, fireOffsets);
    play('legacy.rivet', 700, rivetOffsets);
    ctx.advance(contact);
    assert.ok(sources.some(s => s.next && s.at < ctx.currentTime));
    assert.ok(sources.some(s => s.next && s.at > ctx.currentTime));
    switch (Math.floor(i / 2) % 6) {
      case 0: a.setEnabled(false); break;
      case 1: controller.abort(); break;
      case 2: doc.hidden = true; emit(doc, 'visibilitychange'); break;
      case 3: a.dispose(); break;
      case 4: emit(events, 'blur'); break;
      case 5: a.stop(); break;
    }
    assert.ok(sources.every(s => !s.next || (s.at <= ctx.currentTime && s.end <= ctx.currentTime + .012)));
    ctx.advance(13);
    assert.ok(sources.every(s => !s.next && !s.onended));
    assert.equal(getEventListeners(signal, 'abort').length, 0);
    a.dispose();
  }
  assert.equal(peak, 8);
  assert.ok(maxErrorMs < 8);
  t.diagnostic(JSON.stringify({ peak, maxErrorMs }));
});

// Opt in with the browser binary so the Node suite also runs on hosts without Chrome.
const chrome = process.env.FULL ?? process.env.CHROME_BIN ?? process.env.CHROMIUM_BIN;
if (chrome) test('offline fire and rivet renders are finite, audible and unclipped at both speeds', async t => {
  const { openChromium } = await import('../browser/chromium.mjs');
  const page = await openChromium(chrome, { entryPath: '/src/ui/audio-bus.js' });
  t.after(page.close);
  await page.command('Page.navigate', { url: page.url });
  await page.until(url => location.href === url && document.readyState === 'complete', page.url);
  const renders = await page.evaluate(async () => {
    const { mountGameAudio } = await import('/src/ui/audio-bus.js');
    const results = [];
    for (const id of ['rest.fire', 'legacy.rivet']) for (const short of [false, true]) {
      const ctx = new OfflineAudioContext(2, 12000, 48000);
      // Schedule on the suspended offline graph before starting its one-shot render.
      const adapter = new Proxy(ctx, { get(target, key) {
        if (key === 'state') return 'running';
        if (key === 'resume' || key === 'close') return () => {};
        const value = target[key];
        return typeof value === 'function' ? value.bind(target) : value;
      } });
      const bus = mountGameAudio({ events: new EventTarget(), createContext: () => adapter });
      bus.unlock({ isTrusted: true });
      bus.play(id, { short });
      const buffer = await ctx.startRendering();
      bus.dispose();
      for (const channel of [0, 1]) {
        const data = buffer.getChannelData(channel);
        const peak = data.reduce((max, n) => Math.max(max, Math.abs(n)), 0);
        results.push({ id, short, channel, peak, finite: data.every(Number.isFinite),
          silentTail: data.subarray(-2400).every(n => n === 0) });
      }
    }
    return results;
  });
  assert.equal(renders.length, 8);
  for (const sample of renders) {
    // Also catch a full-gain sample at the delayed ember onset.
    assert.ok(sample.finite && sample.peak > 0 && sample.peak < .1 && sample.silentTail, JSON.stringify(sample));
    if (sample.channel === 0) t.diagnostic(JSON.stringify(sample));
  }
});
