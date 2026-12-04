// CHROMIUM_BIN=/path/to/chromium FONTCONFIG_FILE=/path/to/fonts.conf node tests/browser/worlds.mjs [/external/screenshots]
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { historicalCombat } from '../fixtures/compat.js';
import { legacyKilnExchange, nextStarterAction } from '../fixtures/kiln.js';
import { attackDamage, getCardDefinition } from '../../src/engine/effects.js';
import { createCampaign, currentRoom, dispatchWorld, resolveWorldVerb, floorSkill, planAttack, seededOffer } from '../../src/engine/world-v3.js';
import { EXPEDITION_LORE } from '../../src/worlds/expedition-defs.js';
import { SCENE_EVENT_POOLS } from '../../src/worlds/expedition-event-pools.js';
import { LOCALE_KEY, worldCopy } from '../../src/ui/i18n.js';
import { kilnTranslator } from '../../src/ui/kiln-copy.js';
import { KILN_SAVE_KEY } from '../../src/ui/kiln-storage.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { poolRoomCopy, worldsTranslator } from '../../src/ui/worlds-copy.js';
import { endpointConfirm, storyText } from '../../src/ui/worlds-story.js';
import { cardView, inspectorModifier } from '../../src/ui/viewmodel.js';
import { WORLDS_SAVE_KEY as KEY, worldsV3Codec as worldsCodec } from '../../src/ui/worlds-pool-storage.js';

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
    ...js('engine', 'world-expedition world-expedition-serialize world-pool world-pool-serialize world-v3 world-v3-serialize'),
    ...js('worlds', 'expedition-defs expedition-event-pools'),
    ...js('ui', 'worlds-app worlds-view worlds-copy worlds-storage worlds-pool-storage worlds-story'),
    ...images('relics/lodged-rivet relics/safety-valve relics/emberspoon relics/mirror-bead relics/reed-strainer relics/opal-spindle'),
    ...images('cards/steam-vent cards/brass-buckler cards/kiln-tap cards/glass-darts cards/opal-shell cards/dew-draught'),
    ...images('worlds/f22-marsh worlds/f23-spire enemies/valve-keeper enemies/piston-colossus enemies/sovereign-of-shards enemies/shard-minion enemies/furnace-warden enemies/alchemist-construct'),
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
  await ready(p, kiln ? resumed ? 'exchange' : 'brief' : ['duel', 'sceneCombat'].includes(initial?.scene.kind) ? 'combat' : initial?.scene.kind ?? 'brief');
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
const aimMouse = (p, selector, type = 'pointerover') => p.evaluate((sel, type) =>
  document.querySelector(sel).dispatchEvent(new PointerEvent(type, { pointerType: 'mouse', bubbles: true })), selector, type);
const sheet = (p, id) => p.until((sel, id) => document.querySelector(sel)?.dataset.sheet === id, modal, id);
const select = async (p, id, to) => { await p.tap(card(id)); await p.tap(target(to)); };
async function confirmAction(p, id, entity, sheetId, next) {
  await select(p, id, entity);
  await sheet(p, sheetId);
  await tap(p, 'confirm-verb');
  await ready(p, next);
}
const click = (p, sel) => p.evaluate(sel => {
  const node = document.querySelector(sel);
  if (!node) throw Error(`Missing control: ${sel}`);
  node.click();
}, sel);
const expectChaos = async (p, t, stars) => assert.equal(await text(p, '.worlds-rating'), t('rating', stars));
const beat = (key, locale) => storyText(key, locale === 'zh' ? 'zh-CN' : 'en');
const expectBeat = async (p, selector, locale, key) => {
  const line = beat(key, locale);
  assert.ok(line, `Missing story copy: ${key}`);
  assert.equal(await text(p, selector), line, key);
};
const eventKey = ({ scene, deal }) => `${scene.world}.event.${deal.ids[scene.index]}`;
async function fragment(p, t, state) {
  const { world, index } = state.scene;
  const title = id => t(poolRoomCopy[world][id].title);
  assert.equal(await text(p, '.worlds-kicker'), `${t(world)} · ${t('fragment', index + 1, 3)}`);
  assert.equal(await text(p, '.scene-heading h1'), title(state.deal.ids[index]));
  const stage = await text(p, '.stage-content');
  for (const id of state.deal.ids.slice(index + 1)) assert.ok(!stage.includes(title(id)), `Undiscovered fragment: ${id}`);
}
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
  const attack = id === 'attack';
  const quote = (attack ? t('duelForecast', t(entity), hpOrGold, result) :
    t('deliverForecast', t(entity), t(item), t('goldCost', hpOrGold), result)) + (world === 'kiln' ? t('travelPay', 60) : '');
  await layout(p);
  await p.tap(card(id));
  if (attack) {
    assert.equal(await text(p, mechanics), t('aimTarget'));
    await aimMouse(p, target(entity));
    assert.equal(await text(p, narrative), `${beat(`frame.${world}.duel.${side}`, locale)} · ${t('noAlly')}`);
  } else await expectBeat(p, narrative, locale, `frame.${world}.${id}.${side}`);
  assert.equal(await text(p, mechanics), quote);
  await storyLayout(p);
  await p.tap(target(entity));
  await sheet(p, id);
  assert.deepEqual(await p.evaluate(sel => [...document.querySelectorAll(sel)].map(node => node.textContent.trim()), paragraphs),
    [beat(endpointConfirm(world, side), locale), quote, ...(attack ? [t('noAlly')] : [])]);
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

