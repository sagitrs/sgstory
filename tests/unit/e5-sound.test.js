import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { readFileSync } from 'node:fs';
import { GAME_SOUND_KEY, mountGameAudio } from '../../src/ui/audio-bus.js';
import { mountPantheonAudio, PANTHEON_SOUND_KEY } from '../../src/ui/pantheon-audio.js';

const trusted = { isTrusted: true };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const listeners = signal => getEventListeners(signal, 'abort').length;

// Track the actual graph, including sources scheduled ahead of the audio clock.
function device(t) {
  const sources = [], gains = [], buffers = [];
  const lifetime = new AbortController();
  const param = () => ({
    points: [],
    setValueAtTime(v, at) { this.points.push([v, at]); },
    linearRampToValueAtTime(v, at) { this.points.push([v, at]); },
    exponentialRampToValueAtTime(v, at) { this.points.push([v, at]); },
    cancelAndHoldAtTime() {},
  });
  const node = props => ({ ...props, connect(to) { this.next = to; }, disconnect() { this.next = null; } });
  const source = () => node({
    frequency: param(),
    start(at) { this.at = at; sources.push(this); },
    stop(end) { this.end = end; },
  });
  const compressor = node({ threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} });
  const ctx = {
    currentTime: 2, sampleRate: 48000, destination: {}, opens: 0, closes: 0,
    resume() { this.state = 'running'; },
    close() { this.closes++; this.state = 'closed'; },
    createGain() { const g = node({ gain: param() }); gains.push(g); return g; },
    createDynamicsCompressor: () => compressor,
    createStereoPanner: () => node({ pan: {} }),
    createBiquadFilter: () => node({ frequency: param(), Q: {} }),
    createOscillator: source, createBufferSource: source,
    createBuffer(_, size) {
      const data = new Float32Array(size);
      buffers.push(data);
      return { getChannelData: () => data };
    },
    advance(ms) {
      this.currentTime += ms / 1000;
      for (const s of sources) if (s.end <= this.currentTime) s.onended?.();
    },
  };
  const events = Object.assign(new EventTarget(), { document: new EventTarget() });
  const createContext = () => { ctx.opens++; return ctx; };
  const audio = mountGameAudio({ events, createContext, signal: lifetime.signal });
  const cup = mountPantheonAudio({ events: { document: events.document }, createContext });
  t.after(() => { audio.dispose(); cup.dispose(); });
  audio.unlock(trusted);
  cup.unlock(trusted);
  const live = () => sources.filter(s => s.next);
  return { audio, cup, ctx, sources, live, lifetime, master: gains[0], compressor, buffers };
}

// Type, initial frequency, offset and duration in ms.
const recipes = {
  'forge.drop': [['sine', 142, 0, 155], ['lowpass', 480, 0, 65]],
  'forge.hammer': [['sine', 1240, 0, 92], ['sine', 3190, 0, 56], ['highpass', 2600, 0, 25]],
  'forge.steam': [['bandpass', 4200, 0, 210]],
  'dig.join': [['sine', 784, 0, 65], ['sine', 1175, 42, 100]],
  'dig.plug': [['sine', 196, 0, 78], ['lowpass', 720, 0, 35]],
  'dig.collapse': [['bandpass', 3400, 0, 64], ['sine', 245, 18, 95], ['lowpass', 880, 70, 48]],
  'dig.deploy': [['sine', 294, 0, 190], ['sine', 440, 25, 165], ['sine', 880, 65, 135]],
};

test('C2 synthesis uses a shared graph, bounded peaks, exact fast and normal contacts and no fetch', t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected audio request'));
  const { audio, ctx, master, compressor, sources, buffers, live } = device(t);
  assert.equal(ctx.opens, 1);
  assert.equal(master.next, compressor);
  assert.equal(compressor.next, ctx.destination);
  assert.equal(master.gain.value, .42);
  for (const [key, value] of Object.entries({ threshold: -16, knee: 12, ratio: 4, attack: .004, release: .12 })) {
    assert.equal(compressor[key].value, value);
  }
  for (const [id, parts] of Object.entries(recipes)) for (const short of [false, true]) {
    const scale = short ? .4 : 1, base = ctx.currentTime, index = sources.length;
    audio.play(id, { short, delayMs: 87, pan: short ? 2 : -.6, overkill: true });
    assert.equal(sources.length - index, parts.length, id);
    for (const [i, [type, hz, offset, duration]] of parts.entries()) {
      const s = sources[index + i], envelope = s.next, noise = type !== 'sine';
      const generator = noise ? envelope.next : s, panner = noise ? generator.next : envelope.next;
      assert.equal(generator.type, type);
      assert.equal(generator.frequency.points[0][0], hz);
      assert.equal(panner.next, master);
      assert.equal(panner.pan.value, short ? 1 : -.6);
      near((s.at - base) * 1000, 87 + offset * scale);
      near((s.end - s.at) * 1000, duration * scale);
      const points = envelope.gain.points;
      assert.deepEqual(points[0], [0, s.at]);
      assert.deepEqual(points.at(-1), [0, s.end]);
      const [peak, contact] = points[1];
      assert.ok(peak > 0 && peak * master.gain.value * 8 < 1);
      assert.ok(Math.abs((contact - base) * 1000 - 87 - offset * scale) < 8);
    }
    ctx.advance(350);
    assert.equal(live().length, 0);
  }
  assert.equal(buffers.length, 1);
  assert.ok(buffers[0].some(n => n !== 0) && buffers[0].every(n => Math.abs(n) <= 1));
  assert.equal(fetch.mock.callCount(), 0);
});

