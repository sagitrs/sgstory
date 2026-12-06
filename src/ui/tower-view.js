import { getEnemyIntent, resolveCardDefinition } from '../engine/effects.js';
import { inspectTowerPlay, resolveTowerCardDef } from '../engine/tower-combat.js';
import { currentTowerEvent, currentTowerNode, hasTowerKilnSenateSeat, previewTowerPlay,
  quoteReturn, resolveTowerVerb, towerCommissionPacks, towerDestinations, towerDistrictSlots, towerDraft,
  towerEmbarkRoute, towerMap, towerQuotes, towerReachable, towerStock } from '../engine/tower-run.js';
import { eraNodesAt } from '../engine/world-era-map.js';
import { ERA_EVENTS, ERA_ROW_FIXTURES, eraPeacefulSite } from '../worlds/era-rules.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { floorCardPack } from '../worlds/floor-card-packs.js';
import { FREQUENCY_JAM } from '../worlds/era-items.js';
import { ACTIVE_KEEPSAKES, HAMLET_BUILDINGS, HAMLET_TRACKS, isTrainingCard, upgradeRequirementHint } from '../worlds/hamlet-rules.js';
import { classifyTowerCard, classifyTowerRelic, isMasterworkCard, isTowerCardUpgradable, TOWER_DEPTHS,
  towerCardDefinition, towerRelicDefinition } from '../worlds/tower-catalog.js';
import { masterworkLoanFace, TOWER_CARDS, TOWER_CURSES, TOWER_STATUSES } from '../worlds/tower-keywords.js';
import { getHeroClass } from '../worlds/heroes.js';
import { art, cardTile, esc, icon } from './components/primitives.js';
import { stage, tray } from './components/screens.js';
import { packTitle, sourceBadge } from './floor-pack-view.js';
import { hamletLocale, trackEffect } from './hamlet-copy.js';
import { hamletMarkup, hamletScene, principalMax, toggleLoadout } from './hamlet-view.js';
import { label, translateReason, worldCopy } from './i18n.js';
import { towerTranslator } from './tower-copy.js';
import { artSlot, cardView, enemyIntentView, formatCardRules, inspectorModifier, smithDiff, statusesOf } from './viewmodel.js';
import { eraRating } from './worlds-era-copy.js';
import { eraEventOnNode, eraStory, eraText, storyParagraphs } from './worlds-era-story.js';
import { cardPrinter, choiceSteps, effectsText, eraCardCatalog, eraCombatPreview, itemView } from './worlds-era-view.js';
import { backdrop, button, heading, inspectorZone, worldsHud } from './worlds-view.js';

const p = text => `<p>${esc(text)}</p>`;
const cap = (base, id) => HAMLET_TRACKS[id].levels[base.tracks[id]];
const byId = (list, id) => list.find(item => item.id === id);
const nav = (...items) => `<nav class="worlds-fixed era-nav">${items.filter(Boolean).join('')}</nav>`;
const fixed = (id, name, verb, entity = null, disabled = false) => button(id, esc(name),
  `data-world-fixed="${verb}"${entity == null ? '' : ` data-era-entity="${esc(entity)}"`}${disabled ? ' disabled' : ''}`);
const panel = (title, body, key) => `<section class="hamlet-panel"${key ? ` data-${key}` : ''}><h3>${esc(title)}</h3>${body}</section>`;
const floors = { kiln: 21, marsh: 22 };
const glyphs = { normal: 'combat', elite: 'elite', shop: 'shop', rest: 'rest', endpoint: 'boss', talk: 'talk',
  observe: 'observe', attack: 'combat', deliver: 'treasure', heal: 'rest', upgrade: 'anvil', back: 'advance',
  goods: 'treasure', cards: 'skill', relics: 'relic' };

const groupsOfCards = cards => {
  const stacks = new Map();
  for (const card of cards) {
    const key = `${card.cardId}:${card.upgraded}`;
    if (!stacks.has(key)) stacks.set(key, []);
    stacks.get(key).push(card);
  }
  return [...stacks.values()];
};
const row = (title, detail, action = '') => `<div class="hamlet-row"><strong>${esc(title)}</strong>${action}${detail ? `<small>${esc(detail)}</small>` : ''}</div>`;
const cardName = (vm, card) => vm.print(card).name;
const relicDetail = item => [item.scopeLabel, item.description, ...item.hooks.flatMap(hook => hook.effects)].filter(Boolean).join(' · ');

export function towerVaultMarkup(state, vm) {
  const { base } = state, { locale, print, item } = vm, t = towerTranslator(locale);
  const salvage = (kind, id) => {
    const { gold } = resolveTowerVerb(state, `salvage-${kind}`, id).params?.camp ?? {};
    return gold ? fixed(`hamlet-salvage-${id}`, `${t('salvage')} ${gold}G`, `salvage-${kind}`, id) : '';
  };
  const relicRow = id => row(item(id).name, relicHint(base, id, locale) || relicDetail(item(id)), salvage('relic', id));
  const ordinary = base.vaultRelics.filter(id => classifyTowerRelic(id).kind === 'ordinary');
  const rare = base.vaultRelics.filter(id => classifyTowerRelic(id).storyRare);
  const jam = base.linkedJamId && { id: base.linkedJamId, cardId: FREQUENCY_JAM.id, upgraded: false };
  return Object.entries({ vaultCards: groupsOfCards(base.vaultCards).map(([card, ...rest]) => row(
    `${print(card).name}${rest.length ? ` ×${rest.length + 1}` : ''}`,
    cardHint(base, card, locale) || print(card).rules, salvage('card', card.id))),
  vaultRelics: ordinary.map(relicRow), storyRares: rare.map(relicRow),
  keepsakes: base.keepsakes.map(id => row(item(id).name, relicDetail(item(id)))),
  curses: [...base.curses, ...(jam ? [jam] : [])].map(card => row(print(card).name, print(card).micro)),
  }).map(([key, items]) => panel(t(key), items.join('') || p(t('emptyVault')), `vault-group="${key}"`)).join('');
}

function field(group, id, name, detail, checked, disabled = false, { radio = false, highlight = false } = {}) {
  return `<label class="hamlet-field"${highlight ? ' data-qualifies' : ''}${disabled ? ' data-unavailable' : ''}>
    <input type="${radio ? 'radio' : 'checkbox'}" name="${group}" value="${esc(id)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}>
    <span><strong>${esc(name)}</strong>${detail ? `<small>${esc(detail)}</small>` : ''}</span></label>`;
}

