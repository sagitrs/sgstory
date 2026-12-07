// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/worlds-tower-act3.mjs [/external/screenshots]
import assert from 'node:assert/strict';
import { resolveTowerCardDef } from '../../src/engine/tower-combat.js';
import { currentTowerEvent, previewTowerPlay, previewTowerRunEndTurn, resolveTowerVerb, towerQuotes, towerReachable } from '../../src/engine/tower-run.js';
import { sealTowerLedgerPages } from '../../src/engine/tower-serialize.js';
import { CUSTOM_SAVE_KEY } from '../../src/ui/custom-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { towerPageKey, WORLDS_SAVE_KEY, worldsTowerCodec } from '../../src/ui/tower-storage.js';
import { SUPPLY_ECHO_LOGISTICS } from '../../src/worlds/hamlet-commission-cards.js';
import { act, embark, end, loadoutFor, play, readyForAct3, select, socketOf, step, toCamp, toRow, until } from '../fixtures/tower-act3-policy.js';
import { at, sceneOf } from '../fixtures/tower-policy.js';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { assetCount, assertOtherSlots, card, closeModal, control, install, modal, monitor, navigate,
  press, raw, ready, reload, saved, shots, target, text, viewport, watch, writes, openPortal, closePortal } from './worlds.mjs';

const clock = performance.now();
const shot = await shots('tower-act3');
const custom = '{"fixture":"untouched custom save bytes"}';
const foe = s => sceneOf(s).combat.enemies[0].id;
const hand = (s, id) => sceneOf(s).combat.hand.find(c => c.cardId === id);
const player = s => sceneOf(s).combat.player;
const wait = (s, n) => Array.from({ length: n }).reduce(x => step(x, end), s);
const deliver = s => act(s, 'deliver', socketOf(s));
const begin = s => act(s, 'duel', towerQuotes(s).duel.championId);
const attack = (s, id) => play(hand(s, id).id, foe(s));
function sequence(s, ...actions) {
  return actions.reduce((x, name) => {
    if (typeof name === 'number') return wait(x, name);
    const c = hand(x, name);
    assert.ok(c, `Missing ${name} on turn ${sceneOf(x).combat.turn}`);
    return step(x, resolveTowerCardDef(sceneOf(x), c).targetMode === 'single-enemy' ? attack(x, name) : play(c.id));
  }, s);
}

// Real reducer histories: no injected hands, curses, relics, seals or low-HP saves.
const camp27 = readyForAct3(32, 'warrior');
const bridge = embark(camp27, 'tower:27', loadoutFor(camp27));
const rivals = select(toRow(bridge, 3), 1);
assert.equal(currentTowerEvent(rivals).id, 'two-hands-one-rope');
const bridgeEnd = until(bridge, s => at(s, 'endpoint'));
const bridgeDuel = begin(bridgeEnd);
let camp29 = toCamp(bridgeDuel);
camp29 = toCamp(embark(camp29, 'tower:28', loadoutFor(camp29)));
for (const track of ['rack', 'appraisal', 'appraisal', 'instruction', 'instruction']) camp29 = act(camp29, 'upgrade-track', track);
const dewLoan = camp29.base.vaultCards.find(c => c.cardId === 'dew-reservoir');
const dawn = select(embark(camp29, 'tower:29', { vaultCardIds: [dewLoan.id], relicIds: ['names-in-brass'] }));
const tide = sequence(until(dawn, s => Boolean(hand(s, 'dew-reservoir')), {}, () => end), 'dew-reservoir');
assert.ok(previewTowerRunEndTurn(tide).nextTurnEnergy > player(tide).maxEnergy);
const belfry = embark(camp29, 'tower:29', { relicIds: ['cork-bracer', 'names-in-brass'],
  vaultCardIds: ['last-stand-spike', 'split-palisade'].map(id => camp29.base.vaultCards.find(c => c.cardId === id).id) });
