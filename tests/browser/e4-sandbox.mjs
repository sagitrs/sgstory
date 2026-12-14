import assert from 'node:assert/strict';
import { assertCreated, damagedLegacy, savedCustom, creationKey, defaultCup, pantheonPrinting } from './e5-codecs.mjs';
import { CAMP_HREF, campReturnHref } from '../../src/ui/portal-routes.js';
import { card, closeModal, control, modal, monitor, navigate, press, raw, ready, reload,
  target, text, waitModal } from './worlds.mjs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { holdAdmission, observeTurns } from './r3-races.mjs';
import { CUSTOM_SAVE_KEY as KEY, customCodec } from '../../src/ui/custom-storage.js';
import { LOCALE_KEY } from '../../src/ui/i18n.js';
import { createSandboxRun, dispatchCustom, isInstantPlaytest } from '../../src/engine/custom-run.js';
import { sandboxPoolFromPreset } from '../../src/engine/sandbox-deal.js';
import { endpointTargetName, formatSourceLine, sourceLabel } from '../../src/ui/sandbox-pool-copy.js';
import { MINIGAME_PRINTINGS } from '../../src/worlds/minigame-printings.js';
import { encounterEndpoint } from '../../src/worlds/encounter-catalog.js';
import { profiles, unnamed } from '../fixtures/e4-source-cases.mjs';
import { at, bossPrintings, poolFor, start, until } from '../fixtures/sandbox-policy.js';

export async function assertSandbox(p, locale) {
  const zh = locale === 'zh-CN';
  assert.equal(await text(p, '.sandbox-entry h1'), zh ? '沙盘' : 'Sandbox');
  assert.equal(await text(p, '.sandbox-entry header p'), zh ? '独立存档 · 不推进故事进度' : 'Separate save · No Story progress');
  assert.equal(await text(p, '.portal-back'), zh ? '回营' : 'Back to Camp');
  assert.equal(await text(p, '.portal-header ' + control('settings')), zh ? '设置' : 'Settings');
  assert.deepEqual(await p.evaluate(() => [document.querySelector('.portal-back').getAttribute('href'),
    document.querySelectorAll('.portal-nav').length]), [CAMP_HREF, 0]);
}

export async function expandExpert(p) {
  await press(p, '.sandbox-expert:not([open]) > summary');
  await p.until(() => !!document.querySelector('.sandbox-expert[open] #custom-seed'));
}