export function towerLoadoutMarkup(state, vm, route, confirm = false) {
  const { base } = state, { locale, print, item } = vm, t = towerTranslator(locale);
  const { kind, id, loadout } = route;
  const { upgradedStarterIds, vaultCardIds, relicIds, activeKeepsake, principal } = loadout;
  const validation = embarkQuote(state, route);
  const join = names => names.join(locale === 'zh' ? '、' : ', ');
  const summary = `<div class="hamlet-manifest"><strong>${esc(destinationLabel(state, kind, id, locale))}</strong>
    <span class="hamlet-route-label">${esc(t(kind))}</span>
    <div class="hamlet-slots"><span>${esc(t('cardSlots', base.core.length, upgradedStarterIds.length + vaultCardIds.length, cap(base, 'card-case')))}</span>
      <span>${esc(t('relicSlots', relicIds.length, cap(base, 'rack')))}</span></div>
    ${p(`${t('keepsakes')}: ${join(base.keepsakes.map(id => item(id).name)) || t('none')} · ${t('active')}: ${activeKeepsake ? item(activeKeepsake).name : t('none')}`)}
    ${base.linkedJamId ? p(t('jamNotice')) : ''}</div>`;
  const masterwork = base.vaultCards.find(card => isMasterworkCard(card.cardId) && vaultCardIds.includes(card.id));
  const face = masterwork && masterworkLoanFace(masterwork, base.tracks.instruction);
  const branches = validation.params?.firstClearBranches;
  const viability = needsVaultPick(validation) ? p(t('vaultPick')) : '';
  if (confirm) return summary + viability + p(t('principalQuote', principal, base.treasury - principal)) +
    (face ? p(`${print(masterwork).name} · ${t('outboundRank', face.forgeRank)}`) : '') +
    (branches ? branchOffer(t, branches, locale) : '');
  const pick = (key, id, name, detail, radio = false) => {
    const selected = radio ? (activeKeepsake ?? '') === id : loadout[key].includes(id);
    const test = embarkQuote(state, { ...route, loadout: toggleLoadout(loadout, key, id) });
    return field(key, id, name, detail, selected, !selected && !test.allowed && !needsVaultPick(test),
      { radio, highlight: needsVaultPick(validation) && test.allowed });
  };
  const pickedCards = base.vaultCards.filter(card => vaultCardIds.includes(card.id));
  const rareCards = pickedCards.filter(card => print(card).displayRarity === 'rare').length;
  const relicTiers = relicIds.map(classifyTowerRelic);
  const starters = base.core.filter(card => card.upgraded);
  const actives = ACTIVE_KEEPSAKES.filter(id => base.keepsakes.includes(id));
  return `${summary}${viability}<label class="hamlet-principal">${esc(t('principal'))}
    <input type="number" id="hamlet-principal" min="0" max="${principalMax(state)}" step="1" value="${principal}" inputmode="numeric">
    <small>0–${principalMax(state)}G</small></label>
    ${starters.length ? panel(t('starterPlus'), p(t('starterOpt')) + starters.map(card =>
      pick('upgradedStarterIds', card.id, print(card).name, unlockHint(base, 'card', card, locale))).join('')) : ''}
    ${base.vaultCards.length ? panel(t('vaultCards'), base.vaultCards.map(card => {
      const face = print(card), rareCount = rareCards + Number(face.displayRarity === 'rare' && !vaultCardIds.includes(card.id));
      return pick('vaultCardIds', card.id, face.name, cardHint(base, card, locale, { rareCount }) || face.rules);
    }).join('')) : ''}
    ${base.vaultRelics.length ? panel(t('relics'), base.vaultRelics.map(id => {
      const tiers = relicIds.includes(id) ? relicTiers : [...relicTiers, classifyTowerRelic(id)];
      return pick('relicIds', id, item(id).name, relicHint(base, id, locale, {
        uncommonCount: tiers.filter(r => r.rarity === 'uncommon').length, rareCount: tiers.filter(r => r.rarity === 'rare').length,
      }) || item(id).scopeLabel);
    }).join('')) : ''}
    ${actives.length ? panel(t('active'), [pick('activeKeepsake', '', t('none'), '', true), ...actives.map(id =>
      pick('activeKeepsake', id, item(id).name, relicDetail(item(id)), true))].join('')) : ''}`;
}

export function towerRecallSheet(state, vm, picks = {}) {
  const { locale, item, print } = vm, t = towerTranslator(locale);
  const { scene, earnedLeft, deck } = state.activeLeg;
  const quote = quoteReturn(state, undefined, { finalDraftCardId: picks.finalDraftCardId ?? null });
  const { reason, keepCap, eligibleSpoils } = quote;
  const clear = scene.kind === 'clear', peaceful = reason === 'peaceful-return';
  const normalDraft = scene.kind === 'reward';
  const nameOf = spoil => spoil.kind === 'relic' ? item(spoil.relicId).name : spoil.card ? cardName(vm, spoil.card) :
    spoil.forgeRankDelta ? `${cardName(vm, byId(deck, spoil.instanceId))} · ${t('forgeGain', spoil.forgeRankDelta)}` :
    cardName(vm, { ...byId(deck, spoil.instanceId), upgraded: true });
  const optional = (title, key, ids, name) => ids.length ? panel(t(title),
    field(key, '', t('none'), '', !picks[key], false, { radio: true }) + ids.map(id =>
      field(key, id, name(id), '', picks[key] === id, false, { radio: true })).join('')) : '';
  const kept = picks.keptIds ?? [];
  return { title: t(clear ? 'finishReturn' : 'recallTitle'), label: t(normalDraft ? 'skipRecall' : clear || peaceful ? 'finishReturn' : 'recall'), normalDraft, quote,
    body: `<div class="hamlet-manifest">${p(t(clear ? 'clearReturn' : peaceful ? 'peacefulReturn' : 'principalReturn', quote.principalReturned))}
      ${clear || peaceful ? p(t('principalReturn', quote.principalReturned)) : ''}
      ${p(t('earnedReturn', earnedLeft, quote.earnedReturned - quote.firstKilnPay))}
      ${quote.firstKilnPay ? p(t(state.kilnMode === 'tower' ? 'firstPayBanked' : 'firstUnlock', `${quote.firstKilnPay}G`)) : ''}${p(t('returnHP', quote.hpBeforeAid, quote.hpAfterAid))}</div>
      ${reason === 'emergency-recall' ? p(t('emergency')) : ''}
      ${!clear && !peaceful ? quote.d < 2 ? p(t('earlyReturn')) : !keepCap || !eligibleSpoils.length ? p(t('noSpoils')) : '' : ''}
      ${!clear && !peaceful && keepCap && eligibleSpoils.length ? panel(t('keepChoice', keepCap), eligibleSpoils.map(spoil =>
        field('keptIds', spoil.id, nameOf(spoil), '', kept.includes(spoil.id), kept.length >= keepCap && !kept.includes(spoil.id))).join('')) : ''}
      ${quote.autoVaultedStoryRares.length ? p(`${t('guaranteed')}: ${quote.autoVaultedStoryRares.map(id => item(id).name).join(', ')}`) : ''}
      ${clear ? optional('clearDraft', 'finalDraftCardId', quote.draft, id => print({ id, cardId: id }).name) +
        optional('clearRelic', 'commissionRelicId', quote.commissionRelics, id => `${item(id).name} · ${item(id).scopeLabel}`) : ''}` };
}

