export const GAME_SOUND_KEY = 'sgstory.sound.v1';
const legacyKey = 'sgstory.pantheon.sound.v1';

const pages = new WeakMap();
const closing = new WeakSet();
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

function makeGraph(ctx) {
  const master = ctx.createGain(), compressor = ctx.createDynamicsCompressor();
  master.gain.value = .42;
  compressor.threshold.value = -16;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = .004;
  compressor.release.value = .12;
  master.connect(compressor);
  compressor.connect(ctx.destination);
  return { ctx, master, compressor, voices: new Set(), lastPulse: -Infinity };
}

// Frequencies in Hz, all recipe times in milliseconds. Lower priorities yield first.
const softEdges = { attack: 2, release: 1 };

function recipe(id, overkill, short, act) {
  const table = typeof id === 'string' && (id.startsWith('forge.') || id.startsWith('dig.'));
  const scale = short ? (table ? .4 : .65) : 1;
  function story(priority, ...parts) {
    return parts.map(([hz, length, peak, offset = 0, filter], i) => ({
      hz, length: length * scale, peak, offset: offset * scale, filter, priority: Math.max(1, priority - i),
      ...(table && softEdges), table,
    }));
  }
  switch (id) {
    case 'forge.drop': return story(3, [[142, 52], 155, .125], [480, 65, .085, 0, 'lowpass']);
    case 'forge.hammer': return story(4, [1240, 92, .085], [3190, 56, .045], [2600, 25, .055, 0, 'highpass']);
    case 'forge.steam': return story(2, [[4200, 1450], 210, .095, 0, 'bandpass']);
    case 'dig.join': return story(3, [784, 65, .060], [1175, 100, .055, 42]);
    case 'dig.plug': return story(3, [[196, 90], 78, .095], [720, 35, .065, 0, 'lowpass']);
    case 'dig.collapse': return story(3, [[3400, 620], 64, .095, 0, 'bandpass'],
      [[245, 80], 95, .075, 18], [880, 48, .055, 70, 'lowpass']);
    case 'dig.deploy': return story(4, [294, 190, .085], [440, 165, .055, 25], [880, 135, .040, 65]);
    case 'combat.draw': return story(1, [[1500, 3200], 48, .050, 0, 'bandpass']);
    case 'combat.play': return story(1, [2100, 35, .050, 0, 'highpass'], [[330, 220], 38, .035]);
    case 'combat.cut1': return story(3, [[3900, 1100], 49, .090, 0, 'bandpass'], [[770, 360], 36, .055]);
    case 'combat.cut2': return story(4, [[2400, 680], 66, .100, 0, 'bandpass'], [[235, 98], 83, .095]);
    case 'combat.evade': return story(2, [[480, 2250], 90, .065, 0, 'bandpass']);
    case 'combat.poison': return story(3, [[730, 280], 72, .065], [860, 48, .030, 12, 'bandpass']);
    case 'combat.block': return story(3, [[570, 440], 82, .080], [1140, 40, .025]);
    case 'combat.break': return story(4, [2800, 62, .075, 0, 'highpass'], [[395, 120], 92, .085]);
    case 'combat.leak': return story(4, [[165, 72], 100, .105], [460, 54, .045, 0, 'lowpass']);
    case 'combat.bell': return story(4, [370, 128, .085], [746, 94, .040, 3]);
    case 'map.door': {
      const hz = act === 3 ? [370, 330] : act === 2 ? [392, 294] : [196, 130];
      return story(2, [[380, 135], 110, .070, 0, 'lowpass'], [hz, act === 3 ? 110 : 72, .042, 14]);
    }
    case 'shop.pay': return story(2, [1180, 55, .050], [1580, 62, .040, 38]);
    case 'reward.take': return story(2, [[523, 659], 86, .055], [784, 91, .045, 52]);
    case 'rest.fire': {
      const fire = { filter: 'bandpass', hz: 760, q: .8, length: short ? 75 : 145,
        peak: .055, offset: 0, ...softEdges, priority: 2 };
      return short ? [fire] : [fire,
        { filter: 'highpass', hz: 1650, length: 36, peak: .025, offset: 42, ...softEdges, priority: 1 }];
    }
    case 'legacy.rivet': {
      const rivet = { wave: 'triangle', hz: [1320, 990], length: short ? 55 : 88,
        peak: .075, offset: 0, ...softEdges, priority: 3 };
      return short ? [rivet] : [rivet,
        { hz: 1980, length: 48, peak: .025, offset: 0, ...softEdges, priority: 2 }];
    }
    default: return pantheonRecipe(id, overkill, short);
  }
}

