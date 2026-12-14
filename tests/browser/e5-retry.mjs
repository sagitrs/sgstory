import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { tavernRules as rules } from '../../src/engine/tavern.js';
import { TAVERN_TABLES, ARCHIVED_TAVERN_TABLES } from '../../src/worlds/tavern-tables.js';
import { PANTHEON_CUP_PRINTING } from '../../src/worlds/minigame-printings.js';
import { tableResult, tavernBadgesProjection } from '../../src/ui/table-result.js';
import { assertFreshTavernTable, beginRetry } from '../../src/ui/tavern-retry.js';
import { TAVERN_KEY, tavernCodec } from '../../src/ui/tavern-storage.js';
import { claim, cupReplay } from '../fixtures/pantheon-cup.js';
import { advance, cup, finishCup, forge, perfectForge, table } from '../fixtures/tavern.js';
import { control, press, raw } from './worlds.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const dig = 'dwarven-vein-dig/2', oldDig = 'dwarven-vein-dig/1', oldCup = 'kiln-cup-duel/1';
const printings = [...TAVERN_TABLES, ...ARCHIVED_TAVERN_TABLES].map(t => t.printing);
const gold = ['mg-claim', 'gold'], card = ['mg-claim', 'brace'], leave = ['mg-forfeit'];
const start = rules.open(null, { tableId: 'a'.repeat(32), gameId: cup, seed: 499,
  practiceJobId: 'warrior', practiceRules: 'starter/1', commands: [] });
const pending = advance(start, ...claim.commands), done = advance(pending, gold);
const receipt = state => rules.replay(state.last).receipt;
const projection = (state, locale, retry = false) =>
  tableResult({ host: 'tavern', receipt: receipt(state), ledger: state.ledger, locale, retry });
const badges = (state, locale) => tavernBadgesProjection({ ...state, printings, locale });
const drinks = (n, who) => Array.from({ length: n }, () => ['mg-drink', who]);

// Archived tables can only be continued from a save. Validate before and after completion.
function archive(gameId, commands) {
  const state = structuredClone(start);
  state.active = table(gameId);
  state.ledger[cup].played = 0;
  state.ledger[gameId].played = 1;
  return rules.validate(advance(rules.validate(state), ...commands));
}

const perfect = advance(rules.open(null, table(forge, 16)), ...perfectForge, ['mg-claim', 'skip']);
const mined = advance(rules.open(null, table(dig)), ['mg-place', 0, 8, 0], ['mg-cashout']);
const scenarios = [
  [perfect, [['mg-peek'], ['mg-coal'], ['mg-take-out']]],
  [done, [...claim.commands, card]],
  [mined, [['mg-cashout']]],
  [archive(oldCup, drinks(4, 'keeper')), drinks(2, 'self')],
  [archive(oldDig, [6, 7, 8].map(cell => ['mg-place', 0, cell, 0])), [['mg-cashout']]],
];
const tiers = [
  // Number of training games, final seed, earned total, level, next gap, hand cap.
  [1, 272, 19, 0, 1, 3], [1, 87, 20, 1, 20, 3], [2, 84, 39, 1, 1, 3],
  [2, 14, 40, 2, 30, 4], [3, 21, 69, 2, 1, 4], [3, 40, 70, 3, 30, 4],
  [5, 18, 99, 3, 1, 4], [5, 9, 100, 4, null, 5], [6, 6, 100, 4, null, 5],
].map(([n, seed, total, level, gap, hand]) => {
  let prior = null;
  for (let i = 0; i < n; i++) prior = finishCup(prior, i);
  return { state: finishCup(prior, seed), total, level, gap, hand };
});

