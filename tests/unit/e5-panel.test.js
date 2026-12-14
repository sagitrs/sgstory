import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { BASELINE_B_BUILD_ID, BASELINE_B_MANIFEST_SHA256, createReleaseClient,
  verifyDualGenCompatibility } from '../../src/ui/release-client.js';
import { entryKeys } from '../../src/ui/release-schema.js';
import { releasePanelModel, renderReleasePanel, bindReleasePanel } from '../../src/ui/release-panel.js';
import { CINEMA_PACKAGE_KEY as cinema, TABLE_PACKAGE_KEYS } from '../../src/ui/table-packages.js';
import { packageBytes, runKeys } from '../../src/ui/mode-launcher.js';

const base = 'https://game.test/sgstory/';
const cup = 'table-kiln-cup-duel';
const hash = body => createHash('sha256').update(body).digest('hex');
function graph(char, legacy = false) {
  const buildId = char.repeat(40) + '-' + char.repeat(64);
  const root = 'r/' + buildId + '/';
  const files = new Map(), assets = {}, entries = {};
  function asset(id, file, type, imports = []) {
    const body = id + buildId;
    assets[id] = { bytes: body.length, sha256: hash(body), url: root + file, imports };
    files.set(root + file, [body, type]);
  }
  asset('worker', 'worker.js', 'text/javascript');
  asset('pwa', 'manifest.webmanifest', 'application/manifest+json');
  for (const key of entryKeys) {
    asset(key, key + '.html', 'text/html', ['worker', 'pwa']);
    entries[key] = { entry: key, critical: [key, 'worker', 'pwa'], optional: [] };
  }
  const tables = legacy ? [cup, 'table-forge-overheat', 'table-dwarven-vein-dig'] : TABLE_PACKAGE_KEYS;
  for (const key of ['story-quick', 'story-current', 'story-legacy', 'story-returns',
    'sandbox-editor', 'tavern-lobby', ...tables]) {
    const entry = 'js:' + key;
    const optional = key === cup && !legacy ? ['js:' + cinema] : [];
    asset(entry, 'js/' + key + '-123.js', 'text/javascript', ['worker', ...optional]);
    entries[key] = { entry, critical: [entry, 'worker'], optional };
  }
  const manifest = { schema: 'assets/1', buildId, entries, assets };
  const data = JSON.stringify(manifest), manifestSha256 = hash(data);
  const manifestUrl = root + 'assets.' + manifestSha256 + '.json';
  const pin = { schema: 'release/1', buildId, manifestSha256, manifestUrl };
  files.set(manifestUrl, [data, 'application/json']);
  files.set(root + 'version.json', [JSON.stringify(pin), 'application/json']);
  return { pin, manifest, files };
}

const current = graph('a'), next = graph('b'), other = graph('c'), old = graph('d', true);
const capabilities = { worldsV1V2: true, customV1V2: true, replay: true, continuation: true };
const evidence = ({ buildId, manifestSha256 }) => ({ buildId, manifestSha256, capabilities });
const response = (body, type = 'application/json') => new Response(body, { headers: {
  'Content-Type': type, Date: new Date().toUTCString(), Age: '0', 'X-Cache': 'MISS',
} });
function harness(options = {}) {
  const requests = [], navigations = [];
  const h = { requests, navigations, target: next, locked: false,
    fetch(url) {
      const path = String(url).slice(base.length);
      requests.push(path);
      const file = h.target.files.get(path) ?? current.files.get(path);
      return file ? response(...file) : response(JSON.stringify(h.target.pin));
    },
  };
  h.client = createReleaseClient({ base, ...current.pin, fetch: h.fetch, evidenceFor: evidence,
    safeForUpdate: () => true, worker: () => null, location: { replace: url => navigations.push(url) },
    acquire() {
      h.locked = true;
      return { entryKey: 'tavern', packageKeys: ['tavern-lobby', cup], valid: () => h.locked,
        drain: () => h.drain?.(), release() { h.locked = false; } };
    }, ...options });
  return h;
}