function pantheonRecipe(id, overkill, short) {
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
function reserve(bus, start, end, priority) {
  const { voices } = bus;
  // Table playback counts even disjoint future tails. Legacy sequences alone
  // reserve by interval so long pre-scheduled Pantheon scores stay intact.
  if (voices.size < 8) return true;
  if (bus.tableMix) {
    const ranked = [...voices].sort((a, b) => b.priority - a.priority || a.start - b.start);
    // A legacy score may already have reserved more than eight future nodes.
    for (const excess of ranked.slice(8)) excess.cancel(true);
    if (ranked[7].priority > priority) return false;
    ranked[7].cancel(true);
    return true;
  }
  const overlap = [...voices].filter(v => v.start < end && start < v.end);
  const victims = new Set();
  for (const at of [start, ...overlap.map(v => v.start)]) {
    if (at < start) continue;
    const active = overlap.filter(v => !victims.has(v) && v.start <= at && at < v.end);
    if (active.length < 8) continue;
    const victim = active.reduce((a, b) => {
      if (a.priority !== b.priority) return a.priority < b.priority ? a : b;
      return foreground.has(a.cue.id) && !foreground.has(b.cue.id) ? b : a;
    });
    if (victim.priority > priority) return false;
    victims.add(victim);
  }
  for (const victim of victims) victim.cancel(true);
  return true;
}

function schedule(bus, cue, part, pan) {
  const { ctx, master, voices } = bus;
  const { filter, hz, peak, length, offset } = part;
  const priority = cue.ambient ? -1 : part.priority;
  const start = cue.batch.base + (cue.delayMs + offset) / 1000;
  const end = cue.batch.base + (cue.delayMs + offset + length) / 1000;
  if (cue.table) bus.tableMix = true;
  if (!reserve(bus, start, end, priority)) return;
  const source = filter ? ctx.createBufferSource() : ctx.createOscillator();
  const nodes = [source];
  const voice = { cue, start, end, priority, cancel };
  let gain, fading = false;
  function finish() {
    source.onended = null;
    for (const node of nodes) node.disconnect();
    voices.delete(voice);
    if (!voices.size) bus.tableMix = false;
    cue.parts.delete(voice);
    cue.batch.voices.delete(voice);
    if (!cue.batch.voices.size) cue.batch.signal?.removeEventListener('abort', cue.batch.abort);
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
    const attack = part.attack ?? Math.min(5, length / 4);
    const release = (part.release ?? 0) / 1000;
    // A delayed source can start one sample before its gain automation in Chrome.
    if (release) gain.value = 0;
    gain.setValueAtTime(release ? 0 : floor, start);
    gain.linearRampToValueAtTime(peak, start + attack / 1000);
    gain.exponentialRampToValueAtTime(floor, end - release);
    if (release) gain.linearRampToValueAtTime(0, end);
    if (filter) {
      source.buffer = bus.noise ??= makeNoise(ctx);
      const eq = ctx.createBiquadFilter();
      nodes.push(eq);
      eq.type = filter;
      eq.Q.value = part.q ?? .8;
      sweep(eq.frequency, hz, start, end);
    } else {
      source.type = part.wave ?? 'sine';
      sweep(source.frequency, hz, start, end);
    }
    if (ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      nodes.push(panner);
      panner.pan.value = pan;
    }
    nodes.forEach((node, i) => node.connect(nodes[i + 1] ?? master));
    source.onended = finish;
    source.start(start);
    voices.add(voice);
    cue.parts.add(voice);
    if (!cue.batch.voices.size) cue.batch.signal?.addEventListener('abort', cue.batch.abort, { once: true });
    cue.batch.voices.add(voice);
    source.stop(end);
  } catch (error) {
    finish();
    throw error;
  }
}

function quietly(action, failed = () => {}) {
  try { action()?.catch?.(failed); } catch { failed(); }
}

function closeContext(doc, ctx) {
  closing.add(doc);
  const done = () => closing.delete(doc);
  try {
    const pending = ctx.close();
    if (pending) pending.then(done, done);
    else done();
  } catch { done(); }
}

function makePage(doc, events, storage) {
  const owners = new Set();
  let graph, generation = 0, unlocked = false, localChoice = false;
  let enabled = true, pageOnly = !storage;
  let frozen = false, away = false;
  const hidden = () => frozen || away || doc.hidden || doc.visibilityState === 'hidden';

  function clear() {
    for (const owner of owners) owner.clear(true);
  }
  function hide() {
    generation++;
    unlocked = false;
    clear();
    if (graph) quietly(() => graph.ctx.suspend());
  }
  function update(on, local) {
    if (enabled === on && pageOnly === local) return;
    enabled = on;
    pageOnly = local;
    if (!on) clear();
    for (const owner of owners) owner.onChange?.();
  }
  function refresh(legacyOnly = false, preserveChoice = false) {
    if (!storage) return;
    let value;
    try {
      value = storage.getItem(GAME_SOUND_KEY);
      if (legacyOnly && value !== null) return;
      if (value === null) value = storage.getItem(legacyKey);
    } catch { return update(enabled, true); }
    if (preserveChoice && localChoice) return;
    localChoice = false;
    update(value !== '0', false);
  }
  function setEnabled(on) {
    if (enabled === on) return;
    try {
      storage.setItem(GAME_SOUND_KEY, on ? '1' : '0');
      localChoice = false;
    } catch { localChoice = true; }
    update(on, localChoice);
  }
  function sync(event) {
    if (event.storageArea && event.storageArea !== storage) return;
    if (event.key === null || event.key === GAME_SOUND_KEY) refresh();
    else if (event.key === legacyKey) refresh(true);
  }

  function unlock(event, open) {
    if (!enabled || hidden() || event?.isTrusted !== true || closing.has(doc)) return;
    if (unlocked && graph.ctx.state === 'running') return;
    const token = ++generation;
    quietly(() => {
      if (!graph) {
        const ctx = open();
        if (!ctx) return;
        try { graph = makeGraph(ctx); }
        catch { closeContext(doc, ctx); return; }
      }
      const { ctx } = graph;
      const pending = ctx.resume();
      unlocked = ctx.state === 'running';
      return pending?.then(() => {
        if (token === generation) unlocked = ctx.state === 'running';
      });
    }, () => { if (token === generation) unlocked = false; });
  }

  refresh();
  const listeners = [
    [events, 'storage', sync],
    [events, 'pageshow', event => { away = false; if (event?.persisted !== false) refresh(false, true); }],
    [events, 'pagehide', () => { away = true; hide(); }], [events, 'blur', clear],
    [doc, 'freeze', () => { frozen = true; hide(); }],
    [doc, 'resume', () => { frozen = false; }],
    [doc, 'visibilitychange', () => { if (hidden()) hide(); }],
  ];
  for (const [target, name, listener] of listeners) target.addEventListener?.(name, listener);
  function remove(owner) {
    owners.delete(owner);
    if (owners.size) return;
    generation++;
    pages.delete(doc);
    for (const [target, name, listener] of listeners) target.removeEventListener?.(name, listener);
    if (graph) {
      graph.master.disconnect();
      graph.compressor.disconnect();
      closeContext(doc, graph.ctx);
      graph = null;
    }
  }
  return {
    owners, remove, unlock, setEnabled, batches: new WeakMap(), confirmed: new WeakSet(),
    get enabled() { return enabled; },
    get pageOnly() { return pageOnly; },
    get graph() { return graph; },
    get audible() { return enabled && unlocked && !hidden() && graph.ctx.state === 'running'; },
  };
}

function makeBatch(ctx, now, signal) {
  const voices = new Set();
  function abort() {
    const immediate = [...voices].some(v => v.cue.table);
    for (const voice of voices) quietly(() => voice.cancel(immediate));
  }
  return { base: ctx.currentTime, time: now(), voices, signal, abort };
}

export function mountGameAudio({
  storage, events = globalThis, onChange, signal: lifetime, createContext: open = createContext, now = Date.now,
} = {}) {
  const doc = events.document ?? events;
  let page = pages.get(doc);
  if (!page) {
    page = makePage(doc, events, storage);
    pages.set(doc, page);
  }
  let disposed = false, ambientSuspended = false;
  let ambientBatches = new WeakMap();
  const owner = { onChange, clear };
  page.owners.add(owner);

  function clear(immediate, ambientOnly = false, tag) {
    if (tag === undefined) ambientBatches = new WeakMap();
    for (const voice of page.graph?.voices ?? []) {
      const { cue } = voice;
      if (cue.owner !== owner || (ambientOnly && !cue.ambient) || (tag !== undefined && tag !== cue.tag)) continue;
      quietly(() => voice.cancel(immediate || cue.table));
    }
  }
  function setAmbientSuspended(value) {
    if (disposed || ambientSuspended === Boolean(value)) return;
    ambientSuspended = Boolean(value);
    if (ambientSuspended) clear(true, true);
  }
  function play(id, {
    ambient = false, delayMs = 0, pan = 0, signal, reduced = false, overkill = false, short = false, act = 1, owner: tag,
  } = {}) {
    if (disposed || !page.audible || signal?.aborted || (ambient && ambientSuspended)) return;
    if (id === 'bell-overkill') { id = 'bell'; overkill = true; }
    let parts = recipe(id, overkill, short, act);
    if (!parts.length) return;
    const table = parts[0].table || tag !== undefined;
    const bus = page.graph;
    const batches = ambient ? ambientBatches : page.batches;
    const batch = batches.get(signal) ?? makeBatch(bus.ctx, now, signal);
    // Pantheon already sends its single paper tap as a plain deal.
    if (reduced) {
      if (id === 'pulse' || page.confirmed.has(signal)) return;
      id = 'confirm';
      parts = recipe(id);
    }
    const start = batch.base + delayMs / 1000;
    const end = batch.base + (delayMs + Math.max(...parts.map(p => p.offset + p.length))) / 1000;
    const time = batch.time + delayMs;
    if (!ambient && id === 'pulse' && time - bus.lastPulse < 2400) return;
    for (const { cue } of bus.voices) {
      if (ambient || cue.ambient || cue.start >= end || start >= cue.end) continue;
      if (id === 'pulse' && foreground.has(cue.id)) return;
      if (cue.id === 'pulse' && foreground.has(id)) cue.abort();
    }
    const cue = { id, owner, tag, table, ambient, start, end, batch, delayMs, parts: new Set() };
    cue.abort = () => {
      for (const voice of cue.parts) quietly(() => voice.cancel());
    };
    quietly(() => {
      for (const part of parts) schedule(bus, cue, part, Math.max(-1, Math.min(1, pan)));
      if (!cue.parts.size) return;
      if (signal) batches.set(signal, batch);
      if (reduced && signal) page.confirmed.add(signal);
      if (!ambient && id === 'pulse') bus.lastPulse = time;
    }, cue.abort);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    lifetime?.removeEventListener('abort', dispose);
    clear(true);
    page.remove(owner);
  }
  if (lifetime?.aborted) dispose();
  else lifetime?.addEventListener('abort', dispose);
  return {
    setAmbientSuspended,
    get ambientSources() {
      let count = 0;
      for (const { cue } of page.graph?.voices ?? []) if (cue.owner === owner && cue.ambient) count++;
      return count;
    },
    get enabled() { return page.enabled; },
    get pageOnly() { return page.pageOnly; },
    unlock(event) { if (!disposed) page.unlock(event, open); },
    setEnabled(on) { if (!disposed) page.setEnabled(Boolean(on)); },
    play, stop(tag) { if (!disposed) clear(false, false, tag); }, dispose,
  };
}
