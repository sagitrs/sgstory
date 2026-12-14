import assert from 'node:assert/strict';
import { createCustomRun, createSandboxRun, dispatchCustom, isInstantPlaytest } from '../../src/engine/custom-run.js';
import { deserializeCustom, isCustomSuccessor, serializeCustom } from '../../src/engine/custom-serialize.js';
import { createTavernRules, tavernRules } from '../../src/engine/tavern.js';
import { sealTravelerLedgerPages, serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { readCustomSlot } from '../../src/ui/custom-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { minigameControl } from '../../src/ui/minigame-view.js';
import { tavernCodec, TAVERN_KEY } from '../../src/ui/tavern-storage.js';
import { towerEnvelopeFor, towerPageKey, WORLDS_SAVE_KEY } from '../../src/ui/tower-storage.js';
import { ARCHIVED_TAVERN_TABLES, TAVERN_TABLES, TAVERN_V1_GAME_IDS } from '../../src/worlds/tavern-tables.js';
import { gameAction } from '../fixtures/forge-overheat.js';
import { cupPath, instant, mouthDoor, printing } from '../fixtures/kiln-cup-duel.js';
import { at, poolFor, until } from '../fixtures/sandbox-policy.js';
import { table } from '../fixtures/tavern.js';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { control, navigate, press, raw } from './worlds.mjs';

const v1 = 'sgstory.custom.v1', v2 = 'sgstory.custom.v2';
const classic = 'kiln-cup-duel/1', pantheon = 'kiln-cup-duel/2';
export const pantheonPrinting = 'minigame/kiln-cup-duel/v2';
const identity = (mix, cupGameId) => ({
  schema: mix ? 'custom/6' : 'custom/5', rules: mix ? 'sandbox-job-mix/2' : 'sandbox-deal/2', cupGameId,
});

export const creationKey = v2;
export const defaultCup = identity(false, pantheon);
export function assertCreated(state, mix = false, game = pantheon) {
  for (const [field, value] of Object.entries(identity(mix, game))) assert.equal(state[field], value, field);
}
export const customKeyFor = state => ['custom/5', 'custom/6'].includes(state?.schema) ? v2 : v1;
export const customBytes = p => p.evaluate((old, next) => localStorage.getItem(next) ?? localStorage.getItem(old), v1, v2);

export async function savedCustom(p) {
  const roots = await p.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), [v1, v2]);
  return readCustomSlot({ getItem: key => roots[key] }).run.state;
}

// Damage the journal while retaining a known, replaceable legacy format.
export function damagedLegacy() {
  const outer = JSON.parse(envelope(createSandboxRun({ seed: 42 })));
  outer.snapshot = JSON.stringify({ ...JSON.parse(outer.snapshot), revision: 1 });
  return JSON.stringify(outer);
}

// Fixture boundaries only. Clear the other physical slot before reloading.
export async function installCustom(p, value) {
  const bytes = typeof value === 'string' ? value : value && envelope(value);
  const state = typeof value === 'string' ? JSON.parse(JSON.parse(value).snapshot) : value;
  await p.evaluate((keys, target, bytes) => {
    for (const key of keys) {
      if (key === target && bytes != null) localStorage.setItem(key, bytes);
      else if (localStorage.getItem(key) !== null) localStorage.removeItem(key);
    }
  }, [v1, v2], customKeyFor(state), bytes);
}

const play = id => `[data-play-printing="${id}"]`;
const classicLabel = /递杯旧玩法|Classic Cup Passing/i;
export async function chooseClassic(p) {
  const scope = '.sandbox-entry';
  const changed = await p.evaluate((scope, label, id) => {
    const root = document.querySelector(scope);
    if (!root) return false;
    for (const el of root.querySelectorAll('option, button, label, input[type=radio]')) {
      if (!(el.value === id || new RegExp(label, 'i').test(el.getAttribute('aria-label') || el.textContent))) continue;
      if (el.matches('label') && el.querySelector('select')) continue;
      if (el.matches('option')) {
        el.parentElement.value = el.value;
        el.parentElement.dispatchEvent(new Event('change', { bubbles: true }));
      } else el.click();
      return true;
    }
    return false;
  }, scope, classicLabel.source, classic);
  assert.ok(changed, 'Missing Classic Cup Passing choice');
  await p.until(s => !!document.querySelector(s), play(printing));
}

