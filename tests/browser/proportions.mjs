// CHROMIUM_BIN=/path/to/chromium node tests/browser/proportions.mjs [/external/screenshot/dir]
import assert from 'node:assert/strict';
import { mkdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serializeState } from '../../src/engine/serialize.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { buildViewModel, describeConnectionPreview } from '../../src/ui/viewmodel.js';
import { proportionsFixtures } from '../fixtures/proportions.js';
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

const { states, normal, worst, curse } = proportionsFixtures();
const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { entryPath: '/classic.html' });
const { command, evaluate, until, key } = browser;
const tap = async selector => { await browser.tap(selector); await browser.settled(); };
const dimensions = (width, height) => command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
const control = id => `.bands [data-control="${id}"]`;
const tile = id => `[data-card-id="${id}"]`;
const target = id => `[data-target-id="${id}"]`;
const close = async () => { await key('Escape'); await until(() => !document.querySelector('dialog[open]')); };
const save = () => evaluate(k => JSON.parse(JSON.parse(localStorage.getItem(k)).snapshot), SAVE_KEY);
const bounds = selector => evaluate(sel => [...document.querySelectorAll(sel)].map(el => el.getBoundingClientRect().toJSON()), selector);
const one = async selector => (await bounds(selector))[0];
const center = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });
const touch = (state, point) => command('Input.dispatchTouchEvent', { type: `touch${state}`, touchPoints: point ? [point] : [] });
const band = name => until(value => document.querySelector('.bands')?.dataset.band === value, name);
async function shot(name) {
  if (!path) return;
  await evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await browser.shot(join(path, `${name}.png`));
}
async function load(state, locale) {
  await evaluate((saveKey, snapshot, localeKey, lc) => {
    localStorage.setItem(saveKey, JSON.stringify({ snapshot, history: [] }));
    localStorage.setItem(localeKey, lc);
  }, SAVE_KEY, serializeState(state), LOCALE_KEY, locale);
  await evaluate(() => { window.pendingReload = true; });
  await command('Page.reload');
  await until((phase, lc) => !window.pendingReload && document.querySelector('#game')?.dataset.phase === phase && document.documentElement.lang === lc && !document.querySelector('#game[data-save-pending]'),
    state.phase, locale === 'zh' ? 'zh-CN' : 'en');
  await evaluate(async () => { await document.fonts.ready; });

}

const proportions = {
  combat: [248, .38, 300], 'shop-browse': [112, .18, 144], blessing: [112, .18, 144],
  'shop-remove': [108, .16, 128], 'rest-smith': [108, .16, 128], 'reward-draft': [142, .23, 182],
  'reward-treasure': [184, .32, 250], 'rest-choice': [144, .25, 192], treasure: [144, .25, 192],
  event: [166, .28, 216], base: [170, .28, 224], receipt: [310, .55, 440], map: [392, .65, 520],
};
async function bands(name, usableHeight) {
  await band(name);
  const [hud, stage, tray] = await bounds('.bands > *');
  const clamp = (min, preferred, max) => Math.min(max, Math.max(min, preferred));
  const hudHeight = clamp(48, usableHeight * .065, 56);
  const [min, ratio, max] = proportions[name];
  const stageHeight = clamp(min, (usableHeight - hudHeight) * ratio, max);
  for (const [actual, expected] of [[hud.height, hudHeight], [stage.height, stageHeight],
    [tray.height, usableHeight - hudHeight - stageHeight], [hud.bottom, stage.top], [stage.bottom, tray.top]]) {
    assert.ok(Math.abs(actual - expected) <= .05, `${name}: ${actual} != ${expected}`);
  }
  return [hud.height, stage.height, tray.height];
}

