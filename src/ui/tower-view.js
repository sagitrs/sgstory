import { tableVersionLabel } from './table-labels.js';
import { minigameControl, minigameMarkup, minigameReceiptText, minigameText } from './minigame-view.js';
import { attackDamage, decayTimedDebuffs, getEnemyIntent, resolveCardDefinition } from '../engine/effects.js';
import { inspectTowerPlay, resolveTowerCardDef } from '../engine/tower-combat.js';
import { COMBAT_PHASES } from '../engine/types.js';
import { currentTowerEvent, currentTowerNode, hasTowerKilnSenateSeat, previewTowerPlay, previewTowerRunEndTurn,
  quoteReturn, resolveTowerVerb, towerCommissionPacks, towerDestinations, towerDistrictSlots, towerDraft,
  towerEmbarkRoute, towerMap, towerMinigameEntry, towerQuotes, towerReachable, towerStock } from '../engine/tower-run.js';
import { eraNodesAt } from '../engine/world-era-map.js';
import { ERA_EVENTS, ERA_ROWS, ERA_ROW_FIXTURES, eraPeacefulSite, MAX_ERA_INPUTS } from '../worlds/era-rules.js';
import { EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { ACT2_BOUND_SKILLS, ACT2_FACTIONS, ACT2_FREIGHT, ACT2_LOCAL_CARDS, ACT2_RELICS } from '../worlds/tower-act2.js';
import { ACT3_BOUND_SKILLS, ACT3_FACTIONS, ACT3_FREIGHT, ACT3_LOCAL_CARDS, ACT3_RELICS } from '../worlds/tower-act3.js';
import { FREQUENCY_JAM } from '../worlds/era-items.js';
import { ACTIVE_KEEPSAKES, HAMLET_TRACKS, isTrainingCard, ROUTE_FREIGHT_IDS, upgradeRequirementHint } from '../worlds/hamlet-rules.js';
import { classifyTowerCard, classifyTowerRelic, isMasterworkCard, isTowerCardUpgradable, TOWER_DEPTHS,
  towerAuthoredPack, towerCardDefinition, towerFloorPack, towerRelicDefinition } from '../worlds/tower-catalog.js';
import { masterworkLoanFace, masterworkRank, TOWER_CARDS, TOWER_CURSES, TOWER_STATUSES } from '../worlds/tower-keywords.js';
import { getHeroClass } from '../worlds/heroes.js';
import { TRAVELER_JOBS } from '../worlds/traveler-jobs.js';
import { travelerIdentity, travelerLanguage } from './traveler-copy.js';
import { jobLockLabel } from './traveler-view.js';
import { campBuildingName } from './portal-copy.js';
import { art, cardTile, esc, icon } from './components/primitives.js';
import { storyForecast } from './story-forecast.js';
import { cardVisual } from './components/card-visual.js';
import { storyCopy } from './battle-stage-copy.js';
import { battleStage } from './battle-stage-view.js';
import { floorPackMarkup, packTitle, sourceBadge } from './floor-pack-view.js';
import { hamletLocale, trackEffect } from './hamlet-copy.js';
import { hamletMarkup, hamletScene, principalMax, toggleLoadout } from './hamlet-view.js';
import { cardMechanicDetails } from './reward-detail.js';
import { formatRelicRules, modernRelicView } from './relic-format.js';
import { label, translateReason, worldCopy } from './i18n.js';
import { effectiveFaceKey, storyFace } from './arc-faces.js';
import { routeStrip as buildRouteStrip } from './arc-route-copy.js';
import { forgeText, towerTranslator } from './tower-copy.js';
import { artSlot, cardView, enemyIntentView, formatCardRules, smithDiff, statusesOf } from './viewmodel.js';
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
const depthOf = pack => TOWER_DEPTHS[pack?.depthId];
const factions = { ...ACT2_FACTIONS, ...ACT3_FACTIONS };
const freightRules = { [ACT2_FREIGHT.id]: 'tideFlaskRule', [ACT3_FREIGHT.id]: 'bellClapperRule' };
const authoredRelics = { act2: ACT2_RELICS, act3: ACT3_RELICS };
const boundSkills = [...ACT2_BOUND_SKILLS, ...ACT3_BOUND_SKILLS];
const factionName = (id, locale) => eraText(factions[id]?.name, locale);
const factionPaths = {
  'leaf-vein': 'M4 20C2 9 9 3 21 3c0 12-6 19-17 17Zm-1 1L16 8M8 16l-1-5m5 1 5 1',
  'broken-ring': 'M19 7a9 9 0 0 0-13-2l2 3M4 9a9 9 0 1 0 17 1l-4 2',
  'stitched-banner': 'M4 3h16M6 3v17l6-3 6 3V3M12 5v2m0 2v2m0 2v2',
  'horned-bell': 'M9 7C5 7 3 5 3 3c0 4 0 7 4 8m8-4c4 0 6-2 6-4 0 4 0 7-4 8M4 18l3-4v-3a5 5 0 0 1 10 0v3l3 4ZM10 20a2 2 0 0 0 4 0',
};
function factionMark(id, locale) {
  const faction = factions[id];
  if (!faction) return '';
  return `<span class="tower-faction" data-faction="${faction.id}"><svg viewBox="0 0 24 24" aria-hidden="true"
    data-emblem="${faction.emblem}"><path d="${factionPaths[faction.emblem]}"/></svg>${esc(factionName(id, locale))}</span>`;
}
const act2Statuses = ['energized', 'overload', 'blood-cost'];
const rite = 'morning-rite';
const authoredStatuses = [...act2Statuses, rite];
const towerBackdrop = vm => vm.authored ? artSlot('portal', vm.pack) : backdrop(vm.palette);
const towerStatusText = (t, id, amount) => `${TOWER_STATUSES[id].icon} ${t(id, amount)}`;
const glyphs = { normal: 'combat', elite: 'elite', shop: 'shop', rest: 'rest', endpoint: 'boss', talk: 'talk',
  observe: 'observe', attack: 'combat', deliver: 'treasure', heal: 'rest', upgrade: 'anvil', back: 'advance',
  goods: 'treasure', cards: 'skill', relics: 'relic', stillness: 'blessing' };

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
const relicDetail = (item, locale, hint) => [item.scopeLabel, formatRelicRules(item, locale), hint].filter(Boolean).join(' · ');

export function towerVaultMarkup(state, vm) {
  const { base } = state, { locale, print, item } = vm, t = towerTranslator(locale);
  const salvage = (kind, id) => {
    const { gold } = resolveTowerVerb(state, `salvage-${kind}`, id).params?.camp ?? {};
    return gold ? fixed(`hamlet-salvage-${id}`, `${t('salvage')} ${gold}G`, `salvage-${kind}`, id) : '';
  };
  const relicRow = id => row(item(id).name, relicDetail(item(id), locale, relicHint(base, id, locale)), salvage('relic', id));
  const ordinary = base.vaultRelics.filter(id => classifyTowerRelic(id).kind === 'ordinary');
  const rare = base.vaultRelics.filter(id => classifyTowerRelic(id).storyRare);
  const jam = base.linkedJamId && { id: base.linkedJamId, cardId: FREQUENCY_JAM.id, upgraded: false };
  return Object.entries({ vaultCards: groupsOfCards(base.vaultCards).map(([card, ...rest]) => {
    const face = print(card), lock = jobLockLabel(state.equippedJobId ?? state.heroId, card, locale);
    const name = `${face.name}${rest.length ? ` ×${rest.length + 1}` : ''}`;
    const sell = salvage('card', card.id);
    if (!lock) return row(name, cardHint(base, card, locale, undefined, vm.story && print) || face.rules, sell);
    return `<div class="hamlet-row traveler-vault-row" data-job-locked>
      <div><strong>${esc(name)}</strong><small class="traveler-lock">${esc(lock)}</small></div>
      <div class="traveler-vault-actions">${button('vault-card-inspect', esc(t('inspectVaultCard')),
        `data-instance="${esc(card.id)}" aria-haspopup="dialog"`)}${sell}</div>
      <small>${esc(face.rules)}</small></div>`;
  }),
  vaultRelics: ordinary.map(relicRow), storyRares: rare.map(relicRow),
  keepsakes: base.keepsakes.map(id => row(item(id).name, relicDetail(item(id), locale))),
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
    (face ? p([print(masterwork).name, t('outboundRank', face.forgeRank), vm.story && print(face).rules].filter(Boolean).join(' · ')) : '') +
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
      const face = print(card), lock = jobLockLabel(state.equippedJobId ?? state.heroId, card, locale);
      if (lock) return field('vaultCardIds', card.id, face.name, lock, false, true);
      const rareCount = rareCards + Number(face.displayRarity === 'rare' && !vaultCardIds.includes(card.id));
      return pick('vaultCardIds', card.id, face.name, cardHint(base, card, locale, { rareCount }, vm.story && print) || face.rules);
    }).join('')) : ''}
    ${base.vaultRelics.length ? panel(t('relics'), base.vaultRelics.map(id => {
      const tiers = relicIds.includes(id) ? relicTiers : [...relicTiers, classifyTowerRelic(id)];
      return pick('relicIds', id, item(id).name, relicDetail(item(id), locale, relicHint(base, id, locale, {
        uncommonCount: tiers.filter(r => r.rarity === 'uncommon').length, rareCount: tiers.filter(r => r.rarity === 'rare').length,
      })));
    }).join('')) : ''}
    ${actives.length ? panel(t('active'), [pick('activeKeepsake', '', t('none'), '', true), ...actives.map(id =>
      pick('activeKeepsake', id, item(id).name, relicDetail(item(id), locale), true))].join('')) : ''}`;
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
  const detailOf = spoil => spoil.kind === 'relic' ? relicDetail(item(spoil.relicId), locale) :
    print(spoil.card ?? { ...byId(deck, spoil.instanceId), upgraded: true }).rules;
  const optional = (title, key, ids, name, detail) => ids.length ? panel(t(title),
    field(key, '', t('none'), '', !picks[key], false, { radio: true }) + ids.map(id =>
      field(key, id, name(id), detail(id), picks[key] === id, false, { radio: true })).join('')) : '';
  const kept = picks.keptIds ?? [];
  return { title: t(clear ? 'finishReturn' : 'recallTitle'), label: t(normalDraft ? 'skipRecall' : clear || peaceful ? 'finishReturn' : 'recall'), normalDraft, quote,
    body: `<div class="hamlet-manifest">${p(t(clear ? 'clearReturn' : peaceful ? 'peacefulReturn' : 'principalReturn', quote.principalReturned))}
      ${clear || peaceful ? p(t('principalReturn', quote.principalReturned)) : ''}
      ${p(t('earnedReturn', earnedLeft, quote.earnedReturned - quote.firstKilnPay))}
      ${quote.firstKilnPay ? p(t(state.kilnMode === 'tower' ? 'firstPayBanked' : 'firstUnlock', `${quote.firstKilnPay}G`)) : ''}${p(t('returnHP', quote.hpBeforeAid, quote.hpAfterAid))}</div>
      ${reason === 'emergency-recall' ? p(t('emergency')) : ''}
      ${!clear && !peaceful ? quote.d < 2 ? p(t('earlyReturn')) : !keepCap || !eligibleSpoils.length ? p(t('noSpoils')) : '' : ''}
      ${!clear && !peaceful && keepCap && eligibleSpoils.length ? panel(t('keepChoice', keepCap), eligibleSpoils.map(spoil =>
        field('keptIds', spoil.id, nameOf(spoil), detailOf(spoil), kept.includes(spoil.id), kept.length >= keepCap && !kept.includes(spoil.id))).join('')) : ''}
      ${quote.autoVaultedStoryRares.length ? p(`${t('guaranteed')}: ${quote.autoVaultedStoryRares.map(id => item(id).name).join(', ')}`) : ''}
      ${clear ? optional('clearDraft', 'finalDraftCardId', quote.draft, id => print({ id, cardId: id }).name,
        id => print({ id, cardId: id }).rules) +
        optional('clearRelic', 'commissionRelicId', quote.commissionRelics, id => item(id).name,
          id => relicDetail(item(id), locale)) : ''}` };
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
    attack.ally ? `${t('allyBattle')} · ${eraText(attack.ally.assistName ?? attack.ally.name, locale)}` : t('noAlly'),
    ...(attack.quote ? endpoint(-1) : towerEffectsText(vm, attack.forecast)), t('carryCap', leg.hp)];
  if (freight) return [t('buyExact', t(freight), t('goldShort', quote.freight))];
  if (verb === 'deliver') return [delivery(t, quote), ...endpoint(1)];
  if (offer) {
    const name = offer.kind === 'card' ? print({ id: offer.id, cardId: offer.id }) : item(offer.id);
    return [t('buyExact', name.name, t('goldShort', offer.price)), name.category === 'relic' ? relicDetail(name, locale) : name.rules || name.description].filter(Boolean);
  }
  if (bargain) return [warning && t('closesAddress', item(warning.closesAddressWith).name),
    ...towerEffectsText(vm, bargain.forecast, findChoice(state, verb))].filter(Boolean);
  if (service) return [`−${t('goldShort', service.cost)} · ${t('healed', service.heal)}`];
  if (upgrade) return [upgradeDetail(vm, byId(leg.deck, upgrade)), t('healed', heal)];
  if (verb === 'stillness') return [t('healed', heal), t('stillnessWard')];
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
  const layout = towerFloorPack(id).layout, route = routeOf(state);
  if (layout !== 'climb11') return { ids: [id], services: layout === 'district4' ? towerDistrictSlots(state).filter(slot => !slot.used).length :
    Number(!Object.hasOwn(state.chronicleLedger.services, state.activeLeg.world)) };
  const last = route?.rows.at(-1);
  return { ids: [id], from: state.activeLeg.transit ? 11 : last ? last.r + Number(last.done || state.activeLeg.scene.kind === 'reward') : 1 };
}

// Authored Tower floors are not part of the Era deal table. Reuse the Tower lookup for the
// already visited row, without opening any new doors or changing the journal.
function visitedTowerEvent(state, { r, col }) {
  const leg = state.activeLeg;
  return towerAuthoredPack(leg.packId) ? currentTowerEvent({ ...state, activeLeg: { ...leg, scene: { kind: 'event', r, col } } }) :
    eraEventOnNode(eraNodesAt(state.seed, leg.world, towerFloorPack(leg.packId).star, r)[col]);
}

export function towerPackMarkup(state, locale) {
  const { ids, from = 1, services } = towerPackInfo(state);
  const legacy = ids.filter(id => !towerAuthoredPack(id));
  const t = towerTranslator(locale);
  return (legacy.length || !ids.length ? floorPackMarkup(locale, { ids: legacy, from, services }) : '') +
    ids.map(towerAuthoredPack).filter(Boolean).map(pack => {
      const { fights, events, cardIds, world } = pack;
      return `<section class="floor-pack-summary"><h3>${esc(commissionLabel(pack, locale))}</h3>
        ${p(t('authoredPackCounts', fights.normal.length, 1, events.length, 1))}${p(t('authoredPool', cardIds.length, authoredRelics[world].length))}
        ${state.activeLeg ? p(`${t('authoredSlots')}: ${ERA_ROWS.length - from + 1}`) : ''}</section>`;
    }).join('');
}

export function towerOutcome(state) {
  const leg = state.activeLeg;
  if (!leg || leg.routeKind !== 'chronicle') return null;
  const { kind, address } = leg.scene;
  const last = routeOf(state)?.rows.at(-1);
  if (kind === 'map' && last?.receipt?.[0] === 'minigame') {
    const receipt = last.receipt[1];
    return { minigame: receipt, event: { title: { en: tableVersionLabel(receipt.gameId, 'en'), 'zh-CN': tableVersionLabel(receipt.gameId, 'zh') } },
      text: { en: minigameReceiptText(receipt, 'en'), 'zh-CN': minigameReceiptText(receipt, 'zh') } };
  }
  const event = kind === 'district' && address ? currentTowerEvent(state) : kind === 'map' && last && [3, 6].includes(last.r) ?
    visitedTowerEvent(state, last) : null;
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
      const [name, logisticsCost] = state.activeLeg.routeKind === 'commission' ? label.split(' · ') :
        [vm.authored && price ? label.split(' · ')[0] : label];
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
      const jobReason = !entry.sold && entry.unavailableReason?.[travelerLanguage(locale)];
      const name = entry.sold ? t('soldStockSlot').split(' · ')[0] :
        !face || (entry.unavailable && !jobReason) ? t('emptyStockSlot').split(' · ')[0] : face.name;
      return describe(`buy-${entry.slot}`, name, 'buy', entry.slot, {
        ...face, id: `buy-${entry.slot}`, name, price: entry.price, micro: jobReason || face?.scopeLabel || face?.micro,
        ...(jobReason && { disabledReason: jobReason }),
      });
    })];
  }
  if (scene.kind === 'rest') {
    const rest = describe('heal', t(vm.act3 ? 'rest' : 'heal'), 'rest', null,
      { micro: t('healed', resolveTowerVerb(state, 'rest').params.heal) });
    const smith = describe('upgrade', t(vm.act3 ? 'smith' : 'upgrade'), 'rest', null, {}, true);
    return [rest, smith, ...(vm.stillness ? [describe('stillness', t('stillness'), 'stillness', null,
      { micro: t('stillnessRule') })] : discovery)];
  }
  return discovery;
}

function storyRoute(state, pack, arcView, locale, supplied) {
  const leg = state.activeLeg;
  if (leg?.routeKind !== 'chronicle' || leg.peaceful || leg.transit || pack?.layout !== 'climb11') return null;
  if (supplied !== undefined) return supplied;
  const { row, contract } = arcView;
  const rows = Number.isInteger(row) ? towerMap(state).slice(row, row + 2)
    .map(nodes => ({ row: nodes[0]?.r, types: nodes.map(node => node.type) })) : [];
  return buildRouteStrip({ depth: leg.depthId, row, contract, rows, locale });
}

function installedRivet(leg, arcView, id) {
  if (!id || leg?.depthId !== 'tower:22' || !['kiln:year10', 'kiln:rebel1'].includes(leg.routeId) ||
      leg.peaceful || leg.transit || leg.routeKind !== 'chronicle' || arcView.pending?.kind === 'refit') return null;
  const card = byId(leg.deck, id);
  return card && arcView.legacy?.pairs?.some(pair => pair.id === id) &&
    byId(arcView.legacy.cards ?? [], id)?.cardId === card.cardId ? id : null;
}

function rivetState(scene, instance, installed) {
  const id = scene.combat ? scene.origin?.opening?.refitId : installed;
  return !id || id !== instance.id ? 'none' : scene.combat && scene.tower?.refitUsed ? 'spent' : 'ready';
}

const rivetRule = (rivet, en) => rivet === 'ready' ? (en ? 'Rivet ready +3 Block' : '铆钉可用 +3 甲') :
  rivet === 'spent' ? (en ? 'Rivet spent' : '铆钉已用') : '';

export function towerModel(state, locale, { subhand, dismissed, arcView, routeStrip, storyInspector } = {}) {
  if (arcView && locale === 'zh-CN') locale = 'zh';
  const t = towerTranslator(locale), view = hamletScene(state), leg = state.activeLeg;
  const { scene } = view, { kind, combat, address } = scene;
  const pack = towerFloorPack(leg?.packId), world = leg?.world, stars = pack?.star;
  const authored = Boolean(towerAuthoredPack(pack?.id)), act3 = world === 'act3', depth = depthOf(pack);
  const stillness = act3 && kind === 'rest' && !leg.stillnessUsed;
  const node = currentTowerNode(state), event = currentTowerEvent(state), battleEvent = combat && leg.routeKind === 'chronicle' && node?.type === 'event' &&
    visitedTowerEvent(state, node);
  const assistDef = combat?.cards.find(def => def.id.startsWith('assist-'));
  const person = assistDef && battleEvent?.cast.find(person => assistDef.id === `assist-${battleEvent.id}-${person.id}`);
  const ally = person && { ...person, assistDef: authored ? { ...assistDef, art: undefined } : assistDef,
    assistName: person.assistName ?? person.name };
  // Stored off-job cores, Vault cards and preserved shop stock need their
  // actual faces. This is a display catalog only, never an offer pool.
  const outfits = state.equippedJobId ? TRAVELER_JOBS.flatMap(job => [...job.starterCards, ...job.jobCards]) : [];
  const defs = [...new Map([...outfits, ...eraCardCatalog(view), ...(combat?.cards ?? []), ...towerDefinitions]
    .map(def => [def.id, def])).values()];
  const story = arcView && {
    key: storyInspector?.key ?? JSON.stringify([arcView.campaignId, arcView.revision, leg?.legId]),
    renderFace: (stack, options) => (storyInspector?.renderFace ?? cardVisual)(stack,
      { ...options, surface: 'inspector', rivet: stack.rivet }),
  };
  const installed = story && !combat ? installedRivet(leg, arcView, storyInspector?.refitId) : null;
  const { print, zone } = towerPrinter(view, locale, defs, ally, story, installed);
  const item = id => {
    // A projected contract can name material outside this Tower catalog.
    if (arcView?.contract && arcView.contract.itemId === id && !ROUTE_FREIGHT_IDS.includes(id) && !Object.hasOwn(freightRules, id)) {
      return { ...artSlot('treasure'), category: 'cargo', type: 'cargo', definitionId: id,
        stackKey: `cargo:${id}`, typeLabel: t('cargo'), name: t('cargo'), hooks: [] };
    }
    return towerItem(id, locale, defs);
  };
  const pileZones = combat ? ['drawPile', 'discardPile', 'exhaustPile'].map(id => zone(id, combat[id])) : [];
  const run = zone('run', view.deck), items = inspectorZone('items', view.items.map(item), t('items'));
  let inspectorZones = [run, items, ...pileZones];
  if (story) {
    items.primary = 'relics';
    const [draw, discard, exhaust] = combat ? pileZones : ['drawPile', 'discardPile', 'exhaustPile'].map(id =>
      ({ id, name: label(locale, 'inspectorZone', id), available: false, disabledReason: locale === 'zh' ? '仅战斗中' : 'Combat only' }));
    inspectorZones = [run, draw, discard, items, exhaust];
  }
  const service = kind === 'junction' && leg.peaceful && eraPeacefulSite(world, stars);
  const outcome = arcView || dismissed === state.revision ? null : towerOutcome(state);
  const phase = combat ? 'combat' : outcome && kind === 'map' ? 'outcome' : ['event', 'shop', 'rest', 'endpoint'].includes(kind) ? 'node' : kind === 'clear' ? 'reward' : kind;
  const room = ['node', 'outcome'].includes(phase) || service || Boolean(address) || (kind === 'junction' && !!node);
  const vm = { locale, phase, band: !leg ? 'hamlet-base' : combat ? 'combat' : room ? 'climb-node' : `climb-${phase}`,
    world, stars, node, event, service, outcome, pack, view, authored, act3, stillness,
    palette: authored ? pack.art.endsWith('/f22-marsh.webp') ? 'marsh' : pack.art.endsWith('/f21-kiln.webp') ? 'kiln' : 'spire' :
      world === 'preview' ? 'previewBoundary' : world ?? 'base',
    floor: authored ? depth.floor : leg?.routeKind === 'chronicle' && world === 'kiln' ? TOWER_DEPTHS[leg.depthId].floor : floors[world] ?? 20,
    maxHp: view.maxHP, print, item, cards: [], entities: [],
    inspectorZones, ...(story && { story, routeStrip: storyRoute(state, pack, arcView, locale, routeStrip),
      relicCount: items.stacks.reduce((n, stack) => n + (stack.category === 'relic' ? stack.count : 0), 0),
      previewUpgrade: card => print(upgradeInstance(card)),
    }) };
  // Keep the live scene private. The battle preview receives its own engine state.
  if (story) {
    const { seed, ...publicView } = view;
    vm.view = combat ? { ...publicView, scene: { kind, r: scene.r } } : publicView;
  }
  if (kind === 'minigame') return { ...vm, band: 'minigame' };
  if (!leg) return vm;
  if (combat) return towerBattleModel(state, vm, battleEvent, defs, pileZones, arcView);
  // Public choices own the noncombat controls, including the endpoint price.
  if (arcView) return { ...vm, band: 'arc-stage' };
  const site = service || (node?.type === 'endpoint' ? (authored ? pack : EXPEDITION_WORLDS[world]).endpoint : null);
  const targets = phase === 'outcome' || !room ? [] : event ? [...event.cast.map(person => ({ ...person, entityKind: 'character' })),
    ...event.fixtures.map(prop => ({ ...prop, entityKind: 'object' }))] : site?.targets ?? [ERA_ROW_FIXTURES[node?.type]].filter(Boolean);
  const bossArt = { colossus: 'piston-colossus', sovereign: 'sovereign-of-shards' };
  vm.entities = targets.map(entity => ({ ...entity,
    name: eraText(entity.name, locale) ?? t(({ 'shop-counter': 'shopCounter', 'rest-bench': 'restBench' })[entity.id] ?? entity.id),
    ...artSlot(entity.icon ?? (entity.entityKind === 'character' ? 'player' : 'observe'), authored && entity.faction ? null : entity,
      bossArt[entity.id] && { art: `./assets/art/enemies/${bossArt[entity.id]}.webp` }) }));
  vm.spent = kind === 'district' && Object.hasOwn(state.districtUses, address);
  vm.title = eraText((event ?? outcome?.event)?.title, locale) ?? t(({ junction: service ? world === 'kiln' ? 'newOrder' : stars === 0 ? 'marshOrder' : 'marshChaos' :
    node ? world === 'kiln' ? 'foundry' : 'shoal' : 'chooseRoute', district: 'reconstruction', previewBoundary: 'threshold', map: 'climbMap',
    clear: 'clearReceipt', reward: 'draftTitle', endpoint: world === 'kiln' ? 'foundry' : 'shoal' })[kind] ?? kind);
  if (authored && ['junction', 'map', 'endpoint'].includes(kind) && !outcome) vm.title = eraText(pack.title, locale);
  vm.paragraphs = outcome ? storyParagraphs(eraText(outcome.text, locale)) : authored && kind === 'endpoint' ?
    [t(`${world}F${depth.floor}`)] : stillness ? [t('stillnessIntro')] : eraStory(view, vm);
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

export function towerMarkup(state, vm, { page, narrative, arcStage, arcArt, story } = {}) {
  const { locale, view, phase, pack } = vm, t = towerTranslator(locale), leg = state.activeLeg;
  if (!leg) return hamletMarkup(state, vm, { page, narrative });
  const { scene } = leg, { kind } = scene;
  if (kind === 'minigame') {
    const game = minigameMarkup(scene.view, locale, { story: true, gameId: scene.gameId, host: story?.table ?? { kind: 'story' },
      ...story?.transition });
    return arcStage ? game.replace('</header>', () => arcStage + '</header>') : game;
  }
  if (phase === 'combat' && vm.storyBattle) {
    const renderFace = (card, { locale }) => cardVisual(card.hint ? { ...card, micro: null, rules: null } : card, {
      locale, surface: 'hand', hint: card.hint, rivet: card.rivet,
    });
    // The presenter includes spent Guard choices as disabled text buttons.
    // Keep Pause and Journey intact and show eligibility in combat details.
    const toolbar = arcStage ?? '';
    const action = vm.storyBattle.escort?.eligible ? toolbar :
      toolbar.replace(/<button\b[^>]*data-arc-action="escort-guard"[^>]*>[^<]*<\/button>/g, '');
    return battleStage(vm, { job: leg.jobId ?? state.heroId, page, narrative, persona: vm.persona, arcArt,
      action, cues: towerBattleCues(vm), story: { ...vm.storyBattle, ...story, renderFace } });
  }
  const recall = button('hamlet-recall', esc(t(kind === 'clear' ? 'finishReturn' : 'recall')), 'aria-haspopup="dialog"');
  const onward = (leg.peaceful || leg.transit) && resolveTowerVerb(state, 'next-floor').allowed &&
    fixed('next-floor', t('onwardCamp'), 'next-floor');
  const badge = vm.authored ? `<span class="floor-pack-badge">F${vm.floor}</span>` : sourceBadge(pack?.id);
  const rating = `<span class="worlds-rating"${vm.authored ? '' : ` data-chaos="${vm.stars}"`}>${esc(vm.authored ? t(vm.world) : eraRating(locale, vm.world, vm.stars, true))}</span>`;
  const echo = leg.routeKind === 'commission' ? `<span class="hamlet-echo-badge">${esc(t('commission'))}</span>` : '';
  const hud = worldsHud(view, vm, t, travelerIdentity(leg.jobId ?? state.heroId, locale));
  if (phase === 'combat') return battleStage(vm, { hud, job: leg.jobId ?? state.heroId, page, narrative, persona: vm.persona, arcArt,
    meta: arcStage != null ? `${rating} ${echo}` : `${rating} ${badge} ${echo}`, action: arcStage ?? recall, cues: towerBattleCues(vm) });
  const svg = arcArt?.backdrop?.(arcArt.depth, 'tower');
  const background = svg ? `<span class="art backdrop" aria-hidden="true">${svg}</span>` : art(towerBackdrop(vm), 'backdrop');
  const block = (body, cls = '') => `<main class="stage ${cls}" data-testid="stage">${background}${body}</main>`;
  if (arcStage && leg.world === 'kiln' && leg.routeKind === 'chronicle' && !leg.transit && !leg.peaceful &&
      ['tower:21', 'tower:22', 'tower:23'].includes(leg.depthId)) {
    const receipt = kind === 'map' && towerOutcome(state)?.minigame;
    const xp = story?.toleranceXP;
    const cue = receipt ? `<details data-story-table-result><summary>${esc(tableVersionLabel(receipt.gameId, locale))}</summary>
      ${p(minigameReceiptText(receipt, locale))}</details>` :
      Number.isInteger(xp) && towerMinigameEntry(state) === 'kiln-cup-duel/2' ?
        `<p class="arc-note" data-tolerance-xp="${xp}">${locale === 'zh' ? '酒量' : 'Tolerance'} · ${xp} XP</p>` : '';
    if (cue) arcStage = arcStage.replace('<div class="arc-stage-body">', match => match + cue);
  }
  if (arcStage != null) return `<div style="grid-row:1/-1;display:flex;flex-direction:column;min-height:0;height:100%">
    ${hud}<main class="stage" data-testid="stage" data-arc="tower" style="min-height:0;flex:1;padding:0">
    ${background}<div data-arc-stage-host>${arcStage}</div></main></div>`;
  const title = heading(vm.title), paragraphs = vm.paragraphs.map(p).join('');
  if (['climb-junction', 'climb-map'].includes(vm.band)) return `${hud}${block(`<div class="hamlet-map">
    <div class="climb-map-heading">${title}<div>${rating} ${badge} ${echo}</div>${echo ? p(t('echoLine')) : ''}</div>${routeMarkup(state, vm, t)}</div>`)}${nav(recall)}`;
  if (vm.band === 'climb-district') return `${hud}${block(`<div class="stage-content era-overview">${title}${rating}${paragraphs}
    <div class="era-addresses">${towerDistrictSlots(state).map(({ address, used }) => button(`address-${address}`,
      `<strong>${esc(eraText(byId(ERA_EVENTS.kiln[0], address).title, locale))}</strong><small data-address-used="${used}">${esc(t(used ? 'spentAddress' : 'availableService'))}</small>`,
      `data-world-fixed="address" data-era-entity="${address}"`)).join('')}</div>
    ${hasTowerKilnSenateSeat(state) ? `<aside class="era-seat">${p(t('decodedTapes'))}${p(t('permanentSeat'))}</aside>` : ''}</div>`)}${nav(onward, recall)}`;
  if (kind === 'revisit') return `${hud}${block(`<div class="stage-content era-overview">${heading(floorLabel(leg.depthId, locale))}${rating}${p(t('revisit'))}</div>`)}${nav(recall)}`;
  const hand = `<div class="hand worlds-hand${vm.stillness ? ' tower-stillness-hand' : ''}" data-testid="hand" data-count="${vm.cards.length}" style="--wide-columns:${Math.max(1, vm.cards.length)}">
    <div class="card-row">${vm.cards.map(card => {
      const tile = cardTile(card, { locale, lod: card.lod, microOnly: !card.lod });
      return card.direct ? tile.replace('data-card-id=', 'data-control=').replace(' aria-pressed="false"', '') : tile;
    }).join('')}</div></div>`;
  if (phase === 'reward') return `${hud}${block(`<div class="stage-content">${title}${rating}${echo}${p(t(kind === 'clear' ? 'clearReturn' : 'draftHint'))}</div>`)}
    <section class="tray worlds-tray" aria-label="${esc(t('cardTray'))}">${kind === 'reward' ? hand : ''}${nav(
      kind === 'reward' && button('skip-draft', esc(t('skipDraft'))), recall)}</section>`;
  const arrival = [vm.authored ? eraText(pack.title, locale) : leg.world === 'kiln' && state.kilnMode === 'tower' && leg.routeKind === 'chronicle' && !leg.peaceful ? floorLabel(leg.depthId, locale) : t(vm.world), scene.r && t('climbRow', scene.r), vm.spent && t('spentAddress')].filter(Boolean).join(' · ');
  const logistics = echo && vm.event;
  const actions = kind === 'district' ? [fixed('all-addresses', t('districtBack'), 'address'), onward] : phase === 'outcome' ?
    [button('continue-outcome', esc(t('continueRoute')))] : [
      ...(kind === 'junction' ? [onward] : []), ...(['shop', 'rest', 'event'].includes(kind) && !logistics ?
        [fixed('pass', t('leaveNode'), 'pass', null, !resolveTowerVerb(state, 'pass').allowed)] : [])];
  const gameId = towerMinigameEntry(state);
  return `${hud}<div class="climb-arrival worlds-arrival" data-testid="worlds-arrival"><span>${logistics ? echo : esc(arrival)} ${badge}</span>${rating}</div>
    ${block(`<div class="climb-story-heading">${title}${button('read-story', icon('observe'),
      `aria-haspopup="dialog" aria-label="${esc(t(vm.outcome ? 'readOutcome' : 'readStory'))}"`)}</div>
      <div class="climb-story" tabindex="0" role="region" aria-label="${esc(t('storyRegion'))}">${paragraphs}
        ${vm.quotes.length ? `<p class="climb-quotes">${vm.quotes.map(line => `<span>${esc(line)}</span>`).join('')}</p>` : ''}</div>
      <div class="worlds-targets" data-target-count="${vm.entities.length}" style="--targets:${Math.max(1, vm.entities.length)}">${vm.entities.map(entity =>
    `<button type="button" class="actor worlds-target" data-target-id="${esc(entity.id)}" data-testid="target-${esc(entity.id)}">
      ${factionName(entity.faction, locale) ? `<span class="tower-target-faction"><strong>${esc(entity.name)}</strong>${factionMark(entity.faction, locale)}</span>` :
        `${art(entity)}<span><strong>${esc(entity.name)}</strong><small>${esc(t(entity.entityKind))}</small></span>`}</button>`).join('')}</div>`,
    `climb-story-stage${vm.authored ? ' tower-authored-scene' : ''}${vm.authored && kind === 'endpoint' ? ' tower-authored-endpoint' : ''}${logistics ? ' hamlet-logistics' : ''}`)}
    <div class="worlds-forecast" data-testid="worlds-forecast"><div data-forecast-lane="narrative" data-testid="forecast-narrative">${esc(narrative)}</div>
      <div data-forecast-lane="mechanics" data-testid="forecast-mechanics">${esc(vm.stillness ? t('restHint') : vm.entities.length ? t('gesture') : '')}</div></div>
    ${hand}${nav(...actions, gameId && button(minigameControl(gameId, 'enter'),
      esc(tableVersionLabel(gameId, locale)),
      'class="minigame-entry" aria-haspopup="dialog"'), recall)}`;
}

const floorLabel = (id, locale) => {
  const depth = TOWER_DEPTHS[id];
  return `F${depth.floor} ${eraText(depth.title, locale)}`;
};
const branchLabel = (route, t) => t(route.routeId.startsWith('kiln:rebel') ? 'supplyLine' : route.routeId.split(':')[1]);
const commissionLabel = (pack, locale) => `F${depthOf(pack)?.floor ?? pack.floor} · ${packTitle(pack, locale)}`;
function destinationLabel(state, kind, id, locale) {
  const t = towerTranslator(locale);
  if (kind === 'commission') return commissionLabel(towerFloorPack(id), locale);
  const route = towerEmbarkRoute(state, id);
  if (id === 'side:marsh') return t('sideRoute');
  if (id.startsWith('kiln:epilogue')) return branchLabel(route, t);
  if (towerAuthoredPack(route.sourcePackId)) return floorLabel(id, locale);
  if (state.kilnMode === 'legacy-era') return `${t('legacyEra')} · ${eraRating(locale, 'kiln', route.star)}`;
  return `${floorLabel(id, locale)} · ${branchLabel(route, t)}`;
}

export function towerDestinationMarkup(state, locale, activeSection) {
  const t = towerTranslator(locale);
  const pick = (kind, id, name, note) => button(`hamlet-destination-${id}`,
    `<strong>${esc(name)}</strong>${note ? `<small>${esc(note)}</small>` : ''}`,
    `data-hamlet-destination="${kind}" data-destination="${esc(id)}"`);
  if (activeSection === 'echo') {
    const packs = towerCommissionPacks(state);
    return panel(t('commission'), packs.length ? packs.map(id =>
      pick('commission', id, destinationLabel(state, 'commission', id, locale), state.openCommission && t('resumeEcho'))).join('') :
      p(t('noCommissions')));
  }
  const ids = towerDestinations(state);
  const section = act => {
    const depths = ids.filter(id => TOWER_DEPTHS[id]?.act === act);
    return depths.length ? panel(t(`act${act}`), depths.map(id => pick('chronicle', id, floorLabel(id, locale))).join(''), `tower-act${act}`) : '';
  };
  const main = ids.filter(id => id !== 'side:marsh' && (TOWER_DEPTHS[id]?.act ?? 1) === 1).map(id =>
    state.kilnMode === 'tower' && id.startsWith('tower:') ?
      pick('chronicle', id, floorLabel(id, locale), branchLabel(towerEmbarkRoute(state, id), t)) :
      pick('chronicle', id, destinationLabel(state, 'chronicle', id, locale), id === state.epilogueRouteId ? t('epilogue') : null));
  return panel(t('act1'), main.join(''), 'tower-act1') +
    (ids.includes('side:marsh') ? panel(t('sideRoute'), pick('chronicle', 'side:marsh', t('embark'),
      eraRating(locale, 'marsh', state.stars.marsh)), 'tower-side') : '') +
    section(2) + section(3) + (state.act3Complete ? completionSummary(state, t) : '');
}

function completionSummary(state, t) {
  const { outcome } = state.milestones.find(seal => seal.depthId === 'tower:29');
  return `<aside class="tower-complete" data-testid="act3-complete"><strong>${esc(t('towerComplete'))}</strong>
    ${p(t('finalSeal', t(outcome === 'duel-win' ? 'finalDuel' : 'finalDeliver')))}</aside>`;
}

export const embarkQuote = (state, { kind, id, loadout }) =>
  resolveTowerVerb(state, 'embark', id, { routeKind: kind, loadout });
const needsVaultPick = result => result.reasonKey?.endsWith(': needsVaultPick');
const branchOffer = (t, branches, locale) => `<div class="tower-boundary">${p(t('branchLock'))}
  ${p(`${t('duel')}: ${eraText(branches.duel, locale)}`)}${p(`${t('deliver')}: ${eraText(branches.deliver, locale)}`)}</div>`;

function endpointForecast(state, { locale, world, stars }, direction, nextStop) {
  const t = towerTranslator(locale), leg = state.activeLeg;
  if (leg.routeKind === 'commission') return [t('echoLine')];
  if (towerAuthoredPack(leg.packId)) {
    const next = TOWER_DEPTHS[`tower:${TOWER_DEPTHS[leg.depthId].floor + 1}`];
    const quote = towerQuotes(state);
    return [direction < 0 ? t('duelQuote', quote.duel.hp) : null,
      next ? t('nextFloor', floorLabel(next.depthId, locale)) : t('sealFinal')].filter(Boolean);
  }
  if (world === 'kiln' && state.kilnMode === 'tower') {
    if (nextStop) return [t('branchLock'), eraText(nextStop, locale), t('firstUnlock', '60G'), t('sideUnlocked')];
    return leg.depthId === 'tower:23' ? [t('nextFloor', floorLabel('tower:24', locale)), t(state.kilnBranch === 'duel' ? 'epilogue0' : 'epilogue6')] :
      [t('nextFloor', floorLabel('tower:23', locale))];
  }
  return [t('outcome', eraRating(locale, world, stars), eraRating(locale, world, stars + direction)),
    leg.transit ? t('transit') : world === 'kiln' && !state.chronicleLedger.cleared.kiln && t('firstUnlock', '60G')].filter(Boolean);
}

function unlockHint(base, kind, item, locale, counts) {
  const need = upgradeRequirementHint(kind, item, counts);
  if (!need || base.tracks[need.trackId] >= need.level) return '';
  const lang = hamletLocale(locale), track = HAMLET_TRACKS[need.trackId];
  return towerTranslator(locale)('unlock', campBuildingName(track.buildingId, locale), track.name[lang], need.level);
}
function cardHint(base, card, locale, counts, storyPrint) {
  const t = towerTranslator(locale);
  if (isMasterworkCard(card.cardId)) {
    const face = masterworkLoanFace(card, base.tracks.instruction);
    return [t('forgeRank', card.forgeRank ?? 0), storyPrint && storyPrint(card).rules, t('masterworkGate'),
      face && t('outboundRank', face.forgeRank), storyPrint && face && face.forgeRank !== card.forgeRank && storyPrint(face).rules]
      .filter(Boolean).join(' · ');
  }
  return unlockHint(base, 'card', card, locale, counts);
}
const relicHint = (base, id, locale, counts) => unlockHint(base, 'relic', id, locale, counts);

function towerItem(id, locale, defs) {
  const t = towerTranslator(locale), def = towerRelicDefinition(id);
  if (Object.hasOwn(freightRules, id)) return { ...artSlot('treasure'), category: 'cargo', type: 'cargo', definitionId: id,
    stackKey: `cargo:${id}`, name: t(id), typeLabel: t('cargo'), displayRarity: 'none', description: t(freightRules[id]), hooks: [] };
  if (authoredRelics[def?.world] || id === 'thin-anvil-plate') return modernRelicView(def, locale, {
    floor: { kiln: 22, act2: 24, act3: 27 }[def.world],
    faction: factionName(def.faction, locale) ?? t(def.faction),
    origin: authoredRelics[def.world] && t(def.world), definitions: defs,
  });
  return itemView(id, locale, defs);
}

function copyCard(def, instance, defs, locale, heroId, hpLossCount, storyScene) {
  const t = towerTranslator(locale);
  const view = { ...cardView(def, instance.id, defs, locale, heroId),
    mechanicDetails: cardMechanicDetails(def, locale),
    name: locale === 'zh' ? `${def['zh-CN']}${def.flags.upgraded ? '+' : ''}` : def.name };
  const plate = def.effects.find(effect => effect.status === 'temper-plate');
  const base = plate ? formatCardRules({ ...def, effects: def.effects.filter(effect => effect !== plate) }, defs, locale) : view.rules;
  const rank = instance.forgeRank ?? 0;
  if (def.masterwork && storyScene) {
    const remaining = def.masterworkRemaining;
    const effectiveRank = masterworkRank(instance) + Number(remaining != null && storyScene.tower.temperUpgrades.includes(instance.id));
    // forgeText takes base damage, never the already empowered combat hit.
    const baseDef = remaining == null ? def : byId(storyScene.combat.cards, def.id);
    const damage = baseDef.effects.find(effect => effect.type === 'attack').amount;
    const text = forgeText({ rank: effectiveRank, remaining, damage, nextRank: rank + 1, locale });
    return { ...view, upgraded: false, forgeRank: rank, effectiveRank, masterworkRemaining: remaining,
      name: remaining == null ? `${view.name} +${rank}` : view.name,
      micro: remaining == null ? text.micro : remaining ? t('charges', def.effects[0].amount, remaining) : text.rules,
      rules: text.rules, next: text.next, mechanicDetails: [] };
  }
  if (def.masterwork) {
    const damage = def.effects[0].amount;
    const badge = def.masterworkRemaining == null ? t('forgeRank', rank) : t('charges', damage, def.masterworkRemaining);
    return { ...view, name: def.masterworkRemaining == null ? `${view.name} +${rank}` : view.name,
      micro: badge, rules: `${badge} · ${t('masterwork')}: ${t('forgeRule')}` };
  }
  if (def.temper) return { ...view, micro: t('temper', def.temper), rules: `${base} · ${t('temper', def.temper)}. ${t('temperRule')}` };
  if (plate) return { ...view, micro: t('plateShort', plate.amount), rules: `${base} · ${t('plate', plate.amount)}. ${t('plateRule')}` };
  if (def.id === 'overheat') return { ...view, micro: t('overheatMicro'), rules: t('overheatRule') };
  if (def.id === 'pain' || def.id === 'doubt') return { ...view,
    micro: t(def.id === 'pain' ? 'painCost' : 'doubtNext', 1), rules: t(`${def.id}Rule`) };
  const custom = def.effects.filter(effect => authoredStatuses.includes(effect.status));
  const descriptions = custom.map(effect => t(effect.status, effect.amount));
  const skill = boundSkills.find(skill => skill.card.id === def.id);
  const self = def.selfHpCost;
  const scale = def.hpLossScale, damage = scale && def.effects.find(effect => effect.type === 'attack').amount;
  const scaled = hpLossCount != null && scale && t('scaledFace', damage, hpLossCount);
  const body = def.effects.filter(effect => !custom.includes(effect) && !(scale && effect.type === 'attack'));
  const baseDamage = scale && (damage - scale * Math.min(hpLossCount ?? 0, 4));
  if (custom.length || def.heavy || skill || self || scale) return { ...view, scaled,
    rules: [self && t('selfCost', self), scaled, scale && t('hpScale', baseDamage, scale),
      body.length && formatCardRules({ ...def, effects: body }, defs, locale),
      ...descriptions,
      custom.some(effect => effect.status === rite) && t('riteRule'), def.heavy && t('stanceRule'),
      def.id === 'borrow-the-vein' && t('bloodRule'), skill && t('destruction')].filter(Boolean).join(' · '),
    micro: [self && t('selfShort', self), scaled, ...descriptions, skill && t('floorBound')].filter(Boolean).join(' · ') || view.micro };
  return view;
}
const towerDefinitions = [...TOWER_CARDS, ...TOWER_CURSES, ...ACT2_LOCAL_CARDS, ...ACT3_LOCAL_CARDS, ...boundSkills.map(skill => skill.card)]
  .map(def => towerCardDefinition(def.id));
const towerIds = new Set(towerDefinitions.map(def => def.id));
const localCard = id => towerIds.has(id);
const stackKeyOrder = (a, b) => a.stackKey < b.stackKey ? -1 : a.stackKey > b.stackKey ? 1 : 0;
// Ordinary deck cards and Tower-local cards share no definition namespace, so
// each group is merged exactly once by its own printer and only then joined.
// Namespacing the already-merged keys keeps the two lists from ever collapsing
// into one another; Draw pile order is normalized by printed public data.
export function towerInspectorZone(id, instances, { name, print, zone }) {
  const ordinary = [], local = [];
  for (const instance of instances) (localCard(instance.cardId) ? local : ordinary).push(instance);
  const printed = zone(id, ordinary);
  const tower = inspectorZone(id, local.map(instance => {
    const { id: ignored, ...face } = print(instance);
    return { ...face, category: 'card', definitionId: instance.cardId,
      stackKey: JSON.stringify(['tower-card', instance.cardId, Boolean(instance.upgraded), instance.forgeRank ?? 0]) };
  }), name);
  const stacks = [
    ...printed.stacks.map(stack => ({ ...stack, stackKey: JSON.stringify(['normal-card', stack.stackKey]) })),
    ...tower.stacks,
  ];
  if (id === 'drawPile') stacks.sort(stackKeyOrder);
  return { id, name, count: instances.length, stacks };
}

function upgradeInstance(card) {
  return isMasterworkCard(card.cardId) ? { ...card, upgraded: false, forgeRank: masterworkRank(card) + 1 } :
    { ...card, upgraded: true };
}

// The old picker can request both upgrade dimensions. Normalize before either
// printer sees the instance, including ordinary cards with a stray forge rank.
function printableInstance(card) {
  if (isMasterworkCard(card.cardId)) return { ...card, upgraded: false };
  if (!Object.hasOwn(card, 'forgeRank')) return card;
  const { forgeRank, ...ordinary } = card;
  return ordinary;
}

function storyPrinter(view, locale, defs, ally, installed) {
  const { scene, heroId } = view, { combat } = scene;
  const old = cardPrinter(view, locale, defs, ally);
  const print = card => {
    const instance = printableInstance(card);
    if (!localCard(instance.cardId)) return old.print(instance);
    const def = resolveCardDefinition(byId(defs, instance.cardId), instance.upgraded);
    return copyCard(def, instance, defs, locale, heroId, undefined, scene);
  };

  function project(id, card) {
    const instance = printableInstance(card), local = localCard(instance.cardId);
    const active = combat && byId(combat.cards, instance.cardId);
    const def = active && resolveTowerCardDef(scene, instance);
    const effective = def?.flags.upgraded ? { ...instance, upgraded: true } : instance;
    // A single ordinary copy preserves its printer's variant, countdown and
    // origin metadata before the final aggregation, even for same-name cards.
    const printed = !local ? old.zone(id, [effective]).stacks[0] : def ?
      copyCard({ ...def, art: byId(defs, def.id)?.art }, instance, defs, locale, heroId, scene.tower.hpLossCount, scene) :
      print(instance);
    const { id: ignored, ...stack } = printed;
    let paymentMode;
    if (active && byId(combat.hand, instance.id)) {
      const { cost, hpCostBreakdown, mode } = inspectTowerPlay(scene, instance.id, null);
      const { bloodHp, selfHp, painHp } = hpCostBreakdown;
      paymentMode = mode === 'stance' ? mode : undefined;
      stack.cost = cost;
      if (bloodHp) stack.bloodCost = bloodHp;
      if (selfHp + painHp) stack.hpCost = selfHp + painHp;
      const t = towerTranslator(locale);
      if (mode === 'stance') Object.assign(stack, { micro: t('stanceFace'), rules: `${t('stanceFace')}. ${t('stanceRule')}` });
      if (bloodHp) stack.micro = t('bloodFace', bloodHp);
    } else if (def?.selfHpCost) stack.hpCost = def.selfHpCost;
    // Explicit variant fields override catalog defaults, including a zero or
    // null cost. An explicitly absent price must stay absent on the C3 face.
    for (const field of ['cost', 'micro', 'rules', 'keywords', 'bloodCost', 'hpCost']) {
      if (Object.hasOwn(card, field)) stack[field] = card[field];
    }
    const face = storyFace(instance, stack);
    if (Object.hasOwn(card, 'cost')) {
      face.cost = card.cost;
      stack.unplayable = card.cost === null ? towerTranslator(locale)('unplayable') : card.cost === undefined ? '—' : null;
    }
    const rivet = rivetState(scene, instance, installed);
    const attachment = card.attached ?? card.attachment;
    // Use untranslated variant inputs for the public detail/focus key. The
    // ordinary printer key already identifies the definition's effects and
    // countdown. Local changes are rank, charges, payment and temper state.
    const variant = effectiveFaceKey({ ...face, rivet, attachment,
      micro: card.micro, rules: card.rules, keywords: card.keywords });
    const stackKey = JSON.stringify([local ? 'tower-card' : 'normal-card', card.cardId, Boolean(card.upgraded),
      card.forgeRank ?? 0, stack.effectiveRank, card.variant, paymentMode, stack.stackKey, variant]);
    const { id: omitted, ...publicFace } = face;
    const rules = [face.rules, rivetRule(rivet, locale === 'en')].filter(Boolean).join(' · ');
    return { ...stack, ...publicFace, rules, category: 'card', definitionId: card.cardId, rivet,
      publicKey: stackKey, stackKey: JSON.stringify([stackKey, effectiveFaceKey({ ...face, rivet, attachment })]) };
  }

  const zone = (id, instances) => {
    const result = inspectorZone(id, instances.map(card => project(id, card)), label(locale, 'inspectorZone', id));
    result.stacks = result.stacks.map(({ publicKey, ...stack }) => ({ ...stack, stackKey: publicKey }));
    if (id === 'drawPile') result.stacks.sort(stackKeyOrder);
    return result;
  };
  return { print, zone };
}

function towerPrinter(view, locale, defs, ally, story, installed) {
  if (story) return storyPrinter(view, locale, defs, ally, installed);
  const old = cardPrinter(view, locale, defs, ally);
  const print = instance => localCard(instance.cardId) ?
    copyCard(resolveCardDefinition(byId(defs, instance.cardId), instance.upgraded), instance, defs, locale, view.heroId) : old.print(instance);
  const zone = (id, instances) => towerInspectorZone(id, instances, {
    name: label(locale, 'inspectorZone', id), print, zone: old.zone,
  });
  return { print, zone };
}

function upgradeDetail(vm, instance) {
  const { locale, print } = vm;
  const def = towerCardDefinition(instance.cardId, vm.view.heroId);
  if (def.masterwork) {
    const before = print(instance), after = print(upgradeInstance(instance));
    return vm.story ? `${before.name} · ${before.rules} → ${after.name} · ${after.rules}` : `${before.name} → ${after.name}`;
  }
  if (localCard(def.id)) return print(upgradeInstance(instance)).rules;
  return smithDiff(def, eraCardCatalog(vm.view), locale);
}
function towerEffectsText(vm, effects, choice) {
  const { view, locale, print, item } = vm, t = towerTranslator(locale);
  return effects.flatMap(effect => {
    if (effect.type === 'remove') return effect.cards.map(instance => t('removeExact', `${print(instance).name} · #${instance.id.split('-').at(-1)}`));
    if (effect.type === 'upgrade') return effect.cards.map(entry => upgradeDetail(vm, byId(view.deck, entry.instanceId)));
    if (effect.type === 'aid' && Object.hasOwn(freightRules, effect.after?.deliver.itemId)) return effect.cardId ? [
      `${t('floorBound')} · ${print({ id: effect.cardId, cardId: effect.cardId }).name}`,
      t('duelQuote', effect.after.duel.hp), delivery(t, effect.after.deliver)] : [t('noExtraSkill')];
    if (['card', 'card-offer'].includes(effect.type) && localCard(effect.cardId)) {
      return [t('receive', print({ id: effect.cardId, cardId: effect.cardId }).name)];
    }
    if (effect.type === 'relic' && authoredRelics[towerRelicDefinition(effect.itemId)?.world]) return [t('receive', item(effect.itemId).name)];
    if (['give', 'salvage', 'exchange'].includes(effect.type) && [effect.give, ...effect.outputs].some(id =>
      id === 'thin-anvil-plate' || authoredRelics[towerRelicDefinition(id)?.world])) {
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
    }).map(id => {
      const item = towerItem(id, locale, defs);
      return { id, name: item.name, detail: relicDetail(item, locale) };
    }) :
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
  const injects = effect => ['overheat', 'pain', 'doubt'].includes(effect.cardId);
  const towerEffect = effect => ['temper-plate', ...authoredStatuses].includes(effect.status) || injects(effect);
  if (!intent.effects.some(towerEffect)) return enemyIntentView(enemy, combat.player, combat.summons, defs, locale);
  const t = towerTranslator(locale);
  // Use the shared formatter for the original public intent effects.
  const stub = { ...enemy, intentIndex: 0, definition: { ...enemy.definition, intents: [
    { ...intent, effects: intent.effects.filter(effect => !towerEffect(effect)) },
  ] } };
  const original = enemyIntentView(stub, combat.player, combat.summons, defs, locale);
  const parts = intent.effects.filter(towerEffect).map(effect => injects(effect) ? t('curseDiscard', t(effect.cardId)) :
    effect.status === 'temper-plate' ? t('plate', effect.amount) : towerStatusText(t, effect.status, effect.amount));
  const hasAuthored = intent.effects.some(effect => authoredStatuses.includes(effect.status) || ['pain', 'doubt'].includes(effect.cardId));
  const join = values => values.filter(Boolean).join(' · ');
  const keepOriginal = !hasAuthored || stub.definition.intents[0].effects.length;
  return { ...original, name: hasAuthored ? (locale === 'zh' ? intent.nameZh : intent.name) : join([original.name, ...parts]),
    compact: join([keepOriginal && original.compact, ...parts]), label: join([keepOriginal && original.label, ...parts]),
    morningRite: intent.effects.some(effect => effect.status === rite) };
}

