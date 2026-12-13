import assert from 'node:assert/strict';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { validateBuildId, validateManifest, validateRelease } from '../../src/ui/release-schema.js';
import { createVersionProbe, decodeJson, deploymentRoot, fetchEntity } from '../../src/ui/version-probe.js';
import { audit, pointers, probes, sha, verifyResponses } from './audit.mjs';
import { build } from './build.mjs';
import { compose, retainPath } from './compose.mjs';
import { ROOT } from './sources.mjs';

const fullAudit = root => audit({ root, prefixes: ['/', '/sgstory/'], all: true });
const digest = /^[a-f0-9]{64}$/;
const read = path => readFileSync(path, 'utf8');

export function validateInputs({ phase, commit, expectedCurrent, historyIndexSha256, targetBuildId,
  legacySnapshot, historyArtifactRunId }, history) {
  assert(['stage', 'promote'].includes(phase), 'invalid phase');
  assert(typeof commit === 'string' && /^[a-f0-9]{40}$/.test(commit), 'invalid commit');
  const initial = expectedCurrent === 'initial' || expectedCurrent === '';
  if (initial) {
    assert(phase === 'stage' && legacySnapshot && ['initial', ''].includes(historyIndexSha256)
      && !historyArtifactRunId, 'bootstrap requires empty history and legacy snapshot');
  } else {
    validateBuildId(expectedCurrent);
    assert(!legacySnapshot && typeof historyIndexSha256 === 'string' && digest.test(historyIndexSha256),
      'invalid history inputs');
    if (historyArtifactRunId !== undefined) {
      assert(typeof historyArtifactRunId === 'string' && /^[0-9]+$/.test(historyArtifactRunId), 'invalid run ID');
    }
  }
  if (phase === 'promote') {
    validateBuildId(targetBuildId);
    assert.equal(targetBuildId.slice(0, 40), commit, 'target commit mismatch');
  } else assert(targetBuildId === undefined || targetBuildId === '', 'unexpected stage target');
  if (history) {
    assert.equal(history.current, initial ? null : expectedCurrent, 'stale current');
    assert.equal(history.retainSha256, initial ? null : historyIndexSha256, 'history digest mismatch');
    if (phase === 'promote') assert(history.builds.some(b => b.id === targetBuildId), 'unknown target');
  }
  return initial;
}

function loadHistory(root, inputs) {
  const initial = validateInputs(inputs);
  assert(lstatSync(root).isDirectory(), 'invalid history');
  if (initial) {
    assert(!readdirSync(root).length && !existsSync(resolve(root) + '.meta'), 'nonempty bootstrap');
    return { current: null, builds: [], files: {}, records: [] };
  }
  const index = retainPath(root);
  assert(lstatSync(dirname(index)).isDirectory() && lstatSync(index).isFile(), 'invalid index');
  const bytes = readFileSync(index);
  assert.equal(sha(bytes), inputs.historyIndexSha256, 'history digest mismatch');
  const site = fullAudit(root);
  assert(Object.keys(site.files).some(path => path.startsWith('src/')), 'missing legacy snapshot');
  validateInputs(inputs, { ...site, retainSha256: sha(bytes) });
  const records = JSON.parse(bytes);
  assert(Array.isArray(records) && records.length === site.builds.length, 'incomplete history');
  for (const build of site.builds) {
    const folder = join(dirname(index), build.id);
    assert(lstatSync(folder).isDirectory() && lstatSync(join(folder, 'metafile.json')).isFile(), 'invalid metadata');
    const record = records.find(r => r.id === build.id);
    assert(record && Object.keys(build).every(k => record[k] === build[k]) &&
      record.metafileSha256 === site.metafiles[build.id], 'changed archive');
  }
  const current = records.find(record => record.id === site.current);
  assert.equal(current.rootManifest, readFileSync(join(root, 'manifest.webmanifest')).toString('base64'),
    'changed root manifest');
  return { ...site, records };
}

function external(path) {
  let parent = resolve(path);
  while (!existsSync(parent)) parent = dirname(parent);
  return resolve(realpathSync(parent), relative(parent, resolve(path)));
}

function destinations({ out, report = join(resolve(out) + '.meta', 'publish-report.json'), source = ROOT }, keep) {
  const site = external(out), file = external(report);
  for (const root of [realpathSync(ROOT), realpathSync(source), realpathSync(keep), realpathSync(keep) + '.meta']) {
    for (const path of [site, file]) assert(path !== root && !path.startsWith(root + sep), 'output must be external');
  }
  assert(file !== site && !file.startsWith(site + sep), 'report must be outside site');
  assert(!existsSync(site) || (lstatSync(site).isDirectory() && !readdirSync(site).length), 'nonempty output');
  assert(!existsSync(site + '.meta') && !existsSync(file), 'existing metadata or report');
  return { out: site, report: file };
}

