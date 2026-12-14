import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { Script } from 'node:vm'
import { buildIdFor, canonical, checkDynamicImports, createGraph, resolveEdge, sha256, sourcePath, stronglyConnected } from './graph.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../..')
const pages = ['index', 'worlds', 'tavern', 'custom', 'classic', 'kiln']
// Navigation can reach sibling hosts without granting their media to this page.
// P authorizes index's standees and starter cards directly. Even story-quick
// includes the full Pantheon inventory, so index needs no package expansion.
function ownsPackage(entry, pkg) {
  if (pkg.startsWith('table-')) return ['worlds', 'custom', 'tavern'].includes(entry)
  if (entry === 'worlds') return ['story-quick', 'story-current', 'story-legacy', 'story-returns'].includes(pkg)
  if (entry === 'custom') return pkg === 'sandbox-editor'
  if (entry === 'tavern') return pkg === 'tavern-lobby'
  return false
}

// The worker stores critical assets only. Charge dynamically mounted sheets
// to the package that needs them, keeping the launcher independent of hosts.
const hostSheets = {
  'story-quick': ['entry', 'lifecycle', 'context'],
  'story-current': ['main', 'worlds', 'battle-stage', 'minigame', 'arc-panels', 'arc-stage', 'arc-art', 'lifecycle', 'context'],
  'sandbox-editor': ['main', 'worlds', 'battle-stage', 'minigame', 'sandbox-entry', 'lifecycle', 'context'],
  'tavern-lobby': ['main', 'worlds', 'minigame', 'tavern', 'lifecycle', 'context'],
  kiln: ['worlds']
}

// A host can draw an optional table without needing its artwork offline
// until that table is selected. Hashed URLs no longer encode the art directory.
export function requiresArt(key, { path, modes = [] }, hasCinema) {
  if (!path.endsWith('.webp') || !modes.includes(key)) return false
  if (path.startsWith('assets/art/pantheon/')) {
    return key === (hasCinema ? 'table-cup-cinema' : 'table-kiln-cup-duel')
  }
  return key === 'story-current' || key === 'sandbox-editor'
}

const placeholder = '0'.repeat(40) + '-' + '0'.repeat(64)
const options = {
  bundle: true, minify: true, metafile: true, write: false, target: 'es2022',
  charset: 'utf8', legalComments: 'none', logLevel: 'silent'
}
const jsOptions = {
  ...options, format: 'esm', splitting: true, outdir: 'js',
  entryNames: '[name]-[hash]', chunkNames: 'chunk-[hash]'
}
const digest = bytes => ({ sha256: sha256(bytes), bytes: bytes.length })
const sri = file => 'sha256-' + Buffer.from(file.sha256, 'hex').toString('base64')
const sorted = values => [...new Set(values)].sort()

function external(path, roots) {
  let parent = resolve(path)
  while (!existsSync(parent)) parent = dirname(parent)
  const target = resolve(realpathSync(parent), relative(parent, resolve(path)))
  if (roots.some(root => target === root || target.startsWith(root + '/'))) throw new Error('Output must be external')
  if (existsSync(target) && readdirSync(target).length) throw new Error('Expected empty directory: ' + target)
  return target
}

function reader(root, tracked) {
  return path => {
    const file = resolve(root, sourcePath(path))
    if (tracked && !tracked.has(path)) throw new Error('Untracked input: ' + path)
    if (realpathSync(file) !== file) throw new Error('Symlink in source: ' + path)
    const bytes = readFileSync(file)
    if (!bytes.length) throw new Error('Empty file: ' + path)
    return bytes
  }
}

function sourceTree(root, commit, inventory) {
  if (inventory.tree != null && !/^[0-9a-f]{40}$/.test(inventory.tree)) throw new Error('Invalid tree')
  if (!existsSync(resolve(root, '.git'))) return { tree: inventory.tree ?? null }
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  if (git('rev-parse', 'HEAD') !== commit || git('status', '--porcelain', '--untracked-files=no')) {
    throw new Error('Expected clean tracked source at specified commit')
  }
  const tree = git('rev-parse', 'HEAD^{tree}')
  if (inventory.tree && inventory.tree !== tree) throw new Error('Source tree mismatch')
  return { tree, tracked: new Set(git('ls-files', '-z').split('\0')) }
}

