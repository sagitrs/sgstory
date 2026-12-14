import assert from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { TABLE_PACKAGES, TABLE_PACKAGE_KEYS } from './table-packages.mjs';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const ENTRIES = ['index', 'worlds', 'tavern', 'custom', 'classic', 'kiln'];
export const TABLES = {
  'table-forge-overheat': 'forge-overheat/1',
  'table-kiln-cup-duel': 'kiln-cup-duel/2',
  'table-dwarven-vein-dig': 'dwarven-vein-dig/2',
};
export const PACKAGES = {
  'story-quick': 'src/ui/worlds-app.js',
  'story-current': 'src/ui/worlds-app.js',
  'story-legacy': 'src/ui/worlds-view.js',
  'story-returns': 'src/ui/custom-storage.js',
  'sandbox-editor': 'src/ui/custom-app.js',
  'tavern-lobby': 'src/ui/tavern-app.js',
  ...Object.fromEntries(TABLE_PACKAGE_KEYS.map(key => [key, TABLE_PACKAGES[key].root])),
};
export const MODES = [...ENTRIES, ...Object.keys(PACKAGES)];
const words = s => s.trim().split(/\s+/);
const ui = names => words(names).map(name => `src/ui/${name}.js`);
const styles = names => names ? words(names).map(name => `src/ui/styles/${name}.css`) : [];
const boot = ui('mode-launcher worlds-app tavern-app custom-app app kiln-app');
const css = ['', 'main worlds battle-stage minigame arc-panels arc-stage arc-art',
  'main worlds minigame tavern', 'main worlds battle-stage minigame', 'main', 'main kiln'];
export const ENTRYPOINTS = Object.fromEntries(ENTRIES.map((key, i) => [key, {
  html: key + '.html', script: boot[i], css: styles(css[i]), lazyCss: styles(key === 'kiln' ? 'worlds' : ''),
}]));
export const DICTIONARIES = [...ui(`arc-route-copy battle-stage-copy custom-copy hamlet-copy i18n kiln-copy
  lab-copy portal-copy sandbox-pool-copy tavern-copy tower-copy traveler-copy worlds-copy worlds-era-copy`),
  'src/worlds/arc-story-content.js', 'src/worlds/climb-event-copy.js', 'src/worlds/era-event-copy.js'];
export const INLINE_STYLES = ui(`arc-presenter battle-stage-view battle-standees components/inspector components/screens
  custom-view hamlet-view pantheon-art pantheon-fx tower-view worlds-climb-view worlds-era-view worlds-view`);

