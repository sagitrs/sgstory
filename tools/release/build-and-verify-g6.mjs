import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openChromium } from '../../tests/browser/chromium.mjs';
import { playJourney } from '../../tests/browser/journeys.mjs';
import { card, control, rcInput, setting, target } from '../../tests/browser/rc-input.mjs';
import { binary, chromiumVersion, clean, evidenceDir, exec, git, identity, repo, sha256, writeEvidence, writeJson } from './evidence.mjs';

const fileName = 'sgstory-v0.1.0.zip';
const licenseSha256 = 'b10b9b085af0f4c9d4e4f00742904a373e0b125d860a24bce9618626088d5160';

export function requireReleaseLicense(files, readBlob) {
  assert.equal(files.filter(path => path === 'LICENSE').length, 1, 'expected exactly one tracked regular root LICENSE');
  assert.equal(sha256(readBlob('LICENSE')), licenseSha256, 'root LICENSE differs from the reviewed distribution terms');
}
let out, report, archive, extracted, shots;
const runtime = ['index.html', 'manifest.webmanifest', 'src', 'assets', 'tools/serve.mjs', 'package.json', 'README.md', 'LICENSE'];
const mimes = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const mime = file => mimes[extname(file)] ?? 'application/octet-stream';
const pyZip = `
import json, pathlib, sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'x', compression=zipfile.ZIP_DEFLATED) as bundle:
    for name in json.load(sys.stdin):
        entry = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
        entry.create_system = 3
        entry.external_attr = 0o100644 << 16
        bundle.writestr(entry, pathlib.Path(name).read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
`;

async function build() {
  clean();
  const files = exec('git', ['ls-tree', '-rz', report.sha, '--', ...runtime]).split('\0').filter(Boolean).map(row => {
    const [entry, path] = row.split('\t');
    assert.match(entry, /^100644 blob [a-f0-9]{40}$/);
    assert.ok(path && path.split('/').every(part => /^[\w-]+(?:\.[\w-]+)*$/.test(part)));
    assert.ok(runtime.includes(path) || /^src\/(engine|ui|worlds)\/(?:[\w-]+\/)*[\w-]+\.(?:js|css)$/.test(path) ||
      /^(assets\/icon\.svg|assets\/art\/ledger\.json|assets\/art\/(cards|enemies|heroes|relics|worlds)\/[\w-]+\.webp)$/.test(path), `Stray runtime path: ${path}`);
    return path;
  });
  const committedBlob = path => exec('git', ['show', `${report.sha}:${path}`], { encoding: 'buffer' });
  requireReleaseLicense(files, committedBlob);
  for (const file of runtime.filter(file => !['src', 'assets'].includes(file))) assert.ok(files.includes(file), `missing ${file}`);
  assert.equal(files.length, 62);
  report.files = files;
  report.licenseIncluded = files.includes('LICENSE');
  assert.equal(report.licenseIncluded, true);
  const pkg = JSON.parse(await readFile(join(repo, 'package.json')));
  assert.equal(pkg.version, '0.1.0');
  exec('python3', ['-c', pyZip, archive], { input: JSON.stringify(files) });
  report.unzipTest = exec('unzip', ['-t', archive]).trim().split('\n').at(-1);
  assert.deepEqual(exec('unzip', ['-Z1', archive]).trim().split('\n'), files);
  await mkdir(extracted);
  exec('unzip', ['-q', archive, '-d', extracted]);
  const fileHashes = {};
  for (const file of files) {
    const checkout = await readFile(join(repo, file));
    const committed = committedBlob(file);
    assert.deepEqual(committed, checkout, `${file}: checkout bytes differ from the candidate blob`);
    assert.deepEqual(await readFile(join(extracted, file)), checkout, `${file}: archive drift`);
    fileHashes[file] = { bytes: checkout.length, sha256: sha256(checkout) };
  }
  assert.equal(fileHashes.LICENSE.sha256, licenseSha256);
  report.fileHashes = fileHashes;
  report.zipSha256 = sha256(await readFile(archive));
  await writeEvidence(out, 'SHA256SUMS.txt', `${report.zipSha256}  ${fileName}\n`);
  exec('sha256sum', ['--check', 'SHA256SUMS.txt'], { cwd: out });
  assert.equal(git('rev-parse', 'HEAD'), report.sha);
  clean();
}

