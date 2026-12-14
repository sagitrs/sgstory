import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { createCustomRun } from '../../src/engine/custom-run.js'
import { build, requiresArt } from '../../tools/experience/build.mjs'
import { buildIdFor, canonical, checkDynamicImports, createGraph, resolveEdge, sha256, stronglyConnected } from '../../tools/experience/graph.mjs'

const tools = resolve(import.meta.dirname, '../../tools/experience')
const installed = existsSync(join(tools, 'node_modules/esbuild/package.json'))
const json = file => JSON.parse(readFileSync(file))
const commit = 'abcde'.repeat(8)

test('custom runs normalize negative zero and preserve other numeric and string seeds', () => {
  const state = createCustomRun({ seed: -0 })
  assert.equal(Object.is(state.seed, 0), true)
  assert.equal(Object.is(state.seed, -0), false)
  for (const seed of [0, -1, 42, '0', '-0']) {
    assert.equal(createCustomRun({ seed }).seed, seed)
  }
})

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

test('cycles terminate, critical manifests expand and optional packages stop at their roots', () => {
  const graph = createGraph()
  for (const id of ['a', 'b', 'lazy', 'leaf', 'other', 'second', 'manifest', 'icon']) graph.add(id)
  graph.link('a', 'b', 'static')
  graph.link('b', 'a', 'static')
  graph.link('a', 'lazy', 'dynamic')
  graph.link('a', 'lazy', 'optional', 'one')
  graph.link('lazy', 'leaf', 'media')
  graph.link('lazy', 'b', 'static')
  graph.link('second', 'other', 'optional', 'two')
  graph.link('second', 'manifest', 'manifest')
  graph.link('manifest', 'icon', 'media')
  assert.throws(() => graph.link('b', 'missing', 'static'), /Unknown edge/)
  assert.throws(() => graph.link('a', 'b', 'mystery'), /Unknown edge kind/)
  const { entries, components } = graph.finish({ one: 'a', two: 'second', pkg: 'lazy' })
  assert.deepEqual(entries.one, { entry: 'a', critical: ['a', 'b'], optional: ['lazy'] })
  assert.deepEqual(entries.pkg.critical, ['a', 'b', 'lazy', 'leaf'])
  assert.deepEqual(entries.two.critical, ['icon', 'manifest', 'second'])
  assert.throws(() => graph.finish({ one: 'a', two: 'second' }), /optional package or leaf/)
  assert.deepEqual(entries.two.optional, ['other'])
  assert.ok(components.some(group => group.join() === 'a,b,lazy'))
  graph.add('orphan')
  assert.throws(() => graph.finish({ one: 'a', two: 'second', pkg: 'lazy' }), /Orphan/)
  assert.throws(() => stronglyConnected({ a: ['unknown'] }), /Unknown/)
})

