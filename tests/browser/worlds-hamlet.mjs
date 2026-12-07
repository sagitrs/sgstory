// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/worlds-hamlet.mjs [/external/screenshots]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { currentHamletEvent, quoteReturn } from '../../src/engine/hamlet-run.js';
import { towerReachable } from '../../src/engine/tower-run.js';
import { act as towerAct, recall as towerRecall } from '../fixtures/tower-policy.js';
import { CUSTOM_SAVE_KEY } from '../../src/ui/custom-storage.js';
import { WORLDS_SAVE_KEY, worldsHamletCodec } from '../../src/ui/hamlet-storage.js';
import { at, embark, recall, start, until } from '../fixtures/hamlet-policy.js';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { assetCount, assertOtherSlots, carried, closeModal, control, encode, install, modal, monitor, navigate, press,
  raw, ready, reload, saved, shots, text, viewport, watch, writes, openPortal, closePortal } from './worlds.mjs';

const clock = performance.now(), shot = await shots('hamlet');
const p = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium');
const codec = worldsHamletCodec();
const cases = [[350, 740], [360, 640], [390, 844]].flatMap(([w, h]) => ['en', 'zh-CN'].map(lang => [w, h, lang]));
const custom = '{"untouched":"sgstory.custom.v1"}';
const tap = (page, id) => page.tap(control(id));
const confirm = page => tap(page, 'confirm-verb');
const drawer = `${modal} .drawer-content`;
const activeRecall = page => tap(page, 'hamlet-recall');
const returnToCamp = async page => { await tap(page, 'hamlet-confirm-return'); await ready(page, 'base'); };
const noWrites = async (page, before = []) => assert.deepEqual(await writes(page), before);
const legacyBytes = encode((await readFile(new URL('../fixtures/worlds-v5/mid-fight.json', import.meta.url), 'utf8')).trim());
const carryBytes = encode((await readFile(new URL('../fixtures/worlds-v5/keepsakes-carry.json', import.meta.url), 'utf8')).trim());
const fresh = start(0);
const reward = until(embark(fresh, 'kiln', { principal: 18 }), s => at(s, 'reward') && s.activeLeg.scheduledWinsThisLeg === 3, { elite: true });
const quote = quoteReturn(reward);
const rare = quote.eligibleSpoils.find(spoil => spoil.relicId === 'warning-coil');
assert.ok(rare);
const stocked = recall(reward, { keptIds: [rare.id] });
const echo = until(embark(fresh, 'f21-3', { principal: 50 }, 'commission'), s => at(s, 'event'), { deliver: true });
const echoClear = until(echo, s => at(s, 'clear'), { deliver: true });
const bossClear = until(embark(fresh, 'kiln', { principal: 50 }), s => at(s, 'clear'));

async function load(page, state, locale, phase) {
  const bytes = typeof state === 'string' ? state : codec.encode(state);
  await install(page, bytes, locale);
  await page.evaluate((key, value) => localStorage.setItem(key, value), CUSTOM_SAVE_KEY, custom);
  await reload(page, phase);
  assert.equal(await raw(page), bytes);
  assert.equal(await page.evaluate(() => document.documentElement.lang), locale);
  await noWrites(page);
}

