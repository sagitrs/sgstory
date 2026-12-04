import {
  BASE, CARGO, COLOSSUS, DISCOVERY_VERBS, ENCOUNTERS, ENTITIES, KILN_ART, LOCKER, RELIEF_GUARD, ROBBERY, SUPPLIES, VERBS,
} from '../worlds/kiln-contract-data.js';
import { barredExchange, fixedExit, isTrial, kilnCardDefinitions, kilnRelicDefinitions, reliefPost, resolveVerb, roomTargets, supplyEntity } from '../engine/kiln-contract.js';
import { resolveCardDefinition } from '../engine/effects.js';
import { listHeroClasses, getHeroClass } from '../worlds/heroes.js';
import { artSlot, cardView, combatViews, enemyIntentView, inspectorCards, inspectorModifier, statusesOf } from './viewmodel.js';
import { art, esc, icon } from './components/primitives.js';
import { stage, tray } from './components/screens.js';
import { label, worldCopy } from './i18n.js';
import { kilnTranslator } from './kiln-copy.js';

export const button = (id, content, attrs = '') =>
  `<button type="button" data-control="${id}" data-testid="${id}" ${attrs}>${content}</button>`;
const title = text => `<div class="scene-heading"><h1>${esc(text)}</h1></div>`;
const piles = ['drawPile', 'discardPile', 'exhaustPile'];
function cargoItem(state, t) {
  const { id, kind, icon, nameKey, floor } = CARGO;
  const origin = t('cargoOrigin');
  return { ...artSlot(icon), category: kind, type: kind, definitionId: id, stackKey: `${kind}:${id}`,
    name: t(nameKey), typeLabel: t('cargo'), displayRarity: 'none', costLabel: null,
    origin: { kind: 'world', floor, short: origin, full: t('cardOrigin', t('floorChip', floor), origin) },
    description: t(isTrial(state) ? 'trialCargoDescription' : 'cargoDescription'), hooks: [], pickup: null };
}
const worldOutcome = state => state.side === 'kiln' ? 'pledged' : state.colossus === 'destroyed' ? 'liberated' : 'occupied';

function roomActions(state) {
  switch (state.phase) {
    case 'landing': return ['landingFight'];
    case 'exchange':
      if (state.visit === 1) return ['trade', 'rob', 'commission'];
      if (barredExchange(state)) return [];
      if (state.forgeOutlaw) return [...(reliefPost(state) ? ['reliefFight'] : []),
        state.side === 'forgehold' ? 'freeUpgrade' : 'commission'];
      return state.side === 'forgehold' ? ['freeUpgrade', 'commission'] : ['commission'];
    case 'gate': return state.side === 'kiln' ? SUPPLIES : state.gatePassed ? [] : ['gateFight', 'pay'];
    case 'foundry': return ['slay', 'pledge'];
    default: return [];
  }
}