test('only declared dynamic targets stop traversal of a shared chunk', () => {
  const graph = createGraph()
  for (const id of ['entry', 'shared', 'internal', 'helper', 'legacy', 'reader']) graph.add(id)
  graph.link('entry', 'shared', 'static')
  graph.link('shared', 'legacy', 'dynamic')
  graph.link('shared', 'internal', 'dynamic')
  graph.link('internal', 'helper', 'static')
  graph.link('helper', 'shared', 'static')
  graph.link('legacy', 'reader', 'static')
  graph.link('entry', 'legacy', 'optional', 'current', 'legacy')
  graph.link('entry', 'helper', 'optional', 'current')
  const { entries } = graph.finish({ current: 'entry', legacy: 'legacy', other: 'shared' })
  assert.deepEqual(entries.current.critical, ['entry', 'helper', 'internal', 'shared'])
  assert.deepEqual(entries.current.optional, ['legacy'])
  assert.deepEqual(entries.legacy.critical, ['legacy', 'reader'])
  assert.deepEqual(entries.other.critical, ['helper', 'internal', 'legacy', 'reader', 'shared'])
  assert.deepEqual(entries.other.optional, [])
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
    entries[key] = { script: 'src/ui/boot.js', css: ['ui/main.css'] }
    put(key + '.html', '<html><head><link rel="stylesheet" href="./ui/main.css"><link rel="icon" href="./icon.svg">' +
      '<script type="module" src="./src/ui/boot.js"></script></head><body><noscript><a href="./worlds.html">Go</a></noscript></body></html>')
  }
  entries.kiln.lazyCss = ['ui/kiln.css']
  entries.worlds.optional = ['story-quick']
  put('src/ui/asset-url.js', `
    const ASSET_BUILT = false;
    const ASSET_MAP = null;
    export const table = ASSET_BUILT ? ASSET_MAP : new URL('../../', import.meta.url);
  `)
  put('src/ui/boot.js', "import {a} from './a.js';import {table} from './asset-url.js';console.log(a,table);globalThis.lazy=()=>import('./lazy.js')")
  put('src/ui/a.js', "import {b} from './b.js';export function a(){return b()}")
  put('src/ui/b.js', "import {a} from './a.js';export function b(){return a}")
  put('src/ui/lazy.js', "export {a} from './a.js'")
  put('src/ui/other.js', 'export const other = 1')
  put('ui/kiln.css', '.kiln{color:red}')
  put('ui/package.css', '.story{color:blue}')
  put('ui/main.css', '@import "./nested.css";.a{filter:url(#blur)}')
  put('ui/nested.css', '.a{background:url(../icon.svg)}')
  put('card.webp', 'story card')
  put('other.webp', 'other card')
  put('late.svg', '<svg id="late"/>')
  put('icon.svg', '<svg/>')
  put('alias.svg', '<svg/>')
  put('worker.js', 'self.onmessage=()=>{}')
  put('manifest.webmanifest', '{"icons":[{"src":"./icon.svg"}]}')
  const inventory = {
    entries, worker: 'worker.js', packages: {
      'story-quick': { script: 'src/ui/lazy.js', critical: ['late.svg'] }, 'sandbox-editor': 'src/ui/other.js'
    },
    phases: { index: ['story-quick'], custom: ['sandbox-editor'] },
    styles: ['ui/main.css', { path: 'ui/package.css', modes: ['story-quick'] }],
    cssImports: ['ui/nested.css'],
    assets: [{ path: 'icon.svg', modes: ['index'] }, { path: 'alias.svg' }, { path: 'late.svg' },
      { path: 'card.webp', logicalId: './assets/art/card.webp', modes: ['story-quick'] },
      { path: 'other.webp', modes: ['sandbox-editor'] }]
  }
  put('fixture.mjs', `
    export function getSourceInventory({root, source}) {
      if (!root || root !== source) throw Error('missing inventory directory')
      return ${JSON.stringify(inventory)}
    }
  `)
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
  for (const suffix of ['', '.meta']) assert.deepEqual(snapshot(site + suffix), snapshot(other + suffix))
  const { buildId, manifestUrl, manifestSha256 } = version
  const prefix = 'r/' + buildId + '/'
  assert.deepEqual(version, { schema: 'release/1', buildId, manifestUrl: prefix + 'assets.' + manifestSha256 + '.json', manifestSha256 })
  assert.deepEqual(json(join(site, prefix, 'version.json')), version)
  assert.equal(sha256(readFileSync(join(site, manifestUrl))), manifestSha256)
  const manifest = json(join(site, manifestUrl))
  const { entries, assets } = manifest
  assert.deepEqual(manifest, { schema: 'assets/1', buildId, entries, assets })
  const { neutral, inputComponents } = json(site + '.meta/graph.json')
  const provenance = json(site + '.meta/provenance.json')
  assert.deepEqual(provenance.toolchain, neutral.recipe)
  assert.deepEqual(provenance.recipe, neutral.recipe)
  const { inputs } = json(site + '.meta/metafile.json')
  assert.ok(inputs['src/ui/asset-url.js'])
  for (const path of Object.keys(inputs)) assert.match(path, /^src\/ui\/[\w-]+\.js$/)
  assert.equal(buildIdFor(commit, neutral), buildId)
  const copy = (alias, target = alias) =>
    assert.deepEqual(readFileSync(join(site, alias)), readFileSync(join(site, prefix, target)))
  for (const key of Object.keys(inventory.entries)) {
    copy(key + '.html')
    assert.ok(readFileSync(join(site, key + '.html'), 'utf8').includes(prefix + 'version.json'))
    assert.ok(entries[key].critical.includes('manifest.webmanifest'))
    assert.ok(entries[key].optional.includes('worker.js'))
  }
  copy('sw.js', 'worker.js')
  copy('version.json')
  assert.equal(readdirSync(join(site, 'checks')).length, 64)
  for (let i = 0; i < 64; i++) copy('checks/' + String(i).padStart(2, '0') + '.json', 'version.json')
  assert.ok(inputComponents.some(group => group.join() === 'src/ui/a.js,src/ui/b.js'))
  assert.equal(Object.keys(entries).length, 8)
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
    if (id === provenance.paths['ui/main.css']) {
      assert.ok(bytes.toString().includes(sha256('<svg/>') + '.svg'))
      assert.match(bytes.toString(), /url\(#blur\)/)
    }
    assert.ok(!bytes.includes(source))
  }
  const pwa = json(join(site, prefix, 'manifest.webmanifest'))
  assert.deepEqual([pwa.id, pwa.scope, pwa.start_url], ['../../', '../../', '../../'])
  assert.equal(pwa.icons[0].src, '../../o/' + sha256('<svg/>') + '.svg')
  assert.deepEqual(json(join(site, 'manifest.webmanifest')), {
    id: './', scope: './', start_url: './', icons: [{ src: './o/' + sha256('<svg/>') + '.svg' }]
  })
  assert.equal(readdirSync(join(site, 'o')).length, 7)
  const late = 'o/' + sha256('<svg id="late"/>') + '.svg'
  assert.ok(!entries.index.optional.includes(late))
  assert.ok(entries['story-quick'].critical.includes(late))
  const boot = entries.index.critical.find(id => id.startsWith('js/boot-'))
  for (const [id, asset] of Object.entries(assets)) {
    if (id.startsWith('js/')) assert.doesNotMatch(readFileSync(join(site, asset.url), 'utf8'), /import\.meta|new URL/)
  }
  const script = `
    console.log=(fn,table)=>{
      if (!Object.isFrozen(table) || !Object.values(table).every(Object.isFrozen)) throw Error('mutable map')
      process.stdout.write(JSON.stringify(table))
    }
    await import(process.argv[1])
    await globalThis.lazy()
  `
  const table = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script, join(site, prefix, boot)]))
  assert.deepEqual(table, provenance.lookup)
  const story = { './assets/art/card.webp': provenance.paths['card.webp'], './ui/package.css': provenance.paths['ui/package.css'] }
  assert.deepEqual(table['story-quick'], story)
  assert.deepEqual(table.index, { './icon.svg': provenance.paths['icon.svg'], './ui/main.css': provenance.paths['ui/main.css'] })
  assert.equal(table.worlds['./assets/art/card.webp'], story['./assets/art/card.webp'])
  assert.equal(table.custom['./other.webp'], provenance.paths['other.webp'])
  assert.equal(table.custom['./assets/art/card.webp'], undefined)
  assert.equal(table.kiln['./ui/kiln.css'], provenance.paths['ui/kiln.css'])
  assert.ok(entries.kiln.optional.includes(provenance.paths['ui/kiln.css']))
  for (const id of Object.values(story)) {
    assert.ok(entries['story-quick'].optional.includes(id))
    assert.ok(!entries.index.optional.includes(id))
  }
  for (const { entry, critical, optional } of Object.values(entries)) {
    const reached = new Set([entry])
    for (const id of reached) for (const dep of assets[id].imports) if (!optional.includes(dep)) reached.add(dep)
    assert.deepEqual([...reached].sort(), critical)
    for (const id of optional) assert.ok(!assets[id].imports.length || Object.values(entries).some(e => e.entry === id))
  }
  assert.doesNotMatch(html, /<base\b/i)
  const [, inert, activate] = html.match(/<template id="sg-boot">([\s\S]+?)<\/template><script>([\s\S]+?)<\/script>\s*<\/head>/)
  const tags = inert.matchAll(/<(link|script)\b([^>]*)>(?:([^<]*)<\/script>)?/g)
  const children = Array.from(tags, ([, tagName, attrs, textContent = '']) => ({
    tagName: tagName.toUpperCase(), textContent,
    attributes: Array.from(attrs.matchAll(/(\w+)="([^"]+)"/g), ([, name, value]) => ({ name, value }))
  }))
  for (const base of ['https://example.org/', 'https://example.org/sgstory/']) {
    for (const path of ['', 'index.html', prefix + 'index.html']) {
      const appended = []
      const document = {
        createElement: tagName => ({ tagName, setAttribute(name, value) { this[name] = value } }),
        head: { append: el => appended.push(el) },
        getElementById(id) {
          assert.equal(id, 'sg-boot')
          assert.equal(appended[0].href, base)
          assert.equal(context.__SG_RELEASE__.buildId, buildId)
          return { content: { children }, remove: () => appended.push({ tagName: 'removed' }) }
        }
      }
      const context = { URL, document, location: { href: base + path + '?path=/bad#other' } }
      runInNewContext(activate, context)
      assert.deepEqual(appended.map(el => el.rel ?? el.type ?? el.tagName),
        ['base', 'manifest', 'icon', 'stylesheet', 'importmap', 'module', 'removed'])
      assert.deepEqual(JSON.parse(appended[4].textContent), map)
      assert.equal(appended[5].integrity, map.integrity['./' + appended[5].src])
      assert.equal(context.__SG_RELEASE__.base.href, base)
      assert.equal(context.__SG_RELEASE__.versionUrl, prefix + 'version.json')
      assert.equal(context.__SG_RELEASE__.buildId, buildId)
    }
  }
  await assert.rejects(build({ source, commit, inventory, out: site }), /empty directory/)
})

