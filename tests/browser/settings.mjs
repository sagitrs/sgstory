// CHROMIUM_BIN=/path/to/chromium node tests/browser/settings.mjs [/external/screenshot/dir]
import assert from 'node:assert/strict';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRun, createRunReceipt, dispatch } from '../../src/engine/run.js';
import { serializeState } from '../../src/engine/serialize.js';
import { emptyFeedback } from '../../src/ui/feedback.js';
import { LOCALE_KEY, translator } from '../../src/ui/i18n.js';
import { HISTORY_LIMIT, SAVE_KEY, saveRun } from '../../src/ui/storage.js';
import { proportionsFixtures } from '../fixtures/proportions.js';
import { embark, eventFeedback, settingsFixtures } from '../fixtures/settings.js';
import { openChromium } from './chromium.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const path = process.argv[2] && resolve(process.argv[2]);
function outsideRepo(target) {
  const local = relative(repo, target);
  assert.ok(isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`), 'Screenshots must be outside the checkout');
}
if (path) {
  outsideRepo(path);
  await mkdir(path, { recursive: true });
  outsideRepo(await realpath(path));
}

const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { entryPath: '/classic.html' });
const { command, evaluate, until, key } = browser;
const tap = async selector => { await browser.tap(selector); await browser.settled(); };
const dimensions = (width, height) => command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
const gear = '.hud [data-control="settings"]';
const floor = '.floor-chip';
const drawer = '.drawer[open]';
const setting = name => `${drawer} [data-setting="${name}"]`;
const review = `${drawer} [form="new-run"]`;
const rotateLocale = `${drawer} [data-control="locale"]`;
const rect = selector => evaluate(sel => document.querySelector(sel).getBoundingClientRect().toJSON(), selector);
const text = selector => evaluate(sel => document.querySelector(sel)?.textContent.trim(), selector);
const focus = () => evaluate(() => ({ id: document.activeElement.id, tag: document.activeElement.tagName,
  setting: document.activeElement.dataset.setting, control: document.activeElement.dataset.control }));
const readSave = () => evaluate(k => JSON.parse(localStorage.getItem(k)), SAVE_KEY);
const page = () => evaluate(() => document.querySelector('.drawer[open]')?.dataset.sheet ?? null);
const onlyDialog = () => evaluate(() => [...document.querySelectorAll('dialog[open]')].map(el => el.className));
const geometry = () => evaluate(() => [...document.querySelectorAll('.hand .card, .stage [data-target-id]')]
  .map(el => Array.from(Object.values(el.getBoundingClientRect().toJSON()))));
const shift = (a, b) => Math.max(...a.flatMap((r, i) => r.map((v, j) => Math.abs(v - b[i][j]))));
const touch = (type, point) => command('Input.dispatchTouchEvent', { type: `touch${type}`, touchPoints: point ? [point] : [] });
const tapAt = async point => { await touch('Start', point); await touch('End'); };
const center = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });
const includes = (r, { x, y }) => r.left <= x && r.right >= x && r.top <= y && r.bottom >= y;
const frames = () => evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const shot = async name => { if (path) { await frames(); await browser.shot(join(path, `${name}.png`)); } };
const choose = async name => {
  await evaluate(sel => document.querySelector(sel)?.scrollIntoView({ block: 'nearest' }), setting(name));
  await tap(setting(name));
};

async function load(state, locale, { feedback, history = [] } = {}) {
  let data = JSON.stringify({ snapshot: serializeState(state), history }); // legacy envelope unless a fixture needs S13
  if (feedback) assert.ok(saveRun({ setItem(_key, value) { data = value; } }, state, history, feedback));
  await evaluate((key, data, langKey, lang) => {
    localStorage.setItem(key, data);
    localStorage.setItem(langKey, lang);
    window.pendingReload = true;
  }, SAVE_KEY, data, LOCALE_KEY, locale);
  await reload(state.phase, locale);
}

async function reload(phase, locale) {
  await evaluate(() => { window.pendingReload = true; });
  await command('Page.reload');
  await until((phase, lang) => !window.pendingReload && document.querySelector('.bands')?.dataset.phase === phase && document.documentElement.lang === lang &&
    !document.querySelector('#game[data-save-pending]'), phase, locale === 'zh' ? 'zh-CN' : 'en');
  await evaluate(async () => { await document.fonts.ready; });
}

async function watchWrites({ fail = false, reenter = false } = {}) {
  await evaluate(({ key, fail, reenter }) => {
    const original = Storage.prototype.setItem;
    window.writeLog = [];
    window.restoreSetItem = () => { Storage.prototype.setItem = original; };
    Storage.prototype.setItem = function (name, value) {
      if (name === key) {
        window.writeLog.push({ shownPhase: document.querySelector('.bands').dataset.phase, data: JSON.parse(value) });
        if (window.writeLog.length === 1 && reenter) {
          document.querySelector('[data-control="settings"]').click();
          document.querySelector('[data-setting="retry"]')?.click();
          document.querySelector('[data-card-id="return-to-base"]')?.click();
          document.querySelector('[data-target-id="base"]')?.click();
        }
        if (fail) throw new DOMException('fixture quota', 'QuotaExceededError');
      }
      return original.call(this, name, value);
    };
  }, { key: SAVE_KEY, fail, reenter });
}

async function checkInstall(expected, source, history) {
  await browser.settled();
  const data = await readSave();
  assert.equal(data.snapshot, serializeState(expected));
  assert.deepEqual(data.history, history);
  assert.deepEqual({ ...data.feedbackV1, snapshotKey: undefined }, { ...emptyFeedback(), snapshotKey: undefined });
  assert.equal(typeof data.feedbackV1.snapshotKey, 'string');
  const writes = await evaluate(() => window.writeLog);
  assert.deepEqual(writes, [{ shownPhase: source, data }], 'save exactly one destination snapshot before replacing the UI');
  assert.deepEqual(await onlyDialog(), []);
  assert.equal((await focus()).tag, 'H1');
  return data;
}

// Four 44px targets with three 2px gaps in the legacy HUD.
const navWidth = 4 * 44 + 3 * 2;
const longSeed = '0123456789abcdef'.repeat(4);
const visuals = proportionsFixtures().states;

async function verifyVisual(width, height, locale) {
  const zh = locale === 'zh', size = `${width}x${height}`, t = translator(locale);
  await dimensions(width, height);
  if (zh && height === 700) {
    await load(visuals.base, 'zh');
    assert.deepEqual(await evaluate(() => [document.querySelectorAll('.stage .scene-target').length,
      document.querySelectorAll('.hand [data-card-id^="embark-"] .art img').length, document.querySelectorAll('.stage [data-control]').length]), [1, 2, 0]);
    await shot('zh-base-clean-390x700');
    await tap(gear);
    assert.match(await text('.settings-run'), new RegExp(t('chooseClass')));
    assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.settings-run + .settings-seed + .settings-rows button')]
      .map(el => el.dataset.setting)), ['new']);
    await key('Escape');
  }
  const active = { ...visuals.combat, seed: longSeed };
  await load(active, locale);
  const nav = await rect('.hud nav');
  const gearRect = await rect(gear);
  const hud = await rect('.hud');
  assert.equal(nav.width, navWidth, `${locale} ${size}`);
  const banner = await rect('.legacy-banner');
  assert.equal(banner.height, 48);
  assert.equal(hud.top, banner.bottom);
  assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.hud nav button')].map(button => {
    const { width, height } = button.getBoundingClientRect();
    return [width, height];
  })), Array(4).fill([44, 44]));
  assert.deepEqual([gearRect.width, gearRect.height], [44, 44]);
  assert.ok(gearRect.top >= hud.top && gearRect.bottom <= hud.bottom && nav.right <= hud.right);
  assert.deepEqual(await evaluate(sel => [document.querySelector(sel).ariaLabel, document.querySelector(sel).ariaHasPopup,
    !!document.querySelector(`${sel} svg`), document.querySelector('.hud nav').textContent.replace(/\s+/g, ' ').trim()], gear),
  [t('settings'), 'dialog', true, `${t('deck')}${t('map')} 0`]);
  if (width === 350) await shot(`${locale}-hud-${size}`);

  // A self-target card normally quick-commits at this rise; dropping on the gear must do neither.
  const before = await readSave();
  const start = center(await rect('.hand [aria-label*="Defend"], .hand [aria-label*="防御"]'));
  const end = center(gearRect);
  await touch('Start', start);
  await touch('Move', end);
  await touch('End');
  assert.equal(await page(), null);
  // Release a captured unplayable Curse on the gear: neither open it nor play a card.
  const curse = center(await rect('.hand [data-card-type="curse"]'));
  await touch('Start', curse);
  await touch('Move', end);
  await touch('End');
  assert.equal(await page(), null);
  assert.deepEqual(await readSave(), before);
  await tap('.hand [data-card-type="curse"]');
  await tap(gear);
  assert.equal(await evaluate(() => document.querySelectorAll('.hand [aria-pressed="true"]').length), 0);
  assert.deepEqual(await onlyDialog(), ['drawer']);
  assert.equal(await page(), 'settings');
  assert.equal(await text('#drawer-title'), t('settings'));
  assert.equal(await text('#current-seed'), longSeed);
  assert.ok(await evaluate(() => {
    const seed = document.querySelector('#current-seed');
    return seed.clientWidth >= seed.scrollWidth && getComputedStyle(seed).userSelect === 'text' && seed.getBoundingClientRect().height > 44;
  }));
  assert.equal(await evaluate(sel => document.querySelector(sel).ariaPressed, setting(`language-${locale}`)), 'true');
  await evaluate((sel, deny) => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: deny ? { writeText: () => Promise.reject(new Error('Denied')) } : undefined });
    window.languageButton = document.querySelector(sel);
  }, setting(`language-${locale}`), zh);
  await choose(`language-${locale}`);
  assert.ok(await evaluate(sel => document.querySelector(sel) === window.languageButton, setting(`language-${locale}`)));
  if ((zh && height === 844) || (!zh && height === 700)) await shot(`${locale}-settings-active-${size}`);
  await choose('copy');
  assert.equal(await evaluate(() => String(window.getSelection())), longSeed);
  assert.equal((await focus()).id, 'current-seed');
  assert.equal(await text('.seed-status'), t('selectSeed'));
  await evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText(text) { window.copied = text; } } }));
  await choose('copy');
  assert.equal(await evaluate(() => window.copied), longSeed);
  assert.equal(await text(setting('copy')), t('copied'));

  for (const child of ['history', 'recent-results']) {
    await choose(child);
    assert.deepEqual(await onlyDialog(), ['drawer']);
    assert.equal(await page(), child);
    assert.equal((await focus()).tag, 'H2');
    if (child === 'history') await choose('back'); else await key('Escape');
    assert.equal((await focus()).setting, child);
  }
  await choose('close');
  assert.equal((await focus()).control, 'settings');
  await tap(floor);
  assert.equal(await page(), 'recent-results');
  await key('Escape');
  assert.equal((await focus()).control, 'recent-results');

  await tap(gear);
  const launch = center(await rect(setting('retry')));
  await tapAt(launch);
  assert.equal(await page(), 'confirm');
  assert.equal((await focus()).setting, 'keep');
  assert.ok(!includes(await rect(setting('confirm')), launch));
  if (zh && height === 700) await shot('zh-settings-confirm-retry-390x700');
  await tapAt(launch);
  assert.equal((await readSave()).snapshot, before.snapshot);
  if (await page() === null) { await tap(gear); await choose('retry'); }
  // Deliberately focus the dangerous button and send a real repeat key sample.
  await evaluate(sel => document.querySelector(sel).focus(), setting('confirm'));
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, autoRepeat: true });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  assert.equal(await page(), 'confirm');
  assert.equal((await readSave()).snapshot, before.snapshot);
  await key('Escape');
  assert.equal((await focus()).setting, 'retry');
  const abandonLaunch = center(await rect(setting('abandon')));
  await tapAt(abandonLaunch);
  assert.equal((await focus()).setting, 'keep');
  assert.ok(!includes(await rect(setting('confirm')), abandonLaunch));
  await tapAt(abandonLaunch);
  assert.deepEqual(await readSave(), before);
  if (await page() === null) { await tap(gear); await choose('abandon'); }
  await tapAt({ x: 2, y: 2 });
  assert.equal(await page(), null);
  assert.deepEqual(await readSave(), before);

  const behind = await geometry();
  await tap(gear);
  await evaluate(() => document.querySelector('#game').style.setProperty('--safe-bottom', '26px'));
  const locked = await geometry(); // safe-area padding is part of the game layout itself
  await choose('new');
  assert.equal((await focus()).id, 'seed');
  assert.deepEqual(await evaluate(() => [document.querySelector('#seed').value, document.querySelector('#seed').maxLength]), ['', 64]);
  await command('Input.insertText', { text: '007' });
  await dimensions(width, 320);
  await until(() => Math.round(visualViewport.height) === 320);
  let maxShift = shift(locked, await geometry());
  assert.ok((await rect(review)).bottom <= 320 - 26);
  await tap(rotateLocale);
  assert.equal(await page(), 'new-run');
  assert.equal(await evaluate(() => document.activeElement.dataset.control), 'locale');
  assert.equal(await evaluate(() => document.querySelector('#seed').value), '007');
  await tap(rotateLocale);
  if (path && zh && height === 700) {
    await evaluate(() => document.querySelector('#seed').focus({ preventScroll: true }));
    await frames();
    const { data } = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height, scale: 1 } });
    await writeFile(join(path, 'zh-settings-newrun-keyboard-390x700.png'), Buffer.from(data, 'base64'));
  }
  await tap(review);
  assert.equal(await page(), 'confirm');
  assert.equal((await focus()).setting, 'keep');
  assert.ok((await rect(setting('confirm'))).bottom <= 320 - 26);
  assert.ok((await rect(setting('confirm'))).height >= 44);
  assert.equal(await evaluate(() => parseFloat(getComputedStyle(document.querySelector('.drawer footer')).paddingBottom)), 26);
  maxShift = Math.max(maxShift, shift(locked, await geometry()));
  await dimensions(width, height);
  await until(() => !document.querySelector('#game').style.getPropertyValue('--viewport-lock-height'));
  maxShift = Math.max(maxShift, shift(locked, await geometry()));
  assert.equal(maxShift, 0);
  await key('Escape');
  assert.equal(await page(), 'new-run');
  assert.ok(await evaluate(sel => document.querySelector(sel) === document.activeElement, review));
  await key('Escape');
  assert.equal((await focus()).setting, 'new');
  await key('Escape');
  assert.equal((await focus()).control, 'settings');
  await evaluate(() => document.querySelector('#game').style.removeProperty('--safe-bottom'));
  assert.equal(shift(behind, await geometry()), 0);
  await tap(gear);
  await choose('new');
  assert.equal(await evaluate(() => document.querySelector('#seed').value), '007');
  await tap(review);
  await watchWrites();
  await choose('confirm');
  await checkInstall(createRun({ seed: '007', registry: active.registry }), 'combat', []);
  await tap(gear);
  await choose('new');
  assert.equal(await evaluate(() => document.querySelector('#seed').value), '');
  await choose('close');
  console.log(`${locale} ${size}: nav ${nav.width}px; keyboard card/target shift ${maxShift.toFixed(2)}px; layout, clipboard, focus, drag, double-tap and key-repeat passed.`);
}

async function verifyLifecycle() {
  for (const heroId of ['warrior', 'rogue']) for (const seed of [7, '7']) {
    const runs = settingsFixtures(seed, heroId);
    for (const [scene, state] of Object.entries(runs)) {
      const terminal = ['victory', 'defeat'].includes(scene);
      const active = !terminal && scene !== 'base';
      await load(state, 'en');
      await tap(gear);
      assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.settings-run + .settings-seed + .settings-rows button')]
        .map(el => el.dataset.setting)), terminal ? ['retry', 'return', 'new'] : active ? ['retry', 'abandon', 'new'] : ['new']);
      if (scene === 'base') { await choose('close'); continue; }
      await watchWrites();
      await choose('retry');
      if (active) await choose('confirm');
      await checkInstall(runs.blessing, state.phase, terminal ? [createRunReceipt(state)] : []);
    }
  }
  console.log('Every phase (including unresolved boss reward) × both heroes × number 7 and string "7": exact fresh Embark snapshot/RNG and applicable actions passed.');
}

async function verifyPersistence() {
  const { victory, defeat, event } = settingsFixtures('007', 'rogue');
  const receipt = createRunReceipt(victory);
  const history = Array.from({ length: HISTORY_LIMIT }, (_, seed) => ({ ...receipt, seed: `old-${seed}` }));
  await load(victory, 'zh', { history });
  await watchWrites({ reenter: true });
  await tap(gear);
  await evaluate(sel => { const retry = document.querySelector(sel); retry.click(); retry.click(); }, setting('retry'));
  const firstHistory = [receipt, ...history.slice(0, 49)];
  await checkInstall(embark(createRun({ seed: '007', registry: victory.registry }), 'rogue'), 'victory', firstHistory);
  await load(victory, 'zh', { history: firstHistory });
  await watchWrites({ reenter: true });
  await tap('[data-card-id="return-to-base"]');
  await tap('[data-target-id="base"]');
  const secondHistory = [receipt, receipt, ...history.slice(0, 48)];
  await checkInstall(dispatch(victory, { type: 'RETURN_TO_BASE' }), 'victory', secondHistory);
  await tap(gear);
  await choose('history');
  assert.equal(await evaluate(() => document.querySelectorAll('.history > li').length), 50);
  await shot('zh-settings-history-390x844');
  await evaluate(() => { document.querySelector('.drawer-content').scrollTop = 400; });
  await tap(rotateLocale);
  assert.equal(await page(), 'history');
  assert.equal(await evaluate(() => document.querySelector('.drawer-content').scrollTop), 400);
  assert.equal((await focus()).control, 'locale');
  await key('Escape');
  assert.equal((await focus()).setting, 'history');
  await key('Escape');

  await load(defeat, 'en');
  await watchWrites();
  await tap(gear);
  await choose('return');
  await checkInstall(dispatch(defeat, { type: 'RETURN_TO_BASE' }), 'defeat', [createRunReceipt(defeat)]);

  await load(defeat, 'en');
  await watchWrites();
  await tap(gear);
  await choose('new');
  await evaluate(() => { window.randomCalls = 0; crypto.randomUUID = () => { window.randomCalls++; return 'one-random-seed'; }; });
  await tap(rotateLocale);
  await tap(rotateLocale);
  await tap(review);
  assert.equal(await evaluate(() => window.randomCalls), 0);
  await key('Escape');
  const reviewLaunch = center(await rect(review));
  await tapAt(reviewLaunch);
  assert.ok(!includes(await rect(setting('confirm')), reviewLaunch));
  await choose('confirm');
  assert.equal(await evaluate(() => window.randomCalls), 1);
  await checkInstall(createRun({ seed: 'one-random-seed', registry: defeat.registry }), 'defeat', [createRunReceipt(defeat)]);

  const { state, feedback } = eventFeedback(event);
  await load(state, 'zh', { feedback, history: [receipt] });
  assert.deepEqual(await onlyDialog(), ['outcome-sheet']);
  const unread = await readSave();
  await evaluate(sel => { const gear = document.querySelector(sel); gear.focus(); gear.click(); }, gear);
  assert.equal((await focus()).control, 'outcome-continue');
  assert.deepEqual(await onlyDialog(), ['outcome-sheet']);
  await tap('.outcome-sheet [data-control="locale"]');
  assert.deepEqual(await onlyDialog(), ['outcome-sheet']);
  assert.deepEqual(await readSave(), unread);
  await tap('.outcome-sheet [data-control="outcome-continue"]');
  await tap(gear);
  await choose('recent-results');
  assert.equal(await evaluate(() => document.querySelectorAll('.recent-results > li').length), 1);
  await key('Escape');
  await choose('retry');
  await watchWrites({ fail: true });
  const prior = await readSave();
  await choose('confirm');
  assert.equal(await page(), 'confirm');
  assert.match(await text('.reset-error'), /unchanged/);
  assert.deepEqual(await readSave(), prior);
  assert.equal(await evaluate(() => document.querySelector('.bands').dataset.phase), state.phase);
  await evaluate(() => window.restoreSetItem());
  await watchWrites();
  await choose('confirm');
  const snapshot = embark(createRun({ registry: state.registry, seed: state.seed }), state.heroId);
  const installed = await checkInstall(snapshot, state.phase, [receipt]);
  assert.notEqual(installed.feedbackV1.snapshotKey, prior.feedbackV1.snapshotKey);
  await reload('blessing', 'en');
  assert.deepEqual(await onlyDialog(), []);
  assert.deepEqual(await readSave(), installed);
  await tap(floor);
  assert.equal(await evaluate(() => document.querySelectorAll('.recent-results > li').length), 0);
  await key('Escape');

  await load(state, 'en', { feedback: { ...feedback, pendingId: null }, history: [receipt] });
  await watchWrites();
  await tap(gear);
  await choose('abandon');
  await choose('confirm');
  await checkInstall(createRun({ registry: state.registry, seed: state.seed }), state.phase, [receipt]);
  await reload('base', 'en');
  assert.deepEqual(await onlyDialog(), []);
  console.log('Atomic legacy/save/reload, exact once terminal filing (50 cap, same-seed attempts), random commit, abandon, failed save retry, and unread Reveal priority passed.');
}

try {
  await command('Page.navigate', { url: browser.url });
  await until(() => !!document.querySelector('.bands'));
  for (const [width, height] of [[390, 844], [390, 700], [350, 740]]) {
    for (const locale of ['zh', 'en']) await verifyVisual(width, height, locale);
  }
  await dimensions(390, 844);
  await verifyLifecycle();
  await verifyPersistence();
  assert.deepEqual(browser.errors, []);
  console.log('Zero Chromium console/page/network errors.');
} finally { await browser.close(); }
