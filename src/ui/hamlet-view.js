import { quoteInfirmaryAid, quoteSalvage, quoteUpgradeTrack, validateEmbarkLoadout } from '../engine/hamlet-base.js';
import { currentHamletEvent, currentHamletNode, hamletCommissionPacks, hamletDestinations, hamletDistrictSlots,
  hamletDraft, hamletMap, hamletQuotes, hamletReachable, hamletStock, hasHamletKilnSenateSeat, quoteReturn,
  resolveHamletVerb } from '../engine/hamlet-run.js';
import { eraNodesAt } from '../engine/world-era-map.js';
import { ERA_EVENTS, ERA_ROW_FIXTURES, eraPeacefulSite } from '../worlds/era-rules.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { floorCardPack, storyPackId } from '../worlds/floor-card-packs.js';
import { FREQUENCY_JAM } from '../worlds/era-items.js';
import { ACTIVE_KEEPSAKES, classifyHamletRelic, HAMLET_BUILDINGS, HAMLET_TRACKS, INFIRMARY_HEAL_COST,
  isTrainingCard, MAX_EMBARK_PRINCIPAL, upgradeRequirementHint } from '../worlds/hamlet-rules.js';
import { art, cardTile, esc, icon } from './components/primitives.js';
import { stage, tray } from './components/screens.js';
import { packTitle, sourceBadge } from './floor-pack-view.js';
import { hamletLocale, hamletTranslator, trackEffect } from './hamlet-copy.js';
import { artSlot } from './viewmodel.js';
import { eraRating } from './worlds-era-copy.js';
import { eraEventOnNode, eraStory, eraText, storyParagraphs } from './worlds-era-story.js';
import { cardPrinter, choiceSteps, effectsText, eraBattleModel, eraCardCatalog, eraPickerOptions, itemView } from './worlds-era-view.js';
import { backdrop, button, heading, inspectorZone, worldsHud } from './worlds-view.js';

const p = text => `<p>${esc(text)}</p>`;
const cap = (base, id) => HAMLET_TRACKS[id].levels[base.tracks[id]];
const byId = (list, id) => list.find(item => item.id === id);
const nav = (...items) => `<nav class="worlds-fixed era-nav">${items.filter(Boolean).join('')}</nav>`;
const fixed = (id, name, verb, entity = null, disabled = false) => button(id, esc(name),
  `data-world-fixed="${verb}"${entity == null ? '' : ` data-era-entity="${esc(entity)}"`}${disabled ? ' disabled' : ''}`);
const panel = (title, body, key) => `<section class="hamlet-panel"${key ? ` data-${key}` : ''}><h3>${esc(title)}</h3>${body}</section>`;
const floors = { kiln: 21, marsh: 22, preview: 23 };
const glyphs = { normal: 'combat', elite: 'elite', shop: 'shop', rest: 'rest', endpoint: 'boss', talk: 'talk',
  observe: 'observe', attack: 'combat', deliver: 'treasure', heal: 'rest', upgrade: 'anvil', back: 'advance',
  goods: 'treasure', cards: 'skill', relics: 'relic' };

// The shared combat/inspector views take a flat expedition view, never a save.
export function hamletScene(state) {
  const { base, activeLeg: leg } = state;
  return { heroId: state.heroId, campaignId: state.campaignId, seed: state.seed, revision: state.revision,
    maxHP: base.maxHP, hp: leg?.scene.combat?.player.hp ?? leg?.hp ?? base.hp,
    gold: leg ? leg.principalLeft + leg.earnedLeft : base.treasury,
    deck: leg?.deck ?? [...base.core, ...base.vaultCards, ...base.curses],
    items: [...new Set(leg ? [...leg.combatItems, ...base.keepsakes, ...(leg.routeFreight ? [leg.routeFreight] : [])] :
      [...base.vaultRelics, ...base.keepsakes])], scene: leg?.scene ?? { kind: 'base' } };
}