const rest = until(belfry, s => at(s, 'rest', 8), {}, x => {
  if (at(x, 'fight', 7) && player(x).hp > camp29.base.maxHP - 32) return end;
});
const quiet = act(rest, 'stillness');
const ward = select(quiet);
const rite = wait(ward, 5);
assert.equal(sceneOf(ward).tower.curseImmunity, 1);
assert.equal(sceneOf(wait(ward, 2)).tower.curseImmunity, 0);
assert.ok(!sceneOf(wait(ward, 2)).tower.activeCurseIds.length);
assert.equal(sceneOf(rite).tower.hpLossCount, 2);
assert.ok(sceneOf(rite).tower.usedRelics.includes('cork-bracer'));
const finalDoor = until(ward, s => at(s, 'endpoint'));
const boss = begin(finalDoor);
const pain = sequence(boss, 'split-palisade', 7, 'vigil-bell', 3);
const lethal = sequence(boss, 8, 'shift-toll', 5);
const self = 'split-palisade';
assert.ok(hand(pain, 'pain') && hand(pain, 'doubt') && hand(lethal, 'pain'));
assert.deepEqual(previewTowerPlay(pain, hand(pain, self).id, foe(pain)).hpCostBreakdown,
  { hpBefore: 10, hpAfter: 7, selfHp: 2, painHp: 1, bloodHp: 0, blockedByLethal: false });
assert.equal(previewTowerPlay(lethal, hand(lethal, self).id, foe(lethal)).hpCostBreakdown.blockedByLethal, true);
const duelWon = until(boss, s => at(s, 'clear'));
const finalDeliver = deliver(finalDoor);
const echo = until(embark(camp27, 'act3:f27', {}, 'commission'), s => at(s, 'event'));

const snapshots = new Map([camp27, rivals, rest, rite, pain, lethal, finalDoor, finalDeliver, echo, bridgeEnd, bridgeDuel, duelWon, tide].map(s => {
  const { state, sealedPages } = sealTowerLedgerPages(s, { maxPageBytes: 24 * 1024 });
  const pages = Object.fromEntries(sealedPages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
  return [s, { bytes: worldsTowerCodec({ getItem: key => pages[key] ?? null }).encode(state), pages, state }];
}));
const pinned = s => snapshots.get(s).state;
const pick = (p, id) => press(p, control(id));
const choose = async (p, id, where) => { await press(p, card(id)); await press(p, target(where)); };
const exists = (p, sel) => p.evaluate(s => !!document.querySelector(s), sel);
const attr = (p, sel, name) => p.evaluate((s, n) => document.querySelector(s)?.getAttribute(n), sel, name);
const sheetText = p => text(p, `${modal} .drawer-content`);
const touch = (p, type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
const point = (p, sel) => p.evaluate(s => {
  const { x, y, width, height } = document.querySelector(s).getBoundingClientRect();
  return { x: x + width / 2, y: y + height / 2 };
}, sel);
const geometry = p => p.evaluate(() => [...document.querySelectorAll('.bands button, .stage, .hand, .tray-toolbar, .battle-forecast, .battle-header')]
  .map(el => { const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height]; }));
const stable = async (p, rects) => assert.deepEqual(await geometry(p), rects, 'unrounded pre-release hit-rect delta = 0.00px');
const cost = '[data-testid="tower-cost-forecast"]';
const cue = '[data-testid="tower-status-cue"]';
const completion = '[data-testid="act3-complete"]';

async function untouched(p, bytes, preference = []) {
  assert.deepEqual(await writes(p), preference, 'load and preview do not write or open IDB');
  assert.equal(await raw(p), bytes);
  await assertOtherSlots(p);
  assert.equal(await raw(p, CUSTOM_SAVE_KEY), custom);
}
async function load(p, checkpoint, locale, phase) {
  const { bytes, pages } = snapshots.get(checkpoint);
  await install(p, bytes, locale);
  await p.evaluate((pages, key, custom) => {
    for (const [id, page] of Object.entries(pages)) localStorage.setItem(id, page);
    localStorage.setItem(key, custom);
  }, pages, CUSTOM_SAVE_KEY, custom);
  await reload(p, phase);
  assert.equal(await p.evaluate(() => document.documentElement.lang), locale);
  await untouched(p, bytes);
  return bytes;
}

const combatInk = '.battle-heading, .actor-name, .tower-faction, .intent > span, .chip, .tower-energy-cue, ' +
  '.hand :is(.card-name, .card-micro, .card-rule), .tower-cost-forecast, .tray-toolbar button, .battle-header button';
const sceneInk = '.climb-story p:first-child, .worlds-target :is(strong, .tower-faction), .worlds-hand :is(.card-name, .card-micro)';
async function layout(p, buttons, ink) {
  assert.deepEqual(await p.evaluate(async (buttons, ink) => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(img => img.decode()));
    const game = document.querySelector('#game'), errors = [], rect = el => el.getBoundingClientRect();
    const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
    const items = sel => [...document.querySelectorAll(sel)].filter(visible);
    if (document.documentElement.scrollWidth > innerWidth || game.scrollWidth > innerWidth) errors.push('horizontal overflow');
    for (const el of items(buttons)) {
      const r = rect(el);
      if (r.width < 44 || r.height < 44 || r.left < 0 || r.right > innerWidth + .5 ||
          !el.closest('.drawer-content') && (r.top < 0 || r.bottom > innerHeight + .5)) {
        errors.push(`touch / viewport: ${el.dataset.control ?? el.dataset.targetId} ${JSON.stringify(r)}`);
      }
    }
    for (const el of items('.worlds-target .tower-faction')) {
      const pill = rect(el), button = rect(el.closest('.worlds-target'));
      if (pill.left < button.left + 2 || pill.right > button.right - 2) {
        errors.push(`faction pill needs a 2px inset: ${el.textContent.trim()} ${JSON.stringify([pill, button])}`);
      }
    }
    for (const el of items(ink)) {
      const parent = el.closest('.card-face, .actor-face, button, .climb-story') ?? el;
      const r = rect(parent), range = document.createRange();
      range.selectNodeContents(el);
      // Check text fragments, not whitespace spans or decorative SVG boxes.
      const gutter = el.matches('.tray-toolbar button, .battle-header button') ? 3 : -.5;
      for (const b of range.getClientRects()) {
        if (b.width && (b.left < r.left + gutter || b.right > r.right - gutter || b.top < r.top - .5 || b.bottom > r.bottom + .5)) {
          errors.push(`clipped ink / gutter: ${el.textContent.trim()} ${JSON.stringify([b, r])}`);
        }
      }
      if (el.matches('.tower-energy-cue')) {
        const cue = rect(el), recall = rect(document.querySelector('.battle-header button'));
        if (cue.left < recall.right && cue.right > recall.left && cue.top < recall.bottom && cue.bottom > recall.top) {
          errors.push('combat cue overlaps Recall');
        }
      }
    }
    return errors;
  }, buttons, ink), []);
}

