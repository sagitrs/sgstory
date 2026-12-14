// CHROMIUM_BIN=... FONTCONFIG_FILE=... [SANDBOX_MIX_SHOTS_DIR=/external/dir] node tests/browser/sandbox-job-mix.mjs [--audit-only]
import { expandExpert } from './e4-sandbox.mjs';
import assert from 'node:assert/strict';
import { assertCreated, creationKey, defaultCup } from './e5-codecs.mjs';
import { execFileSync } from 'node:child_process';
import { mkdir, realpath, lstat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createSandboxRun, customDraft, customStock, dispatchCustom as step, previewCustomPlay } from '../../src/engine/custom-run.js';
import { deserializeCustom, serializeCustom } from '../../src/engine/custom-serialize.js';
import { createEra } from '../../src/engine/world-era.js';
import { serializeEra } from '../../src/engine/world-era-serialize.js';
import { TRAVELER_JOBS } from '../../src/worlds/traveler-jobs.js';
import { CUSTOM_SAVE_KEY as KEY, customCodec } from '../../src/ui/custom-storage.js';
import { LOCALE_KEY, worldCopy } from '../../src/ui/i18n.js';
import { KILN_SAVE_KEY } from '../../src/ui/kiln-storage.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { WORLDS_SAVE_KEY } from '../../src/ui/worlds-era-storage.js';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { at, start, until } from '../fixtures/sandbox-policy.js';
import { openChromium } from './chromium.mjs';
import { card, closeModal, control, encode, install, modal, monitor, navigate, press, raw, ready, reload,
  target, text, viewport, waitModal, writes } from './worlds.mjs';

