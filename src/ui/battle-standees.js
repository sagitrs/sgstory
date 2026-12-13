import { assetUrl } from './asset-url.js';
import { esc } from './components/primitives.js';

/**
 * Transparent full-body master slot (512×640 recommended). Coordinates are
 * normalized from the top left; keep feet near bottom center, no baked shadow
 * or frame. safeBounds is [left, top, right, bottom]. Only the art is mirrored.
 * @typedef {{key:string, src:string, format:'png'|'webp', alpha:true,
 * canvas:[number,number], feet:[number,number], aim:[number,number],
 * facing:'left'|'right', safeBounds:[number,number,number,number], fallbackKey:string}} StandeeArt
 */
function travelerArt(key, fallbackKey, anchors) {
  return [key, { key, src: `./assets/art/standees/${key}.webp`, fallbackKey,
    canvas: [512, 640], format: 'webp', alpha: true, facing: 'right', ...anchors }];
}

// Anchor coordinates are measured by tools/art/build-traveler-standees.py.
/** @type {Readonly<Partial<Record<string, StandeeArt>>>} */
export const StandeeArt = Object.freeze(Object.fromEntries([
  travelerArt('traveler-male-warrior', 'warrior', {
    feet: [0.441318, 0.96875], aim: [0.533731, 0.233147],
    safeBounds: [0.173828125, 0.01875, 0.826171875, 0.9796875],
  }),
  travelerArt('traveler-male-rogue', 'rogue', {
    feet: [0.790309, 0.96875], aim: [0.543617, 0.307652],
    safeBounds: [0.044921875, 0.01875, 0.955078125, 0.96875],
  }),
  travelerArt('traveler-female-warrior', 'warrior', {
    feet: [0.318625, 0.96875], aim: [0.505709, 0.268195],
    safeBounds: [0.21875, 0.01875, 0.78125, 0.96875],
  }),
  travelerArt('traveler-female-rogue', 'rogue', {
    feet: [0.842147, 0.96875], aim: [0.58998, 0.406206],
    safeBounds: [0.0234375, 0.096875, 0.9765625, 0.9703125],
  }),
]));

const svg = content => `<svg viewBox="0 0 120 144" focusable="false" aria-hidden="true"
  xmlns="http://www.w3.org/2000/svg">${content}</svg>`;
const paths = (fill, d, stroke = '#211c29', width = 2) =>
  `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`;

// Each face is shared only across that Traveler's own outfits. The body
// poses are separate drawings, not palette swaps.
const maleHead = `
  ${paths('#e5ac83', 'M48 23Q61 16 69 25L72 33 77 37 72 40Q72 47 63 49L52 45 48 39Q41 40 42 33Z')}
  ${paths('#181e2c', 'M46 39L44 31 39 34 41 24 36 26 42 16 38 15 49 13 55 7 57 12 67 10 65 14Q78 15 76 25L74 33 68 26 67 34Q64 24 61 22L55 30 56 24 49 32 49 36Z', '#333a52', 1.2)}
  ${paths('none', 'M43 21l8-5 9-1m-10 8q7-7 16-5m-3 2 8 5', '#626b91', 1.3)}
  ${paths('#4a5d78', 'M62 33l8-2-2 4-5 1Z', '#272a36', 1)}
  ${paths('none', 'M58 37l-3 5m10 1 5-1', '#a26358', 1.3)}
  ${paths('none', 'M52 47l9 12 7-12', '#19181d', 1.8)}
  <circle cx="61" cy="59" r="3.4" fill="#604a3d" stroke="#dbae64" stroke-width="2"/>`;