async function gesture(p, tile, aim, expected, bytes, capture) {
  const rects = await geometry(p);
  await p.evaluate(sel => document.querySelector(sel).focus({ preventScroll: true }), tile);
  await p.key('Enter', 13);
  assert.match(await text(p, cost), expected);
  assert.match(await attr(p, tile, 'aria-description'), expected);
  await stable(p, rects);
  await layout(p, '.bands button', combatInk);
  await capture();
  await p.key('Escape'); await stable(p, rects);
  const a = await point(p, tile), b = await point(p, aim);
  await touch(p, 'touchStart', a); await stable(p, rects);
  await touch(p, 'touchMove', { x: a.x, y: a.y - 36 }); await stable(p, rects);
  await touch(p, 'touchMove', b); await stable(p, rects);
  assert.match(await text(p, cost), expected);
  assert.ok(await exists(p, '.targeting-arrow[style*="visible"]'));
  await untouched(p, bytes);
  await touch(p, 'touchCancel'); await stable(p, rects);
  assert.equal(await exists(p, `${cost}:not([hidden])`), false);
  await untouched(p, bytes);
}

async function verifyCompletion(p, ending, capture) {
  await openPortal(p);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-hamlet-destination="chronicle"]:enabled')]
    .map(el => el.dataset.destination).filter(id => id.startsWith('tower:'))), Array.from({ length: 9 }, (_, i) => `tower:${21 + i}`));
  assert.ok(await exists(p, '[data-tower-side] [data-destination="side:marsh"]:enabled'));
  assert.equal(await exists(p, `.portal-body :is([data-destination="tower:30"], [data-destination="preview"], [data-testid="act3-boundary"])`), false);
  assert.equal(await exists(p, `${completion} :is(button, a, [tabindex], [role="button"])`), false);
  assert.equal(await p.evaluate(() => [...document.querySelectorAll('.portal-body button')].some(el => /\bF30\b/.test(el.innerText))), false);
  assert.match(await text(p, completion), /F21–F29.*F29/s);
  assert.match(await text(p, completion), ending);
  await layout(p, '.portal-body button, .portal-nav a, .portal-back', `.portal-body [data-destination] :is(strong, small), ${completion} :is(strong, p)`);
  const fit = await p.evaluate(sel => {
    const seal = document.querySelector(sel), body = seal.closest('.portal-body');
    return { bottom: seal.getBoundingClientRect().bottom, limit: body.getBoundingClientRect().bottom,
      heights: [...body.children].map(el => [el.dataset.towerAct1 !== undefined ? 'Act I' : el.tagName, el.getBoundingClientRect().height]) };
  }, completion);
  assert.ok(fit.bottom <= fit.limit, `all nine destinations, the side-route and the seal fit the initial Portal: ${JSON.stringify(fit)}`);
  if (capture) await capture();
  await closePortal(p);
}