async function geometry(locale, selector, count, minW, minH) {
  const rects = await bounds(selector);
  assert.equal(rects.length, count, selector);
  for (const { width, height } of rects) assert.ok(width >= minW && height >= minH, `${selector}: ${width}×${height}`);
  const quality = await evaluate(zh => {
    const game = document.querySelector('#game');
    const visible = document.querySelector('.bands');
    const text = [...visible.querySelectorAll('.card-name, .card-rule, .card-micro, .card-grant, .rarity-type, .intent span, .chip, .price, .actor-name, .vitals')]
      .filter(el => el.getClientRects().length);
    const clipping = [];
    for (const el of text) {
      const outer = el.closest('.card-face, .actor, .scene-target, .relic-prize') ?? el;
      const boundary = outer.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      if ([...range.getClientRects()].some(rect => rect.left < boundary.left - 1 || rect.right > boundary.right + 1 ||
          rect.top < boundary.top - 1 || rect.bottom > boundary.bottom + 1)) clipping.push(el.textContent.trim());
    }
    const small = text.filter(el => el.matches('.card-name, .card-rule, .card-micro') &&
      parseFloat(getComputedStyle(el).fontSize) < (el.matches('.card-name') ? 12 : 11)).map(el => el.textContent.trim());
    const overflow = [game, visible, ...visible.querySelectorAll('.hud, .stage-content, .tray, .hand, .card')]
      .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className || el.id);
    const copy = visible.cloneNode(true);
    copy.querySelectorAll('[lang="en"]').forEach(el => el.remove());
    const spoken = [...copy.querySelectorAll('[aria-label], [title]')].map(el => `${el.getAttribute('aria-label') ?? ''} ${el.title}`).join(' ');
    return { clipping, small, overflow, leakage: zh && /[a-z]/i.test(`${copy.textContent} ${spoken}`) };
  }, locale === 'zh');
  assert.deepEqual(quality, { clipping: [], small: [], overflow: [], leakage: false });
  assert.equal((await one('.tray-toolbar')).height, 44);
  return [Math.min(...rects.map(rect => rect.width)), Math.min(...rects.map(rect => rect.height))];
}

const rectangles = () => bounds('.hand [data-card-id], .stage [data-target-id]');
const rectFields = ['x', 'y', 'width', 'height'];
function delta(a, b) {
  assert.equal(a.length, b.length);
  return Math.max(0, ...a.flatMap((rect, index) => rectFields.map(field => Math.abs(rect[field] - b[index][field]))));
}
async function monitorWrites() {
  await evaluate(saveKey => {
    const setItem = Storage.prototype.setItem;
    window.gameWrites = 0;
    Storage.prototype.setItem = function (key, value) {
      if (key === saveKey) window.gameWrites++;
      return setItem.call(this, key, value);
    };
  }, SAVE_KEY);
}
async function shifts(row) {
  const instance = normal[row === 0 ? 0 : 3];
  const card = tile(instance.id);
  const idle = await rectangles();
  const cardPoint = center(await one(card));
  const enemyPoint = center(await one(target('enemy-2')));
  const cancelPoint = center(await one(tile(normal[1].id)));
  let shift = 0;
  await evaluate(() => { window.originalHand = document.querySelector('.hand'); });
  async function stable() {
    assert.equal(await evaluate(() => window.originalHand === document.querySelector('.hand')), true);
    shift = Math.max(shift, delta(idle, await rectangles()));
    assert.equal(shift, 0, `Row ${row + 1}: shifted ${shift}px`);
  }
  await monitorWrites();
  await touch('Start', cardPoint);
  await stable();
  await touch('End');
  await until(id => document.querySelector(`[data-card-id="${id}"]`).ariaPressed === 'true', instance.id);
  await stable();
  await touch('Start', cardPoint);
  if (row === 1) {
    await touch('Move', cancelPoint);
    await stable();
  }
  await touch('Move', { x: cardPoint.x, y: cardPoint.y - 32 });
  await until(() => Boolean(document.querySelector('[data-card-state="dragging"]')));
  await stable();
  await touch('Move', enemyPoint);
  await until(() => !document.querySelector('.armed-prompt').hidden);
  await stable();
  await touch('Move', cancelPoint);
  await until(() => document.querySelector('.armed-prompt').hidden);
  await stable();
  await touch('End');
  assert.equal(await evaluate(() => window.gameWrites), 0, 'Multi-target drop over tray must cancel');
  await touch('Start', cardPoint);
  await touch('Move', enemyPoint);
  await until(() => Boolean(document.querySelector('[data-card-state="armed"]')));
  await stable();
  await touch('End');
  await until(() => window.gameWrites === 1);
  assert.equal((await save()).combat.hand.length, 4);
  assert.ok(!(await save()).combat.hand.some(item => item.id === instance.id));
  assert.equal(await evaluate(() => Boolean(document.querySelector('dialog[open]'))), false);
  return shift;
}

