import { createHash } from 'node:crypto'
import { posix } from 'node:path'

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

// Write keys directly. JSON.stringify(object) would reorder integer-like keys.
export function canonical(value) {
  function encode(v) {
    if (Array.isArray(v)) return '[' + Array.from(v, encode).join(',') + ']'
    if (v && typeof v === 'object' && [null, Object.prototype].includes(Object.getPrototypeOf(v))) {
      return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + encode(v[k])).join(',') + '}'
    }
    if (v === null || ['string', 'boolean'].includes(typeof v) || Number.isSafeInteger(v)) return JSON.stringify(v)
    throw new Error('Non-canonical JSON value')
  }
  return encode(value) + '\n'
}

export function buildIdFor(commit, table) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('Expected lowercase commit SHA')
  return commit + '-' + sha256(canonical(table))
}

export function sourcePath(path) {
  if (typeof path !== 'string' || !/^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/.test(path)
      || path.split('/').includes('node_modules')) throw new Error('Invalid source path: ' + path)
  return path
}

export function resolveEdge(from, specifier) {
  if (!/^\.{1,2}\//.test(specifier) || /\/\/|[\\%?#]|\/\.\//.test(specifier)) {
    throw new Error('Invalid edge: ' + specifier)
  }
  return sourcePath(posix.join(posix.dirname(sourcePath(from)), specifier))
}

// Only literal local imports. Check before bundling (constant folding can hide
// concatenation and tree shaking can discard an entire invalid branch).
export function checkDynamicImports(source, from, allowed) {
  const trivia = /(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n\r]*)*/y
  for (const match of source.matchAll(/\bimport\b/g)) {
    trivia.lastIndex = match.index + 6
    trivia.exec(source)
    if (source[trivia.lastIndex] !== '(') continue
    trivia.lastIndex++
    trivia.exec(source)
    const literal = /^(["'])([\w./-]+)\1\s*\)/.exec(source.slice(trivia.lastIndex))
    if (!literal) throw new Error('Computed dynamic import in ' + from)
    const path = resolveEdge(from, literal[2])
    if (!allowed.has(path)) throw new Error('Unknown dynamic import: ' + path)
  }
}

export function stronglyConnected(adjacency) {
  const order = new Map(), low = new Map(), active = new Set(), stack = [], groups = []
  function visit(id) {
    if (!Object.hasOwn(adjacency, id)) throw new Error('Unknown edge: ' + id)
    low.set(id, order.size)
    order.set(id, order.size)
    stack.push(id)
    active.add(id)
    for (const next of adjacency[id]) {
      if (!order.has(next)) {
        visit(next)
        low.set(id, Math.min(low.get(id), low.get(next)))
      } else if (active.has(next)) low.set(id, Math.min(low.get(id), order.get(next)))
    }
    if (low.get(id) !== order.get(id)) return
    const group = []
    do {
      group.push(stack.pop())
      active.delete(group.at(-1))
    } while (group.at(-1) !== id)
    groups.push(group.sort())
  }
  for (const id of Object.keys(adjacency).sort()) if (!order.has(id)) visit(id)
  return groups
}

const isOptional = edge => edge.kind === 'optional' || edge.kind === 'worker'
const appliesTo = (edge, mode) => edge.mode === null || edge.mode === mode

export function createGraph() {
  const edges = new Map()
  function add(id) {
    if (!edges.has(id)) edges.set(id, [])
  }
  function link(from, to, kind, mode = null, packageKey = null) {
    if (!edges.has(from) || !edges.has(to)) throw new Error('Unknown edge: ' + from + ' -> ' + to)
    if (!['static', 'dynamic', 'style', 'media', 'required', 'optional', 'worker', 'manifest'].includes(kind)) {
      throw new Error('Unknown edge kind: ' + kind)
    }
    const list = edges.get(from)
    if (!list.some(e => e.to === to && e.kind === kind && e.mode === mode && e.packageKey === packageKey)) {
      list.push({ to, kind, mode, packageKey })
    }
  }
  function finish(roots) {
    const imports = {}, entries = {}, covered = new Set()
    for (const [id, list] of edges) {
      imports[id] = [...new Set(list.map(e => e.to))].sort()
      for (const e of list) {
        if (e.mode !== null && !Object.hasOwn(roots, e.mode)) throw new Error('Unknown mode')
        if (e.packageKey !== null && roots[e.packageKey] !== e.to) throw new Error('Unknown package')
      }
    }
    const rootIds = new Set(Object.values(roots))
    for (const [mode, entry] of Object.entries(roots)) {
      if (!edges.has(entry)) throw new Error('Unknown root: ' + entry)
      // Resolve the mode's boundaries before walking shared chunks. A dynamic
      // import alone does not make its target a separately installable package.
      const declaredOptional = new Set()
      for (const edge of edges.get(entry)) {
        if (appliesTo(edge, mode) && isOptional(edge)) declaredOptional.add(edge.to)
      }
      const critical = new Set(), optional = new Set()
      const visited = new Set()
      function visit(id, scope) {
        const state = JSON.stringify([id, scope])
        if (visited.has(state)) return
        visited.add(state)
        critical.add(id)
        for (const edge of edges.get(id)) {
          if (!appliesTo(edge, scope) || isOptional(edge)) continue
          if (edge.kind === 'dynamic' && declaredOptional.has(edge.to)) continue
          visit(edge.to, edge.packageKey ?? scope)
        }
      }
      visit(entry, mode)
      // Static requirements win over optional declarations. Keep only the
      // first targets outside the closure, including leaves of shared roots.
      for (const id of critical) {
        covered.add(id)
        for (const next of imports[id]) {
          if (critical.has(next)) continue
          if (!rootIds.has(next) && imports[next].length) throw new Error('Expected optional package or leaf: ' + next)
          optional.add(next)
          covered.add(next)
        }
      }
      entries[mode] = { entry, critical: [...critical].sort(), optional: [...optional].sort() }
    }
    for (const id of edges.keys()) if (!covered.has(id)) throw new Error('Orphan artifact: ' + id)
    return { imports, entries, edges: Object.fromEntries(edges), components: stronglyConnected(imports) }
  }
  return { add, link, finish }
}
