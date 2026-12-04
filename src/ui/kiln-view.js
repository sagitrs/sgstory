import { BASE, CARGO, ENTITIES, EXCHANGE, KILN_ART, ROBBERY, VERBS } from '../worlds/kiln-contract-data.js';
import { kilnCardDefinitions, resolveVerb } from '../engine/kiln-contract.js';
import { resolveCardDefinition } from '../engine/effects.js';
import { listHeroClasses, getHeroClass } from '../worlds/heroes.js';
import { artSlot, cardView, combatViews, enemyIntentView, inspectorCards, statusesOf } from './viewmodel.js';
import { art, esc, icon } from './components/primitives.js';
import { stage, tray } from './components/screens.js';
import { label, worldCopy } from './i18n.js';
import { kilnTranslator } from './kiln-copy.js';

export const button = (id, content, attrs = '') =>
  `<button type="button" data-control="${id}" data-testid="${id}" ${attrs}>${content}</button>`;
const title = text => `<div class="scene-heading"><h1>${esc(text)}</h1></div>`;
const piles = ['drawPile', 'discardPile', 'exhaustPile'];
const asCargo = (card, t) => ({ ...card, ...artSlot(CARGO.icon), type: CARGO.kind, typeLabel: t('cargo'),
  name: t(CARGO.nameKey), rarityType: t('cargo'), rarityLabel: null, displayRarity: 'none',
  origin: null, rules: t('cargoRules'), micro: t('cargo'), upgraded: false });

export function kilnModel(state, locale) {
  const t = kilnTranslator(locale);
  if (!state) return { phase: 'brief', band: 'kiln-brief', cards: [], locale };
  const { phase, combat, heroId } = state;
  const defs = kilnCardDefinitions(heroId, state.cargo.status === 'carried');
  const inspectorZone = (id, list) => {
    const stacks = new Map();
    for (const raw of inspectorCards(list, defs, locale, heroId)) {
      const card = raw.definitionId === CARGO.id ? asCargo(raw, t) : raw;
      if (stacks.has(card.stackKey)) stacks.get(card.stackKey).count++;
      else stacks.set(card.stackKey, { ...card, count: 1 });
    }
    return { id, name: label(locale, 'inspectorZone', id), count: list.length, stacks: [...stacks.values()] };
  };
  const inspectorZones = [inspectorZone('run', state.deck), ...(combat ? piles.map(id => inspectorZone(id, combat[id])) : [])];
  const base = { phase, band: phase === 'combat' ? phase : `kiln-${phase}`, locale, cards: [], inspectorZones };
  if (phase === 'combat') {
    const actor = (raw, name, glyph) => ({ ...raw, name, ...artSlot(glyph), statuses: statusesOf(raw, locale) });
    const cards = combatViews(state, locale, instance => {
      const card = cardView(resolveCardDefinition(defs.find(def => def.id === instance.cardId), instance.upgraded),
        instance.id, defs, locale, heroId);
      return instance.cardId === CARGO.id ? asCargo(card, t) : card;
    });
    return { ...base, cards, handDensity: 'normal',
      battle: { type: 'combat', name: t('exchangeFight'), turn: combat.turn, ...artSlot('combat', { art: KILN_ART[EXCHANGE] }) },
      player: actor(combat.player, worldCopy(locale, getHeroClass(heroId)), 'player'),
      enemies: combat.enemies.filter(e => e.hp > 0).map(e => {
        const def = ENTITIES[e.definition.id];
        return { ...actor(e, t(def.nameKey), def.icon), intent: enemyIntentView(e, combat.player, [], defs, locale) };
      }),
      piles: inspectorZones.slice(1).map(zone => ({ ...zone, name: label(locale, 'pile', zone.id) })) };
  }
  if (phase === 'exchange') {
    base.cards = Object.entries(VERBS).map(([id, { target, icon }]) => {
      const result = resolveVerb(state, id, target);
      return { id, name: t(id), icon, explicitTarget: true, repeatable: false,
        playable: result.allowed, legalTargets: result.allowed ? [target] : [], result };
    });
  }
  return base;
}

const backdrop = (location, glyph) => art(artSlot(glyph, { art: KILN_ART[location] }), 'backdrop');
export const forecast = (t, result) => t(result.reasonKey ?? result.forecastKey, result.params.cost);
export function entityAttitude(state, id, t) {
  if (state.entities[id] === 'withdrawn') return t('withdrawn');
  if (id === 'merchant') return t(state.cargo.status === 'stock' ? 'stocked' : 'coreSold');
  if (id === 'runesmith') {
    const result = resolveVerb(state, 'commission', id);
    return t(result.allowed ? 'offered' : result.reasonKey);
  }
  return t(state.forgeOutlaw ? 'outlaw' : 'visitor');
}

