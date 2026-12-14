// Run from the repository root with Chrome 144 and an empty external --out.
// Shards are zero-based, as in arc-story. Each worker owns its output directory.
import { withHidden } from '../fixtures/e5-driver.mjs';
import { m0Source } from './e5-parity.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { arcEnemy } from '../../src/ui/arc-art.js';
import { arcPublic } from '../../src/engine/arc-run.js';
import { action, control, empty, end, key, keyV2, locales, ready, readStory as read, rootOf, selected,
  storySnapshot, unpack, visible } from '../fixtures/arc-journeys.mjs';
import { advance, combat, finish, fixture, play, replay, ruleWitnesses } from '../fixtures/arc-combat-feel.mjs';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { holdAdmission } from './r3-races.mjs';
import { openChromium } from './chromium.mjs';

const groups = ['flow', 'touch', 'motion', 'audio', 'acts'];
const { values: args } = parseArgs({ options: {
  out: { type: 'string' }, case: { type: 'string' }, shard: { type: 'string', default: '0/1' },
} });
assert.ok(args.out && (!args.case || [...groups, 'audit'].includes(args.case)),
  'usage: --out <external empty directory> [--case=flow|touch|motion|audio|acts|audit] [--shard=i/n]');
selected(args, 0);
const repo = await realpath('.');
assert.ok(relative(repo, resolve(args.out)).startsWith('../'), 'output must be external');
await mkdir(args.out, { recursive: true });
const out = await realpath(args.out);
assert.ok(relative(repo, out).startsWith('../'));
assert.deepEqual(await readdir(out), [], 'output must be empty');
const run = (command, ...argv) => execFileSync(command, argv, { encoding: 'utf8' }).trim();
const pin = () => [run('git', 'rev-parse', 'HEAD'), run('git', 'rev-parse', 'HEAD^{tree}'), run('git', 'status', '--short')];
const identity = pin();
const [head, tree, dirty] = identity;
if (args.case === 'audit') assert.equal(dirty, '', 'formal captures require a clean tree');
const font = run('fc-match', '-f', '%{family} %{file}', 'sans-serif:lang=zh-cn');
const index = { head, tree, dirty, font, args, samples: [], images: [] };
const save = (path, data) => writeFile(join(out, path), JSON.stringify(data, null, 2) + '\n');
const card = id => '.hand [data-card-id="' + id + '"]';
const target = id => '.actor[data-target-id="' + id + '"]';
const cut = card('card-11'), smoke = card('card-12'), defend = card('card-9');
const near = control('confirm-target'), info = control('combat-info'), sound = control('combat-sound');
const gameSound = 'sgstory.sound.v1', legacy = 'sgstory.pantheon.sound.v1';
const armed = end + '[data-end-armed]', opener = action('job-warrior');
const hint = /点头像确认|Tap portrait or drag/i;
const body = (p, selector = 'body') => p.evaluate(s => document.querySelector(s).innerText.replace(/\s+/g, ' '), selector);
const twoFrames = p => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

// Install once before the application opens its slot. Subsequent observations
// wrap native calls and keep their receivers, arguments and return values.
function observe(k, k2, snapshot, prefs, mode, soundKey) {
  if (snapshot) {
    localStorage.clear();
    for (const [id, value] of Object.entries(snapshot)) if (value !== null) localStorage.setItem(id, value);
    for (const [id, value] of Object.entries(prefs)) localStorage.setItem(id, value);
  }
  const t = window.trace = { io: [], voices: [], contexts: [], compressors: [], frames: [], pointers: [], runs: [] };
  for (const method of ['getItem', 'setItem', 'removeItem', 'clear']) {
    const original = Storage.prototype[method];
    Storage.prototype[method] = function (id, ...rest) {
      const storyWrite = this === localStorage && method === 'setItem' && (id === k || id === k2);
      if (this === localStorage) {
        t.io.push([method, id, performance.now(), storyWrite && t.quota ? 'denied' : null]);
        if (id === soundKey && mode === 'denied') throw new DOMException('Denied', 'SecurityError');
        if (storyWrite && t.quota) throw new DOMException('Full', 'QuotaExceededError');
      }
      const result = original.call(this, id, ...rest);
      if (storyWrite) {
        t.writeAt = document.timeline.currentTime;
        t.writeNow = performance.now();
      }
      return result;
    };
  }
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'lostpointercapture', 'click']) {
    addEventListener(type, e => {
      t.pointers.push([type, e.pointerId, e.isTrusted, e.detail]);
      if (type === 'pointerdown') t.pointer = e;
    }, true);
  }
  if (mode === 'missing') {
    window.AudioContext = window.webkitAudioContext = undefined;
    return;
  }
  const Context = AudioContext;
  window.AudioContext = window.webkitAudioContext = class extends Context {
    constructor(...args) {
      super(...args);
      t.contexts.push(this);
      if (mode === 'reject') {
        void this.suspend();
        this.resume = () => Promise.reject(new Error('unlock rejected'));
      }
    }
    createDynamicsCompressor() {
      const node = super.createDynamicsCompressor();
      t.compressors.push(node);
      return node;
    }
  };
  const frequencies = new WeakMap(), outputs = new WeakMap();
  const set = AudioParam.prototype.setValueAtTime;
  AudioParam.prototype.setValueAtTime = function (...params) {
    if (!frequencies.has(this)) frequencies.set(this, params[0]);
    return set.apply(this, params);
  };
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (...params) {
    outputs.set(this, params[0]);
    if (params[0] instanceof DynamicsCompressorNode) t.master = this;
    return connect.apply(this, params);
  };
  const clock = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'currentTime').get;
  Object.defineProperty(Context.prototype, 'currentTime', { configurable: true, get() {
    const now = clock.call(this);
    if (t.writeAt != null && t.audioBase == null) t.audioBase = now;
    if (t.cue) t.cue.base ??= now;
    return now;
  } });
  const sources = new WeakMap();
  // BufferSource overloads start(when, offset, duration) in Chrome.
  for (const [type, method] of [[AudioScheduledSourceNode,'start'], [AudioBufferSourceNode,'start'],
    [AudioScheduledSourceNode,'stop']]) {
    const original = type.prototype[method];
    type.prototype[method] = function (...params) {
      const now = this.context.currentTime, when = params[0] ?? now;
      const result = original.apply(this, params);
      if (method === 'start') {
        let node = this;
        // The M0 chain places the gain envelope before the noise filter.
        for (let i = 0; i < 4 && node && !node.frequency; ++i) node = outputs.get(node);
        const voice = { start: when, now, perf: performance.now(), type: this.constructor.name,
          hz: frequencies.get(node?.frequency), ...t.cue };
        sources.set(this, voice);
        t.voices.push(voice);
      } else if (sources.has(this)) sources.get(this).stop = when;
      return result;
    };
  }
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...params) {
    if (t.throwAnimation) throw new Error('Animation unavailable');
    const a = animate.apply(this, params);
    t.runs.push({ at: document.timeline.currentTime, duration: a.effect.getTiming().duration,
      target: this.className?.baseVal ?? this.className });
    return a;
  };
}

async function load(p, name, job, options = {}) {
  const bytes = options.peer ? null : name ? await fixture(name, job) : empty;
  const { locale, width, height, mode, prefix } = p.sample;
  const prefs = { 'sgstory.locale.v1': locale, 'sgstory.combat.pace.v1': options.pace ?? 'standard',
    ...(mode === 'mute' && { [gameSound]: '0' }), ...options.prefs };
  const path = options.path ?? 'worlds.html#start';
  await p.command('Page.navigate', { url: 'about:blank' });
  await p.until(() => location.href === 'about:blank');
  const { identifier } = await p.command('Page.addScriptToEvaluateOnNewDocument', {
    source: '(' + observe + ')(...' + JSON.stringify([key, keyV2, bytes && storySnapshot(bytes), prefs, options.fault, gameSound]) + ')',
  });
  const url = new URL(prefix + path, p.url).href;
  await p.command('Page.navigate', { url });
  await p.until(path => location.pathname === path && document.readyState === 'complete', new URL(url).pathname);
  await p.command('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  await ready(p, options.selector ?? (name === 'reward' ? '[data-arc]' : name ? end : opener));
  // Chrome 144 leaves an explicit 15px root untouched by OS scale.
  // Emulate the user's root font preference in an inspector sheet only
  // for the separate scale matrix. Never inject CSS in formal captures.
  if (mode === 'scale') {
    await p.command('DOM.enable');
    await p.command('CSS.enable');
    const { frameTree } = await p.command('Page.getFrameTree');
    const sheet = await p.command('CSS.createStyleSheet', { frameId: frameTree.frame.id });
    await p.command('CSS.setStyleSheetText', { ...sheet, text: ':root { font-size: 18.75px !important }' });
    assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).fontSize), '18.75px');
  }
  await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].filter(i => i.checkVisibility()).map(i => i.decode().catch(() => {})));
  });
  await twoFrames(p);
  assert.deepEqual(await p.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, document.documentElement.lang]),
    [width, height, 1, locale]);
  assert.deepEqual(p.errors, []);
  if (mode === 'safe') assert.deepEqual(await p.evaluate(() => {
    const style = getComputedStyle(document.querySelector('#game'));
    return [style.paddingTop,style.paddingBottom];
  }), ['20px','16px']);
  if (bytes && path.startsWith('worlds')) {
    assert.equal((await read(p)).root, bytes.root);
    p.before = bytes;
    p.revision = name ? rootOf(bytes).revision : -1;
    p.writes = p.pageWrites = 0;
    await unchanged(p);
  }
  assert.deepEqual(await p.evaluate(() => [trace.contexts.length, trace.voices.length]), [0, 0], 'cold replay');
}

