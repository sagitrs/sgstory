import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createTavernRules, tavernRules } from '../../src/engine/tavern.js';
import { ARCHIVED_TAVERN_TABLES, TAVERN_TABLES } from '../../src/worlds/tavern-tables.js';
import { forgeClaimCommand, forgeCue, forgeStageMarkup, planForgeTransition } from '../../src/ui/forge-stage.js';
import { projectTavernLobby } from '../../src/ui/tavern-lobby.js';
import { tavernCodec, TAVERN_KEY } from '../../src/ui/tavern-storage.js';
import { advance, cup, forge, perfectForge, table } from '../fixtures/tavern.js';
import { holdAdmission } from './r3-races.mjs';
import { control, text } from './worlds.mjs';

// Only the two unintegrated W0 blobs get compatibility checks. A missing
// selector on any changed product is a failure, including in fast and all.
const [host, view] = execFileSync('git', ['hash-object', 'src/ui/tavern-app.js', 'src/ui/minigame-view.js'],
  { cwd: new URL('../../', import.meta.url), encoding: 'utf8' }).trim().split('\n');
export const directOpen = host === '59f711b7a11adf57cc00c1fa3ef42e6585c0d915';
export const oldForge = view === 'e6ffbf8edbe996636883c6cc7e0c4d6d9555de21';
const lobby = '.tavern-lobby[data-state="idle"]';
const board = '[data-testid="forge-table"]', receipt = '[data-testid="forge-receipt"]';
const initial = (seed = 16) => tavernRules.open(null, table(forge, seed));
const publicView = state => tavernRules.replay(state.active).scene.view;
const at14 = seed => advance(initial(seed), ...perfectForge.slice(0, 4));
const skip = ['mg-claim', 'skip'];
const raw = p => p.evaluate(key => localStorage.getItem(key), TAVERN_KEY);
const read = async p => tavernCodec.decode(await raw(p)).run.state;
const archives = createTavernRules([...TAVERN_TABLES, ...ARCHIVED_TAVERN_TABLES]);
const archived = id => archives.open(null, table(id, 16, 'rogue'));
const timelines = [
  { commands: ['coal', 'coal', 'coal', 'coal', 'coal'], temperature: 25, gold: 2 },
  { commands: ['coal', 'coal', 'vent'], temperature: 2 },
  { commands: ['coal', 'quench'], temperature: 6, gold: 0 },
  { commands: ['coal', 'stoker', 'quench'], temperature: 8, gold: 0 },
  { commands: ['coal', 'coal', 'vent', 'coal', 'coal', 'coal', 'coal'], temperature: 21, phase: 'claim' },
];

function verifyRows(rows, active = null) {
  assert.deepEqual(rows.map(r => [r.order, r.status]), [1, 2, 3].map(i =>
    [i, !active ? 'idle' : active === i ? 'active' : 'locked']));
}

function verifyPair(left, right) {
  for (const key of ['dom', 'ax', 'css', 'network', 'audio', 'motion']) {
    assert.ok(Object.hasOwn(left, key));
    assert.deepEqual(left[key], right[key], 'Hidden coal leaked through ' + key);
  }
}

