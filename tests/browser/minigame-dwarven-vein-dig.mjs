// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/minigame-dwarven-vein-dig.mjs [--races-only | /external/screenshots]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { createSandboxRun, dispatchCustom } from '../../src/engine/custom-run.js';
import { dwarvenVeinDig } from '../../src/engine/dwarven-vein-dig.js';
import { sealTravelerLedgerPages, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { customCodec, CUSTOM_SAVE_KEY as CUSTOM } from '../../src/ui/custom-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { tavernCodec, TAVERN_KEY } from '../../src/ui/tavern-storage.js';
import { towerEnvelopeFor, towerPageKey, WORLDS_SAVE_KEY as STORY } from '../../src/ui/tower-storage.js';
import { bellyDoor, instant, instantPool, middle, mineDeal, pathToTool, printing } from '../fixtures/dwarven-vein-dig.js';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { at, poolFor, until } from '../fixtures/sandbox-policy.js';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { closeModal, control, monitor, navigate, press, raw, ready, reload, saved, text, viewport, waitModal, writes } from './worlds.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const bin = process.env.CHROMIUM_BIN ?? 'chromium';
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
const { map, col } = bellyDoor(false);
const regular = until(createSandboxRun({ seed: 0, pool: poolFor(undefined, { event: [printing] }) }), s => at(s, 'map', 3));
const seedFor = outcome => Array.from({ length: 64 }, (_, seed) => seed).find(seed => mineDeal(seed).veins[1] === outcome);
const seed = seedFor('gold-vein');
const { state: sealed, pages } = sealTravelerLedgerPages(map);
const storyPages = Object.fromEntries(pages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
const storyBytes = { ...storyPages, [STORY]: towerEnvelopeFor(serializeTraveler(sealed, { readPage: (id, i) => storyPages[towerPageKey(id, i)] })) };
const protectedKeys = [STORY, CUSTOM, 'sgstory.run.v1', 'sgstory.kiln.v1'];
const click = (p, id) => press(p, control(id));
const tap = async (p, id) => {
  await p.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: 'nearest' }), control(id));
  await p.tap(control(id));
};
const ui = (p, selector) => p.until(sel => !window.reloading &&
  !!document.querySelector(sel)?.checkVisibility({ visibilityProperty: true }), selector);
const clickCell = (p, cell) => click(p, `dig-cell-${cell}`);
const wire = async (p, key = CUSTOM) => JSON.parse(JSON.parse(await raw(p, key)).snapshot);
const customState = async p => customCodec.decode(await raw(p, CUSTOM)).run.state;

async function open(p, mount, path, locale, values, phase) {
  await navigate(p, mount + 'worlds.html#camp');
  await ui(p, '[data-portal-camp]');
  await p.evaluate((entries, key, locale) => {
    for (const [name, value] of entries) {
      if (value === null) localStorage.removeItem(name);
      else localStorage.setItem(name, value);
    }
    localStorage.setItem(key, locale);
  }, Object.entries(values), LOCALE_KEY, locale);
  await p.evaluate(path => { history.replaceState(null, '', path); }, mount + path);
  await reload(p, phase);
}

async function shot(p, name, width, height, locale) {
  if (!dir) return;
  const path = join(dir, `${name}-${width}x${height}-${locale}.png`);
  await p.shot(path);
  const bytes = await readFile(path);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [width, height]);
  paths.push([path, createHash('sha256').update(bytes).digest('hex')]);
}

async function rectangles(p, selector) {
  await p.evaluate(() => document.fonts.ready.then(() => true));
  return p.evaluate(sel => Object.fromEntries([...document.querySelectorAll(sel)].map(el => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return [el.dataset.control ?? el.dataset.cell ?? el.className, [x, y, width, height]];
  })), selector);
}

async function hitboxes(p, selector) {
  const boxes = await rectangles(p, selector);
  assert.ok(Object.keys(boxes).length);
  for (const [id, [, , w, h]] of Object.entries(boxes)) assert.ok(w >= 44 && h >= 44, `${id} ${w}×${h}`);
}

async function geometry(p, width) {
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
  })), { overflow: [], intro: [1, 1], motion: true });
  return buttons;
}

