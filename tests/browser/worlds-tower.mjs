// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/worlds-tower.mjs [/external/screenshots]
import assert from 'node:assert/strict';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEnemyIntent } from '../../src/engine/effects.js';
import { dispatchEra, resolveEraVerb } from '../../src/engine/world-era.js';
import { deserializeEra, serializeEra } from '../../src/engine/world-era-serialize.js';
import { previewTowerPlay, towerQuotes, towerStock } from '../../src/engine/tower-run.js';
import { sealTowerLedgerPages } from '../../src/engine/tower-serialize.js';
import { CUSTOM_SAVE_KEY } from '../../src/ui/custom-storage.js';
import { worldsHamletCodec } from '../../src/ui/hamlet-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { towerPageKey, WORLDS_SAVE_KEY, worldsTowerCodec } from '../../src/ui/tower-storage.js';
import { travelerCarryKey } from '../../src/ui/traveler-storage.js';
import { act as oldAct, embark as oldEmbark, recall as oldRecall, until as oldUntil } from '../fixtures/hamlet-policy.js';
import { act, at, chisel, embark, forgeStarter, loadoutFor, policy, recall, sceneOf, start, step, toCamp, until, verb } from '../fixtures/tower-policy.js';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { assetCount, assertOtherSlots, card, closeModal, control, embarkUI, encode as envelope, install, modal,
  monitor, navigate, press, raw, ready, reload, saved, shots, target, text, viewport, watch, writes, openPortal, closePortal } from './worlds.mjs';

const clock = performance.now();
const screenshot = await shots('tower');
const settingsShots = process.env.SETTINGS_RECALL_SHOTS_DIR && resolve(process.env.SETTINGS_RECALL_SHOTS_DIR);
const settingsPaths = [];
if (settingsShots) {
  const checkout = await realpath(fileURLToPath(new URL('../../', import.meta.url)));
  const check = path => {
    const rel = relative(checkout, path);
    assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), 'Screenshots must be outside the checkout');
  };
  check(settingsShots);
  await mkdir(settingsShots, { recursive: true });
  check(await realpath(settingsShots));
}
async function captureSettings(p, label) {
  if (!settingsShots) return;
  const path = join(settingsShots, `settings-recall-${label}.png`);
  await p.shot(path);
  settingsPaths.push(path);
}
const custom = '{"untouched":"sgstory.custom.v1"}';
const pageOf = value => JSON.parse(JSON.parse(value).snapshot);
const bundle6 = JSON.parse(await readFile(new URL('../fixtures/worlds-v6/ledger-bundle.json', import.meta.url)));
const pageBytes6 = Object.fromEntries(bundle6.pages.map((bytes, i) => [towerPageKey(pageOf(bundle6.root).campaignId, i), bytes]));
const codec6 = worldsHamletCodec({ getItem: key => pageBytes6[key] ?? null });
const oldCamp = codec6.decode(bundle6.root).run.state;
const oldLeg = oldEmbark(oldCamp);
const bridge = { bytes: codec6.encode(oldLeg), pages: pageBytes6 };
const first = start();
const deliver = state => act(state, 'deliver', 'crown-anvil');
const endpoints = [];
let next = first;
for (const id of ['tower:21', 'tower:22', 'tower:23']) {
  const endpoint = until(embark(next, id, loadoutFor(next)), s => at(s, 'endpoint'), { deliver: true, shop: false });
  endpoints.push(endpoint);
  next = deliver(endpoint);
}
assert.equal(next.act1Complete, true);

