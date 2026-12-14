import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { PANTHEON_PAIRS } from '../../src/engine/pantheon-cup-duel.js';
import { tavernRules } from '../../src/engine/tavern.js';
import { TAVERN_KEY, tavernCodec } from '../../src/ui/tavern-storage.js';
import { digDirections } from '../../src/ui/dig-stage.js';
import { tavernBadgesProjection } from '../../src/ui/table-result.js';
import { TAVERN_TABLES, ARCHIVED_TAVERN_TABLES } from '../../src/worlds/tavern-tables.js';
import { enumerate, fixture, validate } from '../fixtures/e5-plates.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const control = name => `[data-control="${name}"]`;
const controls = (...names) => names.map(control).join(',');
const retry = '[data-control=tavern-retry],[data-control=retry-last],[data-action=retry]';
const targets = {
  lobby: '[data-control^="play-"]', forge14: controls('mg-coal', 'mg-take-out'),
  forge21: control('mg-take-out'), finish: controls('forge-skip', 'forge-claim'),
  rotate: controls('dig-rotate', 'dig-confirm', 'dig-cancel'), plug: control('dig-confirm'),
  collapse: control('dig-cashout'), deployment: control('end-turn'),
  story: controls('pantheon-lock', 'hamlet-recall'), sandbox: control('pantheon-lock'),
  classic: controls('cup-drink', 'cup-serve'), risk: '[data-cup-slot]', xp: controls('pantheon-again', 'pantheon-picker'),
  retry,
};
const counts = { lobby: 3, forge14: 2, finish: 2, rotate: 3, story: 2, classic: 2, risk: 3, xp: 2 };
const ready = (p, selector) => p.until(sel => document.readyState === 'complete' &&
  document.querySelector(sel)?.checkVisibility() &&
  !document.querySelector('[data-pending],[data-save-pending],[data-checking],[data-cinema-masked],[data-pantheon-fx]'), selector);
const frames = p => p.evaluate(async () => {
  await document.fonts.ready;
  for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
});

// Observe native calls without replacing any scene, timing or audio output.
function observe() {
  const trace = globalThis.plateTrace = { audio: [], motion: [], clicks: [] };
  addEventListener('click', e => e.isTrusted && trace.clicks.push(e.target.closest('button,a')?.dataset.control), true);
  for (const proto of [AudioScheduledSourceNode.prototype, AudioBufferSourceNode.prototype]) {
    if (!Object.hasOwn(proto, 'start')) continue;
    const play = proto.start;
    proto.start = function (...args) {
      trace.audio.push({ type: this.constructor.name, at: this.context.currentTime, when: args[0] ?? 0,
        frequency: this.frequency?.value });
      return play.apply(this, args);
    };
  }
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    const animation = animate.apply(this, args);
    const { delay, duration } = animation.effect.getTiming();
    const track = { part: this.dataset.forgeFx ?? this.dataset.digFx ?? this.tagName,
      at: performance.now(), delay, duration };
    if (this.matches('.dig-stage-impact')) trace.digImpact = true;
    trace.motion.push(track);
    animation.finished.then(() => { track.finished = performance.now(); }, () => { track.cancelled = true; });
    return animation;
  };
}

// Only count visible glyphs inside the viewport and every clipping ancestor.
function inspect() {
  const visible = [], clipped = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode, el = node.parentElement, text = node.textContent.trim();
    if (!text || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const range = new Range();
    range.selectNodeContents(node);
    const boxes = [...range.getClientRects()].filter(r => r.width && r.height);
    if (!boxes.length) continue;
    let l = 0, t = 0, r = innerWidth, b = innerHeight;
    for (let n = el; n; n = n.parentElement) {
      const s = getComputedStyle(n), rect = n.getBoundingClientRect();
      if (s.overflowX !== 'visible') { l = Math.max(l, rect.left); r = Math.min(r, rect.right); }
      if (s.overflowY !== 'visible') { t = Math.max(t, rect.top); b = Math.min(b, rect.bottom); }
    }
    (boxes.every(x => x.left >= l && x.top >= t && x.right <= r && x.bottom <= b) ? visible : clipped).push(text);
  }
  return { readableText: visible.join(' ').replace(/\s+/g, ' '), clipped,
    images: [...document.images].map(i => ({ src: i.currentSrc, complete: i.complete, width: i.naturalWidth })),
    viewport: [innerWidth, innerHeight, devicePixelRatio, document.documentElement.lang, scrollX, scrollY] };
}

