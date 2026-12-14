import assert from 'node:assert/strict';
import { readFile, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixture } from '../fixtures/arc-build-flow.mjs';
import { key, keyV2, rootOf, end } from '../fixtures/arc-journeys.mjs';

const viewport = { width: 360, height: 640 };
const now = () => performance.timeOrigin + performance.now();
const batches = new WeakMap();

// This runs before the launcher. Observe the delegated listener, not just markup.
function measure(locale, job) {
  localStorage.setItem('sgstory.locale.v1', locale);
  const time = () => performance.timeOrigin + performance.now();
  const m = window.cold = {};
  const listen = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, ...args) {
    const value = listen.call(this, type, ...args);
    if (type === 'click' && this.matches?.('main[data-panel-key=entry]')) {
      m.bound = time();
      EventTarget.prototype.addEventListener = listen;
    }
    return value;
  };
  const selector = '[data-arc-action=job-' + job + ']';
  const hit = el => {
    if (!el?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.disabled) return;
    const { x, y, width, height } = el.getBoundingClientRect();
    const point = { x: x + width / 2, y: y + height / 2 };
    if (el.contains(document.elementFromPoint(point.x, point.y))) return point;
  };
  requestAnimationFrame(function scan() {
    const button = document.querySelector(selector);
    const point = hit(button);
    if (!m.bound || !point || scrollX || scrollY) return requestAnimationFrame(scan);
    for (let el = button; el; el = el.parentElement)
      if (el.scrollTop || el.scrollLeft) return requestAnimationFrame(scan);
    m.t1 = time();
    window.readyJob(JSON.stringify(point));
  });
  addEventListener('pointerdown', e => {
    if (e.isTrusted && e.target.closest('.hand [data-card-id]')) m.cardTouch = time();
    if (e.isTrusted && e.pointerType === 'touch' && e.target.closest(selector)) m.touch = time();
  }, true);
  addEventListener('click', e => {
    if (!e.isTrusted || !e.target.closest(selector)) return;
    m.click = time();
    m.frames = [];
    requestAnimationFrame(function feedback() {
      const status = document.querySelector('.entry > [role=status]');
      const busy = document.querySelector('main[aria-busy=true]') && hit(status) && status.innerText;
      const fight = hit(document.querySelector('.hand [data-card-id]:enabled'));
      m.frames.push({ time: time(), busy, fight });
      if (busy || fight) m.feedback = time();
      else if (m.frames.length < 2) requestAnimationFrame(feedback);
    });
  }, true);
}

function ledger(events, m, art) {
  const first = events.find(e => e.event === 'requestWillBeSent' && e.type === 'Document');
  const elapsed = e => (e.timestamp - first.timestamp) * 1000;
  const requests = events.filter(e => e.event === 'requestWillBeSent');
  const script = e => e.type === 'Script' || /\.m?js($|\?)/.test(e.request.url);
  const ends = new Map(events.filter(e => e.event === 'loadingFinished').map(e => [e.requestId, elapsed(e)]));
  const early = events.filter(e => elapsed(e) <= m.t1);
  const starts = early.filter(e => e.event === 'requestWillBeSent');
  const finished = early.filter(e => e.event === 'loadingFinished');
  const pending = new Set(starts.map(e => e.requestId));
  for (const e of finished) pending.delete(e.requestId);
  return {
    requests: starts.length, js: starts.filter(script).length,
    transfer: finished.reduce((n, e) => n + e.encodedDataLength, 0),
    decoded: early.reduce((n, e) => n + (e.dataLength ?? 0), 0),
    documents: requests.filter(e => e.type === 'Document').length,
    extraJS: requests.filter(e => elapsed(e) >= m.cardTouch && script(e)).map(e => e.request.url),
    foreignArt: requests.map(e => new URL(e.request.url).pathname)
      .filter(path => /\.(webp|png|jpe?g|avif)$/i.test(path) && !art.has(path.split('/').at(-1))),
    inFlight: early.filter(e => pending.has(e.requestId)),
    waterfall: requests.map(e => ({ id: e.requestId, url: e.request.url, start: elapsed(e),
      end: ends.get(e.requestId) ?? null, initiator: e.initiator })),
  };
}