const femaleHead = `
  ${paths('#262033', 'M52 20Q32 15 26 34 22 47 13 47q15 10 26-3l9-15 7-2Z', '#52405b', 1.3)}
  ${paths('#703648', 'M38 25Q30 34 30 43q-10 12-17 4 10 2 16-16Z', 'none')}
  ${paths('#ab5b6d', 'M29 43q-6 10-16 4 9 3 16-4Z', 'none')}
  ${paths('#f5c19f', 'M46 30Q55 20 67 26L70 32 74 37 69 40Q66 47 59 46L49 42 46 38Q40 39 42 33Z')}
  ${paths('#262033', 'M41 35Q35 24 47 19 61 10 73 22L73 30 67 26Q63 22 59 22L51 31 46 28 43 37 40 45 35 49 38 38Z', '#574361', 1.2)}
  ${paths('none', 'M41 27q7-10 17-9m0 1 7 1', '#826582', 1.3)}
  ${paths('#9f465b', 'M43 16l-9-7-4 2 1 8 9 2-9 7 5 3 9-10 7-4 1-9-6 1Z', '#e5a8a4', 1)}
  ${paths('#fff0d9', 'M42 17l-9-5 1 5 6 3-6 8 3 1 8-10 5-6-1-2Z', 'none')}
  ${paths('none', 'M45 29q-6 2-2 10t-2 12l-4 4', '#77465d', 3.5)}
  ${paths('none', 'M43 34l-2 2m3 3-2 2m2 3-2 2m1 3-3 1', '#b46f7e', 1.1)}
  ${paths('#49a888', 'M59 33l9-2-3 5-5 1Z', '#262033', 1.1)}
  ${paths('none', 'M62 41l5-1', '#ac655f', 1)}
  <circle cx="47" cy="39" r="1.8" fill="#d6e4f1"/>`;

const blade = `${paths('#bbd5e1', 'M0-3l20-3 20 6-20 5L0 3Z')}
  ${paths('none', 'M1 0h31', '#fff4dc', 1.2)}
  ${paths('#c49454', 'M1-7v14h-3V2h-9v-4h9v-5Z')}`;
const steel = (x, y, angle, scale) => `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${scale})">${blade}</g>`;
const shield = (outer, inner) => `${paths('#dfb674', outer)}${paths('#324b68', inner)}`;

function maleOutfit(rogue) {
  return rogue ? `
    ${paths('#253344', 'M58 85l25 6 13 33 12 7v6H88l-16-26-20-10Z')}
    ${paths('#3a5062', 'M51 80L35 93l9 19-20 10-4 12 11 3 31-20 1-9-10-15Z')}
    ${paths('none', 'M27 125l14-6m47 3 7-2', '#8b9ca6', 2)}
    ${paths('#304654', 'M44 62Q32 62 32 54l11-13 22-3 13 25-14 14Z')}
    ${paths('#456d70', 'M47 60l21 1 10 14-8 13-19 11-13-12Z')}
    ${paths('none', 'M47 69l16 13-22 5 26 1', '#a08465', 3)}
    ${paths('#af7c58', 'M42 86l13 2-3 13-13-3Zm2 4 7 1', '#392c30', 1.7)}
    ${paths('#417d7b', 'M45 66l-16 5-13 21 8 6 16-15 11-5Z')}
    ${steel(25, 94, 151, .58)}
    ${paths('#a5544c', 'M53 53l20 2-2 9-20-3-22 8 6-8-10-3Z')}
    <g transform="translate(6 11)">${maleHead}</g>
    ${paths('#558b8e', 'M71 67l12 3 4 13 10-1 1 9-16 6-8-11-8-9Z')}
    ${steel(99, 84, -53, .64)}` : `
    ${paths('#8a494c', 'M47 46L32 51 30 73 13 109 44 103 61 64Z')}
    ${paths('none', 'M35 56l-2 19-13 28 17-5', '#c48069', 2)}
    ${paths('#26344a', 'M62 78l14 5 2 27 11 18 13 4v6H81l-13-21-12-27Z')}
    ${paths('#4d576e', 'M44 79l17 7-5 25-11 18 12 5-1 4H29l2-12 11-20Z')}
    ${paths('none', 'M34 124l12 3m32-4 7-4', '#b39166', 2.5)}
    ${paths('#688a99', 'M45 47l24 1 12 18-7 17-23 8-12-10 1-25Z')}
    ${paths('#9eb8bf', 'M49 54l15-3 10 14-7 7-19-5Z', '#3f586c', 1.5)}
    ${paths('none', 'M43 77l30 2m-21 7 17-5', '#e0b16d', 2.5)}
    ${maleHead}
    ${paths('#839cac', 'M69 48l12 4 7 19 13 3-4 11-20-5-11-19Z')}
    ${steel(101, 74, -77, 1.28)}
    ${shield('M52 66q14 0 26-7l22 9-6 25-17 19-18-16Z', 'M58 71q11 0 21-6l15 7-6 18-11 15-13-13Z')}
    ${paths('#f3d298', 'M78 71l4 11 8 4-9 3-3 11-3-11-8-3 8-4Z', 'none')}`;
}