function compileAssetMap(source, lookup) {
  const built = 'const ASSET_BUILT = false;'
  const map = 'const ASSET_MAP = null;'
  for (const marker of [built, map]) {
    if (source.split(marker).length !== 2) throw new Error('Expected exactly one asset marker: ' + marker)
  }
  const rows = Object.keys(lookup).sort().map(key =>
    JSON.stringify(key) + ':Object.freeze(' + canonical(lookup[key]) + ')')
  return source.replace(built, 'const ASSET_BUILT = true;')
    .replace(map, () => 'const ASSET_MAP = Object.freeze({' + rows.join(',') + '});')
}

async function javascript(esbuild, root, read, scripts, dynamic, lookup) {
  const plugin = {
    name: 'registered-inputs',
    setup(build) {
      build.onResolve({ filter: /.*/ }, args => {
        const path = args.kind === 'entry-point' ? sourcePath(args.path.replace(/^\.\//, ''))
          : resolveEdge(relative(root, args.importer), args.path)
        if (!/\.m?js$/.test(path) || !['entry-point', 'import-statement', 'dynamic-import'].includes(args.kind)
            || (args.kind === 'dynamic-import' && !dynamic.has(path))) throw new Error('Unknown JS edge: ' + path)
        return { path: resolve(root, path) }
      })
      build.onLoad({ filter: /.*/, namespace: 'file' }, args => {
        const path = relative(root, args.path)
        const source = read(path).toString()
        const contents = path === 'src/ui/asset-url.js' ? compileAssetMap(source, lookup) : source
        checkDynamicImports(contents, path, dynamic)
        return { contents, loader: 'js' }
      })
    }
  }
  const result = await esbuild.build({
    ...jsOptions, absWorkingDir: root, entryPoints: scripts, plugins: [plugin],
    logOverride: { 'unsupported-dynamic-import': 'error', 'unsupported-require-call': 'error' }
  })
  if (result.warnings.length) throw new Error(result.warnings[0].text)
  return result
}

// esbuild parses CSS tokens and inlines registered @imports. External URLs
// are already final sibling leaf names, so no textual CSS substitution.
async function stylesheet(esbuild, root, read, path, styles, media) {
  const dependencies = new Set()
  const plugin = {
    name: 'css-leaves',
    setup(build) {
      build.onResolve({ filter: /.*/ }, args => {
        if (args.kind === 'entry-point') return { path: resolve(root, path) }
        if (args.kind === 'url-token' && /^(?:#|data:image\/svg\+xml[,;])/i.test(args.path)) {
          return { path: args.path, external: true }
        }
        const target = resolveEdge(relative(root, args.importer), args.path.startsWith('.') ? args.path : './' + args.path)
        if (args.kind === 'import-rule' && styles.has(target)) return { path: resolve(root, target) }
        if (args.kind !== 'url-token' || !media.has(target)) throw new Error('Unknown CSS edge: ' + target)
        dependencies.add(media.get(target))
        return { path: basename(media.get(target)), external: true }
      })
      build.onLoad({ filter: /.*/ }, args => ({ contents: read(relative(root, args.path)), loader: 'css' }))
    }
  }
  const result = await esbuild.build({ ...options, absWorkingDir: root, entryPoints: [path], plugins: [plugin] })
  if (result.warnings.length) throw new Error(result.warnings[0].text)
  return { bytes: result.outputFiles[0].contents, dependencies: sorted(dependencies), inputs: result.metafile.inputs }
}

function bootstrap(buildId, entryKey, versionUrl) {
  const current = new URL(location.href)
  const page = entryKey + '.html'
  if (!current.pathname.endsWith('/' + page) && !(entryKey === 'index' && current.pathname.endsWith('/'))) {
    throw new Error('Unexpected release entry')
  }
  const directory = new URL('.', current)
  const immutable = directory.pathname.endsWith('/r/' + buildId + '/')
  if (!immutable && /\/r\/[^/]+\/$/.test(directory.pathname)) throw new Error('Release mismatch')
  const base = new URL(immutable ? '../../' : './', directory)
  const element = document.createElement('base')
  element.href = base.href
  document.head.append(element)
  globalThis.__SG_RELEASE__ = Object.freeze({ buildId, entryKey, base, versionUrl })

  // Keep URLs inert until the deployment base is installed. Fresh scripts
  // activate the integrity map before the module starts loading.
  const tpl = document.getElementById('sg-boot')
  for (const el of tpl.content.children) {
    const live = document.createElement(el.tagName)
    for (const attr of el.attributes) live.setAttribute(attr.name, attr.value)
    live.textContent = el.textContent
    document.head.append(live)
  }
  tpl.remove()
}

function renderPage(template, key, buildId, boot, styles, icons, js) {
  const prefix = 'r/' + buildId + '/'
  const map = Object.fromEntries(js.map(file => ['./' + prefix + file.id, sri(file)]))
  const activate = '<script>(' + bootstrap.toString() + ')("' + buildId + '","' + key + '","' + prefix + 'version.json")</script>'
  const tags = [
    '<link rel="manifest" href="' + prefix + 'manifest.webmanifest">',
    ...icons.map(id => '<link rel="icon" href="' + id + '">'),
    ...styles.map(file => '<link rel="stylesheet" href="' + file.id + '" integrity="' + sri(file) + '">'),
    '<script type="importmap">' + canonical({ integrity: map }) + '</script>',
    '<script type="module" src="' + prefix + boot.id + '" integrity="' + sri(boot) + '"></script>'
  ]
  const inert = '<template id="sg-boot">' + tags.join('\n') + '</template>'
  return template.replace(/<head\b[^>]*>/i, head => head + '<meta charset="utf-8">')
    .replace(/<\/head>/i, () => inert + activate + '\n</head>')
}

export async function build({ commit, out, source = repo, inventory }) {
  buildIdFor(commit, {})
  const root = realpathSync(source)
  const site = external(out, [root, repo])
  const metadata = external(site + '.meta', [root, repo])
  if (!inventory || typeof inventory === 'string') {
    const url = inventory ? pathToFileURL(resolve(inventory)) : new URL('./sources.mjs', import.meta.url)
    const { getSourceInventory } = await import(url)
    try {
      inventory = await getSourceInventory({ root, source: root })
    } catch (error) {
      // The original P provider passes its one directory argument to path.join.
      if (error.code !== 'ERR_INVALID_ARG_TYPE' || !error.message.startsWith('The "path" argument must be of type string. Received an instance of Object')) throw error
      inventory = await getSourceInventory(root)
    }
  }
  const { tree, tracked } = sourceTree(root, commit, inventory)
  const read = reader(root, tracked)
  const esbuild = await import('esbuild')
  if (esbuild.version !== '0.28.2') throw new Error('Unexpected esbuild version')
  const { assets = [], styles = inventory.css ?? [], cssImports = [], dynamicImports = [],
    worker = 'tools/experience/worker.js', manifest = 'manifest.webmanifest' } = inventory
  const entries = Object.fromEntries(Object.entries(inventory.entries).map(([key, entry]) => [key, {
    ...entry, styles: entry.styles ?? entry.css ?? [], lazyCss: entry.lazyCss ?? [],
    optional: entry.optional ?? inventory.phases?.[key] ?? []
  }]))
  const packages = Object.fromEntries(Object.entries(inventory.packages ?? {}).map(([key, pkg]) =>
    [key, typeof pkg === 'string' ? { script: pkg } : pkg]))
  if (canonical(Object.keys(entries).sort()) !== canonical([...pages].sort())) throw new Error('Expected six entries')
  for (const key of Object.keys(packages)) {
    if (!/^[a-z][a-z0-9-]*$/.test(key) || pages.includes(key)) throw new Error('Invalid package: ' + key)
  }
  const modes = { ...entries, ...packages }
  const hasCinema = Object.hasOwn(modes, 'table-cup-cinema')
  const graph = createGraph(), files = new Map(), paths = new Map(), templates = new Map()
  const lookup = Object.fromEntries(Object.keys(modes).map(key => [key, Object.create(null)]))
  function add(id, contents) {
    const bytes = Buffer.from(contents)
    if (files.has(id) && !files.get(id).bytesData.equals(bytes)) throw new Error('Artifact collision: ' + id)
    graph.add(id)
    files.set(id, { id, ...digest(bytes), bytesData: bytes })
    return id
  }
  function leaf(path, bytes) {
    const id = add('o/' + sha256(bytes) + extname(path), bytes)
    paths.set(path, id)
    return id
  }
  function mapped(path) {
    if (!paths.has(path)) throw new Error('Unknown asset: ' + path)
    return paths.get(path)
  }
  function authorize({ path, logicalId = './' + path, modes: authorized = [] }) {
    sourcePath(logicalId.replace(/^\.\//, ''))
    for (const mode of authorized) {
      if (!Object.hasOwn(modes, mode)) throw new Error('Unknown asset mode: ' + mode)
      const row = lookup[mode]
      if (row[logicalId] && row[logicalId] !== mapped(path)) throw new Error('Ambiguous logical ID')
      row[logicalId] = mapped(path)
    }
  }
  for (const asset of assets) {
    if (!/\.(?:webp|svg|png|jpe?g|gif|avif|woff2?|ico|mp3|ogg|wav)$/.test(asset.path)) throw new Error('Unknown media type')
    leaf(asset.path, read(asset.path))
    authorize(asset)
  }
  const css = {}
  const stylePaths = new Set([...styles.map(s => s.path ?? s), ...pages.flatMap(k => [...entries[k].styles, ...entries[k].lazyCss])])
  const cssAllowed = new Set([...stylePaths, ...cssImports.map(sourcePath)])
  const media = new Map(paths)
  for (const path of sorted(stylePaths)) {
    if (!path.endsWith('.css')) throw new Error('Invalid stylesheet')
    const result = await stylesheet(esbuild, root, read, sourcePath(path), cssAllowed, media)
    const id = leaf(path, result.bytes)
    css[path] = result.inputs
    for (const next of result.dependencies) graph.link(id, next, 'media')
  }
  for (const path of cssImports) {
    if (!path.endsWith('.css') || !Object.values(css).some(inputs => Object.hasOwn(inputs, path))) {
      throw new Error('Unused or invalid CSS import: ' + path)
    }
  }
  for (const style of styles) if (style.path) authorize(style)
  // Keep the graph's direct permissions separate from X's per-entry view.
  for (const [key, entry] of Object.entries(entries)) {
    for (const path of [...entry.styles, ...entry.lazyCss]) authorize({ path, modes: [key] })
  }
  const direct = structuredClone(lookup)
  for (const [key, entry] of Object.entries(entries)) {
    for (const pkg of [...entry.optional, ...(entry.critical ?? [])]) {
      if (!Object.hasOwn(packages, pkg) || !ownsPackage(key, pkg)) continue
      for (const [logicalId, id] of Object.entries(direct[pkg])) {
        const row = lookup[key]
        if (row[logicalId] && row[logicalId] !== id) throw new Error('Ambiguous logical ID')
        row[logicalId] = id
      }
    }
  }
  const scripts = sorted(Object.values(modes).map(m => sourcePath(m.script)))
  const dynamic = new Set([...dynamicImports, ...Object.values(packages).map(p => p.script)].map(sourcePath))
  const { outputFiles, metafile } = await javascript(esbuild, root, read, scripts, dynamic, lookup)
  const js = []
  for (const output of outputFiles) {
    const id = sourcePath(relative(root, output.path))
    if (!/^js\/[\w.-]+-[A-Z0-9]{8}\.js$/.test(id)) throw new Error('Invalid chunk: ' + id)
    add(id, output.contents)
    js.push(files.get(id))
    const input = metafile.outputs[id].entryPoint
    if (input) paths.set(input, id)
  }
  for (const [from, output] of Object.entries(metafile.outputs)) {
    for (const edge of output.imports) {
      if (edge.external || !['import-statement', 'dynamic-import'].includes(edge.kind)) throw new Error('Unknown output edge')
      graph.link(from, edge.path, edge.kind === 'dynamic-import' ? 'dynamic' : 'static')
    }
  }
  const pwa = JSON.parse(read(manifest))
  delete pwa.orientation
  pwa.id = pwa.scope = pwa.start_url = '../../'
  if (!pwa.icons?.length) throw new Error('Missing icons')
  const icons = pwa.icons.map(icon => {
    const path = resolveEdge(manifest, icon.src)
    if (!media.has(path)) throw new Error('Unknown manifest icon: ' + path)
    return mapped(path)
  })
  pwa.icons.forEach((icon, i) => { icon.src = '../../' + icons[i] })
  add('manifest.webmanifest', canonical(pwa))
  for (const icon of icons) graph.link('manifest.webmanifest', icon, 'media')
  const workerBytes = read(worker)
  const workerSource = workerBytes.toString()
  new Script(workerSource, { filename: worker }) // syntax only, classic and self-contained
  checkDynamicImports(workerSource, worker, new Set())
  if (/\bimportScripts\s*\(/.test(workerSource)) throw new Error('External worker dependency')
  add('worker.js', workerBytes)

  const roots = {}
  for (const key of pages) {
    const { html = key + '.html', script, styles = [] } = entries[key]
    const boot = files.get(mapped(script)), sheets = styles.map(path => files.get(mapped(path)))
    const pageIcons = []
    let modules = 0
    const template = read(html).toString().replace(/<meta\s+charset=["']utf-8["']\s*\/?>/gi, '').replace(/<link\b[^>]*>|<script\b[^>]*>\s*<\/script>/gi, tag => {
      const attr = name => new RegExp('\\s' + name + '\\s*=\\s*([\'"])(.*?)\\1', 'i').exec(tag)?.[2]
      if (/^<script/i.test(tag)) {
        if (attr('type') !== 'module' || resolveEdge(html, attr('src')) !== script || ++modules > 1) {
          throw new Error('Unknown boot script: ' + tag)
        }
      } else {
        const path = resolveEdge(html, attr('href'))
        if (attr('rel') === 'icon' && media.has(path)) pageIcons.push(mapped(path))
        else if (!(attr('rel') === 'manifest' && path === manifest)
            && !(attr('rel') === 'stylesheet' && styles.includes(path))) throw new Error('Unknown link: ' + tag)
      }
      return ''
    })
    if (!/<head\b[^>]*>/i.test(template) || !/<\/head>/i.test(template)
        || /<base\b|<script\b[^>]*\bsrc\s*=|\s(?:src|srcset|poster)\s*=|@import|url\(\s*['"]?(?![#'"]|data:image\/svg)/i.test(template)) {
      throw new Error('Unsupported HTML resource: ' + html)
    }
    const render = id => renderPage(template, key, id, boot, sheets, pageIcons, js)
    const id = add(key + '.html', render(placeholder))
    templates.set(id, render)
    roots[key] = id
    graph.link(id, boot.id, 'static')
    for (const sheet of sheets) graph.link(id, sheet.id, 'style')
    for (const icon of pageIcons) graph.link(id, icon, 'media')
    graph.link(id, 'manifest.webmanifest', 'manifest')
    graph.link(id, 'worker.js', 'worker')
  }
  for (const [key, pkg] of Object.entries(packages)) roots[key] = mapped(pkg.script)
  for (const [key, group] of Object.entries(modes)) {
    const linked = new Set((entries[key]?.styles ?? []).map(mapped))
    for (const name of hostSheets[key] ?? []) {
      const path = 'src/ui/styles/' + name + '.css'
      if (!stylePaths.has(path)) continue
      const id = mapped(path)
      graph.link(roots[key], id, 'required', key)
      linked.add(id)
    }
    for (const asset of assets) {
      if (!requiresArt(key, asset, hasCinema)) continue
      const id = mapped(asset.path)
      graph.link(roots[key], id, 'required', key)
      linked.add(id)
    }
    for (const id of sorted(Object.values(direct[key]))) {
      if (!linked.has(id)) graph.link(roots[key], id, 'optional', key)
    }
    if (key === 'story-current') {
      for (const pkg of ['story-legacy', 'story-returns']) {
        if (Object.hasOwn(packages, pkg)) graph.link(roots[key], roots[pkg], 'optional', key, pkg)
      }
    }
    for (const kind of ['critical', 'optional']) {
      for (const path of group[kind] ?? []) {
        const pkg = Object.hasOwn(packages, path) ? path : null
        const target = pkg ? roots[pkg] : mapped(path)
        if (kind === 'optional' && linked.has(target)) continue
        graph.link(roots[key], target, kind === 'critical' ? 'required' : 'optional', key, pkg)
      }
    }
  }
  const result = graph.finish(roots)
  const inputs = Object.entries(metafile.inputs).map(([path, input]) => [
    path, input.imports.map(edge => edge.path)
  ])
  const inputComponents = stronglyConnected(Object.fromEntries(inputs))
  const recipe = {
    node: process.version, npm: '9.2.0', platform: process.platform, arch: process.arch,
    esbuild: esbuild.version, options: jsOptions,
    fingerprints: Object.fromEntries(['package.json', 'package-lock.json', 'graph.mjs', 'build.mjs']
      .map(path => [path, sha256(readFileSync(resolve(here, path)))]))
  }
  const neutral = {
    recipe, entries: result.entries, edges: result.edges,
    files: Object.fromEntries([...files].map(([id, { sha256, bytes }]) => [id, { sha256, bytes }])),
    templates: Object.fromEntries([...templates].map(([id, render]) => [id, render(placeholder)]))
  }
  const buildId = buildIdFor(commit, neutral)
  const prefix = 'r/' + buildId + '/'
  const records = {}
  function write(dir, path, bytes) {
    const file = resolve(dir, sourcePath(path))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, bytes, { flag: 'wx' })
    const actual = readFileSync(file)
    if (!actual.equals(Buffer.from(bytes))) throw new Error('Disk mismatch: ' + path)
    return digest(actual)
  }
  for (const [id, file] of files) {
    const url = id.startsWith('o/') ? id : prefix + id
    const bytes = templates.has(id) ? templates.get(id)(buildId) : file.bytesData
    records[id] = { url, ...write(site, url, bytes), imports: result.imports[id] }
  }
  // Replay the dedicated template slots only, never search/replace IDs in application bytes.
  const reconstructed = {}
  for (const [id, record] of Object.entries(records)) {
    const bytes = readFileSync(resolve(site, record.url))
    const render = templates.get(id)
    if (render && !bytes.equals(Buffer.from(render(buildId)))) throw new Error('Template mismatch: ' + id)
    reconstructed[id] = digest(render ? Buffer.from(render(placeholder)) : bytes)
  }
  if (buildIdFor(commit, { ...neutral, files: reconstructed }) !== buildId) throw new Error('Neutral graph mismatch')
  const manifestBytes = canonical({ schema: 'assets/1', buildId, entries: result.entries, assets: records })
  const manifestSha256 = sha256(manifestBytes)
  const manifestUrl = prefix + 'assets.' + manifestSha256 + '.json'
  const version = { schema: 'release/1', buildId, manifestUrl, manifestSha256 }
  write(site, manifestUrl, manifestBytes)
  const versionBytes = canonical(version)
  write(site, prefix + 'version.json', versionBytes)

  // Pointers are derived only after sealing the immutable graph.
  for (const key of pages) write(site, key + '.html', readFileSync(resolve(site, prefix + key + '.html')))
  write(site, 'sw.js', readFileSync(resolve(site, prefix + 'worker.js')))
  write(site, 'version.json', versionBytes)
  for (let i = 0; i < 64; i++) write(site, 'checks/' + String(i).padStart(2, '0') + '.json', versionBytes)
  write(site, 'manifest.webmanifest', canonical({
    ...pwa, id: './', scope: './', start_url: './',
    icons: pwa.icons.map((icon, i) => ({ ...icon, src: './' + icons[i] }))
  }))

  write(metadata, 'graph.json', canonical({ neutral, inputComponents, components: result.components, css }))
  write(metadata, 'metafile.json', canonical(metafile))
  write(metadata, 'provenance.json', canonical({
    commit, tree, ...version, recipe, toolchain: recipe, files: records, paths: Object.fromEntries(paths), lookup
  }))
  return version
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: Object.fromEntries(['commit', 'out', 'source', 'inventory'].map(name => [name, { type: 'string' }]))
  })
  if (!values.commit || !values.out) throw new Error('Expected --commit <sha40> --out <externalDir>')
  process.stdout.write(canonical(await build(values)))
}
