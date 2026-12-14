import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateManifest, validateRelease } from '../../src/ui/release-schema.js';
import { openChromium as launch } from '../browser/chromium.mjs';
import { configure as viewport, geometry, press as dispatch } from './e4-measure.mjs';
import { portalOrigin, watch } from './portal-origin.mjs';
import { releaseOrigin } from './release-origin.mjs';

export { portalOrigin, releaseOrigin, watch, geometry };
export { withHidden, slowNetwork, stats } from './e4-measure.mjs';
export const prefixes = ['/', '/sgstory/'];
const samples = [[360, 640], [390, 844], [1280, 800], [350, 740]].flatMap(([width, height]) =>
  ['zh-CN', 'en'].map(locale => ({ width, height, locale })));
export const V6 = samples.slice(0, 6);
export const matrix = samples.flatMap(v => (v.width === 360
  ? ['standard', 'safe', 'scale', 'reduced', 'combined'] : ['standard']).map(mode => ({ ...v, mode })));
export const chromeBinary = () => process.env.CHROME_BIN || process.env.CHROMIUM_BIN || 'chromium';

// Chromium reports an implicit icon miss as both a response and a network log.
// The shared CDP driver appends each event to errors after invoking listeners.
function trackPageErrors(page) {
  const misses = new Set();
  function ignore(event) {
    queueMicrotask(() => {
      const index = page.errors.indexOf(event);
      if (index !== -1) page.errors.splice(index, 1);
    });
  }
  page.on('Network.responseReceived', event => {
    if (event.type === 'Other' && event.response.status === 404 && new URL(event.response.url).pathname === '/favicon.ico') {
      misses.add(event.requestId);
      ignore(event);
    }
  });
  page.on('Log.entryAdded', event => {
    const { source, networkRequestId } = event.entry;
    if (source === 'network' && misses.delete(networkRequestId)) ignore(event);
  });
  return page;
}

export async function openChromium(binary = chromeBinary(), options) {
  const p = await launch(binary, options);
  try {
    p.version = (await p.command('Browser.getVersion')).product;
    assert.match(p.version, /Chrome\/144\./);
    const { newPage } = p;
    p.newPage = async () => trackPageErrors(await newPage());
    return trackPageErrors(p);
  } catch (error) {
    await p.close();
    throw error;
  }
}

export async function configure(p, sample = V6[0]) {
  const { locale, mode, safe = ['combined', 'safe'].includes(mode),
    scale = ['combined', 'scale'].includes(mode) ? 1.25 : 1,
    reduced = ['combined', 'reduced'].includes(mode) } = sample;
  await viewport(p, sample);
  await p.command('Emulation.setLocaleOverride', { locale });
  const { userAgent } = await p.command('Browser.getVersion');
  await p.command('Emulation.setUserAgentOverride', { userAgent, acceptLanguage: locale });
  await p.command('Emulation.setSafeAreaInsetsOverride',
    { insets: { top: safe ? 20 : 0, bottom: safe ? 16 : 0, left: 0, right: 0 } });
  await p.command('Emulation.setEmulatedOSTextScale', { scale });
  await p.command('Emulation.setEmulatedMedia',
    { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
  return p;
}

// E4 geometry checks ancestor clips, scroll, 44px minimum and nine points.
// E4 dispatch samples down and both animation frames in one page evaluation.
export async function hitTest(p, selector, options = {}) {
  const { rects } = await geometry(p, selector, options);
  const { x, y, width, height } = rects[options.index ?? 0];
  return [x, y, width, height];
}

export const key = (p, name) => p.key(name, { Enter: 13, Tab: 9, Escape: 27 }[name]);
export async function press(p, selector, options = {}) {
  const { mouse = p.sample.width >= 600, beforeRelease, decode = true } = options;
  const idle = await hitTest(p, selector, options);
  if (decode) {
    await p.evaluate(() => Promise.all([...document.images].filter(img => img.currentSrc || img.src)
      .map(img => img.decode().catch(() => null))));
    assert.deepEqual(await hitTest(p, selector, options), idle, 'Moved during decode ' + selector);
  }
  const trace = await dispatch(p, selector, { desktop: mouse, ...options, hold: async () => {
    await (beforeRelease ?? options.hold)?.(p);
    assert.deepEqual(await hitTest(p, selector, options), idle, 'Moved before release ' + selector);
  } });
  return { idle, ...trace };
}

export const slots = ['worlds.v1', 'custom.v1', 'tavern.v1', 'run.v1', 'kiln.v1', 'worlds.v2', 'custom.v2']
  .map(name => 'sgstory.' + name);

// Stream attempts across reloads without writing a witness into either storage area.
function observeStorage() {
  for (const op of ['setItem', 'removeItem', 'clear']) {
    const native = Storage.prototype[op];
    Storage.prototype[op] = function (...args) {
      if (this !== localStorage) return native.apply(this, args);
      const key = op === 'clear' ? null : String(args[0]);
      const row = { op, key, routeKey: history.state?.routeKey, path: location.pathname,
        before: key === null ? { ...this } : this.getItem(key), success: false };
      try {
        const result = native.apply(this, args);
        row.success = true;
        return result;
      } finally {
        row.after = key === null ? {} : this.getItem(key);
        window.e5Storage(JSON.stringify(row));
      }
    };
  }
}

async function observe(p, name, script, receive) {
  p.on('Runtime.bindingCalled', event => {
    if (event.name === name) receive(JSON.parse(event.payload));
  });
  await p.command('Runtime.addBinding', { name });
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: '(' + script + ')()' });
}