async function move(p, id, key = CUSTOM) {
  const before = await wire(p, key);
  await click(p, id);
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

async function story(p, mount, locale, capture, width) {
  await open(p, mount, 'worlds.html', locale, storyBytes, 'map');
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-row="6"] button')].map(el => el.textContent.trim()[0])), ['?', '?']);
  await press(p, `[data-row="6"] button:nth-of-type(${col + 1})`);
  await p.settled();
  await enter(p, STORY);
  const layout = await geometry(p, width);
  await capture('01-dig-open');
  const before = await raw(p, STORY);
  await tap(p, 'dig-slot-1');
  await tap(p, 'dig-rotate');
  await tap(p, 'dig-rotate'); // W/S bend connects to the entrance.
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-target]')].map(el => el.dataset.cell)), ['6']);
  await capture('02-bend-rotate-highlights');
  await clickCell(p, 7);
  assert.equal(await raw(p, STORY), before);
  assert.deepEqual(await geometry(p, width), layout);
  await click(p, 'dig-slot-1');
  await click(p, 'hamlet-recall');
  await waitModal(p);
  await closeModal(p);
  assert.equal(await raw(p, STORY), before);
  await play(p, [['mg-survey', 2, 4]], STORY);
  assert.deepEqual(await geometry(p, width), layout);
  await capture('03-after-survey');
  await click(p, 'hamlet-recall');
  await move(p, 'hamlet-confirm-return', STORY);
  assert.equal((await saved(p)).lastReturn.minigameReceipt.outcome, 'forfeit');

  await open(p, mount, 'worlds.html', locale, storyBytes, 'map');
  await press(p, `[data-row="6"] button:nth-of-type(${col + 1})`);
  await p.settled();
  await enter(p, STORY);
  const revision = (await wire(p, STORY)).revision;
  assert.equal(await p.evaluate(async () => {
    const { openWorldsTravelerSlot } = await import('./src/ui/traveler-storage.js');
    const { quoteReturn } = await import('./src/engine/tower-run.js');
    const { travelerTowerView } = await import('./src/engine/traveler-run.js');
    const slot = await openWorldsTravelerSlot(localStorage);
    const state = slot.run.state;
    const { legId, reason } = quoteReturn(travelerTowerView(state));
    return slot.commit(slot.dispatch({ type: 'RETURN', confirmed: true, legId, reason,
      campaignId: state.campaignId, revision: state.revision }));
  }), 'saved');
  const after = await saved(p);
  assert.equal(after.revision, revision + 1);
  assert.equal(after.activeLeg, null);
  assert.equal(after.lastReturn.minigameReceipt.outcome, 'forfeit');
}

