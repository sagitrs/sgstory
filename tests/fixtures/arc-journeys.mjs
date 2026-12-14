import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { groupsFor, readBase } from '../../src/engine/arc-journal-v2.js';
import { makeArcJournal, inspectArcSnapshot, listArcRefs } from '../../src/engine/arc-journal.js';
import { towerEnvelopeFor, WORLDS_SAVE_KEY as key, WORLDS_SAVE_KEY_V2 as keyV2 } from '../../src/ui/story-envelope.js';
import { createArcStore } from '../../src/ui/arc-storage.js';
import { openChromium } from '../browser/chromium.mjs';
import { portalOrigin } from './portal-origin.mjs';
import { panelCase, sizes, locales } from './arc-panels.mjs';
import { stageCase, STAGE_TEXTS, STAGE_ITEMS } from './arc-stage.mjs';

export { key, keyV2, sizes, locales };
export const sha = () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
export const action = id => `[data-arc-action="${id}"]`;
export const control = id => `[data-control="${id}"]`;
export const end = control('end-turn');
export const empty = { root: null, parts: [] };
export const options = { job: 'warrior', seed: 0 };

export function selected({ shard = '0/1' }, index) {
  if (typeof shard === 'object' && shard) shard = shard.index + '/' + (shard.total ?? shard.count);
  const match = /^(?:--shard=)?(\d+)\/(\d+)$/.exec(shard);
  assert.ok(match && +match[1] < +match[2], 'expected zero-based --shard=i/n');
  return index % +match[2] === +match[1];
}

// Accept H.monitor().snapshot() directly. Keep the dormant root and even
// unreachable parts in the evidence, but never use them as a fallback.
const digest = raw => raw === null ? null : createHash('sha256').update(raw).digest('hex');
const storyKey = id => id === key || id === keyV2 || id.startsWith(key + '.') || id.startsWith(keyV2 + '.');

export function storyWitness(snapshot) {
  const v2 = snapshot[keyV2], v1 = snapshot[key];
  for (const raw of [v2, v1]) assert.ok(raw === null || typeof raw === 'string', 'unreadable Story root');
  const parts = Object.entries(snapshot).filter(([id]) => id !== key && id !== keyV2 && storyKey(id)).sort();
  const sha256 = Object.fromEntries([[key, v1], [keyV2, v2], ...parts].map(([id, raw]) => [id, digest(raw)]));
  const keys = parts.map(([id]) => id);
  const arc9 = keys.filter(id => id.startsWith(key + '.arc9.'));
  const arc10 = keys.filter(id => id.startsWith(key + '.arc10.'));
  const bases = arc10.filter(id => /\.base\.[^.]+$/.test(id));
  const pages = arc10.filter(id => !bases.includes(id));
  return { v1, v2, arc9, bases, pages, activeKey: v2 !== null ? keyV2 : v1 !== null ? key : null,
    root: v2 === null ? v1 : v2, parts, sha256 };
}

// Historical {root, parts} fixtures always represent v1. A v2 fixture
// explicitly carries both physical roots, including an absent v1.
export function storySnapshot(bytes) {
  const dual = Object.hasOwn(bytes, 'v2');
  const v1 = dual ? bytes.v1 : bytes.root, v2 = dual ? bytes.v2 : null;
  assert.equal(bytes.root, v2 === null ? v1 : v2, 'wrong active root');
  return { ...Object.fromEntries(bytes.parts ?? []), [key]: v1, [keyV2]: v2 };
}

export function storyBytes(snapshot) {
  const witness = storyWitness(snapshot);
  const { root, parts } = witness;
  return witness.v2 === null ? { root, parts } : witness;
}

export async function readStory(p) {
  return storyBytes(await p.evaluate((one, two) => {
    const v2 = localStorage.getItem(two);
    const parts = Object.keys(localStorage).filter(k => k.startsWith(one + '.') || k.startsWith(two + '.'));
    return { [two]: v2, [one]: localStorage.getItem(one), ...Object.fromEntries(parts.map(k => [k, localStorage.getItem(k)])) };
  }, key, keyV2));
}

export const installStory = (p, fixture) => p.evaluate(snapshot => {
  for (const [id, value] of Object.entries(snapshot)) if (value !== null) localStorage.setItem(id, value);
}, storySnapshot(fixture));

export function rootOf(bytes) {
  const { root } = bytes;
  const { snapshot } = JSON.parse(root);
  const data = JSON.parse(snapshot);
  if (Object.hasOwn(bytes, 'v2')) assert.equal(root, bytes.v2 === null ? bytes.v1 : bytes.v2);
  if (Object.hasOwn(bytes, 'v2') && bytes.v2 !== null) {
    assert.equal(data.schema, 'worlds/10', 'wrong Story save version');
    assert.equal(data.rules, 'arc/2');
  } else {
    assert.equal(data.schema, 'worlds/9', 'wrong Story save version');
    assert.equal(data.rules, 'arc/1');
  }
  assert.equal(root, towerEnvelopeFor(snapshot));
  return inspectArcSnapshot(snapshot);
}

export function unpack(bytes) {
  const root = rootOf(bytes), parts = new Map(bytes.parts);
  const read = id => parts.get(id);
  const groups = root.base ? groupsFor(readBase(root, read), read) : [];
  return groups.concat(groupsFor(root, read)).flat();
}

