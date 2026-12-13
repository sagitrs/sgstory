// CHROME_BIN=... FONTCONFIG_FILE=... node tests/browser/arc-decision-trust.mjs [--out /external/dir] [--shard=0/4]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { integrated } from './arc-story.mjs';
import { holdAdmission } from './r3-races.mjs';
import { action, context, control, empty, end, key, locales, navigate, project, ready, report,
  rootOf, selected, sha, unpack, verifyPNG, visible } from '../fixtures/arc-journeys.mjs';
import { core, fixtures, gold, leg, route, spoils } from '../fixtures/arc-decision-trust.mjs';
import { CUSTOM_SAVE_KEY as customKey, customCodec } from '../../src/ui/custom-storage.js';
import { ENCOUNTER_CATALOG } from '../../src/worlds/encounter-catalog.js';
import { at, bossPrintings, poolFor, start, until } from '../fixtures/sandbox-policy.js';

const guardKey = 'sgstory.endTurnGuard.v1';
const choice = key => `[data-arc-choice-key="${key}"]`;
const card = id => `.hand [data-card-id="${id}"]`;
const target = id => `[data-target-id="${id ?? 'player'}"]`;
const more = action('more'), confirm = control('confirm-verb'), close = control('close-sheet');
const journey = action('journey'), pause = action('pause'), review = action('recall');
const back = action('cancel-recall'), finish = action('confirm-recall');
const keep = action('keep-0'), drop = action('discard-0'), swap = action('keep-1');
const buy = action('endpoint-freight'), duel = action('endpoint-duel'), deliver = action('endpoint-deliver');
const pair = ['duel', 'deliver'].map(id => `[data-arc-endpoint-action="${id}"]`);
const smith = choice('smith/-/-'), goods = choice('buy/good/-'), leave = action('shop-leave');
const quote = '[data-testid="endpoint-quotes"]', armed = end + '[data-end-armed]';
const settings = control('settings'), toggle = control('end-turn-guard');
const text = (p, s = 'body') => p.evaluate(s => document.querySelector(s).innerText, s);
const count = (p, s) => p.evaluate(s => document.querySelectorAll(s).length, s);
const attr = (p, s, a) => p.evaluate((s, a) => document.querySelector(s).getAttribute(a), s, a);
const focus = (p, s) => p.evaluate(s => document.querySelector(s).focus({ preventScroll: true }), s);
const rect = (p, s) => p.evaluate(s => document.querySelector(s).getBoundingClientRect().toJSON(), s);
const touch = (p, type, ...touchPoints) => p.command('Input.dispatchTouchEvent', { type, touchPoints });
const mouse = (p, type, pt) => p.command('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...pt });
const settle = p => p.evaluate(async () => {
  await document.fonts.ready;
  await Promise.all([...document.images].map(i => i.decode()));
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
});

// Only secondary list items and the historical benchmark permit explicit
// scrolling. Physical input never moves a control into view.
async function reveal(p, s) {
  return p.evaluate(s => {
    const e = document.querySelector(s);
    if (!e) throw Error('Missing secondary control ' + s);
    const r = e.getBoundingClientRect();
    if (e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) return [];
    const moves = [];
    for (let a = e.parentElement; a; a = a.parentElement) {
      if (a.scrollHeight <= a.clientHeight || !/auto|scroll/.test(getComputedStyle(a).overflowY)) continue;
      const b = a.getBoundingClientRect(), t = e.getBoundingClientRect(), from = a.scrollTop;
      a.scrollTop += t.y + t.height / 2 - b.y - b.height / 2;
      moves.push({ s, from, to: a.scrollTop });
      if (e.contains(document.elementFromPoint(t.x + t.width / 2, b.y + b.height / 2))) break;
    }
    return moves;
  }, s);
}

async function point(p, s, edge = 0) {
  return p.evaluate((s, edge) => {
    const e = [...document.querySelectorAll(s)].find(e => e.checkVisibility());
    if (!e) throw Error('Missing ' + s);
    const r = e.getBoundingClientRect();
    const x = edge === 1 ? r.left + 3 : edge === 2 ? r.right - 3 : r.x + r.width / 2;
    const y = edge === 3 ? r.top + 3 : edge === 4 ? r.bottom - 3 : r.y + r.height / 2;
    if (!e.contains(document.elementFromPoint(x, y))) throw Error('Covered ' + s + ' ' + JSON.stringify(r));
    return { x, y };
  }, s, edge);
}
async function tap(p, s, edge = 0) {
  const pt = await point(p, s, edge);
  if (p.desktop) {
    await mouse(p, 'mousePressed', pt);
    await mouse(p, 'mouseReleased', pt);
  } else {
    await touch(p, 'touchStart', pt);
    await touch(p, 'touchEnd');
  }
  p.inputs.push({ s, edge, ...pt });
  return pt;
}
async function type(p, s, value) {
  await focus(p, s);
  await p.command('Input.insertText', { text: value });
  assert.equal(await p.evaluate(s => document.querySelector(s).value, s), value);
}
async function saved(h, p, prior) {
  await p.until((k, old) => localStorage.getItem(k) !== old && !document.querySelector('[data-save-pending]'), key, prior.root);
  const bytes = await h.read(p);
  assert.equal(rootOf(bytes).revision, rootOf(prior).revision + 1);
  assert.deepEqual(unpack(bytes).slice(0, -1), unpack(prior));
  return bytes;
}

async function firstFloor(h, p) {
  const { record } = p;
  p.desktop = true; // Same physical mouse sequence as arc-story, at mobile viewport sizes.
  await p.evaluate(() => localStorage.clear());
  await h.ctx.load(p, empty, 'worlds.html');
  await ready(p, action('advanced'));
  await tap(p, action('advanced'));
  await type(p, action('seed'), '0');
  await tap(p, action('job-warrior'));
  await ready(p, end);
  let bytes = await h.read(p);
  const { init, revision } = rootOf(bytes);
  assert.deepEqual([init.seed, init.initialJobId, revision], ['0', 'warrior', 0]);
  assert.equal(await p.evaluate(k => localStorage.getItem(k), guardKey), null);
  Object.assign(record, { init, seedType: typeof init.seed, setup: p.inputs.splice(0), steps: [], physicalTaps: 0, target: 83 });
  const { commands } = route();
  assert.equal(commands.length, 47);
  for (const cmd of commands) {
    const { view, state } = project(h.ctx.api, bytes);
    const op = cmd.op ?? cmd.verbId ?? cmd.type;
    const step = { index: record.steps.length + 1, row: view.row, scene: view.scene, op,
      target: cmd.targetId ?? cmd.entityId ?? null, control: [], revisionBefore: view.revision,
      physicalTaps: 0, more: 0, confirm: 0, scroll: [] };
    record.steps.push(step);
    async function press(s) {
      step.scroll.push(...await reveal(p, s));
      const pt = await tap(p, s);
      step.control.push({ s, ...pt });
      step.physicalTaps++;
      record.physicalTaps++;
      if (s === more) step.more++;
      if (s === confirm) step.confirm++;
    }
    if (cmd.type === 'PLAY_CARD') {
      await press(card(cmd.cardInstanceId));
      await press(target(cmd.targetId));
    } else if (cmd.type === 'END_TURN') {
      await press(end);
      if (await visible(p, armed)) {
        await delay(340);
        await press(end);
        step.extraGuard = true;
      }
    } else {
      const c = view.choices.find(c => c.enabled && (c.picker?.verbId === 'smith' && op === 'smith' ||
        (c.intent?.op ?? c.intent?.verbId) === op && c.intent.accept === cmd.accept &&
        c.intent.entityId === cmd.entityId && c.intent.selection === cmd.selection));
      assert.ok(c, op);
      const s = op === 'guard' ? action('escort-guard') : choice(c.key);
      if (!await visible(p, s) && await visible(p, more)) await press(more);
      await press(s);
      if (op === 'smith') await press(control('arc-card-' + c.picker.ids.indexOf(cmd.id)));
      if (await visible(p, confirm)) await press(confirm);
    }
    bytes = await saved(h, p, bytes);
    step.revisionAfter = rootOf(bytes).revision;
    step.command = unpack(bytes).at(-1).command;
    if (op === 'freight') assert.deepEqual([gold(state), gold(project(h.ctx.api, bytes).state)], [50, 20]);
    step.cumulative = record.physicalTaps;
  }
  await ready(p, '[data-arc="legacy"]');
  const { view, state } = project(h.ctx.api, bytes);
  assert.deepEqual([state.actor.kilnBranch, view.depth, view.pending.kind, view.revision], ['deliver', 'tower:22', 'legacy', 47]);
  console.log(p.locale, p.size, '47 commands, measured taps', record.physicalTaps, 'E1 target', record.target);
  record.more = record.steps.reduce((n,s) => n + s.more, 0);
  record.confirm = record.steps.reduce((n,s) => n + s.confirm, 0);
  const expected = commands.map(c => ({ ...c, campaignId: init.campaignId }));
  record.mismatches = record.steps.flatMap(({ index, command, confirm }) => {
    const plan = expected[index - 1];
    const actual = { ...command };
    if (plan.type === 'PLAY_CARD' && plan.targetId === null) {
      assert.ok(command.targetId === 'player' || command.targetId === null, 'self target at step ' + index);
      actual.targetId = null;
    }
    // The policy pre-confirms doors and passes even though the UI has no prompt.
    const singleTap = plan.verbId === 'select-node' || plan.verbId === 'pass';
    assert.equal(confirm, Number(plan.confirmed === true && !singleTap), 'confirmation at step ' + index);
    if (confirm) assert.equal(command.confirmed, true);
    if (singleTap && !Object.hasOwn(command, 'confirmed')) delete plan.confirmed;
    return isDeepStrictEqual(actual, plan) ? [] : [{ index, command, plan }];
  });
  assert.deepEqual([record.physicalTaps, record.more, record.confirm, record.mismatches], [record.target, 4, 10, []]);
  assert.equal(record.steps.some(s => s.extraGuard), false);
}

// Installed before application modules. Count even identical rewrites of a
// sealed page and changes to coordinator metadata during local interactions.
function observe(key, customKey) {
  window.changes = [];
  const game = id => id === key || id === customKey || id.startsWith(key + '.arc9.');
  for (const method of ['setItem', 'removeItem', 'clear']) {
    const original = Storage.prototype[method];
    Storage.prototype[method] = function (...args) {
      if (this === localStorage && (!args.length || game(args[0]))) changes.push([method, args[0]]);
      return original.apply(this, args);
    };
  }
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (v, id) {
    if (id === key || id === customKey) changes.push(['put', id]);
    return put.call(this, v, id);
  };
}
const writes = p => p.evaluate(() => window.changes);
const reset = p => p.evaluate(() => { window.changes.length = 0; });
async function untouched(h, p, f) {
  await p.settled();
  assert.deepEqual(await h.read(p), { root: f.root, parts: f.parts });
  assert.deepEqual(await writes(p), []);
}
async function committed(h, p, f, op) {
  const bytes = await saved(h, p, f);
  const command = unpack(bytes).at(-1).command;
  assert.equal(command.op ?? command.verbId ?? command.type, op);
  const log = await writes(p);
  assert.equal(log.filter(([m, k]) => m === 'setItem' && k === key).length, 1);
  p.record.commits.push({ command, log });
  await reset(p);
  return { ...bytes, ...project(h.ctx.api, bytes) };
}
async function load(h, p, f, selector) {
  await navigate(p, 'assets/icon.svg');
  await h.ctx.load(p, f);
  await ready(p, selector);
  await settle(p);
  assert.deepEqual(await h.read(p), { root: f.root, parts: f.parts });
  await reset(p);
  p.inputs = [];
}

function layout(selectors) {
  const shown = e => e.checkVisibility() && e.getBoundingClientRect().width > 0;
  const all = s => [...document.querySelectorAll(s)].filter(shown);
  const box = e => e.getBoundingClientRect().toJSON();
  const root = document.documentElement;
  const controls = selectors.map(s => {
    const matches = all(s);
    if (matches.length !== 1) throw Error(s + ' expected 1, found ' + matches.length);
    const e = matches[0], r = box(e), css = getComputedStyle(e);
    const clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const scroll = [];
    for (let a = e; a; a = a.parentElement) {
      scroll.push([a.tagName, a.scrollLeft, a.scrollTop]);
      if (a === e) continue;
      const b = box(a), style = getComputedStyle(a);
      if (style.overflowX !== 'visible') {
        clip.left = Math.max(clip.left, b.left + parseFloat(style.borderLeftWidth));
        clip.right = Math.min(clip.right, b.right - parseFloat(style.borderRightWidth));
      }
      if (style.overflowY !== 'visible') {
        clip.top = Math.max(clip.top, b.top + parseFloat(style.borderTopWidth));
        clip.bottom = Math.min(clip.bottom, b.bottom - parseFloat(style.borderBottomWidth));
      }
    }
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const l = r.left + 3, t = r.top + 3, b = r.bottom - 3, d = r.right - 3;
    const hits = [[x,y],[l,y],[d,y],[x,t],[x,b],[l,t],[d,t],[l,b],[d,b]]
      .map(([x,y]) => ({ x, y, hit: e.contains(document.elementFromPoint(x,y)) }));
    const range = document.createRange();
    range.selectNodeContents(e);
    return { s, label: e.innerText, r, clip, scroll, hits, textRects: [...range.getClientRects()].map(b => b.toJSON()),
      computed: [css.width, css.height, css.fontFamily, css.fontSize], action: e.dataset.arcAction,
      disabled: e.matches(':disabled,[aria-disabled=true]') };
  });
  return { controls, text: document.body.innerText, dpr: devicePixelRatio, size: [innerWidth, innerHeight],
    overflow: [root.scrollWidth - innerWidth, root.scrollHeight - innerHeight],
    scroll: [root, document.body, ...all('#game,.bands,[data-arc-stage-host],[data-arc],.bands *')
      .filter(e => e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight)].map(e => [e.tagName, e.scrollLeft, e.scrollTop]),
    boxes: all('button,a').map(e => [e.innerText, box(e)]) };
}
async function hold(p, c) {
  const { x, y } = c.hits[0];
  await p.evaluate(() => {
    const nodes = [...document.querySelectorAll('button,a')].filter(e => e.checkVisibility());
    window.hotspots = () => nodes.map(e => {
      const r = e.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height];
    });
    window.initial = hotspots();
  });
  if (p.desktop) await mouse(p, 'mousePressed', { x, y });
  else await touch(p, 'touchStart', { x, y });
  try {
    c.shift = await p.evaluate(async () => {
      const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(hotspots())));
      const samples = [hotspots(), await frame(), await frame(), hotspots()];
      return samples.map(boxes => Math.max(...boxes.flatMap((r,i) => r.map((n,j) => Math.abs(n - initial[i][j])))));
    });
    assert.deepEqual(c.shift, [0, 0, 0, 0], c.s + ' held geometry');
  } finally {
    if (p.desktop) {
      await mouse(p, 'mouseMoved', { x: 0, y: 0 });
      await mouse(p, 'mouseReleased', { x: 0, y: 0 });
    } else await touch(p, 'touchCancel');
  }
}
async function measure(h, p, name, selectors, f) {
  await settle(p);
  const m = await p.evaluate(layout, selectors);
  Object.assign(m, { name, mount: p.mount, input: [...p.inputs], revision: f.view?.revision ?? f.revision,
    seed: f.seed, seedType: typeof f.seed, locale: p.locale, mode: p.mode });
  p.record.states.push(m);
  assert.deepEqual(m.size, p.size);
  assert.equal(m.dpr, p.mode === 'zoom' ? 1.25 : 1);
  assert.deepEqual(m.overflow, [0, 0]);
  assert.ok(m.scroll.every(([,x,y]) => x === 0 && y === 0), JSON.stringify(m.scroll));
  assert.doesNotMatch(m.text, /\b(undefined|NaN)\b|�/);
  for (const c of m.controls) {
    const { r, clip } = c;
    assert.ok(c.label.trim() && c.textRects.length, 'visible text ' + c.s);
    assert.ok(r.width >= 44 && r.height >= 44, c.s + JSON.stringify(r));
    assert.ok(clip.left <= r.left && clip.top <= r.top && clip.right >= r.right && clip.bottom >= r.bottom, JSON.stringify(c));
    assert.ok(c.scroll.every(([,x,y]) => !x && !y) && c.hits.every(q => q.hit), JSON.stringify(c));
    if (c.disabled) assert.equal(c.action, undefined);
  }
  if (p.mount === '/') p.reference.set(name, m);
  else {
    const ref = p.reference.get(name);
    assert.equal(m.text, ref.text);
    assert.deepEqual(m.controls.map(c => c.r), ref.controls.map(c => c.r));
  }
  if (p.mode === 'standard' && p.mount === '/' && /^0[1-8]-/.test(name)) {
    h.images.push(m);
    if (h.outDir) {
      const dir = join(h.outDir, p.locale, p.size.join('x'));
      await mkdir(dir, { recursive: true });
      m.path = join(dir, name + '.png');
      const png = Buffer.from((await p.command('Page.captureScreenshot', { format: 'png' })).data, 'base64');
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], p.size);
      await writeFile(m.path, png, { flag: 'wx' });
      await verifyPNG(m.path);
      m.sha256 = createHash('sha256').update(png).digest('hex');
    }
  }
  for (const c of m.controls) {
    await hold(p, c);
    if (c.disabled) {
      await tap(p, c.s);
      await untouched(h, p, f);
    }
  }
  return m;
}

