import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { events } from '../fixtures/pantheon-feel.js';
import { TAVERN_KEY, tavernCodec } from '../../src/ui/tavern-storage.js';
import { planPantheon } from '../../src/ui/pantheon-fx.js';

const lock = '[data-control=pantheon-lock]';
const sound = '[data-control=pantheon-sound]';
const warrior = '[data-arc-action=job-warrior]';
const names = ['stage-breathe-hero', 'stage-breathe-enemy', 'stage-breathe-shadow', 'node-pulse', 'glint',
  'pantheon-breathe', 'pantheon-reel', 'pantheon-sway', 'pantheon-pulse', 'pantheon-heart', 'pantheon-gold'];

function install(fast, names, key, bytes) {
  if (location.pathname.endsWith('tavern.html')) localStorage.setItem(key, bytes);
  const log = window.trace = { raf: 0, inputs: [], starts: [], ends: [], voices: [], masters: [],
    compressors: 0, maxContexts: 0, hidden: [], fx: [] };
  const contexts = [];
  const live = () => contexts.filter(c => c.state !== 'closed').length;
  window.AudioContext = class extends AudioContext {
    constructor(...args) {
      super(...args);
      contexts.push(this);
      log.maxContexts = Math.max(log.maxContexts, live());
    }
  };
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function(node, ...args) {
    if (this instanceof GainNode && node instanceof DynamicsCompressorNode) log.masters.push(this.gain.value);
    if (this instanceof DynamicsCompressorNode && node === this.context.destination) log.compressors++;
    return connect.call(this, node, ...args);
  };
  const voices = new Map();
  for (const proto of [OscillatorNode.prototype, AudioBufferSourceNode.prototype]) for (const method of ['start', 'stop']) {
    const native = proto[method];
    proto[method] = function(when, ...args) {
      const result = native.call(this, when, ...args);
      if (method === 'start') {
        const voice = { start: when, end: Infinity, scheduled: this.context.currentTime };
        voices.set(this, voice);
        log.voices.push(voice);
      } else voices.get(this).end = when ?? this.context.currentTime;
      return result;
    };
  }
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = fn => raf(t => { log.raf++; fn(t); });
  window.twoFrames = () => new Promise(resolve => raf(() => raf(resolve)));
  for (const type of ['pointerdown', 'keydown', 'mousemove', 'scroll']) {
    addEventListener(type, e => log.inputs.push({ type, trusted: e.isTrusted, at: Date.now() }), true);
  }
  addEventListener('animationstart', e => log.starts.push(e.animationName), true);
  addEventListener('animationend', e => log.ends.push(e.animationName), true);
  const animate = Element.prototype.animate;
  Element.prototype.animate = function(...args) {
    const anim = animate.apply(this, args);
    if (this.hasAttribute('data-pantheon-fx')) {
      const row = { duration: anim.effect.getTiming().duration, start: performance.now() };
      log.fx.push(row);
      anim.addEventListener('finish', () => { row.elapsed = performance.now() - row.start; });
    }
    return anim;
  };
  // Only fast Story documents advance the 30s lifecycle alarm. CSS, frame
  // callbacks, M0, audio and the entire full-mode run keep native time.
  if (fast && !location.pathname.endsWith('tavern.html')) {
    const timers = new Map(), schedule = setTimeout, cancel = clearTimeout;
    let now = Date.now(), id = -1;
    Date.now = () => now;
    window.setTimeout = (fn, ms, ...args) => {
      if (ms !== 30000) return schedule(fn, ms, ...args);
      timers.set(--id, { fn, due: now + ms });
      return id;
    };
    window.clearTimeout = token => { if (!timers.delete(token)) cancel(token); };
    window.advance = ms => {
      now += ms;
      for (const [token, { fn, due }] of timers) if (due <= now) { timers.delete(token); fn(); }
    };
  }
  window.sample = label => {
    const root = document.querySelector('[data-life-state]');
    const animations = document.getAnimations().map(a => ({ name: a.animationName ?? 'WAAPI',
      currentTime: a.currentTime, state: a.playState, pseudo: a.effect?.pseudoElement }));
    const decor = animations.filter(a => names.includes(a.name));
    const rects = [...root.querySelectorAll('button')].filter(b => b.checkVisibility()).map(b =>
      [b.dataset.control ?? b.dataset.cardId ?? b.innerText, b.getBoundingClientRect().toJSON()]);
    let active = 0, pending = 0;
    for (const [source, v] of voices) {
      const now = source.context.currentTime;
      if (v.end > now && v.end > v.start) now >= v.start ? active++ : pending++;
    }
    return { label, time: Date.now(), state: root.dataset.lifeState, visual: root.dataset.lifeVisual,
      animations, decor, runningCount: decor.filter(a => a.state === 'running').length,
      raf: log.raf, contexts: live(), active, pending, scheduled: voices.size, rects, inputs: log.inputs.slice() };
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) setTimeout(() => log.hidden.push(sample('visibilitychange')), 0);
  });
}

