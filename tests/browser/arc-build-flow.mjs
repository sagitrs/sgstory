// Run from the repository root. Each shard owns an empty external directory.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import * as api from '../../src/engine/arc-run.js';
import { fixture, FORMAL_STATES } from '../fixtures/arc-build-flow.mjs';
import { key, keyV2, readStory as read, storySnapshot, storyBytes, verifyStoryWrite, project, ready, rootOf, unpack } from '../fixtures/arc-journeys.mjs';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { openChromium } from './chromium.mjs';

const baseSha = 'bb9a479df2e429250ee54b5dc6803269dfb112a0';
const groups = ['route', 'cards', 'legacy', 'quality'];
const prefixes = ['/', '/sgstory/'];
const locales = ['zh-CN', 'en'];
const sizes = [[360, 640], [390, 844], [1280, 800], [350, 740]];
const samples = sizes.flatMap(([width, height]) => locales.map(locale => ({ width, height, locale })));
export const V6 = samples.slice(0, 6);
const modes = ['safe', 'scale', 'combined', 'reduced', 'mute', 'keyboard'];
const matrix = prefixes.flatMap(prefix => samples.flatMap(v =>
  ['standard', ...v.width === 360 ? modes : []].map(mode => ({ ...v, prefix, mode }))));
const formal = FORMAL_STATES.flatMap(state => V6.map(v =>
  ({ ...v, prefix: '/', mode: 'standard', formal: state })));
const sizeOf = s => s.width + 'x' + s.height;
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
const pin = () => [run('git', 'rev-parse', 'HEAD'), run('git', 'rev-parse', 'HEAD^{tree}'), run('git', 'status', '--short')];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n');