const gold = ['mg-claim', 'gold'];
const pass = ['mg-drink', 'keeper'];
const seedTwo = [...Array(5).fill(pass), gold];
const lab = { mechanicIds: ['verdict'], openingSamples: true, curseStress: false };
const mixOptions = { schema: 'custom/4', rules: 'sandbox-job-mix/1', jobCatalog: 'traveler-jobs/1',
  loot: { jobIds: ['rogue', 'warrior'], includeLocal: true } };
const classicTable = '[data-testid="cup-table"]';
const c = suffix => control(minigameControl(pantheon, suffix));
const wait = (p, selector) => p.until(s => !window.reloading && !!document.querySelector(s) &&
  !document.querySelector('#game[data-save-pending], [data-pending], [data-checking]'), selector);
const envelope = state => JSON.stringify({ revision: '0-1-2-3', snapshot: serializeCustom(state) });

function unpack(bytes, key) {
  const outer = JSON.parse(bytes);
  assert.deepEqual(Object.keys(outer), ['revision', 'snapshot']);
  assert.match(outer.revision, /^\d{1,10}(-\d{1,10}){3}$/);
  assert.ok(outer.revision.split('-').every(n => Number(n) <= 0xffffffff));
  const cold = deserializeCustom(outer.snapshot, { cache: false });
  assert.deepEqual(deserializeCustom(outer.snapshot), cold);
  assert.deepEqual(readCustomSlot({ getItem: id => id === key ? bytes : null }).run.state, cold);
  assert.equal(serializeCustom(cold), outer.snapshot);
  return cold;
}

// Install fixtures in a document with no game mounted. Start the mutation
// witness after installation so even transient writes during discovery fail.
async function open(ctx, path, roots, selector) {
  const { p, store, prefix, locale } = ctx;
  await navigate(p, prefix + 'assets/icon.svg');
  await p.until(() => location.pathname.endsWith('/icon.svg') && document.readyState === 'complete');
  await p.evaluate((values, lang, locale) => {
    for (const key of Object.keys(localStorage)) if (key.startsWith('sgstory.')) localStorage.removeItem(key);
    for (const [key, bytes] of Object.entries(values)) localStorage.setItem(key, bytes);
    localStorage.setItem(lang, locale);
  }, roots, LOCALE_KEY, locale);
  ctx.since = store.writes.length;
  ctx.artStart = ctx.art.length;
  await navigate(p, prefix + path);
  await wait(p, selector);
  assert.equal(await p.evaluate(() => document.documentElement.lang), locale);
  for (const [key, bytes] of Object.entries(roots)) assert.equal(await raw(p, key), bytes);
  store.isolated([], ctx.since);
}

async function restore({ p, store }, selector) {
  const before = await store.snapshot(), since = store.writes.length;
  await p.evaluate(() => { window.reloading = true; });
  await p.command('Page.reload');
  await wait(p, selector);
  assert.deepEqual(await store.snapshot(), before);
  store.isolated([], since);
}

async function move({ p, store }, key, selector) {
  const before = await raw(p, key), since = store.writes.length;
  await wait(p, selector);
  await press(p, selector);
  await p.until((key, bytes) => localStorage.getItem(key) !== bytes, key, before);
  await p.settled();
  const after = await raw(p, key);
  store.isolated([key], since);
  assert.equal(store.count(key, since), 1, selector);
  assert.deepEqual(store.writes.slice(since).filter(row => row.key === key).map(row => row.op), ['setItem']);
  assert.notEqual(JSON.parse(before).revision, JSON.parse(after).revision);
  return after;
}

