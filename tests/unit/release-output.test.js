import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync,
  truncateSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { ENTRIES, MEDIA, MODES, ROOT, TABLES, checkSourceMode, getSourceInventory,
  projectTavernTableCount, sourceAsset } from '../../tools/experience/sources.mjs';
import { audit, inventory, pointers, probes, sha } from '../../tools/experience/audit.mjs';
import { compose, retainPath } from '../../tools/experience/compose.mjs';
import { TAVERN_TABLES } from '../../src/worlds/tavern-tables.js';

const put = (file, bytes) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
};
function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'e4-output-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return (...parts) => join(dir, ...parts);
}
const idOf = letter => letter.repeat(40) + '-' + letter.repeat(64);
const A = idOf('a'), B = idOf('b');
const sri = text => 'sha256-' + Buffer.from(sha(text), 'hex').toString('base64');

// A cyclic static pair and a dynamic package. Re-sign after injecting faults so
// graph tests cannot accidentally pass on the outer manifest digest check.
function fixture(root, id = A, change = () => {}) {
  const dir = 'r/' + id + '/';
  const assets = {}, entries = {};
  function asset(key, url, text, imports = []) {
    put(join(root, url), text);
    assets[key] = { url, imports, bytes: Buffer.byteLength(text), sha256: sha(text) };
  }
  const js = 'import "./shared-123.js";export const next=()=>import("./lazy-123.js")';
  const shared = 'import "./main-123.js";', lazy = 'export default "桌' + id[0] + '"';
  const css = 'body{color:red}';
  asset('main', dir + 'js/main-123.js', js, ['shared', 'lazy']);
  asset('shared', dir + 'js/shared-123.js', shared, ['main']);
  asset('lazy', dir + 'js/lazy-123.js', lazy);
  asset('style', 'o/' + sha(css) + '.css', css);
  asset('worker', dir + 'worker.js', 'self.name="' + id + '"');
  asset('pwa', dir + 'manifest.webmanifest', '{"scope":"../../","start_url":"../../"}');
  put(join(root, 'manifest.webmanifest'), '{"scope":"./","start_url":"./"}');
  const integrity = Object.fromEntries([['main', js], ['shared', shared], ['lazy', lazy]]
    .map(([key, body]) => [assets[key].url, sri(body)]));
  for (const mode of MODES) {
    if (!ENTRIES.includes(mode)) {
      entries[mode] = { entry: 'lazy', critical: ['lazy'], optional: [] };
      continue;
    }
    const html = `<html data-key="${mode}" data-version="${dir}version.json">
      <link rel="stylesheet" href="${assets.style.url}" integrity="${sri(css)}">
      <link rel="manifest" href="${assets.pwa.url}">
      <script type="importmap">${JSON.stringify({ integrity })}</script>
      <script type="module" src="${assets.main.url}" integrity="${sri(js)}"></script></html>`;
    asset(mode, dir + mode + '.html', html, ['main', 'style', 'pwa', 'worker']);
    entries[mode] = { entry: mode, critical: [mode, 'main', 'shared', 'style', 'pwa'], optional: ['lazy', 'worker'] };
  }
  const graph = { schema: 'assets/1', buildId: id, entries, assets };
  change(graph, (key, transform) => {
    const { url, imports } = assets[key];
    asset(key, url, transform(readFileSync(join(root, url), 'utf8')), imports);
  });
  const body = JSON.stringify(graph), hash = sha(body);
  const manifestUrl = dir + 'assets.' + hash + '.json';
  put(join(root, manifestUrl), body);
  const version = JSON.stringify({ schema: 'release/1', buildId: id, manifestUrl, manifestSha256: hash });
  put(join(root, dir, 'version.json'), version);
  for (const name of [...probes, 'version.json']) put(join(root, name), version);
  for (const name of [...ENTRIES.map(k => k + '.html'), 'sw.js']) {
    put(join(root, name), readFileSync(join(root, dir, name === 'sw.js' ? 'worker.js' : name)));
  }
  const input = 'src/ui/mode-launcher.js';
  const outputs = Object.fromEntries(['main', 'shared', 'lazy'].map(key => [assets[key].url,
    { bytes: assets[key].bytes, inputs: { [input]: { bytesInOutput: assets[key].bytes } } }]));
  put(root + '.meta/metafile.json', JSON.stringify({ inputs: { [input]: { imports: [] } }, outputs }));
  return assets;
}

