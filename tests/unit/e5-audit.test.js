import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { audit, checkEntryModes, probes, sha } from '../../tools/experience/audit.mjs';
import { compose } from '../../tools/experience/compose.mjs';
import { ENTRIES, MODES, ROOT } from '../../tools/experience/sources.mjs';

const B = 'be895a3a2814a9e22fe88ebca10a0cd3f1ae24ee-7f896fc0b7d988bc7758cb3faea407f1e5c5936314d63e7263fec292aa60c6bf';
const digest = '8ee8d64d5a33424cc9470fd03828d5ad90b07f86e33ccb67a130c6105f6c087d';
const C = 'c'.repeat(40) + '-' + 'c'.repeat(64);
const additions = ['table-cup-cinema', 'table-cup-v1', 'table-dig-v1'];
const oldModes = MODES.filter(mode => !additions.includes(mode));

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'e5-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return name => join(dir, name);
}

function put(file, bytes) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

// Sign even malformed fixtures so graph failures reach the intended check.
function fixture(root, { id = C, modes = MODES, fault } = {}) {
  const dir = 'r/' + id + '/';
  const assets = {}, entries = {};
  function asset(key, path, body, imports = []) {
    const url = dir + path;
    put(join(root, url), body);
    assets[key] = { url, bytes: Buffer.byteLength(body), sha256: sha(body), imports };
  }
  asset('boot', 'js/boot-123.js', fault === 'import' ? 'import "./missing.js"' : 'export default 1');
  asset('worker', 'worker.js', 'self.name="worker"');
  asset('pwa', 'manifest.webmanifest', '{}');
  put(join(root, 'sw.js'), 'self.name="worker"');
  put(join(root, 'manifest.webmanifest'), '{}');
  if (fault === 'orphan') {
    const css = 'body{color:red}';
    const url = 'o/' + sha(css) + '.css';
    put(join(root, url), css);
    assets.orphan = { url, bytes: css.length, sha256: sha(css), imports: [] };
  }
  const sri = 'sha256-' + Buffer.from(assets.boot.sha256, 'hex').toString('base64');
  const map = JSON.stringify({ integrity: { [assets.boot.url]: sri } });
  for (const mode of modes) {
    if (!ENTRIES.includes(mode)) {
      entries[mode] = { entry: 'boot', critical: ['boot'], optional: [] };
      continue;
    }
    const html = `<html data-mode="${mode}" data-version="${dir}version.json">
      <script type="importmap">${map}</script>
      <script type="module" src="${assets.boot.url}" integrity="${fault === 'sri' ? 'bad' : sri}"></script></html>`;
    asset(mode, mode + '.html', html, ['boot', 'worker', 'pwa']);
    put(join(root, mode + '.html'), html);
    entries[mode] = { entry: mode, critical: [mode, 'boot', 'worker', 'pwa'], optional: [] };
  }
  const body = JSON.stringify({ schema: 'assets/1', buildId: id, entries, assets });
  const manifestSha256 = fault === 'spoof' ? digest : sha(body);
  const manifestUrl = dir + 'assets.' + manifestSha256 + '.json';
  put(join(root, manifestUrl), body);
  const version = JSON.stringify({ schema: 'release/1', buildId: id, manifestSha256, manifestUrl });
  for (const path of [dir + 'version.json', 'version.json', ...probes]) put(join(root, path), version);
  const input = 'src/ui/mode-launcher.js';
  put(root + '.meta/metafile.json', JSON.stringify({
    inputs: { [input]: { imports: [] } },
    outputs: { [assets.boot.url]: { bytes: assets.boot.bytes, inputs: { [input]: {} } } },
  }));
}

test('only the complete B pin selects the 15-key schema', () => {
  const keys = modes => Object.fromEntries(modes.map(mode => [mode, {}]));
  assert.equal(oldModes.length, 15);
  assert.equal(MODES.length, 18);
  checkEntryModes(B, digest, keys(oldModes));
  assert.throws(() => checkEntryModes(B, digest, keys(MODES)), /schema fields/);
  assert.throws(() => checkEntryModes(B.slice(0, -1) + '0', digest, keys(oldModes)), /schema fields/);
  assert.throws(() => checkEntryModes(B, digest, keys([...oldModes.slice(1), 'unknown'])), /schema fields/);
});

test('18 keys pass for E5 and for B with a different verified digest', t => {
  const path = workspace(t);
  for (const id of [B, C]) {
    const root = path(id);
    fixture(root, { id });
    assert.equal(audit({ root, all: true }).current, id);
  }
});