function scene(state, vm, t) {
  if (vm.phase === 'combat') return stage(vm);
  if (vm.phase === 'brief') return `<p class="kiln-kicker">${esc(t('trial'))}</p>${title(t('base'))}<p>${esc(t('brief'))}</p>`;
  if (vm.phase === 'exchange') return `
    <p class="kiln-kicker">${esc(t('kilnContract'))}</p>${title(t('exchange'))}
    <div class="kiln-entities">${['merchant', 'runesmith'].map(id => {
      const { nameKey, icon: glyph } = ENTITIES[id];
      return `<button type="button" class="actor kiln-entity" data-target-id="${id}" data-testid="target-${id}"
        data-presence="${state.entities[id]}">${art(artSlot(glyph))}
        <strong>${esc(t(nameKey))}</strong><small>${esc(entityAttitude(state, id, t))}</small></button>`;
    }).join('')}</div>
    <p class="kiln-attitude">${esc(t(state.forgeOutlaw ? 'outlaw' : 'visitor'))} · ${esc(t('occupied'))}</p>`;
  if (vm.phase === 'reward') return `${title(t('spoils'))}${art(artSlot(CARGO.icon), 'kiln-cargo')}
    <p>${esc(t('exactSpoils', state.pendingReward.gold))}</p>`;
  const r = state.receipt;
  const defeat = r.outcome === 'defeat';
  return `<p class="kiln-kicker">${esc(t('trial'))}</p>${title(t(defeat ? 'fell' : 'trialEnded'))}
    <p>${esc(t(defeat ? 'defeatSummary' : 'trialSummary'))}</p><p>${esc(t('occupied'))}</p>
    <dl class="receipt">${[
      ['originClass', worldCopy(vm.locale, getHeroClass(r.heroId))],
      ['finalHp', `${state.player.hp}/${state.player.maxHp}`], ['goldLabel', r.finalGold], ['battles', r.battles],
      ['custody', t(r.cargoDisposition)], ['kilnContract', t(r.forgeOutlaw ? 'outlaw' : 'visitor')],
    ].map(([key, value]) => `<div><dt>${esc(t(key))}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
}

function actionArea(state, vm, t, { seed, cannotReplace, page }) {
  if (vm.phase === 'combat') return tray(vm, page, false);
  if (vm.phase === 'brief') return `<h2>${esc(t('chooseHero'))}</h2><p>${esc(t('traveler'))}</p>
    <div class="seed-form"><label for="kiln-seed">${esc(t('runSeed'))}</label>
      <input id="kiln-seed" maxlength="128" aria-describedby="seed-hint" value="${esc(seed)}" autocomplete="off">
      <span id="seed-hint">${esc(t('randomSeed'))}</span></div>
    <div class="kiln-heroes">${listHeroClasses().map(hero => button(`embark-${hero.id}`,
      `${art(artSlot('player', hero))}<strong>${esc(worldCopy(vm.locale, hero))}</strong>
      <span>♥ ${hero.maxHp}</span>`, cannotReplace ? 'disabled' : '')).join('')}</div>`;
  if (vm.phase === 'exchange') return `
    <div class="kiln-forecast" data-testid="kiln-forecast" aria-live="polite">${esc(t('gesture'))}</div>
    <h2>${esc(t('verbs'))}</h2>
    <div class="kiln-verbs" data-testid="hand">${vm.cards.map(card =>
      `<button type="button" data-card-id="${card.id}" data-testid="verb-${card.id}" aria-pressed="false"
        ${card.playable ? '' : `aria-disabled="true" aria-description="${esc(forecast(t, card.result))}"`}>
        ${icon(card.icon)}<strong>${esc(card.name)}</strong></button>`).join('')}</div>
    <div class="kiln-report" data-testid="world-report">${state.cargo.status === 'carried' ?
      `${icon('treasure')} ${esc(state.forgeOutlaw ? t('lootClaimed', ROBBERY.gold) : t('coreBought'))}` : ''}</div>
    ${button('leave', esc(t('leave')))}`;
  if (vm.phase === 'reward') return button('claim', esc(t('claim')));
  return button('new-contract', esc(t('newContract')), cannotReplace ? 'disabled' : '');
}

export function kilnMarkup(state, vm, options) {
  const t = kilnTranslator(vm.locale);
  return `<header class="hud">
    <div class="hud-stats"><strong class="floor-chip">${esc(t('floorChip', state && state.location === EXCHANGE ? 21 : 20))}</strong>
    ${state ? `<span class="health" aria-label="${esc(t('healthLabel', state.player.hp, state.player.maxHp))}">♥ ${state.player.hp}/${state.player.maxHp}</span>
    <span class="gold">${esc(t('goldShort', state.player.gold))}</span>` : esc(t('kilnContract'))}</div>
    <nav aria-label="${esc(t('worldContracts'))}"><a href="./index.html">${esc(t('classicClimb'))}</a>
    ${state ? button('deck', esc(t('deck'))) : ''}
    ${button('settings', icon('settings'), `aria-haspopup="dialog" aria-label="${esc(t('settings'))}"`)}</nav></header>
    <main class="stage" data-testid="stage">${vm.phase === 'combat' ? '' : backdrop(state?.location ?? BASE, 'portal')}
      <div class="stage-content">${scene(state, vm, t)}</div></main>
    <section class="tray kiln-tray" aria-label="${esc(t('cardTray'))}" data-testid="tray">${actionArea(state, vm, t, options)}</section>`;
}
