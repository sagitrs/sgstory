// CHROMIUM_BIN=/path/to/chromium node tests/browser/compat.mjs [/external/screenshot/dir]
import assert from 'node:assert/strict';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deserializeState, serializeState } from '../../src/engine/serialize.js';
import { translator } from '../../src/ui/i18n.js';
import { SAVE_KEY, saveRun } from '../../src/ui/storage.js';
import { historicalCombat, historicSaves, largeHand, rulesDigest } from '../fixtures/compat.js';
import { proportionsFixtures } from '../fixtures/proportions.js';
import { openChromium } from './chromium.mjs';
import { installFixture, ready, reload, verifyRaces, rawSlot } from './r3-races.mjs';
import { rcInput } from './rc-input.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const ledger = JSON.parse(await readFile(join(repo, 'assets/art/ledger.json'), 'utf8'));
const webpPaths = ledger.entries.filter(({ status }) => status === 'accepted').map(({ path }) => {
  assert.match(path, /^assets\/art\/(cards|enemies|heroes|relics|worlds)\/[\w-]+\.webp$/);
  return `/${path}`;
});
assert.equal(webpPaths.length, ledger.acceptedCount);
assert.equal(new Set(webpPaths).size, webpPaths.length, 'duplicate accepted WebP path');
const out = process.argv[2] && resolve(process.argv[2]);
function outsideRepo(path) {
  const rel = relative(repo, path);
  assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), 'Screenshots must be outside the checkout');
}
if (out) {
  outsideRepo(out);
  await mkdir(out, { recursive: true });
  outsideRepo(await realpath(out));
}

const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { entryPath: '/classic.html', profileDir: out });
const { command, evaluate, until } = browser;
const tap = async selector => { await browser.tap(selector); await browser.settled(); };
const control = id => `[data-control="${id}"]`;
const setting = id => `[data-setting="${id}"]`;
const card = id => `.hand [data-card-id="${id}"]`;
const target = id => `.stage [data-target-id="${id}"]`;
const text = sel => evaluate(sel => document.querySelector(sel)?.textContent, sel);
const readRaw = () => rawSlot(browser);
const readSave = async () => JSON.parse(await readRaw());
const digestSave = async () => rulesDigest(JSON.parse((await readSave()).snapshot));
const shot = async (name, page = browser) => {
  await page.command('Page.bringToFront');
  if (!out) return;
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await page.shot(join(out, `${name}.png`));
};
const play = async (cardId, targetId) => { await tap(card(cardId)); await tap(target(targetId)); };

async function load(raw, expectedPhase, locale = 'en') {
  await installFixture(browser, raw, locale);
  await reload(browser, expectedPhase);
  assert.equal(await evaluate(() => document.documentElement.lang), locale === 'zh' ? 'zh-CN' : 'en');
}

async function verifyArt(path) {
  await until(path => [...document.images].some(img => img.src.endsWith(`/assets/art/${path}.webp`) &&
    img.complete && !img.hidden && img.naturalWidth > 0), path);
}

async function verifyHistorical(entry) {
  const { file, raw, phase: start, nextAction, stateDigest, nextStateDigest, initialSeed } = entry;
  await load(raw, start);
  assert.equal(await text('.notice'), '');
  await verifyArt(`worlds/${start === 'base' ? 'f20-base' : 'f21-kiln'}`);
  if (start === 'combat') {
    await verifyArt('cards/strike');
    await verifyArt('cards/defend');
    if (file.includes('temporary')) await verifyArt('enemies/furnace-warden');
  }
  if (file.includes('unread')) {
    assert.equal(await evaluate(() => document.querySelector('.outcome-sheet').open), true);
    await tap(control('outcome-continue'));
    assert.equal(await digestSave(), stateDigest, 'acknowledgment must not reapply the action');
    assert.equal((await readSave()).feedbackV1.pendingId, null);
  }
  if (file.includes('history')) {
    await tap(control('settings'));
    await tap(setting('history'));
    assert.match(await text('.history'), /<b title="x">灰 & 霧<\/b>/);
    assert.equal(await evaluate(() => document.querySelectorAll('.history > li').length), 1);
    assert.equal(await evaluate(() => document.querySelectorAll('.history b[title]').length), 0);
    await tap(setting('close'));
  }
  switch (nextAction.type) {
    case 'END_TURN': await tap(control('end-turn')); break;
    case 'EMBARK':
      await verifyArt('heroes/warrior');
      await play(`embark-${nextAction.heroId}`, nextAction.nodeId);
      break;
    case 'SKIP_REWARD': await play('skip-reward', 'reward'); break;
    case 'SMITH': await play(nextAction.cardInstanceId, 'campfire'); break;
    case 'SELECT_NODE': await tap(target(nextAction.nodeId)); break;
    case 'RETURN_TO_BASE': await play('return-to-base', 'base'); break;
    default: assert.fail(`Missing browser action for ${nextAction.type}`);
  }
  assert.equal(await digestSave(), nextStateDigest, `${file}: engine state and RNG match the original writer's next action`);
  const saved = await readSave();
  assert.equal(typeof saved.revision, 'string');
  assert.equal(JSON.parse(saved.snapshot).seed, initialSeed);
  if (nextAction.type === 'RETURN_TO_BASE') assert.equal(saved.history.length, 1);
}

