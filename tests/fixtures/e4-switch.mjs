import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { validateManifest, validateRelease } from '../../src/ui/release-schema.js';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import * as engine from '../../src/engine/arc-run.js';
import { towerEnvelopeFor, WORLDS_SAVE_KEY as key } from '../../src/ui/story-envelope.js';
import { holdAdmission } from '../browser/r3-races.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export async function wait(read, label, timeout = 35000) {
  const deadline = performance.now() + timeout;
  do {
    const result = await read();
    if (result) return result;
    await delay(30);
  } while (performance.now() < deadline);
  assert.fail('Timed out waiting for ' + label);
}

async function graph(root) {
  const version = await readFile(join(root, 'version.json'));
  const pin = validateRelease(version.toString());
  const bytes = await readFile(join(root, pin.manifestUrl));
  assert.equal(digest(bytes), pin.manifestSha256);
  const { assets, entries } = validateManifest(bytes.toString(), pin.buildId);
  const files = Object.values(assets);
  const hashes = new Map(files.map(file => [file.url, file.sha256]));
  hashes.set(pin.manifestUrl, pin.manifestSha256);
  hashes.set('r/' + pin.buildId + '/version.json', digest(version));
  return { root, ...pin, assets, entries, hashes, total: files.reduce((n, f) => n + f.bytes, 0),
    worlds: assets[entries.worlds.entry].url, versionHash: digest(version) };
}

export async function sites(h, opts, edge) {
  const a = opts.audit ? opts.root : opts.a, b = opts.audit ? opts.next : opts.b;
  const A = await graph(a), B = await graph(b);
  assert.notEqual(A.buildId, B.buildId);
  for (const [path, hash] of A.hashes) if (B.hashes.has(path)) assert.equal(B.hashes.get(path), hash);
  let gate;
  const origin = await h.releaseOrigin({ a, b, edge, async beforeRequest(row) {
    if (gate?.match(row)) {
      gate.arrived.resolve(row);
      await gate.resume.promise;
    }
  } });
  function barrier(match) {
    assert.ok(!gate);
    const current = gate = { match, arrived: Promise.withResolvers(), resume: Promise.withResolvers() };
    return { arrived: current.arrived.promise, release() {
      current.resume.resolve();
      if (gate === current) gate = null;
    } };
  }
  const base = new URL(opts.prefix, origin.url).href;
  return { A, B, base, origin, barrier, prefix: opts.prefix, ledger: [], operation: 'cold',
    async close() { gate?.resume.resolve(); await origin.close(); } };
}

// Record browser delivery (including memory hits) independently of the simulated CDN.
export async function instrument(site, page, tab, { locale, worker, seed }) {
  const requests = new Map(), documents = new Map();
  const { base, A, B, ledger } = site;
  page.on('Network.requestWillBeSent', event => {
    const { request, type, requestId, documentURL, loaderId, wallTime, initiator } = event;
    if (!request.url.startsWith(base)) return;
    const path = request.url.slice(base.length);
    const verify = request.headers['X-Sgstory-Verify'] === '1';
    const kind = verify ? 'verify' : /^(checks\/|version\.json)/.test(path) ? 'probe' :
      type === 'Fetch' ? 'metadata' : 'execute';
    const row = { tab, loaderId, route: documentURL, initiator: initiator.type, url: request.url,
      path, type, kind, startedAt: wallTime * 1000, operationId: site.operation,
      buildId: path.match(/^r\/([^/]+)/)?.[1], expected: A.hashes.get(path) ?? B.hashes.get(path) };
    if (type === 'Document' && path !== 'version.json') {
      // The only mutable document in this scenario is the initial A alias.
      const pin = path === B.worlds ? B : A;
      documents.set(loaderId, pin);
      row.expected = pin.hashes.get(pin.worlds);
    }
    if (kind === 'execute') row.buildId = documents.get(loaderId)?.buildId;
    requests.set(requestId, row);
    ledger.push(row);
  });
  page.on('Network.requestServedFromCache', ({ requestId }) => {
    const row = requests.get(requestId);
    if (row) row.cache = true;
  });
  page.on('Network.responseReceived', ({ requestId, response: r }) => {
    const row = requests.get(requestId);
    if (!row) return;
    Object.assign(row, { status: r.status, cache: !!(row.cache || r.fromDiskCache),
      worker: !!r.fromServiceWorker, etag: r.headers.etag ?? r.headers.ETag });
    const source = site.origin.requests.findLast(x => x.path === site.prefix + row.path &&
      x.responseHeaders?.etag === row.etag);
    row.actual = row.injected ?? source?.sha256;
    if (row.kind === 'execute' && row.status === 200) {
      const pin = documents.get(row.loaderId);
      assert.ok(pin && (row.path === 'worlds.html' || pin.hashes.has(row.path)), 'Mixed execution ' + row.url);
      assert.equal(row.actual, row.expected, 'Execution digest ' + row.url);
    }
    if (row.kind === 'probe') {
      const pin = [A, B].find(pin => pin.versionHash === row.actual);
      row.buildId = pin?.buildId;
      row.expected = pin?.versionHash;
    }
  });
  await page.command('Page.addScriptToEvaluateOnNewDocument', { source: '(' + function (locale, worker, seed, key) {
    if (location.protocol !== 'http:') return;
    if (!worker) Object.defineProperty(navigator, 'serviceWorker', { value: undefined });
    localStorage.setItem('sgstory.locale.v1', locale);
    if (seed && !sessionStorage.getItem('e4-seeded')) {
      if (!localStorage.getItem(key)) localStorage.setItem(key, seed);
      sessionStorage.setItem('e4-seeded', '1');
    }
    localStorage.setItem('sgstory.endTurnGuard.v1', '0');
    const trace = window.switchTrace = { reads: [], writes: [], audio: 0, fetches: [], restored: false };
    addEventListener('pageshow', e => { trace.restored = e.persisted; });
    for (const [name, log] of [['getItem', 'reads'], ['setItem', 'writes']]) {
      const original = Storage.prototype[name];
      Storage.prototype[name] = function (k, ...args) {
        const value = original.call(this, k, ...args);
        if (this === localStorage) trace[log].push(k);
        return value;
      };
    }
    window.AudioContext = new Proxy(AudioContext, { construct(target, args) {
      trace.audio++;
      return Reflect.construct(target, args);
    } });
    const fetch = window.fetch;
    window.fetch = function (url, options) {
      if (options?.headers?.['X-Sgstory-Verify']) trace.fetches.push([String(url), options.cache]);
      return fetch.call(this, url, options);
    };
  }.toString() + ')(...' + JSON.stringify([locale, worker, seed, key]) + ')' });
}

