import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReleaseClient } from '../../src/ui/release-client.js';
import { entryKeys, validateManifest, validateRelease } from '../../src/ui/release-schema.js';
import { createVersionProbe, probePaths, OfflineError } from '../../src/ui/version-probe.js';

const base = 'https://game.test/sgstory/';
const build = char => char.repeat(40) + '-' + char.repeat(64);
const hash = body => createHash('sha256').update(body).digest('hex');
const epoch = 1_800_000_000_000;
const date = time => new Date(time).toUTCString();

function fixture(buildId, extraPackages = []) {
  const root = 'r/' + buildId + '/', files = new Map(), entries = {}, assets = {};
  function add(id, name, type, imports = []) {
    const body = id + buildId;
    const sha256 = hash(body);
    const url = name ? root + name : 'o/' + sha256 + '.webp';
    assets[id] = { url, sha256, bytes: body.length, imports };
    files.set(url, [body, type]);
  }
  add('art', null, 'image/webp');
  add('sw', 'worker.js', 'text/javascript');
  add('pwa', 'manifest.webmanifest', 'application/manifest+json');
  const packages = ['story-quick', 'story-current', 'story-legacy', 'sandbox-editor', 'tavern-lobby', 'table-test',
    ...extraPackages];
  for (const key of packages) {
    add(key, 'js/' + key + '-XYZ.js', 'text/javascript', ['art']);
    entries[key] = { entry: key, critical: [key, 'art'], optional: [] };
  }
  for (const key of entryKeys) {
    add(key, key + '.html', 'text/html', ['sw', 'pwa', ...packages]);
    entries[key] = { entry: key, critical: [key, 'pwa', 'sw'], optional: packages.slice() };
  }
  const manifest = { schema: 'assets/1', buildId, entries, assets };
  const data = JSON.stringify(manifest), manifestSha256 = hash(data);
  const manifestUrl = root + 'assets.' + manifestSha256 + '.json';
  const pin = { schema: 'release/1', buildId, manifestUrl, manifestSha256 };
  files.set(manifestUrl, [data, 'application/json']);
  files.set(root + 'version.json', [JSON.stringify(pin), 'application/json']);
  return { pin, manifest, files };
}
const A = fixture(build('a')), B = fixture(build('b'));

function response(body, type = 'application/json', headers = {}, status = 200) {
  return new Response(body, { status, headers: { 'Content-Type': type, Date: date(epoch),
    Age: '0', 'X-Cache': 'MISS', ...headers } });
}

test('story-returns is optional and does not authorize arbitrary story packages', () => {
  const { manifest } = fixture(build('b'), ['story-returns']);
  assert.equal(validateManifest(manifest), manifest);
  assert.equal(validateManifest(B.manifest), B.manifest);
  assert.throws(() => validateManifest(fixture(build('b'), ['story-arbitrary']).manifest));
});

test('strict wire keys, bounded IDs, paths and graph closure', () => {
  assert.deepEqual(validateRelease(JSON.stringify(B.pin)), B.pin);
  assert.deepEqual(validateManifest(JSON.stringify(B.manifest)), B.manifest);
  for (const value of [B.pin, B.manifest]) {
    const parse = value === B.pin ? validateRelease : validateManifest;
    assert.throws(() => parse({ ...value, extra: 1 }));
    assert.throws(() => parse({ ...value, schema: 'unknown' }));
    assert.throws(() => parse(JSON.stringify(value).replace('{', '{"sch\\u0065ma":0,')));
    assert.throws(() => parse(value, A.pin.buildId));
  }
  assert.throws(() => validateManifest(JSON.stringify(B.manifest).replace('"bytes":', '"bytes":1,"bytes":')));
  assert.throws(() => validateRelease({ ...B.pin, manifestSha256: 'z'.repeat(64) }));
  assert.throws(() => validateRelease({ ...B.pin, buildId: 'B' }));
  const bad = mutate => {
    const { entries, assets } = structuredClone(B.manifest);
    mutate(assets, entries);
    assert.throws(() => validateManifest({ ...B.manifest, entries, assets }));
  };
  for (const path of ['https://evil.test/a', '//evil', '/sgstory/', '../a', 'o/x.webp', 'js//a-b.js',
    'js/a\\b-c.js', 'js/./a-b.js', 'js/a-b.js?', 'js/a-b.js#', 'js/%252e-a.js', 'js/%2F-a.js',
    A.manifest.assets.index.url, 'src/file.js']) {
    assert.throws(() => validateRelease({ ...B.pin, manifestUrl: path }));
    bad(a => { a['table-test'].url = path.startsWith('js/') ? 'r/' + B.pin.buildId + '/' + path : path; });
  }
  for (const bytes of [0, -1, 1.5, '12', 1e12]) bad(a => { a.art.bytes = bytes; });
  bad(a => { a.art.sha256 = 'a'.repeat(64); });
  bad(a => { a.art.sha256 = 'f'; });
  bad(a => { a.sw.url = a.pwa.url; });
  bad(a => { a.art.extra = 1; });
  bad(a => { a.sw.imports.push('missing'); });
  bad((a, e) => { delete e.kiln; });
  bad((a, e) => { delete e['story-current']; });
  bad((a, e) => { e.index.entry = 'custom'; });
  bad((a, e) => { e.index.critical.pop(); });
  bad((a, e) => { e.index.optional.pop(); });
  bad((a, e) => { e.index.optional.push('index'); });
  bad((a, e) => { e.index.critical.push('sw'); });
  bad((a, e) => { e.index.critical.push('missing'); });
  bad((a, e) => { e.index.optional.push('missing'); });
  bad(a => { a.unused = { ...a.sw, url: 'r/' + B.pin.buildId + '/js/orphan-XYZ.js' }; });
});

