export const PANTHEON_SOUND_KEY = 'sgstory.pantheon.sound.v1';

const pages = new WeakMap();
const floor = .0001;
const foreground = new Set(['gulp', 'crash', 'bell']);

function createContext() {
  const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  return Context && new Context();
}

function makeNoise(ctx) {
  const buffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * .4), ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  let seed = 0x6a09e667;
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    samples[i] = (seed / 2147483648 - 1) * Math.min(1, (samples.length - 1 - i) / 128);
  }
  return buffer;
}

function makeBus(ctx, events) {
  const master = ctx.createGain(), compressor = ctx.createDynamicsCompressor();
  master.gain.value = .42;
  compressor.threshold.value = -16;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = .004;
  compressor.release.value = .12;
  master.connect(compressor);
  compressor.connect(ctx.destination);
  const voices = new Set(), owners = new Set();
  function closeIfIdle() {
    if (owners.size || voices.size) return;
    pages.delete(events);
    master.disconnect();
    compressor.disconnect();
    quietly(() => ctx.close());
  }
  return { ctx, master, voices, owners, closeIfIdle, lastPulse: -Infinity };
}

// Frequencies in Hz, lengths and offsets in milliseconds. Lower priorities yield first.
function recipe(id, overkill, short) {
  const parts = [];
  function tone(hz, length, peak, offset = 0, priority = 2) {
    parts.push({ hz, length, peak, offset, priority });
  }
  function noise(filter, hz, length, peak, offset = 0, priority = 2) {
    parts.push({ filter, hz, length, peak, offset, priority });
  }
  switch (id) {
    case 'slam':
      noise('lowpass', 430, 48, .15);
      tone([145, 78], 105, .16);
      tone(280, 56, .065);
      break;
    case 'slide':
      noise('bandpass', [450, 1450, 620], 125, .11);
      tone(340, 95, .024, 0, 0);
      break;
    case 'lid':
      tone(620, 105, .09);
      tone(1260, 72, .045);
      break;
    case 'clink':
      tone(980, 130, .1);
      tone(1510, 115, .065);
      tone(2360, 85, .045);
      break;
    case 'pour':
      noise('lowpass', [900, 310], 130, .14);
      for (const at of [12, 48, 85]) tone([390, 180], 42, .045, at, 1);
      break;
    case 'gulp': tone([160, 94, 135], short === true ? 38 : 95, .14); break;
    case 'throb':
      tone([114, 64, 78], 130, .095, 0, 2);
      tone(156, 65, .022, 12, 1);
      break;
    case 'cool':
      tone([880, 1175], 115, .048, 0, 2);
      tone(1568, 96, .027, 34, 1);
      break;
    case 'condense':
      tone([330, 494, 660], 155, .052, 0, 2);
      tone(988, 76, .022, 60, 1);
      break;
    case 'flip':
      noise('bandpass', 2450, 33, .060, 0, 2);
      tone(1319, 59, .031, 13, 1);
      break;
    case 'burn': noise('highpass', 1850, 70, .038, 0, 1); break;
    case 'crash':
      tone(95, 95, .16);
      noise('highpass', 1900, 85, .12, 22);
      tone(820, 163, .085, 22, 1);
      tone(1360, 135, .065, 38, 1);
      tone(2310, 110, .045, 56, 1);
      break;
    case 'peek':
      tone(740, 105, .085);
      tone(1480, 82, .036);
      break;
    case 'crack':
      noise('lowpass', [3600, 410], 65, .16);
      tone(196, 145, .12, 12);
      break;
    case 'orbit':
      tone(392, 98, .07);
      tone(494, 98, .07, 48);
      tone(587, 98, .07, 96);
      break;
    case 'tether':
      tone([440, 660], 120, .07);
      tone([550, 825], 120, .06);
      break;
    case 'frost':
      tone(1320, 86, .045);
      tone(1760, 76, .034, 26);
      break;
    case 'deal': noise('bandpass', 1600, 46, .11); break;
    case 'seal':
      tone(110, 90, .13);
      tone(790, 32, .05);
      break;
    case 'ward':
      tone(330, 135, .12);
      tone(716, 105, .075);
      break;
    case 'bell':
      tone(146, 200, .15);
      tone(303, 185, .09);
      tone(462, 160, .055);
      if (overkill) {
        tone(1175, 100, .06, 48);
        tone(1568, 95, .052, 94);
        tone(2093, 90, .048, 140);
      }
      break;
    case 'pulse':
      for (const [at, peak] of [[0, .055], [140, .032]]) {
        tone([76, 55], 108, peak, at, 0);
        tone(152, 78, peak * .25, at, 0);
      }
      break;
    case 'confirm': tone(660, 75, .045); break;
  }
  return parts;
}

