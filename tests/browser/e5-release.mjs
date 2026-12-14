import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { observeTurns } from './r3-races.mjs';
import * as driver from '../fixtures/e5-driver.mjs';
import { host, wait, holdAdmission, unlock, pending } from '../fixtures/e4-switch.mjs';
import { action, control, end, key, keyV2, readStory, storySnapshot, storyWitness, verifyStoryWrite } from '../fixtures/arc-journeys.mjs';
import { locked, successor } from '../fixtures/e5-story.mjs';
import { attest, baseline, cinema, cup, custom, customV2, digest, graph, matrix, races, retained } from '../fixtures/e5-release.mjs';
import { fixtureUtf8 } from '../fixtures/e5-bytes.js';
import { isCacheReply } from '../../src/ui/cache-protocol.js';

const settings = '[data-control=open-settings],[data-control=settings]';
const camp = control('camp-portal'), editor = control('resume-custom');
const lock = control('pantheon-lock'), slots = '[data-cup-slot="0"]';
const ready = (p, selector) => p.until(s => !!document.querySelector(s) &&
  !document.querySelector('#game[data-save-pending]'), selector);
async function click(p, selector) {
  await ready(p, selector);
  await p.evaluate(s => document.querySelector(s).click(), selector);
}
const pinOf = p => p.evaluate(() => __SG_RELEASE__.buildId);
const foreground = p => p.command('Page.bringToFront');

function observe(worker) {
  if (!worker) Object.defineProperty(navigator, 'serviceWorker', { value: undefined });
  const trace = window.switchTrace = { restored: false, reads: [], replies: [] };
  addEventListener('pageshow', e => { trace.restored = e.persisted; });
  const get = Storage.prototype.getItem;
  Storage.prototype.getItem = function(k) {
    if (this === localStorage) trace.reads.push(k);
    return get.call(this, k);
  };
  const ports = new WeakMap();
  window.MessageChannel = class extends MessageChannel {
    constructor() { super(); ports.set(this.port2, this.port1); }
  };
  const post = ServiceWorker.prototype.postMessage;
  ServiceWorker.prototype.postMessage = function(message, transfer) {
    ports.get(transfer?.[0])?.addEventListener('message', e => trace.replies.push([message, e.data]));
    return post.call(this, message, transfer);
  };
}

async function tab(ctx, p, worker = true) {
  await driver.configure(p, { width: 1280, height: 800, locale: 'en' });
  const store = await driver.monitor(p);
  ctx.stores.push(store);
  const requests = new Map();
  const tab = ctx.stores.length;
  p.on('Network.requestWillBeSent', ({ requestId, loaderId, type, request, documentURL }) => {
    const row = { tab, loaderId, type, route: documentURL, operation: ctx.operation, url: request.url,
      phase: request.headers['X-Sgstory-Verify'] ? 'verify' : type === 'Fetch' ? 'metadata' : 'execute' };
    ctx.browser.push(row);
    requests.set(requestId, row);
  });
  p.on('Network.requestServedFromCache', ({ requestId }) => {
    if (requests.has(requestId)) requests.get(requestId).cache = true;
  });
  p.on('Network.responseReceived', ({ requestId, response: r }) => {
    const row = requests.get(requestId);
    if (row) Object.assign(row, { status: r.status, worker: r.fromServiceWorker, cache: row.cache || r.fromDiskCache,
      hash: (r.headers.etag ?? r.headers.ETag)?.replaceAll('"', ''), bytes: r.headers['content-length'] });
  });
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: '(' + observe + ')(' + worker + ')' });
  return Object.assign(p, { store, tab });
}

async function profile(h, prefix, name, a, b, worker, test, edge = false) {
  let barrier, p;
  const origin = await h.releaseOrigin({ a, b, edge, async beforeRequest(row) {
    if (barrier?.match(row)) { barrier.hit = true; await barrier.pause.promise; }
  } });
  const ctx = { origin, prefix, base: new URL(prefix, origin.url).href, browser: [], stores: [], events: [],
    operation: name, block(match) {
      const gate = barrier = { match, pause: Promise.withResolvers() };
      return { arrived: () => wait(() => gate.hit, 'delayed request', 5000),
        release() { gate.pause.resolve(); barrier = null; } };
    } };
  try {
    p = await h.openChromium(h.binary, { url: ctx.base });
    await tab(ctx, p, worker);
    await test(ctx, p);
    return { name, chrome: p.version, requests: ctx.browser.length, events: ctx.events };
  } finally {
    barrier?.pause.resolve();
    await p?.close();
    await origin.close();
    if (h.out) await writeFile(join(h.out, 'release-' + (prefix === '/' ? 'root' : 'sub') + '-' + name + '.json'),
      JSON.stringify({ browser: ctx.browser, origin: origin.requests, events: ctx.events }));
  }
}

async function navigate(p, url) {
  const old = await p.evaluate(() => performance.timeOrigin);
  if (url) await p.command('Page.navigate', { url });
  else await p.command('Page.reload');
  await p.until(t => performance.timeOrigin !== t && document.readyState === 'complete', old);
}

async function open(ctx, p, pin, mode, selector, path = pin.path(mode)) {
  const mark = ctx.browser.length;
  await navigate(p, path && ctx.base + path);
  await ready(p, selector);
  assert.equal(await pinOf(p), pin.buildId);
  assert.equal(await p.evaluate(() => history.state.pin), pin.buildId);
  const rows = ctx.browser.slice(mark).filter(r => r.tab === p.tab && r.phase === 'execute');
  assert.ok(rows.some(r => r.type === 'Document'));
  for (const row of rows) {
    if (!/^https?:/.test(row.url)) continue;
    if (row.url === new URL('/favicon.ico', ctx.base).href) continue;
    assert.ok(row.url.startsWith(ctx.base), row.url);
    const file = row.type === 'Document' ? pin.path(mode) : row.url.slice(ctx.base.length);
    if (file === 'sw.js' || file === 'favicon.ico') continue;
    assert.ok(pin.hashes.has(file), 'Foreign resource ' + file);
    row.buildId = pin.buildId;
    if (row.status === 200 && row.hash) assert.equal(row.hash, pin.hashes.get(file), file);
  }
  return rows;
}

