import test from 'node:test';
import assert from 'node:assert/strict';
import { GAME_SOUND_KEY, mountGameAudio } from '../../src/ui/audio-bus.js';
import { mountPantheonAudio, PANTHEON_SOUND_KEY as key } from '../../src/ui/pantheon-audio.js';

const click = { isTrusted: true };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
function param() {
  const calls = [];
  return {
    calls,
    setValueAtTime: (v, t) => calls.push(['set', v, t]),
    linearRampToValueAtTime: (v, t) => calls.push(['linear', v, t]),
    exponentialRampToValueAtTime: (v, t) => calls.push(['exp', v, t]),
    cancelAndHoldAtTime: t => calls.push(['hold', t]),
  };
}

function context() {
  const nodes = [], sources = [], buffers = [];
  function node(kind, props) {
    const item = { kind, ...props, connect(next) { this.next = next; }, disconnect() { this.next = null; } };
    nodes.push(item);
    return item;
  }
  function source(kind) {
    const s = node(kind, {
      frequency: param(),
      start(t) { this.startAt = t; },
      stop(t) { this.end = t; },
    });
    sources.push(s);
    return s;
  }
  return {
    state: 'suspended', currentTime: 2, resumes: 0, sampleRate: 48000,
    nodes, sources, buffers, destination: {},
    resume() { this.resumes++; this.state = 'running'; },
    close() { this.state = 'closed'; },
    suspend() { this.state = 'suspended'; },
    advance(seconds) {
      this.currentTime += seconds;
      for (const s of sources) if (s.end <= this.currentTime) s.onended?.();
    },
    createBuffer(channels, size, rate) {
      assert.deepEqual([channels, size, rate], [1, 19200, 48000]);
      const samples = new Float32Array(size);
      buffers.push(samples);
      return { getChannelData: () => samples };
    },
    createGain: () => node('gain', { gain: param() }),
    createOscillator: () => source('tone'),
    createBufferSource: () => source('noise'),
    createBiquadFilter: () => node('filter', { frequency: param(), Q: param() }),
    createStereoPanner: () => node('pan', { pan: param() }),
    createDynamicsCompressor: () => node('compressor', {
      threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
    }),
  };
}

function setup(value, options = {}) {
  const ctx = context(), events = new EventTarget(), writes = [], reads = [];
  const log = { opens: 0, changes: 0, ms: 0 };
  const values = new Map(value == null ? [] : [[key, value]]);
  const storage = {
    getItem(k) { reads.push(k); return values.get(k) ?? null; },
    setItem(k, v) { writes.push([k, v]); values.set(k, v); },
  };
  const opts = {
    storage, events, createContext() { log.opens++; return ctx; },
    onChange() { log.changes++; }, now: () => log.ms, ...options,
  };
  const audio = mountPantheonAudio(opts);
  function emit(name, data) {
    if (name === 'storage') {
      if (data.key === null) values.clear();
      else if (data.newValue === null) values.delete(data.key);
      else values.set(data.key, data.newValue);
    }
    events.dispatchEvent(Object.assign(new Event(name), data));
  }
  return { ctx, audio, log, events, emit, writes, reads, opts, sources: ctx.sources };
}

test('import is inert, missing AudioContext is silent and playback makes no external requests', async () => {
  const accesses = [];
  const names = ['localStorage', 'AudioContext', 'webkitAudioContext', 'Audio', 'fetch', 'XMLHttpRequest'];
  const descriptors = Object.getOwnPropertyDescriptors(globalThis);
  try {
    for (const name of names) Object.defineProperty(globalThis, name, {
      configurable: true, get() { accesses.push(name); },
    });
    const api = await import('../../src/ui/pantheon-audio.js?cold');
    assert.deepEqual(Object.keys(api), ['PANTHEON_SOUND_KEY', 'mountPantheonAudio']);
    assert.deepEqual(accesses, []);
    const audio = api.mountPantheonAudio({ events: new EventTarget() });
    audio.unlock(click);
    audio.play('flip');
    audio.dispose();
    const live = setup();
    live.audio.unlock(click);
    for (const id of Object.keys(recipes)) {
      live.audio.play(id);
      live.ctx.advance(1);
    }
    live.audio.dispose();
    assert.deepEqual(accesses, ['AudioContext', 'webkitAudioContext']);
  } finally {
    for (const name of names) {
      if (descriptors[name]) Object.defineProperty(globalThis, name, descriptors[name]);
      else delete globalThis[name];
    }
  }
});

