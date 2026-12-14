// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/minigame-kiln-cup-duel.mjs [/external/screenshots]
import assert from 'node:assert/strict';
import { assertCreated, savedCustom, chooseClassic, customBytes, pantheonPrinting } from './e5-codecs.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createSandboxRun, dispatchCustom } from '../../src/engine/custom-run.js';
import { KILN_CUP_DUEL, kilnCupDuel } from '../../src/engine/kiln-cup-duel.js';
import { deserializeTraveler, sealTravelerLedgerPages, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { customCodec, CUSTOM_SAVE_KEY as CUSTOM } from '../../src/ui/custom-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { towerEnvelopeFor, towerPageKey, WORLDS_SAVE_KEY as STORY } from '../../src/ui/tower-storage.js';
import { customContext, cupDeal, cupPath, instant, instantPool, mouthDoor, printing } from '../fixtures/kiln-cup-duel.js';
import { at, poolFor, until } from '../fixtures/sandbox-policy.js';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { closeModal, control, embarkUI, monitor, navigate, press, raw, ready, reload, text, viewport, waitModal, writes } from './worlds.mjs';

const started = performance.now();
const bin = process.env.CHROMIUM_BIN ?? 'chromium';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const cwd = git('rev-parse', '--show-toplevel');
const paths = [];
let dir;
if (process.argv[2]) {
  assert.equal(git('status', '--short'), '', 'capture only from the final clean commit');
  await mkdir(resolve(process.argv[2]), { recursive: true });
  dir = await realpath(resolve(process.argv[2]));
  const rel = relative(cwd, dir);
  assert.ok(isAbsolute(rel) || rel.startsWith('../'), 'capture directory must be outside the repository');
}
const origin = await portalOrigin();
const browser = await openChromium(bin, { url: origin.url });
const { map, col, context } = mouthDoor();
const regular = until(createSandboxRun({ seed: 0, pool: poolFor(undefined, { event: [printing] }) }), s => at(s, 'map', 3));
const seed = 2;
const hidden = cupDeal(customContext(seed));
const opening = kilnCupDuel.publicView(hidden);
const otherSeed = Array.from({ length: 500 }, (_, n) => n).find(n => {
  const game = cupDeal(customContext(n));
  return game.queue[0] !== hidden.queue[0] && JSON.stringify(kilnCupDuel.publicView(game)) === JSON.stringify(opening);
});
assert.notEqual(otherSeed, undefined);
const win = cupPath(context, game => game.phase === 'claim');
const passout = cupPath(context, game => game.outcome === 'passout');
const hangover = cupPath(customContext(seed), game => game.outcome === 'passout');
const shield = cupPath(customContext(seed), game => game.phase === 'play' && game.seats.player.lid && game.seats.player.tipsy >= 3);
const storyFile = state => {
  const { state: sealed, pages } = sealTravelerLedgerPages(state);
  const parts = Object.fromEntries(pages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
  return { ...parts, [STORY]: towerEnvelopeFor(serializeTraveler(sealed, { readPage: (id, i) => parts[towerPageKey(id, i)] })) };
};
const snapshot = async (p, key = CUSTOM) => JSON.parse(JSON.parse(key === CUSTOM ? await customBytes(p) : await raw(p, key)).snapshot);
const customState = savedCustom;
async function storyState(p) {
  const { bytes, pages } = await p.evaluate(key => ({ bytes: localStorage.getItem(key), pages: Object.fromEntries(
    Object.keys(localStorage).filter(k => k.startsWith(key + '.')).map(k => [k, localStorage.getItem(k)])) }), STORY);
  return deserializeTraveler(JSON.parse(bytes).snapshot, { readPage: (id, i) => pages[towerPageKey(id, i)] });
}
const view = p => p.evaluate(() => ({ table: document.querySelector('.minigame-scene')?.outerHTML,
  announcement: document.querySelector('[data-testid="story-live"]').textContent }));
const storageWrites = async (p, key) => (await writes(p)).filter(([kind, method, id]) =>
  kind === 'storage' && method === 'setItem' && (id === key || id?.startsWith(key + '.')));
const click = (p, id) => press(p, control(id));
const ui = (p, selector) => p.until(selector => Boolean(document.querySelector(selector)), selector);

async function open(p, path, locale, values, phase) {
  await navigate(p, '/worlds.html#camp');
  await p.until(() => location.pathname === '/worlds.html' && location.hash === '#camp' && !!document.querySelector('.bands[data-phase]'));
  await p.evaluate((entries, localeKey, lang) => {
    localStorage.removeItem('sgstory.custom.v2');
    for (const [key, value] of entries) {
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
    }
    localStorage.setItem(localeKey, lang);
  }, Object.entries(values), LOCALE_KEY, locale);
  if (path.startsWith('/worlds.html')) {
    await p.evaluate(path => history.replaceState(null, '', path), path);
    await reload(p, phase);
  } else {
    await navigate(p, path);
    await ready(p, phase);
  }
  assert.deepEqual((await writes(p)).filter(([, method]) => method !== 'open'), []);
}
const cupControls = '.minigame-scene button';
async function geometry(p, selector = cupControls) {
  const measured = await p.evaluate(sel => ({
    controls: [...document.querySelectorAll(sel)].filter(el => el.getClientRects().length).map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { id: el.dataset.control, rect: [x, y, width, height], overflow: Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight) };
    }),
    overflow: [document.documentElement, document.body, document.querySelector('#game'), document.querySelector('.cup-table')]
      .filter(Boolean).map(el => Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight)),
  }), selector);
  assert.ok(measured.controls.length);
  for (const { id, rect: [x, y, w, h], overflow } of measured.controls) {
    assert.ok(w >= 44 && h >= 44 && x >= 0 && y >= 0 && overflow <= 0, JSON.stringify({ id, x, y, w, h, overflow }));
  }
  assert.ok(measured.overflow.every(value => value <= 0), JSON.stringify(measured.overflow));
  return Object.fromEntries(measured.controls.map(entry => [entry.id, entry.rect]));
}
function stationary(before, after) {
  for (const id of Object.keys(before)) if (after[id]) assert.deepEqual(after[id], before[id], `${id} shifted`);
}
async function shot(p, name, width, height, locale) {
  if (!dir) return;
  const file = join(dir, `${name}-${width}x${height}-${locale}.png`);
  await p.shot(file);
  const bytes = await readFile(file);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [width, height]);
  paths.push([file, createHash('sha256').update(bytes).digest('hex')]);
}
async function move(p, id, key = CUSTOM) {
  const before = (await snapshot(p, key)).revision;
  await click(p, id);
  await p.settled();
  assert.equal((await snapshot(p, key)).revision, before + 1, id);
}
async function enterTable(p, key) {
  const before = await writes(p);
  await geometry(p, control('cup-enter'));
  await click(p, 'cup-enter');
  await waitModal(p);
  await ui(p, '[data-sheet="cup-entry"] .reward-detail');
  assert.match(await text(p, '.worlds-sheet .drawer-content'), /at least half|至少占一半/);
  await geometry(p, '.worlds-sheet[open] button');
  await closeModal(p);
  assert.deepEqual(await writes(p), before);
  await p.until(() => document.activeElement.dataset.control === 'cup-enter');
  await click(p, 'cup-enter');
  await move(p, 'cup-start', key);
  await ui(p, '[data-testid="cup-table"]');
}