async function configure(p, sample) {
  p.sample = sample;
  const { width, height, mode } = sample;
  // As in pantheon-feel/customAudit, Chrome supplies one implicit root
  // favicon on Custom (which has no <link rel=icon>). Keep it separate
  // from the application's request list, including on the nested mount.
  watch({ url: p.url, on: (method, check) => p.on(method, event => {
    // Chrome can finish the previous document's icon request during the
    // about:blank reset. Actual pages still go through the portal allowlist.
    if (method === 'Network.requestWillBeSent' && event.documentURL === 'about:blank' &&
        event.request.method === 'GET' && event.request.url === new URL(sample.prefix + 'assets/icon.svg', p.url).href) {
      sample.resetIcons = (sample.resetIcons ?? 0) + 1;
      return;
    }
    if (method === 'Network.requestWillBeSent' && event.request.url === p.url + 'favicon.ico' &&
        event.type === 'Other' && event.request.method === 'GET' && event.initiator.type === 'other' &&
        new URL(event.documentURL).pathname === sample.prefix + 'custom.html') {
      sample.browserFavicon = event.request.url;
    } else check(event);
  }) }, { source: m0Source(p), audit: sample.requests });
  p.on('Network.responseReceived', ({ type, response }) => {
    assert.ok(type !== 'Media' && !response.mimeType.startsWith('audio/'), response.url);
  });
  await p.command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  if (mode === 'safe') await p.command('Emulation.setSafeAreaInsetsOverride', {
    insets: { top: 20, bottom: 16, left: 0, right: 0 } });
  if (mode === 'scale') await p.command('Emulation.setEmulatedOSTextScale', { scale: 1.25 });
  if (mode === 'reduced') await p.command('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
}

const writes = p => p.evaluate((k, k2) => trace.io.filter(([op, id,,denied]) =>
  op !== 'getItem' && !denied && (id === k || id === k2)).length, key, keyV2);
const journalWrites = p => p.evaluate((k, k2) => trace.io.filter(([op, id,,denied]) =>
  op !== 'getItem' && !denied && (id?.startsWith(k + '.arc9.') || id?.startsWith(k + '.arc10.') ||
    id?.startsWith(k2 + '.'))).length, key, keyV2);
async function unchanged(p) {
  assert.equal(await writes(p), p.writes, 'unexpected Story write');
  assert.equal(await journalWrites(p), p.pageWrites, 'unexpected journal page write');
  const bytes = await read(p);
  assert.equal(bytes.root, p.before.root);
  assert.deepEqual(bytes.parts, [...p.before.parts].sort());
}
async function committed(p, intent) {
  await p.until((k, k2, r) => {
    const data = localStorage.getItem(k2) ?? localStorage.getItem(k);
    return data && JSON.parse(JSON.parse(data).snapshot).revision >= r;
  }, key, keyV2, p.revision + 1);
  await p.settled();
  const bytes = await read(p);
  const { revision, init } = rootOf(bytes);
  assert.equal(revision, ++p.revision);
  assert.equal(await writes(p), ++p.writes);
  if (intent) {
    const command = unpack(bytes).at(-1).command;
    assert.deepEqual(command, { ...intent, campaignId: init.campaignId, revision: revision - 1 });
    assert.deepEqual(replay(bytes), advance(replay(p.before), intent));
    p.sample.commands.push(command);
  }
  p.pageWrites = await journalWrites(p);
  p.before = bytes;
  return replay(bytes);
}

// All geometry is sampled in viewport coordinates, before focus or scrolling.
function geometry(selector, full) {
  const root = document.querySelector('dialog[open]') ?? document;
  const shown = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const errors = [], buttons = [], ranges = [], clips = [];
  const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  function check(rect, el, label) {
    let clip = { ...viewport };
    for (let n = el; n; n = n.parentElement) {
      const s = getComputedStyle(n), r = n.getBoundingClientRect();
      if (s.overflowX !== 'visible') {
        clip.left = Math.max(clip.left, r.left);
        clip.right = Math.min(clip.right, r.right);
      }
      if (s.overflowY !== 'visible') {
        clip.top = Math.max(clip.top, r.top);
        clip.bottom = Math.min(clip.bottom, r.bottom);
      }
    }
    if (rect.left < clip.left - .5 || rect.right > clip.right + .5 ||
        rect.top < clip.top - .5 || rect.bottom > clip.bottom + .5) errors.push(['clip', label, rect, clip]);
    return clip;
  }
  let point;
  for (const e of root.querySelectorAll('button,a[href],input,[role=button]')) {
    if (!shown(e)) continue;
    const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    const id = e.dataset.cardId ?? e.dataset.targetId ?? e.dataset.control ?? e.dataset.arcAction ?? e.innerText;
    const left = r.left + 3, right = r.right - 3, top = r.top + 3, bottom = r.bottom - 3;
    const hits = [[x,y],[left,y],[right,y],[x,top],[x,bottom],[left,top],[right,top],[left,bottom],[right,bottom]]
      .map(([x,y]) => ({ x, y, hit: e.contains(document.elementFromPoint(x,y)) }));
    if (selector && e.matches(selector)) point = hits;
    buttons.push({ id, rect: r.toJSON(), hits, clip: full && check(r, e.parentElement, id) });
    if (full && (r.width < 44 || r.height < 44 || hits.some(h => !h.hit))) errors.push(['target', id, r, hits]);
  }
  if (full) {
    for (const e of document.querySelectorAll('html,body,#game,.bands,.battle-tray,.battle-stage,.hand,[data-arc=start]')) {
      clips.push([e.className, e.scrollTop, e.scrollLeft, e.scrollWidth, e.clientWidth, e.scrollHeight, e.clientHeight]);
      if (e.scrollTop || e.scrollLeft || e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight)
        errors.push(['scroll', clips.at(-1)]);
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = walker.nextNode());) {
      const e = n.parentElement, value = n.textContent.trim();
      if (!value || !shown(e) || e.closest('svg,script,style,.sr-only,[hidden],.visually-hidden')) continue;
      const style = getComputedStyle(e);
      if (style.clipPath === 'inset(50%)') continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const size = parseFloat(style.fontSize);
      const numeric = /\d/.test(value) && e.closest('.intent,.vitals,.cost,.energy strong,.piles b,.card-micro,[data-impact-ordinal]');
      if (numeric && (size < 14 || size > 16)) errors.push(['number', value, size]);
      if (size < 12 && e.closest('.card-copy,.tower-faction,.chip,.hand-count,.actor,.piles,.battle-forecast,.energy,.battle-actions,.arc-job'))
        errors.push(['label', value, size]);
      for (const r of range.getClientRects()) if (r.width && r.height)
        ranges.push({ value, size, rect: r.toJSON(), clip: check(r, e, value) });
    }
  }
  return { buttons, clips, ranges, errors, point, values: document.body.innerText };
}
async function measure(p, state) {
  const g = await p.evaluate(geometry, null, true);
  g.state = state;
  p.sample.measurements.push(g);
  assert.deepEqual(g.errors.slice(0, 4), [], state);
  if (state !== 'opener') {
    assert.ok(await visible(p, '[data-story-combat]'));
    assert.equal(await p.evaluate(() => document.querySelectorAll('.battle-forecast').length), 1);
    assert.ok(await visible(p, info) && await visible(p, sound));
    assert.ok(await p.evaluate(() => [...document.querySelectorAll('.hand [data-card-id]')].every(c =>
      c.querySelector('.card-face[data-surface="hand"] .card-name') && c.querySelector('.cost') &&
      c.querySelector('.card-micro') && c.getAttribute('aria-label'))));
  }
  return g;
}
const touch = (p, type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
const mouse = (p, type, pt) => p.command('Input.dispatchMouseEvent', { type, ...pt, button: 'left', clickCount: 1 });
const rects = g => g.buttons.map(({ id, rect: { x, y, width, height } }) => [id, x, y, width, height]);
async function point(p, selector, edge = 0) {
  const g = await p.evaluate(geometry, selector, false);
  const hit = g.point?.[edge];
  assert.ok(hit?.hit, 'occluded or missing ' + selector);
  return { pt: { x: hit.x, y: hit.y }, before: rects(g) };
}
async function press(p, selector, edge = 0, desktop = p.sample.width > 600) {
  const { pt, before } = await point(p, selector, edge);
  if (desktop) await mouse(p, 'mousePressed', pt);
  else await touch(p, 'touchStart', pt);
  for (let i = 0; i < 2; ++i) {
    await p.evaluate(() => new Promise(r => requestAnimationFrame(() => r())));
    assert.deepEqual(rects(await p.evaluate(geometry, null, false)), before, 'pressed ' + selector);
  }
  if (desktop) await mouse(p, 'mouseReleased', pt);
  else await touch(p, 'touchEnd');
}
async function select(p, id, edge = 0) {
  await press(p, card(id), edge);
  assert.ok(await visible(p, card(id) + '[aria-pressed=true]'), 'selection ' + id);
  await unchanged(p);
}
async function confirmGeometry(p, selector) {
  const a = (await point(p, selector)).pt, b = (await point(p, near)).pt;
  const distance = Math.hypot(a.x - b.x, a.y - b.y);
  assert.ok(distance <= 120, 'near confirm ' + distance);
  assert.ok(await p.evaluate(s => {
    const button = document.querySelector(s);
    return button.matches('button') && !button.closest('[data-card-id],[data-target-id]') &&
      button.getAttribute('aria-label') && button.querySelector('img,svg,.standee') &&
      /打出|play/i.test(button.innerText);
  }, near));
  return distance;
}
async function endTurn(p, edge = 0) {
  await press(p, end, edge);
  if (await visible(p, armed)) {
    await unchanged(p);
    await delay(330);
    await press(p, end, edge);
  }
  return committed(p, finish);
}
async function use(p, id, to = 'enemy-1', via = near, edge = 0) {
  await select(p, id, edge);
  await press(p, via, edge);
  return committed(p, play(id, to));
}

async function examples(p) {
  const lines = await p.evaluate(() => [...document.querySelectorAll('.arc-job')].map(e =>
    [e.innerText.replace(/\s+/g, ''), e.querySelector('img')?.naturalWidth]));
  assert.equal(lines.length, 2);
  for (const [text, width] of lines) {
    assert.match(text, /示例|Example/i, 'E2 missing job example on #start: ' + text);
    assert.ok(width > 0);
  }
  assert.match(lines[0][0], /(?:力量\+2|\+2STR).*?(?:双斩|TwinCut).*4×2→6×2/i);
  assert.match(lines[1][0], /(?:烟步|SmokeStep).*7(?:甲|Block).*8→6.*(?:全挡|Blockall)/i);
  return measure(p, 'opener');
}

async function flow(p) {
  for (const job of ['warrior', 'rogue']) {
    await load(p);
    await examples(p);
    await press(p, action('job-' + job), p.sample.edge);
    await ready(p, end);
    const state = await committed(p);
    assert.deepEqual([arcPublic(state).depth, state.revision, rootOf(p.before).init.initialJobId], ['tower:21', 0, job]);
    assert.ok(!await visible(p, 'dialog[open],[role=dialog]'));
    const attack = '.hand [data-card-target=single-enemy][aria-pressed=false]:not([aria-disabled=true])';
    const id = await p.evaluate(s => document.querySelector(s)?.dataset.cardId, attack);
    // A freshly generated hand can consist entirely of self cards.
    const pick = id ?? combat(state).hand[0].id;
    await select(p, pick);
    const first = await body(p, '.battle-forecast');
    const teaching = combat(state).enemies.length === 1 ? hint : /点选一个敌人|(?:pick|choose|tap|select).*enemy/i;
    if (id) assert.match(first, teaching);
    else assert.doesNotMatch(first, hint);
    await p.key('Escape');
    await select(p, pick);
    assert.doesNotMatch(await body(p), teaching);
    await press(p, action('pause'));
    await ready(p, '[data-arc=pause]');
    await press(p, action('pause'));
    await ready(p, end);
    await select(p, pick);
    assert.doesNotMatch(await body(p), teaching);
    await unchanged(p);
    await press(p, action('pause'));
    await ready(p, '[data-arc=pause]');
    await press(p, action('camp'));
    await ready(p, control('resume-story'));
    await press(p, control('resume-story'));
    await ready(p, end);
    await select(p, pick);
    assert.doesNotMatch(await body(p), teaching);
    await unchanged(p);
  }
  // The real upgraded Twin Cut here is 6x2 before Grit, 8x2 after.
  // The source badge must attribute only the additional two per hit.
  await load(p, 'combo');
  await use(p, 'card-13', 'player', card('card-13'));
  await delay(500);
  await select(p, 'card-11');
  await p.evaluate(recordFrames, null);
  await press(p, near);
  const result = await committed(p, play('card-11'));
  assert.equal(combat(result).enemies[0].hp, 14);
  await p.until(() => trace.done);
  const combo = await timeline(p);
  assert.ok(combo.frames.some(f => /力量\s*\+2.*两击|\+2 STR on both hits/i.test(f.text)), 'missing combo source');
  p.sample.combo = combo;
  for (const [name, id] of [['W0','card-11'], ['R0','card-12'], ['A27','card-3']]) {
    await load(p, name);
    await select(p, id);
    assert.doesNotMatch(await body(p), hint);
  }
  await load(p);
  await press(p, action('advanced'));
  await ready(p, action('seed'));
  await tabTo(p, action('seed'));
  await press(p, action('seed'));
  await p.command('Input.insertText', { text: '42' });

  await p.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), opener);
  await press(p, opener);
  await ready(p, end);
  await committed(p);
  assert.equal(rootOf(p.before).init.seed, '42');
  await select(p, combat(replay(p.before)).hand.find(x => x.cardId !== 'defend').id);
  assert.doesNotMatch(await body(p), hint);
  assert.equal(await p.evaluate(() => localStorage.getItem('sgstory.endTurnGuard.v1')), null);
}