async function fit(page, selector) {
  assert.deepEqual(await page.evaluate(sel => [...document.querySelectorAll(sel)].filter(node => node.getClientRects().length).flatMap(node => {
    const r = node.getBoundingClientRect();
    const overflow = node.scrollWidth > node.clientWidth + 1;
    return r.left < 0 || r.right > innerWidth + .5 || overflow ? [node.className || node.dataset.control || node.tagName] : [];
  }), selector), [], selector);
}
async function touchTargets(page, selector) {
  assert.deepEqual(await page.evaluate(sel => [...document.querySelectorAll(sel)].filter(node => node.getClientRects().length).flatMap(node => {
    const { width, height } = node.getBoundingClientRect();
    return Math.min(width, height) < 44 ? [node.dataset.control ?? node.name] : [];
  }), selector), [], selector);
}
async function choose(page, name, value) {
  await page.evaluate((name, value) => {
    const input = [...document.querySelectorAll('dialog[open] input')].find(input => input.name === name && input.value === value);
    if (!input || input.disabled) throw new Error(`Cannot pick ${name}=${value}`);
    input.click();
  }, name, value);
}
async function pack(page, locale) {
  await tap(page, 'settings'); await tap(page, 'floor-pack');
  assert.equal(await text(page, `${modal} h2`), locale === 'en' ? 'Floor Pack' : '本层卡池');
  assert.match(await text(page, `${drawer} .floor-pack-summary`), /F21-3★/);
  assert.doesNotMatch(await text(page, drawer), /Patchwork Repairman|Splint Bench|夹板凳/);
  await closeModal(page);
}

async function race(a, b, starting, phase, prepare, confirmId, expected) {
  await load(a, starting, 'en', phase); await reload(b, phase);
  const baseline = await raw(a);
  for (const page of [a, b]) { await prepare(page); await noWrites(page); }
  // Force both tabs to queue a real coordinator transaction before either can write.
  await holdAdmission(b);
  await Promise.all([a, b].map(page => observeTurns(page, false, WORLDS_SAVE_KEY)));
  try {
    await Promise.all([a, b].map(async page => {
      await press(page, control(confirmId));
      await page.until(() => window.race.queued === 1 && !!document.querySelector('#game[data-save-pending]'));
    }));
    assert.equal(await raw(a), baseline);
  } finally { await b.evaluate(() => { window.releaseAdmission = true; }); }
  await Promise.all([a.settled(), b.settled()]);
  const conflicts = await Promise.all([a, b].map(page => page.evaluate(() => !!document.querySelector('.save-conflict[open]'))));
  assert.equal(conflicts.filter(Boolean).length, 1);
  const [loser, winner] = conflicts[0] ? [a, b] : [b, a];
  assert.equal((await writes(loser)).filter(([, op]) => op === 'setItem').length, 0);
  assert.equal((await writes(winner)).filter(([, op]) => op === 'setItem').length, 1);
  assert.deepEqual(await saved(winner), expected);
  await reload(loser, 'base', true);
  assert.equal(await raw(loser), await raw(winner));
  assert.deepEqual(await saved(loser), expected); await noWrites(loser);
}

let maxDelta = 0;
async function dragBeforeRelease(page) {
  const boxes = () => page.evaluate(() => [...document.querySelectorAll('.bands button')].map(el => {
    const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height];
  }));
  const data = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.hand [data-card-id]:not([aria-disabled="true"])')];
    const card = cards.find(card => card.dataset.origin === 'class' && card.dataset.cardType === 'attack') ?? cards[0];
    const enemy = document.querySelector('.enemy');
    const center = el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; };
    return [center(card), center(enemy)];
  });
  const touch = (type, points) => page.command('Input.dispatchTouchEvent', { type, touchPoints: points });
  const baseline = await boxes(), before = await writes(page), bytes = await raw(page);
  await touch('touchStart', [data[0]]);
  await touch('touchMove', [{ x: data[0].x, y: data[0].y - 45 }]);
  await touch('touchMove', [data[1]]);
  await page.until(() => !!document.querySelector('[data-card-state="dragging"], [data-card-state="armed"]'));
  const during = await boxes();
  assert.equal(during.length, baseline.length);
  const delta = Math.max(...during.flatMap((r, i) => r.map((n, j) => Math.abs(n - baseline[i][j]))));
  assert.equal(delta, 0); maxDelta = Math.max(maxDelta, delta);
  await touch('touchCancel', []);
  assert.equal(await raw(page), bytes); await noWrites(page, before);
}

