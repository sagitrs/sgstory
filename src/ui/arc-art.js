/**
 * Story (0.3.0) enemy silhouettes and three-layer backdrops.
 *
 * This module is deliberately data-only: it returns inline SVG strings and an
 * aim point. It never touches the DOM, storage, the network, or the legacy
 * Tower art. Callers fall back to the existing standee/backdrop when a
 * (depth, enemy) pair is unknown.
 */

const AIM = Object.freeze([55, 48]);
const VIEW_BOX = '0 0 120 144';
const XMLNS = 'http://www.w3.org/2000/svg';

const token = value => {
  const clean = String(value ?? '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!clean) return 'arc';
  // XML ids must start with a name-start character, never a digit.
  return /^[A-Za-z_]/.test(clean) ? clean : `a-${clean}`;
};
const key = (uid, id) => `${token(uid)}-${token(id)}`;

const linear = (id, stops, coords = 'x1="0" y1="0" x2="0.25" y2="1"') =>
  `<linearGradient id="${id}" ${coords}>${stops.map(([offset, color, opacity]) =>
    `<stop offset="${offset}" stop-color="${color}"${opacity === undefined ? '' : ` stop-opacity="${opacity}"`}/>`).join('')}</linearGradient>`;
const radial = (id, stops) =>
  `<radialGradient id="${id}" cx="50%" cy="50%" r="50%">${stops.map(([offset, color, opacity]) =>
    `<stop offset="${offset}" stop-color="${color}"${opacity === undefined ? '' : ` stop-opacity="${opacity}"`}/>`).join('')}</radialGradient>`;

const defs = (u, colors, { body, metal, cloth, glow, shadow = '#05070a' } = {}) => `<defs>
  ${linear(`${u}-body`, body ?? [[0, colors.deep], [0.52, colors.mid], [1, colors.light]])}
  ${linear(`${u}-metal`, metal ?? [[0, colors.bronzeDark], [0.48, colors.bronze], [1, colors.bronzeLight]],
    'x1="0" y1="0" x2="1" y2="0.75"')}
  ${linear(`${u}-cloth`, cloth ?? [[0, colors.ink], [0.6, colors.dark], [1, colors.mid]])}
  ${radial(`${u}-glow`, [[0, glow ?? colors.glow, 0.95], [0.5, glow ?? colors.glow, 0.34], [1, glow ?? colors.glow, 0]])}
  ${radial(`${u}-shadow`, [[0, shadow, 0.92], [0.62, shadow, 0.42], [1, shadow, 0]])}
</defs>`;

const shadow = (u, cx = 60, cy = 133, rx = 31, ry = 6.4) =>
  `<ellipse data-arc-part="shadow" cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#${u}-shadow)"/>`;

const glow = (u, cx, cy, r, opacity = 1) =>
  `<circle data-arc-part="glow" cx="${cx}" cy="${cy}" r="${r}" fill="url(#${u}-glow)" opacity="${opacity}"/>`;

const stroke = (d, color, width = 1.4, extra = '') =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
const fill = (d, color, extra = '') =>
  `<path d="${d}" fill="${color}" ${extra}/>`;
const metalPath = (u, d, extra = '') => `<path d="${d}" fill="url(#${u}-metal)" ${extra}/>`;
const bodyPath = (u, d, extra = '') => `<path d="${d}" fill="url(#${u}-body)" ${extra}/>`;
const clothPath = (u, d, extra = '') => `<path d="${d}" fill="url(#${u}-cloth)" ${extra}/>`;

const rivet = (x, y, r = 1.2, color = '#e4c178') =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}" stroke="#221a12" stroke-width="0.45"/>`;

const stitches = (d, color, width = 0.9, dash = '2 2.4') => stroke(d, color, width, `stroke-dasharray="${dash}"`);

const svg = (id, inner, extra = '') =>
  `<svg viewBox="${VIEW_BOX}" focusable="false" aria-hidden="true" xmlns="${XMLNS}" class="arc-art-svg" data-arc-foe="${id}" ${extra}>${inner}</svg>`;

const TIDE = Object.freeze({
  ink: '#0e1a1d', deep: '#183236', dark: '#254a49', mid: '#3b6d61', light: '#72a68a', pale: '#c3ddc0',
  bronzeDark: '#493a22', bronze: '#8c6d3c', bronzeLight: '#d2ad65', glow: '#8ee8d3', water: '#55b9c4',
  thread: '#e8e0c8', ember: '#f2d48c',
});

const BANNER = Object.freeze({
  ink: '#190f12', deep: '#351f25', dark: '#57302f', mid: '#8b4a3d', light: '#c67c5d', pale: '#eaba8b',
  bronzeDark: '#4a341e', bronze: '#987039', bronzeLight: '#e3c077', glow: '#ffd98c', water: '#6f8fa8',
  thread: '#f0e4c6', ember: '#ffcf8a',
});

const PLUM = Object.freeze({
  ink: '#150f1f', deep: '#2a1e3a', dark: '#433054', mid: '#6f4d7e', light: '#a67cad', pale: '#dfb8da',
  bronzeDark: '#4a341e', bronze: '#987039', bronzeLight: '#e3c077', glow: '#f0a8d8', water: '#7c8fb0',
  thread: '#ecdcf0', ember: '#ffd0a0',
});

const IRON = Object.freeze({
  ink: '#171310', deep: '#302822', dark: '#4c4036', mid: '#74634f', light: '#a99474', pale: '#d8c39a',
  bronzeDark: '#4a341e', bronze: '#987039', bronzeLight: '#e3c077', glow: '#ffc46e', water: '#7d9a9a',
  thread: '#efe1bf', ember: '#ffb968',
});

// ---------------------------------------------------------------------------
// Act II · F24 tide-root crossing
// ---------------------------------------------------------------------------