function sweep(param, hz, start, end) {
  const values = Array.isArray(hz) ? hz : [hz];
  param.setValueAtTime(values[0], start);
  for (let i = 1; i < values.length; i++) {
    param.linearRampToValueAtTime(values[i], start + (end - start) * i / (values.length - 1));
  }
}

// Check simultaneous sources at each onset, even when a whole sequence is scheduled at once.
function reserve(voices, start, end, priority) {
  const overlap = [...voices].filter(v => v.start < end && start < v.end);
  for (const at of [start, ...overlap.map(v => v.start)]) {
    if (at < start) continue;
    const active = overlap.filter(v => voices.has(v) && v.start <= at && at < v.end);
    if (active.length < 8) continue;
    const victim = active.reduce((a, b) => a.priority <= b.priority ? a : b);
    if (victim.priority > priority) return false;
    victim.cancel(true);
  }
  return true;
}

function schedule(bus, cue, part, pan) {
  const { ctx, master, voices } = bus;
  const { filter, hz, peak, length, offset, priority } = part;
  const start = cue.start + offset / 1000, end = start + length / 1000;
  if (!reserve(voices, start, end, priority)) return;
  const source = filter ? ctx.createBufferSource() : ctx.createOscillator();
  const nodes = [source];
  const voice = { cue, start, end, priority, cancel };
  let gain, fading = false;
  function finish() {
    source.onended = null;
    for (const node of nodes) node.disconnect();
    voices.delete(voice);
    bus.closeIfIdle();
    cue.parts.delete(voice);
    if (!cue.parts.size) cue.signal?.removeEventListener('abort', cue.abort);
  }
  function cancel(immediate = false) {
    const t = ctx.currentTime;
    if (immediate || t <= start || t >= voice.end || ctx.state !== 'running') {
      try { source.stop(t); } finally { finish(); }
    } else if (!fading) {
      fading = true;
      voice.end = Math.min(end, t + .012);
      if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(t);
      else {
        const value = gain.value;
        gain.cancelScheduledValues(t);
        gain.setValueAtTime(value, t);
      }
      gain.linearRampToValueAtTime(0, voice.end);
      source.stop(voice.end);
    }
  }
  try {
    const envelope = ctx.createGain();
    nodes.push(envelope);
    gain = envelope.gain;
    gain.setValueAtTime(floor, start);
    gain.linearRampToValueAtTime(peak, start + .005);
    gain.exponentialRampToValueAtTime(floor, end);
    if (filter) {
      source.buffer = bus.noise ??= makeNoise(ctx);
      const eq = ctx.createBiquadFilter();
      nodes.push(eq);
      eq.type = filter;
      eq.Q.value = .8;
      sweep(eq.frequency, hz, start, end);
    } else {
      source.type = 'sine';
      sweep(source.frequency, hz, start, end);
    }
    if (ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      nodes.push(panner);
      panner.pan.value = pan;
    }
    nodes.forEach((node, i) => node.connect(nodes[i + 1] ?? master));
    voices.add(voice);
    cue.parts.add(voice);
    source.onended = finish;
    source.start(start);
    source.stop(end);
  } catch (error) {
    finish();
    throw error;
  }
}

function quietly(action, failed = () => {}) {
  try { action()?.catch?.(failed); } catch { failed(); }
}

