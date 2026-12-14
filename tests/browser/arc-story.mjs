import assert from 'node:assert/strict';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as api from '../../src/engine/arc-run.js';
import { createArcStore } from '../../src/ui/arc-storage.js';
import { campaignCase } from '../fixtures/arc-campaigns.js';
import { portalOrigin } from '../fixtures/portal-origin.mjs';
import { capture, prefix, action, click, context, control, empty, end, journeys, key, keyV2, readStory as read, installStory as install, locales, sizes, navigate, project, ready, report, rootOf, selected, sha, unpack, floorInput, verifyFloorStep } from '../fixtures/arc-journeys.mjs';
import { embark, select, start } from '../fixtures/traveler-policy.js';
import { serializeTraveler } from '../../src/engine/traveler-serialize.js';
import { towerEnvelopeFor } from '../../src/ui/tower-storage.js';
import { openChromium } from './chromium.mjs';

async function build(name, options) {
  const { init, commands, expected } = campaignCase(name, options);
  const data = new Map();
  const storage = { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  let meta, lock = Promise.resolve();
  const exclusive = operation => lock = lock.then(() => operation(meta, next => { meta = next; }));
  const store = createArcStore(storage, api, { exclusive });
  const session = await store.open({ raw: null, generation: null });
  assert.equal((await session.start(init, { replace: false })).status, 'saved');
  for (const command of commands) assert.equal((await session.commit(command)).status, 'saved');
  assert.equal(session.state.revision, expected.revision);
  assert.equal(session.raw, data.get(key));
  data.delete(key);
  return { root: session.raw, parts: [...data], expected };
}

export async function integrated(suite) {
  const args = process.argv.slice(2);
  let shard = '0/1', outDir;
  while (args.length) {
    const arg = args.shift();
    if (arg === '--out') {
      const dir = resolve(args.shift());
      assert.ok(!(dir + sep).startsWith(process.cwd() + sep), 'output must be external');
      outDir = join(dir, sha(), 'Z');
    } else if (arg.startsWith('--shard=')) shard = arg.slice(8);
    else throw Error('Unknown argument ' + arg);
  }
  selected({ shard }, 0);
  const origin = await portalOrigin({ cacheControl: 'public, max-age=60' });
  let browser;
  try {
    browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { url: origin.url });
    const checked = { ...browser, async newPage() {
      const p = await browser.newPage();
      const shot = p.shot;
      p.shot = async path => {
        await audit(p, path);
        await shot(path);
      };
      return p;
    } };
    const h = { browser: checked, baseURL: origin.url, mode: 'integrated', outDir, shard, build, install, read };
    const ctx = await context(h, 'activation-' + shard.replace('/', '-'));
    try {
      const p = await ctx.page();
      await ctx.load(p, await build('quick'));
      await ready(p, end);
      const { state, view } = project(api, await read(p));
      assert.equal(state.schema, 'worlds/9');
      assert.equal(view.scene, 'fight');
      assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.hand [data-card-id]')].map(e => e.dataset.cardId)),
        api.arcTower(state).activeLeg.scene.combat.hand.map(c => c.id));
      await ctx.load(p, empty, 'worlds.html');
      await ready(p, '[data-arc-action="job-warrior"]');
      assert.deepEqual(await read(p), empty);
    } finally { await ctx.close(); }
    await suite(h);
  } finally {
    await browser?.close();
    await origin.close();
  }
}