function findChoice(state, verb) { return currentTowerEvent(state)?.choices.find(choice => choice.id === verb); }
export function towerForecast(state, vm, verb, result) {
  const { locale, item, print } = vm, t = towerTranslator(locale);
  if (!result.allowed) return [reasonText(result, t)];
  if (result.readOnly) return [t(verb === 'talk' ? 'talkForecast' : 'observeForecast')];
  const { camp, attack, bargain, warning, offer, freight, quote, service, upgrade, heal } = result.params;
  if (camp?.kind === 'salvage') {
    const name = camp.itemKind === 'relic' ? item(camp.id).name : print(byId(state.base.vaultCards, camp.id)).name;
    return [t('salvageQuote', name, camp.gold, camp.treasuryAfter)];
  }
  if (camp?.kind === 'aid') return [t('aidQuote', camp.heal, camp.cost, camp.treasuryAfter)];
  if (camp?.kind === 'upgrade') return [t('trackQuote', camp.cost,
    `${HAMLET_TRACKS[camp.trackId].name[hamletLocale(locale)]}: ${trackEffect(camp.trackId, camp.fromLevel, locale)} → ${trackEffect(camp.trackId, camp.toLevel, locale)}`, camp.treasuryAfter)];
  const leg = state.activeLeg;
  const endpoint = direction => endpointForecast(state, vm, direction, result.params.nextStop);
  if (attack) return [`${t('encounterSize', attack.encounter.enemies.length)} · ${t('rosterHp', attack.encounter.enemies.map(def => def.maxHp).join(' + '))}`,
    attack.ally ? `${t('allyBattle')} · ${eraText(attack.ally.assistName, locale)}` : t('noAlly'),
    ...(attack.quote ? endpoint(-1) : towerEffectsText(vm, attack.forecast)), t('carryCap', leg.hp)];
  if (freight) return [t('buyExact', t(freight), t('goldShort', quote.freight))];
  if (verb === 'deliver') return [delivery(t, quote), ...endpoint(1)];
  if (offer) {
    const name = offer.kind === 'card' ? print({ id: offer.id, cardId: offer.id }) : item(offer.id);
    return [t('buyExact', name.name, t('goldShort', offer.price)), name.rules || relicDetail(name)].filter(Boolean);
  }
  if (bargain) return [warning && t('closesAddress', item(warning.closesAddressWith).name),
    ...towerEffectsText(vm, bargain.forecast, findChoice(state, verb))].filter(Boolean);
  if (service) return [`−${t('goldShort', service.cost)} · ${t('healed', service.heal)}`];
  if (upgrade) return [upgradeDetail(vm, byId(leg.deck, upgrade)), t('healed', heal)];
  return heal != null ? [t('healed', heal)] : [t('farewell')];
}
const delivery = (t, quote) => quote.freight ? t('freightTotal', t(quote.itemId), t('goldShort', quote.freight), t('goldShort', quote.gold), t('goldShort', quote.total)) :
  t('deliverQuote', t(quote.itemId), t('goldShort', quote.gold));

function routeOf(state) {
  const leg = state.activeLeg;
  return leg?.routeKind === 'commission' ? state.openCommission : state.chronicleLedger.routes[leg?.routeKey];
}
export function towerPackInfo(state) {
  const id = state.activeLeg?.packId;
  if (!id) return { ids: towerDestinations(state).map(destination => towerEmbarkRoute(state, destination).sourcePackId) };
  const layout = floorCardPack(id).layout, route = routeOf(state);
  if (layout !== 'climb11') return { ids: [id], services: layout === 'district4' ? towerDistrictSlots(state).filter(slot => !slot.used).length :
    Number(!Object.hasOwn(state.chronicleLedger.services, state.activeLeg.world)) };
  const last = route?.rows.at(-1);
  return { ids: [id], from: state.activeLeg.transit ? 11 : last ? last.r + Number(last.done || state.activeLeg.scene.kind === 'reward') : 1 };
}

export function towerOutcome(state) {
  const leg = state.activeLeg;
  if (!leg || leg.routeKind !== 'chronicle') return null;
  const { kind, address } = leg.scene;
  const last = routeOf(state)?.rows.at(-1);
  const event = kind === 'district' && address ? currentTowerEvent(state) : kind === 'map' && last && [3, 6].includes(last.r) ?
    eraEventOnNode(eraNodesAt(state.seed, leg.world, floorCardPack(leg.packId).star, last.r)[last.col]) : null;
  if (!event) return null;
  const [op, id] = (kind === 'district' ? state.districtUses[address] : last.receipt) ?? [];
  const key = op === 'event' ? byId(event.choices, id)?.outcomeKey ?? id : op === 'event-win' ? byId(event.cast, id)?.victoryOutcomeKey : op;
  const text = event.outcomes?.[key]?.text;
  return text ? { event, text } : null;
}

