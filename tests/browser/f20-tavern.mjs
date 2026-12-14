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
import { cupRoutes, directOpen } from './e5-lobby.mjs';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { control, navigate, press, viewport } from './worlds.mjs';
import { locked, observeHosts, watchHosts } from './e4-navigation.mjs';

const cupId = suffix => minigameControl(cup, suffix);
const started = performance.now();
const auditOnly = process.argv[2] === '--audit-only';
const racesOnly = process.argv[2] === '--races-only';
const cacheOnly = process.argv[2] === '--bfcache-only';
const auditPath = process.argv[auditOnly ? 3 : 2];
const bin = process.env.CHROME_BIN ?? process.env.CHROMIUM_BIN ?? 'chromium';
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
const protectedKeys = ['sgstory.worlds.v2', 'sgstory.custom.v2', WORLDS_SAVE_KEY, CUSTOM_SAVE_KEY, 'sgstory.run.v1', 'sgstory.kiln.v1'];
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

// W0 statically imports exactly these three scripts. Retire that exception
// as soon as the host changes. E4's route-only watcher cannot grant Cup art.
async function instrument(p) {
  const routes = await cupRoutes(p);
  // Partition the request stream between the existing host and table guards.
  const stream = cinema => ({ ...p, on: (event, receive) => p.on(event, row => {
    if (event === 'Network.requestWillBeSent') {
      const url = new URL(row.request.url);
      const path = url.pathname.replace(/^\/sgstory\//, '/');
      const eager = /^\/src\/ui\/pantheon-(art|audio|fx)\.js$/.test(path);
      if (directOpen && eager) {
        assert.equal(row.type, 'Script');
        assert.equal(row.request.method, 'GET');
        assert.equal(url.href, new URL('.' + path, row.documentURL).href);
        assert.equal(url.origin, new URL(p.url).origin);
        return;
      }
      const table = eager || path === '/src/ui/table-cinema.js' || path.startsWith('/assets/art/pantheon/');
      if (table !== cinema && row.type !== 'Document') return;
    }
    receive(row);
  }) });
  watchHosts(stream(false));
  watch(stream(true), { source: ({ type, request, loaderId }) => {
    const cupRoute = routes.get(loaderId);
    if (type === 'Document') return { mode: new URL(request.url).pathname.replace(/^\/sgstory\//, '/') };
    assert.ok(cupRoute?.key && /^\/(sgstory\/)?tavern\.html$/.test(cupRoute.path), JSON.stringify([cupRoute, request.url]));
    return { mode: '/tavern.html', committed: '/tavern.html', phase: 'table', gameId: cup, routeKey: cupRoute.key };
  } });
  await observeHosts(p);
}
const raw = (p, key) => p.evaluate(k => hostAudit.bytes()[k] ?? null, key);
const isolated = async p => assert.deepEqual(await p.evaluate(() => hostAudit.violations()), []);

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
// Return the sole committing control so held-admission tests can capture
// the actual pending surface (including the selected job) before queuing.
async function opening(p, order, job = 'warrior') {
  const id = 'play-' + order;
  if (directOpen) {
    if (job !== 'warrior') await click(p, 'practice-' + job);
    return id;
  }
  const baseline = await raw(p, TAVERN_KEY);
  await click(p, id);
  await ready(p, control('job-confirm'));
  await click(p, 'job-' + job);
  assert.equal(await raw(p, TAVERN_KEY), baseline);
  assert.equal(await p.evaluate(() => document.querySelector('[data-control="job-confirm"]').dataset.job), job);
  return 'job-confirm';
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
  // Let the newly activated host styles paint before measuring Camp controls.
  await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await p.evaluate(() => document.querySelector('.camp-tavern-badge').textContent.trim()),
    await p.evaluate(() => document.documentElement.lang === 'zh-CN' ? '3 桌开放' : '3 tables'));
  await geometry(p);
  const cards = '.camp-hero-action, .camp-secondary > *, .camp-tavern-badge, .camp-building-grid > *';
  const [hero, outfit, tavern, badge, sandbox] = await rectangles(p, cards);
  const width = (w - 40) / 2, right = width + 24;
  assert.equal(hero[0], 33);
  assert.equal(hero[2], w - 66);
  assert.ok(hero[3] >= 56 && hero[1] > 0 && hero[1] + hero[3] < outfit[1], JSON.stringify({ hero, outfit }));
  assert.deepEqual(outfit, [16, outfit[1], width, 64]);
  assert.deepEqual(tavern, [right, outfit[1], width, 64]);
  assert.deepEqual(sandbox.slice(0, 3), [16, outfit[1] + 72, width]);
  assert.ok(sandbox[3] >= 64);
  assert.deepEqual(badge, [right + 32, tavern[1] + 39.5, badge[2], 18]);
  assert.ok(badge[2] > 0 && badge[1] + badge[3] <= h);
  assert.deepEqual(await p.evaluate(() => {
    const stage = document.querySelector('.camp-stage'), html = document.documentElement;
    const node = document.querySelector('.camp-tavern-badge'), style = getComputedStyle(node);
    const bounds = node.getBoundingClientRect();
    const luminance = color => color.match(/\d+/g).map(n => n / 255)
      .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
      .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
    return [stage.scrollTop, html.scrollHeight - html.clientHeight,
      stage.closest('[data-portal-camp]').getBoundingClientRect().bottom,
      document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + 9) === node,
      (luminance(style.color) + .05) / (luminance(style.backgroundColor) + .05) >= 4.5];
  }), [0, 0, h, true, true]);
  await press(p, '[data-camp-disclosure="buildings"] summary');
  const boxes = await rectangles(p, cards);
  const y = boxes[5][1];
  assert.deepEqual(boxes.slice(5), [0, 1, 2, 3].map(i =>
    [29 + i % 2 * (width - 5), y + Math.floor(i / 2) * 96, width - 13, 88]));
  await geometry(p);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.camp-secondary > :is(.camp-outfitter,.camp-tavern)')].map(card => {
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
  p.sample = { width: w, height: h };
  for (const selector of ['.camp-hero-action', '.camp-tavern'])
    await locked(p, selector, cards);
  assert.deepEqual(await rectangles(p, cards), boxes);
  const reads = await p.evaluate(() => hostAudit.ops.filter(o => o.host === 'worlds' && !o.write).map(o => o.key));
  assert.ok(reads.every(key => key !== TAVERN_KEY && key !== CUSTOM_SAVE_KEY));
  await isolated(p);
  await press(p, '[data-camp-disclosure="buildings"] summary');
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
    hostAudit.seed({ ...entries, [key]: null, 'sgstory.locale.v1': locale });
  }, protectedBytes, locale, TAVERN_KEY);
  for (const [identity, bytes] of [['ready', storyRecord(campaign)[WORLDS_SAVE_KEY]], ['no-traveler', null], ['recovery', 'corrupt']]) {
    await p.evaluate((key, bytes) => hostAudit.seed({ [key]: bytes }), WORLDS_SAVE_KEY, bytes);
    await reload(p, `${camp}[data-portal-camp="${identity}"]`);
    await campGeometry(p, w, h);
    if (identity === 'no-traveler') {
      const before = await p.evaluate(() => hostAudit.bytes());
      await touch(p, control('camp-tavern'));
      await ready(p, lobby);
      await isolated(p);
      await touch(p, '.tavern-header a');
      await ready(p, camp);
      await isolated(p);
      assert.deepEqual(await p.evaluate(() => hostAudit.bytes()), before);
      const scopes = await p.evaluate(() => hostAudit.seals.filter(row => row.phase === 'enter')
        .slice(-3).map(row => row.scope.split('/')[0]));
      assert.deepEqual(scopes, ['worlds', 'tavern', 'worlds']);
      assert.ok(await p.evaluate(key => hostAudit.ops.some(op => op.host === 'tavern' && op.key === key), TAVERN_KEY));
    }
  }
  await p.evaluate((key, bytes) => hostAudit.seed({ [key]: bytes }), WORLDS_SAVE_KEY, protectedBytes[WORLDS_SAVE_KEY]);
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
  const cupRow = await p.evaluate(selector => {
    const card = document.querySelector('[data-control="play-2"]').closest('article');
    return [card.querySelector('h2').textContent, card.querySelector(selector).textContent];
  }, directOpen ? '.tavern-record' : '.tavern-row-best');
  assert.deepEqual(cupRow, directOpen
    ? locale === 'en' ? ['Pantheon Cup Duel', 'Tolerance Lv0 · 0/100 XP'] : ['诸神酒桌 · 塔罗酒诡', '酒量 Lv0 · 0/100 XP']
    : locale === 'en' ? ['Pantheon Cup', 'Best —'] : ['诸神酒桌', '最佳 —']);
  await click(p, 'rules-2');
  assert.doesNotMatch(await p.evaluate(() => document.querySelector('#tavern-sheet').textContent), /Legacy Record|旧版记录/);
  await click(p, 'tavern-close');
  await chooseSeed(p, forgeSeed);
  await step(p, await opening(p, 1));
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
    const afterLanguage = await rectangles(p, controls);
    // W0's localized Return to F20 link is content-sized and right-aligned.
    // Check its anchor in translation and its full box on the return trip.
    if (directOpen && language !== (locale === 'en' ? 'en' : 'zh')) {
      const anchor = ([x, y, width, height]) => [x + width, y, height];
      assert.deepEqual(afterLanguage[0], (await rectangles(p, '.tavern-header a'))[0]);
      assert.deepEqual(anchor(afterLanguage[0]), anchor(beforeLanguage[0]));
      assert.deepEqual(afterLanguage.slice(1), beforeLanguage.slice(1));
      await geometry(p);
    } else assert.deepEqual(afterLanguage, beforeLanguage, 'language preference moved a lobby control');
  }
  assert.equal(await p.evaluate(() => document.querySelector('[data-control="play-2"]').getAttribute('aria-disabled')), 'true');
  await click(p, directOpen ? 'tavern-abandon' : 'leave-1');
  await ready(p, modal);
  await click(p, 'tavern-close');
  assert.equal((await read(p)).revision, 1);
  await click(p, directOpen ? 'tavern-resume' : 'play-1');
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
  await chooseSeed(p, double.seed);
  await step(p, await opening(p, 2, 'rogue'));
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
    const ops = hostAudit.ops.filter(o => o.host === 'tavern');
    const reads = ops.filter(o => !o.write && protectedKey(o.key));
    const writes = ops.filter(o => o.write && (protectedKey(o.key) || o.method === 'clear'));
    const bytes = Object.fromEntries(Object.entries(hostAudit.bytes()).filter(([k]) => protectedKey(k)));
    return { reads, writes, bytes, history: hostAudit.violations() };
  }, protectedKeys);
  assert.deepEqual(probe, { reads: [], writes: [], bytes: protectedBytes, history: [] });
  const before = await raw(p, TAVERN_KEY);
  await click(p, 'settings');
  await touch(p, `${modal} a`);
  await ready(p, `${camp}[data-portal-camp="away"]`);
  await isolated(p);
  await p.command('Page.getNavigationHistory').then(({ currentIndex, entries }) => {
    const target = [entries[currentIndex + 1], entries[currentIndex - 1]]
      .find(e => e && new URL(e.url).pathname === mount + 'tavern.html');
    assert.ok(target);
    return p.command('Page.navigateToHistoryEntry', { entryId: target.id });
  });
  await ready(p, receiptView);
  assert.equal(await raw(p, TAVERN_KEY), before);
  const restored = await p.evaluate(() => window.persistedPages);
  console.log(`Tavern navigation restored with ${restored ? 'BFCache' : 'router or cold read'}`);
  await p.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await ready(p, receiptView);
  assert.equal(await raw(p, TAVERN_KEY), before);
  await navigateTo(p, mount + 'worlds.html#camp', camp);
  await click(p, 'resume-story');
  await ready(p, '.bands[data-phase="combat"]');
  assert.equal(await raw(p, WORLDS_SAVE_KEY), protectedBytes[WORLDS_SAVE_KEY]);
  await navigateTo(p, mount + 'custom.html', '.bands[data-phase="combat"]');
  assert.equal(await raw(p, CUSTOM_SAVE_KEY), protectedBytes[CUSTOM_SAVE_KEY]);
  await isolated(p);
  console.log(`${mount} ${w}×${h} ${locale} passed`);
}