async function checkWorst(locale, size) {
  const vm = buildViewModel(states.worst, locale);
  const combat = await geometry(locale, '.hand .card', 10, 79, 100);
  assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.card-row')].map(row => row.childElementCount)), [4, 3, 3]);
  assert.equal((await bounds('.card-micro')).filter(rect => rect.height >= 11).length, 10);
  const actors = await bounds('.actor');
  const enemyWidths = actors.slice(0, 3).map(rect => rect.width);
  assert.ok(Math.max(...enemyWidths) - Math.min(...enemyWidths) <= .1);
  for (const [index, actor] of vm.targets.entries()) {
    const actorSelector = target(actor.id);
    const expected = actor.id === 'player' ? 3 : 6;
    assert.equal((await bounds(`${actorSelector} .status-list .chip`)).length, expected);
    if (actor.intent) assert.equal(await evaluate(sel => document.querySelector(`${sel} .intent span`).textContent, actorSelector), actor.intent.compact);
    assert.equal(await evaluate(sel => document.querySelectorAll(`${sel} button`).length, actorSelector), 0);
    await tap(actorSelector);
    await until(() => Boolean(document.querySelector('dialog[data-sheet="actor-detail"][open]')));
    const content = await evaluate(() => document.querySelector('.actor-detail').innerText);
    for (const { label, amount } of actor.statuses) assert.ok(content.includes(`${label} · ${amount}`));
    if (actor.intent) {
      assert.ok(content.includes(actor.intent.name) && content.includes(actor.intent.label));
      if (index === 0) assert.match(content, /\d+×3/);
      if (index === 1) assert.match(content, /\+7 /);
    }
    if (locale === 'zh') assert.doesNotMatch(content, /[a-z]/i);
    await close();
  }
  const hero = center(actors.at(-1));
  const defend = tile(worst[1].id);
  await touch('Start', center(await one(defend)));
  await touch('Move', hero);
  await until(() => Boolean(document.querySelector('.hero [data-preview]:not([hidden])')));
  const self = describeConnectionPreview(states.worst, worst[1].id, 'player', locale).targetDeltas.player;
  assert.equal(await evaluate(() => document.querySelector('.hero [data-preview]').textContent), self.badgeText.split(' · ')[0]);
  await touch('Cancel');
  await tap(defend);
  assert.equal(await evaluate(sel => document.querySelector(sel).ariaPressed, defend), 'true');
  await tap(target('player'));
  await until(() => document.querySelectorAll('.hand .card').length === 9);
  assert.equal((await save()).combat.player.block, self.blockAfter);
  assert.equal(await evaluate(() => Boolean(document.querySelector('dialog[open]'))), false);
  await load(states.worst, locale);
  const aoe = tile(worst[0].id);
  const origin = center(await one(aoe));
  const enemy = center(actors[0]);
  await touch('Start', origin);
  await touch('Move', enemy);
  await until(() => document.querySelectorAll('[data-drop-state="active"]').length === 3);
  await assertForecast(locale, enemy);
  if (size === '350x740') await shot(`${locale}-combat-worst-${size}`);
  // Force the placement failure branch irrespective of the available gaps in a font.
  await evaluate(() => { document.querySelector('[data-line-preview]').style.minHeight = '400px'; });
  await touch('Cancel');
  await touch('Start', center(await one(defend)));
  await touch('Move', hero);
  await until(() => !document.querySelector('[data-forecast-dock="toolbar"]').hidden);
  await touch('Cancel');
  await touch('Start', center(await one(tile(worst[7].id))));
  const toolbar = center(await one('.tray-toolbar'));
  await touch('Move', toolbar);
  await until(() => !document.querySelector('[data-forecast-dock="hud"]').hidden);
  await assertForecast(locale, toolbar, 'hud');
  await touch('Cancel');
  await monitorWrites();
  await touch('Start', origin);
  await touch('Move', enemy);
  await until(() => !document.querySelector('[data-forecast-dock="toolbar"]').hidden);
  await assertForecast(locale, enemy, 'toolbar');
  await touch('End');
  await band('receipt');
  assert.equal(await evaluate(() => window.gameWrites), 1);
  return combat;
}

