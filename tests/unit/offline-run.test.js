import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { CACHE_PROTOCOL, isCacheRequest, isCacheReply } from '../../src/ui/cache-protocol.js';
import { createOfflineRun } from '../../src/ui/offline-run.js';

const worker = readFileSync(new URL('../../tools/experience/worker.js', import.meta.url), 'utf8');
const sha = body => createHash('sha256').update(body).digest('hex');
const base = 'https://example.org/sgstory/';
const modes = ['index', 'worlds', 'tavern', 'custom', 'classic', 'kiln'];
function release(letter, root = base) {
  const buildId = letter.repeat(40) + '-' + letter.repeat(64);
  const dir = 'r/' + buildId + '/';
  const assets = {}, entries = {}, files = new Map();
  function asset(key, path, body, type, critical = []) {
    files.set(root + path, { body, type });
    assets[key] = { url: path, sha256: sha(body), bytes: Buffer.byteLength(body), imports: critical };
    entries[key] = { entry: key, critical, optional: [] };
    return root + path;
  }
  const js = asset('story-current', dir + 'js/start-A.js', 'run' + letter, 'text/javascript');
  const table = asset('table-dice', dir + 'js/dice-A.js', 'dice' + letter, 'application/javascript');
  const css = asset('theme', 'o/' + sha(letter) + '.css', letter, 'text/css');
  for (const key of modes) asset(key, dir + key + '.html', key + letter, 'text/html', ['theme']);
  const manifest = { schema: 'assets/1', buildId, entries, assets };
  const body = JSON.stringify(manifest);
  const manifestSha256 = sha(body);
  const manifestUrl = dir + 'assets.' + manifestSha256 + '.json';
  const version = { schema: 'release/1', buildId, manifestSha256, manifestUrl };
  files.set(root + manifestUrl, { body, type: 'application/json' });
  files.set(root + dir + 'version.json', { body: JSON.stringify(version), type: 'application/json' });
  const pin = { base: root, buildId, manifestSha256, entryKey: 'worlds', packageKeys: ['story-current'] };
  return { pin, js, table, css, manifest, files, page: root + dir + 'worlds.html' };
}
const request = (pin, op = 'PIN') => ({ protocol: CACHE_PROTOCOL, requestId: 'x', op, ...pin });
function response(url, { body, type, status = 200, final = url }) {
  const result = new Response(body, { status, headers: { 'content-type': type } });
  Object.defineProperty(result, 'url', { value: final });
  return result;
}

function setup(root = base) {
  const a = release('a', root), b = release('b', root);
  const origin = new Map([...a.files, ...b.files]);
  const stores = new Map(), rows = new Map(), events = {};
  const source = { id: 'one', url: root + 'worlds.html' };
  const second = { ...source, id: 'two' };
  const faults = {};
  const caches = {
    async delete(name) { return stores.delete(name); },
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        async put(url, res) {
          if (url === faults.quota) throw new DOMException('full', 'QuotaExceededError');
          store.set(url, res);
          if (url === faults.corrupt) store.set(url, response(url, { body: 'oops', type: 'text/javascript' }));
          if (url === faults.evict) store.delete(store.keys().next().value);
        },
        async match(url) {
          const value = store.get(url);
          if (value) return response(value.url, { body: await value.clone().text(), type: value.headers.get('content-type') });
        },
      };
    },
  };
  const indexedDB = {
    open(name) {
      assert.match(name, /^sgstory-assets-v1-[a-f0-9]{64}$/);
      const open = {};
      queueMicrotask(() => {
        if (faults.denied) return open.onerror();
        open.result = {
          close() {},
          transaction() {
            const writes = [];
            const tx = { objectStore: () => ({
              get: key => ({ result: rows.get(key) }), getAll: () => ({ result: [...rows.values()] }),
              put(value, key) { writes.push(() => rows.set(key, value)); return {}; },
              delete(key) { writes.push(() => rows.delete(key)); return {}; },
            }) };
            queueMicrotask(() => {
              if (faults.abort) return tx.onabort();
              for (const apply of writes) apply();
              tx.oncomplete();
            });
            return tx;
          },
        };
        open.onsuccess();
      });
      return open;
    },
  };
  function restart() {
    const self = {
      registration: { scope: root },
      addEventListener(type, listener) { events[type] = listener; },
      clients: { matchAll: async () => [source, second], get: async () => null },
    };
    runInNewContext(worker, {
      self, URL, crypto, Response, TextEncoder, TextDecoder, indexedDB, caches,
      async fetch(input) {
        const url = input.url ?? input;
        if (faults.offline || !origin.has(url)) throw new Error('offline');
        return response(url, origin.get(url));
      },
    });
  }
  restart();
  function message(data, client = source) {
    let reply, done;
    events.message({ data, source: client, ports: [{ postMessage(value) { reply = value; } }],
      waitUntil(value) { done = value; } });
    return done?.then(() => reply);
  }
  function get(url, navigation = false, ids = {}, headers) {
    let result;
    events.fetch({ request: { method: 'GET', url, headers, mode: navigation ? 'navigate' : 'cors' },
      ...ids, respondWith(promise) { result = promise; } });
    return result;
  }
  function browser(onChange) {
    const host = new EventTarget();
    host.location = new URL(source.url);
    const container = new EventTarget();
    host.navigator = { serviceWorker: container };
    const calls = [];
    const controller = {
      scriptURL: root + 'sw.js',
      async postMessage(data, [port]) {
        const reply = await message(data);
        if (faults.hold && data.op === 'VERIFY') await faults.hold();
        port.postMessage(faults.reply?.(reply) ?? reply);
        port.close();
      },
    };
    container.controller = controller;
    container.register = async (...args) => { calls.push(args); return { scope: root, active: controller }; };
    const client = createOfflineRun({ built: true, root, window: host, onChange, ...a.pin });
    return { client, host, container, calls };
  }
  const send = (op, release = a, client) => message(request(release.pin, op), client);
  return { a, b, origin, faults, stores, rows, restart, message, get, browser, send, second };
}