function fixtureChecks(h) {
  assert.deepEqual(h.schedule('lobby').map(c => c.id), ['lobby/', 'lobby/sgstory/']);
  assert.equal(new Set(h.matrix.map(s => JSON.stringify(s))).size, 16);
  const { rows } = projectTavernLobby();
  verifyRows(rows);
  assert.throws(() => verifyRows([...rows, rows[2]]), assert.AssertionError);
  assert.deepEqual(rows.map(r => r.start.confirm), [true, true, false]);
  assert.deepEqual(ARCHIVED_TAVERN_TABLES.map(t => t.gameId), ['kiln-cup-duel/1', 'dwarven-vein-dig/1']);
  for (const { gameId, order } of ARCHIVED_TAVERN_TABLES) {
    const state = tavernCodec.decode(tavernCodec.encode(archived(gameId))).run.state;
    verifyRows(projectTavernLobby({ state }).rows, order);
    assert.throws(() => tavernRules.open(null, table(gameId)), /opening/);
    assert.throws(() => tavernRules.open(state, table()), /opening/);
  }
  const a = at14(16), b = at14(78), before = publicView(a);
  assert.deepEqual(before, publicView(b));
  assert.deepEqual(forgeCue(before), { temperature: 14, room: 7, band: 'amber', peek: null,
    armed: false, remaining: [2, 4, 7] });
  assert.equal(forgeStageMarkup(before), forgeStageMarkup(publicView(b)));
  const after = publicView(advance(a, ['mg-coal']));
  assert.deepEqual([after.temperature, publicView(advance(b, ['mg-coal'])).temperature], [21, 16]);
  assert.deepEqual(planForgeTransition(before, 'mg-coal', after).animations
    .filter(a => ['hammer', 'steam'].includes(a.part)).map(a => [a.part, a.delay, a.duration]),
  [['hammer', 260, 160], ['steam', 420, 260]]);
  assert.equal(forgeClaimCommand(after, 'forge-skip'), null);
  const claim = advance(initial(), ...perfectForge);
  assert.deepEqual(forgeClaimCommand(publicView(claim), 'forge-skip'), skip);
  assert.throws(() => advance(claim, skip, skip), /Missing active/);
  const empty = createTavernRules([{ ...TAVERN_TABLES[0], practiceContext: () => ({ upgrades: [] }) }]);
  const done = perfectForge.reduce(empty.advance, empty.open(null, table(forge, 16)));
  assert.equal(empty.replay(done.last).receipt.gold, 17);
  const channels = { dom: '', ax: [], css: [], network: [], audio: [], motion: [] };
  for (const key of Object.keys(channels))
    assert.throws(() => verifyPair(channels, { ...channels, [key]: '7' }), /Hidden coal/);
}

function instrument() {
  const trace = window.forgeTrace = { audio: [], motion: [], completed: [], clicks: [], seeds: [] };
  const audio = event => {
    trace.audio.push(event);
    if (!location.hash || document.querySelector('.tavern-job-prompt')) window.lobbyAudio(JSON.stringify(event));
  };
  addEventListener('click', e => trace.clicks.push(e.target.closest('[data-control]')?.dataset.control), true);
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (frames, timing) {
    const animation = animate.call(this, frames, timing);
    if (this.dataset.forgeFx) {
      const { delay, duration } = animation.effect.getTiming();
      const part = this.dataset.forgeFx;
      trace.motion.push([part, delay, duration, frames]);
      animation.finished.then(() => trace.completed.push(part), () => {});
    }
    return animation;
  };
  for (const [proto, method] of [[AudioContext.prototype, 'resume'], [AudioScheduledSourceNode.prototype, 'start'],
    [HTMLMediaElement.prototype, 'play']]) {
    const original = proto[method];
    proto[method] = function (...args) {
      audio([method, this.frequency?.value, this.currentSrc]);
      return original.apply(this, args);
    };
  }
  window.AudioContext = new Proxy(AudioContext, { construct(target, args) {
    audio(['context']);
    return Reflect.construct(target, args);
  } });
}

async function ready(p, selector) {
  await p.until(sel => !window.reloading && document.querySelector(sel)?.checkVisibility({ visibilityProperty: true }) &&
    !document.querySelector('[data-pending], [data-checking]'), selector);
  await p.evaluate(async () => { await document.fonts.ready; });
}

async function load(c, state, hash, selector) {
  const { p, url, store } = c;
  const bytes = state ? tavernCodec.encode(state) : null;
  await p.evaluate((key, value, locale, path) => {
    window.reloading = true;
    localStorage.setItem('sgstory.locale.v1', locale);
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
    history.replaceState(null, '', path);
  }, TAVERN_KEY, bytes, p.sample.locale, url + hash);
  const since = store.writes.length;
  await p.command('Page.reload');
  await ready(p, selector);
  assert.equal(await raw(p), bytes);
  assert.equal(store.count(TAVERN_KEY, since), 0);
  assert.equal(await p.evaluate(() => document.documentElement.lang), p.sample.locale);
}