async function install(ctx, p, disk) {
  await navigate(p, ctx.base + 'version.json');
  await p.evaluate(values => {
    for (const k of Object.keys(localStorage)) if (/^sgstory\.(worlds|custom|tavern)\./.test(k)) localStorage.removeItem(k);
    localStorage.setItem('sgstory.locale.v1', 'en');
    localStorage.setItem('sgstory.endTurnGuard.v1', '0');
    for (const [k, v] of Object.entries(values)) if (v !== null) localStorage.setItem(k, v);
  }, disk);
}

async function prepare(ctx, p, keys) {
  await p.until(() => switchTrace.replies.some(([, r]) => r.op === 'PIN' && r.ok));
  await host(p);
  const result = await p.evaluate(async keys => {
    const api = window.runAPI = switchTrace.controller.offline;
    if (keys) api.setRun(keys);
    const ok = await api.prepare({ userInitiated: true });
    await new Promise(resolve => setTimeout(resolve, 0));
    return { ok, state: api.state, replies: switchTrace.replies.slice(-3) };
  }, keys);
  assert.ok(result.ok && result.state.available, JSON.stringify(result));
  assert.deepEqual(result.replies.map(([, r]) => r.op), ['PIN', 'PREPARE', 'VERIFY']);
  for (const [req, res] of result.replies) assert.ok(isCacheReply(res, req) && res.ok && res.controlled);
  const [, last] = result.replies.at(-1);
  assert.ok(last.expectedCount && last.expectedCount === last.verifiedCount);
  assert.equal(last.buildId, await pinOf(p));
  ctx.events.push(last);
  return result.state;
}