// Literal K inventory. Ledgers and disk are independent checks, never authorities for new paths.
const art = {
  cards: words(`acrobatics backstab barbed-mail bellows-stance blade-dance blade-flurry blur-step bouncing-venom
    brace brass-brace brass-buckler breaching-blow caltrops cinder-burn clear-reflux cleave comet-pulse
    dagger-flurry dawn-reserve dazed deadly-flask defend dew-draught evasive-roll fan-of-knives
    first-spark fixed-star flash-boiler focus footwork forge-tonic glass-darts greed-debt grit
    heavy-hand hold-fast iron-shackle iron-skin kiln-brand kiln-tap leg-sweep marked-cut meteor-ray
    mirror-prism mirror-veil neutralize noxious-cloud opal-shell opening orbit-guard plague-catalyst
    prism-lattice quick-shiv quick-strain riposte second-wind shadow-cloak shield-bash shield-wall
    slag-bomb slag-gunk smoke-step star-oath steam-vent strike sun-furnace sundering-arc twin-cut
    venom-blade venom-flask viper-strike war-drum zenith-array`),
  enemies: words(`alchemist-construct amber-glasswing celestial-arbiter clinker-ochre clinker-red far-parallax
    furnace-warden jade-glasswing mire-leech near-parallax orrery-hound piston-colossus prism-toad
    shard-minion slag-runner sovereign-of-shards valve-keeper void-sentinel zenith-sphinx`),
  heroes: words(`rogue warrior`),
  pantheon: words(`brew-ares brew-cupid brew-dionysus brew-hecate brew-heracles brew-hermes brew-zeus cup-cloche
    cup-smashed keeper-calm keeper-flushed keeper-ko keeper-reeling table-backdrop tarot-ares tarot-back
    tarot-cupid tarot-dionysus tarot-hecate tarot-heracles tarot-hermes tarot-zeus`),
  relics: words(`brass-ephemeris emberspoon falling-pin lodged-rivet mirror-bead morning-lens opal-spindle
    reed-strainer safety-valve`),
  standees: words(`traveler-female-rogue traveler-female-warrior traveler-male-rogue traveler-male-warrior`),
  worlds: words(`f20-base f21-kiln f22-marsh f23-spire`),
};
export const DRAW_SOURCES = {
  cards: ['affliction-cards', 'floor20-base', 'floor21-kiln', 'floor22-marsh', 'floor23-spire',
    'hero-rogue', 'hero-warrior', 'starter', 'tower-catalog', 'tower-act2', 'tower-act3'],
  enemies: ['encounter-catalog', 'era-event-copy', 'expedition-event-pools', 'floor20-base',
    'floor21-kiln', 'floor22-marsh', 'floor23-spire', 'kiln-contract-data', 'tower-act2', 'tower-act3'],
  worlds: ['floor20-base', 'floor21-kiln', 'floor22-marsh', 'floor23-spire'],
  heroes: ['hero-rogue', 'hero-warrior'],
  relics: ['floor20-base', 'floor21-kiln', 'floor22-marsh', 'floor23-spire', 'tower-act2', 'tower-act3'],
};
for (const [group, names] of Object.entries(DRAW_SOURCES)) {
  DRAW_SOURCES[group] = names.map(name => 'src/worlds/' + name + '.js');
}
export const CARD_SURFACES = words('hand draft shop inspector legacy keepsake');
const cssImports = styles('forge-stage dig-stage cup-cues deployment');
const minigameHeader = cssImports.map(path => `@import './${basename(path)}';`).join('\n');
export const PHASES = {
  index: ['story-quick', 'story-current', 'story-legacy', 'story-returns', 'tavern-lobby', 'sandbox-editor', ...TABLE_PACKAGE_KEYS],
  worlds: ['story-quick', 'story-current', 'story-legacy', 'story-returns', 'tavern-lobby', 'sandbox-editor', ...TABLE_PACKAGE_KEYS],
  custom: ['sandbox-editor', 'story-quick', 'story-current', 'tavern-lobby', ...TABLE_PACKAGE_KEYS],
  tavern: ['tavern-lobby', ...TABLE_PACKAGE_KEYS, 'story-quick', 'story-current', 'sandbox-editor'],
  classic: [], kiln: [],
};
const story = ['story-quick', 'story-current', 'story-legacy'];
const tower = new Set(words(`comet-pulse dawn-reserve first-spark fixed-star greed-debt meteor-ray mirror-prism
  orbit-guard star-oath sun-furnace zenith-array celestial-arbiter far-parallax near-parallax orrery-hound
  void-sentinel zenith-sphinx brass-ephemeris falling-pin morning-lens`));
const practice = new Set(words(`grit twin-cut cleave opening marked-cut riposte brace hold-fast shield-bash
  venom-blade deadly-flask viper-strike quick-shiv fan-of-knives blade-dance blur-step caltrops evasive-roll`));
const starters = new Set(words('strike defend breaching-blow neutralize smoke-step'));
const common = [...story, 'sandbox-editor', 'classic', 'kiln'];
function drawing(group, key) {
  if (group === 'standees') return {
    modes: ['index', ...story, 'sandbox-editor'], consumers: ui('battle-standees arc-panels'),
    fallback: key.split('-').at(-1), generator: 'StandeeArt',
  };
  if (group === 'pantheon') return {
    modes: ['table-kiln-cup-duel', 'table-cup-cinema', 'sandbox-editor', ...story], consumers: ui('pantheon-art pantheon-fx'),
    fallback: 'inline-svg', generator: 'PANTHEON_ART',
  };
  const modes = tower.has(key) ? [...story, 'classic'] : [...common];
  if (group === 'cards' && starters.has(key)) modes.push('index');
  if (practice.has(key)) modes.push('table-forge-overheat', 'table-kiln-cup-duel');
  const consumers = ui('components/primitives');
  if (group === 'cards') consumers.push(...ui('components/card-visual arc-faces'));
  if (group === 'worlds') consumers.push(...ui('worlds-view'));
  if (group === 'enemies') consumers.push(...ui('worlds-view hamlet-view tower-view worlds-climb-view worlds-era-view'));
  return { modes, generator: group, fallback: 'emblem', consumers };
}
export const MEDIA = [{ path: 'assets/icon.svg', modes: ENTRIES, consumers: ['manifest.webmanifest'], generator: 'icon', fallback: null },
  ...Object.entries(art).flatMap(([group, keys]) => keys.map(key => ({
    path: `assets/art/${group}/${key}.webp`, ...drawing(group, key),
  })))].map(item => ({ ...item, logicalId: './' + item.path }));

