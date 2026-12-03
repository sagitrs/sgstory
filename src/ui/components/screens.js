import { art, cardTile, esc, icon, previewSlot, tag, targetButton } from './primitives.js';
import { titleCase } from '../viewmodel.js';

const control = (id, label) => `<button type="button" data-control="${id}" data-testid="${id}">${label}</button>`;
export function hud(vm) {
  return `<header class="hud" data-testid="hud">
    <div class="hud-stats"><strong class="floor-chip">F${vm.floor}</strong>
    <span class="health" aria-label="${vm.hp} of ${vm.maxHp} HP">♥ ${vm.hp}/${vm.maxHp}</span>
    <span class="gold">${vm.gold} G</span></div>
    <nav aria-label="Inspect run">${control('deck', 'Deck')}${control('map', 'Map')}
    <button type="button" data-control="relics" data-testid="relics" aria-label="Inspect relics and blessings (${vm.relics.length} relics)">
    ${icon('relic')} ${vm.relics.length}</button></nav>
  </header>`;
}

export function mapGraph(map, interactive = false) {
  const { nodes, edges, width, height } = map;
  const lookup = new Map(nodes.map(node => [node.id, node]));
  const markerId = interactive ? 'map-tip' : 'inspect-map-tip';
  const lines = edges.map(({ from, to }) => {
    const a = lookup.get(from);
    const b = lookup.get(to);
    const state = a.visited && b.visited ? 'visited' : a.current && b.reachable ? 'reachable' : 'future';
    return `<line x1="${a.x}" y1="${a.y + 14}" x2="${b.x}" y2="${b.y - 15}" class="${state}" marker-end="url(#${markerId})"/>`;
  });
  const tiles = nodes.map(node => {
    const type = interactive ? 'button' : 'div';
    const nodeState = node.current ? 'current' : node.reachable ? 'reachable' : node.visited ? 'visited' : 'future';
    const attributes = interactive ? `type="button" data-target-id="${esc(node.id)}" data-testid="map-${esc(node.id)}"
      ${node.reachable ? '' : 'disabled'}` : '';
    return `<${type} ${attributes} class="map-node" data-node-state="${nodeState}"
      aria-label="Row ${node.row + 1}: ${node.label}, ${nodeState}" ${node.current ? 'aria-current="location"' : ''}
      style="--node-x:${node.x / width * 100}%;--node-y:${node.y / height * 100}%">
      ${art(node)}<span>${node.label}</span>${interactive ? previewSlot : ''}</${type}>`;
  });
  return `<div class="map-graph" data-testid="diamond-map"><svg class="map-edges" viewBox="0 0 ${width} ${height}"
    preserveAspectRatio="none" aria-hidden="true"><defs><marker id="${markerId}" markerWidth="7" markerHeight="7"
    viewBox="0 0 8 8" orient="auto" refX="7" refY="4"><path d="M0 0L8 4L0 8Z"/></marker></defs>${lines.join('')}</svg>
    ${tiles.join('')}</div>`;
}

function actorView(actor, feedback = '') {
  const { id, name, hp, maxHp, block, statuses, intent } = actor;
  return `<button type="button" class="actor ${id === 'player' ? 'hero' : 'enemy'}" data-target-id="${esc(id)}"
    data-testid="target-${esc(id)}" data-feedback="${feedback}">
    ${intent ? `<span class="intent" data-testid="intent-${esc(id)}" data-intent="${esc(intent.icon)}"
      title="${esc(`${intent.name} (${titleCase(intent.icon)})`)}">${icon(intent.icon)} <span>${esc(intent.label)}</span></span>` : ''}
    ${art(actor)}<span class="actor-info"><strong>${esc(name)}</strong>
    <span class="vitals"><span>${hp}/${maxHp} HP</span><span class="shield" aria-label="${block} Block">${icon('block')} ${block}</span></span>
    <span class="hp-bar" aria-hidden="true" style="--hp:${hp / maxHp * 100}%"></span>
    ${statuses.length ? `<span class="status-list" data-dense="${statuses.length > 3}">${statuses.map(({ label, short, amount }) =>
      `<span class="chip" title="${esc(label)}" aria-label="${esc(label)} ${amount}">${esc(statuses.length > 3 ? short : label)} ${amount}</span>`).join('')}</span>` : ''}
    </span>${previewSlot}</button>`;
}

function battle(vm, feedback) {
  return `<div class="battlefield" data-enemy-count="${vm.enemies.length}">${art(vm.battle, 'battle-art')}
    <div class="scene-heading"><p class="eyebrow">${titleCase(vm.battle.type)} · Turn ${vm.battle.turn}</p>
    <h1>${esc(vm.battle.name)}</h1></div>
    <div class="enemies" style="--foes:${vm.enemies.length}">${vm.enemies.map(enemy => actorView(enemy, feedback[enemy.id])).join('')}</div>
    <div class="player-area">${actorView(vm.player, feedback.player)}
      <div class="combat-tools"><div class="energy" data-testid="energy" aria-label="${vm.player.energy} of ${vm.player.maxEnergy} Energy">
        <strong>${vm.player.energy}<small>/${vm.player.maxEnergy}</small></strong><span>Energy</span></div>
      <div class="piles">${vm.piles.map(pile => control(pile.id, `${pile.name} <b>${pile.cards.length}</b>`)).join('')}</div></div>
    </div></div>`;
}

const heading = (eyebrow, title, subtitle = '') => `<div class="scene-heading"><p class="eyebrow">${eyebrow}</p>
  <h1>${esc(title)}</h1>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div>`;

