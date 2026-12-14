import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import * as api from '../../src/engine/arc-run.js';
import { makeArcJournal } from '../../src/engine/arc-journal.js';
import { createSandboxRun, dispatchCustom } from '../../src/engine/custom-run.js';
import { G2c } from '../../src/engine/cup-version.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { SABOTEUR_DIG_PRINTING } from '../../src/worlds/minigame-printings.js';
import { digDelta, digDirections, digPreview, digTile, planDigTransition } from '../../src/ui/dig-stage.js';
import { CUSTOM_SAVE_KEY, customCodec } from '../../src/ui/custom-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { TAVERN_KEY, tavernCodec } from '../../src/ui/tavern-storage.js';
import { towerEnvelopeFor, WORLDS_SAVE_KEY as STORY } from '../../src/ui/tower-storage.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';
import { action, click, control, end, keyV2, readStory, ready, verifyStoryWrite, visible } from '../fixtures/arc-journeys.mjs';
import { simulateMining } from '../fixtures/saboteur-policy.js';
import { holdAdmission } from './r3-races.mjs';

const gameId = 'dwarven-vein-dig/2';
const key = 'f21-2/kiln:2:6:0/' + gameId;
const first = 'kiln:2:7:0', second = 'kiln:2:9:0';
const gold = [
  ['mg-place', 0, 8, 0], ['mg-survey', 2, 11], ['mg-place', 1, 9, 0],
  ['mg-blast', 0, 10], ['mg-survey', 2, 5], ['mg-place', 2, 10, 3], ['mg-place', 0, 16, 0],
];
const collapse = [gold[0], gold[2]];
const table = '[data-testid="dig-table"]';
const cell = i => `[data-cell="${i}"]`;
const dig = id => control('dig-' + id);
const choice = id => `[data-arc-choice-key="${id}"]`;
const pickButton = pick => choice('deploy/-/' + pick);
const door = choice('select-node/' + first + '/-');
const badge = '[data-deployment],[data-arc-deployment],[data-arc-deploy],.deployment-badge,.deployment';
const deployment = badge + ',[data-arc-stage="deploy"],[data-arc-choice-key^="deploy/"]';
const raw = (p, k) => p.evaluate(k => localStorage.getItem(k), k);
const body = p => p.evaluate(() => document.body.innerText);
const wait = (p, selector) => ready(p, selector).catch(async error => {
  throw new Error(selector + ' ' + (await body(p)).slice(0, 380), { cause: error });
});
const press = async (p, selector) => {
  await wait(p, selector);
  // Leave the cell with the mouse button up so the preview is not cancelled as a drag.
  await p.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  await click(p, selector);
};
const settle = p => p.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))));
const read = path => readFile(new URL(path, import.meta.url), 'utf8');

// Only the unintegrated B2 source checkout may run without N/A1/T2/W3.
// Missing controls on a candidate must fail, even when the whole view is absent.
async function fixtureOnly(opts) {
  if (opts.caseId !== 'mining' || opts.root) return false;
  const pins = {
    'dwarven-dig-view': '1d6eb04ddee8b621a36278fed1c97ba4d330fb40df572a523808bd4fe17fc491',
    'worlds-app': 'dcbbdf146fc9a9c696c31e8caab2c2f26a5f504b3b6ebab077f912d4851bf3de',
    'tavern-app': 'f867ce1bc7545a938d170d6ea91bb771dd0496a0ad231426100ff00fc1a9c13f',
  };
  for (const [name, pin] of Object.entries(pins))
    if (createHash('sha256').update(await read('../../src/ui/' + name + '.js')).digest('hex') !== pin) return false;
  return true;
}

function opening(seed) {
  return tavernRules.open(null, { tableId: 'a'.repeat(32), gameId, seed, practiceJobId: 'warrior',
    practiceRules: 'starter/1', commands: [] });
}

function trace(seed, commands) {
  let state = opening(seed);
  return commands.map(command => {
    const before = tavernRules.replay(state.active).scene.view;
    state = tavernRules.advance(state, command);
    const { receipt, scene } = tavernRules.replay(state.active ?? state.last);
    const after = receipt ?? scene.view;
    const delta = digDelta(before, command, after);
    const cues = planDigTransition(delta).cues.map(c => c.id);
    return { command, before, after, delta, cues, state };
  });
}

function checkMiss({ delta, cues }, card, reason) {
  assert.deepEqual(delta.enemy, { card, reason });
  assert.deepEqual([delta.broken, delta.unlit, cues], [[], [], ['dig.join']]);
}