export async function configure(p, sample) {
  p.sample = sample;
  p.network = [];
  watch(p, { audit: p.network });
  const { width, height, mode } = sample;
  // Chrome 144 can drop wheel input outside the headless window's backing surface.
  const { windowId } = await p.command('Browser.getWindowForTarget');
  await p.command('Browser.setWindowBounds', { windowId,
    bounds: { width: Math.max(width, 1280) + 120, height: Math.max(height, 844) + 120 } });
  await p.command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  if (['safe', 'combined'].includes(mode)) await p.command('Emulation.setSafeAreaInsetsOverride',
    { insets: { top: 20, bottom: 16, left: 0, right: 0 } });
  if (['scale', 'combined'].includes(mode)) await p.command('Emulation.setEmulatedOSTextScale', { scale: 1.25 });
  if (mode === 'reduced') await p.command('Emulation.setEmulatedMedia',
    { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  return p;
}

function install(k, v2, snapshot, prefs) {
  if (snapshot) {
    localStorage.clear();
    for (const [id, value] of Object.entries(snapshot)) if (value !== null) localStorage.setItem(id, value);
    for (const [id, value] of Object.entries(prefs)) localStorage.setItem(id, value);
  }
  window.arcWrites = [];
  window.storyOperations = [];
  for (const op of ['setItem', 'removeItem', 'clear']) {
    const native = Storage.prototype[op];
    Storage.prototype[op] = function (...args) {
      const id = op === 'clear' ? null : args[0];
      if (this !== localStorage || !(id === null || id === k || id === v2 ||
        id.startsWith(k + '.') || id.startsWith(v2 + '.'))) return native.apply(this, args);
      const before = id === null ? { ...this } : this[id] ?? null;
      const result = native.apply(this, args);
      arcWrites.push([op, args[0]]);
      storyOperations.push({ op, key: id, before, after: id === null ? {} : this[id] ?? null, success: true });
      return result;
    };
  }
}

export { read };
const writes = p => p.evaluate(() => window.arcWrites);
const settle = p => p.evaluate(async () => {
  await document.fonts.ready;
  await Promise.all([...document.images].filter(i => i.checkVisibility() && i.getBoundingClientRect().bottom > 0 &&
    i.getBoundingClientRect().top < innerHeight).map(i => i.decode()));
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
});

export async function load(p, source, opts = {}) {
  // A new document shares Chrome's multi-tap clock with its predecessor.
  // Keep independent resets outside the double-tap window.
  const resetAt = performance.now();
  const f = typeof source === 'string' ? await fixture(source, opts) : source;
  const { locale, prefix, mode } = p.sample;
  const bytes = opts.peer ? null : storyBytes(storySnapshot(f ?? { root: null, parts: [] }));
  if (bytes?.root) project(api, bytes);
  const prefs = { 'sgstory.locale.v1': locale, 'sgstory.combat.pace.v1': opts.pace ?? 'standard',
    ...(mode === 'mute' && { 'sgstory.sound.v1': '0' }), ...opts.prefs };
  await p.command('Page.navigate', { url: 'about:blank' });
  await p.until(() => location.href === 'about:blank');
  const { identifier } = await p.command('Page.addScriptToEvaluateOnNewDocument',
    { source: '(' + install + ')(...' + JSON.stringify([key, keyV2, bytes && storySnapshot(bytes), prefs]) + ')' });
  const url = new URL(prefix + (opts.path ?? 'worlds.html#start'), p.url);
  try {
    await p.command('Page.navigate', { url: url.href });
    await p.until(path => location.pathname === path && document.readyState === 'complete', url.pathname);
  } finally {
    await p.command('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
  await pageReady(p, opts.selector);
  if (p.before && !opts.peer) await delay(Math.max(0, 400 - (performance.now() - resetAt)));
  p.before = bytes ?? await read(p);
  p.revision = p.before.root ? rootOf(p.before).revision : -1;
  p.fixture = f;
  p.steps = [];
  p.writes = [];
  p.measurement = null;
  await unchanged(p);
  return f;
}

async function pageReady(p, selector) {
  const { locale, width, height, mode } = p.sample;
  await ready(p, selector ?? '[data-arc], [data-arc-action], [data-control="end-turn"]');
  if (['scale', 'combined'].includes(mode)) {
    // Chrome leaves the explicit 15px root unchanged under OS scaling.
    await p.command('DOM.enable');
    await p.command('CSS.enable');
    const { frameTree } = await p.command('Page.getFrameTree');
    const sheet = await p.command('CSS.createStyleSheet', { frameId: frameTree.frame.id });
    await p.command('CSS.setStyleSheetText', { ...sheet, text: ':root { font-size: 18.75px !important }' });
  }
  await settle(p);
  assert.deepEqual(await p.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, document.documentElement.lang]),
    [width, height, 1, locale]);
  if (['scale', 'combined'].includes(mode))
    assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).fontSize), '18.75px');
  if (['safe', 'combined'].includes(mode)) assert.deepEqual(await p.evaluate(() => {
    const style = getComputedStyle(document.querySelector('#game'));
    return [style.paddingTop, style.paddingBottom];
  }), ['20px', '16px']);
  if (mode === 'reduced') assert.ok(await p.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
}

