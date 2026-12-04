import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const repo = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const { values } = parseArgs({ options: { out: { type: 'string' }, 'dry-run': { type: 'boolean' } } });
assert.ok(values.out, 'Usage: node tools/ci/run-daily.mjs --out <new-external-directory> [--dry-run]');

function requireExternal(path) {
  const rel = relative(repo, path);
  assert.ok(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel),
    `Output directory must be outside the checkout: ${path}`);
}

const requested = resolve(values.out);
requireExternal(requested);
// Resolve the existing parent before creating anything, and reject reuse,
// including a leaf symlink. The runner owns only this new output directory.
const out = join(realpathSync(dirname(requested)), basename(requested));
requireExternal(out);
assert.ok(!lstatSync(out, { throwIfNoEntry: false }), `Output directory already exists: ${out}`);

const browser = 'tests/browser';
const helperOnly = new Set(['chromium', 'rc-input', 'r3-races']);
const flagOut = new Set(['journeys', 'gestures']);
const positionalOut = new Set(['compat', 'combat-impact', 'energy', 'inspector', 'kiln', 'outcome', 'proportions', 'settings']);
const suites = readdirSync(join(repo, browser))
  .filter(file => file.endsWith('.mjs'))
  .map(file => basename(file, '.mjs'))
  .filter(name => !helperOnly.has(name))
  .sort();
for (const name of [...flagOut, ...positionalOut]) {
  assert.ok(suites.includes(name), `Missing expected browser suite: ${name}`);
}

const commands = [
  { name: 'unit', argv: ['npm', 'test'] },
  { name: 'daily-reporter', argv: ['python3', '-I', '-B', 'tools/ci/test-report-daily-failure.py'] },
  { name: 'g2', dir: join(out, 'g2'), argv: [process.execPath, 'tools/release/verify-g2.mjs', '--out', join(out, 'g2')] },
  ...suites.map(name => {
    const argv = [process.execPath, `${browser}/${name}.mjs`];
    if (!flagOut.has(name) && !positionalOut.has(name)) return { name, argv };
    const dir = join(out, name);
    if (flagOut.has(name)) argv.push('--out');
    argv.push(dir);
    return { name, argv, dir };
  }),
];

if (values['dry-run']) {
  console.log(JSON.stringify(commands.map(({ argv }) => argv), null, 2));
} else {
  mkdirSync(out, { mode: 0o700 });
  console.log(`Daily outputs: ${out}`);
  const failures = [];
  const options = { cwd: repo, env: { ...process.env, TMPDIR: out }, stdio: 'inherit' };
  for (const { name, argv: [command, ...args], dir } of commands) {
    if (dir) mkdirSync(dir);
    console.log(`\n=== ${name} ===`);
    const { status, signal, error } = spawnSync(command, args, options);
    if (status !== 0) {
      failures.push(name);
      console.error(`${name} failed: ${error?.message ?? signal ?? `exit ${status}`}`);
    }
  }
  if (failures.length) {
    console.error(`Failed daily checks: ${failures.join(', ')}`);
    process.exitCode = 1;
  }
}
