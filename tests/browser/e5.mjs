import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, realpath, writeFile, appendFile } from 'node:fs/promises';
import { cpus, release, platform } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import * as driver from '../fixtures/e5-driver.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const groups = ['driver', 'lobby', 'mining', 'parity', 'codecs', 'retry', 'release', 'story', 'plates'];
// B1–B5 each run their fast path, including old saves, deployment and write rejection.
const fast = ['lobby', 'mining', 'parity', 'codecs', 'retry'];
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
const pin = () => [git('rev-parse', 'HEAD'), git('rev-parse', 'HEAD^{tree}'), git('status', '--short')];

async function output(dir) {
  assert.ok(dir, '--out <external empty directory> required');
  const target = resolve(dir);
  const outside = path => assert.ok(relative(repo, path).startsWith('..' + sep), '--out must be external');
  outside(target);
  // Check existing ancestors before mkdir, including a symlink to the checkout.
  let parent = target;
  for (;;) {
    try {
      outside(resolve(await realpath(parent), relative(parent, target)));
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      parent = dirname(parent);
    }
  }
  await mkdir(target, { recursive: true });
  const out = await realpath(target);
  outside(out);
  assert.deepEqual(await readdir(out), [], '--out must be empty');
  return out;
}

// Ordinals never depend on which subset was requested. Shards are zero-based.
export function schedule(caseId) {
  assert.ok([...groups, 'fast', 'all'].includes(caseId), 'Unknown --case ' + caseId);
  const names = caseId === 'all' ? groups.filter(name => name !== 'plates') : caseId === 'fast' ? fast : [caseId];
  return names.flatMap(group => driver.prefixes.map((prefix, i) => ({
    id: group + prefix, ordinal: groups.indexOf(group) * 2 + i, group, prefix, fast: caseId === 'fast',
  })));
}

export function select(caseId, shard) {
  const [i, n] = shard.split('/').map(Number);
  assert.ok(/^\d+\/\d+$/.test(shard) && Number.isSafeInteger(n) && i < n, 'Invalid --shard=i/n (0 <= i < n)');
  const selected = schedule(caseId).filter(c => c.ordinal % n === i);
  assert.ok(selected.length, 'Empty shard ' + shard);
  return selected;
}

async function load(group) {
  if (group === 'driver') return driver.selfTest;
  const url = new URL(`./e5-${group}.mjs`, import.meta.url);
  try {
    const mod = await import(url);
    assert.equal(typeof mod.run, 'function', `${url.pathname} must export run(h, opts)`);
    return mod.run;
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && error.url === url.href)
      throw new Error('Unavailable E5 case module tests/browser/e5-' + group + '.mjs');
    throw error;
  }
}

async function releaseId(root) {
  const pointer = JSON.parse(await readFile(join(root, 'version.json'), 'utf8'));
  assert.equal(pointer.schema, 'release/1');
  assert.match(pointer.buildId, /^[a-f0-9]{40}-[a-f0-9]{64}$/);
  return pointer.buildId;
}

export async function main(args = process.argv.slice(2)) {
  const { values } = parseArgs({ args, options: Object.fromEntries(
    ['case', 'out', 'root', 'a', 'b', 'next', 'shard', 'runs'].map(key => [key, { type: 'string' }])) });
  const { case: caseId = null, shard = '0/1', runs = '10' } = values;
  const summary = { caseId, shard, expected: 0, run: 0, skipped: 0, errors: 0 };
  const start = performance.now();
  let out, environment;
  try {
    out = await output(values.out);
    const selected = select(caseId, shard);
    assert.ok(/^[1-9]\d*$/.test(runs) && Number.isSafeInteger(+runs), 'Invalid --runs');
    summary.expected = selected.length;
    const identity = pin();
    const [candidateSha, tree] = identity;
    const log = data => appendFile(join(out, 'cases.jsonl'), JSON.stringify(data) + '\n');
    const h = { ...driver, schedule, select, binary: driver.chromeBinary(), out, candidateSha, tree, shard, log };
    environment = { node: process.version, chrome: h.binary, dpr: 1,
      os: [platform(), release()], cpu: cpus()[0]?.model, fontconfig: process.env.FONTCONFIG_FILE ?? null,
      fonts: ['zh-CN', 'en'].map(locale => execFileSync('fc-match', ['sans-serif:lang=' + locale],
        { encoding: 'utf8' }).trim()) };
    const modules = new Map();
    for (const { group } of selected) {
      if (!modules.has(group)) modules.set(group, await load(group));
    }
    const { root, a, b, next } = values;
    if (root) h.buildId = await releaseId(root);
    if (a) h.aBuildId = await releaseId(a);
    if (b) h.bBuildId = await releaseId(b);
    if (next) h.nextBuildId = await releaseId(next);
    if (caseId === 'all' && selected.some(item => item.group === 'release')) {
      assert.ok(root && a && b && next, 'all requires --root --a --b --next');
      assert.notEqual(h.aBuildId, h.bBuildId);
      assert.notEqual(h.buildId, h.nextBuildId);
    }
    for (const item of selected) {
      const { id, group } = item;
      const opts = { caseId, root, a, b, next, runs: +runs, ...item };
      const began = performance.now();
      const row = { ...item, shard, candidateSha, tree, buildId: h.buildId, nextBuildId: h.nextBuildId,
        aBuildId: h.aBuildId, bBuildId: h.bBuildId };
      summary.run++;
      try {
        row.result = await modules.get(group)(h, opts);
        assert.ok(!row.result?.skipped && !row.result?.errors, 'case reported skips or errors');
        if (row.result?.expected !== undefined) assert.equal(row.result.run, row.result.expected);
      } catch (error) {
        row.error = error.stack ?? String(error);
        row.rerun = ['node', 'tests/browser/e5.mjs', '--case=' + (item.fast ? 'fast' : group),
          '--shard=' + shard, '--runs=' + runs, ...['root', 'a', 'b', 'next'].flatMap(k =>
            values[k] ? ['--' + k, values[k]] : []), '--out', out + '-retry-' + item.ordinal];
        summary.errors++;
        console.error(id, row.error);
      } finally {
        await log({ ...row, durationMs: performance.now() - began });
      }
    }
    assert.equal(summary.run, summary.expected);
    assert.deepEqual(pin(), identity, 'candidate changed during run');
    if (caseId === 'fast') assert.ok(performance.now() - start <= 180000, 'fast exceeded 180s');
  } catch (error) {
    summary.errors++;
    summary.skipped += summary.expected - summary.run;
    console.error(error.message);
    if (out) await appendFile(join(out, 'cases.jsonl'), JSON.stringify({ error: error.stack }) + '\n');
  } finally {
    console.log(JSON.stringify(summary));
    if (out) await writeFile(join(out, 'summary.json'), JSON.stringify({ ...summary, environment,
      durationMs: performance.now() - start }, null, 2) + '\n');
  }
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const summary = await main();
  if (summary.errors) process.exitCode = 1;
}