function femaleOutfit(rogue) {
  return rogue ? `
    ${paths('#343047', 'M60 81l21 10 7 24 12 11 12 5-4 6H92l-15-15-12-20-17-5Z')}
    ${paths('#504060', 'M56 81L39 88 32 113 18 126 9 130l1 6h20l17-18 9-20 14-6Z')}
    ${paths('none', 'M18 128l16-11m54 7 7-4', '#947996', 2)}
    ${paths('#a44c60', 'M55 81Q36 84 19 73L5 71l6 8 18 10 15 2q-7 8-23 8l-11 7 25-2q17-4 27-17Z', '#472b40')}
    ${paths('#627786', 'M49 53l17 1 8 10-4 16-15 13-14-6 6-19-7-9Z')}
    ${paths('none', 'M48 61l15 5-4 11-10 7m-7 1 24-3', '#eab098', 2.4)}
    ${paths('#466578', 'M47 54l-13 9-12 18 7 6 14-13 11-13Z')}
    ${steel(24, 85, 155, .53)}
    ${paths('#516c80', 'M66 58l13 9 7-6 6 6-10 14-10-1-12-13Z')}
    ${steel(89, 63, -29, .68)}
    <g transform="translate(7 8) rotate(-7 54 32)">${femaleHead}</g>` : `
    ${paths('#6e3045', 'M50 46l-15 7-8 24L9 92q14 9 35 4l15-25Z')}
    ${paths('none', 'M36 55l-5 22-14 14q13 5 27 0', '#d49568', 2.2)}
    ${paths('#42324e', 'M59 78l16 4-1 24 12 18 14 4v7H81l-15-14-11-27Z')}
    ${paths('#62516b', 'M44 82l13 6-8 26-11 13 11 3-1 6H22l1-10 13-21Z')}
    ${paths('none', 'M26 126l10 3m46-4 6-4', '#c99b72', 2)}
    ${paths('#ab5d62', 'M48 44l16 1 11 10-7 16 4 11-19 11-13-8 7-16-6-11Z')}
    ${paths('#dde1e1', 'M48 49l10 2 9-4 4 9-7 12-13 1-6-10Z', '#ba915f', 1.8)}
    ${paths('none', 'M47 75l21-3m-23 9 22-5', '#f1bc7e', 2.7)}
    ${paths('#c6a998', 'M64 46l11-3 11 6-3 13-9 4-12-10Z')}
    ${paths('#9e5262', 'M79 57l9-4 8-14 7 3-4 16-15 11-8-4Z')}
    ${steel(102, 42, -69, .87)}
    ${femaleHead}
    ${paths('#e6b67e', 'M49 70l18-6 23 6-8 23-16 10-14-13Z')}
    ${paths('#73394f', 'M55 73l13-4 16 4-7 17-11 7-10-10Z', '#4b2a3d', 1.1)}
    ${paths('#ffe1ab', 'M68 72l3 9 7 2-8 3-4 8-1-8-7-3 8-3Z', 'none')}`;
}

const traveler = (persona, rogue) => `<svg viewBox="0 0 120 150" focusable="false" aria-hidden="true"
  xmlns="http://www.w3.org/2000/svg">${persona === 'female' ? femaleOutfit(rogue) : maleOutfit(rogue)}</svg>`;


