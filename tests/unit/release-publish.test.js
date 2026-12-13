import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createStaticServer } from '../../tools/serve.mjs';
import { ROOT } from '../../tools/experience/sources.mjs';
import { audit, pointers, sha } from '../../tools/experience/audit.mjs';
import { retainPath } from '../../tools/experience/compose.mjs';
import { validateInputs, stage, promote, verifyLive } from '../../tools/experience/publish.mjs';

const commit = 'a'.repeat(40), digest = 'b'.repeat(64), id = commit + '-' + digest;
const promotion = { phase: 'promote', commit, targetBuildId: id, expectedCurrent: id,
  historyIndexSha256: digest, historyArtifactRunId: '123' };
const initial = { phase: 'stage', commit, expectedCurrent: 'initial', historyIndexSha256: 'initial',
  legacySnapshot: 'legacy' };
const legacyCommit = '6f556a8e7f7e915f91d8dcd21c3c2da411babde1';
const workflow = readFileSync(join(ROOT, '.github/workflows/pages.yml'), 'utf8');

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'release-publish-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return name => join(dir, name);
}

test('strict release IDs, phases, run IDs and digests', () => {
  assert.equal(validateInputs(promotion), false);
  for (const [field, bad] of Object.entries({
    phase: ['rollback', 'push', 'stage'], commit: ['main', 'a'.repeat(39), commit.toUpperCase(), commit + '\n'],
    targetBuildId: ['', undefined, '../' + id, 'b' + id.slice(1), id + '/..'],
    expectedCurrent: [null, 'initial', '', id.toUpperCase()], historyIndexSha256: ['initial', digest + '0', digest.slice(1)],
    historyArtifactRunId: ['-1', '1e3', '1;echo', '', 123],
  })) for (const value of bad) assert.throws(() => validateInputs({ ...promotion, [field]: value }));
});

test('history gates reject stale inputs and unretained targets', () => {
  const history = { current: id, retainSha256: digest, builds: [{ id }] };
  validateInputs(promotion, history);
  for (const delta of [{ current: null }, { retainSha256: '0'.repeat(64) }, { builds: [] }]) {
    assert.throws(() => validateInputs(promotion, { ...history, ...delta }));
  }
});

test('bootstrap requires legacy bytes and an entirely empty history', async t => {
  const path = workspace(t);
  assert(validateInputs(initial));
  assert(validateInputs({ ...initial, expectedCurrent: '', historyIndexSha256: '' }));
  for (const delta of [{ legacySnapshot: undefined }, { historyIndexSha256: digest }, { historyArtifactRunId: '1' }]) {
    assert.throws(() => validateInputs({ ...initial, ...delta }));
  }
  mkdirSync(path('keep'));
  writeFileSync(path('keep/lost'), 'unexpected');
  await assert.rejects(stage({ ...initial, keep: path('keep'), out: path('site') }), /nonempty bootstrap/);
  await assert.rejects(verifyLive({ baseUrl: 'https://example.org/../wrong/', expectedCurrent: id, stagedBuildId: id }));
});

test('manual protected main only, serialized jobs with exact grants', () => {
  assert.deepEqual(workflow.split('concurrency:')[0].split('on:\n')[1].split('\n').filter(line => /^  \w/.test(line)), ['  workflow_dispatch:']);
  assert.match(workflow, /options: \[stage, promote\]/);
  assert.match(workflow, /concurrency:\n  group: pages-release-publish\n  cancel-in-progress: false/);
  assert.match(workflow, /^permissions: \{\}$/m);
  assert.deepEqual([...workflow.matchAll(/^    permissions:\n((?:      [\w-]+: \w+\n)+)/gm)].map(m => m[1].trim()),
    ['contents: read\n      actions: read', 'contents: read\n      pages: write\n      id-token: write']);
  assert.equal(workflow.match(/^    runs-on: ubuntu-latest$/gm).length, 2);
  const [build, deploy] = workflow.split('\n  deploy:\n');
  assert.match(build, /^    timeout-minutes: 20$/m);
  assert.match(deploy, /^    timeout-minutes: 15$/m);
  assert.doesNotMatch(workflow, /self-hosted|ci13600|pull-requests|gh release/);
  assert.match(workflow, /github.ref == 'refs\/heads\/main' && github.ref_protected/);
  assert.match(workflow, /deploy:\n    needs: build[\s\S]+name: github-pages/);
});