function handFor(state, vm, subhand) {
  const { node, event, service, locale, entities, print, item } = vm, t = towerTranslator(locale);
  const { scene, peaceful, routeFreight } = state.activeLeg;
  const card = (id, name, extra = {}) => ({ id, name, direct: true, playable: true, type: 'command', rules: '', keywords: [],
    ...artSlot(glyphs[id] ?? 'blessing'), ...extra });
  const describe = (id, name, verb, entityId = null, extra = {}, picker = false) => {
    const result = picker ? towerPicker(state, locale, verb, entityId) : resolveTowerVerb(state, verb, entityId);
    const playable = picker ? !!result.options.length : result.allowed;
    return card(id, name, { playable, disabledReason: !playable && (picker ? result.reason : reasonText(result, t)),
      ...(picker ? { picker: { verb, entityId } } : { command: { verb, entityId }, forecast: towerForecast(state, vm, verb, result) }), ...extra });
  };
  const targeted = (verb, kind, name = t(verb), micro = '') => {
    const targetIds = entities.filter(entity => entity.entityKind === kind).map(entity => entity.id);
    const results = targetIds.map(id => resolveTowerVerb(state, verb, id));
    const legalTargets = targetIds.filter((_, i) => results[i].allowed);
    return card(verb, name, { direct: false, verb, targetIds, legalTargets, explicitTarget: true, micro,
      playable: !!legalTargets.length, disabledReason: !legalTargets.length && reasonText(results[0] ?? {}, t) });
  };
  const discovery = [targeted('talk', 'character'), targeted('observe', 'object')].filter(card => card.targetIds.length);
  const back = card('back', t('back'), { group: null });
  if (event) {
    if (vm.spent) return discovery;
    const attack = !peaceful && discovery.some(card => card.id === 'talk') ? [targeted('attack', 'character')] : [];
    const choices = event.choices.map(choice => {
      const { id, target, cost = [] } = choice;
      const hp = cost.find(effect => effect.type === 'lose-hp'), price = cost.find(effect => effect.type === 'gold');
      const label = eraText(choice.label, locale);
      const [name, logisticsCost] = state.activeLeg.routeKind === 'commission' ? label.split(' · ') : [label];
      return describe(id, name, id, target, { price: price && -price.amount,
        ...(logisticsCost && artSlot(({ splint: 'rest', drill: 'combat', repair: 'anvil' })[id] ?? 'advance')),
        micro: logisticsCost || (hp ? hp.perRemoval ? t('perCardHP', hp.amount) : t('aidHp', hp.amount).replace(/ · $/, '') : '') },
      !!choiceSteps(null, id, null, () => choice).length);
    });
    return choices.length + discovery.length + attack.length <= 5 ? [...choices, ...discovery, ...attack] :
      subhand === 'choices' ? [back, ...choices] : [card('event-choices', t('eventDecision'), { group: 'choices' }), ...discovery, ...attack];
  }
  if (node?.type === 'endpoint' && !peaceful) {
    const { duel, deliver } = towerQuotes(state);
    return [targeted('attack', 'character', t('duelQuote', duel.hp), state.activeLeg.transit ? t('noLoot') : ''),
      targeted('deliver', 'object', t('deliver'), t('goldShort', deliver.total)), ...discovery,
      ...(!routeFreight && deliver.freight ? [describe('freight', t('freight'), 'freight', deliver.itemId, { price: deliver.freight })] : [])];
  }
  if (service) return [describe('heal', t('heal'), 'heal', entities.find(e => e.entityKind === 'character')?.id,
    { price: service.service.cost }), ...discovery];
  if (scene.kind === 'shop') {
    const groups = { goods: ['good', 'shopGoods'], cards: ['card', 'shopCards'], relics: ['relic', 'shopRelics'] };
    if (!groups[subhand]) return [...Object.entries(groups).map(([id, [, key]]) => card(id, t(key), { group: id })), ...discovery];
    return [back, ...towerStock(state).filter(entry => entry.kind === groups[subhand][0]).map(entry => {
      const face = !entry.id ? null : entry.kind === 'card' ? print({ id: entry.slot, cardId: entry.id }) : item(entry.id);
      const name = entry.sold ? t('soldStockSlot').split(' · ')[0] : !face || entry.unavailable ? t('emptyStockSlot').split(' · ')[0] : face.name;
      return describe(`buy-${entry.slot}`, name, 'buy', entry.slot,
        { ...face, id: `buy-${entry.slot}`, name, price: entry.price, micro: face?.scopeLabel ?? face?.micro });
    })];
  }
  if (scene.kind === 'rest') return [describe('heal', t('heal'), 'rest', null,
    { micro: t('healed', resolveTowerVerb(state, 'rest').params.heal) }), describe('upgrade', t('upgrade'), 'rest', null, {}, true), ...discovery];
  return discovery;
}

export function towerModel(state, locale, { subhand, dismissed } = {}) {
  const t = towerTranslator(locale), view = hamletScene(state), leg = state.activeLeg;
  const { scene } = view, { kind, combat, address } = scene;
  const pack = floorCardPack(leg?.packId), world = leg?.world, stars = pack?.star;
  const node = currentTowerNode(state), event = currentTowerEvent(state), battleEvent = combat && leg.routeKind === 'chronicle' && node?.type === 'event' &&
    eraEventOnNode(eraNodesAt(state.seed, world, stars, node.r)[node.col]);
  const assistDef = combat?.cards.find(def => def.id.startsWith('assist-'));
  const ally = assistDef && { ...battleEvent?.cast.find(person => assistDef.id === `assist-${battleEvent.id}-${person.id}`), assistDef };
  const defs = [...new Map([...eraCardCatalog(view), ...(combat?.cards ?? []), ...towerDefinitions].map(def => [def.id, def])).values()];
  const { print, zone } = towerPrinter(view, locale, defs, ally);
  const item = id => towerItem(id, locale, defs);
  const pileZones = combat ? ['drawPile', 'discardPile', 'exhaustPile'].map(id => zone(id, combat[id])) : [];
  const service = kind === 'junction' && leg.peaceful && eraPeacefulSite(world, stars);
  const outcome = dismissed === state.revision ? null : towerOutcome(state);
  const phase = combat ? 'combat' : outcome && kind === 'map' ? 'outcome' : ['event', 'shop', 'rest', 'endpoint'].includes(kind) ? 'node' : kind === 'clear' ? 'reward' : kind;
  const room = ['node', 'outcome'].includes(phase) || service || Boolean(address) || (kind === 'junction' && !!node);
  const vm = { locale, phase, band: !leg ? 'hamlet-base' : combat ? 'combat' : room ? 'climb-node' : `climb-${phase}`,
    world, stars, node, event, service, outcome, pack, view, palette: world === 'preview' ? 'previewBoundary' : world ?? 'base',
    floor: leg?.routeKind === 'chronicle' && world === 'kiln' ? TOWER_DEPTHS[leg.depthId].floor : floors[world] ?? 20, maxHp: view.maxHP, print, item, cards: [], entities: [],
    inspectorZones: [zone('run', view.deck), inspectorZone('items', view.items.map(item), t('items')), ...pileZones] };
  if (!leg) return vm;
  if (combat) return towerBattleModel(state, vm, battleEvent, defs, pileZones);
  const site = service || (node?.type === 'endpoint' ? EXPEDITION_WORLDS[world].endpoint : null);
  const targets = phase === 'outcome' || !room ? [] : event ? [...event.cast.map(person => ({ ...person, entityKind: 'character' })),
    ...event.fixtures.map(prop => ({ ...prop, entityKind: 'object' }))] : site?.targets ?? [ERA_ROW_FIXTURES[node?.type]].filter(Boolean);
  const bossArt = { colossus: 'piston-colossus', sovereign: 'sovereign-of-shards' };
  vm.entities = targets.map(entity => ({ ...entity,
    name: eraText(entity.name, locale) ?? t(({ 'shop-counter': 'shopCounter', 'rest-bench': 'restBench' })[entity.id] ?? entity.id),
    ...artSlot(entity.icon ?? (entity.entityKind === 'character' ? 'player' : 'observe'), entity,
      bossArt[entity.id] && { art: `./assets/art/enemies/${bossArt[entity.id]}.webp` }) }));
  vm.spent = kind === 'district' && Object.hasOwn(state.districtUses, address);
  vm.title = eraText((event ?? outcome?.event)?.title, locale) ?? t(({ junction: service ? world === 'kiln' ? 'newOrder' : stars === 0 ? 'marshOrder' : 'marshChaos' :
    node ? world === 'kiln' ? 'foundry' : 'shoal' : 'chooseRoute', district: 'reconstruction', previewBoundary: 'threshold', map: 'climbMap',
    clear: 'clearReceipt', reward: 'draftTitle', endpoint: world === 'kiln' ? 'foundry' : 'shoal' })[kind] ?? kind);
  vm.paragraphs = outcome ? storyParagraphs(eraText(outcome.text, locale)) : eraStory(view, vm);
  vm.quotes = !leg.peaceful && (node?.type === 'endpoint' || node?.r === 10 && phase === 'node') ? (() => {
    const { duel, deliver } = towerQuotes(state);
    return [t('duelQuote', duel.hp), delivery(t, deliver), deliver.total > view.gold && t('goldShortfall', t('goldShort', deliver.total - view.gold))].filter(Boolean);
  })() : [];
  if (room && phase !== 'outcome') vm.cards = handFor(state, vm, subhand);
  if (kind === 'reward') vm.cards = towerDraft(state).map(id => ({ ...print({ id, cardId: id }), direct: true, playable: true,
    command: { verb: 'draft', entityId: null, selection: id }, lod: 'draft' }));
  return vm;
}

