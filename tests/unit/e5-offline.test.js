import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { CACHE_PROTOCOL, isCacheReply, isCacheRequest } from '../../src/ui/cache-protocol.js';
import { createOfflineRun, measurePackageBytes } from '../../src/ui/offline-run.js';
import { entryKeys, hasE5TablePackages, validateManifest } from '../../src/ui/release-schema.js';
import { TABLE_PACKAGE_KEYS } from '../../src/ui/table-packages.js';

const worker = readFileSync(new URL('../../tools/experience/worker.js', import.meta.url), 'utf8');
const base = 'https://game.test/sgstory/';
const buildId = 'a'.repeat(40) + '-' + 'b'.repeat(64);
const root = 'r/' + buildId + '/';
const sha = body => createHash('sha256').update(body).digest('hex');
const cup = 'table-kiln-cup-duel', cinema = 'table-cup-cinema', forge = 'table-forge-overheat';
const lobby = 'tavern-lobby';
const images = Array.from({ length: 22 }, (_, i) => 'frame-' + i);

function fixture(e5 = true) {
  const assets = {}, entries = {}, files = new Map();
  function add(id, path, type, imports = []) {
    const url = path ? root + path : 'o/' + sha(id) + '.webp';
    assets[id] = { url, sha256: sha(id), bytes: id.length, imports };
    files.set(base + url, { body: id, type });
  }
  add('worker', 'worker.js', 'text/javascript');
  add('pwa', 'manifest.webmanifest', 'application/manifest+json');
  add('common', 'js/shared-X.js', 'text/javascript');
  const tables = e5 ? TABLE_PACKAGE_KEYS : [forge, cup, 'table-dwarven-vein-dig'];
  if (e5) for (const id of images) add(id, null, 'image/webp');
  for (const key of [...entryKeys, 'story-current', 'story-quick', 'story-legacy', 'story-returns',
    'sandbox-editor', lobby, ...tables]) {
    const page = entryKeys.includes(key);
    const deps = page ? ['worker', 'pwa'] : ['common', ...(key === cinema ? images : [])];
    const optional = key === cup && e5 ? [cinema] : key === lobby ? [forge, cup] : [];
    add(key, page ? key + '.html' : 'js/' + key + '-X.js', page ? 'text/html' : 'text/javascript',
      [...deps, ...optional]);
    entries[key] = { entry: key, critical: [key, ...deps], optional };
  }
  const manifest = { schema: 'assets/1', buildId, entries, assets };
  const body = JSON.stringify(manifest), manifestSha256 = sha(body);
  const manifestUrl = root + 'assets.' + manifestSha256 + '.json';
  files.set(base + manifestUrl, { body, type: 'application/json' });
  files.set(base + root + 'version.json', { body: JSON.stringify({
    schema: 'release/1', buildId, manifestSha256, manifestUrl,
  }), type: 'application/json' });
  return { manifest, files, pin: { base, buildId, manifestSha256, entryKey: 'tavern', packageKeys: [lobby] } };
}

test('classic worker mirrors both protocol predicates and forbids payload extensions', () => {
  const protocol = readFileSync(new URL('../../src/ui/cache-protocol.js', import.meta.url), 'utf8');
  assert.equal(worker.split('const base = self.registration.scope;')[0].trim(), protocol.replaceAll('export ', '').trim());
  const request = { ...fixture().pin, protocol: CACHE_PROTOCOL, op: 'PIN', requestId: 'id', nonce: 'next' };
  const keys = Array.from({ length: 64 }, (_, i) => 'test-' + i);
  assert.ok(isCacheRequest({ ...request, packageKeys: keys }));
  for (const packageKeys of [[], [cup, cup], ['a'.repeat(65)], ['A'], ['https://game.test'], [...keys, cup]]) {
    assert.equal(isCacheRequest({ ...request, packageKeys }), false);
  }
  const reply = { ...request, ok: true, controlled: true, verifiedCount: 0, expectedCount: 0 };
  assert.ok(isCacheReply(reply, request));
  for (const field of ['seed', 'player', 'slot', 'campaign', 'hand', 'replay', 'url']) {
    assert.equal(isCacheRequest({ ...request, [field]: 'value' }), false);
    assert.equal(isCacheReply({ ...reply, [field]: 'value' }, request), false);
  }
  for (const op of ['VERIFY', 'STATUS', 'PREPARE', 'INVALIDATE']) assert.equal(isCacheRequest({ ...request, op }), false);
});

test('B and E5 wire graphs retain closure and optional boundaries', () => {
  for (const e5 of [false, true]) {
    const { manifest } = fixture(e5);
    assert.equal(Object.keys(manifest.entries).length, e5 ? 18 : 15);
    assert.equal(hasE5TablePackages(validateManifest(JSON.stringify(manifest), buildId)), e5);
    assert.throws(() => validateManifest(JSON.stringify(manifest).replace('"entry":', '"entry":0,"entry":')));
    manifest.entries[cup].optional.push('common');
    assert.throws(() => validateManifest(manifest));
    manifest.entries[cup].optional.pop();
    manifest.assets.worker.imports.push('pwa');
    manifest.entries[cup].optional.push('worker');
    assert.throws(() => validateManifest(manifest));
  }
});