async function disconnected(ctx, p, pin, test) {
  const paths = ['', 'sw.js', 'version.json', 'index.html', 'worlds.html', 'custom.html', 'tavern.html', ...pin.hashes.keys()];
  const restore = paths.map(path => ctx.origin.fault(ctx.prefix + path, 'drop', { times: Infinity }));
  const network = offline => p.command('Network.emulateNetworkConditions',
    { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await network(true);
  try { await test(); } finally { await network(false); restore.forEach(clear => clear()); }
}

async function retainedProbe(ctx, p, old, version, candidate) {
  const disk = retained(version);
  const { [keyV2]: story, [customV2]: sandbox, ...legacy } = disk;
  await install(ctx, p, legacy);
  const peer = await tab(ctx, await p.newPage());
  const checks = [[p, 'worlds', camp, key, '#camp'], [peer, 'custom', editor, custom, '#sandbox']];
  for (const [page, mode, selector, , hash] of checks) {
    await foreground(page);
    await open(ctx, page, old, mode, selector, mode + '.html' + hash);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  }
  const warmMarks = ctx.stores.map(store => store.writes.length);
  await peer.evaluate(values => {
    for (const [k, v] of Object.entries(values)) localStorage.setItem(k, v);
  }, { [keyV2]: story, [customV2]: sandbox });
  await p.until((k, v) => localStorage.getItem(k) === v, customV2, sandbox);
  const expected = await p.store.snapshot();
  for (const [k, v] of Object.entries(disk)) assert.equal(expected[k], v);
  p.store.isolated([], warmMarks[0]);
  peer.store.isolated([keyV2, customV2], warmMarks[1]);
  for (const k of [keyV2, customV2]) assert.equal(peer.store.count(k, warmMarks[1]), 1);
  const marks = ctx.stores.map(store => store.writes.length);
  async function check(label, page, changed) {
    const after = await page.store.snapshot();
    for (const [i, store] of ctx.stores.entries()) {
      store.isolated(changed && store === page.store ? [changed] : [], marks[i]);
      if (changed && store === page.store) assert.equal(store.count(changed, marks[i]), 1);
      marks[i] = store.writes.length;
    }
    if (changed) {
      assert.notEqual(after[changed], expected[changed]);
      const root = JSON.parse(JSON.parse(after[changed]).snapshot);
      assert.equal(root.schema, changed === key ? 'worlds/9' : 'custom/3');
      assert.equal(root.revision, 0);
      expected[changed] = after[changed];
    }
    assert.deepEqual(after, expected);
    ctx.events.push({ label, changed, outcome: after[changed], hashes: Object.fromEntries(
      Object.entries(after).map(([k, v]) => [k, v && digest(v)])) });
  }
  for (const [page, mode, selector, slot, hash] of checks) {
    const guard = label => check(mode + '-' + label, page);
    await foreground(page);
    await ready(page, selector);
    assert.equal(await pinOf(page), baseline);
    await guard('warm');
    await open(ctx, page, old, mode, selector, null);
    await guard('cold');
    await page.until(() => switchTrace.replies.some(([, r]) => r.op === 'VERIFY'));
    await navigate(page, ctx.base + 'version.json');
    await guard('away');
    await page.evaluate(() => history.back());
    await page.until(() => window.switchTrace?.restored);
    await ready(page, selector);
    await guard('persisted');
    await open(ctx, page, old, mode, selector, old.path(mode) + hash);
    await guard('immutable');
    await prepare(ctx, page, mode === 'worlds' ? ['worlds', 'story-current'] : ['custom', 'sandbox-editor']);
    await cacheProof(ctx, page, old);
    await guard('prepare');
    await disconnected(ctx, page, old, async () => {
      const rows = await open(ctx, page, old, mode, selector, null);
      assert.ok(rows.some(r => r.type === 'Document' && r.worker));
      await guard('offline');
    });
    for (const step of mode === 'worlds' ? [settings, control('new-campaign')] : [control('start-custom')]) {
      await click(page, step);
      await guard(step);
    }
    const confirm = control(mode === 'worlds' ? 'replace-warrior' : 'confirm-custom');
    await ready(page, 'dialog[open] ' + confirm);
    await page.tap('dialog[open] ' + confirm);
    await page.until((k, old) => localStorage.getItem(k) !== old, slot, disk[slot]);
    await page.settled();
    await check(mode + '-confirmed-replace', page, slot);
  }
  if (candidate) {
    ctx.origin.switchTo('B');
    await advance(ctx, p, candidate, version);
    await foreground(peer);
    assert.equal(await pinOf(peer), baseline);
    const final = await p.store.snapshot();
    await peer.until((k, v) => localStorage.getItem(k) === v, customV2, final[customV2]);
    assert.deepEqual(await peer.store.snapshot(), final);
    peer.store.isolated([], marks[1]);
  }
}

async function stepCustom(p, version) {
  const before = await p.store.snapshot(), since = p.store.writes.length;
  const snapshot = stage => fixtureUtf8('custom' + version + '-new-' + stage + '.snapshot');
  assert.equal(JSON.parse(before[customV2]).snapshot, snapshot('open'));
  await click(p, lock);
  await ready(p, slots);
  const after = await p.store.snapshot();
  assert.equal(JSON.parse(after[customV2]).snapshot, snapshot('r1'));
  assert.notEqual(JSON.parse(after[customV2]).revision, JSON.parse(before[customV2]).revision);
  assert.deepEqual(after, { ...before, [customV2]: after[customV2] });
  p.store.isolated([customV2], since);
  assert.equal(p.store.count(customV2, since), 1);
  return after;
}

async function advance(ctx, p, pin, version) {
  await foreground(p);
  const initial = await p.store.snapshot(), since = p.store.writes.length;
  await open(ctx, p, pin, 'worlds', action('journey'));
  assert.deepEqual(await p.store.snapshot(), initial);
  p.store.isolated([], since);
  const before = await readStory(p);
  for (const id of ['journey', 'recall', 'confirm-recall']) await click(p, action(id));
  await p.until((k, old) => localStorage.getItem(k) !== old, keyV2, before.root);
  await p.settled();
  const after = await readStory(p);
  const proof = verifyStoryWrite(before, after, p.store.writes.slice(since));
  assert.equal(proof.after.pages.length, 3);
  const { state, command } = successor(before, after);
  assert.equal(command.verbId === 'recall' || command.type === 'RETURN', true);
  assert.deepEqual([state.revision, state.meta.toleranceXP], [161, 2]);
  const expected = { ...initial, ...storySnapshot(after) };
  await open(ctx, p, pin, 'worlds', camp, null);
  await open(ctx, p, pin, 'custom', lock);
  assert.deepEqual(await p.store.snapshot(), expected);
  const final = await stepCustom(p, version);
  await open(ctx, p, pin, 'custom', slots, null);
  assert.deepEqual(await p.store.snapshot(), final);
  ctx.events.push({ advanced: version, buildId: pin.buildId, story: proof.after.sha256, custom: digest(final[customV2]) });
}

function screen({ mode, names: [name], scene, active }) {
  const classic = /^(arc9|custom[34])|classic/.test(name);
  const table = classic ? 'cup' : 'pantheon';
  if (mode === 'tavern') return active ? control('tavern-resume') : '.tavern-lobby:not(:has(.tavern-notice))';
  if (mode === 'custom') return '[data-testid="' + table + (name.includes('done') ? '-receipt' : '-table') + '"]';
  return { map: action('journey'), camp, fight: end, reward: '[data-arc-choice-key="draft/-/-"]',
    event: '[data-arc-choice-key^="mg-start/kiln-cup-duel"]', minigame: '[data-testid="' + table + '-table"]' }[scene];
}

async function reader(ctx, p, pin) {
  const names = new Set();
  for (const row of matrix()) {
    ctx.operation = row.names[0];
    await install(ctx, p, row.disk);
    const since = p.store.writes.length, before = await p.store.snapshot();
    for (const [k, v] of Object.entries(row.disk)) assert.equal(before[k], v);
    await open(ctx, p, pin, row.mode, screen(row));
    if (row.active) {
      await click(p, control('tavern-resume'));
      await ready(p, row.active.endsWith('/2') ? '[data-testid=pantheon-table]' : '[data-testid=cup-table]');
    } else if (row.mode === 'tavern') {
      await navigate(p, ctx.base + 'version.json');
      await open(ctx, p, pin, 'tavern', '[data-testid$="-receipt"]', pin.path('tavern') + '#receipt');
    }
    p.store.isolated([], since);
    assert.deepEqual(await p.store.snapshot(), before);
    if (row.names[0] === 'arc10-claim.raw') {
      await click(p, control('pantheon-gold'));
      await ready(p, action('journey'));
      const done = await readStory(p);
      assert.deepEqual(storySnapshot(done), storySnapshot(locked('10-done')));
      const { receipts } = successor(locked('10-claim'), done);
      assert.deepEqual(receipts, JSON.parse(fixtureUtf8('arc10-done.receipts')));
      verifyStoryWrite(locked('10-claim'), done, p.store.writes.slice(since));
    }
    ctx.events.push({ replay: row.names, buildId: pin.buildId });
    row.names.forEach(name => names.add(name));
  }
  const advanced = [];
  for (const version of [5, 6]) {
    await install(ctx, p, retained(version));
    await advance(ctx, p, pin, version);
    if (version === 5) advanced.push('worlds/10');
    advanced.push('custom/' + version);
  }
  return attest(pin, { buildId: await pinOf(p), manifestSha256: pin.manifestSha256, names, advanced });
}

async function race(ctx, p, old, live, sample) {
  await install(ctx, p, sample.before);
  const peer = await tab(ctx, await p.newPage(), false);
  const pages = [p, peer];
  for (const [i, page] of pages.entries()) {
    await foreground(page);
    await open(ctx, page, [old, live][i], 'worlds', camp);
    for (const button of [camp, '[data-hamlet-destination=chronicle][data-destination="tower:21"]',
      control('hamlet-review')]) await click(page, button);
    await ready(page, control('hamlet-depart'));
    assert.deepEqual(storySnapshot(await readStory(page)), sample.before);
  }
  const [winner, loser] = sample.name === 'legacy-first' ? pages : [peer, p];
  const mark = winner.store.writes.length, other = loser.store.writes.length;
  // Both hosts wait for a readonly admission before opening the writer.
  // Park only delivery of the loser's completed admission. Real IDB requests,
  // transaction boundaries, metadata and publication remain untouched.
  for (const page of pages) await observeTurns(page, false, key);
  await loser.evaluate(() => {
    const proto = IDBTransaction.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'oncomplete');
    Object.defineProperty(proto, 'oncomplete', { ...descriptor, set(handler) {
      if (this.db.name !== 'sgstory.save-coordinator' || this.mode !== 'readonly')
        return descriptor.set.call(this, handler);
      Object.defineProperty(proto, 'oncomplete', descriptor);
      descriptor.set.call(this, event => { window.resumeAdmission = () => handler.call(this, event); });
    } });
  });
  await click(loser, control('hamlet-depart'));
  await pending(loser);
  await loser.until(() => !!window.resumeAdmission);
  assert.deepEqual(storySnapshot(await readStory(p)), sample.before);
  await click(winner, control('hamlet-depart'));
  await winner.until((k, raw) => localStorage.getItem(k) === raw,
    winner === p ? key : keyV2, sample.expected[winner === p ? key : keyV2]);
  await winner.settled();
  await loser.evaluate(() => window.resumeAdmission());
  await ready(loser, '.save-conflict[open]');
  await winner.settled();
  const after = await readStory(winner);
  for (const page of pages) assert.deepEqual(storySnapshot(await readStory(page)), sample.expected);
  loser.store.isolated([], other);
  verifyStoryWrite(storyWitness(sample.before), after, winner.store.writes.slice(mark));
  const { state, command } = successor(storyWitness(sample.before), after);
  assert.equal(state.revision, 66);
  assert.equal(command.verbId, 'embark');
  const [won, lost] = await Promise.all([winner, loser].map(page => page.evaluate(() => window.race)));
  assert.equal(won.afterMeta.generation, won.beforeMeta.generation + 1);
  // A stale admission can reject before the loser reads coordinator metadata.
  if (lost.beforeMeta !== undefined)
    assert.equal(lost.beforeMeta.generation, won.afterMeta.generation);
  else assert.equal(lost.queued, 0);
  assert.deepEqual(lost.writes, []);
  assert.equal(lost.afterMeta, undefined);
  ctx.events.push({ order: sample.name, won, lost, revision: state.revision });
}
const panel = name => '[data-release-action="' + name + '"]';
const checkButton = panel('check') + ',' + panel('retry');

async function closeSettings(p) {
  // The dialog loses [open] before its close handlers dispose the panel.
  await p.evaluate(() => {
    window.settingsClosed = new Promise(resolve =>
      document.querySelector('dialog[open]').addEventListener('close', () => resolve(true), { once: true }));
  });
  await p.key('Escape');
  await p.evaluate(() => window.settingsClosed);
  await p.until(() => !document.querySelector('dialog[open]'));
}

async function panelCheck(ctx, p, target, evidence, expected = 'ready') {
  const before = await p.store.snapshot(), since = p.store.writes.length;
  const current = await pinOf(p);
  await click(p, settings);
  await ready(p, checkButton);
  await p.evaluate(evidence => {
    if (switchTrace.controller.setEvidenceProvider)
      switchTrace.controller.setEvidenceProvider(() => evidence);
    switchTrace.reads.length = 0;
  }, evidence);
  const mark = ctx.browser.length;
  await click(p, checkButton);
  const status = () => p.evaluate(() => document.querySelector('dialog[open] [data-release-panel]')?.dataset.releasePanel);
  const terminal = () => wait(async () => {
    const state = await status();
    return state && !['checking', 'idle'].includes(state) && state;
  }, 'panel decision', 65000);
  let state = await terminal();
  if (state === 'verify') {
    assert.ok(ctx.browser.slice(mark).filter(r => r.phase === 'verify').every(r =>
      r.url === ctx.base + target.manifestUrl || r.url.endsWith('/version.json')));
    await click(p, panel('verify'));
    await p.until(() => !document.querySelector('[data-release-panel=verify]'));
    state = await terminal();
  }
  assert.equal(state, expected, ctx.operation);
  assert.equal(await pinOf(p), current);
  const reads = await p.evaluate(() => switchTrace.reads);
  assert.deepEqual(reads.filter(k => /^sgstory\.(worlds|custom|tavern|kiln|run)\./.test(k)), []);
  p.store.isolated([], since);
  assert.deepEqual(await p.store.snapshot(), before);
  ctx.events.push({ operation: ctx.operation, current, target: target.buildId, state, reads });
  if (expected !== 'ready') {
    assert.deepEqual(await p.evaluate(async () => [switchTrace.client.ready,
      await switchTrace.controller.activateReadyBuild()]), [null, false]);
    await closeSettings(p);
    return;
  }
  const verified = ctx.browser.slice(mark).filter(r => r.phase === 'verify');
  for (const [path, hash] of target.hashes) {
    const matches = verified.filter(r => r.url === ctx.base + path);
    assert.ok(matches.length, 'No verification for ' + path);
    for (const r of matches) {
      assert.ok(!r.cache && r.status === 200, path);
      assert.equal(r.hash, hash, path);
    }
  }
  const start = ctx.browser.length;
  await click(p, panel('review'));
  await click(p, 'dialog[open] ' + panel('switch'));
  await p.until(id => window.__SG_RELEASE__?.buildId === id, target.buildId);
  await ready(p, camp);
  assert.deepEqual(ctx.browser.slice(start).filter(r => r.type === 'Document').map(r => r.url.split('#')[0]),
    [ctx.base + target.path('worlds')]);
  assert.equal(await p.evaluate(() => history.state.pin), target.buildId);
  p.store.isolated([], since);
  assert.deepEqual(await p.store.snapshot(), before);
}

async function mountedCamp(ctx, p, pin) {
  await open(ctx, p, pin, 'worlds', camp, pin.path('worlds') + '#camp');
  await host(p);
}

async function warm(ctx, p, old, live, worker) {
  const start = Date.now();
  await install(ctx, p, { ...storySnapshot(locked('9-returned')),
    'sgstory.tavern.v1': JSON.stringify({ revision: 'a'.repeat(32), snapshot: fixtureUtf8('tavern-pending.json') }) });
  const staged = 'r/' + live.buildId + '/version.json';
  // Stage is a union on disk. Hide the candidate until the stage transition.
  await fault(ctx, staged, '404', async () => {
    assert.equal(await p.evaluate(async path => (await fetch(path, { cache: 'no-store' })).status, staged), 404);
  });
  await open(ctx, p, old, 'worlds', camp, 'worlds.html#camp');
  if (worker) await p.evaluate(async () => { await navigator.serviceWorker.ready; });
  const peer = await tab(ctx, await p.newPage(), worker);
  await open(ctx, peer, old, 'worlds', camp, 'worlds.html#camp');
  await foreground(p);
  await mountedCamp(ctx, p, old);
  assert.equal(await p.evaluate(() => !!navigator.serviceWorker?.controller), worker);
  assert.equal(await peer.evaluate(() => !!navigator.serviceWorker?.controller), worker);
  assert.ok(ctx.browser.some(r => r.cache && r.url.startsWith(ctx.base)));
  assert.equal(await p.evaluate(async () => (await (await fetch('version.json')).json()).buildId), old.buildId);
  ctx.operation = 'stage';
  assert.equal(await p.evaluate(async path => (await (await fetch(path, { cache: 'no-store' })).json()).buildId, staged), live.buildId);
  assert.equal(await pinOf(p), old.buildId);
  ctx.origin.switchTo('B');
  ctx.operation = 'promote';
  await panelCheck(ctx, p, live);
  assert.ok(Date.now() - start < 600000);
  assert.ok(ctx.origin.requests.some(r => r.pathname.startsWith(ctx.prefix + 'r/') &&
    r.responseHeaders?.['cache-control'] === 'public, max-age=600'));
  if (worker) assert.ok(ctx.origin.requests.some(r => r.deployment === 'B' && r.source === 'A' && r.cache === 'HIT'));
  await foreground(peer);
  const mark = ctx.browser.length;
  await click(peer, control('camp-tavern'));
  await click(peer, control('tavern-resume'));
  await ready(peer, '[data-testid=pantheon-table]');
  assert.equal(await pinOf(peer), old.buildId);
  const rows = ctx.browser.slice(mark).filter(r => r.tab === peer.tab && r.phase === 'execute');
  // B bundles the table in the Tavern host. Its standalone engine
  // package entry is not a required execution request.
  const first = old.path('tavern-lobby');
  assert.ok(!ctx.browser.slice(0, mark).some(r => r.tab === peer.tab && r.url === ctx.base + first));
  assert.ok(rows.some(r => r.url === ctx.base + first), 'Expected first retained table load');
  for (const row of rows) {
    if (!/^https?:/.test(row.url)) continue;
    const file = row.url.slice(ctx.base.length);
    assert.ok(row.url.startsWith(ctx.base) && old.hashes.has(file), row.url);
    assert.equal(row.hash, old.hashes.get(file));
  }
}

async function fault(ctx, path, kind, test) {
  const mark = ctx.origin.requests.length;
  const clear = ctx.origin.fault(ctx.prefix + path, kind, { times: Infinity });
  try { await test(); } finally { clear(); }
  assert.ok(ctx.origin.requests.slice(mark).some(r => r.fault === kind && r.pathname === ctx.prefix + path));
}

async function gates(ctx, p, live, old, next, evidence) {
  await install(ctx, p, storySnapshot(locked('10-camp')));
  await mountedCamp(ctx, p, live);
  if (old) {
    ctx.origin.switchTo('B');
    return panelCheck(ctx, p, old, evidence, 'invalid');
  }
  ctx.origin.switchTo('B');
  for (const bad of [null, { ...evidence, manifestSha256: live.manifestSha256 }]) {
    ctx.operation = bad ? 'mismatched-pin' : 'missing-evidence';
    await panelCheck(ctx, p, next, bad, 'invalid');
  }
  for (const [path, kind] of [[next.manifestUrl, 'corrupt'], [next.path(cup), '404'],
    [next.path(cup), 'mime'], [next.path(cinema), 'corrupt']]) {
    ctx.operation = kind + '-' + path;
    await fault(ctx, path, kind, () => panelCheck(ctx, p, next, evidence, 'invalid'));
  }
  const gate = ctx.block(row => row.pathname === ctx.prefix + next.manifestUrl);
  try {
    await click(p, settings);
    await click(p, checkButton);
    await gate.arrived();
    await click(p, panel('cancel'));
    await ready(p, panel('retry'));
    ctx.origin.switchTo('A');
    await click(p, panel('retry'));
    await click(p, panel('verify'));
    await ready(p, '[data-release-panel=current]');
  } finally { gate.release(); }
  assert.equal(await p.evaluate(() => switchTrace.client.ready), null);
  await closeSettings(p);
  ctx.origin.switchTo('B');
  const delayed = ctx.block(row => row.pathname === ctx.prefix + next.manifestUrl);
  try {
    await click(p, settings);
    await click(p, checkButton);
    await delayed.arrived();
    await navigate(p, ctx.base + 'version.json');
  } finally { delayed.release(); }
  await p.evaluate(() => history.back());
  await p.until(() => window.switchTrace?.restored);
  assert.deepEqual(await p.evaluate(async () => [switchTrace.client.ready,
    await switchTrace.controller.activateReadyBuild(), __SG_RELEASE__.buildId]), [null, false, live.buildId]);
}

async function quota(p, base) {
  const { targetInfos } = await p.command('Target.getTargets');
  const target = targetInfos.find(t => t.type === 'service_worker' && t.url === base + 'sw.js');
  const { sessionId } = await p.command('Target.attachToTarget', { targetId: target.targetId });
  let reply;
  const off = p.on('Target.receivedMessageFromTarget', event => {
    if (event.sessionId === sessionId && JSON.parse(event.message).id === 1) reply = JSON.parse(event.message);
  });
  try {
    const expression = '(' + function () {
      const put = Cache.prototype.put;
      let n = 0;
      Cache.prototype.put = function(...args) {
        if (++n !== 3) return put.apply(this, args);
        Cache.prototype.put = put;
        return Promise.reject(new DOMException('B6 quota', 'QuotaExceededError'));
      };
      return true;
    } + ')()';
    await p.command('Target.sendMessageToTarget', { sessionId,
      message: JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression } }) });
    await wait(() => reply, 'worker quota injection');
    assert.equal(reply.result.result.value, true);
    await failedPackage(p);
  } finally {
    off();
    await p.command('Target.detachFromTarget', { sessionId });
  }
}