export function kilnModel(state, locale, requestedPage) {
  const t = kilnTranslator(locale);
  if (!state) return { phase: 'brief', band: 'kiln-brief', cards: [], locale };
  const { phase, combat, heroId } = state;
  const defs = kilnCardDefinitions(state);
  const items = kilnRelicDefinitions(state).map(def => inspectorModifier(def, 21, 'relic', defs, locale));
  if (state.cargo.status === 'carried') items.push(cargoItem(state, t));
  const cardDisplay = (id, instanceId = id, upgraded = false) => cardView(
    resolveCardDefinition(defs.find(def => def.id === id), upgraded), instanceId, defs, locale, heroId);
  const inspectorZone = (id, views, name = label(locale, 'inspectorZone', id)) => {
    const stacks = new Map();
    for (const view of views) {
      if (stacks.has(view.stackKey)) stacks.get(view.stackKey).count++;
      else stacks.set(view.stackKey, { ...view, count: 1 });
    }
    return { id, name, count: views.length, stacks: [...stacks.values()] };
  };
  const cardZone = (id, list) => inspectorZone(id, inspectorCards(list, defs, locale, heroId));
  const pileZones = combat ? piles.map(id => cardZone(id, combat[id])) : [];
  const inspectorZones = [cardZone('run', state.deck), inspectorZone('items', items, t('items')), ...pileZones];
  const base = { phase, band: phase === 'combat' ? phase : `kiln-${phase}`, locale, cards: [], targets: [], inspectorZones, items };
  if (phase === 'combat') {
    const actor = (raw, name, glyph, def) => ({ ...raw, name, ...artSlot(glyph, def), statuses: statusesOf(raw, locale) });
    const cards = combatViews(state, locale);
    return { ...base, cards, handDensity: 'normal',
      battle: { type: 'combat', name: t(ENCOUNTERS[state.encounterOrigin].nameKey), turn: combat.turn,
        ...artSlot('combat', { art: KILN_ART[state.location] }) },
      player: actor(combat.player, worldCopy(locale, getHeroClass(heroId)), 'player'),
      enemies: combat.enemies.filter(e => e.hp > 0).map(e => {
        const def = ENTITIES[e.definition.id];
        return { ...actor(e, t(def.nameKey), def.icon, def), intent: enemyIntentView(e, combat.player, [], defs, locale) };
      }),
      piles: pileZones.map(zone => ({ ...zone, name: label(locale, 'pile', zone.id) })) };
  }
  const targets = roomTargets(state);
  const actions = roomActions(state);
  const verbPage = !isTrial(state) && targets.length ? requestedPage ?? (actions.length ? 'verbs' : 'discovery') : null;
  const cards = verbPage === 'discovery' ?
    Object.entries(DISCOVERY_VERBS).map(([id, { icon }]) => ({
      id, name: t(id), icon, explicitTarget: true, repeatable: false, playable: true,
      legalTargets: targets.filter(target => resolveVerb(state, id, target).allowed),
      result: { forecastKey: `${id}Forecast`, params: { cost: 0 } },
    })) :
    actions.map(id => {
      const { target, icon } = VERBS[id];
      const entity = target === 'supply' ? supplyEntity(state) : target;
      const result = resolveVerb(state, id, entity);
      return { id, name: target === 'supply' ? cardDisplay(id).name : t(id), icon, explicitTarget: true, repeatable: false,
        rules: target === 'supply' ? cardDisplay(id).rules : null,
        playable: result.allowed, legalTargets: result.allowed ? [entity] : [], result };
    });
  return { ...base, targets, verbPage, cards, draft: state.pendingReward?.offers?.map(id => cardDisplay(id)) };
}

const backdrop = location => art(artSlot('portal', { art: KILN_ART[location] }), 'backdrop');
export const forecast = (t, result) => t(result.reasonKey ?? result.forecastKey, result.params.cost);
export function verbConnectionPreview(t, card, entityId) {
  const verb = VERBS[card.id] ?? DISCOVERY_VERBS[card.id];
  const { cost } = card.result.params;
  const name = card.id === 'pay' ? t('payVerb') : card.name;
  const price = cost > 0 && card.result.forecastKey !== 'coreSold' ? ` · ${t('connectionCost', cost)}` : '';
  const tone = verb.encounter || verb.confirm ? 'danger' :
    verb.target === 'supply' || ['commission', 'freeUpgrade'].includes(card.id) ? 'positive' : 'neutral';
  return { lineText: `${name} → ${t(ENTITIES[entityId].nameKey)}${price}`, tone };
}
export const idleVerbForecast = vm => vm.verbPage === 'discovery' ? 'discoveryGesture' :
  vm.cards.length ? 'gesture' : 'noRoomActions';