const clock = performance.now();
const args = process.argv.slice(2);
assert.ok(!args.length || args.length === 1 && args[0] === '--audit-only', 'expected at most --audit-only');
const audit = args.includes('--audit-only');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const checkout = await realpath(git('rev-parse', '--show-toplevel'));
const outside = path => {
  const rel = relative(checkout, path);
  assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), `Output must be outside checkout: ${path}`);
};
async function outputDir(arg) {
  if (!arg) return null;
  const path = resolve(arg);
  outside(path);
  for (let parent = path; ; parent = dirname(parent)) {
    try { outside(resolve(await realpath(parent), relative(parent, path))); break; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  await mkdir(path, { recursive: true });
  const dir = await realpath(path);
  outside(dir);
  return dir;
}
const dir = await outputDir(process.env.SANDBOX_MIX_SHOTS_DIR), paths = [];
assert.ok(!audit || dir, '--audit-only needs SANDBOX_MIX_SHOTS_DIR');
async function artifact(name) {
  const path = join(dir, name);
  const stat = await lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
  assert.ok(!stat || stat.isFile() && stat.nlink === 1, `Not a regular non-linked file: ${path}`);
  return path;
}
const path = '/sgstory/custom.html';
const keys = [WORLDS_SAVE_KEY, SAVE_KEY, KILN_SAVE_KEY];
const baseline = p => Promise.all(keys.map(key => raw(p, key)));
async function assertSlots(p, expected) {
  for (const [i, key] of keys.entries()) assert.ok(await raw(p, key) === expected[i], `changed ${key}`);
}
async function checkOtherModes(page) {
  for (const [entry, shell] of [['worlds.html#camp', '[data-portal-camp]'], ['classic.html', '.tray'], ['kiln.html', '.bands[data-phase="exchange"]']]) {
    await navigate(page, `/sgstory/${entry}`);
    await page.until((entry, shell) => location.pathname.endsWith(entry.split('#')[0]) &&
      !!document.querySelector(shell) && document.readyState === 'complete', entry, shell);
    assert.equal(await has(page, '.sandbox-mix, [data-sandbox-mix]'), false);
  }
  assert.deepEqual(page.errors, []);
}
const snapshot = async p => JSON.parse(JSON.parse(await raw(p, creationKey)).snapshot);
const saved = async p => deserializeCustom(JSON.parse(await raw(p, KEY)).snapshot, { cache: false });
const click = (p, id) => press(p, control(id));
const has = (p, selector) => p.evaluate(s => Boolean(document.querySelector(s)), selector);
const clean = async p => assert.deepEqual(await writes(p), [], 'discovery, reload and aiming are read-only');
const reset = p => p.evaluate(() => { window.writes.length = 0; });
const jobs = Object.fromEntries(TRAVELER_JOBS.flatMap(job => job.jobCards).map(def => [def.id, def]));
const mix = { schema: 'custom/4', rules: 'sandbox-job-mix/1', jobCatalog: 'traveler-jobs/1',
  loot: { jobIds: ['rogue', 'warrior'], includeLocal: false } };

async function open(p, state, locale) {
  await p.evaluate((key, bytes, langKey, lang, url) => {
    localStorage.removeItem('sgstory.custom.v2');
    if (bytes) localStorage.setItem(key, bytes);
    else localStorage.removeItem(key);
    localStorage.setItem(langKey, lang);
    history.replaceState(null, '', url);
  }, KEY, state ? customCodec.encode(state) : null, LOCALE_KEY, locale, state ? path : `${path}#sandbox`);
  await reload(p, state?.scene.kind === 'fight' ? 'combat' : state?.scene.kind ?? 'setup');
  if (!state) await expandExpert(p);
  await clean(p);
}

async function geometry(p, w, h, locale) {
  const result = await p.evaluate(async () => {
    await document.fonts.ready;
    const root = document.querySelector('#game');
    const visible = el => el.getClientRects().length && !el.closest('[hidden]') && getComputedStyle(el).visibility === 'visible';
    await Promise.all([...root.querySelectorAll('img')].filter(visible).map(img => img.decode()));
    const controls = [...root.querySelectorAll('button, summary, a[href], select, input:not([type="checkbox"]), .lab-switch, .sandbox-printing label')].filter(visible);
    return {
      viewport: [innerWidth, innerHeight, document.documentElement.lang],
      tiny: controls.flatMap(el => {
        const { width, height } = el.getBoundingClientRect();
        return width < 44 || height < 44 ? [[el.dataset.control ?? el.tagName, width, height]] : [];
      }),
      overflow: [document.documentElement, document.body, root, ...root.querySelectorAll('.bands, .stage, .hand, .portal-body, .climb-story')]
        .map(el => el.scrollWidth - el.clientWidth),
      text: root.innerText + '\n' + controls.map(el => el.getAttribute('aria-label')).join('\n'),
    };
  });
  assert.deepEqual(result.viewport, [w, h, locale]);
  assert.deepEqual(result.tiny, []);
  assert.ok(result.overflow.every(px => px === 0), `horizontal overflow: ${result.overflow}`);
  assert.doesNotMatch(result.text, /\b(?:undefined|NaN)\b/);
}

function witness(heroId, seed, draftId) {
  const initial = start(seed, { heroId, ...mix, runId: `browser-${heroId}` });
  const victory = step(until(initial, s => at(s, 'reward', 1)), ['cache', null]);
  const acquired = step(victory, ['draft', draftId]);
  const shop = until(acquired, s => at(s, 'shop', 4));
  const fight = step(acquired, ['node', 2, 0]);
  const instance = fight.scene.combat.hand.find(c => c.cardId === draftId);
  assert.ok(instance && jobs[draftId].heroId !== heroId);
  return { victory, acquired, shop, fight, instance };
}
const warrior = witness('warrior', 2, 'blade-dance'), rogue = witness('rogue', 5, 'riposte');

const touch = (p, type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
const point = (p, selector) => p.evaluate(s => {
  const { x, y, width, height } = document.querySelector(s).getBoundingClientRect();
  return { x: x + width / 2, y: y + height / 2 };
}, selector);
const hitRects = p => p.evaluate(() => [...document.querySelectorAll('.bands button')].map(el => el.getBoundingClientRect().toJSON()));
const inspector = '.inspector[open]';
async function play(p, { fight, instance }, locale, capture, inspect = !audit) {
  await open(p, fight, locale);
  assert.ok(await has(p, `.hero .standee[data-standee="${fight.heroId}"][data-facing="right"] > svg`));
  assert.ok(await has(p, '.enemy .standee[data-standee="root-patrol"][data-facing="left"] > svg'));
  assert.ok(await has(p, '[data-emblem="leaf-vein"]'));
  const def = jobs[instance.cardId];
  const name = worldCopy(locale === 'zh-CN' ? 'zh' : 'en', def);
  const tile = card(instance.id);
  const foe = fight.scene.combat.enemies[0].id;
  const preview = previewCustomPlay(fight, instance.id, foe);
  assert.ok(preview.playable);
  assert.equal(await text(p, `${tile} .card-name`), name);
  if (inspect) {
    await p.tap(tile); await click(p, 'details'); await waitModal(p);
    assert.ok((await text(p, modal)).includes(name));
    await closeModal(p);
  }
  await clean(p);
  const from = await point(p, tile), to = await point(p, target(foe));
  const rects = await hitRects(p), bytes = await raw(p, KEY);
  await touch(p, 'touchStart', from);
  await touch(p, 'touchMove', { ...from, y: from.y - 34 });
  assert.deepEqual(await hitRects(p), rects, '0.00px before reaching the target');
  await touch(p, 'touchMove', to);
  await p.until(() => !!document.querySelector('.enemy[data-drop-state="active"]') && document.querySelector('.targeting-arrow').style.visibility === 'visible');
  assert.deepEqual(await hitRects(p), rects, '0.00px at release target (all unrounded edges)');
  const forecast = await text(p, '[data-forecast-lane="mechanics"]');
  assert.ok(forecast);
  assert.doesNotMatch(forecast, /\b(?:undefined|NaN)\b/);
  await capture?.('04-combat-cross-job-play');
  await clean(p);
  assert.equal(await raw(p, KEY), bytes);
  await touch(p, 'touchEnd'); await ready(p, 'combat');
  const next = step(fight, ['play', instance.id, foe]);
  assert.equal(next.scene.combat.enemies[0].hp, preview.targets[0].hpAfter);
  assert.deepEqual(await saved(p), next);
  const pile = def.flags.exhaust ? 'exhaustPile' : 'discardPile';
  assert.ok(next.scene.combat[pile].some(c => c.id === instance.id));
  if (!inspect) return;
  const played = await raw(p, KEY);
  await reload(p, 'combat'); await clean(p);
  assert.equal(await raw(p, KEY), played);
  assert.deepEqual(await saved(p), next);
  await click(p, pile); await p.until(() => !!document.querySelector('.inspector[open]'));
  assert.ok((await text(p, inspector)).includes(name));
  await press(p, `${inspector} [data-testid="close-drawer"]`);
  await clean(p);
}

async function defaults(p) {
  await open(p, null, 'en');
  assert.ok(await has(p, `${control('mix-enabled')}[aria-pressed="false"]`));
  assert.ok(await has(p, '#sandbox-mix-options[hidden]'));
  await p.evaluate(() => {
    const select = document.querySelector('#custom-hero');
    select.value = 'rogue'; select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click(p, 'start-custom'); await ready(p, 'map');
  const data = await snapshot(p);
  assertCreated(data);
  assert.deepEqual(data, JSON.parse(serializeCustom(createSandboxRun({ ...defaultCup, heroId: 'rogue', runId: data.runId, seed: data.seed }))));
  assert.equal(await has(p, '#game[data-sandbox-mix]'), false);
}

async function verifySetup(p, zh) {
  await click(p, 'mix-rogue'); await click(p, 'mix-warrior');
  assert.ok(await has(p, `${control('start-custom')}:disabled`));
  assert.match(await text(p, '#setup-refusal'), zh ? /至少要选择一个职业/ : /at least one job/);
  await click(p, 'mix-rogue'); await click(p, 'mix-includeLocal');
  await clean(p);
  await click(p, 'start-custom'); await ready(p, 'map');
  const data = await snapshot(p);
  assertCreated(data, true);
  assert.deepEqual([data.jobCatalog, data.loot, data.heroId],
    [mix.jobCatalog, { jobIds: ['rogue'], includeLocal: false }, 'warrior']);
  assert.match(await text(p, '.hud .floor-chip'), zh ? /混池/ : /Mix/);
  const bytes = await raw(p, creationKey);
  await reset(p);
  await click(p, 'run-encounter-pool'); await waitModal(p);
  assert.match(await text(p, `${modal} .sandbox-mix-summary`), zh ? /混池职业: 盗贼.*包含本地\/世界卡: 关/s : /Jobs in the loot pool: Rogue.*Include local\/world cards: Off/s);
  assert.equal(await has(p, `${modal} :is(input, select, [data-row], [data-printing], [data-row-pick])`), false);
  assert.ok(await p.evaluate(() => [...document.querySelectorAll('[data-node-type="event"]')].every(b => b.textContent === '?')));
  await closeModal(p); await clean(p);
  assert.equal(await raw(p, creationKey), bytes);
}

const server = await portalOrigin();
const p = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { url: server.url });
try {
  watch(p); await monitor(p);
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${() => {
    const get = Storage.prototype.getItem;
    window.slotReads = [];
    Storage.prototype.getItem = function (key) { window.slotReads.push(key); return get.call(this, key); };
  }})()` });
  await navigate(p, `${path}#sandbox`); await ready(p, 'setup');
  await install(p, encode(serializeEra(createEra({ seed: 14, campaignId: 'browser-isolation' }))));
  // Normalize Classic's historical fixture via its own client before pinning bytes.
  if (!audit) {
    const other = await p.newPage();
    await checkOtherModes(other);
    await other.closePage();
    await p.command('Page.bringToFront');
  }
  const untouched = await baseline(p);
  assert.ok(untouched.every(Boolean));
  if (!audit) await defaults(p);
  for (const [w, h] of [[350, 740], [360, 640], [390, 844]]) for (const locale of ['en', 'zh-CN']) {
    const cell = `${w}x${h}-${locale}`, zh = locale === 'zh-CN';
    // Do full custody checks in each language, while every cell still measures and plays the aim.
    const full = !audit && w === 350;
    const capture = async state => {
      await geometry(p, w, h, locale);
      if (dir) {
        const output = await artifact(`${cell}-${state}.png`);
        await p.shot(output);
        paths.push(output);
      }
    };
    try {
      await viewport(p, w, h);
      await open(p, null, locale);
      assert.match(await text(p, 'label:has(#custom-hero)'), zh ? /起始职业/ : /Starting job/);
      assert.deepEqual(await p.evaluate(() => Array.from(document.querySelector('#custom-hero').options, option => option.value)), ['warrior', 'rogue']);
      await click(p, 'mix-enabled');
      for (const key of ['enabled', 'rogue', 'warrior', 'includeLocal']) assert.ok(await has(p, `${control(`mix-${key}`)}[aria-pressed="true"]`));
      await capture('01-setup-mix-on');
      if (full) await verifySetup(p, zh);
      await open(p, warrior.victory, locale);
      const draft = customDraft(warrior.victory);
      assert.deepEqual(new Set(draft.map(id => jobs[id].heroId)), new Set(['rogue', 'warrior']));
      const owner = id => TRAVELER_JOBS.find(job => job.id === jobs[id].heroId).name[locale];
      for (const id of draft) {
        assert.equal(await text(p, `${control(`draft-${id}`)} .card-name`), worldCopy(zh ? 'zh' : 'en', jobs[id]));
        assert.equal(await text(p, `${control(`draft-${id}`)} .sandbox-loot-origin`), owner(id));
      }
      await capture('02-victory-cross-job-draft');
      if (full) {
        await p.tap(control('draft-blade-dance')); await click(p, 'confirm-custom'); await ready(p, 'map');
        assert.deepEqual(await saved(p), warrior.acquired);
      }
      await open(p, warrior.shop, locale);
      const offers = customStock(warrior.shop).filter(o => o.kind === 'card');
      assert.deepEqual(new Set(offers.map(o => jobs[o.id].heroId)), new Set(['rogue', 'warrior']));
      for (const { slot, id } of offers) {
        assert.ok((await text(p, control(`buy-${slot}`))).includes(worldCopy(zh ? 'zh' : 'en', jobs[id])));
        assert.equal(await text(p, `${control(`buy-${slot}`)} .sandbox-loot-origin`), owner(id));
      }
      assert.ok(await p.evaluate(() => {
        const region = document.querySelector('.climb-story').getBoundingClientRect();
        return [...document.querySelectorAll('[data-stock-slot^="mix-card-"]')].every(button => {
          const box = button.getBoundingClientRect();
          return box.top >= region.top && box.bottom <= region.bottom;
        });
      }), 'both shop cards are fully visible without scrolling');
      await capture('03-shop-cross-job-cards');
      if (full) {
        const other = offers.find(o => jobs[o.id].heroId === 'rogue');
        await click(p, `buy-${other.slot}`); await click(p, 'confirm-custom'); await ready(p, 'shop');
        assert.deepEqual(await saved(p), step(warrior.shop, ['buy', other.slot]));
      }
      await play(p, warrior, locale, capture, full);
      assert.ok(await p.evaluate(keys => window.slotReads.every(key => !keys.includes(key)), keys));
      await assertSlots(p, untouched);
    } catch (error) { throw new Error(`${cell}: ${error.message}`, { cause: error }); }
  }
  if (!audit) {
    for (const locale of ['en', 'zh-CN']) await play(p, rogue, locale);
    assert.ok(await p.evaluate(keys => window.slotReads.every(key => !keys.includes(key)), keys));
    await assertSlots(p, untouched);
    const other = await p.newPage();
    await checkOtherModes(other);
    await assertSlots(other, untouched);
    await other.closePage();
  }
  assert.deepEqual(p.errors, []);
  if (dir) {
    assert.equal(new Set(paths).size, 24);
    await writeFile(await artifact('paths.txt'), `HEAD ${git('rev-parse', 'HEAD')}\nTree ${git('rev-parse', 'HEAD^{tree}')}\n${paths.join('\n')}\n`);
  }
  console.log(`Sandbox mix: 24 audited states${dir ? ' / 24 PNGs' : ''}, minimum 44px controls, zero overflow, exact 0.00px aim shift, ${audit ? 'bilingual aiming' : 'bilingual play and cold replay'} (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} finally { await p.close(); await server.close(); }
