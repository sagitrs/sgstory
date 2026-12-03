import { art, cardTile, esc, icon, previewSlot, tag, targetButton } from './primitives.js';
import { getHeroClass } from '../../worlds/index.js';
import { label, otherLocale, translator, worldCopy } from '../i18n.js';

const control = (id, content) => `<button type="button" data-control="${id}" data-testid="${id}">${content}</button>`;

export function localeToggle(locale, inDrawer = false) {
  const t = translator(locale);
  return `<button type="button" data-control="locale" data-testid="${inDrawer ? 'drawer-locale-toggle' : 'locale-toggle'}"
    aria-label="${esc(t('switchLocale'))}"><span lang="${otherLocale(locale) === 'zh' ? 'zh-CN' : 'en'}">${esc(t('localeButton'))}</span></button>`;
}

export function hud(vm) {
  const t = translator(vm.locale);
  return `<header class="hud" data-testid="hud">
    <div class="hud-stats"><strong class="floor-chip">${esc(t('floorChip', vm.floor))}</strong>
    <span class="health" aria-label="${esc(t('healthLabel', vm.hp, vm.maxHp))}">♥ ${vm.hp}/${vm.maxHp}</span>
    <span class="gold">${esc(t('goldShort', vm.gold))}</span></div>
    <nav aria-label="${esc(t('inspectRun'))}">${control('deck', esc(t('deck')))}${control('map', esc(t('map')))}
    <button type="button" data-control="relics" data-testid="relics" aria-label="${esc(t('inspectRelics', vm.relics.length))}">
    ${icon('relic')} ${esc(t('relicCount', vm.relics.length))}</button>${localeToggle(vm.locale)}</nav>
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
      ${art(node)}<span>${esc(node.label)}</span>${interactive ? previewSlot : ''}</${type}>`;
  });
  return `<div class="map-graph" data-testid="diamond-map"><svg class="map-edges" viewBox="0 0 ${width} ${height}"
    preserveAspectRatio="none" aria-hidden="true"><defs><marker id="${markerId}" markerWidth="7" markerHeight="7"
    viewBox="0 0 8 8" orient="auto" refX="7" refY="4"><path d="M0 0L8 4L0 8Z"/></marker></defs>${lines.join('')}</svg>
    ${tiles.join('')}</div>`;
}

function actorView(actor, locale, feedback = '') {
  const t = translator(locale);
  const { id, name, hp, maxHp, block, statuses, intent } = actor;
  return `<button type="button" class="actor ${id === 'player' ? 'hero' : 'enemy'}" data-target-id="${esc(id)}"
    data-testid="target-${esc(id)}" data-feedback="${feedback}">
    ${intent ? `<span class="intent" data-testid="intent-${esc(id)}" data-intent="${esc(intent.icon)}"
      title="${esc(t('intentTitle', intent.name, label(locale, 'intent', intent.icon)))}">${icon(intent.icon)} <span>${esc(intent.label)}</span></span>` : ''}
    ${art(actor)}<span class="actor-info"><strong>${esc(name)}</strong>
    <span class="vitals"><span>${esc(t('health', hp, maxHp))}</span><span class="shield" aria-label="${esc(t('blockAmount', block))}">${icon('block')} ${block}</span></span>
    <span class="hp-bar" aria-hidden="true" style="--hp:${hp / maxHp * 100}%">
      <span class="hp-ghost" data-hp-ghost data-max-hp="${maxHp}" hidden></span></span>
    ${statuses.length ? `<span class="status-list" data-dense="${statuses.length > 3}">${statuses.map(({ label, short, amount }) =>
      `<span class="chip" title="${esc(label)}" aria-label="${esc(label)} ${amount}">${esc(statuses.length > 3 ? short : label)} ${amount}</span>`).join('')}</span>` : ''}
    </span>${previewSlot}</button>`;
}

