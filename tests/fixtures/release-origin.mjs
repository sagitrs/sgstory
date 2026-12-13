import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { realpath, stat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createStaticServer } from '../../tools/serve.mjs';

const faults = new Set(['404', 'mime', 'corrupt', 'stale-headers', 'stale-html', 'timeout', 'drop']);
const hash = body => createHash('sha256').update(body).digest('hex');

// Capture the existing static handler's complete entity before simulating the edge.
// A cold HEAD reads the GET representation but never sends a body to the client.
async function reader(dir) {
  const root = await realpath(dir);
  assert.ok((await stat(root)).isDirectory(), root);
  const [serve] = createStaticServer({ root }).listeners('request');
  return async (url, method) => {
    const headers = {};
    let status, body;
    await serve({ url, method: method === 'HEAD' ? 'GET' : method }, {
      setHeader(name, value) { headers[name.toLowerCase()] = value; },
      writeHead(code, fields) {
        status = code;
        for (const [name, value] of Object.entries(fields)) this.setHeader(name, value);
      },
      end(bytes) { body = Buffer.from(bytes ?? ''); },
    });
    return { headers, status, body };
  };
}

// Roots are site directories, not provenance directories. Paths include the mount.
// A fault overrides warm entries for that request without poisoning the edge.
export async function releaseOrigin({ root, a = root, b, cacheControl = 'public, max-age=600',
  now = Date.now, edge = true, beforeRequest } = {}) {
  const readers = new Map([['A', await reader(a)]]);
  if (b) readers.set('B', await reader(b));
  const cache = new Map(), rules = new Map(), requests = [];
  let active = 'A';

  async function respond(req, res, row) {
    const { pathname, method, deployment } = row;
    const safe = method === 'GET' || method === 'HEAD';
    const rule = safe && rules.get(pathname);
    if (rule && --rule.times === 0) rules.delete(pathname);
    row.fault = rule?.type ?? null;
    if (beforeRequest) await beforeRequest(row);
    if (res.destroyed) return;
    if (row.fault === 'drop') return res.destroy();
    if (row.fault === 'timeout') {
      const abort = new AbortController();
      res.once('close', () => abort.abort());
      await delay(rule.ms, null, { signal: abort.signal, ref: false }).catch(() => {});
      if (res.destroyed) return;
    }
    const time = now();
    const cached = edge && safe && !rule && cache.get(pathname);
    const hit = cached && time - cached.time < 600_000;
    let entry = cached;
    if (!hit) {
      const source = row.fault === 'stale-html' ? 'A' : deployment;
      const path = pathname.startsWith('/sgstory/') ? pathname.slice('/sgstory'.length) : pathname;
      const file = await readers.get(source)(path, method);
      entry = { ...file, source, time, digest: hash(file.body) };
      if (safe && edge && !rule && file.status === 200) cache.set(pathname, entry);
    }
    let { status, body } = entry;
    const headers = { ...entry.headers, date: new Date(entry.time).toUTCString(),
      age: Math.floor((time - entry.time) / 1000), 'x-cache': hit ? 'HIT' : 'MISS',
      'x-deployment-id': entry.source };
    if (status === 200) {
      headers.etag = '"' + entry.digest + '"';
      headers['cache-control'] = cacheControl;
      switch (row.fault) {
        case '404':
          status = 404;
          body = Buffer.from('Not found');
          headers['content-type'] = 'text/plain';
          delete headers.etag;
          break;
        case 'mime':
          headers['content-type'] = headers['content-type'].startsWith('text/html') ? 'text/plain' : 'text/html';
          break;
        case 'corrupt':
          body = body.length ? Buffer.from(body) : Buffer.alloc(1);
          body[0] ^= 1;
          break;
        case 'stale-headers':
          Object.assign(headers, { age: 601, date: new Date(time - 601_000).toUTCString(),
            'x-cache': 'HIT', warning: '110 edge "Response is stale"' });
          break;
      }
    }
    headers['content-length'] = body.length;
    Object.assign(row, { status, source: entry.source, cache: headers['x-cache'],
      sha256: row.fault === 'corrupt' || row.fault === '404' ? hash(body) : entry.digest,
      headersAt: now(), responseHeaders: headers });
    res.writeHead(status, headers);
    res.end(method === 'HEAD' ? undefined : body);
  }

  const server = createServer((req, res) => {
    const row = { path: req.url, pathname: req.url.split('?')[0], method: req.method,
      referer: req.headers.referer, requestHeaders: req.headers, deployment: active, startedAt: now() };
    requests.push(row);
    const start = performance.now();
    res.once('close', () => Object.assign(row, { endedAt: now(), durationMs: performance.now() - start,
      aborted: !res.writableFinished }));
    respond(req, res, row).catch(error => {
      row.error = error.message;
      res.destroy();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `http://127.0.0.1:${server.address().port}/`, requests,
    switchTo(name) {
      assert.ok(readers.has(name), 'Missing release root ' + name);
      active = name;
    },
    fault(path, type, { times = 1, ms = 6000 } = {}) {
      assert.ok(path.startsWith('/') && !/[?#]/.test(path) && faults.has(type));
      assert.ok((Number.isSafeInteger(times) || times === Infinity) && times > 0 && ms >= 0);
      rules.set(path, { type, times, ms });
      return () => rules.delete(path);
    },
    close: () => new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    }),
  };
}