async function sandbox(p, mount, locale, capture, width) {
  const priorStory = await raw(p, STORY);
  await open(p, mount, 'custom.html#sandbox', locale, { [CUSTOM]: customCodec.encode(regular) }, 'setup');
  assert.deepEqual(await p.evaluate(id => {
    const box = document.querySelector(`input[data-printing="${id}"]`);
    const { width, height } = box.getBoundingClientRect();
    box.closest('label').click();
    return [width, height, box.checked];
  }, printing), [17, 17, true]);
  await press(p, `[data-encounter-details="${printing}"]`);
  await waitModal(p);
  await closeModal(p);
  await p.evaluate(seed => {
    const input = document.querySelector('#custom-seed');
    input.value = seed;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, seed);
  await click(p, 'dig-play-now');
  await waitModal(p);
  await closeModal(p);
  assert.deepEqual(await writes(p), []);
  const holdOpening = width === 350 && locale === 'zh-CN';
  const priorCustom = await raw(p, CUSTOM);
  if (holdOpening) await holdAdmission(p);
  await click(p, 'dig-play-now');
  await click(p, 'confirm-custom');
  if (holdOpening) {
    await ui(p, '#game[data-save-pending]');
    assert.equal((await publicDOM(p)).table, undefined);
    assert.equal(await raw(p, CUSTOM), priorCustom);
    await p.evaluate(() => { window.releaseAdmission = true; });
  }
  await ready(p, 'minigame');
  const opening = await wire(p);
  assert.deepEqual([opening.revision, opening.commands, opening.pool, opening.seed], [0, [], instantPool, seed]);
  assert.deepEqual((await customState(p)).route, []);
  const layout = await geometry(p, width);

  const partial = middle.slice(0, 2);
  const branch = [...partial, ['mg-place', 1, 8, 3]];
  const game = branch.reduce(dwarvenVeinDig.step, mineDeal(seed));
  const blast = pathToTool(game, 'blast');
  await play(p, [...branch, ...blast.path, ['mg-blast', blast.slot, 7]]);
  assert.deepEqual(await p.evaluate(() => [6, 8].map(cell => document.querySelector(`[data-cell="${cell}"]`).dataset.connected)),
    ['true', 'false']);
  await click(p, 'dig-slot-0');
  assert.equal(await p.evaluate(() => document.querySelector('[data-cell="7"]').hasAttribute('data-target')), true);
  assert.deepEqual(await geometry(p, width), layout);
  await capture('04-blast-reconnect');
  await move(p, 'dig-cell-7');
  assert.equal(await p.evaluate(() => document.querySelector('[data-cell="8"]').dataset.connected), 'true');
  await move(p, 'dig-cashout');
  assert.equal((await customState(p)).minigameReceipt.gold, 4);

  await open(p, mount, 'custom.html', locale, { [CUSTOM]: customCodec.encode(instant(seed)) }, 'minigame');
  const first = ['mg-survey', 2, 4];
  const survey = pathToTool(dwarvenVeinDig.step(mineDeal(seed), first), 'survey');
  await play(p, [first, ...survey.path, ['mg-survey', survey.slot, 14]]);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-vein]')].map(el => el.dataset.cell)), ['4', '14']);
  assert.deepEqual(await geometry(p, width), layout);
  await capture('05-double-survey-goals');
  const surveyed = await raw(p, CUSTOM);
  await clickCell(p, 14);
  await waitModal(p);
  await closeModal(p);
  assert.equal(await raw(p, CUSTOM), surveyed);

  for (const outcome of ['gold-vein', 'minor-ore', 'cave-in']) {
    await open(p, mount, 'custom.html', locale, { [CUSTOM]: customCodec.encode(instant(seedFor(outcome))) }, 'minigame');
    await play(p, outcome === 'gold-vein' ? [...partial, ...Array(8).fill(['mg-discard', 1]), ['mg-discard', 2], middle[2]] : middle);
    const end = await customState(p);
    assert.equal(end.minigameReceipt.outcome, outcome);
    await ui(p, `[data-testid="dig-receipt"] [data-outcome="${outcome}"]`);
    await hitboxes(p, '[data-testid="dig-receipt"] button');
    if (outcome === 'gold-vein') {
      await capture('06-vein-receipt');
      await reload(p, 'minigame');
      assert.deepEqual(await customState(p), end);
    }
  }
  const receipt = await wire(p);
  await p.evaluate(prior => {
    const random = crypto.getRandomValues.bind(crypto);
    let firstSeed = true;
    crypto.getRandomValues = words => {
      if (words.length !== 1) return random(words);
      words[0] = firstSeed ? prior : prior + 1;
      firstSeed = false;
      return words;
    };
  }, receipt.seed);
  await click(p, 'dig-again');
  await click(p, 'confirm-custom');
  await ui(p, '[data-testid="dig-table"]');
  const again = await wire(p);
  assert.deepEqual([again.revision, again.commands], [0, []]);
  assert.notEqual(again.runId, receipt.runId);
  assert.equal(again.seed, receipt.seed + 1);
  assert.equal(await raw(p, STORY), priorStory);
  assert.ok((await writes(p)).every(([, , key]) => key !== STORY && !key?.startsWith(STORY + '.')));

  await open(p, mount, 'custom.html', locale, { [CUSTOM]: customCodec.encode(regular) }, 'map');
  assert.equal(await p.evaluate(() => document.querySelectorAll('.climb-route [data-row]').length), 11);
  await move(p, 'node-3-0');
  await enter(p, CUSTOM);
  await click(p, 'settings');
  await click(p, 'suspend-custom');
  await ui(p, '[data-portal-camp]');
  await navigate(p, mount + 'custom.html');
  await ready(p, 'minigame');
  await click(p, 'dig-leave');
  await move(p, 'dig-confirm-leave');
  await reload(p, 'map');
  assert.equal((await customState(p)).minigameReceipt.outcome, 'forfeit');
}