// Exercise mutually exclusive selectors alongside the real battle. These
// offscreen probes use only the host's own styles and lifecycle attributes.
function styles() {
  const box = document.createElement('div');
  box.id = 'style-probes';
  box.style.cssText = 'position:fixed;left:-600px;top:0;width:400px;height:400px;overflow:hidden;pointer-events:none';
  box.innerHTML = `<div class="map-node" data-node-state="reachable"></div><svg><path class="arrow-tip"/></svg>
    <div data-pantheon data-cinema data-keeper-pose="calm" data-drunk-tier="3">
      <div class="pantheon-keeper-art"></div><div class="pantheon-bg"></div><div data-meter="player"></div>
      <div class="tarot"><div data-playable="high"></div></div>
    </div><div data-pantheon data-cinema data-keeper-pose="reeling"><div class="pantheon-keeper-art"></div></div>
    <div class="card"><div class="card-face"></div></div>`;
  document.querySelector('[data-life-state]').append(box);
}

async function story(h, p, base, fast, record) {
  await p.command('Page.navigate', { url: base });
  await p.until(s => document.querySelector(s)?.checkVisibility(), warrior);
  await p.tap(warrior);
  await p.until(() => document.querySelector('.hand [data-card-id]')?.checkVisibility());
  await p.settled();
  await p.evaluate(styles);
  const frames = () => p.evaluate(() => twoFrames());
  const check = async (label, state) => {
    const row = await record(label);
    assert.equal(row.state, state, label);
    assert.deepEqual([...new Set(row.decor.map(a => a.name))].sort(), [...names].sort(), label);
    assert.ok(row.decor.some(a => a.pseudo === '::before') && row.decor.some(a => a.pseudo === '::after'));
    assert.equal(row.runningCount, state === 'active' ? row.decor.length : 0);
    return row;
  };
  await frames();
  await check('before cover', 'active');
  await p.tap('[data-control=combat-info]');
  await p.until(() => document.querySelector('.worlds-sheet[open]'));
  await frames();
  await check('sheet +2 frames', 'covered');
  await p.evaluate(() => document.querySelector('.inspector').showModal());
  await frames();
  await check('nested inspector', 'covered');
  await p.evaluate(() => document.querySelector('.inspector').close());
  await frames();
  const covered = await check('inner closed', 'covered');
  await p.evaluate(() => document.querySelector('#style-probes .card').setAttribute('data-rejected', ''));
  await p.until(() => trace.ends.includes('reject-card'));
  const still = await check('feedback ended', 'covered');
  assert.deepEqual(still.decor, covered.decor);
  await p.key('Escape');
  await frames();
  const resumed = await check('uncovered', 'active');
  assert.equal(resumed.scheduled, still.scheduled);
  const peer = await p.newPage();
  await h.withHidden(p, peer, async () => {
    await p.until(() => trace.hidden.length);
    const event = await p.evaluate(() => trace.hidden[0]);
    assert.deepEqual([event.state, event.runningCount, event.active, event.pending], ['hidden', 0, 0, 0]);
    const hidden = await check('hidden', 'hidden');
    assert.ok(hidden.raf - event.raf <= 2);
  });
  await peer.closePage();
  await frames();
  assert.equal((await check('visible', 'active')).scheduled, resumed.scheduled);
  await p.evaluate(() => document.querySelector('.hand [data-card-id]').focus());
  await p.key('Shift', 16);
  const zero = await check('0', 'active');
  const origin = zero.inputs.findLast(x => x.type === 'keydown').at;
  const at = async ms => {
    const remaining = origin + ms - await p.evaluate(() => Date.now());
    if (fast) await p.evaluate(ms => advance(ms), remaining);
    else await wait(Math.max(0, remaining));
  };
  await at(29000);
  await p.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 12, y: 12 });
  await p.evaluate(() => {
    document.querySelector('#style-probes').append(document.createTextNode('redraw'));
    document.querySelector('#game').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true }));
  });
  await at(29900);
  const near = await check('29.9s', 'active');
  assert.ok(near.inputs.some(e => e.type === 'mousemove' && e.trusted && e.at >= origin + 28900));
  await at(30000);
  await p.until(() => document.querySelector('[data-life-state=idle]'));
  const idle = await check('30s', 'idle');
  assert.ok(idle.time - origin >= 30000 && idle.time - origin < 30500);
  await at(31000);
  const one = await check('31s', 'idle');
  await at(60000);
  const end = await check('60s', 'idle');
  assert.deepEqual(end.decor, one.decor);
  assert.deepEqual(end.rects, one.rects);
  assert.equal(end.raf, one.raf);
  assert.equal(end.scheduled, one.scheduled);
  if (fast) {
    await p.key('Shift', 16);
    await frames();
    await check('keyboard wake', 'active');
    await p.evaluate(() => advance(30000));
    await check('idle after keyboard wake', 'idle');
  }
  await p.tap('.hand [data-card-id]');
  await frames();
  const down = await check('pointerdown', 'active');
  assert.ok(down.inputs.some(e => e.type === 'pointerdown' && e.trusted && e.at >= end.time));
  await p.key('Escape');
  await frames();
  const key = await check('keydown', 'active');
  assert.equal(key.scheduled, end.scheduled, 'cancelled selection sounded');
  await p.command('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-reduced-motion', value: 'reduce' },
  ] });
  await frames();
  const reduced = await record('Story reduced');
  assert.equal(reduced.visual, 'reduced');
  assert.deepEqual(reduced.decor, []);
}

