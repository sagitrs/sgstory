// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/card-lab.mjs [/external/screenshots]
import { assertSandbox, expandExpert, monitorStoryReads, observedWrites as writes, sourceRoute } from './e4-sandbox.mjs';
import assert from 'node:assert/strict';
import { assertCreated, savedCustom, creationKey, customBytes, customKeyFor, defaultCup, installCustom } from './e5-codecs.mjs';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { card, closeModal, control, install, modal, navigate, openSandbox, press, ready, reload,
  target, text, viewport, waitModal } from './worlds.mjs';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { readyForAct3 } from '../fixtures/tower-act3-policy.js';
import { dealtRows } from '../fixtures/custom-policy.js';
import { labPolicy } from '../fixtures/lab-policy.js';
import { createCustomRun, createSandboxRun, currentCustomEvent, customCache, customDraft, customStock, dispatchCustom as step, formatLabSummary,
  previewCustomPlay, resolveCustomOp, summarizeLabRun } from '../../src/engine/custom-run.js';
import { resolveFloorCard } from '../../src/engine/floor-pack-deal.js';
import { previewLabEndTurn } from '../../src/engine/lab-combat.js';
import { createRng } from '../../src/engine/rng.js';
import { sealTowerLedgerPages } from '../../src/engine/tower-serialize.js';
import { LAB_CATALOG, labCard } from '../../src/worlds/lab-catalog.js';
import { serializeCustom } from '../../src/engine/custom-serialize.js';
import { CUSTOM_SAVE_KEY as KEY } from '../../src/ui/custom-storage.js';
import { KILN_SAVE_KEY } from '../../src/ui/kiln-storage.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { towerPageKey, WORLDS_SAVE_KEY, worldsTowerCodec } from '../../src/ui/tower-storage.js';
import { campReturnHref, SANDBOX_HREF } from '../../src/ui/portal-routes.js';
import { portalTranslator } from '../../src/ui/portal-copy.js';