function routeMarkup(state, vm, t) {
  const reachable = new Set(towerReachable(state).map(node => node.id));
  const history = routeOf(state).rows;
  return `<ol class="climb-route" aria-label="${esc(t('climbMap'))}">${towerMap(state).map((nodes, i) => `<li data-row="${i + 1}">
    <span>${i + 1}</span>${nodes.map(({ id, type, hint, col }) => {
      const status = reachable.has(id) ? 'reachable' : history[i]?.col === col ? 'cleared' : history[i] ? 'closed' : 'locked';
      const name = t(type === 'event' ? 'mystery' : type);
      return button(`select-node-${id}`, type === 'event' ? `<span>?</span>${hint ? `<small>${esc(t(hint))}</small>` : ''}` : `${icon(glyphs[type])} ${esc(name)}`,
        `data-node-id="${esc(id)}" data-node-type="${type}" data-node-status="${status}"
        aria-label="${esc([t('climbRow', i + 1), name, hint && t(hint), t(`${status}Node`)].filter(Boolean).join(' · '))}" ${status === 'reachable' ? '' : 'disabled'}`);
    }).join('')}</li>`).join('')}</ol>`;
}

export function towerMarkup(state, vm, { page, narrative }) {
  const { locale, view, phase, pack } = vm, t = towerTranslator(locale), leg = state.activeLeg;
  if (!leg) return hamletMarkup(state, vm, { page, narrative });
  const { scene } = leg, { kind } = scene;
  const recall = button('hamlet-recall', esc(t(kind === 'clear' ? 'finishReturn' : 'recall')), 'aria-haspopup="dialog"');
  const onward = (leg.peaceful || leg.transit) && resolveTowerVerb(state, 'next-floor').allowed &&
    fixed('next-floor', t('onwardCamp'), 'next-floor');
  const hud = worldsHud(view, vm, t);
  const badge = sourceBadge(pack?.id);
  const rating = `<span class="worlds-rating" data-chaos="${vm.stars}">${esc(eraRating(locale, vm.world, vm.stars, true))}</span>`;
  const echo = leg.routeKind === 'commission' ? `<span class="hamlet-echo-badge">${esc(t('commission'))}</span>` : '';
  const block = (body, cls = '') => `<main class="stage ${cls}" data-testid="stage">${art(backdrop(vm.palette), 'backdrop')}${body}</main>`;
  if (phase === 'combat') return `${hud}<main class="stage" data-testid="stage"><div class="stage-content">
    <div class="worlds-duel-rating hamlet-combat-nav"><div>${rating} ${badge} ${echo}</div>${recall}</div>${stage(vm)}</div></main>
    <section class="tray worlds-tray" data-testid="tray" aria-label="${esc(t('cardTray'))}">${tray(vm, page, true)}</section>`;
  const title = heading(vm.title), paragraphs = vm.paragraphs.map(p).join('');
  if (['climb-junction', 'climb-map'].includes(vm.band)) return `${hud}${block(`<div class="hamlet-map">
    <div class="climb-map-heading">${title}<div>${rating} ${badge} ${echo}</div>${echo ? p(t('echoLine')) : ''}</div>${routeMarkup(state, vm, t)}</div>`)}${nav(recall)}`;
  if (vm.band === 'climb-district') return `${hud}${block(`<div class="stage-content era-overview">${title}${rating}${paragraphs}
    <div class="era-addresses">${towerDistrictSlots(state).map(({ address, used }) => button(`address-${address}`,
      `<strong>${esc(eraText(byId(ERA_EVENTS.kiln[0], address).title, locale))}</strong><small data-address-used="${used}">${esc(t(used ? 'spentAddress' : 'availableService'))}</small>`,
      `data-world-fixed="address" data-era-entity="${address}"`)).join('')}</div>
    ${hasTowerKilnSenateSeat(state) ? `<aside class="era-seat">${p(t('decodedTapes'))}${p(t('permanentSeat'))}</aside>` : ''}</div>`)}${nav(onward, recall)}`;
  if (kind === 'revisit') return `${hud}${block(`<div class="stage-content era-overview">${heading(floorLabel(leg.depthId, locale))}${rating}${p(t('revisit'))}</div>`)}${nav(recall)}`;
  const hand = `<div class="hand worlds-hand" data-testid="hand" data-count="${vm.cards.length}" style="--wide-columns:${Math.max(1, vm.cards.length)}">
    <div class="card-row">${vm.cards.map(card => {
      const tile = cardTile(card, { locale, lod: card.lod, microOnly: !card.lod });
      return card.direct ? tile.replace('data-card-id=', 'data-control=').replace(' aria-pressed="false"', '') : tile;
    }).join('')}</div></div>`;
  if (phase === 'reward') return `${hud}${block(`<div class="stage-content">${title}${rating}${echo}${p(t(kind === 'clear' ? 'clearReturn' : 'draftHint'))}</div>`)}
    <section class="tray worlds-tray" aria-label="${esc(t('cardTray'))}">${kind === 'reward' ? hand : ''}${nav(
      kind === 'reward' && button('skip-draft', esc(t('skipDraft'))), recall)}</section>`;
  const arrival = [leg.world === 'kiln' && state.kilnMode === 'tower' && leg.routeKind === 'chronicle' && !leg.peaceful ? floorLabel(leg.depthId, locale) : t(vm.world), scene.r && t('climbRow', scene.r), vm.spent && t('spentAddress')].filter(Boolean).join(' · ');
  const logistics = echo && vm.event;
  const actions = kind === 'district' ? [fixed('all-addresses', t('districtBack'), 'address'), onward] : phase === 'outcome' ?
    [button('continue-outcome', esc(t('continueRoute')))] : [
      ...(kind === 'junction' ? [onward] : []), ...(['shop', 'rest', 'event'].includes(kind) && !logistics ?
        [fixed('pass', t('leaveNode'), 'pass', null, !resolveTowerVerb(state, 'pass').allowed)] : [])];
  return `${hud}<div class="climb-arrival worlds-arrival" data-testid="worlds-arrival"><span>${logistics ? echo : esc(arrival)} ${badge}</span>${rating}</div>
    ${block(`<div class="climb-story-heading">${title}${button('read-story', icon('observe'),
      `aria-haspopup="dialog" aria-label="${esc(t(vm.outcome ? 'readOutcome' : 'readStory'))}"`)}</div>
      <div class="climb-story" tabindex="0" role="region" aria-label="${esc(t('storyRegion'))}">${paragraphs}
        ${vm.quotes.length ? `<p class="climb-quotes">${vm.quotes.map(line => `<span>${esc(line)}</span>`).join('')}</p>` : ''}</div>
      <div class="worlds-targets" style="--targets:${Math.max(1, vm.entities.length)}">${vm.entities.map(entity =>
    `<button type="button" class="actor worlds-target" data-target-id="${esc(entity.id)}" data-testid="target-${esc(entity.id)}">
      ${art(entity)}<span><strong>${esc(entity.name)}</strong><small>${esc(t(entity.entityKind))}</small></span></button>`).join('')}</div>`,
    `climb-story-stage${logistics ? ' hamlet-logistics' : ''}`)}
    <div class="worlds-forecast" data-testid="worlds-forecast"><div data-forecast-lane="narrative" data-testid="forecast-narrative">${esc(narrative)}</div>
      <div data-forecast-lane="mechanics" data-testid="forecast-mechanics">${esc(vm.entities.length ? t('gesture') : '')}</div></div>
    ${hand}${nav(...actions, recall)}`;
}