// Match every attempted operation, including duplicates and failed writes.
// Newly reachable immutable bytes must precede exactly one publication.
export function verifyStoryWrite(before, after, operations) {
  const old = storySnapshot(before), next = storySnapshot(after);
  const root = rootOf(after), target = root.schema === 'worlds/10' ? keyV2 : key;
  if (old[keyV2] !== null) assert.equal(target, keyV2);
  const refs = listArcRefs(JSON.parse(after.root).snapshot, id => next[id]);
  const expected = [];
  for (const [id, raw] of refs) if (!Object.hasOwn(old, id)) expected.push([id, raw]);
  if (root.base && old[keyV2] === null) {
    assert.equal(root.base, digest(JSON.parse(old[key]).snapshot));
  }
  expected.push([target, after.root]);
  assert.deepEqual(next, { ...old, ...Object.fromEntries(expected) }, 'unexpected physical Story change');
  const rows = operations.filter(row => row.key === null || storyKey(row.key));
  assert.deepEqual(rows.map(({ op, key, before, after, success }) => [op, key, before, after, success]),
    expected.map(([id, raw]) => ['setItem', id, old[id] ?? null, raw, true]), 'Story write sequence');
  return { before: storyWitness(old), after: storyWitness(next), writes: rows };
}

export function project(api, bytes) {
  const root = rootOf(bytes), parts = new Map(bytes.parts);
  const store = createArcStore({ getItem: k => parts.get(k) ?? null }, api);
  const { kind, state } = store.inspect(Object.hasOwn(bytes, 'v2') ? bytes : { v1: bytes.root, v2: null });
  assert.equal(kind, 'arc', 'journal replay failed');
  const view = api.arcPublic(state);
  assert.equal(view.revision, root.revision);
  assert.equal(view.campaignId, root.init.campaignId);
  return { state, view };
}

// Re-seal only commands from a verified journey. No state snapshots or private
// fields are patched to place a player at a particular decision.
export function prefix(api, fixture, count, replace = null) {
  project(api, fixture);
  const journal = makeArcJournal(api), parts = [];
  const root = rootOf(fixture);
  const modern = root.schema === 'worlds/10' && !root.base;
  let live = journal.begin(root.init, modern ? { rules: root.rules, startCup: root.startCup } : undefined);
  let v1 = modern ? fixture.v1 : null;
  for (const { command } of unpack(fixture).slice(0, count)) {
    const input = replace?.(live.state, command) ?? command;
    if (live.state.schema === 'worlds/9' && input.cupGameId) v1 = towerEnvelopeFor(live.snapshot);
    live = journal.append(live.verified, input);
    for (const p of live.pages) parts.push([p.key, p.bytes]);
  }
  assert.equal(live.state.revision, count);
  const raw = towerEnvelopeFor(live.snapshot);
  const bytes = live.state.schema === 'worlds/10'
    ? storyBytes({ [key]: v1, [keyV2]: raw, ...Object.fromEntries(parts) }) : { root: raw, parts };
  return { ...bytes, expected: api.arcPublic(live.state) };
}

// The small deterministic controller is served only to contract pages. Both
// processes replay the same stamped input with C's real receipt/page checks.
function contractEngine() {
  const transitions = {
    quick: { PLAY_CARD: 'draft' }, draft: { skip: 'shop', pick: 'shop' },
    shop: { smith: 'miss' }, miss: { decline: 'rescue' }, rescue: { accept: 'escort' },
    escort: { guard: 'endpoint-denied' }, 'endpoint-denied': { duel: 'clear-draft' },
    'endpoint-ready': { deliver: 'legacy' }, 'clear-draft': { RETURN: 'legacy' },
    legacy: { legacy: 'refit' }, refit: { refit: 'dig-choice' },
    'dig-choice': { deploy: 'doors' }, doors: { 'select-node': 'opening' },
    letter1: { letter: 'camp' }, letter2: { letter: 'camp' }, letter3: { letter: 'epilogue' },
    recall: { RETURN: 'camp' }, bardin: { 'lend-a-hand': 'shop' },
  };
  const createArc = init => ({ ...init, revision: 0, name: init.start === 'camp' ? 'camp' : 'quick' });
  function stepArc(s, cmd, record) {
    const op = cmd.op ?? cmd.verbId ?? cmd.type;
    const name = op === 'prefix' ? cmd.entityId : op === 'END_TURN' ? s.name : transitions[s.name]?.[op];
    if (!name || s.revision !== cmd.revision || s.campaignId !== cmd.campaignId) throw Error('illegal contract input ' + op);
    const state = { ...s, name, revision: s.revision + 1 };
    if (op === 'deploy') state.deployment = cmd.pick;
    if (name === 'opening') { state.block = s.deployment === 'block' ? 6 : 0; state.deployment = null; }
    if (op === 'legacy') state.pairs = cmd.pairs;
    if (op === 'refit') state.refitId = cmd.id;
    const receipt = { source: 'story', kind: op, data: { revision: state.revision } };
    record?.(receipt);
    return { state, receipts: [receipt] };
  }
  const arcPublic = s => ({ ...s, scene: s.name, job: s.initialJobId,
    depth: 'tower:' + (s.name.startsWith('f2') ? s.name.slice(1) : '21') });
  return { createArc, stepArc, arcPublic };
}

