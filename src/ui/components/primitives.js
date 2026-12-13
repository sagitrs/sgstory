import { assetUrl } from '../asset-url.js';
import { modeNames, translator } from '../i18n.js';

export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

export function modeLinks(locale, current, { bare = false, heading = false } = {}) {
  const zh = locale === 'zh';
  const title = zh ? '游戏模式' : 'Game modes';
  const links = Object.entries(modeNames).map(([mode, names]) => {
    const name = names[zh ? 1 : 0];
    // The archive HUD is narrower than the full-width mode picker.
    const text = bare ? `<span>${esc(name.slice(0, zh ? -2 : -4))}<br>${esc(name.slice(zh ? -2 : -4))}</span>` : esc(name);
    return `<a href="./${mode === 'story' ? 'worlds' : mode}.html"${current === mode ? ' aria-current="page"' : ''}>${text}</a>`;
  }).join('');
  return bare ? links : `<nav class="world-contracts" aria-label="${title}">${heading ? `<strong>${esc(translator(locale)('worldContracts'))}</strong>` : ''}${links}</nav>`;
}

const shapes = {
  talk: 'M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-5 4v-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM7 9h10M7 13h7',
  observe: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  settings: 'M9.5 2.5h5l.6 2.6 1.5.7 2.3-1.4 2.7 2.7-1.4 2.3.7 1.5 2.1.6v3l-2.1.6-.7 1.5 1.4 2.3-2.7 2.7-2.3-1.4-1.5.7-.6 2.1h-5l-.6-2.1-1.5-.7-2.3 1.4-2.7-2.7 1.4-2.3-.7-1.5L1 14.5v-3l2.1-.6.7-1.5-1.4-2.3 2.7-2.7 2.3 1.4 1.5-.7zM15.3 12a3.3 3.3 0 1 1-6.6 0 3.3 3.3 0 0 1 6.6 0z',
  portal: 'M6 21V10a6 6 0 0 1 12 0v11M3 21h18M12 8l3 5-3 5-3-5z',
  blessing: 'M12 2l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM4 22h16',
  combat: 'M4 3l2 1 13 13 2 4-4-2L4 6 4 3zM20 3l-2 1L5 17l-2 4 4-2L20 6V3z',
  attack: 'M20 3l-1 7L9 19l-4-4L14 5zM4 14l6 6m-4-2-3 3',
  drawPile: 'M4 8h16v13H4zM6 5h12M8 2h8m-3 15 3-3-3-3m-5 3h8',
  discardPile: 'M3 15h5l2 3h4l2-3h5l-2 6H5zm9-13v10m-4-4 4 4 4-4',
  exhaustPile: 'M12 2c1 6-7 7-7 13a7 7 0 0 0 14 0c0-3-2-5-3-6 0 4-3 4-3 2 0-3 1-5-1-9zm0 13c2 2 3 4 0 6-3-2-2-4 0-6z',
  block: 'M12 2l8 4v6c0 4-4 8-8 10-4-2-8-6-8-10V6zM8 12l3 3 5-6',
  power: 'M13 2L5 14h6l-1 8 9-13h-6z',
  skill: 'M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z',
  status: 'M12 2c1 5-5 7-3 11 1 2 3 1 4-2 4 2 6 7 2 10-6 4-13-2-10-8l2 2c-1-6 4-7 5-13z',
  curse: 'M4 9V6a4 4 0 0 1 8 0v3M3 9h10v5H3zM8 14v3a3 3 0 0 0 6 0v-1m-1 4 4 2 4-5-4-3-4 6z',
  elite: 'M3 7l5 4 4-7 4 7 5-4-2 12H5z',
  boss: 'M4 8c0-8 6-5 8-2 2-3 8-6 8 2v8l-4 4H8l-4-4zM8 12h1m6 0h1m-6 5h4',
  event: 'M8 8a4 4 0 1 1 7 3c-2 2-3 2-3 5m0 4h.01',
  shop: 'M3 10l3-6h12l3 6v2H3zm2 2v8h14v-8m-10 8v-5h6v5',
  pedestal: 'M4 20h16M8 20l2-8m6 8-2-8M6 12h12M10 3l4 6m3-6-4 6',
  treasure: 'M3 10a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v10H3zM3 12h18m-9-2v5',
  rest: 'M12 21c-5 0-8-3-6-8 1 2 3 2 3 2 0-5 4-6 3-12 6 5 8 10 6 14-1 2-3 4-6 4z',
  advance: 'M6 18l12-12M9 6h9v9',
  relic: 'M7 5l5-3 5 3 4 6-9 10-9-10zm-4 6h18M7 5l5 16 5-16',
  pendant: 'M5 2l7 6 7-6M12 8v2m0 0 5 4v4l-5 4-5-4v-4zm0 4 2 2-2 2-2-2z',
  'altar-card': 'M3 21h18M6 21l2-6m8 0 2 6M5 12h14v3H5zm7-10 1.3 3.2L17 6.5l-3.7 1.3L12 11l-1.3-3.2L7 6.5l3.7-1.3z',
  reward: 'M6 4h12v6a6 6 0 0 1-12 0zm0 2H3v4a3 3 0 0 0 3 3m12-7h3v4a3 3 0 0 1-3 3m-6 3v5m-5 0h10',
  enemy: 'M3 9l4-6 5 4 5-4 4 6-2 8-7 5-7-5zM7 11l3 2m7-2-3 2',
  player: 'M5 21v-4a7 7 0 0 1 14 0v4zm3-12a4 4 0 1 1 8 0v2H8z',
  buff: 'M12 20V4m-6 6 6-6 6 6', debuff: 'M12 4v16m-6-6 6 6 6-6',
  summon: 'M3 16l9-12 9 12-9 4zm4-4h10m-5-8v16',
  mixed: 'M13 2l-9 12h7l-1 8 10-13h-7z', wait: 'M6 3h12m-12 18h12M7 3c0 5 2 6 5 9-3 3-5 4-5 9m10-18c0 5-2 6-5 9 3 3 5 4 5 9',
  anvil: 'M3 8h18l-4 5h-4v5h4v3H7v-3h3v-5H7z',
  'glass-reeds': 'M12 2l4 6-4 7-4-7zM12 15v5M5 6l3 5-2 6-3-6zM19 6l2 5-3 6-2-6zM3 21c3-2 6-2 9 0s6 2 9 0',
  'star-orbit': 'M12 4l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM4 8c-3 4 0 8 5 9m6-10c5 1 8 5 5 9M19 3v4m-2-2h4',
};