const names = {
  colossus: [['活塞巨像', '王冠铁砧'], ['Piston Colossus', 'Crown Anvil']],
  sovereign: [['碎晶君主', '棱晶槽'], ['Sovereign of Shards', 'Prism Socket']],
  varna: [['守堰人瓦尔娜', '堰口'], ['Varna of the Weir', 'Weir Intake']],
  orrun: [['执重人奥伦', '林冠吊篮'], ['Orrun of the Counterweight', 'Canopy Cradle']],
  neris: [['双账守人涅里斯', '合账池'], ['Neris, Keeper of the Two Ledgers', 'Ledger Basin']],
  'dawn-capstan': [['晨更绞盘', '桥钟座'], ['Dawn Capstan', 'Bridge Bell Seat']],
  'takeover-sentinel': [['接岗哨机', '城钟座'], ['Takeover Sentinel', 'Keep Bell Seat']],
  'bell-arbiter': [['司钟衡机', '末钟座'], ['Bell Arbiter', 'Final Bell Seat']],
};
const rawCustom = p => p.evaluate(k => localStorage.getItem(k), customKey);
const cleanText = line => assert.doesNotMatch(line, /undefined|null|\[object |&(?:amp|lt|gt|quot|#\d+);|[a-z]+-[a-z]+/);
async function custom(h, p, raw, selector) {
  await navigate(p, 'assets/icon.svg');
  await p.evaluate((k,v) => v ? localStorage.setItem(k,v) : localStorage.removeItem(k), customKey, raw);
  await h.ctx.load(p, empty, 'custom.html');
  await ready(p, selector);
  await settle(p);
  assert.equal(await rawCustom(p), raw);
  assert.deepEqual(await writes(p), []);
}
async function quotes(p, expected, hp, price, tribute) {
  const lines = await p.evaluate(s => [...document.querySelectorAll(s + ' p')].map(e => e.innerText), quote);
  assert.equal(lines.length, 2);
  for (const [i, line] of lines.entries()) {
    cleanText(line);
    assert.equal(line.split('·')[1].trim(), expected[i]);
  }
  assert.deepEqual(lines.flatMap(l => l.match(/\d+/g)).map(Number), [hp, price, tribute]);
  return lines;
}
async function sandbox(h, p, input = '0', capture = true) {
  await custom(h, p, null, control('start-custom'));
  p.inputs = [];
  if (input) await type(p, '#custom-seed', input);
  await tap(p, control('start-custom'));
  await ready(p, quote);
  const raw = await rawCustom(p), state = customCodec.decode(raw).run.state;
  assert.equal(state.schema, 'custom/3');
  if (input) assert.equal(state.seed, Number(input));
  await reset(p);
  const i = locales.indexOf(p.locale);
  const check = i => quotes(p, names.colossus[i], 78, 30, 50);
  const lines = await check(i);
  if (capture) {
    const m = await measure(h, p, '06-sandbox-quote', [control('node-1-0')], state);
    m.seedInput = input;
    m.quote = await rect(p, quote);
    assert.ok(m.quote.top >= 0 && m.quote.bottom <= p.size[1]);
  }
  else {
    await tap(p, settings);
    await tap(p, control(i ? 'lang-zh' : 'lang-en'));
    await tap(p, close);
    await check(1-i);
    assert.deepEqual(await writes(p), []);
    await navigate(p, 'assets/icon.svg');
    await navigate(p, 'custom.html');
    await ready(p, quote);
    await check(1-i);
  }
  assert.equal(await rawCustom(p), raw);
  assert.deepEqual(await writes(p), []);
  p.record.sandbox = { input, seed: state.seed, seedType: typeof state.seed, lines };
}
async function profiles(h, p) {
  const profiles = Object.entries(ENCOUNTER_CATALOG.endpointProfiles);
  assert.equal(profiles.length, 21);
  const lang = locales.indexOf(p.locale);
  const results = p.record.profiles = [];
  await custom(h, p, null, control('start-custom'));
  await p.evaluate(() => { document.querySelector('[data-pool-kind=boss]').open = true; });
  for (const [id, profile] of profiles) {
    const boss = bossPrintings.find(b => b.endpointProfileId === id);
    const expected = names[profile.targets[0].id][lang];
    const s = `[data-encounter-details="${boss.id}"]`;
    await reveal(p, s);
    await tap(p, s);
    await ready(p, 'dialog[open] h3');
    const details = await p.evaluate(() => [...document.querySelectorAll('dialog[open] h3 ~ p')].slice(0,2).map(e => e.innerText));
    assert.deepEqual(details.map(line => line.split(': ')[1]?.split(' · ')[0]), expected);
    details.forEach(cleanText);
    await tap(p, close);
    assert.deepEqual(await writes(p), []);
    results.push({ id, details, expected, boss: boss.id });
  }
  for (const result of results) {
    const profile = ENCOUNTER_CATALOG.endpointProfiles[result.id];
    const state = until(start(0, { pool: poolFor(result.boss) }), s => at(s, 'endpoint', 11));
    const raw = customCodec.encode(state);
    await custom(h, p, raw, '.worlds-target');
    result.lines = await quotes(p, result.expected, profile.hp, profile.price, profile.tribute);
    result.entities = await p.evaluate(() => [...document.querySelectorAll('.worlds-target')].map(e => ({
      id: e.dataset.targetId, name: e.querySelector('strong').innerText, accessible: e.getAttribute('aria-label') || e.innerText,
    })));
    assert.deepEqual(result.entities.map(e => e.id), profile.targets.map(t => t.id));
    assert.deepEqual(result.entities.map(e => e.name), result.expected);
    for (const e of result.entities) assert.ok(e.accessible.includes(e.name));
    assert.deepEqual(await writes(p), []);
  }
  await custom(h, p, null, control('start-custom'));
  await tap(p, control('mix-enabled'));
  await tap(p, control('start-custom'));
  await ready(p, quote);
  const raw = await rawCustom(p);
  assert.equal(customCodec.decode(raw).run.state.schema, 'custom/4');
  await custom(h, p, raw, quote);
  await quotes(p, names.colossus[lang], 78, 30, 50);
}

async function preview(h, p, f) {
  await load(h, p, f, pause);
  await tap(p, journey, p.edge);
  await ready(p, review);
  await tap(p, review, p.edge);
  await ready(p, finish);
  await untouched(h, p, f);
}
async function selection(p, ids) {
  const rows = await p.evaluate(() => [...document.querySelectorAll('[data-arc-action^="keep-"],[data-arc-action^="discard-"]')]
    .map(e => [e.dataset.arcValue, e.getAttribute('aria-pressed')]));
  assert.deepEqual(rows, spoils.flatMap(id => [[id, String(ids.includes(id))], [id, String(!ids.includes(id))]]));
}
async function returned(h, p, f, keptIds) {
  await untouched(h, p, f);
  await tap(p, finish, p.edge);
  const after = await committed(h, p, f, 'RETURN');
  const { api } = h.ctx, { legId, reason, earned, lostGold, hp } = f.view.recall;
  const command = unpack(after).at(-1).command;
  assert.deepEqual(command, api.quoteArc(f.state, { type: 'RETURN', legId, reason, keptIds }).command);
  const receipt = api.stepArc(f.state, command).receipts.find(r => r.kind === 'return').data;
  const tower = api.arcTower(after.state);
  assert.equal(after.view.scene, 'camp');
  assert.deepEqual([receipt.keptIds, receipt.lostIds, receipt.earnedReturned, receipt.earnedLost, receipt.hpAfterAid],
    [keptIds, spoils.filter(id => !keptIds.includes(id)), earned, lostGold, hp]);
  assert.deepEqual(tower.lastReturn.keptIds, keptIds);
  const { vaultRelics, vaultCards } = tower.base;
  assert.equal(vaultRelics.includes('slag-apron'), keptIds.includes(spoils[0]));
  assert.equal(vaultCards.some(c => c.id === 'card-12' && c.cardId === 'grit'), keptIds.includes(spoils[1]));
  await ready(p, '[data-portal-camp]');
  p.record.commits.at(-1).return = { receipt, vaultRelics, vaultCards };
}
async function recallMatrix(h, p) {
  const { R1, R0, J } = h.f;
  await preview(h, p, R1);
  await selection(p, []);
  await tap(p, keep, p.edge);
  await tap(p, swap, p.edge);
  await selection(p, [spoils[0]]);
  assert.match(await text(p), /已满|full/i);
  assert.match(await text(p), /炉裙|Slag Apron/i);
  assert.equal(await count(p, '[data-arc-lost="11"]'), 1);
  assert.match(await text(p), /斗志|Grit/i);
  assert.match(await text(p), /双斩|Twin Cut/i);
  await measure(h, p, '01-recall-full', [keep, drop, back, finish], R1);
  await tap(p, drop, p.edge);
  await tap(p, swap, p.edge);
  await selection(p, [spoils[1]]);
  await returned(h, p, R1, [spoils[1]]);
  await preview(h, p, R0);
  assert.equal(await count(p, '[data-arc-action^="keep-"],[data-arc-action^="discard-"]'), 0);
  assert.match(await text(p), /紧急|emergency/i);
  assert.equal(await count(p, '[data-arc-lost="5"]'), 1);
  assert.match(await text(p), /炉裙|Slag Apron/i);
  await measure(h, p, '02-recall-zero', [back, finish], R0);
  await tap(p, back, p.edge);
  await ready(p, journey);
  await untouched(h, p, R0);
  await tap(p, journey);
  await tap(p, review);
  await returned(h, p, R0, []);
  await load(h, p, J, end);
  await tap(p, pause, p.edge);
  await ready(p, action('camp'));
  await tap(p, '[data-arc="pause"] ' + pause);
  await ready(p, journey);
  await untouched(h, p, J);
  await tap(p, journey, p.edge);
  await ready(p, review);
  const exit = '[data-arc="journey"] button[data-arc-action]:not([data-arc-action="recall"])';
  await measure(h, p, '03-journey', [review, exit], J);
  await tap(p, exit, p.edge);
  await ready(p, end);
  await untouched(h, p, J);
}
async function recalls(h, p) {
  const { R1, J } = h.f;
  for (const keyboard of [false, true]) for (const s of [keep, drop]) {
    await preview(h, p, R1);
    const ids = s === keep ? [spoils[0]] : [];
    await focus(p, s);
    const activate = () => keyboard ? p.key('Enter', 13) : tap(p, s);
    await activate();
    await selection(p, ids);
    await delay(600);
    await activate();
    await selection(p, ids);
    if (keyboard) assert.equal(await p.evaluate(s => document.activeElement.matches(s), s), true);
    await activate();
    await activate();
    await selection(p, ids);
    await returned(h, p, R1, ids);
  }
  await preview(h, p, R1);
  await tap(p, keep);
  await p.key('Escape');
  await ready(p, journey);
  assert.ok(await p.evaluate(s => document.activeElement.matches(s), journey));
  await tap(p, journey);
  await tap(p, review);
  await selection(p, []);
  await untouched(h, p, R1);
  await p.evaluate(() => { window.leaving = true; });
  await p.command('Page.reload');
  await p.until(s => !window.leaving && !!document.querySelector(s), journey);
  await untouched(h, p, R1);
  await load(h, p, J, end);
  await tap(p, pause);
  await tap(p, action('camp'));
  await ready(p, control('resume-story'));
  await untouched(h, p, J);
  await tap(p, control('resume-story'));
  await ready(p, end);
  await untouched(h, p, J);
  const { player, hand } = leg(J.state).scene.combat;
  assert.match(await text(p), new RegExp(player.hp + '/80'));
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.hand [data-card-id]')].map(e => e.dataset.cardId)),
    hand.map(c => c.id));
  const cup = await h.build('cup-live');
  await load(h, p, cup, control('hamlet-recall'));
  await tap(p, control('hamlet-recall'));
  await ready(p, finish);
  assert.match(await text(p, '[data-arc-recall-warning]'), /放弃|forfeit/i);
  await untouched(h, p, cup);
}

async function stage(p, kind) {
  assert.equal(await count(p, '[data-arc="stage"]'), 1);
  assert.equal(await count(p, `[data-arc-stage-host] > nav[data-arc-decision="${kind}"]`), 1);
  if (kind === 'endpoint') {
    assert.equal(await count(p, '[data-arc-endpoint-action]'), 2);
    for (const s of pair) assert.equal(await count(p, s), 1);
    assert.equal(await count(p, duel), 1);
  }
}
async function modal(p, s, edge = 0) {
  await tap(p, s, edge);
  await ready(p, 'dialog[open] ' + confirm);
  assert.ok(await p.evaluate(() => !!document.activeElement.closest('dialog:modal')));
}
async function dismiss(p) {
  await tap(p, 'dialog[open] ' + close);
  await p.until(() => !document.querySelector('dialog:modal'));
}
async function endpoints(h, p) {
  const { F0, F1 } = h.f;
  await load(h, p, F0, pause);
  await stage(p, 'endpoint');
  assert.equal(await attr(p, buy, 'data-arc-choice-key'), 'freight/' + core + '/-');
  assert.equal(await attr(p, pair[1], 'aria-disabled'), 'true');
  assert.match(await text(p), /2\s*\/\s*2/);
  assert.match(await text(p), /78/);
  assert.match(await text(p, '[data-arc="stage"]'), /30[\s\S]*53[\s\S]*23/);
  const main = [pause, journey, buy, more, ...pair];
  await measure(h, p, '04-endpoint-buy', main, F0);
  const positions = () => Promise.all(pair.map(s => rect(p, s)));
  const before = await positions();
  await tap(p, more, p.edge);
  assert.equal(await attr(p, more, 'aria-expanded'), 'true');
  await measure(h, p, 'F+', main, F0);
  assert.deepEqual(await positions(), before);
  await tap(p, more);
  await modal(p, duel, p.edge);
  await dismiss(p);
  await modal(p, buy, p.edge);
  await dismiss(p);
  await untouched(h, p, F0);
  await modal(p, buy, p.edge);
  await untouched(h, p, F0);
  const pt = await tap(p, confirm);
  const bought = await committed(h, p, F0, 'freight');
  assert.deepEqual(unpack(bought), unpack(F1));
  assert.equal(gold(bought.state), 23);
  await ready(p, deliver);
  await stage(p, 'endpoint');
  assert.ok(await p.evaluate(s => document.activeElement.matches(s + ',h1,h2,h3,[role=heading]'), deliver),
    'focus after freight');
  assert.equal(await count(p, buy), 0);
  assert.deepEqual(await positions(), before);
  await p.evaluate(({x,y}) => {
    const e = document.elementFromPoint(x,y);
    e.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: x, clientY: y }));
    e.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2, cancelable: true }));
  }, pt);
  assert.equal(await count(p, 'dialog[open]'), 0);
  await untouched(h, p, F1);
  await measure(h, p, '05-endpoint-ready', [pause, journey, more, ...pair], F1);
  await modal(p, deliver, p.edge);
  await untouched(h, p, F1);
  await tap(p, confirm);
  const done = await committed(h, p, F1, 'deliver');
  assert.deepEqual([done.view.revision, done.state.actor.kilnBranch], [52, 'deliver']);
  const denied = h.f['F−'];
  await load(h, p, denied, pause);
  await stage(p, 'endpoint');
  assert.equal(await count(p, buy + ',' + deliver), 0);
  assert.equal(await attr(p, pair[1], 'aria-disabled'), 'true');
  assert.ok(await count(p, '[data-arc-reason]'));
  await measure(h, p, 'F−', [pause, journey, more, ...pair], denied);
  await modal(p, duel);
  await dismiss(p);
  await untouched(h, p, denied);
}

