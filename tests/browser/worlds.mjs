// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/worlds.mjs [/external/screenshots]
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openChromium } from './chromium.mjs';
import { historicalCombat } from '../fixtures/compat.js';
import { legacyKilnExchange } from '../fixtures/kiln.js';
import { fightAction } from '../fixtures/world-climb-policy.js';
import { dispatchWorldsV5, resolveEraVerb } from '../../src/engine/world-era.js';
import { resolveWorldVerb } from '../../src/engine/world-v3.js';
import { getCardDefinition } from '../../src/engine/effects.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { CUSTOM_SAVE_KEY } from '../../src/ui/custom-storage.js';
import { KILN_SAVE_KEY } from '../../src/ui/kiln-storage.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { WORLDS_SAVE_KEY as KEY, towerPageKey, worldsTowerCodec } from '../../src/ui/tower-storage.js';
import { carryTower } from '../../src/engine/tower-serialize.js';
import { projectSafeBridge5 } from '../../src/engine/hamlet-serialize.js';

export const control = id => `[data-control="${id}"]`;
export const target = id => `[data-target-id="${id}"]`;
export const card = id => `[data-card-id="${id}"]`;
export const modal = '.worlds-sheet[open]';
export const live = '[data-testid="story-live"]';
export const text = (p, selector) => p.evaluate(s => document.querySelector(s)?.textContent.trim(), selector);
export const raw = (p, key = KEY) => p.evaluate(k => localStorage.getItem(k), key);
const unwrap = state => state?.mode === 'bridge6' ? unwrap(state.v6) : state?.mode === 'bridge5' ? state.v5 : state;
export const saved = async p => {
  const bytes = await raw(p);
  let head, campaignId;
  try { ({ ledgerHead: head, campaignId } = JSON.parse(JSON.parse(bytes).snapshot)); } catch { /* Let the codec handle recovery. */ }
  const keys = Array.from({ length: head?.pageCount ?? 0 }, (_, i) => towerPageKey(campaignId, i));
  const pages = keys.length ? await p.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), keys) : {};
  return unwrap(worldsTowerCodec({ getItem: key => pages[key] ?? null }).decode(bytes).run.state);
};
export function carried(state) {
  const camp = state.mode === 'hamlet' ? state : projectSafeBridge5({ schema: state.schema, mode: 'bridge5', v5: state });
  return camp.mode === 'hamlet' && !camp.activeLeg && !camp.openCommission ? carryTower(camp) : camp;
}
export async function embarkUI(p, destination = 'tower:21', principal = 0) {
  await press(p, control('hamlet-embark'));
  await press(p, control(`hamlet-destination-${destination}`));
  if (principal) await p.evaluate(n => { document.querySelector('#hamlet-principal').value = n; }, principal);
  await press(p, control('hamlet-review'));
  await press(p, control('hamlet-depart'));
  await p.settled();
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
  await p.evaluate((key, value, langKey, lang, other) => {
    for (const [id, raw] of Object.entries(other)) localStorage.setItem(id, raw);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    localStorage.setItem(langKey, lang);
  }, KEY, bytes, LOCALE_KEY, locale, { [KILN_SAVE_KEY]: legacyKilnExchange, [SAVE_KEY]: historicalCombat.raw });
}

const js = (dir, names) => names.trim().split(/\s+/).map(n => `/src/${dir}/${n}.js`);
const images = (dir, names) => names.trim().split(/\s+/).map(n => `/assets/art/${dir}/${n}.webp`);
const common = ['/src/ui/styles/main.css', '/assets/icon.svg',
  ...js('engine', 'combat effects rng run serialize topology types'),
  ...js('worlds', 'affliction-cards builders floor20-base floor21-kiln floor22-marsh floor23-spire hero-rogue hero-warrior heroes index starter'),
  ...js('ui', 'combat-impact combat-impact-view feedback i18n interaction overlay-arrow storage viewmodel'),
  ...js('ui/components', 'inspector outcome primitives screens'), ...images('heroes', 'warrior rogue'),
  ...images('worlds', 'f20-base f21-kiln f22-marsh f23-spire'),
  ...images('relics', 'lodged-rivet safety-valve emberspoon mirror-bead reed-strainer opal-spindle'),
  ...images('enemies', 'alchemist-construct amber-glasswing clinker-ochre clinker-red furnace-warden jade-glasswing mire-leech piston-colossus prism-toad shard-minion slag-runner sovereign-of-shards valve-keeper'),
  ...images('cards', `acrobatics backstab barbed-mail bellows-stance blade-dance blade-flurry blur-step bouncing-venom brace brass-brace brass-buckler
    breaching-blow caltrops cinder-burn clear-reflux cleave dagger-flurry dazed deadly-flask defend dew-draught evasive-roll fan-of-knives flash-boiler
    focus footwork forge-tonic glass-darts grit heavy-hand hold-fast iron-shackle iron-skin kiln-brand kiln-tap leg-sweep marked-cut mirror-veil
    neutralize noxious-cloud opal-shell opening plague-catalyst prism-lattice quick-shiv quick-strain riposte second-wind shadow-cloak shield-bash
    shield-wall slag-bomb slag-gunk smoke-step steam-vent strike sundering-arc twin-cut venom-blade venom-flask viper-strike war-drum`)];
const hamletModules = [...js('engine', 'hamlet-base hamlet-return hamlet-run hamlet-serialize'),
  ...js('worlds', 'hamlet-rules hamlet-commission-cards'), ...js('ui', 'hamlet-storage hamlet-copy hamlet-view')];
const towerModules = [...js('engine', 'tower-combat tower-run tower-serialize'),
  ...js('worlds', 'tower-catalog tower-keywords tower-act2 tower-act3'), ...js('ui', 'tower-storage tower-copy tower-view')];
