import { art, cardTile, esc, icon, previewSlot } from './components/primitives.js';
import { label, translator } from './i18n.js';
import { statusChips } from './viewmodel.js';
import { stageCopy } from './battle-stage-copy.js';
import { standee } from './battle-standees.js';
import { activeTravelerPersona } from './traveler-persona.js';

const PAGE_SIZE = 5;
const center = rect => ({ x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 });
const control = (id, content, attrs = '') =>
  `<button type="button" data-control="${id}" data-testid="${id}" ${attrs}>${content}</button>`;
const seal = () => `<svg class="arena-seal" viewBox="0 0 340 120" preserveAspectRatio="none" aria-hidden="true">
  <path d="M0 100L131 7m10 10L81 120m113 0-23-108m31 1L322 120M0 68h340M0 103h340"/>
  <ellipse cx="172" cy="61" rx="139" ry="42"/><ellipse cx="172" cy="61" rx="127" ry="38"/>
  <path d="m172 31 18 30-18 30-18-30zM143 61h58m-29-24v47m-137-23h36m202 0h32"/></svg>`;

function statuses(actor, locale, cues) {
  const pinned = cues?.statuses ?? [];
  const rest = actor.statuses.filter(status => status.id !== 'doom' && !pinned.some(p => p.id === status.id));
  const slots = 2;
  const free = Math.max(0, slots - pinned.length);
  const ordinary = statusChips(rest, free, Math.max(0, free - 1));
  const shown = [...pinned, ...ordinary.shown];
  const compact = shown.length + (ordinary.hidden > 0) > (locale === 'zh' ? 2 : 1);
  const t = translator(locale);
  return `<span class="status-list${pinned.length ? ' tower-tidal-chips' : ''}">${shown.map(status => {
    const { id, label: title, short, amount, glyph, flag, showAmount = true } = status;
    return `<span class="chip"${glyph ? ` data-tidal-status="${esc(id)}"` : ''}${flag === 'morning-rite' || id === 'morning-rite' ? ' data-morning-rite' : ''}
      aria-label="${esc(title)} ${amount}" title="${esc(title)}">${esc(compact && glyph ? glyph : short)}${showAmount ? ` ${amount}` : ''}</span>`;
  }).join('')}${ordinary.hidden ? `<span class="chip" aria-label="${esc(t('statusOverflow', ordinary.hidden))}">+${ordinary.hidden}</span>` : ''}</span>`;
}