// The Story entry barrier opens the coordinator even on a fresh profile.
// Release reloads also read both Custom generations. Keep the original ledger
// intact so failed opens, other slots and all mutations remain observable.
export async function monitorStoryReads(p, includeCustom = false) {
  await monitor(p);
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${includeCustom => {
    const opens = new WeakMap();
    window.storyReads = new Set();
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      const request = open.apply(this, args);
      const row = window.writes.at(-1);
      if (args[0] === 'sgstory.save-coordinator' && args[1] === 1 && row?.[1] === 'open') {
        request.addEventListener('success', () => opens.set(request.result, row));
      }
      return request;
    };
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const result = get.call(this, key);
      const tx = this.transaction, row = opens.get(tx.db);
      const barrier = key === 'sgstory.worlds.v1' || (includeCustom && key === 'sgstory.custom.v1');
      if (row && tx.mode === 'readonly' && this.name === 'slots' && barrier) {
        tx.addEventListener('complete', () => window.storyReads.add(row));
      }
      return result;
    };
  }})(${includeCustom})` });
}

export const observedWrites = p => p.evaluate(() => window.writes.filter(row => !window.storyReads.has(row)));
const writes = observedWrites;

// A host switch prepares the new module before the router commits history.
export function sourceRoute(p) {
  let mode;
  const path = url => new URL(url).pathname.replace(/^\/sgstory\//, '/');
  p.on('Network.requestWillBeSent', ({ type, request }) => {
    if (type === 'Document') mode = path(request.url);
    if (['/src/ui/custom-app.js', '/src/ui/styles/sandbox-entry.css'].includes(path(request.url))) mode = '/custom.html';
    if (['/src/ui/worlds-app.js', '/src/ui/styles/arc-panels.css'].includes(path(request.url))) mode = '/worlds.html';
  });
  p.on('Page.navigatedWithinDocument', ({ url }) => { mode = path(url); });
  return () => mode;
}

const lanes = ['try-deck', 'practice-encounter', 'build-route'];
const forge = 'minigame/forge-overheat/v1';
const expert = '.sandbox-expert > summary';
const footer = control('start-custom');
const targets = '.portal-header > *, .sandbox-lane button, ' + expert + ', ' + footer;
const saved = async p => customCodec.decode(await raw(p, KEY)).run.state;
const created = savedCustom;
const click = (p, id) => press(p, control(id));
const input = (p, selector, value) => p.evaluate((selector, value) => {
  const field = document.querySelector(selector);
  field.value = value;
  field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
}, selector, value);

async function observe(p, locale) {
  // Install the locale fixture before starting either ledger.
  if (locale) await p.command('Page.addScriptToEvaluateOnNewDocument', {
    source: `localStorage.setItem(${JSON.stringify(LOCALE_KEY)}, ${JSON.stringify(locale)})`,
  });
  await monitorStoryReads(p, true);
  await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `(${() => {
    window.reads = [];
    window.randomCalls = [];
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = array => {
      const values = random(array);
      if (array instanceof Uint32Array) window.randomCalls.push([...values]);
      return values;
    };
    window.audioStarts = 0;
    window.leaks = [];
    window.before = { ...localStorage };
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) { window.reads.push(key); return get.call(this, key); };
    for (const [proto, key] of [[HTMLMediaElement.prototype, 'play'], [AudioScheduledSourceNode.prototype, 'start']]) {
      const original = proto[key];
      proto[key] = function (...args) { window.audioStarts++; return original.apply(this, args); };
    }
    // Catch transient status text too, including aria-only and summary content.
    window.checkCopy = () => {
      if (document.documentElement?.lang !== 'zh-CN' || !document.body) return;
      const values = [document.title, document.body.innerText];
      for (const el of document.querySelectorAll('body *')) {
        if (el.matches('textarea, [role=status], [role=alert], summary')) values.push(el.value, el.textContent);
        for (const attr of el.attributes) if (attr.name === 'title' || attr.name.startsWith('aria-')) values.push(attr.value);
      }
      for (const value of values) if (/Card Lab/i.test(value)) window.leaks.push(value);
    };
    new MutationObserver(window.checkCopy).observe(document, {
      attributes: true, childList: true, characterData: true, subtree: true,
    });
  }})()` });
}

async function check(p) {
  assert.deepEqual(p.errors, []);
  assert.deepEqual(await p.evaluate(() => { window.checkCopy(); return window.leaks; }), []);
  for (const [type, op, key] of await writes(p)) {
    assert.notEqual(op, 'clear');
    if (type === 'storage') assert.ok([KEY, creationKey, LOCALE_KEY].includes(key), key);
    else if (op !== 'open') assert.ok([KEY, creationKey].includes(key), key);
  }
}

async function entry(p, h, sample, safe = false) {
  const { locale } = sample;
  await assertSandbox(p, locale);
  const info = await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].filter(img => img.checkVisibility()).map(img => img.decode()));
    const q = s => document.querySelector(s);
    const rect = s => q(s).getBoundingClientRect();
    return {
      viewport: [innerWidth, innerHeight, devicePixelRatio],
      buildId: window.__SG_RELEASE__.buildId, hash: location.hash, lang: document.documentElement.lang,
      rows: [...document.querySelectorAll('.sandbox-lane')].map(row => {
        const [select, play] = row.children;
        return [row.dataset.lane, select.dataset.selectLane, play.dataset.playLane, select.ariaPressed,
          row.getBoundingClientRect().height, select.innerText, play.ariaLabel, play.disabled, select.getBoundingClientRect().right <= play.getBoundingClientRect().left];
      }),
      start: q('[data-control=start-custom]').innerText, open: q('.sandbox-expert').open,
      form: !!q('.portal-custom-form, .portal-resume'), bottom: rect('.portal-footer').bottom,
      top: rect('.portal-header').top, gap: rect('.portal-footer').top - rect('.portal-body').bottom,
      scroll: [...document.querySelectorAll('*')].filter(el => el.scrollTop || el.scrollLeft).map(el => el.tagName),
    };
  });
  assert.equal(info.buildId, h.buildId);
  assert.deepEqual(info.viewport, [sample.width, sample.height, 1]);
  assert.deepEqual([info.hash, info.lang, info.open, info.form, info.gap, info.scroll], ['#sandbox', locale, false, false, 0, []]);
  assert.ok(info.top >= (safe ? 20 : 0) && info.bottom <= sample.height - (safe ? 16 : 0));
  const zh = locale === 'zh-CN';
  const titles = zh ? ['试一套牌', '练一场遭遇', '自建路线'] : ['Try a deck', 'Practice an encounter', 'Build a route'];
  const labels = zh ? ['战士', '炉温淬火', '炉口'] : ['Warrior', 'Forge Overheat', 'Kiln Mouth'];
  assert.equal(info.rows.length, 3);
  for (const [i, [id, select, play, active, height, copy, label, disabled, right]] of info.rows.entries()) {
    assert.deepEqual([id, select, play, active, disabled, right], [lanes[i], lanes[i], lanes[i], String(!i), false, true]);
    assert.ok(height >= 68 && copy.includes(titles[i]) && copy.includes(labels[i]), copy);
    assert.equal(label, (zh ? '开玩：' : 'Play: ') + titles[i]);
  }
  assert.equal(info.start, info.rows[0][6]);
  const geometry = await h.geometry(p, targets);
  assert.equal(geometry.rects.length, 10);
  assert.ok(geometry.rects.find(r => r.id === 'start-custom').height >= 56);
  await check(p);
  return { ...geometry, buildId: info.buildId };
}

async function audit(p, h, opts, network) {
  const v = opts.frame;
  assert.equal(v.id, '04-sandbox-lanes');
  const layout = await entry(p, h, v);
  const meta = await p.evaluate(() => ({
    before: window.before, after: { ...localStorage }, reads: window.reads, writes: window.writes,
    audio: window.audioStarts, frameMs: performance.now(), text: document.body.innerText,
    font: getComputedStyle(document.querySelector('.sandbox-entry')).fontFamily,
  }));
  assert.deepEqual(meta.before, meta.after);
  assert.equal(meta.before[KEY], undefined);
  assert.equal(meta.before[creationKey], undefined);
  assert.deepEqual(meta.writes, []);
  const row = await h.capture(p, opts.frame, { ...layout, ...meta, prefix: opts.prefix,
    font: { css: meta.font, match: execFileSync('fc-match', ['sans-serif:lang=' + v.locale], { encoding: 'utf8' }).trim() },
    seed: null, seedType: 'empty', fixture: 'Empty Sandbox', steps: ['Open custom.html#sandbox', 'Wait for fonts and images'],
    pace: 'standard', revision: null, network: network.length });
  for (const key of h.indexFields) assert.notEqual(row[key], undefined, key);
  return row.sha256;
}

export async function run(h, opts) {
  const { root, prefix, frame } = opts;
  const pointer = JSON.parse(await readFile(join(root, 'version.json')));
  const manifest = JSON.parse(await readFile(join(root, pointer.manifestUrl)));
  const allow = new Set(['custom.html', 'worlds.html', 'version.json', 'manifest.webmanifest', 'sw.js', pointer.manifestUrl,
    'r/' + h.buildId + '/version.json', ...Object.values(manifest.assets).map(a => a.url)]);
  assert.equal(pointer.buildId, h.buildId);
  const network = [];
  const watch = page => h.watch(page, { audit: network, release: {
    prefix, mode: 'custom', phase: 'sandbox', routeToken: 'sandbox', buildId: h.buildId, allow,
  } });
  const server = await h.releaseOrigin({ root });
  let p;
  try {
    p = await h.openChromium(h.binary, { url: server.url });
    const sample = frame ?? { width: 360, height: 640, locale: 'zh-CN' };
    await h.configure(p, sample);
    watch(p);
    await observe(p, frame?.locale);
    await navigate(p, prefix + 'custom.html#sandbox');
    await ready(p, 'setup');
    if (opts.audit) return await audit(p, h, opts, network);
    return await journeys(p, h, opts, watch);
  } finally {
    await p?.close();
    await server.close();
  }
}

async function cold(p, locale, state = null, hash = '#sandbox') {
  await check(p);
  await p.evaluate((key, bytes, langKey, lang, hash) => {
    localStorage.removeItem('sgstory.custom.v2');
    if (bytes === null) localStorage.removeItem(key);
    else localStorage.setItem(key, bytes);
    localStorage.setItem(langKey, lang);
    history.replaceState(null, '', 'custom.html' + hash);
  }, KEY, typeof state === 'string' ? state : state && customCodec.encode(state), LOCALE_KEY, locale, hash);
  await reload(p, hash ? 'setup' : state.scene.kind);
  assert.equal(await p.evaluate(() => document.documentElement.lang), locale);
  assert.deepEqual(await writes(p), []);
  if (state && !hash) assert.deepEqual(await saved(p), state);
}

async function sizes(p, h, locale) {
  await cold(p, locale);
  for (const [width, height] of [[350, 740], [360, 640]]) {
    const sample = { width, height, locale };
    await h.configure(p, sample);
    for (const safe of [false, true]) for (const large of [false, true]) {
      await p.evaluate((safe, large) => {
        const style = document.documentElement.style;
        style.setProperty('--safe-top', safe ? '20px' : '0px');
        style.setProperty('--safe-bottom', safe ? '16px' : '0px');
        style.fontSize = large ? '125%' : '';
      }, safe, large);
      await entry(p, h, sample, safe);
      for (const selector of ['[data-select-lane]', '[data-play-lane]', footer]) {
        const count = selector === footer ? 1 : 3;
        for (let index = 0; index < count; index++) {
          await h.press(p, selector, { index, group: targets, cancel: true });
        }
      }
      assert.deepEqual(await writes(p), []);
    }
  }
}

async function switchLanguage(p, locale) {
  await click(p, 'settings'); await waitModal(p);
  await click(p, locale === 'en' ? 'lang-en' : 'lang-zh');
  await closeModal(p);
  await assertSandbox(p, locale);
}

async function drafts(p, locale) {
  await cold(p, locale);
  await expandExpert(p);
  const read = () => p.evaluate(() => {
    const q = s => document.querySelector(s);
    return [q('#custom-hero').value, q('#custom-seed').value, q('#custom-printing')?.value ?? null,
      q('[data-mix-setting=enabled]').ariaPressed, q('[data-mechanic-pack=verdict]').ariaPressed,
      [...document.querySelectorAll('[data-printing]:checked')].map(e => e.dataset.printing)];
  });
  const initial = await read(), edits = [];
  for (const [i, lane] of lanes.entries()) {
    await click(p, 'select-' + lane);
    assert.deepEqual(await read(), [i === 2 ? 'rogue' : 'warrior', '', i === 1 ? forge : null, 'false', 'false', initial[5]]);
    await input(p, '#custom-seed', 'draft-' + i);
    if (!i) {
      await input(p, '#custom-hero', 'rogue');
      await press(p, '[data-lab-toggle]');
      await click(p, 'lab-pack-verdict');
    } else if (i === 1) {
      await input(p, '#custom-printing', pantheonPrinting);
      assert.equal((await read())[2], pantheonPrinting);
      await click(p, 'mix-enabled');
    } else {
      await press(p, '[data-preset-group]:has([data-preset="f21-0"]) summary');
      await click(p, 'use-f21-0');
      await press(p, expert);
      await p.settled();
      assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.sandbox-entry button:disabled')]
        .map(el => el.dataset.control)), ['play-build-route', 'start-custom']);
      assert.ok(await text(p, '#setup-refusal[aria-live=polite]'));
      await p.tap(footer);
      assert.equal(await raw(p, KEY), null);
      await expandExpert(p);
      await click(p, 'use-f21-1');
      assert.match(await text(p, '[data-current-preset]'), /F21-1/);
      await click(p, 'add-f21-3');
      assert.match(await text(p, '[data-testid=available-counts]'), /6.*2.*8.*2/);
    }
    edits.push(await read());
  }
  await press(p, expert);
  await switchLanguage(p, locale === 'en' ? 'zh-CN' : 'en');
  await expandExpert(p);
  for (const [i, lane] of lanes.entries()) {
    await click(p, 'select-' + lane);
    assert.deepEqual(await read(), edits[i]);
  }
  await switchLanguage(p, locale);
  // A fragment traversal stays on this mount, so all three edits must
  // survive even when the router restores disclosure and focus state.
  await p.evaluate(() => { location.hash = '#portal/custom'; });
  await p.until(() => location.hash === '#portal/custom' && !!history.state?.routeKey && !document.querySelector('#game').inert);
  await p.evaluate(() => history.back());
  await p.until(() => location.hash === '#sandbox' && !!document.querySelector('.sandbox-expert[open] #custom-seed') &&
    !document.querySelector('#game').inert);
  for (const [i, lane] of lanes.entries()) {
    await click(p, 'select-' + lane);
    assert.deepEqual(await read(), edits[i]);
  }
  await click(p, 'select-try-deck');
  assert.deepEqual(await read(), edits[0]);
  await check(p);
  assert.deepEqual(await writes(p), Array(2).fill(['storage', 'setItem', LOCALE_KEY]));
  await reload(p, 'setup');
  await expandExpert(p);
  assert.deepEqual(await read(), initial);
  const printing = MINIGAME_PRINTINGS.find(item => item.id === forge);
  const zh = locale === 'zh-CN';
  const origin = zh ? '原场景 · F23 炉冠' : 'Origin · F23 Kiln Crown';
  const packs = (zh ? '来源包编号' : 'Source packs') + ' F21-1 / F21-5';
  assert.deepEqual(sourceLabel(printing, locale).packCodes, ['F21-1', 'F21-5']);
  assert.equal(formatSourceLine(printing, locale), origin);
  assert.equal(formatSourceLine(printing, locale, { expert: true }), origin + ' · ' + packs);
  await press(p, `[data-encounter-details="${forge}"]`); await waitModal(p);
  const lines = await p.evaluate(() => [...document.querySelectorAll('dialog[open] p')].map(e => e.innerText));
  assert.deepEqual(lines.slice(0, 2), [origin, packs]);
  await closeModal(p);
  await press(p, '[data-lab-toggle]');
  await click(p, 'lab-pack-verdict');
  await click(p, 'mix-enabled');
  await press(p, `.sandbox-minigames [data-printing="${forge}"]`);
  await click(p, 'start-custom'); await ready(p, 'map');
  assertCreated(await created(p), true);
  await click(p, 'run-encounter-pool'); await waitModal(p);
  await press(p, '.sandbox-run-list details:nth-child(3) summary');
  const publicList = await p.evaluate(() => document.querySelector('.sandbox-run-list').innerText);
  assert.ok(publicList.includes(origin) && !publicList.includes(packs));
  await closeModal(p);
  await click(p, 'settings'); await waitModal(p);
  await click(p, 'lab-summary');
  assert.ok(await text(p, '.lab-summary-text'));
  await check(p);
}

async function seeds(p, h, locale) {
  for (const typed of ['', '0', '42', '炉口 0042']) {
    await cold(p, locale);
    const route = typed === '42';
    const lane = route ? 'build-route' : 'try-deck';
    await click(p, 'select-' + lane);
    if (typed) {
      await expandExpert(p);
      await input(p, '#custom-seed', typed);
      await press(p, expert);
    }
    assert.deepEqual(await writes(p), []);
    await p.evaluate(() => { window.randomCalls = []; });
    await h.press(p, typed === '炉口 0042' ? footer : control('play-' + lane), { group: targets });
    await ready(p, 'map');
    const state = await created(p);
    const calls = await p.evaluate(() => window.randomCalls);
    assert.equal(calls.filter(values => values.join('-') === state.runId).length, 1);
    assert.deepEqual(calls.filter(values => values.length === 1), typed ? [] : [[state.seed]]);
    if (typed) assert.equal(state.seed, /^\d+$/.test(typed) ? Number(typed) : typed);
    else assert.ok(Number.isSafeInteger(state.seed));
    assert.deepEqual(state, createSandboxRun({ ...defaultCup, heroId: route ? 'rogue' : 'warrior', seed: state.seed, runId: state.runId,
      pool: sandboxPoolFromPreset('f21-3') }));
    assert.deepEqual((await writes(p)).filter(([type]) => type === 'storage'), [['storage', 'setItem', creationKey]]);
    if (typed === '0') {
      await p.tap(control('node-1-0')); await ready(p, 'combat');
      const fight = dispatchCustom(state, ['node', 1, 0]);
      const { hand, enemies } = fight.scene.combat;
      const { id } = hand.find(c => c.cardId === 'breaching-blow');
      await p.tap(card(id)); await p.tap(target(enemies[0].id)); await p.settled();
      assert.deepEqual(await created(p), dispatchCustom(fight, ['play', id, enemies[0].id]));
    }
    if (route) {
      assert.match(await text(p, '.sandbox-quote'), locale === 'zh-CN' ? /活塞巨像.*王冠铁砧/s : /Piston Colossus.*Crown Anvil/s);
      await p.tap(control('node-1-0')); await ready(p, 'combat');
      assert.deepEqual(await created(p), dispatchCustom(state, ['node', 1, 0]));
    }
  }
}

async function practice(p, h, locale) {
  await cold(p, locale);
  await h.press(p, control('play-practice-encounter'), { group: targets });
  await ready(p, 'minigame');
  const first = await created(p);
  assertCreated(first);
  assert.ok(isInstantPlaytest(first));
  assert.deepEqual(first.pool, { normal: [], elite: [], event: [forge], boss: [] });
  for (let i = 0; i < 2; i++) {
    const state = await created(p);
    assertCreated(state);
    assert.equal(state.heroId, 'warrior');
    assert.ok(state.scene.view.legal.includes('mg-coal'));
    await p.tap(control('mg-coal')); await p.settled();
    const move = dispatchCustom(state, ['mg-coal']);
    assert.deepEqual(await created(p), move);
    // A tap during the coal animation skips playback instead of taking out the piece.
    await p.until(() => document.querySelector('[data-testid=story-live]').textContent ===
      document.querySelector('.forge-feedback p').textContent);
    await p.tap(control('mg-take-out'));
    await p.until(() => !!document.querySelector('[data-testid=forge-receipt]')); await p.settled();
    const receipt = dispatchCustom(move, ['mg-take-out']);
    assert.equal(receipt.scene.kind, 'result');
    assert.deepEqual(await created(p), receipt);
    const bytes = await raw(p, creationKey);
    await check(p);
    await reload(p, 'minigame');
    await p.until(() => !!document.querySelector('[data-testid=forge-receipt]'));
    assert.equal(await raw(p, creationKey), bytes);
    assert.deepEqual((await writes(p)).filter(([, op]) => op !== 'open'), []);
    if (!i) {
      await click(p, 'forge-again'); await waitModal(p);
      await click(p, 'confirm-custom'); await p.settled();
      assert.notEqual((await created(p)).runId, first.runId);
      assert.notEqual((await created(p)).seed, first.seed);
    } else {
      await click(p, 'forge-picker'); await ready(p, 'setup');
      assert.equal(await raw(p, creationKey), bytes);
    }
  }
  await check(p);
}

async function journeys(p, h, opts, watch) {
  for (const locale of ['zh-CN', 'en']) {
    await sizes(p, h, locale);
    await drafts(p, locale);
    await seeds(p, h, locale);
    await practice(p, h, locale);
    await endpoints(p, locale);
    await resume(p, locale);
  }
  await check(p);
  await replaceRace(p, opts, watch);
  return { lanes, locales: 2, seedStarts: 8, endpointPairs: profiles.length * 2, geometryCells: 16 };
}

async function endpoints(p, locale) {
  assert.equal(profiles.length, 21);
  for (const [target, labels] of unnamed) assert.equal(endpointTargetName(target, locale), labels[locale]);
  await cold(p, locale);
  await expandExpert(p);
  await press(p, '[data-pool-kind=boss] > summary');
  for (const row of profiles) {
    const boss = bossPrintings.find(b => b.id === row.id);
    const names = row.targets[locale];
    assert.notEqual(names[0], names[1]);
    assert.deepEqual(encounterEndpoint(boss).targets.map(t => endpointTargetName(t, locale)), names);
    await press(p, `[data-encounter-details="${row.id}"]`); await waitModal(p);
    const details = await text(p, modal);
    for (const name of names) assert.ok(details.includes(name), row.id + ' ' + name);
    await closeModal(p);
  }
  assert.deepEqual(await writes(p), []);
  for (const row of profiles) {
    const names = row.targets[locale];
    const opening = start(0, { pool: poolFor(row.id) });
    await cold(p, locale, opening, '');
    const quote = () => p.evaluate(() => [...document.querySelectorAll('.sandbox-quote p')]
      .map(el => el.innerText.split(' · ')[1]));
    assert.deepEqual(await quote(), names, row.id);
    const endpoint = until(opening, state => at(state, 'endpoint', 11));
    await cold(p, locale, endpoint, '');
    assert.deepEqual(await quote(), names, row.id);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.worlds-targets strong')]
      .map(el => el.innerText)), names);
  }
}

async function cancel(p, id) {
  const calls = await p.evaluate(() => window.randomCalls);
  const bytes = await raw(p, KEY);
  await click(p, id); await waitModal(p);
  assert.equal(await p.evaluate(() => document.querySelector('dialog[open]').dataset.sheet), 'replace-custom');
  await p.key('Escape');
  await p.until(id => !document.querySelector('dialog[open]') && document.activeElement.dataset.control === id, id);
  assert.equal(await raw(p, KEY), bytes);
  assert.deepEqual(await p.evaluate(() => window.randomCalls), calls);
  assert.deepEqual(await writes(p), []);
}

async function resume(p, locale) {
  const mix = { schema: 'custom/4', rules: 'sandbox-job-mix/1', jobCatalog: 'traveler-jobs/1',
    loot: { jobIds: ['rogue', 'warrior'], includeLocal: false } };
  for (const options of [{}, mix]) {
    const state = createSandboxRun({ seed: 42, ...options });
    await cold(p, locale, state, '');
    const bytes = await raw(p, KEY);
    await cold(p, locale, bytes, '#portal/custom');
    assert.equal(await p.evaluate(() => document.querySelector('.portal-body button').dataset.control), 'resume-custom');
    for (const id of [...lanes.map(lane => 'play-' + lane), 'start-custom']) await cancel(p, id);
    await click(p, 'resume-custom'); await ready(p, 'map');
    assert.equal(await raw(p, KEY), bytes);
    assert.deepEqual(await writes(p), []);
    await click(p, 'run-encounter-pool'); await waitModal(p);
    assert.equal(await p.evaluate(() => !!document.querySelector('dialog[open] .sandbox-mix-summary')), !!options.loot);
    await closeModal(p);
    await click(p, 'node-1-0'); await ready(p, 'combat');
    assert.deepEqual(await saved(p), dispatchCustom(state, ['node', 1, 0]));
    assert.equal(await raw(p, 'sgstory.custom.v2'), null);
  }
  const terminal = dispatchCustom(await saved(p), ['abandon']);
  await click(p, 'settings'); await waitModal(p);
  await click(p, 'abandon'); await click(p, 'confirm-custom');
  const href = campReturnHref(terminal.runId, terminal.revision);
  await p.until(href => location.hash === new URL(href, document.baseURI).hash &&
    !!document.querySelector('[data-portal-camp] .camp-status'), href);
  const receipt = await raw(p, KEY);
  assert.equal(await raw(p, 'sgstory.custom.v2'), null);
  assert.deepEqual(await saved(p), terminal);
  await check(p);
  await reload(p, 'base');
  assert.match(await text(p, '.camp-status'), locale === 'zh-CN' ? /已放弃.*营地资产未变/ : /Abandoned.*Camp unchanged/);
  assert.equal(await raw(p, KEY), receipt);
  await check(p);
  await cold(p, locale, damagedLegacy());
  await cancel(p, 'play-practice-encounter');
  await cold(p, locale);
  await p.evaluate(key => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (id, value) {
      if (id === key) {
        Storage.prototype.setItem = write;
        throw new DOMException('Full', 'QuotaExceededError');
      }
      return write.call(this, id, value);
    };
  }, creationKey);
  await click(p, 'play-try-deck'); await p.settled();
  assert.equal(await raw(p, KEY), null);
  assert.equal(await raw(p, creationKey), null);
  assert.equal(await text(p, '#setup-refusal'), locale === 'en' ? 'Storage unavailable. Cannot start.' : '存档不可用，无法开局。');
  assert.equal(await p.evaluate(() => document.querySelectorAll('[data-play-lane]:disabled, [data-control=start-custom]:disabled').length), 4);
}

async function replaceRace(p, opts, watch) {
  await cold(p, 'zh-CN', createSandboxRun({ seed: 42 }));
  const bytes = await raw(p, KEY);
  const peer = await p.newPage();
  try {
    watch(peer);
    await observe(peer);
    await navigate(peer, opts.prefix + 'custom.html#sandbox');
    await ready(peer, 'setup');
    await holdAdmission(p);
    for (const [page, lane] of [[p, 'try-deck'], [peer, 'build-route']]) {
      await observeTurns(page, false, creationKey);
      await click(page, 'play-' + lane); await waitModal(page);
      await click(page, 'confirm-custom');
      await page.until(() => window.race.queued === 1 && !!document.querySelector('[data-save-pending]'));
    }
    assert.equal(await raw(p, KEY), bytes);
    await p.evaluate(() => { window.releaseAdmission = true; });
    await p.settled(); await peer.settled();
    const state = await created(p);
    assertCreated(state);
    assert.equal(await raw(p, KEY), bytes);
    assert.notEqual(state.runId, 'custom');
    assert.equal(state.revision, 0);
    const [winner, loser] = state.heroId === 'warrior' ? [p, peer] : [peer, p];
    await ready(winner, 'map');
    await loser.until(() => !!document.querySelector('.save-conflict[open]'));
    assert.deepEqual(await winner.evaluate(() => window.race.writes), [await raw(p, creationKey)]);
    assert.deepEqual(await loser.evaluate(() => window.race.writes), []);
    await check(winner); await check(loser);
  } finally {
    await p.evaluate(() => { window.releaseAdmission = true; });
    await peer.closePage();
  }
}
