// Requires full Chrome for native BFCache. Optional --out must be an empty external directory.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, realpath, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { cupTier, PANTHEON_PAIRS } from '../../src/engine/pantheon-cup-duel.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { minigameControl } from '../../src/ui/minigame-view.js';
import { tableResult } from '../../src/ui/table-result.js';
import { TAVERN_KEY, tavernCodec } from '../../src/ui/tavern-storage.js';
import { claim, cupCommands, double, trial } from '../fixtures/pantheon-cup.js';
import { cup, openCup, readCup, trainedCup } from '../fixtures/tavern.js';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { openChromium } from './chromium.mjs';
import { m0Source } from './e5-parity.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { control, navigate, press, raw, text, viewport } from './worlds.mjs';

const started = performance.now();
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const pin = () => [git('rev-parse', 'HEAD'), git('rev-parse', 'HEAD^{tree}'), git('status', '--short')];
const baseline = pin();
const bin = process.env.CHROME_BIN ?? process.env.CHROMIUM_BIN ?? 'chromium';
let dir;
if (process.argv.length > 2) {
  assert.equal(process.argv[2], '--out');
  assert.equal(process.argv.length, 4);
  assert.equal(baseline[2], '', 'Capture requires a clean commit');
  const target = resolve(process.argv[3]), repo = git('rev-parse', '--show-toplevel');
  assert.ok(relative(repo, target).startsWith('../'));
  await mkdir(target, { recursive: true });
  dir = await realpath(target);
  assert.ok(relative(repo, dir).startsWith('../'));
  assert.deepEqual(await readdir(dir), []);
}
const result = trainedCup();
const states = {
  tray: openCup({ seed: 0 }), trial: openCup(trial, result), read: openCup(readCup),
  double: openCup(double), claim: openCup(claim), result,
};
const phases = { tray: 'tray', trial: 'play', read: 'play', double: 'pick', claim: 'claim', result: 'terminal' };
const table = '[data-testid="pantheon-table"]', receipt = '[data-testid="pantheon-receipt"]';
const button = suffix => control(minigameControl(cup, suffix));
const slot = i => `[data-cup-slot="${i}"]`, tarot = i => `[data-tarot-slot="${i}"]`;
const protectedKeys = ['sgstory.worlds.v1', 'sgstory.custom.v1', 'sgstory.run.v1', 'sgstory.kiln.v1'];
const evidence = [];
const read = async p => tavernCodec.decode(await raw(p, TAVERN_KEY)).run.state;
const ready = (p, selector) => p.until(sel => !window.loading && document.querySelector(sel)?.checkVisibility({ visibilityProperty: true }) &&
  !document.querySelector('[data-pending], [data-checking], [data-suspended]'), selector);