function checkFixtures() {
  const path = trace(0, gold), cut = trace(5, collapse)[1];
  checkMiss(path[0], 'rockfall', 'no-target');
  checkMiss(path[5], 'stumble', 'stumble');
  assert.deepEqual(path[2].delta.enemy, { card: 'dead-end', cell: 10, rot: 3 });
  assert.deepEqual(path[2].cues, ['dig.join', 'dig.plug']);
  for (const i of [1, 3, 4]) {
    assert.deepEqual(path[i].before.saboteur, path[i].after.saboteur);
    assert.equal(path[i].delta.enemy, null);
  }
  assert.equal(path[1].after.cells[11].vein, 'cave-in');
  assert.deepEqual(path[4].after.cells[17], { kind: 'goal', vein: 'gold-vein', deduced: true });
  const legal = path[5].before.targets[2].flatMap((cells, rot) => cells.includes(10) ? [rot] : []);
  assert.deepEqual(legal, [0, 2, 3]);
  assert.equal(path[5].after.cells[10].mask, 13);
  assert.deepEqual(path[6].delta.goal, { cell: 17, outcome: 'gold-vein' });
  assert.deepEqual([path[6].after.gold, path[6].delta.enemy], [22, null]);
  assert.deepEqual(cut.delta, { joined: [9], enemy: { card: 'rockfall', cell: 8 },
    broken: [8], unlit: [8, 9], goal: null });
  assert.deepEqual(cut.after.cells[9], { kind: 'tunnel', mask: 10, connected: false });
  assert.match(digTile(cut.after.cells[8], 8, cut), /data-removed="true".*dig-stage-rim/s);
  assert.throws(() => checkMiss({ ...path[0], cues: ['dig.join', 'dig.collapse'] }, 'rockfall', 'no-target'), assert.AssertionError);
  assert.throws(() => trace(0, [...gold.slice(0, 5), ['mg-place', 2, 10, 1]]), /Invalid Tavern command/);
}

function noCinema(urls) {
  assert.deepEqual(urls.filter(url => /\/art\/pantheon\/|\/(?:pantheon-(?:art|fx|audio)|table-cinema)\b/.test(url)), []);
}

async function releaseAssets(h, root) {
  const site = await h.graph(root);
  const common = new Set(Object.entries(site.entries).filter(([key]) => key !== 'table-cup-cinema')
    .flatMap(([, entry]) => entry.critical));
  const cinema = site.entries['table-cup-cinema'].critical.filter(id => !common.has(id)).map(id => site.assets[id].url);
  assert.ok(cinema.length);
  // Locate the play function before its muted-page guard, even with minified names.
  for (const id of site.entries['tavern-lobby'].critical) {
    const { url } = site.assets[id];
    if (!url.endsWith('.js')) continue;
    const source = await readFile(join(root, url), 'utf8');
    const guard = /\}\s*=\s*\{\}\)\s*\{\s*(?=if\s*\([^)]*\.audible\b[^)]*\))/.exec(source);
    if (!guard || !source.includes('bell-overkill')) continue;
    const lines = source.slice(0, guard.index + guard[0].length).split('\n');
    return { cinema, url, lineNumber: lines.length - 1, columnNumber: lines.at(-1).length };
  }
  assert.fail('Missing compiled audio bus');
}

// Observe calls at the audio bus boundary without substituting a player or
// changing the application module. The condition records the cue and never pauses.
async function observeCues(p, release, prefix) {
  let location;
  if (release) {
    const { url, lineNumber, columnNumber } = release;
    location = { url: new URL(prefix + url, p.url).href, lineNumber, columnNumber };
  } else {
    const source = await read('../../src/ui/audio-bus.js');
    const start = source.indexOf('function play(id,');
    const line = source.indexOf('} = {}) {', start);
    assert.ok(start >= 0 && line > start);
    location = { urlRegex: '/audio-bus\\.js$', lineNumber: source.slice(0, line).split('\n').length };
  }
  await p.command('Debugger.enable');
  await p.command('Debugger.setBreakpointByUrl', {
    ...location,
    condition: 'String(arguments[0]).startsWith("dig.") && (globalThis.miningCues ??= []).push(arguments[0]) && false',
  });
}