async function tavern(p, mount, locale, width) {
  await open(p, mount, 'worlds.html#camp', locale, { [TAVERN_KEY]: null }, 'base');
  assert.equal(await text(p, '.camp-tavern-badge'), locale === 'zh-CN' ? '3 桌开放' : '3 tables');
  assert.deepEqual(await p.evaluate(() => [document.querySelector('.camp-stage'), document.documentElement]
    .map(el => el.scrollHeight - el.clientHeight)), [0, 0]);
  const camp = '.camp-entrances > *, .camp-utility > *, .hamlet-buildings > *';
  const before = await rectangles(p, camp);
  await p.evaluate(() => { document.querySelector('.camp-tavern-badge').textContent = document.querySelector('.camp-tavern-badge').textContent.replace('3', '2'); });
  assert.deepEqual(await rectangles(p, camp), before);
  await tap(p, 'camp-tavern');
  await ui(p, '.tavern-lobby');
  assert.equal(await p.evaluate(() => document.querySelectorAll('[data-control^="play-"]').length), 3);
  await click(p, 'rules-3');
  await ui(p, '#tavern-sheet[open]');
  await click(p, 'tavern-close');
  assert.equal(await raw(p, TAVERN_KEY), null);
  await click(p, 'practice-rogue');
  await tap(p, 'play-3');
  await ui(p, '[data-testid="dig-table"]');
  await geometry(p, width);
  assert.match(await text(p, '.dig-scene .forge-intro'), /Practice|练习/);
  const opened = await wire(p, TAVERN_KEY);
  assert.equal(opened.active.practiceJobId, 'rogue');
  await play(p, [['mg-survey', 2, 4]], TAVERN_KEY);
  await click(p, 'settings');
  await click(p, 'tavern-back');
  await ui(p, '.tavern-lobby');
  await click(p, 'tavern-resume');
  await ui(p, '[data-testid="dig-table"] [data-vein]');
  await move(p, 'dig-cashout', TAVERN_KEY);
  await ui(p, '[data-testid="dig-receipt"]');
  const result = tavernCodec.decode(await raw(p, TAVERN_KEY)).run.state;
  assert.equal(tavernRules.replay(result.last).receipt.outcome, 'cashout');
  await click(p, 'dig-again');
  await ui(p, '[data-testid="dig-table"]');
  const next = await wire(p, TAVERN_KEY);
  assert.notEqual(next.active.seed, opened.active.seed);
  assert.notEqual(next.active.tableId, opened.active.tableId);
  await click(p, 'dig-leave');
  await move(p, 'dig-confirm-leave', TAVERN_KEY);
  await click(p, 'dig-picker');
  await ui(p, '.tavern-lobby');
  const [reads, changes] = await p.evaluate(keys => {
    const protectedKey = key => keys.some(prefix => key === prefix || key?.startsWith(prefix + '.'));
    return [window.protectedReads, window.writes.filter(([, method, key]) => protectedKey(key) || method === 'clear')];
  }, protectedKeys);
  assert.deepEqual([reads, changes], [[], []]);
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

const started = performance.now();
try {
  watch(browser);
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
        const capture = name => shot(browser, name, width, height, locale);
        await viewport(browser, width, height);
        await browser.command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        await story(browser, mount, locale, capture, width);
        await sandbox(browser, mount, locale, capture, width);
        await tavern(browser, mount, locale, width);
        console.log(`Dwarven Vein Dig ${width}×${height} ${locale} passed`);
      }
    }
  }
  await concurrency(browser);
  assert.deepEqual(browser.errors, []);
  if (dir) {
    assert.equal(paths.length, 36);
    assert.equal(new Set(paths.map(([name]) => name)).size, 36);
    const version = await browser.command('Browser.getVersion');
    await writeFile(join(dir, 'paths.txt'), [
      `HEAD ${git('rev-parse', 'HEAD')}`, `Tree ${git('rev-parse', 'HEAD^{tree}')}`,
      `Browser ${version.product} (${bin})`, `FONTCONFIG_FILE ${process.env.FONTCONFIG_FILE}`,
      ...paths.sort(([a], [b]) => a.localeCompare(b)).map(([file, sha]) => `${file}  sha256=${sha}`), '',
    ].join('\n'));
  }
  console.log(`Dwarven Vein Dig passed in ${((performance.now() - started) / 1000).toFixed(1)}s`);
} finally {
  await browser.close();
  await origin.close();
}
