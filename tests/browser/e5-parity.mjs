import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import * as arc from '../../src/engine/arc-run.js';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { withArcMemory } from '../../src/ui/arc-memory.js';
import { towerEnvelopeFor } from '../../src/ui/tower-storage.js';
import { createSandboxRun, isInstantPlaytest } from '../../src/engine/custom-run.js';
import { serializeCustom, deserializeCustom } from '../../src/engine/custom-serialize.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { tavernCodec, TAVERN_KEY } from '../../src/ui/tavern-storage.js';
import { PANTHEON_PAIRS } from '../../src/engine/pantheon-cup-duel.js';
import { allowsMinigameAction, playMinigame, openMinigame } from '../../src/engine/minigames.js';
import { cupRisk } from '../../src/ui/cup-risk.js';
import { minigameMarkup } from '../../src/ui/minigame-view.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';
import { cup, forge, table } from '../fixtures/tavern.js';
import { cupContext, claim } from '../fixtures/pantheon-cup.js';
import { DWARVEN_VEIN_DIG_V2 as dig } from '../../src/engine/dwarven-vein-dig.js';
import { SABOTEUR_DIG_PRINTING, PANTHEON_CUP_PRINTING } from '../../src/worlds/minigame-printings.js';

const eq = assert.deepEqual;
const hosts = { story: 'worlds.html', sandbox: 'custom.html', tavern: 'tavern.html' };
const games = { cup, forge, dig };
const printings = { cup: PANTHEON_CUP_PRINTING, forge: 'minigame/forge-overheat/v1', dig: SABOTEUR_DIG_PRINTING };
const api = withArcMemory(arc);

