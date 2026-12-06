import { composePacks, CUSTOM_DEAL_RULES, dealFloorFromPacks, resolveFloorCard, storyRngForFloor } from './floor-pack-deal.js';
import { allOwnedRelicIds, buyInfirmaryAid, checkoutLoadoutLoans, commitLoanConsumption, createHamletBase,
  salvageVaultCard, salvageVaultRelic, upgradeTrack, vaultSpoils } from './hamlet-base.js';
import { commitReturn, quoteReturn, returnReason } from './hamlet-return.js';
import { attackPlan, eventPlan, legalEraSelection } from './pack-event-plan.js';
import { restoreRng } from './rng.js';
import { check, COMBAT_PHASES, deepFreeze, shape } from './types.js';
import { carriedEraHP, endEraTurn, playEraCard, previewEraPlay, startEraCombat } from './world-era-combat.js';
import { eraDraft, eraNodeRng, eraVictoryOffer, generateEraShop } from './world-era-map.js';
import { floorSkill, MAX_WORLD_REVISION, quoteEndpoint, validCampaignId, validWorldSeed, worldAid } from './world-expedition.js';
import { BOX, countEraCurses, FREQUENCY_JAM, ORDINARY_ERA_RELICS, RING } from '../worlds/era-items.js';
import { CIPHER_STRIP, DELIVERY_GOODS, DISTRICT_ADDRESSES, DRAFT_WEIGHTS, ERA_PACKS, ERA_PRICES, ERA_ROW_FIXTURES, ERA_RULES,
  eraPeacefulSite, isContestedEra, LOCAL_FACTIONS, MAX_ERA_INPUTS, TIERS, VICTORY_GOLD } from '../worlds/era-rules.js';
import { EXPEDITION_LORE, EXPEDITION_WORLDS } from '../worlds/expedition-defs.js';
import { floorCardPack, storyPackId } from '../worlds/floor-card-packs.js';
import { commissionLogistics, commissionNodeId, commissionRng } from '../worlds/hamlet-commission-cards.js';
import { ACTIVE_KEEPSAKES, classifyHamletCard, classifyHamletRelic, HAMLET_MODE, HAMLET_RULES, HAMLET_SCHEMA,
  isHamletCardUpgradable, isTrainingCard, restHeal, smithHeal } from '../worlds/hamlet-rules.js';
import { getHeroClass } from '../worlds/heroes.js';

export { commitReturn, quoteReturn, returnReason };
const path = 'hamlet run';
const need = (ok, reason) => check(ok, path, reason);
const deny = reasonKey => ({ allowed: false, reasonKey });
const allow = (params = {}, requiresConfirm = false) => ({ allowed: true, params, requiresConfirm });
const schemaOk = state => state.schema === HAMLET_SCHEMA && state.rules === HAMLET_RULES && state.mode === HAMLET_MODE;
const isEcho = leg => leg.routeKind === 'commission';
const freshRoute = packId => ({ packId, rows: [], routeFreight: null, aids: [], clear: null });
const routeOf = ({ activeLeg: leg, chronicleLedger, openCommission }) => !leg?.packId ? null :
  isEcho(leg) ? openCommission : chronicleLedger.routes[leg.routeKey];
const rowOf = state => routeOf(state)?.rows.at(-1);
const packOf = state => floorCardPack(state.activeLeg?.packId);
const wallet = leg => leg.principalLeft + leg.earnedLeft;
const owned = state => allOwnedRelicIds(state.base, state.activeLeg);
const canPass = kind => ['shop', 'rest', 'event'].includes(kind);

export function createHamlet({ seed = 0, heroId = 'warrior', campaignId = 'campaign' } = {}) {
  need(validCampaignId(campaignId) && validWorldSeed(seed), 'invalid identity or seed');
  return deepFreeze({ schema: HAMLET_SCHEMA, rules: HAMLET_RULES, mode: HAMLET_MODE, origin: { kind: 'fresh' },
    campaignId, seed: seed === 0 ? 0 : seed, heroId, revision: 0, stars: { kiln: 3, marsh: 3 }, base: createHamletBase({ heroId }),
    chronicleLedger: { routes: {}, cleared: { kiln: false, marsh: false }, unlockedPacks: ['f21-3'], services: {} },
    districtUses: {}, firstPay: false, nextCommissionNo: 1, openCommission: null, activeLeg: null, lastReturn: null,
    ledgerHead: { pageCount: 0, headPageIndex: null, headDigest: null, pendingEntries: [] } });
}

export const hamletDestinations = state => ['kiln', ...(state.chronicleLedger.cleared.kiln ? ['marsh'] : []),
  ...(state.chronicleLedger.cleared.marsh ? ['preview'] : [])];
export const hamletCommissionPacks = state => state.openCommission ? [state.openCommission.packId] :
  [...state.chronicleLedger.unlockedPacks];
export const hamletDistrictSlots = state => state.stars.kiln === 0 ?
  DISTRICT_ADDRESSES.map(address => ({ address, used: Object.hasOwn(state.districtUses, address) })) : [];
export const hasHamletKilnSenateSeat = state => state.stars.kiln === 0 && state.base.keepsakes.includes(CIPHER_STRIP);