test('protocol rejects unknown fields, game data and noncanonical pins on both sides', async () => {
  const { a, message, rows } = setup();
  const valid = request(a.pin);
  assert.ok(isCacheRequest(valid));
  for (const key of ['hero', 'hand', 'seed', 'playerId', 'account', 'slot', 'revision', 'replay', 'other']) {
    const bad = { ...valid, [key]: 'x' };
    assert.equal(isCacheRequest(bad), false);
    assert.equal(message(bad), undefined);
  }
  for (const changes of [{ op: 'OTHER' }, { base: base + '../' }, { entryKey: 'other' }, { buildId: 'a' },
    { packageKeys: ['x', 'x'] }, { packageKeys: ['../'] }, { op: 'VERIFY', nonce: 'test' }]) {
    assert.equal(isCacheRequest({ ...valid, ...changes }), false);
  }
  assert.equal((await message({ ...valid, base: 'https://example.org/' })).ok, false);
  assert.equal((await message(valid, { url: base, id: 'rogue' })).ok, false);
  assert.equal(rows.size, 0);
  const reply = await message(valid);
  assert.ok(isCacheReply(reply, valid));
  assert.equal(isCacheReply({ ...reply, hero: 1 }, valid), false);
});

test('PREPARE keeps A through quota, corrupt writes, partial eviction and failed metadata', async () => {
  const { a, b, faults, stores, send, origin } = setup();
  assert.ok((await send('PIN')).ok);
  assert.ok((await send('PREPARE')).ok);
  const original = [...stores.keys()];
  assert.ok(!stores.get(original[0]).has(a.table));
  for (const fault of ['quota', 'corrupt', 'evict', 'abort']) {
    faults[fault] = fault === 'abort' ? true : b.js;
    assert.equal((await send('PREPARE', b)).ok, false, fault);
    delete faults[fault];
    assert.deepEqual([...stores.keys()], original);
    assert.ok((await send('VERIFY')).ok);
  }
  const good = origin.get(b.js);
  for (const change of [{ body: 'runx' }, { type: 'text/html' }, { status: 404 }, { final: a.js }]) {
    origin.set(b.js, { ...good, ...change });
    assert.equal((await send('PREPARE', b)).ok, false);
    assert.deepEqual([...stores.keys()], original);
  }
  faults.denied = true;
  assert.equal((await send('VERIFY')).ok, false);
});