async function reload(c, selector) {
  const { p, store } = c, before = await raw(p), since = store.writes.length;
  await p.evaluate(() => { window.reloading = true; });
  await p.command('Page.reload');
  await ready(p, selector);
  assert.equal(await raw(p), before);
  assert.equal(store.count(TAVERN_KEY, since), 0);
}

async function press(c, id) {
  const { p, h } = c;
  const start = await p.evaluate(() => forgeTrace.clicks.length);
  const allowScroll = id === 'tavern-back';
  if (allowScroll) await p.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: 'center' }), control(id));
  await h.press(p, control(id), { allowScroll });
  assert.deepEqual(await p.evaluate(i => forgeTrace.clicks.slice(i), start), [id]);
}

async function command(c, id, tuple = [id], twice = false) {
  const { p, store } = c, before = await read(p), since = store.writes.length;
  const expected = advance(before, tuple);
  const reduced = ['combined', 'reduced'].includes(p.sample.mode);
  const afterView = expected.active ? publicView(expected) : tavernRules.replay(expected.last).receipt;
  const expectedFx = oldForge ? 0 : planForgeTransition(publicView(before), tuple[0], afterView, { reduced }).animations.length;
  const fxStart = await p.evaluate(() => forgeTrace.completed.length);
  if (twice) await holdAdmission(p);
  try {
    await press(c, id);
    if (twice) {
      await p.until(() => !!document.querySelector('[data-pending]'));
      await p.tap(control(id));
      assert.equal(store.count(TAVERN_KEY, since), 0);
    }
  } finally {
    if (twice) await p.evaluate(() => { window.releaseAdmission = true; });
  }
  await ready(p, expected.active ? board : receipt);
  // The board can be ready before the lazy Forge import starts the timeline.
  if (expectedFx > 0) await p.until(n => forgeTrace.completed.length >= n, fxStart + expectedFx);
  await p.evaluate(async () => {
    await Promise.all(document.getAnimations().filter(a => a.effect.target?.dataset.forgeFx).map(a => a.finished));
  });
  assert.equal(store.count(TAVERN_KEY, since), 1, id);
  assert.deepEqual(await read(p), expected);
  return expected;
}

export async function checkHeat(p, temperature, locale) {
  assert.equal(await text(p, '.forge-temperature'), temperature + '°');
  if (oldForge) return;
  const band = temperature > 21 ? 'overheat' : temperature === 21 ? 'perfect' :
    temperature >= 17 ? 'danger' : temperature >= 14 ? 'amber' : 'cold';
  assert.equal(await p.evaluate(() => document.querySelector('.forge-stage').dataset.heat), band);
  assert.equal(await text(p, '.forge-readout b'),
    (locale === 'en' ? 'Room for ' : '还能承受 ') + Math.max(0, 21 - temperature) + '°');
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.forge-scale span')].map(e => e.textContent)),
    ['0', '14', '17', '21']);
}

async function finish(c) {
  const { p } = c;
  const claim = publicView(await read(p));
  assert.deepEqual([claim.phase, claim.upgrades.length, claim.gold], ['claim', 10, 9]);
  assert.equal(await p.evaluate(() => !!document.querySelector('dialog[open], .forge-upgrades')), false);
  if (!oldForge) {
    const en = p.sample.locale === 'en';
    assert.equal(await text(p, control('forge-skip')), en ? 'Finish' : '收工');
    assert.equal(await text(p, control('forge-claim')), en ? 'Samples' : '查看样张');
  }
  const state = await command(c, 'forge-skip', skip);
  const result = tavernRules.replay(state.last).receipt;
  assert.deepEqual([result.outcome, result.gold, result.upgrade], ['perfect', 9, undefined]);
  await reload(c, receipt);
}

