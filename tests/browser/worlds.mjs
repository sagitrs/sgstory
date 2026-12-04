// CHROMIUM_BIN=/path/to/chromium FONTCONFIG_FILE=/path/to/fonts.conf node tests/browser/worlds.mjs [/external/screenshots]
import assert from 'node:assert/strict';
import { mkdir, readdir, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { historicalCombat } from '../fixtures/compat.js';
import { legacyKilnExchange, nextStarterAction } from '../fixtures/kiln.js';
import { createCampaign, dispatchWorld, resolveWorldVerb, floorSkill } from '../../src/engine/world-expedition.js';
import { EXPEDITION_LORE } from '../../src/worlds/expedition-defs.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { kilnTranslator } from '../../src/ui/kiln-copy.js';
import { KILN_SAVE_KEY } from '../../src/ui/kiln-storage.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { worldsTranslator } from '../../src/ui/worlds-copy.js';
import { endpointConfirm, storyText } from '../../src/ui/worlds-story.js';
import { WORLDS_SAVE_KEY as KEY, worldsCodec } from '../../src/ui/worlds-storage.js';

const start = performance.now();
const strip = 'furnace-cipher-log';
const solution = 'short-short-long';
const screenshots = [];
const out = process.argv[2] && resolve(process.argv[2]);
if (out) {
  const outside = path => {
    const rel = relative(fileURLToPath(new URL('../../', import.meta.url)), path);
    assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), 'Screenshots must be outside the checkout');
  };
  outside(out);
  await mkdir(out, { recursive: true });
  outside(await realpath(out));
}
const js = (dir, names) => names.split(' ').map(n => `/src/${dir}/${n}.js`);
const images = names => names.split(' ').map(n => `/assets/art/${n}.webp`);
const common = ['/src/ui/styles/main.css', '/assets/icon.svg',
  ...js('engine', 'combat effects rng run serialize topology types'),
  ...js('worlds', 'affliction-cards builders floor20-base floor21-kiln floor22-marsh floor23-spire hero-rogue hero-warrior heroes index starter'),
  ...js('ui', 'combat-impact combat-impact-view feedback i18n interaction overlay-arrow storage viewmodel'),
  ...js('ui/components', 'inspector outcome primitives screens'),
  ...images('worlds/f20-base worlds/f21-kiln heroes/warrior heroes/rogue enemies/slag-runner')];
const paths = {
  '/worlds.html': new Set([...common, '/worlds.html', '/src/ui/styles/worlds.css',
    ...js('engine', 'world-expedition world-expedition-serialize'), ...js('worlds', 'expedition-defs'),
    ...js('ui', 'worlds-app worlds-view worlds-copy worlds-storage worlds-story'),
    ...images('worlds/f22-marsh worlds/f23-spire enemies/valve-keeper enemies/piston-colossus enemies/sovereign-of-shards enemies/shard-minion'),
    ...images('cards/strike cards/defend cards/breaching-blow cards/neutralize cards/smoke-step cards/quick-shiv cards/dazed')]),
  '/kiln.html': new Set([...common, '/kiln.html', '/src/ui/styles/kiln.css',
    ...js('engine', 'kiln-contract kiln-serialize'), ...js('worlds', 'kiln-contract-data'), ...js('ui', 'kiln-app kiln-view kiln-copy kiln-storage')]),
};
let requests = 0;
function watch(p) {
  const documents = new Map();
  p.on('Network.requestWillBeSent', ({ loaderId, request, type, documentURL }) => {
    const url = new URL(request.url);
    if (type === 'Document') documents.set(loaderId, url.pathname);
    const from = documents.get(loaderId) ?? new URL(documentURL).pathname;
    assert.ok(url.origin === new URL(p.url).origin && !url.search && !url.hash && request.method === 'GET' && paths[from]?.has(url.pathname),
      `Unexpected ${from} request: ${request.method} ${request.url}`);
    requests++;
  });
  p.on('Network.loadingFailed', ({ blockedReason }) => assert.equal(blockedReason, undefined));
}

const legacy = { [KILN_SAVE_KEY]: legacyKilnExchange, [SAVE_KEY]: historicalCombat.raw };
const script = (p, fn, ...args) => p.command('Page.addScriptToEvaluateOnNewDocument', {
  source: `(${fn})(...${JSON.stringify(args)})`,
});
async function setup(p, locale, width, height, { initial, kiln = false, resumed = false, keep = false } = {}) {
  watch(p);
  await p.command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
  await script(p, () => {
    const events = window.attempts = [];
    if (location.pathname === '/worlds.html') {
      const announcements = window.announcements = [];
      new MutationObserver(records => {
        for (const { target, addedNodes } of records) {
          if (target.dataset?.testid !== 'story-live') continue;
          for (const node of addedNodes) if (node.textContent) announcements.push(node.textContent);
        }
      }).observe(document, { childList: true, subtree: true });
    }
    for (const key of ['getItem', 'setItem', 'removeItem', 'clear']) {
      const native = Storage.prototype[key];
      if (key === 'getItem') window.nativeGetItem = native;
      Storage.prototype[key] = function (...args) {
        events.push([`storage:${key}`, args[0], location.pathname]);
        return native.apply(this, args);
      };
    }
    for (const key of ['get', 'put', 'delete', 'clear']) {
      const native = IDBObjectStore.prototype[key];
      if (key === 'get') window.nativeIDBGet = native;
      IDBObjectStore.prototype[key] = function (...args) {
        events.push([`idb:${key}`, args[key === 'put' ? 1 : 0], location.pathname]);
        return native.apply(this, args);
      };
    }
  });
  const init = keep ? null : await script(p, (data, worldKey, worldRaw, locationName) => {
    if (location.pathname !== locationName) return;
    for (const [key, bytes] of Object.entries(data)) {
      if (bytes === null) localStorage.removeItem(key);
      else localStorage.setItem(key, bytes);
    }
    if (worldRaw === null) localStorage.removeItem(worldKey);
    else localStorage.setItem(worldKey, worldRaw);
    window.attempts.length = 0; // Only record app I/O, not fixture installation.
  }, { ...legacy, [LOCALE_KEY]: locale, ...(kiln && !resumed && { [KILN_SAVE_KEY]: null }) }, KEY,
  initial ? worldsCodec.encode(initial) : null, kiln ? '/kiln.html' : '/worlds.html');
  await p.command('Page.navigate', { url: new URL(kiln ? '/kiln.html' : '/worlds.html', p.url).href });
  await ready(p, kiln ? resumed ? 'exchange' : 'brief' : initial?.scene.kind === 'duel' ? 'combat' : initial?.scene.kind ?? 'brief');
  if (init) await p.command('Page.removeScriptToEvaluateOnNewDocument', { identifier: init.identifier });
  assert.equal(await p.evaluate(() => document.documentElement.lang), locale === 'zh' ? 'zh-CN' : 'en');
}

const control = id => `[data-control="${id}"]`;
const target = id => `[data-target-id="${id}"]`;
const card = id => `[data-card-id="${id}"]`;
const modal = '.worlds-sheet[open]';
const paragraphs = `${modal} .drawer-content p`;
const arrival = '[data-testid="worlds-arrival"]';
const narrative = '[data-forecast-lane="narrative"]';
const mechanics = '[data-forecast-lane="mechanics"]';
const live = '[data-testid="story-live"]';
const raw = (p, key = KEY) => p.evaluate(k => window.nativeGetItem.call(localStorage, k), key);
const snapshot = async p => worldsCodec.decode(await raw(p)).run.state;
const text = (p, selector) => p.evaluate(s => document.querySelector(s)?.textContent.trim(), selector);
const phase = p => p.evaluate(() => document.querySelector('.bands')?.dataset.phase);
const ready = (p, kind) => p.until(kind => !window.reloading && document.querySelector('.bands')?.dataset.phase === kind &&
  !document.querySelector('[data-save-pending]'), kind);