const cues = p => p.evaluate(() => globalThis.miningCues ?? []);
async function page(h, browser, prefix, locale, fixture, release) {
  const p = await browser.newPage();
  await h.configure(p, { width: 390, height: 844, locale });
  const store = await h.monitor(p);
  const ledger = release ? null : await h.sourceLedger(p, prefix);
  const urls = [];
  p.on('Network.requestWillBeSent', e => urls.push(e.request.url));
  await observeCues(p, release, prefix);
  async function go(path) {
    await p.evaluate(() => { window.leaving = true; });
    await p.command('Page.navigate', { url: new URL(prefix + path, p.url).href });
    await p.until(() => !window.leaving);
  }
  async function load(path, entries, selector) {
    await go('classic.html');
    await wait(p, '.hud');
    await p.evaluate((entries, localeKey, locale, slots) => {
      for (const k of Object.keys(localStorage))
        if (slots.some(slot => k === slot || k.startsWith(slot + '.'))) localStorage.removeItem(k);
      for (const [k, value] of entries) localStorage.setItem(k, value);
      localStorage.setItem(localeKey, locale);
    }, entries, LOCALE_KEY, locale, h.slots);
    p.since = store.writes.length;
    await go(path);
    await wait(p, selector);
    assert.equal(await p.evaluate(() => document.documentElement.lang), locale);
  }
  async function finish() {
    try {
      noCinema(urls);
      if (release) {
        assert.ok(urls.some(url => url.endsWith(prefix + release.url)));
        assert.deepEqual(urls.filter(url => release.cinema.includes(new URL(url).pathname.slice(prefix.length))), []);
      } else assert.ok(ledger.count() > 0);
      assert.deepEqual(p.errors, []);
    } finally { await p.closePage(); }
  }
  return Object.assign(p, { store, go, load, finish, locale, fixture });
}

async function noWrites(p, task) {
  const before = await p.store.snapshot(), start = p.store.writes.length;
  await task();
  await settle(p);
  assert.deepEqual(await p.store.snapshot(), before);
  assert.deepEqual(p.store.writes.slice(start).map(w => w.key), []);
}

async function noDeployment(p) {
  assert.equal(await visible(p, deployment), false);
  assert.ok(!(await cues(p)).includes('dig.deploy'));
}

async function lock(p, command, locked) {
  const [verb, slot, target, rot] = command;
  await press(p, dig('slot-' + slot));
  if (!locked) for (let i = 0; i < rot; i++) await press(p, dig('rotate'));
  if (target === 10 && verb === 'mg-place') {
    const point = await p.evaluate(sel => {
      const el = document.querySelector(sel);
      el.scrollIntoView({ block: 'center' });
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    }, cell(10));
    await p.command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await wait(p, cell(10) + ' .dig-stage-preview');
    await p.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
    await p.evaluate(sel => document.querySelector(sel).focus(), cell(9));
    await p.key('ArrowRight', 39);
    await p.until(() => document.activeElement.dataset.cell === '10');
    await wait(p, cell(10) + ' .dig-stage-preview');
    if (locked) {
      await p.key('Enter');
      for (const mask of [14, 13]) {
        await press(p, dig('rotate'));
        assert.ok((await body(p)).includes(digDirections(mask, p.locale === 'en' ? 'en' : 'zh')));
      }
    } else {
      await p.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: 'center' }), cell(10));
      await p.tap(cell(10));
    }
    await wait(p, cell(10) + ' .dig-stage-preview');
    assert.deepEqual(await p.evaluate(() => {
      const preview = document.querySelector('[data-cell="10"] .dig-stage-preview path');
      return [preview.getAttribute('d'), getComputedStyle(preview).strokeDasharray !== 'none'];
    }), ['M32 32V0 M32 32V64 M32 32H0', true]);
    assert.ok((await body(p)).includes(digDirections(13, p.locale === 'en' ? 'en' : 'zh')));
  } else await press(p, cell(target));
  await wait(p, dig('confirm'));
  if (verb !== 'mg-place') assert.ok((await body(p)).includes(
    p.locale === 'en' ? 'No counterattack this turn' : '本次不会反击'));
  if (target === 9) {
    assert.ok(await visible(p, dig('rotate') + ':is(:disabled,[aria-disabled=true])'));
    assert.match(await body(p), p.locale === 'en' ? /only one|single|one (?:valid|legal)/i : /唯一|仅有?一|只有?一/);
  }
}

async function previewRejections(p) {
  await noWrites(p, async () => {
    await press(p, dig('slot-2'));
    await press(p, cell(16));
    assert.ok((await body(p)).includes(p.locale === 'en' ? 'No orientation connects and matches here' : '无朝向可匹配并连通入口'));
    assert.equal(await visible(p, '.dig-stage-preview'), false);
    assert.equal(await visible(p, dig('confirm') + ':enabled:not([aria-disabled=true])'), false);
    await p.key('Escape');
    await lock(p, gold[5], false);
    await p.evaluate(sel => { window.oldConfirm = document.querySelector(sel); }, dig('confirm'));
    await p.key('Escape');
    assert.equal(await visible(p, '.dig-stage-preview'), false);
    await p.evaluate(() => window.oldConfirm.click());
    await lock(p, gold[5], false);
    await press(p, dig('cancel'));
    assert.equal(await visible(p, '.dig-stage-preview'), false);
  });
}