async function verifyRecovery(locale) {
  const t = translator(locale);
  const raw = locale === 'zh' ? '{not JSON \uD83D\uDE33' : JSON.stringify({ snapshot: '{"schemaVersion":"bad"}', history: [] });
  await load(raw, 'base', locale);
  assert.equal(await text('.notice[role="alert"]'), t('saveRecovery'));
  assert.equal(await readRaw(), raw);
  await tap(control('settings'));
  await tap(setting('close'));
  assert.equal(await readRaw(), raw, 'inspection must not overwrite the broken run');
  await shot(`recovery-${locale}`);
  await play('embark-rogue', 'portal-f21');
  await ready(browser, 'blessing');
  assert.equal(JSON.parse((await readSave()).snapshot).heroId, 'rogue');
  assert.equal(await text('.notice'), '');
}

// Exact URLs only: no same-origin wildcard, data URLs, query strings, or
// resources other than the enumerated document, modules, CSS and bundled art.
const runtimePaths = [
  '/classic.html', '/manifest.webmanifest', '/assets/icon.svg', '/src/ui/styles/main.css',
  '/src/ui/styles/lifecycle.css', '/src/ui/styles/context.css',
  ...'asset-url legacy-shell context-model context-view mount-scope offline-run cache-protocol presentation-life release-client release-schema version-probe release-panel'
    .split(' ').map(name => '/src/ui/' + name + '.js'),
  ...['combat effects rng run serialize topology types', 'app combat-impact combat-impact-view drawer feedback i18n interaction outcome-view overlay-arrow session storage viewmodel',
    'components/details components/inspector components/outcome components/primitives components/screens components/settings',
    'affliction-cards builders floor20-base floor21-kiln floor22-marsh floor23-spire hero-rogue hero-warrior heroes index starter']
    .flatMap((names, i) => names.split(' ').map(name => `/src/${['engine', 'ui', 'ui', 'worlds'][i]}/${name}.js`)),
  ...webpPaths,
];
let requests = 0;
function watchNetwork(page) {
  const allowed = new Set(runtimePaths.map(path => new URL(path, page.url).href));
  page.on('Network.requestWillBeSent', ({ request }) => {
    assert.ok(allowed.has(request.url) && request.method === 'GET', `Unexpected request attempt: ${request.method} ${request.url}`);
    requests++;
  });
  page.on('Network.loadingFailed', ({ blockedReason }) => {
    assert.equal(blockedReason, undefined, 'Unexpected blocked request attempt');
  });
}

function envelope(state, history = []) {
  let raw;
  assert.ok(saveRun({ setItem: (_, value) => { raw = value; } }, state, history));
  return raw;
}