// Authored enemies: left-facing silhouettes, with distinct heads, gear and
// footing. Encounter variants inherit a unit silhouette, not borrowed WebPs.
const palettes = {
  elves: ['#163e42', '#397f73', '#acedbe'], 'old-gods': ['#282b4c', '#74619a', '#d5c4f0'],
  humans: ['#4b3234', '#a86f49', '#f1cf87'], demons: ['#302740', '#7c557d', '#e5aad1'],
};
const units = {
  'root-patrol': ['M60 45l19 17-3 36 10 34H65l-6-28-10 22H33l12-42-4-21Z', 'M64 40L83 4 55 19 44 39 32 44l16 5 13 11Z', 'M30 51l-12 80m8-57-13-9 17-21 11-8Z'],
  'sluice-warden': ['M55 45l30 5 17 37-15 41H68l6-28-19 3-8 26H27l14-51Z', 'M59 48l-25-8 7-19 20-10 20 15-8 24Z', 'M21 63l29-9 12 14-8 36-19 12-19-23Z'],
  'wake-courier': ['M59 50l32-21 20 7-26 20-4 18 27 21-17 17-14-18-1 31H57L48 90 29 86Z', 'M40 49l-18-8 16-21 23-3 6 22-16 15Z', 'M54 62l-14 14-27-3 9-7 14-6 5-14Z'],
  'canopy-rigger': ['M55 51l34-5 10 40-18 15 11 25H70L56 99l-12 20H29l13-41Z', 'M51 49l-23-5 7-14 14-17 18 13 4 22Z', 'M26 10q-16 6-12 23l11 5 10-12M20 36l14 61 18-14'],
  'well-listener': ['M53 50Q88 38 97 70l13 53H32l11-29L30 79Z', 'M57 18q19 7 20 27L59 65 32 59 17 47l16-14Z', 'M31 53L14 95l8 5 20-31M19 106l-3 24'],
  varna: ['M55 39l41 11 15 45-18 31H75l4-25-28 5-5 21H22l14-50Z', 'M53 15L65 2l9 12 20-8-13 35-22 17-33-16 11-15Z', 'M28 57L8 78l9 38 28 8 15-21-4-38Z'],
  orrun: ['M53 47l35-9 16 35-6 55H77l-8-24-9 24H32l7-59Z', 'M59 21l15-6 14 12-10 24H58L29 43l15-15Z', 'M17 17h88M25 18v65m67-65v53M12 82h25l7 31H8Z'],
  neris: ['M62 38l29 14-1 27 20 48H80l-10-13-8 13H24l20-49Z', 'M54 21L70 6l22 12-10 21-18 18-32-13 7-11Z', 'M11 51l17 10 19-8v29l-19 8-17-10Zm72 9 16-11 15 3v29l-13-4-18 11Z'],
  'stitch-watch': ['M55 47l28 5 6 34-8 20 9 24H71l-9-25-13 25H28l11-32-6-21Z', 'M49 26l22-11 12 13-9 20-23 9-23-13Z', 'M15 18h23v45L26 57l-11 7Zm2-4v116'],
  'horn-vigil': ['M61 48l26 12 20 42-17 27H69l12-23-18-8-15 28H29l10-40Z', 'M42 30L25 13l30 10 18-9 12 19-8 21-28 9-23-16Z', 'M30 66l10 20-7 15H11l-6-11 11-21Zm-9 35v8'],
  'counting-frame': ['M43 44h39l18 30-13 51H64l3-43-16 1-9 45H24l3-51Z', 'M65 20l15 4 5 22-26 11-32-14 9-17Z', 'M12 67h36v25H12Zm6 6v11m12-11v11m12-11v11'],
  'dawn-capstan': ['M48 51l36-7 21 25-8 58H72l-6-32-15 32H26l-8-41Z', 'M48 30L57 5l13 15 25 8-10 22-24 12-39-14Z', 'M17 68l17-9 17 10 1 24-19 13-21-10Zm16 2v25M20 82h26'],
  'takeover-sentinel': ['M48 43l48 7 10 49-14 29H71l-3-29-17 29H25l8-57Z', 'M38 29L28 9l26 11 22-12 18 24-10 21-33 5-27-13Z', 'M11 60l30-13 17 13v35l-23 21-24-14Zm9 8v31m10-35v40m10-45v39'],
  'bell-arbiter': ['M51 44l37 1 17 53-16 32H68l3-37-15 5-13 31H21l14-45Z', 'M43 28l22-17 29 11-15 28-20 9-35-13Z', 'M9 69h44M31 62q-12 0-13 22l-9 14h42l-9-14q-1-20-11-22Zm-3 37 4 6 4-6'],
};
const aliases = {
  lethi: 'root-patrol', 'rook-of-the-lift': 'canopy-rigger', 'courtyard-frame': 'counting-frame',
  'rope-post-shield': 'stitch-watch', 'gate-bar-watch': 'stitch-watch', 'belfry-signal-watch': 'stitch-watch',
  'rope-post-vigil': 'horn-vigil', 'gate-bar-vigil': 'horn-vigil', 'belfry-name-vigil': 'horn-vigil',
};
const factionUnit = { elves: 'root-patrol', 'old-gods': 'well-listener', humans: 'stitch-watch', demons: 'horn-vigil' };
function authoredStandee(key, faction) {
  const [dark, mid, light] = palettes[faction];
  const [body, head, gear] = units[aliases[key] ?? key] ?? units[factionUnit[faction]];
  return svg(`${paths(dark, body)}${paths(mid, 'M56 56l21-1 11 16-7 17-24 8-13-20Z')}
    ${paths(mid, head)}${paths('none', 'M37 39l13-3m14 32 11 5-10 9', light, 2)}
    ${paths(mid, gear, light, 1.8)}${paths(light, 'M52 50l5 5-5 6-5-6Z', 'none')}`);
}

