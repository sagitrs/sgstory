// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/minigame-dwarven-vein-dig.mjs [--races-only | /external/screenshots]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { createSandboxRun, dispatchCustom } from '../../src/engine/custom-run.js';
import { DWARVEN_VEIN_DIG_V2 as duel } from '../../src/engine/dwarven-vein-dig.js';
import { SABOTEUR_DIG_PRINTING as duelPrinting } from '../../src/worlds/minigame-printings.js';
import { resolveTravelerVerb } from '../../src/engine/traveler-run.js';
import { sealTravelerLedgerPages, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { customCodec, CUSTOM_SAVE_KEY as CUSTOM, CUSTOM_SAVE_KEY_V2 as CUSTOM_V2 } from '../../src/ui/custom-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { tavernCodec, TAVERN_KEY } from '../../src/ui/tavern-storage.js';
import { towerEnvelopeFor, towerPageKey, WORLDS_SAVE_KEY as STORY } from '../../src/ui/tower-storage.js';
import { bellyDoor, instant, mineDeal } from '../fixtures/dwarven-vein-dig.js';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { simulateMining } from '../fixtures/saboteur-policy.js';
import { at, poolFor, until } from '../fixtures/sandbox-policy.js';
import { step } from '../fixtures/traveler-policy.js';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { closeModal, control, monitor, navigate, press, raw, ready, reload, saved, text, viewport, waitModal, writes } from './worlds.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const bin = process.env.CHROME_BIN ?? process.env.CHROMIUM_BIN ?? 'chromium';
const paths = [];
const racesOnly = process.argv[2] === '--races-only';
let dir;
if (process.argv[2] && !racesOnly) {
  assert.equal(git('status', '--short'), '', 'capture from a clean commit');
  await mkdir(resolve(process.argv[2]), { recursive: true });
  dir = await realpath(resolve(process.argv[2]));
  assert.ok(relative(git('rev-parse', '--show-toplevel'), dir).startsWith('../'));
}
const origin = await portalOrigin();
const browser = await openChromium(bin, { url: origin.url });
const regular = until(createSandboxRun({ seed: 0, pool: poolFor(undefined, { event: [duelPrinting] }) }), s => at(s, 'map', 3));
const seedFor = outcome => Array.from({ length: 64 }, (_, seed) => seed).find(seed => mineDeal(seed).veins[1] === outcome);
const seed = seedFor('gold-vein');
const legacy = JSON.parse(await readFile(new URL('../fixtures/goldens/dwarven-dig-v1.json', import.meta.url), 'utf8'));
const mixed = JSON.parse(await readFile(new URL('../fixtures/goldens/dwarven-dig-v2-tavern.json', import.meta.url), 'utf8'));
const goldTable = JSON.parse(JSON.parse(mixed.raw).snapshot).last;
const islandPath = [['mg-place', 0, 8, 0], ['mg-blast', 0, 9], ['mg-survey', 2, 11],
  ['mg-place', 0, 9, 0], ['mg-place', 0, 15, 0], ['mg-place', 2, 3, 1], ['mg-place', 0, 8, 0]];
const pivotPath = [['mg-place', 0, 8, 0], ['mg-blast', 0, 9], ['mg-survey', 0, 11],
  ['mg-place', 1, 9, 0], ['mg-place', 0, 2, 1], ['mg-place', 0, 8, 0], ['mg-place', 1, 3, 0],
  ['mg-survey', 2, 17], ['mg-place', 1, 2, 0]];
const duelInstant = seed => createSandboxRun({ seed, pool: { normal: [], elite: [], event: [duelPrinting], boss: [] } },
  { instantPlaytest: true });
const storyRoot = state => {
  const { state: sealed, pages } = sealTravelerLedgerPages(state);
  const storyPages = Object.fromEntries(pages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
  return { ...storyPages, [STORY]: towerEnvelopeFor(serializeTraveler(sealed, {
    readPage: (id, i) => storyPages[towerPageKey(id, i)],
  })) };
};
const protectedKeys = [STORY, CUSTOM, CUSTOM_V2, 'sgstory.run.v1', 'sgstory.kiln.v1'];
const click = (p, id) => press(p, control(id));
const tap = async (p, id) => {
  await p.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: 'nearest' }), control(id));
  await p.tap(control(id));
};
const ui = (p, selector) => p.until(sel => !window.reloading &&
  !!document.querySelector(sel)?.checkVisibility({ visibilityProperty: true }), selector);