function checkFixtures(locale) {
  // SHA-256 of the designer's tavern-{pending,done}.json without trailing LF.
  assert.equal(sha(JSON.stringify(pending)), '10fc04ca615208ada17747dff0d45209e523ac5be241f158e90a9ba49a2381ab');
  assert.equal(sha(JSON.stringify(done)), '38878b4d927960e6e9c7d7cf6cfe5e9dd1dcbde78099f786489f785fd46b59ec');
  const seal = advance(start, ...claim.commands.slice(0, 5));
  assert.deepEqual(rules.replay(seal.active).scene.view.choices['mg-cup-card'], ['2-x']);
  assert.throws(() => advance(seal, ['mg-cup-card', '0-x']), TypeError);
  assert.throws(() => advance(done, gold), TypeError);
  for (const next of [table(cup, 499), { ...table(cup, 500), tableId: done.last.tableId }]) {
    assert.throws(() => assertFreshTavernTable(next, done.last), TypeError);
    assert.throws(() => rules.open(done, next), TypeError);
  }
  const { playerTipsy, last } = rules.replay(pending.active).scene.view;
  const claimView = tableResult({ host: 'tavern', locale, ledger: pending.ledger,
    receipt: { gameId: cup, xpStart: 0, playerTipsy, last, gold: 18 } });
  assert.deepEqual([claimView.xp.status, claimView.xp.potentialGain, claimView.xp.gain,
    claimView.xp.xpEnd, claimView.prize.pending, claimView.prize.kept], ['pending', 8, 0, 0, true, 0]);
  const win = receipt(done);
  assert.deepEqual([win.round, win.playerTipsy, win.keeperTipsy, win.overkill, win.keeperTipsy - 15,
    win.xpStart, win.xpGain, win.xpEnd, win.gold], [5, 8, 22, true, 7, 0, 8, 8, 18]);
  assert.deepEqual(win.last.faces.map(f => f.value), [-2, 1, 12]);
  assert.deepEqual([win.last.mine, win.last.opponent], [[0, 1], 2]);
  const { xp, prize } = projection(done, locale);
  assert.deepEqual([xp.toNext, prize.practice, prize.kept], [12, true, 0]);
  for (const { state, total, level, gap, hand } of tiers) {
    const { xp } = projection(state, locale), result = receipt(state);
    assert.equal(result.xpGain, Math.min(100 - result.xpStart, result.playerTipsy));
    assert.deepEqual([state.ledger[cup].toleranceXP, xp.xpEnd, xp.level, xp.toNext, xp.maxLevel,
      xp.tierAfter.playerMaxTipsy, xp.tierAfter.handCap], [total, total, level, gap, gap === null, 13 + 2 * level, hand]);
    if (gap === null) assert.equal(xp.nextThreshold, null);
  }
  const sandbox = cupReplay({ seed: 499, host: 'sandbox' }, true).plan.receipt;
  assert.ok(sandbox.playerTipsy > 0);
  assert.deepEqual([sandbox.xpStart, sandbox.xpGain, sandbox.xpEnd], [0, 0, 0]);
  const result = tableResult({ host: 'sandbox', receipt: sandbox, locale });
  assert.deepEqual([result.xp.xpStart, result.xp.gain, result.xp.xpEnd, result.details.actions.retryLast], [0, 0, 0, false]);

  const hot = advance(rules.open(null, table(forge)), ...Array.from({ length: 6 }, () => ['mg-coal']));
  const loss = finishCup(null, 0);
  assert.equal(receipt(hot).outcome, 'overheat');
  assert.equal(receipt(loss).outcome, 'passout');
  assert.equal(badges(hot, locale).tables[0].bests.bestTemp.display, '—');
  assert.equal(badges(loss, locale).tables[1].bests.bestOver.display, '—');
  assert.equal(badges(perfect, locale).tables[0].bests.bestTemp.value, 21);
  assert.equal(badges(done, locale).tables[1].bests.bestOver.value, 7);
  const empty = badges(start, locale);
  assert.equal(empty.last, null);
  assert.deepEqual(empty.tables.map(t => t.origin.site), locale === 'en' ?
    ['Kiln Crown', 'Kiln Mouth', 'Kiln Belly'] : ['炉冠', '炉口', '炉腹']);
  assert.deepEqual(empty.tables.map(t => t.origin.sourceTitle), printings.slice(0, 3).map(t => t.sourceTitle[locale]));
  assert.deepEqual(empty.tables.map(t => t.origin.floor), ['F23', 'F21', 'F22']);
  for (const row of empty.tables) for (const metric of Object.values(row.bests)) assert.equal(metric.display, '—');
  for (const state of [hot, loss, ...scenarios.map(([state]) => state)]) {
    const model = badges(state, locale);
    assert.deepEqual([model.last.gameId, model.last.tableId, model.last.seed],
      [state.last.gameId, state.last.tableId, state.last.seed]);
    assert.deepEqual(badges({ ...state, last: null }, locale).tables, model.tables);
    for (const row of model.tables) {
      const entry = state.ledger[row.gameId];
      assert.deepEqual(row.medals, { firstFinished: entry.finished > 0, firstWin: entry.wins > 0,
        perfect: entry.perfects > 0, perfects: entry.perfects });
      assert.equal(row.bests.bestGold.value, entry.bests.bestGold);
      if (row.gameId === state.last.gameId) assert.equal(row.bests.bestGold.value, receipt(state).gold);
    }
  }
  return [hot, loss];
}

