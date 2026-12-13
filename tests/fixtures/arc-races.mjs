import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { holdAdmission, observeTurns } from '../browser/r3-races.mjs';
import { action, capture, click, context, contract, control, empty, end, key, locales, navigate,
  options, prefix, project, ready, report, rootOf, run, selected, sizes, unpack, visible } from './arc-journeys.mjs';

export function oneWinner(writes, durable) {
  assert.deepEqual(writes.flat(), [durable], 'expected exactly one winning write');
}

const guardKey = 'sgstory.endTurnGuard.v1';
async function guardedEnd(ctx, p) {
  await click(p, end);
  if (ctx.real) {
    await ready(p, end + '[data-end-armed]');
    await new Promise(resolve => setTimeout(resolve, 330));
    await click(p, end);
  }
}

const stale = '.save-conflict[open],#game[data-result=stale]';
const preview = action('confirm-recall');
const recall = action('recall') + ',' + control('hamlet-recall');
const pending = '#game[data-save-pending]';
const release = p => p.evaluate(() => { window.releaseAdmission = true; });
const writes = p => p.evaluate(() => window.race.writes);
const content = p => p.evaluate(() => document.querySelector('[data-contract],.bands').innerText);
const foreign = p => p.evaluate(key => Object.fromEntries(Object.entries(localStorage)
  .filter(([k]) => k !== key && !k.startsWith(key + '.arc9.'))), key);

async function queue(p, selector) {
  await click(p, selector);
  // M waits on a readonly turn before it opens the first readwrite session.
  await p.until(sel => !!document.querySelector(sel), pending);
}

async function simultaneous(ctx, h, pages, inputs, before, shots) {
  let [first, second] = pages;
  await holdAdmission(first);
  const old = await Promise.all(pages.map(content));
  await Promise.all(pages.map(p => observeTurns(p, true, key)));
  for (const [i, p] of pages.entries()) {
    await queue(p, inputs[i]);
    if (!ctx.real) await p.until(() => window.race.queued === 1);
  }
  await click(first, inputs[0]);
  assert.equal((await h.read(first)).root, before.root);
  assert.deepEqual(await Promise.all(pages.map(content)), old);
  if (shots) await capture(h, second, 'cas-pending');
  await release(first);
  // Hold publication after setItem. Even the winning DOM must still show
  // the previous hand until the coordinator completes.
  for (let attempt = 0; attempt < 120; attempt++) {
    const counts = (await Promise.all(pages.map(writes))).map(w => w.length);
    if (counts[1]) [first, second] = [second, first];
    if (counts.some(Boolean)) break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  await first.until(() => window.race.writes.length === 1);
  assert.deepEqual(await Promise.all(pages.map(content)), old);
  await Promise.all(pages.map(p => p.evaluate(() => { window.releasePublication = true; })));
  await Promise.all(pages.map(p => p.settled()));
  await ready(second, stale);
  const after = await h.read(first);
  oneWinner(await Promise.all(pages.map(writes)), after.root);
  const { view } = project(ctx.api, after);
  assert.equal(view.revision, before.root ? rootOf(before).revision + 1 : 0);
  if (before.root) {
    assert.deepEqual(unpack(after).slice(0, -1), unpack(before));
    assert.equal(unpack(after).at(-1).command.type, 'END_TURN');
  }
  if (shots) await capture(h, second, 'cas-stale');
  return { after, winner: first, loser: second };
}

async function restore(ctx, h, p, fixture) {
  await p.command('Page.bringToFront');
  await p.evaluate(() => {
    const original = document.querySelector('[data-contract],.bands').firstElementChild;
    addEventListener('pageshow', e => {
      window.nativeRestore = e.persisted;
      window.priorChild = original;
    });
  });
  await navigate(p, 'tavern.html');
  assert.equal((await h.read(p)).root, fixture.root);
  // The concurrent writers needed single-tap END. Restore the default before pageshow.
  if (ctx.real) await p.evaluate(k => localStorage.removeItem(k), guardKey);
  await p.evaluate(() => history.back());
  await p.until(() => window.nativeRestore === true && !window.priorChild.isConnected);
  await ready(p, end);
  await capture(h, p, 'bfcache-restored');
  // A fast native restore keeps the previous pointer timestamp alive.
  if (ctx.real) await new Promise(resolve => setTimeout(resolve, 330));
  assert.equal((await h.read(p)).root, fixture.root);
  await guardedEnd(ctx, p);
  await ready(p, end);
  assert.equal(project(ctx.api, await h.read(p)).view.revision, rootOf(fixture).revision + 1);
}

// Change A -> B -> A while the same tab retains its original admission.
// Reconcile each external write through the production coordinator so the
// final digest matches A but generation has moved twice.
async function aba(p, other) {
  await p.evaluate(async (key, other) => {
    const { openKeyedSlot } = await import('./src/ui/storage.js');
    const original = localStorage.getItem(key);
    for (const raw of [other, original]) {
      localStorage.setItem(key, raw);
      const slot = await openKeyedSlot(localStorage, key, { decode: () => ({ run: {} }) });
      if (slot.unavailable) throw Error('coordinator unavailable');
      slot.close?.();
    }
  }, key, other.root);
  await observeTurns(p, false, key);
  await click(p, end);
  await ready(p, stale);
  assert.deepEqual(await writes(p), []);
}

async function writeFailure(h, p, fixture, pageFailure) {
  await observeTurns(p, false, key);
  await p.evaluate((key, pageFailure) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (id, value) {
      if (this === localStorage && (pageFailure ? id.startsWith(key + '.arc9.') : id === key)) {
        window.fault = id;
        throw new DOMException('fixture quota', 'QuotaExceededError');
      }
      return original.call(this, id, value);
    };
  }, key, pageFailure);
  const before = await content(p);
  await click(p, end);
  await p.until(() => !!window.fault && !document.querySelector('[data-save-pending]'));
  await ready(p, '#game[data-result=failed],.notice:not([hidden])');
  assert.deepEqual(await writes(p), []);
  assert.equal((await h.read(p)).root, fixture.root);
  assert.equal(await content(p), before);
}

