import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PANTHEON_ART, keeperPose, drunkTier } from '../../src/ui/pantheon-art.js';

const ledger = JSON.parse(readFileSync(new URL('../../assets/art/pantheon/ledger.json', import.meta.url), 'utf8'));
const original = ledger.entries.slice(0, 14).map(entry => entry.key);
const tarot = ['tarot-hermes', 'tarot-hecate', 'tarot-dionysus', 'tarot-ares',
  'tarot-heracles', 'tarot-zeus', 'tarot-cupid', 'tarot-back'];
const keys = [...original, ...tarot];
const tray = Object.freeze(['zeus', 'hermes', 'ares']);
const first = ['table-backdrop', 'keeper-flushed', 'cup-cloche', ...tray.map(id => 'brew-' + id),
  'tarot-back', 'tarot-zeus', 'tarot-hermes', 'tarot-ares'];
const locked = Object.freeze({ keeperTipsy: 6, tray, cups: tray.map((_, slot) => ({ slot, id: null })) });

test('manifest matches the ledger and ordered tarot geometry, is deeply frozen and resolves relative to the module', () => {
  assert.equal(keys.length, 22);
  assert.deepEqual(Object.keys(PANTHEON_ART), keys);
  assert.ok(Object.isFrozen(PANTHEON_ART));
  const cards = tarot.map(key => ({ key, canvas: [256, 384], aim: [.5, .4375], contact: [.5, .96875] }));
  for (const entry of [...ledger.entries, ...cards]) {
    const { key } = entry;
    const art = PANTHEON_ART[key];
    assert.ok(Object.isFrozen(art));
    assert.equal(art.src, new URL('../../assets/art/pantheon/' + key + '.webp', import.meta.url).href);
    assert.deepEqual([art.w, art.h], entry.canvas, key);
    assert.deepEqual(art.aim, entry.aim, key);
    assert.deepEqual(art.contact, entry.contact, key);
    for (const pair of [art.aim, art.contact]) {
      assert.ok(Object.isFrozen(pair));
      assert.equal(pair.length, 2);
      assert.ok(pair.every(n => Number.isFinite(n) && n >= 0 && n <= 1));
    }
  }
});

test('Keeper poses and integer thresholds include the crossing point', () => {
  assert.deepEqual([0, 4, 5, 9, 10, 14, 15, 22].map(keeperPose),
    ['calm', 'calm', 'flushed', 'flushed', 'reeling', 'reeling', 'ko', 'ko']);
  for (const m of [13, 15, 17, 19, 21, 100]) {
    for (const [i, percent] of [36, 66, 85].entries()) {
      const threshold = Math.ceil(percent * m / 100);
      assert.equal(drunkTier(threshold - 1, m), i);
      assert.equal(drunkTier(threshold, m), i + 1);
    }
  }
  assert.equal(drunkTier(12, 0), 0);
  assert.equal(drunkTier(8, -1), 0);
});

function box(dataset = {}) {
  return {
    dataset, style: {}, isConnected: true, children: [],
    set innerHTML(value) { this.html = value; this.children = []; },
    get innerHTML() { return this.html; },
    get image() { return this.children[0]; },
    appendChild(node) { this.children.push(node); },
    setAttribute(name, value) { this[name] = value; },
    replaceChildren(...nodes) { this.innerHTML = ''; this.children = nodes; },
  };
}

function stage(slots = []) {
  const hand = slots.map(slot => box({ tarotArtSlot: String(slot) })), mini = box();
  const bg = box(), keeper = box(), cups = tray.map((_, i) => box({ artBox: String(i) }));
  return {
    isConnected: true, bg, keeper, cups, hand, mini,
    querySelector(selector) {
      return { '.pantheon-bg': bg, '.pantheon-keeper-art': keeper, '.feedback .mini': mini }[selector];
    },
    querySelectorAll(selector) {
      if (selector === '[data-tarot-art-slot]') return hand;
      assert.equal(selector, '[data-art-box]');
      return cups;
    },
  };
}

