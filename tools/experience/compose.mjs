import assert from 'node:assert/strict';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { MEDIA } from './sources.mjs';
import { audit, checkBudget, inventory, pages, pointers, probes, rootManifest, sha, verifyLegacy } from './audit.mjs';

export const retainPath = site => resolve(site) + '.meta/retain.json';
const readJSON = file => JSON.parse(readFileSync(file, 'utf8'));
const serialize = data => JSON.stringify(data, null, 2) + '\n';

function history(keep) {
  assert(lstatSync(keep).isDirectory(), 'invalid history');
  const indexPath = retainPath(keep);
  const records = existsSync(indexPath) ? readJSON(indexPath) : [];
  assert(Array.isArray(records), 'invalid retain index');
  if (!readdirSync(keep).length) {
    assert(!records.length, 'lost history');
    return { records, files: {}, builds: [] };
  }
  const prior = audit({ root: keep });
  // A single raw build can seed history. Multi-release archives require their external index.
  if (!existsSync(indexPath)) assert.equal(prior.builds.length, 1, 'missing retain.json');
  else {
    assert.equal(records.length, prior.builds.length, 'incomplete history');
    for (const build of prior.builds) {
      const record = records.find(item => item.id === build.id);
      assert(record && record.metafileSha256 === prior.metafiles[build.id], 'changed input graph');
      assert(record && Object.keys(build).every(key => record[key] === build[key]), 'changed archive ' + build.id);
    }
  }
  return { ...prior, records };
}

export function compose({ keep, next, current, out, legacySnapshot }) {
  out = resolve(out);
  assert(!existsSync(out) || (lstatSync(out).isDirectory() && !readdirSync(out).length), 'output must be empty');
  assert(!existsSync(dirname(retainPath(out))), 'output metadata exists');
  const prior = history(keep);
  const incoming = audit({ root: next });
  assert.equal(incoming.builds.length, 1, 'next must be a single build');
  const selected = prior.current === current ? keep : incoming.current === current ? next : null;
  const plan = new Map();
  function add(path, source, info) {
    const previous = plan.get(path);
    assert(!previous || previous.sha256 === info.sha256, 'immutable collision ' + path);
    plan.set(path, { source, ...info });
  }
  for (const [root, site] of [[keep, prior], [next, incoming]]) {
    for (const [path, record] of Object.entries(site.files)) {
      if (!pointers.includes(path)) add(path, join(root, path), record);
    }
  }
  if (legacySnapshot) {
    for (const dir of ['', 'assets', 'assets/art', ...new Set(MEDIA.map(a => dirname(a.path)))]) {
      assert(lstatSync(join(legacySnapshot, dir)).isDirectory(), 'invalid legacy directory');
    }
    const snapshot = inventory(legacySnapshot, ['src', ...MEDIA.map(item => item.path)]);
    for (const path of verifyLegacy(snapshot)) add(path, join(legacySnapshot, path), snapshot.get(path));
  }
  const dir = 'r/' + current + '/';
  assert(plan.has(dir + 'version.json'), 'unknown current build');
  for (const alias of [...pages, 'sw.js', 'version.json', ...probes]) {
    const path = dir + (alias === 'sw.js' ? 'worker.js' : probes.includes(alias) ? 'version.json' : alias);
    const record = plan.get(path);
    add(alias, record.source, record);
  }
  const saved = prior.records.find(record => record.id === current)?.rootManifest;
  const manifest = saved ? Buffer.from(saved, 'base64') : selected ? readFileSync(join(selected, 'manifest.webmanifest')) :
    Buffer.from(serialize(rootManifest(readJSON(plan.get(dir + 'manifest.webmanifest').source), current)));
  checkBudget([...plan.values()].reduce((total, item) => total + item.bytes, manifest.length));

  mkdirSync(dirname(out), { recursive: true });
  const temp = mkdtempSync(out + '.compose-');
  try {
    const site = join(temp, 'site');
    for (const [path, item] of plan) {
      const target = join(site, path);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(item.source, target);
    }
    writeFileSync(join(site, 'manifest.webmanifest'), manifest);
    const metadata = site + '.meta';
    mkdirSync(metadata);
    for (const [root, input] of [[keep, prior], [next, incoming]]) {
      for (const build of input.builds) {
        if (!input.metafiles[build.id]) continue;
        const folder = resolve(root) + '.meta';
        const source = [join(folder, build.id, 'metafile.json'), join(folder, 'metafile.json')].find(existsSync);
        mkdirSync(join(metadata, build.id), { recursive: true });
        copyFileSync(source, join(metadata, build.id, 'metafile.json'));
      }
    }
    const result = audit({ root: site });
    const records = [...prior.records];
    for (const build of [...prior.builds, ...incoming.builds]) {
      assert.deepEqual(result.builds.find(b => b.id === build.id), build, 'changed closure');
      const existing = records.find(record => record.id === build.id);
      if (existing) {
        assert.equal(existing.metafileSha256, result.metafiles[build.id], 'changed input graph');
        continue;
      }
      const root = prior.builds.includes(build) ? keep : next;
      const provenance = join(resolve(root) + '.meta', 'provenance.json');
      const data = existsSync(provenance) ? readJSON(provenance) : null;
      const toolchain = data?.toolchain ?? data?.recipe ?? null;
      const rootManifest = readFileSync(join(root, 'manifest.webmanifest')).toString('base64');
      records.push({ ...build, toolchain, rootManifest, metafileSha256: result.metafiles[build.id], siteSha256: root === keep ? prior.siteSha256 : incoming.siteSha256 });
    }
    writeFileSync(join(metadata, 'retain.json'), serialize(records));
    renameSync(metadata, dirname(retainPath(out)));
    renameSync(site, out);
    return { ...result, retain: records, retainSha256: sha(serialize(records)) };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: Object.fromEntries(['keep', 'next', 'current', 'out', 'legacy-snapshot']
    .map(name => [name, { type: 'string' }])) });
  const result = compose({ ...values, legacySnapshot: values['legacy-snapshot'] });
  console.log(result.current, result.siteSha256, result.retainSha256);
}