test('legacy preference fallback, explicit writes only, denied storage remains usable', () => {
  assert.equal(key, 'sgstory.pantheon.sound.v1');
  for (const value of [null, '1', '0', 'corrupt']) {
    const { audio, reads, writes, log } = setup(value);
    assert.equal(audio.enabled, value !== '0');
    assert.deepEqual(reads, [GAME_SOUND_KEY, key]);
    assert.deepEqual(writes, []);
    audio.setEnabled(false);
    audio.setEnabled(true);
    assert.deepEqual(writes, (value === '0' ? ['1'] : ['0', '1']).map(v => [GAME_SOUND_KEY, v]));
    assert.equal(log.changes, writes.length);
    assert.equal(audio.pageOnly, false);
    audio.dispose();
  }
  const denied = () => { throw Error('denied'); };
  for (const storage of [undefined, { getItem: denied, setItem: denied }, { getItem: () => '1', setItem: denied }]) {
    const { audio, log } = setup(null, { storage });
    assert.equal(audio.enabled, true);
    audio.setEnabled(false);
    assert.equal(audio.pageOnly, true);
    assert.equal(audio.enabled, false);
    assert.equal(log.changes, 1);
    audio.dispose();
  }
});

test('adapter shares the game bus and preserves the reduced Pantheon paper tap', () => {
  const { audio, opts, log, sources } = setup('1');
  const story = mountGameAudio(opts);
  story.unlock(click);
  audio.unlock(click);
  assert.equal(log.opens, 1);
  audio.play('deal', { signal: new AbortController().signal });
  assert.equal(sources.length, 1);
  assert.equal(sources[0].kind, 'noise');
  near(sources[0].end - sources[0].startAt, .046);
  story.setEnabled(false);
  assert.equal(audio.enabled, false);
  assert.equal(sources[0].next, null);
  audio.dispose();
  story.dispose();
});

test('trusted activation shares a silent context, never replays dropped calls', () => {
  const { audio, ctx, sources, opts, log } = setup('0');
  audio.unlock(click);
  audio.setEnabled(true);
  audio.unlock({ isTrusted: false });
  audio.play('slam');
  assert.equal(log.opens, 0);
  audio.unlock(click);
  audio.unlock(click);
  const other = mountPantheonAudio(opts);
  other.setEnabled(true);
  other.unlock(click);
  other.dispose();
  assert.equal(log.opens, 1);
  assert.equal(sources.length, 0);
  ctx.suspend();
  audio.play('slam');
  audio.unlock(click);
  audio.play('deal', { signal: AbortSignal.abort() });
  assert.equal(sources.length, 0);
  audio.play('deal');
  assert.equal(sources.length, 1);
  audio.dispose();
});

test('unavailable devices, throwing factories and rejected resume stay silent', async () => {
  const broken = context();
  broken.resume = () => Promise.reject(Error('blocked'));
  for (const createContext of [() => null, () => { throw Error(); }, () => broken]) {
    const { audio } = setup(null, { createContext });
    audio.unlock(click);
    await Promise.resolve();
    audio.play('slam');
    audio.dispose();
  }
  assert.equal(broken.sources.length, 0);
});

