import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import * as api from '../../src/engine/arc-run.js';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { towerEnvelopeFor } from '../../src/ui/story-envelope.js';
import { monitor } from './e5-driver.mjs';
import { campaignCase } from './arc-campaigns.js';
import { holdAdmission, observeTurns } from '../browser/r3-races.mjs';
import { action, capture, click, context, contract, control, empty, end, key, locales, navigate,
  keyV2, storySnapshot, storyWitness, verifyStoryWrite, options, prefix, project, ready, report, rootOf, run, selected, sizes, unpack, visible } from './arc-journeys.mjs';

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
const foreign = (p, registration) => p.evaluate((key, keyV2, registration) => Object.fromEntries(Object.entries(localStorage)
  .filter(([k]) => k !== key && !(registration && k === keyV2) && !k.startsWith(key + '.arc9.'))), key, keyV2, registration);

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
  await Promise.all([p, second].map(async page => {
    await observeTurns(page, false, key);
    await page.evaluate(v2 => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (id, raw) {
        const result = set.call(this, id, raw);
        if (this === localStorage && id === v2) window.race.writes.push(raw);
        return result;
      };
    }, keyV2);
  }));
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
      const baseline = await foreign(p, name === 'register-reset');
      if (ctx.real && name === 'two-tab') delete baseline[guardKey];
      await task(p, fixture, newPage);
      assert.deepEqual(await foreign(p, name === 'register-reset'), baseline, 'cross-slot write');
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
    if (selected(h, index)) {
      const p = await ctx.page();
      try {
        const evidence = await dualRootRaces(p);
        await report(h, 'dual-root-races', evidence);
        results.push(...evidence.map(({ name }) => ({ name })));
      } finally { await p.closePage(); }
    }
    return results;
  } finally {
    await report(h, 'races', results);
    await ctx.close();
  }
}

export async function smoke({ browser, baseURL, outDir }) {
  return races(contract({ browser, baseURL, outDir }));
}

// Real commands, including two full legacy pages and a tail at camp. The
// retained single-key writer has its own legal, independently sealed successor.
export function storyRaceCases() {
  const { init } = campaignCase('quick');
  const journal = makeArcJournal(api);
  const disk = { [keyV2]: null };
  let live = journal.begin(init);
  const recall = { type: 'VERB', verbId: 'recall', entityId: null };
  const depart = { type: 'VERB', verbId: 'embark', entityId: 'tower:21', selection: { routeKind: 'chronicle' } };
  const modern = { ...depart, cupGameId: 'kiln-cup-duel/2' };
  function append(intent) {
    const { command } = api.quoteArc(live.state, intent);
    assert.ok(command);
    live = journal.append(live.verified, command);
    for (const page of live.pages) disk[page.key] = page.bytes;
    disk[live.state.schema === 'worlds/9' ? key : keyV2] = towerEnvelopeFor(live.snapshot);
    return command;
  }
  for (let i = 0; i < 65; i++) append(i % 2 ? depart : recall);
  const before = { ...disk };
  const legacy = journal.append(live.verified, api.quoteArc(live.state, depart).command);
  const retained = towerEnvelopeFor(legacy.snapshot);
  const bridge = append(modern);
  const cut = { ...disk };
  for (let i = 1; i < 31; i++) append(i % 2 ? recall : modern);
  const boundary = { ...disk };
  const seal = append(recall);
  const sealed = { ...disk };
  const cases = [
    { name: 'legacy-first', before, command: bridge, expected: { ...before, [key]: retained } },
    { name: 'cutover-first', before, command: bridge, expected: cut },
    { name: 'independent', before: boundary, command: seal, expected: { ...sealed, [key]: retained } },
    { name: 'seal', before: boundary, command: seal, expected: sealed },
    { name: 'abort', before: boundary, command: seal, expected: sealed },
    { name: 'aba-v2', before: boundary, command: seal, other: cut[keyV2] },
    { name: 'aba-v1', before, command: bridge, other: retained },
  ];
  const root = rootOf(storyWitness(sealed));
  const replace = (name, raw) => cases.push({ name, before: { ...sealed, [keyV2]: raw } });
  replace('empty-string', '');
  replace('corrupt', sealed[keyV2] + ' ');
  replace('wrong-slot', before[key]);
  replace('unknown-rules', towerEnvelopeFor(JSON.stringify({ ...root, rules: 'arc/3' })));
  const future = towerEnvelopeFor(JSON.stringify({ ...root, schema: 'worlds/11' }));
  replace('future', future);
  cases.push({ name: 'future-v1', before: { [key]: future, [keyV2]: null } },
    { name: 'wrong-slot-v1', before: { ...sealed, [key]: sealed[keyV2], [keyV2]: null } });
  for (const id of Object.keys(sealed).filter(id => id.includes('.arc'))) {
    const damaged = { ...sealed };
    delete damaged[id];
    cases.push({ name: 'missing-' + id.slice(key.length + 1, -65), before: damaged });
  }
  return cases.map(c => ({ ...c, init, retained, key, keyV2 }));
}