if (installed && process.env.CHROMIUM_BIN) test('Chrome loads both entry URLs and enforces deep SRI', { timeout: 30000 }, async t => {
  const { openChromium } = await import('../browser/chromium.mjs')
  const { createStaticServer } = await import('../../tools/serve.mjs')
  const { dir, source, put, inventory } = fixture(t)
  put('ui/main.css', '@import "./nested.css";html{--boot-test:ready}')
  const root = join(dir, 'site')
  const { buildId, manifestUrl } = await build({ source, commit, inventory, out: root })
  const { entries, assets } = json(join(root, manifestUrl))
  const deep = entries.classic.critical.find(id => id.startsWith('js/chunk-'))
  assert.ok(deep)
  const server = createStaticServer({ root })
  const misses = []
  server.on('request', (req, res) => res.on('finish', () => {
    if (res.statusCode >= 400) misses.push(req.url)
  }))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const browser = await openChromium(process.env.CHROMIUM_BIN, { url })
  t.after(() => browser.close())
  for (const tamper of [false, true]) {
    if (tamper) writeFileSync(join(root, assets[deep].url), 'globalThis.tampered = true;', { flag: 'a' })
    for (const prefix of ['', 'r/' + buildId + '/']) {
      const page = await browser.newPage()
      await page.command('Network.setCacheDisabled', { cacheDisabled: true })
      const loaded = new Promise(resolve => page.on('Page.loadEventFired', resolve))
      await page.command('Page.navigate', { url: url + prefix + 'classic.html' })
      await loaded
      assert.deepEqual(misses, [])
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--boot-test')), 'ready')
      assert.equal(await page.evaluate(() => document.baseURI), url)
      assert.equal(await page.evaluate(() => document.getElementById('sg-boot') === null), true)
      assert.equal(await page.evaluate(() => typeof globalThis.lazy === 'function'), !tamper)
      if (tamper) {
        assert.equal(await page.evaluate(() => globalThis.tampered === true), false)
        assert.ok(page.errors.some(({ entry }) => entry?.text.includes(deep) && /integrity/i.test(entry.text)))
      } else assert.deepEqual(page.errors, [])
      await page.closePage()
    }
  }
})