async function cues(p, row, name, f) {
  const en = row.locale === 'en';
  const check = (label, ok) => row.checks.push({ label, ok: !!ok });
  const text = (...patterns) => {
    for (const re of patterns) check(String(re), re instanceof RegExp ? re.test(row.readableText) : row.readableText.includes(re));
  };
  const count = async (sel, n = 1) => check(sel, await p.evaluate(s => [...document.querySelectorAll(s)]
    .filter(e => e.checkVisibility({ opacityProperty: true, visibilityProperty: true })).length, sel) === n);
  const read = sel => p.evaluate(s => document.querySelector(s)?.innerText ?? '', sel);
  switch (name) {
    case 'lobby':
      text(en ? 'Camp' : '回营', en ? 'Best' : '最佳');
      await count('.tavern-lobby article svg', 3);
      await count('[data-control^="practice-"],.tavern-job-prompt', 0);
      check('three distinct scenes', await p.evaluate(() => new Set([...document.querySelectorAll('.tavern-row svg')]
        .map(e => e.outerHTML)).size === 3));
      for (let i = 1; i <= 3; i++) {
        const label = en ? 'Play' : '开桌';
        check('Play ' + i, await read(control('play-' + i)) === label);
        await count(control('play-' + i) + ':enabled:not([aria-disabled=true])');
      }
      break;
    case 'forge14':
      text('14°', en ? 'Room for 7°' : '还能承受 7°');
      check('unknown coal', /—|\?|未知|unknown/i.test(await read('.forge-preview')) && !/\+\d+°/.test(await read('.forge-preview')));
      check('scale', await p.evaluate(() => [...document.querySelectorAll('.forge-scale span')].map(e => e.innerText).join() === '0,14,17,21'));
      break;
    case 'forge21':
      text('21°', en ? 'Take Out Now' : '现在出炉');
      await count('[data-forge-fx=stamp]');
      check('steam after hammer', row.steamMs >= 420 && row.steamMs < 680);
      break;
    case 'finish':
      text(en ? 'Finish' : '收工', en ? 'Samples' : '查看样张');
      check('primary Finish', await read(control('forge-skip')) === (en ? 'Finish' : '收工'));
      await count('dialog[open],.forge-upgrades', 0);
      break;
    case 'rotate':
      text('E2', digDirections(13, en ? 'en' : 'zh'), en ? 'Confirm' : '确认');
      check('rot3 dashed tee', await p.evaluate(() => {
        const path = document.querySelector('[data-cell="10"][data-preview=locked] .dig-stage-preview path');
        return path?.getAttribute('d') === 'M32 32V0 M32 32V64 M32 32H0' && getComputedStyle(path).strokeDasharray !== 'none';
      }));
      break;
    case 'plug':
      text('E2', en ? 'No counterattack this turn' : '本次不会反击');
      await count('[data-cell="10"][data-kind=dead-end] .dig-stage-tile .dig-stage-impact');
      check('plug and tool preview styled', await p.evaluate(() => {
        const tile = document.querySelector('[data-cell="10"] .dig-stage-tile');
        return tile && getComputedStyle(tile).fill === 'none' && getComputedStyle(tile).pointerEvents === 'none';
      }));
      break;
    case 'collapse':
      text('C2', 'D2');
      await count('[data-cell="8"] [data-removed=true] .dig-stage-rim');
      await count('[data-cell="9"][data-connected=false] [data-dark=true] .dig-stage-track');
      check('unlit D2', await p.evaluate(() => {
        const el = document.querySelector('[data-cell="9"] .dig-stage-light');
        return el && getComputedStyle(el).opacity === '0';
      }));
      break;
    case 'deployment':
      text(en ? /Brace|Block/i : /支架|格挡/);
      await count('[data-deployment-triggered=true][data-deployment-pick=block]');
      break;
    case 'story':
      text(en ? 'Pantheon' : '诸神', en ? 'Real prizes' : '真实奖励', en ? 'Recall' : '召回');
      await count('.cups > *', 3);
      break;
    case 'sandbox':
      text(en ? 'Pantheon' : '诸神', en ? /No XP|XP does not accumulate/i : '经验不累计',
        en ? /current pool/i : /当前池|当前牌池/, en ? 'Seal' : '封手');
      await count('.cups > *', 3);
      break;
    case 'classic':
      text(...(en ? ['Classic Cup Passing', 'Drink Self', 'Pass to Keeper'] : ['递杯旧玩法', '自己喝', '递给司炉人']));
      await count('[data-testid=cup-table][data-legacy=true] .cup-legacy-banner');
      break;
    case 'risk':
      text(en ? /To KO.*12.*9/ : /距倒下.*12.*9/, en ? 'Chariot' : '战车', en ? 'Need +3' : /差\s*3/);
      await count('[data-locked=true] [data-why=threshold] svg path', 2);
      check('covered cups', await p.evaluate(() => [...document.querySelectorAll('[data-cup-slot]')]
        .every(b => /Covered cup|暗杯/.test(b.ariaLabel))));
      const { tray } = tavernRules.replay(f.state.active).scene.view;
      const menu = PANTHEON_PAIRS.filter(pair => tray.includes(pair.id)).map(pair =>
        pair.drink[row.locale] + ' ' + (pair.value > 0 ? '+' : '') + pair.value);
      check('public menu order and values', JSON.stringify(menu) === JSON.stringify(await p.evaluate(() =>
        [...document.querySelectorAll('.menu > span')].map(e => e.innerText.replaceAll('−', '-')))));
      text(...menu.map(line => line.split(' ')[0]));
      check('orderless menu', await p.evaluate(() => {
        const menu = document.querySelector('.menu');
        return menu?.querySelectorAll(':scope > span').length === 3 && !menu.querySelector('[data-slot],[data-cup-slot],[data-target]') &&
          !/[→←↔]|(?:cup|slot|杯)\s*#?\d/i.test(menu.innerText);
      }));
      break;
    case 'xp':
      text(/8\s*:\s*22/, /[−-]2.*\+1.*\+12/, /(?:XP|经验)\s*0\s*→\s*8/, en ? '12 to Lv1' : /Lv1.*差\s*12/,
        en ? /simulated.*18|18 simulated/i : /模拟.*18|18.*模拟/);
      break;
    case 'retry': {
      const model = tavernBadgesProjection({ ...f.state, locale: row.locale,
        printings: [...TAVERN_TABLES, ...ARCHIVED_TAVERN_TABLES].map(t => t.printing) });
      text(model.last.title, model.last.label, en ? /retry|replay/i : /重试|复盘/);
      for (const item of model.tables) text(item.origin.floor, item.origin.site, item.origin.sourceTitle,
        ...Object.values(item.bests).map(metric => metric.display));
      break;
    }
  }
}