async function contractPage(api, data, key, init) {
  const { arcPanel } = await import('./src/ui/arc-panels.js');
  const { arcStage } = await import('./src/ui/arc-stage.js');
  const { createArcStore } = await import('./src/ui/arc-storage.js');
  const { waitForSaveTurn } = await import('./src/ui/storage.js');
  const store = createArcStore(localStorage, api);
  const game = document.querySelector('#game');
  const locale = localStorage.getItem('sgstory.locale.v1') === 'en' ? 'en' : 'zh';
  const tr = pair => pair[locale === 'en' ? 0 : 1];
  document.documentElement.lang = locale === 'en' ? 'en' : 'zh-CN';
  const local = data.start.local;
  let session, screen, status = '', dialog;
  function render() {
    const state = session.state, name = state?.name ?? 'start';
    const panel = dialog || (name.startsWith('letter') ? 'letter' : name);
    const { view, type } = data[panel] ?? {};
    if (name.startsWith('letter')) {
      const act = Number(name.at(-1));
      Object.assign(view.letter, { act, personId: ['bardin', 'ilen', 'lim'][act - 1],
        changeId: ['kiln-order', 'tide-gate', 'bell-watch'][act - 1] });
      view.act = view.pending.act = act;
    }
    screen = type === 'panel' ? arcPanel({ name: panel, view, local, locale }) :
      type === 'stage' ? arcStage({ view, local, locale, copy: k => tr(data.texts[k]),
        formatItem: id => ({ name: tr(data.items[id].name), rules: tr(data.items[id].rules) }) }) :
        { html: '', actions: {} };
    const buttons = [];
    const add = (id, en, zh) => buttons.push(`<button class="arc-control" data-control="${id}">${tr([en, zh])}</button>`);
    if (!dialog) {
      if (name === 'start') add('replace-warrior', 'Reset', '重新开始');
      if (name === 'quick') add('play', 'Play Strike', '打出打击');
      if (name === 'draft') { add('skip', 'Skip', '跳过'); add('pick', 'Take Grit', '选择坚毅'); }
      if (name === 'miss') add('decline', 'R3 · Pass', 'R3 · 略过');
      if (name === 'rescue') add('accept', 'R6 · Accept', 'R6 · 补签');
      if (name === 'clear-draft') add('settle', 'Settle floor', '结算本层');
      if (['quick', 'recall', 'opening', 'f24', 'f29'].includes(name)) {
        add('end-turn', 'End turn', '结束回合');
        add('pause', 'Pause', '暂停');
        add('hamlet-recall', 'Recall', '召回');
      }
      if (['camp', 'epilogue'].includes(name)) add('resume', 'Continue', '继续');
    }
    game.innerHTML = `<header>${state ? tr(['Story', '故事']) + ' · ' + api.arcPublic(state).depth + ' · ' + state.revision : ''}</header>
      <output>${status}</output><section data-contract="${name}">${screen.html}
      <div data-arc="controls">${buttons.join('')}</div></section>`;
  }
  async function open() {
    const { generation } = await waitForSaveTurn(key, { requireCoordinator: true });
    session = await store.open({ raw: localStorage.getItem(key), generation });
    status = '';
    delete game.dataset.result;
    render();
  }
  game.onclick = async event => {
    const node = event.target.closest('[data-arc-action],[data-control]');
    if (!node || game.hasAttribute('data-save-pending')) return;
    event.preventDefault();
    const a = screen.actions[node.dataset.arcAction];
    const id = node.dataset.control ?? node.dataset.arcAction;
    if (id === 'resume' && !dialog) return location.assign('./tavern.html');
    if (id === 'pause' || id === 'hamlet-recall') { dialog = id === 'pause' ? 'pause' : 'recall'; return render(); }
    if (a?.kind === 'local' && !['confirm-recall', 'letter-close'].includes(id)) {
      if (a.id === 'select-card') local.selectedId = a.value;
      if (a.id === 'select-slot') local.pairs.push({ id: local.selectedId, slotId: a.value });
      if (a.id === 'resume' || a.id === 'cancel') dialog = null;
      return render();
    }
    game.setAttribute('data-save-pending', '');
    const replace = id === 'replace-warrior';
    let result;
    if (a?.kind === 'start' || replace) {
      result = await session.start({ ...init, initialJobId: a?.job ?? 'warrior', campaignId: replace ? 'reset' : init.campaignId }, { replace });
    } else {
      const intent = a?.intent ?? data[session.state.name]?.view.choices.find(c => c.key === a?.key)?.intent ??
        ({ play: { type: 'PLAY_CARD', cardInstanceId: 'card-1' }, 'end-turn': { type: 'END_TURN' },
          'confirm-recall': { type: 'RETURN' }, settle: { type: 'RETURN' }, 'letter-close': { type: 'ARC', op: 'letter' } })[id] ??
        { type: 'VERB', verbId: id };
      const { campaignId, revision } = session.state;
      result = await session.commit({ ...intent, campaignId, revision });
    }
    if (result.status !== 'saved' && (result.receipts.length || result.facts.length)) throw Error('leaked receipt');
    if (result.status === 'saved' && result.receipts.length !== Number(result.state.revision > 0)) throw Error('duplicate receipt');
    game.dataset.result = result.status;
    status = result.status === 'saved' ? '' : result.status === 'stale' ? tr(['Save conflict', '存档冲突']) : tr(['Save failed', '保存失败']);
    dialog = null;
    render();
    game.removeAttribute('data-save-pending');
  };
  addEventListener('pageshow', e => { if (e.persisted) void open(); });
  await open();
}

function contractDocument() {
  const data = { texts: STAGE_TEXTS, items: STAGE_ITEMS };
  for (const name of ['start', 'legacy', 'refit', 'letter', 'pause', 'recall']) {
    data[name] = { ...panelCase(name === 'recall' ? 'recall-fight' : name), type: 'panel' };
  }
  for (const [name, sample] of Object.entries({ shop: 'shop', bardin: 'bardin', escort: 'escort',
    'endpoint-denied': 'endpoint', 'endpoint-ready': 'endpoint', 'dig-choice': 'deploy', doors: 'doors' })) {
    data[name] = { ...stageCase(sample), type: 'stage' };
  }
  for (const name of ['quick', 'f24', 'f29']) {
    const sample = stageCase('escort');
    sample.view.depth = 'tower:' + (name === 'quick' ? 21 : name.slice(1));
    sample.view.row = 1;
    sample.view.choices = [];
    data[name] = { ...sample, type: 'stage' };
  }
  const ready = data['endpoint-ready'].view;
  Object.assign(ready.contract, { stamps: [5, 7], material: true, canDeliver: true });
  Object.assign(ready.choices[1], { enabled: true, reasonKey: null });
  const init = { campaignId: 'arc-fixture', seed: 0, start: 'quick', loadout: data.start.local.loadout };
  const styles = ['main', 'worlds', 'arc-panels', 'arc-stage'].map(id =>
    `<link rel="stylesheet" href="./src/ui/styles/${id}.css">`).join('');
  return `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">${styles}
    <style>body{overflow:auto;background:#181b22;color:#fff}#game{display:block;height:auto;min-height:100dvh;container-type:inline-size;padding:12px;align-self:start}
    [data-arc]{min-height:0}[data-arc=controls]{display:grid;grid-template-columns:1fr 1fr;gap:8px}
    header,output{display:block;padding:10px;color:#ffd89a}button{min-height:44px;margin:3px}
    [data-save-pending] output:after{content:"Saving…" } [lang=zh-CN] [data-save-pending] output:after{content:"保存中…"} </style><main id="game"></main>
    <script type="module">await (${contractPage})((${contractEngine})(),${JSON.stringify(data)},'${key}',${JSON.stringify(init)})</script>`;
}