async function step(ctx, state, op, selector) {
  const key = customKeyFor(state);
  const next = unpack(await move(ctx, key, selector), key);
  assert.ok(isCustomSuccessor(state, next));
  assert.deepEqual(next, dispatchCustom(state, op));
  return next;
}

async function banner({ p, locale }) {
  const result = await p.evaluate(() => {
    const el = document.querySelector('[data-cup-banner=legacy] strong');
    const rect = el?.getBoundingClientRect();
    return [el?.innerText, el?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight,
    ...['cup-drink', 'cup-serve'].map(id => document.querySelector(`[data-control="${id}"]`)?.checkVisibility())];
  });
  assert.deepEqual(result, [locale === 'en' ? 'Classic Cup Passing' : '递杯旧玩法', true, true, true]);
}
const classicAction = ([verb, choice]) => verb === 'mg-trick' ? `[data-trick="${choice}"]` :
  control(verb === 'mg-claim' ? 'cup-gold' : choice === 'self' ? 'cup-drink' : 'cup-serve');

async function classicSandbox(ctx, state) {
  await banner(ctx);
  const start = state.gold;
  for (const [i, op] of seedTwo.entries()) {
    if (i === 1 || i === 5) await restore(ctx, classicAction(op));
    state = await step(ctx, state, op, classicAction(op));
  }
  assert.equal(state.gold, start + 12);
  assert.equal(state.minigameReceipt.gameId, classic);
  assert.equal(state.minigameReceipt.xpGain, undefined);
  await restore(ctx, '[data-testid="cup-receipt"]');
  assert.deepEqual(ctx.art.slice(ctx.artStart), []);
}

async function legacy(ctx, fast) {
  const { p, store } = ctx;
  for (const version of [1, 2, 3, 4]) {
    for (const extra of version <= 2 ? [version === 2 ? { lab } : {}] : fast ? [{}] : [{}, { lab }]) {
      let state = version <= 2 ? createCustomRun({ seed: 2, ...extra }) :
        instant(2, { ...(version === 4 ? mixOptions : {}), ...extra });
      assert.equal(state.schema, 'custom/' + version);
      await open(ctx, 'custom.html', { [v1]: envelope(state) }, version <= 2 ? control('node-1-0') : classicTable);
      if (version <= 2) {
        state = await step(ctx, state, ['node', 1, 0], control('node-1-0'));
        await restore(ctx, '.bands[data-phase=combat]');
        assert.deepEqual(unpack(await raw(p, v1), v1), state);
      } else await classicSandbox(ctx, state);
      store.isolated([v1], ctx.since);
      assert.equal(await raw(p, v2), null);
    }
  }
  const state = instant(2);
  await open(ctx, 'custom.html', { [v1]: envelope(state) }, classicTable);
  const peeked = await step(ctx, state, ['mg-trick', 'nose'], '[data-trick=nose]');
  if (!ctx.root) await rejected(ctx, dispatchCustom(dispatchCustom(state, pass), pass), false);
  await restore(ctx, '.cup-face[data-known=true]');
  await step(ctx, peeked, ['mg-drink', 'self'], control('cup-drink'));
  store.isolated([v1], ctx.since);
  assert.deepEqual(ctx.art.slice(ctx.artStart), []);
}