async function capture(h, p, row, name, f, save) {
  const selector = targets[name];
  const geometry = async () => {
    try { return await h.geometry(p, selector); }
    catch (e) {
      if (e.code !== 'ERR_ASSERTION') throw e;
      row.checks.push({ label: 'geometry', ok: false, errors: e.actual });
    }
  };
  const idle = await geometry();
  await p.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
  await frames(p);
  const after = await geometry();
  if (idle && after) {
    assert.deepEqual(after.rects, idle.rects, 'target drift during decode');
    row.clip = after.clip;
    row.hit = after.hits;
    row.rects = after.rects;
    row.checks.push({ label: 'primary targets', ok: after.rects.length === (counts[name] ?? 1) });
  }
  Object.assign(row, await p.evaluate(inspect));
  assert.deepEqual(row.viewport, [row.width, row.height, 1, row.locale, 0, 0]);
  assert.ok(row.images.every(img => img.complete && img.width > 0), 'undecoded image');
  row.captureAt = await p.evaluate(() => performance.now());
  const { data } = await p.command('Page.captureScreenshot', { format: 'png' });
  const png = Buffer.from(data, 'base64');
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [row.width, row.height]);
  assert.ok(png.length > 1024 && png.subarray(-8, -4).toString() === 'IEND');
  row.sha256 = hash(png);
  if (save) {
    const file = join(h.out, row.path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, png, { flag: 'wx' });
  }
  row.delta.after = await p.evaluate(() => document.body.innerText);
  await cues(p, row, name, f);
  // Cancel after sampling the down state so a read-only plate stays at its
  // committed boundary. The Finish action below uses a real release instead.
  if (idle && after && name !== 'finish') {
    row.holds = [];
    // pointercancel clears a locked mining preview. Sample all three
    // controls in the same hold before the preview is dismissed.
    for (const index of name === 'rotate' ? [0] : after.rects.keys()) {
      const trace = await h.press(p, selector, { index, mouse: false, cancel: true, decode: false });
      const { x, y, width, height } = after.rects[index];
      assert.deepEqual(trace.idle, [x, y, width, height]);
      row.holds.push(trace);
    }
  }
}

