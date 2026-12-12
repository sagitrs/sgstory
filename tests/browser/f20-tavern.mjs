// The headless shell runs the normal suite. Full Chrome runs --bfcache-only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { createCustomRun, dispatchCustom } from '../../src/engine/custom-run.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { sealTravelerLedgerPages, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { customCodec, CUSTOM_SAVE_KEY } from '../../src/ui/custom-storage.js';
import { tavernCodec, TAVERN_KEY } from '../../src/ui/tavern-storage.js';
import { towerEnvelopeFor, towerPageKey, WORLDS_SAVE_KEY } from '../../src/ui/tower-storage.js';
import { minigameControl } from '../../src/ui/minigame-view.js';
import { claim as cupClaim, cupReplay, double } from '../fixtures/pantheon-cup.js';
import { cup, forgeSeed, openCup, perfectForge, table } from '../fixtures/tavern.js';
import { act, embark, start } from '../fixtures/traveler-policy.js';
import { towerReachable } from '../../src/engine/tower-run.js';
import { travelerTowerView } from '../../src/engine/traveler-run.js';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { control, monitor, navigate, press, raw, viewport } from './worlds.mjs';

const cupId = suffix => minigameControl(cup, suffix);
const started = performance.now();
const auditOnly = process.argv[2] === '--audit-only';
const racesOnly = process.argv[2] === '--races-only';
const cacheOnly = process.argv[2] === '--bfcache-only';
const auditPath = process.argv[auditOnly ? 3 : 2];
const bin = process.env.CHROMIUM_BIN ?? 'chromium';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
let dir, captureHead, captureTree;
if (auditPath && !racesOnly && !cacheOnly) {
  captureHead = git('rev-parse', 'HEAD');
  captureTree = git('rev-parse', 'HEAD^{tree}');
  assert.equal(git('status', '--short'), '', 'Capture requires a clean commit');
  const target = resolve(auditPath);
  assert.ok(relative(git('rev-parse', '--show-toplevel'), target).startsWith('../'));
  await mkdir(target, { recursive: true });
  dir = await realpath(target);
  assert.ok(relative(git('rev-parse', '--show-toplevel'), dir).startsWith('../'));
}
const hashes = [];
const camp = '[data-portal-camp]', lobby = '.tavern-lobby', tableView = '[data-testid$="-table"]';
const receiptView = '[data-testid$="-receipt"]', modal = '#tavern-sheet[open]';
const protectedKeys = [WORLDS_SAVE_KEY, CUSTOM_SAVE_KEY, 'sgstory.run.v1', 'sgstory.kiln.v1'];
const campaign = start(10, 'warrior');
const leg = embark(campaign, { principal: 50 });
const away = act(leg, 'select-node', towerReachable(travelerTowerView(leg))[0].id);
const custom = dispatchCustom(createCustomRun({ seed: 10, runId: 'tavern-isolation', packIds: ['f21-3'] }), ['node', 1, 0]);
assert.equal(away.activeLeg.scene.kind, 'fight');
assert.equal(custom.scene.kind, 'fight');
// The shell delegate disables BFCache. Full Chrome also needs a cacheable
// fixture to exercise its native restore path independently of the cold path.
const origin = await portalOrigin(cacheOnly ? { cacheControl: 'private, max-age=60' } : {});
const browser = await openChromium(bin, { url: origin.url });

