// CHROMIUM_BIN=... FONTCONFIG_FILE=... [PERSONA_SHOTS_DIR=/external/path] node tests/browser/traveler-persona.mjs [--audit-only]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { card, closeModal, control, install, modal, monitor, navigate, pauseTravelerArt, press, raw, saved, target, text, viewport, waitTravelerArt, writes } from './worlds.mjs';
import { locales, sizes } from '../fixtures/battle-stage.mjs';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { start, act, embark, select, swap, until, scene } from '../fixtures/traveler-policy.js';
import { start as oldStart, embark as oldEmbark, toCamp } from '../fixtures/tower-policy.js';
import { until as untilCustom } from '../fixtures/custom-policy.js';
import { policy as sandboxPolicy, until as untilSandbox, verdict } from '../fixtures/sandbox-policy.js';
import { createCustomRun, createSandboxRun, customReachable, dispatchCustom, resolveCustomOp } from '../../src/engine/custom-run.js';
import { sandboxPoolFromPreset } from '../../src/engine/sandbox-deal.js';
import { projectTravelerCarry, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { sealTowerLedgerPages } from '../../src/engine/tower-serialize.js';
import { inspectTowerPlay } from '../../src/engine/tower-combat.js';
import { customCodec, CUSTOM_SAVE_KEY } from '../../src/ui/custom-storage.js';
import { towerEnvelopeFor, towerPageKey, worldsTowerCodec } from '../../src/ui/tower-storage.js';
import { WORLDS_SAVE_KEY } from '../../src/ui/traveler-storage.js';
import { TRAVELER_PERSONA_KEY as KEY } from '../../src/ui/traveler-persona.js';
import { SAVE_KEY, loadRun, saveRun } from '../../src/ui/storage.js';
import { KILN_SAVE_KEY } from '../../src/ui/kiln-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';

const clock = performance.now();
const binary = process.env.CHROMIUM_BIN ?? 'chromium';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const checkout = await realpath(git('rev-parse', '--show-toplevel'));
const auditOnly = process.argv.includes('--audit-only');
const standeesAudit = process.argv.includes('--standees-audit');
assert.ok(!standeesAudit || process.env.STANDEE_SHOTS_DIR, '--standees-audit needs STANDEE_SHOTS_DIR');
assert.ok(!auditOnly || process.env.PERSONA_SHOTS_DIR, '--audit-only needs PERSONA_SHOTS_DIR');
async function outputDir(arg) {
  if (!arg) return null;
  const outside = path => {
    const rel = relative(checkout, path);
    assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), 'Use an external audit directory');
  };
  const dir = resolve(arg);
  outside(dir);
  for (let parent = dir;; parent = dirname(parent)) {
    try { outside(resolve(await realpath(parent), relative(parent, dir))); break; }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  await mkdir(dir, { recursive: true });
  return realpath(dir);
}
const dir = await outputDir(standeesAudit ? process.env.STANDEE_SHOTS_DIR : process.env.PERSONA_SHOTS_DIR);
const pngs = [];
async function artifact(name) {
  const path = join(dir, name);
  const stat = await lstat(path).catch(err => { if (err.code !== 'ENOENT') throw err; });
  assert.ok(!stat || stat.isFile() && stat.nlink === 1, `Refusing a linked or non-file output: ${path}`);
  return path;
}