async function checkLobby(c) {
  const { p, h } = c;
  const result = await p.evaluate(() => {
    const header = document.querySelector('.tavern-header');
    return { height: header.getBoundingClientRect().height, scroll: [scrollX, scrollY],
      nested: !!document.querySelector('button button, a button, button a, [data-control^="practice-"], .tavern-job-prompt'),
      enabled: [...document.querySelectorAll('[data-control^="play-"]')].map(e =>
        !e.disabled && e.getAttribute('aria-disabled') !== 'true'),
      rows: [...document.querySelectorAll('.tavern-lobby article')].map(e => ({
        order: +e.dataset.order, status: e.dataset.state, svg: e.querySelector('svg').outerHTML,
        copy: ['h2', '.tavern-row-action', '.tavern-row-origin', '.tavern-row-best'].map(s => e.querySelector(s).innerText),
      })) };
  });
  verifyRows(result.rows);
  assert.deepEqual(result.enabled, [true, true, true]);
  assert.ok(result.height >= 54 && !result.nested);
  assert.deepEqual(result.scroll, [0, 0]);
  assert.equal(new Set(result.rows.map(r => r.svg)).size, 3);
  const expected = projectTavernLobby({ locale: p.sample.locale }).rows;
  assert.deepEqual(result.rows.map(r => r.copy), expected.map(r => [r.title, r.action, r.origin, r.bestText]));
  const { rects } = await h.geometry(p, '.tavern-header a, .tavern-header button, .tavern-subheader button, .tavern-lobby button');
  assert.equal(rects.length, 9);
  for (const [i, r] of rects.entries()) {
    assert.ok(r.height >= 46, r.id);
    for (const other of rects.slice(i + 1))
      assert.ok(Math.max(other.left - r.right, r.left - other.right, other.top - r.bottom, r.top - other.bottom) >= 7,
        r.id + ' / ' + other.id);
  }
  assert.deepEqual(rects.filter(r => r.id.startsWith('play-')).map(r => r.id), ['play-1', 'play-2', 'play-3']);
  const since = c.store.writes.length;
  for (const id of ['rules-1', 'rules-2', 'rules-3', 'settings']) {
    await press(c, id);
    await ready(p, '#tavern-sheet[open]');
    await h.key(p, 'Escape');
    await p.until(id => !document.querySelector('dialog[open]') && document.activeElement.dataset.control === id, id);
  }
  assert.equal(c.store.writes.length, since);
  assert.deepEqual(await p.evaluate(() => forgeTrace.audio), []);
  return rects;
}

async function checkLock(c, state, order) {
  const { p, store } = c;
  const since = store.writes.length;
  await ready(p, '.tavern-lobby[data-state="active"]');
  const rows = await p.evaluate(() => [...document.querySelectorAll('.tavern-lobby article')].map(e => ({
    order: +e.dataset.order, status: e.dataset.state, reason: e.querySelector('.tavern-row-lock')?.innerText,
    legacy: e.querySelector('.tavern-row-legacy')?.innerText, job: e.querySelector('.tavern-row-job')?.innerText,
    disabled: e.querySelector('[data-control^="play-"]').getAttribute('aria-disabled') === 'true',
  })));
  verifyRows(rows, order);
  const expected = projectTavernLobby({ state, locale: p.sample.locale }).rows[order - 1];
  assert.equal(rows[order - 1].job, expected.job.label);
  if (expected.legacy) assert.equal(rows[order - 1].legacy, expected.legacyLabel);
  for (const row of rows.filter(r => r.order !== order)) {
    assert.ok(row.disabled && row.reason);
    await press(c, 'play-' + row.order);
    await press(c, 'rules-' + row.order);
    await ready(p, '#tavern-sheet[open]');
    await c.h.key(p, 'Escape');
  }
  await press(c, 'leave-' + order);
  await ready(p, control('tavern-confirm-leave'));
  await press(c, 'tavern-close');
  await press(c, 'play-' + order);
  await ready(p, '[data-testid$="-table"]');
  assert.equal(store.count(TAVERN_KEY, since), 0);
  assert.deepEqual(await read(p), state);
}

