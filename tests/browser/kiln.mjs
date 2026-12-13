// CHROMIUM_BIN=/path/to/chromium node tests/browser/kiln.mjs [/external/screenshots]
import assert from 'node:assert/strict';
import { mkdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns, ready, reload } from './r3-races.mjs';
import { historicalCombat, historicSaves } from '../fixtures/compat.js';
import { legacyKilnExchange, legacyKilnSave, nextStarterAction } from '../fixtures/kiln.js';
import { createKiln, dispatchKiln, resolveVerb } from '../../src/engine/kiln-contract.js';
import { CARGO } from '../../src/worlds/kiln-contract-data.js';
import { KILN_SAVE_KEY, kilnCodec } from '../../src/ui/kiln-storage.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { kilnTranslator } from '../../src/ui/kiln-copy.js';
import { describeConnectionPreview } from '../../src/ui/viewmodel.js';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const out = process.argv[2] && resolve(process.argv[2]);
const outsideRepo = path => {
  const rel = relative(repo, path);
  assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), 'Screenshots must be outside the checkout');
};
if (out) {
  outsideRepo(out);
  await mkdir(out, { recursive: true });
  outsideRepo(await realpath(out));
}

const shared = ['/assets/icon.svg', '/src/ui/styles/main.css',
  '/src/ui/styles/lifecycle.css', '/src/ui/styles/context.css',
  ...'asset-url legacy-shell context-model context-view mount-scope offline-run cache-protocol presentation-life release-client release-schema version-probe release-panel'
    .split(' ').map(name => '/src/ui/' + name + '.js'),
  ...[
    ['engine', 'combat effects rng run serialize topology types'],
    ['worlds', 'affliction-cards builders floor20-base floor21-kiln floor22-marsh floor23-spire hero-rogue hero-warrior heroes index starter'],
    ['ui', 'combat-impact combat-impact-view feedback i18n interaction storage viewmodel'],
    ['ui/components', 'inspector outcome primitives screens'],
  ].flatMap(([dir, names]) => names.split(' ').map(name => `/src/${dir}/${name}.js`)),
  ...['worlds/f20-base', 'worlds/f21-kiln', 'heroes/warrior', 'heroes/rogue', 'cards/strike', 'cards/defend',
    'cards/breaching-blow', 'cards/neutralize', 'cards/smoke-step'].map(name => `/assets/art/${name}.webp`),
];
const kilnPaths = new Set([...shared, '/kiln.html', '/manifest.webmanifest', '/src/ui/styles/kiln.css', '/src/ui/styles/worlds.css', '/src/engine/kiln-contract.js',
  '/src/engine/kiln-serialize.js', '/src/worlds/kiln-contract-data.js', '/src/ui/overlay-arrow.js',
  ...['app', 'view', 'copy', 'storage'].map(name => `/src/ui/kiln-${name}.js`),
  ...['enemies/slag-runner', 'enemies/valve-keeper', 'enemies/piston-colossus',
    'cards/brass-brace', 'cards/forge-tonic', 'cards/grit', 'cards/opening', 'cards/hold-fast',
    'cards/flash-boiler', 'cards/second-wind', 'cards/bellows-stance', 'relics/safety-valve']
    .map(name => `/assets/art/${name}.webp`)]);
const classicPaths = new Set([...shared, '/classic.html', '/manifest.webmanifest',
  ...['app', 'drawer', 'outcome-view', 'overlay-arrow', 'session', 'components/details', 'components/settings']
    .map(name => `/src/ui/${name}.js`),
  ...['enemies/slag-runner', 'enemies/clinker-red', 'enemies/clinker-ochre', 'enemies/furnace-warden',
    'enemies/valve-keeper', 'enemies/piston-colossus', 'cards/kiln-brand', 'relics/lodged-rivet', 'relics/safety-valve',
    'relics/emberspoon'].map(name => `/assets/art/${name}.webp`)]);
let requests = 0;
function watchNetwork(page) {
  const documents = new Map();
  page.on('Network.requestWillBeSent', ({ request, type, loaderId, documentURL }) => {
    const origin = new URL(page.url).origin;
    const url = new URL(request.url);
    if (type === 'Document') documents.set(loaderId, url.pathname);
    const documentPath = documents.get(loaderId) ?? new URL(documentURL).pathname;
    const allow = documentPath === '/kiln.html' ? kilnPaths : classicPaths;
    assert.ok(url.origin === origin && !url.search && !url.hash && request.method === 'GET' && allow.has(url.pathname),
      `Unexpected ${documentPath} request: ${request.method} ${request.url}`);
    requests++;
  });
  page.on('Network.loadingFailed', ({ blockedReason }) => assert.equal(blockedReason, undefined));
}

const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { profileDir: out, touchPoints: 2 });
const control = id => `[data-control="${id}"]`;
const target = id => `[data-target-id="${id}"]`;
const card = id => `[data-card-id="${id}"]`;
const raw = (page, key = KILN_SAVE_KEY) => page.evaluate(key => (window.nativeGetItem ?? Storage.prototype.getItem).call(localStorage, key), key);
const load = async page => kilnCodec.decode(await raw(page)).run.state;
const content = (page, sel) => page.evaluate(sel => document.querySelector(sel)?.textContent.trim(), sel);
const modal = '.kiln-sheet[open]';
const action = async (p, id) => { await p.tap(control(id)); await p.settled(); };
const close = p => action(p, 'close-kiln-sheet');
const go = (p, path) => p.command('Page.navigate', { url: new URL(path, p.url).href });
const publicLinks = p => p.evaluate(() => [...document.querySelectorAll('.hud nav a, .kiln-sheet[open] nav a, .world-contracts a')]
  .map(a => [a.getAttribute('href'), a.textContent.trim(), a.hasAttribute('aria-current')]));
const verifyLinks = async (p, locale, pairs = 1) => assert.deepEqual(await publicLinks(p), Array.from({ length: pairs }, () => [
  ['./worlds.html', locale === 'zh' ? '故事模式' : 'Story Mode', false],
  ['./custom.html', locale === 'zh' ? '自定义模式' : 'Custom Mode', false],
]).flat());
const select = async (p, id, entity) => { await p.tap(card(id)); await p.tap(target(entity)); };
const apply = (s, action) => dispatchKiln(s, { contractId: s.contractId, revision: s.revision, ...action });
const use = (s, id, entity = null, pick) => dispatchKiln(s, resolveVerb(s, id, entity, pick).command);
const exchangeStart = options => use(createKiln(options), 'landingPass');
const gateBeforeReceipt = state => {
  for (const id of ['leave', 'retreat', 'returnKiln', 'leave']) state = use(state, id);
  return state;
};
const installKilnSave = (p, bytes, locale) => p.evaluate((key, raw, lang, locale) => {
  localStorage.setItem(key, raw);
  localStorage.setItem(lang, locale);
}, KILN_SAVE_KEY, bytes, LOCALE_KEY, locale);
const waitSheet = async (p, name) => {
  await p.until(name => document.querySelector('.kiln-sheet[open]')?.dataset.sheet === name, name);
  await arrowHidden(p);
};
const shot = async (p, name) => {
  if (!out) return;
  await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode()));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await p.shot(join(out, `${name}.png`));
};