function playerTurn(fight) {
  const player = fight?.combat?.player;
  return fight?.kind === 'fight' && fight.combat?.phase === COMBAT_PHASES.PLAYER &&
    Number.isSafeInteger(player?.hp) && player.hp > 0 && Number.isSafeInteger(player.maxHp) && player.hp <= player.maxHp &&
    Number.isSafeInteger(player.energy) && player.energy >= 0 &&
    Array.isArray(fight.inputs) && fight.inputs.length < MAX_ERA_INPUTS;
}

export { endRisk } from './story-forecast.js';
export { storyForecast };

export function needsEndGuard({ fight, selectedId, aimed, enabled }) {
  if (!enabled || !playerTurn(fight)) return false;
  if (selectedId || aimed) return true;
  for (let i = fight.inputs.length - 1; i >= 0; i--) {
    const input = fight.inputs[i];
    if (!Array.isArray(input)) return false;
    if (input[0] === 'end') break;
    if (input[0] === 'play' || input[0] === 'arc-guard') return false;
  }
  // Without a committed action, energy still includes all turn-start adjustments.
  return fight.combat.player.energy > 0;
}

export function endGuardCopy(risk, locale, fight) {
  const en = locale === 'en';
  const title = en ? 'End anyway' : '仍要结束';
  const { kind, hpLoss } = risk;
  let detail = en ? 'Risk varies' : '受伤不定';
  if (kind === 'exact') {
    if (hpLoss === 0) detail = en ? 'No HP loss' : '不失血';
    else if (hpLoss >= fight.combat.player.hp) detail = en ? 'Lethal' : '将倒下';
    else detail = en ? `Take ${hpLoss}` : `将受 ${hpLoss}`;
  }
  return { text: `${title}\n${detail}`, ariaLabel: `${title} · ${detail}` };
}