export function icon(name) {
  const path = Object.hasOwn(shapes, name) ? shapes[name] : shapes.skill;
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
}

export function art(view, className = '') {
  const src = view.hasArt && assetUrl(view.artPath);
  return `<span class="art ${className}" aria-hidden="true" data-has-art="${!!src}">
    <span class="emblem">${icon(view.fallbackIcon)}</span>
    ${src ? `<img src="${esc(src)}" alt="" draggable="false">` : ''}</span>`;
}

export const tag = (text, kind = '') => `<span class="chip ${kind}">${esc(text)}</span>`;
export const previewSlot = '<span class="preview" data-preview hidden></span>';

export function originAttributes({ origin }) {
  if (!origin) return '';
  return ` data-origin="${esc(origin.kind)}"${origin.floor === undefined ? '' : ` data-origin-floor="${esc(origin.floor)}"`}`;
}

export function cardAttributes(card, lod, tangible = false) {
  return ` data-card-lod="${lod}" data-card-type="${esc(card.type)}"${originAttributes(card)}` +
    (tangible ? ` data-card-category="${esc(card.category)}"` :
      card.displayRarity ? ` data-rarity="${esc(card.displayRarity)}" data-upgraded="${card.upgraded}"` : '');
}

const gemPaths = {
  uncommon: '<path d="m8 1 6 7-6 7-6-7Z" fill="currentColor"/><path d="m8 1 2 7H2Z" fill="#fff" opacity=".65"/>',
  rare: '<path d="M5 2h6l4 5-7 8-7-8Z" fill="currentColor"/><path d="M5 2h6l-1 5H6Z" fill="#fff4c1"/><path d="m8 15 2-8h5Z" fill="#9a5a1f"/>',
  special: '<path d="m8 0 2.4 5.6L16 8l-5.6 2.4L8 16l-2.4-5.6L0 8l5.6-2.4Z" fill="currentColor"/><path d="M8 0v8H0l5.6-2.4Z" fill="#d4ffff"/><path d="M16 8l-5.6 2.4L8 16V8Z" fill="#ddb3ff"/>',
};
export const rarityGem = card => Object.hasOwn(gemPaths, card.displayRarity) ?
  `<svg class="rarity-gem" viewBox="0 0 16 16" aria-hidden="true">${gemPaths[card.displayRarity]}</svg>` : '';