async function shops(h, p) {
  const { S0 } = h.f;
  const controls = [pause, journey, more, smith, goods, leave];
  async function depart() {
    await untouched(h, p, S0);
    await tap(p, leave, p.edge);
    const next = await committed(h, p, S0, 'pass');
    assert.equal(gold(next.state), 30);
    assert.notEqual(next.view.scene, 'shop');
  }
  await load(h, p, S0, pause);
  await stage(p, 'shop');
  assert.equal(await attr(p, leave, 'data-arc-choice-key'), 'pass/-/-');
  assert.match(await text(p, more), /5/);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('[data-arc="stage"] [data-arc-choice-key]')]
    .map(e => e.dataset.arcChoiceKey).slice(0,2)), ['smith/-/-', 'buy/good/-']);
  assert.match(await text(p, smith), /25/);
  assert.match(await text(p, goods), /30/);
  await measure(h, p, 'S0', controls, S0);
  await tap(p, smith, p.edge);
  await ready(p, control('arc-card-0'));
  await dismiss(p);
  await modal(p, goods, p.edge);
  await dismiss(p);
  await untouched(h, p, S0);
  const before = await rect(p, leave);
  await depart();
  await load(h, p, S0, pause);
  await stage(p, 'shop');
  await tap(p, more, p.edge);
  await measure(h, p, '07-shop-expanded', controls, S0);
  assert.deepEqual(await rect(p, leave), before);
  const observe = choice('observe/shop-counter/-');
  const list = await p.evaluate(s => {
    let a = document.querySelector(s);
    while (a && !/auto|scroll/.test(getComputedStyle(a).overflowY)) a = a.parentElement;
    if (!a) throw Error('Missing product scrollport');
    a.scrollTop = a.scrollHeight;
    return { top: a.scrollTop, height: a.clientHeight, total: a.scrollHeight };
  }, observe);
  if (p.size[1] === 640) assert.ok(list.top > 0);
  assert.ok(Math.abs(list.top + list.height - list.total) <= 1);
  await point(p, observe);
  const last = '[data-arc-choice="buy/relic-b/-"]';
  await point(p, last);
  assert.match(await text(p, last), /200/);
  assert.ok(await count(p, last + ' [data-arc-reason]'));
  assert.equal(await count(p, last + ' [data-arc-action]'), 0);
  await tap(p, last);
  const after = await rect(p, leave);
  assert.deepEqual(after, before);
  p.record.shop = { before, after, list };
  if (p.mount === '/sgstory/') {
    await tap(p, more);
    assert.deepEqual(await rect(p, leave), before);
    await tap(p, more);
  }
  await depart();
}
async function shopModal(h, p) {
  const { S0 } = h.f;
  await load(h, p, S0, pause);
  await stage(p, 'shop');
  await tap(p, smith);
  await ready(p, control('arc-card-0'));
  await reveal(p, control('arc-card-0'));
  await modal(p, control('arc-card-0'));
  await dismiss(p);
  await modal(p, goods);
  assert.ok(await p.evaluate(s => {
    const e = document.querySelector(s), r = e.getBoundingClientRect();
    return !e.contains(document.elementFromPoint(r.x + r.width / 2,r.y + r.height / 2));
  }, leave));
  await untouched(h, p, S0);
  await tap(p, confirm);
  const next = await committed(h, p, S0, 'buy');
  assert.equal(gold(next.state), 0);
  assert.equal(next.view.scene, 'shop');
}
async function reader(h, p) {
  const { F0 } = h.f;
  for (const key of ['talk/colossus/-','observe/crown-anvil/-']) {
    await load(h, p, F0, pause);
    await stage(p, 'endpoint');
    await tap(p, more);
    await reveal(p, choice(key));
    await tap(p, choice(key));
    await ready(p, '.climb-reader');
    assert.ok((await text(p, '.climb-reader')).trim());
    await dismiss(p);
    await ready(p, buy);
    await untouched(h, p, F0);
  }
  await modal(p, buy);
  await p.evaluate(() => window.dispatchEvent(new Event('blur')));
  await untouched(h, p, F0);
  if (await visible(p, confirm)) await dismiss(p);
  const other = await peer(h, p, buy);
  await modal(p, buy);
  await modal(other, buy);
  await holdAdmission(other);
  try {
    await tap(other, confirm);
    await other.until(() => !!document.querySelector('[data-save-pending]'));
    await tap(other, confirm);
    assert.deepEqual(await writes(other), []);
  } finally { await other.evaluate(() => { window.releaseAdmission = true; }); }
  const next = await committed(h, other, F0, 'freight');
  if (await visible(p, confirm) && !await visible(p, '.save-conflict[open]')) await tap(p, confirm);
  await ready(p, '.save-conflict[open],' + deliver);
  await untouched(h, p, next);
  await other.closePage();
  await load(h, p, h.f.poor, pause);
  await stage(p, 'endpoint');
  assert.equal(await count(p, buy), 0);
  const reason = '[data-arc-reason="notEnoughGold"]';
  assert.ok(await visible(p, reason));
  assert.match(await text(p, '[data-arc="stage"]'), /30/);
  await tap(p, reason);
  await untouched(h, p, h.f.poor);
}