async function start(h, url, locale, job, slow, art) {
  const p = await h.openChromium(h.binary, { url });
  const events = [], sample = { url, locale, job };
  let timer;
  try {
    await h.configure(p, viewport);
    await p.command('Network.setCacheDisabled', { cacheDisabled: false });
    if (slow) await h.slowNetwork(p);
    for (const event of ['requestWillBeSent', 'responseReceived', 'dataReceived', 'loadingFinished', 'loadingFailed'])
      p.on('Network.' + event, data => events.push({ event, ...data }));
    await p.command('Runtime.addBinding', { name: 'readyJob' });
    const ready = new Promise(resolve => p.on('Runtime.bindingCalled', e => {
      if (e.name === 'readyJob') resolve(JSON.parse(e.payload));
    }));
    await p.command('Page.addScriptToEvaluateOnNewDocument', {
      source: '(' + measure + ')(' + JSON.stringify(locale) + ',' + JSON.stringify(job) + ')',
    });
    await p.command('Page.navigate', { url });
    const point = await Promise.race([ready, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('No bound, hittable job')), 12000);
    })]);
    await p.command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await p.command('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const t0 = events.find(e => e.type === 'Document' && e.event === 'requestWillBeSent').wallTime * 1000;
    sample.t0 = t0;
    await p.until(() => !!document.querySelector('.hand [data-card-id]:enabled'));
    sample.fight = await p.evaluate(now) - t0;
    const card = await p.evaluate(() => {
      const cards = [...document.querySelectorAll('.hand [data-card-id]:enabled')];
      const el = cards.find(c => /^(Strike|打击)/.test(c.ariaLabel)) ??
        cards.find(c => /^(Defend|防御)/.test(c.ariaLabel)) ?? cards[0];
      return { id: el.dataset.cardId, name: el.ariaLabel, target: el.dataset.cardTarget };
    });
    sample.card = card;
    await p.tap('.hand [data-card-id="' + card.id + '"]');
    const self = card.target === 'self';
    const target = self ? '[data-target-id=player]' : '[data-target-id]:not([data-target-id=player])';
    sample.target = await p.evaluate(now) - t0;
    await p.tap(target);
    await p.until(k => JSON.parse(JSON.parse(localStorage.getItem(k)).snapshot).revision === 1, keyV2);
    sample.play = await p.evaluate(now) - t0;
    await p.settled();
    const [v1, v2] = await p.evaluate((a, b) => [localStorage.getItem(a), localStorage.getItem(b)], key, keyV2);
    assert.equal(v1, null);
    const state = rootOf({ root: v2, v1, v2 });
    assert.equal(state.init.initialJobId, job);
    assert.equal(state.revision, 1);
    assert.equal(state.tail[0].command.type, 'PLAY_CARD');
    assert.equal(state.tail[0].command.cardInstanceId, card.id);
    const meta = await p.evaluate(() => ({ ...window.cold, buildId: window.__SG_RELEASE__.buildId,
      lang: document.documentElement.lang, fcp: performance.timeOrigin +
        performance.getEntriesByName('first-contentful-paint')[0]?.startTime }));
    Object.assign(sample, { point, revision: state.revision, meta });
    assert.equal(meta.buildId, h.buildId);
    assert.equal(meta.lang, locale);
    for (const field of ['bound', 't1', 'touch', 'click', 'feedback', 'cardTouch', 'fcp']) {
      assert.ok(Number.isFinite(meta[field]), field + ' missing ' + JSON.stringify(meta));
      sample[field] = meta[field] - t0;
    }
    Object.assign(sample, ledger(events, sample, art), { fightDelta: sample.fight - sample.t1,
      clickToPlay: sample.play - sample.click, feedbackDelta: sample.feedback - sample.touch });
    sample.loadingAtTouch = sample.waterfall.some(r => r.url.includes('/worlds-app-') &&
      r.start <= sample.touch && (r.end === null || r.end > sample.touch));
    assert.equal(sample.documents, 1);
    assert.deepEqual(sample.extraJS, []);
    assert.deepEqual(sample.foreignArt, []);
    assert.deepEqual(p.errors, []);
    return sample;
  } catch (error) {
    await appendFile(join(h.out, 'cold-failures.jsonl'), JSON.stringify({ sample, events, errors: p.errors,
      text: await p.evaluate(() => document.body?.innerText).catch(() => null), error: error.stack }) + '\n');
    throw error;
  } finally {
    clearTimeout(timer);
    await p.close();
  }
}

// Same canonical replay counter as arc-speed, including public root navigations.
function traceSave(k, root, parts) {
  for (const [name, value] of [...parts, [k, root]]) localStorage.setItem(name, value);
  localStorage.setItem('sgstory.endTurnGuard.v1', '0');
  const trace = window.resumeTrace = { entries: 0, pages: [], decodedPages: 0, flash: false };
  const pageBytes = new Set(parts.map(([, bytes]) => bytes));
  const parse = JSON.parse;
  JSON.parse = function (value, ...args) {
    if (pageBytes.has(value)) trace.decodedPages++;
    return parse.call(this, value, ...args);
  };
  const encode = TextEncoder.prototype.encode;
  TextEncoder.prototype.encode = function (value) {
    if (typeof value === 'string' && value.startsWith('{"command":') && value.includes('"receiptDigest":')) trace.entries++;
    return encode.call(this, value);
  };
  const get = Storage.prototype.getItem;
  Storage.prototype.getItem = function (name) {
    if (parts.some(([id]) => id === name)) trace.pages.push(name);
    return get.call(this, name);
  };
  new MutationObserver(() => {
    if (document.querySelector('[data-arc-action^=job-]')) trace.flash = true;
  }).observe(document, { subtree: true, childList: true });
}

