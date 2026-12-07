import { currentCustomEvent, currentCustomNode, customCache, customDraft, customMap, customQuotes, customStock,
  resolveCustomDiscovery, resolveCustomOp } from '../engine/custom-run.js';
import { composePacks, resolveFloorCard } from '../engine/floor-pack-deal.js';
import { CUSTOM_SELECTABLE_PACK_IDS, floorCardPack } from '../worlds/floor-card-packs.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { ERA_ROW_FIXTURES } from '../worlds/era-rules.js';
import { art, cardTile, esc, icon } from './components/primitives.js';
import { stage, tray } from './components/screens.js';
import { portalTranslator } from './portal-copy.js';
import { portalMarkup } from './portal-view.js';
import { customCustodyMicro, customTranslator } from './custom-copy.js';
import { countLine, floorPackButton, packCounts, packTitle, sourceBadge } from './floor-pack-view.js';
import { artSlot } from './viewmodel.js';
import { labTranslator } from './lab-copy.js';
import { labBattleModel, labConfigText, labDrawer, labEndCue, labFormatting, labStage, labTray } from './lab-view.js';
import { choiceSteps, cardPrinter, effectsText, eraBattleModel, eraCardCatalog, eraPickerOptions, itemView } from './worlds-era-view.js';
import { eraText, eraStory } from './worlds-era-story.js';
import { backdrop, button, heading, inspectorZone, worldsHud } from './worlds-view.js';

const p = value => `<p>${esc(value)}</p>`;
const nav = (...items) => `<nav class="worlds-fixed era-nav">${items.join('')}</nav>`;
const icons = { normal: 'combat', elite: 'elite', endpoint: 'boss', shop: 'shop', rest: 'rest', attack: 'attack',
  talk: 'talk', observe: 'observe', deliver: 'treasure', heal: 'rest', upgrade: 'anvil', back: 'advance' };
const defaultPack = 'f21-3';
const setupPacks = [defaultPack, ...CUSTOM_SELECTABLE_PACK_IDS.filter(id => id !== defaultPack)];
const eventChoice = (state, id) => currentCustomEvent(state)?.choices.find(choice => choice.id === id);
export const customPicker = (state, locale, verb, entity, selection) => eraPickerOptions(state, locale, verb, entity, selection, {
  ...labFormatting(state, locale), findChoice: eventChoice,
  resolve: (s, id, target, pick) => resolveCustomOp(s, id === 'rest' ? ['rest', pick] : ['choice', id, target, pick]),
});