test('base and incremental cinema count shared assets once and omit controls', () => {
  const { manifest } = fixture();
  assert.equal(measurePackageBytes(manifest, [cup, cup, lobby]), cup.length + lobby.length + 'common'.length);
  assert.equal(measurePackageBytes(manifest, [cinema], { excludeKeys: [cup] }), cinema.length + images.join('').length);
  for (const url of ['sw.js', 'version.json', 'manifest.webmanifest']) {
    manifest.assets.common.url = root + url;
    assert.equal(measurePackageBytes(manifest, [cup]), cup.length);
  }
});

// Run the classic worker and real MessageChannels. Substitute in-memory persistence
// at the metadata boundary (offline-run.test.js exercises IDB commit and abort).
function setup(script = worker, timeoutMs = 2000) {
  const { files, pin, manifest } = fixture();
  const stores = new Map(), rows = new Map(), gets = [], messages = [], faults = {};
  const source = { id: 'tab', url: base + 'tavern.html' };
  const handlers = {};
  const self = { registration: { scope: base }, clients: { matchAll: async () => [source] },
    addEventListener(name, fn) { handlers[name] = fn; } };
  const caches = {
    delete: name => stores.delete(name),
    open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        match: url => store.get(url),
        put(url, response) {
          if (faults.quota === url) throw new DOMException('Full', 'QuotaExceededError');
          store.set(url, response);
        },
      };
    },
  };
  function response(url, { body, type }) {
    return Object.defineProperty(new Response(body, { headers: { 'Content-Type': type } }), 'url', { value: url });
  }
  runInNewContext(script + '\nmetadata = persist;', {
    self, caches, crypto, URL, TextDecoder, TextEncoder, Response,
    async persist(mode, operation) {
      return operation({ get: key => ({ result: rows.get(key) }), getAll: () => ({ result: [...rows.values()] }),
        put: (value, key) => rows.set(key, value), delete: key => rows.delete(key) }).result;
    },
    async fetch(url, init) {
      assert.equal(init.method ?? 'GET', 'GET');
      gets.push(url);
      return response(url, files.get(url));
    },
  });
  async function send(data) {
    let reply, done;
    handlers.message({ data, source, ports: [{ postMessage(value) { reply = value; } }],
      waitUntil(value) { done = value; } });
    await done;
    return reply;
  }
  const host = new EventTarget(), container = new EventTarget();
  host.location = new URL(source.url);
  host.navigator = { serviceWorker: container };
  const controller = {
    scriptURL: base + 'sw.js',
    async postMessage(data, [port]) {
      messages.push(data);
      const result = await send(data);
      if (faults.hold && data.op === 'VERIFY') await faults.hold();
      if (result) port.postMessage(result);
      port.close();
    },
  };
  container.controller = controller;
  container.register = async () => ({ scope: base, active: controller });
  const client = createOfflineRun({ built: true, ...pin, root: base, window: host, timeoutMs,
    onChange: state => { if (state.available) faults.ready?.(); } });
  const request = (op, packageKeys) => ({ protocol: CACHE_PROTOCOL, ...pin, op, requestId: 'id', packageKeys });
  const url = id => base + manifest.assets[id].url;
  return { client, send, request, stores, rows, gets, messages, host, container, manifest, faults, url, response };
}

test('unknown members cannot stage, verify, report or invalidate the current pin', async () => {
  const { client, send, request, rows, stores, gets } = setup();
  await client.afterPaint();
  const pin = rows.get('client:tab');
  gets.length = 0;
  for (const op of ['PIN', 'PREPARE', 'VERIFY', 'STATUS', 'INVALIDATE']) {
    assert.equal((await send(request(op, [lobby, 'table-unknown']))).ok, false);
    assert.equal(rows.get('client:tab'), pin);
    assert.equal(stores.size, 0);
  }
  assert.ok(pin);
  assert.deepEqual(gets, []);
  assert.equal((await send(request('PREPARE', [cup, forge]))).ok, false);
});