export function contract({ browser, baseURL, outDir }) {
  const api = contractEngine();
  return { browser, baseURL, outDir, mode: 'contract',
    async build(name, { job, seed }) {
      const init = { campaignId: 'arc-fixture', seed, initialJobId: job, start: 'quick', loadout: panelCase('start').local.loadout };
      const journal = makeArcJournal(api), parts = [];
      let live = journal.begin(init);
      const count = ({ quick: 0, f24: 243, f29: 541 })[name] ?? 12;
      for (let revision = 0; revision < count; revision++) {
        live = journal.append(live.verified, { campaignId: init.campaignId, revision,
          ...(!revision ? { type: 'VERB', verbId: 'prefix', entityId: name } : { type: 'END_TURN' }) });
        for (const page of live.pages) parts.push([page.key, page.bytes]);
      }
      return { root: towerEnvelopeFor(live.snapshot), parts, expected: api.arcPublic(live.state) };
    },
    install: installStory, read: readStory,
  };
}

export async function report(h, name, value) {
  if (!h.outDir) return;
  await mkdir(h.outDir, { recursive: true });
  await writeFile(join(h.outDir, name + '.json'), JSON.stringify(value, null, 2));
}

export async function verifyPNG(path) {
  const file = await readFile(path);
  assert.equal(file.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', path);
  assert.ok(file.length > 1024 && file.subarray(-8, -4).toString() === 'IEND', path);
}

export async function capture(h, p, state) {
  if (!h.outDir) return;
  await p.command('Page.bringToFront');
  const info = await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(i => i.decode()));
    return { width: innerWidth, height: innerHeight, text: document.body.innerText,
      boxes: [...document.querySelectorAll('button,a')].filter(e => e.checkVisibility()).map(e =>
        ({ label: e.innerText, ...e.getBoundingClientRect().toJSON() })) };
  });
  assert.ok(info.text.trim() && info.boxes.some(b => b.width >= 44 && b.height >= 44 &&
    b.top >= 0 && b.bottom <= info.height && b.left >= 0 && b.right <= info.width), 'no visible control: ' + state);
  const dir = join(h.outDir, p.locale, info.width + 'x' + info.height);
  await report({ outDir: dir }, state, info);
  const path = join(dir, state + '.png');
  await p.shot(path);
  await verifyPNG(path);
}

export async function context(h, suite) {
  assert.ok(['contract', 'integrated'].includes(h.mode));
  const real = h.mode === 'integrated';
  const api = real ? await import('../../src/engine/arc-run.js') : contractEngine();
  const audit = [], pages = [];
  async function page(locale = 'zh-CN', size = sizes[2], base = h.baseURL) {
    const p = await h.browser.newPage();
    pages.push(p);
    p.locale = locale;
    p.base = base;
    p.on('Network.requestWillBeSent', ({ request }) => {
      const url = new URL(request.url);
      audit.push({ path: url.pathname, method: request.method });
      assert.equal(url.origin, new URL(base).origin);
      assert.ok(url.pathname.startsWith(new URL(base).pathname) || url.pathname === '/favicon.ico');
    });
    await p.command('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: 1, mobile: true });
    if (!real) {
      const body = Buffer.from(contractDocument()).toString('base64');
      await p.command('Fetch.enable', { patterns: [{ urlPattern: '*/worlds.html', resourceType: 'Document' }] });
      p.on('Fetch.requestPaused', ({ requestId }) => p.command('Fetch.fulfillRequest', { requestId, responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'text/html;charset=utf-8' }], body }));
    }
    await navigate(p, 'assets/icon.svg');
    return p;
  }
  async function load(p, fixture, entry = 'worlds.html#start', beforeNavigate) {
    await p.evaluate((key, keyV2, locale) => {
      for (const k of Object.keys(localStorage)) if (k === key || k === keyV2 || k.startsWith(key + '.arc9.') || k.startsWith(key + '.arc10.')) localStorage.removeItem(k);
      localStorage.setItem('sgstory.locale.v1', locale);
    }, key, keyV2, p.locale);
    if (fixture.root !== null) await h.install(p, fixture);
    if (beforeNavigate) await beforeNavigate(p);
    const installed = performance.now();
    await navigate(p, entry);
    return installed;
  }
  async function close() {
    for (const p of pages) await p.closePage();
    const errors = pages.flatMap(p => p.errors);
    await report(h, suite + '-network', { mode: h.mode, audit, errors });
    assert.deepEqual(errors, []);
  }
  return { api, real, page, load, close };
}

export async function navigate(p, path = 'worlds.html#start') {
  const url = new URL(path, p.base).href;
  await p.evaluate(() => { window.leaving = true; });
  await p.command('Page.navigate', { url });
  if (path === './') {
    // The launcher may already have replaced itself before the first poll.
    await p.until(href => !window.leaving && location.href === href && document.readyState === 'complete',
      new URL('worlds.html#start', p.base).href);
  } else {
    await p.until(path => !window.leaving && location.pathname === path && document.readyState === 'complete',
      new URL(url).pathname);
  }
}

export const visible = (p, selector) => p.evaluate(sel => [...document.querySelectorAll(sel)].some(e => e.checkVisibility()), selector);
export const ready = (p, selector) => p.until(sel => !document.querySelector('#game[data-save-pending]') &&
  [...document.querySelectorAll(sel)].some(e => e.checkVisibility()), selector);