const tap = (p, id) => p.tap(control(id));
const sheet = (p, id) => p.until((sel, id) => document.querySelector(sel)?.dataset.sheet === id, modal, id);
const select = async (p, id, to) => { await p.tap(card(id)); await p.tap(target(to)); };
const click = (p, sel) => p.evaluate(sel => {
  const node = document.querySelector(sel);
  if (!node) throw Error(`Missing control: ${sel}`);
  node.click();
}, sel);
const expectChaos = async (p, t, stars) => assert.equal(await text(p, '.worlds-rating'), t('rating', stars));
const beat = (key, locale) => storyText(key, locale === 'zh' ? 'zh-CN' : 'en');
const expectBeat = async (p, selector, locale, key) => assert.equal(await text(p, selector), beat(key, locale), key);
const announcements = p => p.evaluate(() => window.announcements);
async function storyLayout(p) {
  const result = await p.evaluate((sel, live) => {
    const nodes = [...document.querySelectorAll(sel)];
    const statuses = [...document.querySelectorAll('[aria-live]:not([aria-live="off"]), [role="status"]')];
    const status = document.querySelector(live);
    const r = status.getBoundingClientRect();
    return {
      overflow: nodes.filter(node => node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth)
        .map(node => ({ text: node.textContent, width: [node.clientWidth, node.scrollWidth], height: [node.clientHeight, node.scrollHeight] })),
      heights: nodes.map(node => node.getBoundingClientRect().height),
      offscreen: statuses.length === 1 && statuses[0] === status && !status.closest('.bands') &&
        status.getAttribute('aria-live') === 'polite' && status.getAttribute('aria-atomic') === 'true' &&
        status.getAttribute('role') === 'status' && r.width === 1 && r.height === 1 && getComputedStyle(status).clipPath !== 'none',
    };
  }, `${arrival}, .worlds-forecast, ${narrative}, ${mechanics}`, live);
  assert.deepEqual(result.overflow, []);
  assert.deepEqual(result.heights, result.heights.length > 1 ? [32, 92, 30, 48] : result.heights.length ? [32] : []);
  assert.ok(result.offscreen, 'one offscreen live region outside bands');
}
async function endpointOffer(p, t, locale, world, side, id, entity, hpOrGold, item) {
  const result = t('outcome', t('rating', 3), t('rating', side === 'order' ? 0 : 6));
  const quote = id === 'duel' ? t('duelForecast', t(entity), hpOrGold, result) :
    t('deliverForecast', t(entity), t(item), t('goldCost', hpOrGold), result);
  await p.tap(card(id));
  await expectBeat(p, narrative, locale, `frame.${world}.${id}.${side}`);
  assert.equal(await text(p, mechanics), quote);
  await storyLayout(p);
  await p.tap(target(entity));
  await sheet(p, id);
  assert.deepEqual(await p.evaluate(sel => [...document.querySelectorAll(sel)].map(node => node.textContent.trim()), paragraphs),
    [beat(endpointConfirm(world, side), locale), quote]);
}
const settledBadge = p => p.evaluate(() => {
  const { color, backgroundColor, borderTopColor, fontWeight, fontVariantNumeric } = getComputedStyle(document.querySelector('.worlds-rating'));
  return [color, backgroundColor, borderTopColor, fontWeight, fontVariantNumeric];
});
const verifyLang = async (p, locale, selector) => {
  if (locale !== 'zh') return;
  const words = await p.evaluate(sel => {
    const root = document.querySelector(sel);
    return [root.innerText, ...[...root.querySelectorAll('[aria-label], [aria-description], [title]')].flatMap(el =>
      ['aria-label', 'aria-description', 'title'].map(key => el.getAttribute(key)))].join(' ');
  }, selector);
  assert.doesNotMatch(words.replace(/\b(?:English|EN|HP)\b/g, ''), /[a-z]{2}/i);
};
const screenshot = async (p, name) => {
  if (!out) return;
  await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode()));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const path = join(out, `${name}.png`);
  await p.shot(path);
  screenshots.push(path);
};
const io = (p, keys) => p.evaluate(keys => window.attempts.filter(([, id]) => keys.includes(id)), keys);
const metadata = p => p.evaluate(key => new Promise((resolve, reject) => {
  const open = indexedDB.open('sgstory.save-coordinator', 1);
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const request = nativeIDBGet.call(db.transaction('slots').objectStore('slots'), key);
    request.onsuccess = () => { resolve(request.result); db.close(); };
    request.onerror = () => reject(request.error);
  };
}), KEY);
async function isolated(p) {
  assert.deepEqual(await io(p, Object.keys(legacy)), []);
  for (const [key, value] of Object.entries(legacy)) assert.equal(await raw(p, key), value);
  assert.deepEqual(p.errors, []);
}

async function layout(p) {
  const result = await p.evaluate(() => {
    const one = s => document.querySelector(s);
    const slots = [...document.querySelectorAll('.worlds-pages, .worlds-verbs, .worlds-forecast, .worlds-fixed')];
    const overflowing = ['#game', '.hud', '.stage-content', '.tray', '.worlds-targets', '.worlds-forecast', '.hand'].filter(s => {
      const e = one(s);
      return e && (e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight);
    });
    const r = el => el.getBoundingClientRect();
    const row = els => els.every((el, i) => !i || (r(el).left >= r(els[i - 1]).right && r(el).top === r(els[i - 1]).top));
    const actors = [...document.querySelectorAll('.worlds-target')];
    const hud = [...one('.hud-stats').children, ...one('.hud nav').children];
    const hudRect = r(one('.hud'));
    const within = el => r(el).left >= 0 && r(el).top >= 0 && r(el).right <= innerWidth && r(el).bottom <= innerHeight;
    const tileContents = actors.every(el => [...el.children].every((child, i, all) => r(child).left >= r(el).left &&
      r(child).right <= r(el).right && r(child).bottom <= r(el).bottom && (!i || r(child).top >= r(all[i - 1]).bottom)));
    return { overflowing, targets: actors.length <= 3 && row(actors) && tileContents,
      verbs: row([...document.querySelectorAll('.worlds-verbs button')]),
      hud: hud.every((el, i) => (!i || r(el).left >= r(hud[i - 1]).right) && r(el).bottom <= hudRect.bottom),
      fits: [...slots, ...actors, ...hud, ...document.querySelectorAll('.hand .card')].every(within),
      heights: slots.map(el => r(el).height), pageNotTargetable: !one('.worlds-pages [data-target-id], .worlds-pages [data-card-id]') };
  });
  assert.deepEqual(result.overflowing, []);
  for (const key of ['targets', 'verbs', 'hud', 'fits', 'pageNotTargetable']) assert.ok(result[key], `layout: ${key}`);
  if (result.heights.includes(88)) assert.deepEqual(result.heights, [92, 44, 88, 44]);
  else if (result.heights.length) assert.deepEqual(result.heights, [92, 44]);
  await storyLayout(p);
}
const point = (p, sel) => p.evaluate(sel => {
  const { x, y, width, height } = document.querySelector(sel).getBoundingClientRect();
  return { x: x + width / 2, y: y + height / 2 };
}, sel);
const touch = (p, type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
const rects = p => p.evaluate(() => [...document.querySelectorAll('.hud, .stage, [data-target-id], [data-card-id], .worlds-pages, .worlds-forecast, .worlds-fixed, [data-testid="hand"]')]
  .map(el => { const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height]; }));