async function failedPackage(p) {
  assert.deepEqual(await p.evaluate(async () => [
    await runAPI.prepare({ userInitiated: true }), runAPI.state.available]), [false, false]);
  await p.until(() => switchTrace.replies.at(-1)[1].op === 'PREPARE');
  const [req, res] = await p.evaluate(() => switchTrace.replies.at(-1));
  assert.ok(isCacheReply(res, req) && res.controlled && !res.ok);
}

async function cacheProof(ctx, p, pin) {
  const { packageKeys, entryKey, expectedCount } = ctx.events.at(-1);
  const allowed = driver.phaseAllow(pin.graph, [entryKey, ...packageKeys.filter(k => k !== entryKey)]);
  for (const id of pin.graph.entries.index.critical) allowed.set(pin.graph.assets[id].url, pin.graph.assets[id].sha256);
  for (const path of [pin.manifestUrl, 'r/' + pin.buildId + '/version.json']) allowed.set(path, pin.hashes.get(path));
  const prefix = ['sgstory-assets-v1-' + digest(ctx.base), pin.buildId, pin.manifestSha256, entryKey,
    ...packageKeys.toSorted()].join(':') + ':';
  const result = await p.evaluate(async prefix => {
    const names = (await caches.keys()).filter(n => n.startsWith(prefix));
    if (names.length !== 1) throw Error('Expected one package ' + names);
    const cache = await caches.open(names[0]);
    const files = [];
    for (const req of await cache.keys()) {
      const response = await cache.match(req);
      const bytes = await response.arrayBuffer();
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex();
      files.push({ url: req.url, hash, bytes: bytes.byteLength });
    }
    return { name: names[0], files };
  }, prefix);
  assert.equal(result.files.length, expectedCount);
  assert.equal(allowed.size, expectedCount);
  for (const { url, hash } of result.files) {
    assert.ok(url.startsWith(ctx.base));
    assert.equal(hash, allowed.get(url.slice(ctx.base.length)), url);
  }
  ctx.events.push(result);
  return result.name;
}