export function setupSummary(ids, locale) {
  const t = customTranslator(locale);
  const counts = packCounts(ids.length > 1 ? composePacks(ids) : floorCardPack(ids[0]));
  return { counts: countLine(counts, locale), refusal: counts[0] ? '' : t(ids.length ? 'needCombat' : 'needPack') };
}
export function customSetup(locale, { ids, hero, seed, panel, state, failed, lab, drawerOpen }) {
  const t = customTranslator(locale), pt = portalTranslator(locale), lt = labTranslator(locale);
  const summary = setupSummary(ids, locale);
  const labSummary = state?.lab && button('lab-summary', esc(lt(panel === 'resume' ? 'summary' : 'lastSummary')), 'aria-haspopup="dialog"');
  const body = `${panel === 'resume' ? `<section class="portal-resume">${p(pt('savedExpedition', t(state.heroId), state.scene.r))}
      ${state.lab ? p(`${pt('seed')}: ${state.seed} · ${pt('floorPacks')}: ${state.packIds.map(id => packTitle(floorCardPack(id), locale)).join(' / ')}`) +
        p(labConfigText(state.lab, locale)) : ''}
      ${button('resume-custom', esc(pt('resumeExpedition')))}${labSummary || ''}</section>` :
      labSummary ? `<section class="portal-resume">${labSummary}</section>` : ''}
    ${panel === 'recovery' && !failed ? p(t('corrupt')) : ''}
    <section class="portal-custom-form"><h2>${esc(pt('configureExpedition'))}</h2>
      <div class="custom-fields"><label>${esc(pt('hero'))}<select id="custom-hero">
        ${['warrior', 'rogue'].map(id => `<option value="${id}" ${hero === id ? 'selected' : ''}>${esc(t(id))}</option>`).join('')}
        </select></label><label>${esc(pt('seed'))}<input id="custom-seed" maxlength="128" value="${esc(seed)}" autocomplete="off"></label></div>
      ${labDrawer(lab, locale, drawerOpen)}
      <div class="portal-pack-heading"><h3>${esc(pt('floorPacks'))}</h3>${floorPackButton(locale)}</div>
      <div class="custom-pack-list">${setupPacks.map(id => {
        const pack = floorCardPack(id);
        return `${id === 'f22-1' ? `<p class="custom-marsh-note">${esc(t('marshShared'))}</p>` : ''}
          ${button(`pack-${id}`, `<strong>${sourceBadge(id)} <span>${esc(packTitle(pack, locale))}</span></strong>
          ${id === 'f21-0' ? `<small aria-label="${esc(`${countLine(packCounts(pack), locale)} · ${t('peacefulEvents')}`)}">0 / 0 / 4 / 0 · ${esc(t('peacefulEvents'))}</small>` :
            `<small>${esc(countLine(packCounts(pack), locale))}</small>`}`,
          `data-pack="${id}" aria-pressed="${ids.includes(id)}"`)}`;
      }).join('')}</div>
    </section>`;
  const footer = `<div class="portal-custom-summary" data-testid="setup-footer">
    <div><strong>${esc(pt('availableCards'))}</strong><p data-testid="available-counts">${esc(summary.counts)}</p></div>
    ${p(pt('runSize'))}<p id="setup-refusal" data-testid="setup-refusal" role="status">${esc(summary.refusal)}</p>
    ${button('start-custom', esc(lab.mechanicIds.length ? lt('start') : pt('startExpedition')),
      `aria-describedby="setup-refusal" ${failed || summary.refusal ? 'disabled' : ''}`)}</div>`;
  return portalMarkup({ activeSection: 'sandbox', locale, body, footer });
}

export function deliveryText(state, t) {
  const { sourceWorld, deliver } = customQuotes(state);
  return t('delivery', t(sourceWorld), t(deliver.itemId), t('goldShort', deliver.price), t('goldShort', deliver.gold));
}
export function customForecast(state, locale, op, result = resolveCustomOp(state, op)) {
  const t = customTranslator(locale);
  if (!result.allowed) return [t(result.reasonKey)];
  const { bargain, attack, upgrade, heal, quote } = result.params;
  if (bargain) return effectsText(state, locale, bargain.forecast, eventChoice(state, op[1]), true, labFormatting(state, locale));
  if (attack) return [attack.quote ? t('duelQuote', attack.encounter.enemies[0].maxHp) :
    `${t('encounterSize', attack.encounter.enemies.length)} · ${t('rosterHp', attack.encounter.enemies.map(def => def.maxHp).join(' + '))}`,
    attack.ally ? `${t('allyBattle')} · ${eraText(attack.ally.assistName, locale)}` : t('noAlly'),
    ...effectsText(state, locale, attack.forecast ?? [], undefined, true, labFormatting(state, locale))];
  if (quote) return [t('deliverQuote', t(quote.itemId), t('goldShort', quote.gold))];
  if (heal != null) return [t('healed', heal)];
  if (upgrade) return state.lab ? effectsText(state, locale, [{ type: 'upgrade', cards: [upgrade] }], undefined, true,
    labFormatting(state, locale)) : [t('upgrade')];
  return [];
}