let requests;
try {
  requests = watch(p); await monitor(p); await navigate(p); await ready(p, 'base');
  for (const [w, h, lang] of cases) {
    const en = lang === 'en';
    const capture = async label => {
      await p.evaluate(() => document.fonts.ready.then(() => Promise.all([...document.images].map(image => image.decode().catch(() => {})))).then(() => 0));
      await shot.capture(p, `${w}x${h}-${lang}-${label}`);
    };
    await viewport(p, w, h);
    await load(p, fresh, lang, 'base');
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.hamlet-building')].map(b => {
      const { x, y } = b.getBoundingClientRect(); return [x, y, b.querySelectorAll('.hamlet-key-stat').length, b.children.length];
    }).map(([x, y, count, children], i, all) => [x === all[i % 2][0], y === all[i & 2][1], count, children])),
    Array.from({ length: 4 }, () => [true, true, 1, 3]));
    assert.equal(await p.evaluate(() => new Set([...document.querySelectorAll('.hamlet-building')].map(b => b.offsetLeft)).size), 2);
    assert.equal(await p.evaluate(() => new Set([...document.querySelectorAll('.hamlet-building')].map(b => b.offsetTop)).size), 2);
    assert.equal(await p.evaluate(() => document.querySelectorAll('progress, .camp-stage [data-hamlet-track]').length), 0);
    await fit(p, '.camp-stage, .hamlet-building, .hamlet-hud, .camp-footer'); await touchTargets(p, '.bands button');
    assert.equal(await p.evaluate(() => { const c = document.querySelector('.camp-stage'); return c.scrollHeight <= c.clientHeight; }), true);
    await capture('camp');
    await tap(p, 'hamlet-building-training-hall');
    assert.equal(await p.evaluate(() => document.querySelectorAll('[data-hamlet-track]').length), 2);
    assert.ok((await text(p, drawer)).includes(en ? 'Pay 55G: Extra Cards 2 → 3 (44G left)' : '付 55G，出征牌格 2→3，剩 44G'));
    await touchTargets(p, `${modal} button`); await fit(p, `${drawer}, [data-hamlet-track]`); await noWrites(p);
    await capture('building'); await closeModal(p); await noWrites(p);
    await tap(p, 'hamlet-building-training-hall'); await tap(p, 'hamlet-upgrade-card-case'); await closeModal(p); await noWrites(p);
    await tap(p, 'hamlet-building-training-hall'); await tap(p, 'hamlet-upgrade-card-case'); await confirm(p); await p.settled();
    const upgraded = towerAct(carried(fresh), 'upgrade-track', 'card-case');
    assert.deepEqual(await saved(p), upgraded);
    await reload(p, 'base'); await noWrites(p);
    assert.match(await text(p, '.hamlet-building .hamlet-key-stat'), en ? /\+3 Cards/ : /额外牌 3/);

    await load(p, stocked, lang, 'base');
    await fit(p, '.hamlet-hud, .hamlet-hud button');
    await touchTargets(p, '.hamlet-hud button');
    assert.deepEqual(await p.evaluate(() => {
      const hud = document.querySelector('.hamlet-hud');
      const settings = hud.querySelector('[data-control="settings"]');
      const treasury = hud.querySelector('.hamlet-treasury b');
      const hasGutter = () => hud.getBoundingClientRect().right - settings.getBoundingClientRect().right >= 8 &&
        hud.scrollWidth === hud.clientWidth;
      const original = treasury.textContent;
      // Stress the layout with a wider amount without mutating the campaign.
      const stockedFits = hasGutter();
      try { treasury.textContent = '1200G'; return [stockedFits, hasGutter()]; }
      finally { treasury.textContent = original; }
    }), [true, true], 'injured camp keeps a right gutter with both three- and four-digit treasury balances');
    assert.equal(await p.evaluate(() => !!document.querySelector('.hamlet-hud [data-control="hamlet-aid"]')), false);
    await tap(p, 'hamlet-building-hearth-infirmary');
    await tap(p, 'hamlet-aid');
    assert.match(await text(p, drawer), /15.*20G|20G.*15/); await closeModal(p); await noWrites(p);
    await tap(p, 'hamlet-vault');
    assert.match(await text(p, '[data-vault-group="vaultRelics"]'), en ? /Reliquary · Appraisal Desk Lv 1/ : /器物库 · 鉴定台 1 级/);
    await fit(p, `${drawer}, .hamlet-row`); await capture('vault');
    await tap(p, `hamlet-salvage-${rare.relicId}`);
    assert.match(await text(p, drawer), /20G/); await noWrites(p); await closeModal(p);
    await tap(p, 'hamlet-vault'); await tap(p, `hamlet-salvage-${rare.relicId}`); await confirm(p); await p.settled();
    assert.deepEqual(await saved(p), towerAct(carried(stocked), 'salvage-relic', rare.relicId));
    await reload(p, 'base'); await noWrites(p);
    await openPortal(p);
    assert.match(await text(p, '.portal-body'), en ? /Act I/ : /第一幕/);
    await openPortal(p, 'echo');
    assert.match(await text(p, '.portal-body'), en ? /Supply Echo.*the Chronicle does not change/is : /回声委托.*不改变正史/s);
    await capture('destinations');
    await tap(p, 'hamlet-destination-f21-3');
    assert.match(await text(p, '.hamlet-slots'), en ? /Core 10 \+ Extra 0\/2\s+Relics 0\/1/ : /核心 10 \+ 额外 0\/2\s+遗物 0\/1/);
    await p.evaluate(() => {
      const field = document.querySelector('#hamlet-principal');
      field.value = '999'; field.dispatchEvent(new Event('change', { bubbles: true }));
      if (field.value !== field.max) throw new Error('principal not clamped');
      field.value = '18'; field.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await touchTargets(p, `${modal} button, ${modal} #hamlet-principal, ${modal} .hamlet-field`); await capture('loadout');
    await tap(p, 'hamlet-review'); await noWrites(p); await capture('embark-confirm');
    await tap(p, 'hamlet-depart'); await ready(p, 'junction');
    const admission = towerReachable(await saved(p))[0];
    await tap(p, `select-node-${admission.id}`); await ready(p, 'combat');
    const fight = await saved(p), bytes = await raw(p);
    assert.equal(fight.activeLeg.principalLeft, 18);
    await reload(p, 'combat'); await noWrites(p);
    await capture('combat'); await pack(p, lang); await noWrites(p);
    await fit(p, '.hand .card-micro, .hamlet-combat-nav, .worlds-rating');
    await touchTargets(p, `${control('hamlet-recall')}`);
    assert.ok(await p.evaluate(s => {
      const a = document.querySelector(s).getBoundingClientRect();
      return [...document.querySelectorAll('.enemy, .hand, .hud nav, .piles, .tray-toolbar')].every(el => {
        const b = el.getBoundingClientRect(); return a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
      });
    }, control('hamlet-recall')));
    await dragBeforeRelease(p);
    await activeRecall(p); assert.match(await text(p, drawer), en ? /18G principal.*no earned gold or new spoils/s : /18G 全带回.*均不带回/s);
    assert.equal(await p.evaluate(() => document.querySelector('.targeting-arrow').hidden || document.querySelector('.targeting-arrow').hasAttribute('hidden')), true);
    await capture('combat-recall'); await noWrites(p); await closeModal(p); await noWrites(p); assert.equal(await raw(p), bytes);
    assert.deepEqual(await saved(p), fight);
    await activeRecall(p); await returnToCamp(p); assert.deepEqual(await saved(p), towerRecall(fight));
    await reload(p, 'base'); assert.ok(await text(p, '[data-testid="last-return"]')); await noWrites(p);
    assert.deepEqual(await p.evaluate(() => window.announcements), []);

    await load(p, reward, lang, 'reward'); await activeRecall(p);
    assert.match(await text(p, drawer), en ? /Of 82G earned this leg, 41G returns/ : /新赚 82G，能带回 41G/);
    assert.equal(await text(p, control('hamlet-pick-first')), en ? 'Pick 1 card first' : '先选 1 张牌');
    await choose(p, 'keptIds', rare.id);
    await touchTargets(p, `${modal} button, ${modal} .hamlet-field`); await fit(p, `${drawer}, ${modal} .hamlet-field`);
    await noWrites(p); await capture('safe-recall');
    await returnToCamp(p); assert.deepEqual(await saved(p), stocked);
    assert.ok((await saved(p)).base.vaultRelics.includes(rare.relicId));

    await load(p, echo, lang, 'node');
    assert.match(await text(p, '.climb-arrival'), en ? /Supply Echo/ : /回声委托/);
    assert.equal(await text(p, '.climb-story p'), currentHamletEvent(echo).intro[lang]);
    assert.ok(await p.evaluate(() => { const s = document.querySelector('.climb-story'); return s.scrollHeight <= s.clientHeight; }));
    await fit(p, '.climb-story, .climb-arrival, .worlds-hand .card'); await capture('echo-logistics');
    await tap(p, 'read-story'); await closeModal(p); await pack(p, lang); await noWrites(p);

    await load(p, legacyBytes, lang, 'combat');
    assert.equal(await text(p, '[data-testid="legacy-bridge"]'), en ?
      'This expedition finishes under prior rules; the F20 camp opens once it concludes.' : '此行按旧规则完成，结束后开放营地。');
    assert.equal((await saved(p)).schema, 'worlds/5');
    assert.ok(await p.evaluate(() => !!document.querySelector('.enemy') && !document.querySelector('[data-control="hamlet-recall"]')));
    await fit(p, '.hamlet-bridge, .hud'); await capture('legacy-bridge');
    await noWrites(p); await assertOtherSlots(p); assert.equal(await raw(p, CUSTOM_SAVE_KEY), custom);
  }

  // Pending drafts present an in-place choice; clear rewards never become retreat loot.
  await load(p, reward, 'en', 'reward'); await activeRecall(p); await tap(p, 'hamlet-pick-first');
  assert.equal(await p.evaluate(() => document.activeElement.closest('.worlds-hand') !== null), true);
  await noWrites(p);
  for (const clear of [bossClear, echoClear]) {
    await load(p, clear, 'en', 'reward'); await activeRecall(p);
    const q = quoteReturn(clear), finalDraftCardId = q.draft[0] ?? null, commissionRelicId = q.commissionRelics[0] ?? null;
    if (finalDraftCardId) await choose(p, 'finalDraftCardId', finalDraftCardId);
    if (commissionRelicId) await choose(p, 'commissionRelicId', commissionRelicId);
    await noWrites(p); await returnToCamp(p);
    assert.deepEqual(await saved(p), recall(clear, { finalDraftCardId, commissionRelicId }));
  }
  await load(p, carryBytes, 'en', 'base'); await openPortal(p); await tap(p, 'hamlet-destination-tower:21');
  assert.match(await text(p, drawer), /Frequency Jam/); await closeModal(p); await noWrites(p);

  const b = await p.newPage(); const countSecond = watch(b); await monitor(b); await navigate(b); await ready(b);
  await race(p, b, reward, 'reward', async page => {
    await activeRecall(page); await choose(page, 'keptIds', rare.id);
  }, 'hamlet-confirm-return', stocked);
  await race(p, b, fresh, 'base', async page => {
    await tap(page, 'hamlet-building-training-hall'); await tap(page, 'hamlet-upgrade-card-case');
  }, 'confirm-verb', towerAct(carried(fresh), 'upgrade-track', 'card-case'));
  for (const page of [p, b]) {
    await assertOtherSlots(page); assert.equal(await raw(page, CUSTOM_SAVE_KEY), custom); assert.deepEqual(page.errors, []);
  }
  await assetCount(); await shot.finish();
  console.log(`Worlds Hamlet: ${cases.length} portrait/locale combinations, two two-tab races (return and upgrade), ${maxDelta.toFixed(2)}px pre-release hit-rect delta, ${requests() + countSecond()} allowed requests (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} finally { await p.close(); }