const clock = performance.now();
const binary = process.env.CHROMIUM_BIN ?? 'chromium';
const sizes = [[350, 740], [360, 640], [390, 844]], locales = ['en', 'zh-CN'];
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).trimEnd();
const checkout = await realpath(run('git', 'rev-parse', '--show-toplevel'));
const external = path => {
  const rel = relative(checkout, path);
  assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), `Output inside checkout: ${path}`);
};
async function outputDir(arg) {
  if (!arg) return null;
  const path = resolve(arg);
  external(path);
  for (let parent = path;; parent = dirname(parent)) {
    try { external(resolve(await realpath(parent), relative(parent, path))); break; }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  await mkdir(path, { recursive: true });
  const dir = await realpath(path);
  external(dir);
  return dir;
}
const dir = await outputDir(process.argv[2]), pngs = [];
async function artifact(name) {
  const path = join(dir, name);
  const stat = await lstat(path).catch(err => { if (err.code !== 'ENOENT') throw err; });
  assert.ok(!stat || stat.isFile() && stat.nlink === 1, `Output must be an unlinked regular file: ${path}`);
  return path;
}

const lab = { mechanicIds: LAB_CATALOG.mechanicIds, openingSamples: true, curseStress: false };
const base = { seed: 0, runId: 'browser-lab', packIds: ['f21-3'] };
const setupPath = '/sgstory/' + SANDBOX_HREF.slice(2), campPath = '/sgstory/worlds.html#camp', fightPath = '/sgstory/custom.html';
const camp = '[data-portal-camp]';
const tap = (p, id) => press(p, control(id));
const has = (p, selector) => p.evaluate(s => !!document.querySelector(s), selector);
const save = customBytes;
const saved = savedCustom;
const clean = async p => assert.deepEqual(await writes(p), [], 'storage mutation or IDB open during read-only UI');
const clear = p => p.evaluate(() => { window.writes = []; });
const setSlot = installCustom;
const phase = state => state.scene.kind === 'fight' ? 'combat' : state.scene.kind;
async function load(p, path, selector) {
  const url = new URL(path, p.url).href;
  const sameDoc = await p.evaluate(url => location.pathname === new URL(url).pathname, url);
  if (sameDoc) {
    await p.evaluate(url => { window.reloading = true; history.replaceState(null, '', url); }, url);
    await p.command('Page.reload');
  } else await navigate(p, path);
  await p.until((url, s) => location.href === url && !window.reloading && !!document.querySelector(s), url, selector);
  await clean(p);
}
const showRun = (p, state) => load(p, fightPath, `.bands[data-phase="${phase(state)}"]`);
const setSeed = (p, seed) => p.evaluate(seed => {
  const input = document.querySelector('#custom-seed');
  input.value = String(seed);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}, seed);
const labTile = id => `[data-lab-card="${id}"]`;
const lane = '[data-forecast-lane="mechanics"]';
const hand = state => state.scene.combat.hand;
const enemy = state => state.scene.combat.enemies.find(e => e.hp > 0).id;
const named = (state, cardId) => hand(state).find(c => c.cardId === cardId).id;
async function selectPacks(p, ids = lab.mechanicIds) {
  await press(p, 'summary[data-lab-toggle]');
  for (const id of [...ids].reverse()) await tap(p, `lab-pack-${id}`);
}
const isolated = p => p.evaluate((story, slots) => Object.fromEntries(Object.keys(localStorage).sort()
  .filter(key => key.startsWith(`${story}.page.`) || slots.includes(key)).map(key => [key, localStorage.getItem(key)])),
WORLDS_SAVE_KEY, [WORLDS_SAVE_KEY, SAVE_KEY, KILN_SAVE_KEY]);
const sealed = sealTowerLedgerPages(readyForAct3(32, 'warrior'), { maxPageBytes: 24 * 1024 });
const pages = Object.fromEntries(sealed.sealedPages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
assert.ok(Object.keys(pages).length > 0);
const story = worldsTowerCodec({ getItem: key => pages[key] ?? null }).encode(sealed.state);
const settings = async p => { await tap(p, 'settings'); await waitModal(p); };
const abandon = async p => { await settings(p); await tap(p, 'abandon'); };
async function receipt(p, state, locale) {
  const href = new URL(campReturnHref(state.runId, state.revision), new URL('/sgstory/', p.url)).href;
  await p.until((href, s) => location.href === href && !!document.querySelector(s), href, camp);
  if (customKeyFor(state) === KEY) {
    const t = portalTranslator(locale);
    assert.equal(await text(p, '.camp-status'), `${t('customReturn', t(state.scene.result))} · ${t('unchangedRow', state.scene.r)}`);
  }
  assert.deepEqual(await saved(p), state);
  // The E4 router may keep the publishing document alive at Camp.
  // Check that publication, then cold-read the receipt with a fresh ledger.
  const published = await writes(p);
  if (published.length) {
    assert.deepEqual(published.filter(([type]) => type === 'storage'), [['storage', 'setItem', customKeyFor(state)]]);
    assert.ok(published.every(([type, op, key]) => type === 'storage' ||
      (op === 'put' ? [KEY, creationKey].includes(key) : op === 'open' && key === 'sgstory.save-coordinator')));
    await load(p, href, camp);
    assert.deepEqual(await saved(p), state);
  }
  await clean(p);
}

const boxes = (p, selector) => p.evaluate(sel => [...document.querySelectorAll(sel)].map(el => {
  const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height];
}), selector);
const hitRects = p => boxes(p, '.bands :is([data-card-id], [data-target-id])');
const point = async (p, sel) => {
  const [[x, y, w, h]] = await boxes(p, sel);
  return { x: x + w / 2, y: y + h / 2 };
};
const touch = (p, type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
const keyActivate = async (p, selector) => {
  await p.evaluate(sel => document.querySelector(sel).focus({ preventScroll: true }), selector);
  await p.key('Enter', 13);
};
async function drag(p, from, to, unchanged) {
  await touch(p, 'touchStart', from);
  await touch(p, 'touchMove', { ...from, y: from.y - 35 });
  if (unchanged) await unchanged();
  await touch(p, 'touchMove', to);
  await p.until(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-target-id]')?.dataset.dropState === 'active' &&
    document.querySelector('.targeting-arrow').style.visibility === 'visible', to);
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.targeting-arrow .arrow-curve')).stroke), 'rgb(255, 219, 133)');
  if (unchanged) await unchanged();
}
async function geometry(p, label, w, h, locale) {
  const layout = await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode().catch(() => {})));
    const visible = el => el.checkVisibility({ visibilityProperty: true });
    const desc = el => el.dataset.control || el.id || el.textContent.trim().slice(0, 60);
    const tiny = [...document.querySelectorAll('button, a[href], summary, input, select, textarea')].filter(visible).flatMap(el => {
      const hit = el.matches('input[type="checkbox"]') ? el.closest('label') : el;
      const { width, height } = hit.getBoundingClientRect();
      return width < 44 || height < 44 ? [[desc(el), width, height]] : [];
    });
    const overflow = [...document.querySelectorAll('html, body, #game, .bands, .portal-body, .camp-stage, dialog[open], .drawer-content, button, a[href], h1, h2, .card-copy')]
      .filter(visible).filter(el => el.clientWidth && el.scrollWidth > el.clientWidth).map(desc);
    const clipped = [...document.querySelectorAll('.card-face, .lab-doom-strip, .lab-options, [data-forecast-lane], #lab-end-preview, .battle-heading')]
      .filter(visible).filter(el => el.scrollHeight > el.clientHeight + 1).map(desc);
    return { viewport: [innerWidth, innerHeight, document.documentElement.lang], tiny, overflow, clipped };
  });
  assert.deepEqual(layout, { viewport: [w, h, locale], tiny: [], overflow: [], clipped: [] }, label);
}