async function resume(h, url, save) {
  const p = await h.openChromium(h.binary, { url });
  try {
    await h.configure(p, viewport);
    await p.command('Page.addScriptToEvaluateOnNewDocument', {
      source: '(' + traceSave + ')(...' + JSON.stringify([key, save.root, save.parts]) + ')',
    });
    await p.command('Page.navigate', { url });
    await p.until(s => !!document.querySelector(s + ':enabled'), end);
    await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const cold = await p.evaluate(() => window.resumeTrace);
    assert.equal(await p.evaluate(k => localStorage.getItem(k), key), save.root);
    assert.equal(cold.flash, false);
    assert.equal(cold.entries, save.revision);
    assert.ok(cold.decodedPages >= save.parts.length);
    assert.equal(new Set(cold.pages).size, save.parts.length);
    for (let i = 1; i <= 3; i++) {
      if (i === 3) await p.evaluate(() => { window.resumeTrace.entries = 0; });
      await p.tap(end);
      await p.until((k, n) => JSON.parse(JSON.parse(localStorage.getItem(k)).snapshot).revision === n, key, save.revision + i);
      await p.settled();
      await new Promise(resolve => setTimeout(resolve, 340));
    }
    const hotReplay = await p.evaluate(() => window.resumeTrace.entries - 1);
    assert.equal(hotReplay, 0);
    assert.deepEqual(p.errors, []);
    return { url, revision: save.revision, cold, hotReplay };
  } finally { await p.close(); }
}

async function batch(h, opts) {
  const pointer = JSON.parse(await readFile(join(opts.root, 'version.json')));
  const { entries } = JSON.parse(await readFile(join(opts.root, pointer.manifestUrl)));
  const art = new Set(['index', 'worlds', 'story-quick'].flatMap(name =>
    [...entries[name].critical, ...entries[name].optional].map(path => path.split('/').at(-1))));
  const origin = await h.releaseOrigin({ root: opts.root });
  try {
    const prefixes = h.shard === '0/1' ? ['/', '/sgstory/'] : [opts.prefix];
    const cells = prefixes.flatMap(prefix => ['zh-CN', 'en'].map(locale => ({ prefix, locale, samples: [] })));
    for (let i = 0; i < (opts.fast ? 1 : opts.runs); i++) for (const cell of cells) {
      const url = new URL(cell.prefix, origin.url).href;
      const sample = await start(h, url, cell.locale, 'warrior', true, art);
      cell.samples.push(sample);
      await appendFile(join(h.out, 'cold-samples.jsonl'), JSON.stringify(sample) + '\n');
    }
    for (const cell of cells) {
      for (const metric of ['bound', 't1', 'fcp', 'touch', 'click', 'feedback', 'fight', 'target', 'play',
        'fightDelta', 'clickToPlay', 'feedbackDelta', 'requests', 'js', 'transfer', 'decoded', 'documents'])
        cell[metric] = h.stats(cell.samples.map(s => s[metric]));
      cell.earlyTouches = cell.samples.filter(s => s.loadingAtTouch).length;
      cell.slowest = cell.samples.findIndex(s => s.t1 === cell.t1.max);
    }
    const results = {};
    for (const prefix of prefixes) {
      const url = new URL(prefix, origin.url).href;
      const result = results[prefix] = { cells: cells.filter(c => c.prefix === prefix) };
      if (!opts.fast) {
        result.direct = [await start(h, url + 'index.html', 'en', 'rogue', false, art),
          await start(h, url + 'worlds.html', 'zh-CN', 'warrior', false, art)];
        const save = await fixture('f29');
        assert.ok(save.revision >= 500);
        result.resume = [await resume(h, url, save), await resume(h, url + 'worlds.html', save)];
        const [viaIndex, direct] = result.resume.map(r => r.cold);
        assert.equal(viaIndex.entries, direct.entries);
        assert.equal(viaIndex.decodedPages, direct.decodedPages);
        assert.deepEqual(new Set(viaIndex.pages), new Set(direct.pages));
      }
    }
    return results;
  } finally { await origin.close(); }
}

export async function run(h, opts) {
  // e4 schedules prefixes separately. Share one interleaved batch only within this runner.
  if (!batches.has(h)) batches.set(h, batch(h, opts));
  const result = (await batches.get(h))[opts.prefix];
  for (const cell of result.cells) {
    assert.ok(cell.earlyTouches, 'Missing cold touch during worlds-app download');
    if (cell.t1.p50 > 2500) await h.log({ failedCell: cell });
    assert.ok(cell.t1.p50 <= 2500, cell.prefix + cell.locale + ' T1 p50 ' + cell.t1.p50);
  }
  return result;
}
