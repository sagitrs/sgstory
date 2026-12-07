import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { StandeeArt, standee } from '../../src/ui/battle-standees.js';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const keys = ['male', 'female'].flatMap(persona => ['warrior', 'rogue'].map(job => `traveler-${persona}-${job}`));

function verifyWebP(bytes, canvas, path) {
  assert.ok(bytes.length >= 12, path);
  assert.equal(bytes.toString('latin1', 0, 4), 'RIFF', path);
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8, path);
  assert.equal(bytes.toString('latin1', 8, 12), 'WEBP', path);

  const chunks = new Map();
  let offset = 12;
  while (offset < bytes.length) {
    assert.ok(offset + 8 <= bytes.length, `${path}: truncated chunk header`);
    const type = bytes.toString('latin1', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8, end = start + size;
    offset = end + (size % 2);
    assert.ok(offset <= bytes.length, `${path}: truncated ${type} chunk`);
    if (size % 2) assert.equal(bytes[end], 0, `${path}: nonzero ${type} padding`);
    if (['VP8X', 'ALPH', 'VP8 ', 'VP8L'].includes(type)) {
      assert.ok(!chunks.has(type), `${path}: duplicate ${type} chunk`);
      chunks.set(type, bytes.subarray(start, end));
    }
  }
  assert.equal(offset, bytes.length, path);

  const header = chunks.get('VP8X');
  assert.equal(header?.length, 10, `${path}: VP8X size`);
  assert.ok(header[0] & 0x10, `${path}: VP8X alpha flag`);
  assert.equal(header[0] & 0x02, 0, `${path}: VP8X animation flag`);
  assert.deepEqual([header.readUIntLE(4, 3) + 1, header.readUIntLE(7, 3) + 1], canvas, path);
  assert.ok(chunks.get('ALPH')?.length > 1, `${path}: missing alpha payload`);

  const lossy = chunks.get('VP8 '), lossless = chunks.get('VP8L');
  assert.notEqual(Boolean(lossy), Boolean(lossless), `${path}: expected one image bitstream`);
  if (lossy) {
    assert.ok(lossy.length >= 10 && (lossy[0] & 1) === 0, `${path}: VP8 keyframe header`);
    assert.deepEqual([...lossy.subarray(3, 6)], [0x9d, 0x01, 0x2a], path);
    assert.deepEqual([lossy.readUInt16LE(6) & 0x3fff, lossy.readUInt16LE(8) & 0x3fff], canvas, path);
  } else {
    assert.ok(lossless.length >= 5 && lossless[0] === 0x2f, `${path}: VP8L header`);
    const fields = lossless.readUInt32LE(1);
    assert.equal(fields >>> 29, 0, `${path}: VP8L version`);
    assert.deepEqual([(fields & 0x3fff) + 1, ((fields >>> 14) & 0x3fff) + 1], canvas, path);
  }
}

function hasPillow() {
  const probe = spawnSync('python3', ['-c', `
try:
    import PIL
except ModuleNotFoundError as error:
    if error.name != "PIL":
        raise
    print("missing")
else:
    print("available")
`], { encoding: 'utf8' });
  if (probe.error?.code === 'ENOENT') return false;
  if (probe.error) throw probe.error;
  assert.equal(probe.status, 0, probe.stderr);
  const result = probe.stdout.trim();
  assert.ok(result === 'missing' || result === 'available', 'Unexpected Pillow probe result');
  return result === 'available';
}

function verifyPixels({ path, canvas, feet, aim, safeBounds }) {
  // Use Pillow when available to inspect actual decoded pixels.
  const decoded = JSON.parse(execFileSync('python3', ['-c', `
from PIL import Image
import json, sys
with Image.open(sys.argv[1]) as image:
    image.load()
    alpha = image.getchannel("A")
    x, y, right, bottom = alpha.getbbox()
    width, height = image.size
    levels = alpha.histogram()
    print(json.dumps({
        "format": image.format, "mode": image.mode, "size": image.size,
        "bounds": [x / width, y / height, right / width, bottom / height],
        "alpha": [levels[0], sum(levels[1:255]), levels[255]],
        "boot": alpha.getpixel((int(float(sys.argv[2]) * width), int(float(sys.argv[3]) * height) - 2)),
        "chest": alpha.getpixel((int(float(sys.argv[4]) * width), int(float(sys.argv[5]) * height))),
    }))
`, fileURLToPath(new URL(path, root)), ...feet.map(String), ...aim.map(String)], { encoding: 'utf8' }));
  assert.equal(decoded.format, 'WEBP');
  assert.equal(decoded.mode, 'RGBA');
  assert.deepEqual(decoded.size, canvas);
  assert.deepEqual(decoded.bounds, safeBounds);
  assert.ok(decoded.alpha.every(count => count > 0), path);
  assert.ok(decoded.boot >= 128 && decoded.chest >= 128, path);
}

test('the original 107-art ledger keeps its exact bytes', () => {
  assert.equal(sha256(read('assets/art/ledger.json')), '5a51f105627cd8705e69081d2b5fb15f8250393b19fb3ec9583369b527ffd132');
});

test('the Traveler WebPs agree with the supplemental ledger and runtime', () => {
  const pillow = hasPillow();
  const { entries } = JSON.parse(read('assets/art/standees/ledger.json'));
  assert.deepEqual(entries.map(entry => entry.key).sort(), [...keys].sort());
  assert.deepEqual(Object.keys(StandeeArt).sort(), [...keys].sort());
  assert.ok(entries.reduce((sum, entry) => sum + entry.bytes, 0) <= 300_000);

  for (const entry of entries) {
    const { path, key, canvas, feet, aim, safeBounds, persona, job, source, anchor } = entry;
    const dir = persona === 'male' ? 'art-style-pilot-v2' : 'art-style-pilot-female-jp';
    assert.equal(key, `traveler-${persona}-${job}`);
    assert.equal(path, `assets/art/standees/${key}.webp`);
    assert.equal(source, `${dir}/${persona === 'male' ? 'traveler' : 'female'}-${job}.png`);
    assert.equal(anchor, `${dir}/${persona === 'male' ? 'traveler-mage' : 'female-warrior'}.png`);
    assert.equal(entry.anchorRole, source === anchor ? 'independent master' : 'sole reference');
    assert.equal(entry.distribution, 'generated original assets approved for SGStory repository distribution; no third-party IP');

    const bytes = read(path);
    assert.ok(bytes.length <= 75_000, path);
    assert.equal(bytes.length, entry.bytes, path);
    assert.equal(sha256(bytes), entry.sha256, path);
    assert.deepEqual(canvas, [512, 640]);
    verifyWebP(bytes, canvas, path);
    if (pillow) verifyPixels(entry);
    assert.equal(feet[1], 620 / 640);
    const [left, top, right, bottom] = safeBounds;
    assert.ok(0 < left && 0 < top && right < 1 && bottom < 1, path);
    assert.ok([feet, aim].every(([x, y]) => left <= x && x <= right && top <= y && y <= bottom), path);
    assert.equal(entry.format, 'webp');
    assert.equal(entry.facing, 'right');
    assert.equal(entry.alpha, true);
    assert.deepEqual(StandeeArt[key], { key, src: `./${path}`, fallbackKey: job, canvas, format: 'webp', alpha: true,
      facing: 'right', feet, aim, safeBounds });
    const markup = standee({}, job, persona);
    assert.match(markup, /<svg[\s\S]*<\/svg>/);
    assert.doesNotMatch(markup, /<img/);
  }
});