async function verifyShopReload() {
  const { states: { shop } } = proportionsFixtures();
  const offer = shop.scene.cards[0];
  assert.ok(offer.price > 0 && shop.player.gold >= offer.price && !offer.purchased);
  const slot = `[data-shelf-slot="buy-${offer.id}"]`;
  const input = await rcInput(browser);
  await load(envelope(shop), 'shop');
  await input.checked(1, async () => {
    await input.tap(card(`buy-${offer.id}`));
    await input.tap(target('merchant'));
  }, 'one purchased card');
  const { raw, envelope: { feedbackV1 }, state } = await input.read();
  assert.deepEqual(await evaluate(() => window.slotWrites), [raw]);
  assert.equal(state.player.gold, shop.player.gold - offer.price);
  const added = state.deck.filter(instance => !shop.deck.some(before => before.id === instance.id));
  assert.equal(added.length, 1);
  assert.equal(added[0].cardId, offer.id);
  assert.deepEqual(state.deck.filter(card => card.id !== added[0].id), shop.deck);
  assert.deepEqual(state.scene.cards, shop.scene.cards.map(before => before.id === offer.id ? { ...before, purchased: true } : before));
  assert.deepEqual(state.scene.relics, shop.scene.relics);
  assert.equal(feedbackV1.recent.length, 1);
  const [result] = feedbackV1.recent;
  assert.deepEqual(result.action, { type: 'BUY_CARD', cardId: offer.id });
  assert.deepEqual(result.facts.map(f => f.operation).sort(), ['card', 'gold']);
  assert.equal(result.facts.find(f => f.operation === 'card').cardInstanceId, added[0].id);
  assert.deepEqual(result.facts.find(f => f.operation === 'gold'), { operation: 'gold', before: shop.player.gold, after: state.player.gold });
  const rendered = () => evaluate(slot => {
    const bought = document.querySelector(slot);
    return { stock: [...document.querySelectorAll('[data-shelf-slot]')].map(el => [el.dataset.shelfSlot, el.classList.contains('sold'), el.textContent]),
      sold: bought?.matches('.sold:not(button,[tabindex],[data-card-id])'),
      feedback: document.querySelector('.outcome-slot:not([hidden])')?.textContent };
  }, slot);
  const before = await rendered();
  assert.equal(before.sold, true);
  assert.equal(before.stock.filter(([, sold]) => sold).length, 1);
  assert.ok(before.feedback);
  await input.checked(0, () => input.reboot('shop'), 'purchase reload'); // No intervening command.
  assert.equal(await readRaw(), raw);
  assert.deepEqual(await rendered(), before);
  assert.equal(await text('.outcome-status'), '', 'do not reannounce the purchase on reload');
  await input.checked(0, async () => {
    await input.tap(slot);
    await input.tap(target('merchant'));
  }, 'sold offer cannot be reactivated');
  // DOMStorage events count changes; additionally check same-value attempts
  // with a call spy installed before navigation below.
  assert.deepEqual(await evaluate(() => window.slotWrites), []);
  assert.equal(await readRaw(), raw);
  assert.deepEqual(await rendered(), before);
}

async function verifyStoredText() {
  const seed = `<img src=/r3-unexpected onerror=x>灰Latinא &"' 🐉☯`.padEnd(64, '界');
  const oldSeed = `<img src=/r3-history onerror=x data-r3-probe=y><input data-r3-probe=z>${'灰 Latin אב &"\' 🐉 ☯'.repeat(80)}`;
  assert.equal(seed.length, 64);
  const { raw } = historicSaves.find(entry => entry.file.includes('history'));
  const [receipt] = JSON.parse(raw).history;
  const base = deserializeState(JSON.parse(raw).snapshot);
  await load(envelope(base, [{ ...receipt, seed: oldSeed }]), 'base');
  const newRun = async () => { await tap(control('settings')); await tap(setting('new')); };
  const insertSeed = async () => {
    assert.equal(await evaluate(() => document.querySelector('#seed').maxLength), 64);
    await command('Input.insertText', { text: seed });
    assert.equal(await evaluate(() => document.querySelector('#seed').value), seed);
    await tap('[form="new-run"]');
  };
  const noInjection = () => evaluate(() => {
    const injected = [...document.querySelectorAll('#game *')].some(el => [...el.attributes].some(attr =>
      /^on/i.test(attr.name) || attr.name === 'data-r3-probe'));
    return !injected && !document.querySelector('dialog img, dialog input:not(#seed), dialog iframe, dialog script, dialog object');
  });
  const literal = async (selector, value) => {
    assert.deepEqual(await evaluate(sel => {
      const node = document.querySelector(sel);
      return { text: node?.textContent, nodes: [...node.childNodes].map(child => child.nodeType) };
    }, selector), { text: value, nodes: [3] });
    assert.equal(await noInjection(), true);
  };
  await newRun();
  await insertSeed();
  await literal('.replacement-note code', seed);
  await tap(setting('confirm'));
  await play('embark-warrior', 'portal-f21');
  await ready(browser, 'blessing');
  const installed = await readRaw();
  assert.equal(JSON.parse(JSON.parse(installed).snapshot).seed, seed);
  assert.equal(JSON.parse(installed).history[0].seed, oldSeed);
  for (const locale of ['zh', 'en']) {
    const t = translator(locale);
    await tap(control('settings'));
    await tap(setting(`language-${locale}`));
    await tap(setting('close'));
    await reload(browser, 'blessing');
    assert.equal(await readRaw(), installed);
    assert.equal(await evaluate(() => document.documentElement.lang), locale === 'zh' ? 'zh-CN' : 'en');
    await tap(control('settings'));
    assert.equal(await text('#drawer-title'), t('settings'));
    await literal('#current-seed', seed);
    await tap(setting('history'));
    assert.equal(await text('#drawer-title'), t('runHistory'));
    await literal('.history > li > span', t('seedLabel', oldSeed));
    await tap(setting('close'));
    await tap(control('settings'));
    await tap(setting('retry'));
    assert.equal(await text('#drawer-title'), t('confirmRetry'));
    await literal('.replacement-note code', seed);
    await shot(`literal-stored-text-${locale}`);
    await tap(setting('keep'));
    await newRun();
    await insertSeed();
    assert.equal(await text('#drawer-title'), t('confirmNew'));
    await literal('.replacement-note code', seed);
    await tap(setting('keep'));
    assert.equal(await readRaw(), installed);
  }
}