async function storyDoor(p, locale) {
  await open(p, '/worlds.html', locale, storyFile(map), 'map');
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-row="6"] button')]
    .map(el => el.textContent.trim()[0])), ['?', '?']);
  await press(p, `[data-row="6"] button:nth-of-type(${col + 1})`);
  await p.settled();
  await enterTable(p, STORY);
}

async function play(p, path, key = CUSTOM, layout) {
  for (const [verb, choice] of path) {
    const id = verb === 'mg-trick' ? await p.evaluate(trick =>
      document.querySelector(`[data-trick="${trick}"]`).dataset.control, choice) : choice === 'self' ? 'cup-drink' : 'cup-serve';
    await move(p, id, key);
    if (layout && (await view(p)).table?.includes('data-testid="cup-table"')) stationary(layout, await geometry(p));
  }
}

async function directReturn(p) {
  const before = await storyState(p);
  const result = await p.evaluate(async () => {
    const { openWorldsTravelerSlot } = await import('/src/ui/traveler-storage.js');
    const { quoteReturn } = await import('/src/engine/tower-run.js');
    const { travelerTowerView } = await import('/src/engine/traveler-run.js');
    const slot = await openWorldsTravelerSlot(localStorage);
    const state = slot.run.state;
    const { legId, reason } = quoteReturn(travelerTowerView(state));
    return slot.commit(slot.dispatch({ type: 'RETURN', confirmed: true, legId, reason,
      campaignId: state.campaignId, revision: state.revision }));
  });
  assert.equal(result, 'saved');
  const after = await storyState(p);
  assert.equal(after.revision, before.revision + 1);
  assert.equal(after.activeLeg, null);
  assert.equal(after.lastReturn.minigameReceipt.outcome, 'forfeit');
  assert.deepEqual(after.base.curses, []);
}

