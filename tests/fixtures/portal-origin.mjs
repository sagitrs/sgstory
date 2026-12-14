import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createStaticServer } from '../../tools/serve.mjs';
import { releaseOrigin } from './release-origin.mjs';

const prefixOf = path => path.startsWith('/sgstory/') ? '/sgstory' : '';
const relativePath = path => path.slice(prefixOf(path).length);

// Reuse the production static request handler; only the mount point differs.
export async function portalOrigin({ cacheControl, root, release } = {}) {
  if (release) return releaseOrigin({ root, cacheControl, ...release });
  const server = createStaticServer({ root });
  const [serve] = server.listeners('request');
  const requests = [];
  server.removeListener('request', serve);
  server.on('request', (req, res) => {
    requests.push({ path: req.url, method: req.method, referer: req.headers.referer });
    req.url = relativePath(req.url);
    if (req.url === '/favicon.ico' && (cacheControl || (req.headers['sec-fetch-dest'] === 'image' &&
      /\/custom\.html$/.test(req.headers.referer)))) req.url = '/assets/icon.svg';
    if (cacheControl) {
      const setHeader = res.setHeader.bind(res);
      res.setHeader = (name, value) => setHeader(name, name.toLowerCase() === 'cache-control' ? cacheControl : value);
    }
    void serve(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `http://127.0.0.1:${server.address().port}/`, requests,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

const js = (dir, names) => names.trim().split(/\s+/).map(n => `/src/${dir}/${n}.js`);
const images = (dir, names) => names.trim().split(/\s+/).map(n => `/assets/art/${dir}/${n}.webp`);
const common = ['/src/ui/styles/main.css', '/assets/icon.svg',
  ...js('engine', 'combat effects rng run serialize topology types'),
  ...js('worlds', 'affliction-cards builders floor20-base floor21-kiln floor22-marsh floor23-spire hero-rogue hero-warrior heroes index starter'),
  ...js('ui', 'combat-impact combat-impact-view feedback i18n interaction overlay-arrow storage viewmodel'),
  ...js('ui/components', 'inspector outcome primitives screens'), ...images('heroes', 'warrior rogue'),
  ...images('worlds', 'f20-base f21-kiln f22-marsh f23-spire'),
  ...images('relics', 'lodged-rivet safety-valve emberspoon mirror-bead reed-strainer opal-spindle'),
  ...images('enemies', 'alchemist-construct amber-glasswing clinker-ochre clinker-red furnace-warden jade-glasswing mire-leech piston-colossus prism-toad shard-minion slag-runner sovereign-of-shards valve-keeper'),
  ...images('cards', `acrobatics backstab barbed-mail bellows-stance blade-dance blade-flurry blur-step bouncing-venom brace brass-brace brass-buckler
    breaching-blow caltrops cinder-burn clear-reflux cleave dagger-flurry dazed deadly-flask defend dew-draught evasive-roll fan-of-knives flash-boiler
    focus footwork forge-tonic glass-darts grit heavy-hand hold-fast iron-shackle iron-skin kiln-brand kiln-tap leg-sweep marked-cut mirror-veil
    neutralize noxious-cloud opal-shell opening plague-catalyst prism-lattice quick-shiv quick-strain riposte second-wind shadow-cloak shield-bash
    shield-wall slag-bomb slag-gunk smoke-step steam-vent strike sundering-arc twin-cut venom-blade venom-flask viper-strike war-drum`)];
const hamletModules = [...js('engine', 'hamlet-base hamlet-return hamlet-run hamlet-serialize'),
  ...js('worlds', 'hamlet-rules hamlet-commission-cards'), ...js('ui', 'hamlet-storage hamlet-copy hamlet-view')];
const towerModules = [...js('engine', 'tower-combat tower-run tower-serialize job-policy'),
  ...js('worlds', 'tower-catalog tower-keywords tower-act2 tower-act3 traveler-jobs'), ...js('ui', 'tower-storage tower-copy tower-view')];
const travelerModules = [...js('engine', 'traveler-run traveler-serialize'),
  ...js('ui', 'traveler-storage traveler-view traveler-copy')];
const arcModules = [
  ...js('engine', 'arc-custody arc-escort arc-journal arc-read arc-run arc-story'),
  ...js('ui', 'arc-art arc-panels arc-presenter arc-stage arc-storage'),
  ...js('ui', 'arc-faces arc-route-copy arc-legacy arc-memory'),
  ...js('worlds', 'arc-economy arc-story-content'),
  ...['panels', 'stage', 'art'].map(name => `/src/ui/styles/arc-${name}.css`),
];
const storyModules = [
    ...arcModules,
    ...common, ...hamletModules, ...towerModules, '/src/ui/styles/worlds.css', '/src/ui/styles/battle-stage.css',
    ...js('ui', 'battle-stage-view battle-standees battle-stage-copy minigame-view pantheon-cup-view kiln-cup-view dwarven-dig-view'), '/src/ui/styles/minigame.css',
    ...js('engine', 'forge-overheat pantheon-cup-duel kiln-cup-duel dwarven-vein-dig dwarven-saboteur-duel minigames'), ...js('worlds', 'minigame-printings tavern-tables'),
    ...js('engine', 'custom-run custom-serialize lab-combat lab-run-policy sandbox-deal sandbox-events sandbox-policy'),
    ...js('worlds', 'lab-catalog lab-batch1 encounter-catalog encounter-presets'),
    ...js('engine', `world-expedition world-expedition-serialize world-pool world-pool-serialize world-v3 world-v3-serialize
      world-climb world-climb-combat world-climb-map world-climb-events world-climb-serialize
      world-era world-era-combat world-era-events world-era-map world-era-serialize floor-pack-deal pack-event-plan`),
    ...js('worlds', `expedition-defs expedition-event-pools climb-afflictions climb-event-copy climb-events-kiln climb-events-marsh climb-relics climb-rules
      era-event-copy era-events-kiln era-events-marsh era-factions era-items era-rules floor-card-packs`),
    ...js('ui', `worlds-app worlds-view worlds-copy worlds-storage worlds-story worlds-climb-view worlds-climb-story
      worlds-era-storage worlds-era-view worlds-era-story worlds-era-copy floor-pack-view portal-copy portal-routes portal-view custom-copy custom-storage relic-format reward-detail`)];
const launcher = ['/assets/icon.svg', '/manifest.webmanifest', '/src/ui/styles/lifecycle.css', '/src/ui/styles/context.css',
  ...js('ui', `mode-launcher host-router mount-scope portal-routes asset-url presentation-life context-model context-view
    release-panel release-client release-schema version-probe offline-run cache-protocol table-packages`)];
const storyEntry = ['/src/ui/styles/entry.css', ...js('engine', 'arc-journal-v2 cup-version'),
  ...js('ui', 'story-cup table-labels'),
  ...js('ui', 'story-lazy story-envelope arc-store-core camp-priority entry-shell story-host story-legacy')];
const storyOnly = new Set([...arcModules, ...js('ui', 'worlds-app worlds-storage worlds-climb-view worlds-climb-story worlds-era-storage hamlet-view hamlet-storage tower-storage tower-view'),
  ...js('engine', 'world-expedition-serialize world-pool-serialize world-v3-serialize world-climb-serialize world-era-serialize')]);
const travelerStandees = images('standees',
  'traveler-male-warrior traveler-male-rogue traveler-female-warrior traveler-female-rogue');
const paths = {
  '/classic.html': new Set(['/classic.html', ...common,
    ...js('ui', 'app drawer outcome-view session components/details components/settings legacy-shell')]),
  '/worlds.html': new Set([...storyEntry, '/worlds.html', '/src/ui/arc-link.js', '/src/ui/traveler-persona.js', '/src/ui/combat-pace.js', ...storyModules, ...travelerModules, ...travelerStandees,
    ...js('ui', 'audio-bus story-forecast components/card-visual'),
    ...images('cards', 'comet-pulse first-spark greed-debt meteor-ray mirror-prism orbit-guard'),
    ...images('enemies', 'celestial-arbiter far-parallax near-parallax orrery-hound void-sentinel'),
    ...images('relics', 'brass-ephemeris falling-pin morning-lens')]),
  '/custom.html': new Set(['/src/ui/styles/sandbox-entry.css', ...js('ui', 'sandbox-lanes sandbox-source'),
    '/custom.html', '/src/ui/traveler-persona.js', '/src/ui/combat-pace.js', '/src/ui/traveler-copy.js', ...storyModules.filter(path => !storyOnly.has(path)), ...travelerStandees,
    ...js('ui', 'custom-app custom-view custom-copy custom-storage lab-view lab-copy sandbox-pool-view sandbox-pool-copy sandbox-run-view'), ...js('engine', 'custom-run custom-serialize')]),
  '/tavern.html': new Set(['/tavern.html', '/assets/icon.svg', '/src/ui/styles/main.css', '/src/ui/styles/worlds.css', '/src/ui/styles/minigame.css',
    '/src/ui/styles/tavern.css', ...js('ui/components', 'primitives'),
    ...js('ui', 'audio-bus'),
    ...images('cards', 'grit twin-cut cleave opening marked-cut riposte brace hold-fast shield-bash venom-blade deadly-flask viper-strike quick-shiv fan-of-knives blade-dance blur-step caltrops evasive-roll'),
    ...js('engine', `combat effects floor-pack-deal forge-overheat job-policy pantheon-cup-duel kiln-cup-duel dwarven-vein-dig dwarven-saboteur-duel lab-run-policy minigames rng run
      sandbox-deal sandbox-policy serialize tavern topology types world-climb-combat world-climb-events world-climb-map
      world-era-combat world-era-events world-era-map world-expedition`),
    ...js('worlds', `affliction-cards builders climb-afflictions climb-event-copy climb-events-kiln climb-events-marsh climb-relics
      climb-rules encounter-catalog encounter-presets era-event-copy era-events-kiln era-events-marsh era-factions era-items era-rules
      expedition-defs expedition-event-pools floor-card-packs floor20-base floor21-kiln floor22-marsh floor23-spire hamlet-rules
      hero-rogue hero-warrior heroes index lab-batch1 lab-catalog minigame-printings starter tavern-tables tower-act2 tower-act3
      tower-catalog tower-keywords traveler-jobs`),
    ...js('ui', `combat-pace feedback hamlet-copy i18n pantheon-cup-view kiln-cup-view dwarven-dig-view minigame-view portal-routes relic-format reward-detail storage
      tavern-app tavern-copy tavern-storage tower-copy traveler-copy traveler-persona viewmodel worlds-copy worlds-era-copy`)]),
  '/kiln.html': new Set([...common, '/kiln.html', '/src/ui/styles/kiln.css', '/src/ui/styles/worlds.css', ...js('engine', 'kiln-contract kiln-serialize'),
    ...js('worlds', 'kiln-contract-data'), ...js('ui', 'legacy-shell kiln-app kiln-view kiln-copy kiln-storage')]),
};

for (const allowed of Object.values(paths)) for (const path of launcher) allowed.add(path);
for (const entry of ['/', '/index.html']) {
  paths[entry] = new Set(paths['/worlds.html']);
  paths[entry].delete('/worlds.html');
  paths[entry].add(entry);
}

// Index shares the Story entry shell. Keep host-only grants below the index copy.
const hosts = ['/worlds.html', '/custom.html', '/tavern.html'];
const hostApps = new Map([
  ['/src/ui/worlds-app.js', '/worlds.html'], ['/src/ui/custom-app.js', '/custom.html'],
  ['/src/ui/tavern-app.js', '/tavern.html'],
]);
const cinema = new Set([
  ...js('ui', 'table-cinema pantheon-art pantheon-audio pantheon-fx'),
  ...images('pantheon', `table-backdrop keeper-calm keeper-flushed keeper-reeling keeper-ko
      brew-hermes brew-hecate brew-dionysus brew-ares brew-heracles brew-zeus brew-cupid cup-cloche cup-smashed
      tarot-hermes tarot-hecate tarot-dionysus tarot-ares tarot-heracles tarot-zeus tarot-cupid tarot-back`),
]);
const tables = [
  ...js('engine', 'cup-version'),
  ...js('ui', 'cup-risk table-result forge-stage dig-stage table-labels table-motion audio-bus'),
  ...['forge-stage', 'dig-stage', 'cup-cues', 'deployment'].map(name => `/src/ui/styles/${name}.css`),
];
for (const host of hosts) for (const path of tables) paths[host].add(path);
for (const path of js('ui', 'tavern-lobby tavern-retry')) paths['/tavern.html'].add(path);
for (const path of js('ui', 'story-table deployment-view'))
  paths['/worlds.html'].add(path);
paths['/custom.html'].add('/src/ui/sandbox-table.js');

// The caller supplies the currently committed route and a phase-specific Set of
// deployment-relative URLs (or Map to expected digests). Resolve at request time,
// including worker sessions, so a later route change cannot reclassify a response.
function releaseWatch(p, audit, release, { pins = new Map(), operations = new Map() } = {}) {
  const pending = trackResponses(p);
  let count = 0;
  p.on('Network.requestWillBeSent', event => {
    const { request, requestId, loaderId, initiator, type, timestamp, wallTime } = event;
    const { prefix, buildId, mode, phase, routeToken, workerTarget = null, operationId = null,
      allowMap, allow: legacyAllow, tab = null } = typeof release === 'function' ? release(event) : release;
    const allow = allowMap ?? legacyAllow;
    if (allowMap !== undefined) assert.ok(allowMap instanceof Map && !legacyAllow, 'Expected phase allowMap');
    const url = new URL(request.url);
    const path = url.pathname.slice(prefix.length);
    const row = { requestId, loaderId, initiator, type, timestamp, wallTime, url: request.url,
      path: url.pathname, prefix, buildId, mode, phase, routeToken, workerTarget, operationId, tab,
      expectedSha256: allow?.get?.(path), requestHeaders: request.headers };
    audit.push(row);
    const version = /^r\/([^/]+)\//.exec(path);
    assert.ok((loaderId || workerTarget) && routeToken != null && buildId && mode && phase &&
      ['/', '/sgstory/'].includes(prefix) && url.pathname.startsWith(prefix) &&
      !path.startsWith('/') && !path.startsWith('sgstory/') && !path.startsWith('src/') && !/[%\\]|\/\//.test(path) &&
      request.method === 'GET' && request.url === new URL(p.url).origin + url.pathname &&
      (!version || version[1] === buildId) && (allow instanceof Set || allow instanceof Map) && allow.has(path),
    `Unexpected ${mode}/${phase} request: ${request.url}`);
    const operation = ['prepare', 'check', 'offline'].includes(phase);
    assert.ok(operation ? !!operationId : operationId === null, 'operationId required only for prepare/check/offline');
    if (operation) {
      const scope = [prefix, buildId, phase, mode, routeToken, loaderId, workerTarget, tab];
      if (allowMap) scope.push(new Map(allowMap));
      if (!operations.has(operationId)) operations.set(operationId, scope);
      assert.deepEqual(operations.get(operationId), scope, 'operation scope changed');
    } else {
      const target = workerTarget ? 'worker:' + workerTarget : 'loader:' + loaderId;
      const pin = prefix + buildId;
      if (!pins.has(target)) pins.set(target, pin);
      assert.equal(pins.get(target), pin, 'document pin changed');
    }
    pending.set(requestId, row);
    count++;
  });
  return () => count;
}

function trackResponses(p) {
  const pending = new Map();
  p.on('Network.requestServedFromCache', ({ requestId }) => {
    if (pending.has(requestId)) pending.get(requestId).cached = true;
  });
  p.on('Network.responseReceived', ({ requestId, response, timestamp }) => {
    const row = pending.get(requestId);
    if (row) Object.assign(row, { status: response.status, mimeType: response.mimeType, responseHeaders: response.headers,
      responseAt: timestamp, cached: !!(row.cached || response.fromDiskCache || response.fromPrefetchCache),
      worker: response.fromServiceWorker, timing: response.timing });
  });
  p.on('Network.dataReceived', ({ requestId, dataLength }) => {
    const row = pending.get(requestId);
    if (row) row.decodedDataLength = (row.decodedDataLength ?? 0) + dataLength;
  });
  for (const name of ['loadingFinished', 'loadingFailed']) p.on('Network.' + name, event => {
    const row = pending.get(event.requestId);
    if (row) Object.assign(row, { endedAt: event.timestamp, encodedDataLength: event.encodedDataLength,
      error: event.errorText });
    pending.delete(event.requestId);
  });
  return pending;
}

// Source mode retains the original loader and audit format. A same-document
// host switch may select its own allowlist explicitly after route commit.
export function watch(p, { audit = [], release, route, source, scopes } = {}) {
  if (release) return releaseWatch(p, audit, release, scopes);
  const documents = new Map(), preparing = new Map(), pending = source && trackResponses(p);
  let requests = 0;
  p.on('Network.requestWillBeSent', event => {
    const { loaderId, request, type, documentURL } = event;
    const url = new URL(request.url);
    if (type === 'Document') documents.set(loaderId, url.pathname);
    const from = documents.get(loaderId) ?? new URL(documentURL).pathname;
    const prefix = prefixOf(from);
    const state = source?.(event);
    const row = { from, prefix: source ? prefix + '/' : prefix || '/', path: url.pathname,
      ...(source && { ...state, loaderId, requestId: event.requestId, type, timestamp: event.timestamp }) };

    // K Custom has no icon link. Chrome requests its implicit favicon at the
    // origin root even on the nested mount (also tracked by arc-combat-feel).
    if (type === 'Other' && event.initiator?.type === 'other' && request.method === 'GET' &&
        request.url === new URL('/favicon.ico', p.url).href && relativePath(from) === '/custom.html' &&
        new URL(documentURL).pathname === from) {
      row.prefix = '/';
      pending?.set(event.requestId, row);
      audit.push(row);
      requests++;
      return;
    }
    const path = relativePath(url.pathname);
    let mode = state?.mode ?? relativePath(from);
    if (!source && type !== 'Document' && (hosts.includes(mode) || mode === '/' || mode === '/index.html')) {
      // A history callback can still report index after Chrome canonicalizes Story.
      const current = documentURL ? relativePath(new URL(documentURL).pathname) : mode;
      if (route) {
        mode = route(event);
        if ((mode === '/' || mode === '/index.html') && current === '/worlds.html') mode = current;
      } else {
        // Older callers without a route ledger also see imports before history commits.
        const target = hostApps.get(path);
        if (target && event.initiator?.stack?.callFrames?.[0]?.url === url.origin + prefix + '/src/ui/mode-launcher.js')
          preparing.set(loaderId, target);
        if (preparing.get(loaderId) === current) preparing.delete(loaderId);
        mode = preparing.get(loaderId) ?? (hosts.includes(current) ? current : mode);
      }
    }
    const authorized = cinema.has(path)
      ? hosts.includes(mode) && state?.committed === mode && state.routeKey &&
        state.phase === 'table' && state.gameId === 'kiln-cup-duel/2'
      : paths[mode]?.has(path);
    assert.ok(url.origin === new URL(p.url).origin && !url.search && !url.hash &&
      request.method === 'GET' && prefix === prefixOf(url.pathname) &&
      authorized,
    `Unexpected ${from} request: ${request.method} ${request.url}`);
    pending?.set(event.requestId, row);
    audit.push(row);
    requests++;
  });
  p.on('Network.loadingFailed', ({ blockedReason }) => assert.equal(blockedReason, undefined));
  return () => requests;
}
