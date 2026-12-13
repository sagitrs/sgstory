import assert from 'node:assert/strict';
import { cpus, platform, arch, totalmem } from 'node:os';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { capture, click, context, contract, end, key, locales, navigate, options, project, ready,
  report, rootOf, run, selected, sha, sizes, unpack } from './arc-journeys.mjs';

const guardKey = 'sgstory.endTurnGuard.v1';
const depths = [21, 24, 29];
const metrics = ['setup', 'cold', 'prime', 'hot', 'afterCAS', 'interactive', 'animation'];
function stats(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const percentile = p => sorted[Math.ceil(sorted.length * p) - 1];
  return { p50: percentile(.5), p95: percentile(.95), max: sorted.at(-1) };
}

export function validateSpeed(rows, enforce = true) {
  const result = {};
  for (const depth of depths) {
    const all = rows.filter(r => r.depth === depth);
    const samples = all.slice(5);
    assert.ok(samples.length >= 30 && all.every((r, i) => r.index === i), 'missing samples F' + depth);
    for (const r of all) {
      for (const field of metrics) assert.ok(Number.isFinite(r[field]) && r[field] >= 0, 'invalid duration ' + field);
      assert.equal(r.errors, 0);
      assert.equal(r.hotReplay, 0, 'full replay on hot path');
      assert.ok(r.coldReplay >= r.baseRevision);
      assert.equal(r.revision, r.before + 1);
      assert.equal(r.pages, Math.floor(r.revision / 32));
      if (depth === 29) assert.ok(r.before >= 500);
    }
    if (depth === 29) assert.ok(samples.some(r => r.revision % 32 === 0), 'missing seal');
    const s = result[depth] = Object.fromEntries(metrics.map(k => [k, stats(samples.map(r => r[k]))]));
    if (enforce) {
      assert.ok(s.hot.p50 <= 25 && s.hot.p95 <= 50, 'hot threshold F' + depth);
      assert.ok(s.interactive.p95 <= 100, 'interactive threshold F' + depth);
    }
  }
  if (enforce) {
    assert.ok(result[29].hot.p95 <= Math.max(30, 2 * result[21].hot.p95), 'depth threshold');
    assert.ok(result[29].cold.p95 <= 2000, 'cold threshold');
  }
  return result;
}

// Measure in one renderer clock. Only C's entry validation encodes complete
// canonical {command,receiptDigest,revision} records on restore. One encoding
// on append is the new entry itself, not a replay of history.
function instrument(key, selector, real) {
  if (!location.pathname.endsWith('/worlds.html')) return;
  const trace = window.arcTiming = { entries: 0, commits: 0 };
  const encode = TextEncoder.prototype.encode;
  TextEncoder.prototype.encode = function (value) {
    if (typeof value === 'string' && value.startsWith('{"command":') && value.includes('"receiptDigest":')) trace.entries++;
    return encode.call(this, value);
  };
  const enabled = () => !document.querySelector('[data-save-pending]') &&
    document.querySelector(selector + ':enabled')?.checkVisibility();
  const observer = new MutationObserver(() => {
    if (enabled()) { trace.cold = performance.now(); trace.coldReplay = trace.entries; observer.disconnect(); }
  });
  observer.observe(document, { childList: true, subtree: true, attributes: true });
  // Production activates on pointerup, before the browser's trusted click.
  addEventListener(real ? 'pointerup' : 'click', e => {
    if (trace.armed && e.isTrusted && e.target.closest(selector)) trace.input = performance.now();
  }, true);
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, id) {
    if (id === key && trace.armed) this.transaction.addEventListener('complete', () => {
      trace.cas = performance.now();
      trace.commits++;
      requestAnimationFrame(function frame() {
        if (!enabled()) return requestAnimationFrame(frame);
        trace.frame = performance.now();
        const animations = document.getAnimations().filter(a => Number.isFinite(a.effect.getComputedTiming().endTime));
        Promise.allSettled(animations.map(a => a.finished)).then(() => { trace.done = performance.now(); });
      });
    });
    return put.call(this, value, id);
  };
}

