import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { build } from '../../tools/experience/build.mjs'
import { buildIdFor, canonical, checkDynamicImports, createGraph, resolveEdge, sha256, stronglyConnected } from '../../tools/experience/graph.mjs'

const tools = resolve(import.meta.dirname, '../../tools/experience')
const installed = existsSync(join(tools, 'node_modules/esbuild/package.json'))
const json = file => JSON.parse(readFileSync(file))
const commit = 'abcde'.repeat(8)

test('isolated compiler lock pins MIT packages and only esbuild has an install hook', () => {
  const pkg = json(join(tools, 'package.json'))
  assert.equal(pkg.private, true)
  assert.equal(pkg.type, 'module')
  assert.deepEqual(pkg.devDependencies, { esbuild: '0.28.2' })
  const lock = json(join(tools, 'package-lock.json'))
  assert.equal(lock.lockfileVersion, 3)
  assert.deepEqual(lock.packages[''].devDependencies, pkg.devDependencies)
  const platforms = lock.packages['node_modules/esbuild'].optionalDependencies
  assert.equal(Object.keys(platforms).length, 26)
  assert.equal(Object.keys(lock.packages).length, 28)
  for (const name of ['esbuild', ...Object.keys(platforms)]) {
    const path = 'node_modules/' + name
    const dep = lock.packages[path]
    assert.equal(dep.version, '0.28.2')
    assert.equal(dep.license, 'MIT')
    assert.match(dep.integrity, /^sha512-[\w+/]{86}==$/)
    assert.equal(dep.resolved, 'https://registry.npmjs.org/' + name + '/-/' + name.split('/').at(-1) + '-0.28.2.tgz')
    assert.equal(!!dep.hasInstallScript, name === 'esbuild')
    if (name !== 'esbuild') {
      assert.match(name, /^@esbuild\//)
      assert.equal(platforms[name], dep.version)
      assert.equal(dep.optional, true)
    }
    if (installed && existsSync(join(tools, path))) {
      const actual = json(join(tools, path, 'package.json'))
      assert.equal(actual.version, dep.version)
      assert.equal(actual.license, dep.license)
      assert.deepEqual(actual.scripts ?? {}, name === 'esbuild' ? { postinstall: 'node install.js' } : {})
    }
  }
})

test('neutral serialization sorts recursively and preserves semantic order', () => {
  const table = { z: [{ b: 1, a: '图' }, false], a: { 2: null, 10: 1 } }
  const bytes = '{"a":{"10":1,"2":null},"z":[{"a":"图","b":1},false]}\n'
  assert.equal(canonical(table), bytes)
  assert.equal(buildIdFor(commit, table), commit + '-' + sha256(Buffer.from(bytes)))
  assert.notEqual(buildIdFor(commit, table), buildIdFor(commit, { ...table, z: [...table.z].reverse() }))
  assert.throws(() => buildIdFor('HEAD', table))
  assert.throws(() => canonical({ path: undefined }))
})

test('cycles terminate, optional expansion excludes shared critical dependencies and other modes', () => {
  const graph = createGraph()
  for (const id of ['a', 'b', 'lazy', 'leaf', 'other']) graph.add(id)
  graph.link('a', 'b', 'static')
  graph.link('b', 'a', 'static')
  graph.link('a', 'lazy', 'dynamic')
  graph.link('a', 'lazy', 'optional', 'one')
  graph.link('lazy', 'leaf', 'media')
  graph.link('lazy', 'b', 'static')
  graph.link('a', 'other', 'optional', 'two')
  assert.throws(() => graph.link('b', 'missing', 'static'), /Unknown edge/)
  assert.throws(() => graph.link('a', 'b', 'mystery'), /Unknown edge kind/)
  const { entries, components } = graph.finish({ one: 'a', two: 'a' })
  assert.deepEqual(entries.one, { entry: 'a', critical: ['a', 'b'], optional: ['lazy', 'leaf'] })
  assert.deepEqual(entries.two.optional, ['other'])
  assert.ok(components.some(group => group.join() === 'a,b,lazy'))
  graph.add('orphan')
  assert.throws(() => graph.finish({ one: 'a', two: 'a' }), /Orphan/)
  assert.throws(() => stronglyConnected({ a: ['unknown'] }), /Unknown/)
})

test('rejects computed, unregistered and escaping paths before compilation', async () => {
  const check = js => checkDynamicImports(js, 'src/a.js', new Set(['src/b.js']))
  check("import('./b.js')")
  for (const js of ['import(x)', 'import /* chunk */ (x)', "import('./'+'b.js')", "import('./c.js')"]) assert.throws(() => check(js))
  for (const path of ['../../x', './x?y', './%252e', './a//b', 'https://x', '/x', './a\\b', './ ']) {
    assert.throws(() => resolveEdge('src/a.js', path))
  }
  await assert.rejects(build({ commit, out: tools, inventory: {} }), /external/)
})

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sg-graph-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(dir, 'source')
  function put(path, contents) {
    mkdirSync(dirname(join(source, path)), { recursive: true })
    writeFileSync(join(source, path), contents)
  }
  const entries = {}
  for (const key of ['index', 'worlds', 'custom', 'tavern', 'classic', 'kiln']) {
    entries[key] = { script: 'boot.js', styles: ['ui/main.css'], optional: ['story-quick'] }
    put(key + '.html', '<html><head><link rel="stylesheet" href="./ui/main.css"><link rel="icon" href="./icon.svg">' +
      '<script type="module" src="./boot.js"></script></head><body><noscript><a href="./worlds.html">Go</a></noscript></body></html>')
  }
  put('boot.js', "import {a} from './a.js';console.log(a,globalThis.__SG_ASSET_URLS__);globalThis.lazy=()=>import('./lazy.js')")
  put('a.js', "import {b} from './b.js';export function a(){return b()}")
  put('b.js', "import {a} from './a.js';export function b(){return a}")
  put('lazy.js', "export {a} from './a.js'")
  put('ui/main.css', '@import "./nested.css";.a{filter:url(#blur)}')
  put('ui/nested.css', '.a{background:url(../icon.svg)}')
  put('late.svg', '<svg id="late"/>')
  put('icon.svg', '<svg/>')
  put('alias.svg', '<svg/>')
  put('worker.js', 'self.onmessage=()=>{}')
  put('manifest.webmanifest', '{"icons":[{"src":"./icon.svg"}]}')
  const inventory = {
    entries, worker: 'worker.js', packages: { 'story-quick': { script: 'lazy.js', critical: ['late.svg'] } },
    cssImports: ['ui/nested.css'],
    assets: [{ path: 'icon.svg', modes: ['index'] }, { path: 'alias.svg' }, { path: 'late.svg', modes: ['story-quick'] }]
  }
  put('fixture.mjs', 'export const getSourceInventory=()=>(' + JSON.stringify(inventory) + ')')
  return { dir, source, put, inventory }
}