const tick = () => new Promise(resolve => setImmediate(resolve));
let serial = 0;

// Give each cold page its own module cache. Hold decodes and idle callbacks
// separately so request order, cancellation and late completion are observable.
async function page(t, onFirstRequest) {
  const requests = [], live = [], idle = new Set();
  const originals = new Map();
  function install(name, value) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    globalThis[name] = value;
  }
  t.after(() => {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  install('requestIdleCallback', fn => { idle.add(fn); return fn; });
  install('cancelIdleCallback', fn => idle.delete(fn));
  install('document', {
    createElement(tag) {
      const node = box();
      node.tag = tag;
      node.calls = [];
      node.getContext = type => {
        node.calls.push(type);
        return {
          clearRect(...args) { node.calls.push(['clear', ...args]); },
          drawImage(...args) { node.calls.push(['draw', ...args]); },
        };
      };
      return node;
    },
  });
  install('Image', class {
    style = {};
    naturalWidth = 320;
    naturalHeight = 384;
    setAttribute(name, value) { this[name] = value; }
    set src(url) {
      this.key = keys.find(key => PANTHEON_ART[key].src === url);
      this.naturalWidth = PANTHEON_ART[this.key].w;
      this.naturalHeight = PANTHEON_ART[this.key].h;
      if (!requests.length) onFirstRequest?.();
      requests.push(this.key);
    }
    decode() {
      live.push(this);
      return new Promise((resolve, reject) => Object.assign(this, { resolve, reject }));
    }
    cloneNode() { return { ...this, tag: 'img' }; }
  });
  const api = await import('../../src/ui/pantheon-art.js?test=' + serial++);
  assert.deepEqual(requests, []);
  async function finish(fail = false) {
    assert.ok(live.length > 0 && live.length <= 3);
    const image = live.shift();
    if (fail) image.reject(new Error('offline'));
    else image.resolve();
    await tick();
  }
  return {
    ...api, live, requests, idle, finish,
    async drain(fail) { while (live.length) await finish(fail); },
    runIdle() { for (const fn of idle) { idle.delete(fn); fn(); } },
  };
}

function checkSvg(node) {
  assert.equal(node.dataset.painted, undefined);
  assert.equal(node.image, undefined);
  assert.equal(node.style.pointerEvents, 'none');
  assert.equal(node['aria-hidden'], 'true');
  assert.equal(node.draggable, 'false');
  assert.match(node.innerHTML, /^<svg .*viewBox=/);
  assert.match(node.innerHTML, /aria-hidden="true"/);
  assert.match(node.innerHTML, /draggable="false"/);
  assert.match(node.innerHTML, /pointer-events:none/);
  assert.match(node.innerHTML, /<path /);
  assert.doesNotMatch(node.innerHTML, /\bid=|href=|url\(/);
}

test('cache-only draws all 22 distinct SVGs synchronously without requests', async t => {
  const p = await page(t);
  const drawings = keys.map(key => {
    const node = box();
    p.paintPantheonArt(key, node, undefined, true);
    checkSvg(node);
    if (tarot.includes(key)) {
      assert.match(node.innerHTML, /viewBox="0 0 256 384" preserveAspectRatio="xMidYMid meet"/);
      assert.match(node.innerHTML, /style="pointer-events:none;display:block;width:100%;height:100%"/);
      assert.match(node.innerHTML, /<rect x="4" y="6" width="248" height="372" rx="14"/);
      assert.doesNotMatch(node.innerHTML, /<text|<image|<use/);
    }
    return node.innerHTML;
  });
  assert.equal(new Set(drawings).size, 22);
  assert.deepEqual(p.requests, []);
});

test('private permutations project to identical covers and public request order', async t => {
  for (const secret of [tray, [...tray].reverse()]) {
    await t.test(secret.join('/'), async t => {
      const p = await page(t), root = stage();
      const cups = secret.map((id, slot) => ({ slot, id: null, get secret() { throw Error(id); } }));
      p.mountPantheonArt(root, { ...locked, cups });
      [root.bg, root.keeper, ...root.cups].forEach(checkSvg);
      assert.equal(new Set(root.cups.map(c => c.innerHTML)).size, 1);
      for (const cup of root.cups) assert.equal(cup.dataset.artKey, 'cup-cloche');
      await p.drain();
      assert.deepEqual(p.requests, first);
      assert.equal(p.idle.size, 1);
      assert.equal(new Set(root.cups.map(c => c.image)).size, 3);
      for (const { image } of root.cups) {
        assert.equal(image.key, 'cup-cloche');
        assert.equal(image.draggable, false);
        assert.equal(image['aria-hidden'], 'true');
        assert.match(image.style.cssText, /pointer-events:none/);
      }
      p.runIdle();
      await p.drain();
      assert.deepEqual(p.requests, [...first, ...keys.filter(k => !first.includes(k))]);
    });
  }
});

test('revealed slots use public faces while the menu controls the batch', async t => {
  const p = await page(t), root = stage();
  const cups = [{ slot: 2, id: 'zeus' }, { slot: 0, id: 'ares' }, { slot: 1, id: 'hermes' }];
  p.mountPantheonArt(root, { tray, cups });
  await p.drain();
  assert.deepEqual(root.cups.map(c => c.image.key), ['brew-ares', 'brew-hermes', 'brew-zeus']);
  assert.deepEqual(p.requests, ['table-backdrop', 'keeper-calm', ...first.slice(3)]);
});

test('a claim ignores residual hand data and never starts idle work', async t => {
  const p = await page(t), root = stage([0]);
  p.mountPantheonArt(root, { tray: [], cups: [], hand: [{ slot: 0, id: 'ares' }] });
  await p.drain();
  assert.deepEqual(p.requests, ['table-backdrop', 'keeper-calm']);
  assert.equal(p.idle.size, 0);
  assert.deepEqual(root.mini.children, []);
  assert.equal(root.hand[0].dataset.artKey, undefined);
});

test('a receipt never starts idle work', async t => {
  const p = await page(t);
  p.mountPantheonArt(stage(), { keeperTipsy: 22 });
  await p.drain();
  p.runIdle();
  assert.deepEqual(p.requests, ['table-backdrop', 'keeper-ko']);
});

test('abort cancels queued initial jobs and prevents late replacement', async t => {
  const p = await page(t), root = stage(), controller = new AbortController();
  p.mountPantheonArt(root, locked, controller.signal);
  controller.abort();
  await p.drain();
  p.runIdle();
  assert.deepEqual(p.requests, first.slice(0, 3));
  [root.bg, root.keeper, ...root.cups].forEach(checkSvg);
});

test('abort during prefetch cancels the rest of the queue', async t => {
  const p = await page(t), controller = new AbortController();
  p.mountPantheonArt(stage(), locked, controller.signal);
  await p.drain();
  p.runIdle();
  controller.abort();
  await p.drain();
  assert.deepEqual(p.requests, [...first, ...keys.filter(k => !first.includes(k)).slice(0, 3)]);
});

test('detached, retargeted and superseded boxes reject late decodes', async t => {
  const p = await page(t), root = stage();
  p.mountPantheonArt(root, locked);
  root.bg.isConnected = false;
  root.keeper.dataset.artKey = 'keeper-ko';
  p.paintPantheonArt('cup-cloche', root.cups[0], undefined, true);
  await p.drain();
  [root.bg, root.keeper, root.cups[0]].forEach(checkSvg);
  assert.equal(root.cups[1].image.key, 'cup-cloche');
});

test('replacing a mount invalidates its targets even when they remain connected', async t => {
  const p = await page(t), root = stage(), old = root.bg;
  p.mountPantheonArt(root, locked);
  Object.assign(root, stage());
  p.mountPantheonArt(root, { keeperTipsy: 15 });
  await p.drain();
  checkSvg(old);
  assert.equal(root.keeper.image.key, 'keeper-ko');
  assert.deepEqual(p.requests, [...first.slice(0, 3), 'keeper-ko']);
  assert.equal(p.idle.size, 0);
});

test('zero dimensions and rejected decodes keep SVGs with no idle retry', async t => {
  const p = await page(t), root = stage();
  p.mountPantheonArt(root, locked);
  p.live[0].naturalWidth = 0;
  p.live[1].naturalHeight = 0;
  await p.finish();
  await p.finish();
  await p.drain(true);
  p.runIdle();
  await p.drain(true);
  [root.bg, root.keeper, ...root.cups].forEach(checkSvg);
  assert.equal(p.requests.length, 22);
  assert.equal(new Set(p.requests).size, 22);
});

test('cache-only freezes the current skin and later callers reuse one decoded source', async t => {
  const p = await page(t), a = box(), b = box(), frozen = box(), warm = box();
  p.paintPantheonArt('cup-smashed', a);
  p.paintPantheonArt('cup-smashed', b);
  p.paintPantheonArt('cup-smashed', frozen, undefined, true);
  await p.drain();
  checkSvg(frozen);
  p.paintPantheonArt('cup-smashed', warm, undefined, true);
  assert.equal(warm.image.key, 'cup-smashed');
  assert.equal(a.image.key, b.image.key);
  assert.notEqual(a.image, b.image);
  assert.deepEqual(p.requests, ['cup-smashed']);
});

function checkCanvas(node, source, w, h) {
  const canvas = node.image;
  assert.equal(node.dataset.painted, 'true');
  assert.equal(canvas.dataset.painted, 'true');
  assert.equal(canvas.tag, 'canvas');
  assert.equal(canvas['aria-hidden'], 'true');
  assert.equal(canvas.draggable, false);
  assert.equal(canvas.style.cssText, 'pointer-events:none;display:block;width:100%;height:100%;object-fit:contain');
  assert.deepEqual([canvas.width, canvas.height], [w, h]);
  assert.deepEqual(canvas.calls, ['2d', ['clear', 0, 0, w, h], ['draw', source, 0, 0, w, h]]);
  assert.equal(canvas.calls[2][1], source);
}

test('the shared queue clones all scene images and paints every full-size tarot once', async t => {
  const p = await page(t);
  const boxes = keys.map(key => {
    const node = box();
    p.paintPantheonArt(key, node);
    return node;
  });
  assert.equal(p.live.length, 3);
  const frozen = box();
  p.paintPantheonArt('tarot-back', frozen, undefined, true);
  for (const [i, node] of boxes.entries()) {
    const source = p.live[0];
    await p.finish();
    if (i < 14) {
      assert.equal(node.image.tag, 'img');
      assert.equal(node.image.key, keys[i]);
      assert.notEqual(node.image, source);
      assert.equal(node.dataset.painted, undefined);
    } else {
      checkCanvas(node, source, 256, 384);
      const fx = box();
      p.paintPantheonArt(keys[i], fx, undefined, true);
      checkCanvas(fx, source, 256, 384);
      assert.notEqual(node.image, fx.image);
    }
  }
  checkSvg(frozen);
  assert.deepEqual(p.requests, keys);
});

test('hand and mini slots share a single decode per face and preserve preview selection', async t => {
  const root = stage([2, 0, 3, 1]);
  let prepared;
  const p = await page(t, () => {
    prepared = [root.bg, root.keeper, ...root.cups, ...root.hand, ...root.mini.children]
      .map(node => node.innerHTML?.startsWith('<svg '));
  });
  const hand = Object.freeze([{ slot: 3, id: 'zeus' }, { slot: 2, id: 'cupid' },
    { slot: 1, id: 'hecate' }, { slot: 0, id: 'cupid' }]);
  const expected = [...first.slice(0, 6), 'tarot-cupid', 'tarot-hecate', 'tarot-zeus',
    'tarot-back', 'tarot-hermes', 'tarot-ares'];
  root.mini.dataset.previewSlot = '2';
  const data = { ...locked, hand };
  p.mountPantheonArt(root, data);
  assert.deepEqual(prepared, Array(13).fill(true));
  const layers = [...root.hand, ...root.mini.children];
  layers.forEach(checkSvg);
  assert.deepEqual(root.mini.children.map(n => [n.tag, n.dataset.miniSlot]),
    ['0', '1', '2', '3'].map(slot => ['i', slot]));
  assert.deepEqual(layers.map(n => n.dataset.artKey), ['tarot-cupid', 'tarot-cupid', 'tarot-zeus',
    'tarot-hecate', 'tarot-cupid', 'tarot-hecate', 'tarot-cupid', 'tarot-zeus']);
  assert.equal(root.mini.dataset.previewSlot, '2');
  assert.deepEqual(p.requests, expected.slice(0, 3));
  const second = stage([0]);
  p.mountPantheonArt(second, data);
  const sources = new Map();
  while (p.live.length) {
    assert.equal(p.idle.size, 0);
    sources.set(p.live[0].key, p.live[0]);
    await p.finish();
  }
  assert.deepEqual(p.requests, expected);
  assert.equal(root.mini.dataset.previewSlot, '2');
  assert.equal(new Set(layers.map(n => n.image)).size, 8);
  for (const node of [...root.hand, ...second.hand]) checkCanvas(node, sources.get(node.dataset.artKey), 128, 192);
  for (const node of root.mini.children) checkCanvas(node, sources.get(node.dataset.artKey), 48, 72);
  p.runIdle();
  await p.drain();
  assert.deepEqual(p.requests, [...expected, ...keys.filter(key => !expected.includes(key))]);
  p.mountPantheonArt(root, data);
  assert.equal(root.mini.children.length, 4);
  checkCanvas(root.mini.children[2], sources.get('tarot-cupid'), 48, 72);
  p.mountPantheonArt(root, { ...locked, hand: [] });
  assert.deepEqual(root.mini.children, []);
  assert.equal(root.mini.dataset.previewSlot, '2');
});

test('failed canvas creation, context or draw leaves a complete SVG and clears old paint', async t => {
  const p = await page(t), node = box();
  p.paintPantheonArt('tarot-ares', node);
  await p.drain();
  const create = document.createElement;
  const fail = () => { throw Error('unavailable'); };
  for (const getContext of [undefined, () => null, fail, () => ({ clearRect() {}, drawImage: fail })]) {
    document.createElement = create;
    p.paintPantheonArt('tarot-ares', node, undefined, true);
    assert.equal(node.dataset.painted, 'true');
    document.createElement = getContext ? tag => Object.assign(create(tag), { getContext }) : fail;
    p.paintPantheonArt('tarot-ares', node, undefined, true);
    checkSvg(node);
  }
  assert.deepEqual(p.requests, ['tarot-ares']);
});

test('late tarot decodes respect abort, attachment, target key and same-key repaint tokens', async t => {
  const p = await page(t), controller = new AbortController();
  const nodes = Array.from({ length: 4 }, () => box());
  nodes.forEach((node, i) => p.paintPantheonArt('tarot-hecate', node, i === 0 ? controller.signal : undefined));
  controller.abort();
  nodes[1].isConnected = false;
  nodes[2].dataset.artKey = 'tarot-back';
  p.paintPantheonArt('tarot-hecate', nodes[3], undefined, true);
  await p.drain();
  nodes.forEach(checkSvg);
  assert.deepEqual(p.requests, ['tarot-hecate']);
});

test('invalid tarot dimensions and decode failures preserve each fallback', async t => {
  const p = await page(t);
  const nodes = tarot.slice(0, 3).map(key => {
    const node = box();
    p.paintPantheonArt(key, node);
    return node;
  });
  p.live[0].naturalWidth = 0;
  p.live[1].naturalHeight = 0;
  await p.finish();
  await p.finish();
  await p.finish(true);
  nodes.forEach(checkSvg);
  p.paintPantheonArt('tarot-unknown', box());
  assert.deepEqual(p.requests, tarot.slice(0, 3));
});