const hands = {
  exchange: ['buy', 'train'], 'mirror-pool': ['buy', 'train'], 'guard-post': ['aid'], 'pressure-gate': ['aid'],
  'reed-beds': ['aid'], 'tinkers-toll': ['aid'], 'cipher-desk': ['decrypt', 'heal'],
  'elder-workshop': ['buy-relic', 'upgrade'], 'mirror-cache': ['buy-relic', 'upgrade'],
  'ration-vault': ['heal', 'sealed-tin'], 'echo-school': ['train', 'upgrade'], 'reed-school': ['train', 'heal'],
};
async function layout(p) {
  const result = await p.evaluate(() => {
    const one = s => document.querySelector(s);
    const slots = [...document.querySelectorAll('.worlds-forecast, .worlds-hand, .worlds-fixed')];
    const overflowing = ['#game', '.hud', '.stage-content', '.tray', '.worlds-targets', '.worlds-forecast', '.hand',
      '.worlds-hand .card-face', '.worlds-hand .card-copy'].flatMap(s =>
      [...document.querySelectorAll(s)].filter(e => e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight)
        .map(e => [s, e.textContent.trim()]));
    const r = el => el.getBoundingClientRect();
    const row = els => els.every((el, i) => !i || (r(el).left >= r(els[i - 1]).right && r(el).top === r(els[i - 1]).top));
    const actors = [...document.querySelectorAll('.worlds-target')];
    const hud = [...one('.hud-stats').children, ...one('.hud nav').children];
    const hudRect = r(one('.hud'));
    const within = el => r(el).left >= 0 && r(el).top >= 0 && r(el).right <= innerWidth && r(el).bottom <= innerHeight;
    const tileContents = actors.every(el => [...el.children].every((child, i, all) => r(child).left >= r(el).left &&
      r(child).right <= r(el).right && r(child).bottom <= r(el).bottom && (!i || r(child).top >= r(all[i - 1]).bottom)));
    const commands = [...document.querySelectorAll('.worlds-hand .card[data-card-id]')];
    const handRect = one('.worlds-hand') && r(one('.worlds-hand'));
    const rows = Object.values(Object.groupBy(commands, el => r(el).top));
    return { overflowing, targets: actors.length <= 3 && row(actors) && tileContents, width: r(one('#game')).width,
      hud: hud.every((el, i) => (!i || r(el).left >= r(hud[i - 1]).right) && r(el).bottom <= hudRect.bottom),
      fits: [...slots, ...actors, ...hud, ...document.querySelectorAll('.hand .card')].every(within),
      heights: slots.map(el => r(el).height), tabs: document.querySelectorAll('[data-verb-page]').length,
      rows: rows.map(els => els.length), cards: commands.map(el => el.dataset.cardId),
      commandsFit: rows.every(els => row(els) && els.every((el, i) => {
        const rect = r(el);
        return rect.top >= handRect.top && rect.bottom <= handRect.bottom && !el.querySelector('.cost') &&
          (!i || Math.abs(rect.left - r(els[i - 1]).right - 6) < .03);
      })),
      trayHeight: r(one('.tray')).height, toolbar: !!one('.tray-toolbar, [data-control="end-turn"]'),
      forward: [...document.querySelectorAll('[data-world-fixed]')].map(el => el.dataset.worldFixed),
    };
  });
  assert.deepEqual(result.overflowing, []);
  for (const key of ['targets', 'hud', 'fits', 'commandsFit']) assert.ok(result[key], `layout: ${key}`);
  assert.equal(result.tabs, 0);
  if (result.cards.length) {
    assert.equal(result.toolbar, false);
    assert.deepEqual(result.heights, [92, 150, 44]);
    assert.equal(result.trayHeight, 336);
    const state = await snapshot(p);
    const { kind, index } = state.scene;
    const legacy = state.deal?.layout === 'legacy1';
    const expected = kind === 'stop' ? [result.cards[0], 'talk', 'observe'] : kind === 'endpoint' ?
      ['attack', 'deliver', 'talk', 'observe'] :
      [...(legacy ? index === 1 ? ['buy', ...(state.scene.world === 'kiln' ? ['decrypt'] : [])] : ['aid'] :
        hands[state.deal.ids[index]]), 'talk', 'observe', ...(legacy ? [] : ['attack'])];
    assert.deepEqual(result.cards, expected);
    if (kind === 'stop') assert.ok(['heal', 'upgrade'].includes(result.cards[0]));
    assert.deepEqual(result.forward, [...(kind === 'stop' ? ['advance'] : kind === 'room' ? ['pass'] : []), 'extract']);
    assert.deepEqual(result.rows, result.width < 380 && expected.length >= 4 ?
      [expected.length - 2, 2] : [expected.length]);
  } else if (result.heights.length) assert.deepEqual(result.heights, [92, 44]);
  await storyLayout(p);
}
const point = (p, sel) => p.evaluate(sel => {
  const { x, y, width, height } = document.querySelector(sel).getBoundingClientRect();
  return { x: x + width / 2, y: y + height / 2 };
}, sel);
const touch = (p, type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
const rects = p => p.evaluate(() => [...document.querySelectorAll('.hud, .stage, [data-target-id], [data-card-id], .worlds-arrival, .worlds-forecast, .worlds-fixed, [data-testid="hand"]')]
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
const act = (state, action) => dispatchWorld(state, { ...action, campaignId: state.campaignId, revision: state.revision });
async function activateCombat(p, action) {
  if (action.type === 'END_TURN') return click(p, control('end-turn'));
  await click(p, card(action.cardInstanceId));
  await click(p, target(action.targetId ?? 'player'));
}
const bound = s => s.deck.filter(instance => floorSkill(instance.cardId));
const advance = async (p, kind) => { await tap(p, 'advance'); await ready(p, kind); };
async function buy(p, targetId, t, item, price) {
  const before = await snapshot(p);
  const locale = await p.evaluate(() => document.documentElement.lang === 'zh-CN' ? 'zh' : 'en');
  await p.tap(card('buy'));
  await expectBeat(p, narrative, locale, `frame.${eventKey(before)}.buy`);
  assert.equal(await text(p, mechanics), t('buyForecast', t(item), t('goldCost', price)));
  await storyLayout(p);
  await p.tap(target(targetId));
  await sheet(p, 'buy');
  assert.equal(await text(p, `${modal} p`), t('buyForecast', t(item), t('goldCost', price)));
  await tap(p, 'confirm-verb');
  await p.settled();
  assert.equal(await text(p, control('items')), `◈ ${before.items.length + 1}`);
  assert.deepEqual((await snapshot(p)).items, [...before.items, item]);
  await expectBeat(p, narrative, locale, `echo.${eventKey(before)}.buy`);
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
  await finishTurns(p, state);
}

// Seed 4019's Marsh witness: race the Sovereign, breaking a minion when the
// current hand can finish it. Unlike F21, passive blocking loses the race.
function nextMarshAction({ combat }) {
  const enemies = combat.enemies.filter(e => e.hp > 0);
  const choices = combat.hand.flatMap(card => {
    const def = getCardDefinition(combat, card);
    if (def.type !== 'attack' || def.cost > combat.player.energy) return [];
    return enemies.map(enemy => {
      const damage = Math.max(0, attackDamage(def.effects[0].amount, combat.player, enemy) - (def.id === 'breaching-blow' ? 0 : enemy.block));
      const lethal = damage >= enemy.hp;
      const worth = lethal && enemy.id === 'enemy-1' ? 1000 : Math.min(enemy.hp, damage) + (lethal ? 3 : 0);
      return { cardInstanceId: card.id, targetId: enemy.id, score: worth / Math.sqrt(def.cost) };
    });
  }).sort((a, b) => b.score - a.score);
  const { score, ...pick } = choices[0] ?? {};
  return score > 0 ? { type: 'PLAY_CARD', ...pick } : { type: 'END_TURN' };
}

async function finishTurns(p, state) {
  const marsh = state.scene.world === 'marsh';
  let summon = false, injection = false;
  for (let turn = 0; state.scene.kind === 'duel' && turn < 60; turn++) {
    const { combat } = state.scene;
    summon ||= combat.enemies.some(e => e.definition.id === 'shard-minion');
    injection ||= combat.nextTempId > 1;
    const skill = combat.hand.find(c => floorSkill(c.cardId));
    const action = skill ? { type: 'PLAY_CARD', cardInstanceId: skill.id, targetId: 'player' } :
      marsh ? nextMarshAction(state.scene) : nextStarterAction(state.scene);
    // Keyboard-style activation keeps the long duel path fast; the opening used real touch.
    await activateCombat(p, action);
    await p.settled();
    const next = await snapshot(p);
    assert.equal(next.revision, state.revision + 1);
    state = next;
  }
  assert.equal(state.scene.kind, 'stop');
  if (marsh) assert.ok(summon && injection, 'Sovereign uses minion and Dazed');
}

async function discovery(p, locale, prefix) {
  const payloads = () => p.evaluate(() => Object.keys(localStorage).sort().map(key => [key, nativeGetItem.call(localStorage, key)]));
  const before = await payloads();
  const meta = await metadata(p);
  const index = await p.evaluate(() => attempts.length);
  await layout(p);
  await expectBeat(p, narrative, locale, 'echo.advance.marsh.event.reed-beds');
  assert.equal(await text(p, mechanics), worldsTranslator(locale)('gesture'));
  const heard = await announcements(p);
  assert.equal(await text(p, `${target('reed-marker')} small`), locale === 'zh' ? '物件' : 'Fixture');
  assert.ok(await p.evaluate((a, b) => document.querySelector(`${a} .art path`).getAttribute('d') !==
    document.querySelector(`${b} .art path`).getAttribute('d'), target('reedkeeper'), target('reed-marker')));
  await select(p, 'talk', 'reed-marker');
  assert.equal(await text(p, narrative), '');
  assert.equal(await text(p, mechanics), locale === 'zh' ? '请对物件使用「观察」。' : 'Use Observe for fixtures.');
  for (const [verb, id] of [['talk', 'reedkeeper'], ['observe', 'reed-marker']]) {
    await p.tap(card(verb));
    if (verb === 'talk') {
      assert.equal(await text(p, mechanics), worldsTranslator(locale)('aimTarget'));
      await aimMouse(p, target(id));
    }
    await expectBeat(p, narrative, locale, `frame.marsh.event.reed-beds.${verb}`);
    await p.tap(target(id));
    await sheet(p, 'lore');
    const lore = SCENE_EVENT_POOLS.marsh.events.find(event => event.id === 'reed-beds').lore;
    assert.equal(await text(p, `${modal} .drawer-content p`), lore[id][vernacular(locale)]);
    if (prefix) await screenshot(p, `${prefix}-f22-${verb}`);
    if (verb === 'talk') await p.key('Escape');
    else await tap(p, 'close-sheet');
    await p.until(id => document.activeElement?.dataset.cardId === id && !document.querySelector('.worlds-sheet[open]'), verb);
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
  await expectBeat(p, arrival, locale, 'arrival.marsh.event.reed-beds');
  assert.equal(await text(p, narrative), '');
  assert.equal(await text(p, live), '');
  assert.deepEqual(await announcements(p), []);
}

const vernacular = locale => locale === 'zh' ? 'zh-CN' : 'en';

async function loreSheet(p, verb, id, localized, locale, { title, picture } = {}) {
  await select(p, verb, id);
  await sheet(p, 'lore');
  assert.equal(await text(p, paragraphs), localized[vernacular(locale)]);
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
  assert.equal(await text(p, narrative), kind === 'combat' ? undefined : '');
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
    for (const [verb, id] of side === 'order' ? [['talk', 'runesmith'], ['observe', 'hearth']] : [['talk', 'keeper'], ['observe', 'gauge']]) {
      await loreSheet(p, verb, id, EXPEDITION_LORE[`lore.kiln.${id}.${side}${suffix}`], locale, {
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
  const seed = order ? '7767' : '4019';
  await p.evaluate(value => {
    const seed = document.querySelector('#worlds-seed'); seed.value = value;
    seed.dispatchEvent(new Event('input', { bubbles: true }));
  }, seed);
  await tap(p, 'start-warrior');
  await ready(p, 'base');
  await expectBeat(p, arrival, locale, 'arrival.base');
  assert.equal(await text(p, narrative), '');
  assert.deepEqual(await announcements(p), []);
  await layout(p);
  const campaign = await snapshot(p);
  assert.equal(campaign.seed, seed);
  assert.equal(campaign.schema, 'worlds/3');
  assert.equal(await p.evaluate(() => document.querySelectorAll('.worlds-route [data-chaos="3"]').length), 2);
  await tap(p, 'enter');
  await ready(p, 'room');
  await expectChaos(p, t, 3);
  await layout(p);
  await verifyLang(p, locale, '.bands');
  const entered = await snapshot(p);
  assert.deepEqual(entered.deal.ids, ['guard-post', 'exchange', 'pressure-gate']);
  await fragment(p, t, entered);
  await expectBeat(p, arrival, locale, 'arrival.kiln.event.guard-post');
  assert.equal(await text(p, narrative), '');
  const aidQuote = t(side) + ' · ' + t('aidHp', 4) + t('aidDuel', t('colossusQuote'), 78, order ? 72 : 84) + ' · ' +
    t('aidTribute', t('coreQuote'), 50, order ? 55 : 45);
  const [verb, entity] = ['aid', order ? 'runner' : 'rebel-scout'];
  const frame = `frame.kiln.event.guard-post.aid.${side}`;
  await aimMouse(p, card(verb));
  assert.equal(await text(p, mechanics), t('aimTarget'));
  await p.tap(card(verb));
  assert.equal(await text(p, mechanics), t('aimTarget'));
  await aimMouse(p, target(entity));
  assert.equal(await text(p, mechanics), aidQuote);
  await expectBeat(p, narrative, locale, frame);
  await p.tap(target('stele'));
  assert.equal(await text(p, narrative), '');
  assert.equal(await text(p, mechanics), t('wrongTarget'));
  const old = await raw(p);
  await drag(p, verb, entity, { short: true });
  assert.equal(await raw(p), old, '57px quick flick does not grant aid');
  await drag(p, verb, entity, { line: `${t('aid')} → ${order ? t(entity) : locale === 'zh' ? '叛军斥候' : 'Rebel Scout'}`, quote: aidQuote, framing: beat(frame, locale), picture: `${prefix}-f21-aid-drag` });
  await sheet(p, 'aid');
  assert.equal(await text(p, paragraphs), aidQuote);
  assert.equal(await raw(p), old, 'no HP debit before confirmation');
  await tap(p, 'confirm-verb');
  await p.settled();
  const aided = await snapshot(p);
  assert.equal(aided.scene.index, 1);
  assert.equal(aided.hp, entered.hp - 4);
  assert.equal(aided.chaosByWorld.kiln, 3);
  await fragment(p, t, aided);
  await expectBeat(p, arrival, locale, 'arrival.kiln.event.exchange');
  const aidEcho = `echo.kiln.event.guard-post.aid.${side}`;
  await expectBeat(p, narrative, locale, aidEcho);
  assert.deepEqual(await announcements(p), [beat(aidEcho, locale)]);
  await layout(p);
  await screenshot(p, `${prefix}-f21-exchange-echo`);
  const heard = await announcements(p);
  await p.evaluate(sel => document.querySelector(sel).dispatchEvent(new PointerEvent('pointerover', { pointerType: 'mouse', bubbles: true })), card('buy'));
  await expectBeat(p, narrative, locale, 'frame.kiln.event.exchange.buy');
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
  await fragment(p, t, await snapshot(p));
  await expectBeat(p, arrival, locale, 'arrival.kiln.event.pressure-gate');
  await expectBeat(p, narrative, locale, 'echo.kiln.event.exchange.pass');
  await confirmAction(p, verb, order ? 'shelter-guard' : 'keeper', 'aid', 'endpoint');
  await layout(p);
  const endpoint = await snapshot(p);
  assert.equal(bound(endpoint).length, 2);
  await expectBeat(p, arrival, locale, 'arrival.kiln.endpoint');
  await expectBeat(p, narrative, locale, `echo.kiln.event.pressure-gate.aid.${side}`);
  await endpointOffer(p, t, locale, 'kiln', side, order ? 'attack' : 'deliver', order ? 'colossus' : 'crown-anvil',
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
  assert.equal(settled.gold, order ? 129 : 89);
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
    assert.equal(upgraded.gold, 109);
    assert.equal(upgraded.deck[0].upgraded, true);
  }
  if (!order) await confirmAction(p, 'heal', 'keeper', 'heal', 'stop');
  await advance(p, 'room');
  const marsh = await snapshot(p);
  assert.deepEqual(marsh.scene, { kind: 'room', world: 'marsh', index: 0 });
  assert.deepEqual(marsh.deal.ids, ['reed-beds', 'mirror-pool', 'tinkers-toll']);
  await fragment(p, t, marsh);
  assert.equal(bound(await snapshot(p)).length, 0);
  assert.equal(await text(p, '.scene-heading h1'), t('reeds'));
  assert.equal(await p.evaluate(() => document.querySelector('.backdrop img').getAttribute('src')), './assets/art/worlds/f22-marsh.webp');
  await expectChaos(p, t, 3);
  await expectBeat(p, arrival, locale, 'arrival.marsh.event.reed-beds');
  await expectBeat(p, narrative, locale, 'echo.advance.marsh.event.reed-beds');
  await screenshot(p, `${prefix}-f22-arrival`);
  await isolated(p); // Also verify before reload resets the I/O log.
  await discovery(p, locale, order && width === 390 ? name : null);
  await expectChaos(p, t, 3);
  if (!order) {
    await p.tap(card('aid'));
    assert.equal(await text(p, mechanics), t('aimTarget'));
    await aimMouse(p, target('reedkeeper'));
    await expectBeat(p, narrative, locale, 'frame.marsh.event.reed-beds.aid.order');
    assert.equal(await text(p, mechanics), t('order') + ' · ' + t('aidHp', 4) + t('aidDuel', t('sovereignQuote'), 107, 101) + ' · ' +
      t('aidTribute', t('prismQuote'), 30, 35));
    await storyLayout(p);
    await p.tap(target('reedkeeper'));
    await sheet(p, 'aid');
    await tap(p, 'confirm-verb');
    await p.settled();
    await buy(p, 'tinker', t, 'cut-prism', 20);
    await deck(p, t, locale, 'marsh-reed-stance', 'order', 'reedkeepers');
    await tap(p, 'pass');
    await p.settled();
    await confirmAction(p, 'aid', 'ferryman', 'aid', 'endpoint');
    // The F21 travel credit now funds both deliveries, even at this higher
    // quote. Check the real quote and back out to take the Order duel instead.
    await noWrites(p, async () => {
      await endpointOffer(p, t, locale, 'marsh', 'chaos', 'deliver', 'prism-socket', 40, 'cut-prism');
      await tap(p, 'close-sheet');
      await p.until(() => !document.querySelector('dialog[open]'));
    });
    assert.equal(await p.evaluate(s => !document.querySelector(s).disabled, control('extract')), true);
    await endpointOffer(p, t, locale, 'marsh', 'order', 'attack', 'sovereign', 95);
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
    await confirmAction(p, 'aid', 'shard-scout', 'aid', 'room');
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
  const initial = use(use(createCampaign({ seed: '39', campaignId: 'senate-journey' }), 'enter'), 'aid', 'runner');
  const room = currentRoom(initial);
  assert.equal(room.id, 'cipher-desk');
  await setup(p, locale, width, height, { initial });
  await layout(p);
  const labels = await p.evaluate(() => [...document.querySelectorAll('.worlds-target strong')].map(el => el.textContent));
  assert.deepEqual(labels, ['researcher', 'relay'].map(key => t(key)));
  await fragment(p, t, initial);
  await noWrites(p, async () => {
    await select(p, 'heal', 'researcher');
    assert.equal(await text(p, mechanics), t('needsStrip'));
    await storyLayout(p);
    for (const [verb, id, title] of [['talk', 'researcher', 'researcherTitle'], ['observe', 'relay', 'relay']]) {
      await loreSheet(p, verb, id, room.lore[id], locale, { title: t(title) });
    }
    await drag(p, 'decrypt', 'researcher', { line: `${t('decrypt')} → ${t('researcher')}`, quote: t('decryptForecast'),
      framing: beat('frame.kiln.event.cipher-desk.decrypt', locale), picture: `${name}-f21-decrypt-drag` });
    await sheet(p, 'decrypt');
    assert.equal(await text(p, `${modal} h2`), t('researcherTitle'));
    assert.equal(await text(p, '#strip-prompt'), t('cipherPrompt'));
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
  await expectBeat(p, narrative, locale, 'echo.kiln.event.cipher-desk.decrypt');
  assert.deepEqual(await announcements(p), [beat('echo.kiln.event.cipher-desk.decrypt', locale)]);
  await reload(p, 'room');
  assert.equal(await p.evaluate(sel => document.querySelector(sel).getAttribute('aria-disabled'), card('decrypt')), 'true');
  await stripDetails(p, t, locale, name);
  await p.tap(card('heal'));
  const healQuote = t('cappedHeal', 12, 4, t('goldCost', 15));
  assert.equal(await text(p, mechanics), healQuote);
  await storyLayout(p);
  await p.tap(target('researcher'));
  await sheet(p, 'heal');
  assert.equal(await text(p, paragraphs), healQuote);
  await tap(p, 'confirm-verb');
  await p.settled();
  assert.deepEqual(await snapshot(p), use(printed, 'heal', 'researcher'));
  await expectBeat(p, narrative, locale, 'echo.kiln.event.cipher-desk.heal');
  await tap(p, 'pass');
  await ready(p, 'endpoint');
  await endpointOffer(p, t, locale, 'kiln', 'order', 'attack', 'colossus', 72);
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
  const next = await snapshot(p);
  await fragment(p, t, next);
  await expectBeat(p, arrival, locale, `arrival.${eventKey(next)}`);
  assert.deepEqual(next.items, [strip]);
  await isolated(p);
  console.log(`${name}-seat: 0 discovery/puzzle writes before Print, touch and keyboard, strip on reload, treatment, Senate victory and revisit passed; 0.00px pre-release shift.`);
}

async function poolSite(p, state, locale) {
  const room = currentRoom(state);
  const t = worldsTranslator(locale);
  await fragment(p, t, state);
  await expectBeat(p, arrival, locale, `arrival.${eventKey(state)}`);
  await layout(p);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.worlds-target')].map(el => el.dataset.targetId)),
    room.targets.map(({ id }) => id));
  const art = await p.evaluate(() => [...document.querySelectorAll('.worlds-target .art')].map(el =>
    el.querySelector('img')?.getAttribute('src') ?? el.querySelector('path')?.getAttribute('d')));
  assert.equal(new Set(art).size, room.targets.length, 'cast and fixture have distinct art');
  await verifyLang(p, locale, '.bands');
  return room;
}

async function paidOffer(p, state, locale, kind, { picture, dragging = false } = {}) {
  const t = worldsTranslator(locale);
  const { world } = state.scene;
  const room = currentRoom(state);
  const id = kind === 'relic' ? 'buy-relic' : 'train';
  const to = room.choices[id].targetId;
  const wrong = room.targets[1].id;
  const { def, cost, clue } = seededOffer(state, world, kind);
  const name = worldCopy(locale, def);
  const price = t('goldCost', cost);
  const rules = kind === 'relic' ? inspectorModifier(def, world === 'kiln' ? 21 : 22, 'relic', [], locale).hooks
    .map(({ label, effects }) => `${label}: ${effects.join(' · ')}`).join(' · ') : cardView(def, def.id, [], locale).rules;
  assert.equal(await text(p, `${card(id)} .card-micro`), name, 'offer is face-up without selecting it');
  assert.equal(await text(p, `${card(id)} .price`), t('goldShort', cost));
  const before = await raw(p);
  await p.tap(card(id));
  assert.equal(await p.evaluate(sel => document.querySelector(sel).dataset.dropState, target(to)), 'valid');
  assert.equal(await p.evaluate(sel => document.querySelector(sel).dataset.dropState, target(wrong)), 'idle');
  await p.tap(target(wrong));
  assert.equal(await text(p, mechanics), t('wrongTarget'));
  assert.equal(await text(p, modal), undefined);
  await p.evaluate(sel => document.querySelector(sel).dispatchEvent(new PointerEvent('pointerover', { pointerType: 'mouse', bubbles: true })), card(id));
  const quote = await text(p, mechanics);
  for (const token of [name, price, rules, ...(clue ? [clue[vernacular(locale)]] : [])]) assert.ok(quote.includes(token), `${id}: ${token}`);
  const frame = `frame.${eventKey(state)}.${id}`;
  await expectBeat(p, narrative, locale, frame);
  await storyLayout(p);
  if (dragging) await drag(p, id, to, { quote, framing: beat(frame, locale), picture });
  else {
    if (picture) await screenshot(p, picture);
    await select(p, id, to);
  }
  await sheet(p, id);
  assert.equal(await text(p, paragraphs), quote);
  await verifyLang(p, locale, modal);
  assert.equal(await raw(p), before);
  if (picture) await screenshot(p, `${picture}-confirm`);
  await tap(p, 'confirm-verb');
  await ready(p, state.scene.index === 2 ? 'endpoint' : 'room');
  assert.deepEqual(await snapshot(p), use(state, id, to));
  await expectBeat(p, narrative, locale, `echo.${eventKey(state)}.${id}`);
  await storyLayout(p);
  return def;
}

async function painted(p, selector, path) {
  await p.until((sel, src) => [...document.querySelectorAll(`${sel} img`)].some(img =>
    img.getAttribute('src') === src && img.complete && img.naturalWidth > 0), selector, path);
}

async function upgradeCard(p, state, locale, id, to) {
  const t = worldsTranslator(locale);
  const before = await raw(p);
  await select(p, 'upgrade', to);
  await sheet(p, 'upgrade');
  assert.equal(await text(p, paragraphs), t('upgradeForecast', t('goldCost', 20)));
  const pick = control(`pick-${id}`);
  await p.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: 'nearest' }), pick);
  await p.tap(pick);
  const instance = state.deck.find(card => card.id === id);
  const { def } = ['kiln', 'marsh'].map(world => seededOffer(state, world, 'specialty')).find(({ def }) => def.id === instance.cardId);
  assert.ok((await text(p, `${modal} .drawer-content`)).includes(`${worldCopy(locale, def)}+`));
  assert.equal(await raw(p), before);
  await tap(p, 'confirm-verb');
  const next = use(state, 'upgrade', to, id);
  await ready(p, next.scene.kind);
  assert.deepEqual(await snapshot(p), next);
}

async function prizes(p, width, height, locale) {
  const t = worldsTranslator(locale);
  const name = `${locale}-${width}x${height}`;
  const initial = use(createCampaign({ seed: '59', campaignId: 'kiln-prizes' }), 'enter');
  assert.deepEqual(initial.deal.ids, ['elder-workshop', 'echo-school', 'exchange']);
  const checkPrizeAttack = (state, targetId, kind) => noWrites(p, async () => {
    assert.equal((await openAttack(p, state, locale, targetId)).reward?.kind, kind);
    await p.key('Escape');
    await p.until(() => !document.querySelector('dialog[open]'));
  });
  await setup(p, locale, width, height, { initial });
  await poolSite(p, initial, locale);
  await checkPrizeAttack(initial, 'repair-bot', 'relic');
  const relic = await paidOffer(p, initial, locale, 'relic', { picture: `${name}-f21-relic-offer`, dragging: true });
  assert.equal(relic.id, 'lodged-rivet');
  const school = await snapshot(p);
  await poolSite(p, school, locale);
  await checkPrizeAttack(school, 'guard-tutor', 'specialty');
  const specialty = await paidOffer(p, school, locale, 'specialty', { picture: `${name}-f21-specialty-offer`, dragging: true });
  assert.equal(specialty.id, 'kiln-tap');
  await buy(p, 'merchant', t, 'sealed-forge-core', 30);
  await tap(p, 'items');
  const tablet = '.inspector-tile[data-card-category="relic"][data-card-type="relic"]';
  await painted(p, tablet, relic.art);
  assert.match(await p.evaluate(sel => getComputedStyle(document.querySelector(sel)).clipPath, tablet), /^polygon/);
  assert.equal(await text(p, '#inspector-title'), t('items'));
  assert.ok((await text(p, tablet)).includes(worldCopy(locale, relic)));
  assert.ok((await text(p, '.inspector-tile[data-card-category="cargo"]')).includes(t('sealed-forge-core')));
  await screenshot(p, `${name}-f21-relic-tablet`);
  await p.tap(tablet);
  await painted(p, '.inspector-detail[data-card-type="relic"]', relic.art);
  assert.ok((await text(p, '.inspector-hook')).includes(locale === 'zh' ? '敏捷' : 'Dexterity'));
  await p.tap('[data-testid="close-drawer"]');
  await tap(p, 'deck');
  const tileImage = `.inspector-tile img[src="${specialty.art}"]`;
  await painted(p, '.inspector-tile', specialty.art);
  await p.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: 'nearest' }), tileImage);
  await screenshot(p, `${name}-f21-specialty-deck`);
  await p.tap('[data-testid="close-drawer"]');
  await tap(p, 'pass');
  await ready(p, 'endpoint');
  await endpointOffer(p, t, locale, 'kiln', 'order', 'attack', 'colossus', 78);
  await tap(p, 'confirm-verb');
  await ready(p, 'combat');
  await painted(p, `.hand ${card('card-11')}`, specialty.art);
  await layout(p);
  await screenshot(p, `${name}-f21-specialty-hand`);
  const opening = await snapshot(p);
  assert.equal(opening.scene.combat.player.statuses.dexterity, 1, 'riveted Dexterity really fired');
  assert.deepEqual(opening.scene.combat.modifiers.map(def => def.id), [relic.id]);
  await select(p, 'card-11', 'enemy-1');
  await p.settled();
  const active = await snapshot(p);
  assert.ok(active.scene.combat.discardPile.some(({ id }) => id === 'card-11'));
  assert.ok(active.scene.combat.enemies[0].hp < opening.scene.combat.enemies[0].hp);
  await finishTurns(p, active);
  await upgradeCard(p, await snapshot(p), locale, 'card-11', 'runesmith');
  await isolated(p);
}

async function rations(p, width, height, locale, hp, outcome) {
  const t = worldsTranslator(locale);
  const name = `${locale}-${width}x${height}`;
  const seed = outcome === 16 ? 10 : 2;
  const initial = { ...use(createCampaign({ seed, campaignId: 'ration-vault' }), 'enter'), hp };
  await setup(p, locale, width, height, { initial });
  assert.equal((await poolSite(p, initial, locale)).id, 'ration-vault');
  const capped = t('tinForecast', t('goldCost', 15), `${t('tinOdds', 50, 8)} / ${t('tinOdds', 50, 16)}`, 80 - hp);
  const expectedHeal = hp <= 68 ? t('healForecast', 12, t('goldCost', 15)) : t('cappedHeal', 12, 80 - hp, t('goldCost', 15));
  await noWrites(p, async () => {
    for (const [id, to, quote] of [['heal', 'cook', expectedHeal], ['sealed-tin', 'ration-tin', capped]]) {
      await select(p, id, to === 'cook' ? 'ration-tin' : 'cook');
      assert.equal(await text(p, mechanics), t('wrongTarget'));
      await p.tap(card(id));
      assert.equal(await text(p, mechanics), hp === 80 ? t('fullHealth') : quote);
      await storyLayout(p);
      if (hp === 80) {
        assert.equal(await p.evaluate(sel => document.querySelector(sel).getAttribute('aria-disabled'), card(id)), 'true');
        await p.tap(target(to));
        assert.equal(await text(p, modal), undefined);
      } else {
        if (id === 'sealed-tin') await screenshot(p, `${name}-f21-tin-forecast`);
        await p.tap(target(to));
        await sheet(p, id);
        assert.equal(await text(p, paragraphs), quote);
        await tap(p, 'close-sheet');
        await p.until(() => !document.querySelector('dialog[open]'));
      }
    }
  });
  if (hp < 80) {
    await confirmAction(p, 'sealed-tin', 'ration-tin', 'sealed-tin', 'room');
    const actual = await snapshot(p);
    assert.equal(actual.gold, initial.gold - 15);
    assert.equal(actual.hp - hp, outcome);
    assert.deepEqual(actual, use(initial, 'sealed-tin', 'ration-tin'));
    const line = `${beat('echo.kiln.event.ration-vault.sealed-tin', locale)} ${t('healed', outcome)}`;
    assert.equal(await text(p, narrative), line);
    assert.equal(await text(p, live), line);
    assert.deepEqual(await announcements(p), [line]);
    await storyLayout(p);
    await screenshot(p, `${name}-f21-tin-outcome`);
  }
  await isolated(p);
}

function reachMarsh(seed, train = false) {
  let state = use(createCampaign({ seed, campaignId: 'marsh-services' }), 'enter');
  while (state.scene.kind === 'room') {
    const room = currentRoom(state);
    if (room.supply) state = use(state, 'buy', 'merchant');
    state = train && room.supply ? use(state, 'train', 'merchant') : use(state, 'pass');
  }
  return use(use(state, 'deliver', 'crown-anvil'), 'advance');
}

async function contestedUpgrade(p, event) {
  const locale = 'zh';
  const entry = (seed) => use(createCampaign({ seed, campaignId: 'contested-upgrade' }), 'enter');
  const { initial, targetId } = {
    'elder-workshop': () => ({ initial: use(entry('16'), 'train', 'guard-tutor'), targetId: 'repair-bot' }),
    'echo-school': () => ({ initial: use(entry(3), 'train', 'merchant'), targetId: 'guard-tutor' }),
    'mirror-cache': () => ({ initial: reachMarsh(1, true), targetId: 'lapidary' }),
  }[event]();
  assert.equal(currentRoom(initial).id, event);
  await setup(p, locale, 350, 740, { initial });
  await poolSite(p, initial, locale);
  await upgradeCard(p, initial, locale, 'card-11', targetId);
  await isolated(p);
}

async function reedSchool(p) {
  const locale = 'en';
  const t = worldsTranslator(locale);
  const initial = { ...reachMarsh(2), hp: 66 };
  await setup(p, locale, 350, 740, { initial });
  assert.equal((await poolSite(p, initial, locale)).id, 'reed-school');
  await noWrites(p, async () => {
    await select(p, 'heal', 'reed-tutor');
    await sheet(p, 'heal');
    assert.equal(await text(p, paragraphs), t('healForecast', 12, t('goldCost', 15)));
    await tap(p, 'close-sheet');
    await p.until(() => !document.querySelector('dialog[open]'));
  });
  await paidOffer(p, initial, locale, 'specialty', { dragging: true });
  await isolated(p);
}

async function marshPrizes(p, locale) {
  const t = worldsTranslator(locale);
  const entry = use(createCampaign({ seed: 1, campaignId: 'marsh-prizes' }), 'enter');
  await setup(p, locale, 350, 740, { initial: entry });
  await poolSite(p, entry, locale);
  await buy(p, 'merchant', t, 'sealed-forge-core', 30);
  await paidOffer(p, await snapshot(p), locale, 'specialty');
  await tap(p, 'pass');
  await ready(p, 'room');
  await tap(p, 'pass');
  await ready(p, 'endpoint');
  await confirmAction(p, 'deliver', 'crown-anvil', 'deliver', 'stop');
  await advance(p, 'room');
  const cache = await snapshot(p);
  assert.deepEqual(cache.deal.ids, ['mirror-cache', 'mirror-pool', 'reed-school']);
  await poolSite(p, cache, locale);
  const relic = await paidOffer(p, cache, locale, 'relic');
  assert.equal(relic.id, 'reed-strainer');
  const pool = await snapshot(p);
  await poolSite(p, pool, locale);
  const specialty = await paidOffer(p, pool, locale, 'specialty');
  const school = await snapshot(p);
  await poolSite(p, school, locale);
  assert.equal(await p.evaluate(sel => document.querySelector(sel).getAttribute('aria-disabled'), card('train')), 'true');
  await p.tap(card('train'));
  assert.equal(await text(p, mechanics), t('specialtyOwned'));
  await p.tap(card('heal'));
  assert.equal(await text(p, mechanics), t('fullHealth'));
  await storyLayout(p);
  await tap(p, 'deck');
  await painted(p, '.inspector-tile', specialty.art);
  await p.tap('[data-testid="close-drawer"]');
  await tap(p, 'items');
  await painted(p, '.inspector-tile[data-card-category="relic"]', relic.art);
  await p.tap('[data-testid="close-drawer"]');
  await tap(p, 'pass');
  await ready(p, 'endpoint');
  await confirmAction(p, 'attack', 'sovereign', 'attack', 'combat');
  const active = await snapshot(p);
  assert.deepEqual(active.scene.combat.enemies.map(e => e.statuses.poison), [2]);
  assert.ok(active.scene.combat.cards.some(d => d.id === specialty.id));
  assert.ok(active.scene.combat.cards.some(d => d.id === seededOffer(entry, 'kiln', 'specialty').def.id));
  await layout(p);
  await isolated(p);
}

async function unfundedTribute(p) {
  const t = worldsTranslator('en');
  let state = reachMarsh(1, true);
  for (const [verb, entity] of [['buy-relic', 'lapidary'], ['buy', 'tinker'], ['pass'], ['pass']]) {
    state = use(state, verb, entity);
  }
  assert.equal(state.scene.kind, 'endpoint');
  assert.equal(state.gold, 13);
  assert.deepEqual(state.items.sort(), ['cut-prism', 'reed-strainer']);
  await setup(p, 'en', 350, 740, { initial: state });
  await noWrites(p, async () => {
    await select(p, 'deliver', 'prism-socket');
    assert.equal(await text(p, narrative), '');
    assert.equal(await text(p, mechanics), t('notEnoughGold'));
    assert.equal(await text(p, modal), undefined);
    assert.equal(await p.evaluate(s => !document.querySelector(s).disabled, control('extract')), true);
    await storyLayout(p);
  });
  await isolated(p);
}

async function blockedAid(p) {
  const t = worldsTranslator('en');
  const initial = { ...use(createCampaign({ seed: '4019', campaignId: 'aid-at-four' }), 'enter'), hp: 4 };
  await setup(p, 'en', 350, 740, { initial });
  await noWrites(p, async () => {
    for (const [id, to] of [['aid', 'runner'], ['aid', 'rebel-scout']]) {
      await select(p, id, to);
      assert.equal(await text(p, mechanics), t('notEnoughHp'));
      assert.equal(await text(p, narrative), '');
      assert.equal(await p.evaluate(sel => document.querySelector(sel).getAttribute('aria-disabled'), card(id)), 'true');
      assert.equal(await text(p, modal), undefined);
      await storyLayout(p);
    }
  });
  await isolated(p);
}

async function migration(p, fixture, kind, locale = 'en', version = 1) {
  const t = worldsTranslator(locale);
  const frozen = (await readFile(new URL(`../fixtures/worlds-v${version}/${fixture}.json`, import.meta.url), 'utf8')).trim();
  await setup(p, locale, 350, 740);
  // Publish with the original writer and coordinator, not a v3 re-encoding.
  assert.equal(await p.evaluate(async (frozen, version) => {
    const open = version === 1 ? (await import('/src/ui/worlds-storage.js')).openWorldsSlot :
      (await import('/src/ui/worlds-pool-storage.js')).openWorldsPoolSlot;
    return (await open(localStorage)).commit(JSON.parse(frozen));
  }, frozen, version), 'saved');
  const before = await raw(p);
  const meta = await metadata(p);
  assert.equal(JSON.parse(before).snapshot, frozen);
  const { state, migration } = worldsCodec.decode(before).run;
  assert.equal(migration.from, `worlds/${version}`);
  assert.equal(state.schema, 'worlds/3');
  assert.deepEqual(state.seizedByWorld, { kiln: null, marsh: null });
  await reload(p, kind);
  assert.deepEqual(await p.evaluate(() => attempts.filter(([op]) => !['storage:getItem', 'idb:get'].includes(op))), []);
  assert.deepEqual(await metadata(p), meta);
  assert.equal(await raw(p), before);
  await layout(p);
  let next;
  if (fixture === 'marsh-contested') {
    assert.equal(migration.onwardTravelPay, 60);
    assert.equal(await text(p, '.notice'), t('migrationPay', 60));
    assert.equal(await text(p, '.gold'), t('goldShort', JSON.parse(frozen).gold + 60));
    await expectBeat(p, arrival, locale, 'arrival.marsh.room.0');
    await noWrites(p, async () => {
      await loreSheet(p, 'talk', 'reedkeeper', EXPEDITION_LORE['lore.marsh.reedkeeper.contested'], locale);
    });
    // A migrated room still grants legacy aid for free and without a sheet.
    await select(p, 'aid', 'reedkeeper');
    await ready(p, 'room');
    next = use(state, 'aid', 'reedkeeper');
    assert.equal(next.hp, state.hp);
    assert.equal(await text(p, modal), undefined);
  } else if (kind === 'combat') {
    assert.deepEqual(state.scene.combat, JSON.parse(frozen).scene.combat);
    if (version === 2) {
      await tap(p, 'items');
      await painted(p, '.inspector-tile[data-card-category="relic"]', './assets/art/relics/lodged-rivet.webp');
      await p.tap('[data-testid="close-drawer"]');
      await tap(p, 'deck');
      await painted(p, '.inspector-tile', './assets/art/cards/steam-vent.webp');
      await p.tap('[data-testid="close-drawer"]');
    }
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.hand [data-card-id]')].map(el => el.dataset.cardId)),
      state.scene.combat.hand.map(card => card.id));
    const action = nextStarterAction(state.scene);
    if (action.type === 'END_TURN') await tap(p, 'end-turn');
    else await select(p, action.cardInstanceId, action.targetId ?? 'player');
    await p.settled();
    next = dispatchWorld(state, { campaignId: state.campaignId, revision: state.revision, ...action });
  } else if (version === 2) {
    assert.equal(await text(p, '.notice'), '');
    await poolSite(p, state, locale);
    await tap(p, 'pass');
    await ready(p, 'room');
    next = use(state, 'pass');
  } else {
    assert.equal(fixture, 'exchange-strip');
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.worlds-target strong')].map(el => el.textContent)),
      ['merchant', 'ancestorHearth', 'researcher'].map(key => t(key)));
    await noWrites(p, async () => {
      await select(p, 'buy', 'researcher');
      assert.equal(await text(p, mechanics), t('wrongTarget'));
      for (const [verb, id] of [['talk', 'merchant'], ['talk', 'researcher'], ['observe', 'hearth']]) {
        await loreSheet(p, verb, id, EXPEDITION_LORE[`lore.kiln.${id}.contested`], locale);
      }
    });
    await tap(p, 'pass');
    await ready(p, 'room');
    next = use(state, 'pass');
  }
  assert.deepEqual(await snapshot(p), next);
  assert.equal(JSON.parse(JSON.parse(await raw(p)).snapshot).schema, 'worlds/3');
  assert.equal((await metadata(p)).generation, meta.generation + 1);
  assert.equal(await text(p, '.notice'), '');
  await reload(p, next.scene.kind === 'duel' ? 'combat' : next.scene.kind);
  assert.equal(await text(p, '.notice'), '');
  await isolated(p);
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
  let state = createCampaign({ seed: '4019', campaignId: 'departure-check' });
  for (const [verb, entity] of [['enter'], ['aid', 'rebel-scout'], ['buy', 'merchant'], ['pass'], ['aid', 'keeper'],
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
  // Re-entry intentionally rerolls the subset; take the two aid rooms in
  // their displayed positions, not at the previous cursor indices.
  while (await phase(p) === 'room') {
    const active = await snapshot(p);
    const room = currentRoom(active);
    if (room.choices.aid) await confirmAction(p, 'aid', room.targets[0].id, 'aid', active.scene.index === 2 ? 'endpoint' : 'room');
    else { await tap(p, 'pass'); await p.settled(); }
  }
  const aids = bound(await snapshot(p)).length;
  assert.ok(aids > 0);
  await select(p, 'attack', 'sovereign');
  await sheet(p, 'attack');
  await tap(p, 'confirm-verb');
  await ready(p, 'combat');
  await layout(p);
  for (let turn = 0; turn < 20 && await phase(p) === 'combat'; turn++) {
    await click(p, control('end-turn'));
    await p.settled();
  }
  await ready(p, 'base');
  assert.equal(await text(p, '.notice'), `${t('purge', aids)} ${t('defeatReturn')}`);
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
  assert.match(await text(p, modal), /Seed: 4019/);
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

const encounterEntry = seed => use(createCampaign({ seed, campaignId: 'scene-fight' }), 'enter');

async function openAttack(p, state, locale, aimed, { dragShot, confirmShot } = {}) {
  const t = worldsTranslator(locale);
  const plan = planAttack(state, aimed);
  assert.equal(plan.kind, 'sceneCombat');
  const { targets } = currentRoom(state);
  const named = id => targets.find(person => person.id === id).name[vernacular(locale)];
  const names = plan.enemies.map(({ id, maxHp }) => `${named(id)} ${maxHp}`);
  const roster = t('rosterHp', names.length > 1 ? `${names.join(' + ')} = 62` : names[0]);
  const forecastAttack = async () => {
    assert.equal(await text(p, narrative), roster);
    const mechanicsText = await text(p, mechanics);
    assert.ok(mechanicsText.includes(t('carryCap', state.hp)));
    if (plan.ally) {
      assert.ok(mechanicsText.includes(plan.ally.assistName[vernacular(locale)]));
      assert.ok(mechanicsText.includes(t(plan.ally.aidSide === 'order' ? 'allyBlock' : 'allyDamage', 10)));
    } else assert.ok(mechanicsText.includes(t('noAlly')));
    const { reward } = plan;
    if (!reward) assert.ok(mechanicsText.includes(t(plan.ally ? 'noExtraSkill' : 'noLoot')));
    else if (reward.kind === 'aid') assert.ok(mechanicsText.includes(t('victoryAid')));
    else {
      const prize = reward.kind === 'good' ? t(reward.itemId) : worldCopy(locale, seededOffer(state, plan.world, reward.kind).def);
      assert.ok(mechanicsText.includes(t('victoryPrize', prize)), `Attack forecasts ${prize}`);
    }
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-attack-role="enemy"]')].map(el => el.dataset.targetId)),
      plan.enemies.map(({ id }) => id));
    assert.equal(await p.evaluate(() => document.querySelector('[data-attack-role="ally"]')?.dataset.targetId), plan.ally?.id);
    await storyLayout(p);
    return mechanicsText;
  };
  await p.tap(card('attack'));
  assert.equal(await text(p, mechanics), t('aimTarget'));
  assert.equal(await text(p, narrative), '');
  await aimMouse(p, target(aimed));
  const quote = await forecastAttack();
  if (dragShot !== undefined) {
    await drag(p, 'attack', aimed, { line: `${t('attack')} → ${named(aimed)}`, quote,
      framing: roster, picture: dragShot });
  } else await p.tap(target(aimed));
  await sheet(p, 'attack');
  assert.deepEqual(await p.evaluate(sel => [...document.querySelectorAll(sel)].map(el => el.textContent.trim()), paragraphs),
    [roster, ...quote.split('\n')]);
  await verifyLang(p, locale, modal);
  if (confirmShot) await screenshot(p, confirmShot);
  return plan;
}

async function finishSceneFight(p, state) {
  for (let steps = 0; state.scene.kind === 'sceneCombat' && steps < 40; steps++) {
    const action = nextStarterAction(state.scene);
    await activateCombat(p, action);
    await p.settled();
    const next = await snapshot(p);
    assert.deepEqual(next, act(state, action));
    state = next;
  }
  assert.ok(['room', 'endpoint'].includes(state.scene.kind));
  return state;
}

async function rivalFight(p, width, height, locale, marsh = false) {
  const t = worldsTranslator(locale);
  const initial = marsh ? reachMarsh('4019') : width === 350 ?
    encounterEntry('4019') : use(encounterEntry('1'), 'pass');
  const room = currentRoom(initial);
  assert.equal(room.id, marsh ? 'reed-beds' : width === 350 ? 'guard-post' : 'pressure-gate');
  const prefix = `${locale}-${width}x${height}-${room.id}`;
  const [left, right, fixture] = room.targets;
  const [enemy, ally] = locale === 'zh' ? [right, left] : [left, right];
  const allyId = ally.assistDef.id;
  await setup(p, locale, width, height, { initial });
  await poolSite(p, initial, locale);
  await noWrites(p, async () => {
    await p.tap(target(fixture.id)); // Bare tap inspects instead of starting a verb.
    await sheet(p, 'entity');
    assert.ok((await text(p, modal)).includes(t('object')));
    await p.key('Escape');
    await p.until(() => !document.querySelector('dialog[open]'));
    await drag(p, 'attack', enemy.id, { short: true });
    assert.equal(await text(p, modal), undefined);
    assert.equal(await phase(p), 'room');
    await select(p, 'attack', fixture.id);
    assert.equal(await text(p, mechanics), t('wrongTarget'));
    assert.equal(await text(p, modal), undefined);
    await openAttack(p, initial, locale, ally.id);
    await tap(p, 'close-sheet');
    await p.until(() => !document.querySelector('dialog[open]') && document.activeElement.dataset.cardId === 'attack');
  });
  await openAttack(p, initial, locale, enemy.id, { dragShot: `${prefix}-attack-drag`, confirmShot: `${prefix}-attack-confirm` });
  await tap(p, 'confirm-verb');
  await ready(p, 'combat');
  const opening = await snapshot(p);
  assert.deepEqual(opening, use(initial, 'attack', enemy.id));
  assert.equal(opening.scene.combat.turn, 1);
  assert.deepEqual(opening.scene.combat.enemies.map(e => [e.definition.id, e.maxHp]), [[enemy.id, 44]]);
  assert.equal(await text(p, '.actor.enemy .actor-name'), enemy.name[vernacular(locale)]);
  assert.ok((await text(p, '.battle-heading')).startsWith(t(poolRoomCopy[initial.scene.world][room.id].title)));
  await expectChaos(p, t, 3);
  const tile = `.hand ${card(allyId)}[data-origin="ally"]`;
  assert.equal(await text(p, `${tile} .card-name`), ally.assistName[vernacular(locale)]);
  assert.equal(await text(p, `${tile} .cost`), '0');
  const flags = locale === 'zh' ? ['固有', '保留', '消耗'] : ['Innate', 'Retain', 'Exhaust'];
  const cardInk = await text(p, `${tile} .card-micro`);
  for (const label of [t('allyBattle'), ...flags]) assert.ok(cardInk.includes(label), label);
  if (ally.assistDef.art) await painted(p, tile, ally.assistDef.art);
  else assert.ok(await p.evaluate(sel => !!document.querySelector(`${sel} [data-has-art="false"] svg`), tile));
  await layout(p);
  await screenshot(p, `${prefix}-ally-turn-1`);
  await select(p, allyId, ally.aidSide === 'order' ? 'player' : 'enemy-1');
  await p.settled();
  const exhausted = await snapshot(p);
  assert.ok(exhausted.scene.combat.exhaustPile.some(card => card.id === allyId));
  assert.equal(exhausted.scene.combat.player.energy, opening.scene.combat.player.energy);
  assert.deepEqual(exhausted.deck, initial.deck);
  await reload(p, 'combat');
  assert.equal(await text(p, tile), undefined);
  const won = await finishSceneFight(p, exhausted);
  const reward = planAttack(initial, enemy.id).reward;
  assert.deepEqual(bound(won), [...bound(initial), reward.instance]);
  assert.equal(reward.hpCost, 0);
  assert.ok(won.hp <= opening.scene.entryHP && won.hp <= exhausted.hp, 'no HP cost or out-of-combat healing');
  assert.deepEqual(won.chaosByWorld, initial.chaosByWorld);
  assert.deepEqual(won.seizedByWorld, initial.seizedByWorld);
  if (initial.scene.index < 2) assert.equal(won.scene.index, initial.scene.index + 1);
  else assert.equal(won.scene.kind, 'endpoint');
  assert.ok(!(await raw(p)).includes(allyId));
  assert.equal(await p.evaluate(() => document.querySelector('[data-origin="ally"], [data-control="exhaustPile"]') !== null), false);
  const echoKey = `echo.sceneCombat.join.${ally.id}`;
  await expectBeat(p, narrative, locale, echoKey);
  await expectBeat(p, live, locale, echoKey);
  assert.deepEqual(await announcements(p), [beat(echoKey, locale)]);
  await layout(p);
  await isolated(p);
}

async function exchangeFight(p, width, height, locale) {
  const initial = encounterEntry(1);
  const t = worldsTranslator(locale);
  const prefix = `${locale}-${width}x${height}-exchange`;
  await setup(p, locale, width, height, { initial });
  assert.equal((await poolSite(p, initial, locale)).id, 'exchange');
  await screenshot(p, `${prefix}-unified-hand`);
  const [aimed, other] = locale === 'zh' ? ['hearth-escort', 'merchant'] : ['merchant', 'hearth-escort'];
  await noWrites(p, async () => {
    await loreSheet(p, 'talk', 'hearth-escort', currentRoom(initial).lore['hearth-escort'], locale);
    await openAttack(p, initial, locale, other);
    await p.key('Escape');
    await p.until(() => !document.querySelector('dialog[open]'));
  });
  await openAttack(p, initial, locale, aimed);
  await tap(p, 'confirm-verb');
  await ready(p, 'combat');
  const active = await snapshot(p);
  assert.equal(active.scene.targetId, aimed);
  assert.deepEqual(active.scene.combat.enemies.map(e => [e.definition.id, e.hp]), [['merchant', 26], ['hearth-escort', 36]]);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.enemy .actor-name')].map(el => el.textContent)),
    locale === 'zh' ? ['商人', '护炉卫士'] : ['Merchant', 'Hearth Escort']);
  await painted(p, target('enemy-2'), './assets/art/enemies/furnace-warden.webp');
  assert.equal(await text(p, '.hand [data-origin="ally"]'), undefined);
  await layout(p);
  await screenshot(p, `${prefix}-two-enemy-combat`);
  const won = await finishSceneFight(p, active);
  assert.deepEqual(won.items, ['sealed-forge-core']);
  assert.deepEqual(won.seizedByWorld, { kiln: 'good', marsh: null });
  assert.equal(won.gold, initial.gold);
  assert.equal(won.scene.index, 1);
  await expectBeat(p, narrative, locale, 'echo.sceneCombat.good.kiln');
  await expectBeat(p, live, locale, 'echo.sceneCombat.good.kiln');
  await layout(p);
  await screenshot(p, `${prefix}-seizure-echo`);

  assert.equal(currentRoom(won).id, 'elder-workshop');
  await noWrites(p, async () => {
    assert.equal((await openAttack(p, won, locale, 'repair-bot')).reward, null);
    await p.key('Escape');
    await p.until(() => !document.querySelector('dialog[open]'));
  });
  const relic = await paidOffer(p, won, locale, 'relic');
  const purchased = await snapshot(p);
  assert.deepEqual(purchased.items, ['sealed-forge-core', relic.id]);
  assert.equal(purchased.gold, won.gold - seededOffer(won, 'kiln', 'relic').cost);
  assert.equal(purchased.seizedByWorld.kiln, 'good');
  await isolated(p);
}