// Each part lists frequency, length, peak, offset, priority and optional noise filter.
const ritual = {
  throb: [[[114, 64, 78], 130, .095, 0, 2], [156, 65, .022, 12, 1]],
  cool: [[[880, 1175], 115, .048, 0, 2], [1568, 96, .027, 34, 1]],
  condense: [[[330, 494, 660], 155, .052, 0, 2], [988, 76, .022, 60, 1]],
  flip: [[2450, 33, .060, 0, 2, 'bandpass'], [1319, 59, .031, 13, 1]],
  burn: [[1850, 70, .038, 0, 1, 'highpass']],
};
const recipes = {
  ...Object.fromEntries(Object.entries(ritual).map(([id, parts]) => [id, parts.map(p => p[0])])),
  slam: [430, [145, 78], 280], slide: [[450, 1450, 620], 340],
  lid: [620, 1260], clink: [980, 1510, 2360],
  pour: [[900, 310], [390, 180], [390, 180], [390, 180]], gulp: [[160, 94, 135]],
  crash: [95, 1900, 820, 1360, 2310], peek: [740, 1480], crack: [[3600, 410], 196],
  orbit: [392, 494, 587], tether: [[440, 660], [550, 825]], frost: [1320, 1760],
  deal: [1600], seal: [110, 790], ward: [330, 716], bell: [146, 303, 462],
  'bell-overkill': [146, 303, 462, 1175, 1568, 2093],
  pulse: [[76, 55], 152, [76, 55], 152], confirm: [660],
};
test('all cue frequencies, graph routing, delay, envelope bounds and natural cleanup', () => {
  const { audio, ctx, sources } = setup();
  audio.unlock(click);
  const [master, compressor] = ctx.nodes;
  assert.equal(master.gain.value, .42);
  assert.equal(master.next, compressor);
  assert.equal(compressor.next, ctx.destination);
  assert.deepEqual(['threshold', 'knee', 'ratio', 'attack', 'release'].map(k => compressor[k].value),
    [-16, 12, 4, .004, .12]);
  for (const [id, expected] of Object.entries(recipes)) {
    const index = sources.length, start = ctx.currentTime + .415;
    audio.play(id, { delayMs: 415, pan: 2 });
    const group = sources.slice(index);
    assert.equal(group.length, expected.length, id);
    near(group[0].startAt, start);
    for (const [i, s] of group.entries()) {
      const envelope = s.next, filter = s.kind === 'noise' && envelope.next;
      const panner = filter ? filter.next : envelope.next;
      assert.equal(panner.pan.value, 1);
      assert.equal(panner.next, master);
      assert.deepEqual((filter || s).frequency.calls.map(c => c[1]), [expected[i]].flat(), id);
      if (filter) {
        const filters = { slide: 'bandpass', deal: 'bandpass', crash: 'highpass' };
        assert.equal(filter.type, ritual[id]?.[i][5] ?? filters[id] ?? 'lowpass');
        assert.equal(filter.Q.value, .8);
      }
      const [initial, attack, tail] = envelope.gain.calls;
      assert.deepEqual(initial, ['set', .0001, s.startAt]);
      assert.ok(attack[1] > 0 && attack[1] <= .16);
      near(attack[2] - s.startAt, .005);
      assert.deepEqual(tail, ['exp', .0001, s.end]);
      assert.ok(s.end > attack[2]);
    }
    if (id === 'crash') near(group[1].startAt - start, .022);
    const duration = { slam: 105, slide: 125, clink: 130, pour: 130, gulp: 95, crash: 185, deal: 46, bell: 200 }[id];
    if (duration) near(Math.max(...group.map(s => s.end)) - start, duration / 1000);
    ctx.advance(1);
    assert.ok(ctx.nodes.slice(2).every(n => n.next === null));
  }
  assert.equal(ctx.buffers.length, 1);
  audio.dispose();
});

test('ritual voices and both gulps have exact sweeps, timing, peaks and priority', () => {
  const cases = [
    ...Object.entries(ritual),
    ['gulp', [[[160, 94, 135], 95, .14, 0, 2]]],
    ['gulp', [[[160, 94, 135], 38, .14, 0, 2]], true],
    ['gulp', [[[160, 94, 135], 95, .14, 0, 2]], 1],
  ];
  for (const [id, parts, short] of cases) {
    // At 15–75 ms four pours have drops at priority 1 under their priority 2 streams.
    // Eight gulps instead fill every slot at priority 2. Equal priority can replace a voice.
    for (const threshold of [1, 2]) {
      const { audio, ctx, sources } = setup();
      audio.unlock(click);
      for (let i = 0; i < (threshold === 1 ? 4 : 8); i++) audio.play(threshold === 1 ? 'pour' : 'gulp');
      const index = sources.length;
      audio.play(id, { delayMs: 15, short });
      const group = sources.slice(index);
      const admitted = parts.filter(p => p[4] >= threshold);
      assert.equal(group.length, admitted.length, id);
      for (const [i, [hz, length, peak, offset, , filter]] of admitted.entries()) {
        const source = group[i], envelope = source.next;
        const start = ctx.currentTime + (15 + offset) / 1000;
        near(source.startAt, start);
        near(source.end, start + length / 1000);
        assert.equal(envelope.gain.calls[1][1], peak);
        assert.equal(source.kind, filter ? 'noise' : 'tone');
        if (filter) assert.equal(envelope.next.type, filter);
        const calls = (filter ? envelope.next : source).frequency.calls;
        assert.deepEqual(calls.map(c => c[1]), [hz].flat());
        calls.forEach(([method, , at], j) => {
          assert.equal(method, j ? 'linear' : 'set');
          near(at, start + length / 1000 * j / Math.max(1, calls.length - 1));
        });
      }
      for (let i = 0; i < 8; i++) audio.play('gulp', { delayMs: 15 });
      assert.ok(group.every(s => !s.next), id);
      audio.dispose();
    }
  }
});