export async function click(p, selector, scroll = true) {
  const point = await p.evaluate((sel, scroll) => {
    const el = [...document.querySelectorAll(sel)].find(e => e.checkVisibility() && !e.matches(':disabled,[aria-disabled=true]'));
    if (!el) throw Error('No visible input ' + sel + ' ' + document.body.innerText.slice(0, 320));
    if (scroll) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    if (!el.contains(document.elementFromPoint(x, y))) throw Error('Covered input ' + sel);
    return { x, y };
  }, selector, scroll);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await p.command('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point });
  }
  return point;
}

export async function run(smoke) {
  const origin = await portalOrigin({ cacheControl: 'public, max-age=60' });
  let browser;
  try {
    browser = await openChromium(process.env.CHROMIUM_BIN ?? 'chromium', { url: origin.url });
    const outDir = process.env.OUT && join(process.env.OUT, sha(), 'N');
    await smoke({ browser, baseURL: origin.url, outDir });
    console.log('Contract smoke passed', outDir ?? '');
  } finally {
    await browser?.close();
    await origin.close();
  }
}

const choice = key => `[data-arc-choice-key="${key}"]`;
const enabled = 'button:enabled:not([aria-disabled=true]),a[href]';
// All three live first-floor suites use the same physical sequence. The
// policy supplies identities only. No overflow or extra confirmation fallback.
export async function floorInput(p, view, cmd, tap) {
  const op = cmd.op ?? cmd.verbId ?? cmd.type;
  const index = view.revision + 1;
  const step = { index, row: view.row, scene: view.scene, op,
    target: cmd.targetId ?? cmd.entityId ?? null, control: [], revisionBefore: view.revision,
    physicalTaps: 0, more: 0, confirm: 0, take: 0, scroll: [] };
  async function press(s) {
    const scroll = await p.evaluate(sel => {
      const offsets = [];
      let e = [...document.querySelectorAll(sel)].find(e => e.checkVisibility());
      if (!e) throw Error('Missing ' + sel);
      for (; e; e = e.parentElement) {
        if (e.scrollTop || e.scrollLeft) offsets.push([e.className, e.scrollTop, e.scrollLeft]);
      }
      return offsets;
    }, s);
    step.scroll.push(...scroll);
    assert.deepEqual(scroll, [], 'unexpected scroll at step ' + index + ' ' + s);
    step.control.push({ s, ...await tap(s) });
    step.physicalTaps++;
    if (s === action('more')) step.more++;
    if (s === control('confirm-verb')) step.confirm++;
    if (s === action('draft-take')) step.take++;
  }
  if (op === 'PLAY_CARD') {
    await press(`.hand [data-card-id="${cmd.cardInstanceId}"]`);
    await press(`[data-target-id="${cmd.targetId ?? 'player'}"]`);
  } else if (op === 'END_TURN') {
    await press(end);
    assert.equal(await visible(p, end + '[data-end-armed]'), false);
  } else {
    const c = view.choices.find(c => c.enabled && (c.picker?.verbId === 'smith' && op === 'smith' ||
      (c.intent?.op ?? c.intent?.verbId) === op && c.intent.accept === cmd.accept &&
      c.intent.entityId === cmd.entityId && c.intent.selection === cmd.selection));
    assert.ok(c, op);
    const selector = op === 'guard' ? action('escort-guard') :
      op === 'pass' ? action(view.scene + '-leave') : choice(c.key);
    if (op === 'rest') assert.equal(c.key, 'rest/-/-');
    if (op === 'draft' && [14, 28].includes(index)) {
      assert.equal(await p.evaluate(() => [...document.querySelectorAll('[data-arc-choice-key^="draft/-/"]')]
        .filter(e => e.dataset.arcChoiceKey !== 'draft/-/-')[2]?.dataset.arcChoiceKey), c.key);
    }
    await press(selector);
    if (op === 'draft') {
      await ready(p, selector + '[aria-pressed=true]');
      await press(action('draft-take'));
    }
    if (op === 'smith') {
      assert.equal(c.picker.ids[0], cmd.id);
      await press(control('arc-card-0'));
    }
    if (['smith', 'freight', 'deliver'].includes(op)) await press(control('confirm-verb'));
  }
  return step;
}

const cumulative = [2,4,5,7,9,11,12,14,16,18,19,21,23,25,26,27,28,31,32,33,35,37,38,40,
  42,43,45,47,48,49,50,51,53,55,56,58,60,61,63,65,67,68,70,72,73,75,77];

export function verifyFloorStep(step, bytes, plan, campaignId) {
  const { index } = step, command = unpack(bytes).at(-1).command;
  const revisionAfter = rootOf(bytes).revision;
  assert.equal(revisionAfter, index);
  const expected = { ...plan, campaignId };
  // Policy pre-confirms pass and doors. Tapping self may explicitly name player.
  if (['pass', 'select-node'].includes(plan.verbId) && !Object.hasOwn(command, 'confirmed')) delete expected.confirmed;
  if (plan.type === 'PLAY_CARD' && plan.targetId === null && command.targetId === 'player') expected.targetId = 'player';
  assert.deepEqual(command, expected, 'command at step ' + index);
  assert.deepEqual([step.more, step.take, step.confirm, step.physicalTaps], [0,
    Number([6,14,28,37,44].includes(index)), Number([18,46,47].includes(index)),
    cumulative[index - 1] - (cumulative[index - 2] ?? 0)], 'taps at step ' + index);
  if (step.take || step.confirm || [38,45].includes(index)) assert.equal(command.confirmed, true);
  Object.assign(step, { revisionAfter, command, cumulative: cumulative[index - 1] });
}

