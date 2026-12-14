import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { build, requiresArt } from '../../tools/experience/build.mjs'
import { createGraph, sha256 } from '../../tools/experience/graph.mjs'
import { getSourceInventory, ROOT } from '../../tools/experience/sources.mjs'

const cup = 'table-kiln-cup-duel', cinema = 'table-cup-cinema'
const hosts = ['story-current', 'sandbox-editor', 'tavern-lobby']
const tables = ['table-forge-overheat', 'table-dig-v1', 'table-dwarven-vein-dig', 'table-cup-v1', cup, cinema]
const modes = ['index', 'classic', 'kiln', 'worlds', 'custom', 'tavern', 'story-quick', 'story-legacy',
  'story-returns', ...hosts, ...tables].sort()
const json = path => JSON.parse(readFileSync(path))
const inventory = getSourceInventory()
const leaves = json(join(ROOT, 'assets/art/pantheon/ledger.json')).entries
  .map(({ path, key, bytes, sha256 }) => ({ path, key, bytes, sha256 }))

test('C4 cinema leaves match the locked packages.json paths, sizes and SHA-256 digests', () => {
  // Digest of JSON.stringify(packages.cinemaLeaves), independent of the checkout location.
  assert.equal(sha256(JSON.stringify(leaves)), '9207481d73ef78a3919740f3429f3dca009caf51a4427d7ea8b4ceff30cfd0eb')
  assert.equal(leaves.length, 22)
  const total = leaves.reduce((sum, leaf) => sum + leaf.bytes, 0)
  assert.equal(total, 976628)
  assert.ok(total <= 987904)
  for (const leaf of leaves) {
    const bytes = readFileSync(join(ROOT, leaf.path))
    assert.equal(bytes.length, leaf.bytes)
    assert.equal(sha256(bytes), leaf.sha256)
  }
})

function checkClosure(entries, ids) {
  assert.deepEqual(Object.keys(entries).sort(), modes)
  assert.equal(new Set(ids).size, 22)
  for (const [key, { critical }] of Object.entries(entries)) {
    assert.deepEqual(ids.filter(id => critical.includes(id)), key === cinema ? ids : [], key)
  }
  for (const host of ['index', ...hosts, cup]) {
    for (const pkg of host === cup ? [cinema] : tables) {
      assert.ok(entries[host].optional.includes(entries[pkg].entry), host + ' -> ' + pkg)
      assert.ok(!entries[host].critical.includes(entries[pkg].entry))
    }
  }
  for (const host of hosts) assert.ok(!entries.index.critical.includes(entries[host].entry))
}

test('direct host and cup boundaries stop shared dynamic imports but never suppress static imports', () => {
  const graph = createGraph()
  const roots = Object.fromEntries(inventory.modes.map(key => [key, key]))
  const paths = leaves.map(leaf => leaf.path)
  for (const id of [...inventory.modes, ...paths, 'shared']) graph.add(id)
  for (const key of inventory.modes) {
    const group = inventory.entries[key] ?? inventory.packages[key]
    for (const pkg of group.optional ?? []) {
      if (Object.hasOwn(roots, pkg)) graph.link(key, pkg, 'optional', key, pkg)
    }
    for (const asset of inventory.assets) {
      if (paths.includes(asset.path) && requiresArt(key, asset, Object.hasOwn(roots, cinema))) {
        graph.link(key, asset.path, 'required', key)
      }
    }
  }
  for (const key of ['index', ...hosts, cup]) graph.link(key, 'shared', 'static')
  graph.link('shared', cinema, 'dynamic')
  checkClosure(graph.finish(roots).entries, paths)
  graph.link(cup, cinema, 'static')
  const { entries } = graph.finish(roots)
  assert.ok(entries[cup].critical.includes(cinema))
  assert.ok(!entries[cup].optional.includes(cinema))
})

if (existsSync(join(ROOT, 'tools/experience/node_modules/esbuild/package.json'))) {
  test('esbuild seals the 18-mode graph with isolated cinema media and 13 CSS leaves', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'e5-closure-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const source = join(dir, 'source'), out = join(dir, 'site')
    for (const path of ['src', 'assets', inventory.worker, inventory.manifest,
      ...Object.values(inventory.entries).map(entry => entry.html)]) {
      cpSync(join(ROOT, path), join(source, path), { recursive: true })
    }
    const { manifestUrl } = await build({ source, out, commit: 'a'.repeat(40), inventory })
    const { entries, assets } = json(join(out, manifestUrl))
    const { paths, lookup } = json(out + '.meta/provenance.json')
    const { css } = json(out + '.meta/graph.json')
    const { outputs } = json(out + '.meta/metafile.json')
    checkClosure(entries, leaves.map(({ path, bytes, sha256 }) => {
      const id = paths[path]
      assert.equal(assets[id].sha256, sha256)
      assert.equal(assets[id].bytes, bytes)
      for (const page of ['worlds', 'custom', 'tavern']) assert.equal(lookup[page]['./' + path], id)
      for (const page of ['index', 'classic', 'kiln']) assert.equal(lookup[page]['./' + path], undefined)
      return id
    }))
    const heavy = new Set([...hosts, ...tables].map(key => inventory.packages[key].script ?? inventory.packages[key]))
    for (const id of entries.index.critical) {
      if (outputs[id]) assert.ok(!Object.keys(outputs[id].inputs).some(path => heavy.has(path)), id)
      assert.ok(!id.endsWith('.webp'))
    }
    const sheet = 'src/ui/styles/minigame.css'
    assert.equal(Object.keys(css).length, 13)
    assert.equal(Object.keys(assets).filter(id => id.endsWith('.css')).length, 13)
    assert.ok(!entries.index.critical.includes(paths[sheet]))
    assert.doesNotMatch(readFileSync(join(out, assets[paths[sheet]].url), 'utf8'), /@import/i)
    for (const name of ['forge-stage', 'dig-stage', 'cup-cues', 'deployment']) {
      const path = 'src/ui/styles/' + name + '.css'
      assert.ok(css[sheet][path].bytes > 0)
      assert.equal(paths[path], undefined)
    }
  })
}