function battle(vm, feedback) {
  const t = translator(vm.locale);
  const type = vm.battle.type === 'combat' ? label(vm.locale, 'phase', 'combat') : label(vm.locale, 'node', vm.battle.type);
  return `<div class="battlefield" data-enemy-count="${vm.enemies.length}">${art(vm.battle, 'battle-art')}
    <div class="scene-heading"><p class="eyebrow">${esc(t('battleHeader', type, vm.battle.turn))}</p>
    <h1>${esc(vm.battle.name)}</h1></div>
    <div class="enemies" style="--foes:${vm.enemies.length}">${vm.enemies.map(enemy => actorView(enemy, vm.locale, feedback[enemy.id])).join('')}</div>
    <div class="player-area">${actorView(vm.player, vm.locale, feedback.player)}
      <div class="combat-tools"><div class="energy" data-testid="energy" aria-label="${esc(t('energyLabel', vm.player.energy, vm.player.maxEnergy))}">
        <strong>${vm.player.energy}<small>/${vm.player.maxEnergy}</small></strong><span>${esc(t('energy'))}</span></div>
      <div class="piles">${vm.piles.map(pile => control(pile.id, `${esc(pile.name)} <b>${pile.cards.length}</b>`)).join('')}</div></div>
    </div></div>`;
}

const heading = (eyebrow, title, subtitle = '') => `<div class="scene-heading"><p class="eyebrow">${esc(eyebrow)}</p>
  <h1>${esc(title)}</h1>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div>`;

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

export function stage(vm, feedback = {}) {
  const t = translator(vm.locale);
  const first = () => targetButton(vm.targets[0]);
  switch (vm.phase) {
    case 'base': return `${heading(t('entrance'), vm.title, vm.subtitle)}
      <div class="scene-targets">${first()}</div>
      <form id="new-run" class="seed-form"><label for="seed">${esc(t('runSeed'))}</label><div>
      <input id="seed" name="seed" data-testid="seed" value="${esc(vm.seed)}" placeholder="${esc(t('randomSeed'))}" maxlength="64" autocomplete="off">
      <button type="submit" data-testid="new-run">${esc(t('newRun'))}</button></div></form>${control('history', esc(t('runHistory')))}`;
    case 'blessing': return `${heading(t('startingBlessing'), vm.title, vm.subtitle)}
      <div class="scene-targets">${first()}</div><p class="scene-note">${esc(t('offerBlessing'))}</p>`;
    case 'map': return `${heading(t('chooseRoute'), vm.title)}${mapGraph(vm.map, true, vm.locale)}`;
    case 'combat': return battle(vm, feedback);
    case 'reward': {
      const { source, gold, relic } = vm.reward;
      const treasure = source === 'treasure';
      return `${treasure ? heading(t('treasure'), t('treasureOpened'), t('treasureOpenedSubtitle')) :
        heading(t('spoils'), t('claimReward'), t(source === 'boss' ? 'rewardBoss' : 'rewardNormal'))}
        <div class="spoils">${tag(t('gold', `+${gold}`), 'gold')}
        ${relic ? `<div class="relic-prize">${art(relic)}<div><h2>${esc(relic.name)}</h2>
          <p>${esc(relic.description)}</p></div></div>` : treasure ? `<p class="scene-note">${esc(t('floorRelicsCollected'))}</p>` : ''}
        </div><div class="scene-targets">${first()}</div>`;
    }
    case 'event': return `${heading(t('encounter'), vm.targets[0].name, vm.vignette)}<div class="scene-targets">${first()}</div>`;
    case 'rest': return `${heading(t('respite'), t('warmth'), t(vm.mode === 'smith' ? 'smithAtCampfire' : 'restOrSmith'))}
      <div class="scene-targets">${first()}</div>`;
    case 'treasure': return `${heading(t('treasure'), t('sealedChest'), t('chestContents'))}
      <div class="scene-targets">${first()}</div>`;
    case 'shop': return `${heading(t('tradingPost'), t('merchant', vm.title), t(vm.mode === 'remove' ? 'removeAtPedestal' : 'shopOptions'))}
      <div class="scene-targets two">${targetButton(vm.targets[0])}${targetButton(vm.targets[1],
      tag(t('goldShort', vm.removalPrice), 'gold') + (vm.removalUsed ? tag(t('serviceUsed')) : ''))}</div>`;
    case 'victory': case 'defeat': {
      const title = vm.phase === 'defeat' ? t('towerPrevails') : vm.floor === 23 ? t('towerConquered') : t('floorConquered', vm.title);
      return `${heading(t('runReceipt'), title)}<p class="scene-note receipt-seed">${esc(t('seedLabel', vm.receipt.seed))}</p>
        ${receiptSummary(vm.receipt, vm.locale)}<div class="scene-targets">${first()}</div>`;
    }
  }
}