async function drag(p, id, to, { line, quote, framing, picture, combat, cancel = false, short = false } = {}) {
  const before = await rects(p);
  const start = await point(p, card(id));
  const dest = short ? { x: start.x, y: start.y - 57 } : await point(p, target(to));
  await touch(p, 'touchStart', start);
  await touch(p, 'touchMove', dest);
  assert.deepEqual(await rects(p), before, 'literal 0.00px unrounded pre-release shift');
  const visual = await p.evaluate((id, to, dest) => {
    const svg = document.querySelector('.targeting-arrow');
    const pill = document.querySelector('[data-line-preview]');
    const curve = svg.querySelector('.arrow-curve');
    const actor = document.querySelector(`[data-target-id="${to}"]`);
    const { left, right, top, bottom } = pill.getBoundingClientRect();
    const { x, y } = document.querySelector('#game').getBoundingClientRect();
    const mask = svg.querySelector('mask path').getAttribute('d');
    const protectedRects = [...document.querySelectorAll('.worlds-arrival, [data-forecast-lane]')].flatMap(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()];
    });
    return { path: curve.getAttribute('d'), color: getComputedStyle(curve).stroke,
      shown: getComputedStyle(svg).visibility === 'visible',
      pointerSafe: [svg, pill].every(node => getComputedStyle(node).pointerEvents === 'none'),
      armed: document.querySelector(`[data-card-id="${id}"]`).dataset.armed === 'true',
      target: actor?.dataset.dropState, pill: !pill.hidden && pill.textContent,
      clearsThumb: right <= dest.x - 26 || left >= dest.x + 26 || bottom <= dest.y - 26 || top >= dest.y + 26,
      badge: !!actor?.querySelector('[data-preview]:not([hidden])'), ghost: !!actor?.querySelector('.hp-ghost:not([hidden])'),
      dock: !!document.querySelector('.forecast-dock:not([hidden])'),
      clearsInk: protectedRects.every(r => right <= r.left || left >= r.right || bottom <= r.top || top >= r.bottom),
      masksInk: protectedRects.every(r => mask.includes(`M${r.left - x - 2} ${r.top - y - 2}h${r.right - r.left + 4}v${r.bottom - r.top + 4}`)),
    };
  }, id, to, dest);
  assert.ok(visual.shown && visual.pointerSafe);
  assert.match(visual.path, /^M .+ C .+/);
  assert.equal(visual.color, 'rgb(255, 219, 133)');
  assert.equal(visual.armed, !short);
  if (!short) {
    assert.equal(visual.target, 'active');
    assert.ok(visual.pill && visual.clearsThumb || combat && visual.dock, 'thumb-safe pill or dock');
    if (line) assert.equal(visual.pill, line);
  }
  if (combat) assert.ok(visual.badge && visual.ghost);
  if (quote) {
    assert.equal(await text(p, mechanics), quote);
    assert.equal(await text(p, narrative), framing);
    assert.ok(visual.clearsInk && visual.masksInk, 'arrow pill clears story ink, and the curve mask protects it');
    await storyLayout(p);
  }
  if (picture) await screenshot(p, picture);
  await touch(p, cancel ? 'touchCancel' : 'touchEnd');
  await p.until(() => document.querySelector('[data-line-preview]').hidden);
}

const use = (state, id, entity = null, selection) => dispatchWorld(state, {
  ...resolveWorldVerb(state, id, entity, selection).command, confirmed: true,
});
const bound = s => s.deck.filter(instance => floorSkill(instance.cardId));
const advance = async (p, kind) => { await tap(p, 'advance'); await ready(p, kind); };
async function buy(p, targetId, t, item, price) {
  const before = await snapshot(p);
  const { world } = before.scene;
  const locale = await p.evaluate(() => document.documentElement.lang === 'zh-CN' ? 'zh' : 'en');
  await p.tap(card('buy'));
  await expectBeat(p, narrative, locale, `frame.${world}.buy`);
  assert.equal(await text(p, mechanics), t('buyForecast', t(item), t('goldCost', price)));
  await storyLayout(p);
  await p.tap(target(targetId));
  await sheet(p, 'buy');
  assert.equal(await text(p, `${modal} p`), t('buyForecast', t(item), t('goldCost', price)));
  await tap(p, 'confirm-verb');
  await p.settled();
  assert.equal(await text(p, control('items')), `◈ ${before.items.length + 1}`);
  assert.deepEqual((await snapshot(p)).items, [...before.items, item]);
  await expectBeat(p, narrative, locale, `echo.${world}.room.1.buy`);
}
async function deck(p, t, locale, skill, side, faction, prefix) {
  await tap(p, 'deck');
  assert.ok(await p.evaluate(() => !!document.querySelector('.inspector-tile img[src="./assets/art/cards/strike.webp"]')));
  const stack = `.inspector-tile[data-origin-floor][data-rarity="special"]`;
  assert.match(await text(p, stack), new RegExp(t('destruction')));
  for (const token of [t(skill), t('floorBound'), t(side), t(faction), locale === 'zh' ? '消耗' : 'Exhaust']) {
    assert.ok((await text(p, stack)).includes(token), `Missing tile text: ${token}`);
  }
  await verifyLang(p, locale, '.inspector');
  await p.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: 'nearest' }), stack);
  if (prefix) await screenshot(p, `${prefix}-deck`);
  await p.tap(stack);
  await p.until(() => !!document.querySelector('.inspector-detail'));
  const detail = '.inspector-detail';
  for (const token of [t('floorBound'), t('destruction'), t(faction), t('energyAmount', 0)]) {
    assert.ok((await text(p, detail)).includes(token));
  }
  await verifyLang(p, locale, '.inspector');
  if (prefix) await screenshot(p, `${prefix}-deck-detail`);
  await p.tap('[data-testid="close-drawer"]');
}

async function finishFight(p, t, locale, picture) {
  const before = await snapshot(p);
  const skill = before.scene.combat.hand.find(c => floorSkill(c.cardId));
  assert.ok(skill, 'deterministic opening hand contains a bound skill');
  assert.ok(await p.evaluate(() => !!document.querySelector('.hand .card img[src^="./assets/art/cards/"]')));
  await layout(p);
  if (before.scene.world === 'kiln') {
    const attack = nextStarterAction(before.scene);
    assert.equal(attack.targetId, 'enemy-1');
    await drag(p, attack.cardInstanceId, 'enemy-1', { picture, combat: true, cancel: true });
    assert.deepEqual(await snapshot(p), before);
  }
  await p.tap(card(skill.id));
  assert.ok((await text(p, card(skill.id))).includes(t('floorBound')));
  await tap(p, 'details');
  await sheet(p, 'details');
  assert.ok((await text(p, modal)).includes(t('destruction')));
  await verifyLang(p, locale, modal);
  await tap(p, 'close-sheet');
  await select(p, skill.id, 'player');
  await p.settled();
  let state = await snapshot(p);
  assert.ok(state.scene.combat.exhaustPile.some(c => c.id === skill.id));
  assert.deepEqual(state.deck, before.deck, 'playing and exhausting does not revoke aid');
  assert.equal(state.revision, before.revision + 1);
  let summon = false, injection = false;
  for (let turn = 0; state.scene.kind === 'duel' && turn < 60; turn++) {
    const { combat } = state.scene;
    summon ||= combat.enemies.some(e => e.definition.id === 'shard-minion');
    injection ||= combat.nextTempId > 1;
    const skill = combat.hand.find(c => floorSkill(c.cardId));
    const action = skill ? { type: 'PLAY_CARD', cardInstanceId: skill.id, targetId: 'player' } : nextStarterAction(state.scene);
    if (action.type === 'END_TURN') await click(p, control('end-turn'));
    else {
      // Keyboard-style activation keeps the long duel path fast; the opening used real touch.
      await click(p, card(action.cardInstanceId));
      await click(p, target(action.targetId ?? 'player'));
    }
    await p.settled();
    const next = await snapshot(p);
    assert.equal(next.revision, state.revision + 1);
    state = next;
  }
  assert.equal(state.scene.kind, 'stop');
  if (before.scene.world === 'marsh') assert.ok(summon && injection, 'Sovereign uses minion and Dazed');
}