async function ledger() {
  const { files, fileHashes } = report;
  const disk = files.filter(f => f.endsWith('.webp')).sort();
  const ledger = JSON.parse(await readFile(join(extracted, 'assets/art/ledger.json')));
  const accepted = ledger.entries.filter(e => e.status === 'accepted');
  const discard = ledger.entries.filter(e => e.status === 'discarded');
  assert.equal(accepted.length, 18);
  assert.equal(discard.length, 1);
  assert.equal(ledger.acceptedCount, accepted.length);
  assert.equal(ledger.discardedCount, discard.length);
  assert.equal(ledger.entries.length, accepted.length + discard.length);
  assert.deepEqual(accepted.map(e => e.path).sort(), disk);
  // The rejected Smoke Step generation and its approved replacement share
  // an intended destination path. Identify the generation by its ledger row,
  // not just the filename; the accepted bytes/dimensions must match below.
  for (const rejected of discard.filter(e => disk.includes(e.path))) {
    const replacement = accepted.find(e => e.path === rejected.path);
    assert.equal(replacement.assetId, rejected.assetId);
    assert.ok(replacement.attemptIndex > rejected.attemptIndex);
    assert.notEqual(fileHashes[rejected.path].bytes, rejected.bytes);
  }
  const refs = new Set();
  for (const file of files.filter(f => f.startsWith('src/worlds/'))) {
    const js = await readFile(join(extracted, file), 'utf8');
    for (const m of js.matchAll(/['"](\.?\/?assets\/art\/[^'"]+)['"]/g)) {
      assert.match(m[1], /^\.\/assets\/art\/.+\.webp$/);
      refs.add(m[1].slice(2));
    }
  }
  assert.deepEqual([...refs].sort(), disk);
  for (const e of accepted) assert.equal(e.bytes, fileHashes[e.path].bytes, e.path);
  const bytes = accepted.reduce((sum, e) => sum + e.bytes, 0);
  assert.ok(bytes <= 1.25 * 1024 * 1024);
  report.art = { accepted: accepted.length, discarded: discard.length, discardedShipped: 0, orphaned: 0, missing: 0, bytes };
  return Object.fromEntries(accepted.map(e => [e.path, [e.width, e.height]]));
}

function observe(browser) {
  const { url, on } = browser;
  const requests = new Map();
  const responses = [];
  const failed = [];
  on('Network.requestWillBeSent', ({ requestId, request }) => requests.set(requestId, request.url));
  on('Network.responseReceived', ({ response }) => responses.push({ url: response.url, status: response.status, mime: response.mimeType }));
  on('Network.loadingFailed', ({ requestId, errorText, canceled }) => {
    if (!canceled) failed.push({ url: requests.get(requestId), errorText });
  });
  const verify = (expected = []) => {
    for (const request of requests.values()) assert.ok(request.startsWith(url) || request.startsWith('data:'), `unexpected URL ${request}`);
    assert.deepEqual(failed, expected);
    if (expected.length === 0) assert.deepEqual(browser.errors, []);
  };
  return { responses, requests, verify, failed };
}

