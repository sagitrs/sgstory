import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createStaticServer } from '../../tools/serve.mjs';

const prefixOf = path => path.startsWith('/sgstory/') ? '/sgstory' : '';
const relativePath = path => path.slice(prefixOf(path).length);

// Reuse the production static request handler; only the mount point differs.
export async function portalOrigin({ cacheControl } = {}) {
  const server = createStaticServer();
  const [serve] = server.listeners('request');
  const requests = [];
  server.removeListener('request', serve);
  server.on('request', (req, res) => {
    requests.push({ path: req.url, method: req.method, referer: req.headers.referer });
    req.url = relativePath(req.url);
    if (cacheControl) {
      if (req.url === '/favicon.ico') req.url = '/assets/icon.svg';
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
const launcher = ['/src/ui/mode-launcher.js', '/assets/icon.svg', '/manifest.webmanifest'];
const storyOnly = new Set([...arcModules, ...js('ui', 'worlds-app worlds-storage worlds-climb-view worlds-climb-story worlds-era-storage hamlet-view hamlet-storage tower-storage tower-view'),
  ...js('engine', 'world-expedition-serialize world-pool-serialize world-v3-serialize world-climb-serialize world-era-serialize')]);
const travelerStandees = images('standees',
  'traveler-male-warrior traveler-male-rogue traveler-female-warrior traveler-female-rogue');
const paths = {
  '/': new Set(['/', ...launcher]),
  '/index.html': new Set(['/index.html', ...launcher]),
  '/worlds.html': new Set(['/worlds.html', '/src/ui/arc-link.js', '/src/ui/traveler-persona.js', '/src/ui/combat-pace.js', ...storyModules, ...travelerModules, ...travelerStandees,
    ...js('ui', 'audio-bus story-forecast components/card-visual'),
    ...images('cards', 'comet-pulse first-spark greed-debt meteor-ray mirror-prism orbit-guard'),
    ...images('enemies', 'celestial-arbiter far-parallax near-parallax orrery-hound void-sentinel'),
    ...images('relics', 'brass-ephemeris falling-pin morning-lens')]),
  '/custom.html': new Set(['/custom.html', '/src/ui/traveler-persona.js', '/src/ui/combat-pace.js', '/src/ui/traveler-copy.js', ...storyModules.filter(path => !storyOnly.has(path)), ...travelerStandees,
    ...js('ui', 'custom-app custom-view custom-copy custom-storage lab-view lab-copy sandbox-pool-view sandbox-pool-copy sandbox-run-view'), ...js('engine', 'custom-run custom-serialize')]),
  '/tavern.html': new Set(['/tavern.html', '/assets/icon.svg', '/src/ui/styles/main.css', '/src/ui/styles/worlds.css', '/src/ui/styles/minigame.css',
    '/src/ui/styles/tavern.css', ...js('ui/components', 'primitives'),
    ...js('ui', 'pantheon-art pantheon-audio pantheon-fx audio-bus'),
    ...images('pantheon', `table-backdrop keeper-calm keeper-flushed keeper-reeling keeper-ko
      brew-hermes brew-hecate brew-dionysus brew-ares brew-heracles brew-zeus brew-cupid cup-cloche cup-smashed
      tarot-hermes tarot-hecate tarot-dionysus tarot-ares tarot-heracles tarot-zeus tarot-cupid tarot-back`),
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
    ...js('worlds', 'kiln-contract-data'), ...js('ui', 'kiln-app kiln-view kiln-copy kiln-storage')]),
};

// The CDP document loader owns subresources (including module imports and
// lazy art). Unlike Referer, it also identifies replace() navigations and
// cached/preloaded requests. Track the actual mount independently of the URL.
export function watch(p, { audit = [] } = {}) {
  const documents = new Map();
  let requests = 0;
  p.on('Network.requestWillBeSent', ({ loaderId, request, type, documentURL }) => {
    const url = new URL(request.url);
    if (type === 'Document') documents.set(loaderId, url.pathname);
    const from = documents.get(loaderId) ?? new URL(documentURL).pathname;
    const prefix = prefixOf(from);
    assert.ok(url.origin === new URL(p.url).origin && !url.search && !url.hash &&
      request.method === 'GET' && prefix === prefixOf(url.pathname) &&
      paths[relativePath(from)]?.has(relativePath(url.pathname)),
    `Unexpected ${from} request: ${request.method} ${request.url}`);
    audit.push({ from, prefix: prefix || '/', path: url.pathname });
    requests++;
  });
  p.on('Network.loadingFailed', ({ blockedReason }) => assert.equal(blockedReason, undefined));
  return () => requests;
}