export function customModel(state, locale, group) {
  if (!state) return { locale, phase: 'setup', band: 'custom-setup', palette: 'base', cards: [], entities: [] };
  const t = customTranslator(locale);
  const { scene } = state;
  const { kind, combat } = scene;
  const node = currentCustomNode(state), card = node?.card;
  const world = card?.sourceWorld ?? customQuotes(state).sourceWorld;
  const event = currentCustomEvent(state);
  const battleEvent = combat && card?.kind === 'event' ? resolveFloorCard(card) : null;
  const assistDef = combat?.cards.find(def => def.id.startsWith('assist-'));
  const ally = assistDef && { ...battleEvent.cast.find(person => assistDef.id === `assist-${battleEvent.id}-${person.id}`), assistDef };
  const formatting = labFormatting(state, locale);
  const defs = [...new Map([...eraCardCatalog(state, formatting.extraCards), ...(combat?.cards ?? [])].map(def => [def.id, def])).values()];
  const { print, zone } = cardPrinter(state, locale, defs, ally, formatting);
  const pileZones = combat ? ['drawPile', 'discardPile', 'exhaustPile'].map(id => zone(id, combat[id])) : [];
  const item = id => itemView(id, locale, defs);
  const phase = combat ? 'combat' : kind;
  const room = ['event', 'shop', 'rest', 'endpoint'].includes(kind);
  const band = combat ? 'combat' : room ? 'climb-node' : `custom-${phase}`;
  const vm = { locale, phase, band, world, palette: world, event, node, card, item, print,
    floor: world === 'kiln' ? 21 : 22, maxHp: state.maxHP, cards: [], entities: [],
    inspectorZones: [zone('run', state.deck), inspectorZone('items', state.items.map(item), t('items')), ...pileZones] };
  if (combat) return (state.lab ? labBattleModel : eraBattleModel)(state, vm, { battleEvent, defs, pileZones });
  if (!room) return vm;
  const targets = event ? [...event.cast.map(person => ({ ...person, entityKind: 'character' })),
    ...event.fixtures.map(prop => ({ ...prop, entityKind: 'object' }))] : kind === 'endpoint' ? EXPEDITION_WORLDS[world].endpoint.targets : [ERA_ROW_FIXTURES[kind]];
  vm.entities = targets.map(entity => ({ ...entity,
    name: eraText(entity.name, locale) ?? t(({ 'shop-counter': 'shopCounter', 'rest-bench': 'restBench' })[entity.id] ?? entity.id),
    ...artSlot(entity.icon ?? (entity.entityKind === 'character' ? 'player' : 'observe'), entity) }));
  vm.title = eraText(event?.title, locale) ?? t(kind);
  vm.paragraphs = eraStory(state, vm);
  const fixed = (id, name, data = {}) => ({ id, name, type: 'command', direct: true, playable: true,
    rules: '', keywords: [], ...artSlot(icons[id] ?? 'blessing'), ...data });
  const targeted = (id, entityKind, name = t(id), micro = '') => {
    const targetIds = vm.entities.filter(entity => entity.entityKind === entityKind).map(entity => entity.id);
    const resolve = target => ['talk', 'observe'].includes(id) ? resolveCustomDiscovery(state, id, target) : resolveCustomOp(state, ['attack', target]);
    const legalTargets = targetIds.filter(target => resolve(target).allowed);
    return { ...fixed(id, name, { direct: false }), verb: id, targetIds, legalTargets, micro, explicitTarget: true,
      playable: Boolean(legalTargets.length), disabledReason: !legalTargets.length && targetIds.length ? t(resolve(targetIds[0]).reasonKey) : '' };
  };
  const discovery = [targeted('talk', 'character'), targeted('observe', 'object')].filter(card => card.targetIds.length);
  if (event) {
    const decisions = event.choices.filter(choice => choice.id !== 'pass').map(choice => {
      const target = choice.target ?? null;
      const op = ['choice', choice.id, target, null];
      const needsPicker = choiceSteps(state, choice.id, null, eventChoice).length > 0;
      const result = needsPicker ? customPicker(state, locale, choice.id, target, null) : resolveCustomOp(state, op);
      const playable = needsPicker ? result.options.length > 0 : result.allowed;
      const forecast = playable && !needsPicker ? customForecast(state, locale, op, result) : [];
      const custody = customCustodyMicro(locale, choice.id);
      return fixed(choice.id, eraText(choice.label ?? choice.name, locale) ?? choice.id, { op, playable, forecast, custody,
        micro: custody ?? forecast[0], picker: needsPicker && { verb: choice.id, entity: target },
        disabledReason: playable ? '' : needsPicker ? result.reason : t(result.reasonKey) });
    });
    const main = [...discovery, ...(card.site === 'peaceful' ? [] : [targeted('attack', 'character')])];
    vm.cards = decisions.length + main.length <= 5 ? [...decisions, ...main] : group ?
      [fixed('back', t('back'), { group: false }), ...decisions] : [fixed('event-choices', t('eventDecision'), { group: true }), ...main];
  } else if (kind === 'rest') {
    vm.cards = [fixed('heal', t('heal'), { op: ['rest', null], micro: t('healed', resolveCustomOp(state, ['rest', null]).params.heal) }),
      fixed('upgrade', t('upgrade'), { picker: { verb: 'rest', entity: null }, playable: customPicker(state, locale, 'rest', null, null).options.length > 0 }), ...discovery];
  } else if (kind === 'endpoint') {
    const { duel, deliver } = customQuotes(state), op = ['deliver'];
    const result = resolveCustomOp(state, op);
    vm.cards = [targeted('attack', 'character', t('duelQuote', duel.hp)), fixed('deliver', t('deliver'), { op, playable: result.allowed,
      micro: t('goldShort', deliver.gold), disabledReason: !result.allowed && t(result.reasonKey) }), ...discovery];
    vm.paragraphs.push(t('duelQuote', duel.hp), t('deliverQuote', t(deliver.itemId), t('goldShort', deliver.gold)));
    if (!state.items.includes(deliver.itemId)) vm.paragraphs.push(t('missingGood', t(deliver.itemId)));
  } else vm.cards = discovery;
  return vm;
}