// Replay the browser's own persisted slot and check for writes on cold restore.
export async function reload(p, selector) {
  const { identifier } = await p.command('Page.addScriptToEvaluateOnNewDocument',
    { source: '(' + install + ')(...' + JSON.stringify([key, keyV2, null]) + ')' });
  try {
    await p.evaluate(() => { window.arcLeaving = true; });
    await p.command('Page.reload');
    await p.until(() => !window.arcLeaving && document.readyState === 'complete');
  } finally {
    await p.command('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
  await pageReady(p, selector);
  p.writes = [];
  p.measurement = null;
  await unchanged(p);
}

export async function unchanged(p) {
  await p.settled();
  assert.deepEqual(await read(p), p.before);
  assert.deepEqual(await writes(p), p.writes, 'unexpected Story write');
}

export async function committed(p, intent) {
  await p.until((k, v2, r) => {
    const data = localStorage.getItem(v2) ?? localStorage.getItem(k);
    return data && JSON.parse(JSON.parse(data).snapshot).revision > r;
  }, key, keyV2, p.revision);
  await p.settled();
  // The desktop context rail updates on the frame after the bands redraw.
  await p.evaluate(() => new Promise(requestAnimationFrame));
  const bytes = await read(p), log = await writes(p);
  const { revision } = rootOf(bytes);
  assert.equal(revision, p.revision + 1);
  if (bytes.v2 === undefined) {
    assert.deepEqual(log.slice(p.writes.length).filter(([, id]) => id === key), [['setItem', key]]);
  }
  const operations = await p.evaluate(offset => window.storyOperations.slice(offset), p.writes.length);
  p.lastPublication = verifyStoryWrite(p.before, bytes, operations);
  const { state } = project(api, bytes);
  if (revision) {
    const previous = project(api, p.before).state;
    const entries = unpack(bytes), command = entries.at(-1).command;
    assert.deepEqual(entries.slice(0, -1), unpack(p.before));
    const { campaignId, revision: from, ...input } = intent ?? command;
    const bridgeEmbark = intent && !Object.hasOwn(intent, 'cupGameId') &&
      previous.schema === 'worlds/9' && state.schema === 'worlds/10' &&
      input.type === 'VERB' && input.verbId === 'embark' && command.cupGameId === 'kiln-cup-duel/2';
    const quote = api.quoteArc(previous, bridgeEmbark ? { ...input, cupGameId: command.cupGameId } : input);
    assert.deepEqual(command, quote.command, quote.reasonKey);
    assert.deepEqual(state, api.stepArc(previous, command).state);
    p.steps.push(command);
  }
  Object.assign(p, { before: bytes, revision, writes: log, measurement: null });
  return state;
}

// Runs in the page. A scope may narrow checks to primary content, e.g. a
// fixed footer above a deliberately scrollable secondary list.
function geometry({ scope, controls, numbers, labels, allowScroll, scale }) {
  const root = scope ? document.querySelector(scope) : document.querySelector('dialog[open]') ?? document.body;
  if (!root) throw Error('Missing measurement scope ' + scope);
  const shown = e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const errors = [], hits = [], clip = [], rects = [], text = [], scroll = [];
  const seen = new Set();
  if (!allowScroll && (scrollX || scrollY)) errors.push(['document', scrollX, scrollY]);
  function check(r, e, label) {
    let left = 0, top = 0, right = innerWidth, bottom = innerHeight;
    for (let n = e; n; n = n.parentElement) {
      const s = getComputedStyle(n), b = n.getBoundingClientRect();
      if (!seen.has(n)) {
        seen.add(n);
        const data = [n.id || n.className || n.tagName, n.scrollTop, n.scrollLeft, n.scrollWidth, n.clientWidth];
        scroll.push(data);
        if ((!allowScroll && (n.scrollTop || n.scrollLeft)) || (n.clientWidth && n.scrollWidth > n.clientWidth))
          errors.push(['scroll', data]);
      }
      if (s.overflowX !== 'visible') {
        left = Math.max(left, b.left + n.clientLeft);
        right = Math.min(right, b.left + n.clientLeft + n.clientWidth);
      }
      if (s.overflowY !== 'visible') {
        top = Math.max(top, b.top + n.clientTop);
        bottom = Math.min(bottom, b.top + n.clientTop + n.clientHeight);
      }
    }
    clip.push({ label, left, top, right, bottom });
    if (r.left < left - .5 || r.right > right + .5 || r.top < top - .5 || r.bottom > bottom + .5)
      errors.push(['clip', label, r.toJSON(), clip.at(-1)]);
  }
  for (const e of [root, ...root.querySelectorAll(controls)]) {
    if (!e.matches(controls) || !shown(e)) continue;
    const r = e.getBoundingClientRect(), id = e.dataset.arcAction ?? e.dataset.control ?? (e.id || e.innerText);
    check(r, e.parentElement, id);
    rects.push({ id, ...r.toJSON() });
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const points = [x, r.left + 3, r.right - 3].flatMap(a => [y, r.top + 3, r.bottom - 3]
      .map(b => ({ x: a, y: b, hit: e.contains(document.elementFromPoint(a, b)) })));
    hits.push({ id, points });
    if (r.width < 44 || r.height < 44 || points.some(pt => !pt.hit)) errors.push(['target', id, points]);
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    const e = n.parentElement, value = n.textContent.trim();
    if (!value || !shown(e) || e.closest('svg,script,style,.sr-only,[hidden],.visually-hidden')) continue;
    const size = parseFloat(getComputedStyle(e).fontSize);
    if (/\d/.test(value) && e.closest(numbers) && (size < 14 || size > 16 * scale)) errors.push(['number', value, size]);
    if (e.closest(labels) && size < 12) errors.push(['label', value, size]);
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) if (r.width && r.height) {
      check(r, e, value);
      text.push({ value, size, rect: r.toJSON() });
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      if (!hit || !(e.contains(hit) || hit.contains(e))) errors.push(['occluded', value]);
    }
  }
  if (!text.length && !rects.length) errors.push(['empty scope']);
  return { errors, hits, rects, text, scroll, clip, focus: document.activeElement.outerHTML.split('>')[0] };
}

const controls = 'button,a[href],input,select,textarea,[role=button]';
export async function measure(p, state, opts = {}) {
  await settle(p);
  const options = { controls, numbers: '.cost,.energy,.vitals,.intent,[data-number],strong,b', labels: '*',
    scale: ['scale', 'combined'].includes(p.sample.mode) ? 1.25 : 1, ...opts };
  const result = await p.evaluate(geometry, options);
  assert.deepEqual(result.errors, [], String(state) + ' ' + JSON.stringify(result.errors.slice(0, 4)));
  p.measurement = { state, ...result };
  if (opts.hold ?? true) {
    const count = result.rects.length;
    p.measurement.holds = [];
    for (let index = 0; index < count; index++)
      p.measurement.holds.push(await press(p, options.controls, { scope: options.scope, index, cancel: true }));
  }
  return p.measurement;
}

async function point(p, target, { scope, index = 0, edge = 0 } = {}) {
  if (typeof target !== 'string') return target;
  return p.evaluate((selector, scope, index, edge) => {
    const root = scope ? document.querySelector(scope) : document.querySelector('dialog[open]') ?? document.body;
    const e = [root, ...root.querySelectorAll(selector)].filter(n => n.matches(selector) &&
      n.checkVisibility({ opacityProperty: true, visibilityProperty: true }))[index];
    if (!e) throw Error('Missing target ' + selector);
    const r = e.getBoundingClientRect();
    const x = [r.x + r.width / 2, r.left + 3, r.right - 3][Math.floor(edge / 3)];
    const y = [r.y + r.height / 2, r.top + 3, r.bottom - 3][edge % 3];
    if (!e.contains(document.elementFromPoint(x, y))) throw Error('Obscured target ' + selector);
    return { x, y };
  }, target, scope, index, edge);
}

async function boxes(selector, hold = false) {
  const read = () => [...document.querySelectorAll(selector)].filter(e => e.checkVisibility()).map(e => {
    const { x, y, width, height } = e.getBoundingClientRect();
    return [x, y, width, height];
  });
  if (!hold) return read();
  const frames = [read()];
  for (let i = 0; i < 2; i++) {
    await new Promise(requestAnimationFrame);
    frames.push(read());
  }
  return frames;
}

const touch = (p, type, pt) => p.command('Input.dispatchTouchEvent', { type, touchPoints: pt ? [pt] : [] });
const mouse = (p, type, pt, buttons) => p.command('Input.dispatchMouseEvent',
  { type, ...pt, button: 'left', buttons, clickCount: 1 });

export async function press(p, selector, opts = {}) {
  const { desktop = p.sample.width >= 600, cancel = false, group = controls } = opts;
  const pt = await point(p, selector, opts);
  if (desktop) await mouse(p, 'mouseMoved', pt, 0);
  const before = await p.evaluate(boxes, group);
  await (desktop ? mouse(p, 'mousePressed', pt, 1) : touch(p, 'touchStart', pt));
  try {
    const frames = await p.evaluate(boxes, group, true);
    frames.push(await p.evaluate(boxes, group));
    for (const frame of frames) assert.deepEqual(frame, before, 'pressed control moved ' + selector);
    return { pt, before, frames };
  } finally {
    if (!desktop) await touch(p, cancel ? 'touchCancel' : 'touchEnd');
    else {
      const end = cancel ? { x: -1, y: p.sample.height + 1 } : pt;
      if (cancel) await mouse(p, 'mouseMoved', end, 1);
      await mouse(p, 'mouseReleased', end, 0);
    }
  }
}
export const tap = (p, selector, opts) => press(p, selector, { ...opts, desktop: false });
export async function keyboard(p, key, { shift = false, repeat = false } = {}) {
  const codes = { Tab: 9, Enter: 13, Escape: 27, Space: 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
  const code = key.length === 1 ? (/\d/.test(key) ? 'Digit' : 'Key') + key.toUpperCase() : key;
  const event = { code, key: key === 'Space' ? ' ' : key, modifiers: shift ? 8 : 0,
    windowsVirtualKeyCode: codes[key] ?? key.toUpperCase().charCodeAt(0) };
  const text = key === 'Enter' ? '\r' : event.key.length === 1 ? event.key : '';
  const down = { ...event, type: text ? 'keyDown' : 'rawKeyDown', text };
  await p.command('Input.dispatchKeyEvent', down);
  if (repeat) await p.command('Input.dispatchKeyEvent', { ...down, autoRepeat: true });
  await p.command('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
}

export async function drag(p, from, to, { cancel = false, desktop = false } = {}) {
  const a = await point(p, from), b = await point(p, to);
  await (desktop ? mouse(p, 'mousePressed', a, 1) : touch(p, 'touchStart', a));
  for (let i = 1; i <= 6; i++) {
    const pt = { x: a.x + (b.x - a.x) * i / 6, y: a.y + (b.y - a.y) * i / 6 };
    await (desktop ? mouse(p, 'mouseMoved', pt, 1) : touch(p, 'touchMove', pt));
  }
  if (desktop) await mouse(p, 'mouseReleased', cancel ? { x: -1, y: -1 } : b, 0);
  else await touch(p, cancel ? 'touchCancel' : 'touchEnd');
}

const imagePath = (h, v, id) => join(h.out, h.candidateSha, 'E3', v.locale, sizeOf(v), id + '.png');

async function renderedFonts(p) {
  await p.command('DOM.enable');
  await p.command('CSS.enable');
  const { root } = await p.command('DOM.getDocument', { depth: -1 });
  const nodes = [];
  function visit(node) {
    if (node.children?.some(child => child.nodeType === 3 && child.nodeValue.trim())) nodes.push(node.nodeId);
    node.children?.forEach(visit);
  }
  visit(root);
  const usage = await Promise.all(nodes.map(nodeId => p.command('CSS.getPlatformFontsForNode', { nodeId })));
  const fonts = [...new Set(usage.flatMap(u => u.fonts.map(font => font.familyName)))];
  assert.ok(fonts.length, 'no rendered font evidence');
  return { system: run('fc-match', '-f', '%{family} %{file}', 'sans-serif:lang=' + p.sample.locale), rendered: fonts };
}

async function decode(p, path) {
  const bytes = await readFile(path);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(bytes.subarray(-8, -4).toString(), 'IEND');
  const size = await p.evaluate(async data => {
    const blob = new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: 'image/png' });
    const bitmap = await createImageBitmap(blob);
    const size = [blob.size, bitmap.width, bitmap.height];
    bitmap.close();
    return size;
  }, bytes.toString('base64'));
  assert.deepEqual(size, [bytes.length, p.sample.width, p.sample.height]);
  return hash(bytes);
}

export async function capture(p, id, meta = {}) {
  const h = p.harness, v = p.sample, state = v.formal;
  assert.equal(state?.id, id, 'capture must match scheduled audit state');
  assert.ok(state);
  const f = await fixture(id);
  assert.equal(p.fixture?.root, f.root, 'wrong installed prefix');
  assert.equal(p.revision, state.captureRevision);
  await unchanged(p);
  if (state.captureRevision !== state.revision) {
    const expected = await fixture(state.name, { revision: state.captureRevision });
    assert.deepEqual(unpack(p.before), unpack(expected), 'wrong interaction sequence');
  }
  const pace = await p.evaluate(() => localStorage.getItem('sgstory.combat.pace.v1'));
  assert.equal(pace, 'standard');
  assert.equal(meta.frameMs ?? null, state.frameMs);
  assert.equal(h.records.some(r => r.id === id && r.locale === v.locale && r.size === sizeOf(v)), false);
  const g = meta.measurement ?? p.measurement ?? await measure(p, id, { hold: false });
  assert.deepEqual(g.errors, []);
  const path = imagePath(h, v, id);
  await mkdir(dirname(path), { recursive: true });
  await p.shot(path);
  const sha256 = await decode(p, path);
  assert.ok(!h.records.some(r => r.sha256 === sha256), 'duplicate PNG ' + id);
  const { candidateSha, tree, buildId, chrome } = h;
  const { prefix, locale } = v;
  const { seed, seedType, job } = f;
  const { text, clip, rects, hits, scroll, focus } = g;
  const record = { id, owner: state.owner, sha256, baseSha, candidateSha, tree, buildId, chrome,
    font: await renderedFonts(p), dpr: 1, prefix, locale, size: sizeOf(v), seed, seedType, job,
    steps: meta.steps ?? [...f.commands, ...p.steps], revision: p.revision, pace, frameMs: state.frameMs,
    text, clip, rects, hits, scroll, focus, before: meta.before ?? f.summary,
    after: meta.after ?? project(api, p.before).view, network: [...p.network], audio: meta.audio ?? [],
    reviewer: meta.reviewer ?? null, status: meta.status ?? 'pending' };
  h.records.push(record);
  return record;
}

async function indexAudit(h, scheduled) {
  const paths = scheduled.map(v => imagePath(h, v, v.formal.id));
  const unique = new Set();
  assert.equal(h.records.length, paths.length);
  for (const [i, record] of h.records.entries()) {
    const path = paths[i];
    assert.equal(path, join(h.out, h.candidateSha, 'E3', record.locale, record.size, record.id + '.png'));
    assert.equal(hash(await readFile(path)), record.sha256);
    unique.add(record.sha256);
  }
  assert.equal(unique.size, paths.length);
  const files = await readdir(h.out, { recursive: true });
  assert.deepEqual(files.filter(file => file.endsWith('.png')).sort(), paths.map(path => relative(h.out, path)).sort());
  if (h.shard === '0/1') assert.equal(new Set(paths).size, 72);
  for (const dir of new Set(paths.map(dirname))) {
    const subset = h.records.filter((_, i) => dirname(paths[i]) === dir);
    assert.deepEqual((await readdir(dir)).sort(), subset.map(r => r.id + '.png').sort());
    await json(join(dir, 'index.json'), subset);
  }
  await writeFile(join(h.out, 'all-72-paths.txt'), paths.map(path => path + '\n').join(''));
}

async function runner(caseId) {
  const file = './arc-flow-' + (caseId === 'audit' ? 'quality' : caseId) + '.mjs';
  const url = new URL(file, import.meta.url);
  try { await access(url); }
  catch (error) {
    if (error.code === 'ENOENT') throw Error('Missing Wave 1 module for ' + caseId + ': tests/browser/' + file.slice(2));
    throw error;
  }
  const mod = await import(url);
  assert.equal(typeof mod.run, 'function', file + ' must export run(h, { caseId, fixture, measure, capture })');
  return mod.run;
}

// E4 moved keepsakes into Camp’s Archive disclosure. The legacy journey
// revisits the opener after filing, cold reload and BFCache restoration.
function legacyCamp(p) {
  const until = p.until;
  const opener = '[data-arc-local="memory-open"]';
  const archive = '[data-camp-disclosure="archive"]';
  p.until = async (check, ...args) => {
    const [selector] = args;
    if (selector === opener) {
      await until(s => !!document.querySelector(s), opener);
      if (await p.evaluate(s => !!document.querySelector(s + ':not([open])'), archive)) {
        const summary = archive + ' > summary';
        await p.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), summary);
        await settle(p);
        await press(p, summary);
      }
    }
    await until(check, ...args);
    if (selector === opener || selector === '[data-control="camp-portal"]') {
      await p.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), selector);
      await settle(p);
    }
  };
}