async function assertForecast(locale, thumb, dock) {
  const actual = await evaluate(({ x, y }, expectedDock) => {
    const rect = node => node.getBoundingClientRect();
    const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const contains = (a, b) => a.left <= b.left && a.right >= b.right && a.top <= b.top && a.bottom >= b.bottom;
    const pill = document.querySelector('[data-line-preview]:not([hidden]), [data-forecast-dock]:not([hidden])');
    const finger = { left: x - 26, right: x + 26, top: y - 26, bottom: y + 26 };
    const elements = [...document.querySelectorAll('.actor :is(.intent, .vitals, .hp-ghost, .preview, .chip):not([hidden]), .armed-prompt:not([hidden])')];
    const badges = [...document.querySelectorAll('.actor [data-preview]:not([hidden])')];
    return {
      separate: !overlaps(rect(pill), finger) && elements.every(el => !overlaps(rect(el), rect(pill))),
      location: contains(rect(document.querySelector(expectedDock === 'hud' ? '.hud' : expectedDock === 'toolbar' ? '.tray-toolbar' : '#game')), rect(pill)),
      badges: badges.every(badge => contains(rect(badge.parentElement), rect(badge))),
      ghost: [...document.querySelectorAll('.hp-ghost:not([hidden])')].length,
      lethal: badges.map(el => el.textContent), forecast: pill.textContent,
      hits: [...document.querySelectorAll('.actor')].map(el => {
        const { x, y, width, height } = rect(el);
        return document.elementFromPoint(x + width / 2, y + height / 2).closest('.actor') === el;
      }),
      dock: pill.dataset.forecastDock ?? null,
    };
  }, thumb, dock);
  assert.ok(actual.separate && actual.location && actual.badges && actual.hits.every(Boolean), JSON.stringify(actual));
  assert.equal(actual.ghost, 4);
  assert.equal(actual.lethal.length, 4);
  assert.ok(actual.lethal.slice(0, 3).every(text => /(?:LETHAL|击杀)! 1→0/.test(text)));
  assert.match(actual.forecast, locale === 'zh' ? /致命!.*反伤.*3→0/ : /Fatal!.*Thorns.*3→0/);
  if (dock) assert.equal(actual.dock, dock);
}