async function verifyCell(p, width, height, locale) {
  await viewport(p, width, height);
  await p.command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await storyDoor(p, locale);
  const table = await geometry(p);
  const intro = await p.evaluate(() => [...document.querySelectorAll('.forge-intro p')].map(paragraph => {
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    return range.getClientRects().length;
  }));
  assert.ok(intro.length >= 2 && intro.every(n => n === 1), JSON.stringify(intro));
  assert.equal(await p.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.cup-gauge meter')].map(meter => meter.value)), [0, 0]);
  assert.equal(await p.evaluate(() => document.querySelector('.cup-tricks').children.length), 2);
  await shot(p, '01-cup-open', width, height, locale);
  const beforePrize = await writes(p);
  await click(p, 'cup-prize');
  await ui(p, '[data-sheet="cup-prize"] .reward-detail');
  await closeModal(p);
  assert.deepEqual(await writes(p), beforePrize);
  await click(p, 'hamlet-recall');
  await waitModal(p);
  await closeModal(p);
  assert.deepEqual(await writes(p), beforePrize);
  stationary(table, await geometry(p));
  await play(p, win, STORY, table);
  const claimLayout = await geometry(p);
  assert.deepEqual(claimLayout['cup-claim'], table['cup-drink']);
  assert.deepEqual(claimLayout['cup-gold'], table['cup-serve']);
  await click(p, 'cup-claim');
  await ui(p, '[data-sheet="cup-claim"] .reward-detail');
  const title = (await text(p, '.reward-print .card-title')).trim();
  assert.ok(title && !/^[a-z]+-[a-z-]+$/.test(title));
  await geometry(p, '.worlds-sheet[open] button');
  await shot(p, '05-win-claim-card', width, height, locale);
  const claimRaw = await raw(p, STORY);
  await closeModal(p);
  assert.equal(await raw(p, STORY), claimRaw);
  await p.until(() => document.activeElement.dataset.control === 'cup-claim');
  await click(p, 'cup-claim');
  await move(p, 'cup-award', STORY);
  assert.ok((await text(p, '.climb-story')).includes(title));
  assert.equal((await storyState(p)).activeLeg.scene.kind, 'map');

  await storyDoor(p, locale);
  await click(p, 'hamlet-recall');
  await move(p, 'hamlet-confirm-return', STORY);
  assert.equal((await storyState(p)).lastReturn.minigameReceipt.outcome, 'forfeit');
  await storyDoor(p, locale);
  await directReturn(p);

  await storyDoor(p, locale);
  const hp = (await storyState(p)).activeLeg.hp;
  await play(p, passout, STORY);
  const passedOut = await storyState(p);
  assert.equal(passedOut.activeLeg.hp, hp);
  assert.equal(passedOut.base.curses[0].combatsRemaining, 2);
  assert.match(await text(p, '.climb-story'), locale === 'zh-CN' ? /醉酒/ : /Hungover/);
  await click(p, 'continue-outcome');
  await click(p, 'hamlet-recall');
  await move(p, 'hamlet-confirm-return', STORY);
  await embarkUI(p, 'tower:21');
  await click(p, 'continue-outcome');
  await ready(p, 'map');
  const resumed = await storyState(p);
  assert.deepEqual(resumed.base.curses, passedOut.base.curses);
  assert.ok(resumed.activeLeg.deck.some(card => card.id === passedOut.base.curses[0].id));
  assert.equal(await p.evaluate(() => document.querySelector('[data-node-status="reachable"]').closest('li').dataset.row), '7');
  const story = await raw(p, STORY);

  await open(p, '/custom.html#sandbox', locale, { [CUSTOM]: customCodec.encode(regular) }, 'setup');
  if (!await p.evaluate(() => !!document.querySelector('#custom-seed'))) {
    await press(p, '.sandbox-expert > summary');
    await ui(p, '#custom-seed');
  }
  await ui(p, `[data-play-printing="${pantheonPrinting}"]`);
  await chooseClassic(p);
  await p.evaluate(id => document.querySelector(`[data-play-printing="${id}"]`).closest('.sandbox-minigames').scrollIntoView(), printing);
  await geometry(p, '.sandbox-minigames button, .sandbox-minigames label');
  assert.deepEqual(await p.evaluate(id => {
    const box = document.querySelector(`.sandbox-minigames input[data-printing="${id}"]`);
    const { width, height } = box.getBoundingClientRect();
    box.closest('label').click();
    return [width, height, document.querySelector(`.sandbox-minigames input[data-printing="${id}"]`).checked];
  }, printing), [44, 44, true]);
  await p.evaluate(value => {
    const input = document.querySelector('#custom-seed');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, seed);
  const pickerRules = `[data-encounter-details="${printing}"]`;
  await press(p, pickerRules);
  await waitModal(p);
  await closeModal(p);
  await click(p, 'cup-play-now');
  await waitModal(p);
  await closeModal(p);
  assert.deepEqual(await writes(p), []);
  await holdAdmission(p);
  await click(p, 'cup-play-now');
  await click(p, 'confirm-custom');
  await ui(p, '#game[data-save-pending]');
  assert.ok(!(await view(p)).table);
  assert.equal((await snapshot(p)).revision, regular.revision);
  await p.evaluate(() => { window.releaseAdmission = true; });
  await ready(p, 'minigame');
  assertCreated(await snapshot(p), false, KILN_CUP_DUEL);
  assert.deepEqual((await snapshot(p)).commands, []);
  assert.deepEqual((await customState(p)).route, []);
  assert.deepEqual((await snapshot(p)).pool, instantPool);
  const stable = await geometry(p);
  await play(p, [['mg-trick', 'nose']], CUSTOM, stable);
  assert.equal(await p.evaluate(() => document.querySelector('.cup-face').dataset.known), 'true');
  await shot(p, '03-nose-peeked', width, height, locale);
  await play(p, [['mg-drink', 'keeper']], CUSTOM, stable);
  await click(p, 'cup-toggle-recap');
  await ui(p, '.cup-recap:not([hidden]) li');
  stationary(stable, await geometry(p));
  await shot(p, '04-keeper-recap', width, height, locale);

  await open(p, '/custom.html', locale, { [CUSTOM]: customCodec.encode(instant(seed)) }, 'minigame');
  await play(p, shield, CUSTOM, stable);
  assert.match(await text(p, '.cup-gauge'), locale === 'zh-CN' ? /锡盖防护中/ : /Tin Lid active/);
  await shot(p, '02-gauge-tricks', width, height, locale);
  await open(p, '/custom.html', locale, { [CUSTOM]: customCodec.encode(instant(seed)) }, 'minigame');
  await play(p, hangover, CUSTOM, stable);
  await ui(p, '[data-testid="cup-receipt"]');
  const finished = await customState(p);
  assert.equal(finished.minigameReceipt.outcome, 'passout');
  assert.equal(finished.deck.at(-1).cardId, 'hungover');
  assert.equal(finished.deck.at(-1).combatsRemaining, 2);
  await geometry(p);
  await shot(p, '06-passout-hungover-receipt', width, height, locale);
  await reload(p, 'minigame');
  await ui(p, '[data-testid="cup-receipt"]');
  assert.deepEqual(await customState(p), finished);
  const prior = await snapshot(p);
  const newSeed = prior.seed + 1;
  await p.evaluate(seed => {
    const getRandomValues = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = array => array instanceof Uint32Array && array.length === 1
      ? Object.assign(array, [seed]) : getRandomValues(array);
  }, newSeed);
  await click(p, 'cup-again');
  await waitModal(p);
  assert.equal(await p.evaluate(() => document.querySelector('dialog[open]').dataset.sheet), 'replace-custom');
  await click(p, 'confirm-custom');
  await p.settled();
  const again = await snapshot(p);
  assertCreated(again, false, KILN_CUP_DUEL);
  assert.deepEqual([again.revision, again.commands, again.seed], [0, [], newSeed]);
  assert.notEqual(again.runId, prior.runId);
  await click(p, 'mg-forfeit');
  await move(p, 'cup-confirm-leave');
  await click(p, 'cup-picker');
  await ready(p, 'setup');
  assert.deepEqual(await storageWrites(p, STORY), []);
  assert.equal(await raw(p, STORY), story);

  await open(p, '/custom.html', locale, { [CUSTOM]: customCodec.encode(regular) }, 'map');
  assert.equal(await p.evaluate(() => document.querySelectorAll('.climb-route [data-row]').length), 11);
  await move(p, 'node-3-0');
  await enterTable(p, CUSTOM);
  await click(p, 'settings');
  await click(p, 'suspend-custom');
  await p.until(() => location.pathname === '/worlds.html');
  await navigate(p, '/custom.html');
  await ready(p, 'minigame');
  await click(p, 'mg-forfeit');
  await move(p, 'cup-confirm-leave');
  await reload(p, 'map');
  assert.equal((await customState(p)).minigameReceipt.outcome, 'forfeit');
}

async function concurrency(p) {
  await open(p, '/custom.html', 'en', { [CUSTOM]: customCodec.encode(instant(otherSeed)) }, 'minigame');
  const swapped = await view(p);
  const ax = async page => (await page.command('Accessibility.getFullAXTree')).nodes.map(({ role, name }) => [role?.value, name?.value]);
  const swappedAX = await ax(p);
  await open(p, '/custom.html', 'en', { [CUSTOM]: customCodec.encode(instant(seed)) }, 'minigame');
  assert.deepEqual(await view(p), swapped, 'different hidden order has identical DOM');
  assert.deepEqual(await ax(p), swappedAX, 'different hidden order has identical accessible tree');
  const layout = await geometry(p);
  await p.evaluate(key => {
    const set = Storage.prototype.setItem;
    window.restoreWrite = () => { Storage.prototype.setItem = set; };
    Storage.prototype.setItem = function (id, value) {
      if (id === key) throw new DOMException('test write rejection', 'QuotaExceededError');
      return set.call(this, id, value);
    };
  }, CUSTOM);
  await click(p, 'cup-serve');
  await p.settled();
  assert.equal((await snapshot(p)).revision, 0);
  assert.deepEqual(await view(p), swapped);
  stationary(layout, await geometry(p));
  await p.evaluate(() => window.restoreWrite());

  const beforeNoseAX = await ax(p);
  await holdAdmission(p);
  await click(p, 'cup-trick-0');
  await ui(p, '#game[data-save-pending]');
  assert.deepEqual(await view(p), swapped);
  assert.deepEqual(await ax(p), beforeNoseAX);
  stationary(layout, await geometry(p));
  await p.evaluate(() => { window.releaseAdmission = true; });
  await p.settled();
  assert.equal((await snapshot(p)).revision, 1);
  assert.match(await text(p, '.cup-face'), /Kiln-Red/);
  await open(p, '/custom.html', 'en', { [CUSTOM]: customCodec.encode(instant(seed)) }, 'minigame');

  const second = await browser.newPage(), passive = await browser.newPage();
  try {
    watch(passive);
    await monitor(passive);
    await navigate(passive, '/custom.html');
    await ready(passive, 'minigame');
    watch(second);
    await monitor(second);
    await navigate(second, '/custom.html');
    await ready(second, 'minigame');
    await holdAdmission(p);
    await observeTurns(p, true, CUSTOM);
    await observeTurns(second, false, CUSTOM);
    const before = await view(p);
    await p.evaluate(sel => { const button = document.querySelector(sel); button.click(); button.click(); }, control('cup-serve'));
    await p.until(() => window.race.queued === 1 && document.querySelector('#game[data-save-pending]'));
    await click(second, 'cup-serve');
    await second.until(() => window.race.queued === 1 && document.querySelector('#game[data-save-pending]'));
    assert.deepEqual(await view(p), before);
    assert.deepEqual(await view(second), before);
    stationary(layout, await geometry(p));
    assert.equal((await snapshot(p)).revision, 0);
    await p.evaluate(() => { window.releaseAdmission = true; });
    await p.until(() => window.race.writes.length === 1);
    assert.equal((await snapshot(p)).revision, 1);
    // Force the passive reader through the storage-event path while the
    // physical root is visible but the coordinator has yet to complete.
    await passive.evaluate(key => dispatchEvent(new StorageEvent('storage', { key })), CUSTOM);
    assert.deepEqual(await view(p), before);
    assert.deepEqual(await view(second), before);
    assert.deepEqual(await view(passive), before);
    await passive.evaluate(() => { window.preReload = true; });
    await passive.command('Page.reload');
    await passive.until(() => !window.preReload && !!document.querySelector('.bands'));
    assert.ok(!(await view(passive)).table, 'a cold tab waits for the outstanding save turn');
    await p.evaluate(() => { window.releasePublication = true; });
    await Promise.all([p.settled(), second.settled()]);
    await ui(second, '.save-conflict[open]');
    assert.deepEqual(await view(second), before);
    assert.deepEqual((await snapshot(p)).commands, [['mg-drink', 'keeper']]);
    assert.match(await text(p, '.cup-feedback'), /Serve Kiln-Red/);
    assert.deepEqual(await second.evaluate(() => race.writes), []);
    await passive.until(() => document.querySelector('.cup-feedback')?.textContent.includes('Serve Kiln-Red'));
    assert.deepEqual(second.errors, []);
    assert.deepEqual(passive.errors, []);
  } finally { await Promise.all([second.closePage(), passive.closePage()]); }

  await navigate(p, '/worlds.html#camp');
  await p.until(() => location.pathname === '/worlds.html' && location.hash === '#camp');
  const { entries, currentIndex } = await p.command('Page.getNavigationHistory');
  await p.command('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id });
  await ready(p, 'minigame');
  assert.deepEqual((await snapshot(p)).commands, [['mg-drink', 'keeper']]);
  assert.match(await text(p, '.cup-feedback'), /Serve Kiln-Red/);
  const away = dispatchCustom(await customState(p), ['mg-drink', 'self']);
  await p.evaluate((key, bytes) => {
    localStorage.setItem(key, bytes);
    dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  }, CUSTOM, customCodec.encode(away));
  await p.until(() => document.querySelector('.cup-feedback')?.textContent.includes('Drink'));

  await open(p, '/custom.html', 'en', { [CUSTOM]: customCodec.encode(regular) }, 'map');
  await move(p, 'node-3-0');
  const nodeRev = (await snapshot(p)).revision;
  await click(p, 'pass');
  await click(p, 'confirm-custom');
  await ready(p, 'map');
  assert.equal((await snapshot(p)).revision, nodeRev + 1);
  await open(p, '/custom.html', 'en', { [CUSTOM]: customCodec.encode(regular) }, 'map');
  await move(p, 'node-3-0');
  await enterTable(p, CUSTOM);
  await click(p, 'settings');
  await click(p, 'abandon');
  await click(p, 'confirm-custom');
  await p.until(() => location.pathname === '/worlds.html');
  assert.equal((await customState(p)).scene.result, 'abandoned');
}

try {
  watch(browser);
  await monitor(browser);
  for (const [width, height] of [[350, 740], [360, 640], [390, 844]]) {
    for (const locale of ['zh-CN', 'en']) {
      await verifyCell(browser, width, height, locale);
      console.log(`Kiln Cup Duel ${width}×${height} ${locale} passed`);
    }
  }
  await concurrency(browser);
  assert.deepEqual(browser.errors, []);
  if (dir) {
    assert.equal(paths.length, 36);
    const version = await browser.command('Browser.getVersion');
    await writeFile(join(dir, 'paths.txt'), [
      `HEAD ${git('rev-parse', 'HEAD')}`, `Tree ${git('rev-parse', 'HEAD^{tree}')}`,
      `Browser ${version.product} (${bin})`, `FONTCONFIG_FILE ${process.env.FONTCONFIG_FILE}`,
      ...paths.sort(([a], [b]) => a.localeCompare(b)).map(([file, sha]) => `${file}  sha256=${sha}`), '',
    ].join('\n'));
  }
  console.log(`Kiln Cup Duel: six Story/Sandbox cells, exact geometry and CAS checks passed in ${((performance.now() - started) / 1000).toFixed(2)}s.`);
} catch (error) {
  if (browser.errors.length) console.error(JSON.stringify(browser.errors));
  throw error;
} finally {
  await browser.close();
  await origin.close();
}