async function tradeBeforeAttack(p) {
  const t = worldsTranslator('en');
  const initial = encounterEntry(1);
  await setup(p, 'en', 350, 740, { initial });
  await buy(p, 'merchant', t, 'sealed-forge-core', 30);
  const bought = await snapshot(p);
  assert.deepEqual(bought.items, ['sealed-forge-core']);
  assert.equal(bought.gold, initial.gold - 30);
  assert.equal((await openAttack(p, bought, 'en', 'hearth-escort')).reward, null);
  await tap(p, 'confirm-verb');
  await ready(p, 'combat');
  const won = await finishSceneFight(p, await snapshot(p));
  assert.deepEqual(won.items, bought.items);
  assert.deepEqual(won.seizedByWorld, { kiln: null, marsh: null }, 'an owned prize does not consume the seizure');
  assert.equal(won.scene.index, bought.scene.index + 1);
  await expectBeat(p, live, 'en', 'echo.sceneCombat.clear');
  await isolated(p);
}

async function sceneDepartures(p, defeat) {
  const t = worldsTranslator('en');
  const entry = use(encounterEntry('4019'), 'aid', 'runner');
  const active = use({ ...entry, hp: 32 }, 'attack', 'hearth-escort');
  await setup(p, 'en', 350, 740, { initial: active });
  if (defeat) {
    for (let turn = 0; turn < 20 && await phase(p) === 'combat'; turn++) {
      await click(p, control('end-turn'));
      await p.settled();
    }
  } else {
    await tap(p, 'settings');
    await sheet(p, 'preferences');
    assert.ok((await text(p, modal)).includes(t('carryCap', 32)));
    await tap(p, 'extract-combat');
  }
  await ready(p, 'base');
  const left = await snapshot(p);
  assert.equal(left.hp, defeat ? 80 : 32);
  assert.deepEqual(left.items, []);
  assert.deepEqual(left.seizedByWorld, { kiln: null, marsh: null });
  assert.deepEqual(left.deal, entry.deal);
  assert.equal(bound(left).length, 0);
  assert.equal(await text(p, '.notice'), t('purge', 1) + (defeat ? ` ${t('defeatReturn')}` : ''));
  await expectBeat(p, live, 'en', defeat ? 'echo.defeat' : 'echo.extract');
  await isolated(p);
}