async function verifyMount(createStaticServer, prefix, dimensionsByPath) {
  const server = createStaticServer(); // implementation imported from the extracted archive
  if (prefix !== '/') {
    const [serve] = server.listeners('request');
    server.removeListener('request', serve);
    server.on('request', (request, response) => {
      if (!request.url.startsWith(prefix)) { response.writeHead(404).end(); return; }
      request.url = request.url.slice(prefix.length - 1);
      serve(request, response);
    });
  }
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}${prefix}`;
  const receipt = report.mounts[prefix] = { url, http: [], locales: {} };
  const withBrowser = async fn => {
    const browser = await openChromium(binary, { url, profileDir: out });
    try { return await fn(browser, observe(browser)); } finally { await browser.close(); }
  };
  try {
    for (const [path, hash] of [['', report.fileHashes['index.html']], ...Object.entries(report.fileHashes)]) {
      const response = await fetch(new URL(path, url), { redirect: 'error' });
      assert.equal(response.status, 200, path);
      const contentType = response.headers.get('content-type')?.split(';')[0];
      assert.equal(contentType, mime(path || 'index.html'), path);
      const body = Buffer.from(await response.arrayBuffer());
      assert.equal(body.length, hash.bytes, path);
      assert.equal(sha256(body), hash.sha256, path);
      receipt.http.push({ path, url: response.url, status: response.status, contentType, ...hash });
    }
    assert.equal(receipt.http.length, 63);
    assert.equal(receipt.http.find(get => get.path === 'LICENSE')?.sha256, licenseSha256);
    await withBrowser(async (browser, network) => {
      const { command, evaluate } = browser;
      const input = await rcInput(browser);
      await command('Page.navigate', { url });
      await input.phase('base');
      await input.tap(control('settings'));
      await input.tap(setting('history'));
      assert.equal(await evaluate(() => !!document.querySelector('dialog[open] .history > li')), false);
      await browser.key('Escape');
      await input.tap(setting('new'));
      await input.tap('dialog[open] [form="new-run"]');
      await input.checked(1, () => input.tap(setting('confirm')), 'install fresh online run');
      assert.deepEqual((await input.read()).envelope.history, []);
      assert.equal(await evaluate(() => document.querySelector('meta[name=viewport]').content.includes('viewport-fit=cover')), true);
      const manifest = await command('Page.getAppManifest');
      assert.deepEqual(manifest.errors, []);
      assert.equal(manifest.url, `${url}manifest.webmanifest`);
      const data = JSON.parse(manifest.data);
      receipt.manifest = Object.fromEntries(['id', 'scope', 'start_url'].map(key => {
        assert.equal(data[key], './');
        const resolved = new URL(data[key], manifest.url).href;
        assert.equal(resolved, url);
        return [key, resolved];
      }));
      for (const [key, value] of Object.entries({ display: 'standalone', orientation: 'portrait' })) assert.equal(data[key], value);
      assert.equal(new URL(data.icons[0].src, manifest.url).href, `${url}assets/icon.svg`);
      const images = [...Object.keys(dimensionsByPath), 'assets/icon.svg'];
      const decoded = await evaluate(async paths => Object.fromEntries(await Promise.all(paths.map(async path => {
        const img = new Image();
        img.src = new URL(path, document.URL);
        await img.decode();
        return [path, [img.naturalWidth, img.naturalHeight]];
      }))), images);
      assert.ok(decoded['assets/icon.svg'].every(n => n > 0));
      assert.deepEqual(Object.fromEntries(Object.entries(decoded).filter(([path]) => path.endsWith('.webp'))), dimensionsByPath);
      receipt.decoded = decoded;
      await input.reboot('base');
      network.verify();
    });
    for (const locale of ['zh', 'en']) await withBrowser(async (browser, network) => {
      const input = await rcInput(browser);
      const seen = new Set();
      const { command, evaluate, until } = browser;
      const checkStage = async floor => {
        const path = { 20: 'f20-base', 21: 'f21-kiln' }[floor];
        if (path) await until(file => {
          const img = document.querySelector('.backdrop img');
          return img?.src.endsWith(`/worlds/${file}.webp`) && img.naturalWidth > 0 && !img.hidden;
        }, path);
        else await until(() => !document.querySelector('.backdrop img') && getComputedStyle(document.querySelector('.backdrop .emblem')).display !== 'none');
        assert.ok(await evaluate(() => {
          const title = document.querySelector('.stage h1'), r = title.getBoundingClientRect();
          return title.textContent.trim() && r.width > 0 && r.top >= 0 && hitReadable(title);
          function hitReadable(el) { return getComputedStyle(el).visibility === 'visible' && parseFloat(getComputedStyle(el).fontSize) >= 16; }
        }));
        await browser.shot(join(shots, `${prefix === '/' ? 'root' : 'subpath'}-${locale}-F${floor}.png`));
        seen.add(floor);
      };
      await command('Page.navigate', { url });
      await input.phase('base');
      // The journey then sets the requested language via Settings. For the
      // Base screenshot switch language using the same rendered settings.
      await input.tap('[data-control="settings"]');
      await input.tap(`[data-setting="language-${locale}"]`);
      await input.tap('[data-setting="close"]');
      await checkStage(20);
      let offlineSaved;
      const undrawnCards = new Set();
      await playJourney(browser, input, { hero: 'warrior', seed: '007', locale, viewport: [390, 844], stopFloor: 23 }, {
        checkpoint: async ({ state }) => {
          if (state.phase === 'blessing' && !seen.has(state.floor)) await checkStage(state.floor);
          if (state.phase === 'combat' && state.floor === 22) {
            const undrawn = state.combat.hand.filter(instance => {
              const def = state.combat.cards.find(def => def.id === instance.cardId);
              return !def.art && !(instance.upgraded && def.upgrade?.art);
            });
            for (const id of await evaluate(ids => ids.filter(id => {
              const tile = document.querySelector(`.hand [data-card-id="${id}"]`);
              if (!tile) return false; // not on the visible page
              const art = tile.querySelector('.art');
              if (art.dataset.hasArt !== 'false' || art.querySelector('img') || !art.querySelector('.emblem svg')) {
                throw new Error(`Undrawn card ${id} did not use its network-free SVG fallback`);
              }
              return true;
            }), undrawn.map(c => c.id))) undrawnCards.add(undrawn.find(c => c.id === id).cardId);
          }
          if (state.floor !== 23) return;
          // Save a real played Altar choice while offline on an unillustrated
          // floor so the test does not rely on cached HTTP art responses.
          const option = state.scene.optionIds.find(id => id === 'zenith-vow');
          assert.ok(option);
          const emulate = offline => command('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
          await emulate(true);
          await until(() => !navigator.onLine);
          try {
            await input.checked(1, async () => { await input.tap(card(option)); await input.tap(target('altar')); }, 'offline Altar selection');
            const { state: saved, envelope } = await input.read();
            assert.equal(saved.phase, 'map');
            assert.equal(saved.blessings.at(-1).id, option);
            offlineSaved = sha256(envelope.snapshot);
          } finally { await emulate(false); }
          await until(() => navigator.onLine);
          assert.equal(sha256((await input.reboot('map')).envelope.snapshot), offlineSaved);
        },
      });
      assert.deepEqual([...seen], [20, 21, 22, 23]);
      assert.ok(offlineSaved);
      assert.ok(undrawnCards.size > 0, 'journey did not render any undrawn combat cards');
      network.verify();
      assert.ok(network.responses.every(r => r.status >= 200 && r.status < 400));
      const webps = [...new Set([...network.requests.values()].filter(request => request.endsWith('.webp')))];
      assert.ok(webps.length > 0);
      assert.ok(webps.every(request => Object.hasOwn(dimensionsByPath, new URL(request).pathname.slice(prefix.length))));
      receipt.locales[locale] = { floors: [...seen], offlineSnapshotSha256: offlineSaved, webps, undrawnCards: [...undrawnCards], brokenUndrawnRequests: 0,
        browserResponses: [...new Map(network.responses.map(response => [response.url, response])).values()] };
    });
    await withBrowser(async (browser, network) => {
      const { command, evaluate, until, on } = browser;
      const broken = `${url}assets/art/heroes/warrior.webp`;
      await command('Fetch.enable', { patterns: [{ urlPattern: broken }] });
      const faults = [];
      const pending = [];
      on('Fetch.requestPaused', ({ requestId, request }) => {
        faults.push(request.url);
        pending.push(command('Fetch.failRequest', { requestId, errorReason: 'Failed' }));
      });
      await command('Page.navigate', { url });
      await until(() => {
        const art = document.querySelector('[data-card-id="embark-warrior"] .art');
        return art?.dataset.hasArt === 'false' && art.querySelector('img')?.hidden;
      });
      await Promise.all(pending);
      assert.deepEqual(faults, [broken]);
      assert.equal(await evaluate(() => {
        const tile = document.querySelector('[data-card-id="embark-warrior"]');
        const icon = tile.querySelector('.art .emblem svg');
        const label = tile.querySelector('.card-name');
        return icon instanceof SVGElement && icon.getBoundingClientRect().width > 0 && label?.getBoundingClientRect().height > 0 && /Warrior/i.test(tile.textContent);
      }), true);
      network.verify([{ url: broken, errorText: 'net::ERR_FAILED' }]);
      assert.ok(browser.errors.every(e => (e.loadingFailed && e.url === broken && e.errorText === 'net::ERR_FAILED') ||
        (e.entry?.source === 'network' && e.entry.url === broken)));
      await browser.shot(join(shots, `${prefix === '/' ? 'root' : 'subpath'}-injected-fallback.png`));
      receipt.injectedFaults = faults;
      receipt.unexpectedChromiumErrors = 0;
    });
  } finally { await new Promise(resolve => server.close(resolve)); }
}

async function main() {
  out = await evidenceDir();
  report = { ...identity(), chromium: chromiumVersion(), python: exec('python3', ['--version']).trim(), mounts: {} };
  archive = join(out, fileName);
  extracted = join(out, 'extracted');
  shots = join(out, 'G6-screenshots');
  try {
    await build();
    await mkdir(shots);
    const dimensionsByPath = await ledger();
    const { createStaticServer } = await import(pathToFileURL(join(extracted, 'tools/serve.mjs')));
    for (const prefix of ['/', '/sgstory/']) await verifyMount(createStaticServer, prefix, dimensionsByPath);
    assert.equal(Object.values(report.mounts).reduce((sum, mount) => sum + mount.http.length, 0), 126);
    report.contract = 'Online-first: loaded-session offline play/save and reconnect/reload verified. No cold offline shell.';
    report.manual = 'Remote main Pages and physical standalone/safe-area launch are not certified by this local archive test.';
    clean();
    console.log(`G6 verified ${report.files.length} files, ${report.art.accepted} WebPs (${report.art.bytes} bytes), two mounts, two locales and offline resume`);
  } catch (error) {
    report.failure = error.stack;
    throw error;
  } finally { await writeJson(out, 'G6-bundle.json', report); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