const camp = '[data-portal-camp]', sandbox = '[data-portal-section="custom"]', fight = '.battle-stage';
const outfitBadge = '.camp-outfitter-badge', appearance = '.traveler-appearance';
const staged = '[data-save-pending]', conflict = '.save-conflict[open]';
const readyStory = start(4), combatStory = select(embark(readyStory));
const openCommission = act(embark(readyStory, {}, 'f21-3', 'commission'), 'recall');
const delivered = toCamp(oldEmbark(oldStart(32), 'tower:21', { principal: 99 }), { deliver: true });
const sealed = sealTowerLedgerPages(delivered, { maxPageBytes: 1600 });
const pages = Object.fromEntries(sealed.sealedPages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
assert.ok(Object.keys(pages).length > 0 && delivered.lastReturn.reason === 'deliver');
const carriedRoot = worldsTowerCodec({ getItem: key => pages[key] ?? null }).encode(sealed.state);
const custom = customCodec.encode(createCustomRun({ seed: 11, runId: 'persona-isolation', packIds: ['f21-3'] }));
const click = (p, id) => press(p, control(id));
const fromModal = (p, id) => press(p, `${modal} ${control(id)}`);
const has = (p, s) => p.evaluate(s => !!document.querySelector(s), s);
const focus = (p, selector) => p.evaluate(sel => document.querySelector(sel).focus({ preventScroll: true }), selector);
const focusedControl = (p, id) => p.until(id => document.activeElement?.dataset.control === id, id);
const noWrites = async p => assert.deepEqual(await writes(p), []);
const preferenceWrites = n => Array.from({ length: n }, () => ['storage', 'setItem', KEY]);
const setKey = (p, key, value) => p.evaluate((key, value) => {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
}, key, value);
const resetMonitor = p => p.evaluate(() => { window.writes = []; window.personaReads = []; });
const waitPersona = (p, persona) => p.until(id => document.querySelector(`[data-persona-choice="${id}"][aria-pressed="true"]`), persona);
const choose = async (p, persona) => { await fromModal(p, `persona-${persona}`); await waitPersona(p, persona); };
const expectedPair = persona => ['warrior', 'rogue'].map(job => `traveler-${persona}-${job}`);
const outfits = `${modal} .standee`, hero = '.hero .standee', registration = '.worlds-heroes .standee';
const standeeRequests = audit => audit.filter(({ path }) => path.includes('/assets/art/standees/')).map(({ path }) => path);
const artPath = (prefix, key) => `${prefix}assets/art/standees/${key}.webp`;
const waitFallback = (p, key) => p.until((sel, key) => {
  const node = document.querySelector(sel);
  const [, persona, job] = key.split('-');
  const svg = node?.querySelector('svg');
  return node?.dataset.artKey === key && node.dataset.persona === persona && node.dataset.standee === job &&
    !node.querySelector('.standee-overlay') && svg.checkVisibility({ visibilityProperty: true }) &&
    getComputedStyle(svg).visibility === 'visible';
}, hero, key);

const hashSlots = async p => {
  const values = await p.evaluate((story, keys) => Object.keys(localStorage).sort().filter(k => keys.includes(k) ||
    k.startsWith(`${story}.page.`) || k.startsWith(`${story}.carry8.`)).map(k => [k, localStorage.getItem(k)]),
  WORLDS_SAVE_KEY, [WORLDS_SAVE_KEY, CUSTOM_SAVE_KEY, SAVE_KEY, KILN_SAVE_KEY]);
  return Object.fromEntries(values.map(([key, bytes]) => [key, createHash('sha256').update(bytes).digest('hex')]));
};

async function instrument(p) {
  await monitor(p);
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${key => {
    window.personaReads = [];
    window.personaEvents = [];
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (id) {
      if (id === key) window.personaReads.push(id);
      return get.call(this, id);
    };
    window.addEventListener('storage', event => { if (event.key === key || event.key === null) window.personaEvents.push(event.key); });
  }})(${JSON.stringify(KEY)});` });
}

async function open(p, url, selector) {
  const pathname = url.split('#')[0];
  if (await p.evaluate(() => location.pathname) === pathname) {
    await p.evaluate(url => { window.reloading = true; history.replaceState(null, '', url); }, url);
    await p.command('Page.reload');
  } else await navigate(p, url);
  await p.until((url, s) => !window.reloading && location.pathname + location.hash === url && document.querySelector(s), url, selector);
}
async function checkpoint(p, story, { lang = 'en', persona = null, customBytes = null, parts = {}, reroute } = {}) {
  const bytes = typeof story === 'object' && story ? towerEnvelopeFor(serializeTraveler(story)) : story;
  await p.evaluate((slots, parts, storyKey, reroute) => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(`${storyKey}.page.`) || key.startsWith(`${storyKey}.carry8.`)) localStorage.removeItem(key);
    }
    for (const [key, value] of Object.entries({ ...parts, ...slots })) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
    if (reroute) {
      history.replaceState(null, '', reroute);
      window.writes = []; window.personaReads = [];
      dispatchEvent(new StorageEvent('storage', { key: null }));
    }
  }, { [WORLDS_SAVE_KEY]: bytes, [LOCALE_KEY]: lang, [KEY]: persona, [CUSTOM_SAVE_KEY]: customBytes }, parts, WORLDS_SAVE_KEY, reroute);
}
async function settings(p, selected) {
  await click(p, 'settings');
  await waitPersona(p, selected);
  assert.equal(await p.evaluate(sel => {
    const options = document.querySelector(sel);
    return !!options?.previousElementSibling?.querySelector('.settings-languages') &&
      !options.closest('dialog').querySelector('[data-control^="traveler-"], [data-mix-setting], #custom-hero');
  }, `${modal} ${appearance}`), true);
}

const rects = (p, selector) => p.evaluate(s => [...document.querySelectorAll(s)].map(node => {
  const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height];
}), selector);
async function geometry(p, w, h, lang, label) {
  const audit = await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(img => img.decode()));
    const visible = node => node.checkVisibility({ visibilityProperty: true }) && !node.closest('[hidden]');
    const named = node => node.dataset.control || node.dataset.targetId || node.id || node.textContent.trim().slice(0, 50);
    const small = [...document.querySelectorAll('button, a[href], summary, :is(input, select):not([type="hidden"])')]
      .filter(visible).flatMap(node => {
        const hit = node.matches('[type="checkbox"], [type="radio"]') ? node.closest('label') : node;
        const { width, height } = hit.getBoundingClientRect();
        return width < 44 || height < 44 ? [[named(node), width, height]] : [];
      });
    const overflow = [...document.querySelectorAll('html, body, #game, .bands, .camp-stage, .portal-body, dialog[open], .drawer-content, .battlefield, .camp-outfitter :is(strong, small, .camp-outfitter-badge)')]
      .filter(visible).flatMap(node => node.scrollWidth > node.clientWidth ? [[named(node), node.scrollWidth - node.clientWidth]] : []);
    const sheet = document.querySelector('.worlds-sheet[open]');
    const unreachable = sheet ? (getComputedStyle(sheet).overflowY !== 'hidden' ||
      getComputedStyle(sheet.querySelector('.drawer-content')).overflowY !== 'auto' ||
      [...sheet.querySelectorAll('header, footer button')].some(node => {
        const { top, bottom } = node.getBoundingClientRect(); return top < 0 || bottom > innerHeight;
      })) : false;
    const unfitted = [...document.querySelectorAll('.traveler-portrait .standee')].filter(visible).some(node => {
      const { width, height } = node.getBoundingClientRect();
      return Math.abs(width / height - .8) > .001 || getComputedStyle(node.querySelector('svg')).objectFit !== 'contain';
    });
    return { viewport: [innerWidth, innerHeight, document.documentElement.lang], small, overflow, unreachable, unfitted,
      invalid: document.body.innerText.match(/\b(?:undefined|NaN)\b/g) ?? [] };
  });
  assert.deepEqual(audit, { viewport: [w, h, lang], small: [], overflow: [], unreachable: false, unfitted: false, invalid: [] }, label);
}
async function campGeometry(p, w, h, identity) {
  assert.equal(await p.evaluate(() => document.querySelector('.camp-tavern-badge').textContent.trim()),
    await p.evaluate(() => document.documentElement.lang === 'zh-CN' ? '3 桌开放' : '3 tables'));
  assert.ok(await has(p, `[data-portal-camp="${identity}"]`));
  const items = await rects(p, '.camp-entrances > *, .camp-utility > *, .hamlet-buildings > *');
  const [[, top], , [, outfitTop], , [, upgradeTop]] = items;
  const side = (w - 32) / 2, right = side + 20;
  assert.deepEqual(items, [[12, top, side, 104], [right, top, side, 104], [12, outfitTop, side, 64], [right, outfitTop, side, 64],
    [12, upgradeTop, side, 88], [right, upgradeTop, side, 88], [12, upgradeTop + 96, side, 88], [right, upgradeTop + 96, side, 88]]);
  assert.equal(outfitTop, top + 112); assert.equal(upgradeTop, outfitTop + 72);
  const [[, , , hudH], [, statusY, , statusH], [, footY, , footH]] = await rects(p, '.hamlet-hud, .camp-status, .camp-footer');
  assert.equal(hudH, 54); assert.equal(footH, 60); assert.equal(footY + footH, h);
  assert.ok(statusY + statusH <= footY);
  assert.equal(await p.evaluate(() => {
    const stage = document.querySelector('.camp-stage'); return stage.scrollHeight - stage.clientHeight;
  }), 0);
}

async function matrix(p) {
  let captures = 0, camps = 0;
  for (const [w, h] of [[350, 740], [360, 640], [390, 844]]) for (const lang of ['en', 'zh-CN']) {
    await viewport(p, w, h);
    const zh = lang === 'zh-CN';
    const prefix = w === 350 ? '/' : '/sgstory/';
    const snap = async name => {
      const label = `${w}x${h}-${lang}-${name}`;
      await geometry(p, w, h, lang, label);
      captures++;
      if (dir) {
        const path = await artifact(`${label}.png`);
        await p.shot(path); pngs.push(path);
      }
    };
    let onStory = false;
    const load = async (story, url, selector, options) => {
      const reroute = onStory && url.startsWith('worlds.html') ? prefix + url : undefined;
      await checkpoint(p, story, { lang, ...options, reroute });
      if (!reroute) await open(p, prefix + url, selector);
      onStory = url.startsWith('worlds.html');
      assert.deepEqual(await p.evaluate(s => [!!document.querySelector(s), window.personaReads, window.writes], selector), [true, [KEY], []]);
    };
    const loadCamp = async (story, identity, options) => {
      await load(story, 'worlds.html#camp', camp, options);
      await campGeometry(p, w, h, identity);
      await geometry(p, w, h, lang, `${w}x${h}-${lang}-camp-${identity}`);
      camps++;
    };
    await loadCamp(readyStory, 'ready');
    assert.equal(await text(p, outfitBadge), zh ? '男 · 战士' : 'Male · Warrior');
    await snap('01-camp-ready');
    await click(p, 'camp-outfitter'); await waitPersona(p, 'male');
    await waitTravelerArt(p, outfits, ...expectedPair('male'));
    await snap('02-outfitter-male');
    await choose(p, 'female');
    await waitTravelerArt(p, outfits, ...expectedPair('female'));
    await snap('03-outfitter-female');
    await fromModal(p, 'traveler-review');
    assert.equal(await text(p, '[data-job-hp-warning]'), zh ? '换职后有 10 点当前生命超出上限，将不保留' :
      'Switching lowers max HP; 10 current HP above the new cap will not be kept');
    await waitTravelerArt(p, outfits, ...expectedPair('female'));
    await snap('04-outfitter-hp-confirm');
    await closeModal(p); await focusedControl(p, 'camp-outfitter');
    assert.deepEqual(await writes(p), preferenceWrites(1));
    for (const [story, identity, name, reason] of [
      [combatStory, 'away', '05-outfitter-away', zh ? /远征/ : /away/],
      [null, 'no-traveler', '06-outfitter-unregistered', zh ? /登记/ : /Register/],
      [openCommission, 'ready', '07-outfitter-commission', zh ? /未完委托/ : /open commission/],
      ['{unreadable', 'recovery', '08-outfitter-recovery', zh ? /恢复/ : /Recover/],
    ]) {
      await loadCamp(story, identity);
      await click(p, 'camp-outfitter'); await choose(p, 'female');
      await waitTravelerArt(p, outfits, ...expectedPair('female'));
      assert.ok(await has(p, `${modal} ${control('traveler-review')}:disabled`));
      assert.match(await text(p, '[data-job-reason]'), reason);
      assert.deepEqual(await writes(p), preferenceWrites(1));
      if (identity === 'no-traveler' || identity === 'recovery') {
        assert.equal(await text(p, outfitBadge), zh ? '女旅人' : 'Female Traveler');
        assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.traveler-outfit small')].map(el => el.textContent)),
          Array(2).fill(zh ? '试装' : 'Outfit preview'));
        assert.equal(await has(p, '[data-job-hp], [data-job-core-count], .traveler-vault-diff'), false);
      }
      await snap(name);
    }
    await loadCamp(carriedRoot, 'ready', { parts: pages });
    assert.ok(await has(p, '[data-testid="last-return"]'));
    await load(combatStory, 'worlds.html', fight);
    await settings(p, 'male'); await choose(p, 'female');
    await waitTravelerArt(p, hero, 'traveler-female-warrior');
    await snap('09-story-settings-persona');
    await closeModal(p); await focusedControl(p, 'settings');
    assert.deepEqual(await writes(p), preferenceWrites(1));
    await load(readyStory, 'custom.html#sandbox', sandbox);
    await press(p, '[data-mix-setting="enabled"]'); await press(p, '[data-mix-setting="includeLocal"]');
    await settings(p, 'male'); await choose(p, 'female');
    assert.ok(await has(p, '[data-mix-setting="enabled"][aria-pressed="true"]'));
    assert.ok(await has(p, '[data-mix-setting="includeLocal"][aria-pressed="false"]'));
    await snap('10-sandbox-settings-persona');
    await closeModal(p); await focusedControl(p, 'settings');
    assert.deepEqual(await writes(p), preferenceWrites(1));
  }
  assert.equal(camps, 36); assert.equal(captures, 60);
}

async function decouplingAndSync(a, b) {
  await viewport(a, 360, 640); await viewport(b, 360, 640);
  await install(a, carriedRoot);
  await checkpoint(a, carriedRoot, { parts: pages, persona: '"female"', customBytes: custom });
  // Avoid including Classic's approved one-time normalization in the witness.
  const archived = await raw(a, SAVE_KEY);
  const { state, history } = loadRun({ getItem: () => archived });
  let classic;
  assert.ok(saveRun({ setItem: (_, bytes) => { classic = bytes; } }, state, history));
  await setKey(a, SAVE_KEY, classic);
  await open(a, '/sgstory/worlds.html#camp', camp);
  await open(b, '/custom.html#sandbox', sandbox);
  for (const p of [a, b]) {
    await noWrites(p);
    assert.deepEqual(await p.evaluate(() => window.personaReads), [KEY]);
  }
  assert.equal(await raw(a, KEY), '"female"');
  const initial = await hashSlots(a), hp = await text(a, '.camp-balances');
  await click(a, 'camp-outfitter');
  await a.tap(`${modal} ${control('persona-female')}`); await waitPersona(a, 'female');
  await choose(a, 'female'); // This identical selection must not write again.
  await fromModal(a, 'traveler-review'); await closeModal(a); await focusedControl(a, 'camp-outfitter');
  assert.deepEqual(await writes(a), preferenceWrites(1)); await noWrites(b);
  assert.equal(await raw(a, KEY), 'female');
  assert.equal(await text(a, outfitBadge), 'Female · Warrior');
  assert.equal(await text(a, '.camp-balances'), hp);
  assert.deepEqual(await hashSlots(a), initial, 'Cancel keeps HP/deck, Story root/ledger and every other save byte-identical');

  await b.evaluate(() => {
    const seed = document.querySelector('#custom-seed');
    seed.value = 'persona draft 007';
    seed.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press(b, '[data-mix-setting="enabled"]');
  await press(b, '[data-mix-setting="rogue"]');
  await press(b, '[data-mix-setting="includeLocal"]');
  const draft = p => p.evaluate(() => [document.querySelector('#custom-seed').value,
    [...document.querySelectorAll('[data-mix-setting]')].map(el => [el.dataset.mixSetting, el.getAttribute('aria-pressed')]),
    document.querySelector('.portal-body').scrollTop]);
  await b.evaluate(() => { document.querySelector('.portal-body').scrollTop = 480; });
  const beforeDraft = await draft(b);
  assert.ok(beforeDraft[2] > 0);
  await settings(b, 'female'); await focus(b, control('persona-female'));
  await click(a, 'camp-outfitter'); await fromModal(a, 'traveler-review');
  await focus(a, control('traveler-confirm'));
  const pending = p => p.evaluate(() => [document.querySelector('.worlds-sheet[open]')?.dataset.sheet,
    document.activeElement.dataset.control, document.querySelector('.worlds-sheet .drawer-content').scrollTop,
    document.querySelector('[data-job-hp-warning]').textContent]);
  await a.evaluate(() => { document.querySelector('.worlds-sheet .drawer-content').scrollTop = 42; });
  const prior = await pending(a);
  assert.ok(prior[2] > 0, 'scroll preservation must exercise a scrolled confirmation');
  await choose(b, 'male'); await waitPersona(a, 'male');
  assert.deepEqual(await pending(a), prior);
  await waitTravelerArt(a, outfits, ...expectedPair('male'));
  await choose(a, 'female'); await waitPersona(b, 'female'); await focusedControl(b, 'persona-female');
  assert.deepEqual(await draft(b), beforeDraft);
  assert.deepEqual(await pending(a), prior);
  assert.deepEqual(await hashSlots(a), initial);

  // A stale queued event must not roll back the last stored value. Persisted
  // pageshow also reads without rerendering either the open sheet or the draft.
  await b.evaluate(key => dispatchEvent(new StorageEvent('storage', { key, newValue: 'male', storageArea: localStorage })), KEY);
  await waitPersona(b, 'female');
  await a.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  assert.deepEqual(await pending(a), prior);
  assert.deepEqual(await writes(a), preferenceWrites(2));
  assert.deepEqual(await writes(b), preferenceWrites(1));

  const actualPrevious = projectTravelerCarry(sealed.state, carriedRoot);
  await fromModal(a, 'traveler-confirm');
  await a.until(() => document.querySelector('.camp-outfitter-badge')?.textContent === 'Female · Rogue' && !document.querySelector('[data-save-pending]'));
  const applied = await saved(a);
  assert.deepEqual(applied, { ...swap(actualPrevious, 'rogue'), ledgerHead: applied.ledgerHead });
  const published = await hashSlots(a);
  assert.ok(Object.keys(published).some(key => key.includes('.carry8.')));
  assert.ok(Object.keys(published).some(key => key.includes('.page.')));
  for (const key of [CUSTOM_SAVE_KEY, SAVE_KEY, KILN_SAVE_KEY]) assert.equal(published[key], initial[key]);

  // A denied preference write changes only this page; another tab's storage
  // and the current Story root/pages/carry stay byte-identical.
  await resetMonitor(a); await resetMonitor(b);
  await b.evaluate(key => {
    const write = Storage.prototype.setItem;
    window.restoreWrites = () => { Storage.prototype.setItem = write; };
    Storage.prototype.setItem = function (id, value) {
      if (id !== key) return write.call(this, id, value);
      window.writes.push(['storage', 'setItem', id]);
      throw new DOMException('test quota', 'QuotaExceededError');
    };
  }, KEY);
  await choose(b, 'male');
  assert.equal(await text(b, '[data-persona-status]'), 'This page only');
  await choose(b, 'male');
  assert.equal(await raw(b, KEY), 'female');
  assert.equal(await text(a, outfitBadge), 'Female · Rogue');
  assert.deepEqual(await writes(b), preferenceWrites(1)); await noWrites(a);
  assert.deepEqual(await hashSlots(b), published);
  await b.evaluate(() => { window.restoreWrites(); dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
  await waitPersona(b, 'female');
  assert.equal(await has(b, '[data-persona-status]:not([hidden])'), false);
  assert.deepEqual(await draft(b), beforeDraft);
}

async function archives(a, archive) {
  const before = await hashSlots(a);
  const requests = [];
  archive.on('Network.requestWillBeSent', ({ request }) => requests.push(new URL(request.url).pathname));
  for (const mode of ['classic', 'kiln']) {
    await open(archive, `/sgstory/${mode}.html`, '[data-testid="hud"], .bands[data-phase]');
    await archive.settled();
    // Archive clients initialize their own save coordinator at boot.
    assert.ok(!(await writes(archive)).some(([, , key]) => key === KEY));
    assert.deepEqual(await archive.evaluate(() => window.personaReads), []);
    await resetMonitor(archive);
    await a.evaluate(key => localStorage.setItem(key, localStorage.getItem(key) === 'male' ? 'female' : 'male'), KEY);
    await archive.until(key => window.personaEvents.includes(key), KEY);
    assert.deepEqual(await archive.evaluate(() => window.personaReads), []);
    await noWrites(archive);
    assert.equal(await has(archive, appearance), false);
    assert.deepEqual(await hashSlots(a), before);
  }
  assert.ok(!requests.some(path => path.endsWith('/traveler-persona.js')));
}

async function aimAndHand(a, b) {
  const { scene: battle, combatItems } = combatStory.activeLeg;
  const foe = battle.combat.enemies[0].id;
  const strike = battle.combat.hand.find(c => {
    const test = inspectTowerPlay(battle, c.id, foe, combatItems);
    return test.reason === null && test.targetMode === 'single-enemy';
  });
  assert.ok(strike);
  await checkpoint(a, combatStory);
  await open(a, '/sgstory/worlds.html', fight);
  await open(b, '/custom.html#sandbox', sandbox);
  await settings(b, 'male');
  const isolated = await hashSlots(a);
  const point = async sel => {
    const [[x, y, w, h]] = await rects(a, sel); return { x: x + w / 2, y: y + h / 2 };
  };
  const touch = (type, ...touchPoints) => a.command('Input.dispatchTouchEvent', { type, touchPoints });
  await a.evaluate(() => document.fonts.ready.then(() => true));
  const hits = '.bands button, .battlefield, .hero .standee', chest = '.hero [data-stage-aim]';
  assert.deepEqual((await rects(a, '.battlefield'))[0].slice(2), [344, 222]);
  const before = await rects(a, hits), anchor = await rects(a, chest);
  const start = await point(card(strike.id)), end = await point(target(foe));
  await touch('touchStart', start);
  await touch('touchMove', { ...start, y: start.y - 35 });
  await touch('touchMove', end);
  const active = '.targeting-arrow[style*="visible"], .actor[data-drop-state="active"]';
  await a.until(s => document.querySelectorAll(s).length === 2, active);
  await choose(b, 'female');
  await a.until(key => window.personaEvents.includes(key), KEY);
  await waitTravelerArt(a, hero, 'traveler-male-warrior');
  assert.deepEqual(await rects(a, hits), before, '0.00px unrounded hit-rect shift');
  assert.deepEqual(await rects(a, chest), anchor, '0.00px unrounded chest-anchor shift');
  assert.equal(await a.evaluate(s => document.querySelectorAll(s).length, active), 2);
  await touch('touchCancel');
  await a.until(() => document.querySelector('.hero .standee').dataset.persona === 'female');
  assert.deepEqual(await rects(a, hits), before);
  await noWrites(a);
  assert.deepEqual(await hashSlots(a), isolated);

  // Also release a genuine drag on its legal target, with another persona
  // change in-flight. The saved journal must contain exactly the original play.
  await touch('touchStart', start);
  await touch('touchMove', { ...start, y: start.y - 35 }); await touch('touchMove', end);
  await a.until(s => document.querySelectorAll(s).length === 2, active);
  await choose(b, 'male');
  await a.until(() => window.personaEvents.length === 2);
  await waitTravelerArt(a, hero, 'traveler-female-warrior');
  await touch('touchEnd');
  await a.until(() => document.querySelector('.hero .standee')?.dataset.persona === 'male' && !document.querySelector('[data-save-pending]'));
  const played = await saved(a);
  assert.equal(played.revision, combatStory.revision + 1);
  assert.equal(played.ledgerHead.pendingEntries.at(-1).command.cardInstanceId, strike.id);

  // Get a real, replayable second hand page through ordinary draw effects.
  const rogue = createCustomRun({ seed: 10, runId: 'persona-hand', heroId: 'rogue', packIds: ['f21-3'] });
  const battleCustom = untilCustom(rogue, s => s.scene.combat?.hand.length > 5);
  await setKey(b, CUSTOM_SAVE_KEY, customCodec.encode(battleCustom));
  await open(b, '/custom.html', fight);
  await click(b, 'next');
  const hand = p => p.evaluate(() => [document.querySelector('.battle-actions .pager span').textContent,
    ...[...document.querySelectorAll('.hand [data-card-id]')].map(node => node.dataset.cardId)]);
  const pageTwo = await hand(b);
  assert.match(pageTwo[0], /^2\//);
  const beforeCustom = await hashSlots(b);
  await settings(a, 'male'); await choose(a, 'female');
  await b.until(() => document.querySelector('.hero .standee').dataset.artKey === 'traveler-female-rogue');
  assert.deepEqual(await hand(b), pageTwo);
  await noWrites(b);
  assert.deepEqual(await hashSlots(b), beforeCustom);
}

async function storySettingsAndChoices(p) {
  const journey = embark(start(3), { principal: 99 });
  const views = [
    [until(journey, s => scene(s) === 'reward'), '/worlds.html', '.bands[data-phase="reward"]'],
    [until(journey, s => scene(s) === 'shop'), '/worlds.html', '.bands[data-phase="node"]'],
    [until(journey, s => scene(s) === 'event'), '/worlds.html', '.bands[data-phase="node"]'],
    ['{unreadable', '/worlds.html#camp', '[data-portal-camp="recovery"]'],
    [null, '/worlds.html#portal/chronicle', '.portal-registration'],
  ];
  for (const [story, path, view] of views) {
    await checkpoint(p, story);
    await open(p, path, view);
    if (!story) {
      await p.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), registration);
      await waitTravelerArt(p, registration, ...expectedPair('male'));
      await p.evaluate(() => {
        const input = document.querySelector('#worlds-seed');
        input.value = 'registration draft'; input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    const bytes = await raw(p);
    await settings(p, 'male'); await choose(p, 'female');
    await closeModal(p); await focusedControl(p, 'settings');
    if (!story) {
      await waitTravelerArt(p, registration, ...expectedPair('female'));
      assert.equal(await p.evaluate(() => document.querySelector('#worlds-seed').value), 'registration draft');
    }
    if (typeof story === 'string') {
      await click(p, 'camp-recovery');
      await waitTravelerArt(p, `${modal} ${registration}`, ...expectedPair('female'));
    }
    assert.equal(await raw(p), bytes);
    assert.deepEqual(await writes(p), preferenceWrites(1));
  }
}

async function race(a, sandboxTab, rival) {
  // Start from a shared root, submit two real confirmed switches, then publish
  // a preference while both writers are waiting on the native IDB coordinator.
  await checkpoint(a, readyStory);
  await open(a, '/worlds.html#camp', camp);
  await open(rival, '/sgstory/worlds.html#camp', camp);
  await open(sandboxTab, '/custom.html#sandbox', sandbox);
  await settings(sandboxTab, 'male');
  for (const p of [a, rival]) {
    await click(p, 'camp-outfitter'); await fromModal(p, 'traveler-review');
    await noWrites(p);
  }
  await holdAdmission(a);
  await Promise.all([a, rival].map(p => observeTurns(p, false, WORLDS_SAVE_KEY)));
  try {
    for (const p of [a, rival]) {
      await fromModal(p, 'traveler-confirm');
      await p.until(s => document.querySelector(s) && window.race.queued === 1, staged);
    }
    await choose(sandboxTab, 'female');
    for (const p of [a, rival]) {
      await waitPersona(p, 'female');
      assert.equal(await has(p, conflict), false);
    }
  } finally { await a.evaluate(() => { window.releaseAdmission = true; }); }
  await Promise.all([a.settled(), rival.settled()]);
  const pubs = await Promise.all([a, rival].map(p => p.evaluate(() => window.race.writes.length)));
  assert.deepEqual(pubs.toSorted(), [0, 1]);
  const loser = pubs[0] ? rival : a;
  await loser.until(s => document.querySelector(s), conflict);
  await choose(sandboxTab, 'male');
  await loser.until(key => window.personaEvents.filter(k => k === key).length === 2, KEY);
  assert.ok(await has(loser, conflict), 'a persona update must not close a real conflict');
  assert.equal((await saved(a)).equippedJobId, 'rogue');

  await open(rival, '/sgstory/worlds.html#camp', camp);
  await choose(sandboxTab, 'female');
  await rival.until(() => document.querySelector('.camp-outfitter-badge').textContent === 'Female · Rogue');
  await sandboxTab.evaluate(() => localStorage.removeItem('sgstory.traveler.persona.v1'));
  await rival.until(() => document.querySelector('.camp-outfitter-badge').textContent === 'Male · Rogue');
  await choose(sandboxTab, 'male'); await choose(sandboxTab, 'female');
  await rival.until(() => document.querySelector('.camp-outfitter-badge').textContent === 'Female · Rogue');
  await sandboxTab.evaluate(() => localStorage.clear());
  await rival.until(() => document.querySelector('[data-portal-camp]')?.dataset.portalCamp === 'no-traveler');
  assert.equal(await text(rival, outfitBadge), 'Male Traveler');
  await noWrites(rival);
}

async function checkColdArt(p, requests, prefix, persona, outcome, options = {}) {
  const key = `traveler-${persona}-warrior`, path = artPath(prefix, key);
  const start = requests.length, errorsAt = p.errors.length;
  const gate = await pauseTravelerArt(p);
  await checkpoint(p, combatStory, { ...options, persona });
  await open(p, prefix + 'worlds.html', fight);
  const request = await gate.take();
  assert.equal(request.path, path);
  const hits = '.actor, .actor-footplate, .actor-face, .hero .standee, .battle-bar, .hand .card, .battle-actions button, [data-stage-aim]';
  const before = await rects(p, hits);
  assert.ok(await p.evaluate(s => {
    const node = document.querySelector(s);
    return node.querySelector('.standee-overlay').hidden && getComputedStyle(node.querySelector('svg')).visibility === 'visible';
  }, hero));

  if (outcome === 'ok') {
    await request.resume();
    await waitTravelerArt(p, hero, key);
  } else {
    if (outcome === 'offline') await request.fail();
    else await request.respond(outcome === '404' ? 404 : 200, 'Invalid WebP bytes');
    await waitFallback(p, key);
    // Repeated same-persona sync must leave the failed mount alone.
    for (let count = 0; count < 3; count++) {
      await p.evaluate(async () => {
        const { syncTravelerStandees } = await import('./src/ui/battle-standees.js');
        syncTravelerStandees(document.querySelector('.battle-stage'), document.querySelector('.hero .standee').dataset.persona);
      });
    }
    if (outcome !== 'decode') {
      const expected = p.errors.splice(errorsAt);
      assert.ok(expected.length > 0, outcome);
      for (const event of expected) {
        const url = event.response?.url ?? event.entry?.url ?? event.url;
        assert.equal(new URL(url).pathname, path);
        assert.ok(event.response?.status === 404 || event.loadingFailed || event.entry?.source === 'network');
      }
    }
  }
  assert.deepEqual(await rects(p, hits), before, `0.00px unrounded geometry delta on ${outcome}`);
  assert.deepEqual(standeeRequests(requests.slice(start)), [path]);
  await gate.stop();
}

async function rapidOutfitter(p, requests, prefix) {
  const start = requests.length, gate = await pauseTravelerArt(p);
  await checkpoint(p, readyStory);
  await open(p, prefix + 'worlds.html#camp', camp);
  assert.deepEqual(standeeRequests(requests.slice(start)), [], 'Camp badge requests zero standee images');
  await click(p, 'camp-outfitter');
  const male = [await gate.take(), await gate.take()];
  await p.evaluate(s => { window.oldOutfits = [...document.querySelectorAll(s)]; }, outfits);
  await choose(p, 'female');
  const female = [await gate.take(), await gate.take()];
  assert.deepEqual(male.map(r => r.path).sort(), expectedPair('male').map(key => artPath(prefix, key)).sort());
  assert.deepEqual(female.map(r => r.path).sort(), expectedPair('female').map(key => artPath(prefix, key)).sort());
  for (const request of female.toReversed()) await request.resume();
  await waitTravelerArt(p, outfits, ...expectedPair('female'));
  for (const request of male.toReversed()) await request.resume();
  await p.until(() => window.oldOutfits.every(node => !node.isConnected && !node.querySelector('.standee-overlay')));
  await waitTravelerArt(p, outfits, ...expectedPair('female'));
  assert.deepEqual(standeeRequests(requests.slice(start)).sort(),
    [...expectedPair('male'), ...expectedPair('female')].map(key => artPath(prefix, key)).sort());
  await gate.stop();
  await choose(p, 'male'); await choose(p, 'female');
  await waitTravelerArt(p, outfits, ...expectedPair('female'));
  await closeModal(p);
}

function doomFight(job) {
  const preset = sandboxPoolFromPreset('f22-3');
  const pool = { normal: preset.normal, elite: [], event: [], boss: ['era/f22-3/boss/sovereign-of-shards-fight'] };
  const run = createSandboxRun({ seed: 10, heroId: job, runId: `standee-doom-${job}`, pool, lab: verdict });
  // At the boss, guard until two reflections have spawned and Sign the Writ is
  // in hand. Every snapshot is replayable through the normal Sandbox codec.
  let state = untilSandbox(run, s => s.scene.combat?.enemies[0].definition.id === 'sovereign-of-shards', {},
    s => s.scene.kind === 'endpoint' ? sandboxPolicy(s, { deliver: false }) : null);
  for (let i = 0; i < 32 && state.scene.kind === 'fight'; i++) {
    const { enemies, hand } = state.scene.combat;
    const writ = hand.find(c => c.cardId === 'lv-writ');
    if (enemies.filter(e => e.hp > 0).length === 3 && writ) {
      const doomed = dispatchCustom(state, ['play', writ.id, enemies[0].id]);
      assert.equal(doomed.scene.combat.enemies[0].statuses.doom, 8);
      const strike = doomed.scene.combat.hand.find(c => c.cardId === 'strike');
      assert.ok(strike && resolveCustomOp(doomed, ['play', strike.id, enemies[0].id]).allowed);
      return { bytes: customCodec.encode(doomed), strike: strike.id, foe: enemies[0].id };
    }
    const guard = hand.find(c => ['defend', 'lv-stay'].includes(c.cardId) && resolveCustomOp(state, ['play', c.id, null]).allowed);
    state = dispatchCustom(state, guard ? ['play', guard.id, null] : ['end']);
  }
  assert.fail(`No three-foe Doom checkpoint for ${job}`);
}

async function standeeMatrix(p, requests) {
  const battles = { warrior: doomFight('warrior'), rogue: doomFight('rogue') };
  const sandboxRun = createSandboxRun({ seed: 124, heroId: 'rogue', runId: 'standee-audit' });
  const { r, col } = customReachable(sandboxRun).find(node => node.type === 'normal');
  const sandboxFight = customCodec.encode(dispatchCustom(sandboxRun, ['node', r, col]));
  for (const [w, h] of sizes) for (const lang of locales) {
    const prefix = w === 350 ? '/' : '/sgstory/';
    await viewport(p, w, h);
    const snap = async name => {
      const label = `${w}x${h}-${lang}-${name}`;
      await geometry(p, w, h, lang, label);
      const path = await artifact(`${label}.png`);
      await p.shot(path); pngs.push(path);
    };

    await checkpoint(p, readyStory, { lang });
    await open(p, prefix + 'worlds.html#camp', camp);
    await click(p, 'camp-outfitter');
    for (const [name, persona] of [['01-outfitter-male-dual', 'male'], ['02-outfitter-female-dual', 'female']]) {
      await choose(p, persona);
      await waitTravelerArt(p, outfits, ...expectedPair(persona));
      await snap(name);
    }

    const loadDoom = async (persona, job) => {
      await checkpoint(p, null, { lang, persona, customBytes: battles[job].bytes });
      await open(p, prefix + 'custom.html', fight);
      await waitTravelerArt(p, hero, `traveler-${persona}-${job}`);
      assert.equal(await p.evaluate(() => document.querySelectorAll('.enemy').length), 3);
      assert.match(await text(p, '.lab-doom-strip:not([hidden])'), /8/);
    };
    for (const [number, persona, job] of [['03', 'male', 'warrior'], ['04', 'male', 'rogue'],
      ['05', 'female', 'warrior'], ['06', 'female', 'rogue']]) {
      await loadDoom(persona, job);
      await snap(`${number}-battle-${persona}-${job}-3foe`);
    }
    for (const [name, persona] of [['07-aim-male', 'male'], ['08-aim-female', 'female']]) {
      await loadDoom(persona, 'warrior');
      const buttons = '.bands button', before = await rects(p, buttons);
      const point = async sel => {
        const [[x, y, w, h]] = await rects(p, sel);
        return { x: x + w / 2, y: y + h / 2 };
      };
      const touch = (type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
      const from = await point(card(battles.warrior.strike));
      await touch('touchStart', from);
      await touch('touchMove', { ...from, y: from.y - 35 });
      await touch('touchMove', await point(target(battles.warrior.foe)));
      await p.until(() => document.querySelector('.targeting-arrow').style.visibility === 'visible' &&
        document.querySelector('.enemy').dataset.dropState === 'active');
      assert.deepEqual(await rects(p, buttons), before, '0.00px unrounded pre-release shift');
      assert.ok(await p.evaluate(() => {
        const { x, y } = document.querySelector('#game').getBoundingClientRect();
        const chest = document.querySelector('.enemy [data-stage-aim]').getBoundingClientRect();
        const [endX, endY] = document.querySelector('.arrow-curve').getAttribute('d').split(' ').slice(-2).map(Number);
        return endX === chest.x - x && endY === chest.y - y;
      }));
      await snap(name);
      await touch('touchCancel');
    }

    for (const [name, persona] of [['09-fallback-male-svg', 'male'], ['10-fallback-female-svg', 'female']]) {
      await checkColdArt(p, requests, prefix, persona, '404', { lang });
      await snap(name);
    }
    await checkpoint(p, null, { lang, persona: 'female' });
    await open(p, prefix + 'worlds.html#portal/chronicle', '.portal-registration');
    await p.evaluate(s => document.querySelector(s).scrollIntoView({ block: 'center' }), registration);
    await waitTravelerArt(p, registration, ...expectedPair('female'));
    await snap('11-registration-preview');

    await checkpoint(p, readyStory, { lang, persona: 'male', customBytes: sandboxFight });
    await open(p, prefix + 'custom.html', fight);
    await waitTravelerArt(p, hero, 'traveler-male-rogue');
    await snap('12-sandbox-live-combat');
  }
}

const server = await portalOrigin();
const a = await openChromium(binary, { url: server.url });
const audit = [];
try {
  watch(a, { audit }); await instrument(a);
  await open(a, '/worlds.html#camp', camp);
  if (standeesAudit) {
    await standeeMatrix(a, audit);
  } else if (!auditOnly) {
    const b = await a.newPage(); watch(b, { audit }); await instrument(b);
    const third = await a.newPage(); await instrument(third);
    for (const prefix of ['/', '/sgstory/']) {
      await viewport(a, 360, 640);
      await rapidOutfitter(a, audit, prefix);
      await checkColdArt(a, audit, prefix, 'male', 'ok');
      await checkColdArt(a, audit, prefix, 'female', prefix === '/' ? 'offline' : 'decode');
    }
    await checkColdArt(a, audit, '/', 'male', '404');
    console.log('Traveler art: visible-only requests, out-of-order outfits, decode, offline and 404 verified.');
    await decouplingAndSync(a, b);
    await archives(a, third);
    await aimAndHand(a, b);
    await storySettingsAndChoices(a);
    watch(third, { audit });
    await race(a, b, third);
    for (const page of [b, third]) { assert.deepEqual(page.errors, []); await page.closePage(); }
    console.log('Traveler Persona: decoupled changes, cross-tab live aim, settings, exact save isolation and real Story CAS verified.');
  }
  if (!standeesAudit) await matrix(a);
  for (const prefix of ['/', '/sgstory']) for (const doc of ['worlds.html', 'custom.html']) {
    const root = prefix === '/' ? '/' : '/sgstory/';
    assert.ok(audit.some(req => req.from === root + doc && req.path === `${root}src/ui/traveler-persona.js`));
  }
  assert.deepEqual(a.errors, []);
  assert.ok(server.requests.every(req => req.method === 'GET'));
  if (dir) {
    assert.equal(pngs.length, standeesAudit ? 72 : 60);
    await writeFile(await artifact('paths.txt'), `HEAD ${git('rev-parse', 'HEAD')}\nTree ${git('rev-parse', 'HEAD^{tree}')}\n` +
      `Browser: ${execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim()}\n` +
      `FONTCONFIG_FILE: ${process.env.FONTCONFIG_FILE ?? '(default)'}\n${pngs.join('\n')}\n`);
  }
  console.log(`Traveler Persona: ${standeesAudit ? '72 standee PNGs' : `60 visual states, 36 Camp geometry checks${dir ? ' and 60 PNGs' : ''}`}; ${audit.length} allowlisted requests (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} finally { await a.close(); await server.close(); }