if (installed) test('cross-host navigation does not expand entry media permissions', async t => {
  const { dir, source, put, inventory } = fixture(t)
  const story = ['story-quick', 'story-current', 'story-legacy', 'story-returns']
  const tables = ['table-kiln-cup-duel', 'table-cup-cinema']
  const tavern = ['tavern-lobby', ...tables]
  const packages = [...story, ...tavern, 'sandbox-editor']
  for (const pkg of packages) {
    if (!inventory.packages[pkg]) {
      const path = 'src/ui/' + pkg + '.js'
      put(path, 'export const name = ' + JSON.stringify(pkg))
      inventory.packages[pkg] = path
    }
    put(pkg + '.webp', pkg)
    inventory.assets.push({ path: pkg + '.webp', modes: [pkg] })
  }
  for (const entry of Object.values(inventory.entries)) entry.optional = packages
  const pantheon = 'assets/art/pantheon/keeper-calm.webp'
  const starter = 'assets/art/cards/strike.webp'
  put(pantheon, 'keeper')
  put(starter, 'strike')
  inventory.assets.push(
    { path: pantheon, modes: ['story-quick', 'story-current', 'sandbox-editor', 'table-kiln-cup-duel'] },
    { path: starter, modes: ['index', 'story-quick'] }
  )
  const out = join(dir, 'out')
  await build({ source, commit, inventory, out })
  const { lookup, paths } = json(out + '.meta/provenance.json')
  assert.equal(lookup.index['./' + starter], paths[starter])
  assert.equal(lookup.index['./' + pantheon], undefined)
  assert.equal(lookup['story-quick']['./' + pantheon], paths[pantheon])
  for (const key of ['worlds', 'tavern', 'custom']) assert.equal(lookup[key]['./' + pantheon], paths[pantheon])
  const allowed = { index: [], worlds: [...story, ...tables], custom: [...tables, 'sandbox-editor'], tavern, classic: [], kiln: [] }
  for (const [key, owned] of Object.entries(allowed)) {
    assert.deepEqual(packages.filter(pkg => Object.hasOwn(lookup[key], './' + pkg + '.webp')), owned, key)
  }
})