async function tabTo(p, s) {
  for (let i = 0; i < 35; ++i) {
    if (await p.evaluate(s => document.activeElement?.matches(s), s)) return;
    await p.key('Tab');
  }
  assert.fail('Tab cannot reach ' + s);
}
async function keyboard(p, space) {
  await load(p, 'W0');
  await tabTo(p, cut);
  await p.key('Enter', 13);
  await unchanged(p);
  await tabTo(p, near);
  const params = space ? { code: 'Space', key: ' ', windowsVirtualKeyCode: 32 } :
    { code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13, text: '\r' };
  for (const autoRepeat of [false, true, true]) await p.command('Input.dispatchKeyEvent',
    { type: space ? 'rawKeyDown' : 'keyDown', ...params, autoRepeat });
  await p.command('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
  await committed(p, play('card-11'));
  await twoFrames(p);
  await unchanged(p);
}

async function drag(p, s, dest, cancel = false) {
  const start = (await point(p, s)).pt;
  const finish = typeof dest === 'string' ? (await point(p, dest)).pt : dest;
  await touch(p, 'touchStart', start);
  for (let i = 1; i <= 6; ++i) await touch(p, 'touchMove', {
    x: start.x + (finish.x - start.x) * i / 6, y: start.y + (finish.y - start.y) * i / 6 });
  await touch(p, cancel ? 'touchCancel' : 'touchEnd');
  return Math.hypot(start.x - finish.x, start.y - finish.y);
}

async function cancellation(p, kind) {
  await load(p, 'W0');
  await select(p, 'card-11');
  const { pt } = await point(p, near);
  if (kind === 'escape') await p.key('Escape');
  else if (kind === 'wrong') await press(p, target('player'));
  else if (kind === 'details') {
    await press(p, control('details'));
    await ready(p, 'dialog[open]');
    await p.key('Escape');
  } else if (kind === 'mute') {
    await press(p, sound);
    assert.equal(await p.evaluate(s => document.querySelector(s).ariaPressed, sound), 'false');
    assert.ok(await visible(p, near));
  } else if (kind === 'pause') {
    await press(p, action('pause'));
    await ready(p, '[data-arc=pause]');
    assert.ok(!await visible(p, near));
  } else if (kind === 'lost') {
    // Move twice with a real mouse so Chrome processes both pending
    // capture changes before pointerup. Touch slop can suppress the move.
    await mouse(p, 'mousePressed', pt);
    await p.evaluate(() => {
      trace.pointers = [];
      trace.pointer.target.closest('button').setPointerCapture(trace.pointer.pointerId);
    });
    await mouse(p, 'mouseMoved', { ...pt, buttons: 1, x: pt.x + 2 });
    await p.evaluate(() => trace.pointer.target.closest('button').releasePointerCapture(trace.pointer.pointerId));
    await mouse(p, 'mouseMoved', { ...pt, buttons: 1 });
    await mouse(p, 'mouseReleased', pt);
    assert.equal(await p.evaluate(() => trace.pointers[0][0]), 'lostpointercapture');
  } else if (kind === 'arm') {
    await press(p, end);
    assert.ok(await visible(p, armed));
    await select(p, 'card-4');
    assert.ok(!await visible(p, armed));
  } else {
    await p.evaluate(() => { trace.pointers = []; });
    await touch(p, 'touchStart', { ...pt, id: 1 });
    if (kind === 'slide') await touch(p, 'touchMove', { ...pt, y: pt.y + 60, id: 1 });
    if (kind === 'multi') await touch(p, 'touchStart', { ...pt, id: 1 }, { x: 12, y: 12, id: 2 });
    if (kind === 'blur') await p.evaluate(() => dispatchEvent(new Event('blur')));
    if (kind === 'stale') await p.key('Escape');
    await touch(p, kind === 'cancel' ? 'touchCancel' : 'touchEnd');
    if (kind === 'cancel' || kind === 'multi') {
      const events = await p.evaluate(() => trace.pointers);
      const downs = events.filter(([type,,trusted]) => type === 'pointerdown' && trusted);
      assert.equal(new Set(downs.map(([,id]) => id)).size, kind === 'multi' ? 2 : 1);
      if (kind === 'cancel') {
        assert.ok(events.some(([type,id,trusted]) => type === 'pointercancel' && id === downs[0][1] && trusted));
        assert.ok(!events.some(([type]) => type === 'pointerup'));
        p.sample.pointerCancel = events;
      }
    }
  }
  await twoFrames(p);
  await unchanged(p);
  assert.deepEqual(await p.evaluate(() => trace.voices), []);
}

async function staleConfirm(p) {
  await load(p, 'W0');
  const peer = await p.newPage();
  try {
    await configure(peer, p.sample);
    await load(peer, 'W0', undefined, { peer: true });
    for (const tab of [p, peer]) {
      await tab.command('Emulation.setFocusEmulationEnabled', { enabled: true });
      Object.assign(tab, { before: p.before, writes: 0, pageWrites: 0, revision: 0 });
      await select(tab, 'card-11');
    }
    await holdAdmission(p);
    try {
      for (const tab of [p,peer]) {
        await press(tab, near);
        await tab.until(() => !!document.querySelector('[data-save-pending]'));
      }
    } finally { await p.evaluate(() => { window.releaseAdmission = true; }); }
    await Promise.all([p.settled(),peer.settled()]);
    const counts = await Promise.all([writes(p),writes(peer)]);
    assert.deepEqual(counts.toSorted(), [0,1]);
    const winner = [p,peer][counts.indexOf(1)], loser = [p,peer][counts.indexOf(0)];
    await committed(winner, play('card-11'));
    await ready(loser, '.save-conflict[open]');
    assert.equal(await loser.evaluate(() => trace.voices.length), 0);
    assert.ok(!await visible(loser, '.impact-fx [data-impact-ordinal]'));
    assert.deepEqual(peer.errors, []);
  } finally {
    await peer.closePage();
    await p.command('Page.bringToFront');
    await p.command('Emulation.setFocusEmulationEnabled', { enabled: false });
  }
}

async function inputs(p) {
  const { mode, edge, width } = p.sample;
  await load(p, 'W0');
  const idle = await measure(p, 'idle');
  await select(p, 'card-11', edge);
  const chosen = await measure(p, 'selected');
  assert.deepEqual(rects(chosen).filter(([id]) => id !== 'confirm-target'), rects(idle), 'selection shifted controls');
  p.sample.near = await confirmGeometry(p, cut);
  assert.equal(await p.evaluate(() => trace.voices.length), 0);
  await press(p, near, edge);
  await committed(p, play('card-11'));
  await twoFrames(p);
  await unchanged(p); // includes the browser's own compatibility click
  await load(p, 'R0');
  await select(p, 'card-12', edge);
  await risk(p);
  if (width > 600 || width === 360 && mode === 'standard') {
    await keyboard(p, false);
    await keyboard(p, true);
  }
  if (mode !== 'standard' || width !== 360) return;
  // Cover every side on a fresh opener without ever reusing an armed END.
  for (const side of [1,2,3,4]) {
    await load(p, 'W0');
    await use(p, 'card-11', 'enemy-1', near, side);
    await load(p, 'W0');
    await endTurn(p, side);
  }
  await staleConfirm(p);
  await load(p, 'W0');
  await select(p, 'card-11');
  const origin = (await point(p, cut)).pt, button = (await point(p, near)).pt;
  await drag(p, cut, { x: button.x, y: Math.max(origin.y - 53, button.y) });
  await unchanged(p);
  await load(p, 'W0');
  p.sample.drag = await drag(p, cut, target('enemy-1'));
  assert.ok(p.sample.drag > 280 && p.sample.drag < 450);
  await committed(p, play('card-11'));
  for (const kind of ['escape','wrong','details','mute','pause','arm','slide','blur','lost','stale','cancel'])
    await cancellation(p, kind);
  for (const [name, id, to] of [['W0','card-9','player'], ['all','card-25',null]]) {
    await load(p, name);
    await select(p, id);
    assert.ok(!await visible(p, near));
    await press(p, card(id));
    await committed(p, play(id, to));
  }
  await load(p, 'one');
  await use(p, 'card-5');
  await load(p, 'explicit');
  const jam = (await point(p, card('card-26'))).pt;
  await drag(p, card('card-26'), { x: jam.x, y: jam.y - 64 });
  await unchanged(p);
  await use(p, 'card-26');
  await load(p, 'pages');
  await select(p, 'card-45');
  await press(p, control('next'));
  assert.ok(await visible(p, card('card-10')));
  assert.ok(!await visible(p, near));
  await press(p, control('prev'));
  await unchanged(p);
  await load(p, 'lethal');
  await use(p, 'card-11');
  assert.ok(!await visible(p, near) && !await visible(p, '.actor.enemy'));
  await unchanged(p);
  await load(p, 'W0');
  await select(p, 'card-11');
  await p.evaluate(() => { trace.quota = true; });
  await press(p, near);
  await p.settled();
  await delay(150);
  await unchanged(p);
  assert.equal(await p.evaluate(() => trace.voices.length), 0);
  // Chrome 144 can deliver only compatibility clicks on subsequent taps
  // after a two-contact sequence, even across reloads of this target.
  await cancellation(p, 'multi');
}

async function risk(p) {
  await confirmGeometry(p, smoke);
  const g = await measure(p, 'smoke-risk');
  assert.match(g.values, /8\s*→\s*0/);
  assert.match(g.values, /余\s*1|1\s*Block left/i);
  assert.match(g.values, /虚弱|weak/i);
  assert.match(g.values, /7\s*(甲|格挡|BLK|Block)/i);
  return g;
}

// Observe after the application's frame callbacks. During formal sampling
// only, gate the next frame and pin *all* document animations at this tick.
// No changes to the save, actors, text, styles or game event sequence.
function recordFrames(freezeAt) {
  const t = window.trace;
  t.frames = [];
  t.voices = [];
  t.runs = [];
  t.writeAt = null;
  t.audioBase = null;
  t.frozen = false;
  const raf = requestAnimationFrame.bind(window);
  if (freezeAt) window.requestAnimationFrame = fn => raf(time => { if (!t.frozen) fn(time); });
  const visible = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const all = s => [...document.querySelectorAll(s)].filter(visible);
  function snapshot(time) {
    const actors = {};
    for (const actor of all('.actor[data-target-id]')) {
      const text = actor.querySelector('.vitals').innerText;
      const [hp, max, block] = (text.match(/\d+/g) ?? []).map(Number);
      const bar = actor.querySelector('.hp-bar');
      actors[actor.dataset.targetId] = { hp, max, block, text,
        pct: parseFloat(getComputedStyle(bar).getPropertyValue('--hp')),
        width: parseFloat(getComputedStyle(bar, '::before').width), total: bar.getBoundingClientRect().width };
    }
    const impacts = all('.impact-fx [data-impact-track][data-impact-ordinal]').map(e => ({
      ordinal: e.dataset.impactOrdinal, ms: Number(e.dataset.impactMs), label: e.innerText ?? e.textContent,
      rect: e.getBoundingClientRect().toJSON(), inert: getComputedStyle(e).pointerEvents === 'none' &&
        Boolean(e.closest('[aria-hidden=true]')),
    }));
    const animations = document.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity);
    const waapi = animations.map(a => ({ currentTime: a.currentTime, startTime: a.startTime,
      duration: a.effect.getTiming().duration, target: a.effect.target?.className?.baseVal ?? a.effect.target?.className }));
    const paper = all('[data-impact-kind="inject"]').map(e => e.getBoundingClientRect().toJSON());
    const reward = document.querySelector('[data-arc-choice-key="draft/-/grit"]');
    const rewardRect = reward && visible(reward) ? reward.getBoundingClientRect() : null;
    const coveringReward = rewardRect && all('.impact-fx > *').filter(e => {
      const r = e.getBoundingClientRect();
      return r.left < rewardRect.right && r.right > rewardRect.left &&
        r.top < rewardRect.bottom && r.bottom > rewardRect.top;
    }).map(e => e.dataset.impactKind ?? e.tagName);
    const zones = all('.actor, .hand [data-card-id], [data-control=end-turn]').map(e => {
      const { x,y,width,height } = e.getBoundingClientRect();
      return [e.dataset.cardId ?? e.dataset.targetId ?? 'end',x,y,width,height];
    });
    return { time, paper, zones, now: performance.now(), elapsed: t.writeAt == null ? null : time - t.writeAt,
      waapi, actors, impacts, coveringReward, text: document.body.innerText, audio: t.voices.length };
  }
  t.snapshot = snapshot;
  t.frames.push(snapshot(document.timeline.currentTime));
  t.anchors = ['.enemy [data-stage-aim]', '[data-control=discardPile]'].map(s => {
    const r = document.querySelector(s).getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  const observer = new MutationObserver(() => {
    if (t.writeAt == null) return;
    observer.disconnect();
    // The observer runs after the commit task has registered its rAF.
    function frame(time) {
      const f = snapshot(time);
      t.frames.push(f);
      if (freezeAt && f.elapsed >= freezeAt) {
        t.frozen = true;
        for (const a of document.getAnimations()) {
          const current = a.currentTime;
          a.pause();
          if (current != null) a.currentTime = current;
        }
      } else if (f.elapsed < 560) raf(frame);
      else t.done = true;
    }
    raf(frame);
  });
  t.done = false;
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
}
const timeline = p => p.evaluate(() => ({ frames: trace.frames, voices: trace.voices, runs: trace.runs,
  audioBase: trace.audioBase, writeAt: trace.writeAt, writeNow: trace.writeNow, contexts: trace.contexts.length, anchors: trace.anchors }));
const scenarios = {
  cut: { name: 'W0', actor: 'enemy-1', hp: [33,29,25], damage: 4, hz: [770,235] },
  block: { name: 'R0', actor: 'player', hp: [70,70], hz: [570] },
  leak: { name: 'W0', actor: 'player', hp: [80,77], damage: 3, hz: [395] },
  bell: { name: 'A29', actor: 'player', hp: [80,75,70], damage: 5, hz: [370,370] },
  doubt: { name: 'A29' }, lethal: { name: 'lethal' },
};
async function prepare(p, kind, pace = 'standard', job = 'warrior', options = {}) {
  const { name } = scenarios[kind];
  await load(p, name, name === 'R0' ? 'rogue' : job, { pace, ...options });
  if (kind === 'cut' || kind === 'lethal') await select(p, 'card-11');
  if (kind === 'block') {
    await select(p, 'card-12');
    await p.evaluate(recordFrames, null);
    await press(p, near);
    await committed(p, play('card-12'));
    await p.until(() => trace.done);
    const smoke = await timeline(p);
    (p.sample.evades ??= []).push(smoke);
    assert.ok(smoke.frames.every(f => f.actors.player.hp === 70 && !f.impacts.some(i => blocked.test(i.label))));
    assert.ok(smoke.frames.some(f => f.actors.player.block === 7 && /虚弱|weak/i.test(f.text)));
    if (options.prefs?.[gameSound] !== '0') {
      const [evade] = smoke.voices.filter(v => v.hz === 480);
      assert.ok(evade && Math.abs(1000 * (evade.start - smoke.audioBase) - (pace === 'fast' ? 12 : 55)) < 8);
    }
  }
  if (kind === 'leak') await use(p, 'card-9', 'player', defend);
  if (kind === 'bell') await endTurn(p);
  if (['leak','bell'].includes(kind)) await delay(500);
}

async function trigger(p, kind, freezeAt = null) {
  await p.evaluate(recordFrames, freezeAt);
  if (kind === 'cut' || kind === 'lethal') {
    await press(p, near);
    await committed(p, play('card-11'));
  } else await endTurn(p);
}
function checkBar(a) {
  assert.ok(a && a.max > 0 && a.total > 0 && Math.abs(a.width - a.total * a.hp / a.max) <= 1 &&
    Math.abs(a.pct - 100 * a.hp / a.max) <= .5, 'HP/bar mismatch ' + JSON.stringify(a));
}
const blocked = /挡\s*6|(?:block(?:ed)?|absorb(?:ed)?)\s*6|6\s*blocked/i;
const broken = /破盾|盾裂|break|broken|shatter/i;
const loss = n => new RegExp('[−-]\\s*' + n);
function checkHit(kind, frame, hp, impact) {
  const { actor, damage } = scenarios[kind];
  const a = frame.actors[actor];
  assert.equal(a.hp, hp);
  checkBar(a);
  assert.ok(impact.inert && impact.rect.width && impact.rect.height);
  if (damage) assert.match(impact.label, loss(damage));
  if (kind === 'block') {
    assert.match(frame.text, blocked);
    assert.match(frame.text, /余\s*1|1\s*(?:Block )?left/i);
    assert.equal(a.block, 1);
  }
  if (kind === 'leak') {
    assert.match(frame.text, /挡\s*5|blocked?\s*5|block\s*5|5\s*blocked/i);
    assert.match(frame.text, broken);
    assert.equal(a.block, 0);
  }
  if (kind === 'bell') assert.match(frame.text, /5\s*×\s*2/);
}

function validateMotion(rec, kind, pace, muted = false, job = 'warrior') {
  const { frames, voices } = rec, { actor, hp, hz } = scenarios[kind];
  const fast = pace === 'fast', windowMs = fast ? 95 : 375;
  const values = hp.map(x => x - (kind === 'bell' && job === 'rogue' ? 10 : 0));
  const plan = (fast ? [32,74] : [135,235]).slice(0, hz.length);
  rec.plan = plan.map((ms, i) => ({ ms, hz: hz[i] }));
  assert.equal(frames[0].actors[actor].hp, values[0]);
  const transitions = [];
  for (const f of frames.slice(2)) assert.deepEqual(f.zones, frames[1].zones, 'moving hit area during impact');
  for (const f of frames) {
    const a = f.actors[actor];
    checkBar(a);
    if (transitions.at(-1) !== a.hp) transitions.push(a.hp);
  }
  assert.deepEqual(transitions, [...new Set(values)]);
  const ordinals = new Set(), elapsed = [];
  for (const [i, ms] of plan.entries()) {
    const n = frames.findIndex(f => f.impacts.some(x => x.ms === ms));
    assert.ok(n > 0, 'missing impact at ' + ms);
    const f = frames[n], impact = f.impacts.find(x => x.ms === ms);
    assert.ok(impact.ordinal && !ordinals.has(impact.ordinal));
    ordinals.add(impact.ordinal);
    elapsed.push(f.elapsed);
    assert.ok(f.elapsed >= 0 && f.elapsed <= windowMs, 'contact outside window ' + f.elapsed);
    const value = values[i + 1];
    const j = frames.findIndex(frame => frame.actors[actor]?.hp === value &&
      (kind !== 'block' || frame.actors.player.block === 1));
    assert.ok(j > 0 && Math.abs(j - n) <= 1, 'value and impact must agree within one frame');
    checkHit(kind, frames[Math.max(n,j)], value, impact);
  }
  if (elapsed.length > 1) assert.ok(elapsed[1] - elapsed[0] >= (fast ? 32 : 70), JSON.stringify(elapsed));
  assert.ok(frames.some(f => f.waapi.some(a => a.currentTime != null)), 'no WAAPI observations');
  for (const run of rec.runs.filter(a => /actor-face|standee|strike|recoil/.test(a.target)))
    assert.ok(run.duration <= windowMs, 'action exceeded ' + windowMs);
  if (muted) assert.deepEqual(voices, []);
  else {
    assert.equal(rec.contexts, 1);
    const hits = voices.filter(v => hz.includes(v.hz));
    assert.deepEqual(hits.map(v => v.hz), hz);
    if (kind === 'cut') assert.equal(voices.filter(v => v.hz === 330).length, 1);
    if (kind === 'block') assert.ok(!voices.some(v => v.hz === 165 || v.hz === 395));
    if (kind === 'bell') assert.ok(!voices.some(v => v.hz === 770 || v.hz === 235));
    if (kind === 'leak') assert.equal(voices.filter(v => v.hz === 165 && v.start === hits[0].start).length, 1);
    const base = rec.audioBase;
    assert.ok(Number.isFinite(base));
    rec.errorsMs = hits.map((v,i) => Math.abs((v.start - base) * 1000 - plan[i]));
    assert.ok(rec.errorsMs.every(x => x < 8), JSON.stringify(rec.errorsMs));
  }
}

async function natural(p, kind, pace, job, muted = false) {
  await prepare(p, kind, pace, job, muted ? { prefs: { [gameSound]: '0' } } : {});
  await trigger(p, kind);
  await p.until(() => trace.done);
  const rec = await timeline(p);
  (p.sample.motion ??= []).push({ kind, pace, job, muted, rec });
  validateMotion(rec, kind, pace, muted, job);
  return rec;
}

async function interrupts(p) {
  await prepare(p, 'lethal');
  await trigger(p, 'lethal');
  await p.until(() => trace.done);
  const { frames, voices } = await timeline(p);
  const rewards = frames.filter(f => f.coveringReward !== null);
  assert.ok(rewards.length, 'missing Grit reward');
  assert.deepEqual(rewards.flatMap(f => f.coveringReward), [], 'impact covered Grit reward');
  assert.equal(voices.filter(v => v.hz === 770).length, 1);
  assert.equal(voices.filter(v => v.hz === 235).length, 0);
  assert.ok(!frames.some(f => f.impacts.some(e => e.ms === 235)));
  for (const how of ['drag','pause','hide','throw','double','redraw','mute']) {
    await prepare(p, 'cut');
    const pt = (await point(p, near)).pt;
    if (how === 'throw') await p.evaluate(() => { trace.throwAnimation = true; });
    await trigger(p, 'cut');
    if (how === 'drag') await drag(p, defend, { x: 50, y: 290 }, true);
    if (how === 'pause') await press(p, action('pause'));
    if (how === 'hide') {
      const other = await p.newPage();
      try {
        await withHidden(p, other, async () => {
          await p.command('Page.setWebLifecycleState', { state: 'frozen' });
          await p.command('Page.setWebLifecycleState', { state: 'active' });
        });
      } finally { await other.closePage(); }
    }
    if (how === 'redraw') await p.evaluate(() => dispatchEvent(new Event('resize')));
    if (how === 'mute') await press(p, sound);
    if (how === 'double') {
      await touch(p, 'touchStart', pt);
      await touch(p, 'touchEnd');
    }
    if (how === 'drag' || how === 'hide' || how === 'pause') {
      await twoFrames(p);
      assert.ok(!await visible(p, '.impact-fx [data-impact-ordinal]'));
    }
    await delay(550);
    await unchanged(p);
    assert.ok(!await visible(p, '.impact-fx [data-impact-ordinal]'));
    if (how !== 'pause') assert.equal(await p.evaluate(() => trace.snapshot(0).actors['enemy-1'].hp), 25);
  }
  let failedArt = 0;
  const off = p.on('Fetch.requestPaused', ({ requestId }) => {
    ++failedArt;
    void p.command('Fetch.fulfillRequest', { requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'image/webp' }], body: 'YmFk' });
  });
  await p.command('Fetch.enable', { patterns: [{ urlPattern: '*/cards/twin-cut.webp', resourceType: 'Image' }] });
  await p.command('Network.setCacheDisabled', { cacheDisabled: true });
  await load(p, 'W0');
  assert.ok(await visible(p, cut + ' .card-name') && await visible(p, cut + ' .cost'));
  assert.equal(failedArt, 1);
  off();
  await p.command('Fetch.disable');
  await use(p, 'card-11');
}

