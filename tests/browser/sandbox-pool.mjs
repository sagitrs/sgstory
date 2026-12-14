// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/sandbox-pool.mjs [/external/screenshots]
import { assertSandbox, expandExpert } from './e4-sandbox.mjs';
import assert from 'node:assert/strict';
import { assertCreated, creationKey, customBytes } from './e5-codecs.mjs';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createSandboxRun, currentCustomEvent, customQuotes, customStock, dispatchCustom, resolveCustomOp } from '../../src/engine/custom-run.js';
import { sandboxPoolFromPreset } from '../../src/engine/sandbox-deal.js';
import { ENCOUNTER_CATALOG } from '../../src/worlds/encounter-catalog.js';
import { labPack } from '../../src/worlds/lab-catalog.js';
import { CUSTOM_SAVE_KEY as KEY, customCodec } from '../../src/ui/custom-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { KILN_SAVE_KEY } from '../../src/ui/kiln-storage.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { WORLDS_SAVE_KEY } from '../../src/ui/worlds-era-storage.js';
import { portalOrigin } from '../fixtures/portal-origin.mjs';
import { at, bell, bossPrintings, choose, poolFor, root, until, verdict } from '../fixtures/sandbox-policy.js';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { card, closeModal, control, install, modal, monitor, navigate, press, raw, ready, target, text, viewport, waitModal, writes } from './worlds.mjs';