async function staleConfirmation(ctx, h, p, fixture, newPage) {
  const other = await newPage();
  await navigate(other);
  await ready(other, end);
  if (ctx.real) await click(p, action('journey'));
  await click(p, recall);
  await ready(p, preview);
  assert.equal((await h.read(p)).root, fixture.root);
  await observeTurns(p, false, key);
  await guardedEnd(ctx, other);
  await ready(other, end);
  const after = await h.read(other);
  if (await visible(p, preview)) {
    await click(p, preview);
    await ready(p, stale);
  } else {
    await ready(p, end);
    assert.equal(await visible(p, preview), false);
  }
  await p.settled();
  assert.deepEqual(await writes(p), []);
  assert.equal((await h.read(p)).root, after.root);
  assert.equal(unpack(after).at(-1).command.type, 'END_TURN');
}

async function registration(ctx, h, p, newPage) {
  const second = await newPage();
  if (!ctx.real) {
    await navigate(second);
    await ready(second, control('replace-warrior'));
    return simultaneous(ctx, h, [p, second], [action('job-rogue'), control('replace-warrior')], empty, false);
  }
  // Registration requires empty storage, reset requires a prior identity.
  // Keep the confirmed reset sheet alive while its baseline goes away.
  await ctx.load(second, await h.build('quick', options));
  await ready(second, end);
  await click(second, control('settings'));
  await click(second, control('new-campaign'));
  await ready(second, control('replace-warrior'));
  await second.evaluate(k => localStorage.removeItem(k), key);
  await navigate(p, 'assets/icon.svg');
  await navigate(p, 'worlds.html#portal/chronicle');
  await ready(p, control('start-rogue'));
  await holdAdmission(p);
  await Promise.all([p, second].map(page => observeTurns(page, false, key)));
  await queue(p, control('start-rogue'));
  await click(second, control('replace-warrior'));
  await release(p);
  await ready(second, stale);
  await p.settled();
  const bytes = await h.read(p);
  oneWinner(await Promise.all([p, second].map(writes)), bytes.root);
  assert.equal(project(ctx.api, bytes).view.job, 'rogue');
  assert.equal(rootOf(bytes).init.start, 'camp');
}