const publicCup = p => p.evaluate(() => {
  const table = document.querySelector('[data-testid=pantheon-table]');
  return [table.innerText, [...table.querySelectorAll('button')].map(b =>
    [b.dataset.control, b.disabled, b.getAttribute('aria-disabled'), b.getAttribute('aria-pressed')])];
});

// Both the controller and client export update actions. Only the independent
// client exposes a ready pin and can stay armed across Settings and gestures.
async function armClient(p, pin, next, evidence) {
  await p.evaluate(async (pin, evidence) => {
    const trace = switchTrace;
    const prefix = document.baseURI + 'r/' + pin.buildId + '/js/';
    for (const { name, initiatorType } of performance.getEntriesByType('resource')) {
      if (initiatorType !== 'script' || !name.startsWith(prefix)) continue;
      const create = Object.values(await import(name)).find(fn => typeof fn === 'function' &&
        String(fn).includes('activateReadyBuild') && String(fn).includes('get ready('));
      if (!create) continue;
      trace.test = create({ ...pin, base: document.baseURI, evidenceFor: () => evidence,
        safeForUpdate: trace.router.safeForUpdate,
        acquire() { trace.acquired = true; return null; } });
      trace.test.checkForUpdate().then(status => { trace.outcome = status; });
      return;
    }
    throw Error('Missing compiled release client');
  }, { buildId: pin.buildId, manifestSha256: pin.manifestSha256 }, evidence);
  assert.equal(await wait(() => p.evaluate(() => switchTrace.outcome), 'verification', 65000), 'ready');
  assert.equal(await p.evaluate(() => switchTrace.test.ready.buildId), next.buildId);
}