const floorLabel = (id, locale) => {
  const depth = TOWER_DEPTHS[id];
  return `F${depth.floor} ${eraText(depth.title, locale)}`;
};
const branchLabel = (route, t) => t(route.routeId.startsWith('kiln:rebel') ? 'supplyLine' : route.routeId.split(':')[1]);
function destinationLabel(state, kind, id, locale) {
  const t = towerTranslator(locale);
  if (kind === 'commission') return `F${floorCardPack(id).floor} · ${packTitle(floorCardPack(id), locale)}`;
  const route = towerEmbarkRoute(state, id);
  if (id === 'side:marsh') return t('sideRoute');
  if (id.startsWith('kiln:epilogue')) return branchLabel(route, t);
  if (state.kilnMode === 'legacy-era') return `${t('legacyEra')} · ${eraRating(locale, 'kiln', route.star)}`;
  return `${floorLabel(id, locale)} · ${branchLabel(route, t)}`;
}

export function towerDestinationMarkup(state, locale) {
  const t = towerTranslator(locale);
  const pick = (kind, id, name, note) => button(`hamlet-destination-${id}`,
    `<strong>${esc(name)}</strong>${note ? `<small>${esc(note)}</small>` : ''}`,
    `data-hamlet-destination="${kind}" data-destination="${esc(id)}"`);
  const ids = towerDestinations(state);
  const main = ids.filter(id => id !== 'side:marsh').map(id =>
    state.kilnMode === 'tower' && id.startsWith('tower:') ?
      pick('chronicle', id, floorLabel(id, locale), branchLabel(towerEmbarkRoute(state, id), t)) :
      pick('chronicle', id, destinationLabel(state, 'chronicle', id, locale), id === state.epilogueRouteId ? t('epilogue') : null));
  return panel(t('act1'), main.join(''), 'tower-act1') +
    (ids.includes('side:marsh') ? panel(t('sideRoute'), pick('chronicle', 'side:marsh', t('embark'),
      eraRating(locale, 'marsh', state.stars.marsh)), 'tower-side') : '') +
    (state.act1Complete ? `<aside class="tower-boundary" data-testid="act2-boundary">${p(t('act2Boundary'))}</aside>` : '') +
    panel(t('commission'), p(t('echoLine')) + towerCommissionPacks(state).map(id =>
      pick('commission', id, destinationLabel(state, 'commission', id, locale), state.openCommission && t('resumeEcho'))).join(''));
}

export const embarkQuote = (state, { kind, id, loadout }) =>
  resolveTowerVerb(state, 'embark', id, { routeKind: kind, loadout });
const needsVaultPick = result => result.reasonKey?.endsWith(': needsVaultPick');
const branchOffer = (t, branches, locale) => `<div class="tower-boundary">${p(t('branchLock'))}
  ${p(`${t('duel')}: ${eraText(branches.duel, locale)}`)}${p(`${t('deliver')}: ${eraText(branches.deliver, locale)}`)}</div>`;

function endpointForecast(state, { locale, world, stars }, direction, nextStop) {
  const t = towerTranslator(locale), leg = state.activeLeg;
  if (leg.routeKind === 'commission') return [t('echoLine')];
  if (world === 'kiln' && state.kilnMode === 'tower') {
    if (nextStop) return [t('branchLock'), eraText(nextStop, locale), t('firstUnlock', '60G'), t('sideUnlocked')];
    return leg.depthId === 'tower:23' ? [t('act2Boundary'), t(state.kilnBranch === 'duel' ? 'epilogue0' : 'epilogue6')] :
      [t('nextFloor', floorLabel('tower:23', locale))];
  }
  return [t('outcome', eraRating(locale, world, stars), eraRating(locale, world, stars + direction)),
    leg.transit ? t('transit') : world === 'kiln' && !state.chronicleLedger.cleared.kiln && t('firstUnlock', '60G')].filter(Boolean);
}