// Memoization is keyed by immutable route identity, not by combat inputs or custody.
// A plain-data reload derives exactly the same private deal.
const dealtRoutes = new WeakMap();
function floorFor(seed, route) {
  const cached = dealtRoutes.get(route);
  if (cached?.seed === seed && cached) return cached.floor;
  const { packId, commissionNo } = route;
  const { world, star } = floorCardPack(packId);
  const echo = commissionNo !== undefined;
  const rules = echo ? CUSTOM_DEAL_RULES : ERA_RULES;
  const rng = echo ? (...domain) => commissionRng(seed, commissionNo, packId, ...domain) : storyRngForFloor(seed, world, star);
  const deal = dealFloorFromPacks(composePacks([packId], rules), rng, rules).internal;
  const logistics = echo ? commissionLogistics(seed, commissionNo, packId) : [];
  let door = 0;
  const mapNode = (node, event = node.type === 'event' ? (echo ? logistics[door++] : resolveFloorCard(node.card)) : null) => ({
    ...node, world, star, event,
    ...(echo && { ...(event && { card: null }), id: commissionNodeId(commissionNo, packId, node.r, node.col),
      next: node.next.map((_, col) => commissionNodeId(commissionNo, packId, node.r + 1, col)) }),
  });
  const floor = deepFreeze({ rows: deal.rows.map(row => row.map(node => mapNode(node))),
    addresses: deal.addresses.map(node => mapNode(node, node.type === 'peaceful' ? resolveFloorCard(node.card) : null)) });
  dealtRoutes.set(route, { seed, floor });
  return floor;
}
const floorOf = state => floorFor(state.seed, routeOf(state));
const visibleNode = ({ event, card, ...node }, chronicle) => ({ ...node,
  ...(event && chronicle && node.world === 'kiln' && node.star === 1 && event.id === 'two-wanderers' && { hint: 'travel-pack' }),
  ...(event && chronicle && node.world === 'kiln' && node.star === 1 && event.id === 'monument-of-patches' && { hint: 'copper-ring' }) });
export function hamletMap(state) {
  return !routeOf(state) ? [] : floorOf(state).rows.map(row => row.map(node => visibleNode(node, !isEcho(state.activeLeg))));
}
function reachable(state) {
  const { scene, peaceful, transit } = state.activeLeg ?? {};
  if (peaceful || transit || !['map', 'junction'].includes(scene?.kind)) return [];
  const row = rowOf(state);
  return (floorOf(state).rows[row ? row.r - Number(!row.done) : 0] ?? []).filter(node => !row || row.done || node.col === row.col);
}
export const hamletReachable = state => reachable(state).map(node => visibleNode(node, !isEcho(state.activeLeg)));
function currentNode(state) {
  const leg = state.activeLeg;
  if (!leg?.packId) return null;
  const { scene } = leg;
  if (scene.kind === 'district') return floorOf(state).addresses.find(node => node.event?.id === scene.address) ?? null;
  if (scene.r != null) return floorOf(state).rows[scene.r - 1][scene.col];
  if (leg.transit && scene.kind === 'junction') return floorOf(state).rows[10][0];
  return null;
}
export const currentHamletNode = state => {
  const node = currentNode(state);
  return node ? visibleNode(node, !isEcho(state.activeLeg)) : null;
};
export const currentHamletEvent = state => ['event', 'district'].includes(state.activeLeg?.scene.kind) ? currentNode(state)?.event ?? null : null;
export const hamletDraft = state => state.activeLeg?.scene.draft ?? [];
export function hamletStock(state) {
  const leg = state.activeLeg;
  if (leg?.scene.kind !== 'shop') return [];
  const { stock, sold } = rowOf(state);
  const unavailable = new Set(owned(state));
  return stock.map(offer => ({ ...offer, sold: sold.includes(offer.slot),
    unavailable: offer.id === null || (offer.kind === 'relic' && unavailable.has(offer.id)) ||
      (offer.kind === 'good' && leg.routeFreight === offer.id) }));
}

function nodeRng(state, node, ...domain) {
  return isEcho(state.activeLeg) ? commissionRng(state.seed, state.openCommission.commissionNo, state.activeLeg.packId,
    domain[0], node.r, node.col, ...domain.slice(1)) : eraNodeRng(state, node, ...domain);
}
const cardPools = (state, world) => [getHeroClass(state.heroId).classCards, ERA_PACKS[world].cards];
function weightedCard(pool, excluded, weights, rng) {
  const buckets = TIERS.map(tier => pool.filter(card => card.rarity === tier && !excluded.includes(card.id)));
  return rng.pick(rng.pickWeighted(buckets.map((item, i) => ({ item, weight: item.length ? weights[i] : 0 }))));
}
function relicOffers(state, node, faction, tier, excluded, ...domain) {
  return nodeRng(state, node, ...domain).shuffle(ORDINARY_ERA_RELICS.filter(relic =>
    relic.world === node.world && relic.faction === faction && relic.rarity === tier)).filter(relic => !excluded.includes(relic.id));
}
function echoRelic(state, node, faction, tier, excluded, domain, sameTier = false) {
  for (const rarity of [tier, ...(sameTier ? [] : [...TIERS].reverse().filter(other => other !== tier))]) {
    for (const maker of [faction, ...LOCAL_FACTIONS[node.world].filter(other => other !== faction)]) {
      const [relic] = relicOffers(state, node, maker, rarity, excluded, ...domain);
      if (relic) return relic;
    }
  }
  return null;
}
function makeDraft(state, node) {
  if (!isEcho(state.activeLeg)) return eraDraft(state, node);
  const pools = cardPools(state, node.world);
  const ids = [];
  const third = nodeRng(state, node, 'draft-source', 2).nextInt(0, 1);
  for (const [slot, pool] of [0, 1, third].entries()) {
    ids.push(weightedCard(pools[pool], ids, DRAFT_WEIGHTS[node.type], nodeRng(state, node, 'draft', slot)).id);
  }
  return ids;
}
function makeShop(state, node) {
  const excluded = [...owned(state)];
  if (!isEcho(state.activeLeg)) return generateEraShop({ ...state, items: excluded }, node);
  const rng = (...domain) => nodeRng(state, node, ...domain);
  return [
    { slot: 'good', kind: 'good', ...DELIVERY_GOODS[node.world] },
    ...cardPools(state, node.world).map((pool, i) => {
      const slot = i === 0 ? 'class-card' : 'local-card';
      const card = weightedCard(pool, [], DRAFT_WEIGHTS.normal, rng('shop-card', slot));
      return { slot, kind: 'card', id: card.id, tier: card.rarity, price: ERA_PRICES.card[TIERS.indexOf(card.rarity)] };
    }),
    ...LOCAL_FACTIONS[node.world].map((faction, i) => {
      const slot = i === 0 ? 'relic-a' : 'relic-b';
      const roll = rng('shop-tier', slot).nextInt(1, 4);
      const rank = i === 0 ? Number(roll > 2) : 1 + Number(roll > 3);
      const tier = TIERS[rank];
      const relic = echoRelic(state, node, faction, tier, excluded, ['shop-relic', slot], true);
      if (relic) excluded.push(relic.id);
      return { slot, kind: 'relic', id: relic?.id ?? null, tier, price: relic ? ERA_PRICES.relic[rank] : null };
    }),
  ];
}

