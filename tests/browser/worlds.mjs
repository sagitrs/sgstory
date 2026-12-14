// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/worlds.mjs [/external/screenshots]
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { watch } from '../fixtures/portal-origin.mjs';
import { openChromium } from './chromium.mjs';
import { historicalCombat } from '../fixtures/compat.js';
import { legacyKilnExchange } from '../fixtures/kiln.js';
import { fightAction } from '../fixtures/world-climb-policy.js';
import { dispatchWorldsV5, resolveEraVerb } from '../../src/engine/world-era.js';
import { resolveWorldVerb } from '../../src/engine/world-v3.js';
import { getCardDefinition } from '../../src/engine/effects.js';
import { CAMP_HREF, PORTAL_HREFS, SANDBOX_HREF } from '../../src/ui/portal-routes.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { CUSTOM_SAVE_KEY } from '../../src/ui/custom-storage.js';
import { KILN_SAVE_KEY } from '../../src/ui/kiln-storage.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { WORLDS_SAVE_KEY as KEY, travelerCarryKey, worldsTravelerCodec } from '../../src/ui/traveler-storage.js';
import * as arcApi from '../../src/engine/arc-run.js';
import { WORLDS_SAVE_KEY_V2 as KEY2 } from '../../src/ui/story-envelope.js';
import { project, readStory } from '../fixtures/arc-journeys.mjs';
import { createTraveler } from '../../src/engine/traveler-run.js';
import { towerEnvelopeFor, towerPageKey, worldsTowerCodec } from '../../src/ui/tower-storage.js';
import { carryTower } from '../../src/engine/tower-serialize.js';
import { projectTravelerCarry, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { projectSafeBridge5 } from '../../src/engine/hamlet-serialize.js';

export const control = id => `[data-control="${id}"]`;
export const target = id => `[data-target-id="${id}"]`;
export const card = id => `[data-card-id="${id}"]`;
export const modal = '.worlds-sheet[open]';
export const live = '[data-testid="story-live"]';
export const text = (p, selector) => p.evaluate(s => document.querySelector(s)?.textContent.trim(), selector);
export const raw = (p, key) => key === undefined
  ? p.evaluate((one, two) => localStorage.getItem(two) ?? localStorage.getItem(one), KEY, KEY2)
  : p.evaluate(k => localStorage.getItem(k), key);

export async function campStartKey(p, state, prior = null) {
  const modern = state.schema === 'worlds/10';
  assert.equal(state.schema, modern ? 'worlds/10' : 'worlds/9');
  assert.equal(state.rules, modern ? 'arc/2' : 'arc/1');
  if (modern) {
    assert.equal(await raw(p, KEY), prior);
    assert.equal(state.meta.cupGameId, null);
    assert.equal(state.meta.toleranceXP, 0);
  }
  return modern ? KEY2 : KEY;
}
export const waitTravelerArt = (p, selector, ...keys) => p.until((selector, keys) => {
  const stands = [...document.querySelectorAll(selector)];
  return stands.length === keys.length && stands.every((node, index) => {
    const key = keys[index];
    const image = node.querySelector(':scope > .standee-overlay');
    const svg = node.querySelector(':scope > svg');
    return node.dataset.artKey === key && image?.getAttribute('src') === `./assets/art/standees/${key}.webp` &&
      !image.hidden && image.complete && image.naturalWidth === 512 && image.naturalHeight === 640 &&
      image.checkVisibility({ visibilityProperty: true }) && getComputedStyle(svg).visibility === 'hidden';
  });
}, selector, keys);

export async function pauseTravelerArt(p) {
  const paused = [];
  const off = p.on('Fetch.requestPaused', event => paused.push(event));
  await p.command('Fetch.enable', { patterns: [{ urlPattern: '*/assets/art/standees/traveler-*.webp', resourceType: 'Image' }] });
  return {
    async take() {
      const deadline = performance.now() + 3000;
      while (!paused.length && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
      assert.ok(paused.length, 'Traveler WebP request was never intercepted');
      const { requestId, request } = paused.shift();
      return {
        path: new URL(request.url).pathname,
        resume: () => p.command('Fetch.continueRequest', { requestId }),
        respond: (responseCode, body = '') => p.command('Fetch.fulfillRequest', { requestId, responseCode,
          responseHeaders: [{ name: 'Content-Type', value: 'image/webp' }], body: Buffer.from(body).toString('base64') }),
        fail: () => p.command('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }),
      };
    },
    async stop() {
      assert.equal(paused.length, 0, 'Unexpected pending Traveler WebP request');
      await p.command('Fetch.disable');
      off();
    },
  };
}

const unwrap = state => state?.mode === 'bridge6' ? unwrap(state.v6) : state?.mode === 'bridge5' ? state.v5 : state;
export const saved = async p => {
  const bytes = await raw(p);
  let head, campaignId, origin, schema;
  try { ({ ledgerHead: head, campaignId, origin, schema } = JSON.parse(JSON.parse(bytes).snapshot)); } catch { /* Let the codec handle recovery. */ }
  if (schema === 'worlds/9' || schema === 'worlds/10') {
    const disk = await readStory(p);
    assert.equal(disk.root, bytes);
    return project(arcApi, disk).state;
  }
  const keys = Array.from({ length: head?.pageCount ?? 0 }, (_, i) => towerPageKey(campaignId, i));
  if (origin?.kind === 'carry') {
    for (let i = 0; i < origin.chunkCount; i++) keys.push(travelerCarryKey(origin.rootDigest, i));
  }
  const parts = keys.length ? await p.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), keys) : {};
  return unwrap(worldsTravelerCodec({ getItem: key => parts[key] ?? null }).decode(bytes).run.state);
};
export function carried(state) {
  const camp = state.mode === 'hamlet' ? state : projectSafeBridge5({ schema: state.schema, mode: 'bridge5', v5: state });
  return camp.mode === 'hamlet' && !camp.activeLeg && !camp.openCommission ? carryTower(camp) : camp;
}
export async function embarkUI(p, destination = 'tower:21', principal = 0) {
  await openPortal(p, /^(tower:|side:|kiln:)/.test(destination) ? 'chronicle' : 'echo');
  await press(p, control(`hamlet-destination-${destination}`));
  if (principal) await p.evaluate(n => { document.querySelector('#hamlet-principal').value = n; }, principal);
  await press(p, control('hamlet-review'));
  await press(p, control('hamlet-depart'));
  await p.settled();
}
export async function openPortal(p, section = 'chronicle') {
  assert.ok(Object.hasOwn(PORTAL_HREFS, section), `Not a Story Portal section: ${section}`);
  let current = await p.evaluate(() => document.querySelector('[data-portal-section]')?.dataset.portalSection);
  const waitSection = id => p.until(id => document.querySelector('[data-portal-section]')?.dataset.portalSection === id, id);
  if (!current) {
    if (await p.evaluate(() => !!document.querySelector('[data-portal-camp="no-traveler"]'))) {
      const buildings = '[data-camp-disclosure="buildings"]';
      if (await p.evaluate(s => !document.querySelector(s).open, buildings)) await press(p, buildings + ' summary');
      await press(p, control('hamlet-building-hearth-infirmary'));
      await press(p, control('camp-register'));
    } else await press(p, control('camp-portal'));
    await waitSection('chronicle');
    current = 'chronicle';
  }
  if (current !== section) {
    await press(p, `.portal-nav [href="${PORTAL_HREFS[section]}"]`);
    await waitSection(section);
  }
}
export async function openSandbox(p) {
  const href = await p.evaluate(href => new URL(href, location.href).href, SANDBOX_HREF);
  await p.tap(control('camp-sandbox'));
  await p.until(href => location.href === href && !!document.querySelector('[data-portal-section="custom"]'), href);
}
export async function assertSandbox(p, locale) {
  const zh = locale === 'zh-CN';
  assert.equal(await text(p, '.portal-identity > strong'), zh ? 'F20 · 远征沙盘' : 'F20 · Sandbox');
  assert.equal(await text(p, '.portal-back'), zh ? '返回 F20' : 'Return to F20');
  assert.deepEqual(await p.evaluate(() => [
    document.querySelector('.portal-back').getAttribute('href'),
    document.querySelector('.portal-header [data-control="settings"]').getAttribute('aria-label'),
    document.querySelectorAll('.portal-nav').length,
  ]), [CAMP_HREF, zh ? '设置' : 'Settings', 0]);
}
export async function closePortal(p) {
  await press(p, '.portal-back');
  await p.until(() => !!document.querySelector('[data-portal-camp]'));
}
export const press = (p, selector) => p.evaluate(s => {
  const button = document.querySelector(s);
  if (!button || button.disabled) throw new Error(`Cannot activate ${s}`);
  button.click();
}, selector);
export async function ready(p, kind) {
  // The unchanged cross-mode suite navigates to a pinned worlds/5 junction.
  // Only that exact class of safe save now presents camp instead of junction.
  const isReady = (phase, carry = false) => !window.reloading && !document.querySelector('#game[data-save-pending]') &&
    !!document.querySelector(carry ? '#game[data-hamlet] .bands[data-band="hamlet-base"]' :
      `.bands[data-phase${phase ? `="${phase}"` : ''}]`);
  if (kind === 'junction') {
    await p.until(() => !window.reloading && !!document.querySelector('.bands[data-phase]'));
    if (await p.evaluate(isReady, 'base', true)) {
      const state = await saved(p);
      if (state?.scene?.kind === 'junction' && carried(state).mode === 'tower') return;
    }
  }
  return p.until(isReady, kind);
}
export const reload = async (p, kind, conflict = false) => {
  await p.evaluate(() => { window.reloading = true; });
  if (conflict) await press(p, '[data-reload-save]');
  else await p.command('Page.reload');
  await ready(p, kind);
};
export const writes = p => p.evaluate(() => window.writes);
export const assertOtherSlots = async p => {
  assert.equal(await raw(p, SAVE_KEY), historicalCombat.raw);
  assert.equal(await raw(p, KILN_SAVE_KEY), legacyKilnExchange);
};
const inject = (p, fn, ...args) => p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${fn})(...${JSON.stringify(args)})` });
export async function monitor(p) {
  await inject(p, () => {
    window.writes = [];
    window.announcements = [];
    new MutationObserver(records => {
      for (const { target, addedNodes } of records) if (target.dataset?.testid === 'story-live') {
        for (const node of addedNodes) if (node.textContent) window.announcements.push(node.textContent);
      }
    }).observe(document, { childList: true, subtree: true });
    for (const [prototype, methods, type] of [[Storage.prototype, ['setItem', 'removeItem', 'clear'], 'storage'],
      [IDBObjectStore.prototype, ['add', 'put', 'delete', 'clear'], 'idb'], [IDBFactory.prototype, ['open'], 'idb']]) {
      for (const method of methods) {
        const native = prototype[method];
        prototype[method] = function (...args) {
          window.writes.push([type, method, args[type === 'idb' && ['add', 'put'].includes(method) ? 1 : 0]]);
          return native.apply(this, args);
        };
      }
    }
  });
}
export const viewport = (p, width, height) => p.command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
export async function install(p, bytes, locale = 'en') {
  let modern = false;
  try { modern = JSON.parse(JSON.parse(bytes).snapshot).schema === 'worlds/10'; } catch { /* legacy recovery */ }
  await p.evaluate((key, inactive, value, langKey, lang, other) => {
    if (localStorage.getItem(inactive) !== null) localStorage.removeItem(inactive);
    for (const [id, raw] of Object.entries(other)) localStorage.setItem(id, raw);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    localStorage.setItem(langKey, lang);
    if (location.pathname.endsWith('/worlds.html')) history.replaceState(null, '', './worlds.html');
  }, modern ? KEY2 : KEY, modern ? KEY : KEY2, bytes, LOCALE_KEY, locale, { [KILN_SAVE_KEY]: legacyKilnExchange, [SAVE_KEY]: historicalCombat.raw });
}

export { watch };
// Legacy suites without an explicit URL start at camp when unregistered.
// Leave existing saves on the bare route so a subsequent reload can resume.
export async function navigate(p, pathname) {
  await p.command('Page.navigate', { url: new URL(pathname ?? '/worlds.html', p.url).href });
  if (pathname !== undefined) return;
  await p.until(() => location.pathname === '/worlds.html' && !!document.querySelector('.bands[data-phase]'));
  if (await raw(p) === null && await p.evaluate(() => !!document.querySelector('[data-arc="start"]'))) {
    await press(p, '[data-arc-action="nav-camp"]');
    await ready(p, 'base');
  }
}
export const encode = (snapshot, revision = '1-2-3-4') => JSON.stringify({ revision, snapshot: typeof snapshot === 'string' ? snapshot : JSON.stringify(snapshot) });
export const waitModal = p => p.until(() => !!document.querySelector('.worlds-sheet[open]'));
export const closeModal = async p => { await press(p, `${modal} ${control('close-sheet')}`); await p.until(() => !document.querySelector('.worlds-sheet[open]')); };
export async function playFightAction(p, state, action) {
  if (action.type === 'END_TURN') await press(p, control('end-turn'));
  else {
    const { combat } = state.scene;
    const instance = combat.hand.find(c => c.id === action.cardInstanceId);
    const def = getCardDefinition(combat, instance);
    const hit = action.targetId ?? (def.targetMode === 'all-enemies' ? combat.enemies.find(enemy => enemy.hp > 0).id : 'player');
    await p.evaluate((tile, dest) => {
      document.querySelector(tile).click();
      document.querySelector(dest).click();
    }, card(instance.id), target(hit));
  }
  await p.settled();
}
export async function shots(prefix) {
  const dir = process.argv[2] && resolve(process.argv[2]);
  const paths = [];
  if (dir) {
    const check = path => {
      const rel = relative(fileURLToPath(new URL('../../', import.meta.url)), path);
      assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), 'Screenshots must be outside the checkout');
    };
    check(dir);
    await mkdir(dir, { recursive: true });
    check(await realpath(dir));
  }
  return { capture: async (p, label) => {
    if (!dir) return;
    const path = join(dir, `${prefix}-${label}.png`);
    await p.shot(path);
    paths.push(path);
  }, finish: async () => { if (dir) await writeFile(join(dir, 'paths.txt'), `${paths.join('\n')}\n`); } };
}
export async function assetCount() {
  const art = new URL('../../assets/art/', import.meta.url);
  const [assets, legacy, standees] = await Promise.all([
    readdir(art, { recursive: true, withFileTypes: true }),
    readFile(new URL('ledger.json', art), 'utf8').then(JSON.parse),
    readFile(new URL('standees/ledger.json', art), 'utf8').then(JSON.parse),
  ]);
  const accepted = legacy.entries.filter(entry => entry.status === 'accepted');
  assert.equal(accepted.length, 107);
  assert.equal(standees.entries.length, 4);
  const listed = [...accepted, ...standees.entries].map(entry => entry.path).sort();
  assert.equal(new Set(listed).size, 111);
  const root = fileURLToPath(art);
  const onDisk = assets.filter(entry => entry.name.endsWith('.webp'))
    .map(entry => `assets/art/${relative(root, join(entry.parentPath, entry.name)).split(sep).join('/')}`).sort();
  assert.deepEqual(onDisk, listed);
}

async function main() {
  const start = performance.now();
  const shot = await shots('worlds');
  const p = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium');
  const count = watch(p);
  try {
    await monitor(p);
    await navigate(p, '/worlds.html'); await p.until(() => !!document.querySelector('[data-arc="start"]'));
    assert.equal(await raw(p), null);
    assert.deepEqual(await writes(p), []);
    let checkpoints = 0;
    for (const [i, [version, file]] of [[1, 'base'], [1, 'exchange-strip'], [1, 'kiln-senate-seat'], [1, 'marsh-contested'], [1, 'mid-duel'],
      [2, 'base'], [2, 'pool-room'], [2, 'marsh-pool'], [2, 'mid-duel-relic-specialty'], [3, 'base'], [3, 'scene-assist'],
      [3, 'scene-pair'], [3, 'duel'], [3, 'settled'], [3, 'preview']].entries()) {
      const bytes = encode((await readFile(new URL(`../fixtures/worlds-v${version}/${file}.json`, import.meta.url), 'utf8')).trim(), `8-2-3-${i}`);
      const original = unwrap(worldsTowerCodec().decode(bytes).run.state);
      const state = original.v3 ?? original;
      const locale = i % 2 ? 'zh' : 'en';
      const combat = state.scene.combat;
      await install(p, bytes, locale);
      const projected = carried(original);
      await reload(p, projected.mode === 'tower' ? 'base' : combat ? 'combat' : state.scene.kind);
      assert.deepEqual(await writes(p), [], `${version}/${file}: no metadata or storage writes on read`);
      assert.equal(await raw(p), bytes);
      if (combat) {
        assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.hand [data-card-id]')].map(e => e.dataset.cardId)), combat.hand.map(c => c.id));
        const action = fightAction(state);
        await playFightAction(p, state, action);
        assert.deepEqual(await saved(p), dispatchWorldsV5(original, { ...action, campaignId: state.campaignId, revision: state.revision }));
        assert.equal((await writes(p)).filter(([kind, method]) => kind === 'storage' && method === 'setItem').length, 1);
        if (version === 3 && file.startsWith('scene-')) {
          let active = await saved(p);
          for (let n = 0; active.v3?.scene.kind === 'sceneCombat' && n < 60; n++) {
            const before = active.v3;
            const action = fightAction(before);
            await playFightAction(p, before, action);
            active = await saved(p);
          }
          assert.notEqual(active.v3?.scene.kind, 'sceneCombat');
          assert.notEqual(active.scene?.kind, 'reward');
        }
      } else if (projected.mode !== 'tower' && state.scene.kind === 'district') {
        assert.equal(await p.evaluate(() => !!document.querySelector('[data-card-id="attack"]')), false);
        assert.match(await text(p, '.era-seat'), /Permanent|永久席位/);
        assert.equal(await p.evaluate(() => document.querySelectorAll('.era-addresses button').length), 4);
        await press(p, control('items'));
        assert.ok(await text(p, '.inspector[open] [data-card-category="cargo"]'));
        await p.key('Escape');
        assert.deepEqual(await writes(p), []);
      } else if (state.scene.kind === 'room') {
        assert.equal(await p.evaluate(() => document.querySelectorAll('[data-target-id]').length > 0), true);
        assert.ok(await text(p, 'h1'));
      }
      const latest = await saved(p), camp = carried(latest);
      const boundary = await raw(p);
      const present = latest.v3 ?? latest;
      if (camp.mode === 'tower') {
        assert.strictEqual(camp.base.treasury, present.gold);
        if (present.scene.kind === 'district') {
          await embarkUI(p, camp.epilogueRouteId);
          assert.equal(await p.evaluate(() => !!document.querySelector('[data-card-id="attack"]')), false);
          assert.match(await text(p, '.era-seat'), /Permanent|永久席位/);
          assert.equal(await p.evaluate(() => document.querySelectorAll('.era-addresses button').length), 4);
          await press(p, control('items'));
          assert.ok(await text(p, '.inspector[open] [data-card-category="cargo"]'));
          await p.key('Escape');
        } else {
          if (present.scene.kind === 'previewBoundary') {
            await openPortal(p);
            assert.equal(await p.evaluate(() => !!document.querySelector('[data-destination="preview"], [data-destination="tower:27"]')), false);
            assert.match(await text(p, '[data-tower-act2] [data-destination="tower:24"]:enabled'), /F24.*(?:Tide-Root Crossing|潮根渡)/);
            await closePortal(p);
          }
          await embarkUI(p, camp.epilogueRouteId ?? 'tower:21');
        }
        const established = await saved(p);
        assert.equal(established.mode, 'traveler');
        assert.deepEqual(established.origin, projectTravelerCarry(camp, boundary).origin);
        assert.equal(established.base.treasury, present.gold);
      } else {
        const verb = present.scene.kind === 'base' ? 'enter' : 'extract';
        const action = (latest.v3 ? resolveWorldVerb : resolveEraVerb)(present, verb, latest.v3 || verb !== 'enter' ? null : 'kiln');
        if (present.scene.combat) await press(p, control('settings'));
        await press(p, control(present.scene.combat ? 'extract-combat' : verb));
        await p.settled();
        assert.deepEqual(await saved(p), dispatchWorldsV5(latest, action.command));
        assert.equal((await saved(p)).mode, 'eras');
      }
      await assertOtherSlots(p);
      checkpoints++;
    }
    const unknown = '{ not a worlds save';
    await install(p, unknown);
    await reload(p, 'base');
    assert.equal(await raw(p), unknown);
    assert.deepEqual(await writes(p), []);
    // Unknown generations are protected. Use an identifiable damaged
    // arc/1 for the confirmed replacement path.
    const corrupt = towerEnvelopeFor(JSON.stringify({ schema: 'worlds/9', rules: 'arc/1' }));
    await install(p, corrupt);
    await reload(p, 'base');
    assert.equal(await raw(p), corrupt);
    assert.deepEqual(await writes(p), []);
    await p.tap(control('camp-recovery'));
    await p.tap(`${modal} ${control('close-sheet')}`);
    assert.equal(await raw(p), corrupt);
    assert.deepEqual(await writes(p), []);
    await p.tap(control('camp-recovery')); await p.tap(control('replace-rogue')); await ready(p, 'base');
    assert.match(JSON.parse(await raw(p)).revision, /^\d+(?:-\d+){3}$/);
    const replacement = await saved(p);
    await campStartKey(p, replacement, corrupt);
    assert.equal(replacement.actor.equippedJobId, 'rogue');
    assert.equal(replacement.actor.base.treasury, 99);
    assert.equal(replacement.revision, 0);
    await shot.capture(p, 'replaced-base');
    const legacy = createTraveler({ initialJobId: 'rogue', seed: 0 });
    await install(p, towerEnvelopeFor(serializeTraveler(legacy)));
    await reload(p, 'base');
    assert.deepEqual(await saved(p), legacy);
    assert.equal((await saved(p)).equippedJobId, 'rogue');
    assert.equal((await saved(p)).base.treasury, 99);
    await embarkUI(p); await ready(p, 'junction');
    assert.match(await text(p, '.worlds-rating'), /3 ★.*Year 0/);
    const replaced = await raw(p);
    const localeBefore = await raw(p, LOCALE_KEY);
    const customBefore = await raw(p, CUSTOM_SAVE_KEY);
    await reload(p, 'junction');
    await p.tap(control('settings')); await p.tap(`${modal} ${control('floor-pack')}`);
    assert.equal(await text(p, `${modal} h2`), 'Floor Pack');
    assert.match(await text(p, `${modal} .floor-pack-summary`), /Normal \/ Elite forks/);
    assert.doesNotMatch(await p.evaluate(() => document.querySelector('.worlds-sheet').outerHTML),
      /researcher|patchwork-repairman|scavenger-in-the-rubble|watering-down-the-pot/);
    assert.deepEqual(await writes(p), []);
    await closeModal(p);
    await p.tap(control('settings'));
    await p.tap(control('suspend-story')); await ready(p, 'base');
    await openSandbox(p);
    await ready(p, 'setup');
    assert.deepEqual(await writes(p), []);
    await closePortal(p);
    await p.tap(control('resume-story')); await ready(p, 'junction');
    assert.deepEqual(await writes(p), []);
    await navigate(p, '/kiln.html'); await ready(p, 'exchange');
    await p.tap(control('settings'));
    await p.tap('.kiln-sheet[open] [href="./worlds.html"]');
    await ready(p, 'junction');
    assert.equal(await raw(p, CUSTOM_SAVE_KEY), customBefore);
    assert.equal(await raw(p, LOCALE_KEY), localeBefore);
    assert.deepEqual(await writes(p), []);
    assert.equal(await raw(p), replaced);
    await assertOtherSlots(p);
    await assetCount();
    assert.deepEqual(p.errors, []);
    await shot.finish();
    console.log(`Worlds: ${checkpoints} historical checkpoints, corrupt recovery/replacement, F20↔F21 navigation, ${count()} allowed requests, 111 WebPs across both ledgers, no Chromium errors (${((performance.now() - start) / 1000).toFixed(2)}s).`);
  } finally { await p.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