async function saveFixture(p, state) {
  await p.evaluate((key, value) => hostAudit.seed({ [key]: value }),
    TAVERN_KEY, state ? tavernCodec.encode(state) : null);
}

async function races(p, mount) {
  const rival = await browser.newPage(), cold = await browser.newPage();
  await Promise.all([instrument(rival), instrument(cold)]);
  try {
    const path = mount + 'tavern.html';
    await navigateTo(cold, path, lobby);
    await p.command('Page.bringToFront');
    const openFixture = async (state, hash = '#table') => {
      // Retire the old table before publishing a different fixture. Its
      // storage listener can otherwise canonicalize #table during the reload.
      for (const tab of [p, rival]) {
        await navigate(tab, 'about:blank');
        await tab.until(() => location.href === 'about:blank');
      }
      await saveFixture(cold, state);
      await navigateTo(p, path + hash, hash ? tableView : lobby);
      await navigateTo(rival, path, lobby);
    };
    const readView = player => player.evaluate(() => ({
      board: document.querySelector('.minigame-scene')?.innerHTML,
      live: document.querySelector('.tavern-live')?.textContent,
    }));
    const hold = async (id, expected, prior) => {
      // Keep the writer's storage write unconfirmed while a fresh reader
      // attempts to load the same slot and the lobby consumes a storage event.
      await reload(p, prior);
      if (id === 'play-1') id = await opening(p, 1);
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
      await isolated(tab);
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
    // Force a document boundary here. Router clicks stay in this document.
    await p.evaluate(sel => location.assign(document.querySelector(sel).href), `${modal} a`);
    await ready(p, camp);
    await instrument(writer);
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
    await isolated(p); await isolated(writer);
    console.log(`${mount} true BFCache restore masked the old board during a concurrent commit`);
  } finally { await writer.closePage(); }
}

try {
  const page = await browser.newPage();
  await instrument(page);
  if (!racesOnly && !cacheOnly) for (const [w, h] of [[350, 740], [360, 640], [390, 844]]) for (const locale of ['en', 'zh-CN']) {
    await cell(page, w, h, locale, locale === 'en' ? '/' : '/sgstory/');
  }
  if (cacheOnly) for (const mount of ['/', '/sgstory/']) await cachedHistory(page, mount);
  if (!auditOnly && !cacheOnly) {
    if (racesOnly) {
      await navigateTo(page, '/tavern.html', lobby);
      await step(page, await opening(page, 1)); // Establish the native store before holding admission.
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
