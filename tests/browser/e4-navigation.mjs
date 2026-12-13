import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as api from '../../src/engine/arc-run.js';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { towerEnvelopeFor } from '../../src/ui/tower-storage.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';
import { key, project } from '../fixtures/arc-journeys.mjs';
import { HAMLET_BUILDINGS } from '../../src/worlds/hamlet-rules.js';
import { quoteUpgradeTrack } from '../../src/engine/hamlet-base.js';
import { campBuildingName } from '../../src/ui/portal-copy.js';
import { createCustomRun, dispatchCustom } from '../../src/engine/custom-run.js';
import { CUSTOM_SAVE_KEY, customCodec } from '../../src/ui/custom-storage.js';
import { campReturnHref } from '../../src/ui/portal-routes.js';
import { control, press, text } from './worlds.mjs';
import { watch } from '../fixtures/portal-origin.mjs';

// Dynamic imports and inactive styles are requested before pushState. Track
// preparation per loader so a back traversal cannot inherit another tab's host.
export function watchHosts(p, audit = []) {
  const modes = new Map(), loaders = new Map();
  p.on('Page.frameNavigated', ({ frame }) => loaders.set(frame.id, frame.loaderId));
  p.on('Page.navigatedWithinDocument', ({ frameId, url }) => {
    // Back/forward may reuse an imported module. The history event precedes
    // requests for the reactivated host's styles in this case.
    const path = new URL(url).pathname.replace(/^\/sgstory\//, '/');
    if (loaders.has(frameId)) modes.set(loaders.get(frameId), path);
  });
  p.on('Network.requestWillBeSent', ({ loaderId, type, request }) => {
    const path = new URL(request.url).pathname.replace(/^\/sgstory\//, '/');
    const next = /^\/src\/ui\/(custom|tavern|worlds)-app\.js$/.exec(path);
    if (type === 'Document') modes.set(loaderId, path);
    if (next) modes.set(loaderId, '/' + next[1] + '.html');
    if (path.startsWith('/src/ui/styles/arc-')) modes.set(loaderId, '/worlds.html');
    if (path === '/src/ui/styles/sandbox-entry.css') modes.set(loaderId, '/custom.html');
    if (path === '/src/ui/styles/tavern.css') modes.set(loaderId, '/tavern.html');
  });
  watch(p, { audit, route: event => modes.get(event.loaderId) });
}

export async function observeHosts(p) {
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${() => {
    const ops = [], seals = [], roots = new WeakMap();
    const native = Storage.prototype, get = native.getItem, set = native.setItem;
    const witness = 'test.tavern-isolation';
    const violations = () => JSON.parse(get.call(sessionStorage, witness) ?? '[]');
    let serial = 0, previous;
    let reads = 0, writes = 0;
    const seal = phase => seals.push({ phase, reads, writes, time: performance.now(), scope: previous });
    function owner() {
      const root = document.getElementById('game');
      const host = root?.matches('.tavern') ? 'tavern' : root?.matches('.custom') ? 'custom' :
        root?.matches('.worlds,.entry') ? 'worlds' : /\/(tavern|custom)\.html$/.exec(location.pathname)?.[1] ?? 'worlds';
      if (root && !roots.has(root)) roots.set(root, ++serial);
      const scope = host + '/' + (roots.get(root) ?? 0);
      if (previous !== scope) {
        seal('leave');
        previous = scope;
        seal('enter');
      }
      return { host, scope, routeKey: history.state?.routeKey,
        phase: root?.inert ? 'handoff' : history.state?.routeKey ? 'active' : 'boot' };
    }
    const record = (store, method, key, write, enumerate) => {
      const context = owner();
      const row = { ...context, store, method, key, write, enumerate };
      ops.push(row);
      if (write) writes++;
      else reads++;
      const slot = /^sgstory\.(worlds|custom|run|kiln|tavern)\.v1(?:\.|$)/.exec(key)?.[1];
      if (enumerate || method === 'clear' || (slot && (slot === 'tavern') !== (context.host === 'tavern')))
        set.call(sessionStorage, witness, JSON.stringify([...violations(), row]));
    };
    window.hostAudit = { ops, seals, seal, violations, audio: 0,
      bytes: () => Object.fromEntries(Object.keys(localStorage).sort().map(k => [k, get.call(localStorage, k)])),
      seed: entries => {
        for (const [k, v] of Object.entries(entries)) {
          if (v === null) remove.call(localStorage, k);
          else set.call(localStorage, k, v);
        }
      } };
    const remove = native.removeItem;
    window.persistedPages = 0;
    addEventListener('pageshow', e => { if (e.persisted) window.persistedPages++; });
    addEventListener('pagehide', () => seal('hide'));
    new MutationObserver(owner).observe(document, { childList: true, subtree: true });
    for (const [proto, store, reads, writes] of [
      [IDBFactory.prototype, 'database', ['open', 'databases'], ['deleteDatabase']],
      [native, 'storage', ['getItem', 'key'], ['setItem', 'removeItem', 'clear']],
      [IDBObjectStore.prototype, 'idb', ['get', 'getKey', 'getAll', 'getAllKeys', 'openCursor', 'openKeyCursor', 'count'],
        ['add', 'put', 'delete', 'clear']],
      [IDBIndex.prototype, 'index', ['get', 'getKey', 'getAll', 'getAllKeys', 'openCursor', 'openKeyCursor', 'count'], []],
    ]) {
      for (const method of [...reads, ...writes]) {
        const original = proto[method];
        proto[method] = function (...args) {
          const key = args[method === 'add' || method === 'put' ? 1 : 0];
          record(store, method, key, writes.includes(method), reads.includes(method) && !['getItem', 'get', 'getKey', 'open', 'databases'].includes(method));
          return original.apply(this, args);
        };
      }
    }
    const play = AudioScheduledSourceNode.prototype.start;
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.hostAudit.audio++;
      return play.apply(this, args);
    };
  }})();` });
}

// Three pixels from each straight edge. Move diagonal samples inside
// the actual rounded corner, including a pixel for Chrome's hit rounding.
export async function locked(p, selector, group, cancel = true) {
  const measured = await p.evaluate(sel => {
    const e = document.querySelector(sel), r = e.getBoundingClientRect(), s = getComputedStyle(e);
    const inset = Math.max(3, Math.ceil(parseFloat(s.borderRadius) * (1 - Math.SQRT1_2)) + 1);
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const points = [[x, y], [r.left + 3, y], [r.right - 3, y], [x, r.top + 3], [x, r.bottom - 3],
      ...[r.left + inset, r.right - inset].flatMap(a => [[a, r.top + inset], [a, r.bottom - inset]])];
    return { id: e.dataset.control, x, y, points: points.map(([x, y]) => ({ x, y, hit: e.contains(document.elementFromPoint(x, y)) })) };
  }, selector);
  assert.ok(measured.points.every(pt => pt.hit), JSON.stringify(measured));
  const { x, y } = measured;
  const desktop = p.sample.width >= 600;
  const mouse = (type, buttons, dx = x) => p.command('Input.dispatchMouseEvent',
    { type, x: dx, y, button: 'left', buttons, clickCount: 1 });
  const touch = (type, touchPoints = []) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
  const sample = count => p.evaluate(async (sel, count) => {
    const frames = [];
    for (let i = 0; i <= count; i++) {
      if (i) await new Promise(requestAnimationFrame);
      frames.push([...document.querySelectorAll(sel)].map(e => {
        const { x, y, width, height } = e.getBoundingClientRect();
        return [x, y, width, height];
      }));
    }
    return frames;
  }, group, count);
  if (desktop) await mouse('mouseMoved', 0);
  const [before] = await sample(0);
  await (desktop ? mouse('mousePressed', 1) : touch('touchStart', [{ x, y }]));
  try {
    const frames = [...await sample(2), ...await sample(0)];
    for (const frame of frames) assert.deepEqual(frame, before, selector);
    return { ...measured, drift: 0, frames };
  } finally {
    if (desktop) {
      if (cancel) await mouse('mouseMoved', 1, -1);
      await mouse('mouseReleased', 0, cancel ? -1 : x);
    } else await touch(cancel ? 'touchCancel' : 'touchEnd');
  }
}

const hero = '.camp-hero-action';
const suggestion = control('camp-suggestion-upgrade');
const controls = '[data-portal-camp] :is(button, a, summary)';
const camp = '[data-portal-camp]';
const cache = new Map();

function checkpoint(kind) {
  if (cache.has(kind)) return cache.get(kind);
  const job = kind === 'active' ? 'rogue' : 'warrior';
  const { init, commands } = campaignCase(kind === 'pending' ? 'rescue' : 'quick', { job });
  const journal = makeArcJournal(api), parts = [];
  let live = journal.begin(init);
  if (kind === 'idle') {
    const { legId, reason } = api.arcPublic(live.state).recall;
    const quote = api.quoteArc(live.state, { type: 'RETURN', legId, reason, confirmed: true });
    assert.ok(quote.allowed);
    commands.push(quote.command);
  }
  for (const command of commands) {
    live = journal.append(live.verified, command);
    for (const page of live.pages) parts.push([page.key, page.bytes]);
  }
  const bytes = { root: towerEnvelopeFor(live.snapshot), parts };
  const { state, view } = project(api, bytes);
  const data = { init, view, actor: state.actor, slots: { [key]: bytes.root, ...Object.fromEntries(parts) } };
  cache.set(kind, data);
  return data;
}

const waitFor = (p, selector) => p.until(s => document.querySelectorAll('#game').length === 1 &&
  !document.querySelector('#game').inert && !!document.querySelector(s)?.checkVisibility({ visibilityProperty: true }) &&
  !document.querySelector('[data-checking],[data-pending],#game[data-save-pending]'), selector);
const click = (p, id) => press(p, control(id));
const bytes = p => p.evaluate(() => hostAudit.bytes());
const frames = p => p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));

async function open(p, path, selector, seed) {
  const url = new URL(p.prefix + path, p.url).href;
  let script;
  if (seed) {
    await p.command('Storage.clearDataForOrigin', { origin: new URL(p.url).origin, storageTypes: 'local_storage' });
    script = await p.command('Page.addScriptToEvaluateOnNewDocument', {
      source: 'hostAudit.seed(' + JSON.stringify({ ...seed, 'sgstory.locale.v1': p.sample.locale }) + ')',
    });
  }
  try {
    const result = await p.command('Page.navigate', { url });
    assert.ok(result.loaderId && !result.errorText, url);
    await waitFor(p, selector);
    await frames(p);
    assert.equal(await p.evaluate(() => history.state.pin), p.pin);
  } finally {
    if (script) await p.command('Page.removeScriptToEvaluateOnNewDocument', script);
  }
}

async function disclose(p, kind) {
  for (const key of ['buildings', 'archive', 'legacy']) await press(p, `[data-camp-disclosure="${key}"] summary`);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.camp-disclosure[open] :is(a,button)')]
    .filter(e => e.checkVisibility()).map(e => e.dataset.control).filter(id => id !== 'memory-open')), [
    ...HAMLET_BUILDINGS.map(b => 'hamlet-building-' + b.id),
    ...(['empty', 'idle'].includes(kind) ? ['hamlet-vault'] : []),
    'camp-chronicle', 'camp-echo', 'camp-returns', 'camp-legacy-classic', 'camp-legacy-kiln',
  ]);
  assert.deepEqual(await p.evaluate(() => {
    const ids = [...document.querySelectorAll('[data-portal-camp] [data-control]')].map(e => e.dataset.control);
    return ids.filter((id, i) => ids.indexOf(id) !== i);
  }), []);
  await dimensions(p);
}

async function dimensions(p) {
  assert.deepEqual(await p.evaluate(sel => [...document.querySelectorAll(sel)].filter(e => e.checkVisibility())
    .filter(e => {
      const r = e.getBoundingClientRect();
      return r.width < 44 || r.height < 44 || e.scrollWidth > e.clientWidth;
    }).map(e => e.dataset.control || e.textContent), controls), []);
}

async function inspectCamp(p, kind, data) {
  const zh = p.sample.locale === 'zh-CN';
  const { view, actor } = data;
  const [id, en, cn] = {
    empty: ['start-story', 'Start Story', '开始故事'],
    recovery: ['camp-recovery', 'Recover Story', '恢复故事'],
    pending: ['resume-story', 'Decide whether to sign', '决定签约'],
    paused: ['resume-story', 'Continue F21 · Warrior · Row 1', '继续 F21 · 战士 · 第 1 行'],
    active: ['resume-story', 'Continue F21 · Rogue · Row 1', '继续 F21 · 盗贼 · 第 1 行'],
    idle: ['camp-portal', 'Choose a route', '选择下一程'],
  }[kind];
  const label = zh ? cn : en;
  await waitFor(p, hero);
  await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].filter(e => e.checkVisibility()).map(e => e.decode()));
  });
  assert.deepEqual(await p.evaluate(() => {
    const action = document.querySelector('.camp-hero-action');
    return [location.hash, action.closest('section').dataset.campPriorityKind, action.dataset.control,
      action.innerText, document.querySelector('h1').innerText, document.querySelectorAll('.camp-hero-action').length,
      [...document.querySelectorAll('.camp-secondary > *')].map(e => e.dataset.control),
      [...document.querySelectorAll('.camp-disclosure')].map(e => e.open)];
  }), ['#camp', kind, id, label, label, 1, ['camp-outfitter', 'camp-tavern', 'camp-sandbox'], [false, false, false]]);
  const expectedText = ['F20', label, zh ? '营地酒馆' : 'Camp Tavern', zh ? '远征沙盘' : 'Sandbox'];
  assert.equal(await text(p, '.camp-tavern strong'), expectedText[2]);
  assert.equal(await text(p, '.camp-sandbox strong'), expectedText[3]);
  if (kind === 'empty' || kind === 'recovery')
    assert.equal(await text(p, control('resume-story')), undefined);
  if (kind === 'recovery') assert.equal(await text(p, control('start-story')), undefined);
  if (kind === 'pending') assert.equal(view.pending.kind, 'contract');
  if (kind === 'paused' || kind === 'active') {
    assert.deepEqual([view.depth, view.row, view.scene], ['tower:21', 1, 'fight']);
    const detail = kind === 'paused' ? zh ? '已暂停 · 战斗' : 'Paused · Fight' : zh ? '战斗' : 'Fight';
    assert.equal(await text(p, '.camp-hero-detail'), detail);
    expectedText.push(detail);
  }
  if (kind === 'idle') {
    const last = actor.lastReturn;
    assert.equal(last.reason, 'emergency-recall');
    assert.equal(await text(p, '[data-testid=last-return]'), await text(p, '.camp-status'));
    const line = await text(p, '.camp-hero-return');
    for (const part of zh ? ['紧急撤回', '本金 ' + last.principalReturned + 'G', '净带回 ' + last.earnedReturned + 'G',
      '留物 ' + last.keptIds.length + ' 件', '救助后生命 ' + last.hpAfterAid] :
      ['Emergency recall', 'Principal ' + last.principalReturned + 'G', 'Net earned ' + last.earnedReturned + 'G',
        'Kept ' + last.keptIds.length + ' items', 'HP after aid ' + last.hpAfterAid]) assert.ok(line.includes(part), part);
    const quote = quoteUpgradeTrack(actor.base, 'cauldron');
    assert.ok(quote.allowed && view.choices.some(c => c.key === 'upgrade-track/cauldron/-' && c.enabled));
    assert.deepEqual(await p.evaluate(s => {
      const { buildingId, trackId } = document.querySelector(s).dataset;
      return [buildingId, trackId];
    }, suggestion), [quote.buildingId, quote.trackId]);
    const offer = await text(p, suggestion);
    assert.ok(offer.includes(quote.cost + 'G') && offer.includes('→') &&
      offer.includes(zh ? '余款 ' + quote.remainingTreasury + 'G' : quote.remainingTreasury + 'G left'), offer);
    expectedText.push(line, offer);
  }
  await dimensions(p);
  const measure = await p.evaluate(sel => {
    const rects = [], clip = [], scroll = [];
    for (const e of document.querySelectorAll('*')) if (e.scrollTop || e.scrollLeft) scroll.push([e.tagName, e.scrollTop, e.scrollLeft]);
    for (const e of document.querySelectorAll(sel)) {
      const r = e.getBoundingClientRect(), id = e.dataset.control;
      rects.push({ id, ...r.toJSON() });
      let left = 0, top = 0, right = innerWidth, bottom = innerHeight;
      for (let n = e.parentElement; n; n = n.parentElement) {
        const s = getComputedStyle(n), b = n.getBoundingClientRect();
        if (s.overflowX !== 'visible') { left = Math.max(left, b.left); right = Math.min(right, b.right); }
        if (s.overflowY !== 'visible') { top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom); }
      }
      clip.push({ id, left, right, top, bottom });
    }
    for (const e of document.querySelectorAll('html,body,#game,.camp-stage')) {
      scroll.push([e.id || e.className || e.tagName, e.scrollLeft, e.scrollTop]);
    }
    return { rects, clip, scroll };
  }, kind === 'idle' ? hero + ',' + suggestion : hero);
  assert.ok(measure.scroll.every(([, x, y]) => x === 0 && y === 0));
  assert.equal(await p.evaluate(() => document.querySelectorAll('.camp-secondary > :is(a,button)').length), 3);
  for (const [i, r] of measure.rects.entries()) {
    const c = measure.clip[i];
    assert.ok(r.left >= c.left && r.top >= c.top && r.right <= c.right && r.bottom <= c.bottom);
  }
  const hits = [await locked(p, hero, controls)];
  if (kind === 'idle') hits.push(await locked(p, suggestion, controls));
  return { ...measure, hits, expectedText, height: measure.rects[0].height };
}

async function priority(h, p, opts, kind) {
  const data = kind === 'empty' ? { slots: {} } : kind === 'recovery' ? { slots: { [key]: '{broken' } } : checkpoint(kind);
  const networkStart = p.network.length;
  const paused = kind === 'paused';
  await open(p, paused ? '' : '#camp', paused ? '.bands[data-phase=combat]' : hero, data.slots);
  if (kind === 'active') {
    await p.command('Page.reload');
    await waitFor(p, hero);
    await frames(p);
  }
  const before = await bytes(p);
  assert.deepEqual(before, { ...data.slots, 'sgstory.locale.v1': p.sample.locale });
  const hand = () => p.evaluate(() => [...document.querySelectorAll('.hand [data-card-id]')].map(e => e.dataset.cardId));
  const steps = ['Open ' + opts.prefix + (paused ? '' : '#camp')];
  if (paused) {
    assert.deepEqual(await hand(), data.actor.activeLeg.scene.combat.hand.map(c => c.id));
    for (const id of ['settings', 'suspend-story', 'arc-camp']) {
      await waitFor(p, control(id));
      await click(p, id);
      steps.push(id);
    }
  }
  const measured = await inspectCamp(p, kind, data);
  const after = await bytes(p);
  assert.deepEqual(after, before);
  const info = await p.evaluate(() => ({
    buildId: globalThis.__SG_RELEASE__.buildId, frameMs: performance.now(),
    font: [getComputedStyle(document.querySelector('h1')).font, getComputedStyle(document.querySelector('.camp-hero-action')).font],
    focus: document.activeElement.outerHTML.split('>')[0], audio: hostAudit.audio,
    reads: hostAudit.ops.filter(o => !o.write), writes: hostAudit.ops.filter(o => o.write),
    violations: hostAudit.violations(),
  }));
  assert.deepEqual(info.violations, []);
  assert.deepEqual(info.writes, []);
  assert.ok(info.reads.every(r => r.key !== CUSTOM_SAVE_KEY));
  const revision = data.view?.revision ?? null;
  if (opts.audit && opts.frame) {
    const state = { campaignId: data.view?.campaignId ?? null, revision, slots: Object.keys(before),
      hand: data.actor?.activeLeg?.scene.combat?.hand.map(c => c.id), lastReturn: data.actor?.lastReturn };
    await h.capture(p, opts.frame, { ...info, prefix: opts.prefix, revision, before: state,
      after: { ...state, unchanged: true, drift: measured.hits.map(h => h.drift) },
      seed: data.init?.seed ?? null, seedType: data.init ? 'number' : 'none',
      fixture: kind === 'idle' ? 'Warrior quick → quoted emergency recall' : paused ? 'Warrior quick' : 'empty',
      steps: kind === 'idle' ? ['Replay quick start and confirmed RETURN', ...steps] : steps,
      pace: 'standard', network: p.network.slice(networkStart), text: measured.expectedText,
      clip: measured.clip, rects: measured.rects, hits: measured.hits, scroll: measured.scroll });
  } else {
    await disclose(p, kind);
    if (kind === 'idle') {
      await click(p, 'camp-suggestion-upgrade');
      const upgrade = 'hamlet-upgrade-cauldron';
      await p.until(id => document.activeElement.dataset.control === id, upgrade);
      const building = HAMLET_BUILDINGS.find(b => b.id === 'hearth-infirmary');
      assert.ok((await text(p, 'dialog[open]')).includes(campBuildingName(building, p.sample.locale)));
      assert.deepEqual(await bytes(p), before);
      await click(p, upgrade);
      await waitFor(p, control('confirm-verb'));
      await p.key('Escape');
      await p.until(() => !document.querySelector('dialog[open]'));
      await frames(p);
      assert.deepEqual(await bytes(p), before);
      await press(p, hero);
      await waitFor(p, '[data-portal-section=chronicle]');
    } else if (kind === 'empty') {
      await press(p, hero);
      await waitFor(p, '[data-arc=start]');
      assert.equal(await p.evaluate(() => location.hash), '#start');
    } else if (kind === 'recovery') {
      await press(p, hero);
      await waitFor(p, 'dialog[open][data-sheet=new-campaign]');
      await p.key('Escape');
    } else {
      const audio = info.audio;
      await press(p, hero);
      await p.until(() => !location.hash && !document.querySelector('[data-portal-camp], #game[inert]'));
      if (kind === 'pending') {
        await waitFor(p, '[data-arc-choice-key]');
        assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-arc-choice-key]:enabled')]
          .map(e => e.dataset.arcChoiceKey)), data.view.choices.filter(c => c.enabled).map(c => c.key));
      } else {
        await waitFor(p, '.bands[data-phase=combat]');
        assert.deepEqual(await hand(), data.actor.activeLeg.scene.combat.hand.map(c => c.id));
      }
      assert.equal(await p.evaluate(() => hostAudit.audio), audio);
      const resumed = await bytes(p);
      const { view } = project(api, { root: resumed[key], parts: Object.entries(resumed) });
      assert.deepEqual(view, data.view);
    }
    assert.deepEqual(await bytes(p), before);
    assert.deepEqual(await p.evaluate(() => hostAudit.ops.filter(o => o.write)), []);
  }
  await h.log({ sample: p.sample, prefix: p.prefix, kind, revision, ...measured });
  return { kind, height: measured.height, revision };
}

export async function run(h, opts) {
  const origin = await h.releaseOrigin({ root: opts.root });
  let p;
  const results = [];
  try {
    p = await h.openChromium(h.binary, { url: origin.url });
    Object.assign(p, { prefix: opts.prefix, pin: h.buildId, network: [] });
    const version = JSON.parse(await readFile(join(opts.root, 'version.json'), 'utf8'));
    const manifest = JSON.parse(await readFile(join(opts.root, version.manifestUrl), 'utf8'));
    assert.equal(manifest.buildId, h.buildId);
    const allowed = new Set(['', 'index.html', 'worlds.html', 'custom.html', 'tavern.html', 'manifest.webmanifest',
      'r/' + h.buildId + '/version.json', version.manifestUrl, ...Object.values(manifest.assets).map(a => a.url)]);
    p.on('Network.requestWillBeSent', ({ request, type, timestamp }) => {
      const url = new URL(request.url);
      assert.equal(url.origin, new URL(origin.url).origin);
      assert.ok(request.method === 'GET' && !url.search && url.pathname.startsWith(opts.prefix) &&
        allowed.has(url.pathname.slice(opts.prefix.length)), request.url);
      p.network.push({ path: url.pathname, type, timestamp });
    });
    await observeHosts(p);
    const samples = opts.audit ? [opts.frame] : opts.fast ? [h.V6[opts.prefix === '/' ? 0 : 5]] : h.V6;
    for (const sample of samples) {
      await h.configure(p, sample);
      if (!opts.fast && !opts.audit && sample === samples[0]) await interrupted(p);
      const kinds = opts.audit ? [{ '01-camp-empty': 'empty', '02-camp-resume': 'paused', '03-camp-return': 'idle' }[opts.frame.id]] :
        ['empty', 'paused', 'active', 'pending', 'idle', 'recovery'];
      for (const kind of kinds) {
        const row = await priority(h, p, opts, kind);
        results.push({ sample, ...row });
      }
      if (!opts.audit) await transitions(h, p, opts);
      assert.deepEqual(p.errors, []);
    }
    if (!opts.audit) assert.deepEqual(results.filter(row => row.height < 56), [], 'Hero CTA below 56px');
    return results;
  } finally {
    await p?.close();
    await origin.close();
  }
}

// The compositor can coalesce paints. Preserve both streams and their gaps,
// including the first interval (unknown), without synthesizing missing frames.
async function recording(p, file) {
  const trace = [], cast = [], acks = [];
  const off = [
    p.on('Page.screencastFrame', frame => {
      acks.push(p.command('Page.screencastFrameAck', { sessionId: frame.sessionId }));
      cast.push(frame);
    }),
    p.on('Tracing.dataCollected', event => trace.push(...event.value)),
  ];
  await p.command('Tracing.start', { categories: 'devtools.timeline,blink.user_timing,loading,cc,disabled-by-default-devtools.screenshot,disabled-by-default-devtools.timeline.frame' });
  await p.command('Page.startScreencast', { format: 'jpeg', quality: 90, everyNthFrame: 1 });
  await frames(p);
  return async () => {
    await p.command('Page.stopScreencast');
    const complete = new Promise(resolve => off.push(p.on('Tracing.tracingComplete', resolve)));
    await p.command('Tracing.end');
    await complete;
    await Promise.all(acks);
    for (const stop of off) stop();
    const events = trace.filter(e => /Frame|Screenshot|Navigation|History|e4-/i.test(e.name));
    const screenshots = events.filter(e => e.name === 'Screenshot' && e.args.snapshot);
    await writeFile(file, JSON.stringify({ cast, traceEvents: events }));
    assert.ok(cast.length && screenshots.length, 'missing frame stream ' + file);
    async function classify(images, times) {
      const rows = [];
      for (let i = 0; i < images.length; i += 8) {
        const results = await p.evaluate(async (images, viewport, backing) => Promise.all(images.map(async data => {
          const binary = Uint8Array.from(atob(data), c => c.charCodeAt(0));
          const img = await createImageBitmap(new Blob([binary], { type: 'image/jpeg' }));
          const { width, height } = img;
          const scale = width / backing, cx = viewport.width * scale / 2, cy = viewport.height * scale / 2;
          const canvas = new OffscreenCanvas(width, height);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          img.close();
          const rgba = ctx.getImageData(0, 0, width, height).data;
          // Bright thin strokes on dark surroundings, in the central game
          // column or the centered transition title. Gradients alone fail.
          const maskPixel = (Math.round(cy) * width + Math.round(cx - 120 * scale)) * 4;
          const darkMask = [20, 21, 28].every((value, i) => Math.abs(rgba[maskPixel + i] - value) < 12);
          let strokes = 0, title = 0;
          for (let y = 0; y < height; y++) {
            for (let x = Math.max(4, Math.floor(cx - 200 * scale)); x < Math.min(width - 4, cx + 200 * scale); x++) {
              const j = (y * width + x) * 4;
              if (rgba[j] > (scale < .6 ? 105 : 170) && rgba[j + 1] > (scale < .6 ? 95 : 145) && rgba[j] - Math.max(rgba[j - 16], rgba[j + 16]) > 65) {
                strokes++;
              }
              // Downscaled trace titles can be only five pixels tall. Compare
              // their ink to the dark mask instead of sampling adjacent glyphs.
              if (darkMask && Math.abs(y - cy) <= 15 * scale && Math.abs(x - cx) < 100 * scale &&
                  rgba[j] > 100 && rgba[j + 1] > 100 && rgba[j + 2] > 100) title++;
            }
          }
          const labeledMask = darkMask && title >= 50 * scale ** 2 && title < 2500 * scale ** 2;
          return { strokes, title, labeledMask, blank: strokes < 100 * scale ** 2 && !labeledMask };
        })), images.slice(i, i + 8), p.sample, cast[0].metadata.deviceWidth);
        for (const result of results) {
          const n = rows.length, interval = n ? times[n] - times[n - 1] : null;
          rows.push({ ...result, time: times[n], interval, gap: interval == null ? null : interval > 34 });
        }
      }
      return rows;
    }
    return {
      cast: await classify(cast.map(f => f.data), cast.map(f => f.metadata.timestamp * 1000)),
      trace: await classify(screenshots.map(e => e.args.snapshot), screenshots.map(e => e.ts / 1000)),
      acknowledged: acks.length, dropped: events.filter(e => e.name === 'DroppedFrame').map(e => e.ts),
    };
  };
}

const routes = [
  ['.camp-tavern', '.tavern-lobby', 'tavern.html'],
  ['[data-focus-key=camp]', hero, 'worlds.html#camp'],
  ['.camp-sandbox', '.sandbox-entry', 'custom.html#sandbox'],
  ['.portal-back', hero, 'worlds.html#camp'],
];

async function switchHost(p, [source, dest, path]) {
  await p.evaluate((source, dest) => {
    hostAudit.seal('before-click');
    const start = performance.now();
    performance.mark('e4-' + source);
    const timing = window.switchTiming = { source, dest, start, masks: [] };
    const observer = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) if (node.matches?.('body > div[role=status]')) {
          timing.masks.push({ start: performance.now(), label: node.textContent });
        }
        for (const node of record.removedNodes) if (node.matches?.('div[role=status]') && record.target === document.body) {
          const mask = timing.masks.at(-1);
          if (mask) mask.duration = performance.now() - mask.start;
        }
      }
      const target = document.querySelector(dest);
      if (!target || target.closest('[inert]') || !target.checkVisibility()) return;
      const button = target.matches('button,a') ? target : target.querySelector('button:enabled,a');
      if (!button) return;
      const r = button.getBoundingClientRect();
      if (!button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) return;
      timing.operable = performance.now() - start;
      performance.mark('e4-ready-' + dest);
      hostAudit.seal('after-switch');
      observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    document.querySelector(source).click();
  }, source, dest);
  await waitFor(p, dest);
  await p.until(() => Number.isFinite(window.switchTiming?.operable));
  await frames(p);
  assert.equal(await p.evaluate(() => location.pathname + location.hash), p.prefix + path);
  assert.deepEqual(await p.evaluate(() => hostAudit.violations()), []);
  return p.evaluate(() => switchTiming);
}

async function transitions(h, p, opts) {
  await open(p, '#camp', hero, {});
  const documents = () => p.network.filter(r => r.type === 'Document').length;
  const count = documents(), baseline = await bytes(p);
  const initialScope = await p.evaluate(() => hostAudit.seals.length);
  const { locale, width } = p.sample;
  const file = join(h.out, 'navigation-' + opts.ordinal + '-' + locale + '-' + width + '.json');
  const timings = [];
  const stop = await recording(p, file);
  let stream;
  try {
    for (let i = 0; i < (opts.fast ? 1 : 3); i++) {
      for (const route of routes) {
        timings.push(await switchHost(p, route));
        await p.evaluate(() => {
          const key = document.querySelector('.tavern-lobby') ? 'sgstory.worlds.v1' : 'sgstory.tavern.v1';
          dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage }));
        });
      }
    }
  } finally {
    stream = await stop();
    await h.log({ file, timings, stream, documents: documents() - count, sample: p.sample,
      ledger: await p.evaluate(() => ({ ops: hostAudit.ops, seals: hostAudit.seals })) });
  }
  assert.deepEqual(stream.cast.concat(stream.trace).filter(f => f.blank), [], 'blank compositor frame');
  assert.equal(documents(), count);
  assert.ok(timings.every(t => t.masks.length && t.masks.every(m => m.label && Number.isFinite(m.duration))));
  const scopes = await p.evaluate(i => hostAudit.seals.slice(i).filter(row => row.phase === 'enter')
    .map(row => row.scope.split('/')[0]), initialScope);
  assert.deepEqual(scopes, Array(opts.fast ? 1 : 3).fill(['tavern', 'worlds', 'custom', 'worlds']).flat());
  assert.deepEqual(await bytes(p), baseline);
  assert.deepEqual(await p.evaluate(() => hostAudit.violations()), []);
  if (!opts.fast) {
    await historyCases(h, p);
  }
}

async function historyCases(h, p) {
  const index = async () => (await p.command('Page.getNavigationHistory')).currentIndex;
  const start = await index();
  const route = () => p.evaluate(() => history.state.routeKey);
  const home = await route();
  await locked(p, '.camp-tavern', controls);
  assert.equal(await route(), home);
  await p.evaluate(() => {
    const link = document.querySelector('.camp-tavern');
    link.click();
    link.click();
  });
  await waitFor(p, '.tavern-lobby');
  assert.equal(await index(), start + 1);
  const tavern = await route();
  assert.notEqual(tavern, home);
  await p.evaluate(() => {
    window.traversals = 0;
    addEventListener('popstate', () => { if (++window.traversals === 1) history.forward(); });
    history.back();
  });
  await p.until(id => window.traversals === 2 && location.pathname.endsWith('/tavern.html') && history.state.routeKey === id, tavern);
  await frames(p);
  await waitFor(p, '.tavern-lobby');
  assert.equal(await index(), start + 1);
  await p.evaluate(() => history.back());
  await waitFor(p, hero);
  assert.equal(await route(), home);
  const peer = await p.newPage();
  try {
    await peer.command('Page.navigate', { url: new URL(p.prefix + 'tavern.html', p.url).href });
    await waitFor(peer, '.tavern-lobby');
    await h.withHidden(p, peer, async () => {
      await peer.evaluate(() => {
        localStorage.setItem('sgstory.tavern.v1', 'external write');
        localStorage.removeItem('sgstory.tavern.v1');
      });
    });
    assert.deepEqual(await p.evaluate(() => hostAudit.violations()), []);
  } finally { await peer.closePage(); }
  await waitFor(p, hero);
  assert.equal(await route(), home);

  for (const [path, selector] of [
    ['#portal/chronicle', '[data-portal-section=chronicle]'],
    ['index.html#portal/echo', '[data-portal-section=echo]'],
    ['custom.html#sandbox', '.sandbox-entry'],
    ['tavern.html', '.tavern-lobby'],
  ]) {
    await open(p, path, selector);
    assert.equal(await p.evaluate(() => location.hash), new URL(path, p.url).hash);
    assert.deepEqual(await p.evaluate(() => hostAudit.violations()), []);
  }
  const prior = await route();
  await open(p, 'worlds.html#camp', hero);
  await p.evaluate(() => history.back());
  await waitFor(p, '.tavern-lobby');
  assert.deepEqual(await p.evaluate(() => [persistedPages, history.state.routeKey]), [1, prior]);
  await p.evaluate(() => history.forward());
  await waitFor(p, hero);

  const fight = dispatchCustom(createCustomRun({ seed: 10, runId: 'e4-return', packIds: ['f21-3'] }), ['node', 1, 0]);
  const result = dispatchCustom(fight, ['abandon']);
  const path = campReturnHref(result.runId, result.revision).slice(2);
  await open(p, 'custom.html', '.bands[data-phase=combat]', { [CUSTOM_SAVE_KEY]: customCodec.encode(fight) });
  const previous = await index();
  for (const id of ['settings', 'abandon', 'confirm-custom']) await click(p, id);
  await waitFor(p, '.camp-hero-return');
  assert.equal(await index(), previous);
  assert.equal(await p.evaluate(() => location.pathname + location.hash), p.prefix + path);
  assert.deepEqual(customCodec.decode((await bytes(p))[CUSTOM_SAVE_KEY]).run.state, result);
  assert.equal((await bytes(p))[key], undefined);
  const line = await text(p, '.camp-hero-return');
  assert.match(line, /Sandbox result · Story unchanged|沙盘结果 · 故事未改变/);
  await open(p, 'tavern.html', '.tavern-lobby');
  await open(p, path, '.camp-hero-return');
  assert.equal(await text(p, '.camp-hero-return'), line);
  for (const mismatch of [path.replace('e4-return', 'another'), path + '0']) {
    await open(p, 'tavern.html', '.tavern-lobby');
    await open(p, mismatch, '.camp-hero-return');
    assert.match(await text(p, '.camp-hero-return'), /This Custom record has been replaced|该自定义记录已更换/);
  }
}

// Hold a real destination stylesheet past the busy-state threshold. Fail
// only that response, then exercise the app's retry against the same origin.
async function interrupted(p) {
  await p.command('Network.clearBrowserCache');
  await open(p, '#camp', hero, {});
  const before = await bytes(p);
  await p.command('Network.setCacheDisabled', { cacheDisabled: true });
  let held;
  const off = p.on('Fetch.requestPaused', event => {
    if (!held) held = event;
    else void p.command('Fetch.continueRequest', { requestId: event.requestId });
  });
  await p.command('Fetch.enable', { patterns: [{ resourceType: 'Stylesheet' }] });
  try {
    await press(p, '.camp-tavern');
    await p.until(() => [...document.querySelectorAll('body > div[role=status]')].some(e => e.textContent.endsWith('…')));
    assert.ok(held);
    await waitFor(p, hero);
    assert.ok(await p.evaluate(() => !hostAudit.ops.some(o => o.host === 'tavern')));
    await p.command('Fetch.failRequest', { requestId: held.requestId, errorReason: 'InternetDisconnected' });
    await p.until(() => !!document.querySelector('body > [role=alert] button'));
    await waitFor(p, hero);
    assert.deepEqual(await bytes(p), before);
  } finally {
    await p.command('Fetch.disable');
    off();
    await p.command('Network.setCacheDisabled', { cacheDisabled: false });
  }
  const expected = p.errors.filter(e => (e.url ?? e.entry?.url) === held.request.url &&
    (e.errorText ?? e.entry?.text).includes('ERR_INTERNET_DISCONNECTED'));
  assert.ok(expected.length);
  for (const error of expected) p.errors.splice(p.errors.indexOf(error), 1);
  await press(p, 'body > [role=alert] button');
  await waitFor(p, '.tavern-lobby');
  assert.deepEqual(await bytes(p), before);
}