async function guardMatrix(h, p) {
  const { G } = h.f;
  await load(h, p, G, end);
  await measure(h, p, 'G', [pause, journey, end], G);
  const before = await rect(p, end);
  if (p.mode === 'safe') assert.deepEqual(await p.evaluate(() => {
    const css = getComputedStyle(document.querySelector('#game'));
    return [css.paddingTop, css.paddingBottom];
  }), ['20px', '16px']);
  if (p.mode === 'reduced') assert.ok(await p.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
  assert.deepEqual([before.width, before.height], [90,44]);
  await tap(p, card('card-11'));
  await tap(p, end, p.edge);
  assert.equal(await count(p, armed), 1);
  assert.equal(await attr(p, card('card-11'), 'aria-pressed'), 'true');
  assert.match(await attr(p, end, 'aria-label'), /(?:将受|Take)\s*8/i);
  assert.match(await text(p), /3\s*\/\s*3/);
  assert.match(await text(p), /80\s*\/\s*80/);
  assert.deepEqual(await rect(p, end), before);
  await untouched(h, p, G);
  await measure(h, p, '08-end-armed', [pause, journey, end], G);
  await untouched(h, p, G);
  // Holding other navigation controls may legitimately cancel an arm.
  // Confirm on a fresh fixture without any intervening pointer sequence.
  await load(h, p, G, end);
  await tap(p, card('card-11'));
  await tap(p, end, p.edge);
  assert.equal(await count(p, armed), 1);
  await untouched(h, p, G);
  await delay(340);
  await tap(p, end, p.edge);
  const next = await committed(h, p, G, 'END_TURN');
  assert.equal(leg(next.state).scene.combat.player.hp, 72);
}
async function arm(h, p, f) {
  await tap(p, end);
  assert.equal(await count(p, armed), 1);
  await untouched(h, p, f);
}
async function guards(h, p) {
  const { G, zero, R0 } = h.f;
  await load(h, p, G, end);
  await p.evaluate(s => {
    window.oldEnd = document.querySelector(s);
    window.endPressTimes = [];
    oldEnd.addEventListener('pointerup', e => endPressTimes.push(e.timeStamp));
  }, end);
  await arm(h, p, G);
  await tap(p, end);
  await tap(p, end, 1);
  const gap = await p.evaluate(() => window.endPressTimes.at(-1) - window.endPressTimes[0]);
  assert.ok(gap > 0 && gap < 300, 'rapid tap coverage ' + gap);
  p.record.rapidGap = gap;
  await p.evaluate(() => oldEnd.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })));
  await untouched(h, p, G);
  assert.equal(await count(p, armed), 1);
  await p.key('Escape');
  assert.equal(await count(p, armed), 0);
  await focus(p, end);
  await p.key('Enter', 13);
  assert.equal(await count(p, armed), 1);
  await delay(340);
  await p.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, autoRepeat: true, text: '\r' });
  await p.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await untouched(h, p, G);
  await p.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal(await count(p, armed), 0);
  await focus(p, end);
  await p.key('Enter', 13);
  await untouched(h, p, G);
  await delay(340);
  await p.key('Enter', 13);
  await committed(h, p, G, 'END_TURN');
  await load(h, p, G, end);
  await tap(p, card('card-11'));
  await arm(h, p, G);
  await tap(p, card('card-4'));
  assert.equal(await count(p, armed), 0);
  await arm(h, p, G);
  await p.key('Escape');
  assert.equal(await count(p, armed), 0);
  await untouched(h, p, G);
  await load(h, p, G, end);
  const first = await point(p, end), second = await point(p, card('card-4'));
  await touch(p, 'touchStart', { ...first, id: 1 });
  await touch(p, 'touchStart', { ...first, id: 1 }, { ...second, id: 2 });
  await touch(p, 'touchEnd');
  await untouched(h, p, G);
  assert.equal(await count(p, armed), 0);
  await tap(p, card('card-9'));
  await tap(p, target(null));
  const played = await committed(h, p, G, 'PLAY_CARD');
  assert.equal(leg(played.state).scene.combat.player.energy, 2);
  await tap(p, card('card-11'));
  await arm(h, p, played);
  assert.match(await attr(p, end, 'aria-label'), /3/);
  await delay(340);
  await p.evaluate(s => { window.oldEnd = document.querySelector(s); }, end);
  await holdAdmission(p);
  try {
    await tap(p, end);
    await p.until(() => !!document.querySelector('[data-save-pending]'));
    await tap(p, end);
    assert.deepEqual(await writes(p), []);
  } finally { await p.evaluate(() => { window.releaseAdmission = true; }); }
  const next = await committed(h, p, played, 'END_TURN');
  assert.equal(leg(next.state).scene.combat.player.hp, 77);
  await p.evaluate(() => oldEnd.click());
  await untouched(h, p, next);
  assert.equal(await count(p, armed), 0);
  for (const f of [zero, R0]) {
    await load(h, p, f, end);
    if (f === zero) {
      await tap(p, card('card-11'));
      await tap(p, target('enemy-1'));
    } else await tap(p, action('escort-guard'));
    const acted = await committed(h, p, f, f === zero ? 'PLAY_CARD' : 'guard');
    if (f === zero) assert.equal(leg(acted.state).scene.combat.player.energy, 3);
    await tap(p, end);
    await committed(h, p, acted, 'END_TURN');
  }
}