async function checkpoint(h, ctx, p, expected) {
  const bytes = await h.read(p);
  const { state, view } = project(ctx.api, bytes);
  for (const k of ['revision', 'scene', 'depth', 'row', 'job']) {
    if (expected && k in expected) assert.equal(view[k], expected[k], k);
  }
  if (expected && 'pendingKind' in expected) assert.equal(view.pending?.kind ?? null, expected.pendingKind);
  if (expected?.receiptDigest) assert.equal(unpack(bytes).at(-1).receiptDigest, expected.receiptDigest);
  const panel = view.pending?.kind;
  const selector = !ctx.real ? `[data-contract="${view.scene}"]` :
    ['legacy', 'refit', 'letter'].includes(panel) ? `[data-arc="${panel}"]` :
    !panel && view.scene === 'fight' ? end : !panel && view.scene === 'camp' ? '[data-portal-camp]' : '[data-arc="stage"]';
  await ready(p, selector);
  if (ctx.real) {
    assert.equal(await visible(p, '[data-contract]'), false);
    if (selector === end) {
      const hand = ctx.api.arcTower(state).activeLeg.scene.combat.hand.map(c => c.id);
      assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.hand [data-card-id]')].map(e => e.dataset.cardId)), hand);
    } else if (selector === '[data-arc="stage"]') {
      const keys = view.choices.filter(c => c.enabled).map(c => c.key);
      const choices = selector + ' [data-arc-choice-key]:enabled:not([aria-disabled=true])';
      const more = selector + ' ' + action('more');
      if (!await visible(p, choices) && await visible(p, more)) {
        await click(p, more);
        assert.deepEqual(await h.read(p), bytes, 'opening More changed the save');
      }
      assert.ok(await p.evaluate((sel, keys) => [...document.querySelectorAll(sel)]
        .some(e => e.checkVisibility() && keys.includes(e.dataset.arcChoiceKey)), choices, keys), 'no legal stage input');
    }
  } else {
    assert.ok(await p.evaluate(n => document.querySelector('header').innerText.endsWith('· ' + n), view.revision));
  }
  assert.ok(await visible(p, enabled), 'no next input');
  p.checkpoints.push({ scene: view.scene, depth: view.depth, revision: view.revision, job: view.job,
    pending: view.pending?.kind, receiptDigest: unpack(bytes).at(-1)?.receiptDigest });
  return { state, view, bytes };
}

async function commit(h, ctx, p, previous, selector, op, picker = false) {
  const draft = ctx.real && op === 'draft';
  const direct = ctx.real && (draft || op === 'rest' && selector === choice('rest/-/-') ||
    op === 'pass' && ['shop', 'event'].includes(previous.view.scene));
  if (direct && op === 'pass') selector = action(previous.view.scene + '-leave');
  if (!direct && !await visible(p, selector) && await visible(p, action('more'))) await click(p, action('more'));
  await click(p, selector, !direct);
  const take = draft && selector !== choice('draft/-/-');
  if (take) {
    await ready(p, selector + '[aria-pressed=true]');
    assert.deepEqual(await h.read(p), previous.bytes);
    await click(p, action('draft-take'), false);
  }
  if (picker) {
    await ready(p, control('arc-card-0') + ',[data-control^="era-pick-"]');
    await click(p, control('arc-card-0') + ',[data-control^="era-pick-"]');
    if (await visible(p, control('era-pick-done'))) await click(p, control('era-pick-done'));
  }
  if (take || direct && !draft) assert.equal(await visible(p, control('confirm-verb')), false);
  else if (await visible(p, control('confirm-verb'))) await click(p, control('confirm-verb'));
  await p.until((one, two, raw) => !document.querySelector('[data-save-pending]') &&
    (localStorage.getItem(two) ?? localStorage.getItem(one)) !== raw, key, keyV2, previous.bytes.root);
  const next = await checkpoint(h, ctx, p, { revision: previous.view.revision + 1 });
  const entries = unpack(next.bytes);
  assert.deepEqual(entries.slice(0, -1), unpack(previous.bytes));
  const cmd = entries.at(-1).command;
  assert.equal(cmd.op ?? cmd.verbId ?? cmd.type, op);
  if (take || direct && op === 'rest') assert.equal(cmd.confirmed, true);
  const result = ctx.api.stepArc(previous.state, cmd);
  assert.deepEqual(ctx.api.arcPublic(result.state), next.view);
  return { ...next, cmd, receipts: result.receipts };
}

async function firstCard(h, ctx, p, current) {
  if (!ctx.real) return commit(h, ctx, p, current, control('play'), 'PLAY_CARD');
  const { combat } = ctx.api.arcTower(current.state).activeLeg.scene;
  for (const card of combat.hand) for (const targetId of [null, ...combat.enemies.filter(e => e.hp > 0).map(e => e.id)]) {
    const q = ctx.api.quoteArc(current.state, { type: 'PLAY_CARD', cardInstanceId: card.id, targetId });
    if (!q.allowed || !q.command) continue;
    await click(p, `.hand [data-card-id="${card.id}"]`);
    const next = await commit(h, ctx, p, current, `[data-target-id="${targetId ?? 'player'}"]`, 'PLAY_CARD');
    assert.equal(next.cmd.cardInstanceId, card.id);
    return next;
  }
  assert.fail('no legal opening play');
}

function pathSelector(current, op, predicate = () => true) {
  const c = current.view.choices.find(c => c.enabled &&
    (c.intent?.op ?? c.intent?.verbId ?? c.picker?.verbId) === op && predicate(c));
  assert.ok(c, 'missing choice ' + op);
  return choice(c.key);
}

// The real panel groups equivalent originals and starter slots in pending
// order. Check the exact allocated pair on commit, independently of labels.
async function firstLegacyPair(p, real, id, slotId) {
  if (!real) {
    await click(p, action('card-' + id));
    await click(p, action('slot-' + slotId));
    return;
  }
  const panel = '[data-arc="legacy"] ';
  await ready(p, panel + action('legacy-skip'));
  const enabled = ':enabled:not([aria-disabled=true])';
  const keep = 'button[data-legacy-kind="keep"]' + enabled;
  const card = panel + `li[data-arc-card="${id}"] ` + keep;
  const legacyCard = panel + `button[data-arc-value="${id}"]` + enabled;
  if (await visible(p, card)) await click(p, card);
  else if (await visible(p, legacyCard)) await click(p, legacyCard);
  else await click(p, panel + keep);

  const add = panel + 'button[data-legacy-kind="add-slot"]' + enabled;
  const preferred = add + `:is([data-legacy-key="strike"],[data-legacy-key="${slotId}"])`;
  await click(p, await visible(p, preferred) ? preferred : add);
  await ready(p, panel + action('legacy-submit'));
}