test('repeatable bounded noise ends at zero, negative pan clamps and mono works', () => {
  const samples = [true, false].map(stereo => {
    const { audio, ctx, sources } = setup();
    if (!stereo) delete ctx.createStereoPanner;
    audio.unlock(click);
    audio.play('deal', { pan: -3 });
    const output = sources[0].next.next.next;
    if (stereo) assert.equal(output.pan.value, -1);
    else assert.equal(output, ctx.nodes[0]);
    audio.dispose();
    return ctx.buffers[0];
  });
  assert.deepEqual(...samples);
  assert.ok(samples[0].every(x => Number.isFinite(x) && Math.abs(x) <= 1));
  assert.ok(samples[0].some(x => Math.abs(x) > .9));
  assert.equal(Math.abs(samples[0].at(-1)), 0);
});

test('polyphony is limited per time interval, yielding shards before impacts', () => {
  const { audio, sources } = setup();
  audio.unlock(click);
  audio.play('crash');
  audio.play('clink');
  audio.play('gulp');
  assert.ok(sources.slice(2, 5).some(s => !s.next));
  assert.ok(sources[0].next && sources[1].next && sources.at(-1).next);
  audio.play('bell', { overkill: true, delayMs: 500 });
  assert.equal(sources.length, 15);
  for (const { startAt } of sources) {
    assert.ok(sources.filter(s => s.startAt <= startAt && startAt < s.end).length <= 8);
  }
  audio.dispose();
});

test('pulse doublet respects 2400ms and yields to overlapping cues in either order', () => {
  const { audio, ctx, log, sources } = setup();
  audio.unlock(click);
  audio.play('pulse');
  near(sources[2].startAt - sources[0].startAt, .14);
  assert.deepEqual([0, 2].map(i => sources[i].next.gain.calls[1][1]), [.055, .032]);
  ctx.advance(2.399);
  log.ms = 2399;
  audio.play('pulse');
  assert.equal(sources.length, 4);
  log.ms++;
  ctx.advance(.001);
  audio.play('pulse');
  assert.equal(sources.length, 8);
  audio.dispose();
  for (const id of ['gulp', 'crash', 'bell', 'bell-overkill']) {
    for (const first of [true, false]) {
      const { audio, sources } = setup();
      audio.unlock(click);
      for (const cue of first ? ['pulse', id] : [id, 'pulse']) audio.play(cue, { delayMs: 80 });
      assert.equal(sources.filter(s => s.next).length, recipes[id].length);
      audio.dispose();
    }
  }
});

test('reduced action gets one quiet short confirmation and no pulse', () => {
  const { audio, sources } = setup();
  audio.unlock(click);
  const opts = { signal: new AbortController().signal, reduced: true };
  audio.play('pulse', opts);
  assert.equal(sources.length, 0);
  for (const id of Object.keys(recipes)) audio.play(id, opts);
  assert.equal(sources.length, 1);
  assert.ok(sources[0].end - sources[0].startAt <= .09);
  assert.ok(sources[0].next.gain.calls[1][1] < .06);
  audio.dispose();
});

test('stop and abort fade, page clearing and disposal immediately silence all voices without timers', t => {
  const timer = t.mock.method(globalThis, 'setTimeout');
  for (const action of ['stop', 'blur', 'abort', 'storage', 'mute', 'dispose']) {
    const { audio, sources, ctx, emit, log, writes } = setup();
    const controller = new AbortController();
    audio.unlock(click);
    audio.play('deal', { signal: controller.signal });
    audio.play('crash', { signal: controller.signal, delayMs: 200 });
    ctx.advance(.01);
    if (action === 'stop') audio.stop();
    if (action === 'dispose') audio.dispose();
    if (action === 'blur') emit('blur');
    if (action === 'abort') controller.abort();
    if (action === 'mute') audio.setEnabled(false);
    if (action === 'storage') {
      emit('storage', { key: 'unrelated', newValue: '0' });
      assert.equal(log.changes, 0);
      emit('storage', { key, newValue: '0' });
      assert.equal(audio.enabled, false);
      audio.play('deal');
      assert.equal(sources.length, 6);
      emit('storage', { key: null });
      assert.equal(audio.enabled, true);
      assert.equal(log.changes, 2);
      assert.deepEqual(writes, []);
    }
    if (action === 'stop' || action === 'abort') {
      near(sources[0].end, ctx.currentTime + .012);
      assert.deepEqual(sources[0].next.gain.calls.at(-1), ['linear', 0, sources[0].end]);
    } else {
      near(sources[0].end, ctx.currentTime);
      assert.equal(sources[0].next, null);
    }
    assert.ok(sources.slice(1).every(s => !s.next && s.end < s.startAt));
    ctx.advance(.013);
    if (action === 'dispose') assert.equal(ctx.state, 'closed');
    assert.ok(ctx.nodes.slice(2).every(n => !n.next));
    audio.dispose();
  }
  assert.equal(timer.mock.callCount(), 0);
});