// x/y are optical focal points in the original 512×512 illustrations. X below
// is mirrored for the few legacy portraits that look right. The mask retains
// the subject rather than softening a square thumbnail around its midpoint.
const portraits = {
  'alchemist-construct': [46, 49, 55, 60], 'amber-glasswing': [50, 37, 62, 44],
  'celestial-arbiter': [53, 46, 55, 67, true], 'clinker-ochre': [49, 58, 53, 48], 'clinker-red': [56, 54, 52, 52],
  'far-parallax': [39, 47, 38, 62], 'furnace-warden': [56, 52, 54, 54], 'jade-glasswing': [54, 46, 60, 41],
  'mire-leech': [51, 52, 53, 52, true], 'near-parallax': [60, 48, 49, 48], 'orrery-hound': [46, 53, 54, 54, true],
  'piston-colossus': [53, 51, 57, 55], 'prism-toad': [55, 56, 55, 50, true], 'shard-minion': [59, 51, 44, 53],
  'slag-runner': [53, 46, 53, 49, true], 'sovereign-of-shards': [53, 45, 55, 59], 'valve-keeper': [53, 49, 52, 55],
  'void-sentinel': [56, 47, 56, 60, true], 'zenith-sphinx': [56, 45, 53, 59],
};

const artPoint = ([x, y], mirror) => [100 * (mirror ? 1 - x : x), 100 * y];

export function standee(actor, travelerJob, persona = 'male', override = null) {
  persona = persona === 'female' ? 'female' : 'male';
  const key = travelerJob ?? actor.definition?.id ?? 'unknown';
  const artKey = travelerJob ? `traveler-${persona}-${travelerJob}` : key;
  const facing = travelerJob ? 'right' : 'left';
  const art = Object.hasOwn(StandeeArt, artKey) ? StandeeArt[artKey] : null;
  const artSrc = !travelerJob && assetUrl(art?.src);
  const portraitSrc = !travelerJob && actor.hasArt && assetUrl(actor.artPath);
  let drawing, aim = [52, 49], feet = [50, 93], alpha = '', artStyle = '';
  if (travelerJob) {
    const rogue = travelerJob === 'rogue';
    drawing = traveler(persona, rogue);
    aim = persona === 'female' ? (rogue ? [49, 45] : [47, 40]) : (rogue ? [48, 50] : [52, 41]);
    feet = persona === 'female' ? (rogue ? [78, 92] : [28, 91]) : (rogue ? [78, 92] : [36, 93]);
    alpha = ` data-persona="${persona}" data-art-key="${esc(artKey)}"`;
    if (art) {
      const mirror = art.facing !== facing;
      // Keep the target point fixed through loading and fallback.
      aim = artPoint(art.aim, mirror);
      const [x, y] = artPoint(art.feet, mirror);
      artStyle = `--webp-feet-x:${x}%;--webp-feet-y:${y}%;`;
    }
  } else if (override) {
    drawing = override.svg;
    aim = override.aim;
  } else if (artSrc) {
    const mirror = art.facing !== facing;
    aim = artPoint(art.aim, mirror);
    feet = artPoint(art.feet, mirror);
    artStyle = `--art-ratio:${art.canvas[0]} / ${art.canvas[1]};`;
    drawing = `<img src="${esc(artSrc)}" alt="" draggable="false"${mirror ? ' data-mirror' : ''}>`;
  } else if (Object.hasOwn(palettes, actor.faction ?? '')) {
    drawing = authoredStandee(key, actor.faction);
    aim = [55, 48];
  } else if (portraitSrc) {
    const file = actor.artPath.split('/').at(-1).split('.')[0];
    const [x, y, rx, ry, mirror] = portraits[file] ?? [50, 47, 52, 54];
    aim = [mirror ? 100 - x : x, Math.max(34, y - 4)];
    alpha = ' data-feather';
    drawing = `<img src="${esc(portraitSrc)}" alt="" draggable="false"${mirror ? ' data-mirror' : ''}
      style="--focus-x:${x}%;--focus-y:${y}%;--radius-x:${rx}%;--radius-y:${ry}%">`;
  } else {
    drawing = authoredStandee('well-listener', 'old-gods');
  }
  return `<span class="standee" data-standee="${esc(key)}" data-facing="${facing}"${alpha} style="${artStyle}--breath-y:${feet[1]}%" aria-hidden="true">
    <span class="standee-shadow" style="--feet-x:${feet[0]}%;--feet-y:${feet[1]}%"></span>${drawing}
    <span data-stage-aim style="left:${aim[0]}%;top:${aim[1]}%"></span></span>`;
}