const refitCard = id => action('refit-' + id) + `,[data-arc="refit"] button[data-arc-value="${id}"]`;

export async function journeys(harness) {
  const h = harness, ctx = await context(h, 'journeys'), results = [];
  const { api, real } = ctx;
  let index = 0;
  async function scenario(name, task, locale, size, mount = './') {
    if (!selected(h, index++)) return;
    const p = await ctx.page(locale, size, new URL(mount, h.baseURL).href);
    p.checkpoints = [];
    const start = async (name, fixture) => {
      const f = fixture ?? await h.build(name, options);
      await ctx.load(p, f);
      await ready(p, '[data-arc]');
      const current = await checkpoint(h, ctx, p, f.expected);
      assert.equal(current.bytes.root, f.root);
      return current;
    };
    const act = (current, selector, op, picker) => commit(h, ctx, p, current, selector, op, picker);
    try {
      const info = await task(p, start, act);
      results.push({ name, checkpoints: p.checkpoints, ...info });
    } catch (e) {
      e.message = name + ': ' + e.message;
      throw e;
    } finally { await p.closePage(); }
  }
  try {
    for (let i = 0; i < 12; i++) {
      const job = i % 2 ? 'rogue' : 'warrior';
      const locale = locales[Math.floor(i / 4) % 2];
      const mount = i % 3 ? './' : 'sgstory/';
      await scenario('cold-' + job, async p => {
        await p.command('Network.setCacheDisabled', { cacheDisabled: true });
        const navigation = await ctx.load(p, empty, i % 4 < 2 && real ? './' : 'worlds.html#start');
        await ready(p, action('job-' + job));
        assert.equal((await h.read(p)).root, null);
        for (const id of ['warrior', 'rogue']) assert.ok(await visible(p, action('job-' + id)));
        await click(p, action('job-' + job));
        await ready(p, end);
        const playable = performance.now() - navigation;
        const current = await checkpoint(h, ctx, p, { job, revision: 0 });
        await firstCard(h, ctx, p, current);
        const played = performance.now() - navigation;
        assert.ok(played < 30000, 'first play exceeded 30 seconds');
        return { job, locale, mount, playable, played };
      }, locale, sizes[i % sizes.length], mount);
    }
    for (const pick of [false, true]) await scenario(pick ? 'draft-pick' : 'draft-skip', async (p, start, act) => {
      const f = await h.build(real ? 'shop' : 'draft', options);
      const at = real ? unpack(f).findIndex(e => e.command.verbId === 'draft') : 0;
      const current = await start('draft', real ? prefix(api, f, at) : f);
      if (real) assert.equal(current.view.row, 1);
      const selector = real ? pathSelector(current, 'draft', c => Boolean(c.intent?.selection) === pick) : control(pick ? 'pick' : 'skip');
      const next = await act(current, selector, real ? 'draft' : pick ? 'pick' : 'skip');
      if (real) assert.equal(Boolean(next.cmd.selection), pick);
    });
    await scenario('direct-service', async (p, start, act) => {
      const s = await start('shop');
      const next = await act(s, real ? pathSelector(s, 'smith') : choice('arc/-/smith'), 'smith', real);
      assert.ok(next.cmd.id);
    });
    await scenario('missed-contract', async (p, start, act) => {
      const f = await h.build(real ? 'rescue' : 'miss', options);
      const before = real ? prefix(api, f, unpack(f).findIndex(e => e.command.op === 'contract')) : f;
      const s = await start('miss', before);
      const next = await act(s, real ? pathSelector(s, 'contract', c => !c.intent.accept) : control('decline'), real ? 'contract' : 'decline');
      if (real) assert.equal(next.cmd.accept, false);
    });
    await scenario('rescue', async (p, start, act) => {
      const s = await start('rescue');
      const next = await act(s, real ? pathSelector(s, 'contract', c => c.intent.accept) : control('accept'), real ? 'contract' : 'accept');
      if (real) { assert.equal(s.view.row, 6); assert.equal(next.view.contract.accepted, true); }
    });
    await scenario('guard', async (p, start, act) => {
      const f = await h.build(real ? 'endpoint-ready' : 'escort', options);
      const s = await start('escort', real ? prefix(api, f, unpack(f).findIndex(e => e.command.op === 'guard')) : f);
      await act(s, real ? action('escort-guard') : choice('arc/-/guard'), 'guard');
    });
    await scenario('denied', async (p, start, act) => {
      const s = await start('endpoint-denied');
      assert.ok(await visible(p, '[data-arc-endpoint-action="deliver"][aria-disabled=true]'));
      if (real) assert.equal(s.view.contract.canDeliver, false);
      const next = await act(s, '[data-arc-endpoint-action="duel"]', 'duel');
      if (real) assert.equal(next.view.scene, 'fight');
    });
    await scenario('bardin-help', async (p, start, act) => {
      const s = await start('bardin');
      const next = await act(s, real ? pathSelector(s, 'lend-a-hand') : choice('verb/bardin/lend-a-hand'), 'lend-a-hand', real);
      if (real) assert.equal(next.state.meta.flags.helpedBardin, true);
    });
    for (const duel of [true, false]) await scenario(duel ? 'duel-clear' : 'delivery', async (p, start, act) => {
      // K's refit witness uses delivery. On the duel path choose Bardin's
      // second eligible card, leaving the later smith target untouched.
      const name = duel ? 'clear-draft' : 'endpoint-ready';
      const route = await h.build(real && !duel ? 'refit' : name, options);
      const entries = unpack(route);
      const before = !real ? route : duel ? prefix(api, route, entries.length, (state, cmd) => {
        if (cmd.verbId !== 'pass') return;
        const help = api.arcPublic(state).choices.find(c => c.picker?.verbId === 'lend-a-hand');
        if (!help) return;
        const q = api.quoteArc(state, { type: 'VERB', verbId: 'lend-a-hand', entityId: 'bardin',
          selection: { upgrade: [help.picker.ids[1]] } });
        assert.ok(q.command);
        return q.command;
      }) : prefix(api, route, entries.findIndex(e => e.command.verbId === 'deliver'));
      const s = await start(name, before);
      const selector = duel ? real ? pathSelector(s, 'draft', c => c.intent?.selection === null) : control('settle') :
        '[data-arc-endpoint-action="deliver"]';
      const next = await act(s, selector, duel ? real ? 'draft' : 'RETURN' : 'deliver');
      assert.equal(real ? next.view.pending.kind : next.view.scene, 'legacy');
      if (real) {
        const { ids, slots } = next.view.pending;
        await firstLegacyPair(p, real, ids[0], slots[0]);
        const camp = await act(next, action('legacy-submit'), 'legacy');
        assert.deepEqual(camp.cmd.pairs, [{ id: ids[0], slotId: slots[0] }]);
        await click(p, control('camp-portal'));
        const door = '[data-hamlet-destination=chronicle][data-destination="tower:22"]';
        await ready(p, door);
        await click(p, door);
        await click(p, control('hamlet-review'));
        const entered = await act(camp, control('hamlet-depart'), 'embark');
        assert.equal(entered.view.depth, 'tower:22');
        assert.equal(entered.view.pending.kind, 'refit');
        assert.equal(entered.state.actor.kilnBranch, duel ? 'duel' : 'deliver');
        await click(p, refitCard(ids[0]));
        const fight = await act(entered, action('refit-accept'), 'refit');
        assert.equal(api.arcTower(fight.state).activeLeg.scene.origin.opening.refitId, ids[0]);
      }
    });
    await scenario('legacy', async (p, start, act) => {
      const s = await start('legacy');
      const id = real ? s.view.pending.ids[0] : 'card-11';
      const slotId = real ? s.view.pending.slots[0] : 'card-1';
      await firstLegacyPair(p, real, id, slotId);
      const next = await act(s, action('legacy-submit'), 'legacy');
      assert.deepEqual(next.cmd.pairs, [{ id, slotId }]);
    });
    for (const accept of [true, false]) await scenario(accept ? 'bardin-refit' : 'bardin-decline', async (p, start, act) => {
      const s = await start('refit');
      const id = real ? s.view.pending.ids[0] : 'card-11';
      if (accept) await click(p, real ? refitCard(id) : action('refit-' + id));
      const next = await act(s, action(accept ? 'refit-accept' : 'refit-decline'), 'refit');
      assert.equal(next.cmd.id, accept ? id : null);
      if (real) assert.equal(api.arcTower(next.state).activeLeg.scene.origin.opening.refitId, next.cmd.id);
    });
    await scenario('dig-deploy', async (p, start, act) => {
      const s = await start('dig-choice');
      let next = await act(s, real ? pathSelector(s, 'deploy', c => c.intent.pick === 'block') : choice('arc/-/deploy-block'), 'deploy');
      if (!real || next.view.doors.length) next = await act(next, real ? pathSelector(next, 'select-node') :
        choice('verb/door-normal/select-node'), 'select-node');
      if (real) {
        assert.equal(next.state.meta.deployment, null);
        assert.equal(api.arcTower(next.state).activeLeg.scene.origin.opening.block, 6);
        assert.equal(next.receipts.filter(r => r.kind === 'deployed').length, 1);
      } else { assert.equal(next.state.deployment, null); assert.equal(next.state.block, 6); }
    });
    await scenario('pause-reload-recall', async (p, start, act) => {
      const s = await start('recall');
      await click(p, real ? action('pause') : control('pause'));
      await ready(p, real ? '[data-arc="pause"] ' + action('pause') : action('resume'));
      assert.equal((await h.read(p)).root, s.bytes.root);
      await p.command('Page.reload');
      await ready(p, end);
      const again = await checkpoint(h, ctx, p, s.view);
      assert.deepEqual(again.bytes, s.bytes);
      if (real) await click(p, action('journey'));
      await click(p, real ? action('recall') : control('hamlet-recall'));
      const loss = real ? s.view.recall.lostGold : 35;
      assert.ok(loss > 0);
      await ready(p, `[data-arc-lost="${loss}"]`);
      assert.equal((await h.read(p)).root, s.bytes.root);
      const next = await act(s, action('confirm-recall'), 'RETURN');
      assert.equal(next.view.scene, 'camp');
      if (real) assert.equal(next.receipts.find(r => r.kind === 'return').data.earnedLost, loss);
    });
    for (const actNo of [1, 2, 3]) await scenario('letter' + actNo, async (p, start, act) => {
      const s = await start('letter' + actNo);
      if (real) assert.equal(s.view.letter.act, actNo);
      assert.ok(await visible(p, '[data-arc-act="' + actNo + '"]'));
      const next = await act(s, action('letter-close'), 'letter');
      if (real) {
        assert.equal(next.state.meta.letters.length, actNo);
        assert.equal(next.view.depth, actNo === 3 ? null : 'tower:' + (21 + actNo * 3));
      } else assert.equal(next.view.scene, actNo === 3 ? 'epilogue' : 'camp');
    });
    return results;
  } finally {
    const times = results.filter(r => r.played).map(r => r.played).sort((a, b) => a - b);
    await report(h, 'journeys', { mode: h.mode, firstPlayP95: times[Math.ceil(times.length * .95) - 1], results });
    await ctx.close();
  }
}

export async function smoke({ browser, baseURL, outDir }) {
  return journeys(contract({ browser, baseURL, outDir }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run(smoke);