export function sourceAsset(logicalId, mode) {
  const item = MEDIA.find(item => item.logicalId === logicalId);
  assert(item && item.modes.includes(mode), `unknown asset or mode: ${logicalId} / ${mode}`);
  return item.path;
}

export function projectTavernTableCount(repoRoot = ROOT) {
  const { TAVERN_TABLES } = createRequire(import.meta.url)(resolve(repoRoot, 'src/worlds/tavern-tables.js'));
  assert.deepEqual(TAVERN_TABLES.map(table => table.gameId), Object.values(TABLES), 'register changed catalog');
  return TAVERN_TABLES.length;
}

const dynamicTargets = ui(`arc-panels arc-link traveler-storage custom-storage pantheon-cup-view table-cinema
  forge-stage dig-stage dwarven-dig-view kiln-cup-view story-cup story-table sandbox-table
  tower-view arc-art story-envelope story-legacy story-host entry-shell
  worlds-app tavern-app custom-app context-view release-panel release-client offline-run`);
const routerEntries = ['index', 'worlds', 'tavern', 'custom'];
const HOST_STYLES = {
  index: styles('entry lifecycle context'),
  worlds: styles('main worlds battle-stage minigame arc-panels arc-stage arc-art lifecycle context'),
  custom: styles('main worlds battle-stage minigame sandbox-entry lifecycle context'),
  tavern: styles('main worlds minigame tavern lifecycle context'),
  kiln: styles('main kiln worlds lifecycle context'),
  classic: styles('main lifecycle context'),
};
const routerStyles = new Set(routerEntries.flatMap(key => HOST_STYLES[key]));