async function stage(p, step) {
  const { delta, after, command } = step;
  if (command[0] === 'mg-survey') {
    await wait(p, cell(command[2]) + `[data-vein="${after.cells[command[2]].vein}"]`);
    if (command[2] === 5) await wait(p, cell(17) + '[data-deduced][data-vein="gold-vein"]');
  }
  if (after.outcome) {
    assert.match(await body(p), /22/);
    return;
  }
  if (delta.enemy?.reason) {
    await wait(p, '.dig-stage-recap');
    assert.match(await body(p), delta.enemy.reason === 'stumble' ? /Stumble|失手/i : /No legal target|无合法目标/i);
    assert.equal(await visible(p, '[data-removed=true],.dig-stage-impact,[data-dark=true]'), false);
  }
  if (delta.enemy?.card === 'dead-end') {
    await wait(p, cell(10) + '[data-kind="dead-end"] .dig-stage-tile .dig-stage-impact');
    assert.equal(after.cells[10].mask, 8);
  }
  if (delta.unlit.length) {
    await wait(p, cell(8) + '[data-kind="empty"] [data-removed=true] .dig-stage-rim');
    await wait(p, cell(8) + ' .dig-stage-tile .dig-stage-impact path[stroke-width="6"]');
    await wait(p, cell(9) + '[data-connected=false] [data-dark=true] .dig-stage-track');
    assert.match(await p.evaluate(() => document.querySelector('.dig-stage-recap')?.textContent), /C2.*D2/s);
    assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector(
      '[data-cell="8"] .dig-stage-rim')).strokeDasharray !== 'none'), true);
    assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector(
      '[data-cell="9"] .dig-stage-light')).opacity), '0');
  }
}

async function mine(p, seed, commands, start = 0) {
  const steps = trace(seed, commands);
  // W0 Tavern eagerly imports cinema. Keep its fixture on the driver page
  // until T2 lands, and exercise the real D projection against Chrome's DOM.
  if (p.fixture) {
    await p.go('classic.html');
    await wait(p, '.hud');
    await noWrites(p, async () => {
      const markup = digPreview(13);
      assert.equal(await p.evaluate(html => new DOMParser().parseFromString(html, 'text/html')
        .querySelector('.dig-stage-preview path').getAttribute('d'), markup), 'M32 32V0 M32 32V64 M32 32H0');
    });
    const accepted = [];
    for (const { command, before, delta, after, state } of steps.slice(start)) {
      const markup = after.cells?.map((tile, i) => digTile(tile, i, { before, delta })).join('') ?? '';
      const index = p.store.writes.length;
      const removed = await p.evaluate((html, k, bytes) => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        localStorage.setItem(k, bytes);
        return doc.querySelectorAll('[data-removed=true]').length;
      }, markup, TAVERN_KEY, tavernCodec.encode(state));
      assert.equal(removed, delta.enemy?.card === 'dead-end' ? 0 : delta.broken.length);
      assert.equal(p.store.count(TAVERN_KEY, index), 1);
      const saved = tavernCodec.decode(await raw(p, TAVERN_KEY)).run.state;
      assert.deepEqual(saved, state);
      accepted.push((saved.active ?? saved.last).commands.at(-1));
      assert.deepEqual(accepted.at(-1), command);
    }
    return accepted;
  }
  await p.load('tavern.html#table', [[TAVERN_KEY, tavernCodec.encode(start ? steps[start - 1].state : opening(seed))]], table);
  const accepted = [];
  for (const step of steps.slice(start)) {
    const { command, state } = step;
    const index = p.store.writes.length, soundStart = (await cues(p)).length;
    if (command[3] === 3 && !start) await previewRejections(p);
    await noWrites(p, () => lock(p, command, start > 0));
    await press(p, dig('confirm'));
    await p.until((k, rev) => JSON.parse(JSON.parse(localStorage.getItem(k)).snapshot).revision === rev &&
      !document.querySelector('[data-pending],[data-save-pending]'), TAVERN_KEY, state.revision);
    await wait(p, state.active ? table : '[data-outcome="gold-vein"]');
    const actual = tavernCodec.decode(await raw(p, TAVERN_KEY)).run.state;
    assert.deepEqual(actual, state);
    accepted.push((actual.active ?? actual.last).commands.at(-1));
    assert.equal(p.store.count(TAVERN_KEY, index), 1);
    await settle(p);
    await p.evaluate(() => Promise.allSettled(document.getAnimations().filter(a =>
      a.effect?.target?.closest('.dig-scene') && Number.isFinite(a.effect.getTiming().iterations))
      .map(a => a.finished)).then(() => true));
    await stage(p, step);
    assert.deepEqual((await cues(p)).slice(soundStart), step.cues);
    await noDeployment(p);
  }
  p.store.isolated([TAVERN_KEY], p.since);
  return accepted;
}

