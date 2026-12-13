// G replaces both declarations in the asset-url.js loader. The separate
// boolean lets esbuild remove source-only paths even with a nonempty map.
// ASSET_MAP[entryOrPackage][canonicalId] is a relative content-addressed URL.
const ASSET_BUILT = false;
const ASSET_MAP = null;

// Reviewed source inventory. Keep this independent of the filesystem and of
// the generated map so a new build entry alone cannot authorize a new path.
const groups = {
  cards: `
    acrobatics backstab barbed-mail bellows-stance blade-dance blade-flurry blur-step
    bouncing-venom brace brass-brace brass-buckler breaching-blow caltrops cinder-burn
    clear-reflux cleave comet-pulse dagger-flurry dawn-reserve dazed deadly-flask defend
    dew-draught evasive-roll fan-of-knives first-spark fixed-star flash-boiler focus
    footwork forge-tonic glass-darts greed-debt grit heavy-hand hold-fast iron-shackle
    iron-skin kiln-brand kiln-tap leg-sweep marked-cut meteor-ray mirror-prism mirror-veil
    neutralize noxious-cloud opal-shell opening orbit-guard plague-catalyst prism-lattice
    quick-shiv quick-strain riposte second-wind shadow-cloak shield-bash shield-wall
    slag-bomb slag-gunk smoke-step star-oath steam-vent strike sun-furnace sundering-arc
    twin-cut venom-blade venom-flask viper-strike war-drum zenith-array`,
  enemies: `
    alchemist-construct amber-glasswing celestial-arbiter clinker-ochre clinker-red
    far-parallax furnace-warden jade-glasswing mire-leech near-parallax orrery-hound
    piston-colossus prism-toad shard-minion slag-runner sovereign-of-shards
    valve-keeper void-sentinel zenith-sphinx`,
  heroes: 'rogue warrior',
  relics: `
    brass-ephemeris emberspoon falling-pin lodged-rivet mirror-bead morning-lens
    opal-spindle reed-strainer safety-valve`,
  worlds: 'f20-base f21-kiln f22-marsh f23-spire',
  standees: 'traveler-female-rogue traveler-female-warrior traveler-male-rogue traveler-male-warrior',
  pantheon: `
    table-backdrop keeper-calm keeper-flushed keeper-reeling keeper-ko
    brew-hermes brew-hecate brew-dionysus brew-ares brew-heracles brew-zeus brew-cupid
    cup-cloche cup-smashed tarot-hermes tarot-hecate tarot-dionysus tarot-ares
    tarot-heracles tarot-zeus tarot-cupid tarot-back`,
};

export const ASSET_IDS = Object.freeze(Object.entries(groups).flatMap(([group, names]) =>
  names.trim().split(/\s+/).map(name => `./assets/art/${group}/${name}.webp`)));

export const STYLE_IDS = Object.freeze([
  'main', 'worlds', 'battle-stage', 'minigame', 'arc-panels', 'arc-stage', 'arc-art',
  'tavern', 'kiln', 'lifecycle', 'entry', 'context', 'sandbox-entry',
].map(name => `./src/ui/styles/${name}.css`));

const registered = new Set([...ASSET_IDS, ...STYLE_IDS]);

function currentEntry() {
  const file = globalThis.location?.pathname?.split('/').at(-1);
  return file === '' ? 'index' : file?.endsWith('.html') ? file.slice(0, -5) : null;
}

export function assetUrl(logicalId, mode) {
  if (typeof logicalId !== 'string') return null;
  // Legacy custom-pack portal art is source-only (ui-viewmodel). It has no
  // release object and cannot be authorized by a generated entry.
  if (!ASSET_BUILT && logicalId === 'portal.png') return logicalId;
  // C3 accepts three spellings. Compare exactly, before any URL normalization.
  const id = logicalId.startsWith('/') ? '.' + logicalId :
    logicalId.startsWith('./') ? logicalId : './' + logicalId;
  if (!registered.has(id)) return null;
  if (!ASSET_BUILT) return logicalId;

  if (mode === undefined) mode = currentEntry();
  if (typeof mode !== 'string' || !ASSET_MAP || !Object.hasOwn(ASSET_MAP, mode)) return null;
  const table = ASSET_MAP[mode];
  if (!table || !Object.hasOwn(table, id)) return null;
  const url = table[id];
  const pattern = id.endsWith('.css') ? /^o\/[a-f0-9]{64}\.css$/ : /^o\/[a-f0-9]{64}\.webp$/;
  return typeof url === 'string' && pattern.test(url) ? url : null;
}

// Pantheon compares Image.src with absolute Resource Timing names. In source
// tests there is no document. In builds the entry shell sets the deployment base.
export function absoluteArtUrl(logicalId) {
  const url = assetUrl(logicalId);
  if (!url) return null;
  const base = ASSET_BUILT ? document.baseURI : new URL('../../', import.meta.url);
  return new URL(url, base).href;
}