function unlockHint(base, kind, item, locale, counts) {
  const need = upgradeRequirementHint(kind, item, counts);
  if (!need || base.tracks[need.trackId] >= need.level) return '';
  const lang = hamletLocale(locale), track = HAMLET_TRACKS[need.trackId];
  return towerTranslator(locale)('unlock', byId(HAMLET_BUILDINGS, track.buildingId).name[lang], track.name[lang], need.level);
}
function cardHint(base, card, locale, counts) {
  const t = towerTranslator(locale);
  if (isMasterworkCard(card.cardId)) {
    const face = masterworkLoanFace(card, base.tracks.instruction);
    return [t('forgeRank', card.forgeRank ?? 0), t('masterworkGate'), face && t('outboundRank', face.forgeRank)].filter(Boolean).join(' · ');
  }
  return unlockHint(base, 'card', card, locale, counts);
}
const relicHint = (base, id, locale, counts) => id === 'thin-anvil-plate' ? towerTranslator(locale)('anvilRule') :
  unlockHint(base, 'relic', id, locale, counts);

function towerItem(id, locale, defs) {
  if (id !== 'thin-anvil-plate') return itemView(id, locale, defs);
  const def = towerRelicDefinition(id), t = towerTranslator(locale);
  return { ...inspectorModifier(def, 22, 'relic', defs, locale), name: locale === 'zh' ? def['zh-CN'] : def.name,
    displayRarity: def.rarity,
    scopeLabel: `${t(def.faction)} · ${label(locale, 'rarity', def.rarity)}`, description: t('anvilRule') };
}

function copyCard(def, instance, defs, locale, heroId) {
  const t = towerTranslator(locale);
  const view = { ...cardView(def, instance.id, defs, locale, heroId),
    name: locale === 'zh' ? `${def['zh-CN']}${def.flags.upgraded ? '+' : ''}` : def.name };
  const plate = def.effects.find(effect => effect.status === 'temper-plate');
  const base = plate ? formatCardRules({ ...def, effects: def.effects.filter(effect => effect !== plate) }, defs, locale) : view.rules;
  const rank = instance.forgeRank ?? 0;
  if (def.masterwork) {
    const damage = def.effects[0].amount;
    const badge = def.masterworkRemaining == null ? t('forgeRank', rank) : t('charges', damage, def.masterworkRemaining);
    return { ...view, name: def.masterworkRemaining == null ? `${view.name} +${rank}` : view.name,
      micro: badge, rules: `${badge} · ${t('masterwork')}: ${t('forgeRule')}` };
  }
  if (def.temper) return { ...view, micro: t('temper', def.temper), rules: `${base} · ${t('temper', def.temper)}. ${t('temperRule')}` };
  if (plate) return { ...view, micro: t('plateShort', plate.amount), rules: `${base} · ${t('plate', plate.amount)}. ${t('plateRule')}` };
  if (def.id === 'overheat') return { ...view, micro: t('overheatMicro'), rules: t('overheatRule') };
  return view;
}
const towerDefinitions = [...TOWER_CARDS, ...TOWER_CURSES].map(def => towerCardDefinition(def.id));
const towerIds = new Set(towerDefinitions.map(def => def.id));
const localCard = id => towerIds.has(id);
function towerPrinter(view, locale, defs, ally) {
  const old = cardPrinter(view, locale, defs, ally);
  const print = instance => localCard(instance.cardId) ?
    copyCard(resolveCardDefinition(byId(defs, instance.cardId), instance.upgraded), instance, defs, locale, view.heroId) : old.print(instance);
  const zone = (id, instances) => inspectorZone(id, [
    ...old.zone(id, instances.filter(instance => !localCard(instance.cardId))).stacks,
    ...instances.filter(instance => localCard(instance.cardId)).map(instance => ({
      ...print(instance), category: 'card', definitionId: instance.cardId,
      stackKey: JSON.stringify(['tower-card', instance.cardId, Boolean(instance.upgraded), instance.forgeRank ?? 0]),
    })),
  ], label(locale, 'inspectorZone', id));
  return { print, zone };
}

function upgradeDetail(vm, instance) {
  const { locale, print } = vm, t = towerTranslator(locale);
  const def = towerCardDefinition(instance.cardId, vm.view.heroId);
  if (def.masterwork) return `${print(instance).name} → ${print({ ...instance, forgeRank: (instance.forgeRank ?? 0) + 1 }).name}`;
  if (localCard(def.id)) return print({ ...instance, upgraded: true }).rules;
  return smithDiff(def, eraCardCatalog(vm.view), locale);
}
function towerEffectsText(vm, effects, choice) {
  const { view, locale, print, item } = vm, t = towerTranslator(locale);
  return effects.flatMap(effect => {
    if (effect.type === 'remove') return effect.cards.map(instance => t('removeExact', `${print(instance).name} · #${instance.id.split('-').at(-1)}`));
    if (effect.type === 'upgrade') return effect.cards.map(entry => upgradeDetail(vm, byId(view.deck, entry.instanceId)));
    if (['give', 'salvage', 'exchange'].includes(effect.type) && [effect.give, ...effect.outputs].includes('thin-anvil-plate')) {
      return [t('giveExact', item(effect.give).name), ...effect.outputs.map(id => t('receive', item(id).name)),
        ...(effect.gold ? [`+${t('goldShort', effect.gold)}`] : [])];
    }
    return effectsText(view, locale, [effect], choice);
  });
}