function rootPatrol(u) {
  const c = TIDE;
  // TIDE-only studs; the shared rivet helper uses two off-palette colours.
  const stud = (x, y, r = 1.1) =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="${c.ember}" stroke="${c.bronzeDark}" stroke-width="0.45"/>`;
  // F24 tank read: low, broad mass planted on splayed root feet, with a wide
  // fan shield covering the chest. The shield is the bright metal value and
  // the body stays dark verdigris, so the silhouette survives grayscale.
  return `${defs(u, c)}
  <g data-arc-layer="ground">${shadow(u, 60, 133, 37, 6.6)}
    ${stroke('M8 128q11-4 22 0t22 0t22 0t22 0t16 0', c.water, 1.4, 'stroke-opacity=".45"')}</g>
  <g data-arc-layer="back">
    ${fill('M60 46 50 36 55 40 52 30 60 38 66 28 70 38 78 34 76 46 84 42 70 54Z', c.ink,
      'stroke="#0e1a1d" stroke-width="1.2" stroke-linejoin="round"')}
    ${stroke('M54 36q5 9 3 17m13-17q-2 8-1 16m11-11q-3 7-4 12', c.dark, 1.8)}
    ${fill('M34 64 12 76 14 88 36 82Z', c.deep, 'stroke="#0e1a1d" stroke-width="1.1"')}
    ${fill('M86 64 108 76 106 88 84 82Z', c.deep, 'stroke="#0e1a1d" stroke-width="1.1"')}
  </g>
  <g data-arc-layer="body">
    <path data-arc-part="root-body" d="M42 52 60 46 78 52 90 68 86 88 72 96 60 92 48 96 34 88 30 68Z"
      fill="url(#${u}-body)" stroke="#0e1a1d" stroke-width="1.6" stroke-linejoin="round"/>
    ${fill('M52 32q8-6 16 0l2 12-8 8-10-5-2-10Z', c.mid, 'stroke="#0e1a1d" stroke-width="1.3"')}
    ${fill('M55 36 66 36 65 41 55 41Z', c.pale, 'opacity=".3"')}
    <circle cx="56" cy="38" r="1.7" fill="${c.glow}"/><circle cx="65" cy="38" r="1.7" fill="${c.glow}"/>
    <path data-arc-part="root-shoulders" d="M44 50 18 56 14 70 26 78 46 70Z M76 50 102 56 106 70 94 78 74 70Z"
      fill="url(#${u}-metal)" stroke="#0e1a1d" stroke-width="1.2" stroke-linejoin="round"/>
    ${fill('M48 92 40 116 30 126 42 130 52 108 56 94Z', c.dark, 'stroke="#0e1a1d" stroke-width="1.2"')}
    ${fill('M72 92 80 116 90 126 78 130 68 108 64 94Z', c.dark, 'stroke="#0e1a1d" stroke-width="1.2"')}
    <path data-arc-part="root-stance" d="M12 128 40 123 46 131 40 137 16 137Z M108 128 80 123 74 131 80 137 104 137Z"
      fill="${c.deep}" stroke="#0e1a1d" stroke-width="1.2" stroke-linejoin="round"/>
  </g>
  <g data-arc-layer="detail">
    <path data-arc-part="root-shield" d="M60 52 86 64 98 90 96 102 82 96 74 108 60 100 46 108 38 96 24 102 22 90 34 64Z"
      fill="url(#${u}-metal)" stroke="#0e1a1d" stroke-width="1.4" stroke-linejoin="round"/>
    ${fill('M60 58 80 68 88 88 84 94 72 90 60 97 48 90 36 94 32 88 40 68Z', c.dark,
      'stroke="#0e1a1d" stroke-width="1"')}
    ${stroke('M60 60 36 70m24-10 24 10M60 60 27 88m33-28 33 28M60 60 43 100m17-40 17 40M60 60v38', c.bronzeDark, 1.2,
      'stroke-opacity=".85"')}
    <path class="arc-root-shield-rim" d="M60 52 86 64 98 90 96 102 82 96 74 108 60 100 46 108 38 96 24 102 22 90 34 64Z"
      fill="none" stroke="${c.bronzeLight}" stroke-width="1.1" stroke-linejoin="round" stroke-opacity=".9"/>
    <circle cx="60" cy="60" r="5.6" fill="${c.bronzeDark}" stroke="${c.bronzeLight}" stroke-width="1.4"/>
    <circle cx="60" cy="60" r="2" fill="${c.glow}"/>
    ${stud(34, 66)}${stud(24, 91)}${stud(39, 98)}${stud(60, 103)}${stud(81, 98)}${stud(96, 91)}${stud(86, 66)}
    ${stroke('M40 84q10 4 20 0m20 0q10-4 20 0', c.ink, 1.3, 'stroke-opacity=".7"')}
    ${metalPath(u, 'M50 88 70 88 72 95 52 95Z', 'stroke="#0e1a1d" stroke-width="1"')}
    ${stud(56, 91, 1)}${stud(66, 91, 1)}
    ${stitches('M46 74q8 5 14 1', c.pale, 0.8, '1.6 2.2')}
    ${stroke('M28 84 24 94m8-8-3 8m44-8 3 8m-8-8 4 8', c.bronze, 1.2, 'stroke-opacity=".8"')}
  </g>
  <g data-arc-layer="focus">
    ${glow(u, 66, 69, 15, 0.72)}
    <circle cx="66" cy="69" r="4.6" fill="${c.deep}" stroke="${c.glow}" stroke-width="1.6"/>
    <circle cx="66" cy="69" r="1.8" fill="${c.glow}"/>
    ${stroke('M66 69 46 64m20 5 6 15', c.glow, 1.1, 'stroke-opacity=".72"')}
  </g>`;
}

function wakeCourier(u) {
  const c = TIDE;
  // F24 agile read: a tall forward lean on narrow feet, a raised tide staff
  // crossing the body on the diagonal and a wind-swept sash trailing behind.
  // The small bright lantern plus the thin bronze shaft contrast with the
  // root patrol's broad bright shield at every frame size and in grayscale.
  return `${defs(u, c)}
  <g data-arc-layer="ground">${shadow(u, 62, 134, 26, 5.6)}
    ${stroke('M10 131q9-4 18 0t18 0t18 0t18 0t18 0t10 0', c.water, 1.3, 'stroke-opacity=".5"')}</g>
  <g data-arc-layer="back">
    <path data-arc-part="courier-ribbon" d="M70 46 92 54 108 48 104 64 112 76 96 78 102 92 84 86 78 68Z"
      fill="${c.ink}" stroke="#0e1a1d" stroke-width="1.2" stroke-linejoin="round"/>
    ${fill('M76 80 94 88 104 104 96 108 86 94 78 88Z', c.ink, 'stroke="#0e1a1d" stroke-width="1.1"')}
    ${fill('M72 58 90 64 100 60 97 72 103 81 92 82 88 90 78 80Z', c.deep, 'stroke="#0e1a1d" stroke-width="1"')}
    ${stroke('M78 51q9 3 16 1m-12 12q7 2 12 6m-10 6q5 2 9 6', c.mid, 1.3)}
    ${stroke('M108 48 104 64m8 12-16 2m6 14-8-18', c.light, 1, 'stroke-opacity=".7"')}
    ${stroke('M94 88 104 104m-8 4-10-14', c.mid, 0.9, 'stroke-opacity=".75"')}
    ${fill('M58 30 70 22 76 31 66 40Z', c.deep, 'stroke="#0e1a1d" stroke-width="1.1"')}
  </g>
  <g data-arc-layer="body">
    <path data-arc-part="courier-body" d="M54 36 68 40 76 60 70 80 78 102 64 110 54 94 48 74 50 52Z"
      fill="url(#${u}-body)" stroke="#0e1a1d" stroke-width="1.5" stroke-linejoin="round"/>
    ${fill('M49 24q9-7 17 1l2 11-8 8-12-4Z', c.mid, 'stroke="#0e1a1d" stroke-width="1.3"')}
    ${fill('M52 28 63 29 62 34 52 34Z', c.pale, 'opacity=".3"')}
    <circle cx="55" cy="31" r="1.5" fill="${c.glow}"/>
    ${fill('M56 106 50 124 44 132 54 135 60 116Z', c.dark, 'stroke="#0e1a1d" stroke-width="1.1"')}
    ${fill('M70 106 76 124 82 132 72 135 66 116Z', c.dark, 'stroke="#0e1a1d" stroke-width="1.1"')}
    <path data-arc-part="courier-stance" d="M52 126 60 121 68 126 67 136 60 138 53 136Z"
      fill="${c.deep}" stroke="#0e1a1d" stroke-width="1.2" stroke-linejoin="round"/>
  </g>
  <g data-arc-layer="detail">
    <path data-arc-part="courier-staff" d="M74 103 70 106 16 29 20 27Z"
      fill="url(#${u}-metal)" stroke="#0e1a1d" stroke-width="1.1" stroke-linejoin="round"/>
    <path class="arc-courier-staff-edge" d="M73 102 70 104 18 29 21 28Z" fill="none"
      stroke="${c.bronzeLight}" stroke-width="1" stroke-linejoin="round" stroke-opacity=".9"/>
    <circle cx="53" cy="77" r="3.2" fill="${c.bronzeDark}" stroke="${c.bronzeLight}" stroke-width="1.1"/>
    ${stroke('M51 73 47 68m8 14 5 5', c.bronze, 1.2)}
    ${glow(u, 18, 28, 11, 0.9)}
    <circle class="arc-courier-lantern" cx="18" cy="28" r="5.4" fill="${c.bronzeDark}"
      stroke="${c.bronzeLight}" stroke-width="1.3"/>
    <circle cx="18" cy="28" r="2.5" fill="${c.glow}"/>
    ${stroke('M13 22 10 18m13 6 4-3m-15 12-5 2m18-1 4 3', c.bronze, 1.1, 'stroke-opacity=".85"')}
    ${fill('M58 44 68 46 72 58 62 61Z', c.dark, 'stroke="#0e1a1d" stroke-width="1"')}
    ${stroke('M59 48 69 50m-9 5 9 2', c.thread, 1)}
    ${stitches('M56 62q7 6 8 16', c.pale, 0.8, '1.5 2.1')}
    ${stroke('M52 40q-4 12-2 24m18-22q3 10 1 20', c.light, 1.2)}
    ${stroke('M50 54 48 76 54 96', c.pale, 1.1, 'stroke-opacity=".5"')}
    ${fill('M64 96 72 98 74 106 66 108Z', c.dark, 'stroke="#0e1a1d" stroke-width="1"')}
    ${stroke('M66 100h6m-6 4h5', c.thread, 1)}
  </g>
  <g data-arc-layer="focus">
    ${glow(u, 66, 69, 14, 0.7)}
    <circle cx="66" cy="69" r="4.2" fill="${c.deep}" stroke="${c.glow}" stroke-width="1.5"/>
    <circle cx="66" cy="69" r="1.6" fill="${c.glow}"/>
    ${stroke('M66 69 47 78m19-9 9-11', c.glow, 1, 'stroke-opacity=".75"')}
  </g>`;
}

function sluiceWarden(u) {
  const c = TIDE;
  return `${defs(u, c)}
  <g data-arc-layer="ground">${shadow(u, 62, 134, 36, 6.6)}
    ${stroke('M3 127q10-5 20 0t20 0t20 0t20 0t20 0t14 0', c.water, 1.5, 'stroke-opacity=".48"')}</g>
  <g data-arc-layer="back">
    ${fill('M24 22 96 22 96 132 88 132 88 34 32 34 32 132 24 132Z', c.ink, 'stroke="#0a1214" stroke-width="1.2"')}
    ${stroke('M38 30v96m44-96v96M30 44h60M30 118h60', c.deep, 2.2)}
    <circle cx="96" cy="57" r="15" fill="${c.ink}" stroke="${c.bronzeDark}" stroke-width="2.4"/>
    ${stroke('M96 44v26m-13-13h26m-22-9 17 18m0-18-17 18', c.bronze, 1.8)}
    <circle cx="96" cy="57" r="3.2" fill="${c.bronzeLight}"/>
  </g>
  <g data-arc-layer="body">
    ${bodyPath(u, 'M47 48 82 46 95 66 88 101 74 117 65 96 50 114 37 101 33 75Z',
      'stroke="#0a1214" stroke-width="1.6" stroke-linejoin="round"')}
    ${fill('M49 50q11-8 22 0l-2 12-16 2Z', c.dark, 'stroke="#0a1214" stroke-width="1.2"')}
    ${fill('M52 54 66 54 65 60 53 61Z', c.glow, 'opacity=".55"')}
    ${fill('M47 108 42 132 31 133 38 106Z', c.deep, 'stroke="#0a1214" stroke-width="1.1"')}
    ${fill('M74 108 82 132 93 133 86 106Z', c.deep, 'stroke="#0a1214" stroke-width="1.1"')}
  </g>
  <g data-arc-layer="detail">
    ${metalPath(u, 'M18 51 42 49 49 74 41 112 14 118 8 92 12 68Z', 'stroke="#20180f" stroke-width="1.4" stroke-linejoin="round"')}
    ${stroke('M14 68q14 3 28-2m-29 14q15 3 29-2m-27 14q13 2 24-2', c.bronzeDark, 1.4)}
    ${rivet(17, 58)}${rivet(36, 56)}${rivet(18, 80)}${rivet(38, 78)}${rivet(19, 102)}${rivet(33, 100)}
    ${stroke('M10 93 4 98m7-2-4 7', c.water, 2, 'stroke-opacity=".8"')}
    ${stroke('M40 58q10 10 8 24m10-22q6 10 3 21', c.dark, 1.5)}
    ${metalPath(u, 'M58 86 76 87 78 96 59 96Z')}
    ${rivet(62, 91, 1)}${rivet(71, 91, 1)}
    ${stroke('M50 100q8 4 18 1', c.bronze, 1.6)}
  </g>
  <g data-arc-layer="focus">
    ${glow(u, 66, 69, 16, 0.72)}
    <circle cx="66" cy="69" r="5" fill="${c.deep}" stroke="${c.glow}" stroke-width="1.6"/>
    <circle cx="66" cy="69" r="2" fill="${c.glow}"/>
    ${stroke('M66 69 46 63m20 6 4 13', c.glow, 1.1, 'stroke-opacity=".7"')}
  </g>`;
}

function varna(u) {
  const c = TIDE;
  return `${defs(u, c, { glow: '#a9f2dd' })}
  <g data-arc-layer="ground">${shadow(u, 60, 135, 47, 7.2)}
    ${stroke('M2 126q11-6 22 0t22 0t22 0t22 0t22 0t8 0', c.water, 1.8, 'stroke-opacity=".55"')}</g>
  <g data-arc-layer="back">
    ${glow(u, 64, 52, 49, 0.55)}
    ${fill('M26 14 102 14 102 132 94 132 94 24 34 24 34 132 26 132Z', c.ink, 'opacity=".85"')}
    ${stroke('M34 28v98m60-98v98M28 40h72', c.deep, 2.6)}
    ${fill('M55 22 42 2 50 20 32 8 46 26 30 24 48 36Z', c.ink, 'stroke="#0a1214" stroke-width="1.2"')}
    ${fill('M70 20 84 0 78 18 96 5 82 24 100 20 84 34Z', c.ink, 'stroke="#0a1214" stroke-width="1.2"')}
    ${stroke('M51 24 40 10m14 10-4-12m20 14 9-14m-4 15 10-8', c.dark, 1.6)}
    ${fill('M38 60 8 74 20 84 44 76Z', c.deep)}
    ${fill('M90 58 114 68 106 82 86 76Z', c.deep)}
  </g>
  <g data-arc-layer="body">
    ${clothPath(u, 'M51 34 74 32 87 48 82 79 95 118 66 132 37 118 49 79 39 48Z',
      'stroke="#0a1214" stroke-width="1.8" stroke-linejoin="round"')}
    ${bodyPath(u, 'M54 40 72 39 80 52 76 74 84 104 66 112 49 103 55 73 48 52Z',
      'stroke="#0a1214" stroke-width="1.4" stroke-linejoin="round"')}
    ${fill('M52 22q11-8 22 1l2 12-13 9-14-7Z', c.mid, 'stroke="#0a1214" stroke-width="1.4"')}
    ${fill('M55 26 68 27 67 32 55 31Z', c.pale, 'opacity=".35"')}
    <circle cx="58" cy="35" r="1.9" fill="${c.glow}"/><circle cx="68" cy="35" r="1.9" fill="${c.glow}"/>
    ${fill('M50 116 44 134 33 136 41 113Z', c.deep, 'stroke="#0a1214" stroke-width="1.2"')}
    ${fill('M82 116 89 134 100 136 92 113Z', c.deep, 'stroke="#0a1214" stroke-width="1.2"')}
    ${fill('M38 46 22 34 12 42 26 56 42 58Z', c.dark, 'stroke="#0a1214" stroke-width="1.2"')}
    ${fill('M88 45 104 33 114 42 100 57 84 58Z', c.dark, 'stroke="#0a1214" stroke-width="1.2"')}
  </g>
  <g data-arc-layer="detail">
    ${stroke('M48 60q18 5 36 0m-39 12q20 6 40 1m-43 14q22 6 44 1', c.light, 1.3)}
    ${stitches('M52 84q14 6 28 0', c.pale, 0.9, '2 2.4')}
    ${metalPath(u, 'M18 58 10 46 16 40 26 52Z', 'stroke="#20180f" stroke-width="1.2"')}
    ${stroke('M26 54 8 40', c.bronze, 4)}
    ${stroke('M26 54 8 40', c.bronzeLight, 1.3)}
    ${metalPath(u, 'M2 32 18 38 14 50 0 44Z', 'stroke="#20180f" stroke-width="1.2"')}
    ${rivet(8, 40)}${rivet(13, 45)}
    ${metalPath(u, 'M53 98 79 98 82 108 56 109Z')}
    ${rivet(58, 103)}${rivet(70, 103)}
    ${stroke('M46 118q-4 10-8 15m40-15q4 10 8 15', c.water, 1.6, 'stroke-opacity=".8"')}
    ${stroke('M57 46q8 12 6 28m10-26q3 11 0 22', c.dark, 1.5)}
    ${rivet(44, 52)}${rivet(88, 52)}${rivet(38, 78)}${rivet(92, 78)}
  </g>
  <g data-arc-layer="focus">
    ${glow(u, 66, 69, 20, 0.9)}
    <circle cx="66" cy="69" r="6" fill="${c.deep}" stroke="${c.glow}" stroke-width="2"/>
    <circle cx="66" cy="69" r="2.6" fill="${c.glow}"/>
    ${stroke('M66 63v-9m0 21v9m-6-15h-9m21 0h9', c.glow, 1.2, 'stroke-opacity=".8"')}
  </g>`;
}

// ---------------------------------------------------------------------------
// Act III · F27–F29 stitched-banner front
// ---------------------------------------------------------------------------

function stitchWatch(u) {
  const c = BANNER;
  return `${defs(u, c)}
  <g data-arc-layer="ground">${shadow(u, 60, 134, 30, 5.8)}
    ${stroke('M14 135h94', c.ink, 1.4, 'stroke-opacity=".6"')}</g>
  <g data-arc-layer="back">
    <rect x="72" y="2" width="3.4" height="132" fill="${c.bronzeDark}" stroke="#1a120c" stroke-width="0.6"/>
    ${clothPath(u, 'M75 9 110 5 107 55 88 62 75 54Z', 'stroke="#241417" stroke-width="1.2" stroke-linejoin="round"')}
    ${stroke('M78 16 104 13m-26 9 26-3m-26 9 24-3m-24 9 22-3m-22 9 20-3', c.thread, 1, 'stroke-dasharray="2 2.2"')}
    ${fill('M86 24 97 22 99 34 88 38 82 31Z', c.bronze, 'stroke="#2a1c10" stroke-width="0.8"')}
    ${stroke('M88 27 96 25m-8 6 9-2', c.thread, 0.8)}
    ${fill('M75 54 88 62 107 55 104 62 86 68 75 60Z', c.deep)}
    ${stroke('M75 9 75 54', c.bronzeLight, 1.2)}
  </g>
  <g data-arc-layer="body">
    ${bodyPath(u, 'M49 43 65 42 71 60 67 82 75 114 59 120 51 91 40 113 28 108 39 76 37 58Z',
      'stroke="#241417" stroke-width="1.5" stroke-linejoin="round"')}
    ${fill('M43 26q10-8 21 0l2 12-11 9-13-6Z', c.mid, 'stroke="#241417" stroke-width="1.3"')}
    ${fill('M46 30 61 30 60 36 47 37Z', c.pale, 'opacity=".25"')}
    <circle cx="50" cy="33" r="1.6" fill="${c.glow}"/>
    ${fill('M35 22 48 18 54 24 42 30Z', c.bronze, 'stroke="#2a1c10" stroke-width="1"')}
    ${stroke('M43 18q7-7 15-2m-15 2q4-10 13-8', c.mid, 2.2)}
    ${fill('M56 112 50 133 39 135 46 109Z', c.deep, 'stroke="#241417" stroke-width="1.1"')}
    ${fill('M67 112 75 132 86 134 78 108Z', c.deep, 'stroke="#241417" stroke-width="1.1"')}
  </g>
  <g data-arc-layer="detail">
    ${stroke('M34 120 15 34', c.bronzeDark, 3.6)}
    ${stroke('M34 120 15 34', c.bronzeLight, 1.1)}
    ${metalPath(u, 'M15 34 2 20 11 13 24 28Z', 'stroke="#241a10" stroke-width="1.1"')}
    ${metalPath(u, 'M15 34 5 36 4 42 16 40Z', 'stroke="#241a10" stroke-width="0.8"')}
    ${stroke('M11 16 5 27m9-4-5 12', c.glow, 0.9, 'stroke-opacity=".85"')}
    ${fill('M47 44 64 43 67 50 48 51Z', c.dark, 'stroke="#241417" stroke-width="0.9"')}
    ${stitches('M48 57q10 5 19 1m-21 8q11 5 22 1', c.thread, 1, '2 2.2')}
    ${metalPath(u, 'M48 86 66 87 67 94 49 93Z')}
    ${rivet(52, 90, 1)}${rivet(62, 90, 1)}
    ${stroke('M41 100q10 4 20 0m-18 8q8 3 15 0', c.thread, 1, 'stroke-dasharray="2 2.4"')}
  </g>
  <g data-arc-layer="focus">
    ${glow(u, 66, 69, 15, 0.8)}
    <circle cx="66" cy="69" r="4.4" fill="${c.deep}" stroke="${c.glow}" stroke-width="1.6"/>
    <circle cx="66" cy="69" r="1.7" fill="${c.glow}"/>
    ${stroke('M66 69 48 65m18 4 9 12', c.glow, 1, 'stroke-opacity=".72"')}
  </g>`;
}

function hornVigil(u) {
  const c = PLUM;
  return `${defs(u, c)}
  <g data-arc-layer="ground">${shadow(u, 60, 134, 32, 6)}
    ${stroke('M12 134h96', c.ink, 1.3, 'stroke-opacity=".55"')}</g>
  <g data-arc-layer="back">
    ${clothPath(u, 'M50 38Q27 47 21 78L15 128 43 137 64 124 87 135 101 118 92 72 76 43Z',
      'stroke="#130d1a" stroke-width="1.3" stroke-linejoin="round"')}
    ${stroke('M28 66q8 24 4 56m44-58q-6 26-1 57', c.deep, 2)}
    ${fill('M77 46 98 86 86 92 70 58Z', c.ink, 'opacity=".85"')}
    ${fill('M18 92 6 112 18 118 28 100Z', c.deep)}
  </g>
  <g data-arc-layer="body">
    ${bodyPath(u, 'M52 42 68 41 77 58 71 86 79 114 61 121 49 93 41 112 30 104 44 72Z',
      'stroke="#130d1a" stroke-width="1.5" stroke-linejoin="round"')}
    ${fill('M47 26q12-9 23 1l2 12-14 9-14-7Z', c.mid, 'stroke="#130d1a" stroke-width="1.3"')}
    <circle cx="54" cy="35" r="1.8" fill="${c.glow}"/><circle cx="65" cy="35" r="1.8" fill="${c.glow}"/>
    ${fill('M50 25Q38 8 20 8q14 6 18 22Z', c.mid, 'stroke="#130d1a" stroke-width="1.2"')}
    ${fill('M67 24Q72 4 92 2q-13 11-15 27Z', c.mid, 'stroke="#130d1a" stroke-width="1.2"')}
    ${stroke('M47 21q-10-8-22-9m22 9q-12-2-21 4M70 20q4-10 17-15m-17 15q9-6 17-5', c.pale, 0.9, 'stroke-opacity=".6"')}
    ${fill('M58 104 52 132 41 135 48 103Z', c.deep, 'stroke="#130d1a" stroke-width="1.1"')}
    ${fill('M70 104 78 132 89 135 81 103Z', c.deep, 'stroke="#130d1a" stroke-width="1.1"')}
  </g>
  <g data-arc-layer="detail">
    ${stroke('M42 64 24 74', c.bronze, 2.4)}
    ${stroke('M24 74 20 80', c.thread, 1.2)}
    ${metalPath(u, 'M7 80 27 79 32 99 2 99Z', 'stroke="#241a10" stroke-width="1.2" stroke-linejoin="round"')}
    ${stroke('M3 99h28', c.bronzeLight, 1.4)}
    <circle cx="17" cy="101" r="2" fill="${c.bronzeDark}" stroke="${c.bronzeLight}" stroke-width="0.8"/>
    <circle cx="17" cy="89" r="2.6" fill="${c.glow}" opacity=".8"/>
    ${stroke('M10 84q7 4 14 0', c.bronzeLight, 0.9)}
    ${stitches('M50 54q9 7 11 18', c.thread, 0.9, '2 2.2')}
    ${stitches('M52 84q8 5 16 0', c.thread, 0.9, '2 2.2')}
    ${metalPath(u, 'M48 90 66 90 67 97 49 97Z')}
    ${rivet(52, 94, 1)}${rivet(62, 94, 1)}
    ${stroke('M34 112q8 6 17 2m18-2q6 5 12 2', c.pale, 0.8, 'stroke-opacity=".5"')}
  </g>
  <g data-arc-layer="focus">
    ${glow(u, 66, 69, 16, 0.85)}
    <path d="M60 63h12l4 12-10 5-10-5Z" fill="${c.deep}" stroke="${c.glow}" stroke-width="1.5"/>
    <circle cx="66" cy="72" r="2.2" fill="${c.glow}"/>
    ${stroke('M66 69 50 61m16 8 7 15', c.glow, 1, 'stroke-opacity=".7"')}
  </g>`;
}

function countingFrame(u) {
  const c = IRON;
  return `${defs(u, c)}
  <g data-arc-layer="ground">${shadow(u, 60, 134, 32, 6)}
    ${stroke('M18 135h88', c.ink, 1.2, 'stroke-opacity=".55"')}</g>
  <g data-arc-layer="back">
    <rect x="29" y="30" width="68" height="82" rx="4" fill="none" stroke="${c.ink}" stroke-width="4"/>
    <rect x="33" y="34" width="60" height="74" rx="3" fill="none" stroke="${c.deep}" stroke-width="1.4"/>
    ${stroke('M36 44h54m-54 13h54m-54 13h54m-54 13h54', c.deep, 1.1)}
    ${stroke('M28 28 24 20m68 8 4-8', c.bronze, 2.2)}
    ${fill('M22 16 30 14 32 22 24 24Z', c.bronzeDark, 'stroke="#1a140d" stroke-width="0.8"')}
    ${fill('M94 14 102 16 100 24 92 22Z', c.bronzeDark, 'stroke="#1a140d" stroke-width="0.8"')}
  </g>
  <g data-arc-layer="body">
    ${bodyPath(u, 'M42 42 88 40 94 52 90 92 74 104 66 96 54 103 38 92 34 54Z',
      'stroke="#171310" stroke-width="1.5" stroke-linejoin="round"')}
    ${metalPath(u, 'M50 17 78 15 83 26 75 38 53 36 46 26Z', 'stroke="#171310" stroke-width="1.3"')}
    <rect x="57" y="24" width="18" height="7" rx="2" fill="${c.ink}"/>
    <circle cx="66" cy="27.5" r="2.1" fill="${c.glow}"/>
    ${fill('M46 104 42 124 31 134 45 137 54 116Z', c.deep, 'stroke="#171310" stroke-width="1.1"')}
    ${fill('M82 104 88 124 99 134 85 137 76 116Z', c.deep, 'stroke="#171310" stroke-width="1.1"')}
    ${fill('M30 130 46 130 44 136 28 136Z', c.bronzeDark, 'stroke="#171310" stroke-width="0.8"')}
    ${fill('M83 130 99 130 101 136 85 136Z', c.bronzeDark, 'stroke="#171310" stroke-width="0.8"')}
  </g>
  <g data-arc-layer="detail">
    ${stroke('M50 48v42m12-42v42m12-42v42m12-42v42', c.bronze, 1.6)}
    ${[0, 1, 2, 3].map((rod, index) => {
      const x = 50 + index * 12;
      const ys = [56, 68, 80, 90].map((y, step) => y + ((index + step) % 2) * 2);
      return ys.map(y => `<rect x="${x - 4.4}" y="${y - 1.7}" width="8.8" height="3.4" rx="1.5"
        fill="${index % 2 ? c.mid : c.bronze}" stroke="#171310" stroke-width="0.5"/>`).join('');
    }).join('')}
    ${stroke('M42 62 20 68', c.bronze, 3)}
    ${metalPath(u, 'M3 60 21 58 24 80 5 84Z', 'stroke="#171310" stroke-width="1.2" stroke-linejoin="round"')}
    <rect x="8" y="66" width="11" height="3" rx="1" fill="${c.glow}"/>
    ${stroke('M9 75h9', c.bronzeLight, 1)}
    ${stroke('M88 62 104 76', c.bronze, 2.6)}
    ${metalPath(u, 'M101 74 112 82 106 92 95 85Z', 'stroke="#171310" stroke-width="1"')}
    ${rivet(40, 48)}${rivet(88, 48)}${rivet(40, 88)}${rivet(88, 88)}
    ${stitches('M50 98q9 4 18 0', c.thread, 0.8, '1.6 2')}
  </g>
  <g data-arc-layer="focus">
    ${glow(u, 66, 69, 17, 0.9)}
    <rect x="57" y="61" width="18" height="16" rx="3" fill="${c.ink}" stroke="${c.glow}" stroke-width="1.6"/>
    ${stroke('M60 65v8m5-8v8m5-8v8', c.glow, 1.1)}
    ${stroke('M66 69 50 62m16 7 9 14', c.glow, 1, 'stroke-opacity=".7"')}
  </g>`;
}

function dawnCapstan(u) {
  const c = BANNER;
  return `${defs(u, c, { glow: '#ffe3a3' })}
  <g data-arc-layer="ground">${shadow(u, 60, 135, 47, 7.2)}
    ${stroke('M6 134h108', c.ink, 1.5, 'stroke-opacity=".55"')}</g>
  <g data-arc-layer="back">
    ${glow(u, 64, 48, 46, 0.5)}
    <rect x="61" y="2" width="4.4" height="104" fill="${c.bronzeDark}" stroke="#1a120c" stroke-width="0.7"/>
    ${metalPath(u, 'M53 4Q64-5 75 4L79 19 48 19Z', 'stroke="#1a120c" stroke-width="1"')}
    ${stroke('M50 14h28', c.bronzeLight, 1.4)}
    <rect x="27" y="20" width="74" height="7" rx="2" fill="${c.bronzeDark}" stroke="#1a120c" stroke-width="0.8"/>
    ${stroke('M66 108 16 76', c.deep, 7)}
    ${stroke('M66 108 116 72', c.deep, 7)}
    ${stroke('M66 108 16 76', c.dark, 2.4)}
    ${stroke('M66 108 116 72', c.dark, 2.4)}
  </g>
  <g data-arc-layer="body">
    ${clothPath(u, 'M34 93 98 93 103 118Q66 135 29 118Z', 'stroke="#241417" stroke-width="1.6" stroke-linejoin="round"')}
    ${stroke('M42 96v27m14-28v34m14-34v34m14-33v27', c.deep, 1.8)}
    ${bodyPath(u, 'M48 49 74 47 85 62 78 84 60 93 47 77Z',
      'stroke="#241417" stroke-width="1.5" stroke-linejoin="round"')}
    ${metalPath(u, 'M50 30 76 28 82 38 76 50 54 50 48 39Z', 'stroke="#241417" stroke-width="1.3"')}
    <rect x="56" y="36" width="20" height="6" rx="2" fill="${c.ink}"/>
    <circle cx="61" cy="39" r="1.5" fill="${c.glow}"/><circle cx="71" cy="39" r="1.5" fill="${c.glow}"/>
    ${metalPath(u, 'M57 18 74 18 78 28 59 30Z', 'stroke="#241417" stroke-width="1"')}
    ${stroke('M61 17q5-9 12-6m-12 6q-2-8 4-11', c.bronze, 2)}
    ${fill('M49 48 34 38 30 46 46 58Z', c.dark, 'stroke="#241417" stroke-width="1.1"')}
    ${fill('M83 46 98 38 102 47 86 57Z', c.dark, 'stroke="#241417" stroke-width="1.1"')}
    ${fill('M44 116 38 134 27 136 34 113Z', c.deep, 'stroke="#241417" stroke-width="1.1"')}
    ${fill('M87 116 94 134 105 136 98 113Z', c.deep, 'stroke="#241417" stroke-width="1.1"')}
  </g>
  <g data-arc-layer="detail">
    ${stroke('M66 108 24 132', c.bronzeDark, 6)}
    ${stroke('M66 108 24 132', c.bronzeLight, 1.6)}
    ${stroke('M66 108 106 132', c.bronzeDark, 6)}
    ${stroke('M66 108 106 132', c.bronzeLight, 1.6)}
    ${metalPath(u, 'M14 128 28 124 32 136 18 139Z', 'stroke="#241a10" stroke-width="0.9"')}
    ${metalPath(u, 'M98 128 112 124 114 136 102 139Z', 'stroke="#241a10" stroke-width="0.9"')}
    ${stroke('M38 103q28 9 56 0m-53 9q25 8 50 0', c.bronze, 2)}
    ${stroke('M42 97q24 7 48 0', c.bronzeLight, 1.1)}
    <ellipse cx="66" cy="111" rx="24" ry="6.5" fill="none" stroke="${c.thread}" stroke-width="1.1" stroke-dasharray="3 2.4"/>
    ${stroke('M50 62q14 5 29 1m-31 11q17 6 34 1', c.thread, 1, 'stroke-dasharray="2 2.2"')}
    ${rivet(46, 55)}${rivet(86, 53)}${rivet(42, 76)}${rivet(90, 76)}
    ${stroke('M66 24v-8m0 62v-8m-8-23h-8m24 0h8', c.bronze, 1.4)}
  </g>
  <g data-arc-layer="focus">
    ${glow(u, 66, 69, 19, 0.9)}
    <circle cx="66" cy="69" r="6" fill="${c.deep}" stroke="${c.glow}" stroke-width="2"/>
    <circle cx="66" cy="69" r="2.4" fill="${c.glow}"/>
    ${stroke('M66 69 48 60m18 9 11 16', c.glow, 1.2, 'stroke-opacity=".75"')}
  </g>`;
}

function courtyardFrame(u) {
  const c = IRON;
  return `${defs(u, c)}
  <g data-arc-layer="ground">${shadow(u, 60, 134, 34, 6)}
    ${stroke('M12 134h96', c.ink, 1.2, 'stroke-opacity=".55"')}</g>
  <g data-arc-layer="back">
    ${stroke('M22 132 52 34 82 132', c.deep, 4.2)}
    ${stroke('M34 92 72 92m-28-26 34 12', c.deep, 2.4)}
    ${stroke('M78 62 108 46', c.deep, 3.4)}
    ${stroke('M106 48 112 112', c.deep, 2.6)}
    ${fill('M100 110 116 110 114 118 102 118Z', c.ink)}
    ${fill('M26 128 40 128 38 136 24 136Z', c.ink)}
    ${fill('M78 128 92 128 94 136 80 136Z', c.ink)}
  </g>
  <g data-arc-layer="body">
    ${bodyPath(u, 'M43 58 79 56 86 72 80 96 60 103 43 92 37 72Z',
      'stroke="#171310" stroke-width="1.5" stroke-linejoin="round"')}
    ${metalPath(u, 'M44 37 56 31 63 40 57 51 44 50 40 43Z', 'stroke="#171310" stroke-width="1.2"')}
    <rect x="48" y="38" width="9" height="7" rx="2" fill="${c.ink}"/>
    <circle cx="52.5" cy="41.5" r="2" fill="${c.glow}"/>
    ${stroke('M56 31 58 23m-8 8-4-7', c.bronze, 1.6)}
    ${fill('M44 72 22 84 20 92 42 83Z', c.dark, 'stroke="#171310" stroke-width="1.1"')}
    ${fill('M78 72 96 82 100 90 80 84Z', c.dark, 'stroke="#171310" stroke-width="1.1"')}
    ${fill('M46 101 42 122 31 132 44 136 54 114Z', c.deep, 'stroke="#171310" stroke-width="1.1"')}
    ${fill('M78 101 86 122 97 132 86 136 74 114Z', c.deep, 'stroke="#171310" stroke-width="1.1"')}
  </g>
  <g data-arc-layer="detail">
    ${clothPath(u, 'M40 45 74 36 96 50 60 59Z', 'stroke="#171310" stroke-width="1.2" stroke-linejoin="round"')}
    ${stroke('M46 49 58 46m-6 4 4-1m12-3 8 5-8 3', c.thread, 1, 'stroke-dasharray="2 2"')}
    ${metalPath(u, 'M3 83 22 81 24 95 5 98Z', 'stroke="#171310" stroke-width="1.2"')}
    ${stroke('M7 88h12m-12 4h10', c.bronze, 1.2)}
    ${stroke('M98 88 102 96 108 98', c.bronze, 1.4)}
    ${stroke('M100 90v10', c.thread, 1.1, 'stroke-dasharray="1.6 1.8"')}
    ${metalPath(u, 'M94 100 112 100 113 114 95 114Z', 'stroke="#171310" stroke-width="1.1"')}
    ${stroke('M99 104v6m5-6v6', c.bronze, 1)}
    ${rivet(46, 62)}${rivet(82, 61)}${rivet(45, 88)}${rivet(79, 87)}
    ${stitches('M48 68q14 4 28 0', c.thread, 0.9, '2 2.2')}
    ${stroke('M44 94q12 5 25 1', c.deep, 1.2)}
  </g>
  <g data-arc-layer="focus">
    ${glow(u, 66, 69, 15, 0.85)}
    <circle cx="66" cy="69" r="4.4" fill="${c.deep}" stroke="${c.glow}" stroke-width="1.6"/>
    <circle cx="66" cy="69" r="1.7" fill="${c.glow}"/>
    ${stroke('M66 69 50 63m16 6 10 14', c.glow, 1, 'stroke-opacity=".72"')}
  </g>`;
}

function takeoverSentinel(u) {
  const c = PLUM;
  return `${defs(u, c, { glow: '#ffb0dd' })}
  <g data-arc-layer="ground">${shadow(u, 60, 135, 49, 7.4)}
    ${stroke('M4 134h112', c.ink, 1.5, 'stroke-opacity=".55"')}</g>
  <g data-arc-layer="back">
    ${glow(u, 62, 58, 46, 0.36)}
    <rect x="10" y="8" width="100" height="7" rx="2" fill="${c.ink}" stroke="#120d18" stroke-width="0.8"/>
    ${[18, 30, 42, 54, 66, 78, 90, 102].map(x =>
      `<rect x="${x}" y="15" width="3.4" height="116" fill="${c.deep}" stroke="#120d18" stroke-width="0.5"/>`).join('')}
    ${stroke('M10 44h100M10 82h100M10 116h100', c.deep, 2.2)}
    <circle cx="60" cy="6" r="6" fill="${c.ink}" stroke="${c.bronzeDark}" stroke-width="1.6"/>
    ${stroke('M60 1v10m-5-5h10', c.bronze, 1.2)}
    ${stroke('M12 20 6 40m96-20 6 20', c.bronze, 2)}
  </g>
  <g data-arc-layer="body">
    ${clothPath(u, 'M45 32 81 30 92 50 87 74 79 84 80 116 58 129 45 114 39 80 33 50Z',
      'stroke="#120d18" stroke-width="1.7" stroke-linejoin="round"')}
    ${bodyPath(u, 'M51 42 76 41 84 56 78 78 66 86 52 77 46 58Z',
      'stroke="#120d18" stroke-width="1.3" stroke-linejoin="round"')}
    ${metalPath(u, 'M50 16 74 13 81 24 74 37 52 37 45 24Z', 'stroke="#120d18" stroke-width="1.3"')}
    <rect x="54" y="22" width="18" height="6" rx="2" fill="${c.ink}"/>
    <circle cx="59" cy="25" r="1.6" fill="${c.glow}"/><circle cx="68" cy="25" r="1.6" fill="${c.glow}"/>
    ${fill('M50 17Q38 2 27 8q13 4 18 13Z', c.mid, 'stroke="#120d18" stroke-width="1.1"')}
    ${fill('M73 15Q80-2 98 0q-14 7-18 20Z', c.mid, 'stroke="#120d18" stroke-width="1.1"')}
    ${fill('M38 40 22 34 18 52 36 58Z', c.dark, 'stroke="#120d18" stroke-width="1.2"')}
    ${fill('M86 38 103 33 107 53 88 60Z', c.dark, 'stroke="#120d18" stroke-width="1.2"')}
    ${fill('M61 104 58 134 40 136 48 102Z', c.deep, 'stroke="#120d18" stroke-width="1.2"')}
    ${fill('M76 104 86 133 102 135 90 101Z', c.deep, 'stroke="#120d18" stroke-width="1.2"')}
  </g>
  <g data-arc-layer="detail">
    ${metalPath(u, 'M4 45 34 44 36 122 26 128 16 128 6 120Z', 'stroke="#120d18" stroke-width="1.4" stroke-linejoin="round"')}
    ${stroke('M9 52v66m8-66v70m8-70v68', c.bronzeDark, 1.6)}
    ${stroke('M6 64h30m-30 20h30m-30 20h30', c.bronzeDark, 1.6)}
    ${stroke('M6 122 4 130m10-8-2 10m10-10 2 10m8-12 4 10', c.bronzeLight, 1.2)}
    ${stroke('M40 34 30 22m54 10 8-10', c.thread, 1, 'stroke-dasharray="2 2.2"')}
    ${stitches('M48 50q14 6 30 1m-31 12q16 6 32 1', c.thread, 1, '2 2.4')}
    ${metalPath(u, 'M50 88 78 88 80 98 52 98Z')}
    ${rivet(55, 93)}${rivet(66, 93)}${rivet(75, 93)}
    ${stroke('M92 62 106 78', c.bronze, 2.4)}
    ${stroke('M92 62 106 78', c.thread, 1, 'stroke-dasharray="1.8 2"')}
    <circle cx="107" cy="84" r="7" fill="none" stroke="${c.bronzeLight}" stroke-width="2.4"/>
    <circle cx="107" cy="84" r="3" fill="${c.ink}" stroke="${c.bronze}" stroke-width="1"/>
    ${stroke('M88 70 100 88', c.bronze, 1.8)}
    <circle cx="101" cy="92" r="4.4" fill="none" stroke="${c.bronze}" stroke-width="1.8"/>
    ${stroke('M22 60q6 26 3 52m62-52q-4 26-1 52', c.mid, 1.4)}
  </g>
  <g data-arc-layer="focus">
    ${glow(u, 66, 69, 20, 0.9)}
    <rect x="57" y="61" width="18" height="16" rx="2.5" fill="${c.ink}" stroke="${c.glow}" stroke-width="1.8"/>
    <circle cx="66" cy="69" r="2.4" fill="${c.glow}"/>
    ${stroke('M66 69 48 61m18 8 14 15', c.glow, 1.1, 'stroke-opacity=".75"')}
  </g>`;
}

function bellArbiter(u) {
  const c = BANNER;
  return `${defs(u, c, { glow: '#ffe6a8' })}
  <g data-arc-layer="ground">${shadow(u, 60, 136, 50, 7.4)}
    ${stroke('M2 135h116', c.ink, 1.6, 'stroke-opacity=".55"')}</g>
  <g data-arc-layer="back">
    ${glow(u, 60, 54, 50, 0.42)}
    ${metalPath(u, 'M7 17 113 17 111 31 9 31Z', 'stroke="#1a120c" stroke-width="1.2"')}
    ${stroke('M20 31 13 96', c.deep, 6)}
    ${stroke('M100 31 107 96', c.deep, 6)}
    ${stroke('M20 31 13 96', c.bronzeLight, 1.2)}
    ${stroke('M100 31 107 96', c.bronzeLight, 1.2)}
    ${fill('M55 4 65 0 75 4 70 12 60 12Z', c.bronzeDark, 'stroke="#1a120c" stroke-width="0.9"')}
    ${stroke('M16 62h88', c.bronzeDark, 3)}
    <circle cx="12" cy="14" r="5" fill="${c.bronzeDark}" stroke="#1a120c" stroke-width="0.9"/>
    <circle cx="108" cy="14" r="5" fill="${c.bronzeDark}" stroke="#1a120c" stroke-width="0.9"/>
  </g>
  <g data-arc-layer="body">
    ${metalPath(u, 'M42 38Q60 23 78 38L87 88Q97 103 105 116L15 116Q23 103 33 88Z',
      'stroke="#1a120c" stroke-width="1.7" stroke-linejoin="round"')}
    ${fill('M20 116Q60 130 100 116L96 122Q60 134 24 122Z', c.deep, 'stroke="#1a120c" stroke-width="1.1"')}
    ${bodyPath(u, 'M54 53 78 53 83 66 77 79 58 79 51 66Z', 'stroke="#1a120c" stroke-width="1.3"')}
    <circle cx="60" cy="63" r="1.9" fill="${c.glow}"/><circle cx="71" cy="63" r="1.9" fill="${c.glow}"/>
    ${fill('M51 54 43 42 49 37 59 49Z', c.dark, 'stroke="#1a120c" stroke-width="1"')}
    ${fill('M81 54 89 42 83 37 73 49Z', c.dark, 'stroke="#1a120c" stroke-width="1"')}
    ${stroke('M44 43 20 33m56 10 24-10', c.bronze, 2.6)}
    ${stroke('M18 92 8 128 22 132 30 96Z', c.deep, 'stroke="#1a120c" stroke-width="1.1"')}
    ${fill('M92 92 100 128 86 133 80 96Z', c.deep, 'stroke="#1a120c" stroke-width="1.1"')}
    ${fill('M4 128 24 128 26 136 2 136Z', c.bronzeDark, 'stroke="#1a120c" stroke-width="0.9"')}
    ${fill('M86 130 108 130 110 137 84 137Z', c.bronzeDark, 'stroke="#1a120c" stroke-width="0.9"')}
  </g>
  <g data-arc-layer="detail">
    ${stroke('M37 70q29 8 58 0', c.bronzeLight, 2)}
    ${stroke('M35 94q31 9 62 0', c.bronzeLight, 2.4)}
    ${stroke('M33 88q33 9 66 0', c.bronzeDark, 1.4)}
    ${stroke('M42 38q6 12 5 24m31-24q-6 12-5 24', c.bronzeDark, 1.2)}
    ${[-24, -12, 0, 12, 24].map(dx =>
      `<rect x="${62 + dx - 4}" y="99" width="8" height="9" rx="1.2" fill="${c.bronzeDark}" stroke="#1a120c" stroke-width="0.5"/>` +
      stroke(`M${62 + dx - 2} 102h4m-4 3h4`, c.thread, 0.7)).join('')}
    ${stroke('M60 24v88', c.thread, 1.4, 'stroke-dasharray="2.2 2"')}
    <circle cx="60" cy="120" r="6.4" fill="${c.bronze}" stroke="#1a120c" stroke-width="1.4"/>
    <circle cx="60" cy="120" r="2.3" fill="${c.ink}" stroke="${c.glow}" stroke-width="0.9"/>
    ${stroke('M50 124q10 6 20 0', c.bronzeLight, 1.1)}
    ${rivet(40, 48)}${rivet(83, 48)}${rivet(36, 76)}${rivet(88, 76)}${rivet(30, 108)}${rivet(94, 108)}
    ${stitches('M52 84q14 4 28 0', c.thread, 0.9, '2 2.2')}
  </g>
  <g data-arc-layer="focus">
    ${glow(u, 66, 69, 21, 0.95)}
    <circle cx="66" cy="69" r="6.2" fill="${c.deep}" stroke="${c.glow}" stroke-width="2"/>
    <circle cx="66" cy="69" r="2.6" fill="${c.glow}"/>
    ${stroke('M66 62v-8m0 22v8m-7-15h-9m23 0h9', c.glow, 1.2, 'stroke-opacity=".8"')}
  </g>`;
}

// ---------------------------------------------------------------------------
// Registry and fallbacks
// ---------------------------------------------------------------------------

const ACT3 = Object.freeze({
  'stitch-watch': stitchWatch,
  'horn-vigil': hornVigil,
  'counting-frame': countingFrame,
  'dawn-capstan': dawnCapstan,
  'courtyard-frame': courtyardFrame,
  'takeover-sentinel': takeoverSentinel,
  'bell-arbiter': bellArbiter,
});
const ENEMIES = Object.freeze({
  'tower:24': Object.freeze({
    'root-patrol': rootPatrol,
    'wake-courier': wakeCourier,
    'sluice-warden': sluiceWarden,
    varna,
  }),
  'tower:27': ACT3,
  'tower:28': ACT3,
  'tower:29': ACT3,
});

/**
 * Bespoke layered enemy art for a Story depth.
 * @param {{depth:string,id:string,uid:string}} actor
 * @returns {{svg:string,aim:[number,number]}|null}
 */
export function arcEnemy(actor = {}) {
  const { depth, id, uid } = actor ?? {};
  const table = Object.hasOwn(ENEMIES, depth) ? ENEMIES[depth] : null;
  if (!table || !Object.hasOwn(table, id)) return null;
  return { svg: svg(id, table[id](key(uid, id))), aim: [...AIM] };
}

// ---------------------------------------------------------------------------
// Backdrops · three layers, negative space kept in the middle
// ---------------------------------------------------------------------------

const backdropSvg = (depth, inner) => `<svg viewBox="0 0 360 640" preserveAspectRatio="xMidYMid slice"
  focusable="false" aria-hidden="true" xmlns="${XMLNS}" class="arc-art-backdrop"
  data-arc-backdrop="${depth}">${inner}</svg>`;

function flagRampartBackdrop(u) {
  const far = `
    ${linear(`${u}-sky`, [[0, '#12111b'], [0.55, '#1d1822'], [1, '#2a1c22']])}
    ${radial(`${u}-moon`, [[0, '#f6d9a0', 0.7], [0.5, '#c78b5d', 0.22], [1, '#c78b5d', 0]])}
    <rect width="360" height="640" fill="url(#${u}-sky)"/>
    <circle cx="292" cy="92" r="74" fill="url(#${u}-moon)"/>
    <circle cx="292" cy="92" r="23" fill="#f4debc" opacity=".55"/>
    ${[[38, 54], [82, 118], [148, 46], [332, 178], [54, 214], [310, 34]].map(([x, y], i) =>
      `<circle cx="${x}" cy="${y}" r="${i % 2 ? 1.2 : 1.6}" fill="#e8d9bc" opacity=".55"/>`).join('')}
    <path d="M0 300 34 246 62 286 88 226 126 296 168 258 196 300Z" fill="#191621" opacity=".72"/>
    <path d="M224 298 262 238 292 280 322 226 360 288 360 320 224 320Z" fill="#191621" opacity=".72"/>
    <path d="M0 320 360 320 360 640 0 640Z" fill="#15121b" opacity=".35"/>
    <path d="M62 214 70 152 78 214Z" fill="#1b1724" opacity=".8"/>
    <path d="M286 210 294 144 302 210Z" fill="#1b1724" opacity=".8"/>`;
  const mid = `
    ${linear(`${u}-stone`, [[0, '#39302f'], [0.5, '#4d3c37'], [1, '#2c2527']], 'x1="0" y1="0" x2="0" y2="1"')}
    ${linear(`${u}-banner`, [[0, '#5a2b2b'], [0.55, '#7d3b34'], [1, '#3a1f24']], 'x1="0" y1="0" x2="1" y2="0.6"')}
    <path d="M0 0H360V126L330 140 300 128 270 146 240 132 210 148 180 132 150 148 120 132 90 146 60 128 30 140 0 126Z" fill="url(#${u}-stone)"/>
    <path d="M24 126V70H48V126M312 126V70H336V126" fill="url(#${u}-stone)"/>
    <path d="M0 126H360V144H0Z" fill="#241d1f"/>
    ${stroke('M0 148H360', '#6f4a3e', 2, 'stroke-opacity=".55"')}
    ${stroke('M26 74h20m244 0h20', '#2a2022', 3)}
    <path d="M36 144V252L62 240 88 268 110 246 110 144Z" fill="url(#${u}-banner)" opacity=".9"/>
    <path d="M324 144V252L298 240 272 268 250 246 250 144Z" fill="url(#${u}-banner)" opacity=".9"/>
    ${stroke('M44 154 96 146m-52 18 54-8m-54 20 50-8m-50 20 46-8', '#e7d6b4', 1.2, 'stroke-opacity=".5" stroke-dasharray="3 3"')}
    ${stroke('M316 154 264 146m52 18-54-8m54 20-50-8m50 20-46-8', '#e7d6b4', 1.2, 'stroke-opacity=".5" stroke-dasharray="3 3"')}
    <path d="M52 168 70 164 72 182 56 188 48 178Z" fill="#a97e42" opacity=".55"/>
    <path d="M308 168 290 164 288 182 304 188 312 178Z" fill="#a97e42" opacity=".55"/>
    <path d="M0 190V520L18 514 20 232 44 238 46 520Z" fill="#241d1f" opacity=".9"/>
    <path d="M360 190V520L342 514 340 232 316 238 314 520Z" fill="#241d1f" opacity=".9"/>
    ${stroke('M8 260v240m344-240v240', '#4a3630', 2.4)}`;
  const near = `
    ${linear(`${u}-floor`, [[0, '#231d1c'], [0.45, '#332824'], [1, '#171316']], 'x1="0" y1="0" x2="0" y2="1"')}
    <path d="M0 552H360V640H0Z" fill="url(#${u}-floor)"/>
    ${stroke('M22 566 0 640m58-74-16 74m42-74-18 74m260-74 16 74m-58-74 18 74m-42-74 20 74', '#4a3730', 1.4, 'stroke-opacity=".65"')}
    ${stroke('M0 566H360M0 596H360', '#544036', 1.6, 'stroke-opacity=".55"')}
    <path d="M0 640V566L34 554 72 568 98 552 112 580 112 640Z" fill="#171316"/>
    <path d="M360 640V566L326 554 288 568 262 552 248 580 248 640Z" fill="#171316"/>
    ${stroke('M24 556V632m312-76v76', '#6b4c3c', 3)}
    ${stroke('M24 566Q180 606 336 566', '#6b4c3c', 1.6, 'stroke-opacity=".7"')}
    <path d="M40 530 52 524 58 556 42 562Z" fill="#2b2220"/>
    <path d="M320 530 308 524 302 556 318 562Z" fill="#2b2220"/>
    ${stroke('M6 600q22-10 44 0m260 0q22-10 44 0', '#5a4136', 1.3, 'stroke-opacity=".6"')}`;
  return backdropSvg('tower:27', `<g data-arc-layer="far">${far}</g><g data-arc-layer="mid">${mid}</g><g data-arc-layer="near">${near}</g>`);
}

function shiftCourtyardBackdrop(u) {
  const far = `
    ${linear(`${u}-sky`, [[0, '#171420'], [0.5, '#241a22'], [1, '#30201f']])}
    ${radial(`${u}-dusk`, [[0, '#f0b46a', 0.5], [0.55, '#a35e42', 0.18], [1, '#a35e42', 0]])}
    <rect width="360" height="640" fill="url(#${u}-sky)"/>
    <circle cx="76" cy="82" r="66" fill="url(#${u}-dusk)"/>
    <path d="M104 190 120 120 138 190Z" fill="#1d1822" opacity=".85"/>
    <path d="M236 190 252 128 270 190Z" fill="#1d1822" opacity=".85"/>
    <path d="M138 190V96H222V190M168 96V72H192V96" fill="#211b21" opacity=".9"/>
    <path d="M132 96H228L222 86H138Z" fill="#2b2124" opacity=".9"/>
    <path d="M146 60H214V86H146Z" fill="#2b2124" opacity=".7"/>
    ${stroke('M180 60V40m-14 20V46m28 14V46', '#3a2b29', 2.4, 'stroke-opacity=".8"')}
    <circle cx="180" cy="106" r="9" fill="#d9a25e" opacity=".35"/>
    <circle cx="66" cy="222" r="4" fill="#f2c47e" opacity=".5"/>
    <circle cx="300" cy="206" r="4" fill="#f2c47e" opacity=".5"/>
    <path d="M0 330 44 286 84 330 126 292 168 330Z" fill="#1b1720" opacity=".55"/>
    <path d="M206 330 246 290 288 330 330 292 360 322 360 344 206 344Z" fill="#1b1720" opacity=".55"/>`;
  const mid = `
    ${linear(`${u}-wall`, [[0, '#463733'], [0.55, '#5c4339'], [1, '#31272a']], 'x1="0" y1="0" x2="0" y2="1"')}
    ${linear(`${u}-door`, [[0, '#1a1519'], [1, '#2c2124']], 'x1="0" y1="0" x2="0" y2="1"')}
    <path d="M0 176H84V530H0Z" fill="url(#${u}-wall)"/>
    <path d="M276 176H360V530H276Z" fill="url(#${u}-wall)"/>
    <path d="M0 176H360V194H0Z" fill="#2f2627"/>
    ${stroke('M0 204H84m192 0h84', '#76583f', 2, 'stroke-opacity=".6"')}
    <path d="M16 232H58V340H16Z" fill="url(#${u}-door)"/>
    <path d="M302 246H344V354H302Z" fill="url(#${u}-door)"/>
    ${stroke('M20 244v84m9-84v84m9-84v84m9-84v84', '#4b3830', 2.4)}
    ${stroke('M306 258v84m9-84v84m9-84v84m9-84v84', '#4b3830', 2.4)}
    ${stroke('M0 380H84m192 0h84', '#2b2325', 2.6)}
    <path d="M8 396H76V470H8Z" fill="#3a2d2a"/>
    ${stroke('M14 404h56m-56 10h56m-56 10h56m-56 10h56m-56 10h56', '#241d1f', 1.2)}
    <path d="M284 396H352V470H284Z" fill="#3a2d2a"/>
    ${stroke('M290 404h56m-56 10h56m-56 10h56m-56 10h56m-56 10h56', '#241d1f', 1.2)}
    <path d="M18 30 34 22 36 54 20 60Z" fill="#67352f" opacity=".65"/>
    <path d="M342 84 326 76 324 108 340 114Z" fill="#67352f" opacity=".65"/>
    <circle cx="42" cy="356" r="8" fill="#1c1619" stroke="#8d663f" stroke-width="1.6"/>
    <circle cx="318" cy="206" r="7" fill="#1c1619" stroke="#8d663f" stroke-width="1.6"/>
    <circle cx="318" cy="206" r="3" fill="#f4c87c" opacity=".7"/>
    <path d="M256 176 268 146 280 176Z" fill="#3a2b27" opacity=".8"/>
    <path d="M80 176 92 146 104 176Z" fill="#3a2b27" opacity=".8"/>`;
  const near = `
    ${linear(`${u}-stone`, [[0, '#302725'], [0.5, '#42322c'], [1, '#191518']], 'x1="0" y1="0" x2="0" y2="1"')}
    <path d="M0 540H360V640H0Z" fill="url(#${u}-stone)"/>
    ${stroke('M0 552H360M0 582H360M0 616H360', '#5a4336', 1.4, 'stroke-opacity=".55"')}
    ${stroke('M60 552 44 640m116-88 8 88m56-88-12 88m72-88-20 88', '#5a4336', 1.2, 'stroke-opacity=".45"')}
    <path d="M0 640V552L28 540 66 554 94 540 112 568 112 640Z" fill="#191518"/>
    <path d="M360 640V552L332 540 294 554 266 540 248 568 248 640Z" fill="#191518"/>
    <path d="M6 512H54V540H6Z" fill="#3a2c28"/>
    <ellipse cx="30" cy="516" rx="22" ry="9" fill="#1b1518" stroke="#6f5138" stroke-width="2"/>
    <ellipse cx="30" cy="516" rx="13" ry="4.6" fill="#0f0b0d"/>
    ${stroke('M14 512 12 490m32 22 4-22', '#6f5138', 2.4)}
    <path d="M304 516H352V540H304Z" fill="#3a2c28"/>
    ${stroke('M310 524h36m-36 8h36', '#241d1f', 1.6)}
    ${stroke('M24 560V624m312-64v64', '#7a583c', 3)}
    ${stroke('M24 570Q180 606 336 570', '#7a583c', 1.5, 'stroke-opacity=".65"')}
    ${stroke('M58 604q22-8 44 0m156 0q22-8 44 0', '#5e4636', 1.2, 'stroke-opacity=".55"')}`;
  return backdropSvg('tower:28', `<g data-arc-layer="far">${far}</g><g data-arc-layer="mid">${mid}</g><g data-arc-layer="near">${near}</g>`);
}

const BACKDROPS = Object.freeze({
  'tower:27': flagRampartBackdrop,
  'tower:28': shiftCourtyardBackdrop,
});

/**
 * Three-layer Story backdrop for a depth. Unknown depths return null so the
 * caller can keep the existing art path.
 * @param {string} depth
 * @param {string} uid
 * @returns {string|null}
 */
export function arcBackdrop(depth, uid) {
  if (!Object.hasOwn(BACKDROPS, depth)) return null;
  return BACKDROPS[depth](token(`${uid}-${depth}`));
}