async function activate(p, id) {
  await click(p, id);
  // Five-column saves and pre-preview builds submit on the cell itself.
  if (id.startsWith('dig-cell-') && await p.evaluate(() =>
    !!document.querySelector('.dig-duel [data-control="dig-confirm"]:enabled:not([aria-disabled=true])')?.checkVisibility())) {
    await click(p, 'dig-confirm');
  }
}
const clickCell = (p, cell) => activate(p, `dig-cell-${cell}`);
const wire = async (p, key = CUSTOM) => JSON.parse(JSON.parse(await raw(p, key)).snapshot);
const customState = async p => customCodec.decode(await raw(p, CUSTOM)).run.state;

async function open(p, mount, path, locale, values, phase) {
  await navigate(p, mount + 'worlds.html#camp');
  await ui(p, '[data-portal-camp]');
  // A previous Play Now run would mask an explicitly seeded legacy save.
  if (CUSTOM in values) values = { [CUSTOM_V2]: null, ...values };
  await p.evaluate((entries, key, locale) => {
    for (const [name, value] of entries) {
      if (value === null) localStorage.removeItem(name);
      else localStorage.setItem(name, value);
    }
    localStorage.setItem(key, locale);
  }, Object.entries(values), LOCALE_KEY, locale);
  await p.evaluate(path => { history.replaceState(null, '', path); }, mount + path);
  await reload(p, phase);
  if (phase === 'setup') {
    await press(p, '.sandbox-expert > summary');
    await ui(p, '.sandbox-expert[open] #custom-seed');
  }
}

async function shot(p, name, width, height, locale, metadata) {
  if (!dir) return;
  const path = join(dir, `${name}-${width}x${height}-${locale}.png`);
  await p.shot(path);
  const bytes = await readFile(path);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [width, height]);
  const decoded = await p.evaluate(async data => {
    const png = Uint8Array.from(atob(data), byte => byte.charCodeAt(0));
    const image = await createImageBitmap(new Blob([png], { type: 'image/png' }));
    const size = [image.width, image.height];
    image.close();
    return size;
  }, bytes.toString('base64'));
  assert.deepEqual(decoded, [width, height]);
  paths.push([path, createHash('sha256').update(bytes).digest('hex'), metadata]);
}

async function rectangles(p, selector) {
  await p.evaluate(() => document.fonts.ready.then(() => true));
  return p.evaluate(sel => Object.fromEntries([...document.querySelectorAll(sel)]
    .filter(el => el.checkVisibility({ visibilityProperty: true })).map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [el.dataset.control ?? el.dataset.cell ?? el.className, [x, y, width, height]];
    })), selector);
}

async function hitboxes(p, selector) {
  const boxes = await rectangles(p, selector);
  assert.ok(Object.keys(boxes).length);
  for (const [id, [, , w, h]] of Object.entries(boxes)) assert.ok(w >= 44 && h >= 44, `${id} ${w}×${h}`);
}

async function geometry(p, width, intro = [1, 1]) {
  const buttons = await rectangles(p, '.dig-scene button, .dig-cell, .dig-board');
  const size = width === 350 ? 62 : 64;
  assert.deepEqual(buttons['dig-board'].slice(2), [size * 5 + 16, size * 4 + 12]);
  assert.equal(Object.keys(buttons).filter(key => /^dig-cell-|^\d+$/.test(key)).length, 20);
  for (const [id, [x, y, w, h]] of Object.entries(buttons)) {
    assert.ok(w >= 44 && h >= 44 && x >= 0 && y >= 0 && x + w <= width, `${id} ${[x, y, w, h]}`);
    if (/^dig-cell-|^\d+$/.test(id)) assert.deepEqual([w, h], [size, size]);
  }
  assert.deepEqual(await p.evaluate(() => ({
    overflow: [...document.querySelectorAll('html, body, #game, #tavern-page, .dig-scene, .dig-board, .dig-scene button')]
      .filter(el => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight).map(el => el.dataset.control ?? el.className),
    intro: [...document.querySelectorAll('.dig-scene .forge-intro p')].map(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    }),
    motion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  })), { overflow: [], intro, motion: true });
  return buttons;
}

async function move(p, id, key = CUSTOM) {
  const before = await wire(p, key);
  await activate(p, id);
  await p.until((key, revision) => JSON.parse(JSON.parse(localStorage.getItem(key)).snapshot).revision === revision + 1 &&
    !document.querySelector('[data-save-pending], [data-pending]'), key, before.revision);
}
async function play(p, actions, key = CUSTOM) {
  for (const [verb, slot, cell, rot] of actions) {
    if (slot !== undefined) await click(p, `dig-slot-${slot}`);
    for (let i = 0; i < rot; i++) await click(p, 'dig-rotate');
    if (cell !== undefined) assert.equal(await p.evaluate(sel => document.querySelector(sel).hasAttribute('data-target'),
      control(`dig-cell-${cell}`)), true, JSON.stringify([verb, slot, cell, rot]));
    await move(p, cell !== undefined ? `dig-cell-${cell}` : verb.replace('mg-', 'dig-'), key);
  }
}
async function enter(p, key) {
  await tap(p, 'dig-enter');
  await waitModal(p);
  await hitboxes(p, '.worlds-sheet[open] button');
  const bytes = await raw(p, key);
  await closeModal(p);
  assert.equal(await raw(p, key), bytes);
  await p.until(() => document.activeElement.dataset.control === 'dig-enter');
  await click(p, 'dig-enter');
  await move(p, 'dig-start', key);
  await ui(p, '[data-testid="dig-table"]');
}