// Component-only fallback. Supply an unsupported candidate to D's real
// projection on an isolated page. No engine module, fight or save is patched.
// The V6 captures always run without interception.
async function unknownRisk(h, p) {
  await p.command('Fetch.enable', { patterns: [{ urlPattern: '*/src/ui/tower-view.js', resourceType: 'Script' }] });
  p.on('Fetch.requestPaused', ({ requestId }) => {
    const body = Buffer.from(`
      export * from './tower-view.js?original';
      import * as original from './tower-view.js?original';
      export function endRisk(input) {
        window.fallback = original.endRisk({ ...input, candidate: {} });
        return window.fallback;
      }`).toString('base64');
    return p.command('Fetch.fulfillRequest', { requestId, responseCode: 200, body,
      responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }] });
  });
  await load(h, p, h.f.G, end);
  await arm(h, p, h.f.G);
  const risk = await p.evaluate(() => window.fallback);
  assert.deepEqual(risk, { kind: 'unknown', hpLoss: null, min: null, max: null, blocked: null,
    remainingBlock: null, reason: 'candidate-unsupported' });
  assert.match(await text(p, armed), /受伤不定|Risk varies/i);
  await measure(h, p, 'G?', [pause, journey, end], h.f.G);
  await untouched(h, p, h.f.G);
}