// All visual checkpoints are legal, reproducible command journals. These
// include late-fight deck acquisition, not patched HP, hand, or loot bytes.
const create = (seed, heroId = 'warrior', curseStress = true) => createCustomRun({ ...base, seed, heroId, lab: { ...lab, curseStress } });
function checkpoint(seed, hero, revision, policy = labPolicy, stress = true) {
  let state = create(seed, hero, stress);
  while (state.revision < revision) state = step(state, policy(state));
  return state;
}
const stepDial = checkpoint(3, 'warrior', 17);
const dynamic = checkpoint(23, 'rogue', 96, state => {
  const offer = customStock(state).find(o => !o.sold && o.price <= state.gold &&
    ['lc-flywheel', 'phase-lamp', 'master-blueprint', 'signal-eye'].includes(o.id));
  return offer ? ['buy', offer.slot] : !customCache(state).length && customDraft(state).includes('lc-flywheel') ?
    ['draft', 'lc-flywheel'] : labPolicy(state, { focus: 'lc-flywheel' });
}, false);
const spillDoom = checkpoint(331, 'rogue', 76);
const margins = checkpoint(82, 'rogue', 67);
const exact = checkpoint(9, 'warrior', 58);
const ink = checkpoint(3, 'warrior', 34);
const shop = (() => {
  let state = create(0);
  while (state.scene.kind !== 'shop') state = step(state, labPolicy(state));
  return state;
})();
const lethal = (() => {
  const rng = createRng(7);
  return checkpoint(0, 'warrior', 44, state => {
    const { combat } = state.scene;
    if (!combat || !rng.pick([0, 1, 1])) return labPolicy(state);
    const ops = [['end']];
    for (const c of combat.hand) for (const t of [null, ...combat.enemies.filter(e => e.hp > 0).map(e => e.id)]) {
      const op = ['play', c.id, t];
      if (resolveCustomOp(state, op).allowed) ops.push(op);
    }
    return rng.pick(ops);
  });
})();
assert.equal(lethal.scene.combat.player.hp, 1);
assert.equal(previewLabEndTurn(lethal.scene).outcome, 'defeat');