// Drive every transition via the public UI. The policy provides only inputs.
// The browser creates the identity, RNG, actor, cards and complete save itself.
async function firstFloor(h) {
  const ctx = await context(h, 'first-floor');
  const p = await ctx.page();
  const steps = [];
  try {
    await p.evaluate(() => localStorage.clear());
    await navigate(p, 'worlds.html');
    await ready(p, action('advanced'));
    const tap = selector => click(p, selector, false);
    await tap(action('advanced'));
    await p.evaluate(sel => document.querySelector(sel).focus({ preventScroll: true }), action('seed'));
    await p.command('Input.insertText', { text: '0' });
    assert.deepEqual(await h.read(p), empty);
    await tap(action('job-warrior'));
    await ready(p, end);
    let bytes = await h.read(p);
    const { init, revision } = rootOf(bytes);
    assert.deepEqual([init.seed, init.initialJobId, revision], ['0', 'warrior', 0]);
    assert.equal(await p.evaluate(() => localStorage.getItem('sgstory.endTurnGuard.v1')), null);
    const plan = campaignCase('legacy', { job: 'warrior', seed: '0' }).commands;
    assert.equal(plan.length, 47);
    for (const cmd of plan) {
      const { view } = project(api, bytes);
      const step = await floorInput(p, view, cmd, tap);
      steps.push(step);
      await p.until((one, two, old) => (localStorage.getItem(two) ?? localStorage.getItem(one)) !== old && !document.querySelector('[data-save-pending]'), key, keyV2, bytes.root);
      const previous = bytes;
      bytes = await h.read(p);
      assert.deepEqual(unpack(bytes).slice(0, -1), unpack(previous));
      verifyFloorStep(step, bytes, cmd, init.campaignId);
    }
    assert.equal(steps.reduce((n, step) => n + step.physicalTaps, 0), 77);
    await ready(p, '[data-arc="legacy"]');
    const { state, view } = project(api, bytes);
    assert.equal(state.actor.kilnBranch, 'deliver');
    assert.equal(view.pending.kind, 'legacy');
    assert.equal(view.depth, 'tower:22');
    await report(h, 'first-floor', { init, steps, revision: view.revision, pending: view.pending.kind });
  } catch (error) {
    console.error(steps.at(-1), await p.evaluate(() => document.body.innerText));
    throw error;
  } finally { await ctx.close(); }
}