// M0 still statically imports three modules on the Tavern document. Grant no
// images on the lobby, rules, other hosts or classic tables.
export function m0Source(p) {
  const legacy = !integrated();
  let route;
  p.on('Page.frameNavigated', ({ frame }) => {
    if (!frame.parentId) route = new URL(frame.url + (frame.urlFragment ?? ''));
  });
  p.on('Page.navigatedWithinDocument', ({ url }) => { route = new URL(url); });
  return ({ documentURL, request }) => {
    const doc = new URL(documentURL);
    const mode = doc.pathname.replace(/^\/sgstory\//, '/');
    if (['/', '/index.html'].includes(mode) && request.url.endsWith('/src/engine/arc-journal-v2.js')) return { mode: '/worlds.html' };
    const module = legacy && /\/src\/ui\/pantheon-(art|audio|fx)\.js$/.test(request.url);
    if (mode === '/tavern.html' && (module || (route?.pathname === doc.pathname && ['#table', '#receipt'].includes(route.hash))))
      return { mode, committed: mode, routeKey: doc.href, phase: 'table', gameId: cup };
    return { mode };
  };
}

const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const button = name => '[data-control="pantheon-' + name + '"]';
const slot = i => '[data-cup-slot="' + i + '"]';
const keyFor = { story: 'sgstory.worlds.v2', sandbox: 'sgstory.custom.v2', tavern: TAVERN_KEY };
const storyJournal = makeArcJournal(api);

function storySave(kind, seed) {
  // Use the established journey up to the R6 fork. Re-quote the game door:
  // the three-cup rules need not place it in the five-cup column.
  const { init, commands } = campaignCase(kind + '-live', { seed });
  const values = {};
  let live = storyJournal.begin(init, { rules: 'arc/2', startCup: cup });
  const append = cmd => {
    live = storyJournal.append(live.verified, cmd);
    for (const { key, bytes } of live.pages) values[key] = bytes;
  };
  const fork = kind === 'cup';
  for (const cmd of commands.slice(0, fork ? -3 : -2)) append(cmd.verbId === 'embark' ?
    { ...cmd, cupGameId: cup } : cmd);
  for (const verb of fork ? ['select-node', 'mg-start'] : ['mg-start']) {
    const choice = api.arcPublic(live.state).choices.find(c => c.intent?.verbId === verb &&
      (verb === 'mg-start' || c.args.gameId === games[kind]));
    assert.ok(choice, 'No ' + verb + ' on the game route');
    append(api.quoteArc(live.state, choice.intent).command);
  }
  values[keyFor.story] = towerEnvelopeFor(live.snapshot);
  return values;
}

function fixture(host, kind, seed) {
  const gameId = games[kind];
  let values;
  if (host === 'tavern') {
    const state = tavernRules.open(null, table(gameId, seed, 'warrior', 1));
    values = { [TAVERN_KEY]: tavernCodec.encode(state) };
  } else if (host === 'sandbox') {
    const state = createSandboxRun({ schema: 'custom/5', rules: 'sandbox-deal/2', cupGameId: cup,
      seed, heroId: 'warrior', runId: 'parity', pool: { normal: [], elite: [], event: [printings[kind]], boss: [] } },
    { instantPlaytest: true });
    values = { [keyFor.sandbox]: JSON.stringify({ revision: '0-1-2-3', snapshot: serializeCustom(state) }) };
  } else values = storySave(kind, seed);
  const { scene } = projection(host, values);
  eq(scene.gameId, gameId);
  return { host, kind, seed, values, scene };
}

function projection(host, values) {
  const bytes = values[keyFor[host]];
  if (host === 'tavern') {
    const state = tavernCodec.decode(bytes).run.state;
    return { ...tavernRules.replay(state.active ?? state.last), state };
  }
  const { snapshot } = JSON.parse(bytes);
  if (host === 'sandbox') {
    const state = deserializeCustom(snapshot);
    return { scene: state.scene, receipt: state.minigameReceipt, state };
  }
  const { state } = storyJournal.restore(snapshot, k => values[k]);
  return { scene: api.arcTower(state).activeLeg?.scene, state };
}

function witness({ scene, kind }) {
  const next = (s, command) => {
    assert.ok(allowsMinigameAction(s, command));
    return playMinigame(s, command).scene;
  };
  if (kind === 'forge') return next(scene, ['mg-coal']).view.last.raw;
  if (kind === 'dig') return next(scene, ['mg-survey', 2, 5]).view.cells[5].vein;
  const locked = next(scene, ['mg-cup-lock']);
  assert.ok(locked.view.cups.every(c => c.id === null && c.value === null));
  return next(locked, ['mg-cup-take', '0']).view.last.faces.map(f => f.id).join('/');
}

function findPair(host, kind) {
  const seen = new Map();
  for (let i = 0; i < 2000; i++) {
    const seed = host === 'tavern' && kind === 'cup' ? ([220, 226][i] ?? i) : i;
    const item = fixture(host, kind, seed);
    const key = hash(item.scene);
    const first = seen.get(key);
    if (first && witness(first) !== witness(item)) {
      eq(first.scene, item.scene);
      assert.ok(witness(first) && witness(item));
      return [first, item];
    }
    seen.set(key, item);
  }
  assert.fail('No legal privacy pair for ' + host + '/' + kind);
}

function publicActions(html) {
  return [...html.matchAll(/data-control="(pantheon-(?:cup-\d|tarot-\d|reroll|lock|confirm|cancel|claim|gold))"/g)]
    .map(m => m[1]);
}

// Hold the public deal constant at the kernel boundary. Separate real-page
// journeys below use each host's actual source, coordinates and journal.
function equivalence(locale, cinema, strict) {
  const histories = [];
  for (const host of Object.keys(hosts)) {
    const ctx = { ...cupContext({ seed: claim.seed }), host };
    let scene = openMinigame(cup, ctx);
    const history = [];
    for (const cmd of [...claim.commands, ['mg-claim', 'gold']]) {
      const view = scene.view;
      assert.ok(allowsMinigameAction(scene, cmd));
      const html = minigameMarkup(view, locale, { gameId: cup, story: host === 'story',
        host: { kind: host, cinema: cinema && { soundOn: true } } });
      eq(html.includes('data-cinema'), cinema && (strict || host === 'tavern'));
      const actions = publicActions(html);
      assert.ok(actions.length);
      history.push({ view, actions, risk: cupRisk(view) });
      const result = playMinigame(scene, cmd, ctx);
      scene = result.scene;
      if (!scene) {
        const { xpGain, xpEnd, ...receipt } = result.plan.receipt;
        eq([xpGain, xpEnd], host === 'sandbox' ? [0, 0] : [8, 8]);
        eq(receipt.gold, 18);
        eq(result.plan.effects, host === 'tavern' ? [] : [{ type: 'gold', amount: 18 }]);
        history.push(receipt);
      }
    }
    assert.ok(history.some(x => x.view?.finisher === 'dionysus'));
    assert.ok(history.some(x => x.view?.trialIds.includes('seal')));
    histories.push(history);
  }
  eq(histories[0], histories[1]);
  eq(histories[0], histories[2]);
  return histories[0];
}

function riskChecks() {
  const view = openMinigame(cup, cupContext({ seed: 0 })).view;
  const tray = playMinigame(playMinigame(openMinigame(cup, cupContext({ seed: 0 })),
    ['mg-cup-lock']).scene, ['mg-cup-take', '0']).scene.view;
  eq(cupRisk(tray).toKO, { player: 12, keeper: 9 });
  eq(cupRisk(tray).hand.map(c => [c.why, c.need]), [['threshold', 3], ['threshold', 3]]);
  const sample = { ...view, phase: 'play', playerTipsy: 9, tray: ['ares', 'dionysus', 'hermes'],
    cups: [0, 1, 2].map(slot => ({ slot, id: null, value: null, mark: 'base' })),
    choices: { 'mg-cup-take': ['0', '1', '2'] } };
  eq(cupRisk(sample).menu, [{ id: 'hermes', value: 2 }, { id: 'dionysus', value: 3 }, { id: 'ares', value: 1 }]);
  eq(cupRisk({ ...sample, playerTipsy: 10 }).bustCount, 1);
  sample.cups[0].mark = 'double';
  eq(cupRisk({ ...sample, playerTipsy: 8 }).bustCount, null);
  eq(cupRisk(view).bustCount, null);
  eq(cupRisk({ ...sample, seed: 123, host: 'sandbox', order: [2, 1, 0] }), cupRisk(sample));
}


// Install before the first application script, including on a real reload.
function observe() {
  performance.setResourceTimingBufferSize(4096);
  const t = window.parityTrace = { fx: [], audio: [], live: [], cache: [], workers: [] };
  const voices = new Map(), contexts = new Set();
  const wrap = (proto, name, before) => {
    const original = proto[name];
    if (!original) return;
    proto[name] = function (...args) {
      before.call(this, ...args);
      return original.apply(this, args);
    };
  };
  wrap(AudioContext.prototype, 'resume', function () { contexts.add(this); });
  window.parityUnlocked = () => [...contexts].some(ctx => ctx.state === 'running');
  const identity = node => [node.tagName, node.id, node.getAttribute('class'), { ...node.dataset }];
  wrap(Element.prototype, 'animate', function (frames, timing) {
    t.fx.push([identity(this), structuredClone(frames), structuredClone(timing)]);
  });
  let epoch;
  const relative = time => Math.round((time - (epoch ??= time)) * 1e6);
  for (const name of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime',
    'setTargetAtTime', 'setValueCurveAtTime']) wrap(AudioParam.prototype, name, (value, at, ...rest) =>
    t.audio.push([name, value, relative(at), ...rest]));
  for (const [type, field] of [[StereoPannerNode, 'pan'], [OscillatorNode, 'frequency'], [BiquadFilterNode, 'frequency']]) {
    const desc = Object.getOwnPropertyDescriptor(type.prototype, field);
    if (!desc) continue;
    const params = new WeakSet();
    Object.defineProperty(type.prototype, field, { ...desc, get() {
      const param = desc.get.call(this);
      params.add(param);
      return param;
    } });
    const value = Object.getOwnPropertyDescriptor(AudioParam.prototype, 'value');
    Object.defineProperty(AudioParam.prototype, 'value', { ...value, set(v) {
      if (params.has(this)) t.audio.push([field, v]);
      value.set.call(this, v);
    } });
  }
  for (const cls of [OscillatorNode, AudioBufferSourceNode]) wrap(cls.prototype, 'start', function (at = 0, ...rest) {
    contexts.add(this.context);
    voices.set(this, { at, end: Infinity });
    this.addEventListener('ended', () => voices.delete(this), { once: true });
    t.audio.push([cls.name, this.type, this.frequency?.value, this.playbackRate?.value, relative(at), ...rest]);
  });
  wrap(AudioScheduledSourceNode.prototype, 'stop', function (at = 0) {
    if (voices.has(this)) voices.get(this).end = at;
  });
  window.parityActive = () => [contexts.size, [...voices].filter(([node, { at, end }]) =>
    end > Math.max(at, node.context.currentTime)).length];
  for (const proto of [globalThis.CacheStorage?.prototype, globalThis.Cache?.prototype].filter(Boolean)) {
    for (const name of ['open', 'match', 'matchAll', 'put', 'add', 'addAll', 'keys', 'delete', 'has'])
      wrap(proto, name, (...args) => t.cache.push([name, ...args.map(arg => arg instanceof Request ?
        [arg.url, arg.method, arg.destination, arg.cache, arg.mode] : arg)]));
  }
  // Identify only UUIDs actually allocated by the page. Preserve their order,
  // reuse, and any message value that did not come from randomUUID().
  const uuids = new Map(), uuid = crypto.randomUUID?.bind(crypto);
  if (uuid) crypto.randomUUID = () => {
    const id = uuid();
    uuids.set(id, uuids.size);
    return id;
  };
  if (globalThis.ServiceWorkerContainer)
    wrap(ServiceWorkerContainer.prototype, 'register', (...args) => t.workers.push(['register', ...args]));
  for (const cls of [globalThis.ServiceWorker, globalThis.Worker].filter(Boolean)) wrap(cls.prototype, 'postMessage', message => {
    const copy = structuredClone(message);
    if (copy?.protocol === 'cache-protocol/1' && uuids.has(copy.requestId))
      copy.requestId = { uuid: uuids.get(copy.requestId) };
    t.workers.push([cls.name, copy]);
  });
  new MutationObserver(records => {
    for (const r of records) {
      const node = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      const live = node?.closest('[aria-live],[role=status],[role=alert],[role=log]');
      if (live) t.live.push([identity(live), r.type, r.oldValue, live.textContent]);
    }
  }).observe(document, { subtree: true, childList: true, characterDataOldValue: true });
}

