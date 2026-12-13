import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root));
const sha256 = data => createHash('sha256').update(data).digest('hex');
const ledger = JSON.parse(read('assets/art/pantheon/ledger.json'));
const specs = [
  ['table-backdrop', 720, 1280, 85_000],
  ...['calm', 'flushed', 'reeling', 'ko'].map(name => ['keeper-' + name, 640, 512, 78_000]),
  ...['hermes', 'hecate', 'dionysus', 'ares', 'heracles', 'zeus', 'cupid']
    .map(name => ['brew-' + name, 320, 384, 40_000]),
  ['cup-cloche', 384, 384, 44_000],
  ['cup-smashed', 448, 320, 52_000],
  ...['hermes', 'hecate', 'dionysus', 'ares', 'heracles', 'zeus', 'cupid']
    .map(name => ['tarot-' + name, 256, 384, 36_000]),
  ['tarot-back', 256, 384, 28_000],
];

function verifyWebP(data, { path, canvas, alpha }) {
  assert.equal(data.toString('latin1', 0, 4), 'RIFF', path);
  assert.equal(data.readUInt32LE(4), data.length - 8, path);
  assert.equal(data.toString('latin1', 8, 12), 'WEBP', path);

  const chunks = new Map();
  for (let offset = 12; offset < data.length;) {
    assert.ok(offset + 8 <= data.length, path);
    const type = data.toString('latin1', offset, offset + 4);
    const size = data.readUInt32LE(offset + 4);
    const start = offset + 8, end = start + size;
    offset = end + size % 2;
    assert.ok(offset <= data.length && size > 0, path);
    if (size % 2) assert.equal(data[end], 0, path);
    assert.ok(['VP8X', 'ALPH', 'VP8 ', 'VP8L'].includes(type), path + ' unexpected ' + type);
    assert.ok(!chunks.has(type), path + ' duplicate ' + type);
    chunks.set(type, data.subarray(start, end));
  }

  const header = chunks.get('VP8X');
  if (header) {
    assert.equal(header.length, 10, path);
    assert.equal(header.readUInt32LE(0), alpha ? 0x10 : 0, path);
    assert.deepEqual([header.readUIntLE(4, 3) + 1, header.readUIntLE(7, 3) + 1], canvas, path);
  }

  const frame = chunks.get('VP8 '), lossless = chunks.get('VP8L');
  assert.notEqual(Boolean(frame), Boolean(lossless), path);
  if (frame) {
    assert.equal(chunks.has('ALPH'), alpha, path);
    if (alpha) assert.ok(header && chunks.get('ALPH').length > 1, path);
    assert.ok(frame.length >= 10 && !(frame[0] & 1), path);
    assert.deepEqual([...frame.subarray(3, 6)], [0x9d, 0x01, 0x2a], path);
    assert.deepEqual([frame.readUInt16LE(6) & 0x3fff, frame.readUInt16LE(8) & 0x3fff], canvas, path);
  } else {
    assert.ok(!chunks.has('ALPH') && lossless.length >= 5 && lossless[0] === 0x2f, path);
    const bits = lossless.readUInt32LE(1);
    assert.equal(bits >>> 28, Number(alpha), path); // alpha bit and zero version
    assert.deepEqual([(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1], canvas, path);
  }
}

test('Pantheon art matches the ordered supplemental ledger and WebP budgets', () => {
  assert.equal(sha256(read('assets/art/ledger.json')), '5a51f105627cd8705e69081d2b5fb15f8250393b19fb3ec9583369b527ffd132');
  assert.deepEqual(Object.keys(ledger).sort(), ['entries', 'pillow', 'schema', 'webp']);
  assert.equal(ledger.schema, 'pantheon-art/1');
  assert.equal(ledger.pillow, '12.1.1');
  assert.equal(ledger.webp, '1.5.0');
  for (const version of [ledger.pillow, ledger.webp]) assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(ledger.entries.map(e => e.key), specs.map(([key]) => key));
  // Pin the ordered source manifests without requiring the external PNGs in CI.
  const sources = ledger.entries.slice(0, 14).map(e => e.key + ' ' + e.sourceSha256).join('\n');
  assert.equal(sha256(sources), 'dccf570639dd94fe4ddb731a6a63eaa16ee9460d008b6658308745e837828901');
  const tarotSources = ledger.entries.slice(14).map(e => e.key + ' ' + e.sourceSha256).join('\n');
  assert.equal(sha256(tarotSources), '81ce1f257ffd5fb580ccffd21e012e6aa481628404ff4ceca1447c933cd14c98');
  let total = 0;
  for (const [i, entry] of ledger.entries.entries()) {
    const [key, width, height, cap] = specs[i];
    const fields = 'path key group source sourceSha256 anchor anchorRole promptId canvas format alpha bytes sha256 safeBounds contact aim distribution';
    assert.deepEqual(Object.keys(entry).sort(), fields.split(' ').sort(), key);
    assert.equal(entry.path, 'assets/art/pantheon/' + key + '.webp');
    assert.equal(entry.source, 'pantheon-art-raw/' + key + '.png');
    assert.match(entry.sourceSha256, /^[a-f0-9]{64}$/);
    assert.match(entry.anchor, /^(assets\/art\/worlds\/f21-kiln\.webp|assets\/art\/pantheon\/brew-heracles\.webp|pantheon-art-raw\/(keeper-calm|brew-heracles|tarot-heracles)\.png)$/);
    assert.match(entry.anchorRole, /^[a-z ]+$/);
    assert.match(entry.promptId, /^[a-z0-9_-]+$/);
    assert.equal(entry.distribution, 'original-nano-banana-curated-for-sgstory');
    assert.equal(entry.group, key.split('-')[0]);
    assert.equal(entry.format, 'webp');
    assert.equal(entry.alpha, i !== 0, key);
    assert.deepEqual(entry.canvas, [width, height], key);
    const data = read(entry.path);
    assert.equal(data.length, entry.bytes, key);
    assert.ok(data.length <= cap, key);
    assert.equal(sha256(data), entry.sha256, key);
    verifyWebP(data, entry);
    total += data.length;
  }
  const original = ledger.entries.slice(0, 14);
  const tarot = ledger.entries.slice(14);
  const originalTotal = original.reduce((sum, entry) => sum + entry.bytes, 0);
  const faces = tarot.filter(entry => entry.key !== 'tarot-back');
  const back = tarot.find(entry => entry.key === 'tarot-back');
  const faceTotal = faces.reduce((sum, entry) => sum + entry.bytes, 0);
  const tarotTotal = tarot.reduce((sum, entry) => sum + entry.bytes, 0);
  assert.equal(original.length, 14);
  assert.equal(tarot.length, 8);
  assert.equal(faces.length, 7);
  assert.ok(originalTotal <= 773_000);
  assert.ok(faceTotal <= 252_000);
  assert.ok(back.bytes <= 28_000);
  assert.ok(tarotTotal <= 280_000);
  assert.equal(originalTotal + tarotTotal, total);
  assert.ok(total <= 987_904);
  for (const entry of tarot) {
    assert.equal(entry.group, 'tarot', entry.key);
    assert.equal(entry.promptId, entry.key + '_ritual_v1', entry.key);
    assert.deepEqual(entry.canvas, [256, 384], entry.key);
    if (entry.key === 'tarot-heracles') {
      assert.equal(entry.anchor, 'assets/art/pantheon/brew-heracles.webp');
      assert.equal(entry.anchorRole, 'metal palette');
    } else {
      assert.equal(entry.anchor, 'pantheon-art-raw/tarot-heracles.png');
      assert.equal(entry.anchorRole, 'frame palette');
    }
  }
});

test('Pantheon bounds contain the calibrated contact and aim points', () => {
  let widestBrew = 0;
  for (const { key, group, canvas, safeBounds, contact, aim } of ledger.entries) {
    const range = (v, min, max) => assert.ok(Number.isFinite(v) && v >= min && v <= max,
      key + ' expected ' + v + ' in [' + min + ', ' + max + ']');
    assert.equal(safeBounds.length, 4, key);
    for (const v of safeBounds) range(v, 0, 1);
    const [left, top, right, bottom] = safeBounds;
    assert.ok(left < right && top < bottom, key);
    for (const point of [contact, aim]) {
      assert.equal(point.length, 2, key);
      range(point[0], left, right);
      range(point[1], top, bottom);
    }
    if (group === 'table') {
      assert.deepEqual(safeBounds, [0, 0, 1, 1]);
      continue;
    }
    assert.ok(left > 0 && top > 0 && right < 1 && bottom < 1, key);
    const width = (right - left) * canvas[0];
    if (group === 'keeper') {
      assert.ok(left >= 0.04 && right <= 0.96 && top >= 0.04, key);
      range(contact[1], 0.92, 0.96);
      if (key !== 'keeper-ko') {
        range(aim[0], 0.45, 0.55);
        range(aim[1], 0.28, 0.36);
      }
    } else if (group === 'tarot') {
      assert.deepEqual(safeBounds, [0.015625, 0.015625, 0.984375, 0.984375], key);
      assert.deepEqual(contact, [0.5, 0.96875], key);
      assert.deepEqual(aim, [0.5, 0.4375], key);
    } else if (key === 'cup-smashed') {
      range(right - left, 0.82, 0.94);
      range(contact[1], 0.89, 0.93);
      range(bottom, 0.89, 0.93);
    } else {
      range(contact[0], 0.48, 0.52);
      range(contact[1], 0.87, 0.91);
      range(bottom, 0.87, 0.91);
      range(bottom - top, 0.76, 0.85);
      if (group === 'brew') widestBrew = Math.max(widestBrew, width);
      else assert.ok(width >= widestBrew, key);
    }
  }
});

test('decoded Pantheon cutouts have clear corners and exact alpha bounds', t => {
  const result = spawnSync('python3', ['-c', `
import json, sys
from importlib.util import find_spec
if find_spec("PIL") is None:
    sys.exit(77)
from PIL import Image
for entry in json.load(sys.stdin):
    with Image.open(entry["path"]) as image:
        w, h = image.size
        alpha = image.getchannel("A")
        for name, inset in (("aim", 0), ("contact", 2)):
            x, y = entry[name]
            if alpha.getpixel((int(x*w), int(y*h)-inset)) < 128:
                raise ValueError((entry["key"], name))
        if entry["group"] == "tarot":
            for x, y in ((w//2, h//2), (int(entry["aim"][0]*w), int(entry["aim"][1]*h))):
                if alpha.getpixel((x, y)) != 255:
                    raise ValueError((entry["key"], "opaque", x, y))
        corners = [alpha.getpixel((x, y)) for x in (0, w-1) for y in (0, h-1)]
        box = alpha.point(lambda a: 255 if a >= 16 else 0).getbbox()
        print(json.dumps([corners, [v / d for v, d in zip(box, (w, h, w, h))]]))
`], { cwd: root, input: JSON.stringify(ledger.entries.slice(1)), encoding: 'utf8' });
  if (result.error?.code === 'ENOENT' || result.status === 77) return t.skip('Python Pillow unavailable');
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  const decoded = result.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(decoded, ledger.entries.slice(1).map(entry => [[0, 0, 0, 0], entry.safeBounds]));
});