async function checkShop(locale, height, size) {
  await load(states.shop, locale);
  await bands('shop-browse', height);
  const cards = await geometry(locale, '.card-row [data-card-id]', 6, 107, 145);
  await geometry(locale, '.relic-row [data-card-id]', 2, 135, 64);
  await geometry(locale, '.action-row [data-card-id]', 2, 130, 44);
  const slots = await bounds('[data-shelf-slot]');
  const { cards: offers, relics } = buildViewModel(states.shop).shelf;
  for (const item of [offers[1], relics[0]]) {
    await tap(tile(item.id));
    await tap(target('merchant'));
    await until(id => Boolean(document.querySelector(`.sold[data-shelf-slot="${id}"]`)), item.id);
    assert.equal(await evaluate(id => document.querySelector(`.sold[data-shelf-slot="${id}"]`).matches('button,[tabindex],[data-card-id]'), item.id), false);
  }
  assert.ok(delta(slots, await bounds('[data-shelf-slot]')) <= 1);
  if (size === '390x700') await shot(`${locale}-shop-browse-${size}`);
  const merchant = await one(target('merchant')), pedestal = await one(target('pedestal'));
  assert.ok(merchant.height >= 56 && pedestal.height >= 56 && pedestal.left - merchant.right >= 6);
  await tap(tile('remove'));
  await tap(target('pedestal'));
  await bands('shop-remove', height);
  assert.ok(delta([merchant, pedestal], await bounds('.scene-target')) < 20);
  assert.equal(await evaluate(() => document.querySelector('.card-row [data-card-id]').dataset.cardId), curse.id);
  await checkPicker(locale, 'pedestal');
  await tap(tile(curse.id));
  await tap(target('pedestal'));
  await band('shop-browse');
  assert.equal((await save()).scene.removed, true);
  assert.equal((await save()).deck.some(card => card.id === curse.id), false);
  assert.ok(await evaluate(() => Boolean(document.querySelector('#game [data-target-id="pedestal"] .chip:not(.gold)'))));
  await tap(tile('leave-shop'));
  await tap(target('merchant'));
  await band('map');
  return cards;
}

async function checkPicker(locale, targetId) {
  await geometry(locale, '.card-row [data-card-id]', 6, 107, 145);
  const firstPage = await evaluate(() => [...document.querySelectorAll('.card-row [data-card-id]')].map(el => el.dataset.cardId));
  const row = await one('.action-row');
  assert.equal(row.height, 44);
  await tap(control('next'));
  const secondPage = await evaluate(() => [...document.querySelectorAll('.card-row [data-card-id]')].map(el => el.dataset.cardId));
  assert.ok(secondPage.length && secondPage.every(id => !firstPage.includes(id)));
  assert.equal(delta([row], [await one('.action-row')]), 0);
  await tap(tile(secondPage[0]));
  await tap(control('details'));
  const text = await evaluate(() => document.querySelector('.selected-card-detail').innerText);
  assert.match(text, targetId === 'pedestal' ? /Remove|移出|移除/ : /Upgrade|升级/);
  await close();
  assert.equal(await evaluate(id => document.querySelector(`[data-card-id="${id}"]`).ariaPressed, secondPage[0]), 'true');
  await tap(control('prev'));
}

async function checkScenes(locale, height, size) {
  await load(states.rest, locale);
  await bands('rest-choice', height);
  await tap(tile('smith'));
  await tap(target('campfire'));
  await bands('rest-smith', height);
  await checkPicker(locale, 'campfire');
  await tap(tile('cancel'));
  await tap(target('campfire'));
  await band('rest-choice');
  await load(states.event, locale);
  await bands('event', height);
  const fixed = await one(target('event'));
  await evaluate(zh => {
    const vignette = document.querySelector('.vignette');
    if (zh) vignette.querySelector('p').textContent = `${vignette.textContent.trim()} `.repeat(20);
    vignette.scrollTop = vignette.scrollHeight;
    if (!vignette.scrollTop) throw new Error('Expected a scrollable vignette');
  }, locale === 'zh');
  assert.equal(delta([fixed], [await one(target('event'))]), 0);
  await tap(tile('walk-on'));
  await tap(target('event'));
  await band('map');
  await load(states.map, locale);
  await bands('map', height);
  const graph = await one('.map-graph');
  const nodes = await bounds('.map-node');
  const rows = [...new Set(nodes.map(rect => center(rect).y))];
  assert.equal(rows.length, 7);
  assert.ok(graph.height >= 342 && nodes.every(rect => rect.height >= 44 && rect.width >= 65));
  assert.ok(rows.slice(1).every((y, i) => y - rows[i] >= 49));
  if (size === '390x700' && locale === 'zh') await shot(`${locale}-map-${size}`);
  await tap('[data-node-state="reachable"]');
  await band('combat');
  await load(states.treasure, locale);
  await bands('treasure', height);
  await tap(tile('open'));
  await tap(target('chest'));
  await bands('reward-treasure', height);
  const treasure = buildViewModel(states.opened, locale).reward.relic;
  assert.equal(await evaluate(() => document.querySelector('.relic-prize p').textContent), treasure.description);
  const single = await geometry(locale, '.hand .card', 1, 135, 100);
  assert.deepEqual(single, [200, 220]);
  await load(states.elite, locale);
  await tap(control('reward-relic'));
  assert.equal(await evaluate(() => document.querySelector('.drawer .relic-prize p').textContent), buildViewModel(states.elite, locale).reward.relic.description);
  await close();
  await load(states.defeat, locale);
  await bands('receipt', height);
  assert.ok(await evaluate(() => {
    const seed = document.querySelector('.receipt-seed');
    return seed.offsetHeight >= 35 && seed.scrollWidth <= seed.clientWidth + 1;
  }));
  await tap(tile('return-to-base'));
  await tap(target('base'));
  await band('base');
}

