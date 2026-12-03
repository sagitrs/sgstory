import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { hostname, userInfo } from 'node:os';
import { lstat, mkdir, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const repo = await realpath(fileURLToPath(new URL('../../', import.meta.url)));
export const exec = (command, args, options = {}) => execFileSync(command, args, {
  cwd: repo, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, ...options,
});
export const git = (...args) => exec('git', args).trim();
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const clean = () => assert.equal(git('status', '--porcelain=v1', '--untracked-files=all'), '', 'candidate checkout must be clean');
export const identity = () => ({ sha: git('rev-parse', 'HEAD'), tree: git('rev-parse', 'HEAD^{tree}'),
  utc: new Date().toISOString(), verifier: `${userInfo().username}@${hostname()}`, node: process.version,
  argv: process.argv.slice(1) });
export const binary = process.env.CHROMIUM_BIN ?? 'chromium';
export const chromiumVersion = () => exec(binary, ['--version']).trim();

function outside(path) {
  const rel = relative(repo, path);
  assert.ok(isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`), `Evidence must be outside the checkout: ${path}`);
}

// Resolve the existing prefix before mkdir. A symlink to the checkout with a
// nonexistent suffix must fail before creating anything there.
async function canonical(path) {
  try {
    await lstat(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return join(await canonical(dirname(path)), basename(path));
  }
  return realpath(path);
}

export async function evidenceDir({ empty = false } = {}) {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  assert.ok(values.out, 'Usage: pass --out <external-directory>');
  const path = resolve(values.out);
  outside(path);
  const physical = await canonical(path);
  outside(physical);
  await mkdir(physical, { recursive: true, mode: 0o700 });
  if (empty) assert.deepEqual(await readdir(physical), [], 'Use an empty evidence directory (keep older receipts)');
  return physical;
}

export const writeEvidence = (out, file, content) => writeFile(join(out, file), content, { flag: 'wx' });
export const writeJson = (out, file, data) => writeEvidence(out, file, `${JSON.stringify(data, null, 2)}\n`);