async function staleConfirm(p) {
  const original = tavernCodec.encode(opening(0));
  const replacement = tavernCodec.encode(opening(5));
  await p.load('tavern.html#table', [[TAVERN_KEY, original]], table);
  await noWrites(p, () => lock(p, gold[0], false));
  // Replace the slot without a storage event. The still-mounted Confirm must
  // revalidate the captured scene even though the same tuple is legal in both.
  await p.evaluate((k, bytes) => localStorage.setItem(k, bytes), TAVERN_KEY, replacement);
  await noWrites(p, async () => {
    await press(p, dig('confirm'));
    await wait(p, control('tavern-reload'));
  });
  assert.equal(await raw(p, TAVERN_KEY), replacement);
  assert.deepEqual(await cues(p), []);
}

async function exclusions(p) {
  if (!p.fixture) await staleConfirm(p);
  const v1 = JSON.parse(await read('../fixtures/goldens/dwarven-dig-v1.json'));
  const snapshot = v1.sandbox['custom/3'].instant.open.raw;
  await p.load('custom.html', [[CUSTOM_SAVE_KEY, JSON.stringify({ revision: '0-0-0-0', snapshot })]], table);
  assert.equal(await p.evaluate(() => document.querySelectorAll('.dig-cell').length), 20);
  await noDeployment(p);
  p.store.isolated([], p.since);
  // A successful gold receipt outside Story must not offer either bonus.
  const sandbox = createSandboxRun({ seed: 4105, pool: { normal: [], elite: [], boss: [], event: [SABOTEUR_DIG_PRINTING] } },
    { instantPlaytest: true });
  const { commands } = simulateMining(4105, 'early');
  const before = commands.slice(0, -1).reduce(dispatchCustom, sandbox);
  assert.deepEqual(commands.at(-1), ['mg-place', 0, 4, 1]);
  await p.load('custom.html', [[CUSTOM_SAVE_KEY, customCodec.encode(before)]], table);
  await noDeployment(p);
  await press(p, dig('slot-0'));
  await press(p, dig('rotate'));
  await press(p, cell(4));
  if (!p.fixture) await press(p, dig('confirm'));
  await wait(p, '[data-testid="dig-receipt"] [data-outcome="gold-vein"]');
  await noDeployment(p);
  assert.equal(p.store.count(CUSTOM_SAVE_KEY, p.since), 1);
  p.store.isolated([CUSTOM_SAVE_KEY], p.since);
}

const journal = makeArcJournal(api);
const verb = (verbId, entityId = null, selection) => ({ type: 'VERB', verbId, entityId,
  ...(selection !== undefined && { selection }) });

function campaign() {
  const { init, commands } = campaignCase('dig-choice', { job: 'warrior' });
  assert.equal(commands.length, 111);
  const parts = new Map();
  let live = journal.begin(init), cave, cash;
  for (const cmd of commands) {
    if (cmd.revision === 106) cave = live;
    if (cmd.revision === 110) cash = live;
    live = journal.append(live.verified, cmd);
    for (const page of live.pages) parts.set(page.key, page.bytes);
  }
  // The alternative route connects F1 instead of F2. All branches use
  // the same sealed pages and genuine commands, including the last placement.
  for (const [op, slot, cell, rot] of [['place', 0, 13, 0], ['place', 2, 2, 1], ['place', 1, 3, 0], ['blast', 2, 10]]) {
    const intent = verb('mg-' + op, String(slot), { cell, ...(rot !== undefined && { rot }) });
    cave = journal.append(cave.verified, api.quoteArc(cave.state, intent).command);
  }
  assert.deepEqual(api.arcPublic(live.state).pending, { kind: 'deploy', key });
  assert.equal(live.state.revision, 111);
  return { live, parts, cave, cash };
}

function checkTrigger(receipts, triggered) {
  assert.deepEqual(receipts.filter(r => r.kind === 'deployed'), triggered ?
    [{ source: 'story', kind: 'deployed', data: { key, nodeId: first } }] : []);
}

async function reload(p, selector) {
  await p.evaluate(() => { window.beforeReload = true; });
  await p.command('Page.reload');
  await p.until(() => !window.beforeReload);
  await wait(p, selector);
  await settle(p);
  assert.deepEqual(await cues(p), []);
}

async function resume(p, setup, branch = 'live') {
  const live = setup[branch];
  await p.load('worlds.html#start', [...setup.parts, [STORY, towerEnvelopeFor(live.snapshot)]],
    branch === 'live' ? pickButton('block') : table);
  p.story = await readStory(p);
  p.live = journal.restore(live.snapshot, k => setup.parts.get(k));
  p.triggers = 0;
}