function combatCues(state, vm, t, tidal, forecast) {
  const { tower, combat } = state.activeLeg.scene;
  const { player } = combat;
  const { maxEnergy, statuses } = player;
  const blood = Boolean(statuses['blood-cost']);
  const needsPreview = vm.authored || tidal || combat.hand.some(c => c.cardId === 'doubt');
  const facts = forecast ? forecast.end?.facts : needsPreview ? previewTowerRunEndTurn(state) : null;
  const { nextTurnEnergy, energized, overload, offsetBlock, doubtWeak } = facts ?? {};
  const energy = !forecast && nextTurnEnergy != null && (statuses.energized || statuses.overload || energized || overload || nextTurnEnergy !== maxEnergy)
    ? t('nextEnergy', nextTurnEnergy, energized || overload ? `(${maxEnergy}+${energized}−${overload})` : '').trim() : '';
  const pod = offsetBlock && t('podBlock', offsetBlock);
  const doubtCue = doubtWeak ? t('doubtNext') : '';
  const core = [vm.act3 && { id: 'hp-lost', text: t('hpLost', tower.hpLossCount) },
    tower.curseImmunity && { id: 'curse-ward', text: t('curseWard') }, doubtCue && { id: 'doubt-next', text: doubtCue }].filter(Boolean);
  const tides = vm.act3 ? [energy && `${nextTurnEnergy}⚡`, pod && `+${offsetBlock}▱`, blood && '♦'] :
    [pod && energy ? t('nextEnergy', nextTurnEnergy, '').trim() : energy, pod, blood && (pod ? '♦' : t('bloodActive'))];
  const bracer = vm.act3 && tower.usedRelics.includes('cork-bracer') && t('corkBracer');
  const line = [...core, ...(bracer && !doubtCue && !energy && !pod && !blood ? [{ id: 'cork-bracer-fired', text: bracer }] : []),
    ...tides.filter(Boolean).map(text => ({ text }))];
  const detail = [vm.act3 && t('hpLost', tower.hpLossCount), vm.act3 && t('hpLostRule'), bracer,
    tower.curseImmunity && `${t('curseWard')}: ${t('stillnessWard')}`, doubtCue,
    energy, energy && t('nextEnergyRule'), pod, blood && t('bloodActive'), blood && t('bloodRule')].filter(Boolean);
  return { doubtCue, statusCue: line.length ? { line, detail } : null };
}