async function openTable(c, order) {
  const { p, store } = c, since = store.writes.length;
  const job = order === 2 ? 'rogue' : 'warrior';
  await p.evaluate(() => {
    const native = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = words => {
      if (words instanceof Uint32Array && words.length === 1) {
        forgeTrace.seeds.push(16);
        return words.fill(16);
      }
      return native(words);
    };
  });
  const play = 'play-' + order;
  if (order !== 3) {
    await press(c, play);
    await ready(p, control('job-back'));
    await c.h.geometry(p, '.tavern-job-prompt button');
    await press(c, 'job-rogue');
    await press(c, 'job-back');
    await ready(p, lobby);
    await press(c, play);
    await ready(p, control('job-confirm'));
    await press(c, 'job-' + job);
    assert.equal(await p.evaluate(() => document.querySelector('[data-control="job-confirm"]').dataset.job), job);
  }
  assert.deepEqual(await p.evaluate(() => [forgeTrace.seeds, forgeTrace.audio]), [[], []]);
  assert.equal(store.writes.length, since);
  const id = order === 3 ? play : 'job-confirm';
  await holdAdmission(p);
  try {
    await press(c, id);
    await p.until(() => !!document.querySelector('[data-pending]'));
    await p.tap(control(id));
    assert.equal(store.count(TAVERN_KEY, since), 0);
  } finally { await p.evaluate(() => { window.releaseAdmission = true; }); }
  const selector = [board, '[data-testid="pantheon-table"]', '[data-testid="dig-table"]'][order - 1];
  await ready(p, selector);
  const { active, revision } = await read(p);
  assert.equal(revision, 0);
  assert.deepEqual([active.gameId, active.practiceJobId, active.seed, active.commands],
    [TAVERN_TABLES[order - 1].gameId, job, 16, []]);
  assert.deepEqual(await p.evaluate(() => forgeTrace.seeds), [16]);
  assert.equal(store.count(TAVERN_KEY, since), 1);
  assert.equal(await p.evaluate(() => !!document.querySelector('.tavern-job-prompt')), false);
}

async function snapshot(c, seed) {
  const { p, network } = c, start = network.length;
  // Include the actual arrival at 14° so a seed-dependent tone or animation
  // cannot hide behind an otherwise identical cold-rendered board.
  await load(c, advance(initial(seed), ...perfectForge.slice(0, 3)), '#table', board);
  assert.deepEqual(await command(c, 'mg-coal'), at14(seed));
  await checkHeat(p, 14, p.sample.locale);
  const data = await p.evaluate(() => {
    const root = document.querySelector('#tavern-page');
    const css = [root, ...root.querySelectorAll('*')].map(e => {
      const style = getComputedStyle(e);
      return [[...style].map(key => style.getPropertyValue(key)).join('|'),
        ...['::before', '::after'].map(pseudo => {
          const s = getComputedStyle(e, pseudo);
          return [s.content, s.backgroundImage, s.animationName, s.animationDuration];
        })];
    });
    return { dom: root.outerHTML, css, motion: forgeTrace.motion, audio: forgeTrace.audio };
  });
  const ax = (await p.command('Accessibility.getFullAXTree')).nodes.map(n =>
    [n.role?.value, n.name?.value, n.description?.value, n.value?.value,
      n.properties?.map(prop => [prop.name, prop.value.value])]);
  const requests = network.slice(start).sort();
  assert.ok(requests.some(([type]) => type === 'Document'));
  assert.ok(ax.some(([, name]) => name?.includes('14°')));
  const result = await command(c, 'mg-coal');
  assert.equal(publicView(result).temperature, seed === 16 ? 21 : 16);
  return { ...data, ax, network: requests };
}