async function offline(ctx, p, pin, next, evidence) {
  await install(ctx, p, retained(5));
  const missing = ctx.origin.fault(ctx.prefix + pin.path(cinema), '404', { times: Infinity });
  await open(ctx, p, pin, 'custom', lock);
  await p.evaluate(async () => { await navigator.serviceWorker.ready; });
  await open(ctx, p, pin, 'custom', lock, null);
  await p.until(() => switchTrace.replies.some(([, r]) => r.op === 'PIN' && r.ok));
  await host(p);
  const keys = await p.evaluate(() => {
    window.runAPI = switchTrace.controller.offline;
    return runAPI.packageKeys;
  });
  assert.ok(keys.includes(cup) && !keys.includes(cinema));
  assert.equal(await p.evaluate(() => !!document.querySelector('[data-cinema]')), false);
  await quota(p, ctx.base);
  await fault(ctx, pin.path(cup), '404', () => failedPackage(p));
  assert.equal((await prepare(ctx, p)).status, 'base-ready');
  const name = await cacheProof(ctx, p, pin);
  missing();
  await fault(ctx, pin.path(cinema), 'corrupt', async () => {
    const result = await p.evaluate(async (key, graph) => {
      const table = runAPI.table(key, graph);
      const ok = await table.download();
      return [ok, table.status, runAPI.state.status];
    }, cinema, pin.graph);
    assert.deepEqual(result, [false, 'retry', 'base-ready']);
  });
  const statuses = [];
  p.on('ServiceWorker.workerVersionUpdated', e => statuses.push(...e.versions.map(v => v.runningStatus)));
  await p.command('ServiceWorker.enable');
  await p.command('ServiceWorker.stopAllWorkers');
  assert.equal(await p.evaluate(() => runAPI.verify()), true);
  await wait(() => statuses.includes('stopped') && statuses.at(-1) === 'running', 'worker restart');
  await p.command('ServiceWorker.disable');
  // Keep a fully verified target pending during asynchronous revalidation.
  ctx.origin.switchTo('B');
  await armClient(p, pin, next, evidence);
  ctx.origin.switchTo('A');
  assert.deepEqual(await p.evaluate(async () => {
    const checking = runAPI.verify();
    const available = runAPI.state.available;
    const activated = await switchTrace.test.activateReadyBuild();
    return [available, activated, !!switchTrace.acquired, await checking, __SG_RELEASE__.buildId];
  }), [false, false, false, true, pin.buildId]);
  assert.ok(ctx.origin.requests.some(r => r.fault === '404' && r.pathname === ctx.prefix + pin.path(cinema)));
  const initial = await p.store.snapshot(), view = await publicCup(p);
  await disconnected(ctx, p, pin, async () => {
    async function reload(selector, expected, projection) {
      const since = p.store.writes.length;
      const rows = await open(ctx, p, pin, 'custom', selector, null);
      const loaded = rows.filter(r => ['Document', 'Script', 'Stylesheet'].includes(r.type) && r.status === 200);
      assert.ok(loaded.some(r => r.type === 'Script') && loaded.some(r => r.type === 'Document'));
      assert.ok(loaded.every(r => r.worker));
      assert.equal(await p.evaluate(() => !!document.querySelector('[data-cinema]')), false);
      assert.deepEqual(await p.store.snapshot(), expected);
      assert.deepEqual(await publicCup(p), projection);
      p.store.isolated([], since);
    }
    await reload(lock, initial, view);
    const moved = await stepCustom(p, 5);
    await reload(slots, moved, await publicCup(p));
  });
  await p.until(() => switchTrace.replies.some(([, r]) => r.op === 'PIN' && r.ok));
  await host(p);
  await p.until(() => switchTrace.controller.offline.state.available);
  assert.deepEqual(await p.evaluate(async (name, url) => {
    const api = window.runAPI = switchTrace.controller.offline;
    const cache = await caches.open(name);
    const verified = await api.verify();
    const removed = await cache.delete(url);
    const checking = api.verify();
    return [verified, removed, api.state.available, await checking, api.state.available];
  }, name, ctx.base + pin.path(cup)), [true, true, false, false, false]);
  await prepare(ctx, p);
  await click(p, settings);
  const download = panel('download') + '[data-release-value="' + cinema + '"]';
  await ready(p, download);
  await p.until(() => runAPI.state.status === 'base-ready');
  await click(p, download);
  await wait(() => p.evaluate(() => runAPI.state.status === 'ready'), 'optional cinema verification');
  await p.until(key => switchTrace.replies.some(([req, res]) => req.packageKeys.includes(key) &&
    res.op === 'VERIFY' && res.ok && res.expectedCount > 0 && res.expectedCount === res.verifiedCount), cinema);
  await p.key('Escape');
  assert.equal(await p.evaluate(async () => (await navigator.serviceWorker.getRegistration()).unregister()), true);
  await open(ctx, p, pin, 'custom', slots, null);
  await host(p);
  assert.deepEqual(await p.evaluate(async () => [!!navigator.serviceWorker.controller,
    await switchTrace.controller.offline.verify(), switchTrace.controller.offline.state.available]), [false, false, false]);
}