test('64 paths, UTC wrap, bounded rollover, concurrent observations, stale root ignored', async () => {
  const paths = Array.from({ length: 32 }, (_, i) => probePaths(i * 20000)).flat();
  assert.deepEqual(paths, Array.from({ length: 64 }, (_, i) => 'checks/' + String(i).padStart(2, '0') + '.json'));
  assert.deepEqual(probePaths(640000), probePaths(0));
  let time = epoch, waits = 0;
  const logs = [];
  const probe = createVersionProbe({ base, now: () => time, sleep: async ms => { time += ms; },
    observe: log => logs.push(log), onWait: () => waits++, fetch(url, init) {
      assert.equal(init.method, 'GET');
      assert.equal(init.mode, 'same-origin');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      assert.ok(init.signal instanceof AbortSignal);
      const stale = time === epoch || url === base + 'version.json';
      return response(JSON.stringify(stale ? A.pin : B.pin), undefined,
        { Date: date(time), 'X-Cache': stale ? 'HIT, MISS' : 'MISS, MISS' });
    } });
  const result = probe();
  assert.equal(probe(), result);
  assert.deepEqual(await result, B.pin);
  assert.equal(waits, 1);
  assert.deepEqual(logs.map(l => l.url.slice(base.length)).sort(),
    ['version.json', 'version.json', ...probePaths(epoch), probePaths(time)[0]].sort());
});

test('Pages requires positive freshness evidence, local mode is explicit, contradictory fresh pointers fail', async () => {
  for (const headers of [{ Age: '1' }, { Warning: '110' }, { 'X-Cache': 'STALE' }, { 'X-Cache': 'MISS, HIT' },
    { Date: date(epoch - 3000) }, { Date: date(epoch + 3000) }, { Date: 'invalid' }, null]) {
    let time = epoch, count = 0;
    const options = { base, now: () => time, sleep: async ms => { time += ms; }, fetch() {
      count++;
      const res = response(JSON.stringify(A.pin), undefined, { Date: date(time), ...headers });
      if (!headers) for (const key of ['Age', 'X-Cache']) res.headers.delete(key);
      return res;
    } };
    await assert.rejects(createVersionProbe(options)(), OfflineError);
    assert.equal(count, 6);
    if (!headers) assert.deepEqual(await createVersionProbe({ ...options, mode: 'local' })(), A.pin);
  }
  const probe = createVersionProbe({ base, now: () => epoch,
    fetch: url => response(JSON.stringify(url.endsWith('version.json') ? A.pin : B.pin)) });
  await assert.rejects(probe(), TypeError);
});