test('K source entrypoints, ledgers, modes, isolated count and orphan protection', t => {
  const data = checkSourceMode();
  assert.equal(data.assets.length, 134);
  assert(data.css.length >= 9);
  assert(data.entries.worlds.inlineStyles.length >= 1);
  assert.equal(projectTavernTableCount(), TAVERN_TABLES.length);
  assert.equal(Object.keys(TABLES).length, TAVERN_TABLES.length);
  for (const item of MEDIA) for (const mode of item.modes) assert.equal(sourceAsset(item.logicalId, mode), item.path);
  for (const bad of ['../', '%252e', '/', ' ', './assets/art/cards/unknown.webp']) {
    assert.throws(() => sourceAsset(bad, 'classic'), /unknown/);
  }
  assert.throws(() => sourceAsset('./assets/art/pantheon/tarot-back.webp', 'classic'));
  const path = workspace(t);
  cpSync(join(ROOT, 'assets'), path('assets'), { recursive: true });
  put(path('assets/art/new.webp'), 'unknown');
  assert.throws(() => getSourceInventory(path()), /orphan/);
});

test('stage, promote, rollback and signed history retain old closures and exact K paths', t => {
  const path = workspace(t);
  fixture(path('A'));
  fixture(path('B'), B);
  const stageOptions = { keep: path('A'), next: path('B'), current: A, out: path('stage') };
  // Prefer the locked tree even when running against later Wave 1 source changes.
  const baseline = 'eed98feebe973d5ee7fae1d0e4ba84cf91b33faf';
  let snapshot;
  try {
    snapshot = execFileSync('git', ['ls-tree', '-r', '--name-only', baseline, 'src', 'assets'], {
      cwd: ROOT, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    if (!/not a valid object|not a git repository|not a tree object/i.test(error.message)) throw error;
  }
  if (snapshot) {
    const files = snapshot.toString().trim().split('\n');
    const stream = execFileSync('git', ['cat-file', '--batch'], { cwd: ROOT, maxBuffer: 32 * 1024 * 1024,
      input: files.map(file => baseline + ':' + file + '\n').join('') });
    let offset = 0;
    for (const file of files) {
      const start = stream.indexOf(10, offset) + 1;
      const size = Number(stream.toString('ascii', offset, start).split(' ')[2]);
      put(path('K', file), stream.subarray(start, start + size));
      offset = start + size + 1;
    }
    stageOptions.legacySnapshot = path('K');
  } else {
    // Shallow CI exports have no K archive. Exercise the missing-snapshot refusal.
    assert.throws(() => compose({ ...stageOptions, legacySnapshot: path('missing') }), /ENOENT/);
  }
  const stage = compose(stageOptions);
  assert.equal(stage.builds.length, 2);
  if (snapshot) {
    assert.equal(stage.files['src/ui/app.js'].sha256, sha(readFileSync(path('K/src/ui/app.js'))));
  }
  assert(!existsSync(path('stage/retain.json')));
  assert(existsSync(retainPath(path('stage'))));
  const live = compose({ keep: path('stage'), next: path('B'), current: B, out: path('live') });
  const back = compose({ keep: path('live'), next: path('B'), current: A, out: path('back') });
  assert.equal(back.siteSha256, stage.siteSha256);
  assert.equal(live.retainSha256, back.retainSha256);
  for (const key of pointers) for (const [dir, src] of [['stage', 'A'], ['live', 'B'], ['back', 'A']]) {
    assert.deepEqual(readFileSync(path(dir, key)), readFileSync(path(src, key)));
  }
  const changed = live.retain;
  changed[0].archiveSha256 = 'x';
  put(retainPath(path('live')), JSON.stringify(changed));
  assert.throws(() => compose({ keep: path('live'), next: path('B'), current: A, out: path('bad') }), /changed archive/);
  assert(!existsSync(path('bad')));
});

test('CLI supports empty history and reports both mounts outside site', t => {
  const path = workspace(t);
  mkdirSync(path('empty'));
  fixture(path('A'));
  const cli = (name, ...args) => execFileSync(process.execPath, [join(ROOT, 'tools/experience', name + '.mjs'), ...args]);
  cli('compose', '--keep', path('empty'), '--next', path('A'), '--current', A, '--out', path('out'));
  cli('audit', '--root', path('out'), '--prefix', '/', '--prefix', '/sgstory/', '--all', '--report', path('report.json'));
  const report = JSON.parse(readFileSync(path('report.json')));
  assert.equal(report.current, A);
  assert.equal(report.metafiles[A], sha(readFileSync(path('A.meta/metafile.json'))));
  assert.deepEqual(report.prefixes, ['/', '/sgstory/']);
  assert.equal(report.files['sw.js'].mime, 'text/javascript');
});

test('both Pages size gates refuse sparse inputs before reading or copying', t => {
  const path = workspace(t);
  mkdirSync(path('empty'));
  for (const [size, reason] of [[850_000_000, /soft gate/], [1_000_000_000, /hard limit/]]) {
    put(path('huge/file.js'), 'x');
    truncateSync(path('huge/file.js'), size);
    assert.throws(() => compose({ keep: path('empty'), next: path('huge'), current: A, out: path('site') }), reason);
    assert(!existsSync(path('site')));
  }
});

test('artifact perimeter rejects foreign files, symlinks, remote URLs and injected code', t => {
  const path = workspace(t);
  for (const file of ['node_modules/pkg/a.js', 'tools/experience/build.js', '.git/config', 'tests/a.js', '.env', 'secret.key']) {
    put(path('leak', file), 'bad');
    assert.throws(() => inventory(path('leak')), /forbidden/);
    rmSync(path('leak'), { recursive: true });
  }
  symlinkSync(ROOT, path('link'));
  assert.throws(() => inventory(path()), /symlink/);
  for (const text of ['"https://cdn.example/x"', '"//cdn.example"', '"http://cdn.example"', '/*! @license vendor */']) {
    put(path('bad/runtime.js'), text);
    assert.throws(() => inventory(path('bad')), /external|runtime/);
  }
});

test('bundled vendor input is rejected even when the output has no package markers', t => {
  const path = workspace(t);
  fixture(path('site'));
  const meta = path('site.meta/metafile.json');
  put(meta, readFileSync(meta, 'utf8').replaceAll('src/ui/mode-launcher.js', 'node_modules/pkg/index.js'));
  assert.throws(() => audit({ root: path('site') }), /third-party runtime input/);
  rmSync(meta);
  assert.throws(() => audit({ root: path('site'), all: true }), /requires G metafile/);
});

test('audit rejects disk faults, stale probes, extra fields and duplicate JSON keys', t => {
  const path = workspace(t);
  for (const [i, key] of ['main', 'shared', 'checks/17.json', 'version.json', 'extra.js'].entries()) {
    const root = path(String(i)), assets = fixture(root);
    const file = join(root, assets[key]?.url ?? key);
    if (key === 'shared') rmSync(file);
    else if (key === 'version.json') put(file, readFileSync(file, 'utf8').replace('{', '{"schema":"release/1",'));
    else put(file, 'wrong');
    assert.throws(() => audit({ root }), /hash or bytes|stale pointer|duplicate JSON|unlisted output/);
  }
});

test('rehashed graphs still fail independent schema, prefix, closure, module and integrity checks', t => {
  const path = workspace(t);
  const cases = [
    [g => { g.extra = true; }, /schema fields/],
    [g => { g.assets.style.url = '../x'; }, /asset URL/],
    [g => { g.assets.style.url = 'o/%252e'; }, /asset URL/],
    [g => { g.entries.index.optional.push('shared'); }, /overlap/],
    [g => { g.entries.index.critical.splice(2, 1); g.entries.index.optional.push('shared'); }, /closure/],
    [g => { g.assets.main.imports = ['lazy']; }, /undeclared/],
    [(_, edit) => edit('main', () => 'import "./missing.js"'), /missing asset/],
    [(_, edit) => edit('main', () => 'import("react")'), /bare module/],
    [(_, edit) => edit('main', () => 'import(name)'), /expression/],
    [(_, edit) => edit('index', s => s.replace('href="o/', 'href="/o/')), /prefix escape/],
    [(_, edit) => edit('index', s => s.replace('integrity="sha256-', 'integrity="bad-')), /SRI/],
    [(_, edit) => edit('index', s => s.replace(':"sha256-', ':"bad-')), /import map integrity/],
  ];
  for (const [i, [change, expected]] of cases.entries()) {
    const root = path(String(i));
    fixture(root, A, change);
    assert.throws(() => audit({ root }), expected);
  }
});