async function unsafe(ctx, p, live, next, evidence) {
  async function arm() {
    ctx.origin.switchTo('B');
    await host(p);
    await armClient(p, live, next, evidence);
    ctx.origin.switchTo('A');
  }
  async function refused(label) {
    assert.deepEqual(await p.evaluate(async () => [switchTrace.router.safeForUpdate(),
      await switchTrace.test.activateReadyBuild(), !!switchTrace.acquired, __SG_RELEASE__.buildId]),
    [false, false, false, live.buildId], label);
    ctx.events.push({ blocked: label });
  }
  await install(ctx, p, storySnapshot(locked('10-camp')));
  await mountedCamp(ctx, p, live);
  await arm();
  await click(p, settings);
  await click(p, control('new-campaign'));
  await ready(p, control('replace-warrior'));
  await refused('confirmation');
  // Complete a real save so holdAdmission has a coordinator store to lock.
  await p.tap('dialog[open] ' + control('replace-warrior'));
  await p.until((k, raw) => localStorage.getItem(k) !== raw, keyV2, locked('10-camp').root);
  await p.settled();
  await install(ctx, p, storySnapshot(locked('10-quick')));
  await open(ctx, p, live, 'worlds', end);
  await arm();
  const point = await p.evaluate(() => {
    const r = document.querySelector('.battle-tray [data-card-id]').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  const touch = (type, touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', [point]);
  try {
    await touch('touchMove', [{ ...point, y: point.y - 95 }]);
    await ready(p, '[data-stage-aiming]');
    await refused('drag');
  } finally { await touch('touchCancel', []); }
  await holdAdmission(p);
  try {
    await click(p, end);
    await pending(p);
    await refused('saving');
  } finally { await unlock(p); }
  await p.until(() => !!document.querySelector('.impact-fx > *'));
  await refused('animation');
  await install(ctx, p, retained(6));
  await open(ctx, p, live, 'custom', lock);
  await arm();
  await ready(p, '[data-cinema]');
  await click(p, lock);
  await p.until(() => !!document.querySelector('[data-cinema-masked],[data-pantheon-fx]'));
  await refused('cinema');
  await ready(p, slots);
  await click(p, slots);
  await ready(p, control('pantheon-confirm') + ':enabled:not([aria-disabled=true])');
  await refused('preview');
}

// Rehash a broken graph so rejection exercises closure validation instead
// of the earlier digest guard. Use a fresh page to avoid the seen-pin guard.
async function missingEdge(ctx, p, live, next) {
  await install(ctx, p, storySnapshot(locked('10-camp')));
  await mountedCamp(ctx, p, live);
  const manifest = structuredClone(next.graph);
  const entry = manifest.entries[cup];
  assert.ok(entry.optional.includes(manifest.entries[cinema].entry));
  entry.optional = entry.optional.filter(id => id !== manifest.entries[cinema].entry);
  const bytes = JSON.stringify(manifest);
  const manifestSha256 = digest(bytes), buildId = next.buildId;
  const manifestUrl = 'r/' + buildId + '/assets.' + manifestSha256 + '.json';
  const pin = { schema: 'release/1', buildId, manifestSha256, manifestUrl };
  let delivered = false;
  const off = p.on('Fetch.requestPaused', ({ requestId, request }) => {
    const graph = request.url === ctx.base + manifestUrl;
    if (graph) delivered = true;
    void p.command('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [
      { name: 'Content-Type', value: 'application/json' }, { name: 'Date', value: new Date().toUTCString() }],
    body: Buffer.from(graph ? bytes : JSON.stringify(pin)).toString('base64') });
  });
  await p.command('Fetch.enable', { patterns: ['version.json', 'checks/*.json', 'r/' + buildId + '/version.json',
    manifestUrl].map(path => ({ urlPattern: ctx.base + path, resourceType: 'Fetch' })) });
  try {
    await panelCheck(ctx, p, pin, null, 'invalid');
    assert.ok(delivered);
    assert.ok(!ctx.browser.some(r => r.url === ctx.base + next.path(cup)));
  } finally { await p.command('Fetch.disable'); off(); }
}

async function rollback(ctx, p, live, next, evidence) {
  await install(ctx, p, retained(6, true));
  await mountedCamp(ctx, p, live);
  ctx.origin.switchTo('B');
  await panelCheck(ctx, p, next, evidence.get(next.buildId));
  // Keep one continuous save across both switches and the page seal.
  const before = await readStory(p), mark = p.store.writes.length;
  for (const button of [camp, '[data-hamlet-destination=chronicle][data-destination="tower:21"]',
    control('hamlet-review'), control('hamlet-depart')]) await click(p, button);
  await ready(p, action('journey'));
  const departed = await readStory(p);
  verifyStoryWrite(before, departed, p.store.writes.slice(mark));
  const { state, command } = successor(before, departed);
  assert.deepEqual([state.revision, command.verbId, state.meta.toleranceXP], [160, 'embark', 2]);
  await fault(ctx, next.path(cinema), '404', async () => {
    await advance(ctx, p, next, 6);
    assert.equal(await p.evaluate(() => !!document.querySelector('[data-cinema]')), false);
  });
  const moved = await p.store.snapshot();
  await mountedCamp(ctx, p, next);
  ctx.origin.switchTo('A');
  ctx.operation = 'return';
  await panelCheck(ctx, p, live, evidence.get(live.buildId));
  await open(ctx, p, live, 'custom', slots);
  assert.deepEqual(await p.store.snapshot(), moved);
}

export const cases = ['retained-5', 'retained-6', 'legacy-first', 'cutover-first', 'warm', 'old-worker',
  'reader-live', 'reader-next', 'baseline-refusal', 'missing-edge', 'gates', 'unsafe', 'offline', 'rollback'];

export async function run(h, { root, a, b, next, prefix }) {
  assert.ok(root && a && b && next, 'B6 requires compiled --root live --a stage --b live --next compatible-E5');
  const old = await graph(a), live = await graph(b), other = await graph(next);
  assert.equal(old.buildId, baseline);
  assert.equal(h.buildId, live.buildId);
  assert.equal(new Set([baseline, live.buildId, other.buildId]).size, 3, 'Need two distinct E5 pins');
  for (const [dir, pin] of [[root, live], [a, live], [b, old]])
    assert.deepEqual((await graph(dir, pin.buildId)).hashes, pin.hashes);
  const evidence = new Map();
  const tests = new Map();
  const add = (name, from, to, worker, test, edge) => tests.set(name,
    () => profile(h, prefix, name, from, to, worker, test, edge));
  for (const version of [5, 6]) add('retained-' + version, a, b, true,
    (ctx, p) => retainedProbe(ctx, p, old, version, live));
  for (const sample of races()) add(sample.name, a, b, false, (ctx, p) => race(ctx, p, old, live, sample));
  for (const worker of [false, true]) add(worker ? 'old-worker' : 'warm', a, b, worker,
    (ctx, p) => warm(ctx, p, old, live, worker), worker);
  for (const [label, dir, pin] of [['live', root, live], ['next', next, other]])
    add('reader-' + label, dir, null, false, async (ctx, p) => evidence.set(pin.buildId, await reader(ctx, p, pin)));
  add('baseline-refusal', b, a, false, (ctx, p) => gates(ctx, p, live, old, null, evidence.get(live.buildId)));
  add('missing-edge', b, next, false, (ctx, p) => missingEdge(ctx, p, live, other));
  add('gates', b, next, false, (ctx, p) => gates(ctx, p, live, null, other, evidence.get(other.buildId)));
  add('unsafe', b, next, false, (ctx, p) => unsafe(ctx, p, live, other, evidence.get(other.buildId)));
  add('offline', root, next, true, (ctx, p) => offline(ctx, p, live, other, evidence.get(other.buildId)));
  add('rollback', b, next, false, (ctx, p) => rollback(ctx, p, live, other, evidence));
  assert.deepEqual([...tests.keys()], cases);
  const results = [];
  for (const [name, execute] of tests) {
    try { results.push(await execute()); }
    catch (cause) { throw Error(name + prefix + ' failed\n' + cause.stack, { cause }); }
  }
  return { expected: cases.length, run: results.length, skipped: 0, errors: 0, results };
}

export async function selfTest(root) {
  const rows = matrix();
  const old = root && await graph(root);
  if (old) assert.equal(old.buildId, baseline);
  for (const version of [5, 6]) retained(version);
  retained(6, true);
  const summary = { fixtures: new Set(rows.flatMap(row => row.names)).size, readers: rows.length, retained: [] };
  if (old) {
    assert.throws(() => attest(old, { buildId: baseline, manifestSha256: old.manifestSha256,
      names: new Set(rows.flatMap(row => row.names)), advanced: ['worlds/10', 'custom/5', 'custom/6'] }));
    await profile(driver, '/', 'B-only-contention', root, null, false,
      (ctx, p) => race(ctx, p, old, old, races()[0]));
    summary.legacyContention = true;
  }
  if (old) for (const prefix of driver.prefixes) for (const version of [5, 6]) {
    const result = await profile(driver, prefix, 'B-' + version, root, null, true,
      (ctx, p) => retainedProbe(ctx, p, old, version));
    const replacements = result.events.filter(event => event.changed);
    assert.deepEqual(replacements.map(event => event.changed), [key, custom]);
    summary.retained.push({ prefix, version, chrome: result.chrome, checks: result.events.length,
      replacements: replacements.map(({ changed, outcome }) => ({ key: changed, sha256: digest(outcome) })) });
  }
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv[2], '--self-test', 'Use e5.mjs --case=release for compiled tests');
  console.log(JSON.stringify(await selfTest(process.argv[3])));
}