const buildingArt = {
  'training-hall': ['combat', 'card-case', 'trainingStat'], reliquary: ['relic', 'rack', 'rackStat'],
  'waystone-depot': ['portal', 'packs', 'packStat'], 'hearth-infirmary': ['rest', 'cauldron', 'restStat'],
};
function campMarkup(state, locale, t) {
  const { base, lastReturn } = state;
  const aid = quoteInfirmaryAid(base);
  const receipt = lastReturn && `<aside class="hamlet-receipt" data-testid="last-return"><strong>${esc(t(
    lastReturn.reason === 'defeat' ? 'defeatReceipt' : ['deliver', 'duel-win'].includes(lastReturn.reason) ? 'clearReceipt' : 'returnReceipt'))}</strong>
    ${p(t('receiptLine', lastReturn.principalReturned, lastReturn.earnedReturned, lastReturn.keptIds.length, lastReturn.hpAfterAid))}</aside>`;
  return `<header class="hud hamlet-hud"><div class="hud-stats"><strong class="floor-chip">F20</strong>
    <span class="health" aria-label="${esc(t('healthLabel', base.hp, base.maxHP))}">♥ ${base.hp}/${base.maxHP}</span>
    <span class="gold hamlet-treasury">${esc(t('treasury'))} <b>${base.treasury}G</b></span></div><nav>
    ${aid.heal ? button('hamlet-aid', esc(t('aid', aid.heal, INFIRMARY_HEAL_COST)), `aria-haspopup="dialog" ${aid.allowed ? '' : 'disabled'}`) : ''}
    ${button('settings', icon('settings'), `aria-haspopup="dialog" aria-label="${esc(t('settings'))}"`)}</nav></header>
    <main class="stage hamlet-camp" data-testid="stage">${art(backdrop('base'), 'backdrop')}<div class="hamlet-camp-content">
      <div class="hamlet-camp-heading"><span class="worlds-kicker">F20 · ${esc(t('storyMode'))}</span>${heading(t('camp'))}${p(t('campLine'))}</div>
      <div class="hamlet-buildings">${HAMLET_BUILDINGS.map(({ id, name }) => {
        const [glyph, track, stat] = buildingArt[id];
        return button(`hamlet-building-${id}`, `${icon(glyph)}<strong>${esc(name[hamletLocale(locale)])}</strong>
          <small class="hamlet-key-stat">${esc(t(stat, cap(base, track)))}</small>`, 'class="hamlet-building" aria-haspopup="dialog"');
      }).join('')}</div>${receipt || ''}</div></main>
    ${nav(button('hamlet-vault', `${icon('treasure')} ${esc(t('vault'))}`, 'aria-haspopup="dialog"'),
      button('hamlet-embark', `${icon('advance')} ${esc(t('embark'))}`, 'aria-haspopup="dialog"'))}`;
}

function unlockHint(base, kind, item, locale, counts) {
  const need = upgradeRequirementHint(kind, item, counts);
  if (!need || base.tracks[need.trackId] >= need.level) return '';
  const lang = hamletLocale(locale), track = HAMLET_TRACKS[need.trackId];
  return hamletTranslator(locale)('unlock', byId(HAMLET_BUILDINGS, track.buildingId).name[lang], track.name[lang], need.level);
}

export function buildingSheet(state, locale, buildingId) {
  const building = byId(HAMLET_BUILDINGS, buildingId);
  if (!building) return null;
  const t = hamletTranslator(locale), lang = hamletLocale(locale);
  return { title: building.name[lang], body: building.tracks.map(track => {
    const { allowed, fromLevel, toLevel, cost, remainingTreasury } = quoteUpgradeTrack(state.base, track.id);
    const from = trackEffect(track.id, fromLevel, locale);
    const label = `${track.name[lang]} · ${t('level', fromLevel)}`;
    if (toLevel === null) return panel(label, p(`${from} · ${t('maxTrack')}`), 'hamlet-track');
    const effect = `${['instruction', 'appraisal'].includes(track.id) ? '' : `${t(track.id)} `}${from}${locale === 'zh' ? '→' : ' → '}${trackEffect(track.id, toLevel, locale)}`;
    return panel(label, `${p(allowed ? t('trackQuote', cost, effect, remainingTreasury) : t('trackShort', cost, effect, cost - state.base.treasury))}
      ${fixed(`hamlet-upgrade-${track.id}`, `${t('upgrade')} · ${cost}G`, 'upgrade-track', track.id, !allowed)}`, 'hamlet-track');
  }).join('') };
}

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