async function race(a, b, locale) {
  const bytes = await load(a, bridgeEnd, locale, 'node');
  await b.evaluate(() => history.replaceState(null, '', './worlds.html'));
  await reload(b, 'node');
  for (const page of [a, b]) {
    await choose(page, 'deliver', socketOf(bridgeEnd));
    assert.match(await sheetText(page), /F28/);
    await untouched(page, bytes);
  }
  await holdAdmission(b);
  await Promise.all([a, b].map(p => observeTurns(p, false, WORLDS_SAVE_KEY)));
  try {
    await Promise.all([a, b].map(async p => {
      await pick(p, 'confirm-verb');
      await p.until(() => window.race.queued === 1 && !!document.querySelector('#game[data-save-pending]'));
    }));
    assert.equal(await raw(a), bytes);
  } finally { await b.evaluate(() => { window.releaseAdmission = true; }); }
  await Promise.all([a.settled(), b.settled()]);
  const counts = await Promise.all([a, b].map(p => p.evaluate(() => window.race.writes.length)));
  assert.deepEqual(counts.toSorted(), [0, 1]);
  const [winner, loser] = counts[0] ? [a, b] : [b, a];
  assert.deepEqual((await writes(winner)).filter(([type]) => type === 'storage'), [['storage', 'setItem', WORLDS_SAVE_KEY]]);
  assert.deepEqual((await writes(loser)).filter(([type]) => type === 'storage'), []);
  assert.ok(await exists(loser, '.save-conflict[open]'));
  assert.ok(await exists(loser, '.bands[data-phase="node"]'));
  assert.equal(await winner.evaluate(() => race.afterMeta.generation - race.beforeMeta.generation), 1);
  const result = await saved(winner);
  assert.deepEqual(result, deliver(pinned(bridgeEnd)));
  assert.equal(result.unlockedDepths.filter(id => id === 'tower:28').length, 1);
  assert.equal(result.milestones.filter(seal => seal.depthId === 'tower:27').length, 1);
  await openPortal(winner);
  assert.ok(await exists(winner, '[data-destination="tower:28"]:enabled'));
  assert.equal(await exists(winner, '[data-destination="tower:29"]'), false);
  await reload(loser, 'base', true);
  await untouched(loser, await raw(winner));
  assert.deepEqual(await saved(loser), result);
}

