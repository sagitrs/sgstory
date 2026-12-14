// CHROMIUM_BIN=... FONTCONFIG_FILE=... node tests/browser/portal.mjs [--audit-only] [/external/18-png-audit]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { openChromium } from './chromium.mjs';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { card, closeModal, control, install, modal, monitor, navigate, openPortal, openSandbox, press, raw,
  ready, reload, campStartKey, saved, target, text, viewport, waitModal, writes } from './worlds.mjs';
import { watchHosts } from './e4-navigation.mjs';
import { portalOrigin } from '../fixtures/portal-origin.mjs';
import { at, crossMix, fight, inHand, serve, start, until } from '../fixtures/custom-policy.js';
import { embark, recall, select, start as startTower, step as towerStep } from '../fixtures/tower-policy.js';
import { readyForAct3 } from '../fixtures/tower-act3-policy.js';
import { createCustomRun, dispatchCustom, resolveCustomOp } from '../../src/engine/custom-run.js';
import { sealTowerLedgerPages } from '../../src/engine/tower-serialize.js';
import { projectTravelerCarry } from '../../src/engine/traveler-serialize.js';
import { resolveTravelerVerb } from '../../src/engine/traveler-run.js';
import { LAB_CATALOG } from '../../src/worlds/lab-catalog.js';
import { MAX_ERA_INPUTS } from '../../src/worlds/era-rules.js';
import { CUSTOM_SAVE_KEY, customCodec } from '../../src/ui/custom-storage.js';
import { towerPageKey, WORLDS_SAVE_KEY, worldsTowerCodec } from '../../src/ui/tower-storage.js';
import { campReturnHref, SANDBOX_HREF, TAVERN_HREF } from '../../src/ui/portal-routes.js';
import { portalTranslator } from '../../src/ui/portal-copy.js';
import { WORLDS_SAVE_KEY_V2 } from '../../src/ui/story-envelope.js';
import { SAVE_KEY } from '../../src/ui/storage.js';
import { KILN_SAVE_KEY } from '../../src/ui/kiln-storage.js';

