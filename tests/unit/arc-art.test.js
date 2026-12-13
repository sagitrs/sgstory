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

const partTag = (svg, name) => {
  for (const match of svg.matchAll(/<path\b[^>]*>/g)) {
    if (match[0].includes(`data-arc-part="${name}"`)) return match[0];
  }
  return null;
};
const numbersOf = d => (d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
// Absolute bounds of the markup-only subset we author (M/L/Q/T/Z, absolute or
// relative). Control points are included, so a quadratic's real extent is
// always inside the box; this is a conservative clipping guard.
const pathPoints = d => {
  const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
  const points = [];
  let index = 0, x = 0, y = 0, startX = 0, startY = 0, lastControl = null, command = null;
  const number = () => Number(tokens[index++]);
  while (index < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[index])) command = tokens[index++];
    assert.ok(command, `path data lacks a command: ${d}`);
    const upper = command.toUpperCase();
    const relative = command !== upper;
    if (upper === 'Z') { x = startX; y = startY; lastControl = null; continue; }
    if (upper === 'M') {
      x = relative ? x + number() : number();
      y = relative ? y + number() : number();
      startX = x; startY = y;
      points.push([x, y]);
      lastControl = null;
      command = relative ? 'l' : 'L';
      continue;
    }
    if (upper === 'L') {
      x = relative ? x + number() : number();
      y = relative ? y + number() : number();
      points.push([x, y]);
      lastControl = null;
      continue;
    }
    if (upper === 'H') {
      x = relative ? x + number() : number();
      points.push([x, y]);
      lastControl = null;
      continue;
    }
    if (upper === 'V') {
      y = relative ? y + number() : number();
      points.push([x, y]);
      lastControl = null;
      continue;
    }
    if (upper === 'Q' || upper === 'T') {
      if (upper === 'Q') {
        const controlX = relative ? x + number() : number();
        const controlY = relative ? y + number() : number();
        x = relative ? x + number() : number();
        y = relative ? y + number() : number();
        points.push([controlX, controlY], [x, y]);
        lastControl = [controlX, controlY];
      } else {
        const controlX = lastControl ? 2 * x - lastControl[0] : x;
        const controlY = lastControl ? 2 * y - lastControl[1] : y;
        x = relative ? x + number() : number();
        y = relative ? y + number() : number();
        points.push([controlX, controlY], [x, y]);
        lastControl = [controlX, controlY];
      }
      continue;
    }
    throw new Error(`unsupported path command ${command} in ${d}`);
  }
  return points;
};
const boundsOf = points => {
  const xs = points.map(point => point[0]);
  const ys = points.map(point => point[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys),
    w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};
const partBounds = (svg, name) => {
  const tag = partTag(svg, name);
  assert.ok(tag, `missing data-arc-part="${name}"`);
  const data = tag.match(/\bd="([^"]+)"/);
  assert.ok(data, `data-arc-part="${name}" is not a path with d`);
  return boundsOf(pathPoints(data[1]));
};
const artBounds = svg => boundsOf([...svg.matchAll(/\bd="([^"]+)"/g)].flatMap(match => pathPoints(match[1])));
const TIDE_COLORS = new Set(['#0e1a1d', '#183236', '#254a49', '#3b6d61', '#72a68a', '#c3ddc0',
  '#493a22', '#8c6d3c', '#d2ad65', '#8ee8d3', '#55b9c4', '#e8e0c8', '#f2d48c', '#05070a']);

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

test('the 25 planned depth/id mappings are exactly the supported set', () => {
  const mapping = [
    ['tower:24', F24],
    ...['tower:27', 'tower:28', 'tower:29'].map(depth => [depth, ACT3]),
  ];
  let count = 0;
  for (const [depth, ids] of mapping) {
    for (const id of ids) {
      assert.ok(arcEnemy({ depth, id, uid: `mapping-${count}` }), `${depth}/${id} must resolve`);
      count++;
    }
  }
  assert.equal(count, 25, 'F24 contributes 4 mappings and each Act III depth 7');
  assert.equal(new Set(mapping.flatMap(([depth, ids]) => ids.map(id => `${depth}/${id}`))).size, 25);
});

test('duplicate instances of one F24 enemy never share SVG ids', () => {
  for (const id of ['root-patrol', 'wake-courier']) {
    const one = arcEnemy({ depth: 'tower:24', id, uid: 'enemy-1' });
    const two = arcEnemy({ depth: 'tower:24', id, uid: 'enemy-2' });
    const idsOne = idsOf(one.svg);
    const idsTwo = idsOf(two.svg);
    assert.equal(idsOne.length, 5, `${id} keeps one defs id per gradient`);
    assert.equal(new Set([...idsOne, ...idsTwo]).size, idsOne.length + idsTwo.length,
      `${id} duplicates an id across two instances`);
    for (const value of idsOne) assert.ok(value.startsWith(`enemy-1-${id}-`), `${id} leaks ${value}`);
    for (const value of idsTwo) assert.ok(value.startsWith(`enemy-2-${id}-`), `${id} leaks ${value}`);
    for (const ref of refsOf(one.svg)) assert.ok(idsOne.includes(ref), `${id} crosses instance refs`);
    for (const ref of refsOf(two.svg)) assert.ok(idsTwo.includes(ref), `${id} crosses instance refs`);
    assert.notEqual(one.svg, two.svg);
    assert.deepEqual(one.aim, [55, 48]);
    assert.match(one.svg, /viewBox="0 0 120 144"/);
  }
});

test('F24 root patrol and wake courier are structurally distinct silhouettes', () => {
  const root = arcEnemy({ depth: 'tower:24', id: 'root-patrol', uid: 'shape-root' }).svg;
  const courier = arcEnemy({ depth: 'tower:24', id: 'wake-courier', uid: 'shape-courier' }).svg;

  // Tank: broad, low torso and a stance that splays wider than the chest.
  const rootBody = partBounds(root, 'root-body');
  const rootStance = partBounds(root, 'root-stance');
  const shoulders = partBounds(root, 'root-shoulders');
  assert.ok(rootBody.w / rootBody.h >= 1.1, `root torso must stay wide: ${JSON.stringify(rootBody)}`);
  assert.ok(rootStance.w >= 80, `root stance must be splayed: ${JSON.stringify(rootStance)}`);
  assert.ok(rootStance.w >= rootBody.w * 1.2, 'root feet plant wider than the torso');
  assert.ok(shoulders.w >= 84 && shoulders.x <= 20 && shoulders.maxX >= 100,
    `root shoulders must be broad: ${JSON.stringify(shoulders)}`);

  // The fan shield spans the chest and hangs into the lower/mid silhouette.
  const shield = partBounds(root, 'root-shield');
  assert.ok(shield.w >= 60 && shield.h >= 40 && shield.w > shield.h,
    `root shield must be a wide fan: ${JSON.stringify(shield)}`);
  assert.ok(shield.x <= 30 && shield.maxX >= 90 && shield.y <= 62 && shield.maxY >= 100,
    `root shield must cover chest to mid-body: ${JSON.stringify(shield)}`);
  assert.ok(66 >= shield.x && 66 <= shield.maxX && 69 >= shield.y && 69 <= shield.maxY,
    'the aim point must land on the root shield');
  assert.match(partTag(root, 'root-shield'), /fill="url\(#[^)]+-metal\)"/, 'shield reads as bright metal');

  // Courier: tall narrow core, narrow footing, raised staff and trailing sash.
  const courierBody = partBounds(courier, 'courier-body');
  const courierStance = partBounds(courier, 'courier-stance');
  assert.ok(courierBody.w / courierBody.h <= 0.5, `courier torso must stay tall: ${JSON.stringify(courierBody)}`);
  assert.ok(courierBody.h >= rootBody.h + 10, 'courier core is taller than the root core');
  assert.ok(courierStance.w <= 24, `courier stance must be narrow: ${JSON.stringify(courierStance)}`);
  assert.ok(courierStance.w < courierBody.w * 0.7, 'courier feet stay under the torso');
  assert.ok(rootStance.w >= courierStance.w * 4, 'stance footprints must not converge');
  assert.match(partTag(courier, 'courier-body'), /fill="url\(#[^)]+-body\)"/, 'courier body stays dark verdigris');

  const staff = partBounds(courier, 'courier-staff');
  assert.ok(staff.w >= 45 && staff.h >= 60, `staff must cross the body diagonally: ${JSON.stringify(staff)}`);
  assert.ok(staff.x <= 22 && staff.y <= 32, 'staff tip is raised forward of the body');
  assert.ok(staff.maxX >= 68 && staff.maxY >= 100, 'staff grip and butt sit behind and low');
  assert.ok(66 >= staff.x && 66 <= staff.maxX && 69 >= staff.y && 69 <= staff.maxY,
    'the aim point crosses the raised staff line');

  const ribbon = partBounds(courier, 'courier-ribbon');
  assert.ok(ribbon.w >= 28, `sash must trail: ${JSON.stringify(ribbon)}`);
  assert.ok(ribbon.x < courierBody.maxX && ribbon.maxX >= courierBody.maxX + 28,
    `sash must start at the back and stream behind: ${JSON.stringify(ribbon)}`);
  assert.ok(ribbon.maxX > staff.maxX, 'sash trails opposite the forward staff');

  // The two feature sets are exclusive, not merely recoloured copies.
  assert.equal(partTag(root, 'courier-staff'), null);
  assert.equal(partTag(root, 'courier-ribbon'), null);
  assert.equal(partTag(courier, 'root-shield'), null);
  assert.notEqual(root, courier);
});

test('F24 redesigns use only the TIDE palette', () => {
  for (const id of ['root-patrol', 'wake-courier']) {
    const svg = arcEnemy({ depth: 'tower:24', id, uid: 'palette' }).svg;
    for (const match of svg.matchAll(/#[0-9a-f]{6}\b/gi)) {
      assert.ok(TIDE_COLORS.has(match[0].toLowerCase()), `${id} uses a non-TIDE colour ${match[0]}`);
    }
  }
});

test('F24 redesigns keep a safe margin inside the 120x144 box at breath extremes', () => {
  for (const id of ['root-patrol', 'wake-courier']) {
    const svg = arcEnemy({ depth: 'tower:24', id, uid: 'margin' }).svg;
    const box = artBounds(svg);
    assert.ok(box.x >= 6 && box.y >= 6, `${id} hugs the top or left edge: ${JSON.stringify(box)}`);
    assert.ok(box.maxX <= 114 && box.maxY <= 138, `${id} hugs the bottom or right edge: ${JSON.stringify(box)}`);
    // battle-stage.css breathes enemies by scale(1.012, .988) about 50% 92%
    // plus translateY(-.8px). At the smallest 42x51 frame that translate is
    // about 2.3 viewBox units, so the 6-unit static margin survives both axes.
    const horizontal = value => 60 + (value - 60) * 1.012;
    const vertical = value => 132.48 + (value - 132.48) * 0.988 - 2.3;
    assert.ok(horizontal(box.x) > 1 && horizontal(box.maxX) < 119,
      `${id} clips horizontally at the breath extreme: ${JSON.stringify(box)}`);
    assert.ok(vertical(box.y) > 1 && vertical(box.maxY) < 143,
      `${id} clips vertically at the breath extreme: ${JSON.stringify(box)}`);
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