async function rejectWrite(c) {
  const { p, store } = c;
  await load(c, at14(16), '#table', board);
  const before = await raw(p), since = store.writes.length;
  await p.evaluate(key => {
    const native = Storage.prototype.setItem;
    Storage.prototype.setItem = function (id, value) {
      if (id === key) {
        window.rejected = true;
        throw new DOMException('Injected rejection', 'QuotaExceededError');
      }
      return native.call(this, id, value);
    };
  }, TAVERN_KEY);
  await press(c, 'mg-coal');
  await ready(p, control('tavern-reload'));
  assert.equal(await raw(p), before);
  assert.equal(store.count(TAVERN_KEY, since), 0);
  assert.deepEqual(await p.evaluate(() => [window.rejected, forgeTrace.motion,
    forgeTrace.audio.filter(([method]) => method === 'start' || method === 'play'),
    !!document.querySelector('[data-forge-fx="stamp"], [data-testid="forge-receipt"]')]), [true, [], [], false]);
  await reload(c, board);
  await checkHeat(p, 14, p.sample.locale);
}

async function trajectory(c, thorough) {
  const { p } = c, { locale, mode } = p.sample;
  await checkHeat(p, 0, locale);
  for (const [i, tuple] of perfectForge.entries()) {
    const temperature = [0, 3, 8, 14, 21, 21][i];
    const state = await command(c, tuple[0], tuple, thorough && i === 1);
    const value = publicView(state);
    assert.deepEqual([value.temperature, value.peek, value.phase], [temperature, i ? null : 3, i === 5 ? 'claim' : 'play']);
    await checkHeat(p, temperature, locale);
    if (!i) assert.match(await text(p, '.forge-preview'), /\+3°/);
    if (i === 3) {
      assert.match(await text(p, '.forge-values'), /^\+2\s+\+4\s+\+7$/);
      assert.doesNotMatch(await text(p, '.forge-preview'), /\+\d+°/);
    }
    if (i === 4) {
      assert.equal(state.last, null);
      await c.h.hitTest(p, control('mg-take-out'));
      if (!oldForge) {
        assert.equal(await text(p, '.forge-now'), locale === 'en' ? 'Take Out Now' : '现在出炉');
        await ready(p, '[data-forge-fx="stamp"]');
        const fx = await p.evaluate(() => forgeTrace.motion.filter(([id]) => ['hammer', 'steam'].includes(id))
          .map(row => row.slice(0, 3)));
        const reduced = ['combined', 'reduced'].includes(mode);
        assert.deepEqual(fx, reduced ? [] : [['hammer', 260, 160], ['steam', 420, 260]]);
        assert.deepEqual(await p.evaluate(() => forgeTrace.completed.filter(id => ['hammer', 'steam'].includes(id))),
          reduced ? [] : ['hammer', 'steam']);
      }
    }
    if (thorough) {
      await reload(c, board);
      await checkHeat(p, temperature, locale);
      assert.deepEqual(await read(p), state);
    }
  }
  await finish(c);
}

async function branches(c) {
  const { p } = c;
  for (const { commands, temperature, gold, phase } of timelines) {
    await load(c, initial(), '#table', board);
    let state;
    for (const verb of commands) state = await command(c, 'mg-' + verb);
    await checkHeat(p, temperature, p.sample.locale);
    if (gold === undefined) assert.equal(publicView(state).phase, phase ?? 'play');
    else assert.equal(tavernRules.replay(state.last).receipt.gold, gold);
  }
  await p.command('Network.setCacheDisabled', { cacheDisabled: true });
  try { verifyPair(await snapshot(c, 16), await snapshot(c, 78)); }
  finally { await p.command('Network.setCacheDisabled', { cacheDisabled: false }); }
  await rejectWrite(c);
}