export async function races(harness) {
  const h = harness, ctx = await context(h, 'races'), results = [];
  let index = 0, deep;
  async function scenario(name, task, locale = 'zh-CN', size = sizes[2]) {
    if (!selected(h, index++)) return;
    const pages = [];
    const storageOnly = ctx.real && ['two-tab', 'aba', 'page-failure', 'root-failure'].includes(name);
    const newPage = async () => {
      const p = await ctx.page(locale, size, new URL(size === sizes[1] ? 'sgstory/' : './', h.baseURL).href);
      pages.push(p);
      return p;
    };
    try {
      const p = await newPage();
      let fixture;
      if (name === 'register-reset') fixture = empty;
      else if (['page-failure', 'root-failure', 'tamper'].includes(name)) {
        if (!deep) {
          const f = await h.build('f29', options);
          deep = prefix(ctx.api, f, Math.floor(rootOf(f).revision / 32) * 32 - 1);
          assert.equal(rootOf(deep).tail.length, 31);
        }
        fixture = deep;
      } else fixture = await h.build(name === 'stale-confirm' ? 'recall' : 'quick', options);
      await ctx.load(p, fixture, undefined, storageOnly ?
        page => page.evaluate(k => localStorage.setItem(k, '0'), guardKey) : undefined);
      await ready(p, fixture.root ? end : action('job-rogue'));
      const baseline = await foreign(p);
      if (ctx.real && name === 'two-tab') delete baseline[guardKey];
      await task(p, fixture, newPage);
      assert.deepEqual(await foreign(p), baseline, 'cross-slot write');
      const actual = new Map(await p.evaluate(() => Object.entries(localStorage)));
      for (const [k, v] of fixture.parts) assert.equal(actual.get(k), v, 'lost sealed page ' + k);
      results.push({ name, locale, size });
    } catch (e) {
      e.message = name + ': ' + e.message;
      throw e;
    } finally {
      if (storageOnly && pages.length) await pages[0].evaluate(k => localStorage.removeItem(k), guardKey);
      await Promise.all(pages.map(p => p.closePage()));
    }
  }
  try {
    for (const locale of locales) for (const size of sizes) {
      await scenario('two-tab', async (p, f, newPage) => {
        const other = await newPage();
        await navigate(other);
        await ready(other, end);
        const { after, winner, loser } = await simultaneous(ctx, h, [p, other], [end, end], f, true);
        if (loser !== p) await loser.closePage();
        await restore(ctx, h, winner, after);
      }, locale, size);
    }
    await scenario('aba', async (p, f) => {
      await aba(p, await h.build('recall', options));
      assert.equal((await h.read(p)).root, f.root);
    });
    await scenario('stale-confirm', (p, f, newPage) => staleConfirmation(ctx, h, p, f, newPage));
    await scenario('tamper', async (p, f) => {
      assert.ok(f.parts.length > 1);
      const [id, raw] = f.parts[0];
      await observeTurns(p, false, key);
      await p.evaluate((id, raw) => localStorage.setItem(id, raw + ' '), id, raw);
      await click(p, end);
      await ready(p, stale + ',#game[data-result=failed]');
      assert.equal((await h.read(p)).root, f.root);
      assert.deepEqual(await writes(p), []);
      assert.equal(await p.evaluate(id => localStorage.getItem(id), id), raw + ' ');
      await p.evaluate((id, raw) => localStorage.setItem(id, raw), id, raw);
    });
    for (const pageFailure of [true, false]) await scenario(pageFailure ? 'page-failure' : 'root-failure',
      (p, f) => writeFailure(h, p, f, pageFailure));
    await scenario('register-reset', (p, f, newPage) => registration(ctx, h, p, newPage));
    return results;
  } finally {
    await report(h, 'races', results);
    await ctx.close();
  }
}

export async function smoke({ browser, baseURL, outDir }) {
  return races(contract({ browser, baseURL, outDir }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(smoke);