export async function run(h, opts) {
  const site = await h.releaseOrigin({ root: opts.root });
  const base = new URL(opts.prefix, site.url).href;
  const samples = [], audioRequests = [];
  let p;
  try {
    p = await h.openChromium(h.binary, { url: base });
    p.on('Network.requestWillBeSent', ({ request, type }) => {
      if (type === 'Media' || /\.(wav|ogg|m4a|mp3|aac|flac)(?:\?|$)/i.test(request.url)) audioRequests.push(request.url);
    });
    const args = [opts.fast, names, TAVERN_KEY, tavernCodec.encode(events.lock.state)];
    await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${install})(...${JSON.stringify(args)})` });
    const record = async label => {
      const row = await p.evaluate(label => sample(label), label);
      samples.push(row);
      assert.ok(row.contexts <= 1 && row.active <= 8 && row.rects.length);
      assert.equal(await p.evaluate(() => __SG_RELEASE__.buildId), h.buildId);
      return row;
    };
    await story(h, p, base, opts.fast, record);
    await cinema(h, p, base, record);
    assert.deepEqual(audioRequests, []);
    return { clock: opts.fast ? 'controlled idle deadline' : 'wall clock', samples, audioRequests };
  } finally {
    await p?.close();
    await site.close();
  }
}

async function cinema(h, p, base, record) {
  const e = events.lock;
  const plan = planPantheon(e, e.after, 'standard');
  const open = async (reduce = false) => {
    await p.command('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' },
    ] });
    await p.evaluate(() => { window.leaving = true; });
    if (await p.evaluate(() => location.pathname.endsWith('tavern.html'))) await p.command('Page.reload');
    else await p.command('Page.navigate', { url: base + 'tavern.html#table' });
    await p.until(s => !window.leaving && document.querySelector(s)?.checkVisibility() &&
      !document.querySelector('[data-checking],[data-pending]'), lock);
    await p.evaluate(() => twoFrames());
  };
  const raw = () => p.evaluate(key => localStorage.getItem(key), TAVERN_KEY);
  const done = async () => {
    await p.until((key, rev) => JSON.parse(JSON.parse(localStorage.getItem(key)).snapshot).revision === rev &&
      !document.querySelector('[data-pantheon-fx],[data-pending]'), TAVERN_KEY, e.next.revision);
    assert.deepEqual(tavernCodec.decode(await raw()).run.state, e.next);
  };
  await open();
  const bytes = await raw();
  await p.command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [await p.evaluate(s => {
    const { x, y, width, height } = document.querySelector(s).getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  }, lock)] });
  await p.command('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await p.evaluate(() => twoFrames());
  assert.equal((await record('cancel')).scheduled, 0);
  assert.equal(await raw(), bytes);
  await p.tap(lock);
  await p.until(() => document.querySelector('[data-pantheon-fx]'));
  await record('M0 natural');
  await done();
  const trace = await p.evaluate(() => window.trace);
  assert.equal(trace.maxContexts, 1);
  assert.equal(trace.compressors, 1);
  assert.ok(trace.masters.length === 1 && Math.abs(trace.masters[0] - .42) < 1e-6);
  const clock = trace.fx.find(row => row.duration === plan.duration);
  assert.ok(clock && Math.abs(clock.elapsed - plan.duration) < 200, JSON.stringify(trace.fx));
  // Lock is one three-part slam followed by two-part slides. Compare each
  // source's scheduled AudioContext time with the common plan origin.
  const onsets = plan.audio.flatMap(cue => Array(cue.id === 'slam' ? 3 : 2).fill(cue.at));
  assert.equal(trace.voices.length, onsets.length);
  const origin = trace.voices[0].scheduled * 1000;
  const jitter = trace.voices.map((v, i) => Math.abs(v.start * 1000 - origin - onsets[i]));
  assert.ok(Math.max(...jitter) < 8);
  for (const { start } of trace.voices) {
    assert.ok(trace.voices.filter(v => v.start <= start && start < v.end).length <= 8);
  }
  const settled = await record('M0 ended');
  Object.assign(settled, { clock, jitter, masters: trace.masters, compressors: trace.compressors, voices: trace.voices });
  assert.deepEqual([settled.active, settled.pending], [0, 0]);

  for (const fault of ['stale', 'quota']) {
    await open();
    const expected = fault === 'stale' ? tavernCodec.encode(e.next) : await raw();
    await p.evaluate((key, fault, expected) => {
      if (fault === 'stale') return localStorage.setItem(key, expected);
      const put = Storage.prototype.setItem;
      Storage.prototype.setItem = function(k, value) {
        if (k === key) throw new DOMException('quota', 'QuotaExceededError');
        return put.call(this, k, value);
      };
    }, TAVERN_KEY, fault, expected);
    await p.tap(lock);
    await p.until(() => document.querySelector('[data-control=tavern-reload]')?.checkVisibility());
    assert.equal((await record(fault)).scheduled, 0);
    assert.equal(await raw(), expected);
  }
  await open(true);
  const reduced = await record('reduced first paint');
  assert.equal(reduced.visual, 'reduced');
  assert.equal(reduced.decor.length, 0);
  assert.deepEqual(await p.evaluate(names => trace.starts.filter(n => names.includes(n)), names), []);
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.pantheon-keeper-art')).animationName), 'none');
  await p.tap(lock);
  await done();
  const cue = await record('reduced commit');
  assert.ok(cue.scheduled <= 1 && cue.runningCount === 0);
  const peer = await p.newPage();
  await peer.command('Page.navigate', { url: base + 'version.json' });
  await peer.until(() => document.readyState === 'complete' && location.protocol === 'http:');
  await p.command('Page.bringToFront');
  await open();
  await p.tap(lock);
  await p.until(() => trace.voices.length > 0);
  const scheduled = await record('before hide');
  assert.ok(scheduled.pending > 0);
  await h.withHidden(p, peer, async () => {
    await p.until(() => trace.hidden.length);
    const hidden = await record('M0 hidden');
    assert.deepEqual([hidden.active, hidden.pending], [0, 0]);
  });
  await p.evaluate(() => twoFrames());
  assert.equal((await record('M0 visible')).scheduled, scheduled.scheduled);
  await open();
  await p.tap(lock);
  await p.until(() => trace.voices.length > 0);
  await peer.evaluate(() => localStorage.setItem('sgstory.sound.v1', '0'));
  await p.until(s => document.querySelector(s)?.ariaPressed === 'false', sound);
  await peer.closePage();
  const muted = await record('mute during M0');
  assert.equal(await p.evaluate(() => localStorage.getItem('sgstory.sound.v1')), '0');
  assert.deepEqual([muted.active, muted.pending], [0, 0]);
  await done();
  await open();
  await p.tap(lock);
  await done();
  assert.equal((await record('muted commit')).scheduled, 0);
}
