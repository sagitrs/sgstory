import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createStaticServer } from '../serve.mjs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { ENTRIES, MODES, checkSourceMode } from './sources.mjs';

export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const pages = ENTRIES.map(name => name + '.html');
export const probes = Array.from({ length: 64 }, (_, i) => 'checks/' + String(i).padStart(2, '0') + '.json');
export const pointers = [...pages, 'manifest.webmanifest', 'sw.js', 'version.json', ...probes];
// E4 history is pinned to one immutable manifest, independent of the current pointer.
const BASELINE_B_BUILD_ID = 'be895a3a2814a9e22fe88ebca10a0cd3f1ae24ee-7f896fc0b7d988bc7758cb3faea407f1e5c5936314d63e7263fec292aa60c6bf';
const BASELINE_B_MANIFEST_SHA256 = '8ee8d64d5a33424cc9470fd03828d5ad90b07f86e33ccb67a130c6105f6c087d';
const BASELINE_B_MODES = [
  'classic', 'custom', 'index', 'kiln', 'sandbox-editor', 'story-current', 'story-legacy', 'story-quick',
  'story-returns', 'table-dwarven-vein-dig', 'table-forge-overheat', 'table-kiln-cup-duel', 'tavern', 'tavern-lobby', 'worlds',
];

const buildPattern = /^[a-f0-9]{40}-[a-f0-9]{64}$/;
const digest = /^[a-f0-9]{64}$/;
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png' };
const cleanPath = /^[a-zA-Z0-9_-][\w.-]*(?:\/[a-zA-Z0-9_-][\w.-]*)*$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function shape(value, keys) {
  assert(object(value));
  assert.deepEqual(Object.keys(value).sort(), [...keys].sort(), 'schema fields: ' + keys.join(', '));
}