async function copySummary(p, state, locale) {
  await settings(p); await tap(p, 'lab-summary');
  const expected = formatLabSummary(summarizeLabRun(state), locale);
  assert.equal(await p.evaluate(() => document.querySelector('.lab-summary-text').value), expected);
  await p.command('Browser.grantPermissions', { origin: new URL(p.url).origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  const status = locale === 'en' ? 'Summary copied.' : '已复制试验摘要。';
  for (const fallback of [false, true]) {
    await p.evaluate(fallback => {
      document.querySelector('[data-lab-copy-status]').textContent = '';
      if (fallback) navigator.clipboard.writeText = () => Promise.reject(new Error('Permission unavailable'));
    }, fallback);
    await p.tap(control('copy-lab'));
    await p.until(status => document.querySelector('[data-lab-copy-status]').textContent === status, status);
    assert.equal(await p.evaluate(() => navigator.clipboard.readText()), expected);
  }
  await tap(p, 'close-sheet');
  await p.until(() => document.activeElement.dataset.control === 'lab-summary');
  await closeModal(p); await clean(p);
}

async function matrix(p, baseline) {
  for (const [w, h] of sizes) for (const locale of locales) {
    const en = locale === 'en';
    await viewport(p, w, h);
    let count = 0;
    const snap = async state => {
      const name = `${w}x${h}-${locale}-${state}`;
      await geometry(p, name, w, h, locale);
      if (dir) { const path = await artifact(`${name}.png`); await p.shot(path); pngs.push(path); }
      count++;
    };
    await install(p, story, locale); await setSlot(p, null);
    await load(p, campPath, camp);
    await openSandbox(p); await assertSandbox(p, locale);
    await expandExpert(p);
    await clean(p);
    assert.equal(await text(p, '[data-lab-toggle]'), en ? 'Card Lab · Off' : '卡牌手感试验场 · 关闭');
    assert.ok(!await has(p, '.lab-drawer[open]'));
    await p.evaluate(() => {
      document.querySelector('.portal-body').scrollTop = document.querySelector('.sandbox-expert').offsetTop - 100;
    });
    await snap('01-lab-off');
    await selectPacks(p);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-mechanic-pack][aria-pressed="true"]')].map(n => n.dataset.mechanicPack)), lab.mechanicIds);
    assert.ok(await has(p, '[data-lab-setting="openingSamples"]:checked'));
    assert.ok(!await has(p, '[data-lab-setting="curseStress"]:checked'));
    assert.equal(await text(p, control('start-custom')), en ? 'Play: Try a deck' : '开玩：试一套牌');
    await p.evaluate(() => {
      const body = document.querySelector('.portal-body');
      body.scrollTop += document.querySelector('.lab-options').getBoundingClientRect().bottom - body.getBoundingClientRect().bottom + 4;
    });
    assert.ok(await p.evaluate(() => {
      const b = document.querySelector('.portal-body').getBoundingClientRect();
      const stress = document.querySelector('[data-lab-setting="curseStress"]').getBoundingClientRect();
      const start = document.querySelector('[data-control="start-custom"]').getBoundingClientRect();
      return stress.bottom <= b.bottom && stress.top >= b.top && start.bottom <= innerHeight;
    }));
    await snap('02-lab-selected');
    await setSeed(p, 0); await clean(p);
    await p.tap(control('start-custom')); await ready(p, 'map');
    let state = await saved(p);
    assertCreated(state);
    assert.deepEqual(state.lab, lab);
    await tap(p, 'node-1-0'); await ready(p, 'combat');
    state = step(state, ['node', 1, 0]);
    assert.deepEqual(await saved(p), state);
    assert.deepEqual(hand(state).slice(0, 3).map(c => c.cardId), ['lm-edge', 'lc-last-beat', 'lv-writ']);
    assert.equal(await p.evaluate(() => document.querySelector('.hand .card').dataset.labCard), 'lm-edge');
    await snap('03-opening-hand');

    const first = state, hit = target(enemy(state)), tile = labTile('lm-edge');
    const frozenBytes = await save(p), initialRects = await hitRects(p);
    const stable = async () => assert.deepEqual(await hitRects(p), initialRects, 'unrounded 0.00px pre-release hit rectangles');
    const beforeRelease = async () => { await stable(); assert.equal(await save(p), frozenBytes); await clean(p); };
    const aimText = () => text(p, lane);
    await clear(p);
    await keyActivate(p, tile); await beforeRelease();
    const forecast = await aimText(); assert.match(forecast, /10/);
    await p.key('Escape'); await beforeRelease();
    await p.tap(tile); assert.equal(await aimText(), forecast); await beforeRelease(); await p.key('Escape');
    await drag(p, await point(p, tile), await point(p, hit), stable);
    assert.equal(await aimText(), forecast); await beforeRelease();
    await touch(p, 'touchCancel'); await beforeRelease();
    await p.until(() => document.querySelector('.targeting-arrow').style.visibility !== 'visible');
    // v3's new deal can open on a different enemy. Assert the threshold
    // against the live trace; the fixed v2 spill witness still requires execution.
    for (const [id, to, expected] of [['lm-edge', hit, /10/], ['lv-writ', hit, en ? /\+8 Doom/ : /\+8 厄运/],
      ['lc-last-beat', target('player'), en ? /Finale · 9 Block/ : /压轴 · 9 格挡/]]) {
      const selector = labTile(id);
      const idle = await hitRects(p);
      await drag(p, await point(p, selector), await point(p, to), async () => assert.deepEqual(await hitRects(p), idle));
      assert.match(await aimText(), expected);
      if (id === 'lv-writ') {
        const trace = previewCustomPlay(state, named(state, id), enemy(state));
        assert.equal(await has(p, `${hit} .lab-executes:not([hidden])`), Boolean(trace.targets[0].doomExecuteAfterAction));
        assert.ok(!await has(p, `${hit} [data-tone="lethal"]:not([hidden])`));
      }
      if (id === 'lc-last-beat') assert.ok(await has(p, `${selector}[data-lab-accent="finale"]`));
      await touch(p, 'touchEnd'); await ready(p, 'combat');
      state = step(state, ['play', named(state, id), id === 'lc-last-beat' ? 'player' : enemy(state)]);
      assert.deepEqual(await saved(p), state);
    }
    assert.equal(state.scene.combat.player.block, 9);
    assert.equal(state.scene.combat.enemies[0].statuses.doom, 8);
    assert.equal(first.scene.combat.enemies[0].hp - state.scene.combat.enemies[0].hp, 10);
    await tap(p, 'end-turn'); await ready(p, 'combat');
    state = step(state, ['end']);
    assert.deepEqual(await saved(p), state);
    await reload(p, 'combat'); await clean(p);
    assert.deepEqual(await saved(p), state);
    if (w === 350) await copySummary(p, state, locale);

    for (const [scenario, visual] of [[dynamic, '04-dynamic-cost'], [spillDoom, '05-doom'], [margins, '06-margins'], [lethal, '07-curse-lethal']]) {
      await setSlot(p, scenario); await showRun(p, scenario);
      const idle = await hitRects(p), bytes = await save(p);
      const strict = async () => assert.deepEqual(await hitRects(p), idle);
      if (scenario === dynamic) {
        const selector = labTile('lc-flywheel');
        assert.equal(await text(p, `${selector} .cost`), 'X');
        await keyActivate(p, selector);
        assert.match(await aimText(), en ? /Spend 5 · 3 hits/ : /花 5 · 打 3 次/); await strict();
        assert.ok(!await has(p, `${labTile('lm-edge')}[data-lab-accent]`), 'page edge is not a hand edge');
      } else if (scenario === spillDoom) {
        assert.ok(await has(p, '.hp-bar .lab-doom-bar:not([hidden])'));
        assert.match(await text(p, '.lab-executes:not([hidden])'), en ? /Executes after action/ : /行动后处决/);
        const primary = target('enemy-2');
        await drag(p, await point(p, labTile('lv-offcut')), await point(p, primary), strict);
        const quote = previewCustomPlay(scenario, named(scenario, 'lv-offcut'), 'enemy-2');
        const second = quote.targets.find(foe => foe.secondary), spill = target(second.id);
        assert.equal(await text(p, `${spill}[data-lab-spill] [data-preview]`), `${en ? 'Spill' : '溅射'} ${second.totalDamage} · ${second.hpBefore}→${second.hpAfter}`);
        assert.ok(await has(p, `${primary} [data-preview]:not([hidden])`));
        assert.ok(await has(p, `${spill} .lab-doom-bar:not([hidden])`));
        assert.ok(await has(p, `${spill} .lab-executes:not([hidden])`));
        assert.ok(!await has(p, `${spill} [data-tone="lethal"]:not([hidden])`));
        assert.equal(await aimText(), en ?
          '10 DMG · HP 9→0 · LETHAL · Spill 1 · 10→9 · Executes after action' :
          '10 伤 · 生命 9→0 · 斩杀 · 溅射 1 · 10→9 · 行动后处决');
      } else if (scenario === margins) {
        assert.ok(await has(p, `${labTile('lm-twin-margin')}[data-lab-accent="edge"]`));
        assert.equal(await text(p, `${labTile('lm-spool')} .card-micro`), en ? '1 use' : '余 1 针');
        const selector = labTile('lm-twin-margin'), affected = `${labTile('lm-soft-fold')}[data-lab-held="morph"]`;
        const src = await point(p, selector), dst = await point(p, target(enemy(scenario)));
        const held = async () => { assert.match(await text(p, `${affected} .card-micro`), en ? /→ (11|14) Block/ : /→ (11|14) 格挡/); await strict(); };
        await p.command('Emulation.setTouchEmulationEnabled', { enabled: false });
        await p.command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...src }); await held();
        await p.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 3, y: 3 }); assert.ok(!await has(p, affected));
        await p.command('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
        await keyActivate(p, selector); await held(); await p.key('Escape');
        await p.tap(selector); await held(); await p.key('Escape');
        await drag(p, src, dst, strict); await held();
        const callout = await p.evaluate(() => {
          const pill = document.querySelector('[data-line-preview]');
          const box = pill.getBoundingClientRect();
          return { hidden: pill.hidden, text: pill.textContent, chips: [...document.querySelectorAll('.actor .status-list .chip')]
            .filter(chip => {
              const rect = chip.getBoundingClientRect();
              return box.right > rect.left && box.left < rect.right && box.bottom > rect.top && box.top < rect.bottom;
            }).map(chip => [chip.textContent, chip.getBoundingClientRect().toJSON()]) };
        });
        assert.ok(!callout.hidden && !callout.chips.length, `${w}x${h}-${locale} callout: ${JSON.stringify(callout)}`);
      } else {
        assert.match(await text(p, '#lab-end-preview'), en ? /lethal curse \(−1 HP\)/ : /诅咒致死（−1 HP）/);
        const curse = '[data-lab-card][data-card-type="curse"]';
        assert.ok(await has(p, `${curse} .card-micro`));
        const [[, , iw, ih]] = await boxes(p, `${curse} .emblem svg`);
        assert.ok(iw >= 16 && ih >= 16, 'curse art must not collapse into a sliver');
        assert.ok(!await has(p, 'dialog[open]'));
      }
      await snap(visual);
      if (scenario === spillDoom || scenario === margins) await touch(p, 'touchCancel');
      await p.key('Escape'); await clean(p);
      assert.equal(await save(p), bytes);
    }
    await setSlot(p, state); await showRun(p, state);
    await abandon(p); await tap(p, 'confirm-custom');
    await receipt(p, step(state, ['abandon']), locale);
    assert.equal(await p.evaluate(key => localStorage.getItem(key), KEY), null);

    // Story reads v1 receipts. Replay the same actions on a real custom/3 run.
    const legacy = JSON.parse(serializeCustom(state)).commands.reduce((run, op) => step(run, op),
      createSandboxRun({ seed: 0, lab }));
    assert.equal(legacy.schema, 'custom/3');
    await setSlot(p, legacy); await showRun(p, legacy);
    await abandon(p); await tap(p, 'confirm-custom');
    await receipt(p, step(legacy, ['abandon']), locale); await snap('08-f20-receipt');
    await tap(p, 'camp-returns');
    assert.ok(await has(p, '[data-returns-group="custom"][data-return-highlight]'));
    assert.deepEqual(await isolated(p), baseline);
    assert.equal(count, 8);
  }
}