async function checkSetup(locale, width, height, size) {
  await load(states.base, locale);
  await bands('base', height);
  const classes = await rectangles();
  await tap(tile('embark-warrior'));
  await tap(control('details'));
  assert.match(await evaluate(() => document.querySelector('.selected-card-detail').innerText), /Starter deck|初始牌组/);
  await close();
  await tap(control('settings'));
  await tap('[data-setting="new"]');
  assert.equal(await evaluate(() => document.querySelector('.drawer').dataset.sheet), 'new-run');
  assert.equal(await evaluate(() => document.activeElement.id), 'seed');
  await evaluate(() => document.querySelector('#seed').select());
  await command('Input.insertText', { text: '123456789' });
  await dimensions(width, 350);
  await until(() => Math.round(visualViewport.height) === 350);
  assert.equal(delta(classes, await rectangles()), 0, 'The seed keyboard must not resize the class cards');
  assert.ok((await one('.drawer')).bottom < 350);
  await dimensions(width, height);
  await tap('.drawer [data-control="locale"]');
  assert.equal(await evaluate(() => document.querySelector('#seed').value), '123456789');
  await tap('.drawer [data-control="locale"]');
  if (size === '390x700' && locale === 'zh') await shot(`${locale}-base-setup-${size}`);
  await tap('.drawer [data-testid="close-drawer"]');
  assert.equal((await save()).seed, states.base.seed);
  assert.equal(await evaluate(() => document.querySelector('[data-card-id="embark-warrior"]').ariaPressed), 'false');
  await tap(control('settings'));
  await tap('[data-setting="new"]');
  assert.equal(await evaluate(() => document.querySelector('#seed').value), '123456789');
  await tap('[data-testid="new-run"]');
  await tap('[data-setting="confirm"]');
  await until(k => JSON.parse(JSON.parse(localStorage.getItem(k)).snapshot).seed === 123456789, SAVE_KEY);
  await band('base');
}