const shortBossNames = { varna: ['Varna', '瓦尔娜'], orrun: ['Orrun', '奥伦'], neris: ['Neris', '涅里斯'] };
function towerBattleCues(vm) {
  return {
    cost: vm.costDock, mechanism: vm.statusCue, endTurn: vm.doubtCue,
    playerStatuses: vm.tidalChips.map(status => ({ ...status, glyph: TOWER_STATUSES[status.id]?.icon, showAmount: status.id !== 'blood-cost' })),
    enemies: new Map(vm.enemies.map(enemy => {
      const faction = factions[enemy.faction];
      return [enemy.id, { morningRite: enemy.intent.morningRite,
        shortName: shortBossNames[enemy.definition.id]?.[vm.locale === 'zh' ? 1 : 0],
        faction: faction && { ...faction, path: factionPaths[faction.emblem], name: factionName(faction.id, vm.locale) } }];
    })),
  };
}

function breakdown(actor, effects = []) {
  const current = actor.statuses.map(({ id, amount }) => ({
    sourceId: null, targetId: actor.id, kind: id, amount, hits: null, timing: 'current', condition: null,
  }));
  return Object.freeze([...effects, ...current].map(Object.freeze));
}

function storyEnemy(model, enemy, original, scene, locale, forecast) {
  const copy = storyCopy(locale), t = towerTranslator(locale);
  const { id, statuses, hp } = enemy;
  const killed = statuses.poison >= hp;
  const skipped = killed ? 'poison' : scene.sidecar.stunTarget === id ? 'stun' : null;
  // The player loses a timed debuff turn before enemy intents. Existing Rite
  // triggers after poison, before an attack, even if the intent is disrupted.
  const player = { ...scene.combat.player, statuses: { ...scene.combat.player.statuses } };
  decayTimedDebuffs(player);
  const attacker = { statuses: { ...statuses, strength: (statuses.strength ?? 0) + (killed ? 0 : statuses[rite] ?? 0) } };
  const attacks = forecast.end?.contacts.filter(c => c.kind === 'attack' && c.sourceId === id) ?? [];
  let hit = 0;
  const effects = getEnemyIntent(enemy).effects.map(effect => {
    const self = effect.target === 'self' || (!effect.target && !['attack', 'add-card'].includes(effect.type));
    const hits = effect.type === 'attack' ? effect.hits ?? 1 : null;
    // Prefer the observed attack, including earlier effects in a mixed intent.
    const amount = hits ? attacks[hit]?.raw ?? attackDamage(effect.amount, attacker, self ? attacker : player) : effect.amount ?? null;
    hit += hits ?? 0;
    return { sourceId: id, targetId: self ? id : player.id, kind: effect.status ?? effect.cardId ?? effect.type,
      amount, hits, timing: 'intent', condition: skipped };
  });
  const lines = effects.map(({ kind, amount, hits, targetId }) => {
    if (kind === 'attack' && targetId === player.id) return copy.hit(hits > 1 ? `${amount}×${hits}` : amount);
    if (kind === 'block') return copy.block(amount);
    if (kind === 'energized') return copy.energize(amount);
    if (kind === rite) return copy.rite(amount);
    if (kind === 'doubt') return copy.doubt;
    if (['pain', 'overheat'].includes(kind)) return t('curseDiscard', t(kind));
    if (kind === 'temper-plate') return t('plate', amount);
    if (authoredStatuses.includes(kind)) return towerStatusText(t, kind, amount);
    const short = label(locale, 'shortStatus', kind);
    return short && `${short} ${amount}`;
  });
  const compact = lines.length && lines.every(Boolean) ? lines.join(' · ') : original.compact;
  const bell = enemy.definition.id === 'horn-vigil' && effects.some(e => e.hits === 2);
  const intended = { ...original, compact, label: compact, bell };
  const reason = killed ? copy.poisonKill : t('stunned');
  const intent = skipped ? { icon: 'wait', name: reason, compact: reason, label: reason, original: intended } : intended;
  return { ...model, intent, breakdown: breakdown(model, effects) };
}