if (installed) test('real CLI builds identical site and metadata, including cyclic inputs and split outputs', async t => {
  const { dir, source, inventory } = fixture(t)
  const run = out => JSON.parse(execFileSync(process.execPath, [join(tools, 'build.mjs'),
    '--commit', commit, '--out', out, '--source', source, '--inventory', join(source, 'fixture.mjs')]))
  const site = join(dir, 'first'), other = join(dir, 'second')
  const version = run(site)
  assert.deepEqual(run(other), version)
  function snapshot(path) {
    return readdirSync(path, { recursive: true, withFileTypes: true }).filter(f => f.isFile())
      .map(f => [join(f.parentPath, f.name).slice(path.length), sha256(readFileSync(join(f.parentPath, f.name)))]).sort()
  }
  for (const suffix of ['', '.metadata']) assert.deepEqual(snapshot(site + suffix), snapshot(other + suffix))
  const { buildId, manifestUrl, manifestSha256 } = version
  const prefix = 'r/' + buildId + '/'
  assert.deepEqual(version, { schema: 'release/1', buildId, manifestUrl: prefix + 'assets.' + manifestSha256 + '.json', manifestSha256 })
  assert.deepEqual(json(join(site, prefix, 'version.json')), version)
  assert.equal(sha256(readFileSync(join(site, manifestUrl))), manifestSha256)
  const manifest = json(join(site, manifestUrl))
  const { entries, assets } = manifest
  assert.deepEqual(manifest, { schema: 'assets/1', buildId, entries, assets })
  const { neutral, inputComponents } = json(site + '.metadata/graph.json')
  assert.equal(buildIdFor(commit, neutral), buildId)
  assert.ok(inputComponents.some(group => group.join() === 'a.js,b.js'))
  assert.equal(Object.keys(entries).length, 7)
  assert.ok(entries.index.optional.includes(entries['story-quick'].entry))
  assert.equal(entries.index.critical.some(id => entries.index.optional.includes(id)), false)
  const html = readFileSync(join(site, prefix, 'index.html'), 'utf8')
  assert.ok(html.includes(buildId) && html.includes('version.json') && html.includes('<noscript>'))
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('type="module"'))
  assert.equal(html.match(/integrity="sha256-/g).length, 2)
  const map = JSON.parse(html.match(/type="importmap">([^<]+)/)[1])
  for (const [id, record] of Object.entries(assets)) {
    const bytes = readFileSync(join(site, record.url))
    assert.deepEqual(record, { bytes: bytes.length, sha256: sha256(bytes), imports: record.imports, url: record.url })
    for (const next of record.imports) assert.ok(assets[next])
    if (id.startsWith('js/')) assert.equal(map.integrity['./' + record.url], 'sha256-' + Buffer.from(record.sha256, 'hex').toString('base64'))
    if (id.endsWith('.css')) {
      assert.ok(bytes.toString().includes(sha256('<svg/>') + '.svg'))
      assert.match(bytes.toString(), /url\(#blur\)/)
    }
    assert.ok(!bytes.includes(source))
  }
  const pwa = json(join(site, prefix, 'manifest.webmanifest'))
  assert.deepEqual([pwa.id, pwa.scope, pwa.start_url], ['../../', '../../', '../../'])
  assert.equal(pwa.icons[0].src, '../../o/' + sha256('<svg/>') + '.svg')
  assert.equal(readdirSync(join(site, 'o')).length, 3)
  const late = 'o/' + sha256('<svg id="late"/>') + '.svg'
  assert.ok(entries.index.optional.includes(late))
  assert.ok(entries['story-quick'].critical.includes(late))
  const boot = entries.index.critical.find(id => id.startsWith('js/boot-'))
  const script = 'console.log=(fn,table)=>process.stdout.write(JSON.stringify(table));await import(process.argv[1]);await globalThis.lazy()'
  const table = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script, join(site, prefix, boot)]))
  assert.deepEqual(table, { index: { './icon.svg': 'o/' + sha256('<svg/>') + '.svg' }, 'story-quick': { './late.svg': late } })
  const early = html.match(/<script>([^<]+)<\/script>/)[1]
  for (const base of ['https://example.org/', 'https://example.org/sgstory/']) {
    for (const path of ['', 'index.html', prefix + 'index.html']) {
      const document = { createElement: () => ({}), head: { append: el => assert.equal(el.href, base) } }
      const context = { URL, document, location: { href: base + path + '?path=/bad#other' } }
      runInNewContext(early, context)
      assert.equal(context.__SG_RELEASE__.base.href, base)
      assert.equal(context.__SG_RELEASE__.versionUrl, prefix + 'version.json')
      assert.equal(context.__SG_RELEASE__.buildId, buildId)
    }
  }
  await assert.rejects(build({ source, commit, inventory, out: site }), /empty directory/)
})

if (installed) test('real plugin rejects broken inventory and computed imports', async t => {
  const { dir, source, put, inventory } = fixture(t)
  const run = () => build({ source, commit, inventory, out: join(dir, 'out') })
  put('boot.js', "import('./' + 'lazy.js')")
  await assert.rejects(run(), /Computed dynamic/)
  put('boot.js', "import('./unknown.js')")
  await assert.rejects(run(), /Unknown dynamic/)
  put('boot.js', "import './missing.js'")
  await assert.rejects(run(), /ENOENT/)
  put('ui/main.css', 'a{background:url(../../outside.svg)}')
  await assert.rejects(run(), /Invalid source path/)
})