test('Cup base omits cinema and 22 WebPs, cold Tavern verifies exactly lobby plus Forge', async () => {
  const { client, manifest, messages, gets, url, stores, rows } = setup();
  await client.afterPaint();
  const pin = rows.get('client:tab');
  const table = client.table(cup, manifest);
  assert.equal(table.status, 'download');
  assert.equal(stores.size, 0);
  assert.ok(await table.download());
  assert.ok(await table.verify());
  assert.equal(client.state.available, false);
  assert.ok(![cinema, ...images, lobby, forge].some(id => gets.includes(url(id))));
  const joint = client.table(forge, manifest, { packageKeys: [lobby, forge] });
  assert.deepEqual(joint.packageKeys, [lobby, forge]);
  gets.length = 0;
  assert.ok(await joint.download());
  assert.deepEqual(messages.slice(-2).map(m => [m.op, m.packageKeys]), [['PREPARE', [lobby, forge]], ['VERIFY', [lobby, forge]]]);
  assert.deepEqual(gets.filter(path => !path.endsWith('.json')).sort(),
    ['index', 'tavern', 'worker', 'pwa', 'common', lobby, forge].map(url).sort());
  assert.equal(rows.get('client:tab'), pin);
  assert.equal(client.state.available, false);
  const optional = client.table(cinema, manifest, { excludeKeys: [cup] });
  assert.equal(optional.bytes, cinema.length + images.join('').length);
  assert.ok(await optional.download());
  assert.ok(images.every(id => gets.includes(url(id))));
  assert.equal(table.status, 'ready');
  assert.equal(optional.status, 'ready');
  assert.equal(client.state.available, false);
});

test('run changes revoke synchronously, deduplicate, require a new PIN and tolerate missing cinema', async () => {
  const { client, manifest, messages } = setup();
  await client.afterPaint();
  assert.ok(await client.prepare());
  messages.length = 0;
  client.setRun([lobby, cup, cup]);
  assert.equal(client.state.available, false);
  assert.equal(messages.length, 0);
  assert.ok(await client.prepare());
  assert.deepEqual(messages.map(m => m.op), ['PIN', 'PREPARE', 'VERIFY']);
  assert.ok(messages.every(m => m.packageKeys.join() === [lobby, cup].join()));
  assert.equal(await client.table(cinema, manifest).verify(), false);
  assert.ok(client.state.available);
  for (const invalid of [[cup], ['../bad'], [], [lobby, null]]) {
    client.setRun(invalid);
    assert.equal(client.state.available, false);
    assert.equal(await client.verify(), false);
  }
});

test('quota rollback retains the previous union, corruption and eviction revoke readiness', async () => {
  const { client, stores, faults, url, response } = setup();
  await client.afterPaint();
  client.setRun([lobby, cup]);
  assert.ok(await client.prepare());
  const [original] = stores.values();
  faults.quota = url(cup);
  assert.equal(await client.prepare(), false);
  assert.equal(client.state.available, false);
  assert.equal(stores.size, 1);
  assert.ok(await client.verify());
  const good = original.get(url(cup));
  original.set(url(cup), response(url(cup), { body: 'x'.repeat(cup.length), type: 'text/javascript' }));
  assert.equal(await client.verify(), false);
  assert.equal(client.state.available, false);
  original.set(url(cup), good);
  assert.ok(await client.verify());
  original.delete(url(lobby));
  assert.equal(await client.verify(), false);
  assert.equal(client.state.available, false);
});

test('BFCache, INVALIDATE, cancellation and controller loss discard stale evidence', async () => {
  const { client, host, container, faults, request, manifest } = setup();
  await client.afterPaint();
  assert.ok(await client.prepare());
  host.dispatchEvent(new Event('pagehide'));
  assert.equal(client.state.available, false);
  const restored = Promise.withResolvers();
  faults.ready = restored.resolve;
  host.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  await restored.promise;
  container.dispatchEvent(Object.assign(new Event('message'), {
    source: container.controller, data: request('INVALIDATE', [lobby]),
  }));
  assert.equal(client.state.available, false);
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  faults.hold = () => { started.resolve(); return resume.promise; };
  const table = client.table(forge, manifest);
  const pending = table.download();
  await started.promise;
  client.setRun([lobby, forge]);
  resume.resolve();
  assert.equal(await pending, false);
  assert.equal(table.status, 'retry');
  assert.ok(await client.prepare());
  container.controller = null;
  assert.equal(client.state.available, false);
  container.dispatchEvent(new Event('controllerchange'));
  assert.equal(await client.verify(), false);
});

test('an old controller can verify single tables and a silent controller times out', async () => {
  const legacy = worker.replace('const table = isTableSelection(message.packageKeys);',
    "const table = message.packageKeys.length === 1 && message.packageKeys[0].startsWith('table-');");
  const { client, manifest, container } = setup(legacy, 500);
  await client.afterPaint();
  assert.ok(await client.table(cup, manifest).download());
  assert.equal(await client.table(forge, manifest, { packageKeys: [lobby, forge] }).download(), false);
  assert.equal(client.state.available, false);
  assert.ok(await client.prepare());
  container.controller.postMessage = (_, [port]) => port.close();
  assert.equal(await client.verify(), false);
  assert.equal(client.state.available, false);
});

test('a late registration cannot auto-verify a replacement run', async () => {
  const { client, container, messages } = setup();
  const registration = Promise.withResolvers();
  container.register = () => registration.promise;
  const pending = client.afterPaint();
  client.setRun([lobby, forge]);
  registration.resolve({ scope: base, active: container.controller });
  await pending;
  assert.deepEqual(messages, []);
  assert.ok(await client.prepare());
  assert.deepEqual(messages.map(m => m.op), ['PIN', 'PREPARE', 'VERIFY']);
});
