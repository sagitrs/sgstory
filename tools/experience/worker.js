// Keep the protocol predicates identical in the standalone classic worker.
const CACHE_PROTOCOL = 'cache-protocol/1';
const entries = ['index', 'worlds', 'tavern', 'custom', 'classic', 'kiln'];
const build = /^[0-9a-f]{40}-[0-9a-f]{64}$/;
const digest = /^[0-9a-f]{64}$/;
const token = /^[A-Za-z0-9_-]{1,128}$/;
const fields = ['protocol', 'op', 'requestId', 'base', 'buildId', 'manifestSha256', 'entryKey', 'packageKeys'];
const matches = (pattern, value) => typeof value === 'string' && pattern.test(value);
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

function isCacheRequest(m) {
  if (!m || typeof m !== 'object') return false;
  const nonce = Object.hasOwn(m, 'nonce');
  if (!exact(m, nonce ? [...fields, 'nonce'] : fields) || m.protocol !== CACHE_PROTOCOL
    || !['PIN', 'PREPARE', 'VERIFY', 'STATUS', 'INVALIDATE'].includes(m.op)
    || (nonce && (m.op !== 'PIN' || !matches(token, m.nonce)))
    || !matches(token, m.requestId) || !matches(build, m.buildId) || !matches(digest, m.manifestSha256)
    || !entries.includes(m.entryKey) || typeof m.base !== 'string') return false;
  try {
    const url = new URL(m.base);
    if (url.origin + url.pathname !== m.base || !/^\/(?:[\w-]+\/)*$/.test(url.pathname)
      || !(url.protocol === 'https:' || (url.protocol === 'http:'
        && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) return false;
  } catch { return false; }
  const keys = m.packageKeys;
  return Array.isArray(keys) && keys.length > 0 && keys.length <= 64
    && Reflect.ownKeys(keys).length === keys.length + 1 && new Set(keys).size === keys.length
    && Array.from(keys).every(key => matches(/^[a-z][a-z0-9-]{0,63}$/, key));
}

function isCacheReply(reply, request) {
  const extra = ['ok', 'controlled', 'verifiedCount', 'expectedCount'];
  return isCacheRequest(request) && exact(reply, [...Object.keys(request), ...extra])
    && Object.keys(request).every(key => key === 'packageKeys'
      ? Array.isArray(reply[key]) && Reflect.ownKeys(reply[key]).length === request[key].length + 1
        && reply[key].length === request[key].length && request[key].every((v, i) => reply[key][i] === v)
      : reply[key] === request[key])
    && typeof reply.ok === 'boolean' && typeof reply.controlled === 'boolean'
    && Number.isSafeInteger(reply.expectedCount) && Number.isSafeInteger(reply.verifiedCount)
    && reply.verifiedCount >= 0 && reply.verifiedCount <= reply.expectedCount;
}

// Only these selections may use a different package set under the active pin.
function isTableSelection(keys) {
  const table = keys.find(key => key.startsWith('table-'));
  return !!table && (keys.length === 1
    || (keys.length === 2 && keys.includes('tavern-lobby') && table !== 'table-cup-cinema'));
}

const base = self.registration.scope;
const versionPath = id => `r/${id}/version.json`;
const manifestPath = pin => `r/${pin.buildId}/assets.${pin.manifestSha256}.json`;
const html = (id, entry) => `r/${id}/${entry}.html`;
const sameBuild = (a, b) => a?.buildId === b.buildId && a.manifestSha256 === b.manifestSha256;
const clientKey = id => 'client:' + id;
const packageKey = p => [p.buildId, p.manifestSha256, p.entryKey, ...p.packageKeys.toSorted()].join(':');
const pinOf = ({ buildId, manifestSha256, entryKey, packageKeys }) =>
  ({ buildId, manifestSha256, entryKey, packageKeys });

function requireValid(condition) {
  if (!condition) throw new Error('Invalid offline resource');
}

function unavailable(options = [], choose = false, request = null) {
  const accept = request?.headers?.get?.('accept-language') || '';
  const lang = /^en\b/i.test(accept) ? 'en' : /^zh\b/i.test(accept) ? 'zh-CN' : 'zh-CN';
  const links = options.map(({ buildId, entryKey }) =>
    `<li><a href="${base + html(buildId, entryKey)}">${entryKey} · ${buildId}</a></li>`).join('');
  const title = choose ? '选择版本 / Choose a build' : '离线包不可用 / Offline package unavailable';
  return new Response(`<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
    <title>${title}</title><style>
      *{box-sizing:border-box}
      body{margin:auto;max-width:42rem;padding:clamp(24px,6vh,64px) 16px;background:#111822;
        color:#f3f5f8;font:16px/1.5 system-ui,sans-serif;overflow-wrap:anywhere}
      h1{margin:0 0 1.25rem;font-size:clamp(1.4rem,5vw,2rem);line-height:1.3}
      h2{margin:1.75rem 0 .75rem;color:#c4cfdd;font-size:1rem}
      nav{display:flex;flex-wrap:wrap;gap:8px}
      a,button{display:block;min-width:44px;min-height:44px;padding:10px 14px;border:1px solid #54667c;
        border-radius:8px;background:#202e40;color:#f5f8ff;font:inherit;cursor:pointer;text-decoration:none}
      nav>*{flex:auto;text-align:center}
      button:last-child{background:#f6cd85;color:#18202c;border-color:transparent;font-weight:600}
      a:focus-visible,button:focus-visible{outline:3px solid #8edaff;outline-offset:2px}
      ul{list-style:none;margin:0;padding:0;display:grid;gap:10px}
      li{min-width:0;font-size:.875rem}
      li a{color:#b6defc}
    </style></head><body>
    <h1>${title}</h1>
    <p>${lang === 'en' ? 'This offline package is not cached on this device. Connect to the network to download it or choose an available entry below.' : '此离线包尚未缓存到当前设备。请联网后重新下载，或从下方选择已缓存的可用入口。'}</p>
    <nav>
    <a href="${base}">首页 / Home</a>
    <button onclick="history.back()">返回 / Back</button>
    <button onclick="location.reload()">重试 / Retry</button></nav>
    <h2>可用入口 / Available entries</h2><ul>${links}</ul></body></html>`, {
    status: choose ? 200 : 503, headers: { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

async function navigation(event, path) {
  const target = /^r\/([^/]+)\/([a-z]+)\.html$/.exec(path);
  const entry = target?.[2] ?? (path === '' ? 'index' : path.replace(/\.html$/, ''));
  const known = entries.includes(entry) && (target ? build.test(target[1]) : !path || path === entry + '.html');
  const previous = event.replacesClientId || event.clientId;
  const handoff = handoffs.get(previous);
  handoffs.delete(previous);
  const pin = target && handoff?.buildId === target[1] && handoff.entryKey === entry
    ? handoff : previous && await read(clientKey(previous)).catch(() => null);
  const id = target?.[1] || pin?.buildId;
  const wanted = id && html(id, entry);
  const bind = async (record, response) => {
    if (event.resultingClientId) {
      await write(clientKey(event.resultingClientId), { ...pinOf(record), entryKey: entry });
    }
    return response;
  };
  if (!id || !known) {
    if (/^(r|o)\//.test(path)) return unavailable([], false, event.request);
    try {
      const response = await fetch(event.request);
      if (response.ok) return response;
    } catch { /* Try only complete packages below. */ }
  }
  const options = new Map();
  for (const record of await packages().catch(() => [])) {
    if (id && record.buildId !== id) continue;
    if (pin && pin.buildId === id && !sameBuild(pin, record)) continue;
    try {
      const verified = await verify(record);
      for (const key of entries) {
        const resource = html(record.buildId, key);
        if (!verified.pages.has(resource)) continue;
        options.set(resource, { ...record, entryKey: key, response: verified.pages.get(resource) });
      }
      if (options.has(wanted)) return await bind(record, options.get(wanted).response);
    } catch { /* A partial package cannot satisfy a navigation. */ }
  }
  if (known && id) {
    try {
      const response = await network(wanted);
      let graph = graphs.get(id);
      if (!graph && pin?.buildId === id) graph = (await controls(pin)).graph;
      if (graph) await check(response, graph.files.get(wanted));
      else checkHeaders(response, wanted);
      if (graph) await bind(graph.pin, response).catch(() => null);
      return response;
    } catch { return unavailable([...options.values()], false, event.request); }
  }
  const choices = [...options.values()].filter(option => option.entryKey === entry);
  if (known && choices.length === 1) return bind(choices[0], choices[0].response);
  return choices.length > 1
    ? unavailable(choices, true, event.request)
    : unavailable([...options.values()], false, event.request);
}

const graphs = new Map();
const handoffs = new Map();
async function resource(event, path) {
  const id = path.startsWith('r/') && path.split('/')[1];
  const pin = event.clientId && await read(clientKey(event.clientId)).catch(() => null);
  // The independent update verifier must be able to inspect another build's leaves.
  // Its no-store reads are checked by that client and never seed an offline package.
  if (event.request.cache === 'no-store' && event.request.destination === ''
    && (!id || (pin && pin.buildId !== id))) return fetch(event.request);
  if (id && pin && pin.buildId !== id && event.request.destination) return Response.error();
  const selected = id || pin?.buildId;
  let graph = graphs.get(selected);
  for (const record of await packages().catch(() => [])) {
    if (selected && record.buildId !== selected) continue;
    if (pin && pin.buildId === selected && !sameBuild(record, pin)) continue;
    try {
      const cache = await caches.open(record.name);
      const current = graphs.get(record.buildId) || (await controls(record, cache)).graph;
      graph = current;
      const file = current.files.get(path);
      if (!file || !selection(current, record).has(path)) continue;
      const response = await cache.match(base + path);
      await check(response, file);
      return response;
    } catch {
      const client = event.clientId && await self.clients.get(event.clientId);
      if (pin && sameBuild(pin, record)) client?.postMessage({
        protocol: CACHE_PROTOCOL, op: 'INVALIDATE', requestId: crypto.randomUUID(), base, ...pinOf(record),
      });
    }
  }
  if (!graph && pin && pin.buildId === selected) graph = (await controls(pin)).graph;
  // A new online document can request boot modules before its first PIN.
  if (!graph || (!selected && !graph.files.has(path))) {
    const response = await fetch(event.request);
    checkHeaders(response, path);
    if (!id) requireValid(await hash(await response.clone().arrayBuffer()) === path.slice(2, 66));
    return response;
  }
  const file = graph.files.get(path);
  requireValid(file);
  const response = await fetch(event.request);
  await check(response, file);
  return response;
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(base)) return;
  const path = request.url.slice(base.length);
  if (/^(version\.json|checks\/[^/?]+\.json)(?:[?#]|$)/.test(path)) return;
  if (request.mode === 'navigate') {
    event.respondWith(navigation(event, path.split('#')[0]).catch(() => unavailable([], false, event.request)));
  } else if (/^(r|o)\//.test(path)) {
    event.respondWith(validPath(path) ? resource(event, path).catch(() => Response.error()) : Response.error());
  }
});

const mime = {
  html: ['text/html'], js: ['text/javascript', 'application/javascript'], css: ['text/css'],
  json: ['application/json'], webmanifest: ['application/manifest+json', 'application/json'],
  svg: ['image/svg+xml'], webp: ['image/webp'], png: ['image/png'], jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'], avif: ['image/avif'], woff2: ['font/woff2'], mp3: ['audio/mpeg'],
};
function validPath(path) {
  return matches(/^r\/[a-f0-9]{40}-[a-f0-9]{64}\/(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)+$/, path)
    || matches(/^o\/[a-f0-9]{64}\.[a-z0-9]+$/, path);
}
function checkHeaders(response, path) {
  const type = response?.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  requireValid(response?.status === 200 && !response.redirected && response.url === base + path
    && mime[path.split('.').at(-1)]?.includes(type));
}
async function hash(bytes) {
  const result = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(result), b => b.toString(16).padStart(2, '0')).join('');
}
async function check(response, file) {
  checkHeaders(response, file.url);
  const bytes = await response.clone().arrayBuffer();
  requireValid(bytes.byteLength === file.bytes && await hash(bytes) === file.sha256);
}
const network = path => fetch(base + path, {
  method: 'GET', cache: 'no-store', redirect: 'error', credentials: 'omit', mode: 'same-origin',
});

function parse(bytes) {
  const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  let keys = 0;
  const value = JSON.parse(source, (_, item) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) keys += Object.keys(item).length;
    return item;
  });
  // Count member names before duplicate keys were collapsed by JSON.parse.
  requireValid(keys === (source.match(/"(?:[^"\\]|\\.)*"\s*:/g) || []).length);
  return value;
}

function validateManifest(data, pin) {
  const { assets, entries: modes } = data;
  const dictionary = v => v && typeof v === 'object' && !Array.isArray(v);
  requireValid(exact(data, ['schema', 'buildId', 'assets', 'entries']) && data.schema === 'assets/1'
    && data.buildId === pin.buildId && dictionary(assets) && dictionary(modes)
    && Object.keys(assets).length <= 50000 && Object.keys(modes).length <= 1024);
  const known = id => typeof id === 'string' && id.length > 0 && id.length <= 512 && Object.hasOwn(assets, id);
  const list = ids => Array.isArray(ids) && ids.length <= 50000 && ids.every(known)
    && new Set(ids).size === ids.length;
  const files = new Map();
  for (const [id, file] of Object.entries(assets)) {
    requireValid(known(id) && exact(file, ['url', 'bytes', 'sha256', 'imports']) && validPath(file.url)
      && file.url.length <= 1024 && Object.hasOwn(mime, file.url.split('.').at(-1))
      && !files.has(file.url) && matches(digest, file.sha256)
      && (file.url.startsWith('r/' + pin.buildId + '/') || file.url.startsWith('o/' + file.sha256 + '.'))
      && file.url !== versionPath(pin.buildId) && file.url !== manifestPath(pin) && Number.isSafeInteger(file.bytes) && file.bytes >= 0
      && list(file.imports));
    files.set(file.url, file);
  }
  for (const mode of Object.values(modes)) {
    requireValid(exact(mode, ['entry', 'critical', 'optional']) && known(mode.entry)
      && list(mode.critical) && list(mode.optional));
    const required = new Set([mode.entry, ...mode.critical]);
    requireValid(mode.optional.every(id => !required.has(id)));
  }
  for (const key of entries) requireValid(assets[modes[key].entry].url === html(pin.buildId, key));
  return { pin: pinOf(pin), files, modes, assets };
}

// Critical sets are expanded at build time. Following imports here would include optional roots.
function selection(graph, pin) {
  const paths = new Set([versionPath(pin.buildId), manifestPath(pin)]);
  for (const key of ['index', pin.entryKey, ...pin.packageKeys]) {
    requireValid(Object.hasOwn(graph.modes, key));
    const mode = graph.modes[key];
    for (const id of [mode.entry, ...mode.critical]) paths.add(graph.assets[id].url);
  }
  return paths;
}

async function controls(pin, cache) {
  async function load(url, limit, expected) {
    const response = cache ? await cache.match(base + url) : await network(url);
    checkHeaders(response, url);
    const bytes = await response.clone().arrayBuffer();
    requireValid(bytes.byteLength <= limit);
    const file = { url, bytes: bytes.byteLength, sha256: await hash(bytes) };
    requireValid(!expected || expected === file.sha256);
    return { file, response, data: parse(bytes) };
  }
  const version = await load(versionPath(pin.buildId), 4096, pin.versionHash);
  const v = version.data;
  requireValid(exact(v, ['schema', 'buildId', 'manifestUrl', 'manifestSha256'])
    && v.schema === 'release/1' && sameBuild(v, pin) && v.manifestUrl === manifestPath(pin));
  const manifest = await load(v.manifestUrl, 16 * 1024 * 1024, pin.manifestSha256);
  const graph = validateManifest(manifest.data, pin);
  for (const file of [version.file, manifest.file]) graph.files.set(file.url, file);
  requireValid(!graphs.has(pin.buildId) || sameBuild(graphs.get(pin.buildId).pin, pin));
  graphs.set(pin.buildId, graph);
  return { graph, versionHash: version.file.sha256, controls: [version, manifest] };
}

const namespace = hash(new TextEncoder().encode(base)).then(value => 'sgstory-assets-v1-' + value);
async function metadata(mode, operation) {
  const name = await namespace;
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('assets');
    request.onerror = () => reject(new Error('Asset database unavailable'));
    request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(new Error('Asset database blocked'));
    };
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('assets', mode);
        tx.onabort = tx.onerror = () => reject(new Error('Asset metadata failed'));
        const result = operation(tx.objectStore('assets'));
        tx.oncomplete = () => resolve(result.result);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}
const read = key => metadata('readonly', store => store.get(key));
const write = (key, value) => metadata('readwrite', store => store.put(value, key));
const packages = async () => (await metadata('readonly', store => store.getAll())).filter(row => row.name);

async function storeFile(cache, file, response) {
  await cache.put(base + file.url, response);
  await check(await cache.match(base + file.url), file);
}

async function verify(record) {
  const cache = await caches.open(record.name);
  const { graph } = await controls(record, cache);
  const paths = selection(graph, record);
  const pages = new Map();
  requireValid(paths.size === record.expectedCount);
  for (const path of paths) {
    if (path === versionPath(record.buildId) || path === manifestPath(record)) continue;
    const response = await cache.match(base + path);
    await check(response, graph.files.get(path));
    if (path.endsWith('.html')) pages.set(path, response);
  }
  return { pages, verifiedCount: paths.size };
}

async function prepare(pin, client) {
  const { graph, versionHash, controls: files } = await controls(pin);
  const paths = selection(graph, pin);
  const key = packageKey(pin);
  const name = [await namespace, key, crypto.randomUUID()].join(':');
  try {
    const cache = await caches.open(name);
    for (const { file, response } of files) await storeFile(cache, file, response);
    for (const path of paths) {
      if (path === versionPath(pin.buildId) || path === manifestPath(pin)) continue;
      const file = graph.files.get(path);
      const response = await network(path);
      await check(response, file);
      await storeFile(cache, file, response);
    }
    const record = { ...pinOf(pin), name, versionHash, expectedCount: paths.size };
    await verify(record);
    await metadata('readwrite', store => {
      store.put({ candidate: key }, 'candidate:' + client);
      return store.put(record, key);
    });
    return record;
  } catch (error) {
    await caches.delete(name);
    throw error;
  }
}

async function checkSelection(message) {
  let graph = graphs.get(message.buildId);
  if (!graph) {
    for (const record of await packages()) {
      if (!sameBuild(record, message)) continue;
      try {
        graph = (await controls(record, await caches.open(record.name))).graph;
        break;
      } catch { /* Try another complete record or the immutable origin. */ }
    }
  }
  graph ??= (await controls(message)).graph;
  requireValid(sameBuild(graph.pin, message));
  selection(graph, message);
}

async function handle(source, message, reply) {
  requireValid(message.base === base && source?.id && source.url.startsWith(base));
  reply.controlled = (await self.clients.matchAll({ type: 'window' })).some(client => client.id === source.id);
  requireValid(reply.controlled);
  const key = clientKey(source.id);
  const current = await read(key);
  if (message.op === 'PIN') {
    if (message.nonce) requireValid(current);
    else if (current) requireValid(sameBuild(current, message));
    await checkSelection(message);
    // A one-shot handoff validates B without replacing the current document's A binding.
    if (message.nonce) handoffs.set(source.id, { ...pinOf(message), nonce: message.nonce });
    else await write(key, pinOf(message));
    return;
  }
  requireValid(current);
  if (message.op === 'INVALIDATE') {
    requireValid(sameBuild(current, message));
    await checkSelection(message);
    handoffs.delete(source.id);
    await metadata('readwrite', store => {
      store.delete('candidate:' + key);
      return store.delete(key);
    });
    return;
  }
  // Candidate verification belongs to the tab that successfully staged that candidate.
  if (sameBuild(current, message)) {
    const table = isTableSelection(message.packageKeys);
    requireValid(current.entryKey === message.entryKey && (table || packageKey(current) === packageKey(message)));
  } else {
    requireValid(current.buildId !== message.buildId);
    if (message.op !== 'PREPARE') requireValid((await read('candidate:' + key))?.candidate === packageKey(message));
  }
  // A cold PREPARE validates the freshly fetched graph before opening its cache.
  if (message.op !== 'PREPARE' || graphs.has(message.buildId)) await checkSelection(message);
  const record = message.op === 'PREPARE' ? await prepare(message, key) : await read(packageKey(message));
  requireValid(record && packageKey(record) === packageKey(message));
  reply.expectedCount = record.expectedCount;
  if (message.op === 'VERIFY') reply.verifiedCount = (await verify(record)).verifiedCount;
}

self.addEventListener('message', event => {
  const port = event.ports[0];
  const message = event.data;
  if (!port || !isCacheRequest(message)) return;
  const reply = { ...message, ok: false, controlled: false, verifiedCount: 0, expectedCount: 0 };
  event.waitUntil(handle(event.source, message, reply).then(() => { reply.ok = true; }, () => {})
    .then(() => { if (isCacheReply(reply, message)) port.postMessage(reply); }));
});