test('cue abort silences active and pending parts at once while the mount keeps playing', t => {
  const { audio, sources, live, ctx } = device(t);
  const controller = new AbortController(), { signal } = controller;
  audio.play('dig.collapse', { signal });
  ctx.advance(10);
  audio.play('forge.hammer', { signal, delayMs: 220 });
  assert.equal(live().length, 6);
  near(sources[3].at, 2.22);
  assert.equal(listeners(signal), 1);
  controller.abort();
  assert.equal(listeners(signal), 0);
  assert.ok(sources.every(s => !s.next && !s.onended && s.end === ctx.currentTime));
  audio.play('dig.deploy', { signal });
  ctx.advance(500);
  assert.equal(sources.length, 6);
  audio.play('dig.join');
  assert.equal(live().length, 2);
});

test('lifetime abort detaches table signals and leaves other mounts and the shared clock alive', t => {
  const { audio, cup, lifetime, live, ctx } = device(t);
  const { signal } = new AbortController();
  cup.play('deal');
  audio.play('forge.drop', { signal });
  audio.play('dig.deploy', { signal, delayMs: 400 });
  ctx.advance(8);
  assert.equal(live().length, 6);
  lifetime.abort();
  audio.dispose();
  audio.play('forge.steam');
  assert.equal(listeners(signal), 0);
  assert.equal(listeners(lifetime.signal), 0);
  assert.equal(live().length, 1);
  assert.equal(ctx.closes, 0);
  cup.dispose();
  cup.dispose();
  assert.equal(ctx.closes, 1);
  assert.equal(live().length, 0);
});

test('stop scopes owner tags to one mount, ambient suspension and mute remove delayed tails', t => {
  const { audio, cup, live, ctx, sources } = device(t);
  const owner = {}, { signal } = new AbortController();
  audio.play('forge.drop', { owner, signal });
  audio.play('dig.join', { owner, signal, delayMs: 100 });
  audio.play('dig.plug', { owner: {}, ambient: true, delayMs: 300 });
  cup.play('gulp', { owner });
  ctx.advance(5);
  audio.stop(owner);
  assert.equal(listeners(signal), 0);
  assert.equal(audio.ambientSources, 2);
  assert.equal(live().length, 3);
  audio.setAmbientSuspended(true);
  audio.play('forge.steam', { ambient: true });
  assert.equal(audio.ambientSources, 0);
  audio.play('dig.deploy');
  ctx.advance(5);
  audio.stop();
  assert.equal(live().length, 1);
  audio.play('forge.hammer', { signal, delayMs: 150 });
  audio.play('forge.steam');
  ctx.advance(10);
  assert.ok(live().some(s => s.at < ctx.currentTime) && live().some(s => s.at > ctx.currentTime));
  audio.setEnabled(false);
  assert.equal(live().length, 0);
  assert.equal(listeners(signal), 0);
  const count = sources.length;
  cup.play('deal');
  audio.setEnabled(true);
  ctx.advance(500);
  assert.equal(sources.length, count);
});

test('one reduced confirmation per signal across mounts, ambient and foreground, even after completion', t => {
  const { audio, cup, sources, ctx } = device(t);
  const opts = { reduced: true, signal: new AbortController().signal };
  for (const id of Object.keys(recipes)) audio.play(id, opts);
  ctx.advance(100);
  audio.play('forge.drop', { ...opts, ambient: true });
  cup.play('bell', { ...opts, overkill: true });
  assert.equal(sources.length, 1);
  near(sources[0].end - sources[0].at, .075);
  assert.equal(sources[0].frequency.points[0][0], 660);
  assert.equal(listeners(opts.signal), 0);
  audio.play('dig.join', { reduced: true, signal: new AbortController().signal });
  assert.equal(sources.length, 2);
});