const time = performance.now();
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const checkout = await realpath(git('rev-parse', '--show-toplevel'));
function external(path) {
  const rel = relative(checkout, path);
  assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), `Output must be outside the checkout: ${path}`);
}
async function outputDir(arg) {
  if (!arg) return null;
  const path = resolve(arg);
  external(path);
  for (let parent = path; ; parent = dirname(parent)) {
    try { external(resolve(await realpath(parent), relative(parent, path))); break; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  await mkdir(path, { recursive: true });
  const dir = await realpath(path);
  external(dir);
  return dir;
}
assert.ok(process.argv.length <= 3, 'Expected at most one external output directory');
const dir = await outputDir(process.argv[2]);
const pngs = [];
async function artifact(name) {
  const path = join(dir, name);
  const stat = await lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
  assert.ok(!stat || stat.isFile() && stat.nlink === 1, `Output must be an unlinked regular file: ${path}`);
  return path;
}
const sizes = [[350, 740], [360, 640], [390, 844]], languages = ['en', 'zh-CN'];
const binary = process.env.CHROMIUM_BIN ?? 'chromium';
const path = '/sgstory/custom.html', setupPath = `${path}#sandbox`;
const cfg = '[data-testid="available-counts"]', quote = '[data-testid="endpoint-quotes"]';
const kind = id => `[data-pool-kind="${id}"]`, printing = id => `[data-printing="${id}"]`;
const click = (p, id, scope = '') => press(p, `${scope} ${control(id)}`);
const snapshot = async p => customCodec.decode(await customBytes(p)).run.state;
const clean = async p => assert.deepEqual(await writes(p), [], 'draft/read-only view may not write or open IDB');
const noOtherSlotReads = p => p.evaluate(keys => window.slotReads.every(key => !keys.includes(key)),
  [WORLDS_SAVE_KEY, SAVE_KEY, KILN_SAVE_KEY]);
const baseline = p => Promise.all([WORLDS_SAVE_KEY, SAVE_KEY, KILN_SAVE_KEY].map(key => raw(p, key)));
const has = (p, selector) => p.evaluate(s => Boolean(document.querySelector(s)), selector);
const all = (p, selector) => p.evaluate(s => [...document.querySelectorAll(s)].map(el => el.textContent.trim()), selector);
const set = (p, value, locale) => p.evaluate((key, bytes, langKey, lang) => {
  localStorage.removeItem('sgstory.custom.v2');
  if (bytes == null) localStorage.removeItem(key); else localStorage.setItem(key, bytes);
  if (lang) localStorage.setItem(langKey, lang);
}, KEY, value == null ? null : customCodec.encode(value), LOCALE_KEY, locale);
const open = async (p, state, locale, url = state ? path : setupPath) => {
  await set(p, state, locale);
  const phase = url === setupPath ? 'setup' : state.scene.kind === 'fight' ? 'combat' : state.scene.kind;
  await p.evaluate(() => { window.reloading = true; });
  if (await p.evaluate(url => location.pathname + location.hash === url, url)) await p.command('Page.reload');
  else {
    if (await p.evaluate(url => location.pathname === url.split('#')[0], url)) await p.command('Page.navigate', { url: 'about:blank' });
    await navigate(p, url);
  }
  await ready(p, phase);
  if (phase === 'setup') await expandExpert(p);
  await clean(p);
};
const scroll = (p, selector, block = 'center') => p.evaluate((s, b) => document.querySelector(s).scrollIntoView({ block: b }), selector, block);
const tap = async (p, selector) => { await scroll(p, selector); await p.tap(selector); };
const setOpen = (p, selector, value = true) => p.evaluate((s, value) => { document.querySelector(s).open = value; }, selector, value);
const filter = (p, name, source) => p.evaluate((name, source) => {
  const select = document.querySelector(`[data-source-filter="${name}"]`);
  select.value = source;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}, name, source);
const controls = (p, selector, column = '.portal-body') => p.evaluate((selector, column) => {
  const root = document.querySelector('#game');
  return {
    tooSmall: [...root.querySelectorAll(selector)].filter(el => el.getClientRects().length && !el.closest('[hidden]')).flatMap(el => {
      const { width, height } = el.getBoundingClientRect();
      return width < 44 || height < 44 ? [[el.dataset.control ?? el.getAttribute('class') ?? el.tagName, width, height]] : [];
    }),
    overflow: [document.documentElement, document.body, root, root.querySelector('.bands'), root.querySelector(column)]
      .filter(Boolean).map(el => el.scrollWidth - el.clientWidth),
  };
}, selector, column);
const setupControls = '.portal-shell :is(button, summary, a, select, input:not([type="checkbox"]), .sandbox-printing label, .lab-switch), dialog[open] button';
const runControls = '.bands :is(button, a), dialog[open] :is(button, summary)';
async function geometry(p, setup) {
  const { tooSmall, overflow } = await controls(p, setup ? setupControls : runControls, setup ? '.portal-body' : '.stage');
  assert.deepEqual(tooSmall, []);
  assert.ok(overflow.every(px => px === 0), JSON.stringify(overflow));
  if (setup) assert.ok(await p.evaluate(() => {
    const box = s => document.querySelector(s).getBoundingClientRect();
    return box('.portal-footer').bottom === innerHeight && box('.portal-body').bottom === box('.portal-footer').top;
  }), 'sticky start dock stays below the scrollport');
}
const touch = (p, type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
const point = (p, selector) => p.evaluate(s => {
  const { x, y, width, height } = document.querySelector(s).getBoundingClientRect();
  return { x: x + width / 2, y: y + height / 2 };
}, selector);
const hitRects = p => p.evaluate(() => [...document.querySelectorAll('.bands button')].map(el => el.getBoundingClientRect().toJSON()));
const singleEvent = 'tower/act2:f24/event/orchard-receipts/base';
const atStop = (state, kind, r, options) => until(state, s => at(s, kind, r), options);
const seeded = (pool, lab = null) => createSandboxRun({ runId: 'browser-sandbox', seed: 0, pool, lab });

// Q: check the sandbox prices independently of the Story endpoint.
const defaultQuotes = {
  'zh-CN': ['决斗 · 活塞巨像 · 78 HP', '交付 · 王冠铁砧 · 封印炉芯 (30 金币) + 50 金币 贡金'],
  en: ['Duel · Piston Colossus · 78 HP', 'Deliver · Crown Anvil · Sealed Forge Core (30G) + 50G Tribute'],
};
const endpointFamilies = {
  kiln: ['活塞巨像', 'Piston Colossus', '王冠铁砧', 'Crown Anvil'],
  sovereign: ['碎晶君主', 'Sovereign of Shards', '棱晶槽', 'Prism Socket'],
  F24: ['守堰人瓦尔娜', 'Varna of the Weir', '堰口', 'Weir Intake'],
  F25: ['执重人奥伦', 'Orrun of the Counterweight', '林冠吊篮', 'Canopy Cradle'],
  F26: ['双账守人涅里斯', 'Neris, Keeper of the Two Ledgers', '合账池', 'Ledger Basin'],
  F27: ['晨更绞盘', 'Dawn Capstan', '桥钟座', 'Bridge Bell Seat'],
  F28: ['接岗哨机', 'Takeover Sentinel', '城钟座', 'Keep Bell Seat'],
  F29: ['司钟衡机', 'Bell Arbiter', '末钟座', 'Final Bell Seat'],
};
const familyOf = id => id.startsWith('era/f21-') || id.startsWith('tower/kiln:') ? 'kiln' :
  id.startsWith('era/f22-') ? 'sovereign' : `F${id.split('/')[1].split(':')[1].slice(1)}`;
const visible = (p, selector) => p.evaluate(s => [...document.querySelectorAll(s)]
  .filter(el => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
  .map(el => el.innerText.trim()), selector);
async function accessible(p, role, expected) {
  const { nodes } = await p.command('Accessibility.getFullAXTree');
  const names = nodes.filter(n => !n.ignored && n.role.value === role).map(n => n.name.value);
  for (const name of expected) assert.ok(names.includes(name), JSON.stringify({ name, names }));
}

async function endpointNames(p, untouched) {
  await viewport(p, 390, 844);
  for (const locale of languages) for (const typed of ['', '0', '42']) {
    await open(p, null, locale);
    await p.evaluate(value => {
      const seed = document.querySelector('#custom-seed');
      seed.value = value;
      seed.dispatchEvent(new Event('input', { bubbles: true }));
    }, typed);
    await clean(p);
    await p.tap(control('start-custom')); await ready(p, 'map');
    const state = await snapshot(p);
    assertCreated(state);
    assert.equal(typeof state.seed, 'number');
    if (typed) assert.equal(state.seed, Number(typed));
    assert.deepEqual(await visible(p, `${quote} p`), defaultQuotes[locale], `${locale} seed="${typed}"`);
    await accessible(p, 'StaticText', defaultQuotes[locale]);
  }

  const mixed = createSandboxRun({ schema: 'custom/4', rules: 'sandbox-job-mix/1', jobCatalog: 'traveler-jobs/1',
    loot: { jobIds: ['rogue', 'warrior'], includeLocal: false }, seed: 0 });
  for (const saved of [createSandboxRun({ seed: 0 }), mixed]) {
    await open(p, saved, 'zh-CN');
    const bytes = await raw(p, KEY);
    assert.equal((await snapshot(p)).schema, saved.schema);
    await click(p, 'settings'); await waitModal(p);
    await click(p, 'lang-en', modal); await closeModal(p);
    assert.deepEqual(await visible(p, `${quote} p`), defaultQuotes.en);
    assert.deepEqual(await writes(p), [['storage', 'setItem', LOCALE_KEY]]);
    assert.equal(await raw(p, KEY), bytes);
    await open(p, saved, saved === mixed ? 'en' : 'zh-CN', setupPath);
    const zh = saved !== mixed;
    const setupBytes = await raw(p, KEY);
    await setOpen(p, kind('boss'));
    for (const [family, names] of Object.entries(endpointFamilies)) {
      const boss = bossPrintings.find(b => familyOf(b.id) === family);
      await tap(p, `[data-encounter-details="${boss.id}"]`); await waitModal(p);
      const details = await visible(p, `${modal} .drawer-content p`);
      const expected = [`${zh ? '决斗' : 'Duel'}: ${names[zh ? 0 : 1]} · ${ENCOUNTER_CATALOG.endpointProfiles[boss.id].hp} HP`,
        `${zh ? '交付' : 'Deliver'}: ${names[zh ? 2 : 3]}`];
      for (const line of expected) assert.ok(details.includes(line), JSON.stringify({ line, details }));
      await accessible(p, 'StaticText', expected);
      await closeModal(p);
    }
    await clean(p);
    assert.equal(await raw(p, KEY), setupBytes);
  }

  for (const [family, names] of Object.entries(endpointFamilies)) {
    const boss = bossPrintings.find(b => familyOf(b.id) === family);
    const state = atStop(seeded(poolFor(boss.id)), 'endpoint', 11);
    const { duel, deliver } = customQuotes(state);
    for (const locale of languages) {
      const zh = locale === 'zh-CN', [person, object] = zh ? [names[0], names[2]] : [names[1], names[3]];
      await open(p, state, locale);
      const lines = await visible(p, `${quote} p`);
      assert.equal(lines[0], `${zh ? '决斗' : 'Duel'} · ${person} · ${duel.hp} HP`);
      assert.equal(lines[1].split(' · ')[1], object);
      assert.deepEqual(await visible(p, '.worlds-targets strong'), [person, object]);
      assert.equal(await text(p, `${target(duel.championId)} strong`), person);
      assert.equal(await text(p, `${target(deliver.facilityId)} strong`), object);
      await accessible(p, 'button', [`${person} ${zh ? '人物' : 'Character'}`, `${object} ${zh ? '物件' : 'Fixture'}`]);
      await clean(p);
    }
  }
  assert.deepEqual(await baseline(p), untouched);
}

async function matrix(p, untouched) {
  const oneDoor = atStop(seeded(poolFor(bell, { event: [singleEvent] })), 'map', 6);
  const endpoint = atStop(seeded(poolFor(bell, { event: ['tower/act2:f24/event/silt-promissory/base'] })), 'endpoint', 11, { aid: true });
  assert.deepEqual([customQuotes(endpoint).duel.hp, customQuotes(endpoint).deliver.gold], [142, 50]);
  for (const [w, h] of sizes) for (const locale of languages) {
    const zh = locale === 'zh-CN', cell = `${w}x${h}-${locale}`;
    const capture = async (name, setup = true) => {
      await geometry(p, setup);
      await p.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(image => image.decode().catch(() => {}))); });
      assert.doesNotMatch(await p.evaluate(() => document.body.innerText), /\b(?:undefined|NaN)\b/, `${cell}-${name}`);
      if (dir) { const path = await artifact(`${cell}-${name}.png`); await p.shot(path); pngs.push(path); }
    };
    try {
      await viewport(p, w, h); await open(p, null, locale); await assertSandbox(p, locale);
      assert.match(await text(p, '[data-current-preset]'), /F21-3★/);
      assert.equal(await text(p, cfg), zh ? '普通 3 · 精英 1 · 事件 4 · 首领 1' : 'Normal 3 · Elite 1 · Event 4 · Boss 1');
      assert.equal(await has(p, '.lab-drawer[open]'), false);
      await capture('01-default-preset');
      // A filtered bulk action must never toggle a printing outside that source.
      await click(p, 'add-f22-1'); await click(p, 'add-f22-5');
      assert.match(await text(p, cfg), /6.*2.*8.*2/);
      await setOpen(p, kind('normal')); await filter(p, 'normal', 'f22-1');
      const shown = `${kind('normal')} [data-pool-source]:not([hidden])`;
      assert.equal((await all(p, shown)).length, 3);
      await scroll(p, `${kind('normal')} summary`, 'start');
      await capture('02-expanded-group');
      const detail = `${shown} ${control('encounter-details')}`;
      await tap(p, detail); await waitModal(p);
      assert.match(await text(p, shown), zh ? /共享牌面/ : /Shared face/);
      assert.match(await text(p, `${modal} .drawer-content`), zh ? /原场景.*敌方编队/s : /Origin.*Enemy formation/s);
      const count = await text(p, cfg);
      await closeModal(p);
      assert.equal(await text(p, cfg), count);
      await p.until(() => document.activeElement.matches('[data-encounter-details]'));
      await click(p, 'pool-clear', kind('normal'));
      assert.equal(await has(p, `${shown} input:checked`), false);
      assert.equal(await has(p, `${kind('normal')} [data-pool-source="f22-5"] input:checked`), true);
      assert.equal(await text(p, '[data-face-count="normal"]'), '6');
      await click(p, 'pool-select', kind('normal')); assert.equal(await has(p, `${shown} input:checked`), true);
      await clean(p);
      await click(p, 'use-f21-0'); await setOpen(p, kind('normal'), false);
      await p.evaluate(() => { document.querySelector('.portal-body').scrollTop = 0; });
      assert.ok(await has(p, `${control('start-custom')}:disabled`));
      assert.match(await text(p, '#setup-refusal'), zh ? /普通战斗.*首领/ : /Normal.*Boss/);
      await capture('03-invalid-pool');
      await open(p, null, locale);
      await p.evaluate(() => {
        const select = document.querySelector('#custom-hero'); select.value = 'rogue'; select.dispatchEvent(new Event('change', { bubbles: true }));
        const seed = document.querySelector('#custom-seed'); seed.value = '0'; seed.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await setOpen(p, '.lab-drawer'); await click(p, 'lab-pack-verdict');
      await p.evaluate(() => document.querySelector('[data-lab-setting="curseStress"]').click());
      await click(p, 'use-f21-0'); await click(p, 'pool-clear', kind('event'));
      await setOpen(p, kind('normal')); await filter(p, 'normal', 'act2:f24');
      await tap(p, `label:has(${printing(root)}) span`);
      assert.match(await text(p, '#setup-refusal'), zh ? /首领/ : /Boss/);
      await setOpen(p, kind('normal'), false);
      await setOpen(p, kind('boss')); await filter(p, 'boss', 'act3:f29');
      await tap(p, `label:has(${printing(bell)}) span`);
      await tap(p, `[data-encounter-details="${bell}"]`); await waitModal(p);
      assert.match(await text(p, `${modal} .drawer-content`), zh ? /司钟衡机.*148 HP.*钟舌.*30.*45/s : /Bell Arbiter.*148 HP.*Bell Clapper.*30.*45/s);
      await closeModal(p);
      await click(p, 'lab-pack-verdict'); await setOpen(p, '.lab-drawer', false);
      await scroll(p, `${kind('boss')} summary`, 'center');
      assert.equal(await text(p, cfg), zh ? '普通 1 · 精英 0 · 事件 0 · 首领 1' : 'Normal 1 · Elite 0 · Event 0 · Boss 1');
      assert.match(await text(p, '[data-pool-quiet]'), zh ? /平静路段/ : /Quiet passage/);
      await capture('04-minimal-pool');
      await click(p, 'lab-pack-verdict'); await setOpen(p, '.lab-drawer'); await scroll(p, '.lab-drawer', 'start');
      assert.equal(await text(p, '[data-pool-warning]'), zh ? '要测首领原生诅咒，请关试牌设置。' : 'To test native enemy curses, turn off Card Lab.');
      await capture('05-lab-native-curse-cue');
      await clean(p);
      await p.tap(control('start-custom')); await ready(p, 'map');
      const state = await snapshot(p);
      assertCreated(state);
      assert.deepEqual([state.pool, state.heroId, state.seed, state.lab], [poolFor(), 'rogue', 0, verdict]);
      assert.match(await text(p, '.hud .floor-chip'), zh ? /沙盘 · 第 1\/11 站/ : /Sandbox · Stop 1\/11/);
      assert.match(await text(p, quote), zh ? /148 HP.*钟舌.*30.*45/s : /148 HP.*Bell Clapper.*30.*45/s);
      for (const r of [2, 3, 6, 7]) assert.equal((await all(p, `[data-row="${r}"] button`)).length, 1);
      const priorWrites = await writes(p);
      await click(p, 'run-encounter-pool'); await waitModal(p);
      assert.equal(await has(p, `${modal} :is(input, select, [data-row], [data-printing])`), false);
      assert.match(await text(p, modal), zh ? /根隙道.*钟轭/s : /Root Lane.*The Bell Yoke/s);
      await closeModal(p);
      assert.deepEqual(await writes(p), priorWrites);
      assert.ok(await noOtherSlotReads(p));
      await tap(p, control('node-1-0')); await ready(p, 'combat');
      const fight = await snapshot(p);
      const writ = fight.scene.combat.hand.find(c => c.cardId === 'lv-writ');
      assert.ok(writ);
      const standee = '.enemy .standee[data-standee="root-patrol"][data-facing="left"]';
      assert.ok(await has(p, `${standee} > svg`));
      assert.equal(await has(p, `${standee} > img`), false);
      assert.ok(await has(p, '[data-emblem="leaf-vein"]'));
      assert.match(await text(p, '#lab-end-preview'), zh ? /巡根者行动后预定「空印」/ : /Root Patrol queues Unsigned/);
      const enemy = fight.scene.combat.enemies[0].id;
      const from = await point(p, card(writ.id)), to = await point(p, target(enemy));
      const rects = await hitRects(p), bytes = await customBytes(p);
      await touch(p, 'touchStart', from); await touch(p, 'touchMove', { ...from, y: from.y - 34 }); await touch(p, 'touchMove', to);
      await p.until(() => !!document.querySelector('.enemy[data-drop-state="active"]') && document.querySelector('.targeting-arrow').style.visibility === 'visible');
      assert.deepEqual(await hitRects(p), rects, 'exact 0.00px (unrounded) pre-release hit-rect shift');
      assert.equal(await customBytes(p), bytes);
      await capture('06-combat-aim', false);
      await touch(p, 'touchEnd'); await p.settled();
      assert.equal((await snapshot(p)).revision, fight.revision + 1);
      await open(p, oneDoor, locale);
      assert.deepEqual(await all(p, '[data-row="3"] button'), ['?']);
      assert.match(await text(p, '[data-row="6"] button'), zh ? /平静路段/ : /Quiet passage/);
      assert.equal(await has(p, '[data-row="6"] button:enabled:nth-of-type(1):last-child'), true);
      await scroll(p, '[data-row="6"] button'); await capture('07-single-door-quiet-passage', false);
      await tap(p, control('node-6-0')); await ready(p, 'map'); assert.equal((await snapshot(p)).scene.r, 7);
      await open(p, endpoint, locale);
      assert.match(await text(p, '.hud .floor-chip'), /11\/11/);
      assert.match(await text(p, quote), zh ? /142 HP.*钟舌.*30.*50/s : /142 HP.*Bell Clapper.*30.*50/s);
      assert.equal(await has(p, target('final-bell-seat')), true);
      await capture('08-endpoint-quotes', false);
      assert.deepEqual(await baseline(p), untouched);
    } catch (error) { throw new Error(`${cell}: ${error.message}`, { cause: error }); }
  }
}

async function runScenarios(p) {
  for (const lab of [null, verdict]) {
    const initial = seeded(poolFor(), lab);
    const shop = atStop(initial, 'shop', 4);
    await open(p, shop, 'en');
    assert.match(await text(p, control('buy-good')), /Bell Clapper.*30G/s);
    assert.doesNotMatch(await text(p, '.custom-stock'), /Tide Flask/);
    if (lab) for (const offer of customStock(shop).filter(o => o.kind === 'card')) assert.ok(labPack('verdict').orderedCards.some(def => def.id === offer.id));
    await tap(p, control('buy-good')); await waitModal(p); await click(p, 'confirm-custom'); await p.settled(); assert.ok((await snapshot(p)).items.includes('bell-clapper'));
    const endpoint = atStop(initial, 'endpoint', 11);
    const attack = ['attack', 'bell-arbiter'];
    let fight = dispatchCustom(endpoint, attack);
    await open(p, endpoint, 'en');
    await click(p, 'deliver'); await waitModal(p); assert.match(await text(p, modal), /Bell Clapper.*45G/s); await closeModal(p);
    await p.tap(card('attack')); await p.tap(target('bell-arbiter')); await waitModal(p);
    assert.match(await text(p, modal), /148 HP/);
    await click(p, 'confirm-custom'); await ready(p, 'combat');
    assert.deepEqual(await snapshot(p), fight);
    const visited = [];
    for (let i = 0; i < 4; i++) {
      const intent = await text(p, '.enemy .intent'); visited.push(intent);
      assert.ok(await has(p, '[data-emblem="stitched-banner"]'));
      assert.ok(await has(p, '[data-testid="hp-lost"]'));
      if (i < 3) {
        fight = dispatchCustom(fight, ['end']);
        await click(p, 'end-turn'); await ready(p, 'combat');
        assert.deepEqual(await snapshot(p), fight);
      }
    }
    if (lab) assert.doesNotMatch(visited.join(' '), /Pain|Doubt/);
    else { assert.match(visited.join(' '), /Pain/); assert.match(visited.join(' '), /Doubt/); }
  }

  for (const [normal, intent, chip] of [
    ['tower/act3:f27/normal/seam-walk/base', /Morning Rite/, '[data-morning-rite]'],
    ['tower/act2:f25/normal/upward-ferry/base', /Overload/, '[data-testid="next-turn-energy"]'],
    ['tower/act2:f26/normal/deep-steps/base', /Blood Cost/, '[data-tidal-status="blood-cost"]'],
  ]) {
    const fight = dispatchCustom(seeded(poolFor(bell, { normal: [normal] })), ['node', 1, 0]);
    await open(p, fight, 'en');
    assert.match((await all(p, '.enemy .intent')).join(' '), intent);
    if (intent.source === 'Overload') assert.match(await text(p, chip), /Next turn 2⚡/);
    await click(p, 'end-turn'); await p.settled();
    if (intent.source !== 'Overload') assert.ok(await has(p, chip), `Missing ${chip} after ${normal}`);
  }
  const events = ENCOUNTER_CATALOG.printings.filter(p => p.kind === 'event' &&
    (p.site === 'peaceful' || ['orchard-receipts', 'silt-promissory', 'double-hoist'].some(id => p.id.includes(`/${id}/`))));
  assert.equal(events.length, 7);
  for (const event of events) {
    const map = atStop(seeded(poolFor(bell, { event: [event.id] })), 'map', 3);
    await open(p, map, 'en'); assert.doesNotMatch(await text(p, '.stage'), new RegExp(event.title.en));
    await tap(p, control('node-3-0')); await ready(p, 'event');
    const state = await snapshot(p), def = currentCustomEvent(state);
    assert.equal(await text(p, '.stage h1'), def.title.en);
    if (event.site === 'peaceful') assert.equal(await has(p, card('attack')), false);
    const aidChoice = def.choices.find(c => !c.cost.length && c.effects.some(e => e.type === 'aid'));
    if (aidChoice) {
      const op = choose(state, aidChoice.id);
      assert.ok(resolveCustomOp(state, op).allowed);
      if (await has(p, control('event-choices'))) await click(p, 'event-choices');
      await click(p, aidChoice.id); await waitModal(p);
      const after = dispatchCustom(state, op), quotes = customQuotes(after);
      assert.notEqual(quotes.duel.hp, 148);
      assert.match(await text(p, modal), new RegExp(`${quotes.duel.hp} HP`));
      await click(p, 'confirm-custom'); await ready(p, 'map');
      assert.match(await text(p, quote), new RegExp(`${quotes.duel.hp} HP`));
    } else { await click(p, 'pass'); await waitModal(p); await click(p, 'confirm-custom'); await ready(p, 'map'); }
  }
  for (const n of [0, 1, 2, 3, 4]) {
    const selection = sandboxPoolFromPreset('act2:f24').event.slice(0, n);
    await open(p, seeded(poolFor(bell, { event: selection })), 'en');
    const doorCount = async r => (await all(p, `[data-row="${r}"] [data-node-type="event"]`)).length;
    assert.deepEqual([await doorCount(3), await doorCount(6)], [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2]][n]);
  }
}

async function race(a, b) {
  await open(a, null, 'en'); await navigate(b, setupPath); await ready(b, 'setup'); await clean(b);
  await holdAdmission(a);
  for (const p of [a, b]) await observeTurns(p, false, creationKey);
  for (const p of [a, b]) {
    await click(p, 'start-custom'); await p.until(() => window.race.queued === 1 && !!document.querySelector('[data-save-pending]'));
  }
  assert.equal(await raw(a, KEY), null);
  assert.equal(await raw(a, creationKey), null);
  await a.evaluate(() => { window.releaseAdmission = true; }); await a.settled(); await b.settled();
  const entries = await Promise.all([a, b].map(p => p.evaluate(() => window.race.writes.length)));
  assert.deepEqual(entries.sort(), [0, 1]);
  assertCreated(await snapshot(a));
  assert.notEqual(await has(a, '.save-conflict[open]'), await has(b, '.save-conflict[open]'));
}

const server = await portalOrigin({ cacheControl: 'no-store' });
const a = await openChromium(binary, { url: server.url, touchPoints: 2 });
try {
  const b = await a.newPage();
  for (const p of [a, b]) {
    await monitor(p);
    await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${() => {
      const get = Storage.prototype.getItem;
      window.slotReads = [];
      Storage.prototype.getItem = function (key) { window.slotReads.push(key); return get.call(this, key); };
    }})()` });
  }
  await navigate(a, '/sgstory/index.html'); await a.until(() => document.readyState === 'complete');
  await install(a, '{"untouched":"story bytes"}', 'en');
  const untouched = await baseline(a);
  assert.ok(untouched.every(Boolean));
  // Full Chrome focuses the second race tab and stalls touch dispatch on hidden pages.
  await a.command('Page.bringToFront');
  await matrix(a, untouched);
  await endpointNames(a, untouched);
  await runScenarios(a);
  await race(a, b);
  assert.deepEqual(await baseline(a), untouched);
  assert.deepEqual(await baseline(b), untouched);
  assert.deepEqual(a.errors, []); assert.deepEqual(b.errors, []);
  assert.ok(server.requests.every(r => r.method === 'GET' && (r.path === '/favicon.ico' ||
    r.path.startsWith('/sgstory/') && !/[?#]/.test(r.path))));
  if (dir) {
    assert.equal(new Set(pngs).size, 48);
    await writeFile(await artifact('paths.txt'), `HEAD ${git('rev-parse', 'HEAD')}\nTree ${git('rev-parse', 'HEAD^{tree}')}\n${pngs.join('\n')}\n`);
  }
  console.log(`Sandbox: 6 default starts, 8 bilingual endpoint families, read-only custom/3+4, 48 geometry states${dir ? ' / 48 PNGs' : ''}, 44×44px controls, zero overflow, 0.00px aim shift, Sandbox owner flow, isolated bytes, race; ${((performance.now() - time) / 1000).toFixed(2)}s.`);
} finally { await a.close(); await server.close(); }