// Fully replayable checkpoints: no injected hand, mutated forge rank, or edited root.
function keywordCheckpoints() {
  const upgrade = (state, track = 'instruction') => act(state, 'upgrade-track', track);
  const lv2 = upgrade(upgrade(forgeStarter('warrior', 29)));
  const wanted = ['proofing-hammer', 'scale-fold'];
  let camp = toCamp(embark(lv2, 'tower:22', { principal: 120, vaultCardIds: [chisel(lv2.base.vaultCards).id] }), { deliver: true }, s => {
    const { deck, scene, principalLeft, earnedLeft } = s.activeLeg;
    if (at(s, 'rest') && chisel(deck).forgeRank === 0) return verb('rest', null, chisel(deck).id);
    if (at(s, 'reward')) {
      const id = wanted.find(id => scene.draft.includes(id) && !deck.some(card => card.cardId === id));
      if (id) return verb('draft', null, id);
    }
    if (at(s, 'shop')) {
      const offer = towerStock(s).find(o => [...wanted, 'thin-anvil-plate'].includes(o.id) && !o.sold && !o.unavailable);
      if (offer && offer.price + 55 <= principalLeft + earnedLeft) return verb('buy', offer.slot);
    }
  });
  const ids = camp.base.vaultCards.filter(c => wanted.includes(c.cardId) || chisel([c])).map(c => c.id);
  assert.equal(ids.length, 3);
  for (const c of camp.base.vaultCards) if (camp.base.treasury < 205 && !ids.includes(c.id)) camp = act(camp, 'salvage-card', c.id);
  if (camp.base.treasury < 205) camp = act(camp, 'salvage-relic', 'slag-apron');
  const lv3 = upgrade(upgrade(camp), 'card-case');
  assert.equal(chisel(lv3.base.vaultCards).forgeRank, 3);
  let s = embark(lv3, 'tower:23', { vaultCardIds: ids }), temper, overheat;
  for (let i = 0; i < 160 && s.activeLeg && !(temper && overheat); i++) {
    const { combat, r } = sceneOf(s);
    if (combat) {
      const inHand = id => combat.hand.find(c => c.cardId === id);
      const hammer = inHand('proofing-hammer'), scale = inHand('scale-fold'), ch = chisel(combat.hand);
      const hasPlate = combat.player.statuses['temper-plate'] > 0;
      const boss = combat.enemies.find(e => e.definition.id === 'piston-colossus');
      if (r === 11 && boss && inHand('overheat') && getEnemyIntent(boss).effects.some(e => e.cardId === 'overheat')) overheat ??= s;
      if (hammer && ch && hasPlate && previewTowerPlay(s, hammer.id).temperTargets.length &&
          previewTowerPlay(s, ch.id, combat.enemies.find(e => e.hp > 0).id).masterworkRemaining === 3) temper ??= s;
      if (scale && !hasPlate && previewTowerPlay(s, scale.id).playable) {
        s = step(s, { type: 'PLAY_CARD', cardInstanceId: scale.id }); continue;
      }
    }
    s = step(s, policy(s, { shop: false }));
  }
  assert.ok(temper && overheat);
  return { lv2, lv3, temper, overheat };
}
const cp = keywordCheckpoints();
function encode(state) {
  const { state: sealed, sealedPages } = sealTowerLedgerPages(state);
  const pages = Object.fromEntries(sealedPages.map(p => [towerPageKey(p.campaignId, p.pageIndex), JSON.stringify(p)]));
  return { bytes: worldsTowerCodec({ getItem: key => pages[key] ?? null }).encode(sealed), pages };
}
const openingLeg = embark(first, 'tower:21', loadoutFor(first));
const recallMap = until(openingLeg, s => at(s, 'map'));
const recallCombat = until(recallMap, s => at(s, 'fight'));
const recallEvent = until(recallCombat, s => at(s, 'event'));
const duelClear = until(recallEvent, s => at(s, 'clear'));
let duelCamp = toCamp(duelClear);
assert.equal(duelCamp.kilnBranch, 'duel');
for (const depth of ['tower:22', 'tower:23']) duelCamp = toCamp(embark(duelCamp, depth, loadoutFor(duelCamp)), { deliver: true });
assert.equal(duelCamp.epilogueRouteId, 'kiln:epilogue0');
const checkpoints = new Map([first, duelCamp, duelClear, recallMap, recallCombat, recallEvent, ...endpoints, ...Object.values(cp)].map(s => [s, encode(s)]));
async function load(p, { bytes, pages }, lang, phase) {
  await install(p, bytes, lang);
  await p.evaluate((pages, key, custom) => {
    for (const [id, page] of Object.entries(pages)) localStorage.setItem(id, page);
    localStorage.setItem(key, custom);
  }, pages, CUSTOM_SAVE_KEY, custom);
  await reload(p, phase);
  assert.equal(await raw(p), bytes);
  assert.deepEqual(await writes(p), [], 'load does not initialize storage or IndexedDB');
  assert.equal(await p.evaluate(() => document.documentElement.lang), lang);
}
const pick = (p, id) => press(p, control(id));
const chooseEndpoint = async (p, verb, id) => { await press(p, card(verb)); await press(p, target(id)); };
const confirm = p => pick(p, 'confirm-verb');
const exists = (p, selector) => p.evaluate(s => !!document.querySelector(s), selector);
const sheet = `${modal} .drawer-content`;
const preferences = `${modal}[data-sheet="preferences"]`;
const recallDialog = `${modal}[data-sheet="hamlet-recall"]`;
const recallInSettings = `${preferences} ${control('hamlet-recall')}`;
const legacyExtractCopy = /Return to F20 with no loot|返回第20层，不获战利品/;
const boxSelectors = '.bands :is(button, .actor, .hand, .tray-toolbar, .stage, .hud)';
const boxes = p => p.evaluate(s => Array.from(document.querySelectorAll(s), el => {
  const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height];
}), boxSelectors);
const point = (p, s) => p.evaluate(s => {
  const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}, s);