async function commit(p, intent, perform, triggered = false) {
  const prior = p.live;
  const before = p.store.writes.length;
  await perform();
  await p.until((v1, v2, revision) => {
    const envelope = JSON.parse(localStorage.getItem(v2) ?? localStorage.getItem(v1));
    return JSON.parse(envelope.snapshot).revision === revision && !document.querySelector('[data-save-pending]');
  }, STORY, keyV2, prior.state.revision + 1)
    .catch(async cause => { throw new Error(JSON.stringify(intent) + ' ' + (await body(p)).slice(0, 500), { cause }); });
  return verifyCommit(p, intent, before, triggered);
}

async function verifyCommit(p, intent, before, triggered = false) {
  const prior = p.live;
  const story = await readStory(p);
  verifyStoryWrite(p.story, story, p.store.writes.slice(before));
  p.story = story;
  const bytes = story.root;
  const root = JSON.parse(JSON.parse(bytes).snapshot);
  const cmd = root.tail.at(-1).command;
  const { campaignId, revision, confirmed, ...actual } = cmd;
  assert.equal(campaignId, 'arc-fixture');
  assert.equal(revision, prior.state.revision);
  assert.deepEqual(actual, intent);
  if (intent.op === 'deploy') assert.equal(confirmed, undefined);
  const next = journal.append(prior.verified, cmd);
  assert.equal(towerEnvelopeFor(next.snapshot), bytes);
  checkTrigger(next.receipts, triggered);
  p.triggers += next.receipts.filter(r => r.kind === 'deployed').length;
  p.live = next;
  p.store.isolated([STORY, keyV2, ...story.parts.map(([id]) => id)], p.since);
  return next;
}

async function armed(p, pick) {
  await wait(p, door);
  assert.deepEqual(p.live.state.meta.deployment, { key, pick });
  assert.ok(p.live.state.meta.spent.includes(key));
  if (!p.fixture) {
    const label = pick === 'block' ? /Brace|支架/ : /Initiative|先手/;
    await wait(p, badge);
    assert.match(await p.evaluate(sel => [...document.querySelectorAll(sel)]
      .filter(el => el.checkVisibility()).map(el => el.innerText).join(' '), badge), label);
  }
  assert.deepEqual(await cues(p), []);
}

async function pickBonus(p, pick, raceStart) {
  const intent = { type: 'ARC', op: 'deploy', pick };
  const previous = p.live;
  const result = raceStart === undefined ? await commit(p, intent, () => press(p, pickButton(pick)))
    : await verifyCommit(p, intent, raceStart);
  assert.deepEqual(result.receipts.filter(r => r.kind === 'deploy'),
    [{ source: 'story', kind: 'deploy', data: { key, pick } }]);
  const duplicate = { ...intent, campaignId: 'arc-fixture', revision: previous.state.revision };
  assert.throws(() => journal.append(result.verified, duplicate));
  await armed(p, pick);
}

async function fight(p, nodeId, pick, turn = 1) {
  await wait(p, end);
  const { origin, combat } = api.arcTower(p.live.state).activeLeg.scene;
  assert.deepEqual([origin.nodeId, combat.turn], [nodeId, turn]);
  const block = pick === 'block' ? 6 : 0, energy = pick === 'energy' ? 1 : 0;
  assert.deepEqual([origin.opening.block, origin.opening.energy], [block, energy]);
  const expected = turn === 1 ? [block, 3 + energy] : [0, 3];
  assert.deepEqual([combat.player.block, combat.player.energy], expected);
  await p.until(([block, energy]) => Number(document.querySelector('.hero .shield')?.textContent.trim()) === block &&
    parseInt(document.querySelector('[data-testid=energy] strong')?.textContent) === energy, expected);
  assert.equal(p.live.state.meta.deployment, null);
  if (pick) assert.ok(p.live.state.meta.spent.includes(key));
  return expected;
}

async function enterFight(p, pick) {
  const before = (await cues(p)).length;
  await commit(p, verb('select-node', first), () => press(p, door), !!pick);
  const stats = await fight(p, first, pick);
  if (!p.fixture) {
    await settle(p);
    assert.deepEqual((await cues(p)).slice(before), pick ? ['dig.deploy'] : []);
    if (pick) {
      await wait(p, '[data-deployment-triggered]');
      const text = await p.evaluate(() => document.querySelector('[data-deployment-triggered]').innerText);
      assert.match(text, pick === 'block' ? /Brace|支架|格挡|Block/i : /Initiative|先手|能量|Energy/i);
    }
  }
  return stats;
}