async function discovery(p, locale, prefix) {
  const payloads = () => p.evaluate(() => Object.keys(localStorage).sort().map(key => [key, nativeGetItem.call(localStorage, key)]));
  const before = await payloads();
  const meta = await metadata(p);
  const index = await p.evaluate(() => attempts.length);
  await p.tap(card('aid-order'));
  await tap(p, 'page-discovery');
  await layout(p);
  await expectBeat(p, narrative, locale, 'echo.advance.marsh.room.0');
  assert.equal(await text(p, mechanics), worldsTranslator(locale)('discoveryGesture'));
  const heard = await announcements(p);
  assert.equal(await text(p, `${target('reed-marker')} small`), locale === 'zh' ? '物件' : 'Fixture');
  assert.ok(await p.evaluate((a, b) => document.querySelector(`${a} .art path`).getAttribute('d') !==
    document.querySelector(`${b} .art path`).getAttribute('d'), target('reedkeeper'), target('reed-marker')));
  await select(p, 'talk', 'reed-marker');
  assert.equal(await text(p, narrative), '');
  assert.equal(await text(p, mechanics), locale === 'zh' ? '请对物件使用「观察」。' : 'Use Observe for fixtures.');
  for (const [verb, id] of [['talk', 'reedkeeper'], ['observe', 'reed-marker']]) {
    await p.tap(card(verb));
    await expectBeat(p, narrative, locale, `frame.${verb}`);
    await p.tap(target(id));
    await sheet(p, 'lore');
    assert.equal(await text(p, `${modal} .drawer-content p`), EXPEDITION_LORE[`lore.marsh.${id}.contested`][locale === 'zh' ? 'zh-CN' : 'en']);
    if (prefix) await screenshot(p, `${prefix}-f22-${verb}`);
    if (verb === 'talk') await p.key('Escape');
    else await tap(p, 'close-sheet');
    await p.until(id => document.activeElement?.dataset.cardId === id && !document.querySelector('.worlds-sheet[open]') &&
      document.querySelector('[data-verb-page="discovery"]').getAttribute('aria-pressed') === 'true', verb);
  }
  assert.deepEqual(await announcements(p), heard);
  assert.deepEqual(await payloads(), before);
  assert.deepEqual(await metadata(p), meta);
  assert.deepEqual(await p.evaluate(i => attempts.slice(i).filter(([op]) => !op.endsWith(':get') && !op.endsWith(':getItem')), index), []);
  const prior = await raw(p);
  await p.evaluate(() => { window.reloading = true; });
  await p.command('Page.reload');
  await ready(p, 'room');
  assert.equal(await raw(p), prior);
  assert.deepEqual((await snapshot(p)).scene, { kind: 'room', world: 'marsh', index: 0 });
  await expectBeat(p, arrival, locale, 'arrival.marsh.room.0');
  assert.equal(await text(p, narrative), '');
  assert.equal(await text(p, live), '');
  assert.deepEqual(await announcements(p), []);
}

const vernacular = locale => locale === 'zh' ? 'zh-CN' : 'en';

async function loreSheet(p, verb, id, key, locale, { title, picture } = {}) {
  await select(p, verb, id);
  await sheet(p, 'lore');
  assert.equal(await text(p, paragraphs), EXPEDITION_LORE[key][vernacular(locale)]);
  if (title) assert.equal(await text(p, `${modal} h2`), title);
  if (picture) await screenshot(p, picture);
  await p.key('Escape');
  await p.until(id => !document.querySelector('.worlds-sheet[open]') && document.activeElement?.dataset.cardId === id, verb);
}

async function noWrites(p, run) {
  const before = await raw(p);
  const meta = await metadata(p);
  const index = await p.evaluate(() => attempts.length);
  const heard = await announcements(p);
  await run();
  assert.equal(await raw(p), before);
  assert.deepEqual(await metadata(p), meta);
  assert.deepEqual(await announcements(p), heard);
  assert.deepEqual(await p.evaluate(i => attempts.slice(i).filter(([op]) => !['storage:getItem', 'idb:get'].includes(op)), index), []);
}

async function reload(p, kind) {
  const before = await raw(p);
  await isolated(p);
  await p.evaluate(() => { window.reloading = true; });
  await p.command('Page.reload');
  await ready(p, kind);
  assert.equal(await raw(p), before);
  assert.deepEqual(await announcements(p), []);
  assert.equal(await text(p, narrative), '');
  assert.equal(await text(p, live), '');
}

async function settledLore(p, locale, side, seat, picture) {
  const suffix = seat ? '.seat' : '';
  const key = `arrival.kiln.stop.${side}${suffix}`;
  await reload(p, 'stop');
  await expectBeat(p, arrival, locale, key);
  await layout(p);
  assert.equal(await p.evaluate(() => !!document.querySelector('[data-card-id="decrypt"]')), false);
  await noWrites(p, async () => {
    await tap(p, 'page-discovery');
    for (const [verb, id] of side === 'order' ? [['talk', 'runesmith'], ['observe', 'hearth']] : [['talk', 'keeper'], ['observe', 'gauge']]) {
      await loreSheet(p, verb, id, `lore.kiln.${id}.${side}${suffix}`, locale, {
        picture: picture && `${picture}-${id}`,
      });
    }
  });
  await tap(p, 'extract');
  await ready(p, 'base');
  const t = worldsTranslator(locale);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.worlds-route .worlds-rating')].map(el => el.textContent)),
    [t('rating', side === 'order' ? 0 : 6), t('rating', 3)]);
  await tap(p, 'enter');
  await ready(p, 'stop');
  await expectBeat(p, arrival, locale, key);
  assert.equal(await text(p, narrative), '');
}

const pattern = id => control(`pattern-${id}`);
const focusControl = (p, id) => p.evaluate(id => document.activeElement?.dataset.control === id, id);
const space = async p => {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await p.command('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
  }
};

async function stripDetails(p, t, locale, name) {
  await tap(p, 'items');
  await p.tap(`[data-inspector-stack="cargo:${strip}"]`);
  const detail = '.inspector-item-description';
  assert.equal(await text(p, '.inspector-detail h3'), t(strip));
  const passages = (await text(p, detail)).split('\n\n');
  assert.deepEqual(passages, t('stripDescription').split('\n\n'));
  assert.equal(passages.length, 3);
  assert.ok(await p.evaluate(sel => {
    const node = document.querySelector(sel);
    const content = node.closest('.inspector-body').getBoundingClientRect();
    // Inspectors can scroll. On short screens, bring the full text into view for the capture.
    if (node.getBoundingClientRect().bottom > content.bottom) node.scrollIntoView({ block: 'end' });
    const range = document.createRange();
    range.selectNodeContents(node);
    return getComputedStyle(node).whiteSpace === 'pre-line' &&
      [...range.getClientRects()].every(r => r.top >= content.top && r.bottom <= content.bottom &&
        r.left >= content.left && r.right <= content.right);
  }, detail), 'all three passages fit in the visible detail');
  if (locale === 'zh') assert.doesNotMatch(passages.join(''), /\p{Script=Latin}/u);
  await screenshot(p, `${name}-f21-decoded-strip`);
  await p.tap('[data-testid="close-drawer"]');
}