async function layout(p, controls, ink = '') {
  const failures = await p.evaluate(async (controls, ink) => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode()));
    const out = [], inside = (a, b) => a.left >= b.left - .5 && a.right <= b.right + .5 && a.top >= b.top - .5 && a.bottom <= b.bottom + .5;
    const name = el => el.dataset.control ?? el.dataset.cardId ?? el.className;
    const rect = el => el.getBoundingClientRect();
    const shown = el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
    if (document.documentElement.scrollWidth > innerWidth || document.querySelector('#game').scrollWidth > innerWidth) out.push('horizontal overflow');
    for (const el of [...document.querySelectorAll(controls)].filter(shown)) {
      const r = rect(el);
      if (r.width < 44 || r.height < 44 || !inside(r, { left: 0, right: innerWidth, top: 0, bottom: innerHeight })) out.push(name(el));
    }
    if (ink) for (const el of [...document.querySelectorAll(ink)].filter(shown)) {
      const range = document.createRange(); range.selectNodeContents(el);
      const outer = el.closest('.card-face, .actor-face, button, [data-testid="act3-boundary"], .hamlet-field, .hamlet-row') ?? el;
      if ([...range.getClientRects()].some(r => !inside(r, rect(outer)))) out.push(`clipped: ${el.textContent.trim()}`);
    }
    const recall = document.querySelector('.battle-header [data-control="hamlet-recall"]');
    if (recall) for (const el of document.querySelectorAll('.actor, .hand, .hud nav, .tray-toolbar, .battle-heading-group')) {
      const a = rect(recall), b = rect(el);
      if (!(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top)) out.push(`Recall overlap: ${name(el)}`);
    }
    return out;
  }, controls, ink);
  assert.deepEqual(failures, [], 'all visible controls and card/intent text fit');
}

const recallLabel = (lang, clear = false) => clear ? (lang === 'en' ? 'Return to Camp' : '返回营地') :
  (lang === 'en' ? 'Recall to F20' : '传回 F20');
const settingsFocused = p => p.until(sel => !document.querySelector('dialog[open]') && document.activeElement.matches(sel), control('settings'));

async function assertSettingsRecall(p, lang, clear = false) {
  assert.equal(await text(p, recallInSettings), recallLabel(lang, clear));
  assert.ok(await exists(p, `${recallInSettings}[aria-haspopup="dialog"]`));
  assert.equal(await exists(p, `${preferences} ${control('extract-combat')}`), false);
  await layout(p, `${preferences} button`, `${preferences} button`);
  assert.ok(await p.evaluate(sel => [...document.querySelectorAll(sel)].every(el => el.scrollWidth <= el.clientWidth),
    `${preferences}, ${preferences} .drawer-content`), 'Settings has no horizontal overflow');
}