test('public controls pass through, immutable resources require exact URL, digest and MIME', async () => {
  const { a, get, send, faults, stores } = setup();
  for (const url of ['version.json', 'checks/00.json', 'checks/63.json?t', 'other.js']) {
    assert.equal(get(base + url), undefined);
  }
  assert.equal(get('https://example.org/' + a.js.slice(base.length)), undefined);
  await send('PIN');
  await send('PREPARE');
  faults.offline = true;
  assert.equal(await (await get(a.js)).text(), 'runa');
  assert.equal(await (await get(a.css)).text(), 'a');
  for (const url of [a.js + '?v', a.js + '%20', a.table, a.js.replace('start', 'unknown')]) {
    assert.equal((await get(url)).type, 'error');
  }
  stores.values().next().value.set(a.js, response(a.js, { body: 'runx', type: 'text/javascript' }));
  assert.equal((await get(a.js)).type, 'error');
  assert.equal((await send('VERIFY')).ok, false);
});

test('restart preserves per-client navigation, explicit builds and offline chooser on both mounts', async () => {
  for (const root of [base, 'https://example.org/']) {
    const { a, b, second, get, send, message, restart, faults, origin } = setup(root);
    const alias = root + 'worlds.html';
    await send('PIN');
    await send('PREPARE');
    faults.offline = true;
    assert.equal(await (await get(alias, true)).text(), 'worldsa');
    assert.equal((await get(b.page, true)).status, 503);
    faults.offline = false;
    origin.set(alias, { body: 'live', type: 'text/html' });
    await send('PIN', b, second);
    await send('PREPARE', b, second);
    assert.equal((await send('VERIFY', b)).ok, false);
    assert.ok((await message({ ...request(b.pin), nonce: 'handoff' })).ok);
    assert.equal(await (await get(b.page + '#camp', true, { clientId: 'one' })).text(), 'worldsb');
    assert.equal(await (await get(alias, true)).text(), 'live');
    restart();
    faults.offline = true;
    const nav = async (url, ids) => (await get(url, true, ids)).text();
    assert.equal(await nav(alias, { replacesClientId: 'one', resultingClientId: 'new' }), 'worldsa');
    assert.equal(await nav(alias, { clientId: 'new' }), 'worldsa');
    assert.equal(await nav(alias, { clientId: second.id }), 'worldsb');
    assert.equal(await nav(b.page, { clientId: 'one' }), 'worldsb');
    assert.match(await nav(alias), /选择版本 .*Choose a build/);
    assert.match(await nav(root + 'tavern.html'), /离线包不可用 .*Offline package unavailable.*[\s\S]*Retry/);
  }
});

test('offline missing and build chooser pages match the navigation language and retain bilingual actions', async () => {
  const { a, b, second, get, send, faults } = setup();
  for (const [release, client] of [[a, undefined], [b, second]]) {
    assert.ok((await send('PIN', release, client)).ok);
    assert.ok((await send('PREPARE', release, client)).ok);
  }
  faults.offline = true;
  const guidance = {
    'zh-CN': '此离线包尚未缓存到当前设备。请联网后重新下载，或从下方选择已缓存的可用入口。',
    en: 'This offline package is not cached on this device. Connect to the network to download it or choose an available entry below.',
  };
  for (const lang of ['zh-CN', 'en']) {
    const headers = new Headers({ 'Accept-Language': lang });
    for (const [path, status, title] of [
      ['tavern.html', 503, '离线包不可用 / Offline package unavailable'],
      ['worlds.html', 200, '选择版本 / Choose a build'],
    ]) {
      const result = await get(base + path, true, {}, headers);
      assert.equal(result.status, status);
      const page = await result.text();
      assert.ok(page.startsWith(`<!doctype html><html lang="${lang}"><head>`));
      assert.ok(page.includes('width=device-width,initial-scale=1,viewport-fit=cover'));
      assert.deepEqual(page.match(/<p>.*?<\/p>/g), [`<p>${guidance[lang]}</p>`]);
      for (const text of [title, '可用入口 / Available entries', '首页 / Home', '返回 / Back', '重试 / Retry']) {
        assert.ok(page.includes(text), text);
      }
    }
  }
});

test('source mode never registers, first install stays uncontrolled, active scope is exact', async () => {
  const { browser } = setup();
  const { host, client, container, calls } = browser();
  assert.equal((await createOfflineRun({ window: host }).afterPaint()).status, 'development');
  assert.deepEqual(calls, []);
  container.controller = null;
  assert.equal((await client.afterPaint()).status, 'uncontrolled');
  assert.deepEqual(calls, [[base + 'sw.js', { scope: base, updateViaCache: 'none' }]]);
  assert.equal(await client.prepare(), false);
});