test('tagged Pantheon scores keep disjoint voices and stop only the selected turn', t => {
  const { cup, ctx, live, sources } = device(t);
  const owner = {}, { signal } = new AbortController();
  const delays = [0, 300, 600, 900, 1200, 1500, 1800, 1960, 2300, 2600, 2900, 3200];
  for (const delayMs of delays) {
    cup.play(delayMs === 1960 ? 'burn' : 'gulp', { owner, signal, delayMs });
  }
  assert.equal(live().length, delays.length);
  delays.forEach((ms, i) => near(sources[i].at, ctx.currentTime + ms / 1000));
  const [active, ...pending] = sources;
  cup.play('deal', { owner: {}, delayMs: 3500 });
  const other = sources.at(-1), otherEnd = other.end;
  ctx.advance(10);
  cup.stop(owner);
  assert.ok(pending.every(s => !s.next && s.end === ctx.currentTime));
  near(active.end, ctx.currentTime + .012);
  assert.equal(active.next.gain.points.at(-1)[0], 0);
  ctx.advance(13);
  assert.equal(listeners(signal), 0);
  assert.equal(live().length, 1);
  assert.equal(live()[0], other);
  assert.equal(other.end, otherEnd);
});

test('forge and dig each cap disjoint future voices at eight', t => {
  const { audio, live, ctx } = device(t);
  for (const id of ['forge.steam', 'dig.join']) {
    for (let i = 1; i <= 12; i++) audio.play(id, { delayMs: i * 250 });
    assert.equal(live().length, 8, id);
    ctx.advance(3500);
    assert.equal(live().length, 0);
  }
});

test('eight slots include disjoint future tails across forge, dig, combat, transitions and Pantheon', t => {
  const { audio, cup, live, ctx, sources } = device(t);
  audio.play('forge.steam');
  cup.play('bell', { overkill: true, delayMs: 300 });
  assert.equal(live().length, 7);
  near(sources[6].at, 2.44);
  audio.play('combat.draw', { delayMs: 700 });
  assert.equal(live().length, 8);
  for (let i = 0; i < 30; i++) {
    const delayMs = 800 + i * 240;
    for (const id of ['rest.fire', 'legacy.rivet', 'dig.join', 'combat.cut2', 'forge.hammer', 'dig.deploy', 'gulp']) {
      (id === 'gulp' ? cup : audio).play(id, { delayMs });
      assert.ok(live().length <= 8);
    }
  }
  assert.equal(live().length, 8);
  ctx.advance(9000);
  assert.equal(live().length, 0);
});

test('entering a table with an existing Pantheon score counts queued notes and aborts the mixed batch', t => {
  const { audio, cup, live, ctx } = device(t);
  const controller = new AbortController(), { signal } = controller;
  cup.play('gulp', { signal });
  cup.play('bell', { signal, overkill: true, delayMs: 300 });
  cup.play('crash', { signal, delayMs: 700 });
  audio.play('forge.hammer', { signal });
  assert.equal(live().length, 8);
  ctx.advance(10);
  assert.ok(live().some(s => s.at > ctx.currentTime));
  controller.abort();
  assert.equal(live().length, 0);
  assert.equal(listeners(signal), 0);
});

test('missing preference reads the legacy key without writing or migrating it', () => {
  assert.equal(GAME_SOUND_KEY, 'sgstory.sound.v1');
  assert.equal(PANTHEON_SOUND_KEY, 'sgstory.pantheon.sound.v1');
  const values = new Map([[PANTHEON_SOUND_KEY, '0']]), writes = [];
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem(key, value) { writes.push([key, value]); values.set(key, value); },
  };
  const mount = () => mountGameAudio({ storage, events: new EventTarget() });
  const first = mount();
  assert.equal(first.enabled, false);
  assert.deepEqual(writes, []);
  first.setEnabled(true);
  first.dispose();
  const second = mount();
  assert.equal(second.enabled, true);
  assert.deepEqual(writes, [[GAME_SOUND_KEY, '1']]);
  second.dispose();
});

test('C2 common source stays within 8192 additional UTF-8 bytes', () => {
  const baseBytes = 18047; // be895a3a:src/ui/audio-bus.js
  const source = readFileSync(new URL('../../src/ui/audio-bus.js', import.meta.url));
  assert.ok(source.length - baseBytes <= 8192);
});