async function sample(h, ctx, p, fixture, depth, index) {
  const t = performance.now();
  const installed = await ctx.load(p, fixture, undefined, ctx.real ?
    page => page.evaluate(k => localStorage.setItem(k, '0'), guardKey) : undefined);
  await ready(p, end);
  const setup = installed - t;
  const base = rootOf(fixture);
  const start = performance.now();
  // The first input opens M's lazy Session. Keep both priming turns
  // outside the timed commit, even when the prefix is already cached.
  for (let i = 0; i < 2; i++) {
    await click(p, end);
    await ready(p, end);
    assert.equal(rootOf(await h.read(p)).revision, base.revision + i + 1);
    // Clear the 300 ms End Turn double-tap guard before each subsequent press.
    if (ctx.real) await delay(330);
  }
  const prime = performance.now() - start;
  await p.evaluate(() => Object.assign(window.arcTiming, { armed: true, entries: 0 }));
  await click(p, end);
  await p.until(() => window.arcTiming.done != null);
  const trace = await p.evaluate(() => window.arcTiming);
  assert.equal(trace.commits, 1);
  const bytes = await h.read(p), root = rootOf(bytes);
  assert.equal(root.revision, base.revision + 3);
  assert.equal(unpack(bytes).at(-1).command.type, 'END_TURN');
  assert.equal(project(ctx.api, bytes).view.depth, 'tower:' + depth);
  const { input, cas, frame, done, cold, coldReplay } = trace;
  return { depth, index, setup, cold, prime, hot: cas - input, afterCAS: frame - cas, interactive: frame - input,
    animation: done - frame, input, cas, frame, done, coldReplay, hotReplay: trace.entries - 1, errors: p.errors.length,
    baseRevision: base.revision, before: base.revision + 2, revision: root.revision, pages: root.count };
}

export async function speed(harness) {
  const h = harness;
  // Keep the matched F21/F29 comparison together on one runner.
  if (!selected(h, 0)) return { shard: h.shard, assigned: false };
  const ctx = await context(h, 'speed');
  const rows = [];
  const log = { mode: h.mode, sha: sha(), seed: options.seed, hardware: { platform: platform(), arch: arch(),
    cpu: cpus()[0].model, cores: cpus().length, memory: totalmem() }, warmups: 5, rows };
  try {
    const p = await ctx.page();
    log.chromium = (await p.command('Browser.getVersion')).product;
    await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${instrument})(${JSON.stringify(key)},${JSON.stringify(end)},${ctx.real})` });
    for (const depth of depths) {
      const fixture = await h.build(depth === 21 ? 'quick' : 'f' + depth, options);
      assert.equal(rootOf(fixture).init.seed, options.seed);
      assert.equal(project(ctx.api, fixture).view.depth, 'tower:' + depth);
      for (let i = 0; i < 35; i++) {
        if (rows.length) await navigate(p, 'assets/icon.svg');
        try { rows.push(await sample(h, ctx, p, fixture, depth, i)); }
        finally { if (ctx.real) await p.evaluate(k => localStorage.removeItem(k), guardKey); }
      }
      if (depth === 29) for (const locale of locales) for (const size of sizes) {
        const shot = await ctx.page(locale, size, new URL(size === sizes[1] ? 'sgstory/' : './', h.baseURL).href);
        await ctx.load(shot, fixture);
        await ready(shot, end);
        assert.equal((await h.read(shot)).root, fixture.root);
        await capture(h, shot, 'f29-resume');
        await shot.closePage();
      }
    }
    log.summary = validateSpeed(rows, false);
    validateSpeed(rows);
    return log;
  } catch (e) {
    log.failure = e.message;
    throw e;
  } finally {
    await report(h, 'speed', log);
    await ctx.close();
  }
}

export async function smoke({ browser, baseURL, outDir }) {
  return speed(contract({ browser, baseURL, outDir }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(smoke);