export function vaultMarkup(state, vm) {
  const { base } = state, { locale, print, item } = vm, t = hamletTranslator(locale);
  const salvage = (kind, id) => {
    const { allowed, gold } = quoteSalvage(base, { kind, id }, state.activeLeg);
    return allowed ? fixed(`hamlet-salvage-${id}`, `${t('salvage')} ${gold}G`, `salvage-${kind}`, id) : '';
  };
  const relicRow = id => row(item(id).name, unlockHint(base, 'relic', id, locale) || relicDetail(item(id)), salvage('relic', id));
  const ordinary = base.vaultRelics.filter(id => classifyHamletRelic(id).kind === 'ordinary');
  const rare = base.vaultRelics.filter(id => classifyHamletRelic(id).storyRare);
  const jam = base.linkedJamId && { id: base.linkedJamId, cardId: FREQUENCY_JAM.id, upgraded: false };
  return Object.entries({ vaultCards: groupsOfCards(base.vaultCards).map(([card, ...rest]) => row(
    `${print(card).name}${rest.length ? ` ×${rest.length + 1}` : ''}`,
    unlockHint(base, 'card', card, locale) || print(card).rules, salvage('card', card.id))),
  vaultRelics: ordinary.map(relicRow), storyRares: rare.map(relicRow),
  keepsakes: base.keepsakes.map(id => row(item(id).name, relicDetail(item(id)))),
  curses: [...base.curses, ...(jam ? [jam] : [])].map(card => row(print(card).name, print(card).micro)),
  }).map(([key, items]) => panel(t(key), items.join('') || p(t('emptyVault')), `vault-group="${key}"`)).join('');
}

function destinationName(state, kind, id, locale) {
  const t = hamletTranslator(locale);
  if (kind === 'commission') return `F${floorCardPack(id).floor} · ${packTitle(floorCardPack(id), locale)}`;
  return id === 'preview' ? t('previewF23') : `F${floors[id]} · ${t(id)} · ${eraRating(locale, id, state.stars[id])}`;
}
export function destinationMarkup(state, locale) {
  const t = hamletTranslator(locale);
  const pick = (kind, id) => button(`hamlet-destination-${id}`,
    `<strong>${esc(destinationName(state, kind, id, locale))}</strong>${kind === 'commission' && state.openCommission ? `<small>${esc(t('resumeEcho'))}</small>` : ''}`,
    `data-hamlet-destination="${kind}" data-destination="${id}"`);
  return panel(t('chronicle'), `${p(t('chronicleLine'))}${hamletDestinations(state).map(id => pick('chronicle', id)).join('')}`) +
    panel(t('commission'), `${p(t('echoLine'))}${hamletCommissionPacks(state).map(id => pick('commission', id)).join('')}`);
}

export const newLoadout = () => ({ upgradedStarterIds: [], vaultCardIds: [], relicIds: [], activeKeepsake: null, principal: 0 });
export const principalMax = state => Math.min(MAX_EMBARK_PRINCIPAL, state.base.treasury);
export function toggleLoadout(loadout, key, id) {
  if (key === 'activeKeepsake') return { ...loadout, [key]: id || null };
  return { ...loadout, [key]: loadout[key].includes(id) ? loadout[key].filter(other => other !== id) : [...loadout[key], id] };
}

function field(group, id, name, detail, checked, disabled = false, { radio = false, highlight = false } = {}) {
  return `<label class="hamlet-field"${highlight ? ' data-qualifies' : ''}${disabled ? ' data-unavailable' : ''}>
    <input type="${radio ? 'radio' : 'checkbox'}" name="${group}" value="${esc(id)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}>
    <span><strong>${esc(name)}</strong>${detail ? `<small>${esc(detail)}</small>` : ''}</span></label>`;
}