async function duelGeometry(p, width, preview = false) {
  const boxes = await rectangles(p, '.dig-scene button, .dig-cell, .dig-board, .dig-intent, .dig-feedback');
  const cells = Object.entries(boxes).filter(([key]) => /^dig-cell-|^\d+$/.test(key));
  assert.equal(cells.length, 24);
  const expected = (width - 35) / 6;
  for (const [id, [x, y, w, h]] of cells) {
    assert.ok(Math.abs(w - expected) < 0.02 && Math.abs(h - expected) < 0.02, `${id} ${w}×${h}`);
    assert.ok(x >= 10 && x + w <= width - 10 && y >= 0);
  }
  if (preview) {
    for (const id of ['dig-rotate', 'dig-cancel', 'dig-confirm', 'dig-discard']) assert.ok(boxes[id], id);
  } else {
    assert.deepEqual(boxes['dig-recap'].slice(2), [84, 44]);
  }
  const header = await p.evaluate(() => [...document.querySelectorAll('.dig-duel header :is(h1, button)')].map(el => {
    const range = document.createRange();
    range.selectNodeContents(document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode());
    const label = range.getBoundingClientRect(), box = el.getBoundingClientRect();
    return { text: el.textContent.trim(), lines: range.getClientRects().length,
      left: label.left - box.left, right: box.right - label.right };
  }));
  for (const { text, lines, left, right } of header) {
    assert.equal(lines, 1, text);
    assert.ok(left >= 0 && right >= 0, text);
    if (text === 'Settings') {
      assert.ok(left >= 8 && right >= 8, text);
      assert.ok(Math.abs(left - right) < 0.02, text);
    }
  }
  await hitboxes(p, '.dig-scene button');
  assert.deepEqual(await p.evaluate(() =>
    [...document.querySelectorAll('html, body, #game, #tavern-page, .dig-scene, .dig-board, .dig-scene button')]
      .filter(el => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight)
      .map(el => el.dataset.control ?? el.className)), []);
  return boxes;
}

async function previewGeometry(p, width, layout) {
  const boxes = await duelGeometry(p, width, true);
  // The hand replaces the idle actions. Everything else must stay put.
  for (const [id, rect] of Object.entries(layout)) {
    if (!['dig-recap', 'dig-cashout', 'dig-leave'].includes(id)) assert.deepEqual(boxes[id], rect, id);
  }
}

async function story(p, mount, locale, capture, width) {
  const { map, col } = bellyDoor(locale === 'en');
  const values = storyRoot(map);
  await open(p, mount, 'worlds.html', locale, values, 'map');
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-row="6"] button')]
    .map(el => el.textContent.trim()[0])), ['?', '?']);
  await press(p, `[data-row="6"] button:nth-of-type(${col + 1})`);
  await p.settled();
  await enter(p, STORY);
  const layout = await duelGeometry(p, width);
  assert.equal((await saved(p)).activeLeg.scene.gameId, duel);
  await ui(p, '[data-cell="7"][data-kind="hub"]');
  const metadata = { host: 'Story', seed: map.seed, route: map.activeLeg.routeId, row: 6, col, commands: [['mg-start', duel]] };
  await capture('01-v2-open-hub-intent', metadata);
  const before = await raw(p, STORY);
  await tap(p, 'dig-slot-0');
  await tap(p, 'dig-rotate');
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-target]')].map(el => el.dataset.cell)), ['1', '8', '13']);
  await capture('02-tee-rotate-fork-highlights', { ...metadata, preview: { slot: 0, rot: 1 } });
  await previewGeometry(p, width, layout);
  assert.equal(await raw(p, STORY), before);
  await click(p, 'hamlet-recall');
  await waitModal(p);
  await closeModal(p);
  assert.equal(await raw(p, STORY), before);
  await move(p, 'dig-cell-1', STORY);
  await p.until(() => document.activeElement.dataset.control === 'dig-cell-1');
  await click(p, 'hamlet-recall');
  await move(p, 'hamlet-confirm-return', STORY);
  assert.equal((await saved(p)).lastReturn.minigameReceipt.outcome, 'forfeit');
}