async function peer(h, p, s) {
  const other = await page(h, p.record, p.mount);
  for (const tab of [p, other]) await tab.command('Emulation.setFocusEmulationEnabled', { enabled: true });
  await navigate(other);
  await ready(other, s);
  await reset(other);
  return other;
}
async function race(h, p) {
  const { G } = h.f;
  await load(h, p, G, end);
  const other = await peer(h, p, end);
  for (const tab of [p, other]) {
    assert.equal(await tab.evaluate(k => localStorage.getItem(k), guardKey), null);
    await arm(h, tab, G);
  }
  await delay(340);
  await holdAdmission(p);
  try {
    for (const tab of [p, other]) {
      assert.equal(await count(tab, armed), 1);
      await tap(tab, end);
      await tab.until(() => !!document.querySelector('[data-save-pending]'));
    }
  } finally { await p.evaluate(() => { window.releaseAdmission = true; }); }
  await Promise.all([p.settled(), other.settled()]);
  const logs = await Promise.all([writes(p), writes(other)]);
  const durable = await h.read(p);
  p.record.race = { logs, command: unpack(durable).at(-1).command };
  assert.equal(rootOf(durable).revision, 1);
  assert.equal(p.record.race.command.type, 'END_TURN');
  const counts = logs.map(log => log.filter(([m,k]) => m === 'setItem' && k === key).length);
  assert.deepEqual(counts.toSorted(), [0,1]);
  await ready([p, other][counts.indexOf(0)], '.save-conflict[open]');
  await other.closePage();
  await load(h, p, G, end);
  await arm(h, p, G);
  await p.evaluate(async (k, second) => {
    const { openKeyedSlot } = await import('./src/ui/storage.js');
    for (const raw of [second, localStorage.getItem(k)]) {
      localStorage.setItem(k, raw);
      const slot = await openKeyedSlot(localStorage, k, { decode: () => ({ run: {} }) });
      if (slot.unavailable) throw Error('coordinator unavailable');
      slot.close?.();
    }
  }, key, h.f.R0.root);
  await reset(p);
  await delay(340);
  await tap(p, end);
  await ready(p, '.save-conflict[open]');
  await untouched(h, p, G);
}
async function preferences(h, p) {
  const { G } = h.f;
  await load(h, p, G, end);
  for (const s of [settings, control('deck')]) {
    await arm(h, p, G);
    await tap(p, s);
    await ready(p, 'dialog[open]');
    assert.ok(await p.evaluate(() => !!document.activeElement.closest('dialog:modal')));
    assert.equal(await count(p, armed), 0);
    await p.key('Escape');
    await p.until(() => !document.querySelector('dialog[open]'));
    await untouched(h, p, G);
  }
  const other = await peer(h, p, end);
  await arm(h, p, G);
  await tap(other, settings);
  await ready(other, toggle);
  assert.equal(await attr(other, toggle, 'aria-pressed'), 'true');
  await reveal(other, toggle);
  await tap(other, toggle);
  await p.until((k,s) => localStorage.getItem(k) === '0' && !document.querySelector(s), guardKey, armed);
  await untouched(h, p, G);
  await untouched(h, other, G);
  await delay(340);
  await tap(p, end);
  await committed(h, p, G, 'END_TURN');
  await other.closePage();
  await load(h, p, G, end);
  await tap(p, settings);
  assert.equal(await attr(p, toggle, 'aria-pressed'), 'false');
  await reveal(p, toggle);
  await tap(p, toggle);
  await dismiss(p);
  assert.equal(await p.evaluate(k => localStorage.getItem(k), guardKey), '1');
  await arm(h, p, G);
  await p.evaluate(() => { window.leaving = true; });
  await p.command('Page.reload', { ignoreCache: true });
  await p.until(s => !window.leaving && !!document.querySelector(s), end);
  assert.equal(await count(p, armed), 0);
  await arm(h, p, G);
  await p.evaluate(k => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (id, value) {
      if (id === k) throw new DOMException('denied', 'SecurityError');
      return save.call(this, id, value);
    };
  }, guardKey);
  await tap(p, settings);
  await reveal(p, toggle);
  await tap(p, toggle);
  assert.equal(await attr(p, toggle, 'aria-pressed'), 'false');
  assert.equal(await p.evaluate(k => localStorage.getItem(k), guardKey), '1');
  await dismiss(p);
  await untouched(h, p, G);
  await tap(p, end);
  await committed(h, p, G, 'END_TURN');
}