// One call per selected sample. Audit samples have exactly one .formal state.
// A new browser owns the profile. peer() is the explicit same-storage exception.
export async function execute(h, origin, sample, caseId, groupRun) {
  const p = await openChromium(process.env.FULL ?? process.env.CHROME_BIN ?? process.env.CHROMIUM_BIN ?? 'chromium',
    { url: origin.url, touchPoints: 2 });
  const pages = [p];
  try {
    const chrome = (await p.command('Browser.getVersion')).product;
    assert.match(chrome, /Chrome\/144\./);
    h.chrome ??= chrome;
    assert.equal(chrome, h.chrome);
    const peer = async () => {
      const page = await p.newPage();
      pages.push(page);
      return configure(page, sample);
    };
    await configure(p, sample);
    if (caseId === 'legacy') legacyCamp(p);
    const ctx = { ...h, p, sample, peer, origin, V6, prefixes, matrix, FORMAL_STATES,
      press, tap, drag, keyboard, load, reload, read, committed, unchanged, settle, point };
    p.harness = ctx;
    const count = h.records.length;
    await groupRun(ctx, { caseId, fixture, measure, capture });
    assert.ok(p.network.length, 'group returned without a browser journey');
    assert.equal(h.records.length - count, caseId === 'audit' ? 1 : 0);
    for (const page of pages) assert.deepEqual(page.errors, []);
  } finally {
    await p.close();
  }
}

