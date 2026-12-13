import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isCacheReply } from '../../src/ui/cache-protocol.js';

const warrior = '[data-arc-action=job-warrior]';
const settings = '[data-control=settings]';
const download = '[data-release-action=download]';
const visible = (p, selector) => p.until(s => document.querySelector(s)?.checkVisibility(), selector);
const read = async (root, file) => JSON.parse(await readFile(join(root, file), 'utf8'));

function observe(locale, deny) {
  localStorage.setItem('sgstory.locale.v1', locale);
  const log = window.probe = { reads: [], writes: [], audio: 0, registration: [], replies: [] };
  for (const name of ['getItem', 'setItem', 'removeItem']) {
    const native = Storage.prototype[name];
    Storage.prototype[name] = function(key, ...args) {
      log[name === 'getItem' ? 'reads' : 'writes'].push(key);
      return native.call(this, key, ...args);
    };
  }
  window.AudioContext = class extends AudioContext {
    constructor(...args) { super(...args); log.audio++; }
  };
  addEventListener('error', e => {
    if (e.target instanceof HTMLLinkElement && e.target.rel === 'stylesheet') log.failedStyle = e.target.href;
  }, true);
  if (!navigator.serviceWorker.controller) {
    requestAnimationFrame(function observePaint() {
      const button = document.querySelector('[data-arc-action=job-warrior]:enabled');
      if (button?.checkVisibility()) {
        const r = button.getBoundingClientRect();
        if (button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) {
          log.usableFrame = performance.now();
          return;
        }
      }
      requestAnimationFrame(observePaint);
    });
  }
  const register = ServiceWorkerContainer.prototype.register;
  ServiceWorkerContainer.prototype.register = function(url, options) {
    const usable = [...document.querySelectorAll('button:enabled')].some(b => b.checkVisibility());
    log.registration.push({ url, options, usable, time: performance.now() });
    if (deny) return Promise.reject(new DOMException('Denied', 'SecurityError'));
    return register.call(this, url, options);
  };
  const send = ServiceWorker.prototype.postMessage;
  const ports = new WeakMap();
  const channel = MessageChannel;
  window.MessageChannel = class extends channel {
    constructor() { super(); ports.set(this.port2, this.port1); }
  };
  ServiceWorker.prototype.postMessage = function(message, transfer) {
    ports.get(transfer?.[0])?.addEventListener('message', e => log.replies.push([message, e.data]));
    return send.call(this, message, transfer);
  };
}