test('only an attested 18-key graph with the Cup 2 optional asset edge qualifies', () => {
  const { pin, manifest } = next, proof = evidence(pin);
  assert.equal(Object.keys(manifest.entries).length, 18);
  assert.equal(verifyDualGenCompatibility(pin, manifest, proof), true);
  for (const patch of [{ buildId: BASELINE_B_BUILD_ID }, { manifestSha256: BASELINE_B_MANIFEST_SHA256 }]) {
    const target = { ...pin, ...patch };
    assert.equal(verifyDualGenCompatibility(target, manifest, evidence(target)), false);
  }
  for (const invalid of [undefined, {}, evidence(other.pin), { ...proof, manifestSha256: '0'.repeat(64) },
    { ...proof, invalidated: true }, { ...proof, expired: true }, { ...proof, expiresAt: Date.now() - 1 },
    ...Object.keys(capabilities).map(key => ({ ...proof, capabilities: { ...capabilities, [key]: false } }))]) {
    assert.equal(verifyDualGenCompatibility(pin, manifest, invalid), false);
  }
  const detached = structuredClone(manifest);
  detached.entries[cup].optional = [];
  detached.assets['js:' + cup].imports.pop();
  assert.equal(verifyDualGenCompatibility(pin, detached, proof), false);
  assert.equal(verifyDualGenCompatibility(pin, other.manifest, proof), false);
  assert.equal(Object.keys(old.manifest.entries).length, 15);
  assert.equal(verifyDualGenCompatibility(old.pin, old.manifest, evidence(old.pin)), false);
});

test('incompatible targets retain the pin, explicit legacy policy is scoped to forward checks', async () => {
  const baseline = { ...next, pin: { ...next.pin, manifestSha256: BASELINE_B_MANIFEST_SHA256,
    manifestUrl: 'r/' + next.pin.buildId + '/assets.' + BASELINE_B_MANIFEST_SHA256 + '.json' } };
  for (const [target, evidenceFor] of [[old, evidence], [next, undefined], [next, () => evidence(other.pin)],
    [next, pin => ({ ...evidence(pin), invalidated: true })], [baseline, evidence]]) {
    const h = harness({ evidenceFor });
    h.target = target;
    assert.equal(await h.client.checkForUpdate(), 'invalid');
    assert.equal(await h.client.activateReadyBuild(), false);
    assert.equal(h.client.ready, null);
    assert.equal(h.client.buildId, current.pin.buildId);
    assert.deepEqual(h.navigations, []);
  }
  const h = harness({ evidenceFor: undefined, compatible: () => true, authorizeRollback: () => true });
  h.target = old;
  assert.equal(await h.client.checkForUpdate(), 'ready');
  h.target = next;
  assert.equal(await h.client.checkForUpdate(), 'ready');
  h.target = old;
  assert.equal(await h.client.checkForUpdate(), 'invalid');
  h.target = other;
  assert.equal(await h.client.checkForUpdate(), 'ready');
  h.target = next;
  assert.equal(await h.client.checkForUpdate(), 'invalid', 'boolean overrides cannot attest a rollback');
});

test('check reads every asset before compatibility, activation only reads the leased minimum', async () => {
  const calls = [];
  const h = harness({ compatible(pin, manifest) {
    calls.push({ locked: h.locked, pin, manifest, requests: h.requests.slice() });
    return true;
  } });
  assert.equal(await h.client.checkForUpdate(), 'ready');
  for (const path of next.files.keys()) assert.ok(calls[0].requests.includes(path));
  h.requests.length = 0;
  assert.equal(await h.client.activateReadyBuild(), true);
  assert.ok(calls.some(call => call.locked));
  for (const call of calls) {
    assert.deepEqual(call.pin, next.pin);
    assert.deepEqual(call.manifest, next.manifest);
  }
  const expected = ['tavern', 'worker', 'pwa', 'js:tavern-lobby', 'js:' + cup];
  assert.deepEqual(h.requests.filter(path => path.startsWith('r/')).sort(),
    expected.map(id => next.manifest.assets[id].url).sort());
  assert.equal(h.navigations.length, 1);
});

test('revocation during drain releases the lease and clears readiness', async () => {
  const proof = evidence(next.pin);
  const h = harness({ evidenceFor: () => proof });
  assert.equal(await h.client.checkForUpdate(), 'ready');
  h.drain = () => { proof.invalidated = true; };
  assert.equal(await h.client.activateReadyBuild(), false);
  assert.equal(h.client.status, 'invalid');
  assert.equal(h.locked, false);
  assert.deepEqual(h.navigations, []);
});