const requestedArt = new WeakSet();

// SVG is usable before the request and on failure. A standee lives for one
// art key; a late decode from a replaced/detached standee is never revealed.
export async function mountTravelerArt(node, catalog = StandeeArt) {
  const key = node.dataset.artKey;
  if (!node.isConnected || requestedArt.has(node) || !Object.hasOwn(catalog, key)) return;
  requestedArt.add(node);
  const art = catalog[key];
  // A supplied catalog can register the matching short filename for a local
  // preview. Production always resolves the canonical StandeeArt entry.
  const canonical = StandeeArt[key]?.src;
  const mapped = assetUrl(canonical);
  if (!mapped) return;
  const shortName = key.slice('traveler-'.length) + '.webp';
  const preview = catalog !== StandeeArt && art?.src === shortName;
  if (!preview && art?.src !== canonical) return;
  const src = preview && mapped === canonical ? shortName : mapped;
  const image = node.ownerDocument.createElement('img');
  image.alt = '';
  image.draggable = false;
  image.hidden = true;
  image.className = 'standee-overlay';
  if (art.facing !== node.dataset.facing) image.dataset.mirror = '';
  node.append(image);
  try {
    image.src = src;
    await image.decode();
    if (node.isConnected && node.dataset.artKey === key && image.parentNode === node) {
      image.hidden = false;
      return;
    }
  } catch { /* Keep the SVG and do not retry this mount. */ }
  image.remove();
}

// The registration form and outfit sheets can scroll in a short viewport.
// Observe only pending mounts so replaced art never requests a file offscreen.
const pendingArt = new Set();
let visibleArt;
function stopObserving(node) {
  visibleArt.unobserve(node);
  pendingArt.delete(node);
}
function observeArt(node) {
  if (requestedArt.has(node) || pendingArt.has(node) || !Object.hasOwn(StandeeArt, node.dataset.artKey)) return;
  visibleArt ??= new IntersectionObserver(entries => {
    for (const { target, intersectionRatio } of entries) {
      if (!pendingArt.has(target)) continue;
      if (!target.isConnected || intersectionRatio > 0) {
        stopObserving(target);
        void mountTravelerArt(target);
      }
    }
  }, { threshold: Number.EPSILON });
  pendingArt.add(node);
  visibleArt.observe(node);
}

export function syncTravelerStandees(root, persona, { deferBattle = false } = {}) {
  for (const node of pendingArt) {
    if (!node.isConnected) stopObserving(node);
  }
  for (let node of root.querySelectorAll('.standee[data-persona]')) {
    if (node.closest('dialog:not([open]), [hidden]')) continue;
    if (node.dataset.persona !== persona) {
      if (deferBattle && node.closest('.battle-stage')) continue;
      if (pendingArt.has(node)) stopObserving(node);
      node.insertAdjacentHTML('afterend', standee({}, node.dataset.standee, persona));
      const replacement = node.nextElementSibling;
      node.remove();
      node = replacement;
    }
    // Append the pending battle overlay before an impact can capture the art layers.
    if (node.closest('.battle-stage')) void mountTravelerArt(node);
    else observeArt(node);
  }
}
