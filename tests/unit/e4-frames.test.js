import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { E4_FRAME_IDS, E4_LOCALES, E4_VIEWPORTS, expectedFramePaths, validateFrameSet } from '../fixtures/e4-frames.mjs';
import { candidatePNGs, frames, imagePath, indexFields } from '../fixtures/e4-measure.mjs';

const sha = 'a'.repeat(40);
const fields = `id owner sha256 candidateSha tree buildId nextBuildId chrome font dpr prefix locale size
  seed seedType fixture steps pace frameMs text clip rects hits scroll focus before after reads writes network audio revision`.split(/\s+/);

test('E4 matches the ordered capture paths and 32 index fields', () => {
  for (const list of [E4_FRAME_IDS, E4_LOCALES, E4_VIEWPORTS]) assert.ok(Object.isFrozen(list));
  assert.equal(new Set(expectedFramePaths(sha)).size, 60);
  assert.deepEqual(expectedFramePaths('<sha>'), candidatePNGs);
  assert.deepEqual(expectedFramePaths(sha), frames.map(frame => imagePath(sha, frame)));
  assert.deepEqual(indexFields, fields);
  assert.equal(fields.length, 32);
});

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function sample(t) {
  const out = mkdtempSync(join(tmpdir(), 'e4-frames-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const groups = new Map();
  for (const frame of frames) {
    const { id, locale, width, height, owner } = frame;
    const file = join(out, imagePath(sha, frame));
    const dir = dirname(file);
    if (!groups.has(dir)) {
      mkdirSync(dir, { recursive: true });
      groups.set(dir, []);
    }
    writeFileSync(file, png);
    groups.get(dir).push({
      ...Object.fromEntries(fields.map(key => [key, 0])),
      id, owner, locale, size: width + 'x' + height, candidateSha: sha, sha256: digest(png),
      buildId: 'current', nextBuildId: id === '08-update-ready' ? 'next' : null,
    });
  }
  const rows = [];
  for (const [dir, group] of groups) {
    const index = join(dir, 'index.json');
    writeFileSync(index, JSON.stringify(group));
    rows.push(...JSON.parse(readFileSync(index, 'utf8')));
  }
  return { rows, file: join(out, imagePath(sha, frames[0])), validate: () => validateFrameSet(out, sha, rows) };
}

test('accepts all 60 indexed PNGs', t => sample(t).validate());

test('rejects a missing PNG even with a complete index', t => {
  const { file, validate } = sample(t);
  rmSync(file);
  assert.throws(validate, /Missing PNG/);
});

test('rejects extra and misnamed PNGs', t => {
  const { file, validate } = sample(t);
  const extra = join(dirname(file), 'extra.png');
  writeFileSync(extra, png);
  assert.throws(validate, /Unexpected PNG/);
  rmSync(extra);
  renameSync(file, extra);
  assert.throws(validate, /Unexpected PNG/);
});

test('checks PNG magic independently of the digest', t => {
  const { file, rows, validate } = sample(t);
  const bad = Buffer.from(png);
  bad[7] ^= 1;
  writeFileSync(file, bad);
  rows[0].sha256 = digest(bad);
  assert.throws(validate, /PNG header/);
});

test('detects tampering after the PNG header', t => {
  const { file, validate } = sample(t);
  writeFileSync(file, Buffer.concat([png, Buffer.of(1)]));
  assert.throws(validate, /SHA-256 mismatch/);
});

test('rejects reordered, duplicate and missing rows', t => {
  const { rows, validate } = sample(t);
  const [first, second] = rows;
  [rows[0], rows[1]] = [second, first];
  assert.throws(validate, /Index order/);
  rows[0] = first;
  assert.throws(validate, /Index order/);
  rows[1] = second;
  rows.pop();
  assert.throws(validate, /60 index rows/);
});

test('requires every field even on non-update rows', t => {
  const { rows, validate } = sample(t);
  const original = rows[0];
  for (const key of fields) {
    rows[0] = { ...original };
    delete rows[0][key];
    assert.throws(validate, new RegExp('missing ' + key));
  }
});

test('requires both distinct pins on every update frame', t => {
  const { rows, validate } = sample(t);
  for (const row of rows.filter(r => r.id === '08-update-ready')) {
    for (const key of ['buildId', 'nextBuildId']) {
      const saved = row[key];
      row[key] = null;
      assert.throws(validate, new RegExp('missing ' + key));
      row[key] = saved;
    }
    row.nextBuildId = row.buildId;
    assert.throws(validate, /distinct builds/);
    row.nextBuildId = 'next';
  }
});
