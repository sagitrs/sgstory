import { TABLE_PACKAGE_KEYS } from './table-packages.js';

// Shared by the publisher and the browser. Pass raw JSON at wire boundaries:
// once parsed, an object no longer carries evidence of duplicate keys.
export const entryKeys = Object.freeze(['index', 'worlds', 'tavern', 'custom', 'classic', 'kiln']);
const packages = ['story-quick', 'story-current', 'story-legacy', 'sandbox-editor', 'tavern-lobby'];
const maxAssets = 16384;
const hex = /^[a-f0-9]{64}$/;
const id = value => typeof value === 'string' && /^[a-zA-Z0-9_@./:-]{1,256}$/.test(value)
  && !['__proto__', 'prototype', 'constructor'].includes(value);

export function requireValid(condition) {
  if (!condition) throw new TypeError('Invalid release');
}

export function validateBuildId(value) {
  requireValid(typeof value === 'string' && /^[a-f0-9]{40}-[a-f0-9]{64}$/.test(value));
  return value;
}

function parse(input, limit) {
  if (typeof input !== 'string') return input;
  requireValid(input.length <= limit);
  const result = JSON.parse(input);
  // JSON.parse has checked grammar. Walk complete string tokens and object
  // boundaries so escaped spellings of the same key compare equal.
  const stack = [];
  for (const [token] of input.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
    if (token === '{') stack.push(new Set());
    else if (token === '}') stack.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1));
      const keys = stack.at(-1);
      requireValid(!keys.has(key));
      keys.add(key);
    }
  }
  return result;
}

function keys(obj, fields) {
  requireValid(obj && Object.getPrototypeOf(obj) === Object.prototype);
  const names = Object.keys(obj);
  if (fields) requireValid(names.length === fields.length && fields.every(k => Object.hasOwn(obj, k)));
  return names;
}

export function validateRelease(input, expectedBuildId) {
  const pin = parse(input, 4096);
  keys(pin, ['schema', 'buildId', 'manifestUrl', 'manifestSha256']);
  const buildId = validateBuildId(pin.buildId);
  requireValid(pin.schema === 'release/1' && (expectedBuildId === undefined || expectedBuildId === buildId));
  requireValid(typeof pin.manifestSha256 === 'string' && hex.test(pin.manifestSha256));
  requireValid(pin.manifestUrl === `r/${buildId}/assets.${pin.manifestSha256}.json`);
  return pin;
}

const types = new Map(Object.entries({
  html: ['text/html'], js: ['text/javascript', 'application/javascript'], css: ['text/css'],
  json: ['application/json'], webmanifest: ['application/manifest+json', 'application/json'],
  svg: ['image/svg+xml'], webp: ['image/webp'], png: ['image/png'], jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'], avif: ['image/avif'], gif: ['image/gif'], woff2: ['font/woff2'],
  woff: ['font/woff'], ttf: ['font/ttf'], mp3: ['audio/mpeg'], ogg: ['audio/ogg'],
}));

export function matchesMime(path, contentType) {
  return types.get(path.split('.').at(-1))?.includes(contentType?.split(';')[0].trim().toLowerCase()) === true;
}

function validatePath(path, root, digest) {
  requireValid(typeof path === 'string' && path.length <= 512);
  if (path.startsWith(root)) {
    const file = path.slice(root.length);
    requireValid(entryKeys.some(key => file === key + '.html') || file === 'manifest.webmanifest'
      || file === 'worker.js' || /^js\/[a-zA-Z0-9_-]+-[a-zA-Z0-9_-]+\.js$/.test(file));
  } else {
    const ext = path.split('.').at(-1);
    requireValid(types.has(ext) && !['html', 'js', 'webmanifest'].includes(ext)
      && path === `o/${digest}.${ext}`);
  }
}

// Capability check for an already validated release. Retained pins remain readable.
export function hasE5TablePackages(manifest) {
  return !!manifest?.entries && TABLE_PACKAGE_KEYS.every(key => Object.hasOwn(manifest.entries, key));
}

export function validateManifest(input, expectedBuildId) {
  const manifest = parse(input, 8 * 1024 * 1024);
  keys(manifest, ['schema', 'buildId', 'entries', 'assets']);
  const { buildId, entries, assets } = manifest;
  const root = `r/${validateBuildId(buildId)}/`;
  requireValid(manifest.schema === 'assets/1' && (expectedBuildId === undefined || expectedBuildId === buildId));
  const ids = keys(assets), modes = keys(entries);
  requireValid(ids.length <= maxAssets && modes.length <= 256);
  const urls = new Set();
  const exists = key => id(key) && Object.hasOwn(assets, key);
  function edges(list) {
    requireValid(Array.isArray(list) && list.length <= ids.length &&
      new Set(list).size === list.length && list.every(exists));
  }
  let total = 0;
  for (const key of ids) {
    requireValid(id(key));
    keys(assets[key], ['url', 'sha256', 'bytes', 'imports']);
    const { url, sha256, bytes, imports } = assets[key];
    requireValid(typeof sha256 === 'string' && hex.test(sha256) && !urls.has(url));
    requireValid(Number.isSafeInteger(bytes) && bytes > 0);
    total += bytes;
    requireValid(total <= 1_000_000_000);
    validatePath(url, root, sha256);
    urls.add(url);
    edges(imports);
  }
  requireValid(urls.has(root + 'worker.js') && urls.has(root + 'manifest.webmanifest'));
  requireValid([...entryKeys, ...packages].every(key => Object.hasOwn(entries, key)));
  requireValid(modes.some(key => key.startsWith('table-')));
  const roots = new Set();
  for (const mode of modes) {
    keys(entries[mode], ['entry', 'critical', 'optional']);
    const { entry, critical, optional } = entries[mode];
    requireValid(exists(entry));
    if (entryKeys.includes(mode)) requireValid(assets[entry].url === root + mode + '.html');
    else {
      requireValid(packages.includes(mode) || mode === 'story-returns' || /^table-[a-zA-Z0-9_-]{1,128}$/.test(mode));
      requireValid(assets[entry].url.startsWith(root + 'js/'));
    }
    roots.add(entry);
    edges(critical);
    edges(optional);
  }
  // Edge kinds live in the publisher's graph.json. Check wire closure here
  // without recursively turning optional packages into startup requirements.
  const covered = new Set();
  for (const { entry, critical, optional } of Object.values(entries)) {
    const required = new Set([entry, ...critical]);
    const allowed = new Set(optional);
    for (const key of optional) {
      requireValid(!required.has(key) && (roots.has(key) || !assets[key].imports.length));
      covered.add(key);
    }
    const reached = new Set([entry]);
    for (const key of reached) {
      for (const dep of assets[key].imports) {
        if (required.has(dep)) reached.add(dep);
        else requireValid(allowed.has(dep));
      }
      covered.add(key);
    }
    requireValid(reached.size === required.size);
  }
  requireValid(covered.size === ids.length);
  return manifest;
}