// Stream forbidden reads independently of the page lifetime. Take snapshots via CDP so
// the test itself never has to enumerate another host's keys in the monitored document.
function watchReads(keys) {
  const deny = key => keys.some(k => key === k || String(key).startsWith(k + '.'));
  function wrap(proto, method, index = 0) {
    const original = proto[method];
    proto[method] = function (...args) {
      if (index < 0 || deny(args[index])) window.b5Access(method + ':' + args[index]);
      return original.apply(this, args);
    };
  }
  wrap(Storage.prototype, 'getItem');
  wrap(Storage.prototype, 'key', -1);
  for (const method of ['keys', 'entries', 'values', 'getOwnPropertyNames']) {
    const original = Object[method];
    Object[method] = function (target) {
      if (target === localStorage) window.b5Access(method);
      return original(target);
    };
  }
  for (const method of ['get', 'getKey', 'delete']) wrap(IDBObjectStore.prototype, method);
  for (const method of ['put', 'add']) wrap(IDBObjectStore.prototype, method, 1);
  wrap(IDBFactory.prototype, 'open');
  wrap(LockManager.prototype, 'request');
  addEventListener('pageshow', e => { window.b5Restored = e.persisted; });
}

const lobby = '.tavern-lobby', board = '[data-testid="pantheon-table"]', end = '[data-testid="pantheon-receipt"]';
const slot = n => `[data-cup-slot="${n}"]`, tarot = n => `[data-tarot-slot="${n}"]`;
const ready = (p, selector) => p.until(sel => !window.b5Loading &&
  document.querySelector(sel)?.checkVisibility({ visibilityProperty: true }) &&
  !document.querySelector('[data-pending],[data-checking],[data-suspended],#game[data-save-pending]'), selector);
const body = p => p.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const read = async p => tavernCodec.decode(await raw(p, TAVERN_KEY)).run.state;

async function click(p, selector, twice = false) {
  await ready(p, selector);
  await p.evaluate((sel, twice) => {
    const el = document.querySelector(sel);
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') throw new Error('Disabled ' + sel);
    el.click();
    if (twice) el.click();
  }, selector, twice);
}

async function load({ p, locale, path }, state, route = '') {
  const bytes = tavernCodec.encode(state);
  await p.evaluate((key, bytes, lang, url) => {
    window.b5Loading = true;
    localStorage.setItem(key, bytes);
    localStorage.setItem('sgstory.locale.v1', lang);
    history.replaceState(null, '', url);
  }, TAVERN_KEY, bytes, locale, path + (route && '#' + route));
  await p.command('Page.reload');
  await ready(p, route === 'table' ? board : route === 'receipt' ? end : lobby);
  assert.equal(await p.evaluate(() => document.documentElement.lang), locale);
  assert.equal(await raw(p, TAVERN_KEY), bytes);
}

async function cupMove(p, [verb, choice], twice = false) {
  const button = id => click(p, control('pantheon-' + id), twice);
  if (verb === 'mg-cup-card') {
    const [hand, target] = choice.split('-');
    await click(p, tarot(hand));
    if (target !== 'x') await click(p, slot(target));
    return button('confirm');
  }
  if (verb === 'mg-cup-take') {
    // The Fool selects the two drinks for the player. Journal the remaining keeper slot.
    if (choice === '2') {
      await click(p, slot(0));
      await click(p, slot(1));
    } else await click(p, slot(choice));
    return button('confirm');
  }
  if (verb === 'mg-claim') {
    if (choice === 'gold') return button('gold');
    await button('claim');
    return button('award');
  }
  if (verb === 'mg-forfeit') {
    await button('leave');
    return button('confirm-leave');
  }
  assert.ok(['mg-cup-lock', 'mg-cup-reroll'].includes(verb));
  return button(verb.slice(7));
}