async function main() {
  const { values: args } = parseArgs({ options: {
    out: { type: 'string' }, case: { type: 'string' }, shard: { type: 'string', default: '0/1' },
  } });
  const match = /^(\d+)\/(\d+)$/.exec(args.shard);
  assert.ok(args.out && (args.case === undefined || [...groups, 'audit'].includes(args.case)) &&
    match && Number.isSafeInteger(+match[2]) && +match[1] < +match[2],
  'usage: --out <empty external directory> [--case=route|cards|legacy|quality|audit] [--shard=i/n]');
  const shard = +match[1] + '/' + +match[2];
  const repo = await realpath('.');
  assert.ok(relative(repo, resolve(args.out)).startsWith('../'), 'output must be external');
  await mkdir(args.out, { recursive: true });
  const out = await realpath(args.out);
  assert.ok(relative(repo, out).startsWith('../'), 'output must be external');
  assert.deepEqual(await readdir(out), [], 'output must be empty');
  const identity = pin();
  const [candidateSha, tree, dirty] = identity;
  if (args.case === 'audit') assert.equal(dirty, '', 'audit requires a clean tree');
  const h = { out, outDir: out, shard, baseSha, candidateSha, tree, buildId: process.env.BUILD_ID ?? candidateSha, records: [] };
  const reports = [];
  let origin;
  try {
    for (const caseId of args.case ? [args.case] : groups) {
      const all = caseId === 'audit' ? formal : matrix;
      const selected = all.filter((_, i) => i % +match[2] === +match[1]);
      const report = { caseId, shard, expected: selected.length, run: 0, skipped: all.length - selected.length, errors: 0 };
      reports.push(report);
      try {
        const groupRun = await runner(caseId);
        origin ??= await portalOrigin({ cacheControl: 'private, max-age=60' });
        for (const sample of selected) {
          report.run++;
          report.current = sample;
          await execute(h, origin, sample, caseId, groupRun);
          delete report.current;
        }
        if (caseId === 'audit') await indexAudit(h, selected);
      } catch (error) {
        report.errors++;
        report.skipped += report.expected - report.run;
        report.error = error.message;
        throw error;
      } finally {
        console.log(JSON.stringify(report));
      }
    }
    assert.deepEqual(pin(), identity, 'candidate changed during run');
  } finally {
    await origin?.close();
    await json(join(out, 'index.json'), args.case === 'audit' ? h.records : reports);
    await json(join(out, 'shards.json'), reports);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