async function track(p, locale = 'en', deny = false) {
  p.responses = [];
  p.on('Network.responseReceived', ({ type, response: r }) => p.responses.push({
    type, url: r.url, status: r.status, sw: !!r.fromServiceWorker, disk: !!r.fromDiskCache,
    source: r.serviceWorkerResponseSource,
  }));
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${observe})('${locale}',${deny})` });
}

async function navigate(p, url, selector) {
  await p.evaluate(() => { window.leaving = true; });
  const result = await p.command(url ? 'Page.navigate' : 'Page.reload', url ? { url } : {});
  assert.ok(!result.errorText, result.errorText);
  await p.until(s => !window.leaving &&
    (window.probe?.failedStyle || document.querySelector(s)?.checkVisibility()), selector);
  assert.equal(await p.evaluate(() => window.probe?.failedStyle), undefined);
}

async function scrollPanel(p) {
  const point = await p.evaluate(() => {
    const r = document.querySelector('dialog[open]').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await p.command('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX: 0, deltaY: 800 });
  await p.evaluate(() => new Promise(resolve => {
    let last, stable = 0;
    function frame() {
      const y = document.querySelector('[data-release-panel]').getBoundingClientRect().y;
      stable = last === y ? stable + 1 : 0;
      last = y;
      if (stable >= 5) resolve();
      else requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }));
  await p.until(s => {
    const b = document.querySelector(s);
    const r = b.getBoundingClientRect();
    return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }, download);
}

async function first(p, base, deny = false) {
  await navigate(p, base, warrior);
  await p.until(() => probe.registration.length && performance.getEntriesByName('first-contentful-paint').length);
  const reg = await p.evaluate(() => ({
    calls: probe.registration, usableFrame: probe.usableFrame, fcp: performance.getEntriesByName('first-contentful-paint')[0].startTime,
    controlled: !!navigator.serviceWorker.controller,
  }));
  assert.equal(reg.calls.length, 1);
  const [{ url, options, usable, time }] = reg.calls;
  assert.equal(url, base + 'sw.js');
  assert.deepEqual(options, { scope: base, updateViaCache: 'none' });
  assert.ok(usable && time > reg.usableFrame && time >= reg.fcp, JSON.stringify(reg));
  assert.equal(reg.controlled, false);
  assert.ok(p.responses.every(r => !r.sw));
  if (!deny) assert.deepEqual(await p.evaluate(async () => {
    const r = await navigator.serviceWorker.ready;
    return [r.scope, r.updateViaCache, r.active.scriptURL];
  }), [base, 'none', base + 'sw.js']);
  await p.tap(settings);
  await p.until(() => /下次安全进入后验证|Verify on the next safe entry|Internet required|需联网/.test(document.body.innerText));
  assert.equal(await p.evaluate(() => navigator.serviceWorker.controller), null);
  assert.doesNotMatch(await p.evaluate(() => document.body.innerText), /此程可离线|This run is available offline/);
  assert.deepEqual(await p.evaluate(() => caches.keys()), []);
  assert.equal(p.responses.filter(r => r.type === 'Document').length, 1);
  if (deny) assert.equal(await p.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), 0);
  return reg;
}

// The launcher keeps its host API module-private. Locate the live facade by
// shape to drive its public prepare() without rewriting a module or a label.
async function controller(p, keys) {
  await p.until(() => probe.replies.some(([, r]) => r.op === 'PIN' && r.ok));
  const group = 'offline';
  const { result } = await p.command('Runtime.evaluate', { expression: 'Object.prototype', objectGroup: group });
  try {
    const { objects } = await p.command('Runtime.queryObjects', { prototypeObjectId: result.objectId, objectGroup: group });
    const reply = await p.command('Runtime.callFunctionOn', { objectId: objects.objectId,
      functionDeclaration: `function(keys) {
        const [api] = this.filter(x => Object.hasOwn(x,'bindPanel') && Object.hasOwn(x,'offline'));
        window.offlineRun = api.offline;
        if (keys) offlineRun.setRun(keys);
        return navigator.serviceWorker.controller.scriptURL;
      }`, arguments: [{ value: keys ?? null }], returnByValue: true });
    assert.ok(!reply.exceptionDetails, reply.exceptionDetails?.exception?.description);
    assert.equal(reply.result.value, await p.evaluate(() => __SG_RELEASE__.base.href + 'sw.js'));
  } finally { await p.command('Runtime.releaseObjectGroup', { objectGroup: group }); }
}

async function prepare(p, ok = true) {
  assert.equal(await p.evaluate(() => offlineRun.prepare()), ok);
  return checkPreparation(p, ok);
}

async function checkPreparation(p, ok) {
  const replies = await p.evaluate(() => probe.replies.slice(-3));
  for (const [req, res] of replies) assert.ok(isCacheReply(res, req) && res.controlled);
  const last = replies.at(-1)[1];
  assert.equal(last.ok, ok);
  if (ok) {
    assert.deepEqual(replies.map(([, r]) => r.op), ['PIN', 'PREPARE', 'VERIFY']);
    assert.ok(last.expectedCount > 0 && last.verifiedCount === last.expectedCount);
    assert.equal(last.buildId, await p.evaluate(() => __SG_RELEASE__.buildId));
  } else assert.equal(last.op, 'PREPARE');
  assert.equal(await p.evaluate(() => offlineRun.state.available), ok);
  return last;
}

async function manifests(base, id) {
  const url = base + 'r/' + id + '/manifest.webmanifest';
  for (const key of ['index', 'worlds', 'classic', 'kiln', 'custom', 'tavern']) {
    const html = await (await fetch(base + key + '.html')).text();
    const link = html.match(/<link[^>]+rel="manifest"[^>]*>/)?.[0];
    assert.equal(new URL(link.match(/href="([^"]+)"/)[1], base).href, url);
  }
  const m = await (await fetch(url)).json();
  for (const key of ['scope', 'id', 'start_url']) assert.equal(new URL(m[key], url).href, base);
  assert.equal(m.display, 'standalone');
  assert.doesNotMatch(m.orientation ?? '', /portrait/);
  assert.ok(m.theme_color && m.icons.some(i => /^\.\.\/\.\.\/o\/[a-f0-9]{64}\.svg$/.test(i.src)));
  const worker = await (await fetch(base + 'sw.js')).text();
  assert.doesNotMatch(worker, /skipWaiting|clients\.claim|importScripts/);
}

// Throw in the worker realm, on the third real write, after both control
// files. The worker's catch must discard that transaction.
async function quota(p, base) {
  const { targetInfos } = await p.command('Target.getTargets');
  const { targetId } = targetInfos.find(t => t.type === 'service_worker' && t.url === base + 'sw.js');
  const { sessionId } = await p.command('Target.attachToTarget', { targetId });
  try {
    const result = Promise.withResolvers();
    const off = p.on('Target.receivedMessageFromTarget', e => {
      const msg = JSON.parse(e.message);
      if (e.sessionId === sessionId && msg.id === 1) result.resolve(msg);
    });
    try {
      const expression = `(() => {
        const put = Cache.prototype.put;
        let n = 0;
        Cache.prototype.put = function(...args) {
          if (++n === 3) {
            Cache.prototype.put = put;
            return Promise.reject(new DOMException('test quota', 'QuotaExceededError'));
          }
          return put.apply(this, args);
        };
        return true;
      })()`;
      await p.command('Target.sendMessageToTarget', { sessionId,
        message: JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression } }) });
      const timer = setTimeout(() => result.reject(Error('worker attach timeout')), 3000);
      try { assert.equal((await result.promise).result.result.value, true); } finally { clearTimeout(timer); }
    } finally { off(); }
    await prepare(p, false);
  } finally { await p.command('Target.detachFromTarget', { sessionId }); }
}

const namespace = base => 'sgstory-assets-v1-' + createHash('sha256').update(base).digest('hex');

async function resetAfterStoryStart(p, base) {
  // Story schedules preparation on the next frame. Allow the worker's full
  // protocol timeout for the art package, independent of the short UI poll.
  const deadline = performance.now() + 120000;
  while (!await p.evaluate(() => offlineRun.state.available)) {
    assert.ok(performance.now() < deadline, 'Story did not automatically prepare and verify its run');
    await delay(100);
  }
  const pin = await checkPreparation(p, true);
  assert.ok(pin.packageKeys.includes('story-current'));

  // This profile is dedicated to one mount. Keep client bindings, discard
  // the published package and candidate pointers before injecting faults.
  await p.evaluate(async ns => {
    for (const name of await caches.keys()) await caches.delete(name);
    await new Promise((resolve, reject) => {
      const open = indexedDB.open(ns);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('assets', 'readwrite');
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => resolve();
        const request = tx.objectStore('assets').openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          if (cursor.value.name || cursor.value.candidate) cursor.delete();
          cursor.continue();
        };
        db.close();
      };
    });
    offlineRun.revoke();
  }, namespace(base));
  assert.deepEqual(await p.evaluate(() => caches.keys()), []);
  assert.equal(await p.evaluate(() => offlineRun.status()), null);
}

async function faults(p, site, base, id) {
  assert.equal(await p.evaluate(() => offlineRun.verify()), false);
  assert.equal(await p.evaluate(() => offlineRun.state.available), false);
  for (const fault of ['404', 'mime', 'corrupt']) {
    const path = new URL(base).pathname + 'r/' + id + '/index.html';
    site.fault(path, fault);
    await prepare(p, false);
    assert.ok(site.requests.some(r => r.pathname === path && r.fault === fault));
    assert.deepEqual(await p.evaluate(() => caches.keys()), []);
  }
  await quota(p, base);
  assert.deepEqual(await p.evaluate(() => caches.keys()), []);
  assert.equal(await p.evaluate(() => offlineRun.status()), null);
}

async function storage(p, base, root, pin) {
  const ns = namespace(base);
  const data = await p.evaluate(async ns => {
    const get = request => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const db = await get(indexedDB.open(ns));
    const stores = [...db.objectStoreNames];
    const store = db.transaction('assets').objectStore('assets');
    const [keys, rows] = await Promise.all([get(store.getAllKeys()), get(store.getAll())]);
    db.close();
    const cachesByName = {};
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      const files = {};
      for (const req of await cache.keys()) {
        const bytes = await (await cache.match(req)).arrayBuffer();
        files[req.url] = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex();
      }
      cachesByName[name] = files;
    }
    return { stores, keys, rows, cachesByName };
  }, ns);
  assert.deepEqual(data.stores, ['assets']);
  const record = data.rows.find(r => r.name);
  assert.ok(record.name.startsWith(ns + ':' + pin.buildId + ':'));
  const key = [pin.buildId, pin.manifestSha256, pin.entryKey, ...pin.packageKeys.toSorted()].join(':');
  for (const k of data.keys) assert.ok(k === key || /^(candidate:)?client:[a-f0-9-]{36}$/.test(k), k);
  for (const row of data.rows) {
    if (row.candidate) assert.deepEqual(row, { candidate: key });
    else {
      const { buildId, manifestSha256, entryKey, packageKeys } = pin;
      const expected = { buildId, manifestSha256, entryKey, packageKeys };
      // An entry-shell client may have pinned only its host before admission.
      // The published package row must still contain the full selection.
      if (!row.name && row.packageKeys.length === 1) expected.packageKeys = [entryKey];
      if (row.name) Object.assign(expected, { name: record.name, expectedCount: pin.expectedCount,
        versionHash: createHash('sha256').update(await readFile(join(root, 'r', buildId, 'version.json'))).digest('hex') });
      assert.deepEqual(row, expected);
    }
  }
  const version = await read(root, 'version.json');
  const { assets, entries } = await read(root, version.manifestUrl);
  const expected = { [base + version.manifestUrl]: pin.manifestSha256,
    [base + 'r/' + pin.buildId + '/version.json']: record.versionHash };
  for (const k of ['index', pin.entryKey, ...pin.packageKeys]) {
    for (const asset of [entries[k].entry, ...entries[k].critical]) {
      expected[base + assets[asset].url] = assets[asset].sha256;
    }
  }
  assert.deepEqual(data.cachesByName, { [record.name]: expected });
  return record.name;
}

const hand = p => p.evaluate(() => ({
  revision: JSON.parse(JSON.parse(localStorage.getItem('sgstory.worlds.v1')).snapshot).revision,
  cards: [...document.querySelectorAll('.hand [data-card-id]')].filter(e => e.checkVisibility())
    .map(e => [e.dataset.cardId, e.innerText]),
}));
const cards = '.hand [data-card-id]';

async function disconnected(p, url, selector, id) {
  const start = p.responses.length, errors = p.errors.length;
  try {
    await navigate(p, url, selector);
  } catch (error) {
    const missing = p.errors.slice(errors).filter(e => e.loadingFailed).map(e => e.url);
    if (!missing.length) throw error;
    throw Error('Offline host failed after VERIFY. Missing resources: ' + missing.join(', '));
  }
  const rows = p.responses.slice(start).filter(r => ['Document', 'Script', 'Stylesheet', 'Image'].includes(r.type));
  assert.ok(rows.some(r => r.type === 'Document') && rows.some(r => r.type === 'Script'));
  for (const r of rows) {
    // Chrome 144 can also flag a worker Cache Storage hit as fromDiskCache.
    assert.ok(r.sw && r.status === 200, JSON.stringify(r));
    if (r.url.includes('/r/')) assert.ok(r.url.includes('/r/' + id + '/'), r.url);
  }
  assert.equal(await p.evaluate(() => __SG_RELEASE__.buildId), id);
}

async function fallback(p, url, id) {
  await navigate(p, url, 'h1');
  const doc = p.responses.findLast(r => r.type === 'Document');
  assert.ok(doc.sw && !doc.disk && doc.status === 503, JSON.stringify(doc));
  const result = await p.evaluate(() => ({ text: document.body.innerText,
    links: [...document.querySelectorAll('li a')].map(a => a.href) }));
  for (const text of ['离线包不可用 / Offline package unavailable', '可用入口 / Available entries',
    '返回 / Back', '重试 / Retry']) assert.ok(result.text.includes(text), result.text);
  assert.ok(result.links.some(url => url.endsWith('/r/' + id + '/index.html')));
}

async function matrix(h, opts, site, base, p) {
  const { aBuildId: a, bBuildId: b } = h;
  const cold = await p.newPage();
  try {
    await cold.command('Network.emulateNetworkConditions', {
      offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    });
    const visit = await cold.command('Page.navigate', { url: base });
    assert.match(visit.errorText, /ERR_INTERNET_DISCONNECTED/);
  } finally {
    await cold.closePage();
    await p.command('Page.bringToFront');
  }
  await manifests(base, a);
  await track(p);
  const firstVisit = await first(p, base);
  await navigate(p, base + 'worlds.html', warrior);
  await controller(p);
  await p.tap(warrior);
  await visible(p, cards);
  await p.settled();
  const initial = await hand(p);
  assert.ok(initial.cards.length && initial.revision === 0);
  await resetAfterStoryStart(p, base);
  await faults(p, site, base, a);
  const pin = await prepare(p);
  assert.ok(pin.packageKeys.includes('story-current'));
  const name = await storage(p, base, opts.a, pin);
  // Remove one file, then half the transaction. Neither may verify.
  for (const fraction of [0, .5]) {
    const removed = await p.evaluate(async (name, fraction) => {
      const cache = await caches.open(name);
      const files = await cache.keys();
      const count = Math.max(1, Math.floor(files.length * fraction));
      for (const req of files.slice(-count)) await cache.delete(req);
      const pending = offlineRun.verify();
      return [count, offlineRun.state.available, await pending, offlineRun.state.available];
    }, name, fraction);
    assert.ok(fraction ? removed[0] > 1 : removed[0] === 1);
    assert.deepEqual(removed.slice(1), [false, false, false]);
  }
  await prepare(p);
  // The worker retains old transactions. Remove only our deliberately
  // damaged fixture before the second exact storage comparison.
  assert.ok(await p.evaluate(name => caches.delete(name), name));
  await p.command('ServiceWorker.enable');
  const versions = [];
  p.on('ServiceWorker.workerVersionUpdated', e => versions.push(...e.versions.map(v => v.runningStatus)));
  await p.command('ServiceWorker.stopAllWorkers');
  assert.equal(await p.evaluate(() => offlineRun.verify()), true);
  assert.ok(versions.includes('stopped') && versions.at(-1) === 'running', versions.join());
  await p.command('ServiceWorker.disable');
  // Keep a second, already rendered copy so that a broken cold restore
  // cannot suppress the offline command and persistence checks.
  const warm = await p.newPage();
  await track(warm);
  await navigate(warm, base + 'worlds.html', cards);
  await controller(warm);
  assert.deepEqual(await hand(warm), initial);
  await warm.command('Network.setCacheDisabled', { cacheDisabled: true });
  await p.command('Page.bringToFront');
  // Drop every origin path including requests from the worker, whose network
  // conditions are independent of the page CDP session.
  const version = await read(opts.a, 'version.json');
  const { assets, entries } = await read(opts.a, version.manifestUrl);
  const paths = ['', 'index.html', 'worlds.html', 'tavern.html', 'sw.js', 'version.json',
    version.manifestUrl, 'r/' + a + '/version.json', ...Object.values(assets).map(v => v.url)];
  const restore = [...new Set(paths)].map(path => site.fault(opts.prefix + path, 'drop', { times: Infinity }));
  await p.command('Network.setCacheDisabled', { cacheDisabled: true });
  const start = site.requests.length;
  // Preserve the failure while continuing independent browser checks. In
  // particular, a missing Story stylesheet must not mask a fallback failure.
  const failures = [];
  async function check(label, test) {
    try { await test(); }
    catch (error) { failures.push({ label, error: error.stack }); }
  }
  let moved;
  await check('offline restore', async () => {
    await disconnected(p, null, cards, a);
    assert.deepEqual(await hand(p), initial);
  });
  const playing = failures.length ? warm : p;
  await playing.command('Page.bringToFront');
  await check('offline command', async () => {
    assert.deepEqual(await hand(playing), initial);
    const target = await playing.evaluate(s => document.querySelector(s).dataset.cardTarget, cards);
    await playing.tap(cards);
    await visible(playing, cards + '[aria-pressed=true]');
    await playing.tap(target === 'single-enemy' ? '.actor.enemy' : cards);
    await playing.until(() => JSON.parse(JSON.parse(localStorage.getItem('sgstory.worlds.v1')).snapshot).revision === 1);
    await playing.settled();
    await playing.until(n => document.querySelectorAll('.hand [data-card-id]').length === n, initial.cards.length - 1);
    moved = await hand(playing);
    assert.equal(moved.revision, initial.revision + 1);
    await storage(playing, base, opts.a, pin);
  });
  await check('offline reload after command', async () => {
    await disconnected(playing, null, cards, a);
    assert.deepEqual(await hand(playing), moved);
    await controller(playing);
    await storage(playing, base, opts.a, pin);
  });
  await warm.closePage();
  await p.command('Page.bringToFront');
  for (const url of [base, base + 'r/' + a + '/worlds.html']) {
    await check(url, async () => {
      await disconnected(p, url, cards, a);
      assert.deepEqual(await hand(p), moved ?? initial);
    });
  }
  await fallback(p, base + 'tavern.html', a);
  assert.ok(site.requests.slice(start).some(r => r.fault === 'drop'));
  assert.ok(site.requests.slice(start).every(r => !r.status || r.status !== 200), 'origin leak');
  restore.forEach(remove => remove());
  await p.tap('button:last-of-type');
  await visible(p, '.tavern-lobby');
  await controller(p);
  await p.tap(settings);
  await visible(p, download);
  const key = await p.evaluate(s => document.querySelector(s).dataset.releaseValue, download);
  const path = opts.prefix + assets[entries[key].entry].url;
  site.fault(path, '404');
  await scrollPanel(p);
  await p.tap(download);
  await p.until(s => document.querySelector(s)?.innerText === 'Retry', download);
  assert.ok(site.requests.some(r => r.fault === '404' && r.pathname === path));
  await p.tap(download);
  await p.until(() => document.querySelector('[data-release-panel]').innerText.includes('Downloaded'));
  await navigate(p, base + 'worlds.html', cards);
  await controller(p);
  assert.deepEqual(await hand(p), moved ?? initial, 'reconnected save');
  site.switchTo('B');
  const peer = await p.newPage();
  await track(peer);
  await navigate(peer, base + 'r/' + b + '/worlds.html', cards);
  await controller(peer);
  const other = await prepare(peer);
  assert.equal(other.buildId, b);
  await site.close();
  for (const [tab, id] of [[peer, b], [p, a]]) {
    await tab.command('Page.bringToFront');
    await tab.command('Network.setCacheDisabled', { cacheDisabled: true });
    await check('dual tab ' + id, async () => {
      await disconnected(tab, null, cards, id);
      assert.deepEqual(await hand(tab), moved ?? initial);
    });
    assert.equal(await tab.evaluate(() => __SG_RELEASE__.buildId), id);
  }
  const result = { firstVisit, initial, moved, pin, other, versions,
    responses: p.responses, warm: warm.responses, peer: peer.responses };
  if (failures.length) {
    await h.log({ id: opts.id, failures, result, faults: site.requests.filter(r => r.fault) });
    throw Error(failures.map(f => f.label).join(', ') + ': ' + failures[0].error);
  }
  return result;
}

export async function run(h, opts) {
  const site = await h.releaseOrigin(opts.audit ? { root: opts.root } : { a: opts.a, b: opts.b });
  const base = new URL(opts.prefix, site.url).href;
  try {
    if (!opts.audit) {
      const denied = await h.openChromium(h.binary, { url: base });
      try {
        await track(denied, 'en', true);
        await first(denied, base, true);
      } finally { await denied.close(); }
    }
    const p = await h.openChromium(h.binary, { url: base });
    try {
      return await (opts.audit ? audit(h, opts, site, base, p) : matrix(h, opts, site, base, p));
    } finally { await p.close(); }
  } finally { await site.close(); }
}

async function audit(h, opts, site, base, p) {
  const { frame, prefix } = opts;
  const missing = frame.id === '10-offline-missing';
  await h.configure(p, frame);
  await p.command('Emulation.setLocaleOverride', { locale: frame.locale });
  await p.command('Network.setExtraHTTPHeaders', { headers: { 'Accept-Language': frame.locale } });
  await track(p, frame.locale);
  await first(p, base);
  await navigate(p, base + (missing ? 'worlds.html' : 'tavern.html'), missing ? warrior : '.tavern-lobby');
  const keys = missing ? ['worlds', 'story-quick', 'story-current'] : ['tavern', 'tavern-lobby'];
  await controller(p, keys);
  const before = await p.evaluate(() => offlineRun.state);
  const pin = await prepare(p);
  const buildId = await p.evaluate(() => __SG_RELEASE__.buildId);
  assert.equal(buildId, h.buildId);
  const ledger = () => p.evaluate(() => ({ reads: probe.reads, writes: probe.writes, audio: probe.audio }));
  const prior = await ledger();
  if (missing) {
    await p.command('Network.setCacheDisabled', { cacheDisabled: true });
    await site.close();
    await fallback(p, base + 'tavern.html', buildId);
  } else {
    await p.tap(settings);
    await visible(p, download);
    await p.until(() => offlineRun.state.available && /此程可离线|This run is available offline/.test(
      document.querySelector('[data-release-panel]').innerText));
    await scrollPanel(p);
  }
  const data = await p.evaluate(async missing => {
    await document.fonts.ready;
    const box = missing ? document.body : document.querySelector('[data-release-panel]');
    const rects = [], hits = [], scroll = [], clip = [];
    for (const node of box.querySelectorAll(missing ? 'button,a' : 'p,button')) {
      if (!node.checkVisibility() || !node.innerText) continue;
      const r = node.getBoundingClientRect();
      const hit = node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      rects.push({ text: node.innerText, ...r.toJSON() });
      hits.push({ text: node.innerText, hit });
    }
    for (let n = box; n; n = n.parentElement) {
      clip.push(n.getBoundingClientRect().toJSON());
      scroll.push([n.scrollLeft, n.scrollTop]);
    }
    return { rects, hits, scroll, clip, focus: document.activeElement.tagName, frameMs: performance.now(),
      font: getComputedStyle(box).fontFamily, text: box.innerText, after: missing ? document.title : offlineRun.state };
  }, missing);
  assert.ok(data.hits.some(r => r.hit && (missing ? /Retry/ : /Download|下载/).test(r.text)));
  if (!missing) assert.ok(data.hits.some(r => r.hit && /此程可离线|This run is available offline/.test(r.text)));
  const current = await ledger();
  const meta = { ...data, buildId, prefix, seed: null, seedType: 'none', revision: null, pace: 'standard',
    fixture: keys, steps: ['fresh visit', 'controlled visit', 'setRun', 'prepare', 'verify',
      missing ? 'close server and navigate to uncached tavern' : 'open Tavern Settings'],
    before, network: p.responses, reads: [...prior.reads, ...current.reads.slice(missing ? 0 : prior.reads.length)],
    writes: [...prior.writes, ...current.writes.slice(missing ? 0 : prior.writes.length)],
    audio: current.audio + (missing ? prior.audio : 0) };
  await h.capture(p, frame, meta);
  return pin;
}
