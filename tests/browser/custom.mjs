// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/custom.mjs [/external/screenshots]
import assert from 'node:assert/strict';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { card, closeModal, control, encode, install, modal, monitor, navigate, press, raw, ready, reload,
  assertSandbox, closePortal, openSandbox, shots, target, text, viewport, waitModal, watch, writes } from './worlds.mjs';
import { at, boxRoute, choice, customPolicy, dealtRows, districtMix, door, generationMix, halfClaspFight, held,
  inHand, jamFight, mixedRival, start, until } from '../fixtures/custom-policy.js';
import { createEra, dispatchWorldsV5, resolveEraVerb } from '../../src/engine/world-era.js';
import { serializeEra } from '../../src/engine/world-era-serialize.js';
import { resolveFloorCard } from '../../src/engine/floor-pack-deal.js';
import { customCache, currentCustomEvent, customQuotes, dispatchCustom, resolveCustomOp } from '../../src/engine/custom-run.js';
import { CUSTOM_SAVE_KEY as KEY, customCodec } from '../../src/ui/custom-storage.js';
import { KILN_SAVE_KEY } from '../../src/ui/kiln-storage.js';
import { LOCALE_KEY, translator } from '../../src/ui/i18n.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { WORLDS_SAVE_KEY } from '../../src/ui/worlds-era-storage.js';
import { eraUpgrade } from '../../src/engine/pack-event-plan.js';
import { campReturnHref } from '../../src/ui/portal-routes.js';
import { FREQUENCY_JAM } from '../../src/worlds/era-items.js';

const customRaw = p => raw(p, KEY);
const saved = async p => customCodec.decode(await customRaw(p)).run.state;
const phase = kind => kind === 'fight' ? 'combat' : kind;
const confirm = async p => { await waitModal(p); await press(p, `${modal} ${control('confirm-custom')}`); await p.settled(); };
const unrelated = [WORLDS_SAVE_KEY, SAVE_KEY, KILN_SAVE_KEY, LOCALE_KEY];
const baseline = p => Promise.all(unrelated.map(key => raw(p, key)));
const clearWrites = p => p.evaluate(() => { window.writes = []; });
async function setCustom(p, bytes) {
  await p.evaluate((key, value) => value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value), KEY, bytes);
}
const story = createEra({ seed: 49, campaignId: 'custom-browser-story' });
const storyBytes = encode(serializeEra(dispatchWorldsV5(story, resolveEraVerb(story, 'travel', 'kiln').command)));
const settings = async p => { await p.tap(control('settings')); await waitModal(p); };
const sheetPack = async p => { await p.tap(`${modal} ${control('floor-pack')}`); await waitModal(p); };

const linkInfo = (p, scope) => p.evaluate(scope => [...document.querySelectorAll(`${scope} a`)].map(a => ({ href: a.getAttribute('href'),
  local: new URL(a.getAttribute('href'), `${location.origin}/sgstory/`).pathname, current: a.getAttribute('aria-current'), text: a.textContent.trim() })), scope);
const readyReceipt = (p, state) => p.until(href => location.hash === new URL(href, location.href).hash &&
  !!document.querySelector('[data-portal-camp] .camp-status'), campReturnHref(state.runId, state.revision));
const fit = async p => assert.deepEqual(await p.evaluate(() => [document.documentElement.scrollWidth - innerWidth,
  document.querySelector('#game').scrollWidth - document.querySelector('#game').clientWidth]), [0, 0]);