function contains(text, lines) {
  for (const line of lines) assert.ok(text.includes(line.replace(/\s+/g, ' ')), 'Missing ' + line + ' in ' + text);
}

async function settlement(ctx) {
  const { p, store, locale, integrated } = ctx;
  await load(ctx, start, 'table');
  let state = start;
  for (const [i, move] of claim.commands.entries()) {
    const since = store.writes.length;
    if (i === 5) {
      assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-tarot-slot]')]
        .map(el => el.dataset.locked)), ['true', 'true', 'false']);
      await press(p, tarot(0));
      await ready(p, 'dialog[open]');
      await p.key('Escape', 27);
      await p.until(() => !document.querySelector('dialog[open]'));
      assert.equal(store.writes.length, since);
    }
    await cupMove(p, move);
    state = advance(state, move);
    await ready(p, board);
    assert.deepEqual(await read(p), state, JSON.stringify(move));
    assert.equal(store.count(TAVERN_KEY, since), 1);
  }
  assert.deepEqual(state, pending);
  assert.equal(state.ledger[cup].toleranceXP, 0);
  const text = await body(p);
  assert.match(text, /18G/);
  assert.match(text, /\+6G/);
  if (integrated) {
    assert.match(text, locale === 'en' ? /Pending/ : /待领/);
    assert.match(text, locale === 'en' ? /forfeit.*8 XP/i : /失去.*8.*经验/);
  }
  for (const [move, amount, gain] of [[gold, 18, 8], [card, 6, 8], [leave, 0, 0]]) {
    if (move !== gold) await load(ctx, pending, 'table');
    const since = store.writes.length;
    await cupMove(p, move, move === gold);
    await ready(p, end);
    const saved = await read(p), result = receipt(saved);
    assert.deepEqual(saved, advance(pending, move));
    assert.deepEqual([result.gold, result.xpGain, saved.ledger[cup].toleranceXP], [amount, gain, gain]);
    if (move === card) assert.equal(result.cardId, 'brace');
    assert.equal(store.writes.length - since, 1, 'exactly one settlement');
    if (integrated) {
      const model = projection(saved, locale);
      contains(await body(p), [...model.last.lines, ...model.xp.lines, ...model.prize.lines]);
    }
    await ctx.log({ move, result, revision: saved.revision });
  }
  for (const { state, level, gap } of tiers) {
    await load(ctx, state, 'receipt');
    const text = await body(p);
    assert.match(text, new RegExp('Lv' + level));
    if (integrated) {
      contains(text, projection(state, locale).xp.lines);
      if (gap === null) assert.doesNotMatch(text, /Lv5|还差|\d+ to Lv/);
    }
  }
}