export function receiptSummary(receipt) {
  return `<dl class="receipt"><div><dt>Floor</dt><dd>${receipt.floor}</dd></div>
    <div><dt>Battles won</dt><dd>${receipt.battlesWon}</dd></div>
    <div><dt>Final HP</dt><dd>${receipt.hp}/${receipt.maxHp}</dd></div>
    <div><dt>Gold</dt><dd>${receipt.gold}</dd></div>
    <div><dt>Cards</dt><dd>${receipt.deck.length}</dd></div>
    <div><dt>Relics</dt><dd>${receipt.relics.length}</dd></div></dl>`;
}

export function stage(vm, feedback) {
  const first = extra => targetButton(vm.targets[0], extra);
  switch (vm.phase) {
    case 'base': return `${heading('Tower entrance', vm.title, vm.subtitle)}
      <div class="scene-targets">${first()}</div>
      <form id="new-run" class="seed-form"><label for="seed">Run seed</label><div>
      <input id="seed" name="seed" data-testid="seed" value="${esc(vm.seed)}" placeholder="Random if blank" maxlength="64" autocomplete="off">
      <button type="submit" data-testid="new-run">New Run</button></div></form>${control('history', 'Run History')}`;
    case 'blessing': return `${heading('Starting blessing', vm.title, vm.subtitle)}
      <div class="scene-targets">${first()}</div><p class="scene-note">Offer one blessing at the altar.</p>`;
    case 'map': return `${heading('Choose your route', vm.title)}${mapGraph(vm.map, true)}`;
    case 'combat': return battle(vm, feedback);
    case 'reward': return `${heading('Spoils of battle', 'Claim your reward',
      vm.reward.source === 'boss' ? 'Take the rare card or skip it.' : 'Take one card or skip the draft.')}
      <div class="scene-targets">${first()}</div><div class="spoils">${tag(`+${vm.reward.gold} Gold`, 'gold')}
      ${vm.reward.relic ? `<span class="relic-prize">${art(vm.reward.relic)} ${esc(vm.reward.relic.name)}</span>` : ''}</div>`;
    case 'event': return `${heading('Encounter', vm.targets[0].name, vm.vignette)}<div class="scene-targets">${first()}</div>`;
    case 'rest': return `${heading('Respite', 'A moment of warmth', vm.mode === 'smith' ?
      'Choose a card to upgrade at the campfire.' : 'Recover 30% max HP or improve one card.')}
      <div class="scene-targets">${first()}</div>`;
    case 'treasure': return `${heading('Treasure', 'A sealed chest', 'A relic and gold await inside.')}
      <div class="scene-targets">${first()}</div>`;
    case 'shop': return `${heading('Trading post', `${vm.title} Merchant`, vm.mode === 'remove' ?
      'Choose a deck card to remove at the pedestal.' : 'Buy supplies or pay to thin your deck.')}
      <div class="scene-targets two">${targetButton(vm.targets[0])}${targetButton(vm.targets[1],
      tag(`${vm.removalPrice} G`, 'gold') + (vm.removalUsed ? tag('Service used') : ''))}</div>`;
    case 'victory': case 'defeat': {
      const title = vm.phase === 'defeat' ? 'The tower prevails' : vm.floor === 23 ? 'Tower conquered' : `${vm.title} conquered`;
      return `${heading('Run receipt', title)}<p class="scene-note receipt-seed">Seed: ${esc(vm.receipt.seed)}</p>
        ${receiptSummary(vm.receipt)}<div class="scene-targets">${first()}</div>`;
    }
  }
}

function trayPages(vm) {
  if (vm.phase === 'combat') return [vm.cards];
  const pinned = ['remove', 'smith'].includes(vm.mode) ?
    vm.cards.filter(card => ['cancel', 'leave-shop'].includes(card.id)) : [];
  const cards = vm.cards.filter(card => !pinned.includes(card));
  const capacity = 9 - pinned.length;
  return Array.from({ length: Math.max(1, Math.ceil(cards.length / capacity)) }, (_, page) =>
    [...cards.slice(page * capacity, (page + 1) * capacity), ...pinned]);
}

export function tray(vm, page) {
  const isCombat = vm.phase === 'combat';
  const groups = trayPages(vm);
  const pages = groups.length;
  page = Math.min(page, pages - 1);
  const cards = groups[page];
  const cols = isCombat ? Math.max(1, Math.min(5, cards.length)) : cards.length <= 4 ? Math.max(1, cards.length) : 3;
  const rows = Math.max(1, Math.ceil(cards.length / cols));
  return `<div class="tray-controls"><h2>${isCombat ? 'Hand' : 'Action cards'} <small>${vm.cards.length}</small></h2>
    ${pages > 1 ? `<nav class="pager" aria-label="Card pages">
      <button type="button" data-control="prev" aria-label="Previous card page" ${page === 0 ? 'disabled' : ''}>‹</button>
      <span>${page + 1}/${pages}</span><button type="button" data-control="next" aria-label="Next card page"
      ${page + 1 === pages ? 'disabled' : ''}>›</button></nav>` : ''}
    ${isCombat ? control('end-turn', 'End Turn') : ''}</div>
    <div class="detail" id="card-detail" data-testid="card-detail" aria-live="polite"></div>
    <div class="hand ${rows > 1 ? 'compact' : ''}" style="--columns:${cols};--rows:${rows}" data-testid="hand"
      ${isCombat ? `data-hand-density="${vm.handDensity}"` : ''}>
    ${cards.map((card, index) => cardTile(card, index, cards.length, vm.handDensity === 'normal')).join('') ||
      '<p class="empty">Your hand is empty.</p>'}</div>`;
}