const rects = (p, selector) => p.evaluate(selector => [...document.querySelectorAll(selector)].map(el => {
  const r = el.getBoundingClientRect();
  return [r.left, r.top, r.right, r.bottom, r.width, r.height];
}), selector);
const reachPack = (p, id) => press(p, control(`pack-${id}`));
async function seedInput(p, seed) {
  await p.evaluate(value => { const input = document.querySelector('#custom-seed'); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }, String(seed));
}
async function noSpoilers(p, state, scope = '.bands') {
  const dom = await p.evaluate(scope => document.querySelector(scope).outerHTML, scope);
  for (const node of dealtRows(state).flat()) {
    if (node.type !== 'event' || state.route.includes(node.id)) continue;
    assert.ok(!dom.includes(node.card.eventId), `Unseen ID in ${scope}: ${node.card.eventId}`);
    const event = resolveFloorCard(node.card);
    for (const title of Object.values(event.title)) assert.ok(!dom.includes(title), `Unseen title in ${scope}: ${title}`);
  }
}
async function packSheet(p, locale, state, capture, label) {
  await p.tap(control('floor-pack')); await waitModal(p);
  assert.equal(await text(p, `${modal} h2`), locale === 'zh-CN' ? '本层卡池' : 'Floor Pack');
  assert.match(await text(p, `${modal} .floor-pack-summary`), locale === 'zh-CN' ? /岔路/ : /Normal \/ Elite forks/);
  await noSpoilers(p, state, modal);
  await capture(label);
  await closeModal(p);
}
async function draftLayout(p, width, height, locale) {
  const layout = await p.evaluate(async () => {
    const band = document.querySelector('[data-band="custom-reward"]');
    const hand = band.querySelector('.worlds-hand');
    const nav = band.querySelector('.worlds-fixed');
    await document.fonts.ready;
    await Promise.all([...hand.querySelectorAll('img')].map(img => img.decode()));
    const rect = el => el.getBoundingClientRect();
    const navRect = rect(nav);
    const contains = (outer, inner) => inner.width > 0 && inner.height > 0 &&
      inner.left >= outer.left - 1 && inner.right <= outer.right + 1 &&
      inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1;
    const cards = [...hand.querySelectorAll('.card')].map(card => {
      const face = card.querySelector('.card-face'), visual = face.querySelector('.card-visual');
      const art = visual.querySelector('.art'), copy = face.querySelector('.card-copy');
      const rule = copy.querySelector('.card-rule');
      const bounds = rect(card), faceRect = rect(face);
      const { display, flexDirection } = getComputedStyle(face);
      const clipped = [face, visual, art, copy, rule].filter(el =>
        el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1 ||
        !contains(rect(el.parentElement), rect(el))).map(el => el.className);
      if (!contains(rect(art), rect(art.querySelector('img') ?? art.querySelector('.emblem')))) clipped.push('art content');
      if (rect(visual).bottom > rect(copy).top) clipped.push('art overlaps copy');
      // Text can extend past its box even when the containing element fits.
      const range = document.createRange();
      for (const label of copy.children) {
        range.selectNodeContents(label);
        const lines = [...range.getClientRects()];
        if (!lines.length || !lines.every(line => contains(faceRect, line))) clipped.push(label.className);
      }
      return { id: card.dataset.control, display, flexDirection, height: bounds.height, bottom: bounds.bottom,
        copyRatio: rect(copy).width / bounds.width, clipped, fits: card.scrollHeight <= card.clientHeight + 1 };
    });
    return { viewport: [innerWidth, innerHeight, document.documentElement.lang], handHeight: rect(hand).height,
      nav: { top: navRect.top, bottom: navRect.bottom, height: navRect.height, buttons: [...nav.querySelectorAll('button')].map(b => b.dataset.control) }, cards };
  });
  const label = `${width}x${height}-${locale}`;
  assert.deepEqual(layout.viewport, [width, height, locale], label);
  assert.equal(layout.cards.length, 3, label);
  assert.equal(layout.handHeight, 198, label);
  assert.deepEqual(layout.nav.buttons, ['skip-draft', 'floor-pack'], label);
  assert.equal(layout.nav.height, 44, label);
  assert.ok(layout.nav.bottom <= height, `${label}: nav below viewport`);
  for (const card of layout.cards) {
    const context = `${label} ${card.id}`;
    assert.deepEqual([card.display, card.flexDirection], ['flex', 'column'], context);
    assert.equal(card.height, 198, context);
    assert.ok(card.copyRatio >= .75, `${context}: copy uses only ${card.copyRatio} of card width`);
    assert.ok(card.bottom <= layout.nav.top, `${context}: card overlaps draft nav`);
    assert.ok(card.fits, `${context}: card scrolls vertically`);
    assert.deepEqual(card.clipped, [], `${context}: card content clips`);
  }
  await fit(p);
}
async function inspectDraft(p, width, height, locale, screenshot) {
  const bytes = await customRaw(p);
  await draftLayout(p, width, height, locale);
  await screenshot.capture(p, `${width}x${height}-${locale}-custom-reward`);
  await p.tap(control('floor-pack')); await waitModal(p); await closeModal(p);
  assert.deepEqual(await writes(p), [], 'Draft and Floor Pack inspection must not write');
  await reload(p, 'reward');
  await draftLayout(p, width, height, locale);
  assert.deepEqual(await writes(p), [], 'Reloading a draft must not write');
  assert.equal(await customRaw(p), bytes);
}
async function pageCard(p, id) {
  const selector = card(id);
  for (let i = 0; i < 4; i++) {
    if (await p.evaluate(selector => !!document.querySelector(selector), selector)) return selector;
    const next = await p.evaluate(() => !!document.querySelector('[data-control="next"]:enabled'));
    await press(p, control(next ? 'next' : 'prev'));
  }
  assert.fail(`Card ${id} missing`);
}
async function act(p, state, op) {
  const [verb, value, targetId, selection] = op;
  switch (verb) {
    case 'node': await press(p, control(`node-${value}-${targetId}`)); break;
    case 'buy': await press(p, control(`buy-${value}`)); break;
    case 'end': await press(p, control('end-turn')); break;
    case 'play': {
      const instance = state.scene.combat.hand.find(c => c.id === value);
      const definition = state.scene.combat.cards.find(def => def.id === instance.cardId);
      const id = targetId ?? (definition.targetMode === 'all-enemies' ? state.scene.combat.enemies.find(c => c.hp > 0).id : 'player');
      const tile = await pageCard(p, value);
      await p.evaluate((tile, dest) => { document.querySelector(tile).click(); document.querySelector(dest).click(); }, tile, target(id));
      break;
    }
    case 'attack': await press(p, card('attack')); await press(p, target(value)); await confirm(p); break;
    case 'choice': {
      if (await p.evaluate(s => !!document.querySelector(s), control('event-choices'))) await press(p, control('event-choices'));
      await press(p, control(value));
      if (selection?.give) {
        const relic = state.items.indexOf(selection.give);
        assert.equal(relic, 0, 'The witnessed first-cache sacrifice is the only held relic');
        await press(p, control('pick-0'));
      }
      await confirm(p); break;
    }
    case 'cache': case 'draft': await press(p, control(value == null ? `skip-${verb}` : `${verb}-${value}`)); break;
    case 'rest':
      if (value == null) await press(p, control('heal'));
      else {
        const eligible = state.deck.filter(card => eraUpgrade(state, card.id));
        await press(p, control('upgrade'));
        await press(p, control(`pick-${eligible.findIndex(card => card.id === value)}`));
      }
      await confirm(p); break;
    case 'pass': case 'deliver': await press(p, control(verb)); await confirm(p); break;
    default: assert.fail(`No UI helper for ${verb}`);
  }
  const next = dispatchCustom(state, op);
  if (next.scene.kind === 'result') await readyReceipt(p, next);
  else await ready(p, phase(next.scene.kind));
  assert.equal((await saved(p)).revision, next.revision, `${JSON.stringify(op)} did not publish`);
  return next;
}
async function playTo(p, state, stop, options) {
  for (let i = 0; i < 450 && !stop(state); i++) {
    assert.notEqual(state.scene.kind, 'result');
    state = await act(p, state, customPolicy(state, options));
  }
  assert.ok(stop(state));
  assert.deepEqual(await saved(p), state);
  return state;
}
const touch = (p, type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
const point = (p, selector) => p.evaluate(selector => {
  const r = document.querySelector(selector).getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}, selector);
async function aim(p, state, capture, locale) {
  const aimId = state.scene.combat.enemies.find(foe => foe.hp > 0).id;
  const { id } = state.scene.combat.hand.find(inst => inst.cardId === 'strike' && resolveCustomOp(state, ['play', inst.id, aimId]).allowed);
  const op = ['play', id, aimId];
  const tile = await pageCard(p, id);
  const hit = target(aimId);
  const board = '[data-testid="hud"], [data-testid="stage"], [data-testid="hand"], [data-testid="tray-toolbar"], [data-testid="worlds-forecast"], [data-testid="worlds-arrival"], .actor, .hand .card';
  const before = await rects(p, board);
  const heights = await rects(p, '[data-testid="worlds-arrival"], [data-testid="worlds-forecast"], [data-testid="hand"], [data-testid="tray-toolbar"]');
  assert.deepEqual(heights.map(r => r[5]), [32, 92, 44, 150]);
  const bytes = await customRaw(p);
  await clearWrites(p);
  const startPoint = await point(p, tile), endPoint = await point(p, hit);
  // Keyboard selection + Escape and physical touch selection + Escape are both read-only.
  await p.evaluate(s => document.querySelector(s).focus(), tile); await p.key('Enter', 13);
  assert.equal(await p.evaluate(s => document.querySelector(s).getAttribute('aria-pressed'), tile), 'true');
  await p.key('Escape');
  await p.tap(tile); await p.key('Escape');
  const move = async () => {
    await touch(p, 'touchStart', startPoint);
    await touch(p, 'touchMove', { x: startPoint.x, y: startPoint.y - 35 });
    assert.deepEqual(await rects(p, board), before);
    await touch(p, 'touchMove', endPoint);
    await p.until(() => document.querySelector('.targeting-arrow').style.visibility === 'visible');
    assert.deepEqual(await rects(p, board), before, 'literal 0px aiming delta across all unrounded edges');
    assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.targeting-arrow .arrow-curve')).stroke), 'rgb(255, 219, 133)');
    assert.equal(await customRaw(p), bytes);
    assert.deepEqual(await writes(p), []);
  };
  await move(); await capture('aim');
  await touch(p, 'touchCancel');
  assert.equal(await customRaw(p), bytes); assert.deepEqual(await writes(p), []);
  await move(); await touch(p, 'touchEnd');
  const next = dispatchCustom(state, op);
  await ready(p, phase(next.scene.kind));
  assert.deepEqual(await saved(p), next);

  const again = next.scene.combat.hand.find(inst => inst.cardId === 'strike' && resolveCustomOp(next, ['play', inst.id, aimId]).allowed);
  assert.ok(again);
  const a = await pageCard(p, again.id);
  const afterDrag = await customRaw(p);
  const keyboard = async selector => {
    await p.evaluate(s => document.querySelector(s).focus(), selector);
    await p.key('Enter', 13);
  };
  const activate = locale === 'en' ? keyboard : selector => p.tap(selector);
  await activate(a);
  assert.equal(await customRaw(p), afterDrag, 'Selecting a card alone cannot commit');
  await activate(hit);
  await ready(p, 'combat');
  const after = dispatchCustom(next, ['play', again.id, aimId]);
  assert.deepEqual(await saved(p), after);
  return after;
}
async function oneLineMicro(p, id, expected) {
  const layout = await p.evaluate(id => {
    const tile = document.querySelector(`[data-control="${id}"]`);
    const micro = tile.querySelector('.card-micro');
    const face = tile.querySelector('.card-face').getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(micro);
    const lines = [...range.getClientRects()];
    return { text: micro.textContent, count: lines.length, fits: lines.every(line =>
      line.left >= face.left && line.right <= face.right && line.top >= face.top && line.bottom <= face.bottom) };
  }, id);
  assert.deepEqual(layout, { text: expected, count: 1, fits: true });
}

async function discover(p, verb, id) {
  await p.tap(card(verb)); await p.tap(target(id)); await waitModal(p);
  assert.ok(await text(p, `${modal} .climb-reader`));
  await closeModal(p);
}

const browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { touchPoints: 2 });
const screenshot = await shots('entry');
const clock = performance.now();
try {
  watch(browser); await monitor(browser); await navigate(browser, '/');
  await browser.until(() => !!document.querySelector('[data-portal-camp]'));
  for (const [width, height] of [[350, 740], [360, 640], [390, 844]]) for (const locale of ['en', 'zh-CN']) {
    const p = browser;
    const capture = label => screenshot.capture(p, `${width}x${height}-${locale}-${label}`);
    await viewport(p, width, height);
    await install(p, storyBytes, locale);
    await setCustom(p, null);
    const slots = await baseline(p);
    for (const path of ['/', '/index.html']) {
      await navigate(p, path);
      await p.until(() => location.pathname === '/worlds.html' && location.hash === '#camp' && !!document.querySelector('[data-portal-camp]'));
      assert.deepEqual(await writes(p), []);
      assert.ok((await rects(p, '.camp-footer button')).every(([left, top, right, bottom, , h]) => left >= 0 && top >= 0 && right <= width && bottom <= height && h >= 44));
      await fit(p);
    }
    await capture('camp-entry');
    // Only an explicit language gesture writes the shared preference.
    await settings(p); await p.tap(control('lang-en'));
    assert.deepEqual(await writes(p), [['storage', 'setItem', LOCALE_KEY]]);
    await p.tap(locale === 'en' ? control('lang-en') : control('lang-zh'));
    if (locale === 'zh-CN') await p.evaluate(key => localStorage.setItem(key, 'zh-CN'), LOCALE_KEY);
    await navigate(p); await reload(p, 'junction');
    await settings(p); assert.deepEqual(await linkInfo(p, modal), []); await capture('story-settings');
    await sheetPack(p);
    assert.equal(await text(p, `${modal} h2`), locale === 'zh-CN' ? '本层卡池' : 'Floor Pack');
    assert.doesNotMatch(await p.evaluate(() => document.querySelector('.worlds-sheet').outerHTML), /researcher|patchwork-repairman|scavenger-in-the-rubble|watering-down-the-pot/);
    await capture('story-floor-pack'); await closeModal(p);
    assert.deepEqual(await writes(p), []);
    await openSandbox(p); await assertSandbox(p, locale);
    await closePortal(p);
    await navigate(p, '/custom.html#portal/custom'); await ready(p, 'setup');
    await assertSandbox(p, locale);
    assert.equal(await p.evaluate(() => location.hash), '#portal/custom');
    assert.equal(await p.evaluate(() => !!document.querySelector('.portal-resume')), false);
    await closePortal(p); await ready(p, 'base');
    assert.deepEqual(await baseline(p), slots); assert.deepEqual(await writes(p), []);
    await openSandbox(p); await assertSandbox(p, locale);
    assert.deepEqual(await writes(p), []); await capture('setup-default');
    const footer = await rects(p, '.portal-footer, [data-control="start-custom"]');
    const packs = await rects(p, '[data-pack]');
    assert.equal(packs.length, 11);
    assert.ok(packs.every(r => r[0] === packs[0][0] && r[4] === packs[0][4] && r[5] >= 44));
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-pack][aria-pressed="true"]')].map(b => b.dataset.pack)), ['f21-3']);
    await reachPack(p, 'f21-3'); await reachPack(p, 'f21-0');
    assert.equal(await p.evaluate(() => document.querySelector('[data-control="start-custom"]').disabled), true);
    assert.equal(await text(p, '#setup-refusal'), locale === 'zh-CN' ? '请再选一个战斗卡包；这四处地点只提供事件。' : 'Add a combat pack; these four sites supply events only.');
    assert.deepEqual(await rects(p, '.portal-footer, [data-control="start-custom"]'), footer);
    await capture('setup-peaceful-only');
    await reachPack(p, 'f21-0'); await reachPack(p, 'f21-3'); await reachPack(p, 'f21-1');
    assert.match(await text(p, '[data-testid="available-counts"]'), locale === 'zh-CN' ? /战斗 6.*精英 2.*事件 8.*首领 2/ : /Combat 6.*Elite 2.*Event 8.*Boss 2/);
    await capture('setup-two-generations');
    await reachPack(p, 'f22-1'); await reachPack(p, 'f22-5');
    assert.match(await text(p, '[data-testid="available-counts"]'), locale === 'zh-CN' ? /战斗 9.*精英 3.*事件 12.*首领 3/ : /Combat 9.*Elite 3.*Event 12.*Boss 3/);
    await reachPack(p, 'f22-1'); await reachPack(p, 'f22-5');
    await settings(p); await sheetPack(p); await closeModal(p);
    await fit(p); assert.deepEqual(await writes(p), []);
    // The compact viewport also exercises the draft below; no third full run is needed.
    if (width === 360) continue;
    const mixed = width === 390 ? generationMix : districtMix;
    const seed = width === 390 ? 49 : 10;
    if (mixed === districtMix) { await reachPack(p, 'f21-3'); await reachPack(p, 'f21-0'); }
    await seedInput(p, seed);
    await p.tap(control('start-custom')); await ready(p, 'map');
    let state = await saved(p);
    assert.deepEqual([state.seed, state.packIds, state.revision, state.gold], [seed, mixed, 0, 99]);
    assert.equal((await rects(p, '.climb-route li')).length, 11);
    assert.ok((await text(p, '.climb-map-heading p')).includes(locale === 'zh-CN' ? '30 金币' : '30G'));
    await noSpoilers(p, state); await capture('mixed-map');
    await clearWrites(p); await packSheet(p, locale, state, capture, 'custom-floor-pack'); assert.deepEqual(await writes(p), []);
    state = await act(p, state, ['node', 1, 0]);
    if (width === 350) state = await aim(p, state, capture, locale);
    const opts = { deliver: true, cacheFaction: 'dwarven' };
    state = await playTo(p, state, s => at(s, 1, 'reward'), opts);
    await reload(p, 'reward'); assert.deepEqual(await writes(p), []);
    const cache = await p.evaluate(() => [...document.querySelectorAll('.custom-cache button')].map(el => el.innerText));
    assert.equal(cache.length, 2);
    assert.ok(cache.every(s => s.split('\n').length >= 3));
    assert.match(cache.join(' '), locale === 'zh-CN' ? /矮人.*熔炉族|熔炉族.*矮人/s : /Dwarven.*Furnace-kin|Furnace-kin.*Dwarven/s);
    await capture('dual-faction-cache');
    state = await act(p, state, customPolicy(state, opts));
    assert.equal(customCache(state).length, 0);
    await clearWrites(p);
    await inspectDraft(p, width, height, locale, screenshot);
    if (width === 350) {
      // Reuse the Shield Wall draft (long rules in both languages) at Android's compact height.
      await viewport(p, 360, 640);
      await inspectDraft(p, 360, 640, locale, screenshot);
      await viewport(p, width, height);
    }
    state = await playTo(p, state, s => at(s, 3), opts);
    const eventId = width === 390 ? 'researcher' : 'two-wanderers';
    state = await act(p, state, door(state, eventId));
    assert.equal(await text(p, '.worlds-arrival .floor-pack-badge'), width === 390 ? 'F21-3★' : 'F21-1★');
    await capture('revealed-event');
    await clearWrites(p);
    const event = currentCustomEvent(state);
    await discover(p, 'talk', event.cast[0].id);
    await discover(p, 'observe', event.fixtures[0].id);
    assert.deepEqual(await writes(p), []);
    if (width === 350) {
      await oneLineMicro(p, 'take-box', locale === 'zh-CN' ? '获得同频干扰' : 'Gain Jam');
      state = await act(p, state, choice(state, 'take-box', { give: held(state, 'dwarven') }));
    } else state = await act(p, state, ['pass']);
    state = await playTo(p, state, s => at(s, 4, 'shop'), opts);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-stock-slot]')].map(el => el.dataset.stockSlot)), ['good', 'class-card', 'local-card', 'relic-a', 'relic-b']);
    assert.match(await text(p, control('buy-good')), locale === 'zh-CN' ? /30 金币/ : /30G/);
    state = await act(p, state, ['buy', 'good']);
    assert.match(await text(p, control('buy-good')), locale === 'zh-CN' ? /售出/ : /Sold/);
    state = await playTo(p, state, s => at(s, 6), opts);
    if (width === 350) {
      state = await act(p, state, door(state, 'central-lab'));
      assert.equal(await text(p, '.worlds-arrival .floor-pack-badge'), 'F21-0★');
      assert.equal(await text(p, '.custom-peaceful'), locale === 'zh-CN' ? '和平' : 'Peaceful');
      assert.equal(await p.evaluate(() => !!document.querySelector('[data-card-id="attack"], [data-control="next-floor"]')), false);
      await oneLineMicro(p, 'decode', locale === 'zh-CN' ? '失同频干扰' : 'Lose Jam');
      await fit(p); await capture('peaceful-event');
      const custody = locale === 'zh-CN' ? /携带同频干扰.*交出解密盒也会移除这张牌/s :
        /Carries Frequency Jam.*Surrendering the Box also removes that card/s;
      await p.evaluate(s => document.querySelector(s).focus(), control('decode'));
      assert.match(await text(p, '[data-forecast-lane="mechanics"]'), custody);
      await press(p, control('decode')); await waitModal(p);
      assert.match(await text(p, `${modal} .drawer-content`), custody);
      await closeModal(p);
      state = await act(p, state, choice(state, 'decode'));
    }
    state = await playTo(p, state, s => at(s, 8, 'rest'), opts);
    const eligible = state.deck.find(card => eraUpgrade(state, card.id));
    state = await act(p, state, ['rest', eligible.id]);
    assert.equal(state.deck.find(card => card.id === eligible.id).upgraded, true);
    state = await playTo(p, state, s => at(s, 11, 'endpoint'), opts);
    const tribute = customQuotes(state).deliver.gold;
    state = await act(p, state, ['deliver']);
    assert.equal(state.scene.result, 'victory-deliver');
    assert.equal((await saved(p)).seed, seed);
    const outcome = locale === 'zh-CN' ? /交货胜利/ : /Delivery victory/;
    assert.match(await text(p, '.camp-status'), outcome);
    assert.ok(tribute > 0);
    await capture('victory');
    await reload(p, 'base'); await readyReceipt(p, state); assert.deepEqual(await saved(p), state); assert.deepEqual(await writes(p), []);
    const receipt = await customRaw(p);
    await press(p, control('camp-returns')); await waitModal(p);
    assert.match(await text(p, '[data-returns-group="custom"]'), outcome);
    await closeModal(p); assert.deepEqual(await writes(p), []);
    await navigate(p, '/custom.html'); await readyReceipt(p, state);
    assert.deepEqual(await writes(p), []); assert.equal(await customRaw(p), receipt);
    assert.deepEqual(await baseline(p), slots);
  }

  // Corrupt envelopes and live replacements cannot be discarded by discovery, cancellation or mode switching.
  const p = browser;
  const corrupt = '{ Custom save deliberately broken';
  await setCustom(p, corrupt); await navigate(p, '/custom.html'); await ready(p, 'setup');
  assert.equal(await p.evaluate(() => location.hash), '#sandbox');
  const slots = await baseline(p);
  await p.tap(control('start-custom')); await waitModal(p); await closeModal(p);
  assert.equal(await customRaw(p), corrupt); assert.deepEqual(await writes(p), []);
  await p.tap(control('start-custom')); await confirm(p); await ready(p, 'map');
  const created = await saved(p);
  assert.ok(Number.isSafeInteger(created.seed)); assert.equal(created.revision, 0);
  await settings(p); assert.match(await text(p, modal), new RegExp(`${created.seed}`));
  await p.tap(control('suspend-custom')); await ready(p, 'base');
  await navigate(p, '/custom.html#portal/custom');
  await p.until(() => location.hash === '#portal/custom' && !!document.querySelector('.portal-resume [data-control="resume-custom"]'));
  await assertSandbox(p, 'zh-CN');
  const started = await customRaw(p);
  await p.tap(control('start-custom')); await waitModal(p); await closeModal(p);
  assert.equal(await customRaw(p), started);
  await p.tap(control('resume-custom')); await ready(p, 'map');
  assert.equal(await p.evaluate(() => location.hash), '');
  await settings(p); await p.tap(control('abandon')); await waitModal(p);
  await press(p, `${modal} ${control('close-sheet')}`);
  await p.until(() => document.activeElement?.dataset.control === 'abandon');
  assert.equal(await customRaw(p), started);
  await p.tap(control('abandon')); await confirm(p); await readyReceipt(p, await saved(p));
  assert.equal((await saved(p)).scene.result, 'abandoned'); assert.deepEqual(await baseline(p), slots);

  // Real browser previews of the extra sidecars; states are replayed from valid journals.
  for (const checkpoint of [jamFight(), halfClaspFight()]) {
    await setCustom(p, customCodec.encode(checkpoint));
    await navigate(p, '/custom.html'); await ready(p, 'combat');
    const jam = inHand(checkpoint, FREQUENCY_JAM.id);
    const tiles = checkpoint.scene.combat.hand;
    const foe = checkpoint.scene.combat.enemies.find(e => e.hp > 0 && (jam ? resolveCustomOp(checkpoint, ['play', jam.id, e.id]).allowed : true));
    const inst = jam ?? tiles.find(i => checkpoint.scene.combat.cards.find(d => d.id === i.cardId)?.type === 'attack' && resolveCustomOp(checkpoint, ['play', i.id, foe.id]).allowed);
    const tile = await pageCard(p, inst.id);
    const from = await point(p, tile), to = await point(p, target(foe.id));
    await touch(p, 'touchStart', from); await touch(p, 'touchMove', to);
    assert.match(await text(p, '[data-forecast-lane="mechanics"]'), jam ? /眩晕|Stun/ : /8.*格挡|8 Block/);
    await touch(p, 'touchCancel'); assert.deepEqual(await writes(p), []);
  }
  const rival = mixedRival();
  const opponent = currentCustomEvent(rival).cast.find(person => resolveCustomOp(rival, ['attack', person.id]).params?.attack?.assistDef);
  assert.ok(opponent, 'Mixed rival checkpoint must include a slot-0 assist');
  {
    await setCustom(p, customCodec.encode(rival)); await reload(p, 'event');
    const engaged = await act(p, rival, ['attack', opponent.id]);
    assert.ok(engaged.scene.combat.hand[0].cardId.startsWith('assist-'));
    assert.equal(await p.evaluate(() => document.querySelector('.hand [data-card-id]').dataset.origin), 'ally');
  }

  // Queue two real tabs behind the same IndexedDB lock. The stale tab never
  // publishes a speculative stock/room transition and reloads the winner.
  const otherPage = await browser.newPage(); watch(otherPage); await monitor(otherPage);
  let readOnlyPage;
  const shop = until(start(10), s => at(s, 4, 'shop'));
  const labMap = until(boxRoute(), s => at(s, 6), { deliver: true });
  const lab = dispatchCustom(labMap, door(labMap, 'central-lab'));
  for (const { state, win, lose, abort = false, locale } of [
    { state: shop, win: 'buy-good', lose: 'buy-class-card', locale: 'en' },
    { state: lab, win: 'decode', lose: 'pass', locale: 'zh-CN' },
    { state: shop, win: 'buy-good', lose: 'buy-class-card', abort: true, locale: 'en' },
  ]) {
    const bytes = customCodec.encode(state);
    await setCustom(p, bytes); await install(p, storyBytes, locale);
    await reload(p, state.scene.kind); await navigate(otherPage, '/custom.html'); await ready(otherPage, state.scene.kind);
    const other = await baseline(p);
    assert.deepEqual(await writes(p), []); assert.deepEqual(await writes(otherPage), []);
    const board = page => page.evaluate(() => [document.querySelector('.bands').dataset.phase,
      document.querySelector('.hud-stats').textContent, document.querySelector('.worlds-arrival')?.textContent,
      document.querySelector('[data-testid="stage"]')?.innerText]);
    const boards = await Promise.all([p, otherPage].map(board));
    const publications = page => page.evaluate(() => window.race.writes.length);
    await holdAdmission(p); await observeTurns(p, abort, KEY); await observeTurns(otherPage, abort, KEY);
    const queue = async (page, id) => {
      if (id === 'decode') {
        if (await page.evaluate(s => !!document.querySelector(s), control('event-choices'))) await press(page, control('event-choices'));
        await press(page, control(id)); await waitModal(page); await press(page, control('confirm-custom'));
      } else if (id === 'pass') { await press(page, control(id)); await waitModal(page); await press(page, control('confirm-custom')); }
      else await press(page, control(id));
      await page.until(() => window.race.queued === 1 && document.querySelector('#game[data-save-pending]'));
    };
    await queue(p, win); await queue(otherPage, lose);
    assert.equal(await customRaw(p), bytes);
    await p.evaluate(() => { window.releaseAdmission = true; });
    // CDP acknowledgment of a queued request does not order separate renderer
    // processes' IDB IPC. Either admission order must produce one publication.
    await p.until((key, bytes) => localStorage.getItem(key) !== bytes, KEY, bytes);
    const first = await publications(p);
    const [winner, loser, command] = first ? [p, otherPage, win] : [otherPage, p, lose];
    if (abort) {
      assert.equal(await winner.evaluate(id => document.querySelector(`[data-control="${id}"]`).disabled, command), false);
      await winner.evaluate(() => window.race.tx.abort());
      await winner.until(() => document.querySelector('.save-conflict').open);
    }
    await winner.settled(); await loser.until(() => document.querySelector('.save-conflict').open);
    assert.deepEqual(await Promise.all([winner, loser].map(publications)), [1, 0]);
    const won = dispatchCustom(state, command === 'decode' ? choice(state, command) : command === 'pass' ? ['pass'] : ['buy', command.slice(4)]);
    assert.deepEqual(await saved(loser), won);
    assert.deepEqual(await board(loser), boards[first ? 1 : 0]);
    assert.equal(await text(loser, '.save-conflict h2'), translator(locale === 'en' ? 'en' : 'zh')('saveConflictTitle'));
    await loser.key('Escape'); assert.equal(await loser.evaluate(() => document.querySelector('.save-conflict').open), true);
    await reload(loser, won.scene.kind, true);
    assert.deepEqual(await saved(loser), won); assert.deepEqual(await writes(loser), []);
    assert.deepEqual(await baseline(loser), other);
    if (abort) await reload(winner, won.scene.kind, true);
    readOnlyPage = loser;
  }
  // The ordinary expedition still owns its one Start control and the new
  // draft-only UI cannot affect an existing ordinary journal.
  const loser = readOnlyPage;
  await navigate(loser, '/custom.html#portal/custom'); await ready(loser, 'setup');
  const ordinary = await customRaw(loser);
  await clearWrites(loser);
  assert.equal(await text(loser, '[data-lab-toggle]'), 'Card Lab · Off');
  await press(loser, '[data-lab-toggle]');
  await press(loser, control('lab-pack-verdict'));
  assert.equal(await text(loser, control('start-custom')), 'Start lab run');
  await press(loser, control('lab-pack-verdict'));
  assert.equal(await text(loser, control('start-custom')), 'Start expedition');
  assert.equal(await customRaw(loser), ordinary);
  assert.deepEqual(await writes(loser), []);
  assert.deepEqual(otherPage.errors, []); assert.deepEqual(p.errors, []);
  await screenshot.finish();
  console.log(`Custom: bilingual phone matrix, two mixed expeditions, exact aims, isolation, shop/Lab/abort races (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} finally { await browser.close(); }