export function loadoutMarkup(state, vm, route, confirm = false) {
  const { base } = state, { locale, print, item } = vm, t = hamletTranslator(locale);
  const { kind, id, loadout } = route;
  const { upgradedStarterIds, vaultCardIds, relicIds, activeKeepsake, principal } = loadout;
  const validation = validateEmbarkLoadout(base, state.heroId, loadout);
  const join = names => names.join(locale === 'zh' ? '、' : ', ');
  const summary = `<div class="hamlet-manifest"><strong>${esc(destinationName(state, kind, id, locale))}</strong>
    <span class="hamlet-route-label">${esc(t(kind))}</span>
    <div class="hamlet-slots"><span>${esc(t('cardSlots', base.core.length, upgradedStarterIds.length + vaultCardIds.length, cap(base, 'card-case')))}</span>
      <span>${esc(t('relicSlots', relicIds.length, cap(base, 'rack')))}</span></div>
    ${p(`${t('keepsakes')}: ${join(base.keepsakes.map(id => item(id).name)) || t('none')} · ${t('active')}: ${activeKeepsake ? item(activeKeepsake).name : t('none')}`)}
    ${base.linkedJamId ? p(t('jamNotice')) : ''}</div>`;
  const viability = validation.needsVaultPick ? p(t('vaultPick')) : validation.trainingLoaners?.length ?
    p(t('trainingLoaners', join(validation.trainingLoaners.map(card => cardName(vm, card))))) : '';
  if (confirm) return summary + viability + p(t('principalQuote', principal, base.treasury - principal));
  const pick = (key, id, name, detail, radio = false) => {
    const selected = radio ? (activeKeepsake ?? '') === id : loadout[key].includes(id);
    const test = validateEmbarkLoadout(base, state.heroId, toggleLoadout(loadout, key, id));
    return field(key, id, name, detail, selected, !selected && !test.allowed && !test.needsVaultPick,
      { radio, highlight: validation.qualifyingVaultCardIds?.includes(id) });
  };
  const pickedCards = base.vaultCards.filter(card => vaultCardIds.includes(card.id));
  const rareCards = pickedCards.filter(card => print(card).displayRarity === 'rare').length;
  const relicTiers = relicIds.map(classifyHamletRelic);
  const starters = base.core.filter(card => card.upgraded);
  const actives = ACTIVE_KEEPSAKES.filter(id => base.keepsakes.includes(id));
  return `${summary}${viability}<label class="hamlet-principal">${esc(t('principal'))}
    <input type="number" id="hamlet-principal" min="0" max="${principalMax(state)}" step="1" value="${principal}" inputmode="numeric">
    <small>0–${principalMax(state)}G</small></label>
    ${starters.length ? panel(t('starterPlus'), p(t('starterOpt')) + starters.map(card =>
      pick('upgradedStarterIds', card.id, print(card).name, unlockHint(base, 'card', card, locale))).join('')) : ''}
    ${base.vaultCards.length ? panel(t('vaultCards'), base.vaultCards.map(card => {
      const face = print(card), rareCount = rareCards + Number(face.displayRarity === 'rare' && !vaultCardIds.includes(card.id));
      return pick('vaultCardIds', card.id, face.name, unlockHint(base, 'card', card, locale, { rareCount }) || face.rules);
    }).join('')) : ''}
    ${base.vaultRelics.length ? panel(t('relics'), base.vaultRelics.map(id => {
      const tiers = relicIds.includes(id) ? relicTiers : [...relicTiers, classifyHamletRelic(id)];
      return pick('relicIds', id, item(id).name, unlockHint(base, 'relic', id, locale, {
        uncommonCount: tiers.filter(r => r.rarity === 'uncommon').length, rareCount: tiers.filter(r => r.rarity === 'rare').length,
      }) || item(id).scopeLabel);
    }).join('')) : ''}
    ${actives.length ? panel(t('active'), [pick('activeKeepsake', '', t('none'), '', true), ...actives.map(id =>
      pick('activeKeepsake', id, item(id).name, relicDetail(item(id)), true))].join('')) : ''}`;
}

export function recallSheet(state, vm, picks = {}) {
  const { locale, item, print } = vm, t = hamletTranslator(locale);
  const { scene, earnedLeft, deck } = state.activeLeg;
  const quote = quoteReturn(state, undefined, { finalDraftCardId: picks.finalDraftCardId ?? null });
  const { reason, keepCap, eligibleSpoils } = quote;
  const clear = scene.kind === 'clear', peaceful = reason === 'peaceful-return';
  const normalDraft = scene.kind === 'reward';
  const nameOf = spoil => spoil.kind === 'relic' ? item(spoil.relicId).name : spoil.card ? cardName(vm, spoil.card) :
    cardName(vm, { ...byId(deck, spoil.instanceId), upgraded: true });
  const optional = (title, key, ids, name) => ids.length ? panel(t(title),
    field(key, '', t('none'), '', !picks[key], false, { radio: true }) + ids.map(id =>
      field(key, id, name(id), '', picks[key] === id, false, { radio: true })).join('')) : '';
  const kept = picks.keptIds ?? [];
  return { title: t(clear ? 'finishReturn' : 'recallTitle'), label: t(normalDraft ? 'skipRecall' : clear || peaceful ? 'finishReturn' : 'recall'), normalDraft, quote,
    body: `<div class="hamlet-manifest">${p(t(clear ? 'clearReturn' : peaceful ? 'peacefulReturn' : 'principalReturn', quote.principalReturned))}
      ${clear || peaceful ? p(t('principalReturn', quote.principalReturned)) : ''}
      ${p(t('earnedReturn', earnedLeft, quote.earnedReturned - quote.firstKilnPay))}
      ${quote.firstKilnPay ? p(t('firstUnlock', `${quote.firstKilnPay}G`)) : ''}${p(t('returnHP', quote.hpBeforeAid, quote.hpAfterAid))}</div>
      ${reason === 'emergency-recall' ? p(t('emergency')) : ''}
      ${!clear && !peaceful ? quote.d < 2 ? p(t('earlyReturn')) : !keepCap || !eligibleSpoils.length ? p(t('noSpoils')) : '' : ''}
      ${!clear && !peaceful && keepCap && eligibleSpoils.length ? panel(t('keepChoice', keepCap), eligibleSpoils.map(spoil =>
        field('keptIds', spoil.id, nameOf(spoil), '', kept.includes(spoil.id), kept.length >= keepCap && !kept.includes(spoil.id))).join('')) : ''}
      ${quote.autoVaultedStoryRares.length ? p(`${t('guaranteed')}: ${quote.autoVaultedStoryRares.map(id => item(id).name).join(', ')}`) : ''}
      ${clear ? optional('clearDraft', 'finalDraftCardId', quote.draft, id => print({ id, cardId: id }).name) +
        optional('clearRelic', 'commissionRelicId', quote.commissionRelics, id => `${item(id).name} · ${item(id).scopeLabel}`) : ''}` };
}