// Run the shipped retry module in Chrome on source builds. Compiled builds exercise
// the bundled implementation via the host controls and use the same oracle below.
async function trace(ctx, state, commands, diverged) {
  const { p, store, snapshot, locale } = ctx;
  const before = await snapshot(), since = store.writes.length;
  assert.deepEqual(tavernCodec.decode(before[TAVERN_KEY]).run.state, state);
  const original = receipt(state), retry = beginRetry(state.last);
  const expected = [];
  for (const [i, move] of commands.entries()) {
    const step = retry.step([...move]);
    const table = { ...state.last, commands: commands.slice(0, i + 1) };
    const result = rules.replay(table);
    assert.deepEqual(step.table, table);
    assert.deepEqual(step.view, result.scene?.view ?? null);
    assert.deepEqual(step.receipt, result.receipt ?? null);
    assert.equal(step.keptGain, 0);
    expected.push(step);
  }
  const final = retry.read();
  assert.ok(final.receipt);
  assert.equal(final.diverged, diverged);
  assert.deepEqual(final.originalReceipt, original);
  if (diverged) assert.notDeepEqual(final.receipt, original);
  else assert.deepEqual(final.receipt, original);
  retry.dispose();
  assert.throws(() => retry.step(leave), /Stale/);
  const sinceStep = ctx.steps.length;
  if (!ctx.integrated) {
    const actual = await p.evaluate(async (last, moves, ledger, printings, locale) => {
      const { beginRetry } = await import('./src/ui/tavern-retry.js');
      const { tavernBadgesProjection } = await import('./src/ui/table-result.js');
      const controller = new AbortController();
      const session = beginRetry(last, { signal: controller.signal });
      const steps = moves.map(move => session.step(move));
      controller.abort();
      return { steps, disposed: session.read().disposed,
        badges: tavernBadgesProjection({ last, ledger, printings, locale }) };
    }, state.last, commands, state.ledger, printings, locale);
    assert.deepEqual(actual, JSON.parse(JSON.stringify({ steps: expected, disposed: true, badges: badges(state, locale) })));
  } else await playRetry(ctx, state, commands, final.receipt);
  assert.deepEqual(ctx.steps.slice(sinceStep), JSON.parse(JSON.stringify(expected)));
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(store.writes.slice(since), []);
  await ctx.log({ gameId: state.last.gameId, commands, diverged, original, receipt: final.receipt, writes: 0 });
}

