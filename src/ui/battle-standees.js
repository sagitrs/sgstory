import { esc } from './components/primitives.js';

/**
 * Transparent full-body master slot (512×640 recommended). Coordinates are
 * normalized from the top left; keep feet near bottom center, no baked shadow
 * or frame. safeBounds is [left, top, right, bottom]. Only the art is mirrored.
 * @typedef {{key:string, src:string, format:'png'|'webp', alpha:true,
 * canvas:[number,number], feet:[number,number], aim:[number,number],
 * facing:'left'|'right', safeBounds:[number,number,number,number], fallbackKey:string}} StandeeArt
 */
/** @type {Readonly<Partial<Record<string, StandeeArt>>>} */
export const StandeeArt = Object.freeze({});

const svg = content => `<svg viewBox="0 0 120 144" focusable="false" aria-hidden="true"
  xmlns="http://www.w3.org/2000/svg">${content}</svg>`;
const paths = (fill, d, stroke = '#211c29', width = 2) =>
  `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`;

// One Traveler: these four motifs are drawn from the same paths in both poses.
const head = `${paths('#442d36', 'M41 39Q32 31 36 20L32 16 42 15Q49 7 62 13L73 18 72 29 64 40Z')}
  ${paths('#d69a71', 'M48 22Q60 25 65 19L69 29 74 32 69 35 68 40 60 44 50 39 45 32Q39 33 43 26Z')}
  ${paths('none', 'M61 28l5 1m-5 9 5-1', '#523442', 1.5)}
  ${paths('none', 'M37 21Q47 23 53 16m-9 13q2-7 13-8', '#a06c58', 1.4)}`;
const scarf = `${paths('#ae5445', 'M49 39q11 7 23-1l-5 13-14-1-8-5-16 9 1-8-10-4 27-5Z')}
  ${paths('none', 'M33 44l14-3m6 4 13 2', '#f1a47a', 1.5)}`;
const satchel = `${paths('#946245', 'M43 75l16 1 1 15-5 4-14-4Z')}
  ${paths('#c18b5e', 'M43 75l16 1-1 7-8 2-8-3Z')}${paths('#ffcf83', 'M49 81h4v5h-4Z', 'none')}`;
const torso = `${paths('#355d62', 'M47 46l18 1 9 18-5 12-18 5-12-6 1-21Z')}
  ${paths('#659e94', 'M49 51l10 2 10 13-6 9-9-1-9-16Z', 'none')}
  ${paths('none', 'M44 53l21 21m-23 0 26 2', '#d2a26f', 3)}`;
const blade = `${paths('#b9dad7', 'M0-3l20-3 20 6-20 5L0 3Z')}${paths('none', 'M1 0h29', '#fff4d4', 1.2)}
  ${paths('#c09356', 'M1-7v14h-3V2h-9v-4h9v-5Z')}`;
const traveler = rogue => rogue ? svg(`
  ${paths('#343145', 'M63 80l24 14 6 27 13 8-2 5H84l-9-27-19-8Z')}
  ${paths('#564351', 'M52 80l-9 16 13 16-18 11-1 7 9 3 25-17 2-8-9-20Z')}
  ${paths('#42817b', 'M49 59l-18 7-11 19 7 6 16-16 14-1Z')}
  <g transform="translate(28 88) rotate(151) scale(.68)">${blade}</g>
  <g transform="translate(-8 23) rotate(-12 58 68)">${torso}${satchel}</g>
  <g transform="translate(12 18)">${head}${scarf}</g>
  ${paths('#589487', 'M72 67l10 7 1 13 13-4 3 8-18 10-10-5-7-20Z')}
  ${paths('#d69a71', 'M93 83l9-5 5 7-9 7Z')}
  <g transform="translate(100 84) rotate(-46) scale(.67)">${blade}</g>`) : svg(`
  ${paths('#71404d', 'M49 43L36 48 31 67 19 99 46 87 59 60Z')}
  ${paths('#ad6258', 'M40 51l-6 25-8 13 17-8 6-23Z', 'none')}
  ${paths('#342c41', 'M60 75l13 4 2 27 9 18 12 4v6H76l-11-18-12-25Z')}
  ${paths('#5c424c', 'M47 76l15 7-7 23-10 19 10 4v5H29l3-11 9-23Z')}
  ${paths('none', 'M35 121l12 2m29-2 8-3', '#ad8561', 3)}
  ${torso}${satchel}${head}${scarf}
  ${paths('#728c9a', 'M61 49q12-4 19 5l-3 11-14-2-6-7Z')}
  ${paths('#46627a', 'M78 56l8 16 14 6-3 9-21-5-10-18Z')}
  ${paths('#d69a71', 'M95 77l8-4 5 7-5 9-7-3Z')}
  <g transform="translate(102 73) rotate(-75) scale(1.27)">${blade}</g>
  ${paths('#d5a763', 'M59 62q13 2 23-5l18 10-5 23-13 16-15-13Z')}
  ${paths('#527485', 'M64 67q12 0 18-5l13 8-5 18-8 12-11-10Z')}
  ${paths('#debe76', 'M81 69l3 9 7 4-8 3-1 9-4-10-5-2 6-5Z', 'none')}`);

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

export function standee(actor, travelerJob) {
  const key = travelerJob ?? actor.definition?.id ?? 'unknown';
  const facing = travelerJob ? 'right' : 'left';
  const art = StandeeArt[key];
  let drawing, aim = [52, 49], feet = [50, 93], alpha = '';
  if (art) {
    const mirror = art.facing !== facing;
    const point = ([x, y]) => [100 * (mirror ? 1 - x : x), 100 * y];
    aim = point(art.aim);
    feet = point(art.feet);
    alpha = ` style="--art-ratio:${art.canvas[0]} / ${art.canvas[1]}"`;
    drawing = `<img src="${esc(art.src)}" alt="" draggable="false"${mirror ? ' data-mirror' : ''}>`;
  } else if (travelerJob) {
    drawing = traveler(travelerJob === 'rogue');
    aim = travelerJob === 'rogue' ? [48, 54] : [52, 42];
  } else if (Object.hasOwn(palettes, actor.faction ?? '')) {
    drawing = authoredStandee(key, actor.faction);
    aim = [55, 48];
  } else if (actor.hasArt) {
    const file = actor.artPath.split('/').at(-1).split('.')[0];
    const [x, y, rx, ry, mirror] = portraits[file] ?? [50, 47, 52, 54];
    aim = [mirror ? 100 - x : x, Math.max(34, y - 4)];
    alpha = ' data-feather';
    drawing = `<img src="${esc(actor.artPath)}" alt="" draggable="false"${mirror ? ' data-mirror' : ''}
      style="--focus-x:${x}%;--focus-y:${y}%;--radius-x:${rx}%;--radius-y:${ry}%">`;
  } else {
    drawing = authoredStandee('well-listener', 'old-gods');
  }
  return `<span class="standee" data-standee="${esc(key)}" data-facing="${facing}"${alpha} aria-hidden="true">
    <span class="standee-shadow" style="left:${feet[0]}%;top:${feet[1]}%"></span>${drawing}
    <span data-stage-aim style="left:${aim[0]}%;top:${aim[1]}%"></span></span>`;
}
