import { translator } from '../i18n.js';
import { art, esc, printedName } from './primitives.js';

// The six surfaces share one printed face. Only the host owns the button,
// article, price, slot selection and interaction around it.
const SURFACES = new Set(['hand', 'draft', 'shop', 'inspector', 'legacy', 'keepsake']);
const RIVETS = new Set(['ready', 'spent']);
const RIVET_LABELS = {
  ready: ['Rivet ready', '铆钉可用'],
  spent: ['Rivet spent', '铆钉已用'],
};

// A face is only allowed to request card art from the same-origin asset tree.
// Everything else falls back to the printed emblem, so an unknown or hostile
// path never reaches the DOM and never produces an image request.
const ART_ORIGIN = 'https://sgstory.invalid';
const TRUSTED_ART = /^\/assets\//;

const asText = value => typeof value === 'string' ? value : '';
const hasText = value => asText(value).trim() !== '';

function trustedArtPath(path) {
  if (!hasText(path) || path !== path.trim()) return null;
  // Card art uses a plain ASCII relative path. Reject protocols, traversal,
  // encoded dots/slashes, URL delimiters and any character that could make the
  // request ambiguous before the URL parser sees it.
  if (!/^[A-Za-z0-9_./-]+$/.test(path)) return null;
  if (path.split('/').includes('..')) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return null;
  if (path.startsWith('//')) return null;
  let url;
  try { url = new URL(path, `${ART_ORIGIN}/`); } catch { return null; }
  if (url.origin !== ART_ORIGIN || !TRUSTED_ART.test(url.pathname)) return null;
  return path;
}

function artSlot(face) {
  const artPath = trustedArtPath(face.artPath);
  const hasArt = face.hasArt !== false && artPath !== null;
  return { hasArt, artPath: hasArt ? artPath : null, fallbackIcon: hasText(face.fallbackIcon) ? face.fallbackIcon : 'skill' };
}

// printedName assumes an upgraded name ends in "+" and slices its last
// character. Supply that trailing mark ourselves when the localized name
// omitted it, so no letter is lost and a present "+" is not doubled.
function nameMarkup(face) {
  const raw = hasText(face.name) ? face.name : hasText(face.cardId) ? face.cardId : asText(face.id);
  const name = raw.trim();
  const upgraded = Boolean(face.upgraded);
  const source = upgraded && !name.endsWith('+') ? `${name}+` : name;
  return printedName({ name: source, upgraded });
}

function costMarkup(face, locale) {
  const { cost } = face;
  if (cost === undefined) return '';
  if (cost === null) {
    const label = translator(locale)('unplayable');
    return `<span class="cost cost-unplayable" data-unplayable role="img" aria-label="${esc(label)}">×</span>`;
  }
  return `<span class="cost" data-cost="${esc(cost)}">${esc(cost)}</span>`;
}

// Blood and self-damage payments are printed next to the energy cost and never
// described as free. Engine fields are kept separate so a caller can audit the
// source of every point the card asks the player to pay.
const HP_FIELDS = ['bloodCost', 'hpCost', 'selfHpCost', 'payHp'];

function hpCostMarkup(face, locale) {
  const parts = HP_FIELDS.flatMap(kind => {
    const amount = face[kind];
    return typeof amount === 'number' && Number.isFinite(amount) && amount > 0 ? [{ kind, amount }] : [];
  });
  if (!parts.length) return '';
  const total = parts.reduce((sum, part) => sum + part.amount, 0);
  const label = locale === 'zh' ? `-${total} 生命` : `-${total} HP`;
  return `<span class="card-hp-cost" data-hp-cost="${total}" data-hp-cost-kind="${esc(parts.map(part => part.kind).join(' '))}">${esc(label)}</span>`;
}

function rivetMarkup(rivet, locale) {
  if (!RIVETS.has(rivet)) return '';
  const label = RIVET_LABELS[rivet][locale === 'zh' ? 1 : 0];
  const shape = rivet === 'ready' ? 'solid' : 'dent';
  return `<span class="card-rivet card-rivet-${rivet}" data-rivet-state="${rivet}">` +
    `<span class="rivet-dot" data-rivet-shape="${shape}" aria-hidden="true"></span>` +
    `<span class="rivet-label">${esc(label)}</span></span>`;
}

export function cardVisual(face, { locale = 'en', surface = 'hand', hint = '', rivet = 'none' } = {}) {
  const item = face && typeof face === 'object' ? face : {};
  const chosenSurface = SURFACES.has(surface) ? surface : 'hand';
  const rivetState = RIVETS.has(rivet) ? rivet : 'none';
  const micro = hasText(item.micro) ? `<span class="card-micro">${esc(item.micro)}</span>` : '';
  const rule = !micro && hasText(item.rules) ? `<span class="card-rule">${esc(item.rules)}</span>` : '';
  const hintMarkup = hasText(hint) ? `<span class="card-hint">${esc(hint)}</span>` : '';
  const dataRivet = rivetState === 'none' ? '' : ` data-rivet="${rivetState}"`;
  return `<span class="card-face" data-surface="${esc(chosenSurface)}"${dataRivet}>
    <span class="card-visual"><span class="card-head">${costMarkup(item, locale)}${hpCostMarkup(item, locale)}${rivetMarkup(rivetState, locale)}</span>${art(artSlot(item))}</span>
    <span class="card-copy"><span class="card-name">${nameMarkup(item)}</span>${micro}${hintMarkup}${rule}</span></span>`;
}