function economy(state) {
  const { activeLeg: leg, base } = state;
  return { heroId: state.heroId, seed: state.seed, hp: leg.hp, maxHP: base.maxHP, gold: wallet(leg),
    deck: leg.deck, items: [...new Set([...leg.combatItems, ...base.keepsakes])], nextCardId: base.nextId };
}
function quotesFor(state, deck) {
  const leg = state.activeLeg;
  if (!leg || leg.peaceful) return null;
  const pack = packOf(state);
  const { world, star } = pack;
  const def = EXPEDITION_WORLDS[world];
  const aid = worldAid(deck, world);
  const duel = { ...quoteEndpoint(def, 'order', aid), championId: def.endpoint.targets[0].id };
  if (world === 'kiln') duel.hp += 28 * Math.abs(3 - star);
  const deliver = quoteEndpoint(def, 'chaos', aid);
  const freight = leg.routeFreight === deliver.itemId ? 0 : DELIVERY_GOODS[world].price;
  return { aid, duel, deliver: { ...deliver, freight, total: deliver.gold + freight }, transit: leg.transit };
}
export const hamletQuotes = state => quotesFor(state, state.activeLeg?.deck);

function eventContext(state, node) {
  const { world, star, id, event, type, card } = node;
  return { sourceWorld: world, sourceStar: star, eventId: event?.id, peaceful: state.activeLeg.peaceful,
    rng: (choice, index, ...purpose) => nodeRng(state, node, 'event-effect', choice, index, ...purpose),
    relicOffers: (next, faction, tier, choice, index) => relicOffers(state, node, faction, tier,
      [...owned(state), ...next.items], 'event-effect', choice, index),
    boundId: `bound-${id.replaceAll(':', '-')}`, quotes: next => quotesFor(state, next.deck),
    maxHPCap: getHeroClass(state.heroId).maxHp + 24, lockedTarget: state.activeLeg.transit ? null : rowOf(state)?.attack,
    endpoint: type === 'endpoint' ? aid => resolveFloorCard(card, { aid }) : null };
}

export function hamletPriorHostility(state, world, star, group) {
  if (!group || isEcho(state.activeLeg ?? {})) return [];
  // Route insertion order is Chronicle admission order, including paused routes.
  const result = [];
  for (const route of Object.values(state.chronicleLedger.routes)) {
    const pack = floorCardPack(route.packId);
    if (pack.world === world && pack.star === star) break;
    if (pack.world !== world || pack.star <= star || pack.star > 3) continue;
    for (const { attack, r, col } of route.rows) {
      if (!attack || ![3, 6].includes(r)) continue;
      const { event } = floorFor(state.seed, route).rows[r - 1][col];
      if (event.cast.some(person => person.id === attack && person.group === group)) result.push({ star: pack.star, eventId: event.id, target: attack });
    }
  }
  return result;
}

const canUpgrade = (state, id) => isHamletCardUpgradable(state.activeLeg.deck.find(card => card.id === id), state.heroId);
const serviceAt = state => {
  const pack = packOf(state);
  return pack && eraPeacefulSite(pack.world, pack.star);
};
function targetsFor(state, node, event) {
  if (event) return [...event.cast.map(target => ({ ...target, entityKind: 'character' })),
    ...event.fixtures.map(target => ({ ...target, entityKind: 'object' }))];
  if (node?.type === 'endpoint') return EXPEDITION_WORLDS[node.world].endpoint.targets;
  const fixture = ERA_ROW_FIXTURES[node?.type];
  return serviceAt(state)?.targets ?? (fixture ? [fixture] : []);
}