const badgeByViewport = new Map();
async function journey(p, width, height, locale, side) {
  const t = worldsTranslator(locale);
  const order = side === 'order';
  const name = `${locale}-${width}x${height}`;
  const prefix = `${name}-${side}`;
  await setup(p, locale, width, height);
  assert.equal(await raw(p), null, 'brief must not create a campaign');
  assert.equal(await text(p, arrival), t('brief'));
  await storyLayout(p);
  if (order) await screenshot(p, `${name}-f20-brief`);
  await p.evaluate(() => {
    const seed = document.querySelector('#worlds-seed'); seed.value = '0';
    seed.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await tap(p, 'start-warrior');
  await ready(p, 'base');
  await expectBeat(p, arrival, locale, 'arrival.base');
  assert.equal(await text(p, narrative), '');
  assert.deepEqual(await announcements(p), []);
  await layout(p);
  const campaign = await snapshot(p);
  assert.equal(campaign.seed, '0');
  assert.equal(await p.evaluate(() => document.querySelectorAll('.worlds-route [data-chaos="3"]').length), 2);
  await tap(p, 'enter');
  await ready(p, 'room');
  await expectChaos(p, t, 3);
  await layout(p);
  await verifyLang(p, locale, '.bands');
  await expectBeat(p, arrival, locale, 'arrival.kiln.room.0');
  assert.equal(await text(p, narrative), '');
  const aidQuote = t('aidDuel', t('colossusQuote'), 78, order ? 72 : 84) + ' · ' +
    t('aidTribute', t('coreQuote'), 50, order ? 55 : 45) + t('stays', t('rating', 3));
  const [verb, entity] = [`aid-${side}`, order ? 'runner' : 'stele'];
  const frame = `frame.kiln.room.0.aid.${side}`;
  await p.evaluate(sel => document.querySelector(sel).dispatchEvent(new PointerEvent('pointerover', { pointerType: 'mouse', bubbles: true })), card(verb));
  assert.equal(await text(p, mechanics), aidQuote);
  await expectBeat(p, narrative, locale, frame);
  await p.evaluate(sel => document.querySelector(sel).focus(), card(verb));
  assert.equal(await p.evaluate(() => document.activeElement.getAttribute('aria-description')), `${beat(frame, locale)} ${aidQuote}`);
  await p.tap(card(verb));
  assert.equal(await text(p, mechanics), aidQuote);
  await p.tap(target(order ? 'stele' : 'runner'));
  assert.equal(await text(p, narrative), '');
  assert.equal(await text(p, mechanics), t('wrongTarget'));
  assert.equal(await p.evaluate(() => document.activeElement.getAttribute('aria-description')), t('wrongTarget'));
  const old = await raw(p);
  await drag(p, verb, entity, { short: true });
  assert.equal(await raw(p), old, '57px quick flick does not grant aid');
  await drag(p, verb, entity, { line: `${t(order ? 'braceDrill' : 'pressureCut')} → ${t(entity)}`, quote: aidQuote, framing: beat(frame, locale), picture: `${prefix}-f21-aid-drag` });
  await p.settled();
  assert.equal((await snapshot(p)).scene.index, 1);
  await expectBeat(p, arrival, locale, 'arrival.kiln.room.1');
  const aidEcho = `echo.kiln.room.0.aid.${side}`;
  await expectBeat(p, narrative, locale, aidEcho);
  assert.deepEqual(await announcements(p), [beat(aidEcho, locale)]);
  await layout(p);
  await screenshot(p, `${prefix}-f21-exchange-echo`);
  const heard = await announcements(p);
  await p.evaluate(sel => document.querySelector(sel).dispatchEvent(new PointerEvent('pointerover', { pointerType: 'mouse', bubbles: true })), card('buy'));
  await expectBeat(p, narrative, locale, 'frame.kiln.buy');
  await p.evaluate(sel => document.querySelector(sel).dispatchEvent(new PointerEvent('pointerout', { pointerType: 'mouse', bubbles: true })), card('buy'));
  await expectBeat(p, narrative, locale, aidEcho);
  await select(p, 'buy', 'merchant');
  await sheet(p, 'buy');
  await tap(p, 'close-sheet');
  await p.until((sel, echo) => document.querySelector(sel).textContent === echo, narrative, beat(aidEcho, locale));
  assert.deepEqual(await announcements(p), heard);
  await buy(p, 'merchant', t, 'sealed-forge-core', 30);
  await deck(p, t, locale, order ? 'kiln-brace-drill' : 'kiln-pressure-cut', side, order ? 'dwarfGuard' : 'furnaceRebels',
    order && width === 390 ? name : null);
  await tap(p, 'items');
  const cargo = '.inspector-tile[data-card-category="cargo"]';
  assert.ok((await text(p, cargo)).includes(t('sealed-forge-core')));
  await p.tap(cargo);
  assert.equal(await text(p, '.inspector-item-description'), t('coreDescription'));
  await p.tap('[data-testid="close-drawer"]');
  await tap(p, 'pass');
  await p.settled();
  await expectBeat(p, arrival, locale, 'arrival.kiln.room.2');
  await expectBeat(p, narrative, locale, 'echo.kiln.room.1.pass');
  await select(p, verb, order ? 'keeper' : 'gauge');
  await ready(p, 'endpoint');
  await layout(p);
  const endpoint = await snapshot(p);
  assert.equal(bound(endpoint).length, 2);
  await expectBeat(p, arrival, locale, 'arrival.kiln.endpoint');
  await expectBeat(p, narrative, locale, `echo.kiln.room.2.aid.${side}`);
  await endpointOffer(p, t, locale, 'kiln', side, order ? 'duel' : 'deliver', order ? 'colossus' : 'crown-anvil',
    order ? 66 : 40, 'sealed-forge-core');
  await screenshot(p, `${prefix}-f21-confirm`);
  await tap(p, 'confirm-verb');
  if (order) {
    await ready(p, 'combat');
    assert.equal((await snapshot(p)).scene.combat.enemies[0].hp, 66);
    await finishFight(p, t, locale, width === 390 ? `${name}-f21-duel-drag` : null);
  }
  await ready(p, 'stop');
  await expectChaos(p, t, order ? 0 : 6);
  await expectBeat(p, arrival, locale, `arrival.kiln.stop.${side}`);
  await expectBeat(p, narrative, locale, order ? 'echo.kiln.victory.order' : 'echo.kiln.deliver.chaos');
  const badge = await settledBadge(p);
  assert.deepEqual(badge, ['rgb(242, 232, 210)', 'rgb(41, 40, 33)', 'rgb(169, 155, 127)', '700', 'tabular-nums']);
  if (order) badgeByViewport.set(name, badge);
  else assert.deepEqual(badge, badgeByViewport.get(name));
  const settled = await snapshot(p);
  assert.equal(settled.gold, order ? 69 : 29);
  assert.deepEqual(settled.items, order ? ['sealed-forge-core'] : []);
  assert.equal(bound(settled).length, 0);
  assert.equal(await text(p, '.notice'), t('purge', 2));
  assert.equal(await p.evaluate(() => !!document.querySelector('dialog[open]')), false);
  await layout(p);
  if (out) await p.until(() => !document.querySelector('.impact-fx').childElementCount);
  await screenshot(p, `${prefix}-f21-stop`);
  await tap(p, 'deck');
  assert.equal(await p.evaluate(() => document.querySelectorAll('.inspector-tile[data-origin-floor][data-rarity="special"]').length), 0);
  await p.tap('[data-testid="close-drawer"]');
  await settledLore(p, locale, side, false, `${prefix}-f21-settled`);
  if (order && width === 390) {
    await select(p, 'upgrade', 'runesmith');
    await sheet(p, 'upgrade');
    await tap(p, 'pick-card-1');
    await tap(p, 'confirm-verb');
    await p.settled();
    const upgraded = await snapshot(p);
    assert.equal(upgraded.gold, 49);
    assert.equal(upgraded.deck[0].upgraded, true);
  }
  await advance(p, 'room');
  assert.deepEqual((await snapshot(p)).scene, { kind: 'room', world: 'marsh', index: 0 });
  assert.equal(bound(await snapshot(p)).length, 0);
  assert.equal(await text(p, '.scene-heading h1'), t('reeds'));
  assert.equal(await p.evaluate(() => document.querySelector('.backdrop img').getAttribute('src')), './assets/art/worlds/f22-marsh.webp');
  await expectChaos(p, t, 3);
  await expectBeat(p, arrival, locale, 'arrival.marsh.room.0');
  await expectBeat(p, narrative, locale, 'echo.advance.marsh.room.0');
  await screenshot(p, `${prefix}-f22-arrival`);
  await isolated(p); // Also verify before reload resets the I/O log.
  await discovery(p, locale, order && width === 390 ? name : null);
  await expectChaos(p, t, 3);
  if (!order) {
    await p.tap(card('aid-order'));
    await expectBeat(p, narrative, locale, 'frame.marsh.room.0.aid.order');
    assert.equal(await text(p, mechanics), t('aidDuel', t('sovereignQuote'), 107, 101) + ' · ' +
      t('aidTribute', t('prismQuote'), 30, 35) + t('stays', t('rating', 3)));
    await p.tap(target('reedkeeper'));
    await p.settled();
    await buy(p, 'tinker', t, 'cut-prism', 20);
    await deck(p, t, locale, 'marsh-reed-stance', 'order', 'reedkeepers');
    await tap(p, 'pass');
    await p.settled();
    await select(p, 'aid-order', 'ferryman');
    await ready(p, 'endpoint');
    // The economy has no resale or income loop: 29g at Marsh entry cannot fund
    // both a 20g prism and even the cheapest (20g) tribute. Win the duel instead.
    const before = await raw(p);
    await select(p, 'deliver', 'prism-socket');
    assert.equal(await text(p, narrative), '');
    assert.equal(await text(p, mechanics), t('notEnoughGold'));
    await storyLayout(p);
    assert.equal(await raw(p), before);
    assert.equal(await p.evaluate(s => !document.querySelector(s).disabled, control('extract')), true);
    await endpointOffer(p, t, locale, 'marsh', 'order', 'duel', 'sovereign', 95);
    await tap(p, 'confirm-verb');
    await ready(p, 'combat');
    assert.equal((await snapshot(p)).scene.combat.enemies[0].hp, 95);
    await finishFight(p, t, locale);
    await expectChaos(p, t, 0);
    await expectBeat(p, arrival, locale, 'arrival.marsh.stop.order');
    await expectBeat(p, narrative, locale, 'echo.marsh.victory.order');
    await layout(p);
    if (out) await p.until(() => !document.querySelector('.impact-fx').childElementCount);
    await screenshot(p, `${name}-f22-stop-order`);
    await advance(p, 'previewBoundary');
    assert.equal(await text(p, '.scene-heading h1'), t('threshold'));
    await expectBeat(p, arrival, locale, 'arrival.previewBoundary');
    await expectBeat(p, narrative, locale, 'echo.advance.previewBoundary');
    assert.equal(await p.evaluate(() => document.querySelector('.backdrop img').getAttribute('src')), './assets/art/worlds/f23-spire.webp');
    assert.equal(await text(p, control('extract')), t('returnBoundary'));
    await layout(p);
    await screenshot(p, `${prefix}-f23-threshold`);
    await tap(p, 'extract');
    await ready(p, 'base');
    assert.deepEqual((await snapshot(p)).chaosByWorld, { kiln: 6, marsh: 0 });
    await expectBeat(p, narrative, locale, 'echo.extract');
  } else {
    // An Order victory in the Kiln leaves enough gold to test Marsh delivery.
    await select(p, 'aid-chaos', 'reed-marker');
    await p.settled();
    await buy(p, 'tinker', t, 'cut-prism', 20);
    await deck(p, t, locale, 'marsh-shard-feint', 'chaos', 'court');
    await tap(p, 'pass');
    await p.settled();
    await tap(p, 'pass');
    await ready(p, 'endpoint');
    await endpointOffer(p, t, locale, 'marsh', 'chaos', 'deliver', 'prism-socket', 25, 'cut-prism');
    await tap(p, 'confirm-verb');
    await ready(p, 'stop');
    await expectChaos(p, t, 6);
    assert.deepEqual((await snapshot(p)).items, ['sealed-forge-core']);
    assert.equal(await text(p, '.notice'), t('purge', 1));
    await expectBeat(p, arrival, locale, 'arrival.marsh.stop.chaos');
    await expectBeat(p, narrative, locale, 'echo.marsh.deliver.chaos');
    await layout(p);
    await screenshot(p, `${name}-f22-stop-chaos`);
    await advance(p, 'previewBoundary');
    await expectBeat(p, arrival, locale, 'arrival.previewBoundary');
    await expectBeat(p, narrative, locale, 'echo.advance.previewBoundary');
    await layout(p);
    await screenshot(p, `${prefix}-f23-threshold`);
  }
  assert.equal((await snapshot(p)).campaignId, campaign.campaignId);
  await isolated(p);
  console.log(`${prefix}: settlement, passage and isolation passed; 0.00px pre-release shift.`);
}

async function senateJourney(p, width, height, locale) {
  const t = worldsTranslator(locale);
  const name = `${locale}-${width}x${height}`;
  const initial = use(use(createCampaign({ seed: '0', campaignId: 'senate-journey' }), 'enter'), 'aid', 'runner');
  await setup(p, locale, width, height, { initial });
  await layout(p);
  const labels = await p.evaluate(() => [...document.querySelectorAll('.worlds-target strong')].map(el => el.textContent));
  assert.deepEqual(labels, ['merchant', 'ancestorHearth', 'researcher'].map(key => t(key)));
  await noWrites(p, async () => {
    await select(p, 'buy', 'researcher');
    assert.equal(await text(p, mechanics), t('wrongTarget'));
    await tap(p, 'page-discovery');
    for (const [verb, id, title] of [['talk', 'merchant', 'merchant'], ['talk', 'researcher', 'researcherTitle'],
      ['observe', 'hearth', 'ancestorHearth']]) {
      await loreSheet(p, verb, id, `lore.kiln.${id}.contested`, locale, { title: t(title) });
    }
    await tap(p, 'page-actions');
    await drag(p, 'decrypt', 'researcher', { line: `${t('decrypt')} → ${t('researcher')}`, quote: t('decryptForecast'),
      framing: beat('frame.kiln.decrypt', locale), picture: `${name}-f21-decrypt-drag` });
    await sheet(p, 'decrypt');
    assert.equal(await text(p, `${modal} h2`), t('researcherTitle'));
    assert.equal(await text(p, '#strip-prompt'), t('decryptPrompt'));
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.strip-marks')].map(el => el.textContent)), ['··—', '—··']);
    assert.ok((await text(p, pattern(solution))).includes(t(solution)));
    assert.ok((await text(p, pattern('long-short-short'))).includes(t('long-short-short')));
    await verifyLang(p, locale, modal);
    const printDisabled = () => p.evaluate(() => document.querySelector('[data-control="print-strip"]').disabled);
    assert.ok(await printDisabled());
    await screenshot(p, `${name}-f21-puzzle`);
    await tap(p, 'pattern-long-short-short');
    assert.equal(await text(p, '#strip-hint'), t('wrongPattern'));
    assert.ok(await printDisabled());
    await tap(p, 'pattern-short-short-long');
    assert.equal(await text(p, '#strip-hint'), undefined);
    assert.equal(await text(p, control('items')), '◈ 0');
    assert.equal(await printDisabled(), false);
    await tap(p, 'close-sheet');
    await p.until(() => document.activeElement?.dataset.cardId === 'decrypt' && !document.querySelector('dialog[open]'));
    // Open again using real keyboard activation on the verb and target.
    await p.key('Enter', 13);
    await p.evaluate(sel => document.querySelector(sel).focus(), target('researcher'));
    await p.key('Enter', 13);
    await sheet(p, 'decrypt');
    assert.ok(await focusControl(p, 'pattern-short-short-long'));
    await p.key('Tab');
    assert.ok(await focusControl(p, 'pattern-long-short-short'));
    await space(p);
    assert.equal(await text(p, '#strip-hint'), t('wrongPattern'));
    await p.key('Escape');
    await p.until(() => document.activeElement?.dataset.cardId === 'decrypt' && !document.querySelector('dialog[open]'));
    assert.equal(await text(p, control('items')), '◈ 0');
    await select(p, 'decrypt', 'researcher');
    await sheet(p, 'decrypt');
    await p.key('Enter', 13);
    assert.equal(await printDisabled(), false);
    assert.equal(await text(p, control('items')), '◈ 0');
  });
  if (width === 350) {
    await p.key('Tab'); // Other pattern, Cancel, then Print.
    await p.key('Tab');
    await p.key('Tab');
    assert.ok(await focusControl(p, 'print-strip'));
    await space(p);
  } else await tap(p, 'print-strip');
  await ready(p, 'room');
  assert.equal(await text(p, control('items')), '◈ 1');
  const printed = use(initial, 'decrypt', 'researcher', solution);
  assert.deepEqual(await snapshot(p), printed);
  await expectBeat(p, narrative, locale, 'echo.kiln.room.1.decrypt');
  assert.deepEqual(await announcements(p), [beat('echo.kiln.room.1.decrypt', locale)]);
  await reload(p, 'room');
  assert.equal(await p.evaluate(sel => document.querySelector(sel).getAttribute('aria-disabled'), card('decrypt')), 'true');
  await stripDetails(p, t, locale, name);
  await tap(p, 'pass');
  await p.settled();
  await select(p, 'aid-order', 'keeper');
  await ready(p, 'endpoint');
  await endpointOffer(p, t, locale, 'kiln', 'order', 'duel', 'colossus', 66);
  await tap(p, 'confirm-verb');
  await ready(p, 'combat');
  await finishFight(p, t, locale);
  await ready(p, 'stop');
  await expectChaos(p, t, 0);
  await expectBeat(p, arrival, locale, 'arrival.kiln.stop.order.seat');
  await expectBeat(p, narrative, locale, 'echo.kiln.victory.order.seat');
  assert.equal((await announcements(p)).at(-1), beat('echo.kiln.victory.order.seat', locale));
  assert.deepEqual((await snapshot(p)).items, [strip]);
  await layout(p);
  if (out) await p.until(() => !document.querySelector('.impact-fx').childElementCount);
  await screenshot(p, `${name}-seat-f21-stop`);
  await settledLore(p, locale, 'order', true, `${name}-seat-f21-settled`);
  await advance(p, 'room');
  await expectBeat(p, arrival, locale, 'arrival.marsh.room.0');
  assert.deepEqual((await snapshot(p)).items, [strip]);
  await isolated(p);
  console.log(`${name}-seat: three Exchange targets, 0 discovery/puzzle writes before Print, touch and keyboard, strip on reload, Senate victory and revisit passed; 0.00px pre-release shift.`);
}

async function kilnNavigation(p, locale, resumed) {
  await setup(p, locale, 390, 844, { kiln: true, resumed });
  if (resumed) await tap(p, 'settings');
  const link = `${resumed ? '.kiln-sheet[open]' : '.bands'} [data-testid="worlds-link"]`;
  assert.equal(await text(p, link), kilnTranslator(locale)('worldCampaign'));
  assert.equal(await p.evaluate(sel => document.querySelector(sel).getBoundingClientRect().height, link), 44);
  assert.deepEqual(await io(p, [KEY]), []);
  assert.equal(await raw(p), null);
  await screenshot(p, `${locale}-390x844-kiln-${resumed ? 'settings' : 'brief'}`);
  await p.tap(link);
  await p.until(() => location.pathname === '/worlds.html' && document.querySelector('#game.worlds[data-phase="brief"]'));
  assert.equal(await raw(p, KILN_SAVE_KEY), resumed ? legacyKilnExchange : null);
  assert.equal(await raw(p, SAVE_KEY), historicalCombat.raw);
  assert.deepEqual(await io(p, Object.keys(legacy)), []);
  assert.deepEqual(p.errors, []);
}

async function departures(p) {
  const t = worldsTranslator('en');
  let state = createCampaign({ seed: '0', campaignId: 'departure-check' });
  for (const [verb, entity] of [['enter'], ['aid', 'stele'], ['buy', 'merchant'], ['pass'], ['aid', 'gauge'],
    ['deliver', 'crown-anvil'], ['advance'], ['aid', 'reedkeeper']]) state = use(state, verb, entity);
  await setup(p, 'en', 350, 740, { initial: state });
  await tap(p, 'extract');
  await ready(p, 'base');
  assert.equal(await text(p, '.notice'), t('purge', 1));
  await expectBeat(p, narrative, 'en', 'echo.extract');
  assert.deepEqual(await announcements(p), [beat('echo.extract', 'en')]);
  assert.equal(bound(await snapshot(p)).length, 0);
  await tap(p, 'enter');
  await ready(p, 'stop');
  await advance(p, 'room');
  await select(p, 'aid-order', 'reedkeeper');
  await p.settled();
  await tap(p, 'pass');
  await p.settled();
  await select(p, 'aid-order', 'ferryman');
  await ready(p, 'endpoint');
  await select(p, 'duel', 'sovereign');
  await sheet(p, 'duel');
  await tap(p, 'confirm-verb');
  await ready(p, 'combat');
  await layout(p);
  for (let turn = 0; turn < 20 && await phase(p) === 'combat'; turn++) {
    await click(p, control('end-turn'));
    await p.settled();
  }
  await ready(p, 'base');
  assert.equal(await text(p, '.notice'), `${t('purge', 2)} ${t('defeatReturn')}`);
  await expectBeat(p, narrative, 'en', 'echo.defeat');
  const heard = await announcements(p);
  assert.equal(heard.at(-1), beat('echo.defeat', 'en'));
  await storyLayout(p);
  const defeated = await snapshot(p);
  assert.equal(defeated.hp, 80);
  assert.deepEqual(defeated.chaosByWorld, { kiln: 6, marsh: 3 });
  assert.equal(defeated.campaignId, state.campaignId);
  assert.equal(bound(defeated).length, 0);
  const bytes = await raw(p);
  await tap(p, 'settings');
  await sheet(p, 'preferences');
  assert.match(await text(p, modal), /Seed: 0/);
  assert.deepEqual(await p.evaluate(sel => [...document.querySelectorAll(`${sel} a`)].map(a => a.getAttribute('href')), modal),
    ['./index.html', './kiln.html']);
  await tap(p, 'lang-zh');
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'zh-CN');
  await expectBeat(p, narrative, 'zh', 'echo.defeat');
  await expectBeat(p, live, 'en', 'echo.defeat');
  await tap(p, 'lang-en');
  await expectBeat(p, narrative, 'en', 'echo.defeat');
  assert.deepEqual(await announcements(p), heard);
  await tap(p, 'new-campaign');
  await sheet(p, 'new-campaign');
  await tap(p, 'close-sheet');
  assert.equal(await raw(p), bytes);
  await tap(p, 'settings');
  await tap(p, 'new-campaign');
  await sheet(p, 'new-campaign');
  assert.equal(await raw(p), bytes);
  await tap(p, 'replace-rogue');
  await ready(p, 'base');
  const fresh = await snapshot(p);
  assert.equal(await text(p, narrative), '');
  assert.deepEqual(await announcements(p), heard);
  assert.notEqual(fresh.campaignId, defeated.campaignId);
  assert.deepEqual([fresh.revision, fresh.gold, fresh.heroId, fresh.chaosByWorld], [0, 99, 'rogue', { kiln: 3, marsh: 3 }]);
  await isolated(p);
  console.log('Worlds lifecycle: extraction and defeat purge, persistent Chaos, and confirmed replacement passed.');
}

const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium');
async function withPage(run) {
  const page = await browser.newPage();
  try { return await run(page); } finally { await page.closePage(); }
}
try {
  for (const locale of ['zh', 'en']) for (const resumed of [false, true]) await withPage(p => kilnNavigation(p, locale, resumed));
  for (const [width, height] of [[390, 844], [350, 740]]) for (const locale of ['zh', 'en']) {
    for (const side of ['order', 'chaos']) await withPage(p => journey(p, width, height, locale, side));
    await withPage(p => senateJourney(p, width, height, locale));
  }
  await withPage(departures);
  await withPage(async a => withPage(async b => {
    let endpoint = createCampaign({ seed: '0', campaignId: 'delivery-race' });
    for (const [verb, entity] of [['enter'], ['aid', 'stele'], ['buy', 'merchant'], ['pass'], ['aid', 'gauge']]) {
      endpoint = use(endpoint, verb, entity);
    }
    await setup(a, 'en', 390, 844, { initial: endpoint });
    await setup(b, 'en', 390, 844, { initial: endpoint, keep: true });
    const before = await raw(a);
    const meta = await metadata(a);
    assert.equal(await raw(b), before);
    for (const p of [a, b]) {
      await select(p, 'deliver', 'crown-anvil');
      await sheet(p, 'deliver');
      await observeTurns(p, false, KEY);
    }
    await holdAdmission(a);
    try {
      await Promise.all([a, b].map(p => click(p, control('confirm-verb'))));
      await Promise.all([a, b].map(p => p.until(() => race.queued === 1 && document.querySelector('[data-save-pending]'))));
      assert.equal(await raw(a), before, 'both native transactions queued before either debit');
    } finally { await a.evaluate(() => { window.releaseAdmission = true; }); }
    await Promise.all([a.settled(), b.settled()]);
    const phases = await Promise.all([a, b].map(phase));
    assert.deepEqual([...phases].sort(), ['endpoint', 'stop']);
    const winner = phases[0] === 'stop' ? a : b;
    const stale = winner === a ? b : a;
    assert.equal(await text(stale, '.save-conflict[open] h2'), worldsTranslator('en')('saveConflictTitle'));
    assert.deepEqual(await stale.evaluate(() => race.writes), []);
    assert.deepEqual(await winner.evaluate(() => race.writes), [await raw(winner)]);
    const state = await snapshot(winner);
    assert.deepEqual(state, use(endpoint, 'deliver', 'crown-anvil'));
    assert.equal(state.gold, endpoint.gold - 40);
    assert.equal((await metadata(winner)).generation, meta.generation + 1);
    await expectChaos(winner, worldsTranslator('en'), 6);
    await expectBeat(winner, narrative, 'en', 'echo.kiln.deliver.chaos');
    assert.deepEqual(await announcements(winner), [beat('echo.kiln.deliver.chaos', 'en')]);
    assert.equal(await text(stale, narrative), '');
    assert.equal(await text(stale, live), '');
    assert.deepEqual(await announcements(stale), []);
    await isolated(winner);
    await isolated(stale);
    await stale.evaluate(() => { window.reloading = true; });
    await tap(stale, 'reload-save');
    await ready(stale, 'stop');
    assert.deepEqual(await snapshot(stale), state);
    await expectChaos(stale, worldsTranslator('en'), 6);
    await expectBeat(stale, arrival, 'en', 'arrival.kiln.stop.chaos');
    assert.equal(await text(stale, narrative), '');
    assert.equal(await text(stale, live), '');
    assert.deepEqual(await announcements(stale), []);
    await isolated(stale);
  }));
  await withPage(async a => withPage(async b => {
    const shop = use(use(createCampaign({ campaignId: 'print-race' }), 'enter'), 'pass');
    await setup(a, 'en', 350, 740, { initial: shop });
    await setup(b, 'en', 350, 740, { initial: shop, keep: true });
    const before = await raw(a);
    const meta = await metadata(a);
    for (const p of [a, b]) {
      assert.equal(await raw(p), before);
      await select(p, 'decrypt', 'researcher');
      await sheet(p, 'decrypt');
      await tap(p, 'pattern-short-short-long');
      await observeTurns(p, false, KEY);
    }
    await holdAdmission(a);
    try {
      await Promise.all([a, b].map(p => click(p, control('print-strip'))));
      await Promise.all([a, b].map(p => p.until(() => race.queued === 1 && document.querySelector('[data-save-pending]'))));
      assert.equal(await raw(a), before, 'both native transactions queued before either Print');
    } finally { await a.evaluate(() => { window.releaseAdmission = true; }); }
    await Promise.all([a.settled(), b.settled()]);
    const counts = await Promise.all([a, b].map(p => text(p, control('items'))));
    assert.deepEqual([...counts].sort(), ['◈ 0', '◈ 1']);
    const winner = counts[0] === '◈ 1' ? a : b;
    const stale = winner === a ? b : a;
    const printed = use(shop, 'decrypt', 'researcher', solution);
    assert.equal(await text(stale, '.save-conflict[open] h2'), worldsTranslator('en')('saveConflictTitle'));
    assert.deepEqual(await stale.evaluate(() => race.writes), []);
    assert.deepEqual(await winner.evaluate(() => race.writes), [await raw(winner)]);
    assert.deepEqual(await snapshot(winner), printed);
    assert.equal((await metadata(winner)).generation, meta.generation + 1);
    assert.deepEqual(await announcements(winner), [beat('echo.kiln.room.1.decrypt', 'en')]);
    assert.deepEqual(await announcements(stale), []);
    await isolated(winner);
    await isolated(stale);
    await stale.evaluate(() => { window.reloading = true; });
    await tap(stale, 'reload-save');
    await ready(stale, 'room');
    assert.deepEqual(await snapshot(stale), printed);
    assert.equal(await text(stale, control('items')), '◈ 1');
    assert.equal(await text(stale, live), '');
    assert.deepEqual(await announcements(stale), []);
    await isolated(stale);
    console.log('Two-tab Print race: 1 grant, 1 stale loser, 1 durable write.');
  }));
  const webps = (await readdir(new URL('../../assets/', import.meta.url), { recursive: true })).filter(p => p.endsWith('.webp'));
  assert.equal(webps.length, 107);
  if (out) await writeFile(join(out, 'paths.txt'), [...new Set(screenshots)].sort().join('\n') + '\n');
  console.log(`Worlds: 12 journeys, 4 Kiln navigation checks, 1 lifecycle check, 2 real two-tab races, ${requests} allowed requests; 107 WebPs, zero unexpected requests or Chromium errors (${((performance.now() - start) / 1000).toFixed(2)}s).`);
} finally { await browser.close(); }