async function testSettingsRecall(p, state, lang, phase, capture) {
  const combat = phase === 'combat', zh = lang === 'zh-CN';
  if (combat) await layout(p, boxSelectors); // Wait for fonts and art before taking the baseline.
  const baseline = combat ? await boxes(p) : null, bytes = await raw(p);
  const stable = async () => { if (combat) assert.deepEqual(await boxes(p), baseline, '0.00px unrounded hit-rect delta'); };
  await pick(p, 'settings'); await assertSettingsRecall(p, lang); await stable();
  assert.deepEqual(await writes(p), []);
  if (combat) {
    assert.doesNotMatch(await text(p, sheet), legacyExtractCopy);
    for (const locale of [zh ? 'en' : 'zh-CN', lang]) {
      await press(p, `${preferences} ${control(locale === 'en' ? 'lang-en' : 'lang-zh')}`);
      await assertSettingsRecall(p, locale);
      assert.equal(await p.evaluate(() => document.documentElement.lang), locale);
      assert.doesNotMatch(await text(p, sheet), legacyExtractCopy);
    }
    // Explicit language changes save the preference; preview/cancel must not save anything.
    assert.deepEqual(await writes(p), Array.from({ length: 2 }, () => ['storage', 'setItem', LOCALE_KEY]));
    await stable();
  }
  const beforeWrites = await writes(p);
  const readOnly = async () => { assert.equal(await raw(p), bytes); assert.deepEqual(await writes(p), beforeWrites); };
  const preview = async () => {
    await p.tap(recallInSettings);
    await p.until(sel => !!document.querySelector(sel), recallDialog);
    assert.equal(await exists(p, preferences), false);
    assert.equal(await exists(p, `${recallDialog} .settings-languages`), false);
    assert.equal(await text(p, `${recallDialog} h2`), recallLabel(lang));
    assert.match(await text(p, `${recallDialog} .hamlet-manifest`), zh ? /自己的 \d+G 全带回。.*这趟新赚 \d+G，能带回 \d+G。.*回营生命：/s :
      /Your \d+G principal returns in full\..*Of \d+G earned this leg, \d+G returns\..*Camp HP:/s);
    await readOnly(); await stable();
  };
  await capture(`preferences-${phase}`);
  await preview();
  if (combat) {
    assert.match(await text(p, sheet), zh ? /预定战斗胜利不足两次，新赚金币和新战利品均不带回/ :
      /With fewer than two scheduled victories, no earned gold or new spoils return/);
    await layout(p, `${recallDialog} button`, `${recallDialog} button`);
    await capture('settlement');
  }
  assert.equal(await text(p, `${recallDialog} ${control('close-sheet')}`), zh ? '取消' : 'Cancel');
  await p.tap(`${recallDialog} ${control('close-sheet')}`); await settingsFocused(p); await readOnly(); await stable();
  if (!combat) return;
  await pick(p, 'settings'); await preview(); await p.key('Escape'); await settingsFocused(p); await readOnly(); await stable();
  await pick(p, 'settings'); await preview();
  await press(p, `${recallDialog} ${control('hamlet-confirm-return')}`); await ready(p, 'base');
  assert.equal(await exists(p, modal), false);
  await p.until(() => document.querySelector('[data-testid="last-return"]')?.checkVisibility());
  const returned = await saved(p);
  assert.deepEqual(returned, recall(state));
  const { earnedLeft, newCargo, upgradeDeltas } = state.activeLeg;
  assert.ok(earnedLeft > 0 && newCargo.length > 0, 'early recall has rewards to lose');
  assert.ok(returned.lastReturn.d <= 1);
  assert.equal(returned.lastReturn.earnedReturned, 0);
  assert.deepEqual(returned.lastReturn.keptIds, []);
  assert.deepEqual(returned.lastReturn.lostIds, [...newCargo, ...upgradeDeltas].map(spoil => spoil.id));
}

async function legacySettingsExtract(p) {
  const fixture = async name => deserializeEra(await readFile(new URL(`../fixtures/worlds-v5/${name}.json`, import.meta.url), 'utf8'));
  const extracted = await fixture('extracted-route');
  const map = dispatchEra(extracted, resolveEraVerb(extracted, 'enter', 'kiln').command);
  const fight = await fixture('mid-fight');
  assert.equal(map.scene.kind, 'map');
  assert.equal(fight.scene.kind, 'fight');
  for (const [state, phase] of [[map, 'map'], [fight, 'combat']]) {
    await load(p, { bytes: envelope(serializeEra(state)), pages: {} }, 'en', phase);
    assert.deepEqual(await saved(p), state);
    await pick(p, 'settings');
    assert.equal(await exists(p, recallInSettings), false);
    assert.ok(await exists(p, `${preferences} ${control('extract-combat')}:enabled`));
    assert.deepEqual(await writes(p), []);
    const { command, requiresConfirm } = resolveEraVerb(state, 'extract');
    // worlds/5 resolves Extract immediately; the new Settings entry uses that same verb.
    assert.equal(requiresConfirm, false);
    await press(p, `${preferences} ${control('extract-combat')}`); await ready(p, 'base');
    assert.equal(await exists(p, modal), false);
    assert.equal(pageOf(await raw(p)).schema, 'worlds/5');
    assert.deepEqual(await saved(p), dispatchEra(state, command));
  }
}

