import assert from 'node:assert/strict';
import { dispatch } from '../../src/engine/run.js';
import { deserializeState } from '../../src/engine/serialize.js';
import { createKiln, dispatchKiln, resolveVerb } from '../../src/engine/kiln-contract.js';
import { createCustomRun } from '../../src/engine/custom-run.js';
import { sealTowerLedgerPages } from '../../src/engine/tower-serialize.js';
import { SAVE_KEY, saveRun } from '../../src/ui/storage.js';
import { KILN_SAVE_KEY, kilnCodec } from '../../src/ui/kiln-storage.js';
import { kilnTranslator } from '../../src/ui/kiln-copy.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { CUSTOM_SAVE_KEY, customCodec } from '../../src/ui/custom-storage.js';
import { TAVERN_KEY, tavernCodec } from '../../src/ui/tavern-storage.js';
import { towerPageKey, WORLDS_SAVE_KEY, worldsTowerCodec } from '../../src/ui/tower-storage.js';
import { readyForAct3 } from '../fixtures/tower-act3-policy.js';
import { openCup } from '../fixtures/tavern.js';
import { proportionsFixtures } from '../fixtures/proportions.js';
import { nextStarterAction } from '../fixtures/kiln.js';

const control = id => `[data-control="${id}"]`;
const back = '.legacy-banner a';
const hud = back + ', .hud button, .hud a';
const buttons = ':is(button, a[href], input, select, summary)';
const group = hud + ', .bands button';
const phase = (p, name) => p.until(name => document.querySelector('.bands')?.dataset.phase === name &&
  !document.querySelector('#game[data-save-pending]'), name);
const snapshot = p => p.evaluate(() => ({ ...localStorage }));
const visible = (p, selector) => p.until(sel => document.querySelector(sel)?.checkVisibility(), selector);
const pin = p => p.evaluate(() => window.__SG_RELEASE__?.buildId);
const lang = p => p.sample.locale === 'en' ? 'en' : 'zh';