const clock = performance.now();
const mounts = ['/', '/sgstory/'];
const sizes = [[350, 740], [360, 640], [390, 844]];
const locales = ['en', 'zh-CN'];
const binary = process.env.CHROMIUM_BIN ?? 'chromium';
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).trimEnd();
const checkout = await realpath(run('git', 'rev-parse', '--show-toplevel'));
const external = path => {
  const rel = relative(checkout, path);
  assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), `Screenshot path is inside the checkout: ${path}`);
};
async function outDirectory(arg) {
  if (!arg) return null;
  const dir = resolve(arg);
  external(dir);
  // Check the nearest existing ancestor BEFORE mkdir, including symlinks.
  for (let ancestor = dir;; ancestor = dirname(ancestor)) {
    try { external(resolve(await realpath(ancestor), relative(ancestor, dir))); break; }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  await mkdir(dir, { recursive: true });
  const real = await realpath(dir);
  external(real);
  return real;
}
const auditOnly = process.argv[2] === '--audit-only';
const dir = await outDirectory(process.argv[auditOnly ? 3 : 2]);
assert.ok(!auditOnly || dir, '--audit-only requires an external output directory');
const pngs = [];
async function artifact(name) {
  const path = join(dir, name);
  const stat = await lstat(path).catch(err => { if (err.code !== 'ENOENT') throw err; });
  assert.ok(!stat || stat.isFile() && stat.nlink === 1, `Refusing to overwrite a linked or non-file artifact: ${path}`);
  return path;
}

const campSelector = '[data-portal-camp]';
const receiptSelector = '.camp-status';
const sandbox = SANDBOX_HREF.slice(2);
const auditStates = new Set(['01-camp-7-buildings', '02-portal-2-tabs', '03-sandbox-building']);
async function click(p, id) {
  const disclosure = id.startsWith('hamlet-building-') ? 'buildings' : id === 'camp-returns' ? 'archive' : null;
  if (disclosure) await expand(p, disclosure);
  await press(p, control(id));
}
async function expand(p, name) {
  const sel = `[data-camp-disclosure="${name}"]`;
  if (await p.evaluate(s => !document.querySelector(s).open, sel)) await press(p, sel + ' summary');
  await p.until(s => document.querySelector(s).open, sel);
}
async function assertSandbox(p, locale) {
  const zh = locale === 'zh-CN';
  assert.equal(await text(p, '.portal-body h1'), zh ? '沙盘' : 'Sandbox');
  assert.equal(await text(p, '.portal-back'), zh ? '回营' : 'Back to Camp');
  assert.deepEqual(await p.evaluate(() => [
    document.querySelector('.portal-back').getAttribute('href'),
    document.querySelector('.portal-header [data-control="settings"]').textContent,
    document.querySelectorAll('.portal-nav').length,
  ]), ['./worlds.html#camp', zh ? '设置' : 'Settings', 0]);
  await press(p, '.sandbox-expert summary');
  await p.until(() => !!document.querySelector('.sandbox-expert[open] #custom-seed'));
}
const storyReads = p => p.evaluate(() => window.reads
  .filter(([host]) => !host?.includes('custom')).map(([, key]) => key));
const settings = async p => { await click(p, 'settings'); await waitModal(p); };
const saveCustom = p => raw(p, CUSTOM_SAVE_KEY);
const customState = async p => customCodec.decode(await saveCustom(p)).run.state;
async function untouched(p) {
  // Launcher admission now opens the coordinator for a readonly generation check.
  const operations = await writes(p);
  const opens = operations.filter(([store, op, key]) =>
    store === 'idb' && op === 'open' && key === 'sgstory.save-coordinator');
  assert.deepEqual(operations, opens, 'unexpected localStorage mutation, IDB open or IDB write');
  assert.equal(await p.evaluate(() => window.readonlyTurns), opens.length);
}
const clearAudit = p => p.evaluate(() => { window.writes = []; window.reads = []; window.readonlyTurns = 0; });
const focus = (p, selector) => p.evaluate(sel => document.querySelector(sel).focus(), selector);
const assertFocus = (p, id) => p.until(id => document.activeElement?.dataset.control === id, id);
const locationOf = p => p.evaluate(() => location.pathname + location.hash);

async function open(p, relativeURL, selector, prefix = '/sgstory/') {
  const url = prefix + relativeURL;
  const prior = await locationOf(p);
  // Fixture installation itself does not notify the tab that installed it.
  // Force a real load of a same-document checkpoint, not just hash routing.
  if (prior.split('#')[0] === url.split('#')[0]) {
    await p.evaluate(path => { window.reloading = true; history.replaceState(null, '', path); }, url);
    await p.command('Page.reload');
  } else await navigate(p, url);
  await p.until((url, sel) => !window.reloading && location.pathname + location.hash === url && !!document.querySelector(sel), url, selector);
}
async function instrument(p) {
  await monitor(p);
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${() => {
    window.readonlyTurns = 0;
    const tx = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (store, mode, ...args) {
      if (this.name === 'sgstory.save-coordinator' && store === 'slots' && mode === 'readonly') window.readonlyTurns++;
      return tx.call(this, store, mode, ...args);
    };
    window.reads = [];
    window.persistedPages = 0;
    addEventListener('pageshow', event => { if (event.persisted) window.persistedPages++; });
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) { window.reads.push([document.querySelector('#game')?.className, key]); return get.call(this, key); };
  }})();` });
}
const storyRecord = state => {
  const sealed = sealTowerLedgerPages(state, { maxPageBytes: 24 * 1024 });
  const pages = Object.fromEntries(sealed.sealedPages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
  return { bytes: worldsTowerCodec({ getItem: key => pages[key] ?? null }).encode(sealed.state), pages };
};
const freshStory = startTower(0);
const storyFight = select(embark(freshStory, 'tower:21'));
const injured = recall(towerStep(storyFight, { type: 'END_TURN' }));
assert.ok(injured.base.hp < injured.base.maxHP && injured.lastReturn);
const chronicle = storyRecord(readyForAct3(32, 'warrior'));
assert.ok(Object.keys(chronicle.pages).length, 'the isolation witness must include sealed ledger pages');
const openEcho = storyRecord(recall(embark(readyForAct3(32, 'warrior'), 'act3:f27', {}, 'commission')));
const customFresh = createCustomRun({ seed: 10, runId: 'portal-fight', packIds: ['f21-3'] });
const customFight = dispatchCustom(customFresh, ['node', 1, 0]);
const mainStrike = inHand(customFight, 'strike');
const mainTarget = customFight.scene.combat.enemies[0].id;
assert.ok(resolveCustomOp(customFight, ['play', mainStrike.id, mainTarget]).allowed);
const playStrike = ['play', mainStrike.id, mainTarget];

async function setCustom(p, state) {
  const bytes = typeof state === 'string' ? state : state ? customCodec.encode(state) : null;
  await p.evaluate((key, bytes) => bytes === null ? localStorage.removeItem(key) : localStorage.setItem(key, bytes), CUSTOM_SAVE_KEY, bytes);
}
async function seed(p, story, custom, locale = 'en') {
  const snapshot = story?.bytes ? story : story ? storyRecord(story) : { bytes: null, pages: {} };
  await install(p, snapshot.bytes, locale);
  await p.evaluate(pages => { for (const [key, bytes] of Object.entries(pages)) localStorage.setItem(key, bytes); }, snapshot.pages);
  await setCustom(p, custom);
}
const isolated = p => p.evaluate((roots, slots) => Object.fromEntries([...Object.keys(localStorage)].sort()
  .filter(key => roots.some(root => key === root || key.startsWith(root + '.')) || slots.includes(key)).map(key => [key, localStorage.getItem(key)])),
[WORLDS_SAVE_KEY, WORLDS_SAVE_KEY_V2], [SAVE_KEY, KILN_SAVE_KEY]);
async function assertCamp(p, identity, locale) {
  const t = portalTranslator(locale);
  assert.deepEqual(await p.evaluate(() => {
    const root = document.querySelector('[data-portal-camp]'), main = root.querySelector('main');
    return [root.dataset.portalCamp, ...[...root.children].map(el => el.tagName), ...[...main.children].map(el => el.tagName)];
  }), [identity, 'HEADER', 'MAIN', 'SECTION', 'ASIDE', 'DIV', 'DIV']);
  assert.equal(await text(p, '.floor-chip'), 'F20');
  assert.equal(await text(p, 'h1'), await text(p, '.camp-hero-action'));
  assert.equal(await p.evaluate(() => document.querySelector('.camp-hero-action').dataset.control),
    { ready: 'camp-portal', away: 'resume-story', recovery: 'camp-recovery', 'no-traveler': 'start-story' }[identity]);
  assert.deepEqual(await p.evaluate(() => [...document.querySelector('.camp-secondary').children]
    .map(el => [el.tagName, el.dataset.control, el.getAttribute('href')])),
  [['BUTTON', 'camp-outfitter', null], ['A', 'camp-tavern', TAVERN_HREF], ['A', 'camp-sandbox', SANDBOX_HREF]]);
  for (const name of ['buildings', 'archive', 'legacy']) await expand(p, name);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.camp-disclosures a')]
    .map(a => [a.dataset.control, a.getAttribute('href'), a.checkVisibility()])), [
    ['camp-chronicle', './worlds.html#portal/chronicle', true], ['camp-echo', './worlds.html#portal/echo', true],
    ['camp-legacy-classic', './classic.html', true], ['camp-legacy-kiln', './kiln.html', true],
  ]);
  for (const [id, key] of [['camp-returns', 'returns'], ['camp-chronicle', 'towerNav'], ['camp-echo', 'echoNav'],
    ['camp-legacy-classic', 'legacyClassic'], ['camp-legacy-kiln', 'legacyKiln']])
    assert.equal(await text(p, control(id)), t(key));
  if (identity === 'ready') {
    assert.equal(await text(p, '.camp-hero-action'), locale === 'zh-CN' ? '选择下一程' : 'Choose a route');
    assert.equal(await p.evaluate(() => document.querySelector('.camp-hero-action').getAttribute('href')), '#portal/chronicle');
  }
  assert.equal(await p.evaluate(() => document.querySelectorAll(
    '[data-camp-disclosure="buildings"][open] [data-control="hamlet-vault"]').length),
  ['ready', 'no-traveler'].includes(identity) ? 1 : 0);
  assert.equal(await text(p, '.camp-sandbox strong'), t('sandbox'));
  assert.equal(await text(p, '.camp-sandbox small'), t('sandboxSubtitle'));
  assert.equal(await text(p, '.camp-outfitter strong'), locale === 'zh-CN' ? '旅装小屋' : 'Outfitter’s Lodge');
  assert.equal(await p.evaluate(() => document.querySelectorAll('.hamlet-building').length), 4);
  if (locale === 'zh-CN') assert.match(await text(p, control('hamlet-building-hearth-infirmary')), /炉火医舍/);
  assert.equal(await p.evaluate(() => !!document.querySelector('.custom-result, [data-control="hamlet-embark"], .hamlet-hud [data-control="hamlet-aid"]')), false);
  if (identity !== 'ready') assert.equal(await p.evaluate(() => !!document.querySelector('.hud .health, .hud .hamlet-treasury')), false);
}
async function assertPortal(p, locale, section = 'chronicle') {
  const zh = locale === 'zh-CN';
  assert.equal(await text(p, '.portal-identity > strong'), zh ? 'F20 · 传送门' : 'F20 · Portal');
  const links = await p.evaluate(() => [...document.querySelectorAll('.portal-nav a')]
    .map(a => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')]));
  assert.deepEqual(links, [
    [zh ? '高塔' : 'Tower', './worlds.html#portal/chronicle', section === 'chronicle' ? 'page' : null],
    [zh ? '委托' : 'Echo', './worlds.html#portal/echo', section === 'echo' ? 'page' : null],
  ]);
}
async function abandonDialog(p, locale = 'en') {
  const t = portalTranslator(locale);
  await settings(p);
  assert.equal(await p.evaluate(() => document.querySelectorAll('.worlds-sheet[open] a').length), 0);
  await click(p, 'abandon');
  assert.equal(await text(p, `${modal} .drawer-content`), t('abandonPrompt'));
  assert.equal(await text(p, `${modal} ${control('close-sheet')}`), t('keepPlaying'));
  assert.equal(await text(p, `${modal} ${control('confirm-custom')}`), t('confirmAbandon'));
}
async function waitReceipt(p, expected, locale, prefix = '/sgstory/') {
  const href = new URL(campReturnHref(expected.runId, expected.revision), new URL(prefix, p.url));
  await p.until(href => location.href === href && !!document.querySelector('[data-portal-camp] .camp-status'), href.href);
  const t = portalTranslator(locale);
  assert.equal(await text(p, receiptSelector), `${t('customReturn', t(expected.scene.result))} · ${t('unchangedRow', expected.scene.r)}`);
  assert.deepEqual(await customState(p), expected);
}
async function verifyReceiptReload(p, expected, locale, prefix) {
  const before = await text(p, receiptSelector), bytes = await saveCustom(p);
  await reload(p, 'base');
  await waitReceipt(p, expected, locale, prefix);
  assert.equal(await text(p, receiptSelector), before);
  await untouched(p);
  assert.equal(await saveCustom(p), bytes);
}
async function ownerPath(p, identity, story, prefix, locale) {
  await seed(p, story, null, locale);
  const baseline = await isolated(p);
  await navigate(p, prefix);
  if (identity === 'no-traveler') {
    await p.until(() => location.hash === '#start' && !!document.querySelector('[data-arc="start"]'));
    await untouched(p);
    await press(p, '[data-arc-action="nav-camp"]');
  } else if (identity === 'away') {
    await ready(p, 'combat');
    assert.equal(await locationOf(p), prefix + 'worlds.html');
    await untouched(p);
    await settings(p); await click(p, 'suspend-story');
  }
  await p.until(path => location.pathname === path && location.hash === '#camp' && !!document.querySelector('[data-portal-camp]'), prefix + 'worlds.html');
  await assertCamp(p, identity, locale);
  await untouched(p);
  assert.ok(!(await storyReads(p)).includes(CUSTOM_SAVE_KEY), 'ordinary Camp boot reads no Custom slot');
  await openSandbox(p); await assertSandbox(p, locale);
  await click(p, 'use-f21-1'); await click(p, 'use-f21-3');
  await untouched(p);
  await p.tap(control('start-custom')); await ready(p, 'map');
  const created = await customState(p);
  assert.equal(created.schema, 'custom/3');
  assert.equal(created.revision, 0);
  assert.equal(await locationOf(p), prefix + 'custom.html');
  await p.tap(control('node-1-0')); await ready(p, 'combat');
  await abandonDialog(p, locale);
  const expected = dispatchCustom(await customState(p), ['abandon']);
  await p.tap(control('confirm-custom'));
  await waitReceipt(p, expected, locale, prefix);
  await assertCamp(p, identity, locale);
  await verifyReceiptReload(p, expected, locale, prefix);
  assert.deepEqual(await isolated(p), baseline);
}

// Step genuine journals to one operation before each terminal edge. The last
// action goes through the browser; for duel, the browser also lands the kill.
function nearWithdrawal() {
  const reward = until(customFresh, s => at(s, 1, 'reward'));
  const iron = dispatchCustom(dispatchCustom(reward, ['cache', null]), ['draft', 'iron-skin']);
  let s = dispatchCustom(serve(iron, 3, 'researcher'), ['attack', 'torg']);
  const foeId = s.scene.combat.enemies[0].id;
  s = dispatchCustom(s, ['play', inHand(s, 'iron-skin').id, null]);
  while (s.scene.inputCount < MAX_ERA_INPUTS - 2) {
    const { combat, inputCount } = s.scene;
    const foe = combat.enemies[0], strike = inHand(s, 'strike'), defend = inHand(s, 'defend');
    s = dispatchCustom(s, strike && foe.hp > 6 && foe.block === 0 && inputCount <= 20 ? ['play', strike.id, foeId] :
      defend && combat.player.energy && combat.player.block < 6 ? ['play', defend.id, null] : ['end']);
    assert.equal(s.scene.kind, 'fight');
  }
  return dispatchCustom(s, ['end']);
}
async function combatOp(p, state, op) {
  if (op[0] === 'end') return click(p, 'end-turn');
  assert.equal(op[0], 'play');
  const [, id, aim] = op;
  for (let i = 0; i < 4 && !(await text(p, card(id))); i++) {
    await press(p, await p.evaluate(() => !!document.querySelector('[data-control="next"]:enabled')) ? control('next') : control('prev'));
  }
  const def = state.scene.combat.cards.find(def => def.id === state.scene.combat.hand.find(instance => instance.id === id).cardId);
  const hit = aim ?? (def.targetMode === 'all-enemies' ? state.scene.combat.enemies.find(foe => foe.hp > 0).id : 'player');
  await p.evaluate((tile, hit) => { document.querySelector(tile).click(); document.querySelector(hit).click(); }, card(id), target(hit));
}
async function endings(p) {
  const delivery = until(start(19, ['f21-1', 'f22-3']), s => at(s, 11, 'endpoint'), { deliver: true });
  let beforeDuel;
  const draft = until(start(0, crossMix), s => at(s, 11, 'reward'), { shop: true, engage: true }, s => { beforeDuel = s; });
  let beforeDefeat = customFight;
  while (dispatchCustom(beforeDefeat, ['end']).scene.kind !== 'result') beforeDefeat = dispatchCustom(beforeDefeat, ['end']);
  const cases = [
    ['victory-duel', beforeDuel, 'combat', async () => {
      await combatOp(p, beforeDuel, fight(beforeDuel)); await ready(p, 'reward');
      assert.deepEqual(await customState(p), draft);
      assert.equal(await locationOf(p), '/sgstory/custom.html');
      await reload(p, 'reward'); await untouched(p);
      await click(p, 'skip-draft');
      return dispatchCustom(draft, ['draft', null]);
    }],
    ['victory-deliver', delivery, 'endpoint', async () => {
      await click(p, 'deliver'); await click(p, 'confirm-custom');
      return dispatchCustom(delivery, ['deliver']);
    }],
    ['defeat', beforeDefeat, 'combat', async () => {
      await click(p, 'end-turn'); return dispatchCustom(beforeDefeat, ['end']);
    }],
    ['abandoned', customFight, 'combat', async () => {
      await abandonDialog(p); await click(p, 'confirm-custom'); return dispatchCustom(customFight, ['abandon']);
    }],
    ['withdrawn', nearWithdrawal(), 'combat', async before => {
      assert.equal(before.scene.inputCount, MAX_ERA_INPUTS - 1);
      await click(p, 'end-turn'); return dispatchCustom(before, ['end']);
    }],
  ];
  for (const [ending, before, phase, finish] of cases) {
    await seed(p, chronicle, before);
    const baseline = await isolated(p);
    await open(p, 'custom.html', `.bands[data-phase="${phase}"]`); await untouched(p);
    const result = await finish(before);
    assert.equal(result.scene.result, ending);
    await waitReceipt(p, result, 'en'); await verifyReceiptReload(p, result, 'en');
    assert.deepEqual(await isolated(p), baseline);
    // An unrecognized fragment falls back to the terminal bookmark route.
    await navigate(p, '/sgstory/custom.html#unrecognized');
    await waitReceipt(p, result, 'en'); await untouched(p);
  }
}

async function suspend(p) {
  await seed(p, storyFight, customFight);
  await open(p, 'custom.html', '.bands[data-phase="combat"]');
  const board = p => p.evaluate(() => [document.querySelector('.hud-stats').innerText,
    ...[...document.querySelectorAll('.hand [data-card-id]')].map(el => el.dataset.cardId)]);
  const before = await board(p), bytes = await saveCustom(p), story = await isolated(p);
  await abandonDialog(p);
  await p.key('Escape'); await assertFocus(p, 'abandon'); await untouched(p);
  await clearAudit(p);
  await click(p, 'suspend-custom');
  await p.until(() => !!document.querySelector('[data-portal-camp="away"]'));
  await untouched(p);
  assert.ok(!(await storyReads(p)).includes(CUSTOM_SAVE_KEY), 'suspending to Camp reads no Custom slot');
  await openSandbox(p); await assertSandbox(p, 'en');
  assert.match(await text(p, '.portal-resume'), /Saved expedition: Warrior · Row 1\/11/);
  await focus(p, control('start-custom')); await click(p, 'start-custom');
  assert.match(await text(p, `${modal} .drawer-content`), /Replace the Custom save\? This cannot be undone\. Your Story save is unchanged\./);
  await closeModal(p); await assertFocus(p, 'start-custom'); await untouched(p);
  await click(p, 'resume-custom'); await ready(p, 'combat');
  assert.equal(await locationOf(p), '/sgstory/custom.html');
  assert.deepEqual(await board(p), before); assert.equal(await saveCustom(p), bytes);
  assert.deepEqual(await customState(p), customFight); await untouched(p);
  assert.deepEqual(await isolated(p), story);
}

async function queue(page, trigger) {
  await trigger(page);
  await page.until(() => window.race.queued === 1 && !!document.querySelector('#game[data-save-pending]'));
}
const release = p => p.evaluate(() => { window.releaseAdmission = true; });
const conflicted = p => p.until(() => document.querySelector('.save-conflict')?.open);
const publications = p => p.evaluate(() => window.race.writes.length);
async function races(a, b) {
  for (const replace of [false, true]) {
    await seed(a, chronicle, replace ? customFight : null);
    const isolatedBefore = await isolated(a);
    await open(a, sandbox, '[data-portal-section="custom"]');
    await open(b, sandbox, '[data-portal-section="custom"]');
    const before = await saveCustom(a);
    if (replace) for (const p of [a, b]) await click(p, 'start-custom');
    await Promise.all([a, b].map(untouched));
    await holdAdmission(a);
    await Promise.all([a, b].map(p => observeTurns(p, false, CUSTOM_SAVE_KEY)));
    const startUI = p => click(p, replace ? 'confirm-custom' : 'start-custom');
    await queue(a, startUI); await queue(b, startUI);
    assert.equal(await saveCustom(a), before);
    await release(a); await Promise.all([a.settled(), b.settled()]);
    const counts = await Promise.all([a, b].map(publications));
    assert.deepEqual([...counts].sort(), [0, 1]);
    const [winnerPage, loserPage] = counts[0] ? [a, b] : [b, a];
    await ready(winnerPage, 'map'); await conflicted(loserPage);
    assert.equal(await locationOf(loserPage), '/sgstory/' + sandbox);
    const winner = await customState(winnerPage);
    assert.equal(winner.revision, 0);
    assert.notEqual(winner.runId, customFight.runId);
    await reload(loserPage, 'setup', true);
    assert.match(await text(loserPage, '.portal-resume'), /Saved expedition:/);
    assert.equal(await pHas(loserPage, `${modal}[data-sheet="replace-custom"]`), false);
    assert.deepEqual(await isolated(a), isolatedBefore);
  }

  await seed(a, chronicle, customFight);
  await open(a, 'custom.html', '.bands[data-phase="combat"]'); await open(b, 'custom.html', '.bands[data-phase="combat"]');
  await abandonDialog(a);
  // History Back returns to an old active document whose slot has changed.
  assert.equal(await locationOf(b), '/sgstory/custom.html');
  const baseline = await isolated(a);
  await holdAdmission(a);
  await Promise.all([a, b].map(p => observeTurns(p, false, CUSTOM_SAVE_KEY)));
  await queue(a, p => click(p, 'confirm-custom'));
  await queue(b, p => combatOp(p, customFight, playStrike));
  await release(a); await Promise.all([a.settled(), b.settled()]);
  let beforeAbandon = customFight;
  if (await publications(b)) {
    assert.equal(await publications(a), 0);
    await conflicted(a);
    beforeAbandon = dispatchCustom(customFight, playStrike);
    assert.deepEqual(await customState(b), beforeAbandon);
    await reload(a, 'combat', true);
    await abandonDialog(a); await click(a, 'confirm-custom');
  }
  const racedTerminal = dispatchCustom(beforeAbandon, ['abandon']);
  await waitReceipt(a, racedTerminal, 'en');
  assert.deepEqual((await writes(a)).filter(([store]) => store === 'storage'), [['storage', 'setItem', CUSTOM_SAVE_KEY]]);
  await clearAudit(a);
  await b.command('Page.bringToFront');
  if (beforeAbandon === customFight) { await conflicted(b); assert.equal(await publications(b), 0); }
  assert.deepEqual(await isolated(a), baseline);
  await open(b, 'worlds.html#camp', campSelector);
  const { entries, currentIndex } = await b.command('Page.getNavigationHistory');
  const back = entries[currentIndex - 1];
  assert.equal(new URL(back.url).pathname, '/sgstory/custom.html');
  await b.evaluate(() => history.back());
  await waitReceipt(b, racedTerminal, 'en'); await untouched(b);
  await openSandbox(b); await click(b, 'start-custom');
  await click(b, 'confirm-custom'); await ready(b, 'map');
  await a.until(() => document.querySelector('.camp-status')?.textContent === 'This Custom record has been replaced.');
  await a.command('Page.bringToFront');
  await click(a, 'camp-returns');
  assert.equal(await text(a, '[data-return-highlight] .returns-card'), 'This Custom record has been replaced.');
  await untouched(a);

  // Different keys in the same real coordinator may serialize their IDB
  // turns, but neither invalidates the other key's generation or publication.
  await seed(a, injured, customFight);
  await open(a, 'worlds.html#camp', campSelector);
  await open(b, 'custom.html', '.bands[data-phase="combat"]');
  await click(a, 'hamlet-building-training-hall'); await click(a, 'hamlet-upgrade-card-case');
  await holdAdmission(a);
  await observeTurns(a, false, WORLDS_SAVE_KEY); await observeTurns(b, false, CUSTOM_SAVE_KEY);
  await queue(a, p => click(p, 'confirm-verb'));
  await queue(b, p => combatOp(p, customFight, playStrike));
  await release(a); await Promise.all([a.settled(), b.settled()]);
  assert.deepEqual(await Promise.all([a, b].map(publications)), [1, 1]);
  assert.deepEqual(await customState(a), dispatchCustom(customFight, playStrike));
  const upgraded = await saved(a);
  const prior = projectTravelerCarry(injured, storyRecord(injured).bytes);
  assert.equal(upgraded.schema, 'worlds/8');
  assert.equal(upgraded.revision, prior.revision + 1);
  const { camp } = resolveTravelerVerb(prior, 'upgrade-track', 'card-case').params;
  assert.equal(upgraded.base.tracks['card-case'], camp.toLevel);
  assert.equal(upgraded.base.treasury, camp.treasuryAfter);

  // An abort AFTER the terminal localStorage setItem must not look like a win.
  await seed(a, null, customFight);
  await open(a, 'custom.html', '.bands[data-phase="combat"]');
  await abandonDialog(a); await observeTurns(a, true, CUSTOM_SAVE_KEY);
  await click(a, 'confirm-custom');
  await a.until(() => window.race.writes.length === 1);
  assert.equal(await locationOf(a), '/sgstory/custom.html');
  await a.evaluate(() => window.race.tx.abort()); await conflicted(a);
  assert.equal(await locationOf(a), '/sgstory/custom.html'); assert.equal(await publications(a), 1);
  await click(a, 'reload-save'); await waitReceipt(a, dispatchCustom(customFight, ['abandon']), 'en'); await untouched(a);
}
const pHas = (p, sel) => p.evaluate(sel => !!document.querySelector(sel), sel);

async function reentry(p, other) {
  await seed(p, null, null);
  await open(p, 'worlds.html#camp', campSelector);
  await click(p, 'hamlet-building-hearth-infirmary'); await click(p, 'camp-register');
  await p.until(() => !!document.querySelector('[data-portal-section=chronicle]'));
  assert.equal(await locationOf(p), '/sgstory/worlds.html#portal/chronicle');
  await openPortal(p, 'echo'); await untouched(p);
  await click(p, 'start-warrior'); await p.settled();
  assert.equal(await locationOf(p), '/sgstory/worlds.html#portal/echo');
  const created = await saved(p);
  const publishedKey = await campStartKey(p, created);
  assert.equal(created.actor.schema, 'worlds/8');
  assert.equal(created.actor.activeLeg, null); assert.equal(created.revision, 0);
  assert.deepEqual((await writes(p)).filter(([store]) => store === 'storage'), [['storage', 'setItem', publishedKey]]);

  const broken = '{unreadable Story';
  await install(p, broken, 'en'); await open(p, 'worlds.html#camp', campSelector);
  await assertCamp(p, 'recovery', 'en');
  await click(p, 'hamlet-building-hearth-infirmary');
  assert.equal(await pHas(p, `${control('hamlet-aid')}, [data-hamlet-track], ${control('camp-register')}`), false);
  await closeModal(p);
  await click(p, 'camp-recovery'); await closeModal(p);
  assert.equal(await raw(p), broken); await untouched(p);

  await seed(p, storyFight, customFight);
  await open(p, 'worlds.html', '.bands[data-phase="combat"]');
  const storyBytes = await raw(p);
  await settings(p); await click(p, 'suspend-story');
  await p.until(() => !!document.querySelector('[data-portal-camp]'));
  await assertCamp(p, 'away', 'en');
  await click(p, 'hamlet-building-hearth-infirmary');
  assert.equal(await pHas(p, `${control('hamlet-aid')}, [data-hamlet-track]`), false);
  await closeModal(p);
  await press(p, control('camp-echo'));
  await p.until(() => !!document.querySelector('[data-portal-section=echo]'));
  assert.equal(await pHas(p, '[data-hamlet-destination]'), false);
  await click(p, 'resume-story'); await ready(p, 'combat');
  await p.evaluate(() => { location.hash = '#abandon=1'; });
  await ready(p, 'combat');
  assert.equal(await raw(p), storyBytes); await untouched(p);

  // Deliver external storage changes to already open controls. A dismissed
  // dialog cannot authorize a replacement or abandon on the refreshed slot.
  await open(p, sandbox, '.portal-resume');
  await click(p, 'start-custom'); await waitModal(p);
  const next = dispatchCustom(customFight, playStrike);
  await setCustom(other, next);
  await p.until(() => !document.querySelector('.worlds-sheet')?.open);
  assert.equal(await pHas(p, control('confirm-custom')), true); // Old markup is inert in the closed dialog.
  await press(p, control('confirm-custom')); await untouched(p);
  await click(p, 'resume-custom'); await ready(p, 'combat');
  assert.deepEqual(await customState(p), next);
  await abandonDialog(p);
  const terminal = dispatchCustom(next, ['abandon']);
  // In addition to actual browser history traversal in races(), exercise the
  // persisted pageshow listener with a synchronous change queued at restore.
  await setCustom(p, terminal); await clearAudit(p);
  await p.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await waitReceipt(p, terminal, 'en'); await untouched(p);
}

async function auditGeometry(p, label, w, h, locale) {
  const layout = await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode().catch(() => {})));
    const visible = el => el.checkVisibility({ visibilityProperty: true }) && !el.closest('[hidden]');
    const describes = el => el.dataset.control || el.id || el.getAttribute('href') || el.textContent.trim().slice(0, 60);
    const tiny = [...document.querySelectorAll('button, a[href], summary, input:not([type="hidden"]), select')].filter(visible).flatMap(el => {
      const hit = el.matches('input:is([type="checkbox"], [type="radio"])') ? el.closest('label') : el;
      const { width, height } = hit.getBoundingClientRect();
      return width < 44 || height < 44 ? [[describes(el), width, height]] : [];
    });
    return {
      viewport: [innerWidth, innerHeight, document.documentElement.lang], tiny,
      overflowing: [...document.querySelectorAll('html, body, #game, .bands, .portal-body, .camp-stage, dialog[open], .drawer-content')]
        .filter(visible).filter(el => el.scrollWidth > el.clientWidth).map(el => el.className || el.tagName),
      clipped: [...document.querySelectorAll('button, a[href], header, h1, h2, .floor-chip, .floor-pack-badge, .worlds-rating, .camp-secondary :is(strong, small), .camp-hero-action, .hamlet-building :is(strong, small), .lab-options')]
        .filter(visible).filter(el => el.clientWidth > 0 && (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 1)).map(describes),
    };
  });
  assert.deepEqual(layout, { viewport: [w, h, locale], tiny: [], overflowing: [], clipped: [] }, label);
}
const boxes = (p, selector) => p.evaluate(sel => [...document.querySelectorAll(sel)].map(el => {
  const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height];
}), selector);
async function auditCampGrid(p, w, h) {
  assert.equal(await p.evaluate(() => document.querySelector('.camp-tavern-badge').textContent.trim()),
    await p.evaluate(() => document.documentElement.lang === 'zh-CN' ? '3 桌开放' : '3 tables'));
  const [hero, status, outfit, tavern, custom, ...buildings] = await boxes(p,
    '.camp-hero-action,.camp-status,.camp-secondary > *,.camp-building-grid > *');
  const width = (w - 40) / 2;
  assert.deepEqual(hero, [33, hero[1], w - 66, 56]);
  assert.ok(hero[1] + hero[3] < status[1] && status[1] + status[3] < outfit[1]);
  assert.deepEqual(outfit, [16, status[1] + status[3] + 8, width, 64]);
  assert.deepEqual(tavern, [24 + width, outfit[1], width, 64]);
  assert.deepEqual(custom.slice(0, 3), [16, outfit[1] + 72, width]);
  assert.ok(custom[3] >= 64);
  assert.deepEqual(buildings, [0, 1, 2, 3].map(i =>
    [29 + i % 2 * (width - 5), buildings[0][1] + Math.floor(i / 2) * 96, width - 13, 88]));
  const [[, campY,, campH], [, stageY,, stageH]] = await boxes(p, '[data-portal-camp], .camp-stage');
  assert.equal(campY + campH, h);
  assert.ok(stageY + stageH <= h && custom[1] + custom[3] <= stageY + stageH);
  assert.deepEqual(await p.evaluate(() => [document.querySelector('.camp-stage').scrollTop, scrollY]), [0, 0]);
}
const point = async (p, sel) => {
  const [[x, y, w, h]] = await boxes(p, sel);
  return { x: x + w / 2, y: y + h / 2 };
};
const touch = (p, type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
async function matrix(p) {
  for (const [w, h] of sizes) for (const locale of locales) {
    const t = portalTranslator(locale);
    await viewport(p, w, h);
    let captured = 0;
    const snap = async state => {
      const label = `${w}x${h}-${locale}-${state}`;
      await auditGeometry(p, label, w, h, locale);
      captured++;
      if (dir && auditStates.has(state)) {
        const path = await artifact(`${label}.png`);
        await p.shot(path); pngs.push(path);
      }
    };
    const load = async (story, custom, url = 'worlds.html#camp', selector = campSelector) => {
      await seed(p, story, custom, locale); await open(p, url, selector); await untouched(p);
    };
    await load(injured, null); await assertCamp(p, 'ready', locale); await auditCampGrid(p, w, h);
    await snap('01-camp-7-buildings');
    await load(chronicle, null); await openPortal(p);
    assert.ok(await pHas(p, '[data-tower-side] button')); assert.ok(await pHas(p, '[data-destination^="kiln:epilogue"]'));
    await assertPortal(p, locale); await snap('02-portal-2-tabs');
    await load(injured, null); await openSandbox(p); await assertSandbox(p, locale);
    await press(p, 'summary[data-lab-toggle]');
    for (const id of LAB_CATALOG.mechanicIds) await click(p, `lab-pack-${id}`);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.lab-drawer[open] [data-mechanic-pack][aria-pressed="true"]')]
      .map(el => el.dataset.mechanicPack)), LAB_CATALOG.mechanicIds);
    const [[, bodyY, , bodyH], [, drawerY, , drawerH], [, poolY], [, footerY]] =
      await boxes(p, '.portal-body, .lab-drawer, .sandbox-picker, .portal-footer');
    assert.ok(drawerY >= bodyY && drawerY + drawerH <= poolY && bodyY + bodyH === footerY,
      'Card Lab precedes Encounter Pool in the scroll track above the sticky footer');
    await snap('03-sandbox-building'); await untouched(p);
    if (auditOnly) continue;

    await load(null, null); await assertCamp(p, 'no-traveler', locale); await snap('01-camp-empty');
    await click(p, 'hamlet-building-hearth-infirmary'); await waitModal(p);
    assert.equal(await pHas(p, control('hamlet-aid')), false);
    assert.equal(await text(p, control('camp-register')), t('registerTraveler'));
    await closeModal(p); await untouched(p);
    await load(storyFight, null); await assertCamp(p, 'away', locale); await snap('03-camp-away');
    await load(injured, null); await click(p, 'hamlet-building-hearth-infirmary'); await waitModal(p);
    assert.equal(await p.evaluate(() => document.querySelector('.camp-building-sheet').firstElementChild.dataset.control), 'hamlet-aid');
    await snap('04-building-upgrades');
    await load(openEcho, null); await openPortal(p, 'echo'); await assertPortal(p, locale, 'echo');
    assert.equal(await p.evaluate(() => document.querySelectorAll('[data-hamlet-destination]').length), 1);
    assert.ok((await text(p, '[data-hamlet-destination]')).includes(t('resumeEcho')));
    await snap('06-portal-echo');
    await click(p, 'hamlet-destination-act3:f27'); await click(p, 'hamlet-review');
    await snap('07-loadout-confirm'); await untouched(p);
    await load(injured, null); await openSandbox(p); await assertSandbox(p, locale); await untouched(p);
    const footer = '.portal-footer, [data-control="start-custom"]';
    const beforeInput = await boxes(p, footer);
    await focus(p, '#custom-seed');
    await p.command('Input.imeSetComposition', { text: '種', selectionStart: 1, selectionEnd: 1 });
    await p.evaluate(() => { const seed = document.querySelector('#custom-seed'); seed.blur(); seed.value = ''; seed.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.ok(await p.evaluate(() => document.activeElement.id !== 'custom-seed'));
    assert.deepEqual(await boxes(p, footer), beforeInput);
    await p.evaluate(() => { document.querySelector('.portal-body').scrollTop = 0; });
    assert.equal(await text(p, '[data-lab-toggle]'), locale === 'zh-CN' ? '卡牌手感试验场 · 关闭' : 'Card Lab · Off');
    assert.equal(await p.evaluate(() => {
      const form = document.querySelector('.portal-custom-form'), drawer = form.querySelector('.lab-drawer');
      const layers = drawer.previousElementSibling, mix = layers.previousElementSibling;
      if (!layers.matches('.sandbox-layers')) return false;
      return !drawer.open && mix.matches('.sandbox-mix') && mix.previousElementSibling.matches('.custom-fields') &&
        mix.querySelector('[data-mix-setting="enabled"]').getAttribute('aria-pressed') === 'false' &&
        drawer.nextElementSibling.matches('.sandbox-picker');
    }), true);
    await snap('08-sandbox-default');
    await click(p, 'use-f21-0');
    assert.equal(await pHas(p, `${control('start-custom')}:disabled`), true);
    assert.match(await text(p, '#setup-refusal'), locale === 'zh-CN' ? /普通战斗.*首领/ : /Normal.*Boss/);
    assert.equal(await p.evaluate(() => document.querySelector('.portal-footer').getBoundingClientRect().bottom), h);
    await snap('09-sandbox-peaceful-refused'); await untouched(p);
    await load(injured, customFight, sandbox, '.portal-resume');
    await snap('10-portal-custom-resume');
    await load(injured, '{invalid', sandbox, '.portal-shell');
    await focus(p, control('start-custom')); await click(p, 'start-custom'); await waitModal(p);
    await snap('11-portal-custom-corrupt-replace'); await closeModal(p); await assertFocus(p, 'start-custom'); await untouched(p);
    await load(injured, customFight, 'custom.html', '.bands[data-phase="combat"]');
    const tile = card(mainStrike.id), hit = target(mainTarget), from = await point(p, tile), to = await point(p, hit);
    const elements = '.bands button, [data-testid="stage"], [data-testid="tray-toolbar"], .hud, .worlds-forecast';
    const idle = await boxes(p, elements);
    await touch(p, 'touchStart', from); await touch(p, 'touchMove', { ...from, y: from.y - 35 }); await touch(p, 'touchMove', to);
    await p.until(() => document.querySelector('.targeting-arrow').style.visibility === 'visible');
    assert.deepEqual(await boxes(p, elements), idle, 'raw pre-release hit rectangle delta must equal 0.00px');
    assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.targeting-arrow .arrow-curve')).stroke), 'rgb(255, 219, 133)');
    await snap('12-custom-combat-arrow'); await touch(p, 'touchCancel'); await untouched(p);
    await abandonDialog(p, locale); await snap('13-custom-abandon-confirm');
    await p.key('Escape'); await assertFocus(p, 'abandon'); await untouched(p);
    await click(p, 'abandon'); await click(p, 'confirm-custom');
    await waitReceipt(p, dispatchCustom(customFight, ['abandon']), locale); await snap('14-camp-after-terminal');
    assert.deepEqual((await writes(p)).filter(([store]) => store === 'storage'), [['storage', 'setItem', CUSTOM_SAVE_KEY]]);
    await clearAudit(p);
    await click(p, 'camp-returns'); await waitModal(p);
    assert.ok(await pHas(p, '[data-returns-group="story"]')); assert.ok(await pHas(p, '[data-returns-group="custom"][data-return-highlight]'));
    assert.doesNotMatch(await text(p, '[data-returns-group="custom"]'), /Vault|deposit|仓库|入库/i);
    await snap('15-returns-sheet'); await untouched(p);
    await load(storyFight, null, 'worlds.html', '.bands[data-phase="combat"]');
    await settings(p);
    assert.equal(await text(p, `${modal} ${control('hamlet-recall')}`), t('recallStory'));
    assert.equal(await text(p, `${modal} ${control('suspend-story')}`), t('suspendStory'));
    assert.equal(await pHas(p, `${modal} a[href]`), false);
    await snap('16-story-combat-settings'); await untouched(p);
    assert.equal(captured, 17);
  }
}

const server = await portalOrigin();
const browser = await openChromium(binary, { url: server.url });
const audit = [];
try {
  const a = browser;
  watchHosts(a, audit); await instrument(a);
  await open(a, 'worlds.html#camp', campSelector, '/');
  if (!auditOnly) {
    const b = await a.newPage();
    watchHosts(b, audit); await instrument(b);
    await a.command('Page.bringToFront');
    for (const prefix of mounts) {
      // Distinguish entry script behavior from the destination document.
      for (const path of [prefix, prefix + 'index.html']) {
        await a.command('Emulation.setScriptExecutionDisabled', { value: true });
        await navigate(a, path);
        await a.until(() => !!document.querySelector('noscript a[href="./worlds.html#camp"]'));
        await a.command('Emulation.setScriptExecutionDisabled', { value: false });
        await a.tap('noscript a');
        await a.until(p => location.pathname === p && location.hash === '#camp', prefix + 'worlds.html');
      }
      // Direct Sandbox entry still owns its own source allowlist at each mount.
      await seed(a, null, null, 'zh-CN');
      await open(a, sandbox, '.sandbox-entry', prefix);
      await assertSandbox(a, 'zh-CN'); await untouched(a);
      await ownerPath(a, 'no-traveler', null, prefix, 'zh-CN');
      await ownerPath(a, 'ready', chronicle, prefix, 'zh-CN');
      await ownerPath(a, 'away', storyFight, prefix, 'zh-CN');
    }
    console.log('Portal: owner path verified at both mounts for all three Story identities.');
    await open(b, 'worlds.html#camp', campSelector);
    await endings(a); await suspend(a);
    console.log('Portal: all five terminal edges, reload, read-only suspension and receipt validation verified.');
    await races(a, b);
    await reentry(a, b);
    console.log('Portal: real two-tab first-create, replace, abandon vs play, independent Story/Custom commits and post-setItem abort verified.');
    await b.closePage();
    for (const prefix of ['/', '/sgstory']) {
      for (const doc of ['index.html', 'worlds.html', 'custom.html']) {
        const start = prefix === '/' ? '/' : prefix + '/';
        assert.ok(audit.some(request => request.from === start + doc && request.prefix === prefix));
      }
    }
    assert.deepEqual(b.errors, []);
  }
  await matrix(a);
  assert.ok(server.requests.every(request => request.method === 'GET'));
  assert.deepEqual(a.errors, []);
  if (dir) {
    assert.equal(pngs.length, sizes.length * locales.length * auditStates.size);
    await writeFile(await artifact('paths.txt'), `${run('git', 'log', '-1', '--format=HEAD %H%nTree %T%nCommit %s')}\n` +
      `Checkout: ${checkout}\nBrowser: ${run(binary, '--version')}\n` +
      `FONTCONFIG_FILE: ${process.env.FONTCONFIG_FILE ?? '(default)'}\n` +
      `Sans-serif (en): ${run('fc-match', 'sans-serif')}\nSans-serif (zh-CN): ${run('fc-match', 'sans-serif:lang=zh-cn')}\n` +
      `Georgia/serif (en): ${run('fc-match', 'Georgia,serif')}\nGeorgia/serif (zh-CN): ${run('fc-match', 'Georgia,serif:lang=zh-cn')}\n` +
      `Viewports: ${sizes.map(size => size.join('x')).join(', ')}; locales: ${locales.join(', ')}\n` + pngs.join('\n') + '\n');
  }
  console.log(`Portal: ${auditOnly ? 18 : 102} geometry states${dir ? ' / 18 PNGs' : ''}; ${audit.length} allowlisted requests, ${server.requests.length} HTTP GETs, no Chromium errors (${((performance.now() - clock) / 1000).toFixed(2)}s).`);
} finally { await browser.close(); await server.close(); }