function planUpstairs(state, verb, entity, selection) {
  const leg = state.activeLeg;
  const { scene, peaceful, transit } = leg;
  const { kind } = scene;
  const plain = selection == null;
  if ((verb === 'recall' || verb === 'return') && entity === null && plain) return allow({ quote: quoteReturn(state) }, true);
  // Movement between floors checks in at F20 first. The next loadout is a
  // separate embark, so transit cannot bypass or renew outbound principal.
  if (verb === 'next-floor' && plain && leg.routeKind === 'chronicle' && ['junction', 'district'].includes(kind)) {
    const destination = leg.world === 'kiln' ? 'marsh' : 'preview';
    return (entity === null || entity === destination) && hamletDestinations(state).includes(destination) ?
      allow({ quote: quoteReturn(state), destination }, true) : deny('lockedDestination');
  }
  if (kind === 'fight') return deny('fightPending');
  if (kind === 'reward' || kind === 'clear') {
    if (verb === 'draft' && entity === null && (plain || scene.draft.includes(selection))) {
      // A commission clear can also choose a common relic in its return claim.
      if (kind === 'clear' && scene.commissionRelics.length) return deny('useClearReturn');
      return allow({}, kind === 'clear');
    }
    return deny('pendingDraft');
  }
  if (verb === 'select-node' && plain) {
    const node = reachable(state).find(node => node.id === entity);
    return node ? allow({ node }) : deny('unreachableNode');
  }
  if (verb === 'address' && kind === 'district' && plain && (entity === null || DISTRICT_ADDRESSES.includes(entity))) return allow();
  if (kind === 'map' || kind === 'previewBoundary') return deny('wrongScene');
  const node = currentNode(state);
  const event = currentHamletEvent(state);
  const service = serviceAt(state);
  const target = targetsFor(state, node, event).find(target => target.id === entity);
  if (['talk', 'observe'].includes(verb)) {
    if (!plain || target?.entityKind !== (verb === 'talk' ? 'character' : 'object')) return deny('wrongTarget');
    const { world, star } = packOf(state);
    const side = service ? (star === 0 ? 'order' : 'chaos') : 'contested';
    const hostility = hamletPriorHostility(state, world, star, target.group);
    return { ...allow(), readOnly: true, lore: target.lore ?? EXPEDITION_LORE[`lore.${world}.${entity}.${side}`], hostility,
      ...(hostility.length && target.hostilityLore && { hostilityLore: target.hostilityLore }) };
  }
  if (verb === 'attack' || verb === 'duel') {
    if (peaceful) return deny('peacefulStop');
    if (!plain || (!event && node?.type !== 'endpoint') || (verb === 'duel' && node?.type !== 'endpoint')) return deny('wrongScene');
    const attack = attackPlan(economy(state), eventContext(state, node), event, entity);
    return attack.allowed ? allow({ attack }, true) : attack;
  }
  if (service) {
    if (verb !== 'heal' || !plain || target?.entityKind !== 'character') return deny('wrongTarget');
    if (Object.hasOwn(state.chronicleLedger.services, leg.world)) return deny('spentService');
    const { cost, amount } = service.service;
    const heal = Math.min(amount, state.base.maxHP - leg.hp);
    return wallet(leg) < cost ? deny('notEnoughGold') : heal ? allow({ service: { cost, heal } }, true) : deny('fullHealth');
  }
  const locked = rowOf(state)?.attack;
  if (verb === 'pass' && canPass(kind) && entity === null && plain) return locked ? deny('eventAttackLocked') : allow();
  if (verb === 'buy' && kind === 'shop' && plain) {
    const offer = hamletStock(state).find(offer => offer.slot === entity);
    if (!offer || offer.sold || offer.unavailable) return deny('unavailableStock');
    return wallet(leg) >= offer.price ? allow({ offer }, true) : deny('notEnoughGold');
  }
  if (verb === 'rest' && kind === 'rest' && entity === null) {
    const { maxHP, tracks } = state.base;
    if (plain) return allow({ heal: restHeal(leg.hp, maxHP, tracks.cauldron) }, true);
    return canUpgrade(state, selection) ? allow({ upgrade: selection, heal: smithHeal(leg.hp, maxHP, tracks.bandaging) }, true) : deny('invalidUpgrade');
  }
  if (node?.type === 'endpoint' && plain) {
    const { deliver: quote } = hamletQuotes(state);
    if (verb === 'freight' && entity === quote.itemId && quote.freight) {
      return wallet(leg) >= quote.freight ? allow({ freight: quote.itemId, quote }, true) : { ...deny('notEnoughGold'), params: { quote } };
    }
    if (verb === 'deliver' && target?.entityKind === 'object') {
      return wallet(leg) >= quote.total ? allow({ quote }, true) : { ...deny('notEnoughGold'), params: { quote } };
    }
  }
  if (!event) return deny('unavailableVerb');
  if (kind === 'district' && Object.hasOwn(state.districtUses, scene.address)) return deny('spentAddress');
  if (locked && !transit) return deny('eventAttackLocked');
  const choice = event.choices.find(choice => choice.id === verb && (choice.target ?? null) === entity);
  if (!choice) return deny('wrongTarget');
  if (!legalEraSelection(selection)) return deny('invalidSelection');
  if (kind === 'district' && (!choice.effects?.length || choice.effects.every(effect => effect.type === 'pass'))) return deny('notEconomic');
  const view = economy(state);
  // Training cards are usable in fights, not operands of any story service
  // (including the random smithing at Mira's Canteen).
  const eventView = { ...view, deck: view.deck.filter(card => !isTrainingCard(card)) };
  const bargain = eventPlan(eventView, eventContext(state, node), choice, target, selection);
  if (!bargain.allowed) return bargain;
  const linked = scene.address === 'central-lab' ? BOX : scene.address === 'junk-shop' ? RING : null;
  const warning = view.items.includes(linked) && !choice.effects.some(effect =>
    effect.type === 'linked' && ['decode', 'memorial'].includes(effect.itemId)) ? { closesAddressWith: linked } : null;
  return allow({ bargain, warning }, true);
}

function embarkPlan(state, entity, selection) {
  shape(selection ?? {}, [], ['routeKind', 'loadout', 'principal'], path);
  const { routeKind = 'chronicle', loadout = {}, principal } = selection ?? {};
  need(loadout && [Object.prototype, null].includes(Object.getPrototypeOf(loadout)), 'invalid loadout');
  shape(loadout, [], ['upgradedStarterIds', 'vaultCardIds', 'relicIds', 'activeKeepsake', 'principal'], path);
  need(principal === undefined || loadout.principal === undefined || loadout.principal === principal, 'conflicting principal');
  const carrying = principal === undefined ? loadout : { ...loadout, principal };
  if (routeKind !== 'chronicle' && routeKind !== 'commission') return deny('unknownRouteKind');
  const echo = routeKind === 'commission';
  if (!(echo ? hamletCommissionPacks(state) : hamletDestinations(state)).includes(entity)) return deny('lockedDestination');
  const packId = echo ? entity : entity === 'preview' ? null : storyPackId(entity, state.stars[entity]);
  const pack = floorCardPack(packId);
  const loans = checkoutLoadoutLoans(state.base, state.heroId, carrying);
  return allow({ routeKind, packId, world: echo ? pack.world : entity, loans }, true);
}

function plan(state, verb, entity, selection) {
  if (state.activeLeg) return planUpstairs(state, verb, entity, selection);
  if (verb === 'embark') return embarkPlan(state, entity, selection);
  if (selection != null) return deny('invalidSelection');
  const base = state.base;
  switch (verb) {
    case 'upgrade-track': return allow({ camp: upgradeTrack(base, entity) }, true);
    case 'salvage-card': return allow({ camp: salvageVaultCard(base, entity) }, true);
    case 'salvage-relic': return allow({ camp: salvageVaultRelic(base, entity) }, true);
    case 'infirmary-aid': return entity === null ? allow({ camp: buyInfirmaryAid(base) }, true) : deny('wrongTarget');
    default: return deny('wrongScene');
  }
}