function routeMarkup(state, t) {
  return `<ol class="climb-route" aria-label="${esc(t('climbMap'))}">${customMap(state).rows.map((row, i) => `<li data-row="${i + 1}">
    <span>${i + 1}</span>${row.map(({ r, col, id, type }) => {
      const status = r === state.scene.r ? 'reachable' : r > state.scene.r ? 'locked' : state.route.includes(id) ? 'cleared' : 'closed';
      const name = t(type === 'event' ? 'mystery' : type);
      return button(`node-${r}-${col}`, type === 'event' ? '?' : `${icon(icons[type])} ${esc(name)}`,
        `data-node-type="${type}" data-node-status="${status}" data-row-pick="${r}" data-col="${col}"
        aria-label="${esc(`${t('climbRow', r)} · ${name} · ${t(`${status}Node`)}`)}" ${status === 'reachable' ? '' : 'disabled'}`);
    }).join('')}</li>`).join('')}</ol>`;
}

export function customMarkup(state, vm, { page, narrative }) {
  const { locale, phase } = vm, t = customTranslator(locale);
  const hud = worldsHud(state, vm, t);
  const badge = sourceBadge(vm.card?.sourcePackId);
  const arrival = `<div class="climb-arrival worlds-arrival" data-testid="worlds-arrival"><span>${esc(t('climbRow', state.scene.r))}</span>
    <span>${vm.card?.site === 'peaceful' ? `<strong class="custom-peaceful">${esc(t('peaceful'))}</strong> ` : ''}${badge}</span></div>`;
  const block = (body, cls = '') => `<main class="stage ${cls}" data-testid="stage">${art(backdrop(vm.world), 'backdrop')}${body}</main>`;
  const forecast = (line = '') => `<div class="worlds-forecast" data-testid="worlds-forecast">
    <div data-forecast-lane="narrative">${esc(narrative)}</div><div data-forecast-lane="mechanics">${esc(line)}</div>${labEndCue(vm)}</div>`;
  const hand = (cards, draft = false) => `<div class="hand worlds-hand" data-testid="hand" data-count="${cards.length}" style="--wide-columns:${Math.max(cards.length, 1)}"><div class="card-row">${cards.map(card => {
    const tile = cardTile(card, { locale, lod: draft ? 'draft' : undefined, microOnly: !draft });
    const direct = card.custody ? 'data-custody data-control=' : 'data-control=';
    return card.direct ? tile.replace('data-card-id=', direct).replace(' aria-pressed="false"', '') : tile;
  }).join('')}</div></div>`;
  if (phase === 'combat') return `${hud}${arrival}<main class="stage" data-testid="stage"><div class="stage-content">${state.lab ? labStage(vm) : stage(vm)}</div></main>
    ${forecast(t('aimTarget'))}<section class="tray worlds-tray custom-combat-tray" data-testid="tray" aria-label="${esc(t('cardTray'))}">${state.lab ? labTray(vm, page) : tray(vm, page, true)}</section>`;
  if (phase === 'map') return `${hud}${block(`<div class="climb-map-heading">${heading(t('climbMap'))}${p(deliveryText(state, t))}${narrative ? p(narrative) : ''}</div>${routeMarkup(state, t)}`)}${nav(floorPackButton(locale))}`;
  if (phase === 'reward') {
    const cache = customCache(state);
    if (cache.length) return `${hud}${arrival}${block(`<div class="stage-content custom-cache">${heading(t('cacheTitle'))}${p(t('cacheHint'))}
      ${cache.map(id => { const view = vm.item(id); return button(`cache-${id}`, `${art(view)}<span><strong>${esc(view.name)}</strong>
        <small>${esc(view.scopeLabel)}</small><span>${esc(view.description || view.hooks.flatMap(h => h.effects).join(' · '))}</span></span>`); }).join('')}</div>`)}
      ${nav(button('skip-cache', esc(t('skipCache'))), floorPackButton(locale))}`;
    return `${hud}${arrival}${block(`<div class="stage-content">${heading(t('draftTitle'))}${p(t('draftHint'))}</div>`)}
      ${hand(customDraft(state).map(id => ({ ...vm.print({ id: `draft-${id}`, cardId: id }), direct: true, playable: true })), true)}
      ${nav(button('skip-draft', esc(t('skipDraft'))), floorPackButton(locale))}`;
  }
  const stock = phase === 'shop' ? `<ul class="custom-stock">${customStock(state).map(offer => {
    const { id, slot, sold, price, kind } = offer;
    const view = id && (kind === 'card' ? vm.print({ id, cardId: id }) : vm.item(id));
    const allowed = resolveCustomOp(state, ['buy', slot]).allowed;
    return `<li>${button(`buy-${slot}`, `<strong>${esc(view?.name ?? t('emptyStockSlot'))}${view?.labId ? ` <span class="lab-shop-cost">${esc(t('energyAmount', view.cost))}</span>` : ''}</strong><span>${esc(sold ? t('soldStockSlot') : price != null ? t('goldShort', price) : '')}</span>
      ${view && !sold ? `<small>${esc(view.rules || view.description || view.hooks?.flatMap(h => h.effects).join(' · '))}</small>` : ''}`, `data-stock-slot="${slot}" ${allowed ? '' : 'disabled'}`)}</li>`;
  }).join('')}</ul>` : '';
  return `${hud}${arrival}${block(`<div class="climb-story-heading">${heading(vm.title)}${button('read-story', icon('observe'), `aria-label="${esc(t('readStory'))}" aria-haspopup="dialog"`)}</div>
      <div class="climb-story" tabindex="0" role="region" aria-label="${esc(t('storyRegion'))}">${phase === 'shop' ? p(deliveryText(state, t)) : vm.paragraphs.map(p).join('')}${stock}</div>
      <div class="worlds-targets" style="--targets:${vm.entities.length}">${vm.entities.map(entity => `<button type="button" class="actor worlds-target" data-target-id="${esc(entity.id)}" data-testid="target-${esc(entity.id)}">
        ${art(entity)}<span><strong>${esc(entity.name)}</strong><small>${esc(t(entity.entityKind))}</small></span></button>`).join('')}</div>`, 'climb-story-stage')}
    ${forecast(t('gesture'))}${hand(vm.cards)}${nav(phase !== 'endpoint' ? button('pass', esc(t('pass'))) : '', floorPackButton(locale))}`;
}