async function temperPreview(p, capture, lang) {
  const state = cp.temper;
  const { combat } = sceneOf(state), hammer = combat.hand.find(c => c.cardId === 'proofing-hammer');
  const trace = previewTowerPlay(state, hammer.id);
  assert.ok(trace.temperTargets.length);
  const id = chisel(combat.hand).id, zh = lang !== 'en';
  assert.equal(await text(p, `${card(id)} .card-micro`), zh ? '17 伤 · 余 3 次' : '17 dmg · 3 left');
  assert.match(await text(p, '.hero .status-list'), /▱/);
  assert.ok(await exists(p, `.hero [aria-label^="${zh ? '淬层' : 'Temper Plate'}"]`));
  const baseline = await boxes(p), bytes = await raw(p);
  const stable = async () => assert.deepEqual(await boxes(p), baseline, '0.00px unrounded hit-rect delta');
  const highlighted = () => p.evaluate(() => [...document.querySelectorAll('[data-temper-target]')].map(el => el.dataset.cardId));
  await p.evaluate(id => document.querySelector(id).focus(), card(hammer.id));
  await p.key('Enter', 13);
  assert.deepEqual(await highlighted(), trace.temperTargets);
  assert.match(await p.evaluate(s => document.querySelector(s).getAttribute('aria-description'), card(hammer.id)), /Temper →|锻打 →/);
  assert.equal(await exists(p, 'dialog[open]'), false);
  await stable(); await p.key('Escape'); await stable(); assert.deepEqual(await highlighted(), []);
  const from = await point(p, card(hammer.id)), to = await point(p, target('player'));
  const touch = (type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', from); await stable();
  await touch('touchMove', { x: from.x, y: from.y - 35 }); await stable();
  await touch('touchMove', to); await stable();
  assert.deepEqual(await highlighted(), trace.temperTargets);
  // Chromium can deliver the final touch move on the next animation frame.
  await p.until(() => document.querySelector('.hero')?.dataset.dropState === 'active');
  const arrowGeometry = await p.evaluate(() => {
    const svg = document.querySelector('.targeting-arrow[style*="visible"]');
    const curve = svg?.querySelector('.arrow-curve');
    const hero = document.querySelector('.hero');
    const aim = hero.querySelector('[data-stage-aim]');
    const maskPath = svg?.querySelector('#arrow-label-mask path');
    if (!curve || !aim || !maskPath) return { missing: { curve: !curve, aim: !aim, mask: !maskPath } };
    const matrix = curve.getScreenCTM();
    const tip = curve.getPointAtLength(curve.getTotalLength()).matrixTransform(matrix);
    const chest = aim.getBoundingClientRect();
    const contains = (rect, { x, y }) => rect.left <= x && x <= rect.right && rect.top <= y && y <= rect.bottom;
    const visibleRects = selector => [...hero.querySelectorAll(selector)]
      .filter(el => el.checkVisibility({ visibilityProperty: true }))
      .map(el => el.getBoundingClientRect()).filter(rect => rect.width && rect.height);
    const vitals = visibleRects('.vitals'), hp = visibleRects('.hp-bar'), chips = visibleRects('.chip');
    const readouts = [...vitals, ...hp, ...chips], overhead = visibleRects('.actor-overhead');
    const inverse = matrix.inverse();
    return {
      goldenCurve: getComputedStyle(curve).visibility === 'visible' && getComputedStyle(curve).stroke === 'rgb(255, 219, 133)',
      chestHit: Math.hypot(tip.x - (chest.left + chest.right) / 2, tip.y - (chest.top + chest.bottom) / 2) < .05 &&
        contains(hero.getBoundingClientRect(), tip),
      tipClear: overhead.length > 0 && [...readouts, ...overhead].every(rect => !contains(rect, tip)),
      maskApplied: getComputedStyle(maskPath).fill === 'rgb(0, 0, 0)' &&
        curve.closest('[mask]')?.getAttribute('mask') === 'url(#arrow-label-mask)',
      readoutsMasked: Boolean(vitals.length && hp.length && chips.length) &&
        readouts.every(rect => [rect.left, (rect.left + rect.right) / 2, rect.right].every(x =>
          [rect.top, (rect.top + rect.bottom) / 2, rect.bottom].every(y =>
            maskPath.isPointInFill(new DOMPoint(x, y).matrixTransform(inverse))))),
    };
  });
  assert.deepEqual(arrowGeometry, { goldenCurve: true, chestHit: true, tipClear: true, maskApplied: true, readoutsMasked: true },
    'visible golden arrow lands on the Traveler’s chest and masks the vitals, HP bar, and status chips');
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('[data-temper-target] .card-face')).outlineStyle), 'solid');
  assert.equal(await exists(p, 'dialog[open]'), false);
  await capture('combat-temper');
  await touch('touchCancel'); await stable(); assert.deepEqual(await highlighted(), []);
  assert.equal(await raw(p), bytes); assert.deepEqual(await writes(p), []);
  // Release is the first mutation and the committed instances match the preview exactly.
  await press(p, card(hammer.id)); await press(p, target('player')); await p.settled();
  const after = await saved(p);
  assert.deepEqual(sceneOf(after).tower.temperUpgrades, [...sceneOf(state).tower.temperUpgrades, ...trace.temperTargets]);
  assert.match(await text(p, `${card(trace.temperTargets[0])} .card-name`), /\+$/);
  return baseline;
}