export async function assertGraph(site, p, start, current, target) {
  const rows = site.ledger.slice(start);
  const verification = rows.filter(r => r.kind === 'verify');
  const fetches = await p.evaluate(() => switchTrace.fetches);
  for (const [path, expected] of target.hashes) {
    const matches = verification.filter(r => r.path === path);
    assert.ok(matches.length, 'Missing verification ' + path);
    for (const r of matches) {
      assert.equal(r.type, 'Fetch');
      assert.equal(r.status, 200);
      assert.equal(r.cache, false);
      assert.equal(r.actual, expected, path);
      assert.ok(fetches.some(([url, cache]) => url === r.url && cache === 'no-store'));
    }
  }
  assert.ok(verification.every(r => target.hashes.has(r.path)));
  assert.equal(verification.length, target.hashes.size + 2, 'Only version and manifest repeat after consent');
  const probes = rows.filter(r => r.kind === 'probe' && /^checks\/\d\d\.json$/.test(r.path));
  assert.ok(probes.length >= 3 && probes.at(-1).actual === target.versionHash);
  for (const probe of probes) {
    const slot = Math.floor(probe.startedAt / 20000) % 32;
    const observed = Math.floor(Number(probe.path.slice(7, 9)) / 2);
    assert.ok(observed === slot || (observed === (slot + 31) % 32 && probe.startedAt % 20000 < 2000));
    assert.ok(!probe.cache && !probe.worker);
  }
  assert.ok(probes.at(-1).startedAt >= verification.at(-1).startedAt);
  const pin = await p.evaluate(async () => {
    const images = [...document.images].filter(i => i.currentSrc);
    await Promise.all(images.map(i => i.decode()));
    return { id: __SG_RELEASE__.buildId, history: history.state.pin,
      urls: [...[...document.styleSheets].map(s => s.href), ...images.map(i => i.currentSrc),
        ...[...document.scripts].map(s => s.src)].filter(Boolean) };
  });
  assert.equal(pin.id, current.buildId);
  assert.equal(pin.history, current.buildId);
  for (const url of pin.urls) if (url.startsWith(site.base))
    assert.ok(current.hashes.has(url.slice(site.base.length)), 'Unexpected resource ' + url);
  for (const r of rows.filter(r => r.kind === 'execute')) {
    assert.ok(current.hashes.has(r.path), 'Foreign execution ' + r.path);
  }
}

// Both union roots contain B's immutable HTML. A stale edge must actually
// deliver A's document at B's URL, not just read that same URL from stage.
export async function inject(site, p, fault) {
  const { origin, prefix, A, B } = site;
  if (fault === 'stale-html') {
    const body = await readFile(join(A.root, A.worlds));
    const url = site.base + B.worlds;
    let count = 0;
    const off = p.on('Fetch.requestPaused', ({ requestId }) => {
      const row = site.ledger.findLast(r => r.url === url && r.kind === 'verify');
      row.injected = digest(body);
      count++;
      void p.command('Fetch.fulfillRequest', { requestId, responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'text/html' }], body: body.toString('base64') });
    });
    await p.command('Fetch.enable', { patterns: [{ urlPattern: url, resourceType: 'Fetch' }] });
    return async () => { await p.command('Fetch.disable'); off(); assert.ok(count); };
  }
  const table = Object.keys(B.entries).find(k => k.startsWith('table-'));
  const paths = fault === 'stale-headers' ? ['version.json',
    ...Array.from({ length: 64 }, (_, i) => 'checks/' + String(i).padStart(2, '0') + '.json')] :
    [fault === 'corrupt' ? B.assets[B.entries[table].entry].url : B.worlds];
  const start = origin.requests.length;
  const clear = paths.map(path => origin.fault(prefix + path, fault, { times: Infinity }));
  return () => {
    clear.forEach(fn => fn());
    assert.ok(origin.requests.slice(start).some(r => r.fault === fault), 'Unused fault ' + fault);
  };
}

