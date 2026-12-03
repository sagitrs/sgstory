import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const packageJsonUrl = new URL('../../package.json', import.meta.url);

test('Node.js major version is at least 22', () => {
  const major = Number.parseInt(process.versions.node.split('.')[0], 10);
  assert.ok(Number.isInteger(major), `Unparseable Node.js version: ${process.versions.node}`);
  assert.ok(major >= 22, `Node.js >= 22 is required, found ${process.versions.node}`);
});

test('package.json declares a dependency-free ES-module 0.2.0 development package', async () => {
  const pkg = JSON.parse(await readFile(packageJsonUrl, 'utf8'));
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.version, '0.2.0-dev');
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
  assert.deepEqual(Object.keys(pkg.devDependencies ?? {}), []);
});