function copy(from, to) {
  assert(lstatSync(from).isFile(), 'expected regular file');
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

function preserveMetadata(from, out, builds) {
  for (const { id } of builds) {
    for (const name of ['graph.json', 'provenance.json', 'metafile.json']) {
      const file = join(resolve(from) + '.meta', id, name);
      if (existsSync(file)) copy(file, join(out + '.meta', id, name));
    }
  }
}

async function finish({ phase, commit, buildId, prior, out, report, doubleBuildIdentical = null }) {
  const result = fullAudit(out);
  const { current, siteSha256, builds, files } = result;
  assert.equal(current, phase === 'stage' && prior.current ? prior.current : buildId);
  for (const [path, info] of Object.entries(prior.files)) {
    if (phase === 'stage' || !pointers.includes(path)) assert.deepEqual(files[path], info, path);
  }
  await verifyResponses(out, result);
  const data = { phase, commit, buildId, current, previousCurrent: prior.current, siteSha256,
    retainSha256: sha(readFileSync(retainPath(out))), builds, verifiedFiles: Object.keys(files).length,
    doubleBuildIdentical };
  mkdirSync(dirname(report), { recursive: true });
  writeFileSync(report, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  return data;
}

function hashes(root) {
  return readdirSync(root, { recursive: true }).sort().filter(path => !lstatSync(join(root, path)).isDirectory())
    .map(path => [path, sha(readFileSync(join(root, path)))]);
}

export async function stage(options) {
  const { commit, source, keep, legacySnapshot, doubleBuild = true } = options;
  const prior = loadHistory(keep, { ...options, phase: 'stage' });
  const { out, report } = destinations(options, keep);
  const temp = mkdtempSync(join(tmpdir(), 'sgstory-stage-'));
  try {
    const next = join(temp, 'next');
    const { buildId } = await build({ commit, source, out: next });
    if (doubleBuild) {
      const repeat = join(temp, 'repeat');
      await build({ commit, source, out: repeat });
      for (const suffix of ['', '.meta']) assert.deepEqual(hashes(next + suffix), hashes(repeat + suffix));
    }
    compose({ keep, next, current: prior.current ?? buildId, out, legacySnapshot });
    preserveMetadata(keep, out, prior.builds);
    for (const name of ['graph.json', 'provenance.json']) {
      copy(join(next + '.meta', name), join(out + '.meta', buildId, name));
    }
    return await finish({ phase: 'stage', commit, buildId, prior, out, report, doubleBuildIdentical: doubleBuild || null });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export async function promote(options) {
  const { staged, targetBuildId: buildId, commit = buildId?.slice(0, 40) } = options;
  const prior = loadHistory(staged, { ...options, phase: 'promote', commit });
  const { out, report } = destinations(options, staged);
  // compose accepts only a single incoming release. Reuse its saved root manifest
  // and derive the aliases directly, leaving the signed index byte-for-byte intact.
  for (const path of Object.keys(prior.files)) {
    if (!pointers.includes(path)) copy(join(staged, path), join(out, path));
  }
  for (const path of pointers) {
    const dest = join(out, path);
    if (path === 'manifest.webmanifest') {
      const record = prior.records.find(r => r.id === buildId);
      writeFileSync(dest, Buffer.from(record.rootManifest, 'base64'));
    } else {
      const alias = path === 'sw.js' ? 'worker.js' : probes.includes(path) ? 'version.json' : path;
      copy(join(staged, 'r', buildId, alias), dest);
    }
  }
  copy(retainPath(staged), retainPath(out));
  preserveMetadata(staged, out, prior.builds);
  return finish({ phase: 'promote', commit, buildId, prior, out, report });
}

// The audit report is the independent, local reference for all network bytes.
export async function verifyLive({ baseUrl, expectedCurrent, stagedBuildId, manifest, timeoutMs = 5000 }) {
  assert(Number.isSafeInteger(timeoutMs) && timeoutMs > 0, 'invalid timeout');
  const base = deploymentRoot(baseUrl.endsWith('/') ? baseUrl : baseUrl + '/');
  validateBuildId(expectedCurrent);
  validateBuildId(stagedBuildId);
  assert.equal(manifest.current, expectedCurrent);
  const { files } = manifest;
  async function get(path) {
    const expected = files[path];
    assert(expected, 'missing local reference ' + path);
    const bytes = await fetchEntity(base + path, { timeout: timeoutMs });
    assert.equal(bytes.byteLength, expected.bytes, path);
    assert.equal(sha(Buffer.from(bytes)), expected.sha256, path);
    return bytes;
  }
  const pin = validateRelease(decodeJson(await get('r/' + stagedBuildId + '/version.json')), stagedBuildId);
  const raw = await get(pin.manifestUrl);
  assert.equal(sha(Buffer.from(raw)), pin.manifestSha256);
  const graph = validateManifest(decodeJson(raw), stagedBuildId);
  for (const { url, sha256, bytes } of Object.values(graph.assets)) {
    assert(files[url]?.sha256 === sha256 && files[url].bytes === bytes, url);
    await get(url);
  }
  for (const path of pointers) if (!probes.includes(path) && path !== 'version.json') await get(path);
  const root = validateRelease(decodeJson(await get('version.json')), expectedCurrent);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname);
  const probe = createVersionProbe({ base, mode: local ? 'local' : 'pages' });
  assert.deepEqual(await probe(), root, 'fresh probe disagrees with root');
  return { current: expectedCurrent, stagedBuildId, assets: Object.keys(graph.assets).length };
}

if (import.meta.main) {
  const [phase, ...args] = process.argv.slice(2);
  const flags = {
    stage: 'commit source keep expected-current history-index-sha256 legacy-snapshot out report',
    promote: 'commit staged expected-current history-index-sha256 target-build-id out report',
    'verify-live': 'base-url expected-current staged-build-id manifest timeout-ms',
  };
  assert(Object.hasOwn(flags, phase), 'expected stage, promote or verify-live');
  const { values } = parseArgs({ args, options: Object.fromEntries(flags[phase].split(' ').map(k => [k, { type: 'string' }])) });
  const options = Object.fromEntries(Object.entries(values).map(([k, v]) => [k.replace(/-(.)/g, (_, c) => c.toUpperCase()), v]));
  if (phase === 'verify-live') {
    options.manifest = JSON.parse(read(options.manifest));
    if (options.timeoutMs !== undefined) options.timeoutMs = Number(options.timeoutMs);
  }
  console.log(JSON.stringify(await ({ stage, promote, 'verify-live': verifyLive })[phase](options)));
}