async function monitor(p) {
  const log = { reads: [], writes: [], audio: 0 };
  await p.command('Runtime.addBinding', { name: 'legacyEvent' });
  p.on('Runtime.bindingCalled', ({ name, payload }) => {
    if (name !== 'legacyEvent') return;
    const [kind, key] = JSON.parse(payload);
    if (kind === 'audio') log.audio++;
    else log[kind].push(key);
  });
  // Keep the ledger across document changes, including writes from pagehide.
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    for (const method of ['getItem', 'setItem', 'removeItem', 'clear']) {
      const native = Storage.prototype[method];
      Storage.prototype[method] = function (...args) {
        if (this === localStorage) legacyEvent(JSON.stringify([method === 'getItem' ? 'reads' : 'writes', args[0]]));
        return native.apply(this, args);
      };
    }
    document.addEventListener('play', () => legacyEvent('["audio"]'), true);
    for (const proto of [AudioBufferSourceNode.prototype, OscillatorNode.prototype]) {
      const native = proto.start;
      proto.start = function (...args) { legacyEvent('["audio"]'); return native.apply(this, args); };
    }
  })()` });
  return log;
}

async function navigate(p, path, selector) {
  await p.command('Page.navigate', { url: new URL(path, p.url).href });
  await visible(p, selector);
}

async function ready(p, mode, state) {
  await phase(p, state);
  await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(img => img.decode()));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const zh = lang(p) === 'zh';
  const info = await p.evaluate(() => {
    const banner = document.querySelector('.legacy-banner');
    const link = banner.querySelector('a');
    return [banner.querySelector('strong').textContent, link.innerText, link.href,
      banner.getBoundingClientRect().height, banner.getBoundingClientRect().bottom,
      document.querySelector('.hud').getBoundingClientRect().top,
      [...document.querySelectorAll('.hud [data-control]')].map(e => e.dataset.control)];
  });
  assert.deepEqual(info, [zh ? '旧版冒险 · 进度独立' : 'Legacy · Separate save', zh ? '回当前故事' : 'Back to Story',
    p.story, 48, 48, 48, mode === 'classic' ? ['recent-results', 'deck', 'map', 'relics', 'settings'] :
      state === 'brief' ? ['settings'] : ['deck', 'items', 'settings']]);
  if (mode === 'kiln') assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.hud nav a')].map(a => a.href)),
    ['worlds', 'custom'].map(id => new URL(id + '.html', p.story).href));
}

async function sizes(p, scope = '.bands') {
  const result = await p.evaluate((scope, buttons) => {
    const nodes = [...document.querySelector(scope).querySelectorAll(buttons)].filter(e => e.checkVisibility());
    return nodes.map(e => {
      const { width, height } = e.getBoundingClientRect();
      return [e.dataset.control || e.dataset.cardId || e.innerText, width, height];
    });
  }, scope, buttons);
  assert.ok(result.length);
  for (const [id, w, h] of result) assert.ok(w >= 44 && h >= 44, `${scope} ${id}: ${w}×${h}`);
}

async function fresh(h, p, mode) {
  await ready(p, mode, mode === 'classic' ? 'base' : 'brief');
  await sizes(p);
  await h.geometry(p, hud);
  const selector = mode === 'classic' ? '.hand [data-card-id]' : '.kiln-heroes button';
  assert.equal((await h.geometry(p, selector)).rects.length, 2);
}

async function warrior(h, p) {
  await p.evaluate(() => {
    const input = document.querySelector('#kiln-seed');
    input.value = '73';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await h.press(p, control('embark-warrior'), { group });
  await ready(p, 'kiln', 'landing');
  const state = kilnCodec.decode((await snapshot(p))[KILN_SAVE_KEY]).run.state;
  assert.deepEqual([state.heroId, state.visit, state.player.gold, state.seed], ['warrior', 1, 99, '73']);
  const t = kilnTranslator(lang(p));
  assert.deepEqual(await p.evaluate(() => ['.kiln-kicker', '.gold'].map(sel => document.querySelector(sel).innerText)),
    [t('visitNumber', 1), t('goldShort', 99)]);
  await sizes(p);
  return state;
}

async function audit(h, p, opts, log, origin) {
  const mode = opts.frame.id === '05-classic-entry' ? 'classic' : 'kiln';
  const steps = [mode + '.html'];
  await navigate(p, steps[0], back);
  await fresh(h, p, mode);
  assert.deepEqual(log.writes, []);
  let state;
  if (mode === 'kiln') {
    state = await warrior(h, p);
    steps.push('seed 73', 'Warrior');
    assert.deepEqual(log.writes, [KILN_SAVE_KEY]);
  }
  const geometry = await h.geometry(p, hud + ', .bands [data-card-id], .tray [data-kiln-fixed]');
  const observed = await p.evaluate(() => ({
    font: getComputedStyle(document.body).font, text: document.querySelector('#game').innerText,
    frameMs: performance.now(), buildId: window.__SG_RELEASE__.buildId,
  }));
  await h.capture(p, opts.frame, { ...observed, ...geometry, prefix: opts.prefix, steps,
    fixture: mode + ' empty slot', pace: 'standard', seed: state?.seed ?? null, seedType: state ? typeof state.seed : null,
    before: {}, after: Object.keys(await snapshot(p)), ...log, network: origin.requests.length, revision: state?.revision ?? null });
}

// Chrome's speculative scanner may resolve a relative URL before the
// immutable document's bootstrap installs <base>. Record these failures
// separately and require the exact canonical stylesheet/module to succeed.
function checkResources(p, origin, id) {
  const immutable = new URL('r/' + id + '/', p.url).href;
  const failures = new Set();
  for (const error of p.errors) {
    const url = error.entry?.source === 'security' ? error.entry.text.match(/style from '([^']+)'/)?.[1] :
      error.entry?.url ?? error.response?.url ?? error.url;
    assert.ok(url?.startsWith(immutable), JSON.stringify(error).slice(0, 500));
    const path = url.slice(immutable.length);
    assert.ok(/^o\/[a-f0-9]{64}\.css$/.test(path) || path.startsWith('r/' + id + '/js/') && path.endsWith('.js'), url);
    const canonical = new URL(path, p.url).pathname;
    assert.ok(origin.requests.some(r => r.pathname === canonical && r.status === 200), canonical);
    failures.add(url);
  }
  return [...failures];
}

export async function run(h, opts) {
  const origin = await h.releaseOrigin({ root: opts.root, edge: false });
  try {
    const url = new URL(opts.prefix, origin.url).href;
    const p = await h.openChromium(h.binary, { url, profileDir: h.out });
    try {
      p.story = new URL('r/' + h.buildId + '/worlds.html#start', url).href;
      const sample = opts.frame ?? { width: 390, height: 844, locale: 'en' };
      await h.configure(p, sample);
      await p.command('Page.addScriptToEvaluateOnNewDocument', { source:
        `try { localStorage.setItem('${LOCALE_KEY}', '${lang(p)}'); } catch {}` });
      const log = await monitor(p);
      p.pagerMotion = [];
      if (opts.audit) await audit(h, p, opts, log, origin);
      else await matrix(h, p, log);
      const preloadErrors = checkResources(p, origin, h.buildId);
      return { requests: origin.requests.length, preloadErrors, pagerMotion: p.pagerMotion };
    } finally { await p.close(); }
  } finally { await origin.close(); }
}

const gear = '[data-control="settings"], [data-control="open-settings"]';
async function enter(p, selector) {
  await p.evaluate(sel => document.querySelector(sel).focus(), selector);
  assert.equal(await p.evaluate(sel => document.activeElement.matches(sel), selector), true, selector);
  await p.key('Enter', 13);
}

async function settings(h, p, legacy = false) {
  const panel = '[data-release-panel]';
  const copy = '[data-release-action="copy"]';
  const check = '[data-release-action="check"]';
  await visible(p, gear);
  if (legacy) await h.press(p, '.hud ' + control('settings'), { group });
  else await p.tap(gear);
  await visible(p, panel + ' ' + check);
  assert.equal(await pin(p), h.buildId);
  await enter(p, panel + ' summary');
  await visible(p, copy);
  assert.deepEqual(await p.evaluate((panel, copy, check) => {
    const section = document.querySelector(panel);
    const button = section.querySelector(copy);
    return [section.querySelector('code').textContent, button.dataset.releaseValue, button.disabled,
      section.querySelector(check).disabled];
  }, panel, copy, check), [h.buildId, h.buildId, false, false]);
  if (legacy) {
    await sizes(p, 'dialog[open]');
    if (await p.evaluate(() => !!document.querySelector('.kiln-sheet[open]'))) {
      assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.kiln-sheet[open] nav a')].map(a => a.href)),
        ['worlds', 'custom'].map(id => new URL(id + '.html', p.story).href));
    }
  }
  await enter(p, copy);
  await p.until(() => window.copiedBuild !== undefined);
  assert.equal(await p.evaluate(() => window.copiedBuild), h.buildId);
  await enter(p, check);
  await visible(p, '[data-release-action="verify"]');
  await enter(p, '[data-release-action="cancel"]');
  assert.equal(await pin(p), h.buildId);
  await p.key('Escape');
  await p.until(() => !document.querySelector('dialog[open]'));
  if (legacy) await p.until(() => document.activeElement.dataset.control === 'settings');
}

async function allSettings(h, p, log) {
  const entries = ['index', 'worlds', 'custom', 'tavern', 'classic', 'kiln'];
  for (const blocked of [false, true]) {
    if (blocked) await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `
      for (const key of ['localStorage', 'sessionStorage']) Object.defineProperty(window, key, {
        get() { throw new DOMException('Storage blocked', 'SecurityError'); }
      });
    ` });
    for (const entry of entries) {
      try {
        await navigate(p, entry + '.html', gear);
        await settings(h, p, ['classic', 'kiln'].includes(entry));
        assert.deepEqual(log.writes, []);
      } catch (cause) { throw new Error(`${entry} blocked=${blocked}: ${cause.stack}`); }
    }
  }
}

async function fromCamp(h, p, log, mode) {
  const disclosure = '[data-camp-disclosure="legacy"]';
  const link = control('camp-legacy-' + mode);
  await navigate(p, 'worlds.html#camp', disclosure);
  await enter(p, disclosure + ' summary');
  await visible(p, link);
  assert.equal(await p.evaluate(sel => document.querySelector(sel).getAttribute('href'), link), './' + mode + '.html');
  await enter(p, link);
  await visible(p, back);
  await fresh(h, p, mode);
  assert.equal(await pin(p), h.buildId);
  assert.deepEqual(log.writes, []);
  if (mode === 'classic') {
    await p.tap('[data-card-id="embark-warrior"]');
    assert.deepEqual(log.writes, []);
    await p.tap('[data-target-id="portal-f21"]');
    await phase(p, 'blessing');
  } else await warrior(h, p);
  assert.deepEqual(log.writes, [mode === 'classic' ? SAVE_KEY : KILN_SAVE_KEY]);
  await story(h, p, log);
}

async function story(h, p, log) {
  const before = await snapshot(p);
  log.writes.length = 0;
  const documents = [];
  const stop = p.on('Page.frameNavigated', ({ frame }) => { if (!frame.parentId) documents.push(frame.url); });
  await h.press(p, back, { group });
  await p.until(() => !document.querySelector('.legacy-banner') && !!document.querySelector('[data-control]'));
  stop();
  assert.deepEqual(documents, [p.story.split('#')[0]]);
  assert.equal(await p.evaluate(() => location.pathname), new URL('worlds.html', p.url).pathname);
  assert.equal(await pin(p), h.buildId);
  assert.deepEqual(log.writes, []);
  assert.deepEqual(await snapshot(p), before);
}

function classicBytes(state) {
  let bytes;
  assert.ok(saveRun({ setItem: (_, value) => { bytes = value; } }, state, []));
  return bytes;
}

let otherSlots;
function populated() {
  if (otherSlots) return otherSlots;
  const sealed = sealTowerLedgerPages(readyForAct3(32, 'warrior'), { maxPageBytes: 24 * 1024 });
  const pages = Object.fromEntries(sealed.sealedPages.map(page =>
    [towerPageKey(page.campaignId, page.pageIndex), JSON.stringify(page)]));
  assert.ok(Object.keys(pages).length);
  otherSlots = { ...pages,
    [WORLDS_SAVE_KEY]: worldsTowerCodec({ getItem: key => pages[key] ?? null }).encode(sealed.state),
    [CUSTOM_SAVE_KEY]: customCodec.encode(createCustomRun({ seed: 10, runId: 'legacy-test', packIds: ['f21-3'] })),
    [TAVERN_KEY]: tavernCodec.encode(openCup({ seed: 14 })),
  };
  return otherSlots;
}

async function install(p, log, slots) {
  await p.evaluate(slots => {
    localStorage.clear();
    for (const [key, raw] of Object.entries(slots)) localStorage.setItem(key, raw);
  }, slots);
  log.writes.length = 0;
}

async function isolation(h, p, log, states) {
  const kiln = createKiln({ seed: '73', heroId: 'warrior' });
  const slots = { ...populated(), [SAVE_KEY]: classicBytes(states.combat), [KILN_SAVE_KEY]: kilnCodec.encode(kiln),
    [LOCALE_KEY]: 'en' };
  await install(p, log, slots);
  for (const mode of ['classic', 'kiln']) {
    const classic = mode === 'classic';
    const key = classic ? SAVE_KEY : KILN_SAVE_KEY;
    await navigate(p, mode + '.html', back);
    await ready(p, mode, classic ? 'combat' : 'landing');
    assert.deepEqual(log.writes, []);
    assert.deepEqual(await snapshot(p), slots);
    const expected = classic ? dispatch(states.combat, { type: 'END_TURN' }) :
      dispatchKiln(kiln, resolveVerb(kiln, 'landingPass', null).command);
    await h.press(p, control(classic ? 'end-turn' : 'landingPass'), { group });
    await p.until(() => !document.querySelector('#game[data-save-pending]'));
    assert.deepEqual(log.writes, [key]);
    const raw = (await snapshot(p))[key];
    assert.notEqual(raw, slots[key]);
    assert.deepEqual(classic ? deserializeState(JSON.parse(raw).snapshot) : kilnCodec.decode(raw).run.state, expected);
    slots[key] = raw;
    await p.evaluate(() => { window.reloading = true; });
    await p.command('Page.reload');
    await p.until(() => !window.reloading && !!document.querySelector('.bands'));
    await ready(p, mode, expected.phase);
    assert.deepEqual(log.writes, [key]);
    assert.deepEqual(await snapshot(p), slots);
    await story(h, p, log);
  }
}

async function battle(h, p, log, state) {
  const strike = state.combat.hand.find(c => c.cardId === 'strike');
  const enemy = state.combat.enemies[0].id;
  const card = `[data-card-id="${strike.id}"]`, target = `[data-target-id="${enemy}"]`;
  const point = sel => p.evaluate(sel => {
    const { x, y, width, height } = document.querySelector(sel).getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  }, sel);
  const dest = await point(target);
  const pager = () => p.evaluate(() => document.querySelector('.pager')?.getBoundingClientRect().x ?? null);
  const before = await pager();
  await h.press(p, card, { desktop: false, cancel: true, group: hud + ', [data-card-id], [data-target-id], [data-control=end-turn]', hold: async () => {
    await p.command('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [dest] });
    await p.until(() => getComputedStyle(document.querySelector('.targeting-arrow')).visibility === 'visible' &&
      !!document.querySelector('[data-line-preview]:not([hidden]), .forecast-dock:not([hidden])'));
    assert.equal(await p.evaluate(sel => document.querySelector(sel).dataset.dropState, target), 'active');
    const during = await pager();
    if (during !== before) p.pagerMotion.push({ width: p.sample.width, before, during });
  } });
  assert.deepEqual(log.writes, []);
  await p.tap(card);
  assert.deepEqual(log.writes, []);
  await p.tap(target);
  await p.settled();
  assert.deepEqual(log.writes, [SAVE_KEY]);
  assert.deepEqual(deserializeState(JSON.parse((await snapshot(p))[SAVE_KEY]).snapshot),
    dispatch(state, { type: 'PLAY_CARD', cardInstanceId: strike.id, targetId: enemy }));
}

async function layout(h, p, log, states) {
  const combat = structuredClone(states.worst);
  combat.player.gold = 500;
  const start = createKiln({ seed: '73' });
  let reward = dispatchKiln(start, resolveVerb(start, 'landingFight', 'slag-runner').command);
  for (let i = 0; reward.combat && i < 100; i++) reward = dispatchKiln(reward,
    { ...nextStarterAction(reward), revision: reward.revision, contractId: reward.contractId });
  assert.equal(reward.phase, 'reward');
  for (const [width, height] of [[350, 740], [360, 640], [390, 844], [1280, 800]]) {
    await h.configure(p, { width, height, locale: 'en' });
    for (const mode of ['classic', 'kiln']) {
      await install(p, log, {});
      await navigate(p, mode + '.html', back);
      await fresh(h, p, mode);
      assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).fontSize), '18.75px');
      assert.deepEqual(log.writes, []);
      if (mode === 'kiln') {
        await warrior(h, p);
        assert.deepEqual(log.writes, [KILN_SAVE_KEY]);
      } else {
        await h.press(p, '[data-card-id="embark-warrior"]', { group });
        assert.deepEqual(log.writes, []);
        await p.tap('[data-target-id="portal-f21"]');
        await phase(p, 'blessing');
        assert.deepEqual(log.writes, [SAVE_KEY]);
      }
      log.writes.length = 0;
      const controls = await h.geometry(p, hud);
      for (const index of controls.rects.keys()) {
        await h.press(p, hud, { group, index, cancel: true, desktop: false });
      }
      await settings(h, p, true);
      assert.deepEqual(log.writes, []);
      const classic = mode === 'classic';
      const key = classic ? SAVE_KEY : KILN_SAVE_KEY;
      for (const state of classic ? [combat, states.reward] : [reward]) {
        await install(p, log, { [key]: classic ? classicBytes(state) : kilnCodec.encode(state) });
        await navigate(p, mode + '.html', back);
        await ready(p, mode, state.phase);
        await sizes(p);
        await h.geometry(p, hud);
        assert.deepEqual(log.writes, []);
        if (state.phase === 'combat') {
          const ids = () => p.evaluate(() => [...document.querySelectorAll('.hand [data-card-id]')].map(e => e.dataset.cardId));
          const hand = await ids();
          const paged = await p.evaluate(() => document.querySelector('.tray').getBoundingClientRect().height < 380);
          assert.equal(hand.length, paged ? 5 : 10);
          if (paged) {
            await h.press(p, control('next'), { group });
            await sizes(p);
            hand.push(...await ids());
            await h.press(p, control('prev'), { group });
          }
          assert.deepEqual(hand, combat.combat.hand.map(c => c.id));
          assert.match(await p.evaluate(() => document.querySelector('.gold').innerText), /500/);
          await battle(h, p, log, state);
        } else {
          const choice = classic ? '.hand [data-card-id]' : '.kiln-draft button';
          assert.ok(await p.evaluate(sel => document.querySelectorAll(sel).length >= 3, choice));
          const choices = await h.geometry(p, choice);
          for (const index of choices.rects.keys()) {
            await h.press(p, choice, { group, index, cancel: true, desktop: false });
          }
          assert.deepEqual(log.writes, []);
        }
      }
    }
  }
}

async function matrix(h, p, log) {
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `
    Object.defineProperty(navigator.clipboard, 'writeText', { value: async id => { window.copiedBuild = id; } });
  ` });
  for (const mode of ['classic', 'kiln']) await fromCamp(h, p, log, mode);
  const { states } = proportionsFixtures();
  await isolation(h, p, log, states);
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `
    document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '18.75px'; });
  ` });
  await layout(h, p, log, states);
  await install(p, log, {});
  await allSettings(h, p, log);
}
