import { art, cardTile, esc, icon, previewSlot, tag, targetButton } from './primitives.js';
import { relicResult } from './outcome.js';
import { statusChips } from '../viewmodel.js';
import { getHeroClass } from '../../worlds/index.js';
import { label, otherLocale, translator, worldCopy } from '../i18n.js';

const control = (id, content) => `<button type="button" data-control="${id}" data-testid="${id}">${content}</button>`;

export function localeToggle(locale) {
  const t = translator(locale);
  return `<button type="button" data-control="locale" data-testid="drawer-locale-toggle"
    aria-label="${esc(t('switchLocale'))}"><span lang="${otherLocale(locale) === 'zh' ? 'zh-CN' : 'en'}">${esc(t('localeButton'))}</span></button>`;
}

export function hud(vm) {
  const t = translator(vm.locale);
  return `<header class="hud" data-testid="hud">
    <div class="hud-stats"><button type="button" class="floor-chip" data-control="recent-results" data-testid="recent-results"
      aria-label="${esc(t('floorChip', vm.floor))} · ${esc(t('recentResults'))}" aria-haspopup="dialog">${esc(t('floorChip', vm.floor))}</button>
    <span class="health" aria-label="${esc(t('healthLabel', vm.hp, vm.maxHp))}">♥ ${vm.hp}/${vm.maxHp}</span>
    <span class="gold">${esc(t('goldShort', vm.gold))}</span></div>
    <nav aria-label="${esc(t('inspectRun'))}">${control('deck', esc(t('deck')))}${control('map', esc(t('map')))}
    <button type="button" data-control="relics" data-testid="relics" aria-label="${esc(t('inspectRelics', vm.relics.length))}">
    ${icon('relic')} ${vm.relics.length}</button><button type="button" data-control="settings" data-testid="settings"
      aria-label="${esc(t('settings'))}" aria-haspopup="dialog">${icon('settings')}</button></nav>
    <div class="forecast-dock" data-forecast-dock="hud" hidden></div>
  </header>`;
}

