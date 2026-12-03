import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'], ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json'], ['.webmanifest', 'application/manifest+json'],
  ['.svg', 'image/svg+xml'], ['.png', 'image/png'], ['.webp', 'image/webp'],
]);
const inside = (root, path) => {
  const local = relative(root, path);
  return local !== '..' && !local.startsWith(`..${sep}`) && !isAbsolute(local) &&
    !local.split(sep).some(segment => segment.startsWith('.'));
};

export function createStaticServer({ root = ROOT } = {}) {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const reject = (status, message) => {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : message);
    };
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.setHeader('Allow', 'GET, HEAD');
      return reject(405, 'Method not allowed');
    }
    // Parse the raw path first: WHATWG URLs normalize away dot segments.
    let path;
    try {
      path = decodeURIComponent(req.url.split('?')[0]);
    } catch {
      return reject(400, 'Malformed path');
    }
    if (!path.startsWith('/') || path.startsWith('//') || /[\\\x00-\x1f\x7f]/.test(path) ||
        path.split('/').some(segment => segment.startsWith('.'))) {
      return reject(403, 'Forbidden path');
    }
    try {
      const canonicalRoot = await realpath(root);
      const candidate = resolve(canonicalRoot, path === '/' ? 'index.html' : `.${path}`);
      if (!inside(canonicalRoot, candidate)) return reject(403, 'Forbidden path');
      const file = await realpath(candidate);
      if (!inside(canonicalRoot, file)) return reject(403, 'Forbidden path');
      const info = await stat(file);
      if (!info.isFile()) return reject(404, 'Not found');
      const body = req.method === 'HEAD' ? undefined : await readFile(file);
      res.writeHead(200, {
        'Content-Type': MIME.get(extname(file).toLowerCase()) ?? 'application/octet-stream',
        'Content-Length': body?.length ?? info.size,
      });
      res.end(body);
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(error.code)) return reject(404, 'Not found');
      if (['EACCES', 'EPERM'].includes(error.code)) return reject(403, 'Forbidden path');
      return reject(500, 'Could not serve file');
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { port: { type: 'string' } } });
  const rawPort = values.port ?? process.env.PORT ?? '4173';
  const port = Number(rawPort);
  if (!/^\d+$/.test(rawPort) || port < 1 || port > 65535) throw new RangeError('Port must be 1–65535');
  createStaticServer().listen(port, '127.0.0.1', () => {
    console.log(`sgstory is running at http://127.0.0.1:${port}`);
  });
}