if (installed) test('story-current keeps internal split dependencies and defers legacy, returns and host CSS', async t => {
  const { dir, source, put, inventory } = fixture(t)
  put('src/ui/worlds-app.js', `
    export const load = () => import('./internal.js')
    export const legacy = () => import('./legacy.js')
    export const returns = () => import('./returns.js')
  `)
  for (const name of ['internal', 'legacy', 'returns']) put('src/ui/' + name + '.js', "export { a } from './a.js'")
  Object.assign(inventory.packages, {
    'story-current': 'src/ui/worlds-app.js',
    'story-legacy': 'src/ui/legacy.js',
    'story-returns': 'src/ui/returns.js'
  })
  inventory.dynamicImports = ['src/ui/internal.js']
  const hosts = ['worlds', 'tavern', 'custom', 'kiln']
  put('ui/host.css', '.host{display:grid}')
  inventory.styles.push({ path: 'ui/host.css', modes: hosts })
  const out = join(dir, 'out')
  const version = await build({ source, commit, inventory, out })
  const { assets, entries } = json(join(out, version.manifestUrl))
  const { paths, lookup } = json(out + '.meta/provenance.json')
  const current = entries['story-current']
  const internal = paths['src/ui/internal.js']
  assert.ok(assets[internal].imports.length > 0)
  for (const id of [internal, ...assets[internal].imports]) assert.ok(current.critical.includes(id))
  for (const pkg of ['story-legacy', 'story-returns']) {
    assert.ok(current.optional.includes(entries[pkg].entry))
    assert.ok(!current.critical.includes(entries[pkg].entry))
  }
  const sheet = paths['ui/host.css']
  for (const key of hosts) {
    assert.equal(lookup[key]['./ui/host.css'], sheet)
    assert.ok(entries[key].optional.includes(sheet))
    assert.ok(!entries[key].critical.includes(sheet))
    assert.ok(entries[key].critical.includes(paths['ui/main.css']))
  }
  assert.equal(lookup.classic['./ui/host.css'], undefined)
  assert.ok(!entries.classic.optional.includes(sheet))
})

test('Pantheon art moves from the legacy cup to cinema only when the inventory includes cinema', () => {
  const cup = 'table-kiln-cup-duel', cinema = 'table-cup-cinema'
  const asset = { path: 'assets/art/pantheon/keeper-calm.webp', modes: ['story-current', 'sandbox-editor', cup] }
  assert.deepEqual(asset.modes.filter(key => requiresArt(key, asset, false)), [cup])
  assert.equal(requiresArt(cinema, asset, true), false)
  asset.modes.push(cinema)
  assert.deepEqual(asset.modes.filter(key => requiresArt(key, asset, true)), [cinema])
})

if (installed) test('offline art follows package permissions and keeps Pantheon separate from Story and Sandbox', async t => {
  const { dir, source, put, inventory } = fixture(t)
  const story = 'story-current', sandbox = 'sandbox-editor', table = 'table-kiln-cup-duel'
  for (const key of [story, table]) {
    const path = 'src/ui/' + key + '.js'
    put(path, 'export const name = ' + JSON.stringify(key))
    inventory.packages[key] = path
  }
  inventory.entries.index.optional = [story, sandbox, table]
  const art = [
    ['cards/strike', ['index', story, sandbox, table]],
    ['enemies/slag-runner', [story]],
    ['standees/traveler-male-warrior', ['index', story, sandbox]],
    ['pantheon/keeper-calm', [story, sandbox, table]]
  ]
  for (const [name, modes] of art) {
    const path = 'assets/art/' + name + '.webp'
    put(path, name)
    inventory.assets.push({ path, modes })
  }
  const out = join(dir, 'out')
  const { manifestUrl } = await build({ source, commit, inventory, out })
  const { entries, assets } = json(join(out, manifestUrl))
  const { paths } = json(out + '.meta/provenance.json')
  const ids = art.map(([name]) => paths['assets/art/' + name + '.webp'])
  const [card, enemy, standee, keeper] = ids
  for (const [key, expected] of [
    ['index', []], [story, [card, enemy, standee]], [sandbox, [card, standee, paths['other.webp']]], [table, [keeper]]
  ]) {
    const { entry, critical, optional } = entries[key]
    assert.deepEqual(critical.filter(id => id.endsWith('.webp')), expected.sort(), key)
    for (const id of expected) {
      assert.ok(assets[entry].imports.includes(id))
      assert.ok(!optional.includes(id))
    }
  }
  assert.ok(entries[story].optional.includes(keeper))
  assert.ok(entries[sandbox].optional.includes(keeper))
  assert.ok(entries[table].optional.includes(card))
})