function findChoice(state, verb) { return currentHamletEvent(state)?.choices.find(choice => choice.id === verb); }
export function hamletPicker(state, locale, verb, entity, selection) {
  const view = hamletScene(state);
  return eraPickerOptions({ ...view, deck: view.deck.filter(card => !isTrainingCard(card)) }, locale, verb, entity, selection,
    { resolve: (_, v, e, s) => resolveHamletVerb(state, v, e, s), findChoice: (_, v) => findChoice(state, v) });
}

export function hamletForecast(state, vm, verb, result) {
  const { locale, item, print } = vm, t = hamletTranslator(locale);
  if (!result.allowed) return [t(result.reasonKey ?? 'invalidSelection')];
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
  const endpoint = direction => leg.routeKind === 'commission' ? [t('echoLine')] : [t('outcome',
    eraRating(locale, vm.world, vm.stars), eraRating(locale, vm.world, vm.stars + direction)),
  leg.transit ? t('transit') : !state.chronicleLedger.cleared[vm.world] && (vm.world === 'kiln' ? t('firstUnlock', '60G') : t('firstMarshClear'))].filter(Boolean);
  if (attack) return [`${t('encounterSize', attack.encounter.enemies.length)} · ${t('rosterHp', attack.encounter.enemies.map(def => def.maxHp).join(' + '))}`,
    attack.ally ? `${t('allyBattle')} · ${eraText(attack.ally.assistName, locale)}` : t('noAlly'),
    ...(attack.quote ? endpoint(-1) : effectsText(vm.view, locale, attack.forecast)), t('carryCap', leg.hp)];
  if (freight) return [t('buyExact', t(freight), t('goldShort', quote.freight))];
  if (verb === 'deliver') return [delivery(t, quote), ...endpoint(1)];
  if (offer) {
    const name = offer.kind === 'card' ? print({ id: offer.id, cardId: offer.id }) : item(offer.id);
    return [t('buyExact', name.name, t('goldShort', offer.price)), name.rules || relicDetail(name)].filter(Boolean);
  }
  if (bargain) return [warning && t('closesAddress', item(warning.closesAddressWith).name),
    ...effectsText(vm.view, locale, bargain.forecast, findChoice(state, verb))].filter(Boolean);
  if (service) return [`−${t('goldShort', service.cost)} · ${t('healed', service.heal)}`];
  if (upgrade) return [print({ ...byId(leg.deck, upgrade), upgraded: true }).rules, t('healed', heal)];
  return heal != null ? [t('healed', heal)] : [t('farewell')];
}
const delivery = (t, quote) => quote.freight ? t('freightTotal', t(quote.itemId), t('goldShort', quote.freight), t('goldShort', quote.gold), t('goldShort', quote.total)) :
  t('deliverQuote', t(quote.itemId), t('goldShort', quote.gold));

function routeOf(state) {
  const leg = state.activeLeg;
  return leg?.routeKind === 'commission' ? state.openCommission : state.chronicleLedger.routes[leg?.routeKey];
}
export function hamletPackInfo(state) {
  const id = state.activeLeg?.packId;
  if (!id) return {};
  const layout = floorCardPack(id).layout, route = routeOf(state);
  if (layout !== 'climb11') return { ids: [id], services: layout === 'district4' ? hamletDistrictSlots(state).filter(slot => !slot.used).length :
    Number(!Object.hasOwn(state.chronicleLedger.services, state.activeLeg.world)) };
  const last = route?.rows.at(-1);
  return { ids: [id], from: state.activeLeg.transit ? 11 : last ? last.r + Number(last.done || state.activeLeg.scene.kind === 'reward') : 1 };
}