const deployButton = pick => `[data-arc-choice-key="deploy/-/${pick}"]`;
const door = '[data-arc-choice-key="select-node/kiln:2:7:0/-"]';
const missing = message => { throw Object.assign(new Error(message), { unavailable: true }); };

async function visit(h, browser, row, f, { save, pick = 'block', pace = 'standard', natural = false }) {
  const p = await browser.newPage(), name = row.id.slice(3);
  let store;
  try {
    await h.configure(p, row);
    const initial = { ...f.values, 'sgstory.locale.v1': row.locale, 'sgstory.combat.pace.v1': pace, 'sgstory.sound.v1': '1' };
    const { identifier } = await p.command('Page.addScriptToEvaluateOnNewDocument', {
      source: 'localStorage.clear();for(const [k,v] of Object.entries(' + JSON.stringify(initial) +
        '))localStorage.setItem(k,v);(' + observe + ')()',
    });
    store = await h.monitor(p);
    p.on('Network.responseReceived', ({ response: r, type, loaderId }) => {
      row.network.push({ path: new URL(r.url).pathname, status: r.status, type, loaderId, worker: r.fromServiceWorker });
    });
    await p.command('Page.navigate', { url: new URL(row.prefix + f.url, p.url).href });
    await p.until(() => globalThis.plateTrace && document.readyState === 'complete' && document.body.innerText.trim().length > 10);
    await p.command('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await frames(p);
    const exists = sel => p.evaluate(s => !!document.querySelector(s), sel);
    const read = () => p.evaluate(() => document.body.innerText);
    const press = async sel => {
      await ready(p, sel);
      const before = await p.evaluate(() => plateTrace.clicks.length);
      const trace = await h.press(p, sel, sel.includes('dig-cell-') ? { mouse: false } : {});
      await p.until(n => plateTrace.clicks.length > n, before);
      const clicks = await p.evaluate(n => plateTrace.clicks.slice(n), before);
      assert.equal(clicks.length, 1, sel);
      row.clicks.push({ selector: sel, clicks, ...trace });
    };
    const command = async (id, op) => {
      const expected = tavernRules.advance(f.state, op);
      const since = store.writes.length;
      await press(control(id));
      await p.until((key, rev) => JSON.parse(JSON.parse(localStorage.getItem(key)).snapshot).revision === rev, TAVERN_KEY, expected.revision);
      assert.deepEqual(tavernCodec.decode((await store.snapshot())[TAVERN_KEY]).run.state, expected);
      assert.equal(store.count(TAVERN_KEY, since), 1);
      row.commands.push(op);
      return expected;
    };
    const stage = { lobby: '.tavern-lobby', retry: '.tavern-lobby', deployment: deployButton(pick),
      sandbox: '[data-testid=pantheon-table],[data-control=start-custom]', story: '[data-testid=pantheon-table]',
      classic: '[data-testid=cup-table]', risk: '[data-cup-slot]', xp: '[data-testid=pantheon-receipt]' };
    await ready(p, stage[name] ?? (name.startsWith('forge') || name === 'finish' ? '.forge-temperature' : '[data-testid=dig-table]'));
    assert.equal(await p.evaluate(() => document.documentElement.lang), row.locale);
    if (h.buildId) assert.equal(await p.evaluate(() => globalThis.__SG_RELEASE__?.buildId), h.buildId);
    if (await exists('[data-cinema]')) await p.until(() => [...document.querySelectorAll('[data-cinema] [data-art-key]')]
      .every(el => el.querySelector('img')?.naturalWidth > 0 || el.querySelector('canvas[data-painted=true]')));
    const snapshot = await store.snapshot();
    for (const [key, bytes] of Object.entries(f.values)) assert.equal(snapshot[key], bytes, 'unmodified save ' + key);
    row.delta.before = await read();
    if (name === 'sandbox' && !await exists('[data-testid=pantheon-table]')) missing('v2 instant table opened picker');
    if (name === 'retry') {
      if (!await exists(control('tavern-record'))) missing('medals entry absent');
      await press(control('tavern-record'));
      await ready(p, retry);
    }
    if (name === 'forge21') {
      const next = await command('mg-coal', ['mg-coal']);
      assert.equal(next.last, null);
      assert.equal(tavernRules.replay(next.active).scene.view.temperature, 21);
      await ready(p, control('mg-take-out'));
      if (await exists('.forge-stage')) {
        // Time the unaltered animation on independent visits before seeking the committed frame.
        if (natural) {
          await p.until(() => plateTrace.motion.some(t => t.part === 'steam' && t.finished));
          const tracks = await p.evaluate(() => plateTrace.motion.filter(t => ['hammer', 'steam'].includes(t.part)));
          const scale = pace === 'fast' ? 0.4 : 1;
          assert.deepEqual(tracks.map(t => [t.part, t.delay, t.duration]),
            [['hammer', 260 * scale, 160 * scale], ['steam', 420 * scale, 260 * scale]]);
          return;
        }
        await p.until(() => document.getAnimations().some(a => a.effect.target?.dataset.forgeFx === 'steam'));
        row.steamMs = await p.evaluate(() => {
          let point = null;
          for (const a of document.getAnimations()) {
            const part = a.effect.target?.dataset.forgeFx;
            if (!part) continue;
            a.pause();
            a.currentTime = 515;
            if (part === 'steam') point = a.currentTime;
          }
          return point;
        });
      }
    }
    if (['rotate', 'plug', 'collapse'].includes(name)) {
      const rotate = name === 'rotate';
      await press(control(rotate ? 'dig-slot-2' : 'dig-slot-1'));
      if (!await exists('[data-dig-message]')) missing('dig preview unavailable');
      if (rotate) for (let i = 0; i < 3; i++) await press(control('dig-rotate'));
      await press(control(rotate ? 'dig-cell-10' : 'dig-cell-9'));
      assert.equal(store.writes.length, 0);
      if (!rotate) {
        await command('dig-confirm', ['mg-place', 1, 9, 0]);
        await ready(p, control('dig-cashout'));
        // The committed controls can appear before the Dig timeline starts.
        await p.until(() => plateTrace.digImpact);
        await p.evaluate(() => Promise.allSettled(document.getAnimations().filter(a => a.effect.target.closest('[data-testid=dig-table]') &&
          Number.isFinite(a.effect.getComputedTiming().endTime)).map(a => a.finished)));
        if (name === 'plug') {
          await press(control('dig-slot-0'));
          await press(control('dig-cell-10'));
        }
      }
      if (name !== 'collapse') await ready(p, control('dig-confirm'));
    }
    if (name === 'deployment') {
      await press(deployButton(pick));
      await ready(p, door);
      row.commands.push({ type: 'ARC', op: 'deploy', pick });
      await press(door);
      await ready(p, control('end-turn'));
      row.commands.push({ type: 'VERB', verbId: 'select-node', entityId: 'kiln:2:7:0' });
      row.stats = await p.evaluate(() => [Number(document.querySelector('.hero .shield')?.textContent.trim()),
        parseInt(document.querySelector('[data-testid=energy] strong')?.textContent)]);
      assert.deepEqual(row.stats, pick === 'block' ? [6, 3] : [0, 4]);
      assert.equal(store.count(f.key), 2);
      // Both deployment choices record rail text for prefix parity.
      await p.evaluate(() => document.activeElement?.blur?.());
      await p.until(() => {
        const rail = document.querySelector('[data-context-rail="right"]');
        return !rail?.checkVisibility() || /静态说明|Static guidance/i.test(rail.innerText);
      });
      if (pick === 'energy') {
        row.delta.after = await read();
        row.checks.push({ label: 'Initiative trigger', ok: await exists('[data-deployment-triggered=true][data-deployment-pick=energy]') });
        return;
      }
    }
    await frames(p);
    await capture(h, p, row, name, f, save);
    if (name === 'finish') {
      const result = await command('forge-skip', ['mg-claim', 'skip']);
      await ready(p, '[data-testid=forge-receipt]');
      // Route publication precedes the live receipt announcement.
      await p.until(() => {
        const live = document.querySelector('.tavern-live');
        return !live || live.textContent.trim() === document.querySelector('.forge-feedback')?.textContent.trim();
      });
      await frames(p);
      const receipt = tavernRules.replay(result.last).receipt;
      assert.deepEqual([receipt.outcome, receipt.gold, receipt.upgrade], ['perfect', 9, undefined]);
      row.receipt = receipt;
      row.delta.after = await read();
    }
    if (name !== 'deployment') {
      const writes = ['forge21', 'finish', 'plug', 'collapse'].includes(name) ? 1 : 0;
      assert.equal(store.writes.length, writes, 'unexpected writes');
    }
  } finally {
    row.delta.writes = (store?.writes ?? []).map(w => ({ key: w.key, op: w.op, success: w.success,
      before: w.before && hash(JSON.stringify(w.before)), after: w.after && hash(JSON.stringify(w.after)) }));
    try {
      const trace = await p.evaluate(() => globalThis.plateTrace);
      if (trace) Object.assign(row, { audio: trace.audio, motion: trace.motion });
      row.errors = p.errors;
      assert.deepEqual(p.errors, []);
      assert.ok(row.network.every(r => r.status < 400), 'network error');
      for (const { path } of row.network) {
        assert.equal(path.startsWith('/sgstory/'), row.prefix === '/sgstory/', 'wrong mount ' + path);
        if (h.buildId && path.startsWith(row.prefix + 'r/'))
          assert.ok(path.startsWith(row.prefix + 'r/' + h.buildId + '/'), 'mixed build ' + path);
      }
    } finally { await p.closePage(); }
  }
}

// A pending result is possible only for a known pre-integration source. A
// compiled candidate or a changed owner must meet the full contract.
function baseline(root) {
  if (root) return new Set();
  const [tavern, view, worlds, custom, engine] = execFileSync('git', ['hash-object',
    'src/ui/tavern-app.js', 'src/ui/minigame-view.js', 'src/ui/worlds-app.js', 'src/ui/custom-app.js',
    'src/engine/arc-run.js'], { encoding: 'utf8' }).trim().split('\n');
  const pending = new Set();
  if (tavern === '59f711b7a11adf57cc00c1fa3ef42e6585c0d915')
    for (const name of ['lobby', 'retry', 'rotate', 'plug', 'collapse']) pending.add(name);
  if (view === 'e6ffbf8edbe996636883c6cc7e0c4d6d9555de21')
    for (const name of ['forge14', 'forge21', 'finish']) pending.add(name);
  if (worlds === '177e53c4b1b56f3011010e66d641549dafd2b66e') pending.add('deployment');
  if (engine === '38ba12bf3274e582bdb9b97a3356657e7252095c') pending.add('story');
  if (custom === 'a241eb0dc48b500ab9adf0e01328ee3cc50b641f') pending.add('sandbox');
  return pending;
}

function evidence(commands = []) {
  return { commands: [...commands], network: [], audio: [], delta: {}, checks: [], clicks: [], hit: [], clip: [],
    readableText: '', sha256: null, captureAt: null };
}

async function exercise(h, browser, row, pending, save) {
  const name = row.id.slice(3), start = performance.now();
  try {
    const f = fixture(row.id);
    Object.assign(row, { seed: f.seed, seedType: f.seed === null ? 'none' : typeof f.seed, commands: [...f.commands] });
    async function branch(options) {
      const log = { id: row.id, prefix: row.prefix, locale: row.locale, width: row.width, height: row.height,
        ...options, ...evidence(f.commands) };
      (row.branches ??= []).push(log);
      await visit(h, browser, log, f, options);
    }
    if (name === 'forge21' && !pending.has(name))
      for (const pace of ['standard', 'fast']) await branch({ pace, natural: true });
    if (name === 'deployment') await branch({ pick: 'energy', pace: 'standard' });
    await visit(h, browser, row, f, { save });
    const failures = [...row.checks, ...(row.branches ?? []).flatMap(b => b.checks)].filter(c => !c.ok);
    if (failures.length) missing(failures.map(c => c.label).join(', '));
    row.status = 'pass';
  } catch (e) {
    const absent = e.unavailable || (name === 'story' && /wrong state version/.test(e.message));
    row.status = absent && pending.has(name) ? 'product-pending' : 'fail';
    row.error = e.stack ?? String(e);
  }
  row.durationMs = performance.now() - start;
  validate(row);
}

function functional(row) {
  return { status: row.status, text: row.readableText, checks: row.checks.map(c => [c.label, c.ok]),
    branches: row.branches?.map(functional), commands: row.commands, clicks: row.clicks.map(c => c.selector), rects: row.rects,
    writes: row.delta.writes?.map(w => [w.op, w.key, w.success]), stats: row.stats, receipt: row.receipt,
    after: row.delta.after, audio: row.audio.map(a => [a.type, a.frequency]) };
}

const indexes = new WeakMap();
let filter;
export async function run(h, opts) {
  const { prefix, root } = opts, cells = enumerate(filter);
  const index = indexes.get(h) ?? { schema: 'e5-plates/1', shard: h.shard, expected: cells.length, rows: [],
    prefixes: [], review: 'unsigned' };
  indexes.set(h, index);
  const save = !index.prefixes.length;
  index.prefixes.push(prefix);
  if (root) assert.equal((await h.graph(root)).buildId, h.buildId);
  const pending = baseline(root), hashes = new Set();
  const fonts = Object.fromEntries(['en', 'zh-CN'].map(locale => [locale, execFileSync('fc-match',
    ['sans-serif:lang=' + locale], { encoding: 'utf8' }).trim()]));
  const counts = { expected: cells.length, run: 0, skipped: 0, pass: 0, 'product-pending': 0, fail: 0, png: 0 };
  const server = root ? await h.releaseOrigin({ root }) : await h.portalOrigin();
  let browser;
  try {
    browser = await h.openChromium(h.binary, { url: server.url });
    for (const [i, cell] of cells.entries()) {
      const row = { ...cell, ...evidence(), commit: h.candidateSha, tree: h.tree, buildId: h.buildId ?? 'source',
        chrome: browser.version, dpr: 1, font: fonts[cell.locale], prefix, seedType: 'number', seed: 0, pace: 'standard',
        rerun: ['node', 'tests/browser/e5-plates.mjs', '--plate=' + cell.id, '--prefix=' + prefix,
          ...(root ? ['--root', root] : []), '--out', h.out + '-retry-' + opts.ordinal + '-' + i] };
      await exercise(h, browser, row, pending, save);
      if (row.sha256) {
        counts.png++;
        if (hashes.has(row.sha256)) Object.assign(row, { status: 'fail', error: 'duplicate PNG ' + row.sha256 });
        hashes.add(row.sha256);
      }
      if (save) index.rows.push(row);
      else {
        const first = index.rows[i];
        assert.equal(first.path, row.path);
        try {
          assert.deepEqual(functional(row), functional(first));
          first.parity = row.status === 'pass' ? 'pass' : 'incomplete';
        } catch (error) {
          first.parity = 'fail';
          row.error = (row.error ?? '') + '\n' + error.message;
          row.status = 'fail';
        }
        first.comparison = { prefix, sha256: row.sha256, status: row.status, error: row.error };
        if (row.status === 'fail') Object.assign(first, { status: 'fail', error: row.error });
      }
      validate(row);
      await appendFile(join(h.out, 'plates.jsonl'), JSON.stringify(row) + '\n');
      counts.run++;
      counts[row.status]++;
    }
    assert.equal(counts.run, counts.expected);
    assert.equal(index.rows.length, index.expected);
    for (const row of index.rows) validate(row);
    index.results = Object.fromEntries(['pass', 'product-pending', 'fail'].map(status =>
      [status, index.rows.filter(row => row.status === status).length]));
    index.run = index.rows.length;
    index.skipped = 0;
    index.captures = index.rows.filter(row => row.sha256).length;
    index.parity = index.rows.filter(row => row.parity === 'pass').length;
    await writeFile(join(h.out, 'index.json'), JSON.stringify(index, null, 2) + '\n');
    await h.log({ prefix, plates: counts });
    return { ...counts, errors: counts.fail + counts['product-pending'] };
  } finally {
    await browser?.close();
    await server.close();
  }
}

// The shared CLI has a closed option list. Direct targeted reruns still use
// its output guard, provenance, module loader and fixed prefix ordinals.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: Object.fromEntries(['plate', 'prefix', 'root', 'out', 'shard', 'case']
    .map(k => [k, { type: 'string' }])) });
  filter = values.plate;
  enumerate(filter);
  assert.ok(!values.case || values.case === 'plates');
  const args = ['--case=plates'];
  if (values.prefix !== undefined) {
    assert.ok(['/', '/sgstory/'].includes(values.prefix));
    const shard = values.prefix === '/' ? '0/2' : '1/2';
    assert.ok(!values.shard || values.shard === shard, 'conflicting prefix shard');
    values.shard = shard;
  }
  for (const k of ['root', 'shard', 'out']) if (values[k]) args.push('--' + k, values[k]);
  import('./e5.mjs').then(({ main }) => main(args)).then(summary => { if (summary.errors) process.exitCode = 1; });
}