async function motion(p) {
  const { kind, pace, iteration } = p.sample;
  p.sample.cache = iteration % 2 === 0 ? 'cold' : 'warm';
  await p.command('Network.setCacheDisabled', { cacheDisabled: iteration % 2 === 0 });
  if (iteration % 2) await load(p, scenarios[kind].name);
  await natural(p, kind, pace, 'warrior');
  if (iteration === 0) await natural(p, kind, pace, 'warrior', true);
  if (iteration === 0 && kind === 'cut' && pace === 'standard') {
    await interrupts(p);
    await p.command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await prepare(p, 'cut');
    await trigger(p, 'cut');
    await p.until(() => trace.done);
    const rec = await timeline(p);
    assert.ok(!rec.runs.some(a => a.duration > 0));
    assert.ok(rec.voices.length <= 1 && rec.voices.every(v => v.hz === 660));
    assert.ok(rec.frames.some(f => /4\s*[+×]\s*[42]|两击|two hits/i.test(f.text)));
  }
}

function mappingChecks() {
  const shapes = new Set(), seen = new Set();
  let count = 0;
  for (const depth of ['tower:24','tower:27','tower:28','tower:29']) {
    const ids = depth === 'tower:24' ? ['root-patrol','wake-courier','sluice-warden','varna'] :
      ['stitch-watch','horn-vigil','counting-frame','dawn-capstan','courtyard-frame','takeover-sentinel','bell-arbiter'];
    for (const id of ids) {
      for (const uid of ['left','right']) {
        const art = arcEnemy({ depth, id, uid: uid + count });
        assert.deepEqual(art.aim, [55,48]);
        assert.match(art.svg, /viewBox="0 0 120 144"/);
        const local = new Set();
        for (const [,ref] of art.svg.matchAll(/ id="([^"]+)"/g)) {
          assert.ok(!seen.has(ref), 'duplicate ' + ref);
          seen.add(ref);
          local.add(ref);
        }
        for (const [,ref] of art.svg.matchAll(/url\(#([^)]+)\)/g)) assert.ok(local.has(ref));
        shapes.add([...art.svg.matchAll(/ d="([^"]+)"/g)].map(x => x[1]).join(' '));
      }
      ++count;
    }
  }
  assert.equal(count, 25);
  assert.equal(shapes.size, 11);
}

function crop() {
  const area = document.querySelector('.battlefield').getBoundingClientRect();
  const ids = [...document.querySelectorAll('.battlefield svg [id]')].map(e => e.id);
  if (ids.length !== new Set(ids).size) throw Error('duplicate SVG id');
  const samples = [];
  for (const actor of document.querySelectorAll('.actor[data-target-id]')) {
    const box = actor.getBoundingClientRect(), hp = actor.querySelector('.vitals').getBoundingClientRect();
    const aim = actor.querySelector('[data-stage-aim]'), a = aim.getBoundingClientRect();
    if (!actor.contains(document.elementFromPoint(a.x,a.y))) throw Error('aim misses ' + actor.dataset.targetId);
    const art = [...actor.querySelectorAll('.standee > :is(img,svg)')].find(e => e.checkVisibility({ visibilityProperty: true }));
    const animations = art.getAnimations().filter(a => a.animationName?.startsWith('stage-breathe'));
    for (const f of [0,.5,1]) {
      for (const a of animations) {
        a.pause();
        a.currentTime = a.effect.getTiming().delay + f * a.effect.getTiming().duration;
      }
      let { left, top, right, bottom } = art.getBoundingClientRect();
      if (art.dataset.arcFoe) {
        const b = art.getBBox({ stroke: true }), m = art.getScreenCTM();
        const pts = [b.x,b.x+b.width].flatMap(x => [b.y,b.y+b.height].map(y => new DOMPoint(x,y).matrixTransform(m)));
        left = Math.min(...pts.map(p => p.x));
        right = Math.max(...pts.map(p => p.x));
        top = Math.min(...pts.map(p => p.y));
        bottom = Math.max(...pts.map(p => p.y));
        if (aim.style.left !== '55%' || aim.style.top !== '48%') throw Error('wrong aim');
      }
      const margin = Math.min(left - Math.max(area.left,box.left), Math.min(area.right,box.right) - right,
        top - Math.max(area.top,box.top), Math.min(area.bottom,box.bottom,hp.top) - bottom);
      samples.push({ id: actor.dataset.targetId, art: art.dataset.arcFoe, f, left, top, right, bottom, margin });
    }
    for (const a of animations) a.play();
  }
  return samples;
}

async function intent(p, name) {
  const text = await body(p, '.battlefield');
  if (name === 'A24') {
    assert.match(await body(p, target('enemy-1') + ' .intent'), /(?:自身|self).*\+?3.*(?:甲|Block)/i);
    assert.match(await body(p, target('enemy-2') + ' .intent'), /(?:攻你|hit you)\s*5/i);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.actor [data-arc-foe]')].map(e => e.dataset.arcFoe)),
      ['root-patrol','wake-courier']);
  } else if (name === 'A27') {
    assert.match(text, /(?:晨仪|rite)\s*1.*(?:先毒|poison first).*(?:存活|alive).*\+1/i);
    assert.match(await body(p), /下轮起|next (?:round|turn)/i);
  } else if (name === 'A28') {
    const line = await body(p, '.enemy .intent');
    assert.match(line, /\+?4\s*(?:甲|格挡|block)/i);
    assert.doesNotMatch(line, /攻你|攻击|hit you|attack/i);
  }
}

async function details(p) {
  await press(p, info);
  await ready(p, 'dialog[open]');
  const text = await body(p, 'dialog[open]');
  await p.key('Escape');
  await twoFrames(p);
  assert.ok(await p.evaluate(s => document.activeElement.matches(s), info));
  await unchanged(p);
  return text;
}

function checkFlight(rec) {
  const path = rec.frames.flatMap(f => f.paper.map(r => ({ ms: f.elapsed, x: r.x + r.width / 2, y: r.y + r.height / 2 })));
  assert.ok(path.length > 2, 'missing Doubt trajectory');
  const [source, discard] = rec.anchors;
  const distance = (point, [x,y]) => Math.hypot(point.x - x, point.y - y);
  assert.ok(distance(path[0], source) < 75, 'injection source');
  assert.ok(distance(path.at(-1), discard) < 60, 'injection destination');
  assert.ok(path[0].ms >= 50 && path.at(-1).ms <= 310, 'flight window');
}

async function acts(p) {
  mappingChecks();
  ruleWitnesses();
  for (const job of ['warrior','rogue']) {
    const hp = job === 'warrior' ? 80 : 70;
    for (const name of [job === 'warrior' ? 'W0' : 'R0','A24','A27','A28','A29']) {
      await load(p, name, job);
      const g = await measure(p, name + '/' + job);
      g.crop = await p.evaluate(crop);
      assert.ok(g.crop.length >= 6 && g.crop.every(x => x.margin >= -.5), JSON.stringify(g.crop));
      await intent(p, name);
      if (name === 'A24') {
        await select(p, 'card-4');
        assert.ok(!await visible(p, near));
        const text = await details(p);
        assert.match(text, /巡根者|Root Patrol/i);
        assert.match(text, /传潮者|Wake Courier/i);
        for (const id of ['enemy-1','enemy-2']) {
          await load(p, name, job);
          const result = await use(p, 'card-4', id, target(id));
          const enemies = combat(result).enemies;
          assert.ok(enemies.find(e => e.id === id).hp < (id === 'enemy-1' ? 17 : 16));
          assert.equal(enemies.find(e => e.id !== id).hp, id === 'enemy-1' ? 16 : 17);
        }
        await load(p, name, job);
        assert.equal(combat(await endTurn(p)).player.hp, hp - 5);
        await delay(600);
        assert.match(await body(p, '.battlefield'), /(?:攻你|hit you)\s*7/i);
        assert.match(await details(p), /(?:基础|base)\s*3.*\+.*(?:储能|energ\w*)\s*1.*[−-].*(?:过载|overload)\s*0/i);
        const player = combat(await endTurn(p)).player;
        assert.deepEqual([player.energy,player.hp], [4,hp - 12]);
      }
      if (name === 'A27') {
        const a = combat(await endTurn(p));
        assert.equal(a.player.hp, hp);
        assert.deepEqual(a.enemies[0].statuses, { 'morning-rite': 1 });
        await delay(500);
        assert.match(await body(p, '.enemy .intent'), /9/);
        const b = combat(await endTurn(p));
        assert.deepEqual([b.player.hp,b.enemies[0].statuses.strength], [hp - 9,1]);
      }
      if (name === 'A28') assert.equal(combat(await endTurn(p)).enemies[0].block, 4);
      if (name === 'A29') {
        await trigger(p, 'doubt');
        assert.ok(combat(replay(p.before)).discardPile.some(c => c.cardId === 'doubt' && c.id === 'temp-1'));
        await p.until(() => trace.done);
        const flight = await timeline(p);
        (p.sample.flights ??= []).push(flight);
        assert.ok(flight.frames.some(f => /疑虑|doubt/i.test(f.text) && /弃牌|discard/i.test(f.text)));
        if (p.sample.mode !== 'reduced') checkFlight(flight);
        else assert.ok(flight.frames.every(f => !f.paper.length));
        await trigger(p, 'bell');
        await p.until(() => trace.done);
        const bell = await timeline(p);
        if (p.sample.mode === 'reduced') assert.ok(bell.frames.some(f => /5\s*\+\s*5/.test(f.text)));
        else validateMotion(bell, 'bell', 'standard', p.sample.mode === 'mute', job);
        (p.sample.bells ??= []).push(bell);
        if (job === 'warrior') await endTurn(p);
        assert.ok(combat(replay(p.before)).hand.some(c => c.id === 'temp-1'));
        await delay(500);
        assert.match(await body(p), /疑虑|doubt/i);
        assert.match(await details(p), /(?:虚弱|weak\w*)\s*1|1\s*weak/i);
        assert.equal(combat(await endTurn(p)).player.statuses.weak, 1);
        await load(p, name, job);
        await trigger(p, 'doubt');
        await press(p, action('pause'));
        await ready(p, '[data-arc=pause]');
        assert.ok(!await visible(p, '.impact-fx [data-impact-ordinal],[data-impact-kind=inject]'));
        await unchanged(p);
      }
    }
  }
}

// Expected part offsets in ms. Forge and Dig use 0.4, combat uses 0.65.
const recipes = {
  'forge.drop':[0,0], 'forge.hammer':[0,0,0], 'forge.steam':[0],
  'dig.join':[0,42], 'dig.plug':[0,0], 'dig.collapse':[0,18,70], 'dig.deploy':[0,25,65],
  'combat.draw':[0], 'combat.play':[0,0], 'combat.cut1':[0,0], 'combat.cut2':[0,0],
  'combat.evade':[0], 'combat.poison':[0,12], 'combat.block':[0,0], 'combat.break':[0,0],
  'combat.leak':[0,0], 'combat.bell':[0,3], 'map.door':[0,14], 'shop.pay':[0,38], 'reward.take':[0,52],
  slam:[0,0,0], slide:[0,0], lid:[0,0], clink:[0,0,0], pour:[0,12,48,85], gulp:[0], throb:[0,12],
  cool:[0,34], condense:[0,60], flip:[0,13], burn:[0], crash:[0,22,22,38,56], peek:[0,0],
  crack:[0,12], orbit:[0,48,96], tether:[0,0], frost:[0,26], deal:[0], seal:[0,0], ward:[0,0],
  bell:[0,0,0], 'bell-overkill':[0,0,0,48,94,140], pulse:[0,0,140,140], confirm:[0],
};

async function mountOwners() {
  const { mountGameAudio, GAME_SOUND_KEY } = await import('./src/ui/audio-bus.js');
  const t = window.trace;
  t.owners = [0,1].map(() => mountGameAudio({ storage: localStorage, events: window }));
  for (const owner of t.owners) {
    owner.unlock({});
    owner.unlock(new Event('pointerup'));
    owner.play('confirm');
  }
  addEventListener('pointerup', e => { for (const a of t.owners) a.unlock(e); }, { capture: true, once: true });
  return [GAME_SOUND_KEY, t.contexts.length, t.voices.length];
}

async function stress(recipes) {
  const t = window.trace, [a,b] = t.owners, [ctx] = t.contexts;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const check = (ok, message) => { if (!ok) throw Error(message); };
  check(t.contexts.length === 1 && ctx.state === 'running', 'expected one live AudioContext');
  const comp = t.compressors[0];
  const mix = [t.master.gain.value, ...['threshold','knee','ratio','attack','release'].map(k => comp[k].value)];
  check(t.compressors.length === 1 && mix.every((v,i) => Math.abs(v - [.42,-16,12,4,.004,.12][i]) < 1e-5), 'mix');
  const batches = [], errors = [];
  function batch(short) {
    const controller = new AbortController();
    // Each owner anchors its batch on the first play's audio-clock read.
    let base;
    function cue(owner, id, delayMs, required = true) {
      const scale = /^(forge|dig)\./.test(id) ? .4 : .65;
      const offsets = recipes[id].map(ms => ms * (short && id.includes('.') ? scale : 1));
      const start = t.voices.length;
      t.cue = { id, short, base, delayMs, owner: owner === a ? 'a' : 'b' };
      owner.play(id, { delayMs, short, signal: controller.signal });
      base ??= t.cue.base;
      t.cue = null;
      const emitted = t.voices.slice(start).sort((x,y) => x.start - y.start);
      if (required) check(emitted.length === offsets.length, id + ' missing parts ' + emitted.length);
      for (const v of emitted) {
        const actual = 1000 * (v.start - base) - delayMs;
        const best = offsets.reduce((a,b) => Math.abs(b - actual) < Math.abs(a - actual) ? b : a);
        offsets.splice(offsets.indexOf(best), 1);
        v.planned = delayMs + best;
        errors.push(v.error = Math.abs(actual - best));
      }
      return emitted;
    }
    return { cue, abort: () => controller.abort(), get base() { return base; } };
  }
  for (const short of [false,true]) for (const id of Object.keys(recipes)) {
    const job = batch(short);
    job.cue(a, id, 300);
    job.abort();
    if (id === 'pulse') await wait(2410);
  }
  const active = () => t.voices.filter(v => v.stop > Math.max(v.start, ctx.currentTime));
  // Let the ninth cue compete before the shared onset, then let the audio
  // clock cross it. The queued bursts below are canceled before playback.
  const burst = batch(false);
  const voices = [];
  for (let k = 0; k < 9; ++k) voices.push(...burst.cue(a, 'confirm', 25, k < 8));
  await wait(65);
  const onset = voices[0].start;
  check(ctx.currentTime > onset, 'audio clock did not reach the burst');
  check(voices.filter(v => v.start === onset && v.stop > onset).length === 8, 'expected eight simultaneous voices');
  a.stop();
  burst.abort();
  await wait(20);
  check(active().length === 0, 'burst left a source');
  for (let i = 0; i < 30; ++i) {
    const fast = i % 2 === 1, j = batch(fast), other = batch(!fast);
    const first = fast ? 32 : 135, second = fast ? 74 : 235;
    j.cue(a, 'combat.play', 0);
    other.cue(b, 'deal', 0);
    j.cue(a, 'combat.cut1', first);
    other.cue(b, 'flip', first);
    j.cue(a, 'combat.cut2', second);
    j.cue(a, 'combat.bell', second);
    other.cue(b, 'bell', second + 110);
    j.cue(a, 'combat.break', second + 110);
    j.cue(a, 'combat.leak', second + 110);
    for (let k = 0; k < 9; ++k) j.cue(a, 'confirm', 650, k < 8);
    const tail = other.cue(b, 'reward.take', 900);
    batches.push({ i, fast, base: j.base, scheduled: active().length });
    if (i % 5 === 0) await wait(second + 45);
    else await wait(4);
    a.stop();
    check(tail.every(v => active().includes(v)), 'owner stop leaked');
    other.abort();
    j.abort();
    await wait(20);
    check(active().length === 0, 'abort left a source');
  }
  for (const short of [false, true]) {
    const tables = batch(short), combat = batch(short);
    tables.cue(a, 'forge.drop', 0);
    combat.cue(b, 'combat.play', 40);
    tables.cue(a, 'dig.join', 200);
    combat.cue(b, 'flip', 300);
    check(active().length <= 8, 'table mix exceeded the pending source cap');
    tables.abort();
    combat.abort();
    await wait(20);
    check(!active().length, 'mixed cancellation left a source');
  }
  const reduced = new AbortController(), countBefore = t.voices.length;
  for (const id of ['forge.hammer', 'dig.deploy', 'deal', 'combat.play'])
    a.play(id, { signal: reduced.signal, reduced: true, delayMs: 200 });
  check(t.voices.length === countBefore + 1, 'reduced batch must emit one tap');
  reduced.abort();
  check(active().length === 0, 'reduced batch leaked');
  const j = batch(false);
  j.cue(a, 'pulse', 0);
  j.cue(b, 'bell-overkill', 0);
  j.cue(a, 'combat.cut2', 500);
  a.setEnabled(false);
  check(!b.enabled && active().length === 0, 'mute left active or pending voices');
  const count = t.voices.length;
  j.cue(b, 'confirm', 0, false);
  await wait(550);
  check(t.voices.length === count && active().length === 0, 'late playback');
  for (const owner of [a,b]) { owner.dispose(); owner.dispose(); }
  return { batches, mix, voices: t.voices, maxErrorMs: Math.max(...errors), violations: errors.filter(e => e >= 8).length,
    afterMute: active().length, parts: errors.length };
}
function peakVoices(voices) {
  const boundaries = [];
  for (const { start, stop } of voices) {
    assert.ok(Number.isFinite(stop), 'source without stop');
    if (stop > start) boundaries.push([start,1],[stop,-1]);
  }
  let n = 0, peak = 0;
  for (const [,d] of boundaries.sort(([a,x],[b,y]) => a - b || x - y)) peak = Math.max(peak, n += d);
  assert.equal(n, 0);
  return peak;
}

async function slots(p, allowed) {
  const io = await p.evaluate(() => trace.io);
  const families = [[key, keyV2], ['sgstory.custom.v1', 'sgstory.custom.v2'], ['sgstory.tavern.v1']];
  const forbidden = families.filter(([primary]) => primary !== allowed).flat().concat('sgstory.run.v1');
  assert.deepEqual(io.filter(([op,k]) => op === 'clear' || forbidden.some(id => k?.startsWith(id))), []);
  (p.sample.storage ??= []).push({ allowed, io });
}
const enabled = (p, value, s = sound) => p.until((s,on) => document.querySelector(s)?.ariaPressed === String(on), s, value);
async function enterTavernTable(p) {
  const play = control('play-2');
  await p.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), play);
  await twoFrames(p);
  await press(p, play, 0);
  await p.until(() => !!document.querySelector('[data-control=pantheon-sound], [data-control=job-confirm]'));
  if (await visible(p, control('job-confirm'))) {
    await press(p, control('job-warrior'));
    await press(p, control('job-confirm'));
  }
  await p.until(() => document.querySelector('[data-cinema] [data-control=pantheon-sound]')?.checkVisibility() &&
    !document.querySelector('[data-cinema-masked],[data-pending],[data-save-pending],[data-pantheon-fx]'));
  await twoFrames(p);
}