async function verifyOtherSurfaces(p) {
  const draft = checkpoint(3, 'warrior', 11), rest = checkpoint(0, 'warrior', 54);
  const upgrade = checkpoint(5, 'warrior', 49), remove = checkpoint(0, 'warrior', 41);
  for (const locale of locales) {
    const name = id => labCard(id).names[locale];
    await install(p, story, locale);
    const show = async state => { await setSlot(p, state); await showRun(p, state); };
    const opening = step(create(0), ['node', 1, 0]);
    await show(opening);
    assert.match(await text(p, '#lab-end-preview'), locale === 'en' ? /queues Missed Beat after acting/ : /行动后预定「漏拍」/);
    const before = await save(p);
    await settings(p); await tap(p, 'floor-pack');
    const packSheet = await p.evaluate(sel => document.querySelector(sel).outerHTML, modal);
    for (const node of dealtRows(opening).flat().filter(node => node.type === 'event')) {
      assert.ok(!packSheet.includes(node.card.eventId));
      assert.ok(Object.values(resolveFloorCard(node.card).title).every(title => !packSheet.includes(title)));
    }
    await closeModal(p); await clean(p);
    await settings(p); await tap(p, 'suspend-custom');
    await p.until(() => !!document.querySelector('[data-portal-camp]'));
    await openSandbox(p); await assertSandbox(p, locale);
    assert.equal(await save(p), before);
    await tap(p, 'resume-custom'); await ready(p, 'combat'); await clean(p);
    await show(lethal);
    await tap(p, 'end-turn');
    await receipt(p, step(lethal, ['end']), locale);
    await show(stepDial);
    await keyActivate(p, labTile('lc-step-dial'));
    assert.equal(await text(p, `${labTile('lc-step-dial')} .cost`), '2');
    assert.match(await text(p, lane), locale === 'en' ? /Heavy · 13/ : /重击 · 13/);
    await p.key('Escape'); await clean(p);
    await show(exact);
    await keyActivate(p, labTile('lv-caliper'));
    assert.match(await text(p, lane), locale === 'en' ? /Exact kill: \+6 Block/ : /精准击杀：\+6 格挡/);
    await p.key('Escape'); await clean(p);
    await show(ink);
    const defend = card(named(ink, 'defend')), idle = await hitRects(p);
    await keyActivate(p, defend);
    assert.equal(await text(p, `${labTile('lm-ink')}[data-lab-held="discount"] .card-micro`), locale === 'en' ? '→ 1 Energy' : '→ 1 能量');
    assert.deepEqual(await hitRects(p), idle);
    await p.key('Escape'); await clean(p);
    const op = ['play', named(ink, 'defend'), 'player'];
    for (const activate of [keyActivate, (p, selector) => p.tap(selector)]) {
      await show(ink);
      await activate(p, defend); await activate(p, target('player')); await ready(p, 'combat');
      assert.deepEqual(await saved(p), step(ink, op));
      assert.equal(await text(p, `${labTile('lm-ink')} .cost`), '1');
    }
    const afterDefend = step(ink, op);
    await show(step(afterDefend, ['play', named(afterDefend, 'lm-ink'), enemy(afterDefend)]));
    for (const zone of ['deck', 'discardPile']) {
      await tap(p, zone);
      await p.until(() => !!document.querySelector('.inspector[open]'));
      const names = await p.evaluate(() => [...document.querySelectorAll('.inspector[open] .inspector-tile .card-name')].map(el => el.textContent));
      if (zone === 'deck') assert.ok(names.includes(name('lm-ink')));
      else {
        const expected = (await saved(p)).scene.combat.discardPile.filter(c => labCard(c.cardId)).map(c => name(c.cardId));
        assert.ok(expected.length && expected.every(n => names.includes(n)));
      }
      await p.key('Escape');
    }
    await show(draft);
    for (const id of customDraft(draft)) {
      assert.equal(await text(p, `${control(`draft-${id}`)} .card-name`), name(id));
      assert.equal(await text(p, `${control(`draft-${id}`)} .card-rule`), labCard(id).rules[locale]);
    }
    await tap(p, 'draft-lc-step-dial'); await waitModal(p); await tap(p, 'confirm-custom'); await ready(p, 'map');
    assert.deepEqual(await saved(p), step(draft, ['draft', 'lc-step-dial']));
    await show(shop);
    for (const { slot, id } of customStock(shop).filter(offer => offer.kind === 'card')) {
      assert.ok((await text(p, `${control(`buy-${slot}`)} strong`)).startsWith(name(id)));
      assert.equal(await text(p, `${control(`buy-${slot}`)} small`), labCard(id).rules[locale]);
    }
    await clean(p);
    for (const [state, verb, key] of [[rest, 'upgrade', null], [upgrade, 'lend-a-hand', 'upgrade'], [remove, 'scrap', 'remove']]) {
      await show(state);
      if (await has(p, control('event-choices'))) await tap(p, 'event-choices');
      await tap(p, verb); await waitModal(p);
      const pick = await p.evaluate(name => [...document.querySelectorAll('[data-sheet="custom-picker"] button')]
        .find(button => button.querySelector('strong')?.textContent === name)?.dataset.control, name('lv-writ'));
      assert.ok(pick, `${verb} must offer a Lab card`);
      if (key !== 'remove') assert.ok((await text(p, control(pick))).includes(labCard('lv-writ').upgrade.rules[locale]));
      await tap(p, pick);
      const id = state.deck.find(c => c.cardId === 'lv-writ').id;
      const op = key ? ['choice', verb, currentCustomEvent(state).choices.find(c => c.id === verb).target ?? null, { [key]: [id] }] : ['rest', id];
      assert.ok(resolveCustomOp(state, op).allowed);
      if (key === 'remove' && await has(p, control('pick-done'))) await tap(p, 'pick-done');
      assert.ok((await text(p, `${modal} .drawer-content`)).includes(name('lv-writ')));
      await clean(p);
      await tap(p, 'confirm-custom'); await ready(p, phase(step(state, op)));
      assert.deepEqual(await saved(p), step(state, op));
    }
  }
}