async function secondFight(p, pick) {
  const cards = [[18, 11, ...(pick === 'energy' ? [9] : [])], [10, 6], [12, 10], [4]];
  for (const [i, hand] of cards.entries()) {
    for (const id of hand) {
      const cardInstanceId = 'card-' + id, targetId = [18, 9, 6, 12].includes(id) ? 'player' : 'enemy-' + (i < 2 ? 1 : 2);
      await commit(p, { type: 'PLAY_CARD', cardInstanceId, targetId }, async () => {
        await press(p, `.hand [data-card-id="${cardInstanceId}"]`);
        await press(p, `[data-target-id="${targetId}"]`);
      });
    }
    if (i < 3) await commit(p, { type: 'END_TURN' }, () => press(p, end));
    if (!i) await fight(p, first, pick, 2);
  }
  await commit(p, verb('draft', null, 'bellows-stance'), async () => {
    await press(p, choice('draft/-/bellows-stance'));
    await press(p, action('draft-take'));
  });
  await commit(p, verb('rest'), () => press(p, choice('rest/-/-')));
  await fight(p, second, null);
  assert.equal(p.triggers, 1);
  assert.ok(p.live.state.meta.spent.includes(key));
  assert.deepEqual(await cues(p), []);
}

async function recall(p, pick) {
  if (pick) await pickBonus(p, pick);
  await commit(p, { type: 'RETURN', legId: 'leg-67', reason: 'safe-recall', keptIds: [] }, async () => {
    await press(p, action('journey'));
    await press(p, action('recall'));
    await press(p, action('confirm-recall'));
  });
  assert.equal(p.live.state.meta.deployment, null);
  await commit(p, verb('infirmary-aid'), async () => {
    await press(p, '[data-camp-disclosure="buildings"] summary');
    await press(p, control('hamlet-building-hearth-infirmary'));
    await press(p, control('hamlet-aid'));
    await press(p, control('confirm-verb'));
  });
  const embark = verb('embark', 'tower:22', { routeKind: 'chronicle',
    loadout: { upgradedStarterIds: [], vaultCardIds: [], relicIds: [], activeKeepsake: null, principal: 0 } });
  await commit(p, { ...embark, cupGameId: G2c }, async () => {
    await press(p, control('camp-portal'));
    await press(p, '[data-hamlet-destination=chronicle][data-destination="tower:22"]');
    await press(p, control('hamlet-review'));
    await press(p, control('hamlet-depart'));
  });
  await wait(p, door);
  await noDeployment(p);
  assert.equal(p.live.state.meta.spent.includes(key), !!pick);
  await enterFight(p, null);
  assert.equal(p.triggers, 0);
}

async function negativeStory(p, branch) {
  if (branch === 'cash') await commit(p, verb('mg-cashout'), () => press(p, dig('cashout')));
  else await commit(p, verb('mg-place', '1', { cell: 4, rot: 0 }), async () => {
    await press(p, dig('slot-1'));
    await press(p, cell(4));
    if (!p.fixture) await press(p, dig('confirm'));
  });
  const receipt = p.live.receipts.find(r => r.kind === 'minigame').data;
  assert.deepEqual([receipt.outcome, receipt.gold], branch === 'cash' ? ['deep-cashout', 4] : ['cave-in', 0]);
  assert.equal(p.live.state.meta.deployment, null);
  assert.equal(p.live.state.meta.spent.includes(key), false);
  await wait(p, door);
  await noDeployment(p);
  await noWrites(p, () => reload(p, door));
  await noDeployment(p);
  return enterFight(p, null);
}

async function cached(p) {
  await p.evaluate(() => addEventListener('pageshow', e => { window.wasCached = e.persisted; }));
  await p.go('classic.html');
  await wait(p, '.hud');
  await p.evaluate(() => history.back());
  await p.until(() => window.wasCached === true);
  await fight(p, first, 'block');
  assert.deepEqual(await cues(p), []);
}

async function race(p, rival) {
  await rival.go('worlds.html#start');
  await wait(rival, pickButton('energy'));
  const tabs = [p, rival];
  for (const tab of tabs) await tab.command('Emulation.setFocusEmulationEnabled', { enabled: true });
  Object.assign(rival, { live: p.live, story: p.story, triggers: 0, since: rival.store.writes.length });
  const before = tabs.map(tab => tab.store.writes.length);
  await holdAdmission(p);
  try {
    await p.evaluate(sel => {
      const b = document.querySelector(sel);
      b.click();
      b.click();
    }, pickButton('block'));
    await p.until(() => !!document.querySelector('[data-save-pending]'));
    await click(rival, pickButton('energy'));
    await rival.until(() => !!document.querySelector('[data-save-pending]'));
    assert.equal(await raw(p, STORY), towerEnvelopeFor(p.live.snapshot));
  } finally { await p.evaluate(() => { window.releaseAdmission = true; }); }
  await Promise.all(tabs.map(tab => tab.settled()));
  const counts = tabs.map((tab, i) => tab.store.count(STORY, before[i]));
  assert.deepEqual(counts.toSorted(), [0, 1]);
  const i = counts.indexOf(1), winner = tabs[i], loser = tabs[1 - i];
  const pick = ['block', 'energy'][i];
  await wait(loser, '.save-conflict[open]');
  loser.store.isolated([], before[1 - i]);
  assert.deepEqual(await cues(loser), []);
  await pickBonus(winner, pick, before[i]);
  await enterFight(winner, pick);
  assert.equal(winner.triggers, 1);
  await p.command('Page.bringToFront');
  await p.command('Emulation.setFocusEmulationEnabled', { enabled: false });
}