export function resolveHamletVerb(state, verbId, entityId = null, selection) {
  let result;
  try { result = plan(state, verbId, entityId, selection); }
  catch (error) { return { ...deny(error.message), command: null }; }
  if (!result.allowed || result.readOnly) return { ...result, command: null };
  const { camp, loans, node, attack, bargain, ...params } = result.params;
  if (camp) params.camp = camp.entry;
  if (loans) params.loadout = loans.lockedLoadout;
  if (node) params.node = visibleNode(node, !isEcho(state.activeLeg));
  if (attack) {
    const { economy: _, ...details } = attack;
    params.attack = details;
  }
  if (bargain) params.bargain = { forecast: bargain.forecast, outcomeKey: bargain.outcomeKey };
  return { ...result, params, command: { type: 'VERB', verbId, entityId, campaignId: state.campaignId, revision: state.revision,
    ...(selection !== undefined && { selection: structuredClone(selection) }) } };
}

// Only the chosen path is copied. The combat reducer never forks a route or
// the vault on ordinary player inputs.
function transaction(state) {
  const next = { ...state, activeLeg: state.activeLeg && { ...state.activeLeg } };
  const entries = [];
  const audit = entry => entries.push({ ...entry, revision: state.revision + 1,
    ...(next.activeLeg && { legId: next.activeLeg.legId }) });
  const flush = () => {
    if (entries.length) next.ledgerHead = { ...state.ledgerHead, pendingEntries: [...state.ledgerHead.pendingEntries, ...entries] };
    return next;
  };
  const publish = () => deepFreeze({ ...flush(), revision: state.revision + 1 });
  return { next, audit, flush, publish };
}
function setRoute(next, route) {
  const leg = next.activeLeg;
  const prior = routeOf(next);
  if (prior && dealtRoutes.has(prior)) dealtRoutes.set(route, dealtRoutes.get(prior));
  if (isEcho(leg)) next.openCommission = route;
  else next.chronicleLedger = { ...next.chronicleLedger, routes: { ...next.chronicleLedger.routes, [leg.routeKey]: route } };
}
const patchRoute = (next, changes) => setRoute(next, { ...routeOf(next), ...changes });
function patchRow(next, changes) {
  const { rows } = routeOf(next);
  patchRoute(next, { rows: [...rows.slice(0, -1), { ...rows.at(-1), ...changes }] });
}
function advance(next, receipt) {
  patchRow(next, { done: true, receipt });
  next.activeLeg.scene = { kind: 'map' };
}
function unlockPacks(next, ...packs) {
  const old = next.chronicleLedger.unlockedPacks;
  if (packs.some(id => !old.includes(id))) next.chronicleLedger = { ...next.chronicleLedger, unlockedPacks: [...new Set([...old, ...packs])] };
}
function embark({ next, audit }, { routeKind, packId, world, loans }) {
  const echo = routeKind === 'commission';
  const pack = floorCardPack(packId);
  const routeKey = echo ? `echo:${next.nextCommissionNo}:${packId}` : packId ?? 'preview';
  const route = echo ? next.openCommission ?? { ...freshRoute(packId), commissionNo: next.nextCommissionNo } :
    next.chronicleLedger.routes[routeKey] ?? freshRoute(packId);
  const { deck, combatItems, ownedLoans, lockedLoadout, principal, base } = loans;
  const peaceful = pack?.layout !== 'climb11';
  const transit = !peaceful && route.clear !== null;
  next.base = base;
  next.activeLeg = { legId: `leg-${next.revision + 1}`, routeKind, routeKey, packId, world, peaceful, transit,
    lockedLoadout, ownedLoans, consumedLoans: [], newCargo: [], upgradeDeltas: [], autoVaultedStoryRares: [],
    nextSpoil: 1, principalLeft: principal, earnedLeft: 0, scheduledWinsThisLeg: 0,
    routeFreight: route.routeFreight, hp: base.hp, deck: [...deck, ...(transit ? [] : route.aids)], combatItems,
    scene: !pack ? { kind: 'previewBoundary' } : pack.layout === 'district4' ? { kind: 'district', address: null } :
      route.rows.length && !transit ? { kind: 'map' } : { kind: 'junction' } };
  if (pack) setRoute(next, route);
  if (!echo && !peaceful) unlockPacks(next, packId);
  audit(loans.entry);
}

