import assert from 'node:assert/strict';
import test from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { contract, navigate, options, rootOf, selected, verifyPNG } from '../fixtures/arc-journeys.mjs';
import { oneWinner } from '../fixtures/arc-races.mjs';
import { validateSpeed } from '../fixtures/arc-speed.mjs';
import { towerEnvelopeFor } from '../../src/ui/tower-storage.js';

test('launcher polling accepts only the completed start URL on the original mount', async () => {
  for (const mount of ['/', '/sgstory/']) {
    const base = 'https://example.test' + mount;
    const other = mount === '/' ? '/sgstory/' : '/';
    await navigate({
      base,
      evaluate() {},
      command(name, { url }) {
        assert.equal(name, 'Page.navigate');
        assert.equal(url, base);
      },
      until(predicate, expected) {
        const poll = location => runInNewContext(`(${predicate})(expected)`, {
          expected, location, window: {}, document: { readyState: 'complete' },
        });
        assert.ok(poll(new URL('worlds.html#start', base)));
        assert.ok(!poll(new URL(base)));
        assert.ok(!poll(new URL('worlds.html', base)));
        assert.ok(!poll(new URL(other + 'worlds.html#start', base)));
      },
    }, './');
  }
});

test('two identical root publications still count as two winners', () => {
  oneWinner([[], ['root']], 'root');
  assert.throws(() => oneWinner([['root'], ['root']], 'root'), /one winning write/);
  assert.throws(() => oneWinner([[], []], 'root'), /one winning write/);
});

test('a checksum-valid historical envelope cannot pass as an arc save', async () => {
  const bytes = await contract({}).build('quick', options);
  const root = rootOf(bytes);
  assert.throws(() => rootOf({ root: towerEnvelopeFor(JSON.stringify({ ...root, schema: 'worlds/8' })) }), /wrong Story save version/);
});

test('an absent PNG invalidates the capture', async () => {
  await assert.rejects(verifyPNG(join(tmpdir(), randomUUID() + '.png')), { code: 'ENOENT' });
});

test('shards partition without skipping or duplicating cases', () => {
  for (let i = 0; i < 29; i++) assert.equal([0, 1, 2].filter(j => selected({ shard: j + '/3' }, i)).length, 1);
  assert.throws(() => selected({ shard: '3/3' }, 0));
});

function samples() {
  return [21, 24, 29].flatMap((depth, i) => Array.from({ length: 35 }, (_, index) => {
    const baseRevision = [0, 243, 541][i];
    return { depth, index, setup: 10, cold: 50, prime: 22, hot: 10, afterCAS: 6, interactive: 16,
      animation: 0, errors: 0, hotReplay: 0, coldReplay: baseRevision, baseRevision, before: baseRevision + 2,
      revision: baseRevision + 3, pages: Math.floor((baseRevision + 3) / 32) };
  }));
}

test('five warmups are excluded and 30 measured commits are mandatory per depth', () => {
  const rows = samples();
  rows[0].hot = 500;
  assert.deepEqual(validateSpeed(rows)[21].hot, { p50: 10, p95: 10, max: 10 });
  assert.throws(() => validateSpeed(rows.slice(0, -1)), /missing samples F29/);
});

test('negative or missing timings and hot replays fail even without enforcement', () => {
  for (const patch of [{ afterCAS: -1 }, { animation: undefined }, { cold: NaN }, { hotReplay: 1 }]) {
    const rows = samples();
    Object.assign(rows[5], patch);
    assert.throws(() => validateSpeed(rows, false), /duration|replay/);
  }
});

test('median, tail, growth, frame and cold thresholds fail independently', () => {
  for (const [field, value, count, reason] of [
    ['hot', 26, 30, /hot threshold/], ['hot', 51, 2, /hot threshold/], ['hot', 31, 2, /depth threshold/],
    ['interactive', 101, 2, /interactive threshold/], ['cold', 2001, 2, /cold threshold/],
  ]) {
    const rows = samples();
    for (const r of rows.slice(-count)) r[field] = value;
    assert.throws(() => validateSpeed(rows), reason);
  }
});
