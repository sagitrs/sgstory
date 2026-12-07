// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/worlds-tower-act2.mjs [/external/screenshots]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { currentTowerEvent, previewTowerPlay, previewTowerRunEndTurn, towerQuotes, towerReachable } from '../../src/engine/tower-run.js';
import { decodeWorldsV7Snapshot, sealTowerLedgerPages } from '../../src/engine/tower-serialize.js';
import { worldsHamletCodec } from '../../src/ui/hamlet-storage.js';
import { CUSTOM_SAVE_KEY } from '../../src/ui/custom-storage.js';
import { towerPageKey, WORLDS_SAVE_KEY, worldsTowerCodec } from '../../src/ui/tower-storage.js';
import { SUPPLY_ECHO_LOGISTICS } from '../../src/worlds/hamlet-commission-cards.js';
import { act, choice, embark, end, loadoutFor, readyForAct2, select, socketOf, step, toCamp, toRow, until } from '../fixtures/tower-act2-policy.js';
import { at, sceneOf, verb } from '../fixtures/tower-policy.js';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { assetCount, assertOtherSlots, card, carried, closeModal, control, embarkUI, install, modal, monitor, navigate,
  press, raw, ready, reload, saved, shots, target, text, viewport, watch, writes, openPortal, closePortal } from './worlds.mjs';

const clock = performance.now();
const shot = await shots('tower-act2');
const custom = '{"untouched":"sgstory.custom.v1"}';
const camp24 = readyForAct2(7, 'warrior');
const endpoint = s => until(s, x => at(x, 'endpoint'), { deliver: true });
const crossing = endpoint(embark(camp24, 'tower:24', loadoutFor(camp24)));
const deliver = s => act(s, 'deliver', socketOf(s));
const camp25 = deliver(crossing);
const arrival25 = embark(camp25, 'tower:25', loadoutFor(camp25));
function door(s, id) {
  for (const row of [3, 6].filter(row => row >= towerReachable(s)[0].r)) {
    const map = toRow(s, row);
    const doors = [select(map, 0), select(map, 1)];
    const found = doors.find(x => currentTowerEvent(x)?.id === id);
    if (found) return found;
    s = doors[0];
  }
  assert.fail(`No ${id} door`);
}
const hoist = door(arrival25, 'double-hoist');
const echo = until(embark(camp24, 'act2:f24', {}, 'commission'), x => at(x, 'event'), { deliver: true });
const actor = s => sceneOf(s).combat.player;
const foe = s => sceneOf(s).combat.enemies[0].id;
const inHand = (s, id) => sceneOf(s).combat.hand.find(c => c.cardId === id);
const play = (s, id, targetId = 'player') => step(s, { type: 'PLAY_CARD', cardInstanceId: inHand(s, id).id, targetId });
const waitTurns = (s, n) => Array.from({ length: n }).reduce(x => step(x, end), s);