async function reverse(p) {
  await setSlot(p, null); await load(p, setupPath, '.sandbox-expert'); await expandExpert(p);
  await selectPacks(p, ['margins']);
  await tap(p, 'use-f21-0');
  assert.ok(await has(p, `${control('start-custom')}:disabled`));
  await tap(p, 'use-f21-3');
  await tap(p, 'lab-pack-margins'); await setSeed(p, 0); await clean(p);
  await tap(p, 'start-custom'); await ready(p, 'map');
  const { runId } = await saved(p);
  const envelope = JSON.parse(await save(p));
  assert.equal(envelope.snapshot, serializeCustom(createSandboxRun({ ...defaultCup, seed: base.seed, runId })));
  assertCreated(JSON.parse(JSON.parse(await save(p)).snapshot));
}

async function race(a, b, first, second, { abort = false, terminalResult, key = KEY } = {}) {
  const bytes = await save(a);
  await holdAdmission(a);
  await observeTurns(a, abort, key); await observeTurns(b, abort, key);
  for (const [p, trigger] of [[a, first], [b, second]]) {
    await trigger(p);
    await p.until(() => window.race.queued === 1 && document.querySelector('#game[data-save-pending]'));
  }
  assert.equal(await save(a), bytes);
  await a.evaluate(() => { window.releaseAdmission = true; });
  const conflicted = p => p.until(() => document.querySelector('.save-conflict')?.open);
  const publications = p => p.evaluate(() => window.race?.writes.length);
  if (abort) {
    await a.until((key, bytes) => localStorage.getItem(key) !== bytes, key, bytes);
    const winner = await publications(a) ? a : b;
    assert.equal(await winner.evaluate(() => location.pathname), '/sgstory/custom.html');
    assert.ok(await has(winner, `${control('buy-class-card')}:enabled`));
    await winner.evaluate(() => window.race.tx.abort());
    await conflicted(winner);
  }
  await a.settled(); await b.settled();
  // In a terminal win the publishing document can already have navigated.
  // Compare the receipt and the loser's publication counter in that case.
  const terminal = terminalResult && (await saved(a)).scene.kind === 'result';
  const winner = terminal || await publications(a) ? a : b, loser = winner === a ? b : a;
  await conflicted(loser);
  assert.equal(await publications(loser), 0);
  if (!terminal) assert.equal(await publications(winner), 1);
  return { winner, loser };
}