async function inspect() {
  await document.fonts.ready;
  await Promise.all([...document.images].filter(i => i.src).map(i => i.decode()));
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  const css = [...document.styleSheets, ...document.adoptedStyleSheets].map(sheet =>
    [sheet.href, [...sheet.cssRules].map(rule => rule.cssText)]);
  const styles = Array.from(document.querySelectorAll('*'), node => {
    const style = getComputedStyle(node);
    return [style.backgroundImage, style.maskImage, style.content, style.display, style.visibility,
      getComputedStyle(node, '::before').content, getComputedStyle(node, '::after').content];
  });
  return { dom: document.documentElement.outerHTML, text: document.body.innerText, css, styles,
    hints: [...document.querySelectorAll('[title],[role=tooltip],[role=log]')].map(n => n.outerHTML),
    pixels: Array.from(document.querySelectorAll('canvas'), c => c.toDataURL()),
    assets: [...document.images].map(i => [i.currentSrc, i.naturalWidth, i.naturalHeight]),
    ...window.parityTrace };
}

function network(p, requests = [], source = 'page') {
  const ids = new Map();
  const initiator = value => JSON.parse(JSON.stringify(value, (key, v) =>
    ['scriptId', 'requestId', 'debuggerId'].includes(key) ? undefined : v));
  p.on('Network.requestWillBeSent', ({ requestId, request: r, type, initiator: cause }) => {
    const row = { source, type, url: r.url, method: r.method, body: r.postData, entries: r.postDataEntries,
      priority: r.initialPriority, reason: initiator(cause), referrer: r.referrerPolicy, changes: [] };
    assert.ok(!r.hasPostData || row.body !== undefined || row.entries, 'unobserved request body');
    ids.set(requestId, row);
    requests.push(row);
  });
  p.on('Network.resourceChangedPriority', ({ requestId, newPriority }) => ids.get(requestId)?.changes.push(newPriority));
  p.on('Network.requestServedFromCache', ({ requestId }) => {
    const row = ids.get(requestId);
    if (row) row.cached = true;
    else requests.push({ source, cached: true });
  });
  p.on('Network.responseReceived', ({ requestId, response: r }) => {
    const row = ids.get(requestId);
    if (row) Object.assign(row, { status: r.status, disk: r.fromDiskCache,
      worker: r.fromServiceWorker, workerSource: r.serviceWorkerResponseSource, cache: r.cacheStorageCacheName });
  });
  return requests;
}

async function capture(p, requests, origin, start) {
  const snapshot = await p.evaluate(inspect);
  const { nodes } = await p.command('Accessibility.getFullAXTree');
  const ax = nodes.filter(n => !n.ignored).map(n => [n.role.value, n.name?.value, n.description?.value,
    n.value?.value, n.properties?.map(({ name, value }) =>
      [name, value.value, value.relatedNodes?.map(r => [r.idref, r.text])])]);
  assert.ok(ax.length && snapshot.text && snapshot.dom);
  const http = origin.requests.slice(start).map(({ startedAt, endedAt, headersAt, durationMs, ...row }) => row);
  return { ...snapshot, ax, network: structuredClone(requests), http };
}

const cinemaResource = /\/art\/pantheon\/|\.webp|table-cinema|pantheon-(art|fx|audio)/i;
const iconObject = '/o/' + createHash('sha256').update(readFileSync(new URL('../../assets/icon.svg', import.meta.url)))
  .digest('hex') + '.svg';