test('only complete fresh evidence lights the indicator, corruption and eviction revoke it', async () => {
  const { a, browser, faults, stores } = setup();
  const { client, host, container } = browser();
  assert.equal((await client.afterPaint()).available, false);
  assert.ok(await client.prepare());
  assert.match(client.state.label, /此程可离线 .*This run is available offline/);
  assert.ok((await client.status()).expectedCount > 0);
  for (const mismatch of [{ controlled: false }, { manifestSha256: '0'.repeat(64) }, { verifiedCount: 0 },
    { requestId: 'other' }, { packageKeys: ['other'] }]) {
    faults.reply = reply => reply.op === 'VERIFY' ? { ...reply, ...mismatch } : reply;
    assert.equal(await client.verify(), false);
    assert.equal(client.state.available, false);
  }
  delete faults.reply;
  assert.ok(await client.verify());
  stores.values().next().value.delete(a.js);
  host.dispatchEvent(new Event('offline'));
  assert.equal(client.state.available, false);
  assert.equal(await client.verify(), false);
  assert.ok(await client.prepare());
  container.dispatchEvent(new Event('controllerchange'));
  assert.equal(client.state.available, false);
  assert.equal(await client.verify(), false);
});

test('new runs cancel old verification, candidate handoff does not displace the active pin', async () => {
  const { b, browser, faults, rows } = setup();
  const { client } = browser();
  await client.afterPaint();
  assert.ok(await client.prepare());
  assert.ok(await client.candidate(b.pin));
  assert.ok(await client.candidate(b.pin, 'to-b'));
  assert.equal(client.state.available, true);
  assert.notEqual(rows.get('client:one').buildId, b.pin.buildId);
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  faults.hold = () => { started.resolve(); return resume.promise; };
  const pending = client.verify();
  await started.promise;
  client.setRun(['story-current']);
  resume.resolve();
  assert.equal(await pending, false);
  assert.equal(client.state.available, false);
  assert.ok(await client.invalidate());
  assert.equal(rows.has('client:one'), false);
  client.dispose();
});

test('tables report asset bytes, require explicit download and allow retry', async () => {
  const { a, browser, stores, faults } = setup();
  const { client } = browser();
  await client.afterPaint();
  assert.equal(client.table('table-missing', a.manifest).status, 'unavailable');
  const table = client.table('table-dice', a.manifest);
  assert.equal(table.bytes, ['index', 'worlds', 'theme', 'table-dice']
    .reduce((sum, key) => sum + a.manifest.assets[key].bytes, 0));
  assert.equal(table.status, 'download');
  assert.equal(stores.size, 0);
  faults.quota = a.table;
  assert.equal(await table.download(), false);
  assert.equal(table.status, 'retry');
  delete faults.quota;
  assert.ok(await table.download());
  assert.equal(table.status, 'ready');
  assert.equal(client.state.available, false);
});

test('pin rejects a corrupt manifest, conflicting release or unknown package before staging', async () => {
  for (const fault of ['manifest', 'version', 'unknown']) {
    const { a, origin, stores, rows, send } = setup();
    const dir = base + 'r/' + a.pin.buildId + '/';
    if (fault === 'manifest') origin.get(dir + 'assets.' + a.pin.manifestSha256 + '.json').body += ' ';
    if (fault === 'version') {
      const version = origin.get(dir + 'version.json');
      version.body = JSON.stringify({ ...JSON.parse(version.body), manifestUrl: '../version.json' });
    }
    if (fault === 'unknown') a.pin.packageKeys.push('missing');
    assert.equal((await send('PIN')).ok, false);
    assert.equal(rows.size + stores.size, 0);
  }
});

test('restores reverify, and an eviction notice from the current controller revokes immediately', async () => {
  const { browser, a } = setup();
  let restored;
  const { host, client, container } = browser(state => { if (state.available) restored?.resolve(); });
  await client.afterPaint();
  assert.ok(await client.prepare());
  host.dispatchEvent(new Event('pagehide'));
  assert.equal(client.state.available, false);
  restored = Promise.withResolvers();
  host.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  await restored.promise;
  assert.ok(client.state.available);
  const notice = source => Object.assign(new Event('message'), { source, data: request(a.pin, 'INVALIDATE') });
  container.dispatchEvent(notice({}));
  assert.equal(client.state.available, true);
  container.dispatchEvent(notice(container.controller));
  assert.equal(client.state.available, false);
});
