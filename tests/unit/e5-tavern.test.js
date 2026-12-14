import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createTavernRules, tavernRules } from '../../src/engine/tavern.js';
import { ARCHIVED_TAVERN_TABLES, TAVERN_TABLES } from '../../src/worlds/tavern-tables.js';
import { entryKeys } from '../../src/ui/release-schema.js';
import { TAVERN_KEY, tavernCodec } from '../../src/ui/tavern-storage.js';
import { claim } from '../fixtures/pantheon-cup.js';
import { advance, openCup, table } from '../fixtures/tavern.js';
import { harness } from './tavern-mount.test.js';

const archives = createTavernRules([...TAVERN_TABLES, ...ARCHIVED_TAVERN_TABLES]);
const turn = () => new Promise(resolve => setImmediate(resolve));
const state = h => tavernCodec.decode(h.data.get(TAVERN_KEY)).run.state;
const route = hash => ({ mode: 'tavern', hash, routeKey: hash || 'entry' });
const forbidden = ['worlds.v1', 'worlds.v2', 'custom.v1', 'custom.v2', 'kiln.v1', 'run.v1'].map(k => 'sgstory.' + k);

test('Tavern has one lazy cinema entry and no direct M0 imports', async () => {
  const source = await readFile(new URL('../../src/ui/tavern-app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /pantheon-(art|audio|fx)\.js|from ['"].*table-cinema/);
  assert.match(source, /import\('\.\/table-cinema\.js'\)/);
});

test('three idle rows, modal coverage, no preference or table writes before confirm and direct Dig', async t => {
  const h = harness(t), covers = [], imports = [];
  for (const key of forbidden) h.data.set(key, 'foreign');
  const host = await h.mount({ contextRails: { setModal: value => covers.push(value) },
    loadCinema: () => imports.push('cinema') });
  assert.equal(h.page.innerHTML.match(/class="tavern-row"/g).length, 3);
  assert.doesNotMatch(h.page.innerHTML, /aria-disabled="true"|practice-warrior|job-confirm/);
  for (const id of ['settings', 'rules-2', 'tavern-record', 'play-1', 'play-2']) {
    h.click(id);
    assert.equal(h.root.dataset.lifeState, 'covered');
    assert.equal(host.canLeave(), false);
    if (id.startsWith('play')) {
      h.click('job-rogue');
      assert.match(h.modal.innerHTML, /data-control="job-confirm"[^>]*data-job="rogue"/);
      h.click('job-back');
    } else h.click('tavern-close');
    assert.equal(h.root.dataset.lifeState, 'active');
  }
  assert.deepEqual(covers, Array(5).fill([true, false]).flat());
  assert.deepEqual(h.writes, []);
  h.click('play-3');
  h.click('play-3');
  await turn();
  assert.equal(h.modal.open, false);
  assert.equal(state(h).active.practiceJobId, 'warrior');
  assert.equal(state(h).active.gameId, 'dwarven-vein-dig/2');
  assert.deepEqual(h.writes, [TAVERN_KEY]);
  assert.deepEqual(h.audio, []);
  assert.deepEqual(imports, []);
  for (const key of forbidden) h.win.emit('storage', { key });
  assert.deepEqual(h.log.filter(key => forbidden.includes(key)), []);
  host.dispose();
  h.clean();
});

for (const order of [1, 2]) test('row ' + order + ' confirms the selected job just once', async t => {
  const h = harness(t);
  const host = await h.mount();
  h.click('play-' + order);
  h.click('job-rogue');
  h.click('job-confirm');
  h.click('job-confirm');
  await turn();
  assert.equal(state(h).active.gameId, TAVERN_TABLES[order - 1].gameId);
  assert.equal(state(h).active.practiceJobId, 'rogue');
  assert.deepEqual(h.writes, [TAVERN_KEY]);
  host.dispose();
  h.clean();
});

for (const { gameId, order } of ARCHIVED_TAVERN_TABLES) test(gameId + ' resumes in place and reopens the current version', async t => {
  const h = harness(t), packages = [], cinema = [];
  const initial = archives.open(null, table(gameId, 16, 'rogue'));
  h.data.set(TAVERN_KEY, tavernCodec.encode(initial));
  const host = await h.mount({ release: { offline: { setRun: keys => packages.push(keys) } },
    loadCinema: () => cinema.push('loaded') });
  assert.equal(h.page.innerHTML.match(/class="tavern-row"/g).length, 3);
  assert.match(h.page.innerHTML, /tavern-row-legacy/);
  assert.match(h.page.innerHTML, /Rogue/);
  assert.deepEqual(packages.at(-1), ['tavern', 'tavern-lobby', order === 2 ? 'table-cup-v1' : 'table-dig-v1']);
  h.click('play-1');
  assert.equal(h.modal.open, false);
  h.click('play-' + order);
  await turn();
  const prefix = order === 2 ? 'cup' : 'dig';
  assert.ok(h.page.innerHTML.includes('data-testid="' + prefix + '-table"'));
  await host.refresh(route('#table'));
  assert.match(h.page.innerHTML, /Rogue/);
  await host.refresh(route(''));
  h.click('leave-' + order);
  assert.deepEqual(h.writes, []);
  h.click('tavern-confirm-leave');
  await turn();
  assert.deepEqual(state(h), advance(initial, ['mg-forfeit']));
  await host.refresh(route('#receipt'));
  assert.ok(h.page.innerHTML.includes('data-testid="' + prefix + '-receipt"'));
  assert.deepEqual(cinema, []);
  assert.deepEqual(h.audio, []);
  h.click(prefix + '-again');
  if (order === 2) {
    assert.match(h.modal.innerHTML, /job-confirm/);
    h.click('job-confirm');
  }
  await turn();
  assert.equal(state(h).active.gameId, TAVERN_TABLES[order - 1].gameId);
  host.dispose();
  h.clean();
});

test('archived Classic claim saves exactly one receipt with its original job and recap', async t => {
  const h = harness(t);
  const start = archives.open(null, table('kiln-cup-duel/1', 6, 'rogue'));
  const initial = advance(start, ...Array.from({ length: 5 }, () => ['mg-drink', 'keeper']));
  h.data.set(TAVERN_KEY, tavernCodec.encode(initial));
  const host = await h.mount({ route: route('#table') });
  assert.match(h.page.innerHTML, /cup-gold/);
  h.click('cup-gold');
  h.click('cup-gold');
  await turn();
  assert.deepEqual(state(h), advance(initial, ['mg-claim', 'gold']));
  assert.match(h.page.innerHTML, /cup-toggle-recap/);
  assert.match(h.page.innerHTML, /Rogue/);
  assert.deepEqual(h.writes, [TAVERN_KEY]);
  assert.deepEqual(h.audio, []);
  host.dispose();
  h.clean();
});

test('unscored replay never enters the coordinator or publishes context and is discarded on exit or invalidation', async t => {
  const h = harness(t);
  const raw = tavernCodec.encode(advance(tavernRules.open(null, table()), ['mg-forfeit']));
  h.data.set(TAVERN_KEY, raw);
  const host = await h.mount();
  for (const mode of ['exit', 'navigation', 'storage', 'pagehide']) {
    await host.refresh(route(''));
    const reads = h.log.length, contexts = h.contexts.length;
    h.click('tavern-record');
    assert.match(h.modal.innerHTML, /Retry this table/);
    h.click('tavern-retry');
    assert.match(h.page.innerHTML, /复盘 · 不计分 \/ Replay · Unscored/);
    assert.equal(host.safeForUpdate(), false);
    h.click('mg-coal');
    h.click('mg-forfeit');
    h.click('forge-confirm-leave');
    assert.match(h.page.innerHTML, /0 kept/);
    assert.equal(h.log.length, reads);
    assert.equal(h.contexts.length, contexts);
    if (mode === 'exit') h.click('tavern-exit-retry');
    if (mode === 'navigation') await host.refresh(route('#receipt'));
    if (mode === 'storage') h.win.emit('storage', { key: TAVERN_KEY });
    if (mode === 'pagehide') {
      h.win.emit('pagehide', { persisted: true });
      h.win.emit('pageshow', { persisted: true });
      await host.refresh(route(''), { persisted: true });
    }
    await turn();
    assert.doesNotMatch(h.page.innerHTML, /Unscored|tavern-exit-retry/);
    assert.equal(h.data.get(TAVERN_KEY), raw);
    assert.deepEqual(h.writes, []);
  }
  host.dispose();
  h.clean();
});

test('Records shows Cup bests once, keeps tolerance and opens Retry without cinema', async t => {
  const h = harness(t), imports = [];
  const won = advance(openCup(claim), ['mg-claim', 'gold']);
  h.data.set(TAVERN_KEY, tavernCodec.encode(won));
  const host = await h.mount({ loadCinema: () => imports.push('cinema') });
  h.click('tavern-record');
  assert.equal(h.modal.innerHTML.match(/18G/g)?.length, 1);
  assert.equal(h.modal.innerHTML.match(/\+7/g)?.length, 1);
  assert.match(h.modal.innerHTML, /Tolerance Lv0 · 8\/100 XP/);
  assert.match(h.modal.innerHTML, /Saboteur Duel/);
  assert.match(h.modal.innerHTML, /data-control="tavern-last"/);
  h.click('tavern-retry');
  await turn();
  assert.match(h.page.innerHTML, /tavern-exit-retry/);
  assert.deepEqual(imports, []);
  host.dispose();
  h.clean();
});

test('Resume paints the saved Cup immediately and repaints after settings without a write', async t => {
  const h = harness(t), paints = [];
  const initial = openCup({ seed: 499 });
  h.data.set(TAVERN_KEY, tavernCodec.encode(initial));
  let loads = 0;
  const host = await h.mount({ loadCinema: async () => {
    loads++;
    return { mountCinemaArt: (_, view) => paints.push(view.phase) };
  } });
  h.click('tavern-record');
  h.click('tavern-resume');
  await turn();
  assert.equal(loads, 0);
  assert.equal(h.modal.open, true);
  h.click('tavern-close');
  h.click('tavern-resume');
  await turn();
  assert.deepEqual(paints, ['tray']);
  h.click('settings');
  h.click('tavern-close');
  await turn();
  assert.deepEqual(paints, ['tray', 'tray']);
  assert.deepEqual(h.writes, []);
  host.dispose();
  h.clean();
});

test('missing cinema falls back to playable Cup and preserves the exact saved commands', async t => {
  const h = harness(t), initial = openCup({ seed: 499 });
  h.data.set(TAVERN_KEY, tavernCodec.encode(initial));
  let loads = 0;
  const host = await h.mount({ route: route('#table'), loadCinema: async () => {
    loads++;
    throw new Error('offline');
  } });
  await turn();
  assert.equal(loads, 1);
  assert.doesNotMatch(h.page.innerHTML, /data-cinema/);
  h.click('pantheon-lock');
  await turn();
  assert.deepEqual(state(h), advance(initial, ['mg-cup-lock']));
  h.click('pantheon-leave');
  h.click('pantheon-confirm-leave');
  await turn();
  assert.deepEqual(state(h), advance(initial, ['mg-cup-lock'], ['mg-forfeit']));
  assert.equal(loads, 1);
  host.dispose();
  h.clean();
});

test('Settings keeps cinema separate and only downloads the selected table with the lobby on request', async t => {
  const h = harness(t), requests = [], messages = [];
  const buildId = 'a'.repeat(40) + '-' + 'b'.repeat(64);
  const root = 'r/' + buildId + '/';
  const assets = {}, entries = {};
  const add = (id, path, imports = []) => {
    assets[id] = { url: root + path, imports, bytes: 10, sha256: 'c'.repeat(64) };
  };
  add('worker', 'worker.js');
  add('pwa', 'manifest.webmanifest');
  const keys = ['table-forge-overheat', 'table-kiln-cup-duel', 'table-dwarven-vein-dig', 'table-cup-cinema'];
  for (const key of [...entryKeys, 'story-quick', 'story-current', 'story-legacy', 'sandbox-editor', 'tavern-lobby', ...keys]) {
    const deps = entryKeys.includes(key) ? ['worker', 'pwa'] : [];
    add(key, deps.length ? key + '.html' : 'js/' + key + '-X.js', deps);
    entries[key] = { entry: key, critical: [key, ...deps], optional: [] };
  }
  const manifest = JSON.stringify({ schema: 'assets/1', buildId, entries, assets });
  const manifestSha256 = createHash('sha256').update(manifest).digest('hex');
  const version = JSON.stringify({ schema: 'release/1', buildId, manifestSha256,
    manifestUrl: root + 'assets.' + manifestSha256 + '.json' });
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    return new Response(url.endsWith('version.json') ? version : manifest, { headers: { 'Content-Type': 'application/json' } });
  });
  const base = 'https://game.test/';
  const controller = {
    scriptURL: base + 'sw.js',
    postMessage(message, [port]) {
      messages.push([message.op, message.packageKeys]);
      port.postMessage({ ...message, ok: true, controlled: true, verifiedCount: 1, expectedCount: 1 });
    },
  };
  const serviceWorker = Object.assign(new EventTarget(), { controller,
    register: async () => ({ scope: base, active: controller }) });
  h.win.location = new URL(base + 'tavern.html');
  h.win.navigator = { serviceWorker };
  let offered;
  const run = ['tavern', 'tavern-lobby'];
  const release = {
    panelModel({ tables }) { offered = tables.map(row => row.key); },
    // Match the launcher's single-key adapter. The host must issue a
    // joint transaction without promoting it to run-wide availability.
    offline: { packageKeys: run, table: key => ({ packageKeys: [key] }) },
  };
  const host = await h.mount({ pin: { buildId, base }, release });
  h.click('settings');
  assert.deepEqual(offered, keys);
  assert.deepEqual(requests, []);
  assert.deepEqual(messages, []);
  const done = Promise.withResolvers();
  const target = { dataset: { releaseValue: keys[1] }, closest: () => target,
    set textContent(text) { if (text !== 'Downloading') done.resolve(text); } };
  const click = () => h.modal.emit('click', { target, stopImmediatePropagation() {} });
  click();
  click();
  assert.equal(await done.promise, 'Downloaded');
  assert.deepEqual(messages, [['PIN', run], ['VERIFY', run],
    ['PREPARE', ['tavern-lobby', keys[1]]], ['VERIFY', ['tavern-lobby', keys[1]]]]);
  host.dispose();
  h.clean();
});