function trayPages(vm) {
  if (vm.phase === 'combat' || (vm.phase === 'shop' && vm.mode === 'browse')) return [vm.cards];
  const pinned = ['remove', 'smith'].includes(vm.mode) ?
    vm.cards.filter(card => ['cancel', 'leave-shop'].includes(card.id)) : [];
  const cards = vm.cards.filter(card => !pinned.includes(card));
  if (vm.mode === 'remove') cards.sort((a, b) => Number(b.type === 'curse') - Number(a.type === 'curse'));
  const capacity = 9 - pinned.length;
  return Array.from({ length: Math.max(1, Math.ceil(cards.length / capacity)) }, (_, page) =>
    [...cards.slice(page * capacity, (page + 1) * capacity), ...pinned]);
}

export function tray(vm, page) {
  const t = translator(vm.locale);
  const isCombat = vm.phase === 'combat';
  const shopRack = vm.phase === 'shop' && vm.mode === 'browse';
  const groups = trayPages(vm);
  const pages = groups.length;
  page = Math.min(page, pages - 1);
  const cards = groups[page];
  const draft = vm.phase === 'reward' && cards.some(card => card.displayRarity);
  const cols = draft ? 3 : isCombat ? Math.max(1, Math.min(5, cards.length)) : cards.length <= 4 ? Math.max(1, cards.length) : 3;
  const rows = shopRack ? 3 : Math.max(1, Math.ceil(cards.length / cols));
  return `<div class="tray-controls"><h2>${esc(isCombat ? label(vm.locale, 'pile', 'hand') : t('actionCards'))} <small>${vm.cards.length}</small></h2>
    ${pages > 1 ? `<nav class="pager" aria-label="${esc(t('cardPages'))}">
      <button type="button" data-control="prev" aria-label="${esc(t('previousPage'))}" ${page === 0 ? 'disabled' : ''}>‹</button>
      <span>${page + 1}/${pages}</span><button type="button" data-control="next" aria-label="${esc(t('nextPage'))}"
      ${page + 1 === pages ? 'disabled' : ''}>›</button></nav>` : ''}
    ${isCombat ? control('end-turn', esc(t('endTurn'))) : ''}</div>
    <div class="detail" id="card-detail" data-testid="card-detail" aria-live="polite"></div>
    <div class="hand ${rows > 1 ? 'compact' : ''}${shopRack ? ' shop-rack' : ''}${draft ? ' reward-draft' : ''}" style="--columns:${cols};--rows:${rows}" data-testid="hand"
      ${isCombat ? `data-hand-density="${vm.handDensity}"` : ''}>
    ${cards.map((card, index) => cardTile(card, index, cards.length, {
      showMicro: vm.handDensity === 'normal' || (shopRack && Boolean(card.origin)), locale: vm.locale,
      lod: (draft && card.displayRarity) || card.grantedCards ? 'draft' : 'compact',
    })).join('') ||
      `<p class="empty">${esc(t('emptyHand'))}</p>`}</div>`;
}