export function entityAttitude(state, id, t) {
  const fixture = {
    'boundary-stele': 'steleAttitude', 'ancestor-hearth': 'hearthAttitude', 'pressure-gauge': 'gaugeAttitude',
    'crown-anvil': 'anvilAttitude', [LOCKER]: 'lockerAttitude',
  }[id];
  if (fixture) return t(fixture);
  if (id === 'merchant') {
    if (state.visit === 2) return t('merchantNoStock');
    if (state.entities[id] === 'withdrawn') return t(isTrial(state) ? 'withdrawn' : 'merchantAway');
    return t(state.cargo.status === 'stock' ? 'stocked' : 'coreSold');
  }
  if (id === 'runesmith') {
    const verb = state.visit === 2 && state.side === 'forgehold' && !state.freeUpgradeUsed ? 'freeUpgrade' : 'commission';
    const result = resolveVerb(state, verb, id);
    if (result.allowed) return t(verb === 'freeUpgrade' ? 'freeUpgrade' : 'offered');
    return t(isTrial(state) ? result.reasonKey : result.reasonKey === 'outlawRefusal' ? 'smithRefusal' : 'smithClosed');
  }
  if (id === RELIEF_GUARD) return t('encounterHp', 28);
  if (id === 'slag-runner') return t('encounterHp', 30);
  if (id === 'piston-colossus') return t('encounterHp', 78);
  if (state.side === 'kiln') return t(state.supplyClaimed ? 'keeperClaimed' : 'sealPassage');
  return t(state.gatePassed ? 'keeperPresent' : 'encounterHp', 33);
}

const summaryGrid = rows => `<dl class="receipt">${rows.map(([key, value]) => `<div><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
const paragraph = text => `<p>${esc(text)}</p>`;
const kicker = text => `<p class="kiln-kicker">${esc(text)}</p>`;
function exchangeReport(state, t) {
  if (barredExchange(state) || state.side === 'kiln') return [t('doorsBarred'), ...(state.forgeOutlaw ? [t('barredOutlaw')] : [])];
  if (state.phase === 'interlude') {
    if (state.forgeOutlaw) return [t('reliefReport')];
    if (state.side === 'forgehold') return [t('liberatorReport')];
    return [t('visitorReport'), t(state.commissionUsed ? 'commissionUsed' : 'visitorSmith')];
  }
  if (state.visit === 2 && state.forgeOutlaw) return [t(reliefPost(state) ? 'faceReliefGuard' : 'reliefCleared')];
  return [t(worldOutcome(state))];
}