test('official action pins, safe checkout and build gates precede site upload', () => {
  const pins = new Map([
    ['checkout', '3d3c42e5aac5ba805825da76410c181273ba90b1'],
    ['setup-node', '8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce'],
    ['configure-pages', '45bfe0192ca1faeb007ade9deae92b16b8254a0d'],
    ['upload-pages-artifact', 'fc324d3547104276b827a68afc52ff2a11cc49c9'],
    ['deploy-pages', '368f82528645a54fb793d4d04e342629a3f51346'],
    ['upload-artifact', 'cf430e030ddbb5b0abf93d22962f4752f3646cd9'],
    ['download-artifact', '9000827ccba6bdab643e8b6fd33ac0654aef8333'],
  ]);
  const seen = new Set();
  for (const [, ref] of workflow.matchAll(/uses: (\S+)/g)) {
    const [, name, hash] = /^actions\/([\w-]+)@([a-f0-9]{40})$/.exec(ref);
    assert.equal(hash, pins.get(name));
    seen.add(name);
  }
  assert.deepEqual(seen, new Set(pins.keys()));
  assert.equal(workflow.match(/persist-credentials: false/g).length, 2);
  for (const [, shell] of workflow.matchAll(/run: \|\n((?:          .*\n)+)/g)) assert(!shell.includes('${{'));
  const gate = workflow.split('uses: actions/upload-pages-artifact')[0];
  for (const check of ['git merge-base --is-ancestor "$INPUT_COMMIT" origin/main', 'git rev-parse HEAD',
    '.commit.verification.verified == true', 'test.yml/runs?branch=main&event=push', '22.22.1',
    sha(readFileSync(join(ROOT, 'tools/experience/package-lock.json'))), 'sha256sum -c -',
    'npm ci --prefix tools/experience --ignore-scripts', 'publish.mjs "$PHASE"',
    'audit.mjs --root "$archive/site" --all --prefix / --prefix /sgstory/']) assert(gate.includes(check), check);
  assert(gate.includes(`git archive ${legacyCommit} src assets |`));
  assert(workflow.includes(`gh api "repos/$GITHUB_REPOSITORY/pages/deployments/$GITHUB_SHA" > "$RUNNER_TEMP/status.json" 2>/dev/null || echo '{}' > "$RUNNER_TEMP/status.json"`));
  assert.match(workflow, /deploy-pages@[\s\S]+publish.mjs verify-live/);
});

if (existsSync(join(ROOT, 'tools/experience/node_modules/esbuild'))) {
  test('real double build, stage, live verification, promotion and rollback preserve all history', async t => {
    const path = workspace(t);
    const git = (...args) => execFileSync('git', args, { cwd: ROOT, maxBuffer: 128 * 1024 * 1024 });
    for (const dir of ['empty', 'legacy', 'variant']) mkdirSync(path(dir));
    function extract(dir, revision) {
      const options = { cwd: ROOT, env: { ...process.env, GIT_INDEX_FILE: path('index') } };
      execFileSync('git', ['read-tree', revision], options);
      execFileSync('git', ['checkout-index', '--all', '--prefix=' + path(dir) + '/'], options);
    }
    extract('legacy', legacyCommit);
    extract('variant', 'HEAD');
    const output = name => ({ out: path(name), report: path(name + '.json') });
    const a = await stage({ ...initial, commit: git('rev-parse', 'HEAD').toString().trim(),
      source: path('variant'), keep: path('empty'), legacySnapshot: path('legacy'), ...output('A') });
    const css = path('variant/src/ui/styles/main.css');
    writeFileSync(css, readFileSync(css, 'utf8') + '\nbody{--release-test:2}\n');
    const from = result => ({ expectedCurrent: result.current, historyIndexSha256: result.retainSha256 });
    const b = await stage({ commit, source: path('variant'), keep: path('A'), ...from(a), ...output('AB') });
    assert(a.doubleBuildIdentical && b.doubleBuildIdentical);
    assert.equal(b.current, a.buildId);
    assert.notEqual(b.buildId, a.buildId);
    const staged = audit({ root: path('AB'), all: true });
    const server = createStaticServer({ root: path('AB') });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.close(); server.closeAllConnections(); });
    const live = { baseUrl: 'http://127.0.0.1:' + server.address().port, expectedCurrent: a.buildId,
      stagedBuildId: b.buildId, manifest: staged };
    assert((await verifyLive(live)).assets > 100);
    const request = { staged: path('AB'), ...from(b), targetBuildId: b.buildId, ...output('B') };
    await assert.rejects(promote({ ...request, expectedCurrent: b.buildId }), /stale current/);
    await assert.rejects(promote({ ...request, historyIndexSha256: digest }), /history digest/);
    await assert.rejects(promote({ ...request, targetBuildId: id }), /unknown target/);
    await assert.rejects(promote({ ...request, report: path('B/report.json') }), /outside site/);
    const promoted = await promote(request);
    assert.equal(promoted.current, b.buildId);
    assert.equal(promoted.doubleBuildIdentical, null);
    const back = await promote({ staged: path('B'), ...from(promoted), targetBuildId: a.buildId, ...output('back') });
    assert.equal(back.siteSha256, b.siteSha256);
    assert.equal(back.current, a.buildId);
    assert.equal(back.builds.length, 2);
    assert.deepEqual(readFileSync(retainPath(path('back'))), readFileSync(retainPath(path('AB'))));
    for (const alias of pointers) assert.deepEqual(readFileSync(path('A/' + alias)), readFileSync(path('back/' + alias)));
    writeFileSync(path('AB/r/' + b.buildId + '/worker.js'), 'broken');
    await assert.rejects(verifyLive(live));
    await assert.rejects(promote({ ...request, ...output('broken') }), /hash or bytes/);
  });
}