if (installed) test('offline packages include their host sheets without expanding index startup', async t => {
  const { dir, source, put, inventory } = fixture(t)
  const expected = {
    'story-quick': 'entry lifecycle context',
    'story-current': 'main worlds battle-stage minigame arc-panels arc-stage arc-art lifecycle context',
    'sandbox-editor': 'main worlds battle-stage minigame sandbox-entry lifecycle context',
    'tavern-lobby': 'main worlds minigame tavern lifecycle context',
    kiln: 'worlds'
  }
  for (const pkg of ['story-current', 'tavern-lobby']) {
    const path = 'src/ui/' + pkg + '.js'
    put(path, 'export const name = ' + JSON.stringify(pkg))
    inventory.packages[pkg] = path
  }
  inventory.entries.index.optional = Object.keys(inventory.packages)
  const sheet = name => 'src/ui/styles/' + name + '.css'
  const names = new Set(Object.values(expected).join(' ').split(' '))
  for (const name of names) {
    put(sheet(name), '.' + name + '{display:block}')
    inventory.styles.push({ path: sheet(name), modes: ['index', 'worlds', 'custom', 'tavern'] })
  }
  inventory.entries.kiln.lazyCss.push(sheet('worlds'))
  inventory.entries.kiln.optional = [sheet('worlds')]
  const out = join(dir, 'out')
  const { manifestUrl } = await build({ source, commit, inventory, out })
  const { entries, assets } = json(join(out, manifestUrl))
  const { paths } = json(out + '.meta/provenance.json')
  for (const name of names) {
    const id = paths[sheet(name)]
    assert.ok(entries.index.optional.includes(id))
    assert.ok(!entries.index.critical.includes(id))
    for (const [key, list] of Object.entries(expected)) {
      const { entry, critical, optional } = entries[key]
      const required = list.split(' ').includes(name)
      assert.equal(critical.includes(id), required, key + ' / ' + name)
      assert.equal(assets[entry].imports.includes(id), required)
      if (required) assert.ok(!optional.includes(id))
    }
  }
})

if (installed) test('directory inventory provider and unimported asset-url work without markers', async t => {
  const { dir, source, put, inventory } = fixture(t)
  put('src/ui/boot.js', "globalThis.lazy=()=>import('./lazy.js')")
  put('src/ui/asset-url.js', 'throw Error("unused")')
  put('directory.mjs', `
    import { join } from 'node:path'
    export function getSourceInventory(root) {
      join(root, 'index.html')
      return ${JSON.stringify(inventory)}
    }
  `)
  const out = join(dir, 'out')
  await build({ source, commit, inventory: join(source, 'directory.mjs'), out })
  assert.ok(!json(out + '.meta/metafile.json').inputs['src/ui/asset-url.js'])
})

if (installed) test('real plugin rejects broken inventory and computed imports', async t => {
  const { dir, source, put, inventory } = fixture(t)
  const run = () => build({ source, commit, inventory, out: join(dir, 'out') })
  put('src/ui/asset-url.js', 'const ASSET_MAP = null;')
  await assert.rejects(run(), /exactly one asset marker: const ASSET_BUILT/)
  put('src/ui/asset-url.js', 'const ASSET_BUILT = false;const ASSET_MAP = null;const ASSET_MAP = null;')
  await assert.rejects(run(), /exactly one asset marker: const ASSET_MAP/)
  put('src/ui/boot.js', "import('./' + 'lazy.js')")
  await assert.rejects(run(), /Computed dynamic/)
  put('src/ui/boot.js', "import('./unknown.js')")
  await assert.rejects(run(), /Unknown dynamic/)
  put('src/ui/boot.js', "import './missing.js'")
  await assert.rejects(run(), /ENOENT/)
  put('ui/main.css', 'a{background:url(../../outside.svg)}')
  await assert.rejects(run(), /Invalid source path/)
})