export function mapGraph(map, interactive = false, locale = 'en') {
  const t = translator(locale);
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
      aria-label="${esc(t('rowLabel', node.row + 1, node.label, label(locale, 'nodeState', nodeState)))}" ${node.current ? 'aria-current="location"' : ''}
      style="--node-x:${node.x / width * 100}%;--node-y:${node.y / height * 100}%">
      ${art(node)}<span>${esc(node.label)}</span></${type}>`;
  });
  return `<div class="map-graph" data-testid="diamond-map"><svg class="map-edges" viewBox="0 0 ${width} ${height}"
    preserveAspectRatio="none" aria-hidden="true"><defs><marker id="${markerId}" markerWidth="7" markerHeight="7"
    viewBox="0 0 8 8" orient="auto" refX="7" refY="4"><path d="M0 0L8 4L0 8Z"/></marker></defs>${lines.join('')}</svg>
    ${tiles.join('')}</div>`;
}

function chips(statuses, locale, hero) {
  const { shown, hidden } = statusChips(statuses, hero ? 2 : 6, hero ? 2 : 5);
  const t = translator(locale);
  return `<span class="status-list">${shown.map(({ label, short, amount }) =>
    `<span class="chip" aria-label="${esc(label)} ${amount}">${esc(short)} ${amount}</span>`).join('')}
    ${hidden ? `<span class="chip" aria-label="${esc(t('statusOverflow', hidden))}">+${hidden}</span>` : ''}</span>`;
}

function actorView(actor, locale) {
  const t = translator(locale);
  const { id, name, hp, maxHp, block, statuses, intent } = actor;
  const hero = id === 'player';
  return `<button type="button" class="actor ${hero ? 'hero' : 'enemy'}" data-target-id="${esc(id)}"
    data-testid="target-${esc(id)}"><span class="actor-face">
    ${intent ? `<span class="intent" data-testid="intent-${esc(id)}" data-intent="${esc(intent.icon)}"
      title="${esc(t('intentTitle', intent.name, label(locale, 'intent', intent.icon)))}">${icon(intent.icon)} <span>${esc(intent.compact)}</span></span>` : ''}
    <strong class="actor-name">${esc(name)}</strong>
    ${hero ? '' : `<span class="portrait">${art(actor)}${previewSlot}</span>`}
    <span class="vitals"><span aria-label="${esc(t('healthLabel', hp, maxHp))}">♥ ${hp}/${maxHp}</span><span class="shield" aria-label="${esc(t('blockAmount', block))}">${icon('block')} ${block}</span></span>
    <span class="hp-bar" aria-hidden="true" style="--hp:${hp / maxHp * 100}%">
      <span class="hp-ghost" data-hp-ghost data-max-hp="${maxHp}" hidden></span></span>
    ${hero ? `<span class="self-effect">${previewSlot}</span>` : ''}
    ${chips(statuses, locale, hero)}</span></button>`;
}

function battle(vm) {
  const t = translator(vm.locale);
  const type = label(vm.locale, vm.battle.type === 'combat' ? 'phase' : 'node', vm.battle.type);
  const { energy, maxEnergy } = vm.player;
  const energyState = energy === 0 ? 'empty' : energy > maxEnergy ? 'over' : 'ready';
  const wideEnergy = energy >= 10 || maxEnergy >= 10;
  return `<div class="battlefield" data-enemy-count="${vm.enemies.length}">${art(vm.battle, 'battle-art')}
    <h1 class="battle-heading">${esc(vm.battle.name)} · ${esc(t('battleHeader', type, vm.battle.turn))}</h1>
    <div class="enemies" style="--foes:${vm.enemies.length}">${vm.enemies.map(enemy => actorView(enemy, vm.locale)).join('')}</div>
    <div class="player-area">${actorView(vm.player, vm.locale)}
      <div class="energy" data-testid="energy" data-energy-state="${energyState}"${wideEnergy ? ' data-energy-digits="wide"' : ''}
        aria-label="${esc(t('energyLabel', energy, maxEnergy))}">
        <strong>${energy}<small>/${maxEnergy}</small></strong><span>${esc(t('energy'))}</span></div>
      <div class="piles">${vm.piles.map(pile => `<button type="button" data-control="${pile.id}" data-testid="${pile.id}"
        aria-label="${esc(t('pileCount', pile.name, pile.count))}">${icon(pile.id)} <b>${pile.count}</b></button>`).join('')}</div>
    </div></div>`;
}

const heading = title => `<div class="scene-heading"><h1>${esc(title)}</h1></div>`;

export function receiptSummary(receipt, locale = 'en') {
  const t = translator(locale);
  const hero = worldCopy(locale, getHeroClass(receipt.heroId)) ?? t('unknownName');
  return `<dl class="receipt"><div class="receipt-class"><dt>${esc(t('originClass'))}</dt><dd>${esc(hero)}</dd></div>
    <div><dt>${esc(t('floor'))}</dt><dd>${receipt.floor}</dd></div>
    <div><dt>${esc(t('battlesWon'))}</dt><dd>${receipt.battlesWon}</dd></div>
    <div><dt>${esc(t('finalHp'))}</dt><dd>${receipt.hp}/${receipt.maxHp}</dd></div>
    <div><dt>${esc(t('goldLabel'))}</dt><dd>${receipt.gold}</dd></div>
    <div><dt>${esc(t('cards'))}</dt><dd>${receipt.deck.length}</dd></div>
    <div><dt>${esc(t('relics'))}</dt><dd>${receipt.relics.length}</dd></div></dl>`;
}

export function historyList(history, locale) {
  const t = translator(locale);
  if (!history.length) return `<p class="empty">${esc(t('noHistory'))}</p>`;
  return `<ol class="history">${history.map(receipt => `<li>
      <strong>${esc(label(locale, 'phase', receipt.outcome))}</strong> <span>${esc(t('seedLabel', receipt.seed))}</span>
      ${receiptSummary(receipt, locale)}</li>`).join('')}</ol>`;
}

export function stage(vm, result = {}) {
  const t = translator(vm.locale);
  const first = (extra = '') => `<div class="scene-targets">${targetButton(vm.targets[0], extra)}</div>`;
  switch (vm.phase) {
    case 'base': return `${heading(vm.title)}${first()}
      <nav class="world-contracts" aria-label="${esc(t('worldContracts'))}">
        <strong>${esc(t('worldContracts'))}</strong>
        <span aria-current="page">${esc(t('classicClimb'))}</span>
        <a href="./kiln.html">${esc(t('kilnContract'))}</a>
      </nav>`;
    case 'blessing': return `${heading(t('startingBlessing'))}${first(result.arrival?.length ?
      `<span class="arrival-result">${result.arrival.map(({ text, tone }) => `<span data-tone="${tone}">${esc(text)}</span>`).join('')}</span>` : '')}`;
    case 'map': return `${heading(t('chooseRoute'))}${mapGraph(vm.map, true, vm.locale)}`;
    case 'combat': return battle(vm);
    case 'reward': {
      const { source, gold, relic, relicTablet } = vm.reward;
      if (source === 'treasure') {
        return `${heading(t('treasureOpened'))}${tag(t('gold', `+${gold}`), 'gold')}
          ${relic ? relicResult(relicTablet, t(relicTablet.count > 1 ? 'outcomeDuplicate' : 'outcomeGained', relicTablet.count),
            relic.description) : `<p>${esc(t('floorRelicsCollected'))}</p>`}${first()}`;
      }
      return `${heading(t('claimReward'))}
        <div class="spoils-line">${tag(t('gold', `+${gold}`), 'gold')}
          ${relic ? `<button type="button" data-control="reward-relic" aria-label="${esc(t('inspectOfferRelic', relic.name))}">
            ${icon('relic')}${esc(relic.name)} · ${esc(t('details'))}</button>` : ''}</div>
        ${result.combat ? `<p class="reward-resolution" data-tone="${result.combat.tone}">${esc(result.combat.text)}</p>` : ''}${first()}`;
    }
    case 'event': return `${heading(vm.targets[0].name)}<div class="vignette" tabindex="0"><p>${esc(vm.vignette)}</p></div>${first()}`;
    case 'rest': return `${heading(t('warmth'))}${first()}`;
    case 'treasure': return `${heading(t('sealedChest'))}${first()}`;
    case 'shop': return `${heading(t('merchant', vm.title))}<div class="scene-targets two">
      ${targetButton(vm.targets[0])}${targetButton(vm.targets[1], `<span class="pedestal-price">${tag(t('goldShort', vm.removalPrice), 'gold')}
      ${vm.removalUsed ? tag(t('serviceUsed')) : ''}</span>`)}</div>`;
    case 'victory': case 'defeat': {
      const title = vm.phase === 'defeat' ? t('towerPrevails') : vm.floor === 23 ? t('towerConquered') : t('floorConquered', vm.title);
      return `${heading(title)}<p class="receipt-seed">${esc(t('seedLabel', vm.receipt.seed))}</p>
        ${result.defeat ? `<dl class="defeat-cause" data-tone="danger"><dt>${esc(t('defeatCause'))}</dt>
          <dd>${esc(result.defeat)}</dd></dl>` : ''}
        ${receiptSummary(vm.receipt, vm.locale)}${first()}`;
    }
  }
}

const handRows = [[], [1], [2], [3], [2, 2], [3, 2], [3, 3], [4, 3], [4, 4], [3, 3, 3], [4, 3, 3]];
export const MAX_UNPAGED_HAND = handRows.length - 1;
export const HAND_PAGE_SIZE = 5;
const pinnedIds = ['cancel', 'leave-shop', 'skip-reward'];

function rowsOf(items, lengths, print) {
  let start = 0;
  return lengths.map(length => {
    const row = items.slice(start, start += length);
    return `<div class="card-row">${row.map(print).join('')}</div>`;
  }).join('');
}

export function tray(vm, page, pageDenseHand = false) {
  const t = translator(vm.locale);
  const combat = vm.band === 'combat';
  const shelf = vm.shelf;
  const picker = ['shop-remove', 'rest-smith'].includes(vm.band);
  const landscape = ['reward-draft', 'blessing'].includes(vm.band) || (vm.band === 'event' && vm.cards.length >= 3);
  const pinned = picker || shelf || landscape ? vm.cards.filter(card => pinnedIds.includes(card.id) || card.id === 'remove') : [];
  const choices = vm.cards.filter(card => !pinned.includes(card));
  if (vm.band === 'shop-remove') choices.sort((a, b) => Number(b.type === 'curse') - Number(a.type === 'curse'));
  const capacity = picker ? 6 : combat && (pageDenseHand || choices.length > MAX_UNPAGED_HAND) ?
    HAND_PAGE_SIZE : Math.max(1, choices.length);
  const pages = Math.max(1, Math.ceil(choices.length / capacity));
  page = Math.max(0, Math.min(page, pages - 1));
  const cards = choices.slice(page * capacity, (page + 1) * capacity);
  const lengths = combat ? handRows[cards.length] : picker || shelf ? [3, 3] : landscape ?
    cards.map(() => 1) : cards.length ? [cards.length] : [];
  const columns = Math.max(1, ...lengths);
  const hint = { base: 'baseHint', blessing: 'blessingHint', rest: 'restHint', shop: vm.mode === 'remove' ? 'removeAtPedestal' : 'shopHint',
    reward: 'rewardHint', treasure: 'treasureHint', map: 'shortMapHint' }[vm.phase] ?? 'shortHint';
  const print = (card, lod = 'compact', slot = '') => cardTile(card, { locale: vm.locale, lod, slot,
    microOnly: lod === 'compact' && !!card.micro && ((combat && cards.length >= 7) || card.rules.length > (vm.locale === 'zh' ? 16 : 26)) });
  const offer = (item, lod) => item.sold ?
    `<div class="sold" data-shelf-slot="${esc(item.id)}">${esc(t('sold'))}</div>` :
    print(choices.find(card => card.id === item.id), lod, item.id);
  return `<div class="tray-toolbar" data-testid="tray-toolbar">
    <div class="toolbar-idle"><h2>${esc(combat ? label(vm.locale, 'pile', 'hand') : t('actionCards'))} <small>${vm.cards.length}</small></h2>
    <span>${esc(t(hint))}</span></div>
    <div class="toolbar-summary" data-testid="card-detail" aria-live="polite" hidden></div>
    <span class="armed-prompt" hidden>${esc(t('release'))}</span>
    <div class="forecast-dock" data-forecast-dock="toolbar" hidden></div>
    <button type="button" data-control="details" data-testid="details" hidden>${esc(t('details'))}</button>
    ${pages > 1 ? `<nav class="pager" aria-label="${esc(t('cardPages'))}" data-pages="${pages}">
      <button type="button" data-control="prev" aria-label="${esc(t('previousPage'))}" ${page === 0 ? 'disabled' : ''}>‹</button>
      <span>${page + 1}/${pages}</span><button type="button" data-control="next" aria-label="${esc(t('nextPage'))}"
      ${page + 1 === pages ? 'disabled' : ''}>›</button></nav>` : ''}
    ${combat ? control('end-turn', esc(t('endTurn'))) : ''}</div>
    <div class="hand" data-testid="hand" data-layout="${shelf ? 'shelf' : picker ? 'picker' : landscape ? 'landscape' : combat ? 'combat' : cards.length === 1 ? 'single' : 'choices'}"
    style="--columns:${columns};--rows:${Math.max(1, lengths.length)}"
    ${combat ? `data-hand-density="${vm.handDensity}" data-visible-cards="${cards.length}"${cards.length >= 7 ? ' data-compact' : ''}` : ''}>
    ${shelf ? rowsOf(shelf.cards, lengths, item => offer(item, 'compact')) :
      rowsOf(cards, lengths, card => print(card, landscape ? 'draft' : 'compact'))}
    ${shelf ? `<div class="relic-row">${shelf.relics.map(item => offer(item, 'relic')).join('')}</div>` : ''}
    ${pinned.length ? `<div class="action-row">${pinned.map(card => print(card, 'action')).join('')}</div>` : ''}
    ${!vm.cards.length ? `<p class="empty">${esc(t('emptyHand'))}</p>` : ''}</div>`;
}