const cases = ['rotate', 'plug', 'collapse', 'control', 'cave', 'block', 'energy',
  'recall-before', 'recall-block', 'recall-energy', 'race', 'exclusions'];

export async function run(h, opts) {
  const { prefix, fast } = opts;
  const fixture = await fixtureOnly(opts);
  const setup = campaign();
  checkFixtures();
  assert.throws(() => checkTrigger([], true), assert.AssertionError);
  const trigger = { source: 'story', kind: 'deployed', data: { key, nodeId: first } };
  assert.throws(() => checkTrigger([trigger, trigger], true), assert.AssertionError);
  assert.throws(() => checkTrigger([trigger], false), assert.AssertionError);
  assert.throws(() => noCinema([prefix + 'src/ui/table-cinema.js']), assert.AssertionError);
  const ids = fast ? ['rotate', 'block'] : cases;
  assert.ok(h.prefixes.includes(prefix));
  assert.equal(h.schedule('mining').filter(c => c.prefix === prefix).length, 1);
  const locales = fast ? [prefix === '/' ? 'zh-CN' : 'en'] : ['zh-CN', 'en'];
  const expected = fast ? 2 : 24;
  assert.equal(new Set(ids).size, ids.length);
  const completed = [];
  const release = opts.root && await releaseAssets(h, opts.root);
  const origin = release ? await h.releaseOrigin({ root: opts.root }) : await h.portalOrigin({ cacheControl: 'private, max-age=60' });
  let browser;
  try {
    browser = await h.openChromium(h.binary, { url: origin.url });
    for (const locale of locales) {
      const p = await page(h, browser, prefix, locale, fixture, release);
      let controlStats;
      const full = await mine(p, 0, gold);
      assert.deepEqual(full, gold);
      completed.push(locale + '/rotate');
      for (const id of ids.slice(1)) {
        try {
          if (id === 'plug') assert.deepEqual(await mine(p, 0, gold, 5), full.slice(5));
          else if (id === 'collapse') assert.deepEqual(await mine(p, 5, collapse), collapse);
          else if (id === 'exclusions') await exclusions(p);
          else if (id === 'control' || id === 'cave') {
            const branch = id === 'control' ? 'cash' : id;
            await resume(p, setup, branch);
            const stats = await negativeStory(p, branch);
            if (id === 'control') controlStats = stats;
          } else {
            await resume(p, setup);
            if (id === 'race') {
              const rival = await page(h, browser, prefix, locale, fixture, release);
              try { await race(p, rival); } finally { await rival.finish(); }
            } else if (id.startsWith('recall-')) await recall(p, id === 'recall-before' ? null : id.slice(7));
            else {
              await noWrites(p, () => reload(p, pickButton(id)));
              await pickBonus(p, id);
              await noWrites(p, () => reload(p, door));
              await armed(p, id);
              const stats = await enterFight(p, id);
              if (!fast) assert.deepEqual(stats.map((v, i) => v - controlStats[i]), id === 'block' ? [6, 0] : [0, 1]);
              await noWrites(p, () => reload(p, end));
              await fight(p, first, id);
              if (!fast) {
                if (id === 'block') await noWrites(p, () => cached(p));
                await secondFight(p, id);
              }
              await h.log({ prefix, locale, pick: id, stats, triggers: p.triggers, key, fixture });
            }
          }
          completed.push(locale + '/' + id);
        } catch (error) { throw new Error(locale + '/' + id + ' ' + error.stack, { cause: error }); }
      }
      await p.finish();
    }
    noCinema(origin.requests.map(r => r.path));
    assert.equal(completed.length, expected);
    return { expected, run: completed.length, completed, chrome: browser.version,
      mode: fixture ? 'Wave 0 fixtures + existing pages' : release ? 'compiled pages' : 'source pages',
      productPending: fixture ? ['N', 'VIEW', 'A1', 'T2', 'W3'] : [], cinema: 0 };
  } finally {
    await browser?.close();
    await origin.close();
  }
}