async function backForward(p) {
  await load(p, 'W0');
  await select(p, 'card-11');
  await p.evaluate(() => {
    addEventListener('pageshow', e => { trace.restored = e.persisted; });
  });
  const { entries, currentIndex } = await p.command('Page.getNavigationHistory');
  await p.command('Page.navigate', { url: new URL(p.sample.prefix + 'tavern.html', p.url).href });
  await ready(p, '.tavern-lobby');
  await enterTavernTable(p);
  await enabled(p, true, control('pantheon-sound'));
  await press(p, control('pantheon-sound'));
  await enabled(p, false, control('pantheon-sound'));
  await p.command('Page.navigateToHistoryEntry', { entryId: entries[currentIndex].id });
  await ready(p, end);
  await enabled(p, false);
  assert.deepEqual(await p.evaluate(() => [window.trace?.restored, window.trace?.voices.length]), [true,0]);
  await unchanged(p);
}

async function preferences(p) {
  await backForward(p);
  for (const [old, current, on] of [[null,null,true],['0',null,false],['1',null,true],['0','1',true],['1','0',false],['0','?',true]]) {
    await load(p, 'W0', undefined, { prefs: { ...(old && { [legacy]: old }), ...(current && { [gameSound]: current }) } });
    await enabled(p, on);
    const io = await p.evaluate((a,b) => trace.io.filter(([,k]) => [a,b].includes(k)).map(([op,k]) => [op,k]), gameSound, legacy);
    assert.deepEqual(io, [['getItem',gameSound], ...(!current ? [['getItem',legacy]] : [])]);
    await press(p, sound);
    await enabled(p, !on);
    assert.deepEqual(await p.evaluate((a,b) => trace.io.filter(([op,k]) => op !== 'getItem' && [a,b].includes(k))
      .map(([op,k]) => [op,k]), gameSound, legacy), [['setItem',gameSound]]);
    await unchanged(p);
    await slots(p, key);
  }
  await load(p, 'W0', undefined, { prefs: { [legacy]: '0' } });
  await press(p, control('settings'));
  await enabled(p, false, control('game-sound'));
  await press(p, control('game-sound'));
  await p.key('Escape');
  await enabled(p, true);
  const peer = await p.newPage();
  try {
    await configure(peer, p.sample);
    await load(peer, 'W0', undefined, { peer: true });
    await peer.evaluate(k => localStorage.removeItem(k), gameSound);
    await enabled(p, false);
    await peer.evaluate(k => localStorage.setItem(k, '1'), legacy);
    await enabled(p, true);
    await peer.evaluate(k => localStorage.setItem(k, '0'), gameSound);
    await enabled(p, false);
    await peer.evaluate(k => localStorage.removeItem(k), gameSound);
    await enabled(p, true);
    await peer.settled();
    assert.deepEqual(peer.errors, []);
  } finally { await peer.closePage(); }
  await p.command('Page.bringToFront');
  // Clear an empty slot only. A real gameplay save must survive every
  // preference operation unchanged.
  await unchanged(p);
  await load(p, null, undefined, { prefs: { [legacy]: '0' } });
  await p.evaluate(() => {
    localStorage.clear();
    dispatchEvent(new StorageEvent('storage', { key: null, storageArea: localStorage }));
  });
  // Clearing all keys invalidates the E4 entry shell, even on an empty slot.
  if (await visible(p, '[data-retry]')) await press(p, '[data-retry]');
  await ready(p, opener);
  await twoFrames(p);
  await press(p, opener);
  await ready(p, end);
  await enabled(p, true);
  await load(p, 'W0', undefined, { fault: 'denied' });
  await press(p, sound);
  await enabled(p, false);
  await p.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await enabled(p, false);
  await ready(p, end);
  await twoFrames(p);
  await press(p, control('settings'));
  assert.match(await body(p, 'dialog[open]'), /仅本页生效|this page only/i);
  for (const fault of ['missing','reject']) {
    await load(p, 'W0', undefined, { fault });
    await use(p, 'card-11');
    assert.equal(await p.evaluate(() => trace.voices.length), 0);
  }
}