async function resumeSummary(p) {
  assert.ok(await has(p, '.portal-resume [data-control="resume-custom"]'));
  await tap(p, 'lab-summary'); await waitModal(p);
  const summary = await p.evaluate(() => document.querySelector('.lab-summary-text').value);
  assert.equal(summary, formatLabSummary(summarizeLabRun(await saved(p)), 'en'));
  await closeModal(p);
  return summary;
}

async function races(a, b, baseline) {
  const state = step(create(0), ['node', 1, 0]);
  for (const replace of [false, true]) {
    await setSlot(a, replace ? state : null);
    for (const [p, ids] of [[a, ['verdict', 'margins']], [b, ['cadence']]]) {
      await load(p, setupPath, '.sandbox-expert'); await expandExpert(p); await selectPacks(p, ids);
      if (replace) {
        assert.match(await resumeSummary(p), /Mechanics: cadence, verdict, margins.*Opening samples: On.*Curse stress: On/s);
        await tap(p, 'start-custom'); await waitModal(p);
      }
      await clean(p);
    }
    const trigger = p => tap(p, replace ? 'confirm-custom' : 'start-custom');
    const { winner, loser } = await race(a, b, trigger, trigger, { key: creationKey });
    await ready(winner, 'map');
    const result = await saved(winner);
    assertCreated(result);
    assert.deepEqual(result.lab, { ...lab, mechanicIds: winner === a ? ['verdict', 'margins'] : ['cadence'] });
    assert.equal(result.revision, 0);
    assert.notEqual(result.runId, state.runId);
    await reload(loser, 'setup', true); await clean(loser);
    assert.match(await resumeSummary(loser), winner === a ? /Mechanics: verdict, margins/ : /Mechanics: cadence/);
  }
  for (const abort of [false, true]) {
    await setSlot(a, shop);
    for (const p of [a, b]) await showRun(p, shop);
    const [x, y] = customStock(shop).filter(offer => offer.kind === 'card').map(offer => offer.slot);
    for (const [p, slot] of [[a, x], [b, y]]) {
      await tap(p, `buy-${slot}`); await waitModal(p); await clean(p);
    }
    const buy = p => tap(p, 'confirm-custom');
    const { winner, loser } = await race(a, b, buy, buy, { abort });
    await reload(loser, 'shop', true); await clean(loser);
    assert.deepEqual(await saved(loser), step(shop, ['buy', winner === a ? x : y]));
    if (abort) { await reload(winner, 'shop', true); await clean(winner); }
  }
  await setSlot(a, state);
  for (const p of [a, b]) await showRun(p, state);
  await abandon(a); await press(b, labTile('lm-edge'));
  const { winner } = await race(a, b, p => tap(p, 'confirm-custom'), p => press(p, target(enemy(state))), { terminalResult: true });
  let prior = state;
  if (winner === b) {
    prior = step(state, ['play', named(state, 'lm-edge'), enemy(state)]);
    assert.deepEqual(await saved(b), prior);
    await reload(a, 'combat', true);
    await abandon(a); await tap(a, 'confirm-custom');
  }
  await receipt(a, step(prior, ['abandon']), 'en');
  // An aborted terminal publication may be discovered on reload, but the
  // publishing page must not navigate before IndexedDB confirms admission.
  await setSlot(a, state); await showRun(a, state); await abandon(a);
  await observeTurns(a, true, KEY); await tap(a, 'confirm-custom');
  await a.until(() => window.race.writes.length === 1);
  assert.equal(await a.evaluate(() => location.pathname), fightPath);
  await a.evaluate(() => window.race.tx.abort());
  await a.until(() => document.querySelector('.save-conflict').open);
  assert.equal(await a.evaluate(() => location.pathname), fightPath);
  await tap(a, 'reload-save'); await receipt(a, step(state, ['abandon']), 'en');
  assert.deepEqual(await isolated(a), baseline);
}