test('background suspension requires a new gesture, disposal closes graph and removes listeners', () => {
  for (const name of ['pagehide', 'visibilitychange']) {
    const { audio, events, ctx, emit, log, sources } = setup();
    audio.unlock(click);
    audio.play('slam');
    audio.play('bell', { delayMs: 400 });
    ctx.advance(.01);
    events.hidden = true;
    emit(name, { persisted: true });
    assert.equal(ctx.state, 'suspended');
    assert.ok(ctx.nodes.slice(2).every(n => !n.next));
    events.hidden = false;
    emit('pageshow', { persisted: true });
    ctx.state = 'running';
    audio.play('slam');
    assert.equal(sources.length, 6);
    audio.unlock(click);
    audio.play('slide');
    assert.equal(sources.length, 8);
    assert.equal(log.opens, 1);
    audio.dispose();
    audio.dispose();
    emit('storage', { key, newValue: '0' });
    emit('pagehide');
    audio.unlock(click);
    assert.equal(log.changes, 0);
    assert.equal(ctx.state, 'closed');
    assert.ok(ctx.nodes.every(n => !n.next));
  }
});

function checkPolyphony(sources) {
  const changes = [];
  for (const { startAt, end } of sources) {
    assert.ok(Number.isFinite(startAt) && Number.isFinite(end));
    if (end <= startAt) continue; // Cancelled before the onset.
    changes.push([startAt, 1], [end, -1]);
  }
  // Release before starting at a shared boundary.
  changes.sort(([a, x], [b, y]) => a - b || x - y);
  let active = 0, max = 0;
  for (const [at, delta] of changes) {
    active += delta;
    assert.ok(active <= 8, `${active} voices at ${at}s`);
    max = Math.max(max, active);
  }
  assert.equal(active, 0);
  return max;
}

test('a long voice reserves space at two disjoint delayed peaks scheduled in reverse order', () => {
  const { audio, sources } = setup();
  audio.unlock(click);
  for (const delayMs of [90, 10]) {
    for (let i = 0; i < 8; i++) audio.play('burn', { delayMs });
  }
  audio.play('condense');
  assert.ok(sources[16].next);
  assert.equal(checkPolyphony(sources), 8);
  audio.dispose();
});

test('standard and fast double drinks, reverse, smash and overkill share eight voices across 30 skips', () => {
  const { audio, ctx, sources } = setup();
  audio.unlock(click);
  function batch(fast, signal) {
    const cues = fast ? [
      ['lid', 0], ['clink', 185], ['pour', 220], ['gulp', 264], ['gulp', 369],
      ['throb', 410], ['condense', 580], ['burn', 580], ['flip', 670], ['bell', 940],
      // Reverse with a gift, then the independent smash sequence.
      ['pour', 220], ['gulp', 292], ['tether', 340], ['crash', 80], ['ward', 120], ['gulp', 395],
    ] : [
      ['lid', 0], ['clink', 580], ['pour', 680], ['gulp', 855], ['pour', 1020], ['gulp', 1230],
      ['cool', 1400], ['condense', 1960], ['burn', 1960], ['flip', 2250], ['flip', 2400], ['bell', 3120],
      ['pour', 680], ['gulp', 880], ['tether', 1030], ['crash', 230], ['ward', 350], ['gulp', 1160],
    ];
    for (const [id, delayMs] of cues) {
      audio.play(id, { signal, delayMs, short: fast, overkill: true });
    }
  }
  batch(false);
  batch(true);
  assert.equal(checkPolyphony(sources), 8);
  ctx.advance(4);
  for (let i = 0; i < 30; i++) {
    const controller = new AbortController();
    const index = sources.length;
    batch(i % 2 === 0, controller.signal);
    ctx.advance(.003);
    checkPolyphony(sources.filter(s => s.next));
    controller.abort();
    const group = sources.slice(index);
    assert.ok(group.some(s => s.next && s.end > ctx.currentTime));
    assert.ok(group.some(s => s.startAt > ctx.currentTime));
    assert.ok(group.every(s => s.startAt <= ctx.currentTime || (!s.next && s.end < s.startAt)));
  }
  ctx.advance(.013);
  assert.ok(sources.every(s => !s.next));
  assert.equal(checkPolyphony(sources), 8);
  audio.dispose();
});