// Every checkpoint is built through the real reducers; the codec replays the
// journal and verifies custody. Nothing injects a hand, status, HP or relic.
function combatCheckpoints() {
  const won = toCamp(crossing);
  const loadout = loadoutFor(won, 100);
  let s = door(embark(won, 'tower:25', loadout), 'hand-over-hand');
  s = door(choice(s, 'learn-canopy'), 'pod-gauge');
  const camp = toCamp(choice(s, 'exchange-pod', { give: loadout.relicIds[0] }), { deliver: true });
  const upgraded = ['instruction', 'instruction', 'appraisal'].reduce((x, track) => act(x, 'upgrade-track', track), camp);
  const vaultCardIds = ['canopy-ebb', 'spring-release'].map(id => upgraded.base.vaultCards.find(c => c.cardId === id).id);
  const well = embark(upgraded, 'tower:26', { vaultCardIds, relicIds: ['twin-chamber-pod'], principal: 60 });
  const prepare = skipFirst => {
    const draft = (x, command) => at(x, 'reward') && skipFirst && at(x, 'reward', 1) ? verb('draft', null, null) :
      sceneOf(x).draft?.includes('snatch-the-tide') ? verb('draft', null, 'snatch-the-tide') : command;
    let x = select(until(well, y => at(y, 'map', 3), {}, draft), 1);
    assert.equal(currentTowerEvent(x).id, 'pulse-at-the-lip');
    x = select(until(choice(x, 'study-vein'), y => at(y, 'map', 6), {}, draft), 0);
    assert.equal(currentTowerEvent(x).id, 'twin-reckoning');
    return until(choice(x, 'pay-for-sounding'), y => at(y, 'endpoint'), {}, draft);
  };
  const begin = s => act(s, 'duel', towerQuotes(s).duel.championId);
  const wellEndpoint = prepare(false), stance = begin(wellEndpoint);
  const energy = play(play(stance, 'dew-reservoir'), 'snatch-the-tide');
  const blood = play(stance, 'borrow-the-vein');
  const canopy = play(waitTurns(stance, 6), 'borrow-the-vein');
  const lethal = play(waitTurns(begin(prepare(true)), 10), 'borrow-the-vein');
  const canopyStance = waitTurns(stance, 1);
  const zero = play(play(canopyStance, 'defend'), 'strike', foe(canopyStance));
  assert.equal(actor(zero).energy, 0);
  assert.equal(previewTowerRunEndTurn(energy).offsetBlock, 4);
  assert.equal(previewTowerPlay(lethal, inHand(lethal, 'canopy-ebb').id).hpCostBreakdown.blockedByLethal, true);
  assert.equal(deliver(wellEndpoint).act2Complete, true);
  return { camp: deliver(wellEndpoint), energy, stance, canopyStance, zero, blood, canopy, lethal };
}
const cp = combatCheckpoints();
const snapshots = new Map([crossing, hoist, echo, ...Object.values(cp)].map(s => {
  const { state, sealedPages } = sealTowerLedgerPages(s);
  const pages = Object.fromEntries(sealedPages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
  return [s, { bytes: worldsTowerCodec({ getItem: key => pages[key] ?? null }).encode(state), pages, state }];
}));
const migration = await Promise.all([0, 6].map(async star => {
  const snapshot = await readFile(new URL(`../fixtures/worlds-v6/settled-${star}.json`, import.meta.url), 'utf8');
  return worldsHamletCodec().encode(decodeWorldsV7Snapshot(snapshot).state.v6);
}));

const pick = (p, id) => press(p, control(id));
const choose = async (p, verb, id) => { await press(p, card(verb)); await press(p, target(id)); };
const exists = (p, sel) => p.evaluate(s => !!document.querySelector(s), sel);
const prop = (p, sel, name) => p.evaluate((s, name) => document.querySelector(s).getAttribute(name), sel, name);
const modalText = p => text(p, `${modal} .drawer-content`);
const touch = (p, type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
const focus = (p, sel) => p.evaluate(s => document.querySelector(s).focus({ preventScroll: true }), sel);
const point = (p, sel) => p.evaluate(s => {
  const { x, y, width, height } = document.querySelector(s).getBoundingClientRect();
  return { x: x + width / 2, y: y + height / 2 };
}, sel);
const combatControls = '.bands button, .bands :is(.stage, .hand, .tray-toolbar, .tower-cost-tray, .hamlet-combat-nav)';
const boxes = p => p.evaluate(sel => [...document.querySelectorAll(sel)].map(el => {
  const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height];
}), combatControls);
async function untouched(p, bytes) {
  assert.deepEqual(await writes(p), [], 'load and preview must not open or write localStorage/IDB');
  assert.equal(await raw(p), bytes);
  await assertOtherSlots(p);
  assert.equal(await raw(p, CUSTOM_SAVE_KEY), custom);
}
async function load(p, s, lang, phase) {
  const { bytes, pages } = typeof s === 'string' ? { bytes: s, pages: {} } : snapshots.get(s);
  await install(p, bytes, lang);
  await p.evaluate((pages, key, custom) => {
    for (const [id, page] of Object.entries(pages)) localStorage.setItem(id, page);
    localStorage.setItem(key, custom);
  }, pages, CUSTOM_SAVE_KEY, custom);
  await reload(p, phase);
  assert.equal(await p.evaluate(() => document.documentElement.lang), lang);
  await untouched(p, bytes);
  return bytes;
}
async function layout(p, scope, ink = '') {
  const problems = await p.evaluate(async (scope, ink) => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(img => img.decode()));
    const root = document.querySelector('#game'), rect = el => el.getBoundingClientRect();
    const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
    const out = [], label = el => el.dataset.testid ?? el.dataset.control ?? el.className;
    const inside = (r, b) => r.left >= b.left - .5 && r.right <= b.right + .5 && r.top >= b.top - .5 && r.bottom <= b.bottom + .5;
    const overlap = (a, b) => a.right > b.left && b.right > a.left && a.bottom > b.top && b.bottom > a.top;
    if (document.documentElement.scrollWidth > innerWidth || root.scrollWidth > innerWidth) out.push('horizontal overflow');
    for (const el of [...document.querySelectorAll(scope)].filter(visible)) {
      const r = rect(el), scrolling = el.closest('.drawer-content, .climb-route, .portal-body');
      if (r.width < 44 || r.height < 44) out.push(`touch: ${label(el)} ${r.width}×${r.height}`);
      if (r.left < 0 || r.right > innerWidth + .5 || (!scrolling && (r.top < 0 || r.bottom > innerHeight + .5))) out.push(`viewport: ${label(el)}`);
    }
    for (const el of [...document.querySelectorAll(ink || '[data-unused]')].filter(visible)) {
      const r = rect(el.closest('.card-face, .actor-face, .tower-target-faction, button, .climb-story') ?? el);
      const range = document.createRange(); range.selectNodeContents(el);
      const lines = [...range.getClientRects()];
      const paddedButton = el.matches('.tray-toolbar button, .hamlet-combat-nav [data-control="hamlet-recall"]');
      if (lines.some(line => !inside(line, r) || paddedButton && (line.left < r.left + 3 || line.right > r.right - 3))) {
        out.push(`clipped or missing button gutter: ${el.textContent.trim()} ${JSON.stringify([lines.map(b => [b.x, b.y, b.width, b.height]), [r.x, r.y, r.width, r.height]])}`);
      }
      if (el.matches('.climb-story p') && r.bottom < rect(el).bottom) out.push(`intro extends below story: ${el.textContent}`);
    }
    const recall = document.querySelector('.hamlet-combat-nav [data-control="hamlet-recall"]');
    if (recall) for (const el of document.querySelectorAll('.actor, .hand, .hud nav, .tray-toolbar, .hamlet-combat-nav > div, .tower-energy-cue, .tower-cost-forecast')) {
      if (visible(el) && overlap(rect(recall), rect(el))) out.push(`Recall overlap: ${label(el)}`);
    }
    return out;
  }, scope, ink);
  assert.deepEqual(problems, []);
}
const combatInk = '.battle-heading, .actor-name, .tower-faction, .intent > span, .tower-tidal-chips .chip, .tower-energy-cue, ' +
  '.hand :is(.card-name, .card-micro, .card-rule), .tower-cost-forecast, .tray-toolbar button, .hamlet-combat-nav [data-control="hamlet-recall"]';