function storyRoots(state) {
  const { state: sealed, pages } = sealTravelerLedgerPages(state);
  const parts = Object.fromEntries(pages.map(page => [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
  return { ...parts, [WORLDS_SAVE_KEY]: towerEnvelopeFor(serializeTraveler(sealed,
    { readPage: (id, i) => parts[towerPageKey(id, i)] })) };
}

async function story(ctx) {
  const { door, context } = mouthDoor();
  let state = gameAction(door, 'mg-start', classic);
  await open(ctx, 'worlds.html', storyRoots(state), classicTable);
  await banner(ctx);
  for (const op of [...cupPath(context, game => game.phase === 'claim'), gold]) {
    if (op === gold) await restore(ctx, control('cup-gold'));
    const bytes = await move(ctx, WORLDS_SAVE_KEY, classicAction(op));
    state = gameAction(state, ...op);
    assert.equal(JSON.parse(bytes).snapshot, JSON.parse(storyRoots(state)[WORLDS_SAVE_KEY]).snapshot);
  }
  assert.equal(state.activeLeg.scene.kind, 'map');
  await restore(ctx, '.climb-story');
  assert.deepEqual(ctx.art.slice(ctx.artStart), []);
}

async function tavern(ctx) {
  const old = createTavernRules([...TAVERN_TABLES, ...ARCHIVED_TAVERN_TABLES]
    .filter(entry => TAVERN_V1_GAME_IDS.includes(entry.gameId)));
  const historical = old.open(null, table(classic, 0));
  const bytes = JSON.stringify({ revision: 'a'.repeat(32), snapshot: JSON.stringify(historical) });
  let state = tavernCodec.decode(bytes).run.state;
  await open(ctx, 'tavern.html', { [TAVERN_KEY]: bytes }, '.tavern-lobby[data-state="active"]:not(:has(.tavern-notice))');
  const resume = await ctx.p.evaluate(() => document.querySelector('[data-control=tavern-resume]')?.dataset.control);
  assert.ok(resume, 'Tavern must allow resuming an archived Classic table');
  await press(ctx.p, control(resume));
  await wait(ctx.p, classicTable);
  ctx.store.isolated([], ctx.since);
  await banner(ctx);
  const context = { seed: 0, source: 'tavern/' + printing, r: 1, col: 0 };
  for (const op of [...cupPath(context, game => game.phase === 'claim'), gold]) {
    if (op === gold) await restore(ctx, control('cup-gold'));
    const published = await move(ctx, TAVERN_KEY, classicAction(op));
    state = tavernRules.advance(state, op);
    assert.deepEqual(tavernCodec.decode(published).run.state, state);
  }
  assert.equal(state.ledger[classic].wins, 1);
  assert.equal(state.ledger[pantheon].toleranceXP, 0);
  await restore(ctx, '[data-testid="cup-receipt"]');
  assert.deepEqual(ctx.art.slice(ctx.artStart), []);
}

async function threeCups(ctx, state) {
  const { p, store } = ctx;
  const initial = state.gold;
  for (let turn = 0; turn < 4; turn++) {
    assert.equal(state.scene.view.xpStart, 0);
    await wait(p, c('lock'));
    assert.ok(await p.evaluate(() => document.querySelector('[data-trial]')?.innerText.trim()));
    state = await step(ctx, state, ['mg-cup-lock'], c('lock'));
    await wait(p, c('confirm'));
    assert.equal(await p.evaluate(() => document.querySelectorAll('[data-cup-slot]').length), 3);
    const select = async () => {
      const since = store.writes.length;
      const picks = state.scene.view.finisher === 'dionysus' ? [1, 2] : [0];
      for (const i of picks) await press(p, `[data-cup-slot="${i}"]`);
      await wait(p, c('confirm') + ':not([aria-disabled=true]):enabled');
      store.isolated([], since);
    };
    await select();
    if (!turn) {
      await restore(ctx, c('confirm'));
      assert.ok(await p.evaluate(s => document.querySelector(s).matches(':disabled,[aria-disabled=true]'), c('confirm')));
      await select();
    }
    state = await step(ctx, state, ['mg-cup-take', '0'], c('confirm'));
  }
  await restore(ctx, c('gold'));
  state = await step(ctx, state, gold, c('gold'));
  const { gameId, playerTipsy, keeperTipsy, xpStart, xpGain, xpEnd } = state.minigameReceipt;
  assert.deepEqual([gameId, playerTipsy, keeperTipsy, state.gold - initial], [pantheon, 6, 15, 12]);
  assert.deepEqual([xpStart, xpGain, xpEnd], [0, 0, 0]);
  await restore(ctx, '[data-testid=pantheon-receipt]');
  assert.match(await p.evaluate(() => document.querySelector('[data-pantheon]').innerText), /XP\s*0/);
}

async function creation(ctx, fast) {
  const { p, store } = ctx;
  for (const mix of [false, true]) for (const withLab of [false, true]) {
    for (const game of [pantheon, classic]) for (const direct of [true, false]) {
      if (fast && (withLab !== mix || direct !== (game === pantheon))) continue;
      const prior = envelope(instant(2, mix ? mixOptions : {}));
      await open(ctx, 'custom.html#sandbox', { [v1]: prior }, control('resume-custom'));
      await press(p, '.sandbox-expert > summary');
      await wait(p, '#custom-seed');
      const tickets = () => p.evaluate(() => [...document.querySelectorAll('[data-play-printing*="kiln-cup-duel"]')]
        .map(el => el.dataset.playPrinting));
      assert.deepEqual(await tickets(), [pantheonPrinting], 'New Sandbox must default to three cups');
      const seed = game === classic ? 2 : 0;
      await p.evaluate(n => {
        const field = document.querySelector('#custom-seed');
        field.value = String(n);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }, seed);
      if (mix) await press(p, control('mix-enabled'));
      if (withLab) {
        await press(p, '[data-lab-toggle]');
        await press(p, control('lab-pack-verdict'));
      }
      const ticket = game === classic ? printing : pantheonPrinting;
      const box = id => `.sandbox-minigames input[data-printing="${id}"]`;
      assert.equal(await p.evaluate(s => document.querySelector(s).checked, box(pantheonPrinting)), false);
      if (!direct) await press(p, box(pantheonPrinting));
      if (game === classic) await chooseClassic(p);
      assert.deepEqual(await tickets(), [ticket]);
      assert.equal(await p.evaluate(s => document.querySelector(s).checked, box(ticket)), !direct);
      await press(p, direct ? play(ticket) : control('start-custom'));
      await wait(p, control('confirm-custom'));
      store.isolated([], ctx.since);
      await press(p, control('confirm-custom'));
      const entry = direct ? game === classic ? classicTable : c('lock') : control('node-1-0');
      await wait(p, entry);
      assert.equal(store.count(v2, ctx.since), 1);
      const state = unpack(await raw(p, v2), v2);
      assert.deepEqual({ schema: state.schema, rules: state.rules, cupGameId: state.cupGameId }, identity(mix, game));
      assert.equal(state.seed, seed);
      assert.equal(state.revision, 0);
      const fields = ['schema', 'rules', 'catalog', 'labCatalog', 'runId', 'heroId', 'seed', 'pool', 'lab',
        ...(mix ? ['jobCatalog', 'loot'] : []), 'cupGameId', 'revision', 'commands'];
      assert.deepEqual(Object.keys(JSON.parse(serializeCustom(state))), fields);
      assert.deepEqual(state.lab, withLab ? lab : null);
      if (mix) assert.deepEqual(state.loot, mixOptions.loot);
      assert.equal(isInstantPlaytest(state), direct);
      assert.deepEqual(state.pool.event.filter(id => id.includes('kiln-cup-duel')), [ticket]);
      if (direct) assert.deepEqual(state.pool, { normal: [], elite: [], event: [ticket], boss: [] });
      await restore(ctx, entry);
      if (!direct) {
        await step(ctx, state, ['node', 1, 0], entry);
        await restore(ctx, '.bands[data-phase=combat]');
      } else if (game === classic) await classicSandbox(ctx, state);
      else await threeCups(ctx, state);
      store.isolated([v2], ctx.since);
      assert.equal(await raw(p, v1), prior);
    }
  }
}

function fresh(game = classic) {
  return createSandboxRun({ ...identity(false, game), seed: game === classic ? 2 : 0,
    pool: { normal: [], elite: [], event: [game === classic ? printing : pantheonPrinting], boss: [] } },
  { instantPlaytest: true });
}

// A disabled button alone does not protect the writer. Exercise the actual
// browser slot with a reducer-created replacement or invalid successor.
async function rejected(ctx, candidate, replace) {
  const { p, store } = ctx;
  const before = await store.snapshot(), since = store.writes.length;
  const result = await p.evaluate(async (bytes, key, replace) => {
    const { openCustomSlot, readCustomSlot } = await import('./src/ui/custom-storage.js');
    const state = readCustomSlot({ getItem: id => id === key ? bytes : null }).run.state;
    if (!state) throw Error('Invalid candidate for rejection test');
    const slot = await openCustomSlot(localStorage);
    try { return await slot.commit(state, undefined, undefined, { replace }); }
    finally { slot.close?.(); }
  }, envelope(candidate), customKeyFor(candidate), replace);
  if (replace) assert.equal(result, 'recovery');
  else assert.ok(['stale', 'failed'].includes(result), String(result));
  store.isolated([], since);
  assert.deepEqual(await store.snapshot(), before);
}

async function protectedRoots(ctx) {
  const { p, store } = ctx;
  const prior = envelope(createCustomRun({ seed: 2 }));
  const candidate = fresh();
  const bytes = envelope(candidate);
  const wire = JSON.parse(serializeCustom(candidate));
  const invalid = change => JSON.stringify({ revision: '0-1-2-3', snapshot: JSON.stringify({ ...wire, ...change }) });
  for (const bad of [invalid({ schema: 'custom/7' }), invalid({ rules: 'sandbox-deal/3' }),
    invalid({ cupGameId: 'kiln-cup-duel/7' }), prior, '', '{broken']) {
    await open(ctx, 'custom.html#sandbox', { [v1]: prior, [v2]: bad }, '.sandbox-entry');
    assert.equal(await p.evaluate(() => !!document.querySelector('[data-control=resume-custom]:enabled')), false,
      'A protected v2 root must not expose the fallback v1 run');
    await p.evaluate(() => {
      document.querySelector('[data-control=start-custom]')?.click();
      document.querySelector('[data-control=confirm-custom]')?.click();
    });
    await p.settled();
    if (!ctx.root) await rejected(ctx, candidate, true);
    store.isolated([], ctx.since);
    assert.equal(await raw(p, v1), prior);
    assert.equal(await raw(p, v2), bad);
  }
  assert.equal(candidate.schema, 'custom/5');
  await open(ctx, 'custom.html', { [v1]: prior, [v2]: bytes }, classicTable);
  const left = dispatchCustom(candidate, pass);
  const other = dispatchCustom(candidate, ['mg-drink', 'self']);
  const fork = dispatchCustom(other, pass);
  assert.equal(isCustomSuccessor(left, fork), false);
  await step(ctx, candidate, pass, control('cup-serve'));
  if (!ctx.root) {
    await rejected(ctx, fork, false);
    const locked = dispatchCustom(fresh(pantheon), ['mg-cup-lock']);
    await rejected(ctx, dispatchCustom(locked, ['mg-cup-take', '0']), false);
  }
  await restore(ctx, classicTable);
  await step(ctx, left, pass, control('cup-serve'));
  store.isolated([v2], ctx.since);
  assert.equal(await raw(p, v1), prior);
}

async function raceFor(ctx, key, start) {
  const { p, h, prefix, store } = ctx;
  const peer = await p.newPage();
  try {
    const other = await h.monitor(peer);
    const peerArt = [];
    peer.on('Network.requestWillBeSent', ({ request }) => {
      if (request.url.includes('/assets/art/pantheon/')) peerArt.push(request.url);
    });
    await p.command('Page.bringToFront');
    const prior = envelope(createCustomRun({ seed: 42 }));
    const old = key === v2 ? { [v1]: prior } : {};
    const pending = seedTwo.slice(0, -1).reduce((s, op) => dispatchCustom(s, op), start);
    const roots = { ...old, [key]: envelope(pending) };
    await open(ctx, 'custom.html', roots, control('cup-gold'));
    await navigate(peer, prefix + 'custom.html');
    await wait(peer, control('cup-gold'));
    // Same identity and revision as the expected claim, different prefix.
    const fork = [['mg-trick', 'nose'], ...seedTwo.slice(0, -1)].reduce((s, op) => dispatchCustom(s, op), start);
    assert.equal(fork.revision, pending.revision + 1);
    assert.equal(isCustomSuccessor(pending, fork), false);
    if (!ctx.root) await rejected({ p: peer, store: other }, fork, false);
    await holdAdmission(p);
    try {
      for (const tab of [p, peer]) {
        await observeTurns(tab, false, key);
        await tab.evaluate(s => {
          const button = document.querySelector(s);
          button.click();
          button.click();
        }, control('cup-gold'));
        await tab.until(() => window.race.queued === 1 && !!document.querySelector('[data-save-pending]'));
      }
      assert.equal(await raw(p, key), roots[key]);
    } finally { await p.evaluate(() => { window.releaseAdmission = true; }); }
    await Promise.all([p.settled(), peer.settled()]);
    await wait(peer, '.save-conflict[open]');
    assert.equal(store.count(key, ctx.since), 1);
    store.isolated([key], ctx.since);
    other.isolated([]);
    const won = unpack(await raw(p, key), key);
    assert.deepEqual(won, dispatchCustom(pending, gold));
    assert.equal(won.gold, start.gold + 12);
    if (key === v2) assert.equal(await raw(p, v1), prior);

    // Only the nonce changes between admission and the exclusive turn.
    const original = envelope(start);
    await open(ctx, 'custom.html', { ...old, [key]: original }, classicTable);
    const replaced = JSON.stringify({ ...JSON.parse(original), revision: '4-5-6-7' });
    await holdAdmission(p);
    try {
      await observeTurns(p, false, key);
      await press(p, control('cup-serve'));
      await p.until(() => window.race.queued === 1);
      await peer.evaluate((key, bytes) => localStorage.setItem(key, bytes), key, replaced);
    } finally { await p.evaluate(() => { window.releaseAdmission = true; }); }
    await wait(p, '.save-conflict[open]');
    store.isolated([], ctx.since);
    assert.equal(await raw(p, key), replaced);

    // Park the real document, publish in the other tab and prove the restored
    // document can extend only the newly committed prefix.
    await open(ctx, 'custom.html', { ...old, [key]: original }, classicTable);
    await restore({ p: peer, store: other }, classicTable);
    await p.evaluate(() => {
      addEventListener('pageshow', e => { window.cached = e.persisted; });
      location.assign('worlds.html#camp');
    });
    await wait(p, '[data-portal-camp]');
    const advanced = await step({ p: peer, store: other }, start, pass, control('cup-serve'));
    if (key === v2) await peer.evaluate((key, bytes) => localStorage.setItem(key, bytes), v1, envelope(instant(9)));
    await p.evaluate(() => history.back());
    await wait(p, classicTable);
    assert.equal(await p.evaluate(() => window.cached), true, 'Expected a real BFCache hit');
    await p.until(() => document.querySelector('.cup-feedback')?.innerText.includes('Kiln-Red') ||
      document.querySelector('.cup-feedback')?.innerText.includes('炉红'));
    store.isolated([], ctx.since);
    await step(ctx, advanced, pass, control('cup-serve'));
    assert.deepEqual(peer.errors, []);
    assert.deepEqual(peerArt, []);
    assert.deepEqual(ctx.art.slice(ctx.artStart), []);
  } finally { await peer.closePage(); }
}

async function legacyRace(ctx) {
  await raceFor(ctx, v1, instant(2));
}

async function races(ctx) {
  const start = fresh();
  assert.equal(start.schema, 'custom/5');
  await raceFor(ctx, v2, start);
}

// Force the selected ticket at the first event, using the same deterministic
// policy for each generation. A regular event must persist exactly one start.
async function legacyEvents(ctx, fast) {
  if (fast) return eventTable(ctx, {}, classic);
  for (const options of [{}, mixOptions]) for (const withLab of [false, true]) {
    const config = { ...options, lab: withLab ? lab : null };
    await eventTable(ctx, config, classic);
  }
}

async function events(ctx, fast) {
  if (fast) return eventTable(ctx, identity(false, pantheon), pantheon);
  for (const game of [classic, pantheon]) for (const mix of [false, true]) for (const withLab of [false, true]) {
    await eventTable(ctx, { ...(mix ? mixOptions : {}), ...identity(mix, game), lab: withLab ? lab : null }, game);
  }
}

async function eventTable(ctx, config, game) {
  const { p, store } = ctx;
  const id = suffix => control(minigameControl(game, suffix));
  const pool = poolFor(undefined, { event: [game === classic ? printing : pantheonPrinting] });
  const run = createSandboxRun({ ...config, seed: 0, pool });
  assert.equal(run.schema, config.schema ?? 'custom/3');
  const map = until(run, state => at(state, 'map', 3));
  const key = customKeyFor(map);
  await open(ctx, 'custom.html', { [key]: envelope(map) }, control('node-3-0'));
  const door = await step(ctx, map, ['node', 3, 0], control('node-3-0'));
  const since = store.writes.length;
  await press(p, id('enter'));
  await wait(p, id('start'));
  store.isolated([], since);
  const live = await step(ctx, door, ['mg-start', game], id('start'));
  assert.equal(live.scene.gameId, game);
  assert.equal(isInstantPlaytest(live), false);
  await restore(ctx, game === classic ? classicTable : c('lock'));
  if (game === classic) await banner(ctx);
  await press(p, game === classic ? control('mg-forfeit') : c('leave'));
  const next = await step(ctx, live, ['mg-forfeit'], id('confirm-leave'));
  assert.equal(next.minigameReceipt.outcome, 'forfeit');
  if (game === classic) assert.deepEqual(ctx.art.slice(ctx.artStart), []);
  else {
    const { xpStart, xpGain, xpEnd } = next.minigameReceipt;
    assert.deepEqual([xpStart, xpGain, xpEnd], [0, 0, 0]);
  }
  await restore(ctx, '.bands[data-phase=map]');
  store.isolated([key], ctx.since);
}

export async function run(h, opts) {
  const { root, prefix, fast } = opts;
  const server = root ? await h.releaseOrigin({ root }) : await h.portalOrigin({ cacheControl: 'public, max-age=60' });
  const failures = [], passed = [];
  let p;
  try {
    p = await h.openChromium(h.binary, { url: server.url });
    const store = await h.monitor(p), art = [];
    p.on('Network.requestWillBeSent', ({ request }) => {
      if (request.url.includes('/assets/art/pantheon/')) art.push(request.url);
    });
    for (const locale of fast ? [prefix === '/' ? 'zh-CN' : 'en'] : ['zh-CN', 'en']) {
      await h.configure(p, { width: 390, height: 844, mode: 'reduced', locale });
      const ctx = { p, store, art, prefix, locale, h, root };
      for (const check of [legacy, legacyEvents, legacyRace, story, tavern, creation, events, protectedRoots, races]) {
        const id = [prefix, locale, check.name].join(' ');
        let error;
        try {
          await check(ctx, fast);
          assert.deepEqual(p.errors, []);
          passed.push(id);
        } catch (err) {
          error = err.stack;
          failures.push(id + ' ' + error);
        }
        await h.log({ id, passed: !error, error });
      }
    }
    assert.equal(failures.length, 0, failures.join('\n'));
    return { chrome: p.version, passed };
  } finally {
    await p?.close();
    await server.close();
  }
}