export function story(start) {
  const journal = makeArcJournal(engine);
  const { snapshot } = journal.begin({ campaignId: 'e4-switch', seed: 0, initialJobId: 'warrior', start,
    loadout: { upgradedStarterIds: [], vaultCardIds: [], relicIds: [], activeKeepsake: null, principal: 0 } });
  return towerEnvelopeFor(snapshot);
}
export const slot = p => p.evaluate(k => localStorage.getItem(k), key);
export const endTurn = p => p.evaluate(() => document.querySelector('[data-control=end-turn]').click());
export const pending = p => p.until(() => !!document.querySelector('#game[data-save-pending]'));
export const unlock = p => p.evaluate(() => { window.releaseAdmission = true; });
export { holdAdmission };

export async function contend(pages) {
  const [first, second] = pages;
  const before = await slot(first);
  assert.equal(await slot(second), before);
  const writes = p => p.evaluate(k => switchTrace.writes.filter(w => w === k).length, key);
  const counts = await Promise.all(pages.map(writes));
  await holdAdmission(first);
  try {
    for (const p of pages) { await endTurn(p); await pending(p); }
  } finally { await unlock(first); }
  await Promise.all(pages.map(p => p.settled()));
  const after = await slot(first);
  assert.equal(await slot(second), after);
  const root = raw => JSON.parse(JSON.parse(raw).snapshot);
  assert.equal(root(after).revision, root(before).revision + 1);
  assert.equal(root(after).tail.at(-1).command.type, 'END_TURN');
  assert.deepEqual(root(after).tail.slice(0, -1), root(before).tail);
  const deltas = await Promise.all(pages.map(async (p, i) => (await writes(p)) - counts[i]));
  assert.deepEqual(deltas.sort(), [0, 1]);
  for (const p of pages) assert.ok(await p.evaluate(() => switchTrace.audio <= 1));
  return { writes: deltas, revision: root(after).revision };
}

// Obtain handles to the actual mounted host without a production test hook.
// Neither the router's safety predicate nor the controller is replaced.
export async function host(p) {
  await p.until(() => performance.getEntriesByType('resource').some(r => r.name.endsWith(__SG_RELEASE__.versionUrl)));
  const objectGroup = 'switch-host';
  const { result } = await p.command('Runtime.evaluate', { expression: 'Object.prototype', objectGroup });
  const { objects } = await p.command('Runtime.queryObjects', { prototypeObjectId: result.objectId, objectGroup });
  const reply = await p.command('Runtime.callFunctionOn', { objectId: objects.objectId,
    functionDeclaration: String(function () {
      const one = (...keys) => {
        const found = this.filter(o => keys.every(key => Object.hasOwn(o, key)));
        if (found.length !== 1) throw Error('Expected one ' + keys + ', got ' + found.length);
        return found[0];
      };
      switchTrace.controller = one('activateReadyBuild', 'bindPanel');
      switchTrace.router = one('navSeq', 'safeForUpdate');
      switchTrace.client = one('activateReadyBuild', 'ready');
    }) });
  await p.command('Runtime.releaseObjectGroup', { objectGroup });
  assert.ok(!reply.exceptionDetails, reply.exceptionDetails?.exception?.description);
}

// Independent client for host-contract tests. Settings intentionally cancels
// its own pending check on close, so it cannot stay open across a live drag.
// Find the already-loaded compiled export by behavior, not a minified name.
export async function client(p, pin, compatible = true) {
  await p.evaluate(async (pin, compatible) => {
    const trace = switchTrace;
    trace.test?.dispose();
    const chunks = performance.getEntriesByType('resource').filter(r =>
      r.initiatorType === 'script' && r.name.startsWith(document.baseURI + 'r/' + pin.buildId + '/js/'));
    for (const { name } of chunks) {
      const exports = await import(name);
      const create = Object.values(exports).find(f => typeof f === 'function' &&
        String(f).includes('activateReadyBuild') && String(f).includes('checkForUpdate'));
      if (!create) continue;
      trace.test = create({ ...pin, base: document.baseURI, compatible: () => compatible,
        safeForUpdate: trace.router.safeForUpdate,
        acquire() { trace.acquired = true; return null; } });
      return;
    }
    throw Error('Missing compiled release client');
  }, { buildId: pin.buildId, manifestSha256: pin.manifestSha256 }, compatible);
}
