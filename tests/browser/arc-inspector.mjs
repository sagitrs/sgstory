// CHROMIUM_BIN=... node tests/browser/arc-inspector.mjs [--out /external/dir]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { inspectTowerPlay } from '../../src/engine/tower-combat.js';
import { previewTowerPlay, towerStock } from '../../src/engine/tower-run.js';
import { sealTravelerLedgerPages, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { travelerTowerView } from '../../src/engine/traveler-run.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { towerEnvelopeFor, towerPageKey, WORLDS_SAVE_KEY } from '../../src/ui/tower-storage.js';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { at, chisel, MASTERWORK, policy, verb } from '../fixtures/tower-policy.js';
import { act, embark, start, until } from '../fixtures/traveler-policy.js';
import { openChromium } from './chromium.mjs';
import { execute } from './arc-build-flow.mjs';
import { storyInspector } from './arc-flow-cards.mjs';
import { control, playFightAction, press, reload, viewport } from './worlds.mjs';

const started = performance.now();
const bin = process.env.FULL ?? process.env.CHROME_BIN ?? process.env.CHROMIUM_BIN ?? 'chromium';
const outIndex = process.argv.indexOf('--out');
const outArg = outIndex === -1 ? null : process.argv[outIndex + 1];
assert.ok(outIndex === -1 || outArg, '--out needs a directory');
const checkout = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const outside = path => {
  const local = relative(checkout, path);
  assert.ok(isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`), 'Capture directory must be outside the checkout');
};
let out = null;
if (outArg) {
  assert.equal(execFileSync('git', ['status', '--short'], { encoding: 'utf8' }).trim(), '',
    'Capture only from the final clean commit');
  outside(resolve(outArg));
  await mkdir(resolve(outArg), { recursive: true });
  out = await realpath(resolve(outArg));
  outside(out);
}

const SIZES = [[350, 740], [360, 640], [390, 844]];
const LOCALES = ['en', 'zh-CN'];
const NAMED = ['deck-10', 'draw-5', 'mixed-rank', 'discard-after-play'];
const pngs = [];
const timings = [];

const record = state => {
  const { state: sealed, pages } = sealTravelerLedgerPages(state);
  const parts = Object.fromEntries(pages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
  return { bytes: towerEnvelopeFor(serializeTraveler(sealed, { readPage: (id, index) => parts[towerPageKey(id, index)] })),
    pages: parts, revision: state.revision };
};
const fightState = (seed, job) => until(embark(start(seed, job)), state => at(state, 'fight'));

// A real v8 fight whose loaned Masterwork keeps its printed forge rank: the
// Instruction track must be tier 3 before the loan face is rank-preserving.
function forgedFight() {
  let camp = start(29, 'warrior');
  camp = until(embark(camp), state => !state.activeLeg, state => {
    const view = travelerTowerView(state);
    const { deck, scene, principalLeft, earnedLeft } = state.activeLeg;
    if (scene.kind === 'reward' && scene.draft.includes(MASTERWORK)) return verb('draft', null, MASTERWORK);
    const stock = towerStock(view).find(offer => offer.id === MASTERWORK && !offer.unavailable && !offer.sold);
    if (stock && stock.price <= principalLeft + earnedLeft) return verb('buy', stock.slot);
    if (scene.kind === 'rest' && chisel(deck)) return verb('rest', null, chisel(deck).id);
    return policy(view, { deliver: true });
  });
  for (let i = 0; i < 3; i++) camp = act(camp, 'upgrade-track', 'instruction');
  const forged = chisel(camp.base.vaultCards);
  assert.equal(forged.forgeRank, 2);
  return until(embark(camp, { principal: 0, vaultCardIds: [forged.id] }, 'tower:22'), state => at(state, 'fight'));
}

const warrior = fightState(0, 'warrior');
const rogue = fightState(0, 'rogue');
const forged = forgedFight();
assert.deepEqual([warrior.activeLeg.deck.length, new Set(warrior.activeLeg.deck.map(card => card.cardId)).size], [10, 3]);
assert.equal(rogue.activeLeg.deck.length, 12);
const fixtures = { warrior: record(warrior), rogue: record(rogue), forged: record(forged) };

function openingPlay(state) {
  const { scene, combatItems } = state.activeLeg;
  for (const card of scene.combat.hand) {
    const first = inspectTowerPlay(scene, card.id, null, combatItems);
    const targetId = first.targetMode === 'single-enemy' ? first.legalTargets[0] : null;
    if (previewTowerPlay(state, card.id, targetId).playable) {
      return { type: 'PLAY_CARD', cardInstanceId: card.id, targetId };
    }
  }
  throw new Error('no playable opening card');
}
const play = openingPlay(warrior);

const origin = await portalOrigin();
const browser = await openChromium(bin, { url: origin.url });
const { command, shot, close } = browser;
watch(browser);

const summary = (locale, count) => locale === 'zh-CN' ? `${count} 张中显示 ${count} 张` : `${count} of ${count} cards`;
const pause = ms => new Promise(done => setTimeout(done, ms));

async function loadFixture(page, fixture, locale, mount) {
  await command('Page.navigate', { url: new URL(`${mount}worlds.html`, origin.url).href });
  await browser.until(() => document.readyState === 'complete' && !!document.querySelector('#game'));
  const entries = { ...fixture.pages, [WORLDS_SAVE_KEY]: fixture.bytes };
  await page.evaluate((entries, key, localeKey, lang) => {
    localStorage.clear();
    for (const [name, value] of Object.entries(entries)) localStorage.setItem(name, value);
    localStorage.setItem(localeKey, lang);
    history.replaceState(null, '', './worlds.html');
  }, entries, WORLDS_SAVE_KEY, LOCALE_KEY, locale);
  await reload(page, 'combat');
}

async function battleCounts(page) {
  const counts = await page.evaluate(() => {
    const pile = id => Number(document.querySelector(`.piles [data-control="${id}"] b`)?.textContent);
    return { hand: document.querySelectorAll('.battle-tray [data-card-id]').length, draw: pile('drawPile'),
      discard: pile('discardPile'), exhaust: pile('exhaustPile'),
      deck: !!document.querySelector('[data-control="deck"]') };
  });
  assert.ok(Number.isInteger(counts.draw) && Number.isInteger(counts.discard) && Number.isInteger(counts.exhaust),
    JSON.stringify(counts));
  assert.equal(counts.deck, true);
  return counts;
}

async function openZone(page, id) {
  await press(page, control(id));
  await page.until(() => !!document.querySelector('.inspector[open]'));
}

async function closeInspector(page) {
  await press(page, '.inspector [data-testid="close-drawer"]');
  await page.until(() => !document.querySelector('.inspector[open]'));
}

async function inspectView(page) {
  return page.evaluate(() => {
    const inspector = document.querySelector('.inspector');
    const rect = element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height];
    };
    const width = element => element ? element.scrollWidth - element.clientWidth : 0;
    return {
      viewport: [innerWidth, innerHeight],
      zone: inspector.querySelector('.inspector-zones [aria-pressed="true"]')?.dataset.value,
      summary: inspector.querySelector('.inspector-summary > span')?.textContent.trim(),
      orderHidden: !!inspector.querySelector('.order-hidden'),
      tiles: [...inspector.querySelectorAll('.inspector-tile')].map(tile => ({
        name: tile.querySelector('.card-name')?.textContent.trim() ?? '',
        count: Number((tile.querySelector('.inspector-count')?.textContent ?? '×1').replace(/[^0-9]/g, '')) || 1,
        stack: tile.dataset.inspectorStack,
        rect: rect(tile),
      })),
      overflow: {
        document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        body: document.body.scrollWidth - document.body.clientWidth,
        game: document.querySelector('#game').scrollWidth - document.querySelector('#game').clientWidth,
        inspector: width(inspector), bodyWidth: width(inspector.querySelector('.inspector-body')),
        grid: width(inspector.querySelector('.inspector-grid')),
      },
    };
  });
}

function tileTotal(view) {
  return view.tiles.reduce((total, tile) => total + tile.count, 0);
}

function assertView(view, { zone, count, orderHidden = false, locale }) {
  assert.equal(view.zone, zone);
  assert.equal(view.summary, summary(locale, count));
  assert.equal(tileTotal(view), count);
  assert.equal(view.orderHidden, orderHidden);
  for (const [side, value] of Object.entries(view.overflow)) assert.ok(value <= 0, `${side} overflow ${value}`);
  for (const tile of view.tiles) {
    assert.ok(tile.rect[2] >= 44 && tile.rect[3] >= 44, `tile hitbox ${JSON.stringify(tile)}`);
    assert.ok(!/card-\d+|train-\d+/.test(tile.stack), 'stack key leaked an instance id');
  }
  return view;
}

async function battleGeometry(page, size) {
  const measured = await page.evaluate(() => {
    const boxes = selector => [...document.querySelectorAll(selector)].map(element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height];
    });
    return {
      viewport: [innerWidth, innerHeight],
      overflow: {
        document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        body: document.body.scrollWidth - document.body.clientWidth,
        game: document.querySelector('#game').scrollWidth - document.querySelector('#game').clientWidth,
      },
      piles: boxes('.piles button'),
      hud: boxes('.hud nav button'),
      hand: boxes('.battle-tray [data-card-id]'),
      targets: boxes('.battle-stage [data-target-id]'),
    };
  });
  assert.deepEqual(measured.viewport, size);
  for (const [side, value] of Object.entries(measured.overflow)) assert.ok(value <= 0, `${side} overflow ${value}`);
  for (const [kind, boxes] of Object.entries({ piles: measured.piles, hud: measured.hud, hand: measured.hand })) {
    assert.ok(boxes.length, `${kind} missing`);
    for (const box of boxes) assert.ok(box[2] >= 44 && box[3] >= 44, `${kind} hitbox ${JSON.stringify(box)}`);
  }
  // Raw DOMRect equality across press and hold: no rounded comparison.
  const before = await page.evaluate(() => [...document.querySelectorAll('.battle-tray [data-card-id], .battle-stage [data-target-id]')]
    .map(element => element.getBoundingClientRect().toJSON()));
  const point = await page.evaluate(() => {
    const element = document.querySelector('.battle-tray [data-card-id]');
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  });
  await page.command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  const held = await page.evaluate(() => [...document.querySelectorAll('.battle-tray [data-card-id], .battle-stage [data-target-id]')]
    .map(element => element.getBoundingClientRect().toJSON()));
  await page.command('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  assert.deepEqual(held, before, 'battle hitboxes shifted while pressed');
  return measured;
}

async function inspectorShift(page) {
  const selector = '.inspector-tile, .inspector-footer button';
  const before = await page.evaluate(selector => [...document.querySelectorAll(selector)]
    .map(element => element.getBoundingClientRect().toJSON()), selector);
  const point = await page.evaluate(() => {
    const element = document.querySelector('.inspector-tile');
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  });
  await page.command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  const held = await page.evaluate(selector => [...document.querySelectorAll(selector)]
    .map(element => element.getBoundingClientRect().toJSON()), selector);
  await page.command('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  assert.deepEqual(held, before, 'inspector hitboxes shifted while pressed');
  const footers = await page.evaluate(() => [...document.querySelectorAll('.inspector-footer button')]
    .map(element => { const { width, height } = element.getBoundingClientRect(); return [width, height]; }));
  for (const [width, height] of footers) assert.ok(width >= 44 && height >= 44, `footer hitbox ${width}x${height}`);
}

async function revealRank(page) {
  await page.evaluate(() => {
    const tile = [...document.querySelectorAll('.inspector-tile')].find(node => /\+2\b/.test(node.textContent));
    tile?.scrollIntoView({ block: 'center' });
  });
  await pause(80);
}

async function capture(page, state, locale, size) {
  if (!out) return;
  const dir = join(out, locale, `${size[0]}x${size[1]}`);
  await mkdir(dir, { recursive: true });
  await pause(120);
  const file = join(dir, `${state}.png`);
  await shot(file);
  const bytes = await readFile(file);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], size);
  pngs.push({ file, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length });
}

async function runCombo(locale, size, mount, { capture: shots = true } = {}) {
  const [width, height] = size;
  await viewport(browser, width, height);
  const timing = { locale, size: `${width}x${height}`, mount, ms: 0 };
  const clock = performance.now();

  await loadFixture(browser, fixtures.warrior, locale, mount);
  assert.equal(await browser.evaluate(() => document.querySelector('[data-control="items"]').innerText.trim()), '◈ 0');
  assert.deepEqual(await battleCounts(browser), { hand: 5, draw: 5, discard: 0, exhaust: 0, deck: true });
  await battleGeometry(browser, [width, height]);

  await openZone(browser, 'deck');
  assert.equal(await browser.evaluate(() => !!document.querySelector('.inspector[open] .card-face[data-surface]')), false);
  const deck = assertView(await inspectView(browser), { zone: 'run', count: 10, locale });
  assert.deepEqual(deck.tiles.map(tile => tile.count).sort((a, b) => a - b), [1, 4, 5]);
  assert.equal(new Set(deck.tiles.map(tile => tile.stack)).size, 3);
  await inspectorShift(browser);
  if (shots) await capture(browser, 'deck-10', locale, size);
  await closeInspector(browser);

  await openZone(browser, 'drawPile');
  const draw = assertView(await inspectView(browser), { zone: 'drawPile', count: 5, orderHidden: true, locale });
  assert.ok(draw.tiles.every(tile => /^\["(?:normal|tower)-card"/.test(tile.stack)));
  await inspectorShift(browser);
  if (shots) await capture(browser, 'draw-5', locale, size);
  await closeInspector(browser);

  await playFightAction(browser, warrior.activeLeg, play);
  await browser.until(() => Number(document.querySelector('.piles [data-control="discardPile"] b')?.textContent) === 1 &&
    document.querySelectorAll('.battle-tray [data-card-id]').length === 4);
  assert.deepEqual(await battleCounts(browser), { hand: 4, draw: 5, discard: 1, exhaust: 0, deck: true });
  await openZone(browser, 'discardPile');
  const discard = assertView(await inspectView(browser), { zone: 'discardPile', count: 1, locale });
  assert.equal(discard.tiles.length, 1);
  await inspectorShift(browser);
  if (shots) await capture(browser, 'discard-after-play', locale, size);
  await closeInspector(browser);
  await reload(browser, 'combat');
  assert.deepEqual(await battleCounts(browser), { hand: 4, draw: 5, discard: 1, exhaust: 0, deck: true });
  await openZone(browser, 'discardPile');
  assertView(await inspectView(browser), { zone: 'discardPile', count: 1, locale });
  await closeInspector(browser);

  await loadFixture(browser, fixtures.forged, locale, mount);
  assert.deepEqual(await battleCounts(browser), { hand: 5, draw: 6, discard: 0, exhaust: 0, deck: true });
  await battleGeometry(browser, [width, height]);
  await openZone(browser, 'deck');
  const mixed = assertView(await inspectView(browser), { zone: 'run', count: 11, locale });
  assert.equal(mixed.tiles.length, 4);
  const forgedTile = mixed.tiles.find(tile => /\+2\b/.test(tile.name));
  assert.ok(forgedTile, JSON.stringify(mixed.tiles.map(tile => tile.name)));
  assert.equal(forgedTile.count, 1);
  await inspectorShift(browser);
  await revealRank(browser);
  if (shots) await capture(browser, 'mixed-rank', locale, size);
  await closeInspector(browser);
  await reload(browser, 'combat');
  assert.deepEqual(await battleCounts(browser), { hand: 5, draw: 6, discard: 0, exhaust: 0, deck: true });
  await openZone(browser, 'deck');
  const mixedReload = await inspectView(browser);
  assert.deepEqual(mixedReload.tiles.map(tile => [tile.name, tile.count, tile.stack]),
    mixed.tiles.map(tile => [tile.name, tile.count, tile.stack]));
  await closeInspector(browser);

  timing.ms = Math.round(performance.now() - clock);
  timings.push(timing);
  return { deck, draw, discard, mixed };
}

async function runRogue(locale, mount) {
  await viewport(browser, 390, 844);
  await loadFixture(browser, fixtures.rogue, locale, mount);
  assert.deepEqual(await battleCounts(browser), { hand: 5, draw: 7, discard: 0, exhaust: 0, deck: true });
  await battleGeometry(browser, [390, 844]);
  await openZone(browser, 'deck');
  const deck = assertView(await inspectView(browser), { zone: 'run', count: 12, locale });
  assert.equal(deck.tiles.length, 4);
  await inspectorShift(browser);
  await closeInspector(browser);
  await openZone(browser, 'drawPile');
  assertView(await inspectView(browser), { zone: 'drawPile', count: 7, orderHidden: true, locale });
  await closeInspector(browser);
  await playFightAction(browser, rogue.activeLeg, openingPlay(rogue));
  await browser.until(() => Number(document.querySelector('.piles [data-control="discardPile"] b')?.textContent) === 1);
  await openZone(browser, 'discardPile');
  assertView(await inspectView(browser), { zone: 'discardPile', count: 1, locale });
  await closeInspector(browser);
  await reload(browser, 'combat');
  assert.deepEqual(await battleCounts(browser), { hand: 4, draw: 7, discard: 1, exhaust: 0, deck: true });
}

try {
  const snapshots = new Map();
  for (const locale of LOCALES) {
    const mount = locale === 'en' ? '/' : '/sgstory/';
    for (const size of SIZES) {
      const result = await runCombo(locale, size, mount);
      if (locale === 'en' && size[0] === 390) snapshots.set('primary', result);
    }
    await runRogue(locale, mount);
  }
  // Same state, same locale, same viewport, opposite deployment prefix: the
  // public projection and every raw rect must match byte for byte.
  const parity = await runCombo('en', [390, 844], '/sgstory/', { capture: false });
  assert.deepEqual(parity, snapshots.get('primary'));
} finally {
  await close();
  await origin.close();
}

// Keep the v8 image set separate. Story uses verified worlds/9 (arc/1)
// prefixes, its own Chromium profiles and the very same checks as --case=cards.
const modern = await portalOrigin({ cacheControl: 'private, max-age=60' });
const storySamples = [];
try {
  for (const locale of LOCALES) {
    for (const [width, height] of [...SIZES, [1280, 800]]) {
      const sample = { locale, width, height, mode: 'standard', prefix: locale === 'en' ? '/' : '/sgstory/' };
      await execute({ records: [] }, modern, sample, 'cards', storyInspector);
      storySamples.push(sample);
    }
  }
} finally {
  await modern.close();
}

const seconds = Math.round((performance.now() - started) / 100) / 10;
if (out) {
  const report = { sha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    base: execFileSync('git', ['rev-parse', 'main'], { encoding: 'utf8' }).trim(), seconds,
    states: NAMED, sizes: SIZES.map(size => `${size[0]}x${size[1]}`), locales: LOCALES,
    pngs, timings, storySamples };
  await writeFile(join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
}
console.log(`arc-inspector ok · ${seconds}s · ${pngs.length} png · ${timings.length} v8 combos · ${storySamples.length} worlds/9`);