function towerBattleModel(state, vm, battleEvent, defs, pileZones, arcView) {
  const { activeLeg: { scene, combatItems }, heroId } = state;
  const { combat } = scene;
  const { locale, world, print } = vm, t = towerTranslator(locale), hero = getHeroClass(heroId);
  const actor = (raw, name, image) => ({ ...raw, name, ...image, statuses: statusesOf(raw, locale).map(status => {
    const def = TOWER_STATUSES[status.id];
    if (!def) return status;
    const name = def[hamletLocale(locale)] ?? def.name;
    return { ...status, label: name, short: def.id === 'temper-plate' ? def.icon : `${def.icon} ${def.id === rite ? t('riteShort') : name}` };
  }) });
  const player = actor(combat.player, worldCopy(locale, hero), artSlot('player', hero));
  const tidalChips = act2Statuses.flatMap(id => player.statuses.filter(status => status.id === id));
  const riteChip = player.statuses.find(status => status.id === rite);
  const forecast = arcView && storyForecast({ tower: state });
  const cues = combatCues(state, vm, t, tidalChips.length, forecast);
  if (arcView) {
    player.breakdown = breakdown(player);
    if (combat.hand.some(c => c.cardId === 'doubt')) cues.doubtCue = storyCopy(locale).doubtRule;
  }
  if (riteChip && tidalChips.length) tidalChips.unshift(riteChip);
  else if (riteChip && player.statuses.length > 2) {
    // The shared strip prioritizes common counters. Keep Rite visible and
    // use the actor inspector for the full breakdown.
    tidalChips.push(riteChip, player.statuses.find(status => status.id !== rite));
  }
  const cards = combat.hand.map(instance => {
    const first = inspectTowerPlay(scene, instance.id, null, combatItems);
    const checked = first.targetMode === 'single-enemy' && first.legalTargets.length ?
      inspectTowerPlay(scene, instance.id, first.legalTargets[0], combatItems) : first;
    const def = resolveTowerCardDef(scene, instance);
    const card = localCard(def.id) ? copyCard({ ...def, art: byId(defs, def.id)?.art }, instance, defs, locale, heroId,
      scene.tower.hpLossCount, arcView && scene) :
      print(scene.tower.temperUpgrades.includes(instance.id) ? { ...instance, upgraded: true } : instance);
    const stance = checked.mode === 'stance';
    const { bloodHp, hpBefore, hpAfter, selfHp, painHp, blockedByLethal } = checked.hpCostBreakdown;
    const hpNeeded = bloodHp + selfHp + painHp + 1;
    const legacyBlood = bloodHp && !vm.act3 && !selfHp && !painHp;
    const parts = [bloodHp && t('bloodPart', bloodHp), selfHp && t('selfShort', selfHp), painHp && t('painCost', painHp)].filter(Boolean);
    const hpForecast = !parts.length ? '' : legacyBlood && blockedByLethal ? t('bloodBlocked', hpNeeded, bloodHp) :
      blockedByLethal ? t('hpRefusal', hpBefore, parts) : checked.reason ? t('hpUnpaid', hpBefore, parts) :
        legacyBlood ? t('bloodPay', bloodHp, hpAfter) : t('hpPayment', hpBefore, parts, hpAfter);
    const face = { ...card, cost: checked.cost, targetMode: checked.targetMode, playable: checked.reason === null, hpForecast, legacyBlood,
      ...(stance ? { micro: t('stanceFace'), rules: `${t('stanceFace')}. ${t('stanceRule')}` } : {}),
      tidalMode: blockedByLethal ? 'lethal' : stance ? 'stance' : bloodHp ? 'blood' : parts.length ? 'hp' : undefined,
      ...(blockedByLethal ? { micro: t('bloodNeeds', hpNeeded) } : bloodHp ? { micro: t('bloodFace', bloodHp) } : {}),
      disabledReason: blockedByLethal && hpForecast || card.unplayable || (def.id === FREQUENCY_JAM.id && !first.legalTargets.length ?
        t('noJamTarget') : translateReason(locale, checked.reason)),
      legalTargets: checked.reason ? [] : checked.targetMode === 'none' ? ['player'] : checked.legalTargets,
      explicitTarget: def.id === FREQUENCY_JAM.id, repeatable: checked.targetMode !== 'single-enemy',
      temper: def.temper };
    if (!arcView) return face;
    const rivet = rivetState(scene, instance);
    const en = locale === 'en';
    const hint = def.id === 'doubt' ? (en ? 'Weak 1 next turn' : '下轮虚弱 1') : '';
    const rivetText = rivetRule(rivet, en);
    const name = face.upgraded && !face.name.endsWith('+') ? face.name + '+' : face.name;
    return { ...face, name, rivet, hint, hpCost: hpNeeded - 1,
      keywords: [...face.keywords, ...(face.keywordDetails ?? []).map(k => k.text), ...[hpForecast, rivetText, hint].filter(Boolean)] };
  });
  const guard = arcView?.contract?.accepted && arcView.choices?.find(c => c.intent?.op === 'guard' || c.key.split('/').includes('guard'));
  const storyBattle = arcView && { forecast, routeStrip: vm.routeStrip,
    energyRule: t('nextEnergyRule'),
    drawRule: combat.hand.some(c => c.cardId === 'overheat') ? t('overheatRule') : '',
    token: `${arcView.campaignId}:${arcView.revision}`,
    escort: arcView.contract?.accepted ? { seals: arcView.contract.stamps.length, required: arcView.contract.required,
      guardCost: guard?.cost.energy, eligible: Boolean(guard?.enabled) } : null };
  return { ...vm, ...cues, ...(storyBattle && { storyBattle }), enemyRoster: combat.enemies, handDensity: 'normal', tidalChips,
    costDock: vm.authored || cards.some(card => card.tidalMode || card.scaled),
    battle: { type: 'combat', name: eraText(battleEvent?.title, locale) ?? (vm.authored ? eraText(vm.pack.title, locale) :
      world === 'kiln' && vm.floor > 21 ? floorLabel(`tower:${vm.floor}`, locale) : t(world)), turn: combat.turn, ...towerBackdrop(vm) },
    player,
    enemies: combat.enemies.filter(enemy => enemy.hp > 0).map(enemy => {
      const def = enemy.definition, person = byId(battleEvent?.cast ?? [], def.id);
      const original = towerIntent(enemy, combat, defs, locale);
      const name = eraText(person?.name, locale) ?? (vm.authored && locale === 'zh' ? def.nameZh : worldCopy(locale, def));
      const portrait = vm.authored && (person || state.activeLeg.scene.r === 11) ? artSlot('combat') : artSlot(person?.icon ?? 'combat', person, def);
      const model = { ...actor(enemy, name, portrait), faction: def.faction };
      if (arcView) return storyEnemy(model, enemy, original, scene, locale, forecast);
      return { ...model,
        intent: scene.sidecar.stunTarget === enemy.id ? { icon: 'wait', name: t('stunned'), compact: t('stunned'), original } : original };
    }),
    piles: pileZones.map(zone => ({ ...zone, name: label(locale, 'pile', zone.id) })),
    cards };
}