const server = await portalOrigin();
const browser = await openChromium(binary, { url: server.url, touchPoints: 2 });
const audit = [];
try {
  const a = browser, b = await a.newPage();
  for (const page of [a, b]) { watch(page, { audit, route: sourceRoute(page) }); await monitorStoryReads(page); }
  await load(a, campPath, camp);
  await install(a, story, 'en');
  await a.evaluate(pages => { for (const [key, bytes] of Object.entries(pages)) localStorage.setItem(key, bytes); }, pages);
  const baseline = await isolated(a);
  assert.deepEqual(Object.keys(pages).map(key => baseline[key]), Object.values(pages));
  assert.ok(baseline[SAVE_KEY] && baseline[KILN_SAVE_KEY] && baseline[WORLDS_SAVE_KEY]);
  await a.command('Page.bringToFront');
  await matrix(a, baseline);
  await verifyOtherSurfaces(a);
  // Locale is a fixture input, never a write from Lab itself.
  await install(a, story, 'en');
  await reverse(a);
  await races(a, b, baseline);
  assert.deepEqual(a.errors, []); assert.deepEqual(b.errors, []);
  assert.ok(server.requests.every(request => request.method === 'GET'));
  if (dir) {
    assert.equal(pngs.length, 48);
    await writeFile(await artifact('paths.txt'), `${run('git', 'log', '-1', '--format=HEAD %H%nTree %T%nCommit %s')}\n` +
      `Checkout: ${checkout}\nBrowser: ${run(binary, '--version')}\n` +
      `FONTCONFIG_FILE: ${process.env.FONTCONFIG_FILE ?? '(default)'}\n${run('fc-match', 'sans-serif')}\n${run('fc-match', 'sans-serif:lang=zh-cn')}\n` +
      `Viewports: ${sizes.map(size => size.join('x')).join(', ')}; locales: ${locales.join(', ')}\n${pngs.join('\n')}\n`);
  }
  console.log(`Card Lab: owner flow, exact clipboard, Lab-off start, isolated bytes, races, 48 geometry states${dir ? ' / 48 PNGs' : ''}; ` +
    `${audit.length} allowlisted requests, no Chromium errors (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} finally { await browser.close(); await server.close(); }