async function page(h, record, mount) {
  const { locale, size, mode, edge } = record;
  const p = await h.ctx.page(locale, size, new URL(mount, h.baseURL).href);
  Object.assign(p, { size, mode, mount, edge, record, inputs: [], desktop: size[0] > 500 });
  await p.command('Page.addScriptToEvaluateOnNewDocument', {
    source: `(${observe})(${JSON.stringify(key)},${JSON.stringify(customKey)})`,
  });
  await p.command('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  if (mode === 'safe') await p.command('Emulation.setSafeAreaInsetsOverride', {
    insets: { top: 20, bottom: 16, left: 0, right: 0 },
  });
  // Desktop zoom changes CSS viewport and DPR together, preserving the
  // physical 1280x800 surface. Pinch zoom would pan a different viewport.
  if (mode === 'zoom') await p.command('Emulation.setDeviceMetricsOverride', {
    width: size[0], height: size[1], deviceScaleFactor: 1.25, mobile: false,
  });
  if (mode === 'reduced') await p.command('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  return p;
}

const phones = [[360,640], [390,844]];
const cases = [];
function add(task, locale = 'en', size = phones[0], mode = 'extra', edge = 0, both = false) {
  cases.push({ index: cases.length, task, locale, size, mode, edge, both });
}
for (const locale of locales) for (const size of phones) add(firstFloor, locale, size);
for (const locale of locales) {
  add(profiles, locale);
  for (const input of ['', '0', '42']) add(async function defaultStart(h, p) { await sandbox(h, p, input, false); }, locale);
}
for (const task of [recalls, guards, race, preferences, reader, shopModal]) add(task);
const screens = [['standard', ...phones[0]], ['standard', ...phones[1]], ['standard',1280,800],
  ['small',350,740], ['safe',360,640], ['zoom',1024,640], ['reduced',360,640]];