export async function monitor(p) {
  const writes = [];
  await observe(p, 'e5Storage', observeStorage, row => writes.push(row));
  return {
    writes,
    snapshot: () => p.evaluate(keys => Object.fromEntries([...new Set([...keys, ...Object.keys(localStorage)])]
      .filter(k => keys.some(slot => k === slot || k.startsWith(slot + '.'))).map(k => [k, localStorage.getItem(k)])), slots),
    count: (key, since = 0) => writes.slice(since).filter(row => row.success && row.key === key).length,
    isolated(allowed = [], since = 0) {
      for (const { key } of writes.slice(since))
        if (key === null || slots.some(slot => key === slot || key.startsWith(slot + '.')))
          assert.ok(key && allowed.includes(key), 'Unexpected storage mutation: ' + key);
    },
  };
}

const relative = url => new URL(url).pathname.replace(/^\/sgstory\//, '/');
const targets = new Map([
  ['/src/ui/custom-app.js', '/custom.html'], ['/src/ui/styles/sandbox-entry.css', '/custom.html'],
  ['/src/ui/worlds-app.js', '/worlds.html'], ['/src/ui/styles/arc-panels.css', '/worlds.html'],
  ['/src/ui/styles/arc-art.css', '/worlds.html'], ['/src/ui/styles/arc-stage.css', '/worlds.html'],
  ['/src/ui/tavern-app.js', '/tavern.html'], ['/src/ui/styles/tavern.css', '/tavern.html'],
]);

function observeHistory() {
  if (window !== top) return;
  const report = () => window.e5Route(JSON.stringify({ url: location.href, routeKey: history.state?.routeKey }));
  for (const name of ['pushState', 'replaceState']) {
    const native = history[name];
    history[name] = function (...args) {
      const result = native.apply(this, args);
      report();
      return result;
    };
  }
  addEventListener('popstate', report, true);
  addEventListener('pageshow', report);
}

// One state per document, including parked BFCache documents. A preparation
// never transfers the active table grant to its destination.
export async function sourceLedger(p, prefix, audit = []) {
  assert.ok(prefixes.includes(prefix));
  const documents = new Map();
  let current;
  p.on('Page.frameNavigated', ({ frame }) => {
    if (!frame.parentId) current = documents.get(frame.loaderId);
  });
  function commit({ url, routeKey }) {
    if (!current || !routeKey) return;
    const committed = relative(url);
    assert.equal(new URL(url).origin, new URL(p.url).origin);
    assert.equal(new URL(url).pathname, prefix + committed.slice(1));
    if (current.routeKey !== routeKey || current.committed !== committed)
      Object.assign(current, { committed, routeKey, gameId: null, phase: 'host', target: null });
  }
  await observe(p, 'e5Route', observeHistory, commit);
  const count = watch(p, { audit, source({ type, request, loaderId }) {
    const path = relative(request.url);
    if (type === 'Document') {
      assert.equal(new URL(request.url).pathname, prefix + path.slice(1));
      documents.set(loaderId, { committed: path, routeKey: null, phase: 'host', target: null });
    }
    const state = documents.get(loaderId);
    assert.ok(state, 'Unknown source loader');
    const target = targets.get(path);
    if (target && !['/classic.html', '/kiln.html'].includes(state.committed) && target !== state.committed)
      state.target = target;
    return state.target ? { ...state, mode: state.target, gameId: null, phase: 'prepare' }
      : { ...state, mode: state.committed };
  } });
  return { audit, count, commit,
    prepare(target) {
      assert.ok(!['/classic.html', '/kiln.html'].includes(current.committed) &&
        [...targets.values()].includes(target) && current.routeKey);
      current.target = target;
    },
    cancel() { current.target = null; },
    table(gameId) {
      assert.ok(current.routeKey && !current.target, 'Table requires committed route');
      Object.assign(current, { phase: gameId ? 'table' : 'host', gameId });
    },
  };
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export async function graph(root) {
  const version = await readFile(join(root, 'version.json'));
  const pin = validateRelease(version.toString());
  const bytes = await readFile(join(root, pin.manifestUrl));
  assert.equal(digest(bytes), pin.manifestSha256);
  return { ...pin, ...validateManifest(bytes.toString(), pin.buildId), versionHash: digest(version) };
}

// Select only named critical closures and individually requested optional leaves.
// Control requests are explicit because version checks can target another build.
export function phaseAllow(site, keys, { leaves = [], controls = [] } = {}) {
  const allow = new Map(), optional = new Set();
  const roots = new Set(Object.values(site.entries).map(entry => entry.entry));
  const hosts = keys.filter(key => ['index', 'classic', 'kiln', 'worlds', 'custom', 'tavern'].includes(key));
  assert.ok(hosts.length <= 1, 'Only one host per phase');
  const add = id => {
    const { url, sha256 } = site.assets[id];
    allow.set(url, sha256);
  };
  for (const key of keys) {
    const entry = site.entries[key];
    assert.ok(entry, 'Unknown package ' + key);
    entry.critical.forEach(add);
    entry.optional.forEach(id => optional.add(id));
  }
  for (const id of leaves) {
    assert.ok(optional.has(id) && !roots.has(id) && !site.assets[id].imports.length,
      'Unexpected optional leaf ' + id);
    add(id);
  }
  const files = new Map([[site.manifestUrl, site.manifestSha256], ['version.json', site.versionHash],
    ['r/' + site.buildId + '/version.json', site.versionHash], ['sw.js', undefined]]);
  for (const path of controls) {
    assert.ok(files.has(path), 'Unknown control ' + path);
    allow.set(path, files.get(path));
  }
  return allow;
}

// The resolver is synchronous. Share scopes across tabs and worker sessions.
// The E4 compatibility Set is deliberately unavailable here.
export function releaseLedger(p, resolve, audit = [], scopes = { pins: new Map(), operations: new Map() }) {
  const attach = (session, workerTarget) => watch(session, { audit, scopes, release(event) {
    const state = resolve(event, workerTarget);
    assert.ok(state.allowMap instanceof Map && !('allow' in state), 'Expected phase allowMap');
    return { ...state, workerTarget };
  } });
  const count = attach(p, null);
  const workers = new Map();
  p.on('Target.attachedToTarget', ({ sessionId, targetInfo, waitingForDebugger }) => {
    if (!['service_worker', 'worker', 'shared_worker'].includes(targetInfo.type)) return;
    const session = Object.assign(new EventEmitter(), { url: p.url });
    attach(session, targetInfo.targetId);
    workers.set(sessionId, session);
    const send = (id, method) => p.command('Target.sendMessageToTarget',
      { sessionId, message: JSON.stringify({ id, method }) });
    // Commands on the nested session execute in order before its first fetch.
    void send(1, 'Network.enable').then(() => waitingForDebugger && send(2, 'Runtime.runIfWaitingForDebugger'))
      .catch(error => p.errors.push(String(error)));
  });
  p.on('Target.receivedMessageFromTarget', ({ sessionId, message }) => {
    const session = workers.get(sessionId);
    if (!session) return;
    const { method, params, error } = JSON.parse(message);
    assert.ok(!error, JSON.stringify(error));
    if (method) session.emit(method, params);
  });
  p.on('Target.detachedFromTarget', ({ sessionId }) => workers.delete(sessionId));
  return { audit, scopes, count, enableWorkers: () => p.command('Target.setAutoAttach', {
    autoAttach: true, waitForDebuggerOnStart: true, flatten: false,
    filter: [{ type: 'service_worker' }, { type: 'worker' }, { type: 'shared_worker' }, { exclude: true }],
  }) };
}

// Deterministic CDP inputs exercise failures without poisoning a live session.
function fixture(prefix) {
  const p = Object.assign(new EventEmitter(), { url: 'http://localhost/', command: async () => {}, errors: [] });
  let serial = 0;
  const request = (path, type = 'Script', loaderId = 'doc') => {
    const requestId = String(++serial);
    p.emit('Network.requestWillBeSent', { type, loaderId, requestId,
      request: { method: 'GET', url: new URL(prefix + path, p.url).href } });
    return requestId;
  };
  return { p, request };
}

async function sourceChecks(prefix) {
  const art = (await import('../../src/ui/asset-url.js')).ASSET_IDS
    .filter(path => path.startsWith('./assets/art/pantheon/')).map(path => path.slice(2));
  assert.equal(art.length, 22);
  const cinema = [...art, ...['pantheon-art', 'pantheon-fx', 'pantheon-audio', 'table-cinema'].map(n => 'src/ui/' + n + '.js')];
  const css = ['forge-stage', 'dig-stage', 'cup-cues', 'deployment'].map(n => 'src/ui/styles/' + n + '.css');
  for (const file of ['', 'index.html', 'classic.html', 'kiln.html', 'worlds.html', 'custom.html', 'tavern.html']) {
    const { p, request } = fixture(prefix);
    const ledger = await sourceLedger(p, prefix);
    request(file, 'Document');
    p.emit('Page.frameNavigated', { frame: { loaderId: 'doc' } });
    ledger.commit({ url: new URL(prefix + file, p.url), routeKey: 'first' });
    const host = ['worlds.html', 'custom.html', 'tavern.html'].includes(file);
    const reject = path => assert.throws(() => request(path), /Unexpected/);
    const story = ['', 'index.html', 'worlds.html'].includes(file);
    request('src/ui/table-packages.js');
    for (const path of ['src/engine/cup-version.js', 'src/ui/table-labels.js'])
      host || story ? request(path) : reject(path);
    for (const path of ['src/engine/arc-journal-v2.js', 'src/ui/story-cup.js'])
      story ? request(path) : reject(path);
    for (const path of [...css, 'src/ui/forge-stage.js', 'src/ui/dig-stage.js',
      'src/ui/table-motion.js', 'src/ui/table-result.js', 'src/ui/cup-risk.js'])
      host ? request(path) : reject(path);
    for (const [owner, path] of [['worlds.html', 'src/ui/deployment-view.js'], ['worlds.html', 'src/ui/story-table.js'],
      ['custom.html', 'src/ui/sandbox-table.js'], ['tavern.html', 'src/ui/tavern-retry.js'], ['tavern.html', 'src/ui/tavern-lobby.js']])
      file === owner ? request(path) : reject(path);
    for (const game of [null, 'forge-overheat/1', 'dwarven-vein-dig/2', 'kiln-cup-duel/1', 'kiln-cup-duel/2']) {
      ledger.table(game);
      for (const path of cinema) host && game === 'kiln-cup-duel/2' ? request(path) : reject(path);
    }
    reject('src/ui/styles/extra.css');
    reject('src/ui/unlisted.js');
    reject('r/A/index.html');
    if (file === 'worlds.html') {
      request('src/ui/custom-app.js');
      reject(cinema[0]);
      const prepared = ledger.audit.at(-1);
      ledger.commit({ url: new URL(prefix + 'custom.html', p.url), routeKey: 'second' });
      request('src/ui/sandbox-table.js');
      assert.deepEqual([prepared.phase, prepared.committed, prepared.mode, prepared.routeKey],
        ['prepare', '/worlds.html', '/custom.html', 'first']);
      assert.deepEqual([ledger.audit.at(-1).phase, ledger.audit.at(-1).routeKey], ['host', 'second']);
      reject('src/ui/story-table.js');
    }
  }
}

function releaseChecks(prefix) {
  const { p, request } = fixture(prefix);
  const site = { entries: { tavern: { entry: 'lobby', critical: ['lobby'], optional: ['cinema'] },
    'table-cup-cinema': { entry: 'cinema', critical: ['cinema'], optional: [] } },
    assets: { lobby: { url: 'r/A/lobby.js', sha256: 'one' }, cinema: { url: 'r/A/cinema.js', sha256: 'two', imports: [] } } };
  const state = { prefix, buildId: 'A', mode: 'tavern', phase: 'lobby', routeToken: 'first',
    allowMap: phaseAllow(site, ['tavern']) };
  const { audit } = releaseLedger(p, () => state);
  assert.throws(() => request(prefix === '/' ? 'sgstory/r/A/lobby.js' : '../r/A/lobby.js'), /Unexpected/);
  const requestId = request('r/A/lobby.js');
  assert.throws(() => request('r/A/cinema.js'), /Unexpected/);
  assert.throws(() => phaseAllow(site, ['tavern', 'worlds']), /one host/);
  assert.throws(() => phaseAllow(site, ['tavern'], { leaves: ['cinema'] }), /optional leaf/);
  state.routeToken = 'second';
  state.phase = 'table';
  state.allowMap = phaseAllow(site, ['table-cup-cinema']);
  // Even an explicitly listed source URL or foreign pin must be rejected.
  state.allowMap.set('src/ui/table-cinema.js', 'three');
  state.allowMap.set('r/B/file', 'four');
  request('r/A/cinema.js');
  p.emit('Network.responseReceived', { requestId, response: { status: 200 } });
  const first = audit.find(row => row.requestId === requestId);
  assert.deepEqual([first.phase, first.routeToken, first.expectedSha256, first.status],
    ['lobby', 'first', 'one', 200]);
  for (const path of ['r/A/lobby.js', 'src/ui/table-cinema.js', 'r/B/file']) assert.throws(() => request(path), /Unexpected/);
  state.buildId = 'B';
  assert.throws(() => request('r/B/file'), /pin changed/);
  state.operationId = 'illegal';
  assert.throws(() => request('r/B/file'), /operationId/);
  for (const phase of ['prepare', 'check', 'offline']) {
    state.phase = phase;
    state.operationId = null;
    assert.throws(() => request('r/B/file'), /operationId/);
    state.operationId = phase + '-1';
    request('r/B/file');
    assert.throws(() => request('r/B/file', 'Script', 'other'), /scope changed/);
    state.allowMap.set('extra', 'unrelated');
    assert.throws(() => request('r/B/file'), /scope changed/);
    state.allowMap.delete('extra');
    state.buildId = 'A';
    assert.throws(() => request('r/A/cinema.js'), /scope changed/);
    state.buildId = 'B';
    state.routeToken = 'other';
    assert.throws(() => request('r/B/file'), /scope changed/);
    state.routeToken = 'second';
  }
  state.operationId = 'check-1';
  assert.throws(() => request('r/B/file'), /scope changed/);
  const worker = { sessionId: 'session', targetInfo: { type: 'service_worker', targetId: 'worker' } };
  p.emit('Target.attachedToTarget', worker);
  const send = () => p.emit('Target.receivedMessageFromTarget', { sessionId: worker.sessionId,
    message: JSON.stringify({ method: 'Network.requestWillBeSent', params: { loaderId: '', requestId: 'w',
      request: { method: 'GET', url: new URL(prefix + 'r/B/file', p.url).href } } }) });
  assert.throws(send, /scope changed/);
  state.operationId = 'worker-1';
  send();
  assert.equal(audit.at(-1).workerTarget, 'worker');
}

function shardChecks(h) {
  const all = h.schedule('all');
  assert.equal(all.length, 16);
  assert.ok(all.every(c => c.group !== 'plates'));
  assert.equal(h.schedule('plates').length, 2);
  assert.equal(h.schedule('fast').length, 10);
  const split = Array.from({ length: 5 }, (_, i) => h.select('all', i + '/5')).flat();
  assert.deepEqual(split.sort((a, b) => a.ordinal - b.ordinal), all);
  for (const row of all) assert.ok(h.select(row.group, row.ordinal % 5 + '/5').some(c => c.id === row.id));
  assert.throws(() => h.select('driver', '2/3'), /Empty/);
  assert.throws(() => h.select('driver', '2/2'), /Invalid/);
  assert.throws(() => h.schedule('unknown'), /Unknown/);
}

export async function selfTest(h, { root, prefix }) {
  shardChecks(h);
  await sourceChecks(prefix);
  releaseChecks(prefix);
  const site = root && await graph(root);
  const server = root ? await releaseOrigin({ root }) : await portalOrigin();
  let p;
  try {
    p = await openChromium(h.binary, { url: server.url });
    const locale = prefix === '/' ? 'zh-CN' : 'en';
    await configure(p, { width: 390, height: 844, locale, mode: 'combined' });
    const store = await monitor(p);
    const audit = [];
    if (site) {
      const allowMap = phaseAllow(site, ['classic'], { controls: ['sw.js', 'r/' + site.buildId + '/version.json', site.manifestUrl],
        leaves: site.entries.classic.optional.filter(id => site.assets[id].url.endsWith('.webp')) });
      allowMap.set('classic.html', digest(await readFile(join(root, 'classic.html'))));
      const ledger = releaseLedger(p, () => ({ prefix, buildId: site.buildId, mode: 'classic',
        phase: 'host', routeToken: 'classic', allowMap }), audit);
      await ledger.enableWorkers();
    } else await sourceLedger(p, prefix, audit);
    await p.command('Page.navigate', { url: new URL(prefix + 'classic.html', server.url).href });
    const selector = '.hud [data-control="settings"]';
    await p.until(sel => !!document.querySelector(sel), selector);
    assert.deepEqual(await p.evaluate(() => [devicePixelRatio, navigator.language,
      matchMedia('(prefers-reduced-motion: reduce)').matches]), [1, locale, true]);
    const since = store.writes.length;
    for (const mouse of [false, true]) {
      await press(p, selector, { mouse });
      await p.until(() => !!document.querySelector('dialog[open]'));
      await key(p, 'Escape');
      await p.until(() => !document.querySelector('dialog[open]'));
    }
    store.isolated([], since);
    // Exercise the witness on this throwaway profile after the product check.
    await p.evaluate(keys => {
      for (const key of keys) localStorage.setItem(key, 'witness');
    }, slots);
    const snapshot = await store.snapshot();
    for (const key of slots) {
      assert.equal(store.count(key, since), 1);
      assert.equal(snapshot[key], 'witness');
    }
    assert.throws(() => store.isolated([], since), /Unexpected storage/);
    store.isolated(slots, since);
    assert.ok(audit.length > 1 && server.requests.length > 1);
    assert.equal(audit.filter(row => row.type === 'Document' && row.status === 200).length, 1);
    assert.deepEqual(p.errors, []);
    return { chrome: p.version, mode: site ? 'compiled' : 'source', requests: audit.length,
      origin: server.requests.length, locale, checks: ['shards', 'source', 'compiled', 'worker', 'touch', 'mouse', 'keyboard', 'storage'] };
  } finally {
    await p?.close();
    await server.close();
  }
}