async function race(a, b) {
  await load(a, checkpoints.get(endpoints[0]), 'en', 'node'); await reload(b, 'node');
  const baseline = await raw(a);
  for (const p of [a, b]) {
    await chooseEndpoint(p, 'deliver', 'crown-anvil');
    assert.deepEqual(await writes(p), []);
  }
  await holdAdmission(b);
  await Promise.all([a, b].map(p => observeTurns(p, false, WORLDS_SAVE_KEY)));
  try {
    for (const p of [a, b]) {
      await confirm(p);
      await p.until(() => window.race.queued === 1 && document.querySelector('#game[data-save-pending]'));
    }
    assert.equal(await raw(a), baseline);
  } finally { await b.evaluate(() => { window.releaseAdmission = true; }); }
  await Promise.all([a.settled(), b.settled()]);
  const counts = await Promise.all([a, b].map(p => p.evaluate(() => race.writes.length)));
  assert.deepEqual(counts.toSorted(), [0, 1]);
  // Cold slots each reconcile their generation before queuing the actual commit.
  const [winner, loser] = counts[0] ? [a, b] : [b, a];
  assert.deepEqual((await writes(winner)).filter(([kind]) => kind === 'storage'), [['storage', 'setItem', WORLDS_SAVE_KEY]]);
  assert.deepEqual((await writes(loser)).filter(([kind]) => kind === 'storage'), []);
  assert.ok(await exists(loser, '.save-conflict[open]'));
  assert.equal(await winner.evaluate(() => race.afterMeta.generation - race.beforeMeta.generation), 1);
  assert.ok(await exists(loser, '.bands[data-phase="node"]'), 'stale tab never renders an uncommitted unlock');
  const won = deliver(endpoints[0]);
  assert.deepEqual(await saved(winner), won);
  await reload(loser, 'base', true);
  assert.equal(await raw(loser), await raw(winner));
  assert.deepEqual(await saved(loser), won); assert.deepEqual(await writes(loser), []);
}