async function sandbox(p, mount, locale, capture, width) {
  const priorStory = await raw(p, STORY);
  await open(p, mount, 'custom.html#sandbox', locale, { [CUSTOM]: customCodec.encode(regular) }, 'setup');
  const checkbox = await p.evaluate(id => {
    const box = document.querySelector(`input[data-printing="${id}"]`);
    box.closest('label').click();
    return [box.checked, !!document.querySelector('input[data-printing$="dwarven-vein-dig/v1"]')];
  }, duelPrinting);
  assert.deepEqual(checkbox, [true, false]);
  await p.evaluate(() => {
    const input = document.querySelector('#custom-seed');
    input.value = '4171';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const priorCustom = await raw(p, CUSTOM);
  await click(p, 'dig-play-now');
  await waitModal(p);
  await closeModal(p);
  assert.equal(await raw(p, CUSTOM), priorCustom);
  await click(p, 'dig-play-now');
  await click(p, 'confirm-custom');
  await ready(p, 'minigame');
  const opening = await wire(p, CUSTOM_V2);
  assert.deepEqual([opening.revision, opening.commands, opening.pool.event, opening.seed], [0, [], [duelPrinting], 4171]);
  const layout = await duelGeometry(p, width);
  assert.equal(await text(p, control('dig-cashout')), locale === 'zh-CN' ? '收工 0 金' : 'Cash out 0G');
  const block = ['mg-place', 0, 8, 0];
  await play(p, [block], CUSTOM_V2);
  await ui(p, '[data-cell="9"][data-kind="dead-end"][data-sabotage-mark]');
  await capture('03-deadend-block-recap', { host: 'Sandbox Play Now', seed: 4171, commands: [block] });
  assert.deepEqual(await duelGeometry(p, width), layout);
  await play(p, [['mg-blast', 0, 9]], CUSTOM_V2);
  await ui(p, '[data-cell="9"][data-kind="empty"]');

  await open(p, mount, 'custom.html', locale, { [CUSTOM]: customCodec.encode(duelInstant(4115)) }, 'minigame');
  await play(p, islandPath);
  await ui(p, '[data-connected="false"]');
  await ui(p, '[data-kind="empty"][data-sabotage-mark]');
  assert.equal(await text(p, control('dig-cashout')), locale === 'zh-CN' ? '收工 4 金' : 'Cash out 4G');
  const island = await duelGeometry(p, width);
  // The two-line recap centers its button in a taller grid row.
  const recapY = island['dig-recap'][1];
  assert.ok(Math.abs(recapY - layout['dig-recap'][1]) <= 3);
  assert.deepEqual(island, { ...layout, 'dig-recap': [layout['dig-recap'][0], recapY, 64, 44] });
  await capture('04-rockfall-island-cashout4g', { host: 'Sandbox Play Now', seed: 4115, commands: islandPath });
  await move(p, 'dig-cashout');
  assert.equal((await customState(p)).minigameReceipt.gold, 4);

  await open(p, mount, 'custom.html', locale, { [CUSTOM]: customCodec.encode(duelInstant(4135)) }, 'minigame');
  await play(p, pivotPath);
  await ui(p, '[data-cell="17"][data-vein="gold-vein"]');
  await ui(p, '[data-cell="13"][data-kind="dead-end"][data-sabotage-mark]');
  await ui(p, '[data-cell="5"][data-deduced]');
  const beforeRecap = await raw(p, CUSTOM);
  await click(p, 'dig-recap');
  await waitModal(p);
  assert.deepEqual(await rectangles(p, '.dig-scene button, .dig-cell, .dig-board, .dig-intent, .dig-feedback'), layout);
  assert.match(await text(p, '.dig-recap li:last-child'), /B3/);
  await capture('05-survey-gold-ai-pivot-recap', { host: 'Sandbox Play Now', seed: 4135, commands: pivotPath, recap: true });
  await closeModal(p);
  assert.deepEqual(await duelGeometry(p, width), layout);
  assert.equal(await raw(p, CUSTOM), beforeRecap);

  await open(p, mount, 'custom.html', locale, { [CUSTOM]: customCodec.encode(regular) }, 'map');
  await move(p, 'node-3-0');
  await enter(p, CUSTOM);
  assert.equal((await customState(p)).scene.gameId, duel);
  await click(p, 'dig-leave');
  await move(p, 'dig-confirm-leave');
  assert.equal((await customState(p)).minigameReceipt.outcome, 'forfeit');

  const old = legacy.sandbox['custom/3'].instant.receipt.raw;
  await open(p, mount, 'custom.html', locale, { [CUSTOM]: JSON.stringify({ revision: '0-0-0-0', snapshot: old }) }, 'minigame');
  await ui(p, '[data-testid="dig-receipt"]:not(.dig-duel)');
  await click(p, 'dig-again');
  await click(p, 'confirm-custom');
  await ready(p, 'minigame');
  assert.deepEqual((await wire(p, CUSTOM_V2)).pool.event, [duelPrinting]);
  assert.equal((await wire(p, CUSTOM_V2)).revision, 0);
  assert.equal(await raw(p, STORY), priorStory);
}

// Camp prepares Tavern in the same document before the route changes.
let tavernRoute;
async function tavern(p, mount, locale, capture, width) {
  const old = legacy.tavern.mineActive.raw;
  await open(p, mount, 'worlds.html#camp', locale, { [TAVERN_KEY]: old }, 'base');
  assert.equal(await text(p, '.camp-tavern-badge'), locale === 'zh-CN' ? '3 桌开放' : '3 tables');
  tavernRoute = '/tavern.html';
  await tap(p, 'camp-tavern');
  await ui(p, '[data-control="play-3"]:enabled');
  assert.equal(await p.evaluate(() => document.querySelectorAll('[data-control^="play-"]').length), 3);
  assert.match(await text(p, '.tavern-row-legacy'), /Classic Vein Dig|旧版掘金/);
  await click(p, 'rules-3');
  await ui(p, '#tavern-sheet[open]');
  assert.match(await text(p, '#tavern-sheet'), /A2/);
  await click(p, 'tavern-close');
  await click(p, 'play-3');
  await ui(p, '[data-testid="dig-table"]');
  // The English practice label wraps the first line at 350px.
  await geometry(p, width, locale === 'en' ? [2, 1] : [1, 1]);
  await click(p, 'dig-rules');
  await ui(p, '#tavern-sheet[open]');
  await click(p, 'tavern-close');
  assert.equal(await raw(p, TAVERN_KEY), old);
  assert.deepEqual((await writes(p)).filter(([, method]) => method !== 'open'), []);
  await play(p, [['mg-place', 0, 7, 0], ['mg-place', 0, 8, 0]], TAVERN_KEY);
  await ui(p, '[data-testid="dig-receipt"]:not(.dig-duel)');
  await click(p, 'dig-picker');
  await click(p, 'tavern-record');
  await click(p, 'tavern-last');
  await ui(p, '[data-testid="dig-receipt"]:not(.dig-duel)');

  await p.evaluate(seed => {
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = words => words.length === 1 ? (words[0] = seed, words) : random(words);
  }, goldTable.seed);
  await click(p, 'dig-again');
  await ui(p, '[data-testid="dig-table"].dig-duel');
  assert.equal((await wire(p, TAVERN_KEY)).active.gameId, duel);
  await duelGeometry(p, width);
  await play(p, goldTable.commands, TAVERN_KEY);
  await ui(p, '[data-testid="dig-receipt"] [data-outcome="gold-vein"]');
  const result = tavernCodec.decode(await raw(p, TAVERN_KEY)).run.state;
  assert.equal(tavernRules.replay(result.last).receipt.gold, 22);
  assert.equal(result.ledger[duel].bests.bestGold, 22);
  await hitboxes(p, '[data-testid="dig-receipt"] button');
  await capture('06-gold-vein-receipt', { host: 'Tavern', seed: result.last.seed, commands: result.last.commands });
  await click(p, 'dig-picker');
  await ui(p, '.tavern-lobby');
  const [reads, changes] = await p.evaluate(keys => {
    const protectedKey = key => keys.some(prefix => key === prefix || key?.startsWith(prefix + '.'));
    return [window.protectedReads, window.writes.filter(([, method, key]) => protectedKey(key) || method === 'clear')];
  }, protectedKeys);
  assert.deepEqual([reads, changes], [[], []]);
  tavernRoute = undefined;
}

const publicDOM = p => p.evaluate(() => ({
  table: document.querySelector('.dig-scene')?.outerHTML,
  live: document.querySelector('[data-testid="story-live"]')?.textContent,
}));
const ax = async p => (await p.command('Accessibility.getFullAXTree')).nodes
  .map(({ role, name }) => [role?.value, name?.value]);

async function concurrency(p) {
  const other = seedFor('cave-in');
  const trial = customCodec.encode(instant(seed));
  await viewport(p, 360, 640);
  await p.command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await open(p, '/', 'custom.html', 'en', { [CUSTOM]: customCodec.encode(instant(other)) }, 'minigame');
  await click(p, 'dig-slot-2');
  const hidden = await publicDOM(p), hiddenAX = await ax(p);
  await open(p, '/', 'custom.html', 'en', { [CUSTOM]: trial }, 'minigame');
  await click(p, 'dig-slot-2');
  assert.deepEqual(await publicDOM(p), hidden);
  assert.deepEqual(await ax(p), hiddenAX);
  const layout = await geometry(p, 360);

  await p.evaluate(key => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (id, value) {
      if (id === key) throw new DOMException('Test write rejection', 'QuotaExceededError');
      return set.call(this, id, value);
    };
  }, CUSTOM);
  await clickCell(p, 9);
  await p.settled();
  assert.equal(await raw(p, CUSTOM), trial);
  assert.deepEqual(await publicDOM(p), hidden);
  assert.deepEqual(await geometry(p, 360), layout);
  await open(p, '/', 'custom.html', 'en', { [CUSTOM]: trial }, 'minigame');

  const rival = await browser.newPage(), passive = await browser.newPage();
  try {
    for (const tab of [rival, passive]) {
      watch(tab);
      await monitor(tab);
      await navigate(tab, '/custom.html');
      await ready(tab, 'minigame');
    }
    await holdAdmission(p);
    await observeTurns(p, true, CUSTOM);
    await observeTurns(rival, false, CUSTOM);
    await click(p, 'dig-slot-2');
    await click(rival, 'dig-slot-2');
    const before = await publicDOM(p), rivalBefore = await publicDOM(rival), passiveBefore = await publicDOM(passive);
    await p.evaluate(() => {
      const cell = document.querySelector('[data-cell="9"]');
      cell.click();
      cell.click();
    });
    await p.until(() => window.race.queued === 1 && !!document.querySelector('[data-save-pending]'));
    await clickCell(rival, 4);
    await rival.until(() => window.race.queued === 1 && !!document.querySelector('[data-save-pending]'));
    assert.equal(await raw(p, CUSTOM), trial);
    assert.deepEqual(await publicDOM(p), before);
    assert.ok(!(await ax(p)).some(([, name]) => /Gold Vein|Minor Ore|Cave-in/.test(name ?? '')));
    assert.deepEqual(await geometry(p, 360), layout);
    await p.evaluate(() => { window.releaseAdmission = true; });
    await p.until(() => window.race.writes.length === 1);
    await passive.evaluate(key => dispatchEvent(new StorageEvent('storage', { key })), CUSTOM);
    assert.deepEqual(await publicDOM(p), before);
    assert.deepEqual(await publicDOM(rival), rivalBefore);
    assert.deepEqual(await publicDOM(passive), passiveBefore);
    await passive.evaluate(() => { window.preReload = true; });
    await passive.command('Page.reload');
    await passive.until(() => !window.preReload && !!document.querySelector('.bands'));
    assert.equal((await publicDOM(passive)).table, undefined);
    await p.evaluate(() => { window.releasePublication = true; });
    await Promise.all([p.settled(), rival.settled()]);
    await ui(rival, '.save-conflict[open]');
    assert.deepEqual(await publicDOM(rival), rivalBefore);
    assert.deepEqual(await rival.evaluate(() => window.race.writes), []);
    assert.deepEqual((await wire(p)).commands, [['mg-survey', 2, 9]]);
    await ui(passive, '[data-cell="9"][data-vein="gold-vein"]');
    assert.equal(await p.evaluate(() => document.querySelectorAll('[data-vein]').length), 1);
    assert.deepEqual(rival.errors, []);
    assert.deepEqual(passive.errors, []);
  } finally {
    await Promise.all([rival.closePage(), passive.closePage()]);
  }

  await navigate(p, '/worlds.html#camp');
  await ui(p, '[data-portal-camp]');
  const { entries, currentIndex } = await p.command('Page.getNavigationHistory');
  await p.command('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id });
  await ui(p, '[data-cell="9"][data-vein="gold-vein"]');
  const away = dispatchCustom(await customState(p), ['mg-place', 0, 6, 0]);
  await p.evaluate((key, bytes) => {
    localStorage.setItem(key, bytes);
    dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  }, CUSTOM, customCodec.encode(away));
  await ui(p, '[data-cell="6"][data-connected="true"]');
}

async function heldDuelCommits(p) {
  const gold = simulateMining(4105, 'early').commands;
  const cases = [
    { name: 'first open', start: regular, selector: '[data-testid="dig-table"].dig-duel' },
    { name: 'place with Rockfall', seed: 4171, prefix: islandPath.slice(0, 2), action: ['mg-place', 1, 9, 0],
      selector: '[data-cell="8"][data-kind="empty"][data-sabotage-mark]' },
    { name: 'discard with Dead End', seed: 4171, prefix: [], action: ['mg-discard', 1],
      selector: '[data-kind="dead-end"][data-sabotage-mark]', race: true },
    { name: 'blast', seed: 4171, prefix: islandPath.slice(0, 1), action: ['mg-blast', 0, 9],
      selector: '[data-cell="9"][data-kind="empty"]' },
    { name: 'cashout', seed: 4115, prefix: islandPath, action: ['mg-cashout'],
      selector: '[data-testid="dig-receipt"] [data-outcome="deep-cashout"]' },
    { name: 'survey', seed: 4171, prefix: [], action: ['mg-survey', 2, 11],
      selector: '[data-cell="11"][data-vein="gold-vein"]' },
    { name: 'settlement', seed: 4105, prefix: gold.slice(0, -1), action: gold.at(-1),
      selector: '[data-testid="dig-receipt"] [data-outcome="gold-vein"]' },
  ];
  const stage = async (page, [, slot, cell, rot]) => {
    const before = await writes(page);
    if (slot !== undefined) await click(page, `dig-slot-${slot}`);
    for (let i = 0; i < rot; i++) await click(page, 'dig-rotate');
    if (cell !== undefined) {
      await click(page, `dig-cell-${cell}`);
      await ui(page, `[data-cell="${cell}"][data-preview="locked"]`);
    }
    assert.deepEqual(await writes(page), before);
  };
  const commandControl = ([verb, , cell]) => cell === undefined ? verb.replace('mg-', 'dig-') : 'dig-confirm';

  for (const { name, start, seed, prefix, action, selector, race } of cases) {
    const saveKey = start ? CUSTOM_V2 : CUSTOM;
    const baseline = customCodec.encode(start ?? prefix.reduce(dispatchCustom, duelInstant(seed)));
    const mount = name === 'survey' ? '/sgstory/' : '/';
    const path = mount + 'custom.html';
    await open(p, mount, start ? 'custom.html#sandbox' : 'custom.html', 'en', { [CUSTOM]: baseline }, start ? 'setup' : 'minigame');
    const [passive, cold, rival] = await Promise.all(Array.from({ length: race ? 3 : 2 }, () => p.newPage()));
    const tabs = [passive, cold, rival].filter(Boolean);
    try {
      for (const page of tabs) {
        watch(page);
        await monitor(page);
      }
      for (const page of [passive, rival].filter(Boolean)) {
        await navigate(page, path);
        await ready(page, start ? 'map' : 'minigame');
      }
      if (start) {
        await click(p, 'dig-play-now');
        await waitModal(p);
      } else {
        await stage(p, action);
        if (rival) await stage(rival, action);
      }
      await holdAdmission(p);
      await observeTurns(p, true, saveKey);
      if (rival) await observeTurns(rival, false, saveKey);
      await click(p, start ? 'confirm-custom' : commandControl(action));
      await ui(p, '#game[data-save-pending]');
      if (rival) {
        await click(rival, commandControl(action));
        await ui(rival, '#game[data-save-pending]');
      }
      const before = await publicDOM(p), beforeAX = await ax(p);
      const passiveBefore = await publicDOM(passive);
      assert.equal(await raw(p, CUSTOM), baseline, name);
      assert.equal(await raw(p, CUSTOM_V2), null, name);
      await p.evaluate(() => { window.releaseAdmission = true; });
      await p.until(() => window.race.writes.length === 1);
      await passive.evaluate(key => dispatchEvent(new StorageEvent('storage', { key })), saveKey);
      assert.deepEqual(await publicDOM(p), before, name);
      assert.deepEqual(await ax(p), beforeAX, name);
      assert.deepEqual(await publicDOM(passive), passiveBefore, name);
      await cold.command('Page.navigate', { url: new URL(path, p.url).href });
      await cold.until(() => !!document.querySelector('.bands'));
      assert.equal((await publicDOM(cold)).table, undefined, name);
      assert.ok(!(await ax(cold)).some(([, title]) => title === 'Saboteur Duel'), name);
      await p.evaluate(() => { window.releasePublication = true; });
      await ui(p, selector);
      await ui(cold, selector);
      await ui(passive, selector);
      if (rival) {
        await ui(rival, '.save-conflict[open]');
        assert.deepEqual(await rival.evaluate(() => window.race.writes), []);
      }
      const { revision, commands } = await wire(p, saveKey);
      assert.equal(revision, start ? 0 : prefix.length + 1, name);
      assert.deepEqual(commands, start ? [] : [...prefix, action], name);
      assert.equal(await p.evaluate(() => window.race.writes.length), 1, name);
      if (name === 'discard with Dead End') {
        await p.until(() => document.activeElement.dataset.control === 'dig-slot-1');
        assert.match((await publicDOM(p)).live, /Dead End at/);
        await navigate(p, '/worlds.html#camp');
        await ui(p, '[data-portal-camp]');
        const { entries, currentIndex } = await p.command('Page.getNavigationHistory');
        await p.command('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id });
        await ui(p, selector);
      }
      for (const page of tabs) assert.deepEqual(page.errors, [], name);
    } finally {
      await p.evaluate(() => { window.releaseAdmission = window.releasePublication = true; }).catch(() => {});
      await Promise.all(tabs.map(page => page.closePage()));
    }
    console.log(`Saboteur Duel held commit: ${name}`);
  }
}

async function visualAudit(p, mount, locale, capture, width) {
  const { door, col } = bellyDoor(locale === 'en');
  const opened = step(door, resolveTravelerVerb(door, 'mg-start', duel).command);
  await open(p, mount, 'worlds.html', locale, storyRoot(opened), 'minigame');
  const layout = await duelGeometry(p, width);
  const metadata = { host: 'Story', seed: door.seed, route: door.activeLeg.routeId, row: 6, col, commands: [['mg-start', duel]] };
  await capture('01-v2-open-hub-intent', metadata);
  await tap(p, 'dig-slot-0');
  await tap(p, 'dig-rotate');
  await p.until(() => document.querySelectorAll('[data-target]').length === 3);
  await previewGeometry(p, width, layout);
  await capture('02-tee-rotate-fork-highlights', { ...metadata, preview: { slot: 0, rot: 1 } });

  const sandboxStates = [
    ['03-deadend-block-recap', 4171, [['mg-place', 0, 8, 0]]],
    ['04-rockfall-island-cashout4g', 4115, islandPath],
    ['05-survey-gold-ai-pivot-recap', 4135, pivotPath],
  ];
  for (const [name, seed, commands] of sandboxStates) {
    const state = commands.reduce(dispatchCustom, duelInstant(seed));
    await open(p, mount, 'custom.html', locale, { [CUSTOM]: customCodec.encode(state) }, 'minigame');
    const geometry = await duelGeometry(p, width);
    const recap = commands === pivotPath;
    if (recap) {
      await click(p, 'dig-recap');
      await waitModal(p);
      assert.deepEqual(await rectangles(p, '.dig-scene button, .dig-cell, .dig-board, .dig-intent, .dig-feedback'), geometry);
      assert.ok(await p.evaluate(() => document.querySelector('dialog[data-sheet="dig-recap"]').getBoundingClientRect().top >=
        document.querySelector('.dig-board').getBoundingClientRect().bottom));
    }
    await capture(name, { host: 'Sandbox Play Now', seed, commands, recap });
  }

  await open(p, mount, 'worlds.html#camp', locale, { [TAVERN_KEY]: mixed.raw }, 'base');
  await navigate(p, mount + 'tavern.html#receipt');
  await ui(p, '[data-testid="dig-receipt"] [data-outcome="gold-vein"]');
  await hitboxes(p, '[data-testid="dig-receipt"] button');
  await capture('06-gold-vein-receipt', { host: 'Tavern', seed: goldTable.seed, commands: goldTable.commands });
}

const started = performance.now();
try {
  watch(browser, { route: ({ documentURL }) => tavernRoute ?? new URL(documentURL).pathname.replace('/sgstory/', '/') });
  await monitor(browser);
  await browser.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${keys => {
    window.protectedReads = [];
    if (!location.pathname.endsWith('/tavern.html')) return;
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (name) {
      if (keys.some(prefix => name === prefix || name?.startsWith(prefix + '.'))) window.protectedReads.push(name);
      return get.call(this, name);
    };
  }})(${JSON.stringify(protectedKeys)});` });
  if (!racesOnly) {
    for (const [width, height] of [[350, 740], [360, 640], [390, 844]]) {
      for (const locale of ['zh-CN', 'en']) {
        const mount = locale === 'en' ? '/' : '/sgstory/';
        const capture = (name, metadata) => shot(browser, name, width, height, locale, metadata);
        await viewport(browser, width, height);
        await browser.command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        if (dir) {
          await visualAudit(browser, mount, locale, capture, width);
        } else if (width === 350) {
          await story(browser, mount, locale, capture, width);
          await sandbox(browser, mount, locale, capture, width);
          await tavern(browser, mount, locale, capture, width);
        } else {
          await visualAudit(browser, mount, locale, capture, width);
        }
        console.log(`Saboteur Duel ${width}×${height} ${locale} passed`);
      }
    }
  }
  if (!dir) {
    await concurrency(browser);
    await heldDuelCommits(browser);
  }
  assert.deepEqual(browser.errors, []);
  if (dir) {
    assert.equal(paths.length, 36);
    assert.equal(new Set(paths.map(([name]) => name)).size, 36);
    const version = await browser.command('Browser.getVersion');
    await writeFile(join(dir, 'paths.txt'), [
      `HEAD ${git('rev-parse', 'HEAD')}`, `Tree ${git('rev-parse', 'HEAD^{tree}')}`,
      `Browser ${version.product} (${bin})`, `FONTCONFIG_FILE ${process.env.FONTCONFIG_FILE}`,
      ...paths.sort(([a], [b]) => a.localeCompare(b)).map(([file, sha, data]) => `${file}  sha256=${sha}  ${JSON.stringify(data)}`), '',
    ].join('\n'));
  }
  console.log(`Dwarven Vein Dig passed in ${((performance.now() - started) / 1000).toFixed(1)}s`);
} finally {
  await browser.close();
  await origin.close();
}