export async function run(h, opts) {
  const { prefix, root, fast } = opts;
  assert.ok(h.prefixes.includes(prefix));
  assert.deepEqual(scenarios.map(([state]) => state.last.gameId), [forge, cup, dig, oldCup, oldDig]);
  // Permit fixture mode only on the exact pre-integration host and only for this
  // incremental source command. A missing control in a candidate must fail.
  const integrated = !!root || opts.caseId !== 'retry' ||
    sha(await readFile(new URL('../../src/ui/tavern-app.js', import.meta.url))) !==
      'f867ce1bc7545a938d170d6ea91bb771dd0496a0ad231426100ff00fc1a9c13f';
  const server = root ? await h.releaseOrigin({ root }) : await h.portalOrigin({ cacheControl: 'private, max-age=60' });
  const path = prefix + 'tavern.html';
  const locales = ['zh-CN', 'en'];
  let p, run = 0;
  try {
    p = await h.openChromium(h.binary, { url: server.url });
    const store = await h.monitor(p), reads = [];
    // CDP also reports transient mutations through named properties (storage[key] = ...).
    await p.command('DOMStorage.enable');
    const changes = [];
    const foreign = h.slots.filter(k => k !== TAVERN_KEY);
    const witnesses = Promise.withResolvers();
    for (const event of ['domStorageItemAdded', 'domStorageItemUpdated', 'domStorageItemRemoved', 'domStorageItemsCleared'])
      p.on('DOMStorage.' + event, row => {
        if (!row.storageId.isLocalStorage) return;
        changes.push(row.key);
        if (foreign.every(key => changes.includes(key))) witnesses.resolve();
      });
    p.on('Runtime.bindingCalled', event => { if (event.name === 'b5Access') reads.push(event.payload); });
    await p.command('Runtime.addBinding', { name: 'b5Access' });
    await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${watchReads})(${JSON.stringify(foreign)})` });
    const storageId = { securityOrigin: new URL(server.url).origin, isLocalStorage: true };
    const snapshot = async () => Object.fromEntries((await p.command('DOMStorage.getDOMStorageItems', { storageId })).entries);
    await p.command('Page.navigate', { url: new URL(path, server.url).href });
    await ready(p, lobby);
    assert.deepEqual(reads, []);
    store.isolated([]);
    // Prove detection before measuring. Same-value writes would evade a byte diff.
    await p.evaluate(keys => {
      for (const k of keys) {
        localStorage.setItem(k, 'witness');
        localStorage.setItem(k, 'witness');
        localStorage.getItem(k);
      }
    }, foreign);
    for (const k of foreign) {
      assert.ok(reads.includes('getItem:' + k));
      assert.equal(store.count(k), 2);
    }
    assert.throws(() => store.isolated([]), /Unexpected storage/);
    reads.length = 0;
    const offset = store.writes.length;
    let timer;
    try {
      timer = setTimeout(() => witnesses.reject(new Error('Missing CDP storage witnesses')), 3000);
      await witnesses.promise;
    } finally { clearTimeout(timer); }
    assert.deepEqual(changes.filter(key => foreign.includes(key)), foreign);
    changes.length = 0;
    for (const locale of locales) {
      await h.configure(p, { width: 390, height: 844, locale, reduced: true });
      const ctx = { h, p, store, snapshot, locale, path, integrated, prefix,
        log: event => h.log({ id: opts.id, locale, ...event }) };
      const exclusions = checkFixtures(locale);
      if (!fast) {
        await settlement(ctx);
        await playAgain(ctx);
      }
      const probe = await observeRetry(p, root && new URL(prefix + 'r/' + h.buildId + '/js/', server.url).href);
      ctx.steps = probe.steps;
      for (const [state, branch] of scenarios) {
        for (const moves of fast ? [state.last.commands] : [state.last.commands, branch]) {
          await load(ctx, state);
          const since = changes.length;
          await trace(ctx, state, moves, moves === branch);
          assert.deepEqual(changes.slice(since), []);
          run++;
        }
      }
      probe.detach();
      await p.command('Debugger.disable');
      if (integrated && !fast) {
        await checkRecords(ctx, exclusions);
        await lifecycle(ctx);
        await sandbox(ctx);
      }
      assert.deepEqual(reads, []);
      store.isolated([TAVERN_KEY], offset);
      for (const key of changes) assert.ok(key && !foreign.some(k => key === k || key.startsWith(k + '.')), key);
      assert.deepEqual(p.errors, []);
    }
    return { expected: locales.length * 5 * (fast ? 1 : 2), run, locales, chrome: p.version,
      mode: integrated ? 'product' : 'W0 source fixtures and live settlement',
      productPending: integrated ? [] : ['P', 'VIEW', 'T2', 'S2', 'W3'] };
  } finally {
    await p?.close();
    await server.close();
  }
}

// A non-pausing CDP breakpoint observes the actual private session at its commit
// point. No product hooks, replacement reducer, or host-visible receipt field.
async function retryBreakpoint(p, bundleDir) {
  if (!bundleDir) {
    const source = await readFile(new URL('../../src/ui/tavern-retry.js', import.meta.url), 'utf8');
    const lineNumber = source.split('\n').findIndex(line => line.includes('current = next;'));
    assert.ok(lineNumber >= 0, 'Retry commit point moved');
    await p.command('Debugger.enable');
    return { urlRegex: '/src/ui/tavern-retry[.]js$', lineNumber, value: 'next' };
  }

  // Debugger.enable reports the loaded bundle, even if the release retains older builds.
  const bundles = [];
  const detach = p.on('Debugger.scriptParsed', script => {
    if (script.url.startsWith(bundleDir) && /^tavern-app-[^/]+\.js$/.test(script.url.slice(bundleDir.length))) bundles.push(script);
  });
  try {
    await p.command('Debugger.enable');
  } finally { detach(); }
  assert.equal(bundles.length, 1, 'Expected one loaded Tavern bundle');
  const [{ url, scriptId }] = bundles;
  const { scriptSource } = await p.command('Debugger.getScriptSource', { scriptId });
  // esbuild combines the accepted step into a comma expression. Break at the
  // token refresh just before current = next, capturing the renamed next binding.
  const commitPattern = /"Stale Tavern retry"\);return [\w$]+\.add\([\w$]+\),[\w$]+=Symbol\(\),([\w$]+)=([\w$]+),\1\}finally/g;
  const commits = [...scriptSource.matchAll(commitPattern)];
  assert.equal(commits.length, 1, 'Expected one compiled Retry commit point');
  const [commit] = commits;
  const offset = commit.index + commit[0].indexOf('Symbol()');
  const lines = scriptSource.slice(0, offset).split('\n');
  return { url, lineNumber: lines.length - 1, columnNumber: lines.at(-1).length, value: commit[2] };
}

async function observeRetry(p, bundleDir) {
  const steps = [];
  const detach = p.on('Runtime.bindingCalled', event => {
    if (event.name === 'b5Step') steps.push(JSON.parse(event.payload));
  });
  await p.command('Runtime.addBinding', { name: 'b5Step' });
  const { value, ...location } = await retryBreakpoint(p, bundleDir);
  await p.command('Debugger.setBreakpointByUrl', { ...location,
    condition: `(globalThis.b5Step(JSON.stringify(${value})), false)` });
  return { steps, detach };
}

const retryButton = '[data-control="tavern-retry"],[data-control="retry-last"],[data-action="retry"]';
const exitButton = '[data-control="tavern-exit-retry"],[data-control="retry-exit"],[data-action="exit-retry"]';
const unscored = locale => locale === 'en' ? 'Replay · Unscored' : '复盘 · 不计分';

async function records({ p, locale }, state) {
  await click(p, control('tavern-record'));
  const model = badges(state, locale);
  await ready(p, retryButton);
  assert.equal(await p.evaluate(sel => document.querySelectorAll(sel).length, retryButton), 1);
  const text = await body(p);
  contains(text, [model.last.label, model.last.title]);
  const recent = await p.evaluate(sel => {
    const action = document.querySelector(sel);
    return action.closest('article,li,section,[role="group"]')?.innerText ?? action.innerText;
  }, retryButton);
  contains(recent, [model.last.title]);
  for (const row of model.tables) {
    contains(text, [row.origin.floor, row.origin.site, row.origin.sourceTitle, ...Object.values(row.bests).map(metric => metric.display)]);
  }
}

async function checkRecords(ctx, exclusions) {
  for (const state of exclusions) {
    await load(ctx, state);
    const before = await ctx.snapshot(), since = ctx.store.writes.length;
    await records(ctx, state);
    assert.deepEqual(await ctx.snapshot(), before);
    assert.equal(ctx.store.writes.length, since);
  }
}

async function enter(ctx, state) {
  await records(ctx, state);
  await click(ctx.p, retryButton);
  await ready(ctx.p, exitButton);
  contains(await body(ctx.p), [unscored(ctx.locale)]);
}

async function playRetry(ctx, state, commands, result) {
  const { p, locale } = ctx, { gameId } = state.last;
  await enter(ctx, state);
  for (const move of commands) {
    const [verb, arg, cell] = move;
    if (gameId === cup) await cupMove(p, move);
    else if (gameId === forge) await click(p, control(verb === 'mg-claim' ? 'forge-skip' : verb));
    else if (gameId === oldCup) await click(p, control(arg === 'keeper' ? 'cup-serve' : 'cup-drink'));
    else if (verb === 'mg-cashout') await click(p, control('dig-cashout'));
    else {
      assert.equal(verb, 'mg-place');
      await click(p, control('dig-slot-' + arg));
      await click(p, control('dig-cell-' + cell));
      if (await p.evaluate(sel => !!document.querySelector(sel), control('dig-confirm')))
        await click(p, control('dig-confirm'));
    }
    contains(await body(p), [unscored(locale)]);
  }
  const model = tableResult({ host: 'tavern', receipt: result, locale, retry: true });
  await ready(p, '[data-testid$="-receipt"]');
  contains(await body(p), [...model.last.lines, ...model.prize.lines]);
  await click(p, exitButton);
  await ready(p, lobby);
}

async function lifecycle(ctx) {
  const { p, path, store, snapshot, locale } = ctx;
  for (const action of ['exit', 'route', 'reload', 'bfcache', 'storage']) {
    await load(ctx, done);
    const before = await snapshot(), since = store.writes.length;
    await enter(ctx, done);
    await cupMove(p, ['mg-cup-lock']);
    await ready(p, slot(0));
    if (action === 'exit') await click(p, exitButton);
    if (action === 'route') await p.evaluate(() => { location.hash = '#receipt'; });
    if (action === 'reload') await p.command('Page.reload');
    if (action === 'bfcache') {
      const other = path === '/tavern.html' ? '/sgstory/tavern.html' : '/tavern.html';
      await p.command('Page.navigate', { url: new URL(other, p.url).href });
      await p.until(other => location.pathname === other && !!document.querySelector('.tavern-lobby'), other);
      await p.evaluate(() => history.back());
      await p.until(path => location.pathname === path && window.b5Restored, path);
    }
    if (action === 'storage') {
      const rival = await p.newPage();
      try {
        await rival.command('Page.navigate', { url: new URL(path, p.url).href });
        await ready(rival, lobby);
        before[TAVERN_KEY] = tavernCodec.encode(perfect);
        await rival.evaluate((k, v) => localStorage.setItem(k, v), TAVERN_KEY, before[TAVERN_KEY]);
      } finally { await rival.closePage(); }
    }
    await p.until(sel => !document.querySelector(sel) &&
      !!document.querySelector('.tavern-lobby,[data-testid="pantheon-receipt"],[data-control="tavern-reload"]'), exitButton);
    assert.ok(!(await body(p)).includes(unscored(locale)));
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(store.writes.slice(since), []);
    await ctx.log({ discarded: action, writes: 0 });
  }
}

async function playAgain(ctx) {
  const { p, store } = ctx;
  for (const collision of ['seed', 'tableId']) {
    await load(ctx, done, 'receipt');
    const since = store.writes.length, before = await ctx.snapshot();
    // Force the first randomTable draw to collide. Subsequent draws are fresh.
    await p.evaluate(collision => {
      const native = crypto.getRandomValues.bind(crypto);
      window.b5Draws = 0;
      crypto.getRandomValues = words => {
        if (!(words instanceof Uint32Array)) return native(words);
        if (words.length === 4 && collision === 'tableId' && !window.b5Draws++) return words.fill(0xaaaaaaaa);
        if (words.length === 1 && collision === 'seed') return words.fill(window.b5Draws++ ? 500 : 499);
        return native(words);
      };
    }, collision);
    await click(p, control('pantheon-again'));
    const opened = board + ',' + control('tavern-reload');
    await ready(p, opened + ',' + control('job-confirm'));
    if (await p.evaluate(sel => !!document.querySelector(sel), control('job-confirm'))) {
      assert.equal(store.writes.length, since);
      await click(p, control('job-confirm'));
    }
    await ready(p, opened);
    const draws = await p.evaluate(() => window.b5Draws);
    assert.ok(draws > 0);
    const next = await read(p);
    if (next.active) {
      assert.ok(draws >= 2);
      assertFreshTavernTable(next.active, done.last);
      if (collision === 'seed') assert.equal(next.active.seed, 500);
      assert.equal(next.active.xpStart, 8);
      assert.equal(next.ledger[cup].played, 2);
      assert.equal(store.count(TAVERN_KEY, since), 1);
    } else {
      assert.equal(collision, 'tableId');
      assert.equal(store.writes.length, since);
      assert.deepEqual(await ctx.snapshot(), before);
    }
  }
}

async function sandbox({ h, p, prefix, locale }) {
  // A separate profile keeps the direct start independent of the protected witnesses.
  const tab = await h.openChromium(h.binary, { url: p.url });
  try {
    await h.configure(tab, { width: 390, height: 844, locale, reduced: true });
    await tab.command('Page.addScriptToEvaluateOnNewDocument', {
      source: `localStorage.setItem('sgstory.locale.v1', ${JSON.stringify(locale)})`,
    });
    const store = await h.monitor(tab);
    await tab.command('Page.navigate', { url: new URL(prefix + 'custom.html#sandbox', p.url).href });
    await click(tab, '.sandbox-expert summary');
    await ready(tab, '#custom-seed');
    await tab.evaluate(() => {
      const input = document.querySelector('#custom-seed');
      input.value = '499';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(tab, `[data-play-printing="${PANTHEON_CUP_PRINTING}"]`);
    await ready(tab, board + ',' + control('confirm-custom'));
    if (await tab.evaluate(sel => !!document.querySelector(sel), control('confirm-custom')))
      await click(tab, control('confirm-custom'));
    const { commands, plan } = cupReplay({ seed: 499, host: 'sandbox' }, true);
    for (const move of commands) await cupMove(tab, move);
    const result = tableResult({ host: 'sandbox', receipt: plan.receipt, locale });
    await ready(tab, end);
    contains(await body(tab), result.xp.lines);
    assert.equal(await tab.evaluate(() => document.documentElement.lang), locale);
    assert.equal(store.count(TAVERN_KEY), 0);
    assert.deepEqual(tab.errors, []);
  } finally { await tab.close(); }
}