function harness(extra = {}) {
  const requests = [], messages = [], navigations = [], progress = [];
  let active = 0, max = 0;
  const state = { target: B, safe: true, locked: false, valid: true, requests, messages, navigations, progress,
    get max() { return max; } };
  const client = createReleaseClient({ base, buildId: A.pin.buildId, now: () => epoch,
    onProgress: p => progress.push(p), compatible: () => true, safeForUpdate: () => state.safe,
    acquire() {
      state.locked = true;
      return { valid: () => state.valid, release() { state.locked = false; }, drain: () => state.drain?.(),
        entryKey: 'worlds', packageKeys: ['story-current'] };
    },
    worker: () => ({ postMessage: message => messages.push(message) }),
    location: { replace: url => navigations.push(url) },
    async fetch(url, init) {
      const path = url.slice(base.length);
      requests.push(path);
      if (!path.startsWith('r/') && !path.startsWith('o/')) return response(JSON.stringify(state.target.pin));
      assert.equal(init.headers['X-Sgstory-Verify'], '1');
      max = Math.max(++active, max);
      await Promise.resolve();
      active--;
      const file = B.files.get(path) ?? A.files.get(path);
      return state.override?.(path, file, init) ?? response(...file);
    }, ...extra });
  return Object.assign(state, { client });
}

test('full graph, bounded concurrency, backup recheck, immutable navigation and minimal PIN', async () => {
  const h = harness();
  const p = h.client.checkForUpdate();
  assert.equal(h.client.checkForUpdate(), p);
  assert.equal(await p, 'ready');
  assert.equal(h.max, 4);
  for (const key of B.files.keys()) assert.ok(h.requests.includes(key));
  assert.deepEqual(h.requests.filter(p => p.startsWith('checks/')), probePaths(epoch));
  assert.equal(h.progress[0].remaining, Object.values(B.manifest.assets).reduce((n, a) => n + a.bytes, 0));
  assert.equal(h.progress.at(-1).remaining, 0);
  assert.ok(Object.isFrozen(h.client.ready));
  assert.equal(h.messages.length, 0);
  h.safe = false;
  assert.equal(await h.client.activateReadyBuild(), false);
  assert.equal(h.locked, false);
  h.safe = true;
  const activation = h.client.activateReadyBuild();
  assert.equal(await h.client.activateReadyBuild(), false);
  assert.equal(await activation, true);
  assert.deepEqual(h.navigations, [base + B.manifest.assets.worlds.url + '#camp']);
  assert.deepEqual(h.messages, [{ schema: 'cache-protocol/1', op: 'PIN', requestId: h.messages[0].requestId,
    base, entryKey: 'worlds', packageKeys: [], buildId: B.pin.buildId, manifestSha256: B.pin.manifestSha256 }]);
  assert.equal(h.locked, true);
  assert.equal(await h.client.activateReadyBuild(), false);
});

test('corrupt bytes, wrong MIME, missing, redirected, mismatch and disconnected assets', async () => {
  for (const [fault, expected] of [
    [([body, type]) => response('x'.repeat(body.length), type), 'invalid'],
    [([body, type]) => response(body.slice(1), type), 'invalid'],
    [([body]) => response(body, 'text/html'), 'invalid'],
    [() => response('', 'text/plain', {}, 404), 'invalid'],
    [() => ({ status: 200, redirected: true }), 'invalid'],
    [() => { throw new Error('network'); }, 'offline'],
  ]) {
    const h = harness();
    h.override = (path, file) => path === B.manifest.assets['table-test'].url ? fault(file) : undefined;
    assert.equal(await h.client.checkForUpdate(), expected);
    assert.equal(h.client.ready, null);
    assert.equal(h.client.buildId, A.pin.buildId);
  }
  for (const path of [B.pin.manifestUrl, 'r/' + B.pin.buildId + '/version.json']) {
    const h = harness();
    h.override = key => key === path ? response(JSON.stringify(A.pin)) : undefined;
    assert.equal(await h.client.checkForUpdate(), 'invalid');
  }
});

test('same pin, unauthorized regression, reader mismatch, changed final pointer', async () => {
  const h = harness();
  h.target = A;
  assert.equal(await h.client.checkForUpdate(), 'current');
  h.target = B;
  assert.equal(await h.client.checkForUpdate(), 'ready');
  h.target = A;
  assert.equal(await h.client.checkForUpdate(), 'invalid');
  assert.equal(await harness({ compatible: () => false }).client.checkForUpdate(), 'invalid');
  const changed = harness();
  changed.override = (key, file) => {
    if (key === B.pin.manifestUrl) changed.target = A;
    return response(...file);
  };
  assert.equal(await changed.client.checkForUpdate(), 'invalid');
});

