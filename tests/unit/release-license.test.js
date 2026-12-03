import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { requireReleaseLicense } from '../../tools/release/build-and-verify-g6.mjs';

test('G6 requires the reviewed LICENSE at the tracked archive root', () => {
  const reviewed = readFileSync(new URL('../../LICENSE', import.meta.url));
  const readBlob = path => {
    assert.equal(path, 'LICENSE');
    return reviewed;
  };
  assert.doesNotThrow(() => requireReleaseLicense(['LICENSE', 'index.html'], readBlob));
  assert.throws(() => requireReleaseLicense(['assets/LICENSE', 'index.html'], readBlob), /exactly one tracked regular root LICENSE/);
  assert.throws(() => requireReleaseLicense(['LICENSE', 'LICENSE'], readBlob), /exactly one tracked regular root LICENSE/);
  assert.throws(() => requireReleaseLicense(['LICENSE'], () => Buffer.concat([reviewed, Buffer.from('\n')])),
    /differs from the reviewed distribution terms/);
});