test('B cannot claim the locked digest or reuse its 15 keys with a new digest', t => {
  const path = workspace(t);
  fixture(path('spoof'), { id: B, modes: oldModes, fault: 'spoof' });
  assert.throws(() => audit({ root: path('spoof') }), /manifest digest/);
  fixture(path('changed'), { id: B, modes: oldModes });
  assert.throws(() => audit({ root: path('changed') }), /schema fields/);
});

test('E5 rejects legacy, partial, substituted and extra package keys', t => {
  const path = workspace(t);
  const cases = [oldModes, [...oldModes, additions[0]], ...additions.map(key => MODES.filter(k => k !== key)),
    [...MODES, 'table-unknown'], MODES.map(k => k === additions[0] ? 'table-unknown' : k)];
  for (const [i, modes] of cases.entries()) {
    const root = path(String(i));
    fixture(root, { modes });
    assert.throws(() => audit({ root }), /schema fields/, modes.join(','));
  }
});

test('rehashed E5 graphs still require SRI, resolved imports and no orphan assets', t => {
  const path = workspace(t);
  for (const [fault, reason] of [['sri', /SRI/], ['import', /missing asset/], ['orphan', /orphan assets/]]) {
    const root = path(fault);
    fixture(root, { fault });
    assert.throws(() => audit({ root }), reason);
  }
});

// Supply the archived history directory (with its sibling .meta) for byte-exact
// integration coverage. The published bundles are not tracked in source exports.
const history = process.env.E5_B_SITE;
if (history) {
  test('audit the exact B history and compose stage and live under both mounts', t => {
    const path = workspace(t);
    const version = JSON.parse(readFileSync(join(history, 'version.json')));
    const bytes = readFileSync(join(history, version.manifestUrl));
    assert.equal(sha(bytes), digest);
    assert.deepEqual(Object.keys(JSON.parse(bytes).entries).sort(), oldModes.toSorted());
    const prior = audit({ root: history, all: true });
    assert.equal(prior.current, B);
    assert.deepEqual(prior.builds.map(build => build.id), [B]);
    const next = path('next');
    fixture(next);
    let keep = history;
    for (const [name, current] of [['stage', B], ['live', C]]) {
      const out = path(name);
      const site = compose({ keep, next, current, out });
      assert.equal(site.current, current);
      assert.deepEqual(site.builds.map(build => build.id), [B, C]);
      assert.deepEqual(site.builds[0], prior.builds[0]);
      assert.deepEqual(site.files['src/ui/app.js'], prior.files['src/ui/app.js']);
      const result = execFileSync(process.execPath, [join(ROOT, 'tools/experience/audit.mjs'),
        '--root', out, '--all', '--prefix', '/', '--prefix', '/sgstory/'], { encoding: 'utf8' });
      assert(result.startsWith(current + ' ' + site.siteSha256 + ' '));
      keep = out;
    }

    const retained = join(keep, 'r', B);
    const page = join(retained, 'index.html');
    const html = readFileSync(page, 'utf8');
    assert.match(html, /integrity="sha256-/);
    put(page, html.replace('integrity="sha256-', 'integrity="bad-'));
    assert.throws(() => audit({ root: keep }), /hash or bytes/);
    put(page, html);
    const module = Object.values(JSON.parse(bytes).assets).find(asset => asset.url.includes('/js/'));
    const file = join(keep, module.url);
    const original = readFileSync(file);
    put(file, 'import "./missing.js"');
    assert.throws(() => audit({ root: keep }), /hash or bytes/);
    put(file, original);
    const extra = join(retained, 'extra.css');
    put(extra, 'body{color:red}');
    assert.throws(() => audit({ root: keep }), /unlisted output/);
    rmSync(extra);
    // A new digest for the same 15 entries must fail even when B is retained.
    const changed = Buffer.concat([bytes, Buffer.from(' ')]);
    const manifestSha256 = sha(changed);
    const manifestUrl = 'r/' + B + '/assets.' + manifestSha256 + '.json';
    const pin = join(retained, 'version.json');
    const originalPin = readFileSync(pin);
    put(join(keep, manifestUrl), changed);
    put(pin, JSON.stringify({ ...version, manifestSha256, manifestUrl }));
    assert.throws(() => audit({ root: keep }), /schema fields/);
    put(pin, originalPin);
    rmSync(join(keep, manifestUrl));

    const meta = join(keep + '.meta', B, 'metafile.json');
    rmSync(meta);
    assert.throws(() => audit({ root: keep, all: true }), /requires G metafile/);
  });
}