// Correlate a Cup grant with the saved game on the committed route. Keep the
// previous document's entry while its final requests drain during navigation.
export async function cupRoutes(p, ledger) {
  const routes = new Map();
  let loader;
  p.on('Page.frameNavigated', ({ frame }) => { if (!frame.parentId) loader = frame.loaderId; });
  await p.command('Runtime.addBinding', { name: 'tavernCupRoute' });
  p.on('Runtime.bindingCalled', ({ name, payload }) => {
    if (name !== 'tavernCupRoute') return;
    const route = JSON.parse(payload);
    routes.set(loader, route);
    if (route?.key) ledger?.table(cup);
  });
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${() => {
    const get = Storage.prototype.getItem;
    const report = () => {
      if (window.reloading) return;
      const path = location.pathname, key = history.state?.routeKey;
      const slot = location.hash === '#table' ? 'active' : location.hash === '#receipt' ? 'last' : null;
      const raw = slot && path.endsWith('/tavern.html') && get.call(localStorage, 'sgstory.tavern.v1');
      const table = raw && JSON.parse(JSON.parse(raw).snapshot)[slot];
      window.tavernCupRoute(JSON.stringify(table?.gameId === 'kiln-cup-duel/2' ? { path, key } : null));
    };
    for (const name of ['pushState', 'replaceState']) {
      const native = history[name];
      history[name] = function (...args) {
        const result = native.apply(this, args);
        report();
        return result;
      };
    }
    addEventListener('popstate', report);
    addEventListener('pageshow', report);
  }})();` });
  return routes;
}

async function context(h, p, prefix, site) {
  const url = new URL(prefix + 'tavern.html', p.url).href;
  const store = await h.monitor(p), network = [];
  const ledger = !site && !directOpen ? await h.sourceLedger(p, prefix) : null;
  const cinema = new Set();
  if (site) {
    const entryIds = name => {
      const { entry, critical } = site.entries[name];
      return [entry, ...critical];
    };
    const common = new Set(['index', 'tavern', 'tavern-lobby', 'table-kiln-cup-duel'].flatMap(entryIds));
    for (const id of entryIds('table-cup-cinema'))
      if (!common.has(id)) cinema.add(site.assets[id].url);
    assert.equal([...cinema].filter(url => url.endsWith('.webp')).length, 22, 'Missing Pantheon images');
    const entryUrl = site.assets[site.entries['table-cup-cinema'].entry].url;
    assert.ok(entryUrl.endsWith('.js') && cinema.has(entryUrl), 'Missing cinema JS entry');
    assert.ok(cinema.size >= 23, 'Missing cinema closure');
  }
  const routes = await cupRoutes(p, ledger);
  p.on('Network.requestWillBeSent', ({ request, type, loaderId }) => {
    const path = new URL(request.url).pathname;
    network.push([type, request.method, request.url]);
    if (routes.get(loaderId)?.key) return;
    if (directOpen && /^\/(sgstory\/)?src\/ui\/pantheon-(art|audio|fx)\.js$/.test(path)) return;
    assert.ok(!cinema.has(path.slice(prefix.length)), 'Unexpected cinema asset ' + path);
    assert.doesNotMatch(path, /\/art\/pantheon\/|\/(?:pantheon-(?:art|audio|fx)|table-cinema)\.js$|\.(?:wav|mp3|ogg)$/);
  });
  await p.command('Runtime.addBinding', { name: 'lobbyAudio' });
  p.on('Runtime.bindingCalled', ({ name, payload }) => {
    if (name === 'lobbyAudio') assert.fail('Unexpected lobby audio ' + payload);
  });
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: '(' + instrument + ')()' });
  await p.command('Page.navigate', { url });
  await ready(p, directOpen ? '.tavern-lobby' : lobby);
  return { h, p, store, url, network };
}

// Also exercise the Tavern branch in the standalone Story/Sandbox regression.
export async function tavernFinish(h, p) {
  await h.configure(p, { width: 390, height: 844, locale: 'en', mode: 'reduced' });
  const c = await context(h, p, '/');
  await load(c, advance(initial(), ...perfectForge), '#table', board);
  await finish(c);
  c.store.isolated([TAVERN_KEY]);
  assert.deepEqual(p.errors, []);
}

async function cell(c, sample, thorough) {
  const { h, p, store } = c;
  await h.configure(p, sample);
  await load(c, null, '', lobby);
  assert.deepEqual(await p.evaluate(() => [innerWidth, innerHeight, devicePixelRatio,
    matchMedia('(prefers-reduced-motion: reduce)').matches]),
  [sample.width, sample.height, 1, ['combined', 'reduced'].includes(sample.mode)]);
  const rects = await checkLobby(c);
  await openTable(c, 1);
  const opened = await read(p);
  await press(c, 'settings');
  await press(c, 'tavern-back');
  await checkLock(c, opened, 1);
  await trajectory(c, thorough);
  if (thorough) await branches(c);
  for (const { gameId, order } of ARCHIVED_TAVERN_TABLES) {
    const state = archived(gameId);
    await load(c, state, '', '.tavern-lobby[data-state="active"]');
    await checkLock(c, state, order);
    await reload(c, order === 2 ? '[data-testid="cup-table"]' : '[data-testid="dig-table"]');
    assert.deepEqual(await read(p), state);
    if (thorough) {
      await press(c, 'settings');
      await press(c, 'tavern-back');
      await ready(p, control('leave-' + order));
      const since = store.writes.length;
      await press(c, 'leave-' + order);
      await ready(p, control('tavern-confirm-leave'));
      assert.equal(store.count(TAVERN_KEY, since), 0);
      await press(c, 'tavern-confirm-leave');
      const result = order === 2 ? '[data-testid="cup-receipt"]' : '[data-testid="dig-receipt"]';
      await ready(p, result);
      assert.equal(store.count(TAVERN_KEY, since), 1);
      assert.deepEqual(await read(p), advance(state, ['mg-forfeit']));
      await reload(c, result);
    }
  }
  await load(c, null, '', lobby);
  await openTable(c, 3);
  await load(c, null, '', lobby);
  await openTable(c, 2);
  store.isolated([TAVERN_KEY]);
  assert.deepEqual(p.errors, []);
  return { sample, rects, thorough };
}

export async function run(h, opts) {
  fixtureChecks(h);
  const { prefix, root, fast } = opts;
  const pending = directOpen && oldForge && opts.caseId === 'lobby' && !root;
  if (!pending) assert.ok(!directOpen && !oldForge, 'Full E5 requires T2 and VIEW');
  const driver = pending ? await h.selfTest(h, opts) : null;
  const site = root ? await h.graph(root) : null;
  const server = root ? await h.releaseOrigin({ root }) : await h.portalOrigin();
  let p;
  try {
    p = await h.openChromium(h.binary, { url: server.url });
    const sample = { width: 390, height: 844, locale: prefix === '/' ? 'zh-CN' : 'en', mode: 'standard' };
    await h.configure(p, sample);
    const c = await context(h, p, prefix, site);
    if (pending) {
      const productPending = ['T2 lobby geometry, confirmation, mutual exclusion, archives and M0 isolation',
        'VIEW public gauge, hammer/steam and Finish/Samples presentation'];
      console.warn(opts.id, 'W0 product-pending:', productPending.join(', '));
      await load(c, initial(), '#table', board);
      await trajectory(c, true);
      await branches(c);
      c.store.isolated([TAVERN_KEY]);
      assert.deepEqual(p.errors, []);
      return { mode: 'W0 driver + fixtures + live Forge', driver, matrix: h.matrix, productPending };
    }
    const samples = fast ? [sample] : h.matrix;
    const cells = [];
    for (const s of samples) cells.push(await cell(c, s, fast || s.width === 390));
    return { mode: site ? 'compiled' : 'source', expected: samples.length, run: cells.length, cells };
  } finally {
    await p?.close();
    await server.close();
  }
}