async function audio(p) {
  await preferences(p);
  await load(p, 'W0');
  assert.deepEqual(await p.evaluate(mountOwners), [gameSound,0,0]);
  await select(p, 'card-11');
  await p.until(() => trace.contexts[0]?.state === 'running');
  const report = p.sample.audio = await p.evaluate(stress, recipes);
  report.peak = peakVoices(report.voices);
  console.log('live audio', report.parts, 'parts, peak', report.peak, 'max ms', report.maxErrorMs, 'violations', report.violations);
  assert.equal(report.peak, 8);
  assert.ok(report.maxErrorMs < 8);
  assert.equal(report.violations, 0);
  await unchanged(p);
  await slots(p, key);
  await load(p, null, undefined, { path: 'tavern.html', selector: '.tavern-lobby', prefs: { [legacy]: '0' } });
  await enterTavernTable(p);
  const toggle = control('pantheon-sound');
  await enabled(p, false, toggle);
  await press(p, toggle);
  await enabled(p, true, toggle);
  assert.deepEqual(await p.evaluate((a,b) => [localStorage.getItem(a),localStorage.getItem(b)], gameSound, legacy), ['1','0']);
  await slots(p, 'sgstory.tavern.v1');
  await load(p, null, undefined, { path: 'custom.html', selector: '.bands[data-phase]' });
  await slots(p, 'sgstory.custom.v1');
}