test('cancellation supersedes an uncooperative pending fetch', async () => {
  const pending = Promise.withResolvers(), started = Promise.withResolvers();
  const h = harness();
  h.override = () => { started.resolve(); return pending.promise; };
  const old = h.client.checkForUpdate();
  await started.promise;
  h.client.cancel();
  h.override = null;
  assert.equal(await h.client.checkForUpdate(), 'ready');
  pending.resolve(response('broken'));
  assert.equal(await old, 'offline');
  assert.equal(h.client.status, 'ready');
});

test('concurrent writer during drain or asset read prevents activation and releases latch', async () => {
  for (const duringDrain of [true, false]) {
    const h = harness();
    assert.equal(await h.client.checkForUpdate(), 'ready');
    const conflict = () => { assert.ok(h.locked); h.valid = false; };
    if (duringDrain) h.drain = conflict;
    else h.override = conflict;
    assert.equal(await h.client.activateReadyBuild(), false);
    assert.equal(h.locked, false);
    assert.equal(h.client.ready, null);
    assert.deepEqual(h.navigations, []);
    assert.deepEqual(h.messages, []);
  }
});

test('dev mode has no network or worker actions', async () => {
  const client = createReleaseClient({ fetch: assert.fail, worker: assert.fail });
  assert.equal(client.status, 'dev');
  assert.equal(await client.checkForUpdate(), 'offline');
  assert.equal(await client.activateReadyBuild(), false);
  assert.equal(client.status, 'dev');
});

test('abort during rollover or a hung probe stops retries and aborts in-flight GETs', async () => {
  for (const hung of [false, true]) {
    const controller = new AbortController(), waiting = Promise.withResolvers(), signals = [];
    const probe = createVersionProbe({ base, now: () => epoch, onWait: waiting.resolve,
      fetch(url, init) {
        signals.push(init.signal);
        if (hung) {
          waiting.resolve();
          return new Promise(() => {});
        }
        return response('{}', undefined, { Age: '2' });
      } });
    const pending = probe(controller.signal);
    await waiting.promise;
    controller.abort();
    await assert.rejects(pending, OfflineError);
    assert.equal(signals.length, hung ? 2 : 3);
    assert.ok(signals.every(signal => signal.aborted));
  }
});

test('current digest mismatch, quota failure and absent reader approval fail closed', async () => {
  const h = harness({ manifestSha256: B.pin.manifestSha256 });
  h.target = A;
  assert.equal(await h.client.checkForUpdate(), 'invalid');
  for (const options of [{ prepareOffline: async () => false }, { compatible: undefined }]) {
    const { client } = harness(options);
    assert.equal(await client.checkForUpdate(), 'invalid');
    assert.equal(await client.activateReadyBuild(), false);
  }
});

test('loss of eligibility at worker acknowledgment or pointer recheck leaves A in place', async () => {
  for (const change of ['hidden', 'writer', 'pointer']) {
    const doc = new EventTarget(), worker = {};
    const h = harness({ document: doc, worker: () => worker, pinWorker: async () => {
      if (change === 'hidden') {
        doc.hidden = true;
        doc.dispatchEvent(new Event('visibilitychange'));
      } else h.valid = false;
      return true;
    } });
    assert.equal(await h.client.checkForUpdate(), 'ready');
    if (change === 'pointer') h.target = A;
    assert.equal(await h.client.activateReadyBuild(), false);
    assert.equal(h.locked, false);
    assert.deepEqual(h.navigations, []);
    h.client.dispose();
  }
});

test('online-only activation and cyclic imports work without a service worker', async () => {
  const cyclic = structuredClone(B.manifest);
  cyclic.assets.sw.imports.push('pwa');
  cyclic.assets.pwa.imports.push('sw');
  assert.equal(validateManifest(cyclic), cyclic);
  const h = harness({ worker: () => null });
  assert.equal(await h.client.checkForUpdate(), 'ready');
  assert.equal(await h.client.activateReadyBuild(), true);
  assert.equal(h.navigations.length, 1);
  assert.deepEqual(h.messages, []);
});

test('a busy host declines the latch without queuing an automatic retry', async () => {
  let attempts = 0;
  const h = harness({ acquire() { attempts++; return false; } });
  assert.equal(await h.client.checkForUpdate(), 'ready');
  assert.equal(await h.client.activateReadyBuild(), false);
  assert.equal(h.client.status, 'ready');
  assert.equal(attempts, 1);
  assert.deepEqual(h.navigations, []);
});