function changeGold({ next, audit }, amount, sourceNodeId, sourceKind) {
  if (!amount) return;
  const leg = next.activeLeg;
  const cost = Math.max(0, -amount);
  need(Number.isSafeInteger(amount) && wallet(leg) + amount >= 0 && Number.isSafeInteger(wallet(leg) + amount), 'invalid gold change');
  const fromPrincipal = Math.min(leg.principalLeft, cost);
  const fromEarned = cost - fromPrincipal;
  leg.principalLeft -= fromPrincipal;
  leg.earnedLeft += Math.max(0, amount) - fromEarned;
  audit({ kind: 'gold', amount, fromPrincipal, fromEarned, sourceNodeId, sourceKind });
}
function nextCardId(next) {
  const { nextId } = next.base;
  next.base = { ...next.base, nextId: nextId + 1 };
  return `card-${nextId}`;
}
function addSpoil({ next, audit }, spoil, node, sourceKind) {
  const leg = next.activeLeg;
  const cargo = { id: `${leg.legId}:spoil:${leg.nextSpoil++}`, ...spoil, sourceNodeId: node.id, sourceKind };
  const key = cargo.kind === 'upgradeDelta' ? 'upgradeDeltas' : 'newCargo';
  leg[key] = [...leg[key], cargo];
  audit({ kind: 'loot', spoil: cargo });
}
function cardLoot(tx, card, node, from) {
  addSpoil(tx, { kind: 'card', card }, node, from);
  tx.next.activeLeg.deck = [...tx.next.activeLeg.deck, card];
}
function relicLoot(tx, relicId, node, from) {
  const leg = tx.next.activeLeg;
  need(!owned(tx.next).includes(relicId), 'duplicate relic');
  addSpoil(tx, { kind: 'relic', relicId }, node, from);
  leg.combatItems = [...leg.combatItems, relicId];
}
function upgradeSpoil(tx, card, node, from) {
  const { activeLeg: leg, base } = tx.next;
  const loaned = leg.ownedLoans.cardIds.includes(card.id);
  const ownsUpgrade = loaned && [...base.core, ...base.vaultCards].some(instance => instance.id === card.id && instance.upgraded);
  // A starter carried on its base face may already own the stored + face.
  if (loaned && !ownsUpgrade) {
    addSpoil(tx, { kind: 'upgradeDelta', instanceId: card.id }, node, from);
    return;
  }
  if (!loaned) leg.newCargo = leg.newCargo.map(spoil => spoil.card?.id === card.id ? { ...spoil, card } : spoil);
  tx.audit({ kind: 'upgrade', instanceId: card.id, sourceNodeId: node.id, sourceKind: from });
}
function freight({ next, audit }, node, itemId) {
  next.activeLeg.routeFreight = itemId;
  patchRoute(next, { routeFreight: itemId });
  audit({ kind: 'freight', sourceNodeId: node.id, itemId });
}
function consume(tx, kind, id, node) {
  const { next, audit } = tx;
  const leg = next.activeLeg;
  const loans = kind === 'card' ? leg.ownedLoans.cardIds : leg.ownedLoans.relicIds;
  if (kind === 'keepsake' || loans.includes(id)) {
    const result = commitLoanConsumption(next.base, leg.ownedLoans, leg.consumedLoans, { kind, id });
    next.base = result.base;
    leg.consumedLoans = result.consumedLoans;
    audit({ ...result.entry, sourceNodeId: node.id });
  } else {
    const cargo = leg.newCargo.find(spoil => (spoil.card?.id ?? spoil.relicId) === id);
    if (cargo) {
      leg.newCargo = leg.newCargo.filter(spoil => spoil !== cargo);
      audit({ kind: 'consume', consumed: [{ kind, id }], spoilId: cargo.id, sourceNodeId: node.id });
    }
  }
  if (kind === 'card') leg.upgradeDeltas = leg.upgradeDeltas.filter(delta => delta.instanceId !== id);
  else leg.combatItems = leg.combatItems.filter(item => item !== id);
}
function applyEvent(tx, bargain, node) {
  const { next, audit } = tx;
  const leg = next.activeLeg;
  const before = economy(next);
  const after = bargain.economy;
  // Apply each ordered debit/credit, not the net: earnings never replenish principal.
  for (const effect of bargain.forecast) {
    if (effect.type === 'gold') changeGold(tx, effect.amount, node.id, 'event');
    if (effect.type === 'salvage') changeGold(tx, effect.gold, node.id, 'event');
  }
  need(wallet(leg) === after.gold, 'event wallet mismatch');
  for (const id of before.items.filter(id => !after.items.includes(id))) consume(tx,
    classifyHamletRelic(id).kind === 'keepsake' ? 'keepsake' : 'relic', id, node);
  const priorCards = new Map(before.deck.map(card => [card.id, card]));
  const remaining = new Set(after.deck.map(card => card.id));
  for (const card of before.deck) if (!isTrainingCard(card) && !remaining.has(card.id) && card.cardId !== FREQUENCY_JAM.id) {
    consume(tx, 'card', card.id, node);
  }
  leg.hp = after.hp;
  next.base = { ...next.base, maxHP: after.maxHP, nextId: after.nextCardId };
  for (const relicId of after.items.filter(id => !before.items.includes(id))) {
    const { kind, storyRare } = classifyHamletRelic(relicId);
    if (kind === 'keepsake' || storyRare) {
      const jam = relicId === BOX ? after.deck.find(card => card.cardId === FREQUENCY_JAM.id) : null;
      const spoil = { kind: storyRare ? 'relic' : 'keepsake', relicId, ...(jam && { linkedJamId: jam.id }) };
      next.base = vaultSpoils(next.base, [spoil]);
      audit({ kind: 'loot', spoil, guaranteed: true, sourceNodeId: node.id, sourceKind: 'event' });
      if (storyRare) {
        leg.autoVaultedStoryRares = [...leg.autoVaultedStoryRares, relicId];
        leg.combatItems = [...leg.combatItems, relicId];
      } else if (ACTIVE_KEEPSAKES.includes(relicId)) {
        leg.combatItems = [...leg.combatItems.filter(id => !ACTIVE_KEEPSAKES.includes(id)), relicId];
      }
    } else relicLoot(tx, relicId, node, 'event');
  }
  for (const card of after.deck) {
    const prior = priorCards.get(card.id);
    if (!prior && classifyHamletCard(card) === 'ordinary') addSpoil(tx, { kind: 'card', card }, node, 'event');
    if (prior && !prior.upgraded && card.upgraded) upgradeSpoil(tx, card, node, 'event');
  }
  const afterCards = new Map(after.deck.map(card => [card.id, card]));
  leg.deck = [...before.deck.flatMap(card => {
    const retained = isTrainingCard(card) ? card : afterCards.get(card.id);
    return retained ? [retained] : [];
  }), ...after.deck.filter(card => !priorCards.has(card.id))];
  const curses = leg.deck.filter(card => classifyHamletCard(card) === 'countdown-curse');
  next.base = { ...next.base, curses };
  if (!leg.peaceful) patchRoute(next, { aids: leg.deck.filter(card => floorSkill(card.cardId)) });
}