export const printedName = card => card.upgraded ?
  `${esc(card.name.slice(0, -1))}<span class="upgrade-mark">+</span>` : esc(card.name);

export function cardTile(card, { locale = 'en', lod = 'compact', microOnly = false, slot = '', staticRow = false, renderFace } = {}) {
  const t = translator(locale);
  const grant = card.grantedCards?.[0];
  const gem = rarityGem(card);
  const price = card.price == null ? '' : `<span class="price">${esc(t('goldShort', card.price))}</span>`;
  const open = staticRow ? `<article class="card"${cardAttributes(card, lod)}>` :
    `<button type="button" class="card" data-card-id="${esc(card.id)}"${cardAttributes(card, lod)}
      data-testid="card-${esc(card.id)}"${slot ? ` data-shelf-slot="${esc(slot)}"` : ''}
      aria-label="${esc([card.name, card.cost != null ? t('energyAmount', card.cost) : '', card.price != null ? t('gold', card.price) : '',
        card.rarityType, card.origin?.full, card.rules, ...card.keywords, card.unplayable ?? card.disabledReason].filter(Boolean).join(locale === 'zh' ? '；' : '. '))}"
      aria-pressed="false"${card.playable ? '' : ' aria-disabled="true"'}>`;
  // A caller may supply a non-interactive .card-face renderer.
  // When it is absent the legacy face below is emitted byte for byte as before;
  // primitives.js never imports the renderer, keeping the dependency one-way.
  const renderedFace = typeof renderFace === 'function' ? renderFace(card, { locale, lod, microOnly }) : null;
  const face = typeof renderedFace === 'string' ? renderedFace : `<span class="card-face">${lod === 'action' ? price :
      `<span class="card-visual"><span class="card-head">${card.cost === undefined ? '' : `<span class="cost"${card.cost === null ? ' data-unplayable' : ''}>${card.cost ?? '×'}</span>`}${gem}${lod === 'relic' ? '' : price}</span>${art(card)}</span>`}
    <span class="card-copy"><span class="card-name">${printedName(card)}</span>${lod === 'relic' ? price : ''}
    ${grant ? `<span class="card-grant">${printedName(grant)}</span>` : ''}
    ${lod === 'draft' && card.rarityType ? `<span class="rarity-type">${esc(card.rarityType)}</span>` : ''}
    ${lod === 'compact' && card.micro ? `<span class="card-micro">${esc(card.micro)}</span>` : ''}
    ${card.embark ? `<span class="embark-hp">${esc(card.embark.hp)}</span>
    <span class="card-rule">${esc(card.embark.archetype)}</span>` : lod !== 'action' && lod !== 'relic' && !microOnly ?
    `<span class="card-rule">${esc(card.rules)}</span>` : ''}</span></span>`;
  return `${open}
    ${face}${staticRow ? '</article>' : '</button>'}`;
}

export function cardDetail(card, compactOrigin = false, extra = '') {
  if (!card) return '';
  const pills = [
    card.rarityLabel && tag(card.rarityLabel, 'rarity-pill'),
    card.typeLabel && tag(card.typeLabel, 'type-pill'),
    card.origin && tag(compactOrigin ? card.origin.short : card.origin.full, 'origin-pill'),
    card.unplayable && tag(card.unplayable, 'warning'),
    ...card.keywords.filter((word, i) => i !== 0 || card.type !== 'power').map(word => tag(word)),
    card.disabledReason && card.disabledReason !== card.unplayable && tag(card.disabledReason, 'warning'),
    extra,
  ].filter(Boolean);
  return `${pills.length ? `<span class="card-pills">${pills.join('')}</span>` : ''}
    <strong class="card-title">${printedName(card)}</strong> <span>${esc(card.rules)}</span>`;
}

export function targetButton(target, extra = '') {
  return `<button type="button" class="scene-target" data-testid="target-${esc(target.id)}" data-target-id="${esc(target.id)}">
    ${art(target)} <span><strong>${esc(target.name)}</strong>${extra}</span></button>`;
}

export const button = (id, content, attrs = '') =>
  `<button type="button" data-control="${id}" data-testid="${id}" ${attrs}>${content}</button>`;