function storyRecord(state) {
  const { state: sealed, pages } = sealTravelerLedgerPages(state);
  const sealedPages = Object.fromEntries(pages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
  return { ...sealedPages, [WORLDS_SAVE_KEY]: towerEnvelopeFor(serializeTraveler(sealed, { readPage: (id, i) => sealedPages[towerPageKey(id, i)] })) };
}

async function instrument(p) {
  watch(p);
  await monitor(p);
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${keys => {
    window.reads = [];
    window.persistedPages = 0;
    const get = Storage.prototype.getItem, set = Storage.prototype.setItem;
    const isTavern = location.pathname.endsWith('/tavern.html');
    const witness = 'test.tavern-isolation';
    const protectedKey = key => keys.some(prefix => key === prefix || key?.startsWith(prefix + '.'));
    const log = entry => set.call(sessionStorage, witness, JSON.stringify([
      ...JSON.parse(get.call(sessionStorage, witness) ?? '[]'), entry,
    ]));
    Storage.prototype.getItem = function (key) {
      window.reads.push(key);
      return get.call(this, key);
    };
    if (isTavern) {
      // The probe reads its witnesses through the original getter, outside application access logs.
      window.protectedBytes = () => Object.fromEntries(Object.keys(localStorage).filter(protectedKey)
        .map(key => [key, get.call(localStorage, key)]));
      const keyAt = Storage.prototype.key;
      Storage.prototype.key = function (index) {
        log(['enumerate', 'key']);
        return keyAt.call(this, index);
      };
    }
    if (isTavern) for (const method of ['get', 'getKey', 'getAll', 'getAllKeys', 'openCursor', 'openKeyCursor', 'count']) {
      const native = IDBObjectStore.prototype[method];
      IDBObjectStore.prototype[method] = function (...args) {
        if (method !== 'get' && method !== 'getKey') log(['enumerate', method]);
        window.reads.push(args[0]);
        return native.apply(this, args);
      };
    }
    if (isTavern) addEventListener('pagehide', () => {
      for (const key of window.reads) if (protectedKey(key)) log(['read', key]);
      for (const [kind, method, key] of window.writes) if (protectedKey(key) || method === 'clear') log([kind, method, key]);
    });
    addEventListener('pageshow', event => { if (event.persisted) window.persistedPages++; });
  }})(${JSON.stringify(protectedKeys)});` });
}

const ready = (p, selector) => p.until(sel => !window.reloading && !!document.querySelector(sel)?.checkVisibility({ visibilityProperty: true }) &&
  !document.querySelector('[data-pending], [data-checking], .tavern-notice:not(:has(button))'), selector);
const click = (p, id) => press(p, control(id));
const touch = async (p, selector) => {
  await p.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: 'nearest' }), selector);
  await p.tap(selector);
};
const read = async p => tavernCodec.decode(await raw(p, TAVERN_KEY)).run.state;
const navigateTo = async (p, url, selector) => {
  await navigate(p, url);
  await p.until(path => !window.reloading && location.pathname + location.hash === path, url);
  await ready(p, selector);
};
const reload = async (p, selector) => {
  await p.evaluate(() => { window.reloading = true; });
  await p.command('Page.reload');
  await ready(p, selector);
};

async function step(p, id) {
  const revision = (await read(p))?.revision ?? -1;
  await touch(p, control(id));
  await p.until(() => !document.querySelector('[data-pending], [data-checking]'));
  assert.equal((await read(p))?.revision, revision + 1, id);
}
async function chooseSeed(p, ...seeds) {
  await p.evaluate(seeds => {
    const native = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = words => {
      if (words.length !== 1 || !seeds.length) return native(words);
      words[0] = seeds.shift();
      return words;
    };
  }, seeds);
}
const rectangles = (p, selector) => p.evaluate(sel => [...document.querySelectorAll(sel)]
  .filter(el => el.checkVisibility({ visibilityProperty: true })).map(el => {
    const r = el.getBoundingClientRect();
    return [r.x, r.y, r.width, r.height];
  }), selector);

async function geometry(p) {
  await p.evaluate(() => document.fonts.ready.then(() => true));
  const audit = await p.evaluate(() => {
    const visible = node => node.checkVisibility({ visibilityProperty: true });
    const rect = node => node.getBoundingClientRect();
    const small = [...document.querySelectorAll('button, a[href]')].filter(visible)
      .filter(node => rect(node).width < 44 || rect(node).height < 44).map(node => node.dataset.control);
    const overflow = [...document.querySelectorAll('html, body, #game, .camp-stage, #tavern-page, main, dialog, .drawer-content, .forge-table, [data-pantheon]')]
      .filter(visible).filter(node => node.scrollWidth > node.clientWidth).map(node => node.className || node.tagName);
    return { small, overflow };
  });
  assert.deepEqual(audit, { small: [], overflow: [] });
}

async function campGeometry(p, w, h) {
  assert.equal(await p.evaluate(() => document.querySelector('.camp-tavern-badge').textContent.trim()),
    await p.evaluate(() => document.documentElement.lang === 'zh-CN' ? '3 桌开放' : '3 tables'));
  await geometry(p);
  const cards = '.camp-entrances > *, .camp-utility > *, .hamlet-buildings > *';
  const boxes = await rectangles(p, cards);
  const [, y] = boxes[0], width = (w - 32) / 2, right = width + 20;
  assert.deepEqual(boxes, [
    [12, y, width, 104], [right, y, width, 104], [12, y + 112, width, 64], [right, y + 112, width, 64],
    [12, y + 184, width, 88], [right, y + 184, width, 88], [12, y + 280, width, 88], [right, y + 280, width, 88],
  ]);
  assert.deepEqual(await p.evaluate(() => {
    const stage = document.querySelector('.camp-stage'), html = document.documentElement;
    return [stage.scrollHeight - stage.clientHeight, html.scrollHeight - html.clientHeight,
      document.querySelector('.camp-footer').getBoundingClientRect().bottom];
  }), [0, 0, h]);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.camp-utility > *')].map(card => {
    const bounds = card.getBoundingClientRect();
    const parts = [...card.querySelectorAll('strong, small, svg, .camp-outfitter-badge, .camp-tavern-badge')].map(node => {
      if (node.matches('svg, span')) return node.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(node);
      return text.getBoundingClientRect();
    });
    return parts.every((a, i) => a.left >= bounds.left && a.right <= bounds.right &&
      a.top >= bounds.top && a.bottom <= bounds.bottom &&
      parts.slice(i + 1).every(b => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
  })), [true, true]);
  await p.evaluate(() => {
    document.querySelector('.camp-tavern').focus();
    const badge = document.querySelector('.camp-tavern-badge');
    badge.textContent = badge.textContent.replace('3', '4');
  });
  assert.deepEqual(await rectangles(p, cards), boxes);
  await p.evaluate(() => {
    const badge = document.querySelector('.camp-tavern-badge');
    badge.textContent = badge.textContent.replace('4', '3');
  });
  const [x, top, hitW, hitH] = boxes[3];
  await p.command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + hitW / 2, y: top + hitH / 2 }] });
  assert.deepEqual(await rectangles(p, cards), boxes);
  await p.command('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  const reads = await p.evaluate(() => window.reads);
  assert.ok(reads.every(key => key !== TAVERN_KEY && key !== CUSTOM_SAVE_KEY));
}

async function shot(p, name, w, h, locale) {
  await geometry(p);
  if (!dir) return;
  const file = join(dir, `${name}-${w}x${h}-${locale}.png`);
  await p.shot(file);
  const bytes = await readFile(file);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [w, h]);
  hashes.push([file, createHash('sha256').update(bytes).digest('hex')]);
}

async function cupActions(p, commands) {
  for (const [verb, choice] of commands) {
    if (verb === 'mg-cup-card') {
      await touch(p, `[data-tarot-slot="${choice[0]}"]`);
      if (choice[2] !== 'x') await touch(p, `[data-cup-slot="${choice[2]}"]`);
    } else if (verb === 'mg-cup-take') {
      const view = tavernRules.replay((await read(p)).active).scene.view;
      const mine = view.finisher === 'dionysus' ? ['0', '1', '2'].filter(i => i !== choice) : [choice];
      for (const slot of mine) await touch(p, `[data-cup-slot="${slot}"]`);
    }
    await step(p, cupId(verb === 'mg-cup-lock' ? 'lock' : verb === 'mg-cup-reroll' ? 'reroll' : 'confirm'));
    const state = await read(p);
    assert.deepEqual((state.active ?? state.last).commands.at(-1), choice == null ? [verb] : [verb, choice]);
  }
}

async function cell(p, w, h, locale, mount) {
  console.log(`Testing ${mount} ${w}×${h} ${locale}`);
  await viewport(p, w, h);
  await p.command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await navigateTo(p, mount + 'worlds.html#camp', camp);
  const protectedBytes = { ...storyRecord(away), [CUSTOM_SAVE_KEY]: customCodec.encode(custom),
    'sgstory.run.v1': 'classic isolation witness', 'sgstory.kiln.v1': 'kiln isolation witness' };
  await p.evaluate((entries, locale, key) => {
    localStorage.removeItem(key);
    sessionStorage.removeItem('test.tavern-isolation');
    localStorage.setItem('sgstory.locale.v1', locale);
    for (const [name, value] of Object.entries(entries)) localStorage.setItem(name, value);
  }, protectedBytes, locale, TAVERN_KEY);
  for (const [identity, bytes] of [['ready', storyRecord(campaign)[WORLDS_SAVE_KEY]], ['no-traveler', null], ['recovery', 'corrupt']]) {
    await p.evaluate((key, bytes) => bytes === null ? localStorage.removeItem(key) : localStorage.setItem(key, bytes), WORLDS_SAVE_KEY, bytes);
    await reload(p, `${camp}[data-portal-camp="${identity}"]`);
    await campGeometry(p, w, h);
  }
  await p.evaluate((key, bytes) => localStorage.setItem(key, bytes), WORLDS_SAVE_KEY, protectedBytes[WORLDS_SAVE_KEY]);
  await navigateTo(p, mount + 'custom.html', '.bands[data-phase="combat"]');
  await click(p, 'settings');
  await click(p, 'suspend-custom');
  await ready(p, `${camp}[data-portal-camp="away"]`);
  await campGeometry(p, w, h);
  await shot(p, '01-camp-away-utility', w, h, locale);
  assert.equal(await p.evaluate(() => document.querySelector('.camp-tavern').getAttribute('href')), './tavern.html');
  await touch(p, control('camp-tavern'));
  await ready(p, lobby);
  assert.equal(await p.evaluate(() => location.pathname), mount + 'tavern.html');
  assert.equal(await raw(p, TAVERN_KEY), null);
  assert.equal(await p.evaluate(() => document.querySelectorAll('[data-control^="play-"]').length), 3);
  await click(p, 'rules-1');
  await geometry(p);
  await click(p, 'tavern-close');
  await p.until(() => document.activeElement.dataset.control === 'rules-1');
  await click(p, 'settings');
  await geometry(p);
  await click(p, 'tavern-close');
  assert.equal(await raw(p, TAVERN_KEY), null);
  assert.deepEqual(await p.evaluate(() => {
    const card = document.querySelector('[data-control="play-2"]').closest('article');
    return [card.querySelector('h2').textContent, card.querySelector('.tavern-record').textContent];
  }), locale === 'en' ? ['Pantheon Cup Duel', 'Tolerance Lv0 · 0/100 XP'] : ['诸神酒桌 · 塔罗酒诡', '酒量 Lv0 · 0/100 XP']);
  await click(p, 'rules-2');
  assert.doesNotMatch(await p.evaluate(() => document.querySelector('#tavern-sheet').textContent), /Legacy Record|旧版记录/);
  await click(p, 'tavern-close');
  await chooseSeed(p, forgeSeed);
  await step(p, 'play-1');
  await ready(p, tableView);
  await step(p, 'mg-peek');
  await click(p, 'settings');
  await click(p, 'tavern-back');
  await ready(p, lobby);
  await shot(p, '02-tavern-lobby-resume', w, h, locale);
  const controls = '#tavern-page :is(button, a[href])';
  const beforeLanguage = await rectangles(p, controls);
  for (const language of locale === 'en' ? ['zh', 'en'] : ['en', 'zh']) {
    await click(p, 'settings');
    await click(p, `lang-${language}`);
    await click(p, 'tavern-close');
    assert.deepEqual(await rectangles(p, controls), beforeLanguage, 'language preference moved a lobby control');
  }
  assert.equal(await p.evaluate(() => document.querySelector('[data-control="play-2"]').getAttribute('aria-disabled')), 'true');
  await click(p, 'tavern-abandon');
  await ready(p, modal);
  await click(p, 'tavern-close');
  assert.equal((await read(p)).revision, 1);
  await click(p, 'tavern-resume');
  await shot(p, '03-tavern-forge-peek', w, h, locale);
  const forecast = await p.evaluate(() => document.querySelector('.forge-preview').textContent);
  await reload(p, tableView);
  assert.equal(await p.evaluate(() => document.querySelector('.forge-preview').textContent), forecast);
  for (const [verb] of perfectForge.slice(1)) await step(p, verb);
  await reload(p, tableView);
  await click(p, 'forge-claim');
  await click(p, 'forge-upgrade-0');
  await geometry(p);
  await step(p, 'forge-award-0');
  await ready(p, receiptView);
  await shot(p, '04-tavern-forge-21-receipt', w, h, locale);
  assert.equal(tavernRules.replay((await read(p)).last).receipt.upgrade, 'practice-0');
  await click(p, 'forge-picker');
  await click(p, 'practice-rogue');
  await chooseSeed(p, double.seed);
  await step(p, 'play-2');
  await ready(p, '[data-testid="pantheon-table"]');
  await cupActions(p, double.commands);
  assert.match(await p.evaluate(() => document.querySelector('[data-cup-slot="2"]').textContent), /\+12/);
  await shot(p, '05-tavern-cup-revealed', w, h, locale);
  await cupActions(p, [['mg-cup-take', '2']]);
  await reload(p, tableView);
  const prize = tavernRules.replay((await read(p)).active).scene.view.prize;
  assert.equal(prize.heroId, 'rogue');
  await click(p, cupId('claim'));
  await geometry(p);
  await step(p, cupId('award'));
  await ready(p, '[data-testid="pantheon-receipt"]');
  const win = tavernRules.replay((await read(p)).last).receipt;
  assert.deepEqual([win.outcome, win.cardId, win.gold, win.xpEnd], ['win', prize.id, 6, 8]);
  await shot(p, '06-tavern-cup-win-receipt', w, h, locale);
  await chooseSeed(p, double.seed, 0);
  await step(p, cupId('again'));
  const retry = (await read(p)).active;
  assert.deepEqual([retry.seed, retry.practiceJobId, retry.xpStart], [0, 'rogue', 8]);
  await cupActions(p, cupReplay({ seed: 0, xpStart: 8, job: 'rogue' }, true).commands);
  await ready(p, receiptView);
  const loss = tavernRules.replay((await read(p)).last).receipt;
  assert.deepEqual([loss.outcome, loss.gold, loss.xpEnd], ['passout', 0, 26]);
  const probe = await p.evaluate(keys => {
    const protectedKey = key => keys.some(prefix => key === prefix || key?.startsWith(prefix + '.'));
    const reads = window.reads.filter(protectedKey);
    const writes = window.writes.filter(([, method, key]) => protectedKey(key) || method === 'clear');
    const bytes = window.protectedBytes();
    return { reads, writes, bytes, history: JSON.parse(sessionStorage.getItem('test.tavern-isolation') ?? '[]') };
  }, protectedKeys);
  assert.deepEqual(probe, { reads: [], writes: [], bytes: protectedBytes, history: [] });
  const before = await raw(p, TAVERN_KEY);
  await click(p, 'settings');
  await touch(p, `${modal} a`);
  await ready(p, `${camp}[data-portal-camp="away"]`);
  await p.command('Page.getNavigationHistory').then(({ currentIndex, entries }) =>
    p.command('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id }));
  await ready(p, receiptView);
  assert.equal(await raw(p, TAVERN_KEY), before);
  const restored = await p.evaluate(() => window.persistedPages);
  console.log(`Tavern navigation restored with ${restored ? 'BFCache' : 'a cold read'}`);
  await p.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await ready(p, receiptView);
  assert.equal(await raw(p, TAVERN_KEY), before);
  await navigateTo(p, mount + 'worlds.html#camp', camp);
  await click(p, 'resume-story');
  await ready(p, '.bands[data-phase="combat"]');
  assert.equal(await raw(p, WORLDS_SAVE_KEY), protectedBytes[WORLDS_SAVE_KEY]);
  await navigateTo(p, mount + 'custom.html', '.bands[data-phase="combat"]');
  assert.equal(await raw(p, CUSTOM_SAVE_KEY), protectedBytes[CUSTOM_SAVE_KEY]);
  console.log(`${mount} ${w}×${h} ${locale} passed`);
}

async function saveFixture(p, state) {
  await p.evaluate((key, value) => value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value),
    TAVERN_KEY, state ? tavernCodec.encode(state) : null);
}

async function races(p, mount) {
  const rival = await browser.newPage(), cold = await browser.newPage();
  await Promise.all([instrument(rival), instrument(cold)]);
  try {
    const path = mount + 'tavern.html';
    await navigateTo(cold, path, lobby);
    const openFixture = async (state, hash = '#table') => {
      await saveFixture(cold, state);
      await p.evaluate(url => history.replaceState(null, '', url), path + hash);
      await reload(p, hash ? tableView : lobby);
      if (await rival.evaluate(() => location.pathname === '/tavern.html' || location.pathname === '/sgstory/tavern.html')) {
        await rival.evaluate(url => history.replaceState(null, '', url), path);
        await reload(rival, lobby);
      } else await navigateTo(rival, path, lobby);
    };
    const readView = player => player.evaluate(() => ({
      board: document.querySelector('.minigame-scene')?.innerHTML,
      live: document.querySelector('.tavern-live')?.textContent,
    }));
    const hold = async (id, expected, prior) => {
      // Keep the writer's storage write unconfirmed while a fresh reader
      // attempts to load the same slot and the lobby consumes a storage event.
      await reload(p, prior);
      await observeTurns(p, true, TAVERN_KEY);
      const baseline = await readView(p), bytes = await raw(p, TAVERN_KEY);
      const boxes = await rectangles(p, 'button');
      await holdAdmission(rival);
      try {
        await click(p, id);
        await p.until(() => window.race.queued > 0 && !!document.querySelector('[data-pending]'));
        assert.equal(await raw(p, TAVERN_KEY), bytes);
        assert.deepEqual(await readView(p), baseline);
        assert.deepEqual(await rectangles(p, 'button'), boxes);
      } finally { await rival.evaluate(() => { window.releaseAdmission = true; }); }
      try {
        await p.until(() => window.race.writes.length === 1);
        await rival.until(() => !!document.querySelector('[data-checking]'));
        const url = path + (expected === receiptView ? '#receipt' : '#table');
        if (await cold.evaluate(() => location.pathname.endsWith('/tavern.html'))) {
          await cold.evaluate(url => { window.reloading = true; history.replaceState(null, '', url); }, url);
          await cold.command('Page.reload');
        } else await navigate(cold, url);
        await cold.until(() => !window.reloading && !!document.querySelector('#tavern-page[data-checking]'));
        assert.equal(await cold.evaluate(() => !!document.querySelector('.minigame-scene')), false);
        assert.deepEqual(await readView(p), baseline);
        assert.deepEqual(await rectangles(p, 'button'), boxes);
      } finally { await p.evaluate(() => { window.releasePublication = true; }); }
      await ready(p, expected);
      await ready(rival, lobby);
      await ready(cold, expected);
      const after = await rectangles(p, 'button');
      if (prior === expected && boxes.length === after.length && id !== cupId('lock')) assert.deepEqual(after, boxes);
      return read(p);
    };

    await openFixture(null, '');
    await hold('play-1', tableView, lobby);
    await hold('mg-peek', tableView, tableView);
    await hold('mg-coal', tableView, tableView);
    await openFixture(openCup({ seed: double.seed }));
    const rerolled = await hold(cupId('reroll'), tableView, tableView);
    assert.equal(tavernRules.replay(rerolled.active).scene.view.rerolled, true);
    const locked = await hold(cupId('lock'), tableView, tableView);
    assert.deepEqual(tavernRules.replay(locked.active).scene.view.cups.map(c => c.id), [null, null, null]);

    const claim = openCup(cupClaim);
    await openFixture(claim);
    await hold(cupId('gold'), receiptView, tableView);

    for (const [fixture, id, output] of [[tavernRules.open(null, table()), 'mg-peek', tableView],
      [claim, cupId('gold'), receiptView]]) {
      await openFixture(fixture);
      await navigateTo(rival, path + '#table', tableView);
      await observeTurns(p, false, TAVERN_KEY);
      await observeTurns(rival, false, TAVERN_KEY);
      await holdAdmission(cold);
      try {
        await click(p, id);
        await p.until(() => window.race.queued > 0 && !!document.querySelector('[data-pending]'));
        await click(rival, id);
        await rival.until(() => window.race.queued > 0 && !!document.querySelector('[data-pending]'));
      } finally { await cold.evaluate(() => { window.releaseAdmission = true; }); }
      await ready(p, output);
      await ready(rival, control('tavern-reload'));
      assert.equal(await p.evaluate(() => window.race.writes.length), 1);
      assert.equal(await rival.evaluate(() => window.race.writes.length), 0);
      assert.equal((await read(p)).revision, fixture.revision + 1);
      await click(rival, 'tavern-reload');
      await ready(rival, output === receiptView ? lobby : tableView);
    }

    await openFixture(tavernRules.open(null, table()));
    await observeTurns(p, true, TAVERN_KEY);
    await click(p, 'mg-peek');
    await p.until(() => window.race.writes.length === 1);
    await p.evaluate(() => { window.releasePublication = true; window.race.tx.abort(); });
    await ready(p, control('tavern-reload'));
    assert.equal(await p.evaluate(() => document.querySelector('.tavern-live').textContent), '');
    await click(p, 'tavern-reload');
    await ready(p, tableView);
    assert.deepEqual((await read(p)).active.commands, [['mg-peek']]);

    await click(p, 'settings');
    await click(rival, 'settings');
    const bytes = await raw(p, TAVERN_KEY);
    const previous = await p.evaluate(() => document.documentElement.lang);
    await click(p, previous === 'en' ? 'lang-zh' : 'lang-en');
    await rival.until(previous => document.documentElement.lang !== previous, previous);
    await click(p, 'persona-female');
    await click(p, 'pace-fast');
    await rival.until(() => document.querySelector('[data-persona-choice="female"]').getAttribute('aria-pressed') === 'true' &&
      document.querySelector('[data-pace-choice="fast"]').getAttribute('aria-pressed') === 'true');
    await click(p, 'tavern-close');
    await p.until(() => document.activeElement?.dataset.control === 'settings');
    assert.equal(await raw(p, TAVERN_KEY), bytes);
    for (const tab of [p, rival, cold]) {
      assert.deepEqual(tab.errors, []);
      assert.deepEqual(await tab.evaluate(keys => {
        const protectedKey = key => keys.some(prefix => String(key).startsWith(prefix));
        return [...window.reads.filter(protectedKey), ...window.writes.filter(([, op, key]) => op === 'clear' || protectedKey(key)),
          ...JSON.parse(sessionStorage.getItem('test.tavern-isolation') ?? '[]')];
      }, protectedKeys), []);
    }
    console.log(`${mount} held admission, publication, races, abort and preference sync passed`);
  } finally { await Promise.all([rival.closePage(), cold.closePage()]); }
}


async function cachedHistory(p, mount) {
  const writer = await browser.newPage();
  try {
    const path = mount + 'tavern.html';
    await navigateTo(p, path, lobby);
    await saveFixture(p, tavernRules.open(null, table()));
    await p.evaluate(url => history.replaceState(null, '', url), path + '#table');
    await reload(p, tableView);
    await p.evaluate(() => {
      addEventListener('pageshow', event => {
        window.cacheWitness = { persisted: event.persisted,
          masked: !document.querySelector('.minigame-scene')?.checkVisibility({ visibilityProperty: true }) };
      });
    });
    await click(p, 'settings');
    await press(p, `${modal} a`);
    await ready(p, camp);
    await navigateTo(writer, path + '#table', tableView);
    await observeTurns(writer, true, TAVERN_KEY);
    await click(writer, 'mg-peek');
    await writer.until(() => window.race.writes.length === 1);
    try {
      await p.evaluate(() => history.back());
      await p.until(() => location.pathname.endsWith('tavern.html') && !!document.querySelector('[data-checking]'));
      assert.deepEqual(await p.evaluate(() => window.cacheWitness), { persisted: true, masked: true });
      assert.equal(await p.evaluate(() => document.querySelector('.tavern-live').textContent), '');
    } finally { await writer.evaluate(() => { window.releasePublication = true; }); }
    await ready(p, control('tavern-reload'));
    await click(p, 'tavern-reload');
    await ready(p, tableView);
    assert.deepEqual((await read(p)).active.commands, [['mg-peek']]);
    await p.evaluate(() => history.forward());
    await ready(p, camp);
    console.log(`${mount} true BFCache restore masked the old board during a concurrent commit`);
  } finally { await writer.closePage(); }
}

try {
  const page = await browser.newPage();
  if (!cacheOnly) await instrument(page);
  if (!racesOnly && !cacheOnly) for (const [w, h] of [[350, 740], [360, 640], [390, 844]]) for (const locale of ['en', 'zh-CN']) {
    await cell(page, w, h, locale, locale === 'en' ? '/' : '/sgstory/');
  }
  if (cacheOnly) for (const mount of ['/', '/sgstory/']) await cachedHistory(page, mount);
  if (!auditOnly && !cacheOnly) {
    if (racesOnly) {
      await navigateTo(page, '/tavern.html', lobby);
      await step(page, 'play-1'); // Establish the native store before holding admission.
    }
    for (const mount of ['/', '/sgstory/']) await races(page, mount);
  }
  assert.deepEqual(page.errors, []);
  if (dir) {
    assert.equal(hashes.length, 36);
    assert.equal(git('rev-parse', 'HEAD'), captureHead, 'Commit changed during capture');
    assert.equal(git('status', '--short'), '', 'Working tree changed during capture');
    const version = execFileSync(bin, ['--version'], { encoding: 'utf8' }).trim();
    await writeFile(join(dir, 'paths.txt'), [
      `HEAD ${captureHead}`, `Tree ${captureTree}`, `Browser ${version} (${bin})`,
      `FONTCONFIG_FILE ${process.env.FONTCONFIG_FILE}`, '', ...hashes.map(([file, sha]) => `${sha}  ${file}`), '',
    ].join('\n'));
  }
  console.log(`F20 Tavern passed in ${((performance.now() - started) / 1000).toFixed(1)}s`);
} finally {
  await browser.close();
  await origin.close();
}