function nodeEvent(state, node) {
  // Only Chronicle authored nodes have character combat and durable prose.
  return state.activeLeg?.routeKind === 'chronicle' && node?.type === 'event' ?
    eraEventOnNode(eraNodesAt(state.seed, node.world, node.star, node.r)[node.col]) : null;
}
export function hamletOutcome(state) {
  const leg = state.activeLeg;
  if (!leg || leg.routeKind !== 'chronicle') return null;
  const { kind, address } = leg.scene;
  const last = routeOf(state)?.rows.at(-1);
  const event = kind === 'district' && address ? currentHamletEvent(state) : kind === 'map' && last && [3, 6].includes(last.r) ?
    nodeEvent(state, hamletMap(state)[last.r - 1][last.col]) : null;
  if (!event) return null;
  const [op, id] = (kind === 'district' ? state.districtUses[address] : last.receipt) ?? [];
  const key = op === 'event' ? byId(event.choices, id)?.outcomeKey ?? id : op === 'event-win' ? byId(event.cast, id)?.victoryOutcomeKey : op;
  const text = event.outcomes?.[key]?.text;
  return text ? { event, text } : null;
}

function handFor(state, vm, subhand) {
  const { node, event, service, locale, entities, print, item } = vm, t = hamletTranslator(locale);
  const { scene, peaceful, routeFreight } = state.activeLeg;
  const card = (id, name, extra = {}) => ({ id, name, direct: true, playable: true, type: 'command', rules: '', keywords: [],
    ...artSlot(glyphs[id] ?? 'blessing'), ...extra });
  const describe = (id, name, verb, entityId = null, extra = {}, picker = false) => {
    const result = picker ? hamletPicker(state, locale, verb, entityId) : resolveHamletVerb(state, verb, entityId);
    const playable = picker ? !!result.options.length : result.allowed;
    return card(id, name, { playable, disabledReason: !playable && (picker ? result.reason : t(result.reasonKey)),
      ...(picker ? { picker: { verb, entityId } } : { command: { verb, entityId }, forecast: hamletForecast(state, vm, verb, result) }), ...extra });
  };
  const targeted = (verb, kind, name = t(verb), micro = '') => {
    const targetIds = entities.filter(entity => entity.entityKind === kind).map(entity => entity.id);
    const results = targetIds.map(id => resolveHamletVerb(state, verb, id));
    const legalTargets = targetIds.filter((_, i) => results[i].allowed);
    return card(verb, name, { direct: false, verb, targetIds, legalTargets, explicitTarget: true, micro,
      playable: !!legalTargets.length, disabledReason: !legalTargets.length && t(results[0]?.reasonKey ?? 'invalidSelection') });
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
  if (node?.type === 'endpoint') {
    const { duel, deliver } = hamletQuotes(state);
    return [targeted('attack', 'character', t('duelQuote', duel.hp), state.activeLeg.transit ? t('noLoot') : ''),
      targeted('deliver', 'object', t('deliver'), t('goldShort', deliver.total)), ...discovery,
      ...(!routeFreight && deliver.freight ? [describe('freight', t('freight'), 'freight', deliver.itemId, { price: deliver.freight })] : [])];
  }
  if (service) return [describe('heal', t('heal'), 'heal', entities.find(e => e.entityKind === 'character')?.id,
    { price: service.service.cost }), ...discovery];
  if (scene.kind === 'shop') {
    const groups = { goods: ['good', 'shopGoods'], cards: ['card', 'shopCards'], relics: ['relic', 'shopRelics'] };
    if (!groups[subhand]) return [...Object.entries(groups).map(([id, [, key]]) => card(id, t(key), { group: id })), ...discovery];
    return [back, ...hamletStock(state).filter(entry => entry.kind === groups[subhand][0]).map(entry => {
      const face = !entry.id ? null : entry.kind === 'card' ? print({ id: entry.slot, cardId: entry.id }) : item(entry.id);
      const name = entry.sold ? t('soldStockSlot').split(' · ')[0] : !face ? t('emptyStockSlot').split(' · ')[0] : face.name;
      return describe(`buy-${entry.slot}`, name, 'buy', entry.slot,
        { ...face, id: `buy-${entry.slot}`, name, price: entry.price, micro: face?.scopeLabel ?? face?.micro });
    })];
  }
  if (scene.kind === 'rest') return [describe('heal', t('heal'), 'rest', null,
    { micro: t('healed', resolveHamletVerb(state, 'rest').params.heal) }), describe('upgrade', t('upgrade'), 'rest', null, {}, true), ...discovery];
  return discovery;
}

export function hamletModel(state, locale, { subhand, dismissed } = {}) {
  const t = hamletTranslator(locale), view = hamletScene(state), leg = state.activeLeg;
  const { scene } = view, { kind, combat, address } = scene;
  const pack = floorCardPack(leg?.packId), world = leg?.world, stars = pack?.star;
  const node = currentHamletNode(state), event = currentHamletEvent(state), battleEvent = combat && nodeEvent(state, node);
  const assistDef = combat?.cards.find(def => def.id.startsWith('assist-'));
  const ally = assistDef && { ...battleEvent?.cast.find(person => assistDef.id === `assist-${battleEvent.id}-${person.id}`), assistDef };
  const defs = [...new Map([...eraCardCatalog(view), ...(combat?.cards ?? [])].map(def => [def.id, def])).values()];
  const { print, zone } = cardPrinter(view, locale, defs, ally);
  const item = id => itemView(id, locale, defs);
  const pileZones = combat ? ['drawPile', 'discardPile', 'exhaustPile'].map(id => zone(id, combat[id])) : [];
  const service = kind === 'junction' && leg.peaceful && eraPeacefulSite(world, stars);
  const outcome = dismissed === state.revision ? null : hamletOutcome(state);
  const phase = combat ? 'combat' : outcome && kind === 'map' ? 'outcome' : ['event', 'shop', 'rest', 'endpoint'].includes(kind) ? 'node' : kind === 'clear' ? 'reward' : kind;
  const room = ['node', 'outcome'].includes(phase) || service || Boolean(address) || (kind === 'junction' && !!node);
  const vm = { locale, phase, band: !leg ? 'hamlet-base' : combat ? 'combat' : room ? 'climb-node' : `climb-${phase}`,
    world, stars, node, event, service, outcome, pack, view, palette: world === 'preview' ? 'previewBoundary' : world ?? 'base',
    floor: floors[world] ?? 20, maxHp: view.maxHP, print, item, cards: [], entities: [],
    inspectorZones: [zone('run', view.deck), inspectorZone('items', view.items.map(item), t('items')), ...pileZones] };
  if (!leg) return vm;
  if (combat) return eraBattleModel({ ...view, items: leg.combatItems }, vm, { battleEvent, defs, pileZones });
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
  vm.quotes = node?.type === 'endpoint' || node?.r === 10 && phase === 'node' ? (() => {
    const { duel, deliver } = hamletQuotes(state);
    return [t('duelQuote', duel.hp), delivery(t, deliver), deliver.total > view.gold && t('goldShortfall', t('goldShort', deliver.total - view.gold))].filter(Boolean);
  })() : [];
  if (room && phase !== 'outcome') vm.cards = handFor(state, vm, subhand);
  if (kind === 'reward') vm.cards = hamletDraft(state).map(id => ({ ...print({ id, cardId: id }), direct: true, playable: true,
    command: { verb: 'draft', entityId: null, selection: id }, lod: 'draft' }));
  return vm;
}

function routeMarkup(state, vm, t) {
  const reachable = new Set(hamletReachable(state).map(node => node.id));
  const history = routeOf(state).rows;
  return `<ol class="climb-route" aria-label="${esc(t('climbMap'))}">${hamletMap(state).map((nodes, i) => `<li data-row="${i + 1}">
    <span>${i + 1}</span>${nodes.map(({ id, type, hint, col }) => {
      const status = reachable.has(id) ? 'reachable' : history[i]?.col === col ? 'cleared' : history[i] ? 'closed' : 'locked';
      const name = t(type === 'event' ? 'mystery' : type);
      return button(`select-node-${id}`, type === 'event' ? `<span>?</span>${hint ? `<small>${esc(t(hint))}</small>` : ''}` : `${icon(glyphs[type])} ${esc(name)}`,
        `data-node-id="${esc(id)}" data-node-type="${type}" data-node-status="${status}"
        aria-label="${esc([t('climbRow', i + 1), name, hint && t(hint), t(`${status}Node`)].filter(Boolean).join(' · '))}" ${status === 'reachable' ? '' : 'disabled'}`);
    }).join('')}</li>`).join('')}</ol>`;
}

export function hamletMarkup(state, vm, { page, narrative }) {
  const { locale, view, phase, pack } = vm, t = hamletTranslator(locale), leg = state.activeLeg;
  if (!leg) return campMarkup(state, locale, t);
  const { scene } = leg, { kind } = scene;
  const recall = button('hamlet-recall', esc(t(kind === 'clear' ? 'finishReturn' : 'recall')), 'aria-haspopup="dialog"');
  const onward = hamletDestinations(state).includes(vm.world === 'kiln' ? 'marsh' : 'preview') &&
    fixed('next-floor', t('onwardCamp'), 'next-floor');
  const hud = worldsHud(view, vm, t);
  const badge = sourceBadge(pack?.id);
  const rating = `<span class="worlds-rating" data-chaos="${vm.stars}">${esc(pack ? eraRating(locale, vm.world, vm.stars, true) : t('previewF23'))}</span>`;
  const echo = leg.routeKind === 'commission' ? `<span class="hamlet-echo-badge">${esc(t('commission'))}</span>` : '';
  const block = (body, cls = '') => `<main class="stage ${cls}" data-testid="stage">${art(backdrop(vm.palette), 'backdrop')}${body}</main>`;
  if (phase === 'combat') return `${hud}<main class="stage" data-testid="stage"><div class="stage-content">
    <div class="worlds-duel-rating hamlet-combat-nav"><div>${rating} ${badge} ${echo}</div>${recall}</div>${stage(vm)}</div></main>
    <section class="tray worlds-tray" data-testid="tray" aria-label="${esc(t('cardTray'))}">${tray(vm, page, true)}</section>`;
  const title = heading(vm.title), paragraphs = vm.paragraphs.map(p).join('');
  if (['climb-junction', 'climb-map'].includes(vm.band)) return `${hud}${block(`<div class="hamlet-map">
    <div class="climb-map-heading">${title}<div>${rating} ${badge} ${echo}</div>${echo ? p(t('echoLine')) : ''}</div>${routeMarkup(state, vm, t)}</div>`)}${nav(recall)}`;
  if (vm.band === 'climb-district') return `${hud}${block(`<div class="stage-content era-overview">${title}${rating}${paragraphs}
    <div class="era-addresses">${hamletDistrictSlots(state).map(({ address, used }) => button(`address-${address}`,
      `<strong>${esc(eraText(byId(ERA_EVENTS.kiln[0], address).title, locale))}</strong><small data-address-used="${used}">${esc(t(used ? 'spentAddress' : 'availableService'))}</small>`,
      `data-world-fixed="address" data-era-entity="${address}"`)).join('')}</div>
    ${hasHamletKilnSenateSeat(state) ? `<aside class="era-seat">${p(t('decodedTapes'))}${p(t('permanentSeat'))}</aside>` : ''}</div>`)}${nav(onward, recall)}`;
  if (kind === 'previewBoundary') return `${hud}${block(`<div class="stage-content era-overview">${title}${paragraphs}${icon('portal')}</div>`)}${nav(recall)}`;
  const hand = `<div class="hand worlds-hand" data-testid="hand" data-count="${vm.cards.length}" style="--wide-columns:${Math.max(1, vm.cards.length)}">
    <div class="card-row">${vm.cards.map(card => {
      const tile = cardTile(card, { locale, lod: card.lod, microOnly: !card.lod });
      return card.direct ? tile.replace('data-card-id=', 'data-control=').replace(' aria-pressed="false"', '') : tile;
    }).join('')}</div></div>`;
  if (phase === 'reward') return `${hud}${block(`<div class="stage-content">${title}${rating}${echo}${p(t(kind === 'clear' ? 'clearReturn' : 'draftHint'))}</div>`)}
    <section class="tray worlds-tray" aria-label="${esc(t('cardTray'))}">${kind === 'reward' ? hand : ''}${nav(
      kind === 'reward' && button('skip-draft', esc(t('skipDraft'))), recall)}</section>`;
  const arrival = [t(vm.world), scene.r && t('climbRow', scene.r), vm.spent && t('spentAddress')].filter(Boolean).join(' · ');
  const logistics = echo && vm.event;
  const actions = kind === 'district' ? [fixed('all-addresses', t('districtBack'), 'address'), onward] : phase === 'outcome' ?
    [button('continue-outcome', esc(t('continueRoute')))] : [
      ...(kind === 'junction' ? [onward] : []), ...(['shop', 'rest', 'event'].includes(kind) && !logistics ?
        [fixed('pass', t('leaveNode'), 'pass', null, !resolveHamletVerb(state, 'pass').allowed)] : [])];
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