try {
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await command('Page.navigate', { url: browser.url });
  await until(() => Boolean(document.querySelector('#game .hand')));
  for (const [width, height] of [[390, 844], [390, 700], [350, 740]]) for (const locale of ['zh', 'en']) {
    const size = `${width}x${height}`;
    await dimensions(width, height);
    await load(states.combat, locale);
    const measuredBands = await bands('combat', height);
    const hand = await geometry(locale, '.hand .card', 5, 107, 160);
    const tiles = await bounds('.hand .card');
    assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.card-row')].map(row => row.childElementCount)), [3, 2]);
    assert.ok(Math.abs(tiles[3].left - tiles[0].left - (tiles[0].width + 6) / 2) < .1, JSON.stringify(tiles));
    assert.deepEqual((await bounds('.piles button')).map(r => [r.width, r.height]), [[44, 44], [44, 44], [44, 44]]);
    assert.equal(await evaluate(() => new Set([...document.querySelectorAll('.piles path')].map(path => path.getAttribute('d'))).size), 3);
    if (size === '390x700' || (size === '390x844' && locale === 'zh')) await shot(`${locale}-combat-5cards-${size}`);
    const unusable = tile(normal[2].id);
    await tap(unusable);
    assert.equal(await evaluate(() => Boolean(document.querySelector('dialog[open]'))), false);
    await tap(control('details'));
    assert.match(await evaluate(() => document.querySelector('.selected-card-detail').innerText), locale === 'zh' ? /不可打出/ : /Unplayable/);
    await close();
    assert.equal(await evaluate(sel => document.querySelector(sel).ariaPressed, unusable), 'true');
    await key('Escape');
    const topShift = await shifts(0);
    await load(states.combat, locale);
    const bottomShift = await shifts(1);
    await load(states.worst, locale);
    const dense = await checkWorst(locale, size);
    const shop = await checkShop(locale, height, size);
    await load(states.reward, locale);
    await bands('reward-draft', height);
    const draft = await geometry(locale, '.card-row .card', 3, 330, 100);
    assert.equal((await one('.action-row')).height, 44);
    if (size === '390x844') await shot(`${locale}-reward-landscape-${size}`);
    await load(states.blessing, locale);
    await bands('blessing', height);
    const blessings = await geometry(locale, '.card-row .card', 3, 330, 100);
    const special = buildViewModel(states.blessing, locale).cards.find(card => card.grantedCards);
    assert.ok(await evaluate((id, grant) => {
      const card = document.querySelector(`[data-card-id="${id}"]`);
      return card.querySelector('.card-grant').innerText === grant.name && card.querySelector('.card-rule').innerText.includes(grant.rules);
    }, special.id, special.grantedCards[0]));
    if (size === '390x700') await shot(`${locale}-blessing-landscape-${size}`);
    await checkScenes(locale, height, size);
    await checkSetup(locale, width, height, size);
    const format = values => values.map(n => n.toFixed(2)).join('×');
    console.log(`${locale} ${size}: HUD/stage/tray ${format(measuredBands)}; 5 ${format(hand)}, 10 ${format(dense)}, shop ${format(shop)}, ` +
      `draft ${format(draft)}, blessing ${format(blessings)}; max shift ${Math.max(topShift, bottomShift).toFixed(2)}px; all 4 gates passed.`);
  }

  await dimensions(390, 700);
  for (const locale of ['zh', 'en']) {
    await load(states.worst, locale);
    await evaluate(() => {
      const root = document.querySelector('#game');
      for (const [side, inset] of Object.entries({ top: 24, right: 12, bottom: 28, left: 12 })) root.style.setProperty(`--safe-${side}`, `${inset}px`);
    });
    await bands('combat', 648);
    await until(() => document.querySelector('.pager')?.dataset.pages === '2');
    assert.equal((await bounds('.hand .card')).length, 5);
    const first = await evaluate(() => document.querySelector('.hand .card').dataset.cardId);
    await tap(control('next'));
    assert.equal((await bounds('.hand .card')).length, 5);
    assert.notEqual(await evaluate(() => document.querySelector('.hand .card').dataset.cardId), first);
    const card = center(await one(tile(worst[7].id)));
    const enemy = center(await one(target('enemy-2')));
    await monitorWrites();
    await touch('Start', card);
    await touch('Move', enemy);
    await until(() => Boolean(document.querySelector('[data-card-state="armed"]')));
    await dimensions(390, 844);
    await until(() => !document.querySelector('[data-card-state="armed"]'));
    await touch('End');
    assert.equal(await evaluate(() => window.gameWrites), 0, 'Viewport changes must cancel the captured play');
    assert.equal((await save()).combat.hand.length, 10);
    await dimensions(390, 700);
  }
  assert.deepEqual(browser.errors, []);
  console.log('Safe-area proportional bands, fallback paging, resize cancellation and simulated seed keyboard passed; zero Chromium errors.');
} finally {
  await browser.close();
}