const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium');
async function withPage(run) {
  const page = await browser.newPage();
  try { return await run(page); } finally { await page.closePage(); }
}
async function releaseTogether(a, b, submit, label) {
  const before = await raw(a);
  await holdAdmission(a);
  try {
    await Promise.all([a, b].map(submit));
    await Promise.all([a, b].map(p => p.until(() => race.queued === 1 && document.querySelector('[data-save-pending]'))));
    assert.equal(await raw(a), before, `both native transactions queued before ${label}`);
  } finally { await a.evaluate(() => { window.releaseAdmission = true; }); }
  await Promise.all([a.settled(), b.settled()]);
}

async function lastHitRace(a, b) {
  let active = use(encounterEntry(1), 'attack', 'hearth-escort');
  let lastHit, won;
  for (let steps = 0; steps < 40; steps++) {
    lastHit = nextStarterAction(active.scene);
    won = act(active, lastHit);
    if (won.scene.kind !== 'sceneCombat') break;
    active = won;
  }
  assert.equal(lastHit.type, 'PLAY_CARD');
  assert.equal(won.scene.kind, 'room');
  await setup(a, 'en', 350, 740, { initial: active });
  await setup(b, 'en', 350, 740, { initial: active, keep: true });
  assert.equal(await raw(a), await raw(b));
  const meta = await metadata(a);
  for (const p of [a, b]) {
    await p.tap(card(lastHit.cardInstanceId));
    await observeTurns(p, false, KEY);
  }
  await releaseTogether(a, b, p => click(p, target(lastHit.targetId)), 'the last hit');
  const phases = await Promise.all([a, b].map(phase));
  assert.deepEqual([...phases].sort(), ['combat', 'room']);
  const [winner, stale] = phases[0] === 'room' ? [a, b] : [b, a];
  const saved = await snapshot(winner);
  assert.deepEqual(saved, won);
  assert.equal(saved.revision, active.revision + 1);
  assert.equal(saved.scene.index, active.scene.index + 1);
  assert.deepEqual(saved.items, ['sealed-forge-core']);
  assert.equal(saved.seizedByWorld.kiln, 'good');
  assert.equal((await metadata(winner)).generation, meta.generation + 1);
  assert.deepEqual(await winner.evaluate(() => race.writes), [await raw(winner)]);
  assert.deepEqual(await stale.evaluate(() => race.writes), []);
  assert.equal(await text(stale, '.save-conflict[open] h2'), worldsTranslator('en')('saveConflictTitle'));
  await expectBeat(winner, live, 'en', 'echo.sceneCombat.good.kiln');
  assert.deepEqual(await announcements(stale), []);
  await isolated(winner);
  await isolated(stale);
  await stale.evaluate(() => { window.reloading = true; });
  await tap(stale, 'reload-save');
  await ready(stale, 'room');
  assert.deepEqual(await snapshot(stale), won);
  assert.deepEqual(await announcements(stale), []);
  await isolated(stale);
  console.log('Two-tab scene last hit: 1 prize, 1 advance, 1 stale loser, 1 durable write.');
}