// Count JSON key tokens before duplicate properties disappear in JSON.parse.
function json(text) {
  assert(Buffer.byteLength(text) <= 16_777_216, 'oversize JSON');
  let count = 0;
  const result = JSON.parse(text, (_, value) => {
    if (object(value)) count += Object.keys(value).length;
    return value;
  });
  assert.equal([...text.matchAll(/"(?:[^"\\]|\\.)*"\s*:/g)].length, count, 'duplicate JSON field');
  return result;
}

export function checkBudget(bytes) {
  assert(bytes < 1_000_000_000, 'Pages hard limit (1 GB)');
  assert(bytes < 850_000_000, 'Pages soft gate (850 MB)');
}

export function inventory(root, subtrees = ['']) {
  const files = new Map();
  let total = 0;
  function visit(path) {
    const file = join(root, path);
    const stat = lstatSync(file);
    assert(!stat.isSymbolicLink(), 'symlink ' + path);
    if (path) {
      assert(cleanPath.test(path) && !/(^|\/)(node_modules|tools|tests|vendor|secrets?|credentials?|private)([./_-]|$)|\.(pem|key|env|p12)$/i.test(path),
        'forbidden path ' + path);
    }
    if (stat.isDirectory()) {
      const children = readdirSync(file).sort();
      assert(children.length || !path, 'empty directory ' + path);
      for (const name of children) visit(path ? path + '/' + name : name);
    } else {
      const type = mime[extname(path)];
      assert(stat.isFile() && type && stat.size, 'invalid output ' + path);
      total += stat.size;
      checkBudget(total);
      files.set(path, { bytes: stat.size, mime: type });
    }
  }
  for (const path of subtrees) visit(path);
  for (const [path, record] of files) {
    const bytes = readFileSync(join(root, path));
    record.sha256 = sha(bytes);
    if (path.endsWith('.webp')) {
      assert(bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP', path);
    } else if (path.endsWith('.png')) {
      assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    } else {
      const text = new TextDecoder('utf8', { fatal: true }).decode(bytes);
      if (path.endsWith('.svg')) assert(/^\s*<svg\b/.test(text) && !/<script\b/i.test(text), path);
      if (path.endsWith('.html')) assert(/<html\b/i.test(text), path);
      if (path.endsWith('.css')) assert(!/^\s*</.test(text) && !/@import\s+(?!url\(|["'])/i.test(text), path);
      // SVG namespaces and the C3 parser's reserved origin are identifiers, never fetch targets.
      let normalized = text.replaceAll('\\/', '/');
      if (path.endsWith('.js') || path.endsWith('.svg')) {
        normalized = normalized.replace(/http:\/\/www\.w3\.org\/2000\/svg(?=["'])/g, '');
      }
      if (path.endsWith('.js')) {
        normalized = normalized.replace(/["']https:\/\/sgstory\.invalid["']/g, '');
      }
      assert(!/https?:\/\/|["'`(=]\s*\/\/[^/\s"'`]+|node_modules\/|tools\/experience\/|-----BEGIN [^-]*PRIVATE KEY-----/i.test(normalized),
        'external URL or forbidden content ' + path);
      if (path.endsWith('.js') && !path.startsWith('src/')) {
        assert(!/(?:@license|@preserve|bundled license|sourceMappingURL|\b(?:require|eval|importScripts)\s*\()/i.test(text),
          'unapproved runtime ' + path);
      }
    }
  }
  return files;
}

export function archiveHash(files, paths) {
  return sha(JSON.stringify([...paths].sort().map(path => [path, files.get(path).sha256])));
}

// Preserve the E3 baseline and the last branch-published Phase A runtime.
const legacySourceHashes = new Set([
  '257cae2e6cd1031572d48e46c218cf685c4b3e78c0b87cbb85b2124126c3a6ca', // eed98fee
  '963a978f1ddac4660de269ab8f836bc90a131544962ee9f904ff960dc0ca0e79', // 6f556a8e
]);

export function verifyLegacy(files) {
  const paths = [...files.keys()].filter(path => /^(src|assets)\//.test(path));
  if (paths.length) {
    const sourceHash = archiveHash(files, paths.filter(p => p.startsWith('src/')));
    assert(legacySourceHashes.has(sourceHash), 'legacy src mismatch');
    assert.equal(archiveHash(files, paths.filter(p => p.startsWith('assets/'))),
      '6d44950bb6c206de55c25ef1af491dcb73182baf696ea2d6b2cbeb0489ac90f0', 'legacy assets mismatch');
  }
  return paths;
}

function manifestURLs(manifest, base) {
  const result = structuredClone(manifest);
  function visit(obj) {
    for (const [key, value] of Object.entries(obj)) {
      if (value && typeof value === 'object') visit(value);
      else if (['id', 'scope', 'start_url', 'src', 'url'].includes(key)) {
        assert(typeof value === 'string' && /^(?:\.\.?\/)*[\w./-]*$/.test(value) && !value.startsWith('/'), value);
        const url = new URL(value, base);
        assert(url.pathname.startsWith('/sgstory/'), 'manifest prefix escape');
        obj[key] = './' + url.pathname.slice('/sgstory/'.length);
      }
    }
  }
  visit(result);
  return result;
}
export const rootManifest = (manifest, id) => manifestURLs(manifest, 'https://local.invalid/sgstory/r/' + id + '/');

// Parse all modules together in an isolated parser process. Never evaluate release code.
function parseModules(sources) {
  const script = `const vm = require('node:vm');
    const sources = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    console.log(JSON.stringify(sources.map(text => new vm.SourceTextModule(text).dependencySpecifiers)))`;
  return JSON.parse(execFileSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '-e', script],
    { input: JSON.stringify(sources), maxBuffer: 16_777_216 }));
}

export function checkEntryModes(id, manifestSha256, entries) {
  const baseline = id === BASELINE_B_BUILD_ID && manifestSha256 === BASELINE_B_MANIFEST_SHA256;
  shape(entries, baseline ? BASELINE_B_MODES : MODES);
}

function validateGraph({ id, manifestSha256, assets, entries, read, files, prefixes }) {
  checkEntryModes(id, manifestSha256, entries);
  assert(object(assets) && Object.keys(assets).length <= 16384, 'asset count');
  const dir = 'r/' + id + '/';
  const byPath = new Map(), required = new Map(), modules = [];
  const has = key => typeof key === 'string' && Object.hasOwn(assets, key);
  function ids(list) {
    assert(Array.isArray(list) && list.length <= 16384 && list.every(has) && new Set(list).size === list.length,
      'broken or duplicate asset reference');
  }
  for (const [key, item] of Object.entries(assets)) {
    assert(/^[\w./:-]{1,512}$/.test(key) && !key.includes('..') && key !== '__proto__', 'asset ID');
    shape(item, ['url', 'sha256', 'bytes', 'imports']);
    const { url, sha256, bytes } = item;
    assert(typeof url === 'string' && url.length <= 1024 && cleanPath.test(url) && !byPath.has(url), 'asset URL ' + url);
    const local = url.slice(dir.length);
    assert((url.startsWith(dir) && ([...pages, 'worker.js', 'manifest.webmanifest'].includes(local) ||
      /^js\/[\w.-]+-[\w-]+\.js$/.test(local))) ||
      (url === 'o/' + sha256 + extname(url) && /\.(webp|png|svg|css)$/.test(url)), 'asset path ' + url);
    const file = files.get(url);
    assert(file && Number.isSafeInteger(bytes) && bytes === file.bytes && sha256 === file.sha256, 'hash or bytes ' + url);
    byPath.set(url, key);
    required.set(key, new Set());
    ids(item.imports);
    if (url.endsWith('.js')) modules.push(url);
  }
  const keyFor = path => {
    assert(byPath.has(path), 'missing asset ' + path);
    return byPath.get(path);
  };
  const sri = path => 'sha256-' + Buffer.from(assets[keyFor(path)].sha256, 'hex').toString('base64');
  function link(from, ref, base = '', mandatory = true) {
    const path = ref.replace(/^\.\//, '');
    assert(cleanPath.test(path), 'prefix escape ' + ref);
    for (const prefix of prefixes) {
      const root = 'https://local.invalid' + prefix;
      assert.equal(new URL(ref, root + base).href, root + base + path, 'prefix escape');
    }
    const target = keyFor(base + path);
    const owner = keyFor(from);
    assert(assets[owner].imports.includes(target), 'undeclared import ' + ref);
    if (mandatory) required.get(owner).add(target);
    return base + path;
  }
  const sources = modules.map(read);
  const imports = parseModules(sources);
  modules.forEach((path, i) => {
    const base = path.slice(0, path.lastIndexOf('/') + 1);
    const check = (spec, hard) => {
      assert(/^\.\/[\w.-]+\.js$/.test(spec), 'external or bare module ' + spec);
      link(path, spec, base, hard);
    };
    for (const spec of imports[i]) check(spec, true);
    for (const match of sources[i].matchAll(/\bimport\s*\(\s*(?:(["'])([^"']+)\1\s*\))?/g)) {
      assert(match[2], 'dynamic module expression');
      check(match[2], false);
    }
    for (const [, ref] of sources[i].matchAll(/\b(?:fetch|new URL|new Worker)\(\s*["']([^"']+)["']/g)) {
      if (/^(?:https?:|\/|\.\.\/)|[%\\]/.test(ref)) assert.fail('prefix escape ' + ref);
      if (/\.(js|css|webp|svg|png)$/.test(ref)) link(path, ref, ref.startsWith('./') ? base : '', false);
    }
  });
  for (const path of byPath.keys()) {
    if (!path.endsWith('.css')) continue;
    for (const [, ref] of read(path).matchAll(/(?:url\(\s*|@import\s+)["']?([^"')\s;]+)/gi)) {
      if (!ref.startsWith('#')) link(path, ref, 'o/');
    }
  }
  const worker = dir + 'worker.js', pwa = dir + 'manifest.webmanifest';
  keyFor(worker);
  keyFor(pwa);
  const manifest = rootManifest(json(read(pwa)), id);
  for (const field of ['scope', 'start_url', 'id']) {
    if (manifest[field] !== undefined) assert(['./', ...pages.map(page => './' + page)].includes(manifest[field]), 'broken PWA URL');
  }
  for (const icon of manifest.icons ?? []) keyFor(icon.src.slice(2));
  for (const name of ENTRIES) {
    const path = dir + name + '.html';
    const html = read(path);
    assert.equal(entries[name].entry, keyFor(path));
    assert(html.includes(dir + 'version.json') && html.includes(name), 'missing entry or version pin');
    for (const [, style] of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
      for (const [, ref] of style.matchAll(/url\(\s*["']?([^"')\s;]+)/gi)) {
        if (!ref.startsWith('#')) link(path, ref);
      }
    }
    assert(!/\b(?:srcset|poster|action|formaction)\s*=|<\s*(?:object|iframe|embed|base)\b/i.test(html), 'unexpected HTML URL');
    let integrity, boot = false;
    for (const [tag, kind, attrs, body] of html.matchAll(/<(script|link|img|a|base)\b([^>]*?)>(?:(?<=<script[^>]*>)([\s\S]*?)<\/script>)?/gi)) {
      const attr = Object.fromEntries([...attrs.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
        .map(([, key, a, b, c]) => [key.toLowerCase(), a ?? b ?? c]));
      if (attr.type === 'importmap') {
        assert(!attr.src && kind.toLowerCase() === 'script', 'external import map');
        assert(!integrity && !boot, 'late import map');
        const map = json(body);
        shape(map, ['integrity']);
        integrity = map.integrity;
        assert(object(integrity));
        const seen = new Set();
        for (const [ref, value] of Object.entries(integrity)) {
          const target = ref.replace(/^\.\//, '');
          assert(modules.includes(target) && target !== worker && !seen.has(target) && value === sri(target), 'import map integrity');
          seen.add(target);
        }
        assert.equal(seen.size, modules.length - 1, 'incomplete import map');
      }
      const ref = attr.src ?? attr.href;
      if (attr.type === 'module') {
        assert(integrity && ref, 'missing import map or script');
        boot = true;
      }
      if (ref === undefined) continue;
      assert(ref, 'blank URL');
      if (ref.startsWith('#') && kind.toLowerCase() === 'a') continue;
      if (kind.toLowerCase() === 'a') {
        assert(pages.includes(ref.split('#')[0].replace(/^\.\//, '')), 'navigation ' + ref);
        continue;
      }
      const target = link(path, ref);
      if (target.endsWith('.js') || target.endsWith('.css')) assert.equal(attr.integrity, sri(target), 'SRI ' + tag);
      if (kind.toLowerCase() === 'script') assert(attr.type === 'module' && target.startsWith(dir + 'js/'));
    }
    assert(boot, 'missing module');
  }
  const reached = new Set();
  const packageRoots = new Set(Object.values(entries).map(group => group.entry));
  for (const [mode, group] of Object.entries(entries)) {
    shape(group, ['entry', 'critical', 'optional']);
    const { entry, critical, optional } = group;
    ids(critical);
    ids(optional);
    assert(has(entry) && critical.includes(entry), 'missing entry ' + mode);
    if (!ENTRIES.includes(mode)) assert(assets[entry].url.startsWith(dir + 'js/'), 'package entry');
    const set = new Set(critical);
    for (const key of optional) {
      assert(!set.has(key), 'critical/optional overlap');
    }
    const closure = new Set([entry]);
    for (const key of closure) {
      for (const next of required.get(key)) closure.add(next);
      for (const next of assets[key].imports) if (!optional.includes(next)) closure.add(next);
    }
    assert.deepEqual(set, closure, 'critical closure ' + mode);
    for (const key of optional) {
      assert(packageRoots.has(key) || assets[key].imports.length === 0, 'optional must be package or leaf');
    }
    for (const key of [...critical, ...optional]) reached.add(key);
  }
  for (const key of reached) for (const next of assets[key].imports) reached.add(next);
  assert.equal(reached.size, byPath.size, 'orphan assets');
  return { paths: [...byPath.keys()], manifest };
}

// G's esbuild metafile lives outside the site. Reject dependencies even when
// tree shaking or minification has erased the package name from the chunk.
function checkInputs(root, id, files) {
  const metadata = resolve(root) + '.meta';
  const path = [join(metadata, id, 'metafile.json'), join(metadata, 'metafile.json')].find(existsSync);
  if (!path) return null;
  const raw = readFileSync(path, 'utf8');
  const { inputs, outputs } = json(raw);
  assert(object(inputs) && object(outputs), 'missing esbuild input graph');
  for (const [name, input] of Object.entries(inputs)) {
    assert(cleanPath.test(name) && /^src\/(engine|ui|worlds)\/.+\.js$/.test(name) &&
      !/(^|\/)(node_modules|vendor|third[-_]party)\//i.test(name), 'third-party runtime input ' + name);
    for (const edge of input.imports ?? []) {
      assert(!edge.external && Object.hasOwn(inputs, edge.path), 'unresolved runtime input ' + edge.path);
    }
  }
  const pending = new Set([...files.keys()].filter(key => key.startsWith('r/' + id + '/js/')));
  let hasSources = false, hasHelper = false;
  for (const [name, output] of Object.entries(outputs)) {
    const imports = output.imports ?? [];
    assert(Array.isArray(imports) && imports.every(edge => !edge.external && Object.hasOwn(outputs, edge.path)),
      'unresolved output import ' + name);
    if (!name.endsWith('.js')) continue;
    const target = 'r/' + id + '/js/' + basename(name);
    assert(pending.delete(target) && output.bytes === files.get(target).bytes, 'unmatched output ' + name);
    const sources = Object.keys(output.inputs);
    assert(sources.every(key => Object.hasOwn(inputs, key)), 'unregistered bundled input');
    if (sources.length) hasSources = true;
    // Splitting can emit internal re-export wrappers and one small standalone runtime.
    else if (!imports.length) {
      assert(!hasHelper && output.bytes <= 2048, 'unexpected runtime helper ' + name);
      hasHelper = true;
    }
  }
  assert(hasSources, 'no JS output with registered inputs');
  assert.equal(pending.size, 0, 'missing JS output provenance');
  return sha(raw);
}

export function audit({ root, prefixes = ['/', '/sgstory/'], all = false }) {
  assert(prefixes.length && prefixes.every(p => /^\/(?:[\w-]+\/)*$/.test(p)), 'invalid mount');
  const files = inventory(root);
  const read = path => readFileSync(join(root, path), 'utf8');
  const expected = new Set([...pointers, ...verifyLegacy(files)]);
  const current = json(read('version.json')).buildId;
  const builds = [], metafiles = {};
  for (const path of files.keys()) {
    const id = /^r\/([^/]+)\/version\.json$/.exec(path)?.[1];
    if (!id) continue;
    const release = json(read(path));
    shape(release, ['schema', 'buildId', 'manifestUrl', 'manifestSha256']);
    const { manifestUrl, manifestSha256 } = release;
    const dir = 'r/' + id + '/';
    assert(buildPattern.test(id) && release.schema === 'release/1' && release.buildId === id);
    assert(typeof manifestSha256 === 'string' && digest.test(manifestSha256) && manifestUrl === dir + 'assets.' + manifestSha256 + '.json', 'manifest URL');
    assert.equal(files.get(manifestUrl)?.sha256, manifestSha256, 'manifest digest');
    const bytes = readFileSync(join(root, manifestUrl));
    assert.equal(sha(bytes), manifestSha256, 'manifest changed since inventory');
    const graph = json(bytes.toString('utf8'));
    shape(graph, ['schema', 'buildId', 'entries', 'assets']);
    assert(graph.schema === 'assets/1' && graph.buildId === id);
    const { paths, manifest } = validateGraph({ ...graph, id, manifestSha256, read, files, prefixes });
    paths.push(path, manifestUrl);
    for (const key of paths) expected.add(key);
    metafiles[id] = checkInputs(root, id, files);
    if (all) assert(metafiles[id], 'full audit requires G metafile.json for ' + id);
    builds.push({ id, commit: id.slice(0, 40), neutralDigest: id.slice(41), archiveSha256: archiveHash(files, paths) });
    if (id === current) {
      for (const alias of [...pages, 'sw.js', 'version.json', ...probes]) {
        const target = alias === 'sw.js' ? 'worker.js' : probes.includes(alias) ? 'version.json' : alias;
        assert.equal(files.get(alias)?.sha256, files.get(dir + target).sha256, 'stale pointer ' + alias);
      }
      assert.deepEqual(manifestURLs(json(read('manifest.webmanifest')), 'https://local.invalid/sgstory/'), manifest);
    }
  }
  assert(builds.some(b => b.id === current), 'missing current build');
  for (const key of files.keys()) assert(expected.has(key), 'unlisted output ' + key);
  return { current, builds, metafiles, prefixes, siteSha256: archiveHash(files, files.keys()), files: Object.fromEntries(files) };
}

// Exercise the actual source server under each mount, without redirect following.
export async function verifyResponses(root, { files, prefixes }) {
  for (const prefix of prefixes) {
    const server = createStaticServer({ root });
    const [serve] = server.listeners('request');
    server.removeListener('request', serve);
    server.on('request', (request, response) => {
      if (!request.url.startsWith(prefix)) return response.writeHead(404).end();
      request.url = '/' + request.url.slice(prefix.length);
      void serve(request, response);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const base = 'http://127.0.0.1:' + server.address().port + prefix;
      for (const [path, file] of Object.entries(files)) {
        const response = await fetch(base + path, { redirect: 'error' });
        assert.equal(response.status, 200, path);
        assert.equal(response.headers.get('content-type')?.split(';')[0], file.mime, path);
        const bytes = Buffer.from(await response.arrayBuffer());
        assert.equal(bytes.length, file.bytes, path);
        assert.equal(sha(bytes), file.sha256, path);
      }
    } finally {
      server.close();
      server.closeAllConnections();
    }
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { root: { type: 'string' }, prefix: { type: 'string', multiple: true },
    all: { type: 'boolean' }, report: { type: 'string' } } });
  checkSourceMode();
  const result = audit({ root: values.root, prefixes: values.prefix, all: values.all });
  await verifyResponses(values.root, result);
  if (values.report) {
    assert(!resolve(values.report).startsWith(resolve(values.root) + sep), 'report must be outside site');
    writeFileSync(values.report, JSON.stringify(result, null, 2) + '\n');
  }
  console.log(result.current, result.siteSha256, Object.keys(result.files).length, 'files verified');
}