async function instrument(p) {
  watch(p, { source: m0Source(p) });
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${keys => {
    const protectedKey = key => keys.some(root => String(key).startsWith(root));
    const get = Storage.prototype.getItem;
    window.witnessesIntact = () => keys.every(key => get.call(localStorage, key) === 'protected:' + key);
    const fail = (...args) => console.error('Unexpected save access', ...args);
    const wrap = (proto, name, index = 0) => {
      const original = proto[name];
      if (!original) return;
      proto[name] = function (...args) {
        if (index < 0 || protectedKey(args[index])) fail(name, args[index]);
        return original.apply(this, args);
      };
    };
    for (const method of ['getItem', 'setItem', 'removeItem']) wrap(Storage.prototype, method);
    for (const method of ['key', 'clear']) wrap(Storage.prototype, method, -1);
    for (const method of ['get', 'getKey', 'delete']) wrap(IDBObjectStore.prototype, method);
    for (const method of ['put', 'add']) wrap(IDBObjectStore.prototype, method, 1);
    for (const method of ['getAll', 'getAllKeys', 'count', 'clear', 'openCursor', 'openKeyCursor']) {
      wrap(IDBObjectStore.prototype, method, -1);
    }
    wrap(IDBFactory.prototype, 'open');
    if (navigator.locks) wrap(LockManager.prototype, 'request');
    for (const method of ['keys', 'entries', 'values', 'getOwnPropertyNames']) {
      const original = Object[method];
      Object[method] = function (target) {
        if (target === localStorage) fail(method);
        return original(target);
      };
    }
    addEventListener('pageshow', e => {
      if (e.persisted) window.restored = { masked: !document.querySelector('main')?.checkVisibility({ visibilityProperty: true }) };
    });
  }}) (${JSON.stringify(protectedKeys)})` });
}

async function load(p, state, locale) {
  const bytes = tavernCodec.encode(state);
  await p.evaluate((key, bytes, lang, route) => {
    window.loading = true;
    localStorage.setItem(key, bytes);
    localStorage.setItem('sgstory.locale.v1', lang);
    history.replaceState(null, '', '/tavern.html#' + route);
  }, TAVERN_KEY, bytes, locale, state.active ? 'table' : 'receipt');
  await p.command('Page.reload');
  await ready(p, state.active ? table : receipt);
  await p.evaluate(() => document.fonts.ready.then(() => true));
  assert.equal(await p.evaluate(() => document.documentElement.lang), locale);
  assert.equal(await raw(p, TAVERN_KEY), bytes);
  return bytes;
}

async function verifyState(p, name, state, locale) {
  const zh = locale === 'zh-CN', journal = state.active ?? state.last;
  const { scene, receipt: end } = tavernRules.replay(journal);
  const v = scene?.view ?? end;
  assert.equal(scene?.phase ?? 'terminal', phases[name]);
  assert.equal(journal.gameId, cup);
  const root = end ? receipt : table;
  const body = await text(p, root);
  const labels = await p.evaluate(() => [...document.querySelectorAll('main [aria-label], main [title]')]
    .flatMap(el => [el.getAttribute('aria-label'), el.title]).join(' '));
  assert.doesNotMatch(body + ' ' + labels, /\b[a-z]+(?:[-_][a-z]+)+\b|\b(?:hermes|dionysus|heracles|cupid|zeus|ares|hecate|undefined|null)\b|\uFFFD/);
  assert.ok(body.includes(zh ? '诸神酒桌' : 'Pantheon Cup Duel'), body);
  assert.ok(body.includes(v.keeperTipsy + '/15'), body);
  assert.ok(body.includes(v.playerTipsy + '/' + cupTier(v.xpStart).playerMaxTipsy), body);
  assert.ok((await text(p, '[data-tolerance]')).includes('Lv' + cupTier(v.xpEnd ?? v.xpStart).level));
  const enabled = async suffix => assert.equal(await p.evaluate(sel => {
    const el = document.querySelector(sel);
    return !!el && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
  }, button(suffix)), true, suffix);
  if (name === 'tray' || name === 'trial') {
    const cards = await p.evaluate(() => [...document.querySelectorAll('[data-tarot-slot]')].map(el => el.dataset.locked));
    assert.deepEqual(cards, name === 'tray' ? ['true'] : ['false', 'true', 'true', 'true', 'true']);
  }
  if (name === 'tray') {
    assert.deepEqual([v.level, v.round, v.playerTipsy], [0, 1, 0]);
    for (const id of v.tray) {
      const pair = PANTHEON_PAIRS.find(c => c.id === id);
      const short = zh ? pair.tarot[locale] : pair.tarot.en.replace(/^The /, '').replace('Judgement', 'Judge');
      for (const token of [pair.drink[locale], short, (pair.value < 0 ? '−' : '+') + Math.abs(pair.value)]) {
        assert.ok(body.includes(token), token);
      }
    }
    await enabled('reroll');
    await enabled('lock');
  }
  if (name === 'trial') {
    assert.deepEqual([v.level, v.round], [4, 6]);
    const banner = await text(p, '[data-trial]');
    assert.match(banner, zh ? /封手/ : /Seal/);
    assert.match(banner, zh ? /不倒.*19/ : /Last Stand.*19/);
  }
  if (name === 'read') {
    assert.deepEqual(v.cups.map(c => c.id), ['hecate', null, null]);
    assert.match(await text(p, slot(0)), zh ? /赫卡忒/ : /Hecate/);
    await p.tap(tarot(1));
    await ready(p, tarot(1) + '[aria-pressed="true"]');
    assert.match(await text(p, tarot(1)), zh ? /力量/ : /Strength/);
  }
  for (const c of v.cups ?? []) if (!c.id) {
    const [html, label, face] = await p.evaluate(sel => {
      const el = document.querySelector(sel);
      return [el.outerHTML, el.getAttribute('aria-label'), el.textContent.trim()];
    }, slot(c.slot));
    assert.equal(label, `${c.slot + 1} · ${zh ? '暗杯' : 'Covered cup'}`);
    assert.equal(face.replace(/\s/g, ''), (c.slot + 1) + '?');
    for (const pair of PANTHEON_PAIRS) {
      for (const secret of [pair.id, ...Object.values(pair.drink), ...Object.values(pair.tarot)]) {
        assert.ok(!html.includes(secret), html);
      }
    }
    assert.doesNotMatch(html, /[+−]\d|data-value|<svg/);
  }
  if (name === 'double') {
    assert.deepEqual(v.cups.map(c => c.value), [-2, 1, 12]);
    for (const i of [0, 1]) {
      await p.tap(slot(i));
      await ready(p, slot(i) + '[aria-pressed="true"]');
    }
    assert.match(await text(p, slot(2)), /\+12/);
    assert.match(await text(p, root), zh ? /司炉人\s*3/ : /Keeper\s*3/);
    await enabled('confirm');
  }
  if (name === 'claim') {
    assert.match(body, /22\/15/);
    assert.match(body, zh ? /超醉\s*\+7/ : /Overkill\s*\+7/);
    assert.match(await text(p, button('claim')), zh ? /职业牌.*\+6G/ : /Class Card.*\+6G/);
    assert.match(await text(p, button('gold')), /18G/);
    await enabled('claim');
    await enabled('gold');
  }
  if (name === 'result') {
    assert.deepEqual([end.xpStart, end.xpGain, end.xpEnd, end.gold], [85, 15, 100, 0]);
    const { xp } = tableResult({ host: 'tavern', receipt: end, locale });
    assert.deepEqual([xp.tierBefore.level, xp.level], [3, 4]);
    assert.deepEqual(xp.unlocks.map(({ type, amount, value }) => [type, amount, value]),
      [['max-tipsy', 2, 21], ['hand-cap', 1, 5]]);
    assert.match(body, /Lv4\b/);
    assert.match(body, /85\s*→\s*100.*\+15/);
    assert.equal(xp.lines.length, 4);
    for (const line of xp.lines) assert.ok(body.includes(line), line);
    await enabled('again');
  }
}

async function auditTargets(p) {
  const { rects, overflow, obscured } = await p.evaluate(() => {
    const main = document.querySelector('main');
    const all = [...main.querySelectorAll('button, a[href], [role="button"]')].filter(el => el.checkVisibility());
    const measure = (controls = all) => controls.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [el.dataset.control, x, y, width, height];
    });
    const panel = main.querySelector(':scope[data-pantheon] > section.result:has(> [data-result="details"])');
    const overflow = [...document.querySelectorAll('*')].filter(el => el.clientWidth && el.checkVisibility() &&
      (el.scrollWidth > el.clientWidth || (el !== panel && el.scrollHeight > el.clientHeight)))
      .map(el => [el.tagName, el.className, el.textContent.slice(0, 36)]);
    const obscured = [];
    const hitTest = el => {
      const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
      if (left < 0 || top < 0 || right > innerWidth || bottom > innerHeight)
        obscured.push([el.dataset.control, left, top, right, bottom]);
      for (const [x, y] of [[left + width / 2, top + height / 2], [left + 3, top + height / 2],
        [right - 3, top + height / 2], [left + width / 2, top + 3], [left + width / 2, bottom - 3]]) {
        if (!el.contains(document.elementFromPoint(x, y))) obscured.push([el.dataset.control, x, y]);
      }
    };
    // Only the E5 result panel may scroll. Its recap must be reachable while
    // the header and primary actions stay fixed at both ends of the scroll.
    if (panel && panel.scrollHeight > panel.clientHeight) {
      if (getComputedStyle(panel).overflowY !== 'auto') throw new Error('Result panel is not scrollable');
      const pinned = all.filter(el => el.dataset.control !== 'pantheon-recap');
      panel.scrollTop = 0;
      const before = measure(pinned);
      pinned.forEach(hitTest);
      const top = panel.getBoundingClientRect().top + panel.clientTop;
      if (panel.scrollTop !== 0 || panel.firstElementChild.getBoundingClientRect().top < top)
        throw new Error('Result heading clipped');
      panel.scrollTop = panel.scrollHeight;
      if (panel.scrollTop <= 0 || Math.abs(panel.scrollHeight - panel.clientHeight - panel.scrollTop) > 1 ||
          panel.lastElementChild.getBoundingClientRect().bottom > top + panel.clientHeight)
        throw new Error('Result details unreachable');
      if (JSON.stringify(measure(pinned)) !== JSON.stringify(before)) throw new Error('Pinned controls moved');
    }
    all.forEach(hitTest);
    window.measure = measure;
    document.addEventListener('pointerdown', e => {
      window.down = [e.target.closest('button')?.dataset.control, measure()];
    }, true);
    return { rects: measure(), overflow, obscured };
  });
  assert.deepEqual(overflow, []);
  assert.deepEqual(obscured, []);
  assert.ok(rects.length > 0);
  for (const [id, x, y, width, height] of rects) {
    assert.ok(width >= 44 && height >= 44, JSON.stringify([id, width, height]));
    await p.evaluate(() => { window.down = null; });
    await p.command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
    try {
      const [down, pressed] = await p.evaluate(() => new Promise(resolve =>
        requestAnimationFrame(() => resolve([window.down, window.measure()]))));
      assert.deepEqual(down, [id, rects]);
      assert.deepEqual(pressed, rects, id + ' moved before release');
    } finally {
      await p.command('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    }
  }
  return rects;
}

async function capture(p, w, h, locale, name, state) {
  const bytes = await load(p, state, locale);
  await verifyState(p, name, state, locale);
  const rects = await auditTargets(p);
  if (name === 'double') await ready(p, slot(1) + '[aria-pressed="true"]');
  if (name === 'read') await ready(p, tarot(1) + '[aria-pressed="true"]');
  assert.equal(await raw(p, TAVERN_KEY), bytes, 'selection and canceled touches must stay local');
  assert.deepEqual(p.errors, []);
  const file = w + 'x' + h + '-' + locale + '-' + name + '.png';
  const png = Buffer.from((await p.command('Page.captureScreenshot', { format: 'png' })).data, 'base64');
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [w, h]);
  assert.ok(png.length > 4096);
  const { seed, xpStart, commands } = state.active ?? state.last;
  if (dir) await writeFile(join(dir, file), png, { flag: 'wx' });
  evidence.push({ file, sha256: createHash('sha256').update(png).digest('hex'), width: w, height: h, locale,
    host: 'tavern.html', seed, xpStart, commands, phase: phases[name], maxShift: 0, rects });
  if (name === 'double') {
    await p.tap(button('confirm'));
    await ready(p, button('gold'));
    assert.deepEqual(await read(p), states.claim);
  }
  if (name === 'claim') {
    if (locale === 'en') {
      await p.tap(button('claim'));
      await ready(p, button('award'));
      await p.tap(button('award'));
    } else await p.tap(button('gold'));
    await ready(p, receipt);
    const awarded = await read(p);
    assert.equal(awarded.ledger[cup].toleranceXP, 8);
    assert.equal(tavernRules.replay(awarded.last).receipt.gold, locale === 'en' ? 6 : 18);
  }
}

async function interactions(p) {
  await viewport(p, 360, 640);
  await load(p, states.trial, 'en');
  await p.evaluate(() => {
    document.documentElement.style.setProperty('--safe-top', '20px');
    document.documentElement.style.setProperty('--safe-bottom', '16px');
  });
  await auditTargets(p);
  const initial = await load(p, states.tray, 'en');
  const points = await p.evaluate(selectors => selectors.map((sel, id) => {
    const { x, y, width, height } = document.querySelector(sel).getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2, id };
  }), [button('lock'), button('reroll')]);
  await p.command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points.slice(0, 1) });
  await new Promise(resolve => setTimeout(resolve, 550));
  await p.command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points });
  await p.command('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  assert.equal(await raw(p, TAVERN_KEY), initial);
  await p.tap(button('rules'));
  await ready(p, '#tavern-sheet[open]');
  await p.key('Escape');
  await p.until(sel => document.activeElement.matches(sel), button('rules'));
  await p.tap(control('settings'));
  await press(p, control('lang-zh'));
  await press(p, control('tavern-close'));
  assert.equal(await raw(p, TAVERN_KEY), initial);
  await p.tap(button('lock'));
  await ready(p, slot(0));
  await p.tap(slot(0));
  await p.tap(button('cancel'));
  assert.equal((await read(p)).revision, 1);
  await p.tap(slot(1));
  await p.evaluate(sel => document.querySelector(sel).focus(), button('confirm'));
  await p.key('Enter', 13);
  await ready(p, button('lock'));
  assert.deepEqual((await read(p)).active.commands.at(-1), ['mg-cup-take', '1']);
  await p.tap(button('leave'));
  await ready(p, button('confirm-leave'));
  await p.tap(button('confirm-leave'));
  await ready(p, receipt);
  assert.equal((await read(p)).ledger[cup].toleranceXP, 0);

  // Two different Judgements shrink into the same slot on consecutive revisions.
  const pair = openCup({ seed: 23, commands: cupCommands('A A L') });
  await load(p, pair, 'en');
  for (const target of [0, 1]) {
    assert.match(await p.evaluate(sel => document.querySelector(sel).getAttribute('aria-label'), tarot(1)), /Judgement/);
    await p.tap(tarot(1));
    await p.tap(slot(target));
    await p.evaluate(sel => {
      const confirm = document.querySelector(sel);
      confirm.click();
      confirm.click();
    }, button('confirm'));
    await ready(p, table);
    const saved = await read(p);
    assert.equal(saved.revision, pair.revision + target + 1);
    assert.deepEqual(saved.active.commands.at(-1), ['mg-cup-card', '1-' + target]);
  }
  const bytes = await load(p, states.claim, 'en');
  await p.evaluate(key => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (id, value) {
      if (id === key) {
        Storage.prototype.setItem = set;
        throw new DOMException('quota', 'QuotaExceededError');
      }
      return set.call(this, id, value);
    };
  }, TAVERN_KEY);
  await press(p, button('gold'));
  await ready(p, control('tavern-reload'));
  assert.equal(await raw(p, TAVERN_KEY), bytes);
  assert.equal(await p.evaluate(sel => !!document.querySelector(sel), receipt), false);
}

async function raceAndRestore(browser, p) {
  const rival = await browser.newPage(), gate = await browser.newPage();
  try {
    for (const tab of [rival, gate]) await instrument(tab);
    await p.command('Page.bringToFront');
    const beforePeek = openCup({ ...readCup, commands: readCup.commands.slice(0, -1) });
    await load(p, beforePeek, 'en');
    await observeTurns(p, true, TAVERN_KEY);
    await p.tap(tarot(2));
    await p.tap(slot(0));
    await p.tap(button('confirm'));
    await p.until(() => window.race.writes.length === 1);
    try {
      assert.match(await text(p, slot(0)), /\?/);
      assert.doesNotMatch(await p.evaluate(sel => document.querySelector(sel).outerHTML, slot(0)), /Hecate|hecate/);
    } finally { await p.evaluate(() => { window.releasePublication = true; }); }
    await ready(p, table);
    assert.match(await text(p, slot(0)), /Hecate/);
    // Drop the held-transaction observer before installing a new fixture.
    await p.evaluate(() => { window.loading = true; });
    await p.command('Page.reload');
    await ready(p, table);
    await load(p, states.claim, 'en');
    await navigate(gate, '/tavern.html');
    await ready(gate, '.tavern-lobby');
    await navigate(rival, '/tavern.html#table');
    await ready(rival, button('gold'));
    for (const tab of [p, rival]) await observeTurns(tab, false, TAVERN_KEY);
    await holdAdmission(gate);
    try {
      for (const tab of [p, rival]) {
        await press(tab, button('gold'));
        await tab.until(() => window.race.queued > 0 && !!document.querySelector('[data-pending]'));
        assert.deepEqual(await read(tab), states.claim);
      }
    } finally { await gate.evaluate(() => { window.releaseAdmission = true; }); }
    await ready(p, receipt);
    await ready(rival, control('tavern-reload'));
    const saved = await read(p);
    assert.deepEqual([saved.revision, saved.ledger[cup].toleranceXP, saved.ledger[cup].perfects], [states.claim.revision + 1, 8, 1]);
    assert.deepEqual(await Promise.all([p, rival].map(tab => tab.evaluate(() => window.race.writes.length))), [1, 0]);

    // Navigate across two real mounts and hold a native IDB write during history restoration.
    await load(p, states.tray, 'en');
    await navigate(p, '/sgstory/tavern.html');
    await p.until(() => location.pathname === '/sgstory/tavern.html' && !!document.querySelector('.tavern-lobby'));
    await load(rival, states.tray, 'en');
    await observeTurns(rival, true, TAVERN_KEY);
    await press(rival, button('lock'));
    await rival.until(() => window.race.writes.length === 1);
    try {
      await p.evaluate(() => history.back());
      await p.until(() => location.pathname === '/tavern.html' && !!document.querySelector('[data-checking]'));
      assert.deepEqual(await p.evaluate(() => window.restored), { masked: true }, 'Full Chrome must restore from BFCache');
    } finally { await rival.evaluate(() => { window.releasePublication = true; }); }
    await ready(p, control('tavern-reload'));
    await press(p, control('tavern-reload'));
    await ready(p, slot(0));
    assert.deepEqual((await read(p)).active.commands, [['mg-cup-lock']]);
    for (const tab of [p, rival, gate]) assert.deepEqual(tab.errors, []);
  } finally {
    await Promise.all([rival.closePage(), gate.closePage()]);
  }
}

const origin = await portalOrigin({ cacheControl: 'private, max-age=60' });
const browser = await openChromium(bin, { url: origin.url, touchPoints: 2 });
try {
  const p = browser;
  // Seed witnesses before the first module executes, then monitor every page.
  const { identifier } = await p.command('Page.addScriptToEvaluateOnNewDocument', {
    source: `${JSON.stringify(protectedKeys)}.forEach(key => localStorage.setItem(key, 'protected:' + key))`,
  });
  await instrument(p);
  await navigate(p, '/tavern.html');
  await ready(p, '.tavern-lobby');
  await press(p, control('play-2'));
  const confirmJob = control('job-confirm');
  await ready(p, table + ', ' + confirmJob);
  if (await p.evaluate(sel => !!document.querySelector(sel), confirmJob)) {
    assert.equal(await raw(p, TAVERN_KEY), null);
    await press(p, control('job-warrior'));
    await press(p, confirmJob);
  }
  await ready(p, table);
  assert.equal((await read(p)).active.practiceJobId, 'warrior');
  await p.command('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  await p.command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  for (const [w, h] of [[350, 740], [360, 640], [390, 844]]) {
    await viewport(p, w, h);
    for (const locale of ['zh-CN', 'en']) {
      for (const [name, state] of Object.entries(states)) await capture(p, w, h, locale, name, state);
      console.log(w + 'x' + h, locale, 'six Tavern states passed');
    }
  }
  await interactions(p);
  await raceAndRestore(browser, p);
  assert.deepEqual(p.errors, []);
  assert.equal(await p.evaluate(() => window.witnessesIntact()), true);
  assert.equal(evidence.length, 36);
  if (dir) {
    assert.deepEqual(pin(), baseline);
    const version = (await p.command('Browser.getVersion')).product;
    const font = execFileSync('fc-match', ['-f', '%{family} v%{fontversion} (%{file})', 'sans-serif:lang=zh-cn'], { encoding: 'utf8' });
    await writeFile(join(dir, 'paths.txt'), [
      'HEAD ' + baseline[0], 'Tree ' + baseline[1], 'Browser ' + version, 'Font ' + font,
      'DOMRect [control, x, y, width, height] in CSS px. DPR 1.',
      ...evidence.flatMap(({ sha256, file, ...report }) => [sha256 + '  ' + join(dir, file), JSON.stringify(report)]), '',
    ].join('\n'), { flag: 'wx' });
  }
} finally {
  await browser.close();
  await origin.close();
}
const elapsed = performance.now() - started;
assert.ok(elapsed <= 180000, 'Pantheon browser verification exceeded 180 seconds');
console.log('Pantheon Tavern passed in ' + (elapsed / 1000).toFixed(1) + 's');