function scene(state, vm, t) {
  if (vm.phase === 'combat') return stage(vm);
  if (vm.phase === 'brief') return `${kicker(t('twoVisits'))}${title(t('base'))}${paragraph(t('routeBrief'))}
    <nav class="world-contracts" aria-label="${esc(t('worldContracts'))}">
      <a href="./worlds.html" data-testid="worlds-link">${esc(t('worldCampaign'))}</a>
    </nav>`;
  const visit = kicker(isTrial(state) ? t('trial') : t('visitNumber', state.visit));
  if (['landing', 'exchange', 'gate', 'foundry'].includes(vm.phase)) {
    const notes = {
      landing: ['landingBody'], foundry: ['foundryBody'],
      gate: [state.supplyClaimed ? 'supplyUsed' : state.side === 'kiln' ?
        supplyEntity(state) === LOCKER ? 'lockerSupply' : 'keeperSupply' : state.gatePassed ? 'priorPassage' : 'gateBody'],
    };
    const text = vm.phase === 'exchange' ? exchangeReport(state, t) : notes[vm.phase].map(key => t(key));
    const entities = vm.targets.map(id => {
      const def = ENTITIES[id];
      return `<button type="button" class="actor kiln-entity" data-target-id="${id}" data-testid="target-${id}"
        data-presence="${state.entities[id] ?? 'present'}">${art(artSlot(def.icon, def))}
        <strong>${esc(t(def.nameKey))}</strong><small>${esc(entityAttitude(state, id, t))}</small></button>`;
    }).join('');
    return `${visit}${title(t(vm.phase))}${entities ? `<div class="kiln-entities" data-count="${vm.targets.length}">${entities}</div>` : ''}
      <div class="kiln-scene-note" ${vm.phase === 'exchange' && barredExchange(state) ? 'data-testid="doors-barred"' : ''}>${text.map(paragraph).join('')}</div>`;
  }
  if (vm.phase === 'interlude') return `${kicker(t('base'))}${title(t('interlude'))}
    <section class="kiln-world" data-testid="interlude-report"><h2>${esc(t('reportHeading'))}</h2>${summaryGrid([
      [t('gateStatus'), t(state.valveKeeper === 'present' ? 'keeperPresent' : 'keeperDefeated')], [t('colossusStatus'), t(state.colossus)],
      [t('allegiance'), t(state.side)], [t('outlawStatus'), t(state.forgeOutlaw ? 'outlaw' : 'lawful')],
    ])}<h2>${esc(t('returnHeading'))}</h2>${exchangeReport(state, t).map(paragraph).join('')}</section>`;
  if (vm.phase === 'reward') {
    if (!vm.draft) return `${title(t('spoils'))}${art(artSlot(CARGO.icon), 'kiln-cargo')}${paragraph(t('exactSpoils', state.pendingReward.gold))}`;
    const boss = state.pendingReward.origin === COLOSSUS.id;
    const relic = vm.items.find(item => item.category === 'relic');
    return `${visit}${title(t(boss ? 'bossDraft' : 'landingDraft'))}
      ${boss ? `${art(relic, 'kiln-cargo')}${paragraph(t('bossRelic', relic.name))}` : ''}
      ${paragraph(t(boss ? 'rewardBoss' : 'rewardNormal'))}`;
  }
  const r = state.receipt;
  const defeat = r.outcome === 'defeat';
  const trial = isTrial(state);
  return `${kicker(t(trial ? 'trial' : 'finalBase'))}${title(t(trial ? defeat ? 'fell' : 'trialEnded' : 'contractReceipt'))}
    ${trial || defeat ? paragraph(t(trial ? defeat ? 'defeatSummary' : 'trialSummary' : 'fullDefeat')) : ''}
    ${paragraph(t(r.worldOutcome))}${summaryGrid([
      ...(!trial ? [[t('result'), t(r.outcome)], [t('visits'), r.visits]] : []),
      [t('originClass'), worldCopy(vm.locale, getHeroClass(r.heroId))], [t('finalHp'), `${state.player.hp}/${state.player.maxHp}`],
      [t('goldLabel'), r.finalGold], [t('battles'), r.battles], [t('custody'), t(r.cargoDisposition)],
      [t('outlawStatus'), t(r.forgeOutlaw ? 'outlaw' : 'lawful')],
    ])}`;
}

function fixedButton(state, id, name, t, detail = false) {
  const result = resolveVerb(state, id, null);
  const line = forecast(t, result);
  return button(id, `${esc(name)}${detail || !result.allowed ? `<small>${esc(line)}</small>` : ''}`,
    `data-kiln-fixed="${id}" ${result.allowed ? '' : 'disabled'}`);
}