function closeLeg(tx, selection = {}) {
  const { next, flush } = tx;
  return commitReturn(flush(), { ...selection, legId: next.activeLeg.legId, revision: next.revision, reason: returnReason(next) });
}
function markClear(tx, node, outcome, draft = []) {
  const { next } = tx;
  const leg = next.activeLeg;
  let firstKilnClear = false;
  if (!isEcho(leg)) {
    const { world, star } = node;
    const first = !next.chronicleLedger.cleared[world];
    firstKilnClear = first && world === 'kiln';
    const newStar = star + (outcome === 'duel-win' ? -1 : 1);
    if (!leg.transit) patchRoute(next, { clear: outcome, aids: [] });
    next.stars = { ...next.stars, [world]: newStar };
    next.chronicleLedger = { ...next.chronicleLedger, cleared: { ...next.chronicleLedger.cleared, [world]: true } };
    unlockPacks(next, ...(isContestedEra(newStar) ? [storyPackId(world, newStar)] : []),
      ...(firstKilnClear && isContestedEra(next.stars.marsh) ? [storyPackId('marsh', next.stars.marsh)] : []));
  } else patchRoute(next, { clear: outcome, aids: [] });
  const excluded = owned(next);
  const commissionRelics = isEcho(leg) ? LOCAL_FACTIONS[node.world].flatMap(faction => {
    const [relic] = relicOffers(next, node, faction, 'common', excluded, 'clear-relic', faction);
    return relic ? [relic.id] : [];
  }) : [];
  const draftInstanceId = draft.length ? nextCardId(next) : null;
  leg.scene = { kind: 'clear', outcome, nodeId: node.id, r: node.r, col: node.col, draft, draftInstanceId, commissionRelics, firstKilnClear };
  return !draft.length && !commissionRelics.length ? closeLeg(tx) : tx.publish();
}

function settleFight(tx, node, record) {
  const { next, audit } = tx;
  const leg = next.activeLeg;
  const fight = leg.scene;
  const { phase } = fight.combat;
  if (phase === COMBAT_PHASES.PLAYER) return fight.inputs.length >= MAX_ERA_INPUTS ? closeLeg(tx) : tx.publish();
  const curses = countEraCurses(leg.deck, node.id);
  leg.deck = curses.deck;
  next.base = { ...next.base, curses: leg.deck.filter(card => classifyHamletCard(card) === 'countdown-curse') };
  if (curses.cleared.length) record?.({ operation: 'announcement', key: 'eraCurseCleared', instanceIds: curses.cleared });
  const defeat = phase === COMBAT_PHASES.DEFEAT;
  if (!leg.transit && rowOf(next).firstTerminal == null) patchRow(next, { firstTerminal: defeat ? 'defeat' : 'win' });
  if (defeat) return closeLeg(tx);
  const { type } = node;
  audit({ kind: 'win', nodeId: node.id, nodeKind: type, routeKind: leg.routeKind, packId: leg.packId });
  leg.hp = carriedEraHP(fight.entryHP, fight.combat);
  if (!leg.transit) patchRow(next, { won: true });
  if (type === 'event') {
    const bargain = attackPlan(economy(next), eventContext(next, node), node.event, fight.origin.targetId);
    need(bargain.allowed, 'invalid victory reward');
    applyEvent(tx, bargain, node);
    advance(next, ['event-win', fight.origin.targetId]);
    return tx.publish();
  }
  if (leg.transit) return markClear(tx, node, 'duel-win');
  const rowOneCache = !isEcho(leg) && node.r === 1 && !Object.values(next.chronicleLedger.routes).some(route =>
    route.packId !== leg.packId && floorCardPack(route.packId).world === node.world && route.rows[0]?.won);
  const excluded = owned(next);
  let offer;
  if (!isEcho(leg)) offer = eraVictoryOffer({ ...next, items: excluded }, node, { cache: rowOneCache });
  else {
    const rng = (...domain) => nodeRng(next, node, ...domain);
    const [a, b] = LOCAL_FACTIONS[node.world];
    const gold = rng('payout', 0).nextInt(...VICTORY_GOLD[type]);
    // Echo elites and bosses retain their usual drops, but never a Row 1 chest.
    const relic = type === 'normal' ? null : type === 'endpoint' ? echoRelic(next, node, b, 'rare', excluded, ['drop', 0]) :
      echoRelic(next, node, node.r === 2 ? (node.world === 'kiln' ? a : b) : rng('drop-faction', 0).pick([a, b]),
        rng('drop-tier', 0).nextInt(1, 4) <= 3 ? 'uncommon' : 'rare', excluded, ['drop', 0]);
    offer = { gold, relic };
  }
  changeGold(tx, offer.gold, node.id, 'combat');
  if (offer.relic) relicLoot(tx, offer.relic.id, node, 'combat');
  const draft = makeDraft(next, node);
  if (type === 'endpoint') {
    patchRow(next, { done: true, receipt: ['duel-win'] });
    return markClear(tx, node, 'duel-win', draft);
  }
  leg.scheduledWinsThisLeg++;
  leg.scene = { kind: 'reward', r: node.r, col: node.col, nodeId: node.id, draft, draftInstanceId: nextCardId(next) };
  return tx.publish();
}

function beginFight(tx, node, encounter, record, targetId = null, assistDef = null) {
  const { next } = tx;
  const origin = { nodeId: node.id, encounter, targetId, assistDef };
  const leg = next.activeLeg;
  // Story checks see every keepsake; combat sees only the active loadout.
  const scene = startEraCombat({ ...economy(next), items: leg.combatItems }, node, encounter, {
    visit: leg.routeKey, targetId, assistDef, startRng: nodeRng(next, node, 'combat', targetId) }, record);
  leg.scene = { ...scene, col: node.col, origin };
  return settleFight(tx, node, record);
}

export function replayHamletFight(state, record) {
  const leg = state.activeLeg;
  const scene = leg?.scene;
  need(scene?.kind === 'fight', 'no combat origin');
  const node = currentNode(state);
  const { encounter, targetId, assistDef } = scene.origin;
  let fight = startEraCombat({ ...economy(state), hp: scene.entryHP, items: leg.combatItems }, node, encounter,
    { visit: leg.routeKey, targetId, assistDef, startRng: restoreRng(scene.startRng) }, record);
  for (const [op, instanceId, target] of scene.inputs) {
    fight = op === 'end' ? endEraTurn(fight, record) : playEraCard(fight, instanceId, target, leg.combatItems, record);
  }
  return deepFreeze({ ...fight, origin: scene.origin, col: scene.col, inputs: scene.inputs });
}
export function previewHamletPlay(state, instanceId, targetId = null) {
  need(state.activeLeg?.scene.kind === 'fight', 'no active combat');
  return previewEraPlay(state.activeLeg.scene, instanceId, targetId, state.activeLeg.combatItems);
}

