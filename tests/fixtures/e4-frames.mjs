import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { indexFields } from './e4-measure.mjs';

export const E4_FRAME_IDS = Object.freeze([
  '01-camp-empty', '02-camp-resume', '03-camp-return', '04-sandbox-lanes', '05-classic-entry',
  '06-kiln-first', '07-fight-context', '08-update-ready', '09-offline-ready', '10-offline-missing',
]);
export const E4_LOCALES = Object.freeze(['zh-CN', 'en']);
export const E4_VIEWPORTS = Object.freeze(['360x640', '390x844', '1280x800']);

export function expectedFramePaths(sha) {
  return E4_LOCALES.flatMap(locale => E4_VIEWPORTS.flatMap(size =>
    E4_FRAME_IDS.map(id => `${sha}/E4/${locale}/${size}/${id}.png`)));
}

// indexRows concatenates the six index.json arrays in locale / viewport order.
export function validateFrameSet(outDir, sha, indexRows) {
  const paths = expectedFramePaths(sha);
  assert.ok(Array.isArray(indexRows) && indexRows.length === paths.length, 'Expected 60 index rows');
  const missing = new Set(paths);
  for (const entry of readdirSync(outDir, { recursive: true, withFileTypes: true })) {
    if (!/\.png$/i.test(entry.name)) continue;
    const path = relative(outDir, join(entry.parentPath, entry.name)).split(sep).join('/');
    assert.ok(entry.isFile() && missing.delete(path), 'Unexpected PNG ' + path);
  }
  assert.equal(missing.size, 0, 'Missing PNG ' + [...missing].join(', '));

  for (const [i, path] of paths.entries()) {
    const row = indexRows[i];
    for (const key of indexFields) {
      assert.ok(row && Object.hasOwn(row, key) && row[key] !== undefined, `${path} missing ${key}`);
    }
    assert.equal(`${row.candidateSha}/E4/${row.locale}/${row.size}/${row.id}.png`, path, 'Index order at ' + path);
    if (row.id === '08-update-ready') {
      for (const key of ['buildId', 'nextBuildId']) {
        assert.ok(typeof row[key] === 'string' && row[key].trim(), `${path} missing ${key}`);
      }
      assert.notEqual(row.buildId, row.nextBuildId, 'Expected distinct builds for ' + path);
    }
    const png = readFileSync(join(outDir, path));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG header ' + path);
    assert.equal(createHash('sha256').update(png).digest('hex'), row.sha256, 'SHA-256 mismatch ' + path);
  }
}