for (const [i, [mode, w, height]] of screens.entries()) for (const locale of locales) {
  // Every cell starts from a fresh save. Second mount rotates through all
  // four edges while the first uses centers. Keep paired measurements local.
  for (const task of [recallMatrix, endpoints, shops, guardMatrix, unknownRisk, sandbox]) {
    add(task, locale, [w,height], mode, (i * 2 + locales.indexOf(locale)) % 4 + 1, true);
  }
}

async function run(h, test) {
  const { task, ...info } = test;
  const record = { ...info, name: task.name, states: [], commits: [] };
  const ctx = await context(h, 'case-' + test.index);
  const reference = new Map();
  h.ctx = ctx;
  let p;
  try {
    for (const mount of test.both ? ['/', '/sgstory/'] : ['/']) {
      p = await page(h, record, mount);
      p.reference = reference;
      if (mount === '/') p.edge = 0;
      await p.evaluate(() => localStorage.clear());
      await task(h, p);
      if (test.both && mount !== '/') assert.equal(record.states.length, reference.size * 2);
      await p.closePage();
    }
  } catch (error) {
    record.error = error.stack;
    console.error(test.index, task.name, test.locale, test.size, error.message.slice(0, 500));
    if (p && h.outDir) {
      const dir = join(h.outDir, 'failures');
      await mkdir(dir, { recursive: true });
      const { data } = await p.command('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(dir, test.index + '.png'), Buffer.from(data, 'base64'));
    }
    throw error;
  } finally {
    await report(h, 'case-' + test.index, record);
    await ctx.close();
  }
}

process.env.CHROMIUM_BIN ??= process.env.CHROME_BIN ?? 'chromium';
await integrated(async harness => {
  const h = { ...harness, outDir: harness.outDir && join(harness.outDir, '..', 'E1'), f: await fixtures(), images: [] };
  const assigned = cases.filter(c => selected(h, c.index));
  const meta = { HEAD: sha(), tree: execFileSync('git', ['rev-parse','HEAD^{tree}'], { encoding: 'utf8' }).trim(),
    chrome: (await h.browser.command('Browser.getVersion')).product,
    font: execFileSync('fc-match', ['-f','%{family} %{file}', 'sans-serif:lang=zh-cn'], { encoding: 'utf8' }),
    shard: h.shard, total: cases.length, assigned: assigned.map(c => c.index), images: h.images, failures: [] };
  if (h.outDir) {
    await mkdir(join(h.outDir,'..'), { recursive: true });
    await mkdir(h.outDir);
  }
  const errors = [];
  for (const test of assigned) {
    try { await run(h, test); }
    catch (e) {
      meta.failures.push(test.index);
      errors.push(e);
    }
  }
  if (h.outDir) {
    await report(h, 'index', meta);
    await writeFile(join(h.outDir, 'paths.txt'), h.images.filter(m => m.path).map(m => m.path + '\n').join(''));
  }
  console.log(h.shard, assigned.length, 'cases,', h.images.length, 'capture states, failures', meta.failures);
  if (errors.length) throw new AggregateError(errors, 'E1 decision trust failed');
  const expected = assigned.filter(t => t.mode === 'standard').reduce((n,t) => n +
    (t.task === recallMatrix ? 3 : t.task === endpoints ? 2 : t.task === unknownRisk ? 0 : 1), 0);
  assert.equal(h.images.length, expected);
  if (h.shard === '0/1') assert.equal(expected, 48);
});