function linkedStyles(html, allowed) {
  const result = [];
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = Object.fromEntries([...tag.matchAll(/\s([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
      .map(([, key, a, b, c]) => [key.toLowerCase(), a ?? b ?? c]));
    if (!attrs.rel?.toLowerCase().split(/\s+/).includes('stylesheet')) continue;
    assert(attrs.href?.startsWith('./') && allowed.includes(attrs.href.slice(2)), 'unknown stylesheet ' + attrs.href);
    result.push(attrs.href.slice(2));
  }
  return result;
}

export function getSourceInventory(options = ROOT) {
  const repoRoot = typeof options === 'string' ? options : options.root ?? options.source ?? ROOT;
  const read = path => readFileSync(join(repoRoot, path), 'utf8');
  const registered = MEDIA.slice(1).map(item => item.path).sort();
  const ledgers = ['', 'pantheon/', 'standees/'].map(dir => 'assets/art/' + dir + 'ledger.json');
  const approved = ledgers.flatMap(path => JSON.parse(read(path)).entries
    .filter(item => path !== ledgers[0] || item.status === 'accepted').map(item => item.path));
  assert.deepEqual(approved.sort(), registered, 'art ledger mismatch');
  const expected = [...registered, ...ledgers].sort();
  const files = readdirSync(join(repoRoot, 'assets/art'), { recursive: true, withFileTypes: true })
    .filter(d => !d.isDirectory()).map(d => relative(repoRoot, join(d.parentPath, d.name)));
  assert.deepEqual(files.sort(), expected, 'missing or orphan art');
  if (existsSync(join(repoRoot, '.git'))) {
    const tracked = execFileSync('git', ['ls-files', '-z', 'assets/art'], { cwd: repoRoot, encoding: 'utf8' });
    execFileSync('git', ['ls-files', '--error-unmatch', '--', ...cssImports], { cwd: repoRoot });
    assert.deepEqual(tracked.split('\0').filter(Boolean).sort(), expected, 'untracked or orphan art');
  }
  const entries = structuredClone(ENTRYPOINTS);
  const packages = { ...PACKAGES };
  if (existsSync(join(repoRoot, 'src/ui/entry-shell.js'))) packages['story-quick'] = 'src/ui/entry-shell.js';
  if (existsSync(join(repoRoot, 'src/ui/story-legacy.js'))) packages['story-legacy'] = 'src/ui/story-legacy.js';
  // The graph only recognizes optional boundaries declared directly at each root.
  const edges = {
    'story-quick': TABLE_PACKAGE_KEYS,
    'story-current': TABLE_PACKAGE_KEYS,
    'story-legacy': ['table-forge-overheat', 'table-dig-v1', 'table-dwarven-vein-dig', 'table-cup-v1'],
    'sandbox-editor': TABLE_PACKAGE_KEYS,
    'tavern-lobby': TABLE_PACKAGE_KEYS,
    ...Object.fromEntries(TABLE_PACKAGE_KEYS.map(key => [key, TABLE_PACKAGES[key].optional])),
  };
  for (const [key, optional] of Object.entries(edges)) {
    if (optional.length) packages[key] = { script: packages[key], critical: [], optional };
  }
  const css = [...new Set(Object.values(HOST_STYLES).flat())];
  for (const [key, entry] of Object.entries(entries)) {
    const html = read(entry.html);
    const markup = html.replace(/<!--[\s\S]*?-->/g, '');
    entry.css = linkedStyles(markup, css);
    entry.styles = entry.css;
    entry.optional = [...PHASES[key], ...entry.lazyCss];
    const scripts = [...markup.matchAll(/<script\b[^>]*\bsrc=["']\.\/([^"']+)["']/gi)].map(m => m[1]);
    assert(scripts.length === 1 && [entry.script, boot[0]].includes(scripts[0]), 'unknown entry script');
    entry.script = scripts[0];
    entry.inlineStyles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1]);
    for (const [, ref] of markup.matchAll(/\b(?:href|src)\s*=\s*["']([^"']*)["']/gi)) {
      if (ref.startsWith('#')) continue;
      assert(ref.startsWith('./'), 'invalid source URL ' + ref);
      const path = ref.slice(2).split('#')[0];
      assert([entry.script, ...entry.css, 'assets/icon.svg', 'manifest.webmanifest', ...ENTRIES.map(k => k + '.html')]
        .includes(path), 'unknown HTML source ' + path);
    }
  }
  // prepareHost can switch among all four router entries without a new document.
  const styleRecords = css.map(path => ({
    path, modes: ENTRIES.filter(key => entries[key].css.includes(path) || entries[key].lazyCss.includes(path) ||
      HOST_STYLES[key].includes(path) || (routerEntries.includes(key) && routerStyles.has(path))),
  }));
  const dynamicImports = dynamicTargets.filter(path => existsSync(join(repoRoot, path)));
  const sheets = [...css, ...cssImports];
  const diskSheets = readdirSync(join(repoRoot, 'src/ui/styles'), { recursive: true })
    .filter(name => /\.css$/i.test(name)).map(name => 'src/ui/styles/' + name);
  assert.deepEqual(diskSheets.sort(), [...sheets].sort(), 'missing or unregistered CSS source');
  for (const path of sheets) {
    let text = read(path).replaceAll('\r\n', '\n');
    if (path === 'src/ui/styles/minigame.css') {
      assert(text.startsWith(minigameHeader), 'invalid minigame CSS imports');
      text = text.slice(minigameHeader.length);
    }
    // Decode CSS escapes before checking for disguised dependency tokens.
    const tokens = text.replace(/\\(?:([a-f0-9]{1,6})\s?|(.))/gi,
      (_, hex, char) => hex ? String.fromCodePoint(parseInt(hex, 16)) : char);
    assert(text.trim() && !/@import\b|url\s*\(/i.test(tokens), 'empty or unregistered CSS dependency ' + path);
  }
  for (const path of [...boot, ...sheets, ...MEDIA.map(a => a.path), ...DICTIONARIES, ...INLINE_STYLES,
    ...Object.values(packages).map(pkg => pkg.script ?? pkg), 'manifest.webmanifest']) {
    const stat = lstatSync(join(repoRoot, path));
    assert(stat.isFile() && stat.size, 'missing source ' + path);
  }
  return structuredClone({ entries, packages, tablePackages: TABLE_PACKAGES, modes: MODES, phases: PHASES,
    css, inlineStyles: INLINE_STYLES, styles: styleRecords, cssImports, dynamicImports,
    worker: 'tools/experience/worker.js', manifest: 'manifest.webmanifest',
    drawSources: DRAW_SOURCES, cardSurfaces: CARD_SURFACES,
    dictionaries: DICTIONARIES, assets: MEDIA, tavernTableCount: projectTavernTableCount(repoRoot) });
}

export function checkSourceMode(repoRoot = ROOT) {
  const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json')));
  assert.equal(pkg.scripts.test, 'node --test "tests/**/*.test.js"');
  assert.equal(pkg.scripts.start, 'node tools/serve.mjs');
  assert(!Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length);
  execFileSync(process.execPath, ['--check', 'tools/serve.mjs'], { cwd: repoRoot });
  return getSourceInventory(repoRoot);
}
