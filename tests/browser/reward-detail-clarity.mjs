// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/reward-detail-clarity.mjs [--audit-only /external/screenshots]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { customCache, customStock, dispatchCustom } from '../../src/engine/custom-run.js';
import { quoteReturn, towerStock } from '../../src/engine/tower-run.js';
import { createEra, eraReward, eraStock } from '../../src/engine/world-era.js';
import { serializeEra } from '../../src/engine/world-era-serialize.js';
import { sealTowerLedgerPages } from '../../src/engine/tower-serialize.js';
import { CUSTOM_SAVE_KEY, customCodec } from '../../src/ui/custom-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { towerPageKey, worldsTowerCodec } from '../../src/ui/tower-storage.js';
import { embark as embarkAct2, readyForAct2, until as untilAct2 } from '../fixtures/tower-act2-policy.js';
import { bell, poolFor, root, start as sandboxStart, until as sandboxUntil, verdict } from '../fixtures/sandbox-policy.js';
import { at, embark, recall, start, until } from '../fixtures/tower-policy.js';
import { eraAction, step as eraStep } from '../fixtures/world-era-policy.js';
import { openChromium } from './chromium.mjs';
import { closeModal, control, encode, install, modal, monitor, navigate, openPortal, press, raw, ready, reload, saved, text, viewport, waitModal, writes } from './worlds.mjs';

const clock = performance.now();
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const audit = process.argv[2] === '--audit-only';
const dir = audit ? resolve(process.argv[3]) : null;
const head = audit ? git('rev-parse', 'HEAD') : null;
const tree = audit ? git('rev-parse', 'HEAD^{tree}') : null;
if (dir) {
  const checkout = await realpath(git('rev-parse', '--show-toplevel'));
  assert.ok(relative(checkout, dir).startsWith('../'), 'Screenshot output belongs outside the checkout');
  await mkdir(dir, { recursive: true });
  assert.ok(relative(checkout, await realpath(dir)).startsWith('../'));
  assert.equal(git('status', '--short'), '', 'Capture from a clean commit');
}
const pngs = [];
const sizeCases = [[350, 740], [360, 640], [390, 844]];
const timing = lang => lang === 'zh-CN' ? /每场战斗开始时|每回合开始时|每回合结束时|每场战斗首次/ :
  /Start of combat|Start of each turn|End of each turn|First .*each combat/;
const kiln = 'era/f21-1/normal/slag-runner-patrol';
const marsh = 'era/f22-1/normal/mire-leech-nest';
const seam = 'tower/act3:f27/normal/seam-walk/base';
const anvil = 'tower/kiln:year10/normal/slag-runner-patrol/depth';
const sandbox = (seed, normal) => sandboxStart(seed, { pool: poolFor(bell, { normal }), lab: verdict });
const toCache = state => sandboxUntil(state, s => s.scene.kind === 'reward');
const toShop = state => sandboxUntil(state, s => s.scene.kind === 'shop');
const op = (state, kind, id) => dispatchCustom(state, [kind, id]);
const cache = toCache(sandbox(1, [kiln]));
const draft = op(cache, 'cache', null);
const shop = toShop(op(cache, 'cache', 'signal-eye'));
const lateCache = toCache(sandbox(9, [root, seam]));
const lateShop = toShop(op(lateCache, 'cache', 'cork-bracer'));
const lateItems = op(lateShop, 'buy', 'relic-b');
const names = sandboxUntil(sandboxStart(5, {
  pool: poolFor(bell, { normal: [seam], elite: ['tower/act3:f27/elite/dawn-counter/base'] }), lab: verdict,
}), s => s.scene.kind === 'shop', {}, s => s.scene.kind === 'map' && s.scene.r === 2 ? ['node', 2, 1] : null);
const marshItems = op(toCache(sandbox(0, [marsh])), 'cache', 'mirror-bead');
const act2Items = op(toCache(sandbox(1, [root, seam])), 'cache', 'bud-rattle');
const thin = op(toCache(sandbox(2, [anvil])), 'cache', 'thin-anvil-plate');
const thinAndNames = sandboxUntil(sandboxStart(38, {
  pool: poolFor(bell, { normal: [anvil, seam, root], elite: ['tower/act3:f27/elite/dawn-counter/base'] }), lab: verdict,
}), s => s.scene.kind === 'shop', {}, s => s.scene.kind === 'map' && s.scene.r === 2 ? ['node', 2, 1] :
  s.scene.cache?.includes('thin-anvil-plate') ? ['cache', 'thin-anvil-plate'] : null);