function commitVerb(state, { verbId, entityId, selection }, params, record) {
  const tx = transaction(state);
  const { next, audit } = tx;
  const leg = next.activeLeg;
  if (!leg) {
    if (params.camp) { next.base = params.camp.base; audit(params.camp.entry); }
    else embark(tx, params);
    return tx.publish();
  }
  const { scene } = leg;
  if (params.node) {
    const node = params.node;
    const { r, col, type } = node;
    if (rowOf(next)?.r !== r) {
      const row = { r, col, done: false, won: false, firstTerminal: null, attack: null };
      if (type === 'shop') Object.assign(row, { stock: makeShop(next, node), sold: [] });
      patchRoute(next, { rows: [...routeOf(next).rows, row] });
    }
    if (type === 'normal' || type === 'elite') return beginFight(tx, node, resolveFloorCard(node.card), record);
    leg.scene = { kind: type, r, col };
    return tx.publish();
  }
  const node = currentNode(next);
  if (params.service) {
    changeGold(tx, -params.service.cost, `service:${leg.world}`, 'service');
    leg.hp += params.service.heal;
    next.chronicleLedger = { ...next.chronicleLedger, services: { ...next.chronicleLedger.services, [leg.world]: true } };
    audit({ kind: 'aid', ...params.service, world: leg.world });
    return tx.publish();
  }
  if (params.attack) {
    if (!leg.transit && !rowOf(next).attack) patchRow(next, { attack: entityId });
    const { encounter, assistDef } = params.attack;
    return beginFight(tx, node, encounter, record, entityId, assistDef);
  }
  if (params.bargain) {
    applyEvent(tx, params.bargain, node);
    const receipt = ['event', verbId, structuredClone(selection ?? null)];
    if (scene.kind === 'district') next.districtUses = { ...next.districtUses, [scene.address]: receipt };
    else advance(next, receipt);
    return tx.publish();
  }
  if (params.offer) {
    const { offer } = params;
    changeGold(tx, -offer.price, node.id, 'shop');
    if (offer.kind === 'card') cardLoot(tx, { id: nextCardId(next), cardId: offer.id, upgraded: false }, node, 'shop');
    else if (offer.kind === 'good') freight(tx, node, offer.id);
    else relicLoot(tx, offer.id, node, 'shop');
    patchRow(next, { sold: [...rowOf(next).sold, offer.slot] });
    return tx.publish();
  }
  switch (verbId) {
    case 'address': leg.scene = { kind: 'district', address: entityId }; break;
    case 'recall': case 'return': case 'next-floor': return closeLeg(tx);
    case 'pass': advance(next, ['pass']); break;
    case 'draft': {
      if (scene.kind === 'clear') return closeLeg(tx, { finalDraftCardId: selection ?? null });
      if (selection != null) cardLoot(tx, { id: scene.draftInstanceId, cardId: selection, upgraded: false }, node, 'draft');
      advance(next, ['draft', selection ?? null]);
      break;
    }
    case 'rest': {
      if (params.upgrade) {
        const card = { ...leg.deck.find(card => card.id === params.upgrade), upgraded: true };
        leg.deck = leg.deck.map(instance => instance.id === card.id ? card : instance);
        upgradeSpoil(tx, card, node, 'smith');
      }
      leg.hp += params.heal;
      advance(next, ['rest', params.upgrade ?? null]);
      break;
    }
    case 'freight':
      changeGold(tx, -params.quote.freight, node.id, 'freight');
      freight(tx, node, params.freight);
      break;
    case 'deliver':
      changeGold(tx, -params.quote.total, node.id, 'deliver');
      freight(tx, node, null);
      if (!leg.transit) patchRow(next, { done: true, receipt: ['deliver'] });
      return markClear(tx, node, 'deliver');
    default: need(false, 'unhandled verb');
  }
  return tx.publish();
}

const stampFields = ['type', 'campaignId', 'revision'];
export function dispatchHamlet(state, command, record) {
  need(schemaOk(state), 'wrong schema or rules');
  need(command?.campaignId === state.campaignId && command.revision === state.revision, 'stale revision');
  need(state.revision < MAX_WORLD_REVISION, 'revision exhausted');
  if (command.type === 'RETURN') {
    shape(command, [...stampFields, 'legId', 'reason', 'confirmed'], ['keptIds', 'finalDraftCardId', 'commissionRelicId'], path);
    const { type, campaignId, confirmed, ...claim } = command;
    need(confirmed === true, 'confirmation required');
    return commitReturn(state, claim);
  }
  if (command.type === 'VERB') {
    shape(command, [...stampFields, 'verbId', 'entityId'], ['selection', 'confirmed'], path);
    const result = plan(state, command.verbId, command.entityId, command.selection);
    need(result.allowed && !result.readOnly, result.reasonKey ?? 'discovery is read-only');
    need(!result.requiresConfirm || command.confirmed === true, 'confirmation required');
    return commitVerb(state, command, result.params, record);
  }
  const leg = state.activeLeg;
  const playing = command.type === 'PLAY_CARD';
  need(leg?.scene.kind === 'fight' && (playing || command.type === 'END_TURN'), 'not a combat command');
  shape(command, playing ? [...stampFields, 'cardInstanceId'] : stampFields, playing ? ['targetId'] : [], path);
  const { scene } = leg;
  const { cardInstanceId, targetId } = command;
  const fight = playing ? playEraCard(scene, cardInstanceId, targetId, leg.combatItems, record) : endEraTurn(scene, record);
  fight.inputs = [...scene.inputs, playing ? ['play', cardInstanceId, targetId ?? null] : ['end']];
  if (fight.combat.phase === COMBAT_PHASES.PLAYER && fight.inputs.length < MAX_ERA_INPUTS) {
    return deepFreeze({ ...state, revision: state.revision + 1, activeLeg: { ...leg, scene: fight } });
  }
  const tx = transaction(state);
  tx.next.activeLeg.scene = fight;
  return settleFight(tx, currentNode(state), record);
}

export const dispatchWorldsV6 = dispatchHamlet;