export function towerCombatPreview(state, vm, card, targetId) {
  const { locale, view } = vm, t = towerTranslator(locale);
  const trace = previewTowerPlay(state, card.id, ['none', 'all-enemies'].includes(card.targetMode) ? null : targetId);
  // The shared Era presentation handles the common trace. Format Tower
  // statuses here, where the Classic label registry intentionally has no entry.
  const playerStatusesApplied = { ...trace.playerStatusesApplied };
  const custom = authoredStatuses.flatMap(id => playerStatusesApplied[id] ? [towerStatusText(t, id, playerStatusesApplied[id])] : []);
  const plate = playerStatusesApplied['temper-plate'];
  for (const id of ['temper-plate', ...authoredStatuses]) delete playerStatusesApplied[id];
  const common = eraCombatPreview(vm.story ? { ...view, scene: state.activeLeg.scene } : view, card, targetId, locale, () => ({ ...trace, playerStatusesApplied }));
  if (trace.playable && trace.mode === 'stance') {
    const lineText = [card.hpForecast, t('stancePlay', trace.blockGain)].filter(Boolean).join(' · ');
    return { ...common, lineText, compactText: lineText };
  }
  const names = trace.temperTargets.map(id => vm.cards.find(instance => instance.id === id).name);
  const extra = [plate && t('plate', plate), ...custom,
    card.temper && (names.length ? t('temperPreview', names.join(locale === 'zh' ? '、' : ', ')) : t('temperNone'))].filter(Boolean);
  if (trace.playable && card.hpForecast) {
    const effects = trace.targets.filter(foe => foe.hits).flatMap(foe => Object.entries(foe.statusesApplied)
      .map(([id, amount]) => `${label(locale, 'status', id)} ${amount}`));
    const lineText = [card.hpForecast, common.lineText, ...effects, ...extra].filter(Boolean).join(' · ');
    const damages = trace.targets.filter(foe => foe.hits).map(foe => foe.totalDamage);
    const payment = vm.storyBattle ? (locale === 'en' ? `Pay ${card.hpCost} HP · ${card.cost}E` :
      `付 ${card.hpCost} 生命 · ${card.cost} 费`) : card.hpForecast;
    const costLine = card.legacyBlood && !vm.storyBattle ? lineText : [payment, damages.length && t('damage', damages.join(' / ')),
      trace.blockGain && t('blockAmount', trace.blockGain)].filter(Boolean).join(' · ');
    return { ...common, lineText, costLine, compactText: lineText, temperTargets: trace.temperTargets };
  }
  return { ...common, lineText: [common.lineText, ...extra].join(' · '),
    compactText: [common.compactText || common.lineText, ...extra].join(' · '), temperTargets: trace.temperTargets };
}
