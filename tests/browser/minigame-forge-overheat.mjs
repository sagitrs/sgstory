// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/minigame-forge-overheat.mjs [/external/screenshots]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createSandboxRun, dispatchCustom } from '../../src/engine/custom-run.js';
import { FORGE_OVERHEAT } from '../../src/engine/forge-overheat.js';
import { deserializeTraveler, sealTravelerLedgerPages, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { customCodec, CUSTOM_SAVE_KEY as CUSTOM, CUSTOM_SAVE_KEY_V2 as CUSTOM2, readCustomSlot } from '../../src/ui/custom-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { towerEnvelopeFor, towerPageKey, WORLDS_SAVE_KEY as STORY } from '../../src/ui/tower-storage.js';
import { crownDoor, charcoal, decisionSeed, instantPool, printing } from '../fixtures/forge-overheat.js';
import { at, poolFor, until } from '../fixtures/sandbox-policy.js';
import * as driver from '../fixtures/e5-driver.mjs';
import { checkHeat, oldForge, tavernFinish } from './e5-lobby.mjs';
import { portalOrigin } from '../fixtures/portal-origin.mjs';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { closeModal, control, embarkUI, monitor, navigate, press, raw, ready, reload, text, viewport, waitModal, writes } from './worlds.mjs';

const started = performance.now();
const bin = process.env.CHROME_BIN ?? process.env.CHROMIUM_BIN ?? 'chromium';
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
const { map, col } = crownDoor(false, 3);
const regular = until(createSandboxRun({ seed: 0, pool: poolFor(undefined, { event: [printing] }) }), s => at(s, 'map', 3));
const otherSeed = Array.from({ length: 200 }, (_, n) => n).find(n => charcoal(n)[0] !== charcoal(decisionSeed)[0]);
const instant = seed => createSandboxRun({ seed, pool: instantPool }, { instantPlaytest: true });
const storyFile = state => {
  const { state: sealed, pages } = sealTravelerLedgerPages(state);
  const parts = Object.fromEntries(pages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
  return { ...parts, [STORY]: towerEnvelopeFor(serializeTraveler(sealed, { readPage: (id, i) => parts[towerPageKey(id, i)] })) };
};
const snapshot = async (p, key = CUSTOM) => JSON.parse(JSON.parse(await raw(p, key)).snapshot);
const customState = async p => customCodec.decode(await raw(p, CUSTOM)).run.state;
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
  if (CUSTOM in values) values = { ...values, [CUSTOM2]: null };
  await p.evaluate((entries, localeKey, lang) => {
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
const forgeControls = '.minigame-scene button';
async function geometry(p, selector = forgeControls) {
  const measured = await p.evaluate(sel => ({
    controls: [...document.querySelectorAll(sel)].filter(el => el.getClientRects().length).map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { id: el.dataset.control, rect: [x, y, width, height], overflow: Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight) };
    }),
    overflow: [document.documentElement, document.body, document.querySelector('#game'), document.querySelector('.forge-table')]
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
async function tryForge(p, key) {
  const before = await writes(p);
  await click(p, 'forge-enter');
  await waitModal(p);
  await closeModal(p);
  assert.deepEqual(await writes(p), before);
  await p.until(() => document.activeElement.dataset.control === 'forge-enter');
  await click(p, 'forge-enter');
  await move(p, 'forge-start', key);
  await ui(p, '[data-testid="forge-table"]');
}
async function topOfPicker(p) {
  await press(p, '.sandbox-expert:not([open]) > summary');
  await ui(p, '.sandbox-expert[open] .sandbox-minigames');
  await p.evaluate(() => document.querySelector('.sandbox-minigames').scrollIntoView({ block: 'center' }));
  await geometry(p, '.sandbox-minigames button, .sandbox-minigames label');
  assert.deepEqual(await p.evaluate(() => {
    const { width, height } = document.querySelector('.sandbox-minigames input').getBoundingClientRect();
    return [width, height];
  }), [44, 44]); // E4's expert picker gives the checkbox itself the full hit area.
}
async function upgradeDetail(p, locale) {
  await ui(p, '.forge-upgrade-detail');
  if (!oldForge) {
    assert.match(await text(p, '.worlds-sheet[open]'), locale === 'en' ? /Upgrade cost 0G/ : /升级费用 0 金/);
    assert.equal(await p.evaluate(() => document.querySelectorAll('.forge-upgrade-detail section').length), 2);
  }
}
async function verifyCell(p, width, height, locale) {
  await viewport(p, width, height);
  await p.command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await open(p, '/worlds.html', locale, storyFile(map), 'map');
  const doors = await p.evaluate(() => [...document.querySelectorAll('[data-row="6"] button')].map(el => el.textContent.trim()[0]));
  assert.deepEqual(doors, ['?', '?']);
  await press(p, `[data-row="6"] button:nth-of-type(${col + 1})`);
  await p.settled();
  await tryForge(p, STORY);
  const table = await geometry(p);
  await checkHeat(p, 0, locale);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.forge-intro p')].map(paragraph => {
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    return range.getClientRects().length;
  })), [1, 1]);
  await shot(p, '02-forge-open', width, height, locale);
  await click(p, 'hamlet-recall');
  await waitModal(p);
  const beforeCancel = await writes(p);
  await closeModal(p);
  assert.deepEqual(await writes(p), beforeCancel);
  stationary(table, await geometry(p));
  for (let i = 0; i < 5; i++) await move(p, 'mg-coal', STORY);
  await checkHeat(p, 21, locale);
  assert.match(await text(p, '.forge-next'), /^>21° · /);
  await move(p, 'mg-take-out', STORY);
  stationary(table, await geometry(p));
  await click(p, 'forge-claim');
  const choices = await p.evaluate(() => [...document.querySelectorAll('.forge-upgrades button')].map(button => button.textContent));
  assert.ok(choices.every(label => label.includes(' → ') && !/card-|loadout-/.test(label)));
  assert.equal(new Set(choices).size, choices.length);
  assert.ok(choices.some(label => label.endsWith(' #1')));
  await click(p, 'forge-upgrade-0');
  await upgradeDetail(p, locale);
  await geometry(p, '.worlds-sheet[open] button');
  await shot(p, '05-perfect-21-upgrade-detail', width, height, locale);
  const claimRaw = await raw(p, STORY);
  await closeModal(p);
  assert.equal(await raw(p, STORY), claimRaw);
  await p.until(() => document.activeElement.dataset.control === 'forge-claim');
  await click(p, 'forge-claim');
  await click(p, 'forge-upgrade-0');
  await move(p, 'forge-award-0', STORY);
  assert.match(await text(p, '.climb-story'), locale === 'zh-CN' ? /21°.*已升级 1 张牌/ : /21°.*Card upgraded/);
  assert.doesNotMatch(await text(p, '.climb-story'), /card-\d+|loadout-\d+/);
  assert.equal((await storyState(p)).activeLeg.scene.kind, 'map');

  await open(p, '/worlds.html', locale, storyFile(map), 'map');
  await press(p, `[data-row="6"] button:nth-of-type(${col + 1})`);
  await p.settled();
  await tryForge(p, STORY);
  await move(p, 'mg-coal', STORY);
  const active = await storyState(p);
  await click(p, 'hamlet-recall');
  await move(p, 'hamlet-confirm-return', STORY);
  const recalled = await storyState(p);
  assert.equal(recalled.activeLeg, null);
  assert.equal(recalled.chronicleLedger.routes[active.activeLeg.routeKey].rows.at(-1).receipt[1].outcome, 'forfeit');
  await embarkUI(p, 'tower:23');
  await click(p, 'continue-outcome');
  await ready(p, 'map');
  assert.equal(await p.evaluate(() => document.querySelector('[data-node-status="reachable"]').closest('li').dataset.row), '7');
  const story = await raw(p, STORY);

  await open(p, '/custom.html#sandbox', locale, { [CUSTOM]: customCodec.encode(regular) }, 'setup');
  await topOfPicker(p);
  await shot(p, '01-picker-kiln-minigames', width, height, locale);
  await p.evaluate(() => document.querySelector('.sandbox-minigames label').click());
  assert.equal(await p.evaluate(() => document.querySelector('.sandbox-minigames input').checked), true);
  await p.evaluate(seed => {
    const input = document.querySelector('#custom-seed');
    input.value = seed;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, decisionSeed);
  await click(p, 'forge-play-now');
  await waitModal(p);
  await closeModal(p);
  assert.deepEqual(await writes(p), []);
  await holdAdmission(p);
  await click(p, 'forge-play-now');
  await click(p, 'confirm-custom');
  await ui(p, '#game[data-save-pending]');
  assert.ok(!(await view(p)).table);
  assert.equal((await snapshot(p)).revision, regular.revision);
  assert.equal(await raw(p, CUSTOM2), null);
  await p.evaluate(() => { window.releaseAdmission = true; });
  await ready(p, 'minigame');
  const roots = await p.evaluate(keys => Object.fromEntries(keys.map(k => [k, localStorage.getItem(k)])), [CUSTOM, CUSTOM2]);
  const slot = readCustomSlot({ getItem: key => roots[key] });
  assert.equal(slot.activeKey, 'v2');
  assert.deepEqual((await snapshot(p, CUSTOM2)).commands, []);
  assert.deepEqual(slot.run.state.route, []);
  const stable = await geometry(p);
  await move(p, 'mg-peek', CUSTOM2);
  await move(p, 'mg-stoker', CUSTOM2);
  stationary(stable, await geometry(p));
  await shot(p, '03-peek-and-stoker', width, height, locale);

  await open(p, '/custom.html', locale, { [CUSTOM]: customCodec.encode(instant(decisionSeed)) }, 'minigame');
  for (let i = 0; i < 4; i++) await move(p, i ? 'mg-coal' : 'forge-back');
  await checkHeat(p, 16, locale);
  assert.match(await text(p, '.forge-next'), /17–20°/);
  if (!oldForge) {
    const drawn = charcoal(decisionSeed)[3];
    assert.ok((await text(p, '.forge-change')).endsWith(`${16 - drawn}° → 16° (+${drawn}°)`));
  } else assert.match(await text(p, '.forge-feedback'), new RegExp(`\\+${charcoal(decisionSeed)[3]}° · 16°$`));
  assert.match(await text(p, '.forge-values'), /^\+5\s+\+6$/);
  stationary(stable, await geometry(p));
  await shot(p, '04-decision-16deg', width, height, locale);
  await move(p, 'mg-stoker');
  await move(p, 'mg-coal');
  assert.deepEqual((await customState(p)).minigameReceipt, { gameId: FORGE_OVERHEAT, r: 1, col: 0, outcome: 'overheat', gold: 2, temperature: 23 });
  await geometry(p);
  await shot(p, '06-overheat-receipt', width, height, locale);
  await reload(p, 'minigame');
  await ui(p, '[data-testid="forge-receipt"]');
  const prior = await snapshot(p);
  const newSeed = prior.seed + 1;
  await p.evaluate(seed => {
    const getRandomValues = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = array => array instanceof Uint32Array && array.length === 1
      ? Object.assign(array, [seed]) : getRandomValues(array);
  }, newSeed);
  await click(p, 'forge-again');
  await click(p, 'confirm-custom');
  await p.settled();
  const again = await snapshot(p, CUSTOM2);
  assert.deepEqual([again.revision, again.commands, again.seed], [0, [], newSeed]);
  assert.notEqual(again.runId, prior.runId);
  await ui(p, '[data-testid=forge-table]');
  await move(p, 'mg-coal', CUSTOM2);
  await move(p, 'mg-take-out', CUSTOM2);
  await click(p, 'forge-picker');
  await ready(p, 'setup');
  assert.deepEqual(await storageWrites(p, STORY), []);
  assert.equal(await raw(p, STORY), story);

  // The same perfect temperature must still require an explicit instance
  // and confirmation outside Tavern, including after a cold claim reload.
  let perfect = instant(decisionSeed);
  for (let i = 0; i < 5; i++) perfect = dispatchCustom(perfect, ['mg-coal']);
  await open(p, '/custom.html', locale, { [CUSTOM]: customCodec.encode(perfect) }, 'minigame');
  await checkHeat(p, 21, locale);
  await move(p, 'mg-take-out');
  await reload(p, 'minigame');
  const claim = await customState(p), bytes = await raw(p, CUSTOM);
  const id = claim.scene.view.upgrades[0].instanceId;
  await click(p, 'forge-claim');
  await click(p, 'forge-upgrade-0');
  await upgradeDetail(p, locale);
  assert.equal(await raw(p, CUSTOM), bytes);
  await move(p, 'forge-award-0');
  assert.deepEqual(await customState(p), dispatchCustom(claim, ['mg-claim', id]));
  assert.equal(await raw(p, STORY), story);

  await open(p, '/custom.html', locale, { [CUSTOM]: customCodec.encode(regular) }, 'map');
  await move(p, 'node-3-0');
  assert.equal(await p.evaluate(() => !!document.querySelector('[data-card-id="attack"]')), false);
  await tryForge(p, CUSTOM);
  await click(p, 'settings');
  await click(p, 'suspend-custom');
  await p.until(() => location.pathname === '/worlds.html');
  await navigate(p, '/custom.html');
  await ready(p, 'minigame');
  await move(p, 'mg-coal');
  await click(p, 'mg-forfeit');
  await click(p, 'forge-confirm-leave');
  await ready(p, 'map');
  await reload(p, 'map');
  assert.equal((await customState(p)).minigameReceipt.outcome, 'forfeit');
  assert.match(await text(p, '.climb-map-heading'), /0/);
}

async function concurrency(p) {
  await open(p, '/custom.html', 'en', { [CUSTOM]: customCodec.encode(instant(otherSeed)) }, 'minigame');
  const swapped = await view(p);
  const ax = async page => (await page.command('Accessibility.getFullAXTree')).nodes.map(({ role, name }) => [role?.value, name?.value]);
  const swappedAX = await ax(p);
  await open(p, '/custom.html', 'en', { [CUSTOM]: customCodec.encode(instant(decisionSeed)) }, 'minigame');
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
  await click(p, 'mg-peek');
  await p.settled();
  assert.equal((await snapshot(p)).revision, 0);
  assert.deepEqual(await view(p), swapped);
  stationary(layout, await geometry(p));
  await p.evaluate(() => window.restoreWrite());

  const second = await browser.newPage(), passive = await browser.newPage();
  try {
    await driver.sourceLedger(passive, '/');
    await monitor(passive);
    await navigate(passive, '/custom.html');
    await ready(passive, 'minigame');
    await driver.sourceLedger(second, '/');
    await monitor(second);
    await navigate(second, '/custom.html');
    await ready(second, 'minigame');
    await holdAdmission(p);
    await observeTurns(p, true, CUSTOM);
    await observeTurns(second, false, CUSTOM);
    const before = await view(p);
    await p.evaluate(sel => { const button = document.querySelector(sel); button.click(); button.click(); }, control('mg-peek'));
    await p.until(() => window.race.queued === 1 && document.querySelector('#game[data-save-pending]'));
    await click(second, 'mg-coal');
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
    assert.deepEqual((await snapshot(p)).commands, [['mg-peek']]);
    assert.match(await text(p, '.forge-preview'), new RegExp(`\\+${charcoal(decisionSeed)[0]}°`));
    assert.deepEqual(await second.evaluate(() => race.writes), []);
    await passive.until(() => document.querySelector('.forge-preview').textContent.includes('+'));
    assert.deepEqual(second.errors, []);
    assert.deepEqual(passive.errors, []);
  } finally { await Promise.all([second.closePage(), passive.closePage()]); }

  await navigate(p, '/worlds.html#camp');
  await p.until(() => location.pathname === '/worlds.html' && location.hash === '#camp');
  const { entries, currentIndex } = await p.command('Page.getNavigationHistory');
  await p.command('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id });
  await ready(p, 'minigame');
  assert.deepEqual((await snapshot(p)).commands, [['mg-peek']]);
  assert.equal(await text(p, '.forge-temperature'), '0°');
  await move(p, 'mg-coal');
  const away = dispatchCustom(await customState(p), ['mg-stoker']);
  await p.evaluate((key, bytes) => {
    localStorage.setItem(key, bytes);
    dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  }, CUSTOM, customCodec.encode(away));
  await p.until(old => old ? document.querySelector('.forge-stoker')?.textContent.includes('armed') :
    document.querySelector('.forge-preview')?.textContent.includes('Stoker +2°'), oldForge);

  await open(p, '/custom.html', 'en', { [CUSTOM]: customCodec.encode(regular) }, 'map');
  await move(p, 'node-3-0');
  const nodeRev = (await snapshot(p)).revision;
  await click(p, 'pass');
  await click(p, 'confirm-custom');
  await ready(p, 'map');
  assert.equal((await snapshot(p)).revision, nodeRev + 1);
  await open(p, '/custom.html', 'en', { [CUSTOM]: customCodec.encode(regular) }, 'map');
  await move(p, 'node-3-0');
  await tryForge(p, CUSTOM);
  await click(p, 'settings');
  await click(p, 'abandon');
  await click(p, 'confirm-custom');
  await p.until(() => location.pathname === '/worlds.html');
  assert.equal((await customState(p)).scene.result, 'abandoned');
}

try {
  await driver.sourceLedger(browser, '/');
  await monitor(browser);
  for (const [width, height] of [[350, 740], [360, 640], [390, 844]]) {
    for (const locale of ['zh-CN', 'en']) {
      await verifyCell(browser, width, height, locale);
      console.log(`Forge Overheat ${width}×${height} ${locale} passed`);
    }
  }
  await concurrency(browser);
  const tavern = await browser.newPage();
  try { await tavernFinish(driver, tavern); }
  finally { await tavern.closePage(); }
  assert.deepEqual(browser.errors, []);
  if (dir) {
    assert.equal(paths.length, 36);
    const version = await browser.command('Browser.getVersion');
    await writeFile(join(dir, 'paths.txt'), [
      `HEAD ${git('rev-parse', 'HEAD')}`, `Tree ${git('rev-parse', 'HEAD^{tree}')}`,
      `Browser ${version.product} (${bin})`, `FONTCONFIG_FILE ${process.env.FONTCONFIG_FILE}`,
      ...paths.map(([file, sha]) => `${file}  sha256=${sha}`), '',
    ].join('\n'));
  }
  console.log(`Forge Overheat: six Story/Sandbox cells, exact geometry and CAS checks passed in ${((performance.now() - started) / 1000).toFixed(2)}s.`);
} catch (error) {
  if (browser.errors.length) console.error(JSON.stringify(browser.errors));
  throw error;
} finally {
  await browser.close();
  await origin.close();
}