const storyCamp = readyForAct2(0, 'warrior');
const storyDraft = untilAct2(embarkAct2(storyCamp, 'act2:f24', {}, 'commission'), s => at(s, 'reward', 2));
const storyShop = until(embark(start(11), 'tower:21', { principal: 50 }), s => at(s, 'shop'));
const spoilReward = until(embark(start(0), 'tower:21', { principal: 18 }), s => at(s, 'reward') &&
  s.activeLeg.scheduledWinsThisLeg === 3, { elite: true });
const spoil = quoteReturn(spoilReward).eligibleSpoils.find(spoil => spoil.relicId === 'warning-coil');
const stocked = recall(spoilReward, { keptIds: [spoil.id] });
const clear = until(embark(start(0), 'f21-3', { principal: 50 }, 'commission'), s => at(s, 'clear'), { deliver: true });

let eraShop = createEra({ seed: 1 });
let eraDraft;
for (let n = 0; n < 120 && !eraStock(eraShop).length; n++) {
  if (eraShop.scene.kind === 'reward') eraDraft ??= eraShop;
  eraShop = eraStep(eraShop, eraAction(eraShop));
}
assert.ok(eraDraft && eraStock(eraShop).length);

const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium');
const story = await browser.newPage();
const click = (p, id) => press(p, control(id));
const customSaved = async () => customCodec.decode(await raw(browser, CUSTOM_SAVE_KEY)).run.state;
async function loadCustom(state, lang) {
  const bytes = customCodec.encode(state);
  await browser.evaluate((key, bytes, localeKey, lang) => {
    localStorage.setItem(key, bytes);
    localStorage.setItem(localeKey, lang);
    history.replaceState(null, '', location.pathname);
  }, CUSTOM_SAVE_KEY, bytes, LOCALE_KEY, lang);
  await reload(browser, state.scene.kind);
  assert.equal(await raw(browser, CUSTOM_SAVE_KEY), bytes);
  assert.deepEqual(await writes(browser), []);
}
async function loadStory(state, lang, phase) {
  const { state: sealed, sealedPages } = sealTowerLedgerPages(state);
  const pages = Object.fromEntries(sealedPages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
  const bytes = worldsTowerCodec({ getItem: key => pages[key] ?? null }).encode(sealed);
  await install(story, bytes, lang);
  await story.evaluate(pages => {
    for (const [key, value] of Object.entries(pages)) localStorage.setItem(key, value);
  }, pages);
  await reload(story, phase);
  assert.equal(await raw(story), bytes);
  assert.deepEqual(await writes(story), []);
}
async function screenshot(page, state, cell) {
  if (!dir) return;
  await page.evaluate(() => document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
  const path = join(dir, `${state}-${cell}.png`);
  await page.shot(path);
  pngs.push(path);
}
let maxShift = 0;
const boardBoxes = page => page.evaluate(() => [...document.querySelectorAll('.bands button, .bands .stage, .bands .hud')].map(node => {
  const r = node.getBoundingClientRect();
  return [r.x, r.y, r.width, r.height];
}));
async function openDetail(page, id, sheet, key) {
  const selector = control(id);
  const bytes = await raw(page, key), before = await writes(page);
  const point = await page.evaluate(selector => {
    const node = document.querySelector(selector);
    node.scrollIntoView({ block: 'nearest' });
    const r = node.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, selector);
  const boxes = await boardBoxes(page);
  await page.command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  const held = await boardBoxes(page);
  assert.equal(held.length, boxes.length);
  for (const [i, box] of held.entries()) {
    maxShift = Math.max(maxShift, ...box.map((edge, j) => Math.abs(edge - boxes[i][j])));
  }
  assert.equal(maxShift, 0, 'Pre-release layout shift in CSS px');
  await page.command('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await waitModal(page);
  assert.equal(await page.evaluate(selector => document.querySelector(selector).dataset.sheet, modal), sheet);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.control), 'close-sheet');
  assert.deepEqual(await writes(page), before);
  assert.equal(await raw(page, key), bytes);
  assert.deepEqual(await page.evaluate(selector => {
    const dialog = document.querySelector(selector);
    const content = dialog.querySelector('.drawer-content');
    const footer = dialog.querySelector('footer');
    const overflow = [...dialog.querySelectorAll('.reward-detail :is(section, p, div, ul, dl, dt, dd), footer button')]
      .filter(node => node.clientWidth && node.scrollWidth > node.clientWidth + 1).map(node => node.className || node.tagName);
    if (dialog.scrollWidth > dialog.clientWidth + 1 || content.scrollWidth > content.clientWidth + 1) overflow.push('drawer');
    if (footer.getBoundingClientRect().bottom > innerHeight) overflow.push('footer');
    return overflow;
  }, modal), [], 'Detail fits horizontally and keeps the footer visible');
  return async () => {
    await closeModal(page);
    await page.until(selector => document.activeElement.matches(selector), selector);
    assert.deepEqual(await writes(page), before);
    assert.equal(await raw(page, key), bytes);
  };
}

async function inspectInventory(state, ids, lang, capture) {
  await loadCustom(state, lang);
  await click(browser, 'items');
  const inspector = '.inspector[open]';
  await browser.until(selector => !!document.querySelector(selector), inspector);
  if (capture) await capture();
  for (const id of ids) {
    const tile = `${inspector} [data-inspector-stack*='"${id}"']`;
    assert.match(await text(browser, `${tile} .inspector-timings`), timing(lang));
    if (!audit) {
      await press(browser, tile);
      assert.match(await text(browser, `${inspector} .inspector-hook`), timing(lang));
      await press(browser, `${inspector} [data-inspector-action="back"]`);
    }
  }
  assert.deepEqual(await writes(browser), []);
}

async function checkEra(lang) {
  const load = async (state, phase) => {
    await install(story, encode(serializeEra(state)), lang);
    await reload(story, phase);
    assert.deepEqual(await writes(story), []);
  };
  await load(eraDraft, 'reward');
  const id = eraReward(eraDraft)[0];
  const cancel = await openDetail(story, id, 'draft');
  await cancel();
  await openDetail(story, id, 'draft');
  await click(story, 'confirm-verb'); await ready(story, 'map');
  assert.equal((await saved(story)).deck.at(-1).cardId, id);

  await load(eraShop, 'node');
  for (const [group, slot, kind] of [['cards', 'class-card', 'card'], ['goods', 'good', 'cargo'], ['relics', 'relic-b', 'relic']]) {
    await click(story, group);
    const cancel = await openDetail(story, `buy-${slot}`, 'buy');
    assert.ok(await text(story, `${modal} .reward-price`));
    if (kind === 'card') assert.ok(await text(story, `${modal} .reward-energy`));
    if (kind === 'cargo') assert.ok(await text(story, `${modal} .reward-detail > p`));
    if (kind === 'relic') assert.match(await text(story, `${modal} .reward-detail`), timing(lang));
    await cancel();
    if (kind !== 'relic') await click(story, 'back');
  }
  await openDetail(story, 'buy-relic-b', 'buy');
  await click(story, 'confirm-verb'); await ready(story, 'node');
  assert.ok((await saved(story)).items.includes('lodged-rivet'));
}

try {
  await monitor(browser); await monitor(story);
  await navigate(browser, '/custom.html'); await ready(browser);
  await navigate(story, '/worlds.html#camp'); await ready(story);
  for (const [width, height] of sizeCases) for (const lang of ['zh-CN', 'en']) {
    const cell = `${width}x${height}-${lang}`;
    const capture = (name, page = browser) => screenshot(page, name, cell);
    await viewport(browser, width, height); await viewport(story, width, height);
    await loadCustom(cache, lang);
    for (const id of customCache(cache)) assert.match(await text(browser, control(`cache-${id}`)), timing(lang));
    await capture('01-sandbox-cache-list');
    const cancelCache = await openDetail(browser, 'cache-signal-eye', 'cache-confirm', CUSTOM_SAVE_KEY);
    assert.match(await text(browser, `${modal} .reward-detail`), timing(lang));
    assert.match(await text(browser, `${modal} .reward-glossary`), lang === 'en' ? /Weak.*25%/s : /虚弱.*25%/s);
    await capture('02-sandbox-cache-confirm');
    await cancelCache();
    if (!audit) {
      await openDetail(browser, 'cache-spark-file', 'cache-confirm', CUSTOM_SAVE_KEY);
      await click(browser, 'confirm-custom'); await browser.settled();
      assert.deepEqual(await customSaved(), op(cache, 'cache', 'spark-file'));
    }

    await loadCustom(shop, lang);
    const relic = customStock(shop).find(offer => offer.id === 'pressure-tooth');
    const cancelBuy = await openDetail(browser, `buy-${relic.slot}`, 'buy-confirm', CUSTOM_SAVE_KEY);
    assert.match(await text(browser, `${modal} .reward-detail`), timing(lang));
    assert.match(await text(browser, `${modal} .reward-glossary`), /Strength|力量/);
    assert.match(await text(browser, `${modal} .reward-price`), new RegExp(lang === 'en' ?
      `${relic.price}G.*${shop.gold - relic.price}G left` : `${relic.price} 金币.*剩余 ${shop.gold - relic.price} 金币`, 's'));
    await capture('03-sandbox-shop-confirm');
    await cancelBuy();
    if (!audit) {
      const cardOffer = customStock(shop).find(offer => offer.id === 'lv-stay');
      const cancelCard = await openDetail(browser, `buy-${cardOffer.slot}`, 'buy-confirm', CUSTOM_SAVE_KEY);
      assert.match(await text(browser, `${modal} .reward-glossary`), /Doom|厄运/);
      await cancelCard();
      await openDetail(browser, `buy-${relic.slot}`, 'buy-confirm', CUSTOM_SAVE_KEY);
      await click(browser, 'confirm-custom'); await browser.settled();
      assert.deepEqual(await customSaved(), op(shop, 'buy', relic.slot));
    }

    if (audit) await loadCustom(draft, lang);
    else {
      await loadCustom(cache, lang);
      await click(browser, 'skip-cache'); await browser.settled();
      assert.deepEqual(await customSaved(), draft);
    }
    const cancelDraft = await openDetail(browser, 'draft-lv-writ', 'draft-confirm', CUSTOM_SAVE_KEY);
    assert.match(await text(browser, `${modal} .reward-energy`), /1 (Energy|能量)/);
    assert.match(await text(browser, `${modal} .origin-pill`), /Verdict|裁决/);
    assert.match(await text(browser, `${modal} .reward-glossary`), /Doom|厄运/);
    await capture('04-sandbox-draft-confirm');
    await cancelDraft();
    if (!audit) {
      await openDetail(browser, 'draft-lv-writ', 'draft-confirm', CUSTOM_SAVE_KEY);
      await click(browser, 'confirm-custom'); await ready(browser, 'map');
      assert.deepEqual(await customSaved(), op(draft, 'draft', 'lv-writ'));
      await loadCustom(draft, lang); await click(browser, 'skip-draft'); await ready(browser, 'map');
      assert.deepEqual(await customSaved(), op(draft, 'draft', null));
    }

    await loadStory(storyDraft, lang, 'reward');
    const cancelStoryDraft = await openDetail(story, 'dew-reservoir', 'draft');
    assert.match(await text(story, `${modal} .reward-glossary`), /Energized|储能/);
    assert.match(await text(story, `${modal} .origin-pill`), /Tide & Root|潮汐与古根/);
    await capture('05-story-draft-confirm', story);
    await cancelStoryDraft();
    if (!audit) {
      await openDetail(story, 'dew-reservoir', 'draft');
      await click(story, 'confirm-verb'); await ready(story, 'map');
      assert.equal((await saved(story)).activeLeg.deck.at(-1).cardId, 'dew-reservoir');
      await loadStory(storyDraft, lang, 'reward');
      await click(story, 'skip-draft'); await ready(story, 'map');
      assert.equal((await saved(story)).activeLeg.deck.length, storyDraft.activeLeg.deck.length);
    }

    await loadStory(storyShop, lang, 'node');
    await click(story, 'relics');
    const storyOffer = towerStock(storyShop).find(offer => offer.id === 'pressure-tooth');
    const cancelStoryBuy = await openDetail(story, `buy-${storyOffer.slot}`, 'buy');
    assert.match(await text(story, `${modal} .reward-detail`), timing(lang));
    assert.match(await text(story, `${modal} .reward-glossary`), /Strength|力量/);
    assert.match(await text(story, `${modal} .reward-price`), /119G left|剩余 119 金币/);
    await capture('06-story-shop-confirm', story);
    await cancelStoryBuy();
    if (!audit) {
      await openDetail(story, `buy-${storyOffer.slot}`, 'buy');
      await click(story, 'confirm-verb'); await ready(story, 'node');
      assert.ok((await saved(story)).activeLeg.combatItems.includes(storyOffer.id));
    }

    await loadStory(stocked, lang, 'base');
    await openPortal(story); await click(story, 'hamlet-destination-tower:21'); await waitModal(story);
    assert.match(await text(story, `${modal} input[name="relicIds"] ~ span small`), timing(lang));
    await capture('07-story-f20-loadout-relics', story);
    if (!audit) {
      await closeModal(story);
      await navigate(story, '/worlds.html#camp'); await ready(story, 'base');
      await click(story, 'hamlet-vault'); await waitModal(story);
      assert.match(await text(story, '[data-vault-group="vaultRelics"]'), timing(lang));
      await loadStory(clear, lang, 'reward');
      await click(story, 'hamlet-recall'); await waitModal(story);
      for (const id of quoteReturn(clear).commissionRelics) {
        assert.match(await text(story, `${modal} input[name="commissionRelicId"][value="${id}"] ~ span small`), timing(lang));
      }
      assert.deepEqual(await writes(story), []);
    }

    const captureInspector = () => capture('08-inspector-relics-timing');
    if (!audit || width === 390) {
      await inspectInventory(lateItems, ['cork-bracer', 'twin-chamber-pod'], lang, width === 390 ? captureInspector : null);
    }
    if (width !== 390) await inspectInventory(thinAndNames, ['thin-anvil-plate', 'names-in-brass'], lang, captureInspector);
    if (!audit && width === 390) {
      await checkEra(lang);
      await inspectInventory(names, ['cork-bracer', 'names-in-brass'], lang);
      await inspectInventory(op(cache, 'cache', 'signal-eye'), ['signal-eye'], lang);
      await inspectInventory(marshItems, ['mirror-bead'], lang);
      await inspectInventory(act2Items, ['bud-rattle'], lang);
      await inspectInventory(thin, ['thin-anvil-plate'], lang);
    }
    console.log(`Passed ${cell}`);
  }
  assert.deepEqual([...browser.errors, ...story.errors], []);
  if (dir) {
    assert.equal(new Set(pngs).size, 48);
    assert.equal(git('rev-parse', 'HEAD'), head, 'HEAD changed during screenshot capture');
    assert.equal(git('status', '--short'), '', 'Worktree changed during screenshot capture');
    await writeFile(join(dir, 'paths.txt'), [`HEAD ${head}`, `Tree ${tree}`, ...pngs, ''].join('\n'));
  }
  console.log(`Reward Detail Clarity passed all six viewport/locale cases in ${((performance.now() - clock) / 1000).toFixed(2)}s. Pre-release shift ${maxShift.toFixed(2)}px. ${pngs.length} PNGs.`);
} finally {
  await browser.close();
}