async function verifyUnavailable() {
  const script = await command('Page.addScriptToEvaluateOnNewDocument', { source:
    'Object.defineProperty(globalThis, "indexedDB", { value: undefined })' });
  try {
    await load(historicalCombat.raw, 'combat');
    const before = await readRaw();
    const turn = await text('.battle-heading');
    await tap(control('end-turn'));
    assert.notEqual(await text('.battle-heading'), turn, 'ordinary play stays available in memory');
    assert.equal(await text('.notice'), translator('en')('saveUnavailable'));
    await tap(control('settings'));
    await tap(setting('new'));
    await tap('[form="new-run"]');
    await tap(setting('confirm'));
    assert.equal(await text('.reset-error:not([hidden])'), translator('en')('resetSaveError'));
    assert.equal(await readRaw(), before);
    assert.deepEqual(await evaluate(() => window.slotWrites), []);
  } finally {
    await command('Page.removeScriptToEvaluateOnNewDocument', { identifier: script.identifier });
  }
}

async function verifyLargeHands() {
  for (let count = 11; count <= 15; count++) {
    const raw = largeHand(count);
    await load(raw, 'combat');
    const ids = [];
    for (let page = 0; page < 3; page++) {
      const measured = await evaluate(() => {
        const hand = document.querySelector('.hand');
        const cards = [...hand.querySelectorAll('[data-card-id]')];
        return { ids: cards.map(el => el.dataset.cardId), pages: document.querySelector('.pager').dataset.pages,
          fits: document.documentElement.scrollWidth === innerWidth && hand.scrollWidth === hand.clientWidth &&
            cards.every(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > 0; }) };
      });
      assert.equal(measured.pages, '3');
      assert.equal(measured.fits, true, `${count} cards, page ${page + 1}`);
      ids.push(...measured.ids);
      if (page < 2) await tap(control('next'));
    }
    assert.deepEqual(ids, JSON.parse(JSON.parse(raw).snapshot).combat.hand.map(card => card.id));
    assert.equal(await text('.notice'), '');
  }
}

try {
  watchNetwork(browser);
  await command('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.slotWrites = [];
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === ${JSON.stringify(SAVE_KEY)} && this === localStorage) window.slotWrites.push(value);
      return setItem.call(this, key, value);
    };
  ` });
  await command('Page.navigate', { url: browser.url });
  await ready(browser, 'base');
  for (const entry of historicSaves) await verifyHistorical(entry);
  console.log(`${historicSaves.length} genuine saves across 3 writers: live artwork decoded, playable next actions and writer-equivalent state/RNG.`);
  for (const locale of ['zh', 'en']) await verifyRecovery(locale);
  console.log('zh/en: corrupt raw slots preserved until explicit replacement.');
  await verifyShopReload();
  await verifyStoredText();
  await verifyUnavailable();
  // Keep both race participants focused without switching tabs mid-turn.
  const newPage = browser.newPage;
  browser.newPage = async () => {
    const page = await newPage();
    await page.command('Emulation.setFocusEmulationEnabled', { enabled: true });
    return page;
  };
  const races = await verifyRaces(browser, watchNetwork, shot);
  console.log('Shop reload, bilingual stored text, unavailable IndexedDB, and two-tab barrier races passed:', races);
  await verifyLargeHands();
  console.log('11–15 cards at maxHandSize 15: all three pages reachable, no missing cards or horizontal overflow.');
  assert.deepEqual(browser.errors, []);
  console.log('Zero Chromium console/page/network errors.');
  if (out) await writeFile(join(out, 'R3-browser.json'), JSON.stringify({
    purchaseReloads: 1, storedTextLocales: ['zh', 'en'], ...races, allowedRequests: requests, unexpectedRequests: 0,
  }, null, 2) + '\n', { flag: 'wx' });
} finally { await browser.close(); }