// Enumerate only authored operands, and let the Tower resolver validate every
// completion (including custody, affordability, and minimum playable deck).
export function towerPicker(state, locale, verb, entityId, selection = null) {
  const view = hamletScene(state), t = towerTranslator(locale);
  const defs = [...eraCardCatalog(view), ...towerDefinitions];
  const { print } = towerPrinter(view, locale, defs);
  const vm = { view, print, locale };
  const steps = partial => choiceSteps(null, verb, partial, () => findChoice(state, verb));
  const resolve = partial => resolveTowerVerb(state, verb, entityId, partial);
  const choices = (partial, entry = steps(partial)[0]) => {
    if (!entry) return [];
    const { key, effect, scalar } = entry;
    const next = id => scalar ? id : { ...partial, [key]: ['give', 'pick'].includes(key) ? id : [...(partial?.[key] ?? []), id] };
    const absent = id => !partial?.remove?.includes(id) && !partial?.upgrade?.includes(id);
    const options = key === 'give' ? view.items.filter(id => {
      const relic = towerRelicDefinition(id);
      return classifyTowerRelic(id).kind === 'ordinary' && (!effect.faction || relic.faction === effect.faction) &&
        (!effect.tiers || effect.tiers.includes(relic.rarity));
    }).map(id => ({ id, name: towerItem(id, locale, defs).name, detail: relicDetail(towerItem(id, locale, defs)) })) :
      key === 'pick' ? (resolve(partial).offers ?? []).map(def => {
        const card = print({ id: def.id, cardId: def.id, upgraded: effect.upgraded });
        return { id: def.id, name: card.name, detail: `${t('energyAmount', card.cost)} · ${card.rules}` };
      }) :
        view.deck.filter(card => absent(card.id) && (key === 'upgrade' ? isTowerCardUpgradable(card, view.heroId) :
          removable(card, view.heroId, effect.filter))).map(card => ({ id: card.id, name: print(card).name,
          detail: key === 'upgrade' ? upgradeDetail(vm, card) : `${print(card).rules} · #${card.id.split('-').at(-1)}` }));
    return options.map(option => ({ ...option, selection: next(option.id) }));
  };
  const viable = partial => resolve(partial).allowed || choices(partial).some(option => viable(option.selection));
  const [entry, further] = steps(selection);
  const resolved = resolve(selection);
  const title = entry && ({ give: () => t('chooseSacrifice'), pick: () => t('chooseOffered'),
    remove: () => t('chooseRemove', entry.index + 1), upgrade: () => t('chooseTune', entry.index + 1) })[entry.key]();
  return { title, reason: reasonText(resolved, t), canConfirm: resolved.allowed && entry?.key === 'remove' && !further,
    options: choices(selection, entry).filter(option => viable(option.selection)) };
}
function removable(card, hero, filter) {
  if (!/^card-[1-9]\d*$/.test(card.id) || isTrainingCard(card)) return false;
  const kind = classifyTowerCard(card, hero);
  if (kind === 'curse') return filter !== 'upgraded';
  return (kind === 'starter' || kind === 'ordinary' && filter !== 'starter-or-curse') &&
    (filter !== 'upgraded' || card.upgraded || card.forgeRank > 0);
}
const reasonText = (result, t) => t(result.reasonKey?.split(': ').at(-1) ?? 'invalidSelection');

function towerIntent(enemy, combat, defs, locale) {
  const intent = getEnemyIntent(enemy);
  const towerEffect = effect => effect.status === 'temper-plate' || effect.cardId === 'overheat';
  if (!intent.effects.some(towerEffect)) return enemyIntentView(enemy, combat.player, combat.summons, defs, locale);
  const t = towerTranslator(locale);
  // Use the shared formatter for the original public intent effects.
  const stub = { ...enemy, intentIndex: 0, definition: { ...enemy.definition, intents: [
    { ...intent, effects: intent.effects.filter(effect => !towerEffect(effect)) },
  ] } };
  const original = enemyIntentView(stub, combat.player, combat.summons, defs, locale);
  const parts = intent.effects.filter(towerEffect).map(effect => effect.cardId === 'overheat' ?
    t('overheatInject') : t('plate', effect.amount));
  return { ...original, name: [original.name, ...parts].join(' · '),
    compact: [original.compact, ...parts].join(' · '), label: [original.label, ...parts].join(' · ') };
}

function towerBattleModel(state, vm, battleEvent, defs, pileZones) {
  const { activeLeg: { scene, combatItems }, heroId } = state;
  const { combat } = scene;
  const { locale, world, print } = vm, t = towerTranslator(locale), hero = getHeroClass(heroId);
  const actor = (raw, name, image) => ({ ...raw, name, ...image, statuses: statusesOf(raw, locale).map(status => {
    const plate = TOWER_STATUSES['temper-plate'];
    return status.id === plate.id ? { ...status, label: plate[hamletLocale(locale)] ?? plate.name, short: plate.icon } : status;
  }) });
  return { ...vm, handDensity: 'normal', battle: { type: 'combat', name: eraText(battleEvent?.title, locale) ??
    (world === 'kiln' && vm.floor > 21 ? floorLabel(`tower:${vm.floor}`, locale) : t(world)), turn: combat.turn, ...backdrop(world) },
    player: actor(combat.player, worldCopy(locale, hero), artSlot('player', hero)),
    enemies: combat.enemies.filter(enemy => enemy.hp > 0).map(enemy => {
      const def = enemy.definition, person = byId(battleEvent?.cast ?? [], def.id);
      const original = towerIntent(enemy, combat, defs, locale);
      return { ...actor(enemy, eraText(person?.name, locale) ?? worldCopy(locale, def), artSlot(person?.icon ?? 'combat', person, def)),
        intent: scene.sidecar.stunTarget === enemy.id ? { icon: 'wait', name: t('stunned'), compact: t('stunned'), original } : original };
    }),
    piles: pileZones.map(zone => ({ ...zone, name: label(locale, 'pile', zone.id) })),
    cards: combat.hand.map(instance => {
      const first = inspectTowerPlay(scene, instance.id, null, combatItems);
      const checked = first.targetMode === 'single-enemy' && first.legalTargets.length ?
        inspectTowerPlay(scene, instance.id, first.legalTargets[0], combatItems) : first;
      const def = resolveTowerCardDef(scene, instance);
      const card = localCard(def.id) ? copyCard({ ...def, art: byId(defs, def.id)?.art }, instance, defs, locale, heroId) :
        print(scene.tower.temperUpgrades.includes(instance.id) ? { ...instance, upgraded: true } : instance);
      return { ...card, cost: checked.cost, targetMode: checked.targetMode, playable: checked.reason === null,
        disabledReason: card.unplayable ?? (def.id === FREQUENCY_JAM.id && !first.legalTargets.length ?
          t('noJamTarget') : translateReason(locale, checked.reason)),
        legalTargets: checked.reason ? [] : checked.targetMode === 'none' ? ['player'] : checked.legalTargets,
        explicitTarget: def.id === FREQUENCY_JAM.id, repeatable: checked.targetMode !== 'single-enemy',
        temper: def.temper };
    }) };
}

export function towerCombatPreview(state, vm, card, targetId) {
  const { locale, view } = vm, t = towerTranslator(locale);
  const trace = previewTowerPlay(state, card.id, ['none', 'all-enemies'].includes(card.targetMode) ? null : targetId);
  // The shared Era presentation handles the common trace. Format Tower
  // statuses here, where the Classic label registry intentionally has no entry.
  const { 'temper-plate': plate, ...playerStatusesApplied } = trace.playerStatusesApplied;
  const common = eraCombatPreview(view, card, targetId, locale, () => ({ ...trace, playerStatusesApplied }));
  const names = trace.temperTargets.map(id => vm.cards.find(instance => instance.id === id).name);
  const extra = [plate && t('plate', plate), card.temper && (names.length ? t('temperPreview', names.join(locale === 'zh' ? '、' : ', ')) : t('temperNone'))].filter(Boolean);
  return { ...common, lineText: [common.lineText, ...extra].join(' · '),
    compactText: [common.compactText || common.lineText, ...extra].join(' · '), temperTargets: trace.temperTargets };
}