const storyModules = [
    ...common, ...hamletModules, ...towerModules, '/src/ui/styles/worlds.css',
    ...js('engine', `world-expedition world-expedition-serialize world-pool world-pool-serialize world-v3 world-v3-serialize
      world-climb world-climb-combat world-climb-map world-climb-events world-climb-serialize
      world-era world-era-combat world-era-events world-era-map world-era-serialize floor-pack-deal pack-event-plan`),
    ...js('worlds', `expedition-defs expedition-event-pools climb-afflictions climb-event-copy climb-events-kiln climb-events-marsh climb-relics climb-rules
      era-event-copy era-events-kiln era-events-marsh era-factions era-items era-rules floor-card-packs`),
    ...js('ui', `worlds-app worlds-view worlds-copy worlds-storage worlds-story worlds-climb-view worlds-climb-story
      worlds-era-storage worlds-era-view worlds-era-story worlds-era-copy floor-pack-view`)];
const launcher = ['/src/ui/styles/main.css', '/src/ui/styles/worlds.css', '/src/ui/mode-launcher.js', '/src/ui/i18n.js', '/assets/icon.svg', '/manifest.webmanifest'];
const storyOnly = new Set([...hamletModules, ...towerModules, ...js('ui', 'worlds-app worlds-storage worlds-climb-view worlds-climb-story worlds-era-storage'),
  ...js('engine', 'world-expedition-serialize world-pool-serialize world-v3-serialize world-climb-serialize world-era-serialize')]);
const paths = {
  '/': new Set(['/', ...launcher]),
  '/index.html': new Set(['/index.html', ...launcher]),
  '/worlds.html': new Set(['/worlds.html', ...storyModules,
    ...images('cards', 'comet-pulse first-spark greed-debt meteor-ray mirror-prism orbit-guard'),
    ...images('enemies', 'celestial-arbiter far-parallax near-parallax orrery-hound void-sentinel'),
    ...images('relics', 'brass-ephemeris falling-pin morning-lens')]),
  '/custom.html': new Set(['/custom.html', ...storyModules.filter(path => !storyOnly.has(path)),
    ...js('ui', 'custom-app custom-view custom-copy custom-storage'), ...js('engine', 'custom-run custom-serialize')]),
  '/kiln.html': new Set([...common, '/kiln.html', '/src/ui/styles/kiln.css', '/src/ui/styles/worlds.css', ...js('engine', 'kiln-contract kiln-serialize'),
    ...js('worlds', 'kiln-contract-data'), ...js('ui', 'kiln-app kiln-view kiln-copy kiln-storage')]),
};
export function watch(p) {
  const documents = new Map();
  let requests = 0;
  p.on('Network.requestWillBeSent', ({ loaderId, request, type, documentURL }) => {
    const url = new URL(request.url);
    if (type === 'Document') documents.set(loaderId, url.pathname);
    const from = documents.get(loaderId) ?? new URL(documentURL).pathname;
    assert.ok(url.origin === new URL(p.url).origin && !url.search && !url.hash && request.method === 'GET' && paths[from]?.has(url.pathname),
      `Unexpected ${from} request: ${request.method} ${request.url}`);
    requests++;
  });
  p.on('Network.loadingFailed', ({ blockedReason }) => assert.equal(blockedReason, undefined));
  return () => requests;
}
export const navigate = (p, pathname = '/worlds.html') => p.command('Page.navigate', { url: new URL(pathname, p.url).href });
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
  const assets = await readdir(new URL('../../assets/art/', import.meta.url), { recursive: true });
  assert.equal(assets.filter(path => path.endsWith('.webp')).length, 107);
}

async function main() {
  const start = performance.now();
  const shot = await shots('worlds');
  const p = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium');
  const count = watch(p);
  try {
    await monitor(p);
    await navigate(p); await ready(p);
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
            await press(p, control('hamlet-embark'));
            assert.equal(await p.evaluate(() => !!document.querySelector('[data-destination="preview"], [data-destination="tower:27"]')), false);
            assert.match(await text(p, '[data-tower-act2] [data-destination="tower:24"]:enabled'), /F24.*(?:Tide-Root Crossing|潮根渡)/);
            await closeModal(p);
          }
          await embarkUI(p, camp.epilogueRouteId ?? 'tower:21');
        }
        const established = await saved(p);
        assert.equal(established.mode, 'tower');
        assert.deepEqual(established.origin, camp.origin);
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
    const corrupt = '{ not a worlds save';
    await install(p, corrupt);
    await reload(p, 'brief');
    assert.equal(await raw(p), corrupt);
    assert.deepEqual(await writes(p), []);
    await p.tap(control('new-campaign'));
    await p.tap(`${modal} ${control('close-sheet')}`);
    assert.equal(await raw(p), corrupt);
    assert.deepEqual(await writes(p), []);
    await p.tap(control('new-campaign')); await p.tap(control('replace-rogue')); await ready(p, 'base');
    assert.match(JSON.parse(await raw(p)).revision, /^\d+(?:-\d+){3}$/);
    assert.equal((await saved(p)).heroId, 'rogue');
    assert.equal((await saved(p)).base.treasury, 99);
    await shot.capture(p, 'replaced-base');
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
    await p.tap(`${modal} [href="./custom.html"]`);
    await ready(p, 'setup');
    assert.deepEqual(await writes(p), []);
    await p.tap('.custom-setup [href="./worlds.html"]');
    await ready(p, 'junction');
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
    console.log(`Worlds: ${checkpoints} historical checkpoints, corrupt recovery/replacement, F20↔F21 navigation, ${count()} allowed requests, 107 WebPs, no Chromium errors (${((performance.now() - start) / 1000).toFixed(2)}s).`);
  } finally { await p.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