test('rollback rechecks independent approval under lease without consulting either storage API', async t => {
  let reads = 0;
  for (const key of ['localStorage', 'indexedDB']) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, get() { reads++; throw Error(key); } });
    t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
  }
  let allowed = false, locked = false, proof;
  const h = harness({ authorizeRollback(latest, pin, manifest) {
    locked ||= h.locked;
    return allowed && latest === other.pin.buildId && verifyDualGenCompatibility(pin, manifest, proof);
  } });
  assert.equal(await h.client.checkForUpdate(), 'ready');
  h.target = other;
  assert.equal(await h.client.checkForUpdate(), 'ready');
  h.target = next;
  assert.equal(await h.client.checkForUpdate(), 'invalid');
  allowed = true;
  proof = evidence(other.pin);
  assert.equal(await h.client.checkForUpdate(), 'invalid');
  proof = evidence(next.pin);
  assert.equal(await h.client.checkForUpdate(), 'ready');
  proof.invalidated = true;
  assert.equal(await h.client.activateReadyBuild(), false);
  assert.deepEqual(h.navigations, []);
  proof = evidence(next.pin);
  assert.equal(await h.client.checkForUpdate(), 'ready');
  assert.equal(await h.client.activateReadyBuild(), true);
  assert.equal(locked, true);
  assert.equal(reads, 0);
});

test('independent transaction sizes deduplicate IDs and exclude optional edges and controls', () => {
  const { manifest } = next;
  const total = ids => ids.reduce((sum, id) => sum + manifest.assets[id].bytes, 0);
  const common = ['index', 'tavern', 'worker', 'pwa'];
  for (const key of [cup, cinema]) {
    assert.equal(packageBytes(manifest, 'tavern', [key, key]), total([...common, 'js:' + key]));
  }
  assert.equal(packageBytes(manifest, 'tavern', [cup, cinema]), total([...common, 'js:' + cup, 'js:' + cinema]));
});

test('base and full copy, explicit single-use cinema controls and safety in both locales', () => {
  for (const locale of ['en', 'zh-CN']) {
    const zh = locale === 'zh-CN';
    const input = { locale, buildId: current.pin.buildId, state: 'ready', candidateId: next.pin.buildId,
      tables: [{ key: cup, name: 'Cup', bytes: 23, state: 'ready' },
        { key: cinema, name: 'Cinema', bytes: 42, state: 'missing' }] };
    const model = () => releasePanelModel(input);
    assert.equal(model().state, 'blocked-unsafe');
    input.safe = true;
    assert.equal(model().state, 'ready');
    for (const offline of ['base-ready', { base: 'ready', cinema: 'missing' }]) {
      input.offline = offline;
      assert.equal(model().run, zh ? '基础玩法可离线' : 'Base play available offline');
    }
    const html = renderReleasePanel(model());
    assert.match(html, /Cup 23 B.*Cinema 42 B/s);
    assert.equal(model().rows[1].button.label, zh ? '下载' : 'Download');
    const root = new EventTarget(), calls = [];
    root.contains = () => true;
    const panel = { dataset: { releasePanel: 'ready' } };
    const control = { dataset: { releaseAction: 'download', releaseValue: cinema }, closest: () => panel };
    root.closest = () => control;
    const binding = bindReleasePanel(root, { read: () => input, onAction: (...args) => calls.push(args) });
    assert.deepEqual(calls, []);
    root.dispatchEvent(new Event('click'));
    root.dispatchEvent(new Event('click'));
    assert.deepEqual(calls, [['download', cinema]]);
    binding.dispose();
    input.tables[1].state = 'downloading';
    assert.equal(model().rows[1].button, null);
    assert.equal(model().rows[1].status, zh ? '下载中' : 'Downloading');
    input.tables[1].state = 'failed';
    assert.equal(model().rows[1].button.label, zh ? '重试' : 'Retry');
    input.tables[1].state = 'ready';
    input.offline = 'ready';
    assert.equal(model().run, zh ? '此程可离线' : 'This run is available offline');
    input.confirming = true;
    assert.equal(model().confirm, true);
    assert.deepEqual(model().rows, []);
    assert.equal(model().actions.at(-1).action, 'switch');
  }
});