async function prizeRace(a, b) {
  const initial = use(createCampaign({ seed: '59', campaignId: 'relic-race' }), 'enter');
  await setup(a, 'en', 350, 740, { initial });
  await setup(b, 'en', 350, 740, { initial, keep: true });
  const before = await raw(a);
  const meta = await metadata(a);
  assert.equal(await raw(b), before);
  for (const p of [a, b]) {
    await select(p, 'buy-relic', 'repair-bot');
    await sheet(p, 'buy-relic');
    await observeTurns(p, false, KEY);
  }
  await releaseTogether(a, b, p => tap(p, 'confirm-verb'), 'relic payment');
  const counts = await Promise.all([a, b].map(p => text(p, control('items'))));
  assert.deepEqual([...counts].sort(), ['◈ 0', '◈ 1']);
  const [winner, stale] = counts[0] === '◈ 1' ? [a, b] : [b, a];
  const expected = use(initial, 'buy-relic', 'repair-bot');
  assert.deepEqual(await snapshot(winner), expected);
  assert.equal(expected.gold, initial.gold - 24);
  assert.equal((await metadata(winner)).generation, meta.generation + 1);
  assert.equal(await text(stale, '.save-conflict[open] h2'), worldsTranslator('en')('saveConflictTitle'));
  assert.deepEqual(await stale.evaluate(() => race.writes), []);
  assert.deepEqual(await winner.evaluate(() => race.writes), [await raw(winner)]);
  assert.deepEqual(await announcements(winner), [beat('echo.kiln.event.elder-workshop.buy-relic', 'en')]);
  assert.deepEqual(await announcements(stale), []);
  await isolated(winner);
  await isolated(stale);
  await stale.evaluate(() => { window.reloading = true; });
  await tap(stale, 'reload-save');
  await ready(stale, 'room');
  assert.deepEqual(await snapshot(stale), expected);
  assert.deepEqual(await announcements(stale), []);
  await isolated(stale);
  console.log('Two-tab relic race: 1 grant, 1 stale loser, 1 durable write.');
}