function actionArea(state, vm, t, { seed, cannotReplace, page }) {
  if (vm.phase === 'combat') return tray(vm, page, false);
  if (vm.phase === 'brief') return `<h2>${esc(t('chooseHero'))}</h2>${paragraph(t('traveler'))}
    <div class="seed-form"><label for="kiln-seed">${esc(t('runSeed'))}</label>
      <input id="kiln-seed" maxlength="128" aria-describedby="seed-hint" value="${esc(seed)}" autocomplete="off">
      <span id="seed-hint">${esc(t('randomSeed'))}</span></div>
    <div class="kiln-heroes">${listHeroClasses().map(hero => button(`embark-${hero.id}`,
      `${art(artSlot('player', hero))}<strong>${esc(worldCopy(vm.locale, hero))}</strong>
      <span>♥ ${hero.maxHp}</span>`, cannotReplace ? 'disabled' : '')).join('')}</div>`;
  if (vm.phase === 'reward') return vm.draft ? `<div class="kiln-draft">${vm.draft.map(card => button(`draft-${card.id}`,
    `${art(card)}<span><strong>${esc(card.name)}</strong><small>${esc([t('energyAmount', card.cost), card.rarityLabel, card.rules].filter(Boolean).join(' · '))}</small></span>`)).join('')}</div>
    ${button('skip-draft', esc(t('skipDraft')))}` : button('claim', esc(t('claim')));
  if (vm.phase === 'interlude') return `<div class="kiln-interlude-actions">${[
    ...(state.cargo.status === 'carried' ? ['unload', 'forfeit'] : []), 'rest', 'returnKiln',
  ].map(id => fixedButton(state, id, t(id), t, true)).join('')}</div>`;
  const exit = fixedExit(state);
  if (exit) return `${vm.cards.length || vm.verbPage ? `
    <div class="kiln-forecast" data-testid="kiln-forecast" aria-live="polite">${esc(t(idleVerbForecast(vm)))}</div>
    ${vm.verbPage ? `<div class="kiln-verb-pages" role="group" aria-label="${esc(t('verbPages'))}">
      ${['verbs', 'discovery'].map(id => button(`page-${id}`, esc(t(id)), `data-verb-page="${id}" aria-pressed="${vm.verbPage === id}"`)).join('')}</div>`
      : `<h2>${esc(t('verbs'))}</h2>`}
    <div class="kiln-verbs" data-testid="hand" ${vm.verbPage ? `data-verb-set="${vm.verbPage}"` : ''}>${vm.cards.map(card =>
      `<button type="button" data-card-id="${card.id}" data-testid="verb-${card.id}" aria-pressed="false"
        ${card.playable ? '' : `aria-disabled="true" aria-description="${esc(forecast(t, card.result))}"`}>
        ${icon(card.icon)}<strong>${esc(card.name)}</strong>${card.rules ? `<small>${esc(card.rules)}</small>` : ''}</button>`).join('')}</div>` : ''}
    ${vm.phase === 'exchange' && state.cargo.status === 'carried' ? `<div class="kiln-report" data-testid="world-report">
      ${icon('treasure')} ${esc(state.forgeOutlaw ? t('lootClaimed', ROBBERY.gold) : t('coreBought'))}</div>` : ''}
    ${fixedButton(state, exit, t(exit === 'gateExit' && state.gatePassed ? state.side === 'kiln' ? 'sealPassage' : 'showPassage' : exit), t)}`;
  return button('new-contract', esc(t('newContract')), cannotReplace ? 'disabled' : '');
}

export function kilnMarkup(state, vm, options) {
  const t = kilnTranslator(vm.locale);
  return `<header class="hud">
    <div class="hud-stats"><strong class="floor-chip">${esc(t('floorChip', state && state.location !== BASE ? 21 : 20))}</strong>
    ${state ? `<span class="health" aria-label="${esc(t('healthLabel', state.player.hp, state.player.maxHp))}">♥ ${state.player.hp}/${state.player.maxHp}</span>
    <span class="gold">${esc(t('goldShort', state.player.gold))}</span>` : esc(t('kilnContract'))}</div>
    <nav aria-label="${esc(t('worldContracts'))}"><a href="./index.html">${esc(t('classicClimb'))}</a>
    ${state ? `${button('deck', esc(t('deck')))}${button('items', `<span aria-hidden="true">◈</span> ${vm.items.length}`,
      `aria-haspopup="dialog" aria-label="${esc(t('inspectItems', vm.items.length))}"`)}` : ''}
    ${button('settings', icon('settings'), `aria-haspopup="dialog" aria-label="${esc(t('settings'))}"`)}</nav>
    ${vm.phase === 'combat' ? '<div class="forecast-dock" data-forecast-dock="hud" hidden></div>' : ''}</header>
    <main class="stage" data-testid="stage">${vm.phase === 'combat' ? '' : backdrop(state?.location ?? BASE)}
      <div class="stage-content">${scene(state, vm, t)}</div></main>
    <section class="tray kiln-tray" aria-label="${esc(t('cardTray'))}" data-testid="tray">${actionArea(state, vm, t, options)}</section>`;
}
