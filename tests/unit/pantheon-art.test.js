import test from 'node:test';
import assert from 'node:assert/strict';
import { PANTHEON_ART, keeperPose, drunkTier } from '../../src/ui/pantheon-art.js';

const brews = ['hermes', 'hecate', 'dionysus', 'ares', 'heracles', 'zeus', 'cupid'];
const dimensions = {
  'table-backdrop': [720, 1280],
  ...Object.fromEntries(['calm', 'flushed', 'reeling', 'ko'].map(p => ['keeper-' + p, [640, 512]])),
  ...Object.fromEntries(brews.map(id => ['brew-' + id, [320, 384]])),
  'cup-cloche': [384, 384],
  'cup-smashed': [448, 320],
};
const keys = Object.keys(dimensions);
const tray = Object.freeze(['zeus', 'hermes', 'ares']);
const first = ['table-backdrop', 'keeper-flushed', 'cup-cloche', ...tray.map(id => 'brew-' + id)];
const locked = Object.freeze({ keeperTipsy: 6, tray, cups: tray.map((_, slot) => ({ slot, id: null })) });

test('manifest is ordered, deeply frozen and resolves relative to the module', () => {
  assert.deepEqual(Object.keys(PANTHEON_ART), keys);
  assert.ok(Object.isFrozen(PANTHEON_ART));
  for (const key of keys) {
    const art = PANTHEON_ART[key];
    assert.ok(Object.isFrozen(art));
    assert.equal(art.src, new URL('../../assets/art/pantheon/' + key + '.webp', import.meta.url).href);
    assert.deepEqual([art.w, art.h], dimensions[key]);
    for (const pair of [art.aim, art.contact]) {
      assert.ok(Object.isFrozen(pair));
      assert.equal(pair.length, 2);
      assert.ok(pair.every(n => Number.isFinite(n) && n >= 0 && n <= 1));
    }
    assert.equal(art.contact[1], key === 'table-backdrop' ? .26 :
      key.startsWith('keeper-') ? .94 : key === 'cup-smashed' ? .91 : .89);
  }
  assert.deepEqual(PANTHEON_ART['table-backdrop'].aim, [.18, .18]);
  assert.deepEqual(PANTHEON_ART['keeper-calm'].aim, [.5, .32]);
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
    dataset, style: {}, isConnected: true,
    setAttribute(name, value) { this[name] = value; },
    replaceChildren(image) { this.image = image; this.innerHTML = ''; },
  };
}

function stage() {
  const bg = box(), keeper = box(), cups = tray.map((_, i) => box({ artBox: String(i) }));
  return {
    isConnected: true, bg, keeper, cups,
    querySelector(selector) {
      return { '.pantheon-bg': bg, '.pantheon-keeper-art': keeper }[selector];
    },
    querySelectorAll(selector) {
      assert.equal(selector, '[data-art-box]');
      return cups;
    },
  };
}

const tick = () => new Promise(resolve => setImmediate(resolve));
let serial = 0;

// Give each cold page its own module cache. Hold decodes and idle callbacks
// separately so request order, cancellation and late completion are observable.
async function page(t) {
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
  install('Image', class {
    style = {};
    naturalWidth = 320;
    naturalHeight = 384;
    setAttribute(name, value) { this[name] = value; }
    set src(url) {
      this.key = keys.find(key => PANTHEON_ART[key].src === url);
      requests.push(this.key);
    }
    decode() {
      live.push(this);
      return new Promise((resolve, reject) => Object.assign(this, { resolve, reject }));
    }
    cloneNode() { return { ...this }; }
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

test('cache-only draws all fourteen distinct SVGs synchronously without requests', async t => {
  const p = await page(t);
  const drawings = keys.map(key => {
    const node = box();
    p.paintPantheonArt(key, node, undefined, true);
    checkSvg(node);
    return node.innerHTML;
  });
  assert.equal(new Set(drawings).size, 14);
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
  assert.equal(p.requests.length, 14);
  assert.equal(new Set(p.requests).size, 14);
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