// Serialized into an isolated browser document. Unit tests inject the same
// slot APIs with deterministic transaction completion and abort.
export async function storyRaceTurn({ name, command, retained, init, key, keyV2, other, baseURL }, env) {
  if (!env) {
    const load = path => import(new URL('src/' + path + '.js', baseURL));
    const api = await load('engine/arc-run');
    const { createArcStore } = await load('ui/arc-storage');
    const { waitForDualSaveTurn, openKeyedSlot } = await load('ui/storage');
    env = {
      storage: localStorage,
      async open() {
        const { generations } = await waitForDualSaveTurn(key, keyV2, { requireCoordinator: true });
        return createArcStore(localStorage, api).open({
          v1: { raw: localStorage.getItem(key), generation: generations.v1 },
          v2: { raw: localStorage.getItem(keyV2), generation: generations.v2 },
        });
      },
      retained: codec => openKeyedSlot(localStorage, key, codec),
      abort() {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (meta, id) {
          const result = put.call(this, meta, id);
          if (id === keyV2) {
            IDBObjectStore.prototype.put = put;
            this.transaction.abort();
          }
          return result;
        };
      },
    };
  }
  const session = await env.open();
  const legacy = () => env.retained({ decode: state => ({ run: { state } }), encode: raw => raw });
  const commit = async () => {
    const result = await session.commit(command);
    if (result.status !== 'saved' && (result.state || result.receipts.length || result.facts.length)) throw Error('leaked result');
    return result.status;
  };
  const generations = session.generations;
  let statuses;
  if (name.endsWith('-first')) {
    const old = await legacy();
    const append = () => old.commit(retained);
    statuses = await Promise.all(name === 'legacy-first' ? [append(), commit()] : [commit(), append()]);
    old.close?.();
  } else if (name === 'independent') {
    const old = await legacy();
    statuses = [await old.commit(retained), await commit()];
    old.close?.();
  } else if (name === 'seal') {
    const peer = await env.open();
    statuses = await Promise.all([commit(), peer.commit(command).then(r => r.status)]);
  } else if (name === 'abort') {
    env.abort();
    statuses = [await commit()];
  } else if (other) {
    const id = name === 'aba-v2' ? keyV2 : key;
    for (const raw of [other, env.storage.getItem(id)]) {
      env.storage.setItem(id, raw);
      await env.open();
    }
    statuses = [await commit()];
  } else {
    const result = await session.start({ ...init, campaignId: 'replacement' },
      { replace: true, rules: 'arc/2', startCup: 'kiln-cup-duel/2' });
    if (!session.blockReplace || result.state || result.receipts.length || result.facts.length) throw Error('unsafe recovery');
    statuses = [result.status];
  }
  const reopened = await env.open();
  return { statuses, generations, recovered: reopened.generations, revision: reopened.state?.revision ?? null,
    activeKey: reopened.activeKey, raw: reopened.raw };
}

export function verifyStoryRace(c, result, snapshot, writes) {
  const { name, before, expected = before } = c;
  const after = storyWitness(snapshot);
  assert.deepEqual(storySnapshot(after), expected, name);
  assert.equal(result.raw, after.root);
  assert.equal(result.activeKey, after.v2 === null ? 'v1' : 'v2');
  const statuses = name === 'independent' ? ['saved', 'saved'] : name === 'abort' || c.other ? ['stale'] : c.command ? ['saved', 'stale'] : ['recovery'];
  assert.deepEqual(result.statuses, statuses, name);
  const old = storyWitness(before);
  if (c.command) {
    assert.equal(result.revision, project(api, after).state.revision);
    const { generations, recovered } = result;
    if (c.other) {
      const id = old.activeKey;
      assert.deepEqual(writes.map(w => [w.key, w.before, w.after, w.success]),
        [[id, old.root, c.other, true], [id, c.other, old.root, true]]);
      assert.equal(recovered[result.activeKey], generations[result.activeKey] + 2);
    } else {
      if (name === 'cutover-first') assert.equal(recovered.v1, generations.v1 + 1);
      if (after.v2 !== null) assert.equal(recovered.v2, generations.v2 + 1);
      if (name === 'independent') {
        assert.deepEqual(writes.slice(0, 1).map(w => [w.op, w.key, w.before, w.after, w.success]),
          [['setItem', key, old.v1, c.retained, true]]);
        verifyStoryWrite(storyWitness({ ...before, [key]: c.retained }), after, writes.slice(1));
      } else verifyStoryWrite(old, after, writes);
    }
  } else {
    assert.equal(result.revision, null);
    assert.deepEqual(writes, []);
  }
  return { name, before: old, after, writes, ...result };
}

export async function dualRootRaces(p, baseURL = p.base) {
  const log = await monitor(p), evidence = [];
  await p.command('Page.navigate', { url: new URL('assets/icon.svg?dual', baseURL).href });
  await p.until(() => location.search === '?dual' && document.readyState === 'complete');
  for (const c of storyRaceCases()) {
    const { before, expected, ...turn } = c;
    await p.evaluate(({ before, key, keyV2 }) => {
      for (const id of Object.keys(localStorage)) {
        if (id === key || id === keyV2 || id.startsWith(key + '.arc9.') || id.startsWith(key + '.arc10.')) localStorage.removeItem(id);
      }
      for (const [id, raw] of Object.entries(before)) if (raw !== null) localStorage.setItem(id, raw);
    }, { before, key, keyV2 });
    assert.deepEqual(storySnapshot(storyWitness(await log.snapshot())), before);
    const offset = log.writes.length;
    const result = await p.evaluate(storyRaceTurn, { ...turn, baseURL });
    const snapshot = await log.snapshot();
    log.isolated(Object.keys(expected ?? before), offset);
    evidence.push(verifyStoryRace(c, result, snapshot, log.writes.slice(offset)));
  }
  return evidence;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(smoke);