const formal = [
  ['01-job-opener'], ['02-near-confirm','W0'],
  ['03-cut-first','W0','cut',165,29], ['04-cut-second','W0','cut',260,25],
  ['05-full-block','R0','block',160,70], ['06-break-leak','W0','leak',160,77],
  ['07-smoke-risk','R0'], ['08-f24-pair','A24'], ['09-f27-rite','A27'], ['10-f28-crop','A28'],
  ['11-f29-doubt','A29','doubt',210], ['12-f29-bell-two','A29','bell',260,70],
];

async function frozen(p, kind, at, value) {
  await prepare(p, kind);
  await trigger(p, kind, at);
  await p.until(() => trace.frozen);
  const rec = await timeline(p), frame = rec.frames.at(-1);
  assert.ok(frame.elapsed >= at && frame.elapsed < at + 34, 'missed sample tick ' + frame.elapsed);
  if (kind === 'doubt') {
    assert.match(frame.text, /疑虑|doubt/i);
    assert.match(frame.text, /弃牌|discard/i);
    assert.ok(await visible(p, control('discardPile')));
    assert.equal(frame.paper.length, 1);
    assert.ok(frame.waapi.some(a => a.duration >= 200 && a.duration <= 270 && a.currentTime > 0 &&
      a.currentTime < 270), 'no in-flight paper');
    assert.ok(combat(replay(p.before)).discardPile.some(c => c.id === 'temp-1' && c.cardId === 'doubt'));
  } else {
    const ms = at === 260 ? 235 : 135;
    const hit = frame.impacts.find(i => i.ms === ms);
    assert.ok(hit, 'missing visible hit ' + ms);
    checkHit(kind, frame, value, hit);
    if (kind === 'bell') assert.ok(await visible(p, '[data-bell-dot="2"][data-active]'), 'second bell dot');
  }
  return rec;
}