try {
  for (const locale of ['zh', 'en']) for (const resumed of [false, true]) await withPage(p => kilnNavigation(p, locale, resumed));
  for (const [width, height] of [[390, 844], [350, 740]]) for (const locale of ['zh', 'en']) {
    for (const side of ['order', 'chaos']) await withPage(p => journey(p, width, height, locale, side));
    await withPage(p => senateJourney(p, width, height, locale));
    await withPage(p => prizes(p, width, height, locale));
    await withPage(p => rations(p, width, height, locale, 55, width === 350 ? 8 : 16));
    await withPage(p => rivalFight(p, width, height, locale));
    await withPage(p => exchangeFight(p, width, height, locale));
  }
  await withPage(p => rivalFight(p, 390, 844, 'en', true));
  await withPage(tradeBeforeAttack);
  for (const defeat of [false, true]) await withPage(p => sceneDepartures(p, defeat));
  await withPage(departures);
  await withPage(blockedAid);
  await withPage(unfundedTribute);
  for (const event of ['elder-workshop', 'echo-school', 'mirror-cache']) await withPage(p => contestedUpgrade(p, event));
  await withPage(reedSchool);
  await withPage(p => rations(p, 350, 740, 'en', 80, 0));
  await withPage(p => rations(p, 350, 740, 'zh', 77, 3));
  for (const locale of ['zh', 'en']) await withPage(p => marshPrizes(p, locale));
  await withPage(p => migration(p, 'marsh-contested', 'room', 'zh'));
  await withPage(p => migration(p, 'mid-duel', 'combat'));
  await withPage(p => migration(p, 'exchange-strip', 'room'));
  await withPage(p => migration(p, 'pool-room', 'room', 'zh', 2));
  await withPage(p => migration(p, 'mid-duel-relic-specialty', 'combat', 'en', 2));
  await withPage(a => withPage(b => lastHitRace(a, b)));
  await withPage(a => withPage(b => prizeRace(a, b)));
  await withPage(async a => withPage(async b => {
    let endpoint = createCampaign({ seed: '4019', campaignId: 'delivery-race' });
    for (const [verb, entity] of [['enter'], ['aid', 'rebel-scout'], ['buy', 'merchant'], ['pass'], ['aid', 'keeper']]) {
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
    await releaseTogether(a, b, p => tap(p, 'confirm-verb'), 'delivery debit');
    const phases = await Promise.all([a, b].map(phase));
    assert.deepEqual([...phases].sort(), ['endpoint', 'stop']);
    const winner = phases[0] === 'stop' ? a : b;
    const stale = winner === a ? b : a;
    assert.equal(await text(stale, '.save-conflict[open] h2'), worldsTranslator('en')('saveConflictTitle'));
    assert.deepEqual(await stale.evaluate(() => race.writes), []);
    assert.deepEqual(await winner.evaluate(() => race.writes), [await raw(winner)]);
    const state = await snapshot(winner);
    assert.deepEqual(state, use(endpoint, 'deliver', 'crown-anvil'));
    assert.equal(state.gold, endpoint.gold - 40 + 60);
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
    const shop = use(use(createCampaign({ seed: '39', campaignId: 'print-race' }), 'enter'), 'pass');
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
    await releaseTogether(a, b, p => tap(p, 'print-strip'), 'printing');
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
    assert.deepEqual(await announcements(winner), [beat('echo.kiln.event.cipher-desk.decrypt', 'en')]);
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
  console.log(`Worlds: 28 viewport/locale journeys, 15 additional checks, 4 Kiln navigation checks, 5 migrations, 4 real two-tab races, ${requests} allowed requests; 107 WebPs, zero unexpected requests or Chromium errors (${((performance.now() - start) / 1000).toFixed(2)}s).`);
} finally { await browser.close(); }