test('launcher resets host keys, gates downloads and hands the leased minimum to the worker with a nonce', async t => {
  const h = harness(), messages = [], starts = [], downloads = [];
  function install(key, value) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  install('location', { href: base, origin: new URL(base).origin, replace: url => h.navigations.push(url) });
  install('__SG_RELEASE__', { base, buildId: current.pin.buildId });
  install('navigator', { serviceWorker: { controller: {} } });
  install('fetch', h.fetch);
  const { createReleaseController } = await import('../../src/ui/mode-launcher.js?controller');
  install('document', new EventTarget());
  let ready = true;
  function makeOffline(options) {
    if (options) starts.push(options);
    return {
      get state() { return { status: ready ? 'ready' : 'online', available: ready }; },
      afterPaint: async () => {}, setRun() {}, dispose() {}, verify: async () => true,
      async prepare() { downloads.push('run'); return true; },
      table(key) {
        return { status: 'download', async download() { downloads.push(key); this.status = 'ready'; } };
      },
      async candidate(target, nonce) {
        messages.push({ entryKey: target.entryKey, packageKeys: target.packageKeys, nonce });
        return true;
      },
    };
  }
  const release = createReleaseController({ makeOffline, routeSafe: () => true });
  release.enter('worlds');
  release.offline.setRun(['story-legacy', 'table-cup-v1', 'table-dig-v1']);
  await release.afterPaint();
  assert.deepEqual(starts[0].packageKeys, ['worlds', 'story-legacy', 'table-cup-v1', 'table-dig-v1']);
  assert.equal(await release.offline.prepare({ auto: true }), false);
  assert.deepEqual(downloads, []);
  assert.equal(await release.offline.prepare(), true);
  assert.deepEqual(downloads, ['run']);
  assert.equal(await release.offline.prepare({ userInitiated: true }), true);
  assert.deepEqual(downloads, ['run', 'run']);
  downloads.length = 0;
  release.enter('tavern');
  assert.deepEqual(starts[1].packageKeys, ['tavern']);
  assert.throws(() => runKeys('tavern', ['table-unknown']));
  const keys = ['tavern', 'tavern-lobby', cup];
  release.offline.setRun([...keys, cup, cinema]);
  assert.deepEqual(release.offline.packageKeys, keys);
  assert.equal(await release.offline.prepare(), false);
  assert.equal(release.offline.state.status, 'base-ready');
  release.setSafeForUpdate({ compatible: () => true, acquire: () => ({
    valid: () => true, drain: () => true, release() {},
  }) });
  const root = new EventTarget();
  root.contains = () => true;
  root.querySelector = () => null;
  root.insertAdjacentHTML = () => {};
  const binding = release.bindPanel(root, { locale: 'en', tables: [{ key: cup, name: 'Cup' }] });
  const model = () => release.panelModel({ locale: 'en' });
  function click({ action, value }) {
    const panel = { dataset: { releasePanel: model().state } };
    const control = { dataset: { releaseAction: action, releaseValue: value }, closest: () => panel };
    root.closest = () => control;
    root.dispatchEvent(new Event('click'));
  }
  async function until(predicate) {
    for (let i = 0; i < 100 && !predicate(); i++) await new Promise(resolve => setImmediate(resolve));
    assert.ok(predicate());
  }
  await until(() => model().rows[1]?.button);
  assert.deepEqual(downloads, []);
  assert.equal(model().run, 'Base play available offline');
  click(model().rows[1].button);
  assert.deepEqual(downloads, [cinema]);
  assert.equal(model().run, 'This run is available offline');
  ready = false;
  assert.equal(model().run, 'Internet required');
  click(model().actions.find(item => item.action === 'download-run'));
  assert.deepEqual(downloads, [cinema, 'run']);
  ready = true;
  async function consent() {
    const checking = release.checkForUpdate();
    await until(() => model().state === 'verify');
    click(model().actions.find(item => item.action === 'verify'));
    return checking;
  }
  assert.equal(await consent(), 'invalid');
  assert.deepEqual(messages, []);
  release.setEvidenceProvider(evidence);
  assert.equal(await consent(), 'ready');
  assert.equal(await release.activateReadyBuild(), true);
  assert.equal(messages.length, 3);
  assert.deepEqual(messages.map(m => m.packageKeys), [keys, keys, keys]);
  assert.ok(messages.every(m => m.entryKey === 'tavern'));
  assert.equal(messages[0].nonce, undefined);
  assert.equal(messages[1].nonce, undefined);
  assert.match(messages[2].nonce, /^[a-f0-9-]{36}$/);
  assert.deepEqual(h.navigations, [base + next.manifest.assets.tavern.url]);
  binding.dispose();
  release.cancel();
});
