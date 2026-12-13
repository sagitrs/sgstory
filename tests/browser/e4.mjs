import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, realpath, writeFile, appendFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { openChromium } from './chromium.mjs';
import { portalOrigin, watch } from '../fixtures/portal-origin.mjs';
import { releaseOrigin } from '../fixtures/release-origin.mjs';
import * as measure from '../fixtures/e4-measure.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const groups = ['navigation', 'sandbox', 'legacy', 'rails', 'cold', 'switch', 'offline', 'idle'];
const fast = ['navigation', 'sandbox', 'legacy', 'switch', 'idle'];
const photographers = ['navigation', 'navigation', 'navigation', 'sandbox', 'legacy', 'legacy',
  'rails', 'switch', 'offline', 'offline'];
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

// Stable numeric IDs across individual groups and all. Shards are zero-based.
// Each module exports async run(h, opts) and owns its browser(s) and origin(s).
// In audit mode run must await h.capture(page, opts.frame, metadata) exactly once.
export function schedule(caseId) {
  assert.ok([...groups, 'fast', 'all', 'audit'].includes(caseId), 'Unknown --case ' + caseId);
  const names = caseId === 'all' ? groups : caseId === 'fast' ? fast : caseId === 'audit' ? [] : [caseId];
  const cases = names.flatMap(group => ['/', '/sgstory/'].map((prefix, i) => ({
    id: group + prefix, ordinal: groups.indexOf(group) * 2 + i, group, prefix, fast: caseId === 'fast',
  })));
  if (caseId === 'all' || caseId === 'audit') {
    for (const [i, frame] of measure.frames.entries()) {
      cases.push({ id: measure.candidatePNGs[i], ordinal: groups.length * 2 + i,
        group: photographers[Number(frame.id.slice(0, 2)) - 1], prefix: '/', frame });
    }
  }
  return cases;
}

async function load(group) {
  const url = new URL(`./e4-${group}.mjs`, import.meta.url);
  try {
    const mod = await import(url);
    assert.equal(typeof mod.run, 'function', `${url.pathname} must export run(h, opts)`);
    return mod.run;
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && error.url === url.href)
      throw new Error('Missing Wave 1 module tests/browser/e4-' + group + '.mjs');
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
  let out;
  try {
    const cases = schedule(caseId);
    const [i, n] = shard.split('/').map(Number);
    assert.ok(/^\d+\/\d+$/.test(shard) && Number.isSafeInteger(n) && i < n, 'Invalid --shard=i/n (0 <= i < n)');
    assert.ok(/^[1-9]\d*$/.test(runs) && Number.isSafeInteger(+runs), 'Invalid --runs');
    const selected = cases.filter(c => c.ordinal % n === i);
    summary.expected = selected.length;
    summary.skipped = cases.length - selected.length;
    out = await output(values.out);
    assert.ok(selected.length, 'Empty shard ' + shard);
    const identity = pin();
    const [candidateSha, tree, dirty] = identity;
    const log = data => appendFile(join(out, 'cases.jsonl'), JSON.stringify(data) + '\n');
    const h = { ...measure, portalOrigin, releaseOrigin, watch, openChromium,
      binary: process.env.CHROMIUM_BIN ?? 'chromium', out, candidateSha, tree, shard, log };
    const modules = new Map();
    for (const { group } of selected) {
      if (!modules.has(group)) modules.set(group, await load(group));
    }
    const { root, a, b, next } = values;
    if (root) h.buildId = await releaseId(root);
    if (a) h.aBuildId = await releaseId(a);
    if (b) h.bBuildId = await releaseId(b);
    if (selected.some(c => !c.fast && !c.frame && ['switch', 'offline'].includes(c.group)))
      assert.ok(a && b && h.aBuildId !== h.bBuildId, 'switch/offline require distinct --a and --b');
    if (selected.some(c => c.frame)) {
      assert.equal(dirty, '', 'audit requires a clean tree');
      assert.ok(root && next, 'audit requires --root and --next');
      assert.ok(h.buildId.startsWith(candidateSha + '-'), 'audit root is not the current commit');
      h.nextBuildId = await releaseId(next);
      assert.notEqual(h.buildId, h.nextBuildId, 'expected distinct current and next builds');
      Object.assign(h, measure.evidence(h));
    }
    for (const item of selected) {
      const { id, group, frame } = item;
      const opts = { caseId, root, a, b, next, runs: +runs, ...item, fast: !!item.fast, audit: !!frame };
      const began = performance.now();
      const row = { id, group, shard, candidateSha, tree, buildId: h.buildId, nextBuildId: h.nextBuildId,
        aBuildId: h.aBuildId, bBuildId: h.bBuildId };
      summary.run++;
      try {
        const before = h.records?.length;
        row.result = await modules.get(group)(h, opts);
        if (frame) {
          assert.equal(h.records.length, before + 1, 'expected one PNG for ' + id);
          const record = h.records.at(-1);
          assert.equal([record.locale, record.size, record.id].join('/'),
            [frame.locale, frame.width + 'x' + frame.height, frame.id].join('/'));
        }
      } catch (error) {
        row.error = error.stack ?? String(error);
        row.rerun = ['node', 'tests/browser/e4.mjs', '--case=' + (frame ? 'audit' : item.fast ? 'fast' : group),
          '--shard=' + shard, '--runs=' + runs, ...['root', 'a', 'b', 'next'].flatMap(k =>
            values[k] ? ['--' + k, values[k]] : []), '--out', out + '-retry-' + item.ordinal];
        summary.errors++;
        console.error(id, row.error);
      } finally {
        await log({ ...row, durationMs: performance.now() - began });
      }
    }
    assert.deepEqual(pin(), identity, 'candidate changed during run');
    if (caseId === 'fast') assert.ok(performance.now() - start <= 180000, 'fast exceeded 180s');
  } catch (error) {
    summary.errors++;
    summary.skipped += summary.expected - summary.run;
    console.error(error.message);
    if (out) await appendFile(join(out, 'cases.jsonl'), JSON.stringify({ error: error.stack }) + '\n');
  } finally {
    console.log(JSON.stringify(summary));
    if (out) await writeFile(join(out, 'summary.json'), JSON.stringify({ ...summary,
      durationMs: performance.now() - start }, null, 2) + '\n');
  }
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const summary = await main();
  if (summary.errors) process.exitCode = 1;
}