const p = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium');
try {
  const b = await p.newPage();
  const requests = [p, b].map(watch);
  for (const page of [p, b]) { await monitor(page); await navigate(page); await ready(page); }
  for (const [width, height] of [[350, 740], [360, 640], [390, 844]]) for (const locale of ['en', 'zh-CN']) {
    const en = locale === 'en';
    const capture = label => shot.capture(p, `${width}x${height}-${locale}-${label}`);
    const loading = (s, phase) => load(p, s, locale, phase);
    await Promise.all([p, b].map(page => viewport(page, width, height)));
    let bytes = await loading(finalDeliver, 'base');
    await verifyCompletion(p, en ? /Deliver/ : /交付/, () => capture('destinations-act3'));
    await untouched(p, bytes);

    bytes = await loading(rivals, 'node');
    assert.equal(await text(p, '.climb-story p'), currentTowerEvent(rivals).intro[locale]);
    assert.equal(await text(p, `${target('jus')} .tower-faction:has(svg[data-emblem="stitched-banner"])`), en ? 'Humans' : '人族');
    assert.equal(await text(p, `${target('kel')} .tower-faction:has(svg[data-emblem="horned-bell"])`), en ? 'Demons' : '魔族');
    assert.match(await attr(p, '.backdrop img', 'src'), /f21-kiln\.webp$/);
    await layout(p, '.bands button', sceneInk); await capture('event-emblems');
    await choose(p, 'talk', 'kel');
    assert.equal(await text(p, '.climb-reader'), currentTowerEvent(rivals).cast.find(c => c.id === 'kel').lore[locale]);
    await closeModal(p);
    await pick(p, 'settings'); await pick(p, 'floor-pack');
    assert.match(await sheetText(p), en ? /F27 · Stitched-Banner Bridge/ : /F27 · 缝旗桥/);
    await closeModal(p); await untouched(p, bytes);

    bytes = await loading(rest, 'node');
    for (const [id, name] of [['heal', en ? 'Rest' : '休整'], ['upgrade', en ? 'Smith' : '锻造'], ['stillness', en ? 'Stillness' : '静养']]) {
      assert.equal(await text(p, `${control(id)} .card-name`), name);
    }
    assert.match(await text(p, `${control('stillness')} .card-micro`), /30%/);
    await layout(p, '.bands button', sceneInk); await capture('rest-stillness');
    await pick(p, 'stillness');
    const { heal } = resolveTowerVerb(rest, 'stillness').params;
    assert.match(await sheetText(p), en ? new RegExp(`\\+${heal} HP.*block the first curse`, 's') : new RegExp(`\\+${heal} 生命.*抵挡首次诅咒`, 's'));
    await untouched(p, bytes);
    await pick(p, 'confirm-verb'); await ready(p, 'map');
    assert.deepEqual(await saved(p), act(pinned(rest), 'stillness'));
    await pick(p, `select-node-${towerReachable(quiet)[0].id}`); await ready(p, 'combat');
    assert.match(await text(p, cue), en ? /HP lost: 0.*Curse Ward/ : /本战失血 0 次.*静养免咒/);
    await pick(p, 'end-turn'); await p.settled();
    assert.match(await text(p, '.enemy .intent'), en ? /Doubt|Pain/ : /疑虑|疼痛/);
    await pick(p, 'end-turn'); await p.settled();
    assert.equal(await exists(p, '[data-testid="curse-ward"]'), false);
    const rested = act(pinned(rest), 'stillness');
    assert.deepEqual(await saved(p), wait(step(rested, resolveTowerVerb(rested, 'select-node', towerReachable(rested)[0].id).command), 2));

    bytes = await loading(bridgeDuel, 'combat');
    assert.match(await text(p, '.enemy .intent[data-morning-rite]'), en ? /☀ Morning Rite 1/ : /☀ 晨仪 1/);
    await untouched(p, bytes);
    await pick(p, 'end-turn'); await p.settled();
    await p.tap(target(foe(bridgeDuel)));
    assert.match(await sheetText(p), en ? /☀ Morning Rite 1.*after Poison/s : /☀ 晨仪 1.*中毒/s);
    await closeModal(p);

    bytes = await loading(tide, 'combat');
    assert.match(await text(p, cue), en ? /HP lost: \d+.*4⚡/ : /本战失血 \d+ 次.*4⚡/);
    await layout(p, '.bands button', combatInk);
    await p.tap(target('player'));
    assert.match(await sheetText(p), en ? /Next turn 4⚡/ : /下回合 4⚡/);
    await closeModal(p); await untouched(p, bytes);

    bytes = await loading(rite, 'combat');
    assert.equal(await text(p, '[data-testid="hp-lost"]'), en ? 'HP lost: 2' : '本战失血 2 次');
    assert.equal(await text(p, '[data-testid="cork-bracer-fired"]'), en ? 'Cork Bracer' : '软木护腕');
    assert.equal(await attr(p, '.hero .chip[data-morning-rite]', 'aria-label'), en ? 'Morning Rite 1' : '晨仪 1');
    await p.tap(target('player')); assert.match(await sheetText(p), en ? /☀ Morning Rite 1.*after Poison/s : /☀ 晨仪 1.*中毒/s);
    await closeModal(p);
    await pick(p, 'items');
    assert.match(await text(p, '.inspector[open]'), en ? /Cork Bracer/ : /软木护腕/);
    await p.key('Escape');
    const spike = card(hand(rite, 'last-stand-spike').id);
    assert.match(await text(p, `${spike} .card-micro`), en ? /12 dmg · H 2/ : /12 伤 · 失血 2 次/);
    await gesture(p, spike, target(foe(rite)), en ? /18 DMG/ : /18 伤/, bytes, () => capture('combat-rite-h'));

    bytes = await loading(pain, 'combat');
    const doubt = en ? 'Next turn: Weak 1' : '下回合虚弱 1';
    assert.equal(await text(p, '[data-testid="doubt-next"]'), doubt);
    assert.equal(await attr(p, control('end-turn'), 'aria-description'), doubt);
    const payment = en ? /10 HP; Self 2, Pain 1 → 7 left/ : /生命 10；自损 2、疼痛 1 → 剩 7/;
    const tile = card(hand(pain, self).id);
    await gesture(p, tile, target(foe(pain)), payment, bytes, () => capture('combat-pain-doubt'));
    const baseline = await geometry(p);
    await pick(p, 'settings'); await pick(p, en ? 'lang-zh' : 'lang-en'); await closeModal(p); await stable(p, baseline);
    await pick(p, 'settings'); await pick(p, en ? 'lang-en' : 'lang-zh'); await closeModal(p); await stable(p, baseline);
    await untouched(p, bytes, Array.from({ length: 2 }, () => ['storage', 'setItem', LOCALE_KEY]));
    await choose(p, hand(pain, self).id, foe(pain)); await p.settled();
    const paid = await saved(p);
    assert.deepEqual(paid, step(pinned(pain), attack(pain, self)));
    assert.equal(player(paid).hp, 7);
    assert.equal(previewTowerRunEndTurn(paid).doubtWeak, 1);
    await pick(p, 'end-turn'); await p.settled();
    assert.deepEqual(await saved(p), step(paid, end));

    bytes = await loading(lethal, 'combat');
    const refused = card(hand(lethal, self).id);
    assert.equal(await attr(p, refused, 'aria-disabled'), 'true');
    const before = await geometry(p);
    await p.tap(refused); await p.tap(target(foe(lethal))); await p.tap(refused);
    assert.match(await text(p, cost), en ? /3 HP; Self 2, Pain 1 → lethal, 0 HP paid/ : /生命 3；自损 2、疼痛 1 → 致死，扣除 0 生命/);
    assert.equal(await attr(p, cost, 'data-tone'), 'danger');
    assert.equal(player(await saved(p)).hp, 3);
    await stable(p, before); await layout(p, '.bands button', combatInk); await capture('combat-lethal');
    await p.key('Escape'); await stable(p, before); await untouched(p, bytes);

    bytes = await loading(finalDoor, 'node');
    assert.match(await attr(p, '.backdrop img', 'src'), /f23-spire\.webp$/);
    assert.match(await text(p, '.climb-quotes'), en ? /Duel.*Bell Clapper/s : /决斗.*钟舌/s);
    await layout(p, '.bands button', `${sceneInk}, .climb-quotes span`); await capture('endpoint-f29');
    await choose(p, 'attack', towerQuotes(finalDoor).duel.championId);
    assert.match(await sheetText(p), en ? /final floor.*F20/ : /末钟楼.*F20/);
    await closeModal(p);
    await choose(p, 'deliver', socketOf(finalDoor));
    assert.match(await sheetText(p), en ? /Bell Clapper.*F20/s : /钟舌.*F20/s);
    await untouched(p, bytes);
    await pick(p, 'confirm-verb'); await ready(p, 'base');
    assert.deepEqual(await saved(p), deliver(pinned(finalDoor)));

    if (width === 350) {
      // Exercise the return UI from a real Duel victory (including its pending draft).
      await loading(duelWon, 'reward');
      await pick(p, 'hamlet-recall'); await pick(p, 'hamlet-confirm-return'); await ready(p, 'base');
      assert.equal((await saved(p)).lastReturn.reason, 'duel-win');
      await verifyCompletion(p, en ? /Duel/ : /决斗/);
    }

    bytes = await loading(echo, 'node');
    assert.match(await text(p, '.climb-arrival'), en ? /Supply Echo/ : /回声委托/);
    assert.ok(SUPPLY_ECHO_LOGISTICS.some(event => event.id === currentTowerEvent(echo).id));
    assert.equal(await text(p, '.climb-story p'), currentTowerEvent(echo).intro[locale]);
    await layout(p, '.bands button', sceneInk); await capture('commission'); await untouched(p, bytes);
    await race(p, b, locale);
  }
  for (const page of [p, b]) {
    await assertOtherSlots(page);
    assert.equal(await raw(page, CUSTOM_SAVE_KEY), custom);
    assert.deepEqual(page.errors, []);
  }
  await assetCount(); await shot.finish();
  console.log(`Worlds Tower Act III: 6 portraits/locales, 6 real two-tab unlock races, 0.00px hit-rect delta, ${requests.reduce((n, count) => n + count(), 0)} allowed requests (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} catch (error) {
  if (p.errors.length) console.error(p.errors);
  throw error;
} finally { await p.close(); }