async function instrumentation(page, withoutIDB = false) {
  const source = (noIDB => {
    const attempts = window.slotAttempts = [];
    for (const key of ['getItem', 'setItem', 'removeItem']) {
      const native = Storage.prototype[key];
      if (key === 'getItem') window.nativeGetItem = native;
      Storage.prototype[key] = function (id, ...args) {
        attempts.push([`storage:${key}`, id]);
        return native.call(this, id, ...args);
      };
    }
    for (const key of ['get', 'put', 'delete']) {
      const native = IDBObjectStore.prototype[key];
      if (key === 'get') window.nativeIDBGet = native;
      IDBObjectStore.prototype[key] = function (...args) {
        attempts.push([`idb:${key}`, args[key === 'put' ? 1 : 0]]);
        return native.apply(this, args);
      };
    }
    if (noIDB) IDBFactory.prototype.open = () => { throw Error('IndexedDB disabled for this tab'); };
    const observer = new MutationObserver(() => {
      const bands = document.querySelector('.bands');
      if (!bands?.children.length) return;
      window.firstFrame = { phase: bands.dataset.phase, text: bands.innerText, lang: document.documentElement.lang,
        foes: [...bands.querySelectorAll('.actor.enemy .vitals')].map(v => v.textContent.trim()) };
      observer.disconnect();
    });
    observer.observe(document, { subtree: true, childList: true });
  }).toString();
  await page.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${source})(${withoutIDB})` });
}
function meta(page, key) {
  return page.evaluate(key => new Promise((done, fail) => {
    const open = indexedDB.open('sgstory.save-coordinator', 1);
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const store = db.transaction('slots').objectStore('slots');
      const req = window.nativeIDBGet.call(store, key);
      req.onsuccess = () => { done(req.result); db.close(); };
      req.onerror = () => fail(req.error);
    };
  }), key);
}
async function isolated(page, otherKey, savedRaw, savedMeta) {
  assert.deepEqual(await page.evaluate(key => window.slotAttempts.filter(([, id]) => id === key), otherKey), []);
  assert.equal(await raw(page, otherKey), savedRaw);
  assert.deepEqual(await meta(page, otherKey), savedMeta);
}
const firstFrame = async (p, phase, locale) => {
  await p.until(() => !!window.firstFrame);
  const frame = await p.evaluate(() => window.firstFrame);
  assert.equal(frame.phase, phase);
  assert.equal(frame.lang, locale === 'zh' ? 'zh-CN' : 'en');
  return frame;
};
const noEnglish = async (p, locale) => {
  if (locale !== 'zh') return;
  const copy = await p.evaluate(() => {
    const nodes = [...document.querySelectorAll('.bands, dialog[open], .notice')];
    return nodes.map(node => [node.innerText, ...[...node.querySelectorAll('[aria-label], [aria-description], [title]')]
      .map(el => ['aria-label', 'aria-description', 'title'].map(k => el.getAttribute(k)).join(' '))].join(' ')).join(' ');
  });
  assert.doesNotMatch(copy.replace(/\bEnglish\b|\bEN\b/g, ''), /[a-z]{2}/i);
};
const point = (p, selector, id = 0) => p.evaluate((sel, id) => {
  const r = document.querySelector(sel).getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2, id };
}, selector, id);
const touch = (p, type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
const rects = p => p.evaluate(() => [...document.querySelectorAll(
  '.bands [data-card-id], .bands [data-target-id], .bands .hand, .bands [data-testid="hand"], .kiln-verb-pages, .kiln-forecast, [data-kiln-fixed]')]
  .map(el => { const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height]; }));
const arrowHidden = p => p.until(() =>
  getComputedStyle(document.querySelector('.targeting-arrow')).visibility === 'hidden' &&
  document.querySelector('[data-line-preview]').hidden);

async function assertDragging(p, id, dest, { entity, line, tone, delta } = {}) {
  await p.until(() => getComputedStyle(document.querySelector('svg.targeting-arrow')).visibility === 'visible');
  const visual = await p.evaluate((cardSel, targetSel, { x, y }) => {
    const svg = document.querySelector('svg.targeting-arrow');
    const lock = svg.querySelector('.arrow-lock');
    const pill = document.querySelector('[data-line-preview]');
    const tile = document.querySelector(cardSel);
    const actor = document.querySelector(targetSel);
    const badge = actor?.querySelector('[data-preview]');
    const ghost = actor?.querySelector('[data-hp-ghost]');
    const prompt = document.querySelector('.armed-prompt');
    const center = node => { const r = node.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
    const { left, right, top, bottom } = pill.getBoundingClientRect();
    const bounds = svg.getBoundingClientRect();
    const [tx, ty] = actor ? center(actor) : [x, y];
    const [ox, oy] = center(tile);
    return {
      visibility: getComputedStyle(svg).visibility, lock: lock.style.visibility,
      path: svg.querySelector('.arrow-curve').getAttribute('d'),
      stroke: getComputedStyle(svg.querySelector('.arrow-curve')).stroke,
      from: [ox - bounds.left, oy - bounds.top],
      to: [tx - bounds.left, ty - bounds.top],
      overlay: [svg, pill].every(node => node.getAttribute('aria-hidden') === 'true' && getComputedStyle(node).pointerEvents === 'none'),
      pillHidden: pill.hidden, pillBox: [left, right, top, bottom], thumb: [x, y], line: pill.textContent, tone: pill.dataset.tone,
      lang: document.documentElement.lang, screen: [innerWidth, innerHeight, bounds.width, document.querySelector('.stage').getBoundingClientRect().right],
      insideViewport: left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight,
      clearsThumb: right <= x - 26 || left >= x + 26 || bottom <= y - 26 || top >= y + 26,
      card: [tile.dataset.cardState, tile.dataset.armed, tile.getAttribute('aria-pressed')],
      target: actor && [actor.dataset.dropState, actor.dataset.kilnDrop],
      prompt: prompt && !prompt.hidden,
      dock: !!document.querySelector('.forecast-dock:not([hidden])'),
      badge: badge && [badge.hidden, actor.hasAttribute('data-forecast'), badge.textContent, badge.title, badge.dataset.tone],
      ghost: ghost && [ghost.hidden, ghost.style.getPropertyValue('--hp-after'), ghost.style.getPropertyValue('--hp-loss'), ghost.dataset.tone],
      maxHp: Number(ghost?.dataset.maxHp),
    };
  }, card(id), target(entity), dest);
  assert.equal(visual.visibility, 'visible');
  assert.ok(visual.overlay);
  assert.match(visual.path, /^M .+ C .+/);
  assert.equal(visual.stroke, 'rgb(255, 219, 133)');
  assert.ok(visual.path.startsWith(`M ${visual.from.join(' ')} C `));
  // Chrome reports fractional touch samples with device-coordinate rounding.
  const end = visual.path.split(', ').at(-1).split(' ').map(Number);
  assert.ok(end.every((value, i) => Math.abs(value - visual.to[i]) <= 1), 'curve ends at the target or live pointer');
  assert.equal(visual.lock, entity ? 'inherit' : 'hidden');
  assert.deepEqual(visual.card, entity ? ['armed', 'true', 'true'] : ['dragging', null, 'true']);
  assert.equal(visual.pillHidden, !entity);
  assert.equal(visual.dock, false);
  if (entity) {
    assert.deepEqual(visual.target, ['active', 'active']);
    assert.ok(visual.line && visual.insideViewport && visual.clearsThumb, `inline preview is visible and clear of the thumb: ${JSON.stringify(visual)}`);
    assert.deepEqual([visual.line, visual.tone], [line, tone]);
    if (visual.lang === 'zh-CN') assert.doesNotMatch(visual.line, /[a-z]/i);
  }
  if (delta) {
    assert.equal(visual.prompt, true);
    assert.deepEqual(visual.badge, [false, true, delta.badgeText.split(' · ')[0], delta.badgeText, delta.tone]);
    assert.deepEqual(visual.ghost, delta.hpBefore === delta.hpAfter ? [true, '', '', null] : [
      false, `${delta.hpAfter / visual.maxHp * 100}%`, `${(delta.hpBefore - delta.hpAfter) / visual.maxHp * 100}%`, delta.tone,
    ]);
  }
}
async function drag(p, id, dest, { screenshot, preview, cancel = false, ...visual } = {}) {
  const before = await rects(p);
  await touch(p, 'touchStart', await point(p, card(id)));
  await touch(p, 'touchMove', dest);
  if (preview) await p.until(msg => document.querySelector('.kiln-forecast').textContent === msg, preview);
  await assertDragging(p, id, dest, visual);
  assert.deepEqual(await rects(p), before, 'literal 0.00px unrounded pre-release shift');
  if (screenshot) await shot(p, screenshot);
  await touch(p, cancel ? 'touchCancel' : 'touchEnd');
  await arrowHidden(p);
}
const noModal = p => p.evaluate(sel => !document.querySelector(sel), modal);
const unchanged = async (p, old) => { await p.settled(); assert.equal(await raw(p), old); };

async function embark(page, heroId) {
  await page.evaluate(() => {
    const input = document.querySelector('#kiln-seed');
    input.value = '73';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await action(page, `embark-${heroId}`);
  await ready(page, 'landing');
  const s = await load(page);
  assert.equal(s.routeRevision, 2);
  assert.equal(s.heroId, heroId);
  assert.equal(s.player.gold, 99);
}

async function fight(page) {
  let s = await load(page);
  for (let i = 0; s.phase === 'combat' && i < 100; i++) {
    const a = nextStarterAction(s);
    if (a.type === 'END_TURN') await action(page, 'end-turn');
    else await select(page, a.cardInstanceId, a.targetId);
    const next = dispatchKiln(s, { ...a, contractId: s.contractId, revision: s.revision });
    await ready(page, next.phase);
    s = await load(page);
    assert.deepEqual(s, next);
  }
  assert.equal(s.phase, 'reward');
  return s;
}

const base = historicSaves.find(entry => entry.file === '36877d20-warrior-base.json');
async function matrix(page, width, height, locale, heroId) {
  const t = kilnTranslator(locale);
  const line = (verb, entity, cost) => `${t(verb)} → ${t(entity)}${cost ? ` · ${locale === 'zh' ? `${cost}金币` : `${cost}g`}` : ''}`;
  const prefix = `${locale}-${width}x${height}`;
  const photo = name => heroId === 'warrior' && width === 390 ? `${prefix}-${name}` : undefined;
  const snap = async name => { const png = photo(name); if (png) await shot(page, png); };
  await page.command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
  await go(page, '/classic.html');
  await page.until(() => !!window.firstFrame);
  await page.evaluate((classic, kiln, lang, raw, locale) => {
    localStorage.setItem(classic, raw);
    localStorage.removeItem(kiln);
    localStorage.setItem(lang, locale);
  }, SAVE_KEY, KILN_SAVE_KEY, LOCALE_KEY, base.raw, locale);
  await reload(page, 'base');
  await firstFrame(page, 'base', locale);
  await verifyLinks(page, locale);
  const sizing = await page.evaluate(() => {
    const b = document.querySelector('.bands');
    const [hud, stage] = b.children;
    const content = stage.querySelector('.stage-content');
    return { stage: stage.getBoundingClientRect().height, expected: Math.min(224, Math.max(170,
      (b.getBoundingClientRect().height - hud.getBoundingClientRect().height) * .28)),
    clipping: content.scrollHeight - content.clientHeight, overflow: content.scrollWidth - content.clientWidth };
  });
  assert.ok(Math.abs(sizing.stage - sizing.expected) < 1 / 32);
  assert.deepEqual([sizing.clipping, sizing.overflow], [0, 0]);
  const classic = await raw(page, SAVE_KEY);
  const classicMeta = await meta(page, SAVE_KEY);
  assert.ok(classicMeta.generation);
  await go(page, '/kiln.html');
  await ready(page, 'brief');
  await firstFrame(page, 'brief', locale);
  await verifyLinks(page, locale, 2);
  await page.tap(control('settings'));
  await waitSheet(page, 'kiln-settings');
  await verifyLinks(page, locale, 3);
  await close(page);
  await noEnglish(page, locale);
  await embark(page, heroId);
  await snap('landing');
  await noEnglish(page, locale);
  await isolated(page, SAVE_KEY, classic, classicMeta);
  await reload(page, 'landing');
  await firstFrame(page, 'landing', locale);
  await drag(page, 'landingFight', await point(page, target('slag-runner')), {
    entity: 'slag-runner', line: line('landingFight', 'slagRunner'), tone: 'danger', cancel: true,
  });
  await action(page, 'landingPass');
  await reload(page, 'exchange');
  await firstFrame(page, 'exchange', locale);
  assert.equal(await page.evaluate(() => location.pathname), '/kiln.html');
  const initial = await raw(page);
  await page.tap(target('merchant'));
  await waitSheet(page, 'entity');
  await close(page);
  const merchant = await point(page, target('merchant'));
  await drag(page, 'trade', merchant, {
    entity: 'merchant', line: line('trade', 'forgeMerchant', 30), tone: 'neutral',
    preview: t('tradeForecast', 30), screenshot: photo('verb-drag-trade'),
  });
  await waitSheet(page, 'trade');
  await noEnglish(page, locale);
  await close(page);
  await unchanged(page, initial);
  await select(page, 'commission', 'runesmith');
  await waitSheet(page, 'commission');
  await action(page, 'pick-card-1');
  assert.match(await content(page, '[data-testid="upgrade-preview"]'), /→/);
  await noEnglish(page, locale);
  await close(page);
  await unchanged(page, initial);

  const start = await point(page, card('rob'));
  await drag(page, 'rob', { ...start, y: start.y - 56 });
  assert.ok(await noModal(page));
  await drag(page, 'rob', await point(page, control('settings')));
  assert.ok(await noModal(page));
  await touch(page, 'touchStart', start);
  await touch(page, 'touchMove', merchant);
  const robRect = await rects(page);
  await assertDragging(page, 'rob', merchant, { entity: 'merchant', line: line('rob', 'forgeMerchant'), tone: 'danger' });
  await touch(page, 'touchStart', merchant, { ...merchant, id: 1, x: merchant.x + 10 });
  await arrowHidden(page);
  await touch(page, 'touchEnd');
  assert.deepEqual(await rects(page), robRect);
  assert.ok(await noModal(page));
  await unchanged(page, initial);

  await select(page, 'rob', 'merchant');
  await waitSheet(page, 'rob');
  assert.equal(await content(page, `${modal} p`), t('robForecast', 0));
  await noEnglish(page, locale);
  await close(page);
  await unchanged(page, initial);
  await drag(page, 'rob', merchant, {
    entity: 'merchant', line: line('rob', 'forgeMerchant'), tone: 'danger',
    preview: t('robForecast', 0), screenshot: photo('verb-drag-rob'),
  });
  await waitSheet(page, 'rob');
  await unchanged(page, initial);
  await action(page, 'confirm-verb');
  await ready(page, 'combat');
  const combat = await load(page);
  assert.equal(combat.forgeOutlaw, true);
  assert.equal(combat.revision, 2);
  assert.deepEqual(combat.combat.enemies.map(e => e.hp), [24, 28]);
  await reload(page, 'combat');
  const frame = await firstFrame(page, 'combat', locale);
  assert.match(frame.foes.join(' '), /24\/24.*28\/28/);
  assert.deepEqual(await load(page), combat);
  assert.equal(await page.evaluate(() => document.querySelector('.energy').dataset.energyState), 'ready');
  await noEnglish(page, locale);
  const defend = combat.combat.hand.find(c => c.cardId === 'defend').id;
  const defendPreview = describeConnectionPreview(combat, defend, 'player', locale);
  await drag(page, defend, await point(page, target('player')), {
    entity: 'player', line: defendPreview.lineText, tone: defendPreview.tone,
    delta: defendPreview.targetDeltas.player, cancel: true,
  });
  await page.tap(card(defend));
  assert.equal(await page.evaluate(sel => document.querySelector(sel).dataset.cardState, card(defend)), 'selected');
  assert.equal(await page.evaluate(() => document.querySelector('.toolbar-summary').hidden), false);
  await action(page, 'details');
  await waitSheet(page, 'details');
  await noEnglish(page, locale);
  await close(page);

  const strike = combat.combat.hand.find(c => c.cardId === 'strike').id;
  const guard = combat.combat.enemies.find(e => e.definition.id === 'hearth-guard').id;
  const strikePreview = describeConnectionPreview(combat, strike, guard, locale);
  const delta = strikePreview.targetDeltas[guard];
  assert.ok(delta.hpAfter < delta.hpBefore);
  await drag(page, strike, await point(page, target(guard)), {
    entity: guard, line: strikePreview.lineText, tone: strikePreview.tone, delta,
    screenshot: photo('combat-drag-strike'),
  });
  await ready(page, 'combat');
  assert.equal((await load(page)).revision, 3);
  const reward = await fight(page);
  await reload(page, 'reward');
  await firstFrame(page, 'reward', locale);
  assert.deepEqual(await load(page), reward);
  await noEnglish(page, locale);
  await action(page, 'claim');
  await ready(page, 'exchange');
  await reload(page, 'exchange');
  const claimed = await load(page);
  assert.deepEqual([claimed.player.gold, claimed.cargo.status, claimed.relics.length, claimed.pendingReward], [111, 'carried', 0, null]);
  assert.deepEqual(claimed.deck, combat.deck);
  assert.ok((await firstFrame(page, 'exchange', locale)).text.includes(t('smithRefusal')));
  await select(page, 'commission', 'runesmith');
  assert.ok(await noModal(page));
  assert.equal(await content(page, '.kiln-forecast'), t('outlawRefusal'));
  await noEnglish(page, locale);
  await assertItemsCount(page, locale, 1);
  await assertCardsOnly(page, 'deck', locale);
  await action(page, 'items');
  assert.equal(await content(page, `${cargoTile} .type-pill`), t('cargo'));
  await closeInspector(page);
  await action(page, 'leave');
  await ready(page, 'gate');
  await action(page, 'retreat');
  await ready(page, 'interlude');
  assert.match(await content(page, '[data-testid="interlude-report"]'), new RegExp(t('reliefReport').slice(0, -1)));
  assert.equal((await load(page)).cargo.status, 'forfeited');
  await noEnglish(page, locale);
  await action(page, 'returnKiln');
  await reload(page, 'exchange');
  await firstFrame(page, 'exchange', locale);
  assert.ok(await content(page, target('relief-hearth-guard')));
  assert.equal(await content(page, target('hearth-guard')), undefined);
  await select(page, 'commission', 'runesmith');
  assert.equal(await content(page, '.kiln-forecast'), t('outlawRefusal'));
  await noEnglish(page, locale);
  await snap('v2-outlaw-guard');
  await action(page, 'withdraw');
  await ready(page, 'gate');
  await action(page, 'gateExit');
  await ready(page, 'terminal');
  await noEnglish(page, locale);
  assert.deepEqual([(await load(page)).receipt.outcome, (await load(page)).receipt.forgeOutlaw], ['success', true]);
  await isolated(page, SAVE_KEY, classic, classicMeta);

  const terminal = await raw(page);
  const kilnMeta = await meta(page, KILN_SAVE_KEY);
  await go(page, '/classic.html');
  await ready(page, 'base');
  await isolated(page, KILN_SAVE_KEY, terminal, kilnMeta);
  await page.evaluate((key, value) => localStorage.setItem(key, value), SAVE_KEY, historicalCombat.raw);
  await reload(page, 'combat');
  await action(page, 'end-turn');
  assert.notEqual(await raw(page, SAVE_KEY), historicalCombat.raw);
  await isolated(page, KILN_SAVE_KEY, terminal, kilnMeta);
  await reload(page, 'combat');
  await isolated(page, KILN_SAVE_KEY, terminal, kilnMeta);
  await go(page, '/kiln.html');
  await ready(page, 'terminal');
  await action(page, 'new-contract');
  await ready(page, 'brief');
  await unchanged(page, terminal);
  const classicAfter = await raw(page, SAVE_KEY);
  const classicAfterMeta = await meta(page, SAVE_KEY);
  await embark(page, heroId);
  await action(page, 'landingPass');
  await select(page, 'trade', 'merchant');
  await waitSheet(page, 'trade');
  await action(page, 'confirm-verb');
  assert.equal((await load(page)).player.gold, 69);
  await select(page, 'rob', 'merchant');
  assert.ok(await noModal(page));
  assert.equal(await content(page, '.kiln-forecast'), t('coreSold'));
  await action(page, 'leave');
  await reload(page, 'gate');
  await firstFrame(page, 'gate', locale);
  const keeper = target('valve-keeper');
  const keeperArt = await page.evaluate(sel => document.querySelector(`${sel} img`).getAttribute('src'), keeper);
  await noEnglish(page, locale);
  await snap('gate');
  await drag(page, 'pay', await point(page, keeper), {
    entity: 'valve-keeper', line: line('payVerb', 'valveKeeper', 12), tone: 'neutral', preview: t('payForecast', 12),
  });
  await ready(page, 'foundry');
  assert.deepEqual([(await load(page)).player.gold, (await load(page)).valveKeeper], [57, 'present']);
  const beforePledge = await raw(page);
  const pledgeStart = await point(page, card('pledge'));
  await drag(page, 'pledge', { ...pledgeStart, y: pledgeStart.y - 56 });
  assert.ok(await noModal(page), '56px alone cannot pledge');
  await drag(page, 'pledge', await point(page, control('settings')));
  assert.ok(await noModal(page));
  await unchanged(page, beforePledge);
  const colossus = target('piston-colossus');
  await select(page, 'pledge', 'piston-colossus');
  await waitSheet(page, 'pledge');
  assert.equal(await content(page, `${modal} p`), t('pledgeForecast', 50));
  await noEnglish(page, locale);
  await snap('pledge-confirm');
  await close(page);
  await unchanged(page, beforePledge);
  await drag(page, 'pledge', await point(page, colossus), {
    entity: 'piston-colossus', line: line('pledge', 'pistonColossus', 50), tone: 'danger', preview: t('pledgeForecast', 50),
  });
  await waitSheet(page, 'pledge');
  await unchanged(page, beforePledge);
  await action(page, 'confirm-verb');
  await reload(page, 'interlude');
  const report = await firstFrame(page, 'interlude', locale);
  for (const key of ['keeperPresent', 'active', 'kiln', 'lawful', 'doorsBarred']) assert.ok(report.text.includes(t(key)));
  await noEnglish(page, locale);
  await snap('interlude');
  assert.deepEqual([(await load(page)).player.gold, (await load(page)).cargo.status], [7, 'surrendered']);
  assert.equal(await page.evaluate(sel => document.querySelector(sel).disabled, control('rest')), true);
  await action(page, 'returnKiln');
  await reload(page, 'exchange');
  await firstFrame(page, 'exchange', locale);
  assert.equal(await content(page, '[data-testid="doors-barred"]'), t('doorsBarred'));
  assert.equal(await content(page, target('runesmith')), undefined);
  await noEnglish(page, locale);
  await action(page, 'leave');
  await reload(page, 'gate');
  await firstFrame(page, 'gate', locale);
  assert.equal(await page.evaluate(sel => document.querySelector(`${sel} img`).getAttribute('src'), keeper), keeperArt);
  assert.equal((await load(page)).valveKeeper, 'present');
  await noEnglish(page, locale);
  await snap('v2-keeper-supplies');
  const supply = heroId === 'warrior' ? 'brass-brace' : 'forge-tonic';
  await select(page, supply, 'valve-keeper');
  await page.settled();
  assert.equal((await load(page)).deck.at(-1).cardId, supply);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.kiln-verbs button')]
    .every(btn => btn.getAttribute('aria-disabled') === 'true')), true);
  await action(page, 'deck');
  await noEnglish(page, locale);
  await page.tap('.inspector [data-testid="close-drawer"]');
  await action(page, 'gateExit');
  await ready(page, 'terminal');
  const complete = await raw(page);
  const receipt = (await load(page)).receipt;
  assert.deepEqual([receipt.worldOutcome, receipt.outcome, receipt.visits, receipt.finalGold], ['pledged', 'success', 2, 7]);
  await reload(page, 'terminal');
  assert.ok((await firstFrame(page, 'terminal', locale)).text.includes(t('contractReceipt')));
  await unchanged(page, complete);
  assert.equal(await content(page, control('returnKiln')), undefined);
  await noEnglish(page, locale);
  await snap('receipt');
  await isolated(page, SAVE_KEY, classicAfter, classicAfterMeta);
  assert.deepEqual(page.errors, []);
  console.log(`${prefix} ${heroId}: isolation, room/combat drag arrow and previews, 0.00px pre-release shift, outlaw relief post, paid Gate → Pledge → living Keeper → receipt passed.`);
}

async function race(kind, width, height, locale, heroId) {
  const pages = [await browser.newPage(), await browser.newPage()];
  const [winner, loser] = heroId === 'rogue' ? pages.toReversed() : pages;
  const interrupted = kind !== 'commit';
  try {
    for (const p of pages) {
      watchNetwork(p);
      await p.command('Emulation.setFocusEmulationEnabled', { enabled: true });
      await p.command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
      await go(p, '/kiln.html');
      await p.until(() => document.querySelector('.bands'));
    }
    let start = exchangeStart({ seed: '73', heroId });
    if (kind === 'close') start = gateBeforeReceipt(start);
    if (kind === 'abort') {
      start = dispatchKiln(start, resolveVerb(start, 'rob', 'merchant').command);
      while (start.combat) start = dispatchKiln(start, { ...nextStarterAction(start), contractId: start.contractId, revision: start.revision });
      assert.equal(start.phase, 'reward');
    }
    const baseline = kilnCodec.encode(start);
    await installKilnSave(winner, baseline, locale);
    for (const p of pages) {
      await reload(p, start.phase);
      assert.equal(await p.evaluate(() => document.documentElement.lang), locale === 'zh' ? 'zh-CN' : 'en');
    }
    if (kind === 'commit') {
      await select(winner, 'rob', 'merchant');
      await select(loser, 'trade', 'merchant');
      await waitSheet(winner, 'rob');
      await waitSheet(loser, 'trade');
    }
    await holdAdmission(loser);
    for (const p of pages) await observeTurns(p, interrupted && p === winner, KILN_SAVE_KEY);
    const trigger = control({ commit: 'confirm-verb', abort: 'claim', close: 'gateExit' }[kind]);
    for (const p of [winner, loser]) {
      await p.tap(trigger);
      await p.until(() => window.race.queued === 1 && document.querySelector('#game[data-save-pending]'));
    }
    assert.equal(await raw(winner), baseline);
    await winner.tap(trigger);
    assert.equal(await winner.evaluate(() => window.race.queued), 1);
    await loser.evaluate(() => { window.releaseAdmission = true; });
    if (interrupted) {
      await winner.until(() => window.race.writes.length === 1);
      assert.notEqual(await raw(winner), baseline);
      for (const p of pages) {
        assert.equal(await p.evaluate(() => document.querySelector('.bands').dataset.phase), start.phase);
        assert.ok(await p.evaluate(() => document.querySelector('#game[data-save-pending]')));
      }
    } else await ready(winner, 'combat');
    const written = await raw(winner);
    assert.deepEqual(await winner.evaluate(() => window.race.writes), [written]);
    const staged = interrupted && await winner.evaluate(() => [race.beforeMeta, race.afterMeta]);
    if (kind === 'close') await winner.closePage(); // Simulate a writer disappearing after setItem.
    else if (kind === 'abort') {
      await winner.evaluate(() => window.race.tx.abort());
      await winner.until(() => document.querySelector('.save-conflict[open]'));
    }
    await loser.until(() => document.querySelector('.save-conflict[open]'));
    assert.equal(await content(loser, '.save-conflict h2'), kilnTranslator(locale)('saveConflictTitle'));
    assert.equal(await loser.evaluate(() => document.querySelector('.bands').dataset.phase), start.phase);
    assert.deepEqual(await loser.evaluate(() => window.race.writes), []);
    if (interrupted) {
      const reconciled = await loser.evaluate(() => [race.beforeMeta, race.afterMeta]);
      assert.deepEqual(reconciled, staged, 'the loser reconciles metadata without publishing or replaying');
    }

    const phase = { commit: 'combat', abort: 'exchange', close: 'terminal' }[kind];
    await reload(loser, phase, true);
    assert.equal(await raw(loser), written);
    const restored = await load(loser);
    const expected = kind === 'commit' ? use(start, 'rob', 'merchant') :
      kind === 'abort' ? apply(start, { type: 'CLAIM_REWARD' }) : use(start, 'gateExit');
    assert.deepEqual(restored, expected);
    if (kind === 'close') assert.equal(restored.receipt.outcome, 'success');
    for (const p of pages) assert.deepEqual(p.errors, []);
  } finally {
    for (const p of pages) await p.closePage();
  }
}

async function unavailable(width, height, locale, heroId) {
  const p = await browser.newPage();
  try {
    watchNetwork(p);
    await p.command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    await instrumentation(p, true);
    await go(p, '/kiln.html');
    await p.until(() => !!window.firstFrame);
    await installKilnSave(p, kilnCodec.encode(gateBeforeReceipt(exchangeStart({ heroId }))), locale);
    await reload(p, 'gate');
    const before = await raw(p);
    const t = kilnTranslator(locale);
    assert.equal(await content(p, '.notice'), t('memory'));
    await action(p, 'gateExit');
    await ready(p, 'terminal');
    assert.equal(await p.evaluate(() => document.querySelector('[data-control="new-contract"]').disabled), true);
    await unchanged(p, before);
    assert.deepEqual(await p.evaluate(key => slotAttempts.filter(([op, id]) => id === key && op === 'storage:setItem'), KILN_SAVE_KEY), []);
    await reload(p, 'gate');
    assert.deepEqual(p.errors, []);
  } finally { await p.closePage(); }
}

async function resumeK1(p, locale) {
  const t = kilnTranslator(locale);
  await installKilnSave(p, legacyKilnExchange, locale);
  await reload(p, 'exchange');
  const frame = await firstFrame(p, 'exchange', locale);
  assert.ok(frame.text.includes(t('outlawRefusal')));
  assert.ok(!frame.text.includes(t('landing')));
  assert.equal((await load(p)).routeRevision, 1);
  await unchanged(p, legacyKilnExchange);
  await action(p, 'leave');
  await reload(p, 'terminal');
  assert.ok((await firstFrame(p, 'terminal', locale)).text.includes(t('trialEnded')));
  const s = await load(p);
  assert.deepEqual([s.routeRevision, s.receipt.visits, s.receipt.finalGold, s.receipt.outcome, s.cargo.status],
    [1, 1, 111, 'trial-ended', 'carried']);
  await noEnglish(p, locale);
}

async function inspectDrafts(p, locale) {
  const t = kilnTranslator(locale);
  const win = state => {
    for (let i = 0; state.combat && i < 100; i++) state = apply(state, nextStarterAction(state));
    assert.equal(state.phase, 'reward');
    return state;
  };
  const patrol = win(use(createKiln({ seed: '73' }), 'landingFight', 'slag-runner'));
  await installKilnSave(p, kilnCodec.encode(patrol), locale);
  await reload(p, 'reward');
  await firstFrame(p, 'reward', locale);
  await noEnglish(p, locale);
  await action(p, 'draft-grit');
  await ready(p, 'exchange');
  let poised = await load(p);
  assert.equal(poised.deck.at(-1).cardId, 'grit');
  poised = use(poised, 'commission', 'runesmith', 'card-1');
  poised = use(use(poised, 'leave'), 'pay', 'valve-keeper');
  const boss = win(use(poised, 'slay', 'piston-colossus'));
  await installKilnSave(p, kilnCodec.encode(boss), locale);
  await reload(p, 'reward');
  assert.ok((await firstFrame(p, 'reward', locale)).text.includes(t('bossDraft')));
  await noEnglish(p, locale);
  const pick = boss.pendingReward.offers[0];
  await action(p, `draft-${pick}`);
  await ready(p, 'interlude');
  assert.equal((await load(p)).deck.at(-1).cardId, pick);
  await action(p, 'items');
  assert.equal(await p.evaluate(() => document.querySelectorAll('.inspector [data-card-category="relic"]').length), 1);
  await noEnglish(p, locale);
  await p.tap('.inspector [data-testid="close-drawer"]');
  await action(p, 'returnKiln');
  await ready(p, 'exchange');
  await select(p, 'freeUpgrade', 'runesmith');
  await waitSheet(p, 'commission');
  await noEnglish(p, locale);
  await action(p, 'pick-card-2');
  await action(p, 'confirm-verb');
  assert.equal((await load(p)).freeUpgradeUsed, true);
  assert.equal((await load(p)).player.gold, boss.player.gold);
}

const cargoTile = '.inspector[open] .inspector-tile[data-card-category="cargo"]';
const closeInspector = p => p.tap('.inspector [data-testid="close-drawer"]');
async function assertItemsCount(p, locale, n) {
  assert.equal(await content(p, control('items')), `◈ ${n}`);
  assert.equal(await p.evaluate(sel => document.querySelector(sel).getAttribute('aria-label'), control('items')),
    locale === 'zh' ? `器物（${n} 件）` : `Tangible items (${n})`);
}

async function assertCardsOnly(p, zone, locale) {
  await action(p, zone);
  assert.equal(await p.evaluate(zone => document.querySelector('.inspector[open] [data-inspector-action="zone"][aria-pressed="true"]')?.dataset.value,
    zone), zone === 'deck' ? 'run' : zone);
  assert.ok(await p.evaluate(core => [...document.querySelectorAll('.inspector[open] .inspector-tile')].every(
    tile => !tile.hasAttribute('data-card-category') && !tile.textContent.includes(core)), kilnTranslator(locale)('core')));
  await noEnglish(p, locale);
  await closeInspector(p);
}

async function inspectCargo(p, locale, { trial = false, withRelic = false, snap = async () => {} } = {}) {
  const t = kilnTranslator(locale);
  await action(p, 'items');
  const items = '.inspector[open]';
  assert.equal(await content(p, `${items} h2`), t('items'));
  assert.equal(await content(p, `${items} [data-inspector-action="primary"][data-value="items"][aria-pressed="true"]`),
    `${t('items')} ${withRelic ? 2 : 1}`);
  const count = withRelic ? 2 : 1;
  assert.equal(await content(p, `${items} .inspector-summary > span`), t('inspectorItemResults', count, count));
  const tiles = await p.evaluate(() => [...document.querySelectorAll('.inspector[open] .inspector-tile')].map(tile => {
    const { x, y, width } = tile.getBoundingClientRect();
    const style = getComputedStyle(tile);
    return { category: tile.dataset.cardCategory, x, y, width, clip: style.clipPath,
      inset: getComputedStyle(tile, '::before').inset, palette: style.backgroundColor };
  }));
  assert.deepEqual(tiles.map(tile => tile.category).sort(), withRelic ? ['cargo', 'relic'] : ['cargo']);
  for (const tile of tiles) {
    assert.match(tile.clip, /^polygon/);
    assert.equal(tile.inset, '1px');
  }
  if (withRelic) {
    assert.equal(tiles[0].y, tiles[1].y);
    assert.ok(tiles[0].x + tiles[0].width < tiles[1].x);
    assert.equal(tiles[0].palette, tiles[1].palette);
  }
  const checkCargo = selector => p.evaluate(sel => {
    const tile = document.querySelector(sel);
    return {
      rarity: tile.hasAttribute('data-rarity'), upgraded: tile.hasAttribute('data-upgraded'),
      extras: !!tile.querySelector('.rarity-gem, .inspector-rarity, .cost, .auto-badge, .inspector-facts, .inspector-hook, .inspector-timings'),
      origin: tile.dataset.originFloor, images: tile.querySelectorAll('img').length,
      treasure: tile.querySelector('svg path')?.getAttribute('d')?.startsWith('M3 10a4 4'),
    };
  }, selector);
  const expectedCargo = { rarity: false, upgraded: false, extras: false, origin: '21', images: 0, treasure: true };
  assert.deepEqual(await checkCargo(cargoTile), expectedCargo);
  assert.equal(await content(p, `${cargoTile} .type-pill`), t('cargo'));
  await noEnglish(p, locale);
  if (withRelic) await snap('inspector-items-2');
  await p.tap(cargoTile);
  const detail = `${items} .inspector-detail[data-card-category="cargo"]`;
  assert.deepEqual(await checkCargo(detail), expectedCargo);
  assert.equal(await content(p, `${detail} .type-pill`), t('cargo'));
  assert.match(await content(p, `${detail} .origin-pill`), locale === 'zh' ? /灰烬熔炉/ : /Cinder Kiln/);
  const description = await content(p, `${detail} .inspector-item-description`);
  if (trial) {
    assert.equal(description, locale === 'zh' ? '本次试炼中随身携带，此处不可出售。' : 'Carried for this trial; not for sale here.');
  } else {
    assert.equal(description, t('cargoDescription'));
    assert.match(description, /60.*50/);
  }
  assert.match(await p.evaluate(sel => getComputedStyle(document.querySelector(sel)).clipPath, `${detail} .inspector-detail-art`), /^polygon/);
  await noEnglish(p, locale);
  if (!withRelic && !trial) await snap('cargo-detail');
  await closeInspector(p);
}

// Use real dispatch-produced battle checkpoints for speed; the default matrix
// still drives combat through the UI. Acquisition and settlement are UI commits.
function smokeCheckpoints() {
  const win = state => {
    for (let i = 0; state.combat && i < 100; i++) state = apply(state, nextStarterAction(state));
    assert.equal(state.phase, 'reward');
    return state;
  };
  const options = { seed: '73' };
  const spoils = win(use(exchangeStart(options), 'rob', 'merchant'));
  const landing = win(use(createKiln(options), 'landingFight', 'slag-runner'));
  let boss = apply(landing, { type: 'CLAIM_REWARD', selection: 'grit' });
  boss = use(boss, 'trade', 'merchant', CARGO.id);
  boss = use(boss, 'commission', 'runesmith', 'card-1');
  boss = win(use(use(use(boss, 'leave'), 'pay', 'valve-keeper'), 'slay', 'piston-colossus'));
  assert.deepEqual(boss.relics, ['safety-valve']);
  return { spoils, boss: apply(boss, { type: 'CLAIM_REWARD', selection: null }) };
}

async function smokeK3(p, width, height, locale, { spoils, boss }) {
  const t = kilnTranslator(locale);
  const prefix = `${locale}-${width}x${height}`;
  const snap = name => width === 390 ? shot(p, `${prefix}-${name}`) : undefined;
  await p.command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
  await go(p, '/classic.html');
  await p.until(() => !!window.firstFrame);
  await p.evaluate((classic, kiln, lang, bytes, locale) => {
    localStorage.setItem(classic, bytes);
    localStorage.removeItem(kiln);
    localStorage.setItem(lang, locale);
  }, SAVE_KEY, KILN_SAVE_KEY, LOCALE_KEY, base.raw, locale);
  await reload(p, 'base');
  const classic = await raw(p, SAVE_KEY);
  const classicMeta = await meta(p, SAVE_KEY);
  assert.ok(classicMeta.generation);
  await go(p, '/kiln.html');
  await ready(p, 'brief');
  await embark(p, 'warrior');
  await action(p, 'landingPass');
  await ready(p, 'exchange');
  await assertItemsCount(p, locale, 0);
  const stock = await raw(p);
  await drag(p, 'trade', await point(p, target('merchant')), {
    entity: 'merchant', line: `${t('trade')} → ${t('forgeMerchant')} · ${t('connectionCost', 30)}`,
    preview: t('tradeForecast', 30), tone: 'neutral',
  });
  await waitSheet(p, 'trade');
  await noEnglish(p, locale);
  await unchanged(p, stock);
  await action(p, 'confirm-verb');
  await assertItemsCount(p, locale, 1);
  await snap('hud-items-1');
  await inspectCargo(p, locale, { snap });
  await assertCardsOnly(p, 'deck', locale);
  await reload(p, 'exchange');
  await assertItemsCount(p, locale, 1);
  await action(p, 'leave');
  await ready(p, 'gate');
  await select(p, 'pay', 'valve-keeper');
  await ready(p, 'foundry');
  await action(p, 'extract');
  await ready(p, 'interlude');
  await action(p, 'unload');
  await assertItemsCount(p, locale, 0);
  assert.equal((await load(p)).player.gold, 117);
  await noEnglish(p, locale);
  await isolated(p, SAVE_KEY, classic, classicMeta);

  await installKilnSave(p, kilnCodec.encode(spoils), locale);
  await reload(p, 'reward');
  await assertItemsCount(p, locale, 0);
  await noEnglish(p, locale);
  await action(p, 'claim');
  await ready(p, 'exchange');
  await assertItemsCount(p, locale, 1);
  await inspectCargo(p, locale);
  await assertCardsOnly(p, 'deck', locale);
  await reload(p, 'exchange');
  await assertItemsCount(p, locale, 1);
  await action(p, 'leave');
  await ready(p, 'gate');
  await action(p, 'retreat');
  await ready(p, 'interlude');
  await assertItemsCount(p, locale, 0);
  assert.equal((await load(p)).cargo.status, 'forfeited');

  await installKilnSave(p, kilnCodec.encode(boss), locale);
  await reload(p, 'interlude');
  await assertItemsCount(p, locale, 2);
  await inspectCargo(p, locale, { withRelic: true, snap });
  await action(p, 'unload');
  await assertItemsCount(p, locale, 1);
  await noEnglish(p, locale);

  const legacy = legacyKilnSave('combat-hand');
  await installKilnSave(p, legacy, locale);
  await reload(p, 'combat');
  await firstFrame(p, 'combat', locale);
  await assertItemsCount(p, locale, 1);
  const old = JSON.parse(JSON.parse(legacy).snapshot);
  const hand = await p.evaluate(() => [...document.querySelectorAll('.hand [data-card-id]')].map(btn => btn.dataset.cardId));
  assert.deepEqual(hand, old.combat.hand.filter(card => card.id !== old.cargo.instanceId).map(card => card.id));
  await snap('combat-clean-hand');
  for (const zone of ['deck', 'drawPile', 'discardPile', 'exhaustPile']) await assertCardsOnly(p, zone, locale);
  await inspectCargo(p, locale);
  await unchanged(p, legacy);
  assert.deepEqual(await p.evaluate(key => slotAttempts.filter(([op, id]) => op === 'storage:setItem' && id === key), KILN_SAVE_KEY), []);
  const migrated = await load(p);
  const defend = migrated.combat.hand.find(card => card.cardId === 'defend');
  const preview = describeConnectionPreview(migrated, defend.id, 'player', locale);
  await drag(p, defend.id, await point(p, target('player')), {
    entity: 'player', line: preview.lineText, tone: preview.tone, delta: preview.targetDeltas.player, cancel: true,
  });
  await unchanged(p, legacy);
  await action(p, 'end-turn');
  await ready(p, 'combat');
  assert.equal(JSON.parse(JSON.parse(await raw(p)).snapshot).schema, 'kiln/2');
  const committed = await load(p);
  assert.deepEqual(committed, apply(migrated, { type: 'END_TURN' }));
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.hand [data-card-id]')].map(btn => btn.dataset.cardId)),
    committed.combat.hand.map(card => card.id));
  await assertItemsCount(p, locale, 1);
  await noEnglish(p, locale);

  const trial = legacyKilnSave('trial-carried');
  await installKilnSave(p, trial, locale);
  await reload(p, 'exchange');
  await assertItemsCount(p, locale, 1);
  await inspectCargo(p, locale, { trial: true });
  await unchanged(p, trial);
  await isolated(p, SAVE_KEY, classic, classicMeta);
  const kilnMeta = await meta(p, KILN_SAVE_KEY);
  await go(p, '/classic.html');
  await ready(p, 'base');
  await isolated(p, KILN_SAVE_KEY, trial, kilnMeta);
  await p.evaluate((key, value) => localStorage.setItem(key, value), SAVE_KEY, historicalCombat.raw);
  await reload(p, 'combat');
  await action(p, 'end-turn');
  assert.notEqual(await raw(p, SAVE_KEY), historicalCombat.raw);
  await isolated(p, KILN_SAVE_KEY, trial, kilnMeta);
  assert.deepEqual(p.errors, []);
  console.log(`${prefix}: buy/claim/settle, two items, legacy combat and trial resume, 0.00px pre-release shift, save isolation passed.`);
}

async function assertRoomLayout(p, ids) {
  const layout = await p.evaluate(() => {
    const one = selector => document.querySelector(selector);
    const rect = el => el.getBoundingClientRect();
    const row = one('.kiln-entities');
    const tiles = [...row.children];
    const slots = ['.kiln-verb-pages', '.kiln-verbs', '.kiln-forecast', '[data-kiln-fixed]'].map(one);
    const inside = (a, b) => a.left >= b.left && a.top >= b.top && a.right <= b.right && a.bottom <= b.bottom;
    const viewport = { left: 0, right: innerWidth, top: 0, bottom: innerHeight };
    return {
      ids: tiles.map(tile => tile.dataset.targetId), count: Number(row.dataset.count),
      slots: slots.map(el => rect(el).height),
      pageIsNotTargetable: !slots[0].querySelector('[data-target-id], [data-card-id]'),
      tilesFit: tiles.every((tile, i) => {
        const bounds = rect(tile);
        const prev = tiles[i - 1];
        const lines = [...tile.children].map(rect);
        return inside(bounds, rect(row)) && (!prev || bounds.left - rect(prev).right >= 6 && bounds.top === rect(prev).top) &&
          lines.every((line, j) => inside(line, bounds) && (!j || line.top >= lines[j - 1].bottom));
      }),
      centered: tiles.length !== 1 || Math.abs((rect(row).left + rect(row).right) - (rect(tiles[0]).left + rect(tiles[0]).right)) < .05,
      overflow: ['#game', '.stage-content', '.kiln-tray', '.kiln-entities', '.kiln-forecast', '.kiln-verbs'].map(selector => {
        const el = one(selector);
        return [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight];
      }),
      withinViewport: [...slots, row, ...tiles].every(el => inside(rect(el), viewport)),
      verbsFit: [...slots[1].children].every(el => inside(rect(el), rect(slots[1])) &&
        [...el.children].every(child => inside(rect(child), rect(el)))),
    };
  });
  assert.deepEqual(layout, { ids, count: ids.length, slots: [44, 88, 92, 44], pageIsNotTargetable: true,
    tilesFit: true, centered: true, overflow: Array.from({ length: 6 }, () => [0, 0]), withinViewport: true, verbsFit: true });
}

const assertVerbPage = async (p, id) => assert.deepEqual(await p.evaluate(() =>
  [...document.querySelectorAll('[data-verb-page]')].map(b => [b.dataset.verbPage, b.getAttribute('aria-pressed') === 'true'])),
[['verbs', id === 'verbs'], ['discovery', id === 'discovery']]);

async function readOnly(p, read) {
  const storage = () => p.evaluate(() => Object.keys(localStorage).sort().map(key => [key, window.nativeGetItem.call(localStorage, key)]));
  const payloads = await storage();
  const generation = await meta(p, KILN_SAVE_KEY);
  assert.ok(generation.generation);
  const start = await p.evaluate(() => slotAttempts.length);
  await read();
  await p.settled();
  assert.deepEqual(await storage(), payloads, 'reads do not change any localStorage payload');
  assert.deepEqual(await meta(p, KILN_SAVE_KEY), generation, 'reads do not change the coordinator generation');
  assert.deepEqual(await p.evaluate(start => slotAttempts.slice(start).filter(([op]) =>
    ['storage:setItem', 'storage:removeItem', 'idb:put', 'idb:delete'].includes(op)), start), []);
}

async function smokeK4(p, width, height, locale) {
  const t = kilnTranslator(locale);
  const prefix = `${locale}-${width}x${height}`;
  const snap = name => shot(p, `${prefix}-${name}`);
  const merchant = locale === 'zh' ? '炉芯封好才不会一路发烫。过闸后十字路口出六十金币；巨像也要一枚订立盟约。' :
    'I seal the cores so they travel cold. Clear the Gate and the Crossroads pays sixty; the Colossus wants one for its pact.';
  const keeper = locale === 'zh' ? '从前那枚印叫我拦人。现在它叫我让路。' :
    'That seal used to be my order to stop you. Now it orders me aside.';
  const barred = locale === 'zh' ? '门闩从里面落下。有人扫净了那些姓氏上的灰。' :
    'The bolt falls inside. Someone has swept the ash off those names.';
  const lore = async (entityName, passage) => {
    await waitSheet(p, 'lore');
    assert.deepEqual(await p.evaluate(sel => [...document.querySelectorAll(`${sel} h2, ${sel} .drawer-content > p, ${sel} footer button`)]
      .map(node => node.textContent.trim()), modal), [t(entityName), passage, t('close')]);
    await noEnglish(p, locale);
  };
  const focus = sel => p.evaluate(sel => document.querySelector(sel).focus(), sel);
  const returned = async verb => {
    await p.until(id => document.activeElement?.dataset.cardId === id && !document.querySelector('.kiln-sheet[open]'), verb);
    await assertVerbPage(p, 'discovery');
  };
  const connect = async (verb, id, name, screenshot) => drag(p, verb, await point(p, target(id)), {
    entity: id, line: `${t(verb)} → ${t(name)}`, tone: 'neutral', preview: t(`${verb}Forecast`), screenshot,
  });
  await p.command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
  await go(p, '/kiln.html');
  await p.until(() => !!window.firstFrame);
  await installKilnSave(p, kilnCodec.encode(createKiln({ seed: '73' })), locale);
  await reload(p, 'landing');
  await firstFrame(p, 'landing', locale);
  const landing = ['slag-runner', 'boundary-stele'];
  await assertVerbPage(p, 'verbs');
  await assertRoomLayout(p, landing);
  await action(p, 'page-discovery');
  await assertRoomLayout(p, landing);
  await action(p, 'landingPass');
  await ready(p, 'exchange');
  const exchange = ['merchant', 'runesmith', 'ancestor-hearth'];
  await assertVerbPage(p, 'verbs');
  await assertRoomLayout(p, exchange);
  await readOnly(p, async () => {
    await p.tap(card('trade'));
    assert.equal(await p.evaluate(sel => document.querySelector(sel).getAttribute('aria-pressed'), card('trade')), 'true');
    await action(p, 'page-discovery');
    await assertVerbPage(p, 'discovery');
    assert.equal(await content(p, '.kiln-forecast'), t('discoveryGesture'));
    await assertRoomLayout(p, exchange);
    await noEnglish(p, locale);
    const start = await point(p, card('talk'));
    await drag(p, 'talk', { ...start, y: start.y - 56 });
    assert.ok(await noModal(p), '56px alone cannot read');
    await drag(p, 'talk', await point(p, target('ancestor-hearth')), { preview: t('useObserve'), cancel: true });
    await select(p, 'talk', 'ancestor-hearth');
    assert.equal(await content(p, '.kiln-forecast'), t('useObserve'));
    assert.ok(await noModal(p));
    await select(p, 'observe', 'runesmith');
    assert.equal(await content(p, '.kiln-forecast'), t('useTalk'));
    assert.ok(await noModal(p));

    await p.evaluate(() => { window.dragTiles = [...document.querySelectorAll('.kiln-entity, .kiln-verbs button')]; });
    // Hold the explicit drop for the screenshot and verify the nodes survived the preview.
    const dest = await point(p, target('ancestor-hearth'));
    const before = await rects(p);
    await touch(p, 'touchStart', await point(p, card('observe')));
    await touch(p, 'touchMove', dest);
    await assertDragging(p, 'observe', dest, { entity: 'ancestor-hearth', line: `${t('observe')} → ${t('ancestorHearth')}`, tone: 'neutral' });
    assert.deepEqual(await rects(p), before, 'literal 0.00px unrounded pre-release shift');
    assert.ok(await p.evaluate(() => [...document.querySelectorAll('.kiln-entity, .kiln-verbs button')]
      .every((tile, i) => tile === window.dragTiles[i])));
    await snap('exchange-observe-ancestor-hearth-drag');
    await touch(p, 'touchEnd');
    await lore('ancestorHearth', t('ancestorHearthLore'));
    await p.key('Escape');
    await returned('observe');

    await connect('talk', 'runesmith', 'runesmith');
    await lore('runesmith', t('runesmithLore'));
    await close(p);
    await returned('talk');
    await p.key('Enter', 13);
    await focus(target('merchant'));
    await p.key('Enter', 13);
    await lore('forgeMerchant', merchant);
    if (width === 390) await snap('exchange-talk-merchant');
    await p.key('Escape');
    await returned('talk');
    await p.tap(target('merchant'));
    await waitSheet(p, 'entity');
    await close(p);
  });

  await action(p, 'page-verbs');
  await select(p, 'trade', 'merchant');
  await waitSheet(p, 'trade');
  await action(p, 'confirm-verb');
  await assertRoomLayout(p, exchange);
  await action(p, 'leave');
  await ready(p, 'gate');
  const gate = ['valve-keeper', 'pressure-gauge'];
  await assertRoomLayout(p, gate);
  await select(p, 'pay', 'valve-keeper');
  await ready(p, 'foundry');
  await assertRoomLayout(p, ['piston-colossus', 'crown-anvil']);
  await select(p, 'pledge', 'piston-colossus');
  await waitSheet(p, 'pledge');
  await action(p, 'confirm-verb');
  await ready(p, 'interlude');
  await action(p, 'returnKiln');
  await ready(p, 'exchange');
  await assertVerbPage(p, 'discovery');
  await assertRoomLayout(p, ['ancestor-hearth']);
  await noEnglish(p, locale);
  await snap('barred-exchange-discovery');
  await readOnly(p, async () => {
    await select(p, 'observe', 'ancestor-hearth');
    await lore('ancestorHearth', barred);
    await close(p);
    await returned('observe');
  });
  await action(p, 'leave');
  await ready(p, 'gate');
  await assertVerbPage(p, 'verbs');
  await assertRoomLayout(p, gate);
  await readOnly(p, async () => {
    await action(p, 'page-discovery');
    await assertRoomLayout(p, gate);
    await select(p, 'talk', 'valve-keeper');
    await lore('valveKeeper', keeper);
    if (width === 390) await snap('pledged-gate-talk-valve-keeper');
    await close(p);
    await returned('talk');
  });
  assert.deepEqual(p.errors, []);
  console.log(`${prefix}: 1/2/3-slot bounds, Talk/Observe arrows and denial, lore and focus return, 0.00px pre-release shift, zero storage/IDB writes passed.`);
}

async function fullMatrix() {
  for (const [width, height] of [[390, 844], [350, 740]]) for (const locale of ['zh', 'en']) {
    for (const hero of ['warrior', 'rogue']) await matrix(browser, width, height, locale, hero);
    await resumeK1(browser, locale);
    if (width === 390) await inspectDrafts(browser, locale);
    assert.deepEqual(browser.errors, []);
  }
  for (const [width, height] of [[390, 844], [350, 740]]) for (const locale of ['zh', 'en']) {
    for (const hero of ['warrior', 'rogue']) {
      for (const kind of ['commit', 'abort', 'close']) await race(kind, width, height, locale, hero);
      await unavailable(width, height, locale, hero);
    }
    console.log(`${locale}-${width}x${height}: 6 two-tab races (competing commits, abort after reward write, tab close after receipt write) and 2 fail-closed cases passed.`);
  }
  console.log(`Kiln: 8 paired journeys, 4 K1 resumes, 2 draft/relic/smith audits, 24 real two-tab races, 8 fail-closed cases, ${requests} allowed requests; zero unexpected requests and zero Chromium console/page/network errors.`);
}

try {
  watchNetwork(browser);
  await instrumentation(browser);
  if (process.env.KILN_K4_SMOKE === '1') {
    for (const [width, height] of [[390, 844], [350, 740]]) for (const locale of ['zh', 'en']) {
      await smokeK4(browser, width, height, locale);
    }
    console.log(`Kiln K4: 4 locale × phone cases, ${requests} allowed requests; zero unexpected requests and zero Chromium console/page/network errors.`);
  } else if (process.env.KILN_K3_SMOKE === '1') {
    const checkpoints = smokeCheckpoints();
    for (const [width, height] of [[390, 844], [350, 740]]) for (const locale of ['zh', 'en']) {
      await smokeK3(browser, width, height, locale, checkpoints);
    }
    console.log(`Kiln K3: 4 locale × phone cases, ${requests} allowed requests; zero unexpected requests and zero Chromium console/page/network errors.`);
  } else await fullMatrix();
} finally { await browser.close(); }