export function mountPantheonAudio({ storage, events = globalThis, onChange, createContext: open = createContext, now = Date.now } = {}) {
  let enabled = true, pageOnly = !storage, disposed = false, unlocked = false, bus;
  let generation = 0;
  const owner = {};
  const confirmations = new WeakSet();
  const doc = events.document ?? events;
  try { enabled = storage?.getItem(PANTHEON_SOUND_KEY) !== '0'; }
  catch { pageOnly = true; }

  function unlock(event) {
    if (!event || event.isTrusted === false || disposed || !enabled || doc.hidden) return;
    if (unlocked && bus.ctx.state === 'running') return;
    const token = ++generation;
    quietly(() => {
      bus = pages.get(events);
      if (!bus) {
        const ctx = open();
        if (!ctx) return;
        try { bus = makeBus(ctx, events); }
        catch { quietly(() => ctx.close()); return; }
        pages.set(events, bus);
      }
      bus.owners.add(owner);
      unlocked = true;
      return bus.ctx.resume();
    }, () => { if (token === generation) unlocked = false; });
  }

  function clear(immediate) {
    for (const v of bus?.voices ?? []) {
      if (v.cue.owner === owner) quietly(() => v.cancel(immediate));
    }
  }
  function stop() { clear(false); }
  function hide() {
    unlocked = false;
    generation++;
    clear(true);
    if (bus) quietly(() => bus.ctx.suspend());
  }
  function visibility() {
    if (doc.hidden || doc.visibilityState === 'hidden') hide();
  }
  function update(on, local) {
    if (disposed) return;
    enabled = on;
    if (!enabled) stop();
    pageOnly = !storage;
    if (local) {
      try { storage.setItem(PANTHEON_SOUND_KEY, on ? '1' : '0'); }
      catch { pageOnly = true; }
    }
    onChange?.();
  }
  function sync(event) {
    if (event.storageArea && event.storageArea !== storage) return;
    if (event.key === null || event.key === PANTHEON_SOUND_KEY) {
      update(event.key === null || event.newValue !== '0', false);
    }
  }

  function play(id, { delayMs = 0, pan = 0, signal, reduced, overkill, short } = {}) {
    if (!enabled || !unlocked || disposed || signal?.aborted || bus.ctx.state !== 'running') return;
    if (id === 'bell-overkill') { id = 'bell'; overkill = true; }
    if (reduced) {
      if (id === 'pulse' || confirmations.has(signal)) return;
      id = 'confirm';
    }
    const parts = recipe(id, overkill, short);
    if (!parts.length) return;
    const start = bus.ctx.currentTime + delayMs / 1000;
    const end = start + Math.max(...parts.map(p => p.offset + p.length)) / 1000;
    const time = now() + delayMs;
    if (id === 'pulse' && time - bus.lastPulse < 2400) return;
    for (const { cue } of bus.voices) {
      if (cue.start >= end || start >= cue.end) continue;
      if (id === 'pulse' && foreground.has(cue.id)) return;
      if (cue.id === 'pulse' && foreground.has(id)) cue.abort();
    }
    const cue = { id, owner, start, end, signal, parts: new Set() };
    cue.abort = () => {
      for (const voice of cue.parts) quietly(() => voice.cancel());
    };
    quietly(() => {
      for (const part of parts) schedule(bus, cue, part, Math.max(-1, Math.min(1, pan)));
      if (!cue.parts.size) return;
      signal?.addEventListener('abort', cue.abort, { once: true });
      if (reduced && signal) confirmations.add(signal);
      if (id === 'pulse') bus.lastPulse = time;
    }, cue.abort);
  }

  const listeners = [
    [events, 'storage', sync], [events, 'pagehide', hide],
    [events, 'blur', stop], [doc, 'visibilitychange', visibility],
  ];
  for (const [target, name, listener] of listeners) target.addEventListener?.(name, listener);
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const [target, name, listener] of listeners) target.removeEventListener?.(name, listener);
    stop();
    if (bus?.owners.delete(owner)) bus.closeIfIdle();
  }
  return {
    get enabled() { return enabled; },
    get pageOnly() { return pageOnly; },
    unlock, setEnabled: on => update(Boolean(on), true), play, stop, dispose,
  };
}