function actorButton(actor, locale, { job, persona, override, index, faction, shortName, morningRite, statuses: pinned, doom } = {}) {
  const t = translator(locale), copy = stageCopy(locale);
  const { id, name, hp, maxHp, block, intent } = actor;
  const title = index ? `${name} #${index}` : name;
  const intentTitle = intent && t('intentTitle', intent.name, label(locale, 'intent', intent.icon));
  const compact = intent?.compact.replace(/(\d+(?:×\d+)?) (?:DMG|伤)(?= · |$)/g, '$1');
  return `<button type="button" class="actor ${job ? 'hero' : 'enemy'}" data-target-id="${esc(id)}" data-testid="target-${esc(id)}"
    aria-label="${esc([job ? `${copy.traveler} · ${title}` : title, intent?.label, t('healthLabel', hp, maxHp), t('blockAmount', block)].filter(Boolean).join(' · '))}"
    aria-haspopup="dialog">
    <span class="actor-overhead">${intent ? `<span class="intent" data-testid="intent-${esc(id)}" data-intent="${esc(intent.icon)}"
      ${morningRite ? 'data-morning-rite' : ''} title="${esc(intentTitle)}">${icon(intent.icon)} <span>${esc(compact)}</span></span>` : ''}
      <span class="actor-identity"><strong class="actor-name" title="${esc(title)}">${esc(shortName ?? name)}</strong>${index ? `<b>#${index}</b>` : ''}</span>
      ${faction ? `<span class="tower-faction" data-faction="${esc(faction.id)}"><svg viewBox="0 0 24 24" aria-hidden="true"
        data-emblem="${esc(faction.emblem)}"><path d="${esc(faction.path)}"/></svg>${esc(faction.name)}</span>` : ''}</span>
    <span class="actor-face">${standee(actor, job, persona, override)}</span>
    ${previewSlot}
    <span class="actor-footplate"><span class="vitals"><span>♥ ${hp}/${maxHp}</span><span class="shield">${icon('block')} ${block}</span></span>
      <span class="hp-bar" aria-hidden="true" style="--hp:${hp / maxHp * 100}%">
        ${doom ? `<span class="lab-doom-bar" style="width:${doom.width}%"${doom.doom ? '' : ' hidden'}></span>` : ''}
        <span class="hp-ghost" data-hp-ghost data-max-hp="${maxHp}" hidden></span></span>
      ${doom ? `<span class="stage-doom-slot"><span class="lab-doom-strip"${doom.doom ? '' : ' hidden'}>
        <span class="chip lab-doom-chip">${copy.doom} ${doom.doom}</span><span class="lab-executes"${doom.executes ? '' : ' hidden'}>${copy.executes}</span>
      </span></span>` : ''}${statuses(actor, locale, { statuses: pinned })}</span>
  </button>`;
}

function battleBar(vm, cue) {
  const t = translator(vm.locale), copy = stageCopy(vm.locale);
  const { energy, maxEnergy } = vm.player;
  const energyState = energy === 0 ? 'empty' : energy > maxEnergy ? 'over' : 'ready';
  const pileNames = { drawPile: copy.draw, discardPile: copy.discard, exhaustPile: copy.exhaust };
  return `<div class="battle-bar" data-testid="battle-bar"><div class="energy" data-testid="energy" data-energy-state="${energyState}"
    ${energy >= 10 || maxEnergy >= 10 ? 'data-energy-digits="wide"' : ''} aria-label="${esc(t('energyLabel', energy, maxEnergy))}">
    <strong>${energy}<small>/${maxEnergy}</small></strong><span>${esc(t('energy'))}</span></div>
    <div class="piles" role="group" aria-label="${copy.piles}">${vm.piles.map(pile => control(pile.id,
      `<span>${icon(pile.id)} <b>${pile.count}</b></span><small>${pileNames[pile.id]}</small>`,
      `aria-label="${esc(t('pileCount', pile.name, pile.count))}" aria-haspopup="dialog"`)).join('')}</div>
    <div class="battle-mechanism">${cue ? `<span class="tower-energy-cue${vm.act3 ? ' tower-act3-cue' : ''}"
      data-testid="${vm.act3 ? 'tower-status-cue' : 'next-turn-energy'}" title="${esc(cue.detail.join(' · '))}">${cue.line.map(({ text, id }) =>
      id ? `<span data-testid="${esc(id)}">${esc(text)}</span>` : esc(text)).join(' · ')}</span>` : `<span data-stage-mechanism>${copy.order}</span>
      <span class="armed-prompt" hidden>${esc(t('release'))}</span>`}</div></div>`;
}

function forecast(vm, narrative, { cost, stress, endTurn } = {}) {
  const t = translator(vm.locale);
  const warning = stress?.penalty || endTurn;
  const secondary = stress?.injection || (!warning && narrative);
  return `<div class="battle-forecast" data-testid="worlds-forecast">
    <div data-forecast-lane="mechanics" data-testid="forecast-mechanics">${cost ? '<span class="tower-cost-forecast" data-testid="tower-cost-forecast" hidden></span>' : ''}
      <span data-stage-forecast>${esc(t('shortHint'))}</span></div>
    ${stress?.penalty || stress?.injection ? `<div id="lab-end-preview"${stress.penalty ? ' data-tone="danger"' : ''}>
      ${stress.penalty ? `<strong>${esc(stress.penalty)}</strong>` : ''}${stress.injection ? `<span>${esc(stress.injection)}</span>` : ''}</div>` :
      `<div data-forecast-lane="narrative" data-testid="forecast-narrative"${warning ? ' data-tone="danger"' : ''}>${esc(warning || secondary || '')}</div>`}</div>`;
}

function hand(vm, page, { stress, endTurn } = {}) {
  const t = translator(vm.locale), copy = stageCopy(vm.locale);
  const pages = Math.max(1, Math.ceil(vm.cards.length / PAGE_SIZE));
  page = Math.max(0, Math.min(page, pages - 1));
  const cards = vm.cards.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const row = cards => `<div class="card-row">${cards.map(card => cardTile(card,
    { locale: vm.locale, microOnly: Boolean(card.micro) })).join('')}</div>`;
  return `<section class="battle-tray" data-testid="tray" aria-label="${esc(t('cardTray'))}">
    <div class="hand" data-testid="hand" data-layout="combat" data-hand-density="${esc(vm.handDensity)}" data-visible-cards="${cards.length}">
      ${row(cards.slice(0, 3))}${row(cards.slice(3))}${cards.length ? '' : `<p class="empty">${esc(t('emptyHand'))}</p>`}</div>
    <div class="tray-toolbar battle-actions" role="group" aria-label="${copy.actions}" data-testid="tray-toolbar">
      ${control('details', esc(t('details')), 'aria-haspopup="dialog" disabled')}
      ${pages > 1 ? `<nav class="pager" aria-label="${esc(t('cardPages'))}" data-pages="${pages}">
        ${control('prev', '‹', `aria-label="${esc(t('previousPage'))}" ${page === 0 ? 'disabled' : ''}`)}
        <span>${page + 1}/${pages}</span>${control('next', '›', `aria-label="${esc(t('nextPage'))}" ${page + 1 === pages ? 'disabled' : ''}`)}</nav>` :
        `<span class="hand-count">${esc(label(vm.locale, 'pile', 'hand'))} · ${vm.cards.length}</span>`}
      ${control('end-turn', esc(t('endTurn')), stress?.penalty || stress?.injection ?
        `aria-describedby="lab-end-preview"${stress.lethal ? ' data-lab-lethal' : ''}` : endTurn ? `aria-description="${esc(endTurn)}" title="${esc(endTurn)}"` : '')}</div></section>`;
}

/** Read-only combat projection. Cues are view data, never patched into legacy HTML. */
export function battleStage(vm, { hud, job, persona = activeTravelerPersona(), page, arena, meta = '', action = '', narrative, arcArt, cues = {} }) {
  const { locale, battle, player, enemies } = vm;
  const copy = stageCopy(locale);
  const backdrop = arcArt?.backdrop?.(arcArt.depth, 'battle');
  const background = backdrop ? `<span class="art battle-art" aria-hidden="true">${backdrop}</span>` : art(battle, 'battle-art');
  const group = enemy => enemy.definition?.id ?? enemy.name;
  const counts = new Map();
  for (const enemy of vm.enemyRoster ?? enemies) counts.set(group(enemy), (counts.get(group(enemy)) ?? 0) + 1);
  return `${hud}<header class="battle-header"><div class="battle-heading-group"><h1 class="battle-heading" title="${esc(battle.name)}">${esc(arena ?? battle.name)}</h1>
    <div><span class="battle-turn">${copy.turn(battle.turn)}</span>${meta}</div></div>${action}</header>
    <main class="stage battle-stage" data-testid="stage" aria-label="${copy.field}"><div class="stage-content">
      <div class="battlefield" data-enemy-count="${enemies.length}"${arcArt ? ' data-arc="battle" style="padding:0"' : ''}>${background}${seal()}
        ${actorButton(player, locale, { job, persona, statuses: cues.playerStatuses })}
        ${enemies.map(enemy => actorButton(enemy, locale, { ...cues.enemies?.get(enemy.id),
          override: arcArt?.enemy?.({ depth: arcArt.depth, id: enemy.definition?.id, uid: enemy.id }),
          index: counts.get(group(enemy)) > 1 ? enemy.id.replace(/^enemy-/, '') : null })).join('')}
      </div></div></main>${battleBar(vm, cues.mechanism)}${forecast(vm, narrative, cues)}${hand(vm, page, cues)}`;
}

// cardTile owns the button markup; project variant metadata onto its DOM, not its HTML.
export function mountBattleTiles(bands, vm) {
  if (vm.phase !== 'combat') return;
  const cards = new Map(vm.cards.map(card => [card.id, card]));
  for (const tile of bands.querySelectorAll('.battle-tray [data-card-id]')) {
    const { tidalMode, labId, accent, targetMode } = cards.get(tile.dataset.cardId);
    if (targetMode) tile.dataset.cardTarget = targetMode;
    if (tidalMode) tile.dataset.tidalMode = tidalMode;
    if (labId) tile.dataset.labCard = labId;
    if (accent) tile.dataset.labAccent = accent;
  }
}

export function paintBattleForecast(bands, { card, preview, cost, tone, details, armed }) {
  const dock = bands.querySelector('.battle-forecast');
  const summary = dock.querySelector('[data-stage-forecast]');
  summary.dataset.idle ??= summary.textContent;
  summary.textContent = preview?.lineText || card?.disabledReason || card?.hpForecast || card?.rules || summary.dataset.idle;
  summary.hidden = Boolean(cost);
  const costSlot = dock.querySelector('.tower-cost-forecast');
  const danger = tone === 'danger' || preview?.tone === 'danger' || Boolean(card?.hpForecast);
  const forecastTone = danger ? 'danger' : preview?.tone ?? 'normal';
  if (costSlot) {
    costSlot.hidden = !cost;
    costSlot.textContent = cost || '';
    costSlot.dataset.tone = forecastTone;
  }
  dock.dataset.priority = danger ? 'danger' : card ? 'card' : 'idle';
  dock.querySelector('[data-forecast-lane="mechanics"]').dataset.tone = forecastTone;
  bands.querySelector('.battle-actions [data-control="details"]').disabled = !details;
  const prompt = bands.querySelector('.battle-bar .armed-prompt');
  if (prompt) {
    prompt.hidden = !armed;
    bands.querySelector('[data-stage-mechanism]').hidden = Boolean(armed);
  }
}

export function aimBattleStage(bands, arrow, gesture, origin, target, preview) {
  const board = bands.querySelector('.battle-stage .battlefield');
  board?.toggleAttribute('data-stage-aiming', gesture.mode === 'dragging' && Boolean(origin));
  if (gesture.mode !== 'dragging' || !origin) return arrow.hide();
  const { x, y } = gesture.point;
  const pointer = { left: x - 26, right: x + 26, top: y - 26, bottom: y + 26 };
  const ink = [...bands.querySelectorAll('.actor :is(.actor-overhead, .vitals, .hp-bar, .lab-doom-strip, .chip, .preview), .battle-bar, [data-forecast-lane], #lab-end-preview')]
    .filter(node => !node.closest('[hidden]')).map(node => node.getBoundingClientRect()).filter(rect => rect.width && rect.height);
  const aim = target ? center(target.querySelector('[data-stage-aim]').getBoundingClientRect()) : gesture.point;
  const start = center(origin.getBoundingClientRect());
  const bounds = board.getBoundingClientRect();
  // Keep a public readout in the fixed forecast row regardless of callout placement.
  const quote = target && preview;
  const placed = arrow.show(start, aim, quote, bounds, [pointer, ...ink], ink);
  if (!placed && quote?.compactText) arrow.show(start, aim, { ...quote, lineText: quote.compactText }, bounds, [pointer, ...ink], ink);
}