const sceneInk = '.climb-story p:first-child, .worlds-target :is(strong, .tower-faction), .worlds-hand :is(.card-name, .card-micro)';
const cost = '[data-testid="tower-cost-forecast"]';
const energyCue = '[data-testid="next-turn-energy"]';
const noDoor = p => p.evaluate(() => ![...document.querySelectorAll(':is(dialog[open], .portal-body) :is([data-destination], button, a)')]
  .some(el => ['preview', 'tower:30'].includes(el.dataset.destination) || /\bF30\b/.test(el.textContent)));
async function discovery(p, state, verb, id, lang) {
  await choose(p, verb, id);
  assert.equal(await text(p, '.climb-reader'), [...currentTowerEvent(state).cast, ...currentTowerEvent(state).fixtures].find(x => x.id === id).lore[lang]);
  await closeModal(p);
}
async function combatGesture(p, tile, aim, expect, bytes, capture, commit = false) {
  const baseline = await boxes(p);
  const stable = async () => assert.deepEqual(await boxes(p), baseline, 'unrounded pre-release hit rect delta is 0.00px');
  await focus(p, tile); await p.key('Enter', 13);
  assert.match(await text(p, cost), expect);
  assert.match(await prop(p, tile, 'aria-description'), expect);
  assert.equal(await exists(p, 'dialog[open]'), false);
  await layout(p, '.bands button', combatInk);
  if (capture) await capture();
  await stable(); await p.key('Escape'); await stable();
  const a = await point(p, tile), b = await point(p, aim);
  await touch(p, 'touchStart', a); await stable();
  await touch(p, 'touchMove', { x: a.x, y: a.y - 36 }); await stable();
  await touch(p, 'touchMove', b); await stable();
  assert.match(await text(p, cost), expect);
  assert.ok(await exists(p, '.targeting-arrow[style*="visible"]'));
  await untouched(p, bytes);
  await touch(p, 'touchCancel'); await stable();
  assert.equal(await exists(p, `${cost}:not([hidden])`), false);
  await untouched(p, bytes);
  if (commit) {
    await touch(p, 'touchStart', a); await touch(p, 'touchMove', { x: a.x, y: a.y - 36 }); await touch(p, 'touchMove', b);
    await stable(); await touch(p, 'touchEnd'); await p.settled();
  }
  return baseline;
}
async function race(a, b, lang) {
  await load(a, crossing, lang, 'node');
  await b.evaluate(() => history.replaceState(null, '', './worlds.html'));
  await reload(b, 'node');
  const baseline = await raw(a);
  for (const p of [a, b]) { await choose(p, 'deliver', socketOf(crossing)); await untouched(p, baseline); }
  await holdAdmission(b);
  await Promise.all([a, b].map(p => observeTurns(p, false, WORLDS_SAVE_KEY)));
  try {
    await Promise.all([a, b].map(async p => {
      await pick(p, 'confirm-verb');
      await p.until(() => window.race.queued === 1 && !!document.querySelector('#game[data-save-pending]'));
    }));
    assert.equal(await raw(a), baseline);
  } finally { await b.evaluate(() => { window.releaseAdmission = true; }); }
  await Promise.all([a.settled(), b.settled()]);
  const counts = await Promise.all([a, b].map(p => p.evaluate(() => race.writes.length)));
  assert.deepEqual(counts.toSorted(), [0, 1]);
  const [winner, loser] = counts[0] ? [a, b] : [b, a];
  assert.deepEqual((await writes(winner)).filter(([type]) => type === 'storage'), [['storage', 'setItem', WORLDS_SAVE_KEY]]);
  assert.deepEqual((await writes(loser)).filter(([type]) => type === 'storage'), []);
  assert.ok(await exists(loser, '.save-conflict[open]'));
  assert.ok(await exists(loser, '.bands[data-phase="node"]'));
  assert.equal(await winner.evaluate(() => race.afterMeta.generation - race.beforeMeta.generation), 1);
  const result = await saved(winner);
  assert.deepEqual(result, camp25);
  assert.equal(result.unlockedDepths.filter(id => id === 'tower:25').length, 1);
  assert.equal(result.milestones.filter(seal => seal.depthId === 'tower:24').length, 1);
  await openPortal(winner);
  assert.ok(await exists(winner, '[data-destination="tower:25"]:enabled'));
  assert.equal(await exists(winner, '[data-destination="tower:26"]'), false);
  await reload(loser, 'base', true);
  await untouched(loser, await raw(winner)); assert.deepEqual(await saved(loser), result);
}