async function audit(p) {
  const { locale, width, height, prefix, stateIndex } = p.sample;
  const [state, name, kind, at, value] = formal[stateIndex];
  let rec, g, naturalRun;
  const retries = [];
  if (kind) {
    if (kind !== 'doubt') naturalRun = await natural(p, kind, 'standard', 'warrior');
    else {
      await prepare(p, kind);
      await trigger(p, kind);
      await p.until(() => trace.done);
      naturalRun = await timeline(p);
      checkFlight(naturalRun);
      assert.ok(naturalRun.frames.some(f => /疑虑|doubt/i.test(f.text)));
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      try { rec = await frozen(p, kind, at, value); break; }
      catch (error) {
        retries.push({ attempt, reason: error.message, sample: await p.evaluate(() => trace.frames.at(-1)) });
        if (attempt === 2) { p.sample.retries = retries; throw error; }
      }
    }
    g = await measure(p, state);
  } else {
    await load(p, name);
    if (!name) g = await examples(p);
    else if (name === 'W0') {
      await select(p, 'card-11');
      await confirmGeometry(p, cut);
      g = await measure(p, state);
      assert.equal(g.buttons.filter(b => b.id.startsWith('card-')).length, 5);
      assert.ok(await visible(p, control('settings')) && await visible(p, end));
      assert.match(g.values, /8/);
    } else if (name === 'R0') {
      await select(p, 'card-12');
      g = await risk(p);
    } else {
      await intent(p, name);
      g = await measure(p, state);
      g.crop = await p.evaluate(crop);
      assert.ok(g.crop.every(x => x.margin >= -.5));
    }
    await unchanged(p);
  }
  assert.deepEqual(pin(), identity);
  const dir = join(out, head, 'E2', locale, width + 'x' + height);
  await mkdir(dir, { recursive: true });
  const path = join(dir, state + '.png');
  const fonts = await p.evaluate(() => [...new Set([...document.querySelectorAll('body,button,.intent,.card-name,.vitals')]
    .map(e => getComputedStyle(e).fontFamily))]);
  await p.shot(path);
  if (rec) {
    const fresh = await p.evaluate(() => trace.snapshot(document.timeline.currentTime));
    assert.deepEqual(fresh.actors, rec.frames.at(-1).actors);
    assert.equal(fresh.text, rec.frames.at(-1).text);
  }
  const bytes = await readFile(path);
  assert.equal(bytes.subarray(0,8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)], [width,height]);
  assert.ok(bytes.length > 1024 && bytes.subarray(-8,-4).toString() === 'IEND');
  const root = name ? rootOf(p.before) : null;
  const commands = p.writes ? unpack(p.before).slice(-p.writes).map(e => e.command) : [];
  index.images.push({ state, path, sha256: createHash('sha256').update(bytes).digest('hex'),
    head, tree, build: index.build, font, fonts, dpr: 1, locale, width, height, prefix, fixture: name ?? 'empty',
    seed: root?.init.seed ?? null, seedType: root ? typeof root.init.seed : null, job: root?.init.initialJobId ?? null,
    revision: root?.revision ?? null, command: commands.at(-1) ?? null, commands, speed: 'standard',
    plannedMs: at ?? null, sampleFrame: rec?.frames.at(-1) ?? 'steady', retries, geometry: g,
    audio: { plan: naturalRun?.plan ?? [], measured: rec?.voices ?? [], natural: naturalRun?.voices ?? [] } });
}

const sizes = [[360,640],[390,844],[1280,800]];
const screens = [...sizes.map(pair => [...pair,'standard']), [350,740,'small'],
  ...['safe','scale','reduced','mute'].map(mode => [360,640,mode])];
function* tasks(group) {
  if (group === 'audit') {
    for (const locale of locales) for (const [width,height] of sizes) for (const stateIndex of formal.keys())
      yield { locale, width, height, stateIndex, prefix: '/', mode: 'standard' };
  } else if (group === 'motion') {
    for (const kind of ['cut','block','leak','bell']) for (const pace of ['standard','fast'])
      for (let iteration = 0; iteration < 20; iteration++) yield {
        width: 360, height: 640, mode: 'standard', locale: locales[iteration % 2],
        prefix: iteration % 4 < 2 ? '/' : '/sgstory/', kind, pace, iteration };
  } else {
    for (const [width,height,mode] of group === 'audio' ? screens.slice(0,1) : screens)
      for (const locale of locales) for (const prefix of ['/','/sgstory/'])
        yield { width, height, mode, locale, prefix, edge: prefix === '/' ? 0 : 1 + (screens.findIndex(s => s[0] === width && s[2] === mode) + locales.indexOf(locale)) % 4 };
  }
}

async function execute(origin, sample) {
  const p = await openChromium(process.env.CHROME_BIN ?? process.env.CHROMIUM_BIN ?? 'chromium',
    { url: origin.url, touchPoints: 2 });
  try {
    const build = (await p.command('Browser.getVersion')).product;
    index.build ??= build;
    assert.equal(build, index.build);
    assert.match(build, /Chrome\/144\./);
    await configure(p, sample);
    await ({ flow, touch: inputs, motion, audio, acts, audit })[sample.group](p);
    assert.deepEqual(p.errors, []);
  } finally { await p.close(); }
}

// E1 owns the full physical 47-command/83-tap route, recall, guards,
// shops, endpoints and CAS races. Run unchanged CLI entry points so their
// integrated() parser never sees a feel case or a foreign output directory.
function regressions(group) {
  if (group === 'audio') {
    execFileSync(process.execPath, ['--test', '--test-concurrency=4', 'tests/unit/audio-bus.test.js', 'tests/unit/pantheon-audio.test.js'],
      { stdio: 'inherit' });
    (index.regressions ??= []).push('audio-bus.test.js', 'pantheon-audio.test.js');
  }
  const commands = group === 'flow' ? [['arc-story'],['arc-decision-trust']] :
    group === 'audio' ? [['pantheon-feel','--case=audio']] : [];
  for (const [file, ...argv] of commands) {
    execFileSync(process.execPath, ['tests/browser/' + file + '.mjs', ...argv], {
      stdio: 'inherit', env: { ...process.env, CHROMIUM_BIN: process.env.CHROMIUM_BIN ?? process.env.CHROME_BIN ?? 'chromium' } });
    (index.regressions ??= []).push(file);
  }
}

const origin = await portalOrigin({ cacheControl: 'private, max-age=60' });
try {
  for (const group of args.case ? [args.case] : groups) {
    let i = 0;
    for (const task of tasks(group)) {
      const id = i++;
      if (!selected(args, id)) continue;
      const sample = { group, id, ...task, requests: [], measurements: [], commands: [] };
      const file = group + '-' + id + '.json';
      index.samples.push({ group, id, ...task, file });
      console.log(group, id, task.locale, task.width, task.prefix, task.mode, task.kind ?? formal[task.stateIndex]?.[0] ?? '');
      try { await execute(origin, sample); }
      catch (error) { sample.failure = index.failure = error.stack; throw error; }
      finally { await save(file, sample); }
    }
    if (selected(args, 0)) regressions(group);
  }
  if (args.case === 'audit') {
    const paths = index.images.map(x => x.path);
    assert.equal(new Set(paths).size, args.shard === '0/1' ? 72 : index.samples.length);
    await writeFile(join(out, 'all-72-paths.txt'), paths.map(x => x + '\n').join(''));
  }
  assert.deepEqual(pin(), identity);
  index.passed = true;
} finally {
  await origin.close();
  await save('index.json', index);
}