async function firstPlay(h) {
  const ctx = await context(h, 'cold');
  const samples = [];
  try {
    for (let i = 0; i < 10; i++) {
      const job = i % 2 ? 'rogue' : 'warrior';
      const entry = i % 4 < 2 ? './' : 'worlds.html';
      const locale = locales[Math.floor(i / 4) % 2];
      const p = await ctx.page(locale, sizes[i % sizes.length]);
      await p.command('Network.setCacheDisabled', { cacheDisabled: true });
      await p.evaluate(() => localStorage.clear());
      const t = await ctx.load(p, empty, entry);
      await ready(p, action('job-' + job));
      assert.deepEqual(await h.read(p), empty);
      await click(p, action('job-' + job));
      await ready(p, end);
      const playable = performance.now() - t;
      const { state } = project(api, await h.read(p));
      assert.equal(state.revision, 0);
      const { hand, enemies } = api.arcTower(state).activeLeg.scene.combat;
      const play = hand.flatMap(card => ['player', ...enemies.map(e => e.id)].map(targetId =>
        api.quoteArc(state, { type: 'PLAY_CARD', cardInstanceId: card.id, targetId }).command)).find(Boolean);
      assert.ok(play);
      await click(p, '.hand [data-card-id="' + play.cardInstanceId + '"]');
      await click(p, '[data-target-id="' + (play.targetId ?? 'player') + '"]');
      await p.until((one, two) => JSON.parse(JSON.parse(localStorage.getItem(two) ?? localStorage.getItem(one)).snapshot).revision === 1, key, keyV2);
      const played = performance.now() - t;
      assert.deepEqual(unpack(await h.read(p))[0].command, play);
      samples.push({ job, locale, entry, playable, played });
      await p.closePage();
    }
    const p95 = Math.max(...samples.map(s => s.playable));
    await report(h, 'first-play', { samples, p95 });
    console.log('First playable p95 (ms)', p95);
    assert.ok(p95 < 30000);
  } finally { await ctx.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await integrated(async h => {
  if (selected(h, 30)) await firstFloor(h);
  if (selected(h, 31)) await firstPlay(h);
  console.log((await journeys(h)).length, 'journeys');
  if (h.outDir) await visuals(h);
});

async function audit(p, name) {
  const result = await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(i => i.decode()));
    const all = s => [...document.querySelectorAll(s)];
    const ids = all('[id]').map(e => e.id);
    const refs = all('svg').flatMap(e => [...e.outerHTML.matchAll(/url\(#([^)]+)\)|href="#([^"]+)"/g)].map(m => m[1] ?? m[2]));
    const controls = all('button,a,input,[role=button]').filter(e => e.checkVisibility() &&
      (!document.querySelector('dialog:modal') || e.closest('dialog:modal')));
    return {
      overflow: document.documentElement.scrollWidth - innerWidth,
      small: controls.filter(e => {
        const r = e.getBoundingClientRect();
        return r.width < 44 || r.height < 44;
      }).map(e => [e.outerHTML.slice(0, 96), e.offsetWidth, e.offsetHeight]),
      missing: refs.filter(id => !ids.includes(id)),
      duplicates: ids.filter((id, i) => ids.indexOf(id) !== i),
      broken: [...document.images].filter(i => !i.complete || !i.naturalWidth).map(i => i.src),
      text: document.body.innerText,
    };
  });
  const { text, ...issues } = result;
  assert.deepEqual(issues, { overflow: 0, small: [], missing: [], duplicates: [], broken: [] }, name + JSON.stringify(issues));
  assert.doesNotMatch(text, /\b(?:undefined|NaN|arc[A-Z]\w+)\b|�/);
  return text;
}

async function visuals(h) {
  const fixtures = new Map();
  async function fixture(name) {
    if (!fixtures.has(name)) fixtures.set(name, await h.build(name));
    return fixtures.get(name);
  }
  let index = 32;
  for (const locale of locales) for (const size of sizes) {
    if (!selected(h, index++)) continue;
    const ctx = await context(h, 'visual-' + locale + '-' + size.join('x'));
    const states = new Map();
    const endpoint = await fixture('endpoint-ready');
    const guard = prefix(api, endpoint, unpack(endpoint).findIndex(e => e.command.op === 'guard'));
    const final = await fixture('letter3');
    const boss = prefix(api, final, unpack(final).findLastIndex(e => e.command.verbId === 'duel') + 1);
    assert.equal(project(api, boss).view.depth, 'tower:29');
    const old = { root: towerEnvelopeFor(serializeTraveler(select(embark(start())))), parts: [] };
    try {
      for (const mount of ['./', 'sgstory/']) {
        const p = await ctx.page(locale, size, new URL(mount, h.baseURL).href);
        const load = async (f, selector = '[data-arc]') => {
          await navigate(p, 'assets/icon.svg');
          await ctx.load(p, f);
          await ready(p, selector);
          assert.equal((await h.read(p)).root, f.root);
        };
        const shot = async name => {
          console.log(locale, size.join('x'), mount, name);
          // Let the desktop context rail catch up, except at frozen F27 contact.
          if (name !== 'f27-impact') await p.evaluate(() => new Promise(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
          const text = await audit(p, name);
          if (mount === './') {
            states.set(name, text);
            await capture(h, p, name);
          } else assert.equal(text, states.get(name), name);
        };
        await load(empty);
        await shot('start');
        await click(p, action('advanced'));
        await shot('advanced');
        await load(await fixture('quick'), end);
        await shot('quick-fight');
        const inspect = async (id, name, total) => {
          await click(p, control(id));
          await ready(p, '.inspector[open] .inspector-tile');
          const counts = await p.evaluate(() => [...document.querySelectorAll('.inspector-tile')].map(e =>
            Number((e.querySelector('.inspector-count')?.textContent ?? '1').replace(/[^0-9]/g, '')) || 1));
          assert.equal(counts.reduce((a, b) => a + b), total);
          if (id === 'deck') assert.deepEqual(counts.sort(), [1, 1, 4, 4]);
          await shot(name);
          await click(p, '.inspector [data-testid="close-drawer"]');
          await p.until(() => !document.querySelector('.inspector[open]'));
        };
        await inspect('deck', 'inspector-deck', 10);
        await inspect('drawPile', 'inspector-draw', 5);
        const opening = campaignCase('legacy').commands[0];
        assert.equal(opening.type, 'PLAY_CARD');
        await click(p, '.hand [data-card-id="' + opening.cardInstanceId + '"]');
        await click(p, '[data-target-id="' + (opening.targetId ?? 'player') + '"]');
        await p.until(() => document.querySelector('.piles [data-control="discardPile"] b')?.textContent === '1');
        await inspect('discardPile', 'discard-after-play', 1);
        await p.command('Page.reload');
        await ready(p, end);
        await inspect('discardPile', 'discard-reload', 1);
        await load(guard, action('escort-guard'));
        await shot('fight-guard');
        await load(await fixture('recall'), end);
        await click(p, action('journey'));
        await click(p, action('recall'));
        await ready(p, action('confirm-recall'));
        await shot('recall-preview');
        await load(await fixture('quick'), end);
        await click(p, action('pause'));
        await ready(p, action('camp'));
        await shot('pause');
        await click(p, action('camp'));
        await ready(p, control('resume-story'));
        await shot('paused-camp');
        await load(old, end);
        await shot('resume-old');
        for (const [id, name] of Object.entries({ fork: 'fork-risk', bardin: 'event-bardin', shop: 'shop-two',
          'endpoint-ready': 'endpoint-both', 'clear-draft': 'clear-draft', legacy: 'legacy', refit: 'bardin-return',
          'dig-choice': 'dig-choice', letter1: 'letter-1', letter2: 'letter-2', letter3: 'letter-3' })) {
          await load(await fixture(id));
          await shot(name);
          if (id === 'clear-draft') {
            await click(p, action('relic-detail'), false);
            await shot('relic-detail');
          }
        }
        await p.command('Page.addScriptToEvaluateOnNewDocument', { source: `window.backdrops = [];
          function frame() {
            const stage = document.querySelector('.battlefield');
            if (stage) backdrops.push(document.querySelector('[data-arc-backdrop]')?.dataset.arcBackdrop ?? null);
            requestAnimationFrame(frame);
          }
          requestAnimationFrame(frame);` });
        for (const [id, name] of [['f24', 'f24-aim'], ['f27', 'f27-impact'], ['f28', 'f28-court'], ['boss', 'f29-boss']]) {
          const f = id === 'boss' ? boss : await fixture(id);
          await load(f, end);
          if (id === 'f27' || id === 'f28') {
            assert.equal(await p.evaluate(() => document.querySelector('[data-arc-backdrop]')?.dataset.arcBackdrop), 'tower:' + id.slice(1));
            assert.deepEqual(await p.evaluate(() => performance.getEntriesByType('resource').map(r => r.name)
              .filter(url => /kiln.*\.(webp|png|jpg)/i.test(url))), []);
          }
          if (id === 'f24' || id === 'f27') {
            const { state } = project(api, f);
            const { hand, enemies } = api.arcTower(state).activeLeg.scene.combat;
            const targetId = enemies[0].id;
            const card = hand.find(c => api.quoteArc(state, { type: 'PLAY_CARD', cardInstanceId: c.id, targetId }).allowed);
            const point = sel => p.evaluate(sel => {
              const r = document.querySelector(sel).getBoundingClientRect();
              return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
            }, sel);
            const boxes = () => p.evaluate(() => [...document.querySelectorAll('.actor,.actor-face,.standee,[data-stage-aim],.hand [data-card-id]')]
              .map(e => e.getBoundingClientRect().toJSON()));
            const before = await boxes();
            const from = await point('.hand [data-card-id="' + card.id + '"]');
            const to = await point('[data-target-id="' + targetId + '"]');
            const touch = (type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
            await touch('touchStart', from);
            await touch('touchMove', { ...from, y: from.y - 36 });
            await touch('touchMove', to);
            await ready(p, '[data-stage-aiming]');
            assert.deepEqual(await boxes(), before);
            if (id === 'f24') await shot(name);
            assert.deepEqual(await boxes(), before);
            if (id === 'f27') await p.evaluate(target => {
              // Observe E2's actual contact before doing any PNG I/O. Hold the
              // next frame while both mounts audit the same stepped vitals.
              const actor = () => document.querySelector(`.actor[data-target-id="${target}"]`);
              const hp = () => Number(actor().querySelector('.vitals').innerText.match(/\d+/)[0]);
              const raf = requestAnimationFrame.bind(window), queued = [];
              window.impact = { before: hp(), resume() {
                this.resumed = true;
                window.requestAnimationFrame = raf;
                for (const fn of queued) raf(fn);
                for (const a of this.animations) a.play();
              } };
              window.requestAnimationFrame = fn => raf(time => {
                if (impact.contact != null && !impact.resumed) queued.push(fn);
                else fn(time);
              });
              const observer = new MutationObserver(() => {
                if (!actor()?.querySelector('.hp-bar[data-impact-ms="135"]')) return;
                observer.disconnect();
                impact.contact = hp();
                impact.animations = document.getAnimations().filter(a => a.playState === 'running');
                for (const a of impact.animations) a.pause();
              });
              observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-impact-ms'] });
            }, targetId);
            await touch('touchEnd');
            await p.until((one, two, prior) => (localStorage.getItem(two) ?? localStorage.getItem(one)) !== prior, key, keyV2, f.root);
            if (id === 'f27') {
              await p.until(() => window.impact.contact != null);
              assert.deepEqual(await p.evaluate(() => [impact.before, impact.contact]), [28, 22]);
              try { await shot(name); } finally { await p.evaluate(() => impact.resume()); }
              await p.until(() => !document.querySelector('.hp-bar[data-impact-ms], .impact-fx > *'));
              assert.match(await p.evaluate(() => document.querySelector('.enemy .vitals').innerText), /22\s*\//);
            }
          } else await shot(name);
          if (id === 'f27' || id === 'f28') {
            await p.until(() => window.backdrops.length > 2);
            assert.deepEqual(await p.evaluate(() => [...new Set(window.backdrops)]), ['tower:' + id.slice(1)]);
            await shot(name + '-after');
          }
        }
        await p.closePage();
      }
    } finally { await ctx.close(); }
  }
}