const p = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium');
try {
  const b = await p.newPage();
  const requests = [p, b].map(watch);
  for (const page of [p, b]) { await monitor(page); await navigate(page); await ready(page); }
  for (const [w, h] of [[350, 740], [360, 640], [390, 844]]) {
    let english;
    for (const lang of ['en', 'zh-CN']) {
      const en = lang === 'en';
      const capture = label => shot.capture(p, `${w}x${h}-${lang}-${label}`);
      const loading = (state, phase) => load(p, state, lang, phase);
      await Promise.all([p, b].map(page => viewport(page, w, h)));
      let bytes = await loading(cp.camp, 'base');
      await openPortal(p);
      assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-tower-act2] button:enabled')].map(el => el.innerText)),
        en ? ['F24 Tide-Root Crossing', 'F25 Inverted Canopy', 'F26 Dreamtide Well'] : ['F24 潮根渡', 'F25 倒悬林', 'F26 梦潮井']);
      assert.equal(await text(p, '[data-tower-act3] [data-destination="tower:27"]:enabled'), en ? 'F27 Stitched-Banner Bridge' : 'F27 缝旗桥');
      assert.equal(await exists(p, '[data-testid="act3-boundary"], [data-destination="tower:28"]'), false);
      assert.ok(await noDoor(p));
      await openPortal(p, 'echo');
      for (const [i, title] of (en ? ['Tide-Root Crossing', 'Inverted Canopy', 'Dreamtide Well'] : ['潮根渡', '倒悬林', '梦潮井']).entries()) {
        const id = i + 24;
        assert.equal(await text(p, `[data-hamlet-destination="commission"][data-destination="act2:f${id}"]`), `F${id} · ${title}`);
      }
      await layout(p, '.portal-body button, .portal-nav a, .portal-back', '[data-hamlet-destination] strong, [data-hamlet-destination] small');
      await p.evaluate(() => document.querySelector('[data-destination="act3:f27"]').scrollIntoView({ block: 'nearest' }));
      assert.ok(await p.evaluate(() => {
        const dest = document.querySelector('[data-destination="act3:f27"]');
        return dest.getBoundingClientRect().bottom <= dest.closest('.portal-body').getBoundingClientRect().bottom + 0.5;
      }));
      await capture('echo-act2');
      await openPortal(p); await capture('destinations-act2'); await closePortal(p); await untouched(p, bytes);

      for (const [i, rawLegacy] of migration.entries()) {
        bytes = await loading(rawLegacy, 'base');
        const migrated = carried(await saved(p));
        assert.equal(migrated.kilnMode, 'legacy-era');
        await openPortal(p);
        assert.equal((await p.evaluate(() => [...document.querySelectorAll('[data-tower-act1] button')].map(el => el.dataset.destination))).join(','), `kiln:epilogue${i * 6}`);
        assert.ok(await exists(p, '[data-tower-act2] [data-destination="tower:24"]:enabled'));
        assert.equal(await exists(p, '[data-destination="tower:27"]'), false); assert.ok(await noDoor(p));
        await closePortal(p); await untouched(p, bytes);
        await embarkUI(p, 'tower:24'); await ready(p, 'junction');
        const opened = await saved(p);
        assert.equal(opened.activeLeg.packId, 'act2:f24'); assert.equal(opened.revision, migrated.revision + 1);
        assert.deepEqual(opened.milestones, []); assert.deepEqual(opened.stars, migrated.stars);
      }

      bytes = await loading(hoist, 'node');
      assert.equal(await text(p, '.climb-story p'), currentTowerEvent(hoist).intro[lang]);
      assert.equal(await text(p, `${target('lethi')} .tower-faction:has(svg[data-emblem="leaf-vein"])`), en ? 'Elves' : '精灵族');
      assert.equal(await text(p, `${target('rook-of-the-lift')} .tower-faction:has(svg[data-emblem="broken-ring"])`), en ? 'Old Gods' : '古神族');
      assert.match(await prop(p, '.backdrop img', 'src'), /f23-spire\.webp$/);
      await layout(p, '.bands button', sceneInk); await capture('event-emblems');
      await discovery(p, hoist, 'talk', 'lethi', lang); await discovery(p, hoist, 'observe', 'cradle-pins', lang);
      await pick(p, 'settings'); await pick(p, 'floor-pack');
      assert.match(await modalText(p), en ? /F25 · Inverted Canopy/ : /F25 · 倒悬林/);
      await closeModal(p); await untouched(p, bytes);

      const geometry = [];
      bytes = await loading(cp.energy, 'combat');
      assert.match(await text(p, energyCue), en ? /Next turn 2⚡.*Twin-Chamber Pod \+4 BLK/ : /下回合 2⚡.*双腔种荚 \+4 格挡/);
      assert.match(await text(p, '.hero .tower-tidal-chips'), en ? /⊕ 1.*⊖ 1/ : /⊕ 储能 1.*⊖ 过载 1/);
      assert.equal(await prop(p, '[data-tidal-status="energized"]', 'aria-label'), en ? 'Energized 1' : '储能 1');
      assert.equal(await prop(p, '[data-tidal-status="overload"]', 'aria-label'), en ? 'Overload 1' : '过载 1');
      assert.match(await text(p, '.enemy .intent'), en ? /⊖ Overload 1/ : /⊖ 过载 1/);
      assert.ok(await exists(p, '.enemy .tower-faction svg[data-emblem="leaf-vein"]'));
      await layout(p, '.bands button', combatInk); geometry.push(await boxes(p)); await capture('combat-energy');
      await p.tap(target('player'));
      assert.match(await modalText(p), en ? /\(3\+1−2\).*capped at 6.*Twin-Chamber Pod \+4 BLK/s : /\(3\+1−2\).*最多为 6.*双腔种荚 \+4 格挡/s);
      await closeModal(p); await untouched(p, bytes);
      await pick(p, 'end-turn'); await p.settled();
      assert.deepEqual(await saved(p), step(snapshots.get(cp.energy).state, end));
      assert.equal(actor(await saved(p)).block, 4);

      bytes = await loading(cp.stance, 'combat');
      const stanceTile = card(inHand(cp.stance, 'wellbottom-echo').id);
      assert.equal(await text(p, `${stanceTile} .card-micro`), en ? 'Stance · 1→6 BLK' : '架势 · 1→6盾');
      assert.equal(await text(p, `${stanceTile} .cost`), '1');
      await layout(p, '.bands button', combatInk); await capture('combat-stance');
      geometry.push(await combatGesture(p, stanceTile, target('player'), en ? /\+6 BLK · Stance \(discard\)/ : /\+6 甲 · 架势（弃牌）/, bytes, null, true));
      assert.deepEqual(await saved(p), play(snapshots.get(cp.stance).state, 'wellbottom-echo'));
      assert.equal(await exists(p, 'dialog[open]'), false);
      bytes = await loading(cp.canopyStance, 'combat');
      const canopyTile = inHand(cp.canopyStance, 'canopy-ebb').id;
      assert.equal(await text(p, `${card(canopyTile)} .card-micro`), en ? 'Stance · 1→6 BLK' : '架势 · 1→6盾');
      await press(p, card(canopyTile)); await untouched(p, bytes);
      await press(p, target('player')); await p.settled();
      assert.deepEqual(await saved(p), play(snapshots.get(cp.canopyStance).state, 'canopy-ebb'));
      bytes = await loading(cp.zero, 'combat');
      assert.ok(await exists(p, `${card(inHand(cp.zero, 'canopy-ebb').id)}[aria-disabled="true"]:not([data-tidal-mode])`));
      await untouched(p, bytes);

      for (const [state, id, price] of [[cp.blood, 'wellbottom-echo', 15], [cp.canopy, 'canopy-ebb', 12]]) {
        bytes = await loading(state, 'combat');
        assert.equal(await text(p, energyCue), state === cp.blood ? (en ? 'Next turn 2⚡ (3+0−1) · Blood Cost active' : '下回合 2⚡ (3+0−1) · 血契生效') : (en ? 'Blood Cost active' : '血契生效'));
        assert.match(await text(p, '.hero .tower-tidal-chips'), en ? /♦ Blood Cost/ : /♦ 血契/);
        const tile = card(inHand(state, id).id);
        assert.equal(await text(p, `${tile} .cost`), '0');
        const payment = en ? `Pay ${price} HP (${actor(state).hp - price} left) · 0E` : `付 ${price} 生命（剩 ${actor(state).hp - price}）· 0 费`;
        const expect = new RegExp(payment.replace(/[()]/g, '\\$&') + '.*' + (id === 'wellbottom-echo' ? '30' : '18'));
        geometry.push(await combatGesture(p, tile, target(foe(state)), expect, bytes, price === 15 ? () => capture('combat-blood') : null));
        await choose(p, inHand(state, id).id, foe(state)); await p.settled();
        assert.deepEqual(await saved(p), play(snapshots.get(state).state, id, price === 15 ? foe(state) : null));
        assert.equal(actor(await saved(p)).hp, actor(state).hp - price);
      }
      bytes = await loading(cp.lethal, 'combat');
      const refusal = card(inHand(cp.lethal, 'canopy-ebb').id);
      assert.ok(await exists(p, `${refusal}[aria-disabled="true"][data-tidal-mode="lethal"]`));
      const before = await boxes(p); geometry.push(before);
      await p.tap(refusal); await p.tap(refusal);
      assert.equal(await text(p, cost), en ? 'Blocked: needs 13 HP (Blood Cost 12)' : '不可打出：需至少 13 生命（血契 12）');
      assert.match(await text(p, '.enemy .intent'), en ? /♦ Blood Cost/ : /♦ 血契/);
      await layout(p, '.bands button', combatInk); await capture('combat-blood-lethal');
      assert.deepEqual(await boxes(p), before);
      await p.key('Escape'); assert.deepEqual(await boxes(p), before);
      await untouched(p, bytes); assert.equal(actor(await saved(p)).hp, actor(cp.lethal).hp);
      if (en) english = geometry; else assert.deepEqual(geometry, english, 'locale change moves no combat hit rects');

      bytes = await loading(crossing, 'node');
      assert.match(await prop(p, '.backdrop img', 'src'), /f22-marsh\.webp$/);
      await layout(p, '.bands button', `${sceneInk}, .climb-quotes span`);
      await capture('endpoint');
      await choose(p, 'attack', towerQuotes(crossing).duel.championId);
      assert.match(await modalText(p), en ? /Duel.*F25 Inverted Canopy/s : /决斗.*F25 倒悬林/s);
      await closeModal(p);
      await choose(p, 'deliver', socketOf(crossing));
      assert.match(await modalText(p), en ? /Tide Flask.*25.*F25 Inverted Canopy/s : /潮汐瓶.*25.*F25 倒悬林/s);
      await closeModal(p); await untouched(p, bytes);

      bytes = await loading(echo, 'node');
      assert.match(await text(p, '.climb-arrival'), en ? /Supply Echo/ : /回声委托/);
      assert.ok(SUPPLY_ECHO_LOGISTICS.some(event => event.id === currentTowerEvent(echo).id));
      assert.equal(await text(p, '.climb-story p'), currentTowerEvent(echo).intro[lang]);
      await layout(p, '.bands button', sceneInk); await capture('commission'); await untouched(p, bytes);
      await race(p, b, lang);
    }
  }
  for (const page of [p, b]) { await assertOtherSlots(page); assert.equal(await raw(page, CUSTOM_SAVE_KEY), custom); assert.deepEqual(page.errors, []); }
  await assetCount(); await shot.finish();
  console.log(`Worlds Tower Act II: 6 portraits/locales, 6 single-unlock races, 0.00px hit-rect delta, ${requests.reduce((n, count) => n + count(), 0)} allowed requests (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} catch (error) {
  if (p.errors.length) console.error(p.errors);
  throw error;
} finally { await p.close(); }