const p = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium');
try {
  const count = watch(p);
  await monitor(p); await navigate(p); await ready(p, 'base');
  for (const [w, h, recallState, phase] of [[350, 740, recallMap, 'map'], [360, 640, recallCombat, 'combat'], [390, 844, recallEvent, 'node']]) {
    let englishBoxes;
    for (const lang of ['en', 'zh-CN']) {
      const zh = lang !== 'en';
      const capture = label => screenshot.capture(p, `${w}x${h}-${lang}-${label}`);
      const loadState = (state, phase) => load(p, checkpoints.get(state), lang, phase);
      await viewport(p, w, h);
      await loadState(first, 'base'); await pick(p, 'settings');
      assert.equal(await exists(p, control('hamlet-recall')), false);
      assert.deepEqual(await writes(p), []); await closeModal(p);
      await loadState(recallState, phase);
      await testSettingsRecall(p, recallState, lang, phase, label => captureSettings(p, `${w}x${h}-${lang}-${label}`));
      if (phase === 'node') {
        await loadState(duelClear, 'reward'); await pick(p, 'settings');
        await assertSettingsRecall(p, lang, true);
        await press(p, recallInSettings);
        assert.equal(await text(p, `${recallDialog} h2`), recallLabel(lang, true));
        await p.key('Escape'); await settingsFocused(p); assert.deepEqual(await writes(p), []);
      }
      await loadState(first, 'base'); await openPortal(p);
      assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-hamlet-destination="chronicle"]')].map(el => el.dataset.destination)), ['tower:21']);
      assert.deepEqual(await writes(p), []); await closePortal(p);
      for (const [i, endpoint] of endpoints.entries()) {
        await loadState(endpoint, 'node');
        if (i === 0) {
          await chooseEndpoint(p, 'attack', 'colossus');
          assert.match(await text(p, sheet), zh ? /下一站：第10年 · 炉腹/ : /Next stop: Year 10 Kiln Belly/);
          await layout(p, `${modal} button`); await capture('branch-confirm'); await closeModal(p);
        }
        await chooseEndpoint(p, 'deliver', 'crown-anvil');
        if (i === 0) assert.match(await text(p, sheet), zh ? /下一站：叛军补给线/ : /Next stop: Rebel Supply Line/);
        assert.deepEqual(await writes(p), []);
        await confirm(p); await ready(p, 'base');
        assert.deepEqual(await saved(p), deliver(endpoint));
        const commitWrites = await writes(p);
        await openPortal(p);
        const ids = await p.evaluate(() => [...document.querySelectorAll('[data-hamlet-destination="chronicle"]')].map(el => el.dataset.destination));
        const expected = ['tower:21', ...(i < 1 ? [] : ['tower:22']), 'side:marsh'];
        if (i < 2) expected.splice(expected.length - 1, 0, `tower:${22 + i}`);
        else {
          expected.splice(expected.length - 1, 0, 'tower:23', 'kiln:epilogue6');
          expected.push('tower:24');
        }
        assert.deepEqual(ids, expected);
        assert.match(await text(p, '[data-tower-side] h3'), zh ? /旁路 · 玻璃沼泽/ : /Side-Route · Glass Marsh/);
        assert.equal(await exists(p, '[data-destination="preview"], [data-destination="tower:27"]'), false);
        assert.equal(await exists(p, '[data-testid="act3-boundary"]'), false);
        assert.equal(await exists(p, '[data-tower-act2] [data-destination="tower:24"]:enabled'), i === 2);
        if (i === 2) {
          assert.match(await text(p, '[data-tower-act2]'), zh ? /第二幕.*F24 潮根渡/s : /Act II.*F24 Tide-Root Crossing/s);
          assert.match(await text(p, '[data-tower-act1]'), zh ? /炉口.*炉腹.*炉冠.*6★ 新序/s : /Kiln Mouth.*Kiln Belly.*Kiln Crown.*6★ New Order/s);
          await layout(p, '[data-hamlet-destination="chronicle"], .portal-back', ':is([data-tower-act1], [data-tower-act2]) :is(strong, small)');
          await capture('destinations');
        }
        assert.deepEqual(await writes(p), commitWrites);
        await closePortal(p);
        if (i < 2) {
          await embarkUI(p, `tower:${22 + i}`);
          const { activeLeg } = await saved(p);
          assert.equal(activeLeg.routeId, `kiln:rebel${i + 1}`);
          assert.equal(activeLeg.sourcePackId, `f21-${i + 4}`);
        }
      }
      await loadState(duelCamp, 'base'); await openPortal(p);
      assert.match(await text(p, '[data-tower-act1]'), zh ? /炉腹第10年.*炉冠第20年.*0★ 重建区/s :
        /Kiln BellyYear 10.*Kiln CrownYear 20.*0★ Reconstruction District/s);
      assert.deepEqual(await writes(p), []); await closePortal(p);
      for (const [level, camp] of [[2, cp.lv2], [3, cp.lv3]]) {
        await loadState(camp, 'base');
        const item = chisel(camp.base.vaultCards);
        await pick(p, 'hamlet-vault');
        assert.match(await text(p, sheet), zh ? /千锻凿 \+[23].*授业 2 级.*r=0.*3 级/s : /Thousand-Forge Chisel \+[23].*Instruction Lv2.*r=0.*Lv3/s);
        if (level === 3) { await layout(p, `${modal} button`, '.hamlet-row small'); await capture('vault-masterwork'); }
        await closeModal(p); await openPortal(p); await pick(p, 'hamlet-destination-tower:22');
        const row = `.hamlet-field:has([value="${item.id}"])`;
        assert.match(await text(p, row), level === 2 ? /r=0/ : /r=3/);
        await press(p, `${row} input`); await layout(p, `${modal} button, ${row}, #hamlet-principal`, `${row} :is(strong, small)`);
        if (level === 3) await capture('loadout-masterwork');
        await pick(p, 'hamlet-review');
        assert.match(await text(p, sheet), level === 2 ? /r=0/ : /r=3/);
        assert.deepEqual(await writes(p), []);
        await pick(p, 'hamlet-depart'); await p.settled();
        const departed = await saved(p);
        assert.equal(chisel(departed.activeLeg.deck).forgeRank, level === 2 ? 0 : 3);
        assert.equal(chisel(departed.base.vaultCards).forgeRank, item.forgeRank);
      }
      await loadState(cp.temper, 'combat');
      await layout(p, boxSelectors, '.hand :is(.card-name, .card-micro), .intent > span');
      const localBoxes = await temperPreview(p, capture, lang);
      if (zh) assert.deepEqual(localBoxes, englishBoxes, 'controls have identical hit rects in both locales');
      else englishBoxes = localBoxes;
      await loadState(cp.overheat, 'combat');
      assert.match(await text(p, '.enemy .intent'), zh ? /淬层 2.*过热 → 弃牌堆/ : /Temper Plate 2.*Overheat → discard/);
      const curse = '.hand .card[data-card-type="curse"]';
      assert.match(await text(p, `${curse} .card-micro`), zh ? /抽入：−1 能量/ : /Draw: −1 Energy/);
      assert.match(await p.evaluate(s => document.querySelector(s).getAttribute('aria-label'), curse), zh ? /抽入手牌时/ : /When drawn into hand/);
      await layout(p, boxSelectors, '.hand :is(.card-name, .card-micro), .intent > span');
      await capture('combat-overheat');
      await pick(p, 'settings'); await pick(p, 'floor-pack');
      assert.equal(await text(p, `${modal} h2`), zh ? '本层卡池' : 'Floor Pack');
      assert.match(await text(p, sheet), /F21-5★/);
      assert.deepEqual(await writes(p), []); await closeModal(p);

      await load(p, bridge, lang, 'junction');
      assert.match(await text(p, '[data-testid="legacy-bridge"]'), zh ? /沿用营地（worlds\/6）规则/ : /Hamlet \(worlds\/6\) rules/);
      await capture('bridge-v6');
      await pick(p, 'hamlet-recall'); assert.deepEqual(await writes(p), []);
      await pick(p, 'hamlet-confirm-return'); await ready(p, 'base');
      const boundary = oldRecall(oldLeg);
      assert.equal(pageOf(await raw(p)).schema, 'worlds/6');
      assert.deepEqual(await saved(p), boundary);
      const safeBytes = await raw(p);
      await reload(p, 'base'); await openPortal(p);
      assert.match(await text(p, '[data-tower-act1]'), zh ? /续走你的熔炉史/ : /Continue your Kiln history/);
      assert.equal(await p.evaluate(() => document.querySelectorAll('[data-tower-act1] button').length), 1);
      assert.equal(await raw(p), safeBytes); assert.deepEqual(await writes(p), []);
      await closePortal(p); await embarkUI(p, 'tower:21');
      const carried = await saved(p);
      assert.equal(carried.schema, 'worlds/8');
      assert.equal(await raw(p, travelerCarryKey(carried.origin.rootDigest, 0)), safeBytes);
      assert.deepEqual(carried.legacyLedgerHead, boundary.ledgerHead);
      assert.equal(carried.activeLeg.jobId, boundary.heroId);
      for (const [key, bytes] of Object.entries(pageBytes6)) {
        assert.equal(JSON.parse(bytes).schema, 'worlds/6-ledger'); assert.equal(await raw(p, key), bytes);
        assert.ok(!(await writes(p)).some(([, , id]) => id === key));
      }
      await assertOtherSlots(p); assert.equal(await raw(p, CUSTOM_SAVE_KEY), custom);
    }
  }
  await legacySettingsExtract(p);
  const oldFight = oldUntil(oldLeg, s => s.activeLeg.scene.kind === 'fight');
  await load(p, { bytes: codec6.encode(oldFight), pages: pageBytes6 }, 'en', 'combat');
  assert.equal(pageOf(await raw(p)).schema, 'worlds/6');
  await pick(p, 'settings'); await assertSettingsRecall(p, 'en');
  assert.doesNotMatch(await text(p, sheet), legacyExtractCopy);
  await press(p, recallInSettings);
  assert.equal(await text(p, `${recallDialog} h2`), recallLabel('en'));
  await p.key('Escape'); await settingsFocused(p); assert.deepEqual(await writes(p), []);

  // A parked Supply Echo still pins worlds/6 even with no active leg.
  const commission = oldRecall(oldEmbark(oldCamp, 'f21-3', {}, 'commission'));
  assert.equal(commission.activeLeg, null);
  assert.ok(commission.openCommission);
  await load(p, { bytes: codec6.encode(commission), pages: pageBytes6 }, 'en', 'base');
  assert.ok(await exists(p, '[data-testid="legacy-bridge"]:not([hidden])'));
  assert.equal(await exists(p, '#game[data-tower]'), false);
  await openPortal(p, 'echo');
  assert.match(await text(p, control('hamlet-destination-f21-3')), /Resume open commission/);
  assert.deepEqual(await writes(p), []); await closePortal(p);
  await pick(p, 'hamlet-building-training-hall'); await pick(p, 'hamlet-upgrade-card-case');
  await confirm(p); await ready(p, 'base');
  assert.equal(pageOf(await raw(p)).schema, 'worlds/6');
  assert.deepEqual(await saved(p), oldAct(commission, 'upgrade-track', 'card-case'));

  const b = await p.newPage(); const countSecond = watch(b);
  await monitor(b); await navigate(b); await ready(b);
  await race(p, b);
  for (const page of [p, b]) { await assertOtherSlots(page); assert.equal(await raw(page, CUSTOM_SAVE_KEY), custom); assert.deepEqual(page.errors, []); }
  await assetCount(); await screenshot.finish();
  if (settingsShots) {
    assert.equal(settingsPaths.length, 8);
    await writeFile(join(settingsShots, 'paths.txt'), `${settingsPaths.join('\n')}\n`);
  }
  console.log(`Worlds Tower: 6 portraits/locales, 0.00px hit-rect delta, one two-tab unlock, ${count() + countSecond()} allowed requests (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} finally { await p.close(); }
