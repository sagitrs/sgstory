import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arcBackdrop, arcEnemy } from '../../src/ui/arc-art.js';

const F24 = ['root-patrol', 'wake-courier', 'sluice-warden', 'varna'];
const ACT3 = ['stitch-watch', 'horn-vigil', 'counting-frame', 'dawn-capstan', 'courtyard-frame', 'takeover-sentinel', 'bell-arbiter'];
const enemies = [
  ...F24.map(id => ['tower:24', id]),
  ...['tower:27', 'tower:28', 'tower:29'].flatMap(depth => ACT3.map(id => [depth, id])),
];
const backdrops = ['tower:27', 'tower:28'];

const idsOf = svg => [...svg.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
const refsOf = svg => [...svg.matchAll(/url\(#([^)]+)\)/g)].map(match => match[1]);
const token = value => {
  const clean = String(value).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!clean) return 'arc';
  return /^[A-Za-z_]/.test(clean) ? clean : `a-${clean}`;
};

function assertStandaloneSvg(svg, label) {
  assert.match(svg, /^<svg [^>]*viewBox="0 0 120 144"/, `${label} keeps the standee box`);
  assert.match(svg, /focusable="false"/, `${label} is not focusable`);
  assert.match(svg, /aria-hidden="true"/, `${label} is decorative`);
  assert.doesNotMatch(svg, /<(?:script|foreignObject|image|use|style|animate|animateTransform|animateMotion)\b/i,
    `${label} embeds no active or raster content`);
  assert.doesNotMatch(svg, /(?:href|src)=/i, `${label} has no external references`);
  const bare = svg.replace(' xmlns="http://www.w3.org/2000/svg"', '');
  assert.doesNotMatch(bare, /https?:|<filter\b|font-family|@font-face/i, `${label} has no URL, filter or web font`);
  const ids = idsOf(svg);
  const refs = refsOf(svg);
  assert.equal(new Set(ids).size, ids.length, `${label} has duplicate SVG ids`);
  for (const ref of refs) assert.ok(ids.includes(ref), `${label} has a dangling url(#${ref})`);
  for (const id of ids) assert.match(id, /^[A-Za-z_][A-Za-z0-9_-]*$/, `${label} has a non-XML id: ${id}`);
  return { ids, refs };
}

test('every bespoke enemy returns a layered standee SVG over the shared box and aim point', () => {
  const silhouettes = new Set();
  for (const [depth, id] of enemies) {
    const uid = `unit-${depth}-${id}`;
    const art = arcEnemy({ depth, id, uid });
    assert.ok(art, `${depth}/${id} is missing`);
    assert.deepEqual(Object.keys(art).sort(), ['aim', 'svg']);
    assert.deepEqual(art.aim, [55, 48], `${depth}/${id} keeps the default aim point`);
    for (const layer of ['ground', 'back', 'body', 'detail', 'focus']) {
      assert.match(art.svg, new RegExp(`data-arc-layer="${layer}"`), `${depth}/${id} lacks its ${layer} layer`);
    }
    assert.match(art.svg, new RegExp(`data-arc-foe="${id}"`));
    const { ids } = assertStandaloneSvg(art.svg, `${depth}/${id}`);
    for (const value of ids) assert.ok(value.startsWith(`${token(uid)}-${id}-`), `${depth}/${id} leaks an unprefixed id: ${value}`);
    silhouettes.add(art.svg.replaceAll(token(uid), ''));
  }
  assert.equal(silhouettes.size, 11, 'each enemy must have its own silhouette, not a recoloured placeholder');
});

test('every Act III enemy is available on all three Act III depths and only there', () => {
  for (const depth of ['tower:27', 'tower:28', 'tower:29']) {
    for (const id of ACT3) assert.ok(arcEnemy({ depth, id, uid: 'depths' }), `${depth}/${id}`);
  }
  for (const depth of ['tower:25', 'tower:26', 'tower:30', 'tower:21', 'tower:99']) {
    for (const id of [...F24, ...ACT3]) assert.equal(arcEnemy({ depth, id, uid: 'depths' }), null, `${depth}/${id}`);
  }
  for (const id of ACT3) assert.equal(arcEnemy({ depth: 'tower:24', id, uid: 'depths' }), null, `tower:24/${id}`);
  for (const id of F24) {
    assert.ok(arcEnemy({ depth: 'tower:24', id, uid: 'depths' }), `tower:24/${id}`);
    for (const depth of ['tower:27', 'tower:28', 'tower:29']) assert.equal(arcEnemy({ depth, id, uid: 'depths' }), null);
  }
});

test('unknown depths, unknown ids and malformed input fall back to null', () => {
  assert.equal(arcEnemy(), null);
  assert.equal(arcEnemy(null), null);
  assert.equal(arcEnemy({}), null);
  assert.equal(arcEnemy({ depth: 'tower:24' }), null);
  assert.equal(arcEnemy({ id: 'varna' }), null);
  assert.equal(arcEnemy({ depth: 'tower:24', id: 'lethi', uid: 'x' }), null);
  assert.equal(arcEnemy({ depth: 'TOWER:24', id: 'varna', uid: 'x' }), null);
  assert.equal(arcEnemy({ depth: '__proto__', id: 'toString', uid: 'x' }), null);
  assert.equal(arcBackdrop('tower:24', 'x'), null);
  assert.equal(arcBackdrop('tower:29', 'x'), null);
  assert.equal(arcBackdrop('tower:99', 'x'), null);
  assert.equal(arcBackdrop(), null);
});

test('multi-enemy screens never collide on SVG ids or leave a dangling reference', () => {
  const screen = [];
  let n = 0;
  for (const [depth, id] of enemies) {
    const art = arcEnemy({ depth, id, uid: `screen-${++n}` });
    screen.push(art.svg);
  }
  const all = new Set();
  const reference = new Set();
  for (const svg of screen) {
    const { ids, refs } = assertStandaloneSvg(svg, 'screen');
    for (const id of ids) {
      assert.equal(all.has(id), false, `duplicate id on one screen: ${id}`);
      all.add(id);
    }
    for (const ref of refs) reference.add(ref);
  }
  for (const ref of reference) assert.ok(all.has(ref), `dangling multi-enemy reference: ${ref}`);
  assert.equal(all.size, enemies.length * 5);
});

test('uid is sanitized, deterministic and keeps same-enemy instances distinct', () => {
  const a = arcEnemy({ depth: 'tower:24', id: 'varna', uid: 'boss #1' });
  const b = arcEnemy({ depth: 'tower:24', id: 'varna', uid: 'boss #1' });
  const c = arcEnemy({ depth: 'tower:24', id: 'varna', uid: 'boss #2' });
  assert.equal(a.svg, b.svg, 'the same uid must render deterministically');
  assert.notEqual(a.svg, c.svg, 'different uids must render different ids');
  assert.deepEqual(idsOf(a.svg).map(id => id.split('-')[0]), ['boss', 'boss', 'boss', 'boss', 'boss']);
  assert.match(a.svg, /data-arc-foe="varna"/);
  for (const bad of ['', '   ', '<script>', 'a"b', 'a&b', 'a/b', '123', '9lives']) {
    const art = arcEnemy({ depth: 'tower:24', id: 'root-patrol', uid: bad });
    for (const id of idsOf(art.svg)) assert.match(id, /^[A-Za-z_][A-Za-z0-9_-]*$/);
  }
});

test('F27 and F28 backdrops are three vector layers with clean middle negative space', () => {
  for (const depth of backdrops) {
    const svg = arcBackdrop(depth, `sheet-${depth}`);
    assert.equal(typeof svg, 'string');
    assert.match(svg, /^<svg [^>]*viewBox="0 0 360 640"/);
    assert.match(svg, /preserveAspectRatio="xMidYMid slice"/);
    assert.match(svg, new RegExp(`data-arc-backdrop="${depth}"`));
    const layers = [...svg.matchAll(/data-arc-layer="(far|mid|near)"/g)].map(match => match[1]);
    assert.deepEqual(layers, ['far', 'mid', 'near'], `${depth} must draw far, mid and near in order`);
    const bare = svg.replace(' xmlns="http://www.w3.org/2000/svg"', '');
    assert.doesNotMatch(bare, /<(?:image|filter|script|foreignObject|style)\b|https?:|font-family/i,
      `${depth} must stay vector-only and network-free`);
    const ids = idsOf(svg);
    assert.equal(new Set(ids).size, ids.length, `${depth} has duplicate SVG ids`);
    for (const ref of refsOf(svg)) assert.ok(ids.includes(ref), `${depth} has a dangling url(#${ref})`);
    const prefix = token(`sheet-${depth}-${depth}`);
    for (const id of ids) assert.ok(id.startsWith(prefix), `${depth} leaks an unprefixed id: ${id}`);
    assert.notEqual(arcBackdrop(depth, 'another-screen'), svg, 'backdrop ids must follow the uid');
  }
});

test('backdrop uids are deduplicated across simultaneous backdrops', () => {
  const one = arcBackdrop('tower:27', 'scene-1');
  const two = arcBackdrop('tower:28', 'scene-1');
  const ids = [...idsOf(one), ...idsOf(two)];
  assert.equal(new Set(ids).size, ids.length);
  const both = new Set([...refsOf(one), ...refsOf(two)]);
  for (const ref of both) assert.ok(ids.includes(ref));
});