// Chrome dispatches static imports, the manifest and worker loads concurrently.
// Keep complete rows (including duplicates) and leave cinema and unknown events ordered.
function requestTrace(rows) {
  const ordered = [], concurrent = [];
  for (const row of rows) {
    const path = row.path ?? row.url ?? '';
    const cinema = row.type === 'Image' || row.phase === 'cinema' || cinemaResource.test(path) ||
      cinemaResource.test(JSON.stringify(row.reason)) || cinemaResource.test(row.referer);
    const icon = path.endsWith('/assets/icon.svg') || path.endsWith(iconObject);
    const release = /\/(?:version|assets\.[a-f0-9]{64})\.json$/.test(path);
    const bootstrap = icon || release || /\.(?:m?js|css|webmanifest)(?:[?#]|$)/i.test(path) &&
      (!row.type || ['Script', 'Stylesheet', 'Manifest'].includes(row.type) || row.source === 'service_worker');
    if (cinema || !bootstrap) ordered.push(row);
    else {
      const key = JSON.stringify([row.target ?? row.source, path, row.method, row.type, row.status,
        row.bytes, row.sha256, row.priority, row.reason]);
      concurrent.push({ key, row });
    }
  }
  concurrent.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  return { ordered, concurrent: concurrent.map(entry => entry.row) };
}

function compare(a, b, label) {
  eq(Object.keys(a), Object.keys(b), label);
  for (const key of Object.keys(a)) {
    if (hash(a[key]) === hash(b[key])) continue;
    const trace = key === 'network' || key === 'http';
    if (trace) eq(a[key].length, b[key].length, label + ' / ' + key + ' / request count');
    const encode = value => JSON.stringify(trace ? requestTrace(value) : value);
    const left = encode(a[key]), right = encode(b[key]);
    if (left === right) continue;
    let i = 0;
    while (left[i] === right[i]) i++;
    const part = s => s.slice(Math.max(0, i - 48), i + 120);
    assert.fail([label, key, i, part(left), part(right)].join(' / '));
  }
}

function negatives(snapshot) {
  for (const key of Object.keys(snapshot)) {
    const changed = { ...snapshot, [key]: [snapshot[key], 'hidden'] };
    assert.throws(() => compare(snapshot, changed, 'leak'), /leak/);
  }
  const row = { source: 'page', url: '/a.js', method: 'GET', type: 'Script', status: 200,
    body: 'x', bytes: 1, sha256: 'abc', priority: 'High', reason: { type: 'script' }, changes: [] };
  const manifest = { ...row, url: '/manifest.webmanifest', type: 'Manifest' };
  const worker = { ...row, source: 'service_worker' };
  compare({ network: [row, manifest, worker] }, { network: [worker, manifest, row] }, 'parallel');
  const script = { path: '/a.js', method: 'GET', bytes: 10, sha256: 'abc' };
  const icon = { ...script, path: iconObject };
  compare({ http: [script, icon] }, { http: [icon, script] }, 'parallel');
  for (const change of [{ bytes: 11 }, { sha256: 'def' }])
    assert.throws(() => compare({ http: [script] }, { http: [{ ...script, ...change }] }, 'leak'), /http/);
  const reject = (a, b) => assert.throws(() => compare({ network: a }, { network: b }, 'leak'), /network/);
  for (const key of Object.keys(row)) reject([row], [{ ...row, [key]: 'other' }]);
  reject([row], [row, row]);
  for (const url of ['/assets/art/pantheon/a.js', '/o/a.webp', '/table-cinema.js',
    '/pantheon-art.js', '/pantheon-fx.js', '/pantheon-audio.js']) {
    const a = { ...row, url }, b = { ...a, url: url + '?other' };
    reject([a, b], [b, a]);
  }
  for (const fields of [{ type: 'Image' }, { phase: 'cinema' }, { reason: { url: '/table-cinema.js' } }]) {
    const a = { ...row, ...fields }, b = { ...a, url: '/b.js' };
    reject([a, b], [b, a]);
  }
  reject([1, 2], [2, 1]);
}


async function ready(p) {
  const until = performance.now() + 5500;
  do {
    if (await p.evaluate(() => document.readyState === 'complete' &&
      !document.querySelector('[data-pending],[data-checking],[data-save-pending],[data-cinema-masked],[data-pantheon-fx]') &&
      document.querySelector('.minigame-scene')?.checkVisibility())) return;
    await new Promise(r => setTimeout(r, 30));
  } while (performance.now() < until);
  assert.fail('Table not ready ' + await p.evaluate(() => document.body.innerText.slice(0, 300)));
}

// Release builds serve the same 22 ledger entries by content hash.
const { entries: art } = JSON.parse(readFileSync(new URL('../../assets/art/pantheon/ledger.json', import.meta.url)));
const artObjects = art.map(entry => '/o/' + entry.sha256 + '.webp');
const isArt = url => url?.includes('/art/pantheon/') || artObjects.some(path => url?.includes(path));

async function artReady(p) {
  await p.until(paths => new Set(performance.getEntriesByType('resource')
    .filter(e => e.name.includes('/art/pantheon/') || paths.some(path => e.name.includes(path))).map(e => e.name)).size === 22 &&
    [...document.querySelectorAll('[data-cinema] [data-art-key]')].every(box =>
      box.querySelector('img')?.naturalWidth > 0 || box.querySelector('canvas[data-painted=true]')), artObjects);
}

// Controlled reloads bypass page Fetch interception. Let the real worker serve
// the whole art batch before registration resolves to the app and starts PIN.
// Release simultaneous decodes together so the next batch cannot interleave
// with worker requests from the previous one. Keep native src dispatch intact.
function sequenceArt() {
  if (!navigator.serviceWorker?.controller) return;
  const registered = ServiceWorkerContainer.prototype.register;
  const painted = new Promise(resolve => { window.parityPainted = resolve; });
  ServiceWorkerContainer.prototype.register = async function (...args) {
    const registration = await registered.apply(this, args);
    await painted;
    return registration;
  };
  const decode = HTMLImageElement.prototype.decode;
  let batch;
  HTMLImageElement.prototype.decode = function () {
    const result = decode.call(this);
    if (!this.src.endsWith('.webp')) return result;
    if (!batch) {
      const pending = [];
      batch = { pending, done: Promise.resolve().then(() => {
        batch = null;
        return Promise.allSettled(pending);
      }) };
    }
    batch.pending.push(result);
    return batch.done.then(() => result);
  };
}

const cinemaImports = [{ urlPattern: '*/table-cinema.js' }, { urlPattern: '*/table-cinema-*.js' }];

async function openPage(h, origin, example, options) {
  const { host, kind, values } = example;
  const { prefix, locale, pace, reduced, cinema } = options;
  const p = await h.openChromium(h.binary, { url: origin.url });
  try {
    await h.configure(p, { width: 360, height: 640, locale, reduced });
    const requests = network(p);
    await watchWorkers(p, requests, cinema, !cinema && kind === 'cup');
    const drain = options.privacy && await sequenceRequests(p);
    const store = await h.monitor(p);
    if (!cinema && kind === 'cup') {
      // Abort the import without replacing a release chunk protected by SRI.
      await p.command('Fetch.enable', { patterns: cinemaImports });
      p.on('Fetch.requestPaused', ({ requestId }) =>
        p.command('Fetch.failRequest', { requestId, errorReason: 'Aborted' }));
    }
    await p.command('Page.addScriptToEvaluateOnNewDocument', { source: '(' + observe + ')()' });
    if (cinema)
      await p.command('Page.addScriptToEvaluateOnNewDocument', { source: '(' + sequenceArt + ')()' });
    const initial = { ...values, 'sgstory.locale.v1': locale, 'sgstory.combat.pace.v1': pace, 'sgstory.sound.v1': '1' };
    const { identifier } = await p.command('Page.addScriptToEvaluateOnNewDocument', {
      source: 'for(const [key,value] of Object.entries(' + JSON.stringify(initial) + ')) localStorage.setItem(key,value)',
    });
    const start = origin.requests.length;
    const path = prefix + hosts[host] + (host === 'tavern' ? '#table' : '');
    await p.command('Page.navigate', { url: new URL(path, origin.url).href });
    await ready(p);
    await p.command('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    eq(await p.evaluate(() => [document.documentElement.lang, matchMedia('(prefers-reduced-motion: reduce)').matches]),
      [locale, reduced]);
    eq(await store.snapshot(), { ...Object.fromEntries(h.slots.map(k => [k, null])), ...values });
    if (kind === 'cup') {
      if (!cinema) await p.until(() => !document.querySelector('[data-cinema]'));
      eq(await p.evaluate(() => !!document.querySelector('[data-cinema]')), cinema);
      if (cinema) await artReady(p);
    }
    if (kind !== 'cup' || !cinema) assert.ok(!requests.some(r => isArt(r.url)));
    if (h.buildId || await p.evaluate(() => parityTrace.workers.some(([op]) => op === 'register')))
      await p.until(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated');
    return { p, store, requests, start, drain };
  } catch (e) { await p.close(); throw e; }
}

async function reload(p, store, cinema) {
  const before = await store.snapshot();
  await p.evaluate(() => { window.parityLeaving = true; });
  await p.command('Page.reload');
  await p.until(() => !window.parityLeaving && !!window.parityTrace);
  await ready(p);
  if (cinema) {
    await p.until(() => !!document.querySelector('[data-cinema]'));
    await artReady(p);
  } else await p.until(() => !document.querySelector('[data-cinema]'));
  if (await p.evaluate(() => !!window.parityPainted)) {
    await p.evaluate(() => { window.parityPainted(); });
    await p.until(() => parityTrace.workers.some(([, message]) => message?.op === 'VERIFY'));
  }
  eq(await store.snapshot(), before);
  eq(await p.evaluate(() => [parityTrace.fx.length, parityTrace.audio.length]), [0, 0]);
}

// Serve parallel imports in dispatch order so competing parents of a shared
// dependency cannot race to become its recorded initiator.
async function sequenceRequests(p) {
  const queue = [];
  const pending = new Set();
  let activity = 0;
  p.on('Network.requestWillBeSent', ({ requestId }) => {
    pending.add(requestId);
    activity++;
  });
  let active;
  function next() {
    if (active || !queue.length) return;
    active = queue.shift();
    p.command('Fetch.continueRequest', { requestId: active.requestId }).catch(e => p.errors.push(String(e)));
  }
  p.on('Fetch.requestPaused', event => { queue.push(event); next(); });
  for (const name of ['Network.loadingFinished', 'Network.loadingFailed']) p.on(name, ({ requestId }) => {
    pending.delete(requestId);
    if (active?.networkId === requestId) {
      active = null;
      next();
    }
  });
  await p.command('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  return async () => {
    const deadline = performance.now() + 5500;
    do {
      const before = activity;
      await new Promise(resolve => setTimeout(resolve, 150));
      if (activity === before && !pending.size && !active && !queue.length) return;
    } while (performance.now() < deadline);
    assert.fail('Parity requests did not settle');
  };
}

async function privacy(h, origin, example, options) {
  const { kind, host } = example;
  const { p, store, requests, start, drain } = await openPage(h, origin, example, { ...options, privacy: true });
  try {
    const snapshots = {};
    // The Wave 1 probe starts with the real M0 table ready. Product runs
    // additionally cover the cold navigation and the complete warm reload.
    let index = options.strict ? 0 : requests.length;
    let http = options.strict ? start : origin.requests.length;
    const save = async name => {
      if (options.cinema) await artReady(p);
      await drain();
      const snapshot = await capture(p, requests.slice(index), origin, http);
      // Also compare the entire M0 art sequence, including cold and warm loads
      // before the UI is ready, on both the CDP and HTTP sides.
      snapshot.artRequests = requests.filter(r => isArt(r.url));
      snapshot.artTransfers = origin.requests.slice(start).filter(r => isArt(r.path))
        .map(({ method, path, referer }) => [method, path, referer]);
      snapshots[name] = snapshot;
    };
    await save('open');
    const key = keyFor[host], since = store.writes.length;
    if (kind === 'cup') {
      if (options.cinema) {
        if (host === 'tavern') {
          // Tavern only unlocks on a trusted table click. Restore sound before play.
          await p.tap(button('sound'));
          await p.tap(button('sound'));
        } else {
          // Touch activation arrives after pointerdown. Unlock with a trusted non-command key.
          await p.evaluate(sel => document.querySelector(sel).focus(), button('lock'));
          await p.key('a', 65);
        }
        await p.until(() => parityUnlocked());
      }
      await p.tap(button('lock'));
      await p.until(() => !!document.querySelector('[data-cup-slot]'));
      await ready(p);
      await save('locked');
      const locked = await store.snapshot();
      eq(projection(host, locked).scene.view, playMinigame(example.scene, ['mg-cup-lock']).scene.view);
      if (options.cinema) {
        eq(snapshots.locked.fx.length > 0, !options.reduced);
        assert.ok(snapshots.locked.audio.length);
        if (options.reduced) assert.ok(snapshots.locked.audio.filter(([id]) => id.endsWith('Node')).length <= 1);
      }
      await p.tap(slot(1));
      await p.until(() => document.querySelector('[data-cup-slot="1"]').ariaPressed === 'true');
      await save('selected');
      await p.tap(button('cancel'));
      await p.until(() => !document.querySelector('[data-cup-slot][aria-pressed=true]'));
      await save('cancelled');
      eq(await store.snapshot(), locked);
      eq(store.count(key, since), 1);
    } else if (kind === 'forge') {
      await p.tap('[data-control=mg-stoker]');
      await p.until(() => document.querySelector('[data-control=mg-stoker]')?.ariaDisabled === 'true');
      await ready(p);
      eq(projection(host, await store.snapshot()).scene.view.stoker, true);
      await save('armed');
    } else {
      await p.tap('[data-control=dig-slot-2]');
      await p.until(() => document.querySelector('[data-control=dig-slot-2]')?.ariaPressed === 'true');
      await save('survey');
      await p.tap('[data-control=dig-slot-2]');
      eq(store.count(key, since), 0);
      await save('cancelled');
    }
    await reload(p, store, options.cinema);
    if (!options.strict) { index = requests.length; http = origin.requests.length; }
    await save('reloaded');
    await failBeforeReveal(p, store, key, kind);
    await save('failure');
    await reload(p, store, options.cinema);
    await checkReveal(p, store, example);
    await p.until(() => parityActive()[1] === 0);
    eq(p.errors, []);
    return snapshots;
  } finally { await p.close(); }
}

async function pairProbe(h, origin, pair, options) {
  const [left, right] = pair;
  const a = await privacy(h, origin, left, options);
  const b = await privacy(h, origin, right, options);
  eq(Object.keys(a), Object.keys(b));
  for (const stage of Object.keys(a)) compare(a[stage], b[stage], left.host + '/' + left.kind + '/' + stage);
  negatives(a.open);
  return { ...options, host: left.host, game: left.kind, seeds: pair.map(x => x.seed),
    reveals: pair.map(witness), stages: Object.keys(a), digest: hash(a) };
}

export async function run(h, { prefix, fast, caseId, root }) {
  const strict = !!root || caseId === 'all' || integrated();
  riskChecks();
  const risks = riskFixtures();
  const matrix = ['zh-CN', 'en'].flatMap(locale => ['standard', 'fast', 'reduced'].map(mode =>
    ({ prefix, locale, pace: mode === 'fast' ? 'fast' : 'standard', reduced: mode === 'reduced', strict })));
  eq(new Set(matrix.map(hash)).size, 6);
  for (const locale of ['zh-CN', 'en']) {
    const cues = strict || existsSync(new URL('../../src/ui/styles/cup-cues.css', import.meta.url));
    const plain = equivalence(locale, false, cues);
    eq(equivalence(locale, true, cues), plain);
  }
  const cases = Object.keys(hosts).flatMap(host => Object.keys(games).flatMap(kind =>
    matrix.map(options => ({ host, kind, options: { ...options, cinema: kind === 'cup' } }))));
  eq(cases.length, 54);
  const rows = strict ? cases.filter(c => !fast ||
    (c.options.locale === 'en' && c.options.reduced)) :
    cases.filter(c => c.host === 'tavern' && c.options.locale === (prefix === '/' ? 'en' : 'zh-CN') &&
      c.options.pace === 'standard' && !c.options.reduced);
  const journeys = fast ? [] : strict ? Object.keys(hosts).flatMap(host => matrix.map(options => ({ host, options }))) :
    [{ host: 'tavern', options: matrix[prefix === '/' ? 2 : 5] }];
  const risk = strict && !fast ? matrix.filter(m => m.reduced) : [];
  // Both sides receive the same Date header, including their warm reloads.
  const now = Date.now();
  const origin = root ? await h.releaseOrigin({ root, edge: false, now: () => now }) :
    await h.portalOrigin({ cacheControl: 'private, max-age=60' });
  const pairs = new Map(), results = [];
  try {
    for (const { host, kind, options } of rows) {
      const key = host + kind;
      if (!pairs.has(key)) pairs.set(key, findPair(host, kind));
      results.push(await pairProbe(h, origin, pairs.get(key), options));
    }
    if (!root) {
      const options = matrix[prefix === '/' ? 0 : 4];
      await interleave(h, origin, options);
      results.push({ ...options, checks: ['skip', 'cancel', 'reduced', 'mute', 'C2'] });
    }
    const routes = new Map();
    for (const { host, options } of journeys) {
      if (!routes.has(host)) routes.set(host, journey(host));
      const example = routes.get(host);
      const digest = await cupJourney(h, origin, example, { ...options, cinema: true });
      if (strict) eq(await cupJourney(h, origin, example, { ...options, cinema: false }), digest);
      results.push({ ...options, host, seed: example.example.seed, digest, checks: ['normal', 'trial', 'double', 'finish'] });
    }
    for (const options of risk) {
      await riskPages(h, origin, { ...options, cinema: true }, risks);
      results.push({ ...options, checks: ['risk'] });
    }
    return { expected: rows.length + journeys.length + risk.length + Number(!root), run: results.length, results, enumerated: cases.length,
      productPending: strict ? [] : ['P risk cues', 'C presentation', 'Wave 5 three-host pages'] };
  } finally { await origin.close(); }
}


// Exercise legacy roots on their actual host, separate from M0's profile.
export async function hostArt(h, origin, prefix) {
  const { instant } = await import('../fixtures/kiln-cup-duel.js');
  const { customCodec } = await import('../../src/ui/custom-storage.js');
  const { init, commands } = campaignCase('cup-live');
  const parts = {};
  let live = storyJournal.begin(init);
  for (const command of commands.slice(0, -1)) {
    live = storyJournal.append(live.verified, command);
    for (const page of live.pages) parts[page.key] = page.bytes;
  }
  const roots = { story: { ...parts, 'sgstory.worlds.v1': towerEnvelopeFor(live.snapshot) },
    sandbox: { 'sgstory.custom.v1': customCodec.encode(instant(2)) } };
  for (const [host, values] of Object.entries(roots)) {
    const options = { prefix, locale: 'en', pace: 'standard', reduced: false };
    const cases = [{ host, values, kind: 'legacy' }];
    if (integrated()) cases.push(fixture(host, 'cup', 0));
    for (const sample of cases) for (const cinema of sample.kind === 'legacy' ? [false] : [false, true]) {
      const { p, requests, start } = await openPage(h, origin, sample, { ...options, cinema });
      try {
        if (sample.kind === 'legacy') await p.until(() => !!document.querySelector('[data-testid=cup-table]'));
        await p.settled();
        eq(new Set(requests.filter(r => isArt(r.url)).map(r => r.url)).size, cinema ? 22 : 0);
        eq(origin.requests.slice(start).some(r => isArt(r.path)), cinema);
        eq(p.errors, []);
      } finally { await p.close(); }
    }
  }
}

const integrated = () => ['story-table', 'sandbox-table'].some(name =>
  existsSync(new URL('../../src/ui/' + name + '.js', import.meta.url)));


function readRisk(root = document) {
  const one = s => root.querySelector(s);
  const text = el => (el?.innerText ?? el?.textContent ?? '').trim();
  const menu = one('[data-risk-menu],.menu');
  const bust = one('[data-cup-risk] > span');
  const margins = text(one('[data-cup-risk] > b')).split('·');
  return {
    menu: text(menu), mapped: !!menu?.querySelector('[data-slot],[data-cup-slot],[data-target],[aria-controls]'),
    ko: margins.slice(1),
    bust: bust?.checkVisibility() ? text(bust) : null,
    trial: text(one('[data-trial]')),
    cards: [...root.querySelectorAll('[data-tarot-slot]')].map(el => {
      const glyph = el.querySelector('[data-why], [data-lock-reason], .clasp');
      return { name: el.ariaLabel, locked: el.dataset.locked, shape: glyph?.outerHTML,
        why: el.dataset.why ?? glyph?.dataset.why ?? glyph?.dataset.lockReason };
    }),
  };
}

function assertRisk(actual, view, locale, shapes) {
  const risk = cupRisk(view);
  eq(actual.mapped, false);
  assert.doesNotMatch(actual.menu, /[→←↔]|(?:cup|slot|杯)\s*#?\d/i);
  const order = PANTHEON_PAIRS.filter(pair => view.tray.includes(pair.id));
  eq(risk.menu, order.map(({ id, value }) => ({ id, value })));
  let rest = actual.menu.replaceAll('−', '-');
  for (const pair of order) {
    const name = pair.drink[locale];
    const pos = rest.indexOf(name);
    assert.ok(pos >= 0, 'missing or displaced ' + name + ' in ' + actual.menu);
    rest = rest.slice(pos + name.length);
    assert.match(rest, new RegExp('^\\s*' + (pair.value > 0 ? '\\+' : '') + pair.value));
  }
  eq(actual.ko.length, 2);
  for (const [i, n] of [risk.toKO.player, risk.toKO.keeper].entries())
    assert.match(actual.ko[i], new RegExp('(?:^|\\D)' + n + '(?:\\D|$)'));
  if (risk.bustCount === null) eq(actual.bust, null);
  else assert.match(actual.bust, new RegExp(risk.bustCount + '\\s*/\\s*3'));
  eq(actual.cards.length, risk.hand.length);
  const reasons = { seal: /seal|封/i, threshold: /need|more|差|门槛/i, tax: /toll|tax|税/i,
    'no-target': /no (eligible|valid|target)|无目标|没有合法|无合法/i };
  for (const { slot, need, why } of risk.hand) {
    const card = actual.cards[slot];
    if (!why) continue;
    assert.match(card.name, reasons[why]);
    if (why === 'threshold') assert.ok(card.name.includes(String(need)));
    eq(card.why, why);
    assert.ok(card.shape);
    shapes.set(why, card.shape);
  }
  if (view.trialIds.includes('ward')) assert.match(actual.trial, /15.*18.*12.*19/s);
  if (view.trialIds.includes('reverse')) assert.match(actual.trial, /reverse|逆饮|反向/i);
}

// Choose a legal prefix for each exceptional risk state, including tax and
// divergent bust counts. No DOM edits or direct injection of private game state.
function riskFixtures() {
  const samples = new Map();
  for (let seed = 0; seed < 512; seed++) {
    let state = tavernRules.open(null, table(cup, seed));
    for (let round = 1; state.active && round <= 9; round++) {
      const move = command => { state = tavernRules.advance(state, command); };
      const read = () => tavernRules.replay(state.active).scene.view;
      if (read().phase !== 'tray') break;
      move(['mg-cup-lock']);
      const record = () => {
        const v = read();
        for (const reason of [...v.hand.map(c => c.why), ...v.trialIds,
          cupRisk(v).bustCount === null ? 'ambiguous' : 'known'])
          if (reason && !samples.has(reason)) samples.set(reason, state);
      };
      record();
      const v = read();
      const choice = v.choices['mg-cup-card']?.find(c => ['heracles', 'dionysus'].includes(v.hand[c[0]].id));
      if (choice) {
        move(['mg-cup-card', choice]);
        record();
      }
      move(['mg-cup-take', '0']);
    }
    if (['known', 'ambiguous', 'ward', 'reverse', 'seal', 'threshold', 'tax', 'no-target'].every(k => samples.has(k)))
      return [...new Set(samples.values())];
  }
  assert.fail('Incomplete risk coverage ' + [...samples.keys()]);
}

async function riskPages(h, origin, options, risks) {
  const shapes = new Map();
  for (const state of risks) {
    const { scene } = tavernRules.replay(state.active);
    const example = { host: 'tavern', kind: 'cup', values: { [TAVERN_KEY]: tavernCodec.encode(state) } };
    const { p } = await openPage(h, origin, example, options);
    try {
      const actual = await p.evaluate(readRisk);
      assertRisk(actual, scene.view, options.locale, shapes);
      eq(p.errors, []);
    } finally { await p.close(); }
  }
  eq(new Set(shapes.values()).size, 4);
}

function route(example) {
  let { scene } = example;
  const steps = [];
  while (scene) {
    const v = scene.view;
    const fool = v.choices['mg-cup-card']?.find(c => v.hand[c[0]].id === 'dionysus');
    const command = v.phase === 'claim' ? ['mg-claim', 'gold'] : v.phase === 'tray' ? ['mg-cup-lock'] :
      fool ? ['mg-cup-card', fool] : ['mg-cup-take', '0'];
    assert.ok(allowsMinigameAction(scene, command));
    const next = playMinigame(scene, command, {});
    steps.push({ view: v, command, receipt: next.plan?.receipt });
    scene = next.scene;
    assert.ok(steps.length <= 45);
  }
  return steps;
}

function journey(host) {
  for (let seed = 0; seed < 256; seed++) {
    const example = fixture(host, 'cup', seed), steps = route(example);
    if (steps.some(s => s.view.finisher === 'dionysus') && steps.some(s => s.view.trialIds.length) &&
      steps.at(-1).receipt.gold >= 12) return { example, steps };
  }
  assert.fail('No double-drink journey for ' + host);
}

async function cupJourney(h, origin, { example, steps }, options) {
  const { host } = example, key = keyFor[host];
  const { p, store } = await openPage(h, origin, example, options);
  const shapes = new Map(), history = [];
  try {
    const first = projection(host, await store.snapshot());
    for (const [i, { view, command: [verb, arg], receipt }] of steps.entries()) {
      const before = await store.snapshot(), since = store.writes.length;
      eq(projection(host, before).scene.view, view);
      if (options.strict && view.phase !== 'claim')
        assertRisk(await p.evaluate(readRisk), view, options.locale, shapes);
      const actions = await p.evaluate(() => [...document.querySelectorAll('[data-pantheon] [data-control]')]
        .map(el => el.dataset.control).filter(id => /^pantheon-(cup-|tarot-|lock|reroll|confirm|cancel|gold|claim)/.test(id)));
      for (const kind of Object.keys(hosts)) {
        const html = minigameMarkup(view, options.locale, { story: kind === 'story', gameId: cup,
          host: { kind, cinema: options.cinema && { soundOn: true } } });
        eq(actions, publicActions(html), kind + ' differs from ' + host + ' at step ' + i);
      }
      history.push({ view, actions });
      if (verb === 'mg-cup-card') await p.tap('[data-tarot-slot="' + arg[0] + '"]');
      if (verb === 'mg-cup-take') {
        for (const n of view.finisher === 'dionysus' ? ['0', '1', '2'].filter(n => n !== arg) : [arg])
          await p.tap(slot(n));
      }
      eq(await store.snapshot(), before);
      await p.tap(button(verb === 'mg-claim' ? 'gold' : verb === 'mg-cup-lock' ? 'lock' : 'confirm'));
      await p.until((key, old) => localStorage.getItem(key) !== old, key, before[key]);
      if (!i && options.cinema && !options.reduced) {
        // Story and Sandbox mask the scene directly. Tavern marks its page.
        await p.until((host, skip) => !!document.querySelector(skip) && (host === 'tavern' ?
          !!document.querySelector('[data-cinema-masked]') :
          document.querySelector('[data-cinema][inert]')?.style.visibility === 'hidden'), host, button('skip'));
        await p.tap(button('skip'));
      }
      if (!receipt) await ready(p);
      else await p.until(() => !document.querySelector('[data-cinema-masked],[data-save-pending],[data-pending]'));
      eq(store.count(key, since), 1);
      const after = await store.snapshot();
      store.isolated([key, ...Object.keys(after).filter(k => host === 'story' && k.startsWith('sgstory.worlds.v1.arc10.'))], since);
      if (!i) {
        await p.until(() => parityActive()[1] === 0);
        await reload(p, store, options.cinema);
      }
      if (receipt) {
        const result = projection(host, after);
        if (host === 'story') {
          const tower = api.arcTower(result.state);
          const row = tower.chronicleLedger.routes[tower.activeLeg.routeKey].rows.find(r => r.receipt?.[1]?.gameId === cup);
          eq(row.receipt[1], receipt);
          eq(result.state.meta.toleranceXP, receipt.xpEnd);
          eq(tower.activeLeg.earnedLeft - api.arcTower(first.state).activeLeg.earnedLeft, receipt.gold);
        } else {
          eq(result.receipt, receipt);
          if (host === 'tavern') eq(result.state.ledger[cup].toleranceXP, receipt.xpEnd);
          else eq([receipt.xpStart, receipt.xpGain, receipt.xpEnd], [0, 0, 0]);
        }
        const again = host === 'tavern' || (host === 'sandbox' && isInstantPlaytest(result.state));
        eq(await p.evaluate(() => !!document.querySelector('[data-control=pantheon-again]')), again);
        history.push(receipt);
      }
    }
    eq(p.errors, []);
    return hash(history);
  } finally { await p.close(); }
}


// Nested CDP sessions have independent request IDs. Keep one ordered stream
// and resume workers only once observation of their first request is armed.
async function watchWorkers(p, requests, cinema, blockCinema) {
  const workers = new Map();
  p.on('Target.attachedToTarget', ({ sessionId, targetInfo, waitingForDebugger }) => {
    const events = new Map();
    workers.set(sessionId, events);
    network({ on: (name, fn) => events.set(name, fn) }, requests, targetInfo.type);
    requests.push({ worker: targetInfo.type, url: targetInfo.url });
    let id = 0;
    const send = async (method, params = {}) => {
      const reply = Promise.withResolvers();
      events.set(++id, reply.resolve);
      await p.command('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) });
      return reply.promise;
    };
    const sequence = cinema && targetInfo.type === 'service_worker';
    // The browser fetches sw.js itself (recorded at the origin). Wait for the
    // paused worker context before enabling Network so that download cannot
    // race into the worker trace. Arm observation before its first instruction.
    void send('Runtime.addBinding', { name: 'parityCache' })
      .then(() => sequence && send('Runtime.addBinding', { name: 'parityFetch' }))
      .then(() => sequence && send('Runtime.evaluate', { expression: '(' + sequenceWorker + ')()' }))
      .then(() => send('Runtime.evaluate', { expression: '(' + workerCache + ')()' }))
      .then(() => send('Network.enable'))
      .then(() => blockCinema && send('Runtime.evaluate', { expression: '(' + passCinema + ')()' }))
      .then(() => waitingForDebugger && send('Runtime.runIfWaitingForDebugger'))
      .catch(error => p.errors.push(String(error)));
    events.set('Runtime.bindingCalled', event => {
      // Flush the renderer's dispatch events before the worker starts its fetch.
      if (event.name === 'parityFetch') void p.evaluate(() => true)
        .then(() => send('Runtime.evaluate', { expression: 'self.parityResume.shift()()' }))
        .catch(error => p.errors.push(String(error)));
      if (event.name === 'parityCache') requests.push({ cache: JSON.parse(event.payload) });
    });
  });
  p.on('Target.receivedMessageFromTarget', ({ sessionId, message }) => {
    const { id, method, params, error, result } = JSON.parse(message);
    assert.ok(!error && !result?.exceptionDetails, message.slice(0, 400));
    const events = workers.get(sessionId);
    events?.get(id ?? method)?.(params);
    if (id) events?.delete(id);
  });
  p.on('Target.detachedFromTarget', ({ sessionId }) => workers.delete(sessionId));
  await p.command('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: false,
    filter: [{ type: 'service_worker' }, { type: 'worker' }, { type: 'shared_worker' }, { exclude: true }] });
}

// In the fallback journey let only the blocked import fall through to the
// page's Fetch.failRequest on a controlled reload.
function passCinema() {
  self.addEventListener('fetch', event => {
    if (/\/table-cinema(?:-[^/]+)?\.js$/.test(event.request.url)) event.stopImmediatePropagation();
  });
}

// Fetch interception on the page cannot pause a controlled request. Reserve
// respondWith synchronously and run the worker's own handler in arrival order.
function sequenceWorker() {
  const listen = self.addEventListener;
  self.parityResume = [];
  let tail = Promise.resolve();
  self.addEventListener = function (type, listener, options) {
    if (type !== 'fetch') return listen.call(this, type, listener, options);
    return listen.call(this, type, event => {
      if (!/table-cinema|\.webp/.test(event.request.url)) return listener.call(this, event);
      const dispatched = new Promise(resolve => self.parityResume.push(resolve));
      self.parityFetch(event.request.url);
      const response = tail.then(() => dispatched).then(() => new Promise(resolve => {
        event.respondWith = resolve;
        listener.call(this, event);
      }));
      event.respondWith(response);
      tail = response.catch(() => {});
    }, options);
  };
}

function workerCache() {
  for (const proto of [globalThis.CacheStorage?.prototype, globalThis.Cache?.prototype].filter(Boolean)) {
    for (const name of ['open', 'match', 'matchAll', 'put', 'add', 'addAll', 'keys', 'delete', 'has']) {
      const original = proto[name];
      if (!original) continue;
      proto[name] = function (...args) {
        self.parityCache(JSON.stringify([name, ...args], (_, value) => value instanceof Request ?
          [value.url, value.method, value.destination, value.cache, value.mode] : value));
        return original.apply(this, args);
      };
    }
  }
}


async function failBeforeReveal(p, store, key, kind) {
  const before = await store.snapshot();
  const trace = () => p.evaluate(() => [parityTrace.fx.length, parityTrace.audio.length]);
  const baseline = await trace();
  await p.evaluate(key => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, value) {
      if (k === key) {
        Storage.prototype.setItem = original;
        window.parityRejected = true;
        throw new DOMException('quota', 'QuotaExceededError');
      }
      return original.call(this, k, value);
    };
  }, key);
  await reveal(p, kind);
  await p.until(() => window.parityRejected && !document.querySelector('[data-pending],[data-save-pending]'));
  await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  eq(await store.snapshot(), before);
  eq(await trace(), baseline);
  eq(await p.evaluate(() => parityActive()[1]), 0);
}

async function reveal(p, kind) {
  if (kind === 'cup') {
    await p.tap(slot(0));
    await p.tap(button('confirm'));
  } else if (kind === 'dig') {
    await p.tap('[data-control=dig-slot-2]');
    await p.tap('[data-control=dig-cell-5]');
    await p.tap('[data-control=dig-confirm]');
  } else await p.tap('[data-control=mg-coal]');
}

async function checkReveal(p, store, example) {
  const { kind, host } = example;
  const key = keyFor[host], before = await store.snapshot();
  const command = kind === 'cup' ? ['mg-cup-take', '0'] : kind === 'forge' ? ['mg-coal'] : ['mg-survey', 2, 5];
  const { scene } = projection(host, before);
  const expected = playMinigame(scene, command).scene;
  await reveal(p, kind);
  await p.until((key, value) => localStorage.getItem(key) !== value, key, before[key]);
  await ready(p);
  const { scene: actual } = projection(host, await store.snapshot());
  eq(actual, expected);
  const fact = kind === 'cup' ? actual.view.last.faces.map(f => f.id).join('/') :
    kind === 'forge' ? actual.view.last.raw : actual.view.cells[5].vein;
  eq(fact, witness(example));
}


async function interleave(h, origin, options) {
  const sample = fixture('tavern', 'cup', 0);
  const { p, store } = await openPage(h, origin, sample, { ...options, cinema: true });
  try {
    const since = store.writes.length;
    await p.evaluate(async () => {
      const { mountGameAudio } = await import('./src/ui/audio-bus.js');
      const owners = window.parityOwners = Array.from({ length: 3 }, () =>
        mountGameAudio({ storage: localStorage, events: window }));
      addEventListener('pointerdown', event => owners.forEach(o => o.unlock(event)), { once: true, capture: true });
    });
    await p.tap(button('lock'));
    await p.until(() => !!document.querySelector('[data-cinema-masked]') && parityActive()[1] > 0);
    await p.tap(button('skip'));
    await ready(p);
    await p.until(() => parityActive()[1] === 0);
    eq(store.count(TAVERN_KEY, since), 1);
    const afterLock = await store.snapshot();
    await p.tap(slot(1));
    await p.tap(button('cancel'));
    eq(await store.snapshot(), afterLock);
    for (const mode of ['cancel', 'reduced', 'mute']) {
      const counts = await p.evaluate(mode => {
        const [forge, dig, combat] = parityOwners;
        const controller = new AbortController();
        const options = { delayMs: 500, signal: controller.signal, reduced: mode === 'reduced' };
        forge.play('forge.drop', options);
        dig.play('dig.join', options);
        combat.play('combat.play', options);
        forge.play('flip', options);
        const before = parityActive();
        if (mode === 'mute') combat.setEnabled(false);
        else controller.abort();
        return [before, parityActive()];
      }, mode);
      eq(counts, [[1, mode === 'reduced' ? 1 : 8], [1, 0]]);
    }
    await p.until(() => document.querySelector('[data-control=pantheon-sound]')?.ariaPressed === 'false');
    await p.evaluate(() => {
      for (const owner of parityOwners) { owner.dispose(); owner.dispose(); }
    });
    eq(await store.snapshot(), afterLock);
    eq(await p.evaluate(() => parityActive()), [1, 0]);
    eq(p.errors, []);
  } finally { await p.close(); }
}